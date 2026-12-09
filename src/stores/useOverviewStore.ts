import {create} from 'zustand';

import {createDemoOverviewSnapshot} from '@core/mock-data';
import {
  collectOfficialOverview,
  collectRoomDetail,
  type OverviewSnapshot,
  type RoomSummary,
} from '@core/overview';
import {ScreepsApiClient} from '@core/screeps-api';

interface OverviewState {
  overview: OverviewSnapshot | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  selectedShard: string;
  selectedRoom: {name: string; shard: string} | null;
  roomDetailLoading: boolean;
  roomDetailError: string | null;

  setSelectedShard: (shard: string) => void;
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
  reset: () => void;
}

export const useOverviewStore = create<OverviewState>((set, get) => ({
  overview: null,
  loading: false,
  refreshing: false,
  error: null,
  selectedShard: 'all',
  selectedRoom: null,
  roomDetailLoading: false,
  roomDetailError: null,

  setSelectedShard: shard => set({selectedShard: shard}),

  openRoomDetail: (name, shard) =>
    set({
      selectedRoom: {name, shard},
      roomDetailError: null,
    }),

  closeRoomDetail: () =>
    set({
      selectedRoom: null,
      roomDetailLoading: false,
      roomDetailError: null,
    }),

  loadDemoOverview: () => {
    set({
      overview: createDemoOverviewSnapshot(),
      loading: false,
      refreshing: false,
      error: null,
      selectedShard: 'all',
    });
  },

  refreshOverview: async (params, options = {}) => {
    const {isPullToRefresh = false} = options;
    if (params.mode === 'demo') {
      if (isPullToRefresh) set({refreshing: true});
      set({
        overview: createDemoOverviewSnapshot(),
        loading: false,
        refreshing: false,
        error: null,
      });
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
      const updatedRoom: RoomSummary = await collectRoomDetail(api, name, shard, current.account.id, tick);
      set(state => {
        if (!state.overview) return {roomDetailLoading: false};
        const nextRooms = state.overview.rooms.map(r =>
          r.name === name && r.shard === shard ? updatedRoom : r,
        );
        return {
          overview: {...state.overview, rooms: nextRooms},
          roomDetailLoading: false,
          roomDetailError: null,
        };
      });
    } catch (err: any) {
      set({
        roomDetailLoading: false,
        roomDetailError: err?.message ? String(err.message) : '刷新房间详情失败',
      });
    }
  },

  reset: () =>
    set({
      overview: null,
      loading: false,
      refreshing: false,
      error: null,
      selectedShard: 'all',
      selectedRoom: null,
      roomDetailLoading: false,
      roomDetailError: null,
    }),
}));
