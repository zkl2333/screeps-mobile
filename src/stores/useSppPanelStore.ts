import {create} from 'zustand';

import {createAccountBuckets, type AccountState} from '@core/account-buckets';
import type {AuthMode} from '@core/auth-session';
import {normalizeCacheServerUrl} from '@core/cache-keys';
import {runSppShardBatchFetch} from '@core/spp-aggregate';
import {
  createDemoSppSegmentRaw,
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
  /** Optional per-Shard tick map used in demo mode for All-Shard refresh. */
  demoShardTicks?: Record<string, number> | null;
  /** Only used in demo mode to pick localized built-in demo content. */
  demoLocale?: 'zh-Hans' | 'en';
}

export interface SppFetchOptions {
  shard?: string;
  force?: boolean;
}

export interface SppAllFetchOptions {
  force?: boolean;
}

export type SppViewMode = 'all' | 'shard';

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
  /** In-memory panel view mode ('all' shows aggregated cards when >= 2 Shards). */
  viewMode: SppViewMode;
  snapshots: Record<string, SppStoredSnapshot>;
  loadingKeys: Record<string, boolean>;
  requestSeq: Record<string, number>;
  allBatchLoading: boolean;
  allBatchRateLimited: boolean;
  allBatchError: string | null;
  batchSeq: number;
}

interface SppState extends AccountState<SppBucket> {
  setActiveTab: (tab: 'empire' | 'panel') => void;
  setViewMode: (mode: SppViewMode) => void;
  setEnabled: (enabled: boolean) => Promise<void>;
  setSegment: (segment: number) => Promise<boolean>;
  fetchSegment: (
    params: SppRequestParams,
    options?: SppFetchOptions,
  ) => Promise<SppStoredSnapshot | null>;
  fetchAllShards: (
    params: SppRequestParams,
    shards: readonly string[],
    options?: SppAllFetchOptions,
  ) => Promise<Record<string, SppStoredSnapshot>>;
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

let globalBatchSeq = 0;

function emptyBucket(): SppBucket {
  globalBatchSeq += 1;
  return {
    enabled: DEFAULT_CONFIG.enabled,
    segment: DEFAULT_CONFIG.segment,
    configLoaded: false,
    activeTab: 'empire',
    viewMode: 'all',
    snapshots: {},
    loadingKeys: {},
    requestSeq: {},
    allBatchLoading: false,
    allBatchRateLimited: false,
    allBatchError: null,
    batchSeq: globalBatchSeq,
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

    setViewMode: mode => {
      const account = scope();
      if (!account) return;
      const next: SppViewMode = mode === 'shard' ? 'shard' : 'all';
      if (account.get().viewMode !== next) {
        account.set({viewMode: next});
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
      if (!next.enabled) {
        globalBatchSeq += 1;
      }
      account.set({
        enabled: next.enabled,
        segment: next.segment,
        configLoaded: true,
        ...(next.enabled
          ? {}
          : {
              activeTab: 'empire',
              allBatchLoading: false,
              allBatchRateLimited: false,
              allBatchError: null,
              batchSeq: globalBatchSeq,
            }),
      });
      persistConfig(account.key, next);
    },

    setSegment: async input => {
      const segment = normalizeSppSegmentNumber(input);
      if (segment === null) return false;
      const account = scope();
      if (!account) return false;
      configLoadSeq += 1;
      globalBatchSeq += 1;
      const next: SppPanelConfig = {
        enabled: account.get().enabled,
        segment,
      };
      account.set({
        segment,
        configLoaded: true,
        allBatchLoading: false,
        allBatchRateLimited: false,
        allBatchError: null,
        batchSeq: globalBatchSeq,
      });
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
        const demoTick = params.demoTick ?? params.demoShardTicks?.[shard] ?? undefined;
        const raw = createDemoSppSegmentRaw(
          shard,
          demoTick,
          params.demoLocale ?? 'en',
        );
        rawChars = raw ? raw.length : 0;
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

    fetchAllShards: async (params, rawShards, options = {}) => {
      const account = scope(params);
      if (!account) return {};
      if (params.mode !== 'demo' && params.mode !== 'live') return {};

      const cleanShards: string[] = [];
      const seen = new Set<string>();
      for (const rawShard of rawShards) {
        const trimmed = typeof rawShard === 'string' ? rawShard.trim() : '';
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        cleanShards.push(trimmed);
      }
      if (cleanShards.length === 0) return {};

      const key = account.key;
      const current = account.get();
      const segment = normalizeSppSegmentNumber(current.segment) ?? SPP_RECOMMENDED_SEGMENT;
      const server = normalizeCacheServerUrl(params.serverUrl);
      const force = options.force === true;
      const now = Date.now();
      const resultMap: Record<string, SppStoredSnapshot> = {};

      if (params.mode === 'demo') {
        globalBatchSeq += 1;
        const myBatchSeq = globalBatchSeq;
        const nextSnapshots: Record<string, SppStoredSnapshot> = {};
        const nextLoading: Record<string, boolean> = {};
        const nextSeqs: Record<string, number> = {};
        for (const shard of cleanShards) {
          const snapshotKey = buildSppSnapshotKey(server, shard, segment);
          const demoTick = params.demoTick ?? params.demoShardTicks?.[shard] ?? undefined;
          const raw = createDemoSppSegmentRaw(shard, demoTick, params.demoLocale ?? 'en');
          const rawChars = raw ? raw.length : 0;
          const parse = parseSppSegmentData(raw);
          const nextSnapshot: SppStoredSnapshot = {
            key: snapshotKey,
            shard,
            segment,
            parse,
            fetchedAt: now,
            error: null,
            errorStatus: null,
            errorAt: null,
            rawChars,
          };
          nextSnapshots[snapshotKey] = nextSnapshot;
          nextLoading[snapshotKey] = false;
          nextSeqs[snapshotKey] = (current.requestSeq[snapshotKey] ?? 0) + 1;
          resultMap[shard] = nextSnapshot;
        }
        account.set(state => ({
          snapshots: {...state.snapshots, ...nextSnapshots},
          loadingKeys: {...state.loadingKeys, ...nextLoading},
          requestSeq: {...state.requestSeq, ...nextSeqs},
          allBatchLoading: false,
          allBatchRateLimited: false,
          allBatchError: null,
          batchSeq: myBatchSeq,
        }));
        return resultMap;
      }

      const shardsToFetch: string[] = [];
      for (const shard of cleanShards) {
        const snapshotKey = buildSppSnapshotKey(server, shard, segment);
        const existing = current.snapshots[snapshotKey];
        if (
          !force &&
          existing &&
          existing.parse !== null &&
          existing.fetchedAt !== null &&
          existing.error === null &&
          now - existing.fetchedAt < SPP_PANEL_TTL_MS
        ) {
          resultMap[shard] = existing;
        } else {
          shardsToFetch.push(shard);
        }
      }

      if (shardsToFetch.length === 0) {
        account.set({
          allBatchLoading: false,
          allBatchRateLimited: false,
          allBatchError: null,
        });
        return resultMap;
      }

      globalBatchSeq += 1;
      const myBatchSeq = globalBatchSeq;
      const shardSeqs: Record<string, number> = {};
      account.set(state => {
        const nextSeqs = {...state.requestSeq};
        const nextLoading = {...state.loadingKeys};
        for (const shard of shardsToFetch) {
          const snapshotKey = buildSppSnapshotKey(server, shard, segment);
          const nextSeq = (nextSeqs[snapshotKey] ?? 0) + 1;
          nextSeqs[snapshotKey] = nextSeq;
          nextLoading[snapshotKey] = true;
          shardSeqs[shard] = nextSeq;
        }
        return {
          requestSeq: nextSeqs,
          loadingKeys: nextLoading,
          allBatchLoading: true,
          allBatchRateLimited: false,
          allBatchError: null,
          batchSeq: myBatchSeq,
        };
      });

      const client = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });

      type ShardBatchOutcome = {
        snapshot?: SppStoredSnapshot;
        error?: string;
        status?: number | null;
      };

      const isBatchStillValid = () => {
        if (read().activeAccountKey !== key) return false;
        const accountNow = scope();
        if (!accountNow || accountNow.key !== key) return false;
        const latest = accountNow.get();
        return latest.segment === segment && latest.batchSeq === myBatchSeq;
      };

      const batchResult = await runSppShardBatchFetch<ShardBatchOutcome>({
        shards: shardsToFetch,
        concurrency: 2,
        isRateLimitedResult: outcome => outcome.status === 429,
        fetchOne: async shard => {
          if (!isBatchStillValid()) {
            return {};
          }
          const snapshotKey = buildSppSnapshotKey(server, shard, segment);
          const expectedShardSeq = shardSeqs[shard];

          let parse: SppParseResult | null = null;
          let rawChars = 0;
          let errorMsg: string | null = null;
          let errorStatus: number | null = null;

          try {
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

          const activeState = read();
          if (activeState.activeAccountKey !== key) return {status: errorStatus};
          const accountNow = scope();
          if (!accountNow || accountNow.key !== key) return {status: errorStatus};
          const latest = accountNow.get();
          if (
            latest.segment !== segment ||
            latest.batchSeq !== myBatchSeq ||
            (latest.requestSeq[snapshotKey] ?? 0) !== expectedShardSeq
          ) {
            return {status: errorStatus};
          }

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
            resultMap[shard] = nextSnapshot;
            return {snapshot: nextSnapshot, status: null};
          }

          const errorAt = Date.now();
          const previous = latest.snapshots[snapshotKey];
          const nextSnapshot: SppStoredSnapshot =
            previous && previous.parse !== null
              ? {
                  ...previous,
                  error: errorMsg ?? 'Request failed',
                  errorStatus,
                  errorAt,
                }
              : {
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
            snapshots: {...state.snapshots, [snapshotKey]: nextSnapshot},
            loadingKeys: {...state.loadingKeys, [snapshotKey]: false},
          }));
          resultMap[shard] = nextSnapshot;
          return {
            snapshot: nextSnapshot,
            error: nextSnapshot.error ?? undefined,
            status: errorStatus,
          };
        },
      });

      let firstNonRateLimitError: string | null = null;
      for (const item of batchResult.results) {
        if (item.status === 'fulfilled' && item.value?.error) {
          if (!firstNonRateLimitError) {
            firstNonRateLimitError = `${item.shard}: ${item.value.error}`;
          }
        } else if (item.status === 'error') {
          if (!firstNonRateLimitError) {
            const msg =
              item.error instanceof Error
                ? item.error.message
                : item.error
                  ? String(item.error)
                  : 'Request failed';
            firstNonRateLimitError = `${item.shard}: ${msg}`;
          }
        }
      }

      // Always clear loading flags we initiated (even if rate-limited or superseded),
      // while only writing batch-level status when this batch is still current.
      account.set(state => {
        const nextLoading = {...state.loadingKeys};
        let loadingChanged = false;
        for (const shard of shardsToFetch) {
          const snapshotKey = buildSppSnapshotKey(server, shard, segment);
          if ((state.requestSeq[snapshotKey] ?? 0) === shardSeqs[shard] && nextLoading[snapshotKey]) {
            nextLoading[snapshotKey] = false;
            loadingChanged = true;
          }
        }
        const stillCurrent =
          read().activeAccountKey === key &&
          state.segment === segment &&
          state.batchSeq === myBatchSeq;
        if (!stillCurrent) {
          return loadingChanged ? {loadingKeys: nextLoading} : {};
        }
        return {
          ...(loadingChanged ? {loadingKeys: nextLoading} : {}),
          allBatchLoading: false,
          allBatchRateLimited: batchResult.rateLimited,
          allBatchError: batchResult.rateLimited ? null : firstNonRateLimitError,
        };
      });

      return resultMap;
    },

    testReadCurrentShard: (params, options = {}) =>
      read().fetchSegment(params, {shard: options.shard, force: true}),
  };
});
