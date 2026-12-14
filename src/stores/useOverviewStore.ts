import {createAccountBuckets, isOverviewMatchingAccount, type AccountState} from '@core/account-buckets';
import {create} from 'zustand';

import {t} from '@core/i18n';
import {
  createDemoOverviewSnapshot,
  createDemoOverviewStatsRawPayload,
} from '@core/mock-data';
import {
  collectOfficialOverview,
  type OverviewSnapshot,
} from '@core/overview';
import {ScreepsApiClient, type ScreepsUserOverviewResponse} from '@core/screeps-api';
import type {
  NormalizedStatSeries,
  OfficialStatKey,
  OverviewInterval,
} from '@core/stats-chart';
import {normalizeOverviewSeries} from '@core/stats-chart';
import {
  getCachedOverviewSnapshot,
  getCachedOverviewStats,
  overviewSnapshotCache,
  overviewStatsCache,
  registerCacheClearHook,
  setCachedOverviewSnapshot,
  setCachedOverviewStats,
} from '@/utils/cache-manager';

export type RoomViewMode = 'grid' | 'list';

function statsCacheKey(statName: OfficialStatKey, interval: OverviewInterval): string {
  return `${statName}:${interval}`;
}

interface OverviewBucket {
  overview: OverviewSnapshot | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  selectedShard: string;
  lastLiveContext: {serverUrl: string; profileId: string} | null;
  statsStatName: OfficialStatKey;
  statsInterval: OverviewInterval;
  statsSeries: NormalizedStatSeries | null;
  statsCache: Record<string, NormalizedStatSeries>;
  statsRawCache: Record<string, ScreepsUserOverviewResponse>;
  statsLoading: boolean;
  statsError: string | null;
}

interface OverviewState extends AccountState<OverviewBucket> {
  roomViewMode: RoomViewMode;
  setSelectedShard: (shard: string) => void;
  setRoomViewMode: (mode: RoomViewMode) => void;
  seedFromCache: (params: {
    serverUrl: string;
    profileId?: string | null;
    userId?: string | null;
    mode: 'live' | 'demo';
  }) => {overviewSeeded: boolean; statsSeeded: boolean};
  loadDemoOverview: () => void;
  refreshOverview: (
    params: {
      serverUrl: string;
      token: string;
      defaultShard: string;
      profileId?: string | null;
      userId?: string | null;
      mode: 'live' | 'demo';
    },
    options?: {isPullToRefresh?: boolean; force?: boolean},
  ) => Promise<OverviewSnapshot | null>;
  fetchStatsSeries: (
    params: {profileId?: string | null; serverUrl: string; token: string; mode: 'live' | 'demo'},
    statName?: OfficialStatKey,
    interval?: OverviewInterval,
    force?: boolean,
  ) => Promise<void>;
  applyLocalCpuShards: (cpuShard: Record<string, number>, updatedTime?: number, profileId?: string | null) => void;
}

const emptyBucket = (): OverviewBucket => ({
  overview: null,
  loading: false,
  refreshing: false,
  error: null,
  selectedShard: 'all',
  lastLiveContext: null,
  statsStatName: 'energyHarvested',
  statsInterval: 8,
  statsSeries: null,
  statsCache: {},
  statsRawCache: {},
  statsLoading: false,
  statsError: null,
});

export const useOverviewStore = create<OverviewState>((write, read) => {
  const {initial, scope} = createAccountBuckets(emptyBucket, read, write);
  return {
    ...initial,
    roomViewMode: 'grid',

    setSelectedShard: shard =>
      scope()?.set(state => {
        const key = statsCacheKey(state.statsStatName, state.statsInterval);
        const raw = state.statsRawCache[key];
        if (!raw) return {selectedShard: shard};
        const nextSeries = normalizeOverviewSeries(
          raw,
          state.statsStatName,
          state.statsInterval,
          shard,
        );
        return {
          selectedShard: shard,
          statsSeries: nextSeries,
          statsCache: {...state.statsCache, [`${key}:${shard}`]: nextSeries},
        };
      }),

    setRoomViewMode: roomViewMode => write({roomViewMode}),

    seedFromCache: params => {
      if (params.mode !== 'live') {
        return {overviewSeeded: false, statsSeeded: false};
      }
      const account = scope(params);
      if (!account) {
        return {overviewSeeded: false, statsSeeded: false};
      }
      const {get, set} = account;
      const profileKey = account.key;
      const state = get();
      const patch: Partial<OverviewBucket> = {};
      let overviewSeeded = false;
      let statsSeeded = false;

      const cachedOverview = getCachedOverviewSnapshot(params.serverUrl, profileKey);
      if (cachedOverview && isOverviewMatchingAccount(cachedOverview.value, params)) {
        overviewSeeded = true;
        patch.overview = cachedOverview.value;
        patch.loading = false;
        patch.refreshing = false;
        patch.error = null;
        patch.lastLiveContext = {serverUrl: params.serverUrl, profileId: profileKey};
      }

      const statName = state.statsStatName;
      const interval = state.statsInterval;
      const shardFilter = state.selectedShard;
      const cachedStats = getCachedOverviewStats(params.serverUrl, profileKey, statName, interval);
      if (cachedStats) {
        statsSeeded = true;
        const rawKey = statsCacheKey(statName, interval);
        const cacheKey = `${rawKey}:${shardFilter}`;
        const normalized = normalizeOverviewSeries(
          cachedStats.value,
          statName,
          interval,
          shardFilter,
        );
        patch.statsSeries = normalized;
        patch.statsRawCache = {...state.statsRawCache, [rawKey]: cachedStats.value};
        patch.statsCache = {...state.statsCache, [cacheKey]: normalized};
        patch.statsLoading = false;
        patch.statsError = null;
      }

      if (overviewSeeded || statsSeeded) {
        set(patch);
      }
      return {overviewSeeded, statsSeeded};
    },

    loadDemoOverview: () => {
      const account = scope({mode: 'demo'});
      if (!account) return;
      const {get, set} = account;
      const snap = createDemoOverviewSnapshot();
      const statName = get().statsStatName;
      const interval = get().statsInterval;
      const rawKey = statsCacheKey(statName, interval);
      const rawPayload = createDemoOverviewStatsRawPayload(statName, interval);
      const initialSeries = normalizeOverviewSeries(rawPayload, statName, interval, 'all');

      set({
        overview: snap,
        loading: false,
        refreshing: false,
        error: null,
        selectedShard: 'all',
        statsSeries: initialSeries,
        statsCache: {[`${rawKey}:all`]: initialSeries},
        statsRawCache: {[rawKey]: rawPayload},
        statsLoading: false,
        statsError: null,
      });
    },

    refreshOverview: async (params, options = {}) => {
      const account = scope(params);
      if (!account) return null;
      const {get, set, current} = account;
      account.start('overview');
      const {isPullToRefresh = false, force = false} = options;

      if (params.mode === 'demo') {
        if (isPullToRefresh) set({refreshing: true});
        read().loadDemoOverview();
        return get().overview;
      }

      const profileKey = account.key;
      set({lastLiveContext: {serverUrl: params.serverUrl, profileId: profileKey}});

      let seededFromCache = false;
      try {
        if (!isPullToRefresh && !force) {
          if (!overviewSnapshotCache.isHydrated()) {
            await overviewSnapshotCache.hydrate();
            if (!current()) return null;
          }
          const cached = getCachedOverviewSnapshot(params.serverUrl, profileKey);
          if (cached && isOverviewMatchingAccount(cached.value, params)) {
            seededFromCache = true;
            const currentState = get();
            if (
              currentState.overview !== cached.value ||
              currentState.loading ||
              currentState.refreshing ||
              currentState.error !== null
            ) {
              set({
                overview: cached.value,
                loading: false,
                refreshing: false,
                error: null,
              });
            }
            if (!cached.isStale) {
              if (!overviewStatsCache.isHydrated()) {
                await overviewStatsCache.hydrate();
                if (!current()) return null;
              }
              const statName = get().statsStatName;
              const interval = get().statsInterval;
              const cachedStats = getCachedOverviewStats(
                params.serverUrl,
                profileKey,
                statName,
                interval,
              );
              if (!get().statsSeries || cachedStats?.isStale) {
                void read().fetchStatsSeries(
                  {...params, profileId: profileKey},
                  statName,
                  interval,
                  Boolean(cachedStats?.isStale),
                );
              }
              return cached.value;
            }
          }
        }

        if (!seededFromCache) {
          set({
            loading: !get().overview && !isPullToRefresh,
            refreshing: isPullToRefresh,
            error: null,
          });
        }

        const api = new ScreepsApiClient({
          serverUrl: params.serverUrl,
          token: params.token,
        });
        const snapshot = await collectOfficialOverview(api, params.defaultShard);
        if (!current()) return null;

        if (!isOverviewMatchingAccount(snapshot, params)) {
          throw new Error(t('stores.overview.refreshFailed'));
        }
        setCachedOverviewSnapshot(params.serverUrl, profileKey, snapshot);

        set({
          overview: snapshot,
          loading: false,
          refreshing: false,
          error: null,
        });

        void read().fetchStatsSeries(
          {...params, profileId: profileKey},
          get().statsStatName,
          get().statsInterval,
          true,
        );
        return snapshot;
      } catch (err: any) {
        if (!current()) return null;
        if (seededFromCache) {
          // Keep stale snapshot visible on background revalidation error
          return null;
        }
        set({
          loading: false,
          refreshing: false,
          error: err?.message ? String(err.message) : t('stores.overview.refreshFailed'),
        });
        return null;
      }
    },

    fetchStatsSeries: async (params, nextStatName, nextInterval, force = false) => {
      const account = scope(params);
      if (!account) return;
      const {get, set, current} = account;
      account.start('stats');
      const profileKey = account.key;
      const statName = nextStatName ?? get().statsStatName;
      const interval = nextInterval ?? get().statsInterval;
      const shardFilter = get().selectedShard;
      const rawKey = statsCacheKey(statName, interval);
      const cacheKey = `${rawKey}:${shardFilter}`;

      set({statsStatName: statName, statsInterval: interval, statsError: null});

      if (params.mode === 'demo') {
        const existingRaw = get().statsRawCache[rawKey];
        const rawPayload = existingRaw && !force
          ? existingRaw
          : createDemoOverviewStatsRawPayload(statName, interval);
        const series = normalizeOverviewSeries(rawPayload, statName, interval, shardFilter);
        set(state => ({
          statsSeries: series,
          statsRawCache: {...state.statsRawCache, [rawKey]: rawPayload},
          statsCache: {...state.statsCache, [cacheKey]: series},
          statsLoading: false,
          statsError: null,
        }));
        return;
      }

      const cachedRaw = get().statsRawCache[rawKey];
      if (cachedRaw && !force) {
        const normalized = normalizeOverviewSeries(cachedRaw, statName, interval, shardFilter);
        set(state => ({
          statsSeries: normalized,
          statsCache: {...state.statsCache, [cacheKey]: normalized},
          statsLoading: false,
          statsError: null,
        }));
        return;
      }

      const cached = get().statsCache[cacheKey];
      if (cached && !force) {
        set({statsSeries: cached, statsLoading: false, statsError: null});
        return;
      }

      if (!overviewStatsCache.isHydrated()) {
        await overviewStatsCache.hydrate();
        if (!current()) return;
      }

      const activeShardBeforeFetch = get().selectedShard;
      const activeCacheKeyBeforeFetch = `${rawKey}:${activeShardBeforeFetch}`;
      const cachedDisk = getCachedOverviewStats(params.serverUrl, profileKey, statName, interval);
      if (cachedDisk) {
        const normalizedDisk = normalizeOverviewSeries(
          cachedDisk.value,
          statName,
          interval,
          activeShardBeforeFetch,
        );
        set(state => ({
          statsSeries: normalizedDisk,
          statsRawCache: {...state.statsRawCache, [rawKey]: cachedDisk.value},
          statsCache: {...state.statsCache, [activeCacheKeyBeforeFetch]: normalizedDisk},
          statsLoading: false,
          statsError: null,
        }));
        if (!force && !cachedDisk.isStale) {
          return;
        }
      }

      const currentSeries = get().statsSeries;
      const hasMatchingSeries = Boolean(
        currentSeries &&
          currentSeries.statName === statName &&
          currentSeries.interval === interval,
      );
      if (!hasMatchingSeries) {
        set({statsLoading: true, statsError: null});
      }

      try {
        const api = new ScreepsApiClient({
          serverUrl: params.serverUrl,
          token: params.token,
        });
        const payload = await api.getUserOverview(interval, statName);
        if (!current()) return;
        setCachedOverviewStats(params.serverUrl, profileKey, statName, interval, payload);
        const activeShardFilter = get().selectedShard;
        const normalized = normalizeOverviewSeries(payload, statName, interval, activeShardFilter);
        const activeCacheKey = `${rawKey}:${activeShardFilter}`;
        set(state => {
          const nextRawCache = {...state.statsRawCache, [rawKey]: payload};
          const nextCache = {...state.statsCache, [activeCacheKey]: normalized};
          return {
            statsSeries: normalized,
            statsRawCache: nextRawCache,
            statsCache: nextCache,
            statsLoading: false,
            statsError: null,
          };
        });
      } catch (err: any) {
        if (!current()) return;
        if (hasMatchingSeries) {
          set({statsLoading: false});
          return;
        }
        set({
          statsLoading: false,
          statsError: err?.message ? String(err.message) : t('stores.overview.statsFetchFailed'),
        });
      }
    },

    applyLocalCpuShards: (cpuShard, updatedTime = Date.now(), profileId) => {
      scope(profileId ? {mode: 'live', profileId} : undefined)?.set(state => {
        const {lastLiveContext} = state;
        if (!state.overview) return state;
        const nextOverview: OverviewSnapshot = {
          ...state.overview,
          account: {
            ...state.overview.account,
            cpuShard: {...cpuShard},
            cpuShardUpdatedTime: updatedTime,
          },
        };
        if (lastLiveContext) {
          setCachedOverviewSnapshot(
            lastLiveContext.serverUrl,
            lastLiveContext.profileId,
            nextOverview,
          );
        }
        return {
          overview: nextOverview,
        };
      });
    },
  };
});

registerCacheClearHook('snapshots', () => {
  useOverviewStore.setState(state => ({
    lastLiveContext: null,
    statsRawCache: {},
    statsCache: {},
    buckets: Object.fromEntries(Object.entries(state.buckets).map(([key, bucket]) =>
      [key, {...bucket, lastLiveContext: null, statsRawCache: {}, statsCache: {}}],
    )),
  }));
});
