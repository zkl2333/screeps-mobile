import {create} from 'zustand';

import {createAccountBuckets, type AccountState} from '@core/account-buckets';
import type {AuthMode} from '@core/auth-session';
import {normalizeCacheServerUrl} from '@core/cache-keys';
import {
  createDemoSppPayload,
  normalizeSppSegmentNumber,
  parseSppSegmentData,
  SPP_RECOMMENDED_SEGMENT,
  type SppParseResult,
} from '@core/spp-panel';
import {ScreepsApiClient, ScreepsApiError} from '@core/screeps-api';
import {
  deleteSppPanelConfig,
  loadSppPanelConfig,
  saveSppPanelConfig,
  type SppPanelConfig,
} from '@/storage/secure-storage';

/** Cache TTL: 30 seconds, never polled in the background. */
export const SPP_PANEL_TTL_MS = 30_000;

export interface SppRequestParams {
  mode: AuthMode;
  profileId?: string | null;
  serverUrl: string;
  token?: string | null;
  defaultShard?: string;
  /** Only used in demo mode to build the built-in snapshot tick. */
  demoTick?: number | null;
  /** Only used in demo mode to pick localized built-in demo content. */
  demoLocale?: 'zh-Hans' | 'en';
}

export interface SppFetchOptions {
  shard?: string;
  force?: boolean;
}

export interface SppStoredSnapshot {
  /** `${normalizedServerUrl}|${shard}|${segment}` */
  key: string;
  shard: string;
  segment: number;
  /** Last successful HTTP response parse (may still be a non-ok SPP status). */
  parse: SppParseResult | null;
  fetchedAt: number | null;
  /** Last fetch failure; when present alongside `parse`, the cached snapshot is retained. */
  error: string | null;
  errorStatus: number | null;
  errorAt: number | null;
  rawChars: number;
}

interface SppBucket {
  enabled: boolean;
  segment: number;
  configLoaded: boolean;
  /** In-memory active tab on Overview; resets to 'empire' on disable/account drop. */
  activeTab: 'empire' | 'panel';
  snapshots: Record<string, SppStoredSnapshot>;
  loadingKeys: Record<string, boolean>;
  requestSeq: Record<string, number>;
}

interface SppState extends AccountState<SppBucket> {
  setActiveTab: (tab: 'empire' | 'panel') => void;
  setEnabled: (enabled: boolean) => Promise<void>;
  setSegment: (segment: number) => Promise<boolean>;
  fetchSegment: (
    params: SppRequestParams,
    options?: SppFetchOptions,
  ) => Promise<SppStoredSnapshot | null>;
  testReadCurrentShard: (
    params: SppRequestParams,
    options?: {shard?: string},
  ) => Promise<SppStoredSnapshot | null>;
  removeAccountData: (key: string) => Promise<void>;
}

const DEFAULT_CONFIG: SppPanelConfig = {
  enabled: false,
  segment: SPP_RECOMMENDED_SEGMENT,
};

export function buildSppSnapshotKey(
  serverUrl: string,
  shard: string,
  segment: number,
): string {
  const server = normalizeCacheServerUrl(serverUrl) || 'unknown';
  const cleanShard = typeof shard === 'string' && shard.trim() ? shard.trim() : 'shard0';
  return `${server}|${cleanShard}|${segment}`;
}

function emptyBucket(): SppBucket {
  return {
    enabled: DEFAULT_CONFIG.enabled,
    segment: DEFAULT_CONFIG.segment,
    configLoaded: false,
    activeTab: 'empire',
    snapshots: {},
    loadingKeys: {},
    requestSeq: {},
  };
}

// Session-level config cache so switching back to a profile applies instantly
// (while the safe zero-footprint default is used on cold start).
const configCache = new Map<string, SppPanelConfig>();
let configLoadSeq = 0;

export const useSppPanelStore = create<SppState>((write, read) => {
  const {initial, scope} = createAccountBuckets(emptyBucket, read, write);

  function applyLoadedConfig(key: string, config: SppPanelConfig): void {
    const state = read();
    if (state.activeAccountKey !== key) return;
    const account = scope();
    if (!account || account.key !== key) return;
    if (account.get().configLoaded) return;
    configCache.set(key, config);
    account.set({
      enabled: config.enabled,
      segment: config.segment,
      configLoaded: true,
    });
  }

  function persistConfig(key: string, config: SppPanelConfig): void {
    configCache.set(key, config);
    void saveSppPanelConfig(key, config).catch(() => undefined);
  }

  return {
    ...initial,

    setActiveTab: tab => {
      const account = scope();
      if (!account) return;
      const next = tab === 'panel' && account.get().enabled ? 'panel' : 'empire';
      if (account.get().activeTab !== next) {
        account.set({activeTab: next});
      }
    },

    activateAccount: (key, initialShard) => {
      configLoadSeq += 1;
      const seq = configLoadSeq;
      initial.activateAccount(key, initialShard);
      if (!key) return;
      const cached = configCache.get(key);
      if (cached) {
        applyLoadedConfig(key, cached);
        return;
      }
      if (read().activeAccountKey !== key) return;
      void loadSppPanelConfig(key)
        .then(config => {
          if (seq !== configLoadSeq) return;
          if (read().activeAccountKey !== key) return;
          const resolved = config ?? DEFAULT_CONFIG;
          configCache.set(key, resolved);
          applyLoadedConfig(key, resolved);
        })
        .catch(() => {
          if (seq !== configLoadSeq) return;
          if (read().activeAccountKey !== key) return;
          const account = scope();
          if (account && account.key === key) {
            account.set({configLoaded: true});
          }
        });
    },

    // Called on logout and profile deletion: drop in-memory bucket + cache only.
    dropAccount: key => {
      configLoadSeq += 1;
      initial.dropAccount(key);
    },

    reset: shard => {
      configLoadSeq += 1;
      initial.reset(shard);
    },

    removeAccountData: async key => {
      const trimmed = typeof key === 'string' ? key.trim() : '';
      if (!trimmed) return;
      configCache.delete(trimmed);
      await deleteSppPanelConfig(trimmed).catch(() => undefined);
    },

    setEnabled: async enabled => {
      const account = scope();
      if (!account) return;
      configLoadSeq += 1;
      const next: SppPanelConfig = {
        enabled: enabled === true,
        segment: normalizeSppSegmentNumber(account.get().segment) ?? SPP_RECOMMENDED_SEGMENT,
      };
      account.set({
        enabled: next.enabled,
        segment: next.segment,
        configLoaded: true,
        ...(next.enabled ? {} : {activeTab: 'empire'}),
      });
      persistConfig(account.key, next);
    },

    setSegment: async input => {
      const segment = normalizeSppSegmentNumber(input);
      if (segment === null) return false;
      const account = scope();
      if (!account) return false;
      configLoadSeq += 1;
      const next: SppPanelConfig = {
        enabled: account.get().enabled,
        segment,
      };
      account.set({segment, configLoaded: true});
      persistConfig(account.key, next);
      return true;
    },

    fetchSegment: async (params, options = {}) => {
      const account = scope(params);
      if (!account) return null;
      const key = account.key;
      const current = account.get();
      const segment = normalizeSppSegmentNumber(current.segment) ?? SPP_RECOMMENDED_SEGMENT;
      const rawShard =
        options.shard ??
        params.defaultShard ??
        'shard0';
      const shard = String(rawShard ?? '').trim() || 'shard0';
      const server = normalizeCacheServerUrl(params.serverUrl);
      const snapshotKey = buildSppSnapshotKey(server, shard, segment);
      const existing = current.snapshots[snapshotKey];
      const now = Date.now();
      const force = options.force === true;
      if (
        !force &&
        existing &&
        existing.parse !== null &&
        existing.fetchedAt !== null &&
        existing.error === null &&
        now - existing.fetchedAt < SPP_PANEL_TTL_MS
      ) {
        return existing;
      }

      if (params.mode !== 'demo' && params.mode !== 'live') return null;

      const seq = (current.requestSeq[snapshotKey] ?? 0) + 1;
      account.set(state => ({
        requestSeq: {...state.requestSeq, [snapshotKey]: seq},
        loadingKeys: {...state.loadingKeys, [snapshotKey]: true},
      }));

      let parse: SppParseResult | null = null;
      let rawChars = 0;
      let errorMsg: string | null = null;
      let errorStatus: number | null = null;

      if (params.mode === 'demo') {
        const payload = createDemoSppPayload(
          shard,
          params.demoTick ?? undefined,
          params.demoLocale ?? 'en',
        );
        const raw = JSON.stringify(payload);
        rawChars = raw.length;
        parse = parseSppSegmentData(raw);
      } else {
        try {
          const client = new ScreepsApiClient({
            serverUrl: params.serverUrl,
            token: params.token ?? undefined,
          });
          const raw = await client.getMemorySegment({segment, shard});
          rawChars = raw ? raw.length : 0;
          parse = parseSppSegmentData(raw);
        } catch (err: any) {
          errorMsg = err?.message ? String(err.message) : 'Request failed';
          errorStatus =
            err instanceof ScreepsApiError
              ? err.status
              : typeof err?.status === 'number'
                ? err.status
                : null;
        }
      }

      // Discard late responses after an account switch, deletion, or segment change.
      const clearOwnLoading = () => {
        account.set(state => {
          if ((state.requestSeq[snapshotKey] ?? 0) !== seq) return {};
          return {loadingKeys: {...state.loadingKeys, [snapshotKey]: false}};
        });
        return null;
      };
      const activeState = read();
      if (activeState.activeAccountKey !== key) return clearOwnLoading();
      const accountNow = scope();
      if (!accountNow || accountNow.key !== key) return clearOwnLoading();
      const latest = accountNow.get();
      if ((latest.requestSeq[snapshotKey] ?? 0) !== seq) return clearOwnLoading();
      if (latest.segment !== segment) return clearOwnLoading();

      if (parse !== null) {
        const nextSnapshot: SppStoredSnapshot = {
          key: snapshotKey,
          shard,
          segment,
          parse,
          fetchedAt: Date.now(),
          error: null,
          errorStatus: null,
          errorAt: null,
          rawChars,
        };
        accountNow.set(state => ({
          snapshots: {...state.snapshots, [snapshotKey]: nextSnapshot},
          loadingKeys: {...state.loadingKeys, [snapshotKey]: false},
        }));
        return nextSnapshot;
      }

      const errorAt = Date.now();
      const previous = latest.snapshots[snapshotKey];
      if (previous && previous.parse !== null) {
        // Keep the last successful snapshot on network / 429 failures.
        const preserved: SppStoredSnapshot = {
          ...previous,
          error: errorMsg ?? 'Request failed',
          errorStatus,
          errorAt,
        };
        accountNow.set(state => ({
          snapshots: {...state.snapshots, [snapshotKey]: preserved},
          loadingKeys: {...state.loadingKeys, [snapshotKey]: false},
        }));
        return preserved;
      }
      const failed: SppStoredSnapshot = {
        key: snapshotKey,
        shard,
        segment,
        parse: null,
        fetchedAt: previous?.fetchedAt ?? null,
        error: errorMsg ?? 'Request failed',
        errorStatus,
        errorAt,
        rawChars: previous?.rawChars ?? 0,
      };
      accountNow.set(state => ({
        snapshots: {...state.snapshots, [snapshotKey]: failed},
        loadingKeys: {...state.loadingKeys, [snapshotKey]: false},
      }));
      return failed;
    },

    testReadCurrentShard: (params, options = {}) =>
      read().fetchSegment(params, {shard: options.shard, force: true}),
  };
});
