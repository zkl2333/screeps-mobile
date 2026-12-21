import {useCallback, useEffect, useSyncExternalStore} from 'react';

import {normalizeCacheServerUrl} from '@core/cache-keys';
import {normalizeMapTileScope} from '@core/map-tile-cache';
import {PersistentJsonCache} from '@core/persistent-cache';
import {
  extractServerMapCapabilities,
  hasServerMapScopeChanged,
  resolveServerMapScope,
  ScreepsApiClient,
} from '@core/screeps-api';
import {ServerCapabilitiesRetryScheduler} from '@core/server-capabilities';
import {normalizeMapTileBaseUrl} from '@core/world-map';
import {createPlatformJsonStorage} from '@/utils/cache-file-storage';

export interface CachedServerCapabilities {
  mapTileBaseUrl: string | null;
  seasonFeature?: string | null;
  mapScope?: string | null;
}

export interface ServerMapScopeChangeEvent {
  serverUrl: string;
  prevScope: string | null;
  nextScope: string;
  nextMapTileBaseUrl: string | null;
}

const SERVER_CAPABILITIES_MAX_ENTRIES = 32;
const SERVER_CAPABILITIES_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (revalidated once per app session)

const serverCapabilitiesStorage = createPlatformJsonStorage({
  fileName: 'server-capabilities-v1.json',
  webKey: 'server_capabilities_v1',
});

function validateCapabilities(raw: unknown): CachedServerCapabilities | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;

  let mapTileBaseUrl: string | null;
  if (rec.mapTileBaseUrl === null) {
    mapTileBaseUrl = null;
  } else {
    const normalized = normalizeMapTileBaseUrl(
      typeof rec.mapTileBaseUrl === 'string' ? rec.mapTileBaseUrl : null,
    );
    if (!normalized) return null;
    mapTileBaseUrl = normalized;
  }

  const seasonFeature =
    typeof rec.seasonFeature === 'string' && rec.seasonFeature.trim().length > 0
      ? rec.seasonFeature.trim().toLowerCase()
      : undefined;
  const mapScope =
    typeof rec.mapScope === 'string' && rec.mapScope.trim().length > 0
      ? rec.mapScope.trim()
      : undefined;

  return {
    mapTileBaseUrl,
    ...(seasonFeature ? {seasonFeature} : {}),
    ...(mapScope ? {mapScope} : {}),
  };
}

const capabilitiesCache = new PersistentJsonCache<CachedServerCapabilities>({
  storage: serverCapabilitiesStorage,
  maxEntries: SERVER_CAPABILITIES_MAX_ENTRIES,
  ttlMs: SERVER_CAPABILITIES_TTL_MS,
  staleWhileRevalidate: true,
  persistDebounceMs: 250,
  validateValue: validateCapabilities,
});

const listeners = new Set<() => void>();
const scopeChangeHooks = new Set<
  (event: ServerMapScopeChangeEvent) => void | Promise<void>
>();
const inFlightByServer = new Map<string, Promise<string | null>>();
const refreshedInSession = new Set<string>();
let cacheGeneration = 0;
let hydratePromise: Promise<void> | null = null;

const retryScheduler = new ServerCapabilitiesRetryScheduler({
  isRefreshed: key => refreshedInSession.has(key),
  onRetry: target => {
    void ensureServerMapTileBaseUrl(target.serverUrl, target.token);
  },
});

function notifyListeners(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // isolate subscriber errors
    }
  }
}

async function notifyScopeChangeHooks(event: ServerMapScopeChangeEvent): Promise<void> {
  for (const hook of Array.from(scopeChangeHooks)) {
    try {
      await hook(event);
    } catch {
      // isolate cleanup hook errors
    }
  }
}

export function subscribeServerCapabilities(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function registerServerMapScopeChangeHook(
  hook: (event: ServerMapScopeChangeEvent) => void | Promise<void>,
): () => void {
  scopeChangeHooks.add(hook);
  return () => {
    scopeChangeHooks.delete(hook);
  };
}

export interface ServerCapabilitiesSnapshot {
  mapTileBaseUrl: string | null;
  mapScope: string;
}

const DEFAULT_SERVER_CAPABILITIES_SNAPSHOT: ServerCapabilitiesSnapshot = {
  mapTileBaseUrl: null,
  mapScope: 'official',
};

const SNAPSHOT_CACHE_MAX_ENTRIES = 64;
const snapshotByServerKey = new Map<string, ServerCapabilitiesSnapshot>();

function getServerCapabilitiesSnapshot(
  serverUrl: string | null | undefined,
  mode: 'live' | 'demo' | 'unauthenticated' | undefined,
): ServerCapabilitiesSnapshot {
  if (mode !== 'live' || !serverUrl) {
    return DEFAULT_SERVER_CAPABILITIES_SNAPSHOT;
  }
  const serverKey = normalizeCacheServerUrl(serverUrl);
  if (!serverKey) {
    return DEFAULT_SERVER_CAPABILITIES_SNAPSHOT;
  }
  const mapTileBaseUrl = getCachedServerMapTileBaseUrl(serverUrl);
  const mapScope = getCachedServerMapScope(serverUrl);
  const prev = snapshotByServerKey.get(serverKey);
  if (prev && prev.mapTileBaseUrl === mapTileBaseUrl && prev.mapScope === mapScope) {
    return prev;
  }
  const next: ServerCapabilitiesSnapshot = {mapTileBaseUrl, mapScope};
  if (snapshotByServerKey.size >= SNAPSHOT_CACHE_MAX_ENTRIES && !snapshotByServerKey.has(serverKey)) {
    const firstKey = snapshotByServerKey.keys().next().value;
    if (firstKey !== undefined) {
      snapshotByServerKey.delete(firstKey);
    }
  }
  snapshotByServerKey.set(serverKey, next);
  return next;
}

export function isServerCapabilitiesCacheHydrated(): boolean {
  return capabilitiesCache.isHydrated();
}

export function hydrateServerCapabilitiesCache(): Promise<void> {
  if (!hydratePromise) {
    hydratePromise = capabilitiesCache
      .hydrate()
      .then(() => {
        notifyListeners();
      })
      .catch(() => {
        // ignore disk hydration errors
      });
  }
  return hydratePromise;
}

export function getCachedServerMapTileBaseUrl(
  serverUrl: string | null | undefined,
): string | null {
  const key = normalizeCacheServerUrl(serverUrl);
  if (!key) return null;
  const entry = capabilitiesCache.get(key);
  return entry?.mapTileBaseUrl ?? null;
}

export function getCachedServerMapScope(
  serverUrl: string | null | undefined,
): string {
  const key = normalizeCacheServerUrl(serverUrl);
  if (!key) return 'official';
  const entry = capabilitiesCache.get(key);
  if (!entry) return 'official';
  if (typeof entry.mapScope === 'string' && entry.mapScope.trim().length > 0) {
    return normalizeMapTileScope(entry.mapScope);
  }
  return normalizeMapTileScope(
    resolveServerMapScope({
      mapTileBaseUrl: entry.mapTileBaseUrl,
      seasonFeature: entry.seasonFeature,
    }),
  );
}

/**
 * Resolves and caches `/api/version` -> `map-url-replace` base URL & season scope per normalized `serverUrl`.
 * Deduplicates concurrent requests and silently revalidates once per app session so season
 * rollovers (e.g. season12 -> season13) automatically refresh persisted entries and trigger cleanup.
 */
export function ensureServerMapTileBaseUrl(
  serverUrl: string | null | undefined,
  token?: string | null,
  options?: {force?: boolean},
): Promise<string | null> {
  const key = normalizeCacheServerUrl(serverUrl);
  if (!key || !serverUrl) return Promise.resolve(null);

  const cached = capabilitiesCache.get(key);
  if (!options?.force && refreshedInSession.has(key)) {
    return Promise.resolve(cached?.mapTileBaseUrl ?? null);
  }

  const existing = inFlightByServer.get(key);
  if (existing) {
    return existing;
  }

  const generation = cacheGeneration;
  let req: Promise<string | null> | null = null;
  req = (async () => {
    try {
      await hydrateServerCapabilitiesCache();
      if (generation !== cacheGeneration) {
        return null;
      }
      const prevEntry = capabilitiesCache.get(key);
      const api = new ScreepsApiClient({
        serverUrl,
        token: token ?? undefined,
      });
      const version = await api.getServerVersion();
      if (generation !== cacheGeneration) {
        return null;
      }
      const nextCaps = extractServerMapCapabilities(version);
      refreshedInSession.add(key);
      retryScheduler.recordSuccess(key);

      const scopeChanged = hasServerMapScopeChanged(prevEntry, nextCaps);
      const prevUrl = prevEntry?.mapTileBaseUrl ?? null;
      const changed =
        prevUrl !== nextCaps.mapTileBaseUrl ||
        (prevEntry?.mapScope ?? null) !== nextCaps.mapScope ||
        (prevEntry?.seasonFeature ?? null) !== nextCaps.seasonFeature;

      capabilitiesCache.set(key, nextCaps);

      if (scopeChanged) {
        await notifyScopeChangeHooks({
          serverUrl: key,
          prevScope: prevEntry?.mapScope ?? prevEntry?.mapTileBaseUrl ?? null,
          nextScope: nextCaps.mapScope,
          nextMapTileBaseUrl: nextCaps.mapTileBaseUrl,
        });
      }

      if (generation === cacheGeneration && (changed || scopeChanged)) {
        notifyListeners();
      }
      return nextCaps.mapTileBaseUrl;
    } catch {
      if (generation === cacheGeneration && !refreshedInSession.has(key)) {
        retryScheduler.recordFailure(key);
      }
      return capabilitiesCache.get(key)?.mapTileBaseUrl ?? null;
    } finally {
      if (inFlightByServer.get(key) === req) {
        inFlightByServer.delete(key);
      }
    }
  })();

  inFlightByServer.set(key, req);
  return req;
}

export async function clearServerCapabilitiesCache(): Promise<void> {
  cacheGeneration += 1;
  refreshedInSession.clear();
  inFlightByServer.clear();
  snapshotByServerKey.clear();
  retryScheduler.reset();
  await capabilitiesCache.clear();
  notifyListeners();
}

/**
 * React hook returning both cached dynamic `mapTileBaseUrl` and `mapScope` for the given live server,
 * automatically triggering cache hydration & `/api/version` resolution and re-rendering when updated.
 * Uses `useSyncExternalStore` with a per-server cached snapshot reference so React Compiler never
 * freezes initial unhydrated values.
 */
export function useServerCapabilities(
  serverUrl: string | null | undefined,
  token: string | null | undefined,
  mode: 'live' | 'demo' | 'unauthenticated' | undefined,
): ServerCapabilitiesSnapshot {
  const getSnapshot = useCallback(
    () => getServerCapabilitiesSnapshot(serverUrl, mode),
    [mode, serverUrl],
  );
  const snapshot = useSyncExternalStore(
    subscribeServerCapabilities,
    getSnapshot,
    getSnapshot,
  );

  useEffect(() => {
    if (mode !== 'live' || !serverUrl) return;
    if (!capabilitiesCache.isHydrated()) {
      void hydrateServerCapabilitiesCache();
    }
    const releaseWatcher = retryScheduler.addWatcher(serverUrl, token);
    void ensureServerMapTileBaseUrl(serverUrl, token);
    return releaseWatcher;
  }, [mode, serverUrl, token]);

  return snapshot;
}

/**
 * React hook returning the cached dynamic `mapTileBaseUrl` for the given live server,
 * automatically triggering `/api/version` resolution & re-rendering when updated.
 */
export function useServerMapTileBaseUrl(
  serverUrl: string | null | undefined,
  token: string | null | undefined,
  mode: 'live' | 'demo' | 'unauthenticated' | undefined,
): string | null {
  return useServerCapabilities(serverUrl, token, mode).mapTileBaseUrl;
}
