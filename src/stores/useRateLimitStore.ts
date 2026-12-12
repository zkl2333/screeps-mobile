import * as WebBrowser from 'expo-web-browser';
import {create} from 'zustand';

import type {AuthMode} from '@core/auth-session';
import {
  DEFAULT_429_BLOCK_FALLBACK_MS,
  buildNoRateLimitUrl,
  isOfficialRateLimitServer,
  normalizeRateLimitEndpoint,
  type QueryTokenStatus,
  type RateLimitBlockedRecord,
  type RateLimitEndpointRecord,
} from '@core/rate-limit';
import {ScreepsApiClient, type ApiRateLimitEvent} from '@core/screeps-api';
import type {ServerPresetId} from '@core/screeps-routing';

const SYNC_THROTTLE_MS = 45_000;
const FOREGROUND_RESYNC_MS = 5 * 60_000;
const POST_BROWSER_RETRY_DELAY_MS = 1_200;
const MAX_TRACKED_ENDPOINTS = 64;

export interface RateLimitAccountParams {
  mode: AuthMode;
  serverUrl: string;
  serverPreset?: ServerPresetId | null;
  token: string | null;
  profileId?: string | null;
}

export interface OpenNoRateLimitFlowParams extends RateLimitAccountParams {
  onUnlocked?: () => void;
}

export function buildRateLimitAccountKey(params: RateLimitAccountParams): string | null {
  const token = params.token?.trim() ?? '';
  if (params.mode !== 'live' || !token) return null;
  if (!isOfficialRateLimitServer(params.serverUrl, params.serverPreset)) return null;
  const normalizedServer = String(params.serverUrl ?? '').trim().replace(/\/+$/, '').toLowerCase();
  return `${params.profileId ?? 'live'}::${normalizedServer}`;
}

function pruneEndpointsMap(
  endpoints: Record<string, RateLimitEndpointRecord>,
  nowMs: number,
): Record<string, RateLimitEndpointRecord> {
  const entries = Object.entries(endpoints);
  if (entries.length <= MAX_TRACKED_ENDPOINTS) {
    return endpoints;
  }

  const active = entries.filter(([, rec]) => rec.resetAtMs === null || rec.resetAtMs > nowMs);
  const sorted = (active.length > 0 ? active : entries).sort(
    (a, b) => b[1].updatedAtMs - a[1].updatedAtMs,
  );
  return Object.fromEntries(sorted.slice(0, MAX_TRACKED_ENDPOINTS));
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, ms);
  });
}

let contextEpoch = 0;
let inFlightSyncKey: string | null = null;
let inFlightSyncPromise: Promise<QueryTokenStatus | null> | null = null;
let pendingPostBrowserVerify = false;
let pendingPostBrowserAccountKey: string | null = null;
let pendingUnlockCallback: (() => void) | null = null;

function clearPendingBrowserFlow(): void {
  pendingPostBrowserVerify = false;
  pendingPostBrowserAccountKey = null;
  pendingUnlockCallback = null;
}

interface RateLimitState {
  activeAccountKey: string | null;
  eligible: boolean;
  noRatelimitUntilMs: number | null;
  tokenFull: boolean | null;
  endpoints: Record<string, RateLimitEndpointRecord>;
  lastBlocked: RateLimitBlockedRecord | null;
  lastSyncedAtMs: number | null;
  checking: boolean;
  openingBrowser: boolean;
  unlockEpoch: number;

  reset: () => void;
  syncAccountContext: (params: RateLimitAccountParams) => boolean;
  recordApiRateLimitEvent: (event: ApiRateLimitEvent) => void;
  syncTokenStatus: (
    params: RateLimitAccountParams,
    options?: {force?: boolean},
  ) => Promise<QueryTokenStatus | null>;
  openNoRateLimitFlow: (params: OpenNoRateLimitFlowParams) => Promise<boolean>;
  handleAppForeground: (params: RateLimitAccountParams) => Promise<void>;
}

const INITIAL_ACCOUNT_SLICE = {
  activeAccountKey: null as string | null,
  eligible: false,
  noRatelimitUntilMs: null as number | null,
  tokenFull: null as boolean | null,
  endpoints: {} as Record<string, RateLimitEndpointRecord>,
  lastBlocked: null as RateLimitBlockedRecord | null,
  lastSyncedAtMs: null as number | null,
  checking: false,
  openingBrowser: false,
};

export const useRateLimitStore = create<RateLimitState>((set, get) => {
  const verifyAfterBrowserReturn = async (
    params: RateLimitAccountParams,
    expectedAccountKey: string,
    onUnlocked?: () => void,
  ): Promise<boolean> => {
    const epoch = contextEpoch;
    let status = await get().syncTokenStatus(params, {force: true});
    if (epoch !== contextEpoch || get().activeAccountKey !== expectedAccountKey) {
      return false;
    }

    if (!status?.isNoRateLimitActive) {
      await sleep(POST_BROWSER_RETRY_DELAY_MS);
      if (epoch !== contextEpoch || get().activeAccountKey !== expectedAccountKey) {
        return false;
      }
      status = await get().syncTokenStatus(params, {force: true});
      if (epoch !== contextEpoch || get().activeAccountKey !== expectedAccountKey) {
        return false;
      }
    }

    if (status?.isNoRateLimitActive) {
      set(state => ({
        lastBlocked: null,
        endpoints: {},
        unlockEpoch: state.unlockEpoch + 1,
      }));
      if (onUnlocked) {
        try {
          onUnlocked();
        } catch {
          // Ignore callback failures after successful unblock
        }
      }
      return true;
    }

    return false;
  };

  return {
    ...INITIAL_ACCOUNT_SLICE,
    unlockEpoch: 0,

    reset: () => {
      contextEpoch++;
      inFlightSyncKey = null;
      inFlightSyncPromise = null;
      clearPendingBrowserFlow();
      set({
        ...INITIAL_ACCOUNT_SLICE,
      });
    },

    syncAccountContext: params => {
      const accountKey = buildRateLimitAccountKey(params);
      const eligible = accountKey !== null;
      const state = get();
      if (state.activeAccountKey !== accountKey || state.eligible !== eligible) {
        contextEpoch++;
        inFlightSyncKey = null;
        inFlightSyncPromise = null;
        clearPendingBrowserFlow();
        set({
          ...INITIAL_ACCOUNT_SLICE,
          activeAccountKey: accountKey,
          eligible,
        });
      }
      return eligible;
    },

    recordApiRateLimitEvent: event => {
      const state = get();
      if (!state.eligible || !isOfficialRateLimitServer(event.serverUrl)) {
        return;
      }

      const endpoint = normalizeRateLimitEndpoint(event.endpoint);
      const key = `${event.method} ${endpoint}`;
      const snap = event.rateLimit;
      const hasQuotaNumbers =
        snap.limit !== null || snap.remaining !== null || snap.resetAtMs !== null;

      let nextEndpoints = state.endpoints;
      if (hasQuotaNumbers) {
        nextEndpoints = pruneEndpointsMap(
          {
            ...state.endpoints,
            [key]: {
              endpoint,
              method: event.method,
              limit: snap.limit,
              remaining: snap.remaining,
              resetAtMs: snap.resetAtMs,
              updatedAtMs: event.nowMs,
            },
          },
          event.nowMs,
        );
      }

      if (event.status === 429 || snap.isRateLimited) {
        const fallbackReset =
          snap.retryAfterMs !== null && snap.retryAfterMs > 0
            ? event.nowMs + snap.retryAfterMs
            : event.nowMs + DEFAULT_429_BLOCK_FALLBACK_MS;
        const resetAtMs =
          snap.resetAtMs !== null && snap.resetAtMs > event.nowMs ? snap.resetAtMs : fallbackReset;

        set({
          endpoints: nextEndpoints,
          lastBlocked: {
            endpoint,
            resetAtMs,
            atMs: event.nowMs,
            retryAfterMs: snap.retryAfterMs,
          },
          // If server still returned 429, clear any stale local unblocked window so user sees the alert
          noRatelimitUntilMs:
            state.noRatelimitUntilMs !== null && state.noRatelimitUntilMs > event.nowMs
              ? null
              : state.noRatelimitUntilMs,
        });
        return;
      }

      if (hasQuotaNumbers) {
        set({endpoints: nextEndpoints});
      }
    },

    syncTokenStatus: async (params, options = {}) => {
      const epoch = contextEpoch;
      const accountKey = buildRateLimitAccountKey(params);
      const eligible = accountKey === get().activeAccountKey;
      const token = params.token?.trim() ?? '';
      if (!eligible || !accountKey || !token) {
        return null;
      }

      const nowMs = Date.now();
      const state = get();
      if (
        !options.force &&
        state.lastSyncedAtMs !== null &&
        nowMs - state.lastSyncedAtMs < SYNC_THROTTLE_MS &&
        !(state.lastBlocked && state.lastBlocked.resetAtMs > nowMs)
      ) {
        return null;
      }

      if (inFlightSyncPromise && inFlightSyncKey === accountKey) {
        return inFlightSyncPromise;
      }

      const task = (async (): Promise<QueryTokenStatus | null> => {
        set({checking: true});
        try {
          const client = new ScreepsApiClient({
            serverUrl: params.serverUrl,
            token,
            timeoutMs: 12_000,
          });
          const status = await client.queryToken();
          if (epoch !== contextEpoch || get().activeAccountKey !== accountKey) {
            return null;
          }

          if (status.isNoRateLimitActive) {
            set({
              noRatelimitUntilMs: status.noRatelimitUntilMs,
              tokenFull: status.full,
              lastBlocked: null,
              endpoints: {},
              lastSyncedAtMs: Date.now(),
              checking: false,
            });
          } else {
            set({
              noRatelimitUntilMs: status.noRatelimitUntilMs,
              tokenFull: status.full,
              lastSyncedAtMs: Date.now(),
              checking: false,
            });
          }
          return status;
        } catch {
          if (epoch === contextEpoch && get().activeAccountKey === accountKey) {
            set({checking: false});
          }
          return null;
        } finally {
          if (epoch === contextEpoch && inFlightSyncKey === accountKey) {
            inFlightSyncKey = null;
            inFlightSyncPromise = null;
          }
        }
      })();

      inFlightSyncKey = accountKey;
      inFlightSyncPromise = task;
      return task;
    },

    openNoRateLimitFlow: async params => {
      const epoch = contextEpoch;
      const accountKey = buildRateLimitAccountKey(params);
      const eligible = accountKey === get().activeAccountKey;
      const token = params.token?.trim() ?? '';
      if (!eligible || !accountKey || !token || get().openingBrowser) {
        return false;
      }

      let targetUrl: string;
      try {
        targetUrl = buildNoRateLimitUrl(token);
      } catch {
        return false;
      }

      pendingPostBrowserVerify = true;
      pendingPostBrowserAccountKey = accountKey;
      pendingUnlockCallback = params.onUnlocked ?? null;
      set({openingBrowser: true});

      let result: WebBrowser.WebBrowserResult | null = null;
      try {
        result = await WebBrowser.openBrowserAsync(targetUrl, {
          presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
          dismissButtonStyle: 'done',
          enableBarCollapsing: true,
        });
      } catch {
        if (epoch !== contextEpoch) return false;
        clearPendingBrowserFlow();
        if (epoch === contextEpoch && get().activeAccountKey === accountKey) {
          set({openingBrowser: false});
        }
        return false;
      }

      if (epoch === contextEpoch && get().activeAccountKey === accountKey) {
        set({openingBrowser: false});
      }

      if (epoch !== contextEpoch) return false;
      // On Android Chrome Custom Tabs, openBrowserAsync resolves immediately with type === 'opened';
      // keep pendingPostBrowserVerify armed so AppState foreground return verifies automatically.
      if (result?.type === WebBrowser.WebBrowserResultType.OPENED) {
        return false;
      }

      const callback = pendingUnlockCallback ?? undefined;
      clearPendingBrowserFlow();
      return verifyAfterBrowserReturn(params, accountKey, callback);
    },

    handleAppForeground: async params => {
      const accountKey = buildRateLimitAccountKey(params);
      const eligible = accountKey === get().activeAccountKey;
      if (!eligible || !accountKey) {
        return;
      }

      if (pendingPostBrowserVerify && pendingPostBrowserAccountKey === accountKey) {
        const callback = pendingUnlockCallback ?? undefined;
        clearPendingBrowserFlow();
        await verifyAfterBrowserReturn(params, accountKey, callback);
        return;
      }

      const state = get();
      const nowMs = Date.now();
      const hasActiveBlock = Boolean(state.lastBlocked && state.lastBlocked.resetAtMs > nowMs);
      const isStale =
        state.lastSyncedAtMs === null || nowMs - state.lastSyncedAtMs >= FOREGROUND_RESYNC_MS;
      if (hasActiveBlock || isStale) {
        await get().syncTokenStatus(params);
      }
    },
  };
});
