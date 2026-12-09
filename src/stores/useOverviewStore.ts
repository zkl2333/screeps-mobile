import {create} from 'zustand';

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
import {generateMockTerrainEncoded} from '@core/terrain';

export type RoomViewMode = 'grid' | 'list';

function roomKey(shard: string, name: string): string {
  return `${shard}:${name}`;
}

function statsCacheKey(statName: OfficialStatKey, interval: OverviewInterval): string {
  return `${statName}:${interval}`;
}

async function mapLimited<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx]);
    }
  }
  const workers = Array.from({length: Math.min(limit, Math.max(1, items.length))}, () => run());
  await Promise.all(workers);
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
  terrainByRoom: Record<string, string>;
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
    params: {serverUrl: string; token: string; defaultShard: string; mode: 'live' | 'demo'},
    options?: {isPullToRefresh?: boolean},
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
  ensureTerrainsForRooms: (
    params: {serverUrl: string; token: string; mode: 'live' | 'demo'},
    rooms: Array<{name: string; shard: string}>,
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

const activeTerrainRequests = new Set<string>();
let statsRequestSeq = 0;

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
  terrainByRoom: {},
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
    const terrains: Record<string, string> = {};
    for (const room of snap.rooms) {
      terrains[roomKey(room.shard, room.name)] = generateMockTerrainEncoded(room.name);
    }
    const statName = get().statsStatName;
    const interval = get().statsInterval;
    const initialSeries = createDemoOverviewStatsSeries(statName, interval);

    set({
      overview: snap,
      loading: false,
      refreshing: false,
      error: null,
      selectedShard: 'all',
      terrainByRoom: terrains,
      statsSeries: initialSeries,
      statsCache: {[statsCacheKey(statName, interval)]: initialSeries},
      statsRawCache: {},
      statsLoading: false,
      statsError: null,
    });
  },

  refreshOverview: async (params, options = {}) => {
    const {isPullToRefresh = false} = options;
    if (params.mode === 'demo') {
      if (isPullToRefresh) set({refreshing: true});
      get().loadDemoOverview();
      return;
    }

    set({
      loading: !get().overview && !isPullToRefresh,
      refreshing: isPullToRefresh,
      error: null,
    });

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token,
      });
      const snapshot = await collectOfficialOverview(api, params.defaultShard);
      set({
        overview: snapshot,
        loading: false,
        refreshing: false,
        error: null,
      });

      void get().ensureTerrainsForRooms(
        {serverUrl: params.serverUrl, token: params.token, mode: 'live'},
        snapshot.rooms.map(r => ({name: r.name, shard: r.shard})),
      );
      void get().fetchStatsSeries(
        {serverUrl: params.serverUrl, token: params.token, mode: 'live'},
        get().statsStatName,
        get().statsInterval,
        true,
      );
    } catch (err: any) {
      set({
        loading: false,
        refreshing: false,
        error: err?.message ? String(err.message) : '刷新总览失败',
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
        return {
          overview: {...state.overview, rooms: nextRooms},
          lookupRoom: existsInOwned ? state.lookupRoom : updatedRoom,
          roomDetailLoading: false,
          roomDetailError: null,
        };
      });

      void get().ensureTerrainsForRooms(params, [{name, shard}]);
    } catch (err: any) {
      set({
        roomDetailLoading: false,
        roomDetailError: err?.message ? String(err.message) : '刷新房间详情失败',
      });
    }
  },

  lookupAndOpenRoom: async (params, rawRoomName, shard) => {
    const roomName = rawRoomName.trim().toUpperCase();
    if (!isValidRoomName(roomName)) {
      set({roomDetailError: '房间名格式无效，例如 W14N23 或 E23S11'});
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
      void get().ensureTerrainsForRooms(params, [{name: roomName, shard}]);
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
      set(state => ({
        lookupRoom: mockRoom,
        selectedRoom: {name: roomName, shard},
        roomDetailLoading: false,
        roomDetailError: null,
        terrainByRoom: {
          ...state.terrainByRoom,
          [roomKey(shard, roomName)]: generateMockTerrainEncoded(roomName),
        },
      }));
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
      void get().ensureTerrainsForRooms(params, [{name: roomName, shard}]);
      return true;
    } catch (err: any) {
      set({
        roomDetailLoading: false,
        roomDetailError: err?.message ? String(err.message) : '查询房间详情失败',
      });
      return false;
    }
  },

  ensureTerrainsForRooms: async (params, rooms) => {
    if (!rooms.length) return;

    if (params.mode === 'demo') {
      const nextMap: Record<string, string> = {};
      for (const r of rooms) {
        const key = roomKey(r.shard, r.name);
        if (!get().terrainByRoom[key]) {
          nextMap[key] = generateMockTerrainEncoded(r.name);
        }
      }
      if (Object.keys(nextMap).length > 0) {
        set(state => ({terrainByRoom: {...state.terrainByRoom, ...nextMap}}));
      }
      return;
    }

    const missing = rooms.filter(r => {
      const key = roomKey(r.shard, r.name);
      return !get().terrainByRoom[key] && !activeTerrainRequests.has(key);
    });
    if (!missing.length) return;

    const api = new ScreepsApiClient({
      serverUrl: params.serverUrl,
      token: params.token,
    });

    for (const r of missing) {
      activeTerrainRequests.add(roomKey(r.shard, r.name));
    }

    await mapLimited(missing, 3, async r => {
      const key = roomKey(r.shard, r.name);
      try {
        const encoded = await api.getRoomTerrainEncoded(r.name, r.shard);
        if (encoded) {
          set(state => ({
            terrainByRoom: {...state.terrainByRoom, [key]: encoded},
          }));
        }
      } finally {
        activeTerrainRequests.delete(key);
      }
    });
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
        statsError: err?.message ? String(err.message) : '统计曲线拉取失败',
      });
    }
  },

  applyLocalCpuShards: (cpuShard, updatedTime = Date.now()) => {
    set(state => {
      if (!state.overview) return state;
      return {
        overview: {
          ...state.overview,
          account: {
            ...state.overview.account,
            cpuShard: {...cpuShard},
            cpuShardUpdatedTime: updatedTime,
          },
        },
      };
    });
  },

  reset: () => {
    activeTerrainRequests.clear();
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
      terrainByRoom: {},
      statsSeries: null,
      statsCache: {},
      statsRawCache: {},
      statsLoading: false,
      statsError: null,
    });
  },
}));
