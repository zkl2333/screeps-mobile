import {create} from 'zustand';

import {t} from '@core/i18n';
import {
  createDemoOverviewSnapshot,
  createDemoOverviewStatsSeries,
} from '@core/mock-data';
import {
  collectOfficialOverview,
  collectRoomDetail,
  createPlaceholderRoomSummary,
  type OverviewSnapshot,
  type RoomSummary,
} from '@core/overview';
import {ScreepsApiClient, type ScreepsUserOverviewResponse} from '@core/screeps-api';
import {isValidRoomName} from '@core/screeps-routing';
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
  selectedRoom: {name: string; shard: string} | null;
  lookupRoom: RoomSummary | null;
  roomDetailLoading: boolean;
  roomDetailError: string | null;
  statsStatName: OfficialStatKey;
  statsInterval: OverviewInterval;
  statsSeries: NormalizedStatSeries | null;
  statsCache: Record<string, NormalizedStatSeries>;
  statsRawCache: Record<string, ScreepsUserOverviewResponse>;
  statsLoading: boolean;
  statsError: string | null;

  setSelectedShard: (shard: string) => void;
  setRoomViewMode: (mode: RoomViewMode) => void;
  openRoomDetail: (name: string, shard: string) => void;
  closeRoomDetail: () => void;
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
  refreshRoomDetail: (
    params: {serverUrl: string; token: string; mode: 'live' | 'demo'},
    name: string,
    shard: string,
  ) => Promise<void>;
  lookupAndOpenRoom: (
    params: {serverUrl: string; token: string; userId?: string | null; mode: 'live' | 'demo'},
    rawRoomName: string,
    shard: string,
  ) => Promise<boolean>;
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
  selectedRoom: null,
  lookupRoom: null,
  roomDetailLoading: false,
  roomDetailError: null,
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

  openRoomDetail: (name, shard) =>
    set({
      selectedRoom: {name, shard},
      roomDetailError: null,
    }),

  closeRoomDetail: () =>
    set({
      selectedRoom: null,
      lookupRoom: null,
      roomDetailLoading: false,
      roomDetailError: null,
    }),

  loadDemoOverview: () => {
    const snap = createDemoOverviewSnapshot();
    const statName = get().statsStatName;
    const interval = get().statsInterval;
    const initialSeries = createDemoOverviewStatsSeries(statName, interval);

    set({
      overview: snap,
      loading: false,
      refreshing: false,
      error: null,
      selectedShard: 'all',
      statsSeries: initialSeries,
      statsCache: {[statsCacheKey(statName, interval)]: initialSeries},
      statsRawCache: {},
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

  refreshRoomDetail: async (params, name, shard) => {
    if (params.mode === 'demo') return;
    const current = get().overview;
    if (!current) return;

    set({roomDetailLoading: true, roomDetailError: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token,
      });
      const tick = current.shardTimes[shard] ?? current.gameTime ?? 0;
      const updatedRoom: RoomSummary = await collectRoomDetail(
        api,
        name,
        shard,
        current.account.id,
        tick,
      );
      set(state => {
        if (!state.overview) return {roomDetailLoading: false};
        const existsInOwned = state.overview.rooms.some(
          r => r.name === name && r.shard === shard,
        );
        const nextRooms = existsInOwned
          ? state.overview.rooms.map(r => (r.name === name && r.shard === shard ? updatedRoom : r))
          : state.overview.rooms;
        const nextOverview = {...state.overview, rooms: nextRooms};
        if (existsInOwned && lastLiveOverviewContext) {
          setCachedOverviewSnapshot(
            lastLiveOverviewContext.serverUrl,
            lastLiveOverviewContext.profileId,
            nextOverview,
          );
        }
        return {
          overview: nextOverview,
          lookupRoom: existsInOwned ? state.lookupRoom : updatedRoom,
          roomDetailLoading: false,
          roomDetailError: null,
        };
      });
    } catch (err: any) {
      set({
        roomDetailLoading: false,
        roomDetailError: err?.message
          ? String(err.message)
          : t('stores.overview.roomDetailRefreshFailed'),
      });
    }
  },

  lookupAndOpenRoom: async (params, rawRoomName, shard) => {
    const roomName = rawRoomName.trim().toUpperCase();
    if (!isValidRoomName(roomName)) {
      set({roomDetailError: t('stores.overview.invalidRoomName')});
      return false;
    }

    const ownedMatch = get().overview?.rooms.find(
      r => r.name === roomName && r.shard === shard,
    );
    if (ownedMatch) {
      set({
        lookupRoom: null,
        selectedRoom: {name: roomName, shard},
        roomDetailError: null,
      });
      return true;
    }

    if (params.mode === 'demo') {
      const mockRoom = {
        ...createPlaceholderRoomSummary(roomName, shard),
        owned: false,
        partial: false,
        sources: 2,
        rcl: 0,
      };
      set({
        lookupRoom: mockRoom,
        selectedRoom: {name: roomName, shard},
        roomDetailLoading: false,
        roomDetailError: null,
      });
      return true;
    }

    const placeholder = createPlaceholderRoomSummary(roomName, shard);
    placeholder.owned = false;
    set({
      lookupRoom: placeholder,
      selectedRoom: {name: roomName, shard},
      roomDetailLoading: true,
      roomDetailError: null,
    });

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token,
      });
      const current = get().overview;
      const tick = current?.shardTimes[shard] ?? current?.gameTime ?? 0;
      const userId = params.userId ?? current?.account.id ?? '';
      const detail = await collectRoomDetail(api, roomName, shard, userId, tick);
      set({
        lookupRoom: detail,
        roomDetailLoading: false,
        roomDetailError: null,
      });
      return true;
    } catch (err: any) {
      set({
        roomDetailLoading: false,
        roomDetailError: err?.message
          ? String(err.message)
          : t('stores.overview.roomDetailFetchFailed'),
      });
      return false;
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
      const series = createDemoOverviewStatsSeries(statName, interval);
      set(state => ({
        statsSeries: series,
        statsCache: {...state.statsCache, [rawKey]: series, [cacheKey]: series},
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
      selectedRoom: null,
      lookupRoom: null,
      roomDetailLoading: false,
      roomDetailError: null,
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
