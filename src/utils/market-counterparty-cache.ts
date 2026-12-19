import {useCallback, useEffect, useSyncExternalStore} from 'react';

import {lookupDemoPlayerDirectoryEntry} from '@core/mock-data';
import {DEFAULT_429_BLOCK_FALLBACK_MS, isRateLimitApiError} from '@core/rate-limit';
import {ScreepsApiClient} from '@core/screeps-api';
import {
  buildUserDirectoryCacheKey,
  getCachedUserDirectoryEntry,
  normalizeCacheServerUrl,
  setCachedUserDirectoryEntry,
  subscribeUserDirectoryCache,
  type CachedUserDirectoryEntry,
} from '@/utils/cache-manager';

export const MARKET_COUNTERPARTY_MAX_CONCURRENCY = 2;
export const MARKET_COUNTERPARTY_MIN_INTERVAL_MS = 250;
export const MARKET_COUNTERPARTY_MAX_PREFETCH_PER_ROUND = 16;
export const MARKET_COUNTERPARTY_RATE_LIMIT_COOLDOWN_MS = DEFAULT_429_BLOCK_FALLBACK_MS;
const FAILED_ID_COOLDOWN_MS = 10 * 60_000;

export interface MarketCounterpartyClientParams {
  serverUrl?: string | null;
  token?: string | null;
  mode?: 'live' | 'demo' | 'unauthenticated';
  profileId?: string | null;
}

interface QueuedLookupTask {
  key: string;
  serverUrl: string;
  userId: string;
  token: string | undefined;
  scopeKey: string;
}

interface ServerQueueState {
  activeScopeKey: string | null;
  activeCount: number;
  lastDispatchAtMs: number;
  cooldownUntilMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  queue: QueuedLookupTask[];
  queuedIds: Set<string>;
  roundKey: string | null;
  roundPrefetchedIds: Set<string>;
}

const serverQueues = new Map<string, ServerQueueState>();
const inFlightKeys = new Set<string>();
const failedUntilByKey = new Map<string, number>();

function getOrCreateServerQueue(cleanServer: string): ServerQueueState {
  let state = serverQueues.get(cleanServer);
  if (!state) {
    state = {
      activeScopeKey: null,
      activeCount: 0,
      lastDispatchAtMs: 0,
      cooldownUntilMs: 0,
      timer: null,
      queue: [],
      queuedIds: new Set(),
      roundKey: null,
      roundPrefetchedIds: new Set(),
    };
    serverQueues.set(cleanServer, state);
  }
  return state;
}

function buildScopeKey(params: MarketCounterpartyClientParams): string {
  return `${params.mode ?? 'unauthenticated'}|${params.profileId ?? ''}|${params.token ?? ''}`;
}

function clearQueueTimer(state: ServerQueueState): void {
  if (state.timer !== null) {
    clearTimeout(state.timer);
    state.timer = null;
  }
}

function dropPendingQueue(state: ServerQueueState): void {
  clearQueueTimer(state);
  state.queue = [];
  state.queuedIds.clear();
}

function syncScopeForServer(
  state: ServerQueueState,
  nextScopeKey: string,
): void {
  if (state.activeScopeKey === nextScopeKey) return;
  state.activeScopeKey = nextScopeKey;
  dropPendingQueue(state);
  state.roundKey = null;
  state.roundPrefetchedIds.clear();
}

function isFailedInCooldown(key: string, nowMs: number): boolean {
  const until = failedUntilByKey.get(key);
  if (until === undefined) return false;
  if (nowMs >= until) {
    failedUntilByKey.delete(key);
    return false;
  }
  return true;
}

function schedulePump(cleanServer: string): void {
  const state = serverQueues.get(cleanServer);
  if (!state) return;
  if (state.timer !== null) return;
  if (state.queue.length === 0) return;
  if (state.activeCount >= MARKET_COUNTERPARTY_MAX_CONCURRENCY) return;

  const nowMs = Date.now();
  if (nowMs < state.cooldownUntilMs) {
    dropPendingQueue(state);
    return;
  }

  const elapsed = nowMs - state.lastDispatchAtMs;
  const waitMs = Math.max(0, MARKET_COUNTERPARTY_MIN_INTERVAL_MS - elapsed);

  state.timer = setTimeout(() => {
    state.timer = null;
    pumpServerQueue(cleanServer);
  }, waitMs);
}

function pumpServerQueue(cleanServer: string): void {
  const state = serverQueues.get(cleanServer);
  if (!state) return;

  const nowMs = Date.now();
  if (nowMs < state.cooldownUntilMs) {
    dropPendingQueue(state);
    return;
  }

  if (
    state.activeCount >= MARKET_COUNTERPARTY_MAX_CONCURRENCY ||
    state.queue.length === 0
  ) {
    return;
  }

  const elapsed = nowMs - state.lastDispatchAtMs;
  if (state.lastDispatchAtMs > 0 && elapsed < MARKET_COUNTERPARTY_MIN_INTERVAL_MS) {
    schedulePump(cleanServer);
    return;
  }

  const task = state.queue.shift();
  if (!task) return;
  state.queuedIds.delete(task.userId);

  if (task.scopeKey !== state.activeScopeKey) {
    schedulePump(cleanServer);
    return;
  }

  if (
    getCachedUserDirectoryEntry(task.serverUrl, task.userId) ||
    inFlightKeys.has(task.key) ||
    isFailedInCooldown(task.key, nowMs)
  ) {
    schedulePump(cleanServer);
    return;
  }

  inFlightKeys.add(task.key);
  state.activeCount += 1;
  state.lastDispatchAtMs = nowMs;

  const api = new ScreepsApiClient({
    serverUrl: task.serverUrl,
    token: task.token,
  });

  void api
    .findUserById(task.userId)
    .then(res => {
      const user = res?.user;
      if (!user?.username?.trim()) {
        failedUntilByKey.set(task.key, Date.now() + FAILED_ID_COOLDOWN_MS);
        return;
      }
      failedUntilByKey.delete(task.key);
      setCachedUserDirectoryEntry(task.serverUrl, {
        _id: task.userId,
        username: user.username,
        badge: user.badge ?? null,
      });
    })
    .catch(err => {
      if (isRateLimitApiError(err)) {
        state.cooldownUntilMs = Date.now() + MARKET_COUNTERPARTY_RATE_LIMIT_COOLDOWN_MS;
        dropPendingQueue(state);
        return;
      }
      failedUntilByKey.set(task.key, Date.now() + FAILED_ID_COOLDOWN_MS);
    })
    .finally(() => {
      inFlightKeys.delete(task.key);
      state.activeCount = Math.max(0, state.activeCount - 1);
      schedulePump(cleanServer);
    });

  if (
    state.activeCount < MARKET_COUNTERPARTY_MAX_CONCURRENCY &&
    state.queue.length > 0
  ) {
    schedulePump(cleanServer);
  }
}

export function resolveCachedOrDemoUserDirectoryEntry({
  serverUrl,
  mode,
  userId,
}: {
  serverUrl?: string | null;
  mode?: 'live' | 'demo' | 'unauthenticated';
  userId?: string | null;
}): CachedUserDirectoryEntry | null {
  const cleanId = userId?.trim();
  if (!cleanId) return null;
  if (mode === 'demo') {
    return lookupDemoPlayerDirectoryEntry(cleanId);
  }
  if (mode !== 'live') {
    return null;
  }
  return getCachedUserDirectoryEntry(serverUrl, cleanId);
}

/**
 * Prefetch a bounded batch of unique unknown counterparty IDs for the money history list.
 * Strictly respects concurrency (2), dispatch spacing (250ms), round cap (16), and 429 cooldown (60s).
 */
export function prefetchMarketCounterparties(
  params: MarketCounterpartyClientParams,
  userIds: ReadonlyArray<string | null | undefined>,
  options?: {roundKey?: string | null},
): void {
  if (params.mode !== 'live') {
    if (params.serverUrl) {
      const cleanServer = normalizeCacheServerUrl(params.serverUrl);
      const state = cleanServer ? serverQueues.get(cleanServer) : undefined;
      if (state) {
        syncScopeForServer(state, buildScopeKey(params));
      }
    }
    return;
  }

  const cleanServer = normalizeCacheServerUrl(params.serverUrl);
  if (!cleanServer) return;

  const state = getOrCreateServerQueue(cleanServer);
  const scopeKey = buildScopeKey(params);
  syncScopeForServer(state, scopeKey);

  const nowMs = Date.now();
  if (nowMs < state.cooldownUntilMs) {
    return;
  }

  const nextRoundKey = options?.roundKey ?? null;
  if (nextRoundKey !== null && nextRoundKey !== state.roundKey) {
    state.roundKey = nextRoundKey;
    state.roundPrefetchedIds.clear();
  }

  if (state.roundPrefetchedIds.size >= MARKET_COUNTERPARTY_MAX_PREFETCH_PER_ROUND) {
    return;
  }

  const seen = new Set<string>();
  const token = params.token ?? undefined;

  for (const rawId of userIds) {
    if (state.roundPrefetchedIds.size >= MARKET_COUNTERPARTY_MAX_PREFETCH_PER_ROUND) {
      break;
    }
    const cleanId = rawId?.trim();
    if (!cleanId || seen.has(cleanId)) continue;
    seen.add(cleanId);

    if (state.roundPrefetchedIds.has(cleanId)) continue;
    if (getCachedUserDirectoryEntry(cleanServer, cleanId)) continue;

    const key = buildUserDirectoryCacheKey(cleanServer, cleanId);
    if (!key) continue;
    if (inFlightKeys.has(key) || state.queuedIds.has(cleanId)) continue;
    if (isFailedInCooldown(key, nowMs)) continue;

    state.roundPrefetchedIds.add(cleanId);
    state.queuedIds.add(cleanId);
    state.queue.push({
      key,
      serverUrl: cleanServer,
      userId: cleanId,
      token,
      scopeKey,
    });
  }

  schedulePump(cleanServer);
}

/**
 * Enqueue a single high-priority on-demand lookup (e.g. when opening the detail sheet).
 * Bypasses the 16-item list prefetch cap while still respecting concurrency, spacing, and 429 cooldown.
 */
export function requestMarketCounterparty(
  params: MarketCounterpartyClientParams,
  userId: string | null | undefined,
): void {
  if (params.mode !== 'live') return;
  const cleanServer = normalizeCacheServerUrl(params.serverUrl);
  const cleanId = userId?.trim();
  if (!cleanServer || !cleanId) return;

  const state = getOrCreateServerQueue(cleanServer);
  const scopeKey = buildScopeKey(params);
  syncScopeForServer(state, scopeKey);

  const nowMs = Date.now();
  if (nowMs < state.cooldownUntilMs) return;
  if (getCachedUserDirectoryEntry(cleanServer, cleanId)) return;

  const key = buildUserDirectoryCacheKey(cleanServer, cleanId);
  if (!key || inFlightKeys.has(key) || isFailedInCooldown(key, nowMs)) return;

  if (state.queuedIds.has(cleanId)) {
    const idx = state.queue.findIndex(task => task.userId === cleanId);
    if (idx > 0) {
      const [task] = state.queue.splice(idx, 1);
      state.queue.unshift(task);
    }
    schedulePump(cleanServer);
    return;
  }

  state.queuedIds.add(cleanId);
  state.queue.unshift({
    key,
    serverUrl: cleanServer,
    userId: cleanId,
    token: params.token ?? undefined,
    scopeKey,
  });
  schedulePump(cleanServer);
}

export function useResolvedUserDirectoryEntry({
  serverUrl,
  token,
  mode,
  profileId,
  userId,
  fetchOnDemand = false,
}: MarketCounterpartyClientParams & {
  userId?: string | null;
  fetchOnDemand?: boolean;
}): CachedUserDirectoryEntry | null {
  const getSnapshot = useCallback(
    () => resolveCachedOrDemoUserDirectoryEntry({serverUrl, mode, userId}),
    [mode, serverUrl, userId],
  );

  const entry = useSyncExternalStore(
    subscribeUserDirectoryCache,
    getSnapshot,
    getSnapshot,
  );

  useEffect(() => {
    if (!fetchOnDemand || mode !== 'live' || entry || !userId?.trim()) return;
    requestMarketCounterparty({serverUrl, token, mode, profileId}, userId);
  }, [entry, fetchOnDemand, mode, profileId, serverUrl, token, userId]);

  return entry;
}
