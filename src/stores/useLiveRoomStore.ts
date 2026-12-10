import {create} from 'zustand';

import {
  createDemoLiveRoomSession,
  stepDemoLiveRoomState,
} from '@core/live-room-demo';
import {
  applyRoomDelta,
  bootstrapRoomStateFromObjects,
  createEmptyLiveRoomState,
  formatRoomChannel,
  resolveLiveRoomWsStateChange,
  resolveRestSnapshotFinally,
  type LiveRoomConnectionStatus,
  type LiveRoomState,
} from '@core/live-room-state';
import {ScreepsApiClient} from '@core/screeps-api';
import {isValidRoomName} from '@core/screeps-routing';
import {ScreepsWsClient} from '@core/screeps-ws';
import {
  getCachedTerrain,
  registerCacheClearHook,
  setCachedTerrain,
} from '@/utils/cache-manager';

export type {LiveRoomConnectionStatus};

export interface LiveRoomConnectionParams {
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  userId?: string | null;
}

export interface LiveRoomLayerOptions {
  visuals: boolean;
  effects: boolean;
  grid: boolean;
  labels: boolean;
}

export interface LiveRoomTileCoord {
  x: number;
  y: number;
}

const DEMO_TICK_INTERVAL_MS = 1500;
const MAX_TERRAIN_CACHE = 64;

let sessionSeq = 0;
let activeWsClient: ScreepsWsClient | null = null;
let activeUnsubscribe: (() => void) | null = null;
let demoTimer: ReturnType<typeof setInterval> | null = null;
let latestLiveState: LiveRoomState = createEmptyLiveRoomState();
let hasReceivedWsFrame = false;
let activeChannelError: string | null = null;
let activeRoomParams: LiveRoomConnectionParams | null = null;

function roomCacheKey(shard: string, roomName: string): string {
  return `${shard}:${roomName}`;
}

function trimTerrainCache(cache: Record<string, string>): Record<string, string> {
  const keys = Object.keys(cache);
  if (keys.length <= MAX_TERRAIN_CACHE) return cache;
  const next: Record<string, string> = {};
  for (const key of keys.slice(keys.length - MAX_TERRAIN_CACHE)) {
    next[key] = cache[key];
  }
  return next;
}

function stopDemoTimer(): void {
  if (demoTimer) {
    clearInterval(demoTimer);
    demoTimer = null;
  }
}

function teardownActiveConnections(): void {
  stopDemoTimer();
  if (activeUnsubscribe) {
    try {
      activeUnsubscribe();
    } catch {
      // ignore unsubscribe errors
    }
    activeUnsubscribe = null;
  }
  if (activeWsClient) {
    try {
      activeWsClient.stop();
    } catch {
      // ignore close errors
    }
    activeWsClient = null;
  }
  hasReceivedWsFrame = false;
  activeChannelError = null;
  latestLiveState = createEmptyLiveRoomState();
}

interface LiveRoomStoreState {
  roomName: string | null;
  shard: string;
  status: LiveRoomConnectionStatus;
  paused: boolean;
  loading: boolean;
  error: string | null;
  terrainEncoded: string | null;
  terrainCacheByKey: Record<string, string>;
  roomState: LiveRoomState;
  selectedTile: LiveRoomTileCoord | null;
  selectedObjectId: string | null;
  layers: LiveRoomLayerOptions;
  lastFrameAt: string | null;

  openRoom: (
    params: LiveRoomConnectionParams,
    roomName: string,
    shard?: string,
    seedTerrain?: string | null,
  ) => void;
  closeRoom: () => void;
  togglePaused: () => void;
  setPaused: (paused: boolean) => void;
  selectTile: (tile: LiveRoomTileCoord | null, preferredObjectId?: string | null) => void;
  selectObjectId: (objectId: string | null) => void;
  toggleLayer: (layer: keyof LiveRoomLayerOptions) => void;
  reconnect: () => void;
  reset: () => void;
}

const DEFAULT_LAYERS: LiveRoomLayerOptions = {
  visuals: true,
  effects: true,
  grid: false,
  labels: true,
};

export const useLiveRoomStore = create<LiveRoomStoreState>((set, get) => {
  const startDemoLoop = (expectedSeq: number) => {
    stopDemoTimer();
    demoTimer = setInterval(() => {
      if (expectedSeq !== sessionSeq) {
        stopDemoTimer();
        return;
      }
      if (get().paused) return;
      const nextState = stepDemoLiveRoomState(latestLiveState);
      latestLiveState = nextState;
      set({
        roomState: nextState,
        lastFrameAt: new Date().toISOString(),
      });
    }, DEMO_TICK_INTERVAL_MS);
  };

  return {
    roomName: null,
    shard: 'shard0',
    status: 'idle',
    paused: false,
    loading: false,
    error: null,
    terrainEncoded: null,
    terrainCacheByKey: {},
    roomState: createEmptyLiveRoomState(),
    selectedTile: null,
    selectedObjectId: null,
    layers: {...DEFAULT_LAYERS},
    lastFrameAt: null,

    openRoom: (params, rawRoomName, rawShard, seedTerrain = null) => {
      const cleanRoom = String(rawRoomName ?? '').trim().toUpperCase();
      const cleanShard = typeof rawShard === 'string' ? rawShard.trim() : '';

      sessionSeq += 1;
      const currentSeq = sessionSeq;
      teardownActiveConnections();
      activeRoomParams = params;

      if (!isValidRoomName(cleanRoom)) {
        set({
          roomName: cleanRoom || null,
          shard: cleanShard || 'shard0',
          status: 'error',
          loading: false,
          paused: false,
          error: '房间坐标格式无效',
          terrainEncoded: null,
          roomState: createEmptyLiveRoomState(),
          selectedTile: null,
          selectedObjectId: null,
          lastFrameAt: null,
        });
        return;
      }

      if (params.mode === 'unauthenticated') {
        set({
          roomName: cleanRoom,
          shard: cleanShard || 'shard0',
          status: 'error',
          loading: false,
          paused: false,
          error: '请先登录或进入演示模式',
          terrainEncoded: null,
          roomState: createEmptyLiveRoomState(),
          selectedTile: null,
          selectedObjectId: null,
          lastFrameAt: null,
        });
        return;
      }

      // Demo mode: deterministic live 50x50 base advancing every 1.5s
      if (params.mode === 'demo') {
        const resolvedShard = cleanShard || 'shard0';
        const session = createDemoLiveRoomSession(cleanRoom, resolvedShard);
        latestLiveState = session.state;
        const key = roomCacheKey(resolvedShard, cleanRoom);
        set(state => ({
          roomName: cleanRoom,
          shard: resolvedShard,
          status: 'demo',
          paused: false,
          loading: false,
          error: null,
          terrainEncoded: session.terrainEncoded,
          terrainCacheByKey: trimTerrainCache({
            ...state.terrainCacheByKey,
            [key]: session.terrainEncoded,
          }),
          roomState: session.state,
          selectedTile: null,
          selectedObjectId: null,
          lastFrameAt: new Date().toISOString(),
        }));
        startDemoLoop(currentSeq);
        return;
      }

      // Live mode: strict shard:room isolation, preferring shared persistent terrain cache
      const cacheKey = roomCacheKey(cleanShard, cleanRoom);
      const sharedTerrain = getCachedTerrain(params.serverUrl, cleanShard, cleanRoom);
      const validSeedTerrain =
        typeof seedTerrain === 'string' && seedTerrain.length === 2500 ? seedTerrain : null;
      const cachedTerrain =
        get().terrainCacheByKey[cacheKey] ?? sharedTerrain ?? validSeedTerrain;

      if (cachedTerrain && !sharedTerrain) {
        setCachedTerrain(params.serverUrl, cleanShard, cleanRoom, cachedTerrain);
      }

      set(state => ({
        roomName: cleanRoom,
        shard: cleanShard,
        status: 'connecting',
        paused: false,
        loading: true,
        error: null,
        terrainEncoded: cachedTerrain,
        terrainCacheByKey: cachedTerrain
          ? trimTerrainCache({...state.terrainCacheByKey, [cacheKey]: cachedTerrain})
          : state.terrainCacheByKey,
        roomState: createEmptyLiveRoomState(),
        selectedTile: null,
        selectedObjectId: null,
        lastFrameAt: null,
      }));

      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });

      // 1. Parallel terrain fetch (strictly gated by sessionSeq for active view; always persists valid terrain)
      if (!cachedTerrain) {
        void api.getRoomTerrainEncoded(cleanRoom, cleanShard || undefined).then(encoded => {
          if (!encoded) return;
          setCachedTerrain(params.serverUrl, cleanShard, cleanRoom, encoded);
          if (currentSeq !== sessionSeq) return;
          set(state => ({
            terrainEncoded: encoded,
            terrainCacheByKey: trimTerrainCache({
              ...state.terrainCacheByKey,
              [cacheKey]: encoded,
            }),
          }));
        });
      }

      let restSnapshotSettled = false;
      let restSnapshotError: string | null = null;
      let wsAuthenticated = false;

      // 2. Cold-start REST snapshot so canvas renders immediately before first WS frame
      void api
        .getRoomObjects(cleanRoom, cleanShard || undefined)
        .then(res => {
          if (currentSeq !== sessionSeq) return;
          restSnapshotError = null;
          if (hasReceivedWsFrame) return;
          const bootstrapped = bootstrapRoomStateFromObjects(res.objects, res.users, null);
          latestLiveState = bootstrapped;
          if (!get().paused) {
            set({
              roomState: bootstrapped,
              loading: false,
            });
          } else {
            set({loading: false});
          }
        })
        .catch(err => {
          if (currentSeq !== sessionSeq) return;
          restSnapshotError =
            err instanceof Error && err.message ? err.message : '房间快照加载失败';
        })
        .finally(() => {
          if (currentSeq !== sessionSeq) return;
          restSnapshotSettled = true;
          set(state => {
            const next = resolveRestSnapshotFinally(
              {status: state.status, loading: state.loading, error: state.error},
              {
                channelError: activeChannelError,
                hasReceivedWsFrame,
                wsAuthenticated,
                restSnapshotError,
              },
            );
            if (
              next.status === state.status &&
              next.loading === state.loading &&
              next.error === state.error
            ) {
              return state;
            }
            return next;
          });
        });

      // 3. Dedicated on-demand Room WebSocket (subscribeUserStreams: false)
      const wsClient = new ScreepsWsClient({
        serverUrl: params.serverUrl,
        token: params.token ?? '',
        defaultShard: cleanShard || 'shard0',
        userId: params.userId ?? null,
        subscribeUserStreams: false,
        onStateChange: wsStatus => {
          if (currentSeq !== sessionSeq) return;
          wsAuthenticated = Boolean(wsStatus.authenticated);
          set(state => {
            const next = resolveLiveRoomWsStateChange(
              {status: state.status, loading: state.loading, error: state.error},
              {
                connected: wsStatus.connected,
                authenticated: wsStatus.authenticated,
                reconnectAttempts: wsStatus.reconnectAttempts,
                lastError: wsStatus.lastError,
              },
              {
                channelError: activeChannelError,
                hasReceivedWsFrame,
                restSnapshotSettled,
                restSnapshotError,
              },
            );
            if (
              next.status === state.status &&
              next.loading === state.loading &&
              next.error === state.error
            ) {
              return state;
            }
            return next;
          });
        },
      });

      activeWsClient = wsClient;
      let triedPrivateChannelFallback = false;

      const subscribeToRoomChannel = (targetChannel: string) => {
        if (activeUnsubscribe) {
          try {
            activeUnsubscribe();
          } catch {
            // ignore
          }
          activeUnsubscribe = null;
        }
        activeUnsubscribe = wsClient.subscribeChannel(targetChannel, frame => {
          if (currentSeq !== sessionSeq) return;

          if (frame?.type === 'channel_error') {
            if (!triedPrivateChannelFallback && cleanShard) {
              triedPrivateChannelFallback = true;
              subscribeToRoomChannel(formatRoomChannel('', cleanRoom));
              return;
            }
            const channelErrMsg = frame.error || '房间频道订阅失败';
            activeChannelError = channelErrMsg;
            set({
              status: 'error',
              loading: false,
              error: channelErrMsg,
            });
            return;
          }

          if (frame?.type !== 'room' || !frame.payload || typeof frame.payload !== 'object') {
            return;
          }

          const baseState = hasReceivedWsFrame ? latestLiveState : createEmptyLiveRoomState();
          const nextState = applyRoomDelta(baseState, frame.payload);
          hasReceivedWsFrame = true;
          activeChannelError = null;
          latestLiveState = nextState;

          const nowIso = new Date().toISOString();
          if (get().paused) {
            set({
              status: 'live',
              loading: false,
              error: null,
              lastFrameAt: nowIso,
            });
          } else {
            set({
              status: 'live',
              loading: false,
              error: null,
              roomState: nextState,
              lastFrameAt: nowIso,
            });
          }
        });
      };

      const channel = formatRoomChannel(cleanShard || undefined, cleanRoom);
      subscribeToRoomChannel(channel);
      void wsClient.start();
    },

    closeRoom: () => {
      sessionSeq += 1;
      teardownActiveConnections();
      activeRoomParams = null;
      set({
        roomName: null,
        status: 'idle',
        paused: false,
        loading: false,
        error: null,
        terrainEncoded: null,
        roomState: createEmptyLiveRoomState(),
        selectedTile: null,
        selectedObjectId: null,
        lastFrameAt: null,
      });
    },

    setPaused: nextPaused => {
      const wasPaused = get().paused;
      if (wasPaused === nextPaused) return;
      const mode = activeRoomParams?.mode;

      if (nextPaused) {
        if (mode === 'demo') {
          stopDemoTimer();
        }
        set({paused: true});
      } else {
        set({
          paused: false,
          roomState: latestLiveState,
        });
        if (mode === 'demo' && get().roomName) {
          startDemoLoop(sessionSeq);
        }
      }
    },

    togglePaused: () => {
      get().setPaused(!get().paused);
    },

    selectTile: (tile, preferredObjectId = null) => {
      set({
        selectedTile: tile,
        selectedObjectId: preferredObjectId,
      });
    },

    selectObjectId: objectId => {
      set({selectedObjectId: objectId});
    },

    toggleLayer: layer => {
      set(state => ({
        layers: {
          ...state.layers,
          [layer]: !state.layers[layer],
        },
      }));
    },

    reconnect: () => {
      const {roomName, shard} = get();
      if (!roomName || !activeRoomParams) return;
      if (activeRoomParams.mode === 'live' && activeWsClient && !activeChannelError) {
        activeChannelError = null;
        set({status: 'reconnecting', error: null});
        activeWsClient.reconnect();
        return;
      }
      activeChannelError = null;
      get().openRoom(activeRoomParams, roomName, shard);
    },

    reset: () => {
      sessionSeq += 1;
      teardownActiveConnections();
      activeRoomParams = null;
      set({
        roomName: null,
        shard: 'shard0',
        status: 'idle',
        paused: false,
        loading: false,
        error: null,
        terrainEncoded: null,
        terrainCacheByKey: {},
        roomState: createEmptyLiveRoomState(),
        selectedTile: null,
        selectedObjectId: null,
        layers: {...DEFAULT_LAYERS},
        lastFrameAt: null,
      });
    },
  };
});

registerCacheClearHook('terrain', () => {
  // Keep current active room's terrainEncoded rendered so clearing cache never blackens the screen
  useLiveRoomStore.setState({terrainCacheByKey: {}});
});
