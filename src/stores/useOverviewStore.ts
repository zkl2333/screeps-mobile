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
  overviewSnapshotCache,
  registerCacheClearHook,
  setCachedOverviewSnapshot,
} from '@/utils/cache-manager';

export type RoomViewMode = 'grid' | 'list';

function statsCacheKey(statName: OfficialStatKey, interval: OverviewInterval): string {
  return `${statName}:${interval}`;
}

interface OverviewState {
  overview: OverviewSnapshot | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  selectedShard: string;
  roomViewMode: RoomViewMode;
  statsStatName: OfficialStatKey;
  statsInterval: OverviewInterval;
  statsSeries: NormalizedStatSeries | null;
  statsCache: Record<string, NormalizedStatSeries>;
  statsRawCache: Record<string, ScreepsUserOverviewResponse>;
  statsLoading: boolean;
  statsError: string | null;

  setSelectedShard: (shard: string) => void;
  setRoomViewMode: (mode: RoomViewMode) => void;
  loadDemoOverview: () => void;
  refreshOverview: (
    params: {
      serverUrl: string;
      token: string;
      defaultShard: string;
      profileId?: string | null;
      mode: 'live' | 'demo';
    },
    options?: {isPullToRefresh?: boolean; force?: boolean},
  ) => Promise<void>;
  fetchStatsSeries: (
    params: {serverUrl: string; token: string; mode: 'live' | 'demo'},
    statName?: OfficialStatKey,
    interval?: OverviewInterval,
    force?: boolean,
  ) => Promise<void>;
  applyLocalCpuShards: (cpuShard: Record<string, number>, updatedTime?: number) => void;
  reset: () => void;
}

let statsRequestSeq = 0;
let overviewRequestSeq = 0;
let lastLiveOverviewContext: {serverUrl: string; profileId: string} | null = null;

export const useOverviewStore = create<OverviewState>((set, get) => ({
  overview: null,
  loading: false,
  refreshing: false,
  error: null,
  selectedShard: 'all',
  roomViewMode: 'grid',
  statsStatName: 'energyHarvested',
  statsInterval: 8,
  statsSeries: null,
  statsCache: {},
  statsRawCache: {},
  statsLoading: false,
  statsError: null,

  setSelectedShard: shard =>
    set(state => {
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

  setRoomViewMode: roomViewMode => set({roomViewMode}),

  loadDemoOverview: () => {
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
    const {isPullToRefresh = false, force = false} = options;
    const reqSeq = ++overviewRequestSeq;
    if (params.mode === 'demo') {
      if (isPullToRefresh) set({refreshing: true});
      get().loadDemoOverview();
      return;
    }

    const profileKey =
      params.profileId?.trim() || get().overview?.account.id || params.defaultShard || 'default';
    lastLiveOverviewContext = {serverUrl: params.serverUrl, profileId: profileKey};

    let seededFromCache = false;
    if (!isPullToRefresh && !force) {
      if (!overviewSnapshotCache.isHydrated()) {
        await overviewSnapshotCache.hydrate();
        if (reqSeq !== overviewRequestSeq) return;
      }
      const cached = getCachedOverviewSnapshot(params.serverUrl, profileKey);
      if (cached) {
        seededFromCache = true;
        set({
          overview: cached.value,
          loading: false,
          refreshing: false,
          error: null,
        });
        if (!cached.isStale) {
          if (!get().statsSeries) {
            void get().fetchStatsSeries(
              {serverUrl: params.serverUrl, token: params.token, mode: 'live'},
              get().statsStatName,
              get().statsInterval,
              false,
            );
          }
          return;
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

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token,
      });
      const snapshot = await collectOfficialOverview(api, params.defaultShard);
      if (reqSeq !== overviewRequestSeq) return;

      const resolvedProfileKey = params.profileId?.trim() || snapshot.account.id || profileKey;
      lastLiveOverviewContext = {serverUrl: params.serverUrl, profileId: resolvedProfileKey};
      setCachedOverviewSnapshot(params.serverUrl, resolvedProfileKey, snapshot);

      set({
        overview: snapshot,
        loading: false,
        refreshing: false,
        error: null,
      });

      void get().fetchStatsSeries(
        {serverUrl: params.serverUrl, token: params.token, mode: 'live'},
        get().statsStatName,
        get().statsInterval,
        true,
      );
    } catch (err: any) {
      if (reqSeq !== overviewRequestSeq) return;
      if (seededFromCache) {
        // Keep stale snapshot visible on background revalidation error
        return;
      }
      set({
        loading: false,
        refreshing: false,
        error: err?.message ? String(err.message) : t('stores.overview.refreshFailed'),
      });
    }
  },

  fetchStatsSeries: async (params, nextStatName, nextInterval, force = false) => {
    const statName = nextStatName ?? get().statsStatName;
    const interval = nextInterval ?? get().statsInterval;
    const shardFilter = get().selectedShard;
    const rawKey = statsCacheKey(statName, interval);
    const cacheKey = `${rawKey}:${shardFilter}`;
    const seq = ++statsRequestSeq;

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

    set({statsLoading: true, statsError: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token,
      });
      const payload = await api.getUserOverview(interval, statName);
      const activeShardFilter = get().selectedShard;
      const normalized = normalizeOverviewSeries(payload, statName, interval, activeShardFilter);
      const activeCacheKey = `${rawKey}:${activeShardFilter}`;
      set(state => {
        const nextRawCache = {...state.statsRawCache, [rawKey]: payload};
        const nextCache = {...state.statsCache, [activeCacheKey]: normalized};
        if (seq !== statsRequestSeq) {
          return {statsRawCache: nextRawCache, statsCache: nextCache};
        }
        return {
          statsSeries: normalized,
          statsRawCache: nextRawCache,
          statsCache: nextCache,
          statsLoading: false,
          statsError: null,
        };
      });
    } catch (err: any) {
      if (seq !== statsRequestSeq) return;
      set({
        statsLoading: false,
        statsError: err?.message ? String(err.message) : t('stores.overview.statsFetchFailed'),
      });
    }
  },

  applyLocalCpuShards: (cpuShard, updatedTime = Date.now()) => {
    set(state => {
      if (!state.overview) return state;
      const nextOverview: OverviewSnapshot = {
        ...state.overview,
        account: {
          ...state.overview.account,
          cpuShard: {...cpuShard},
          cpuShardUpdatedTime: updatedTime,
        },
      };
      if (lastLiveOverviewContext) {
        setCachedOverviewSnapshot(
          lastLiveOverviewContext.serverUrl,
          lastLiveOverviewContext.profileId,
          nextOverview,
        );
      }
      return {
        overview: nextOverview,
      };
    });
  },

  reset: () => {
    overviewRequestSeq += 1;
    statsRequestSeq += 1;
    lastLiveOverviewContext = null;
    set({
      overview: null,
      loading: false,
      refreshing: false,
      error: null,
      selectedShard: 'all',
      statsSeries: null,
      statsCache: {},
      statsRawCache: {},
      statsLoading: false,
      statsError: null,
    });
  },
}));

registerCacheClearHook('snapshots', () => {
  // Persisted overview cache is cleared by CacheManager; keep current screen rendered smoothly
  lastLiveOverviewContext = null;
});
