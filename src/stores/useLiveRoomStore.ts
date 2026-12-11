import {create} from 'zustand';

import {t} from '@core/i18n';
import {BurstFrameThrottle} from '@core/console-frame-coalescer';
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
import {
  DEFAULT_OFFICIAL_RENDERER_LAYERS,
  normalizeOfficialRendererLayerOptions,
  type OfficialRendererLayerOptions,
  type RoomLightingMode,
  type RoomSwampTextureMode,
} from '@core/official-renderer-bridge';
import {ScreepsApiClient} from '@core/screeps-api';
import {isValidRoomName} from '@core/screeps-routing';
import {ScreepsWsClient} from '@core/screeps-ws';
import {createPlatformJsonStorage} from '@/utils/cache-file-storage';
import {
  getCachedTerrain,
  registerCacheClearHook,
  setCachedTerrain,
} from '@/utils/cache-manager';

export type {LiveRoomConnectionStatus, RoomLightingMode, RoomSwampTextureMode};

export interface LiveRoomConnectionParams {
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  userId?: string | null;
}

export type LiveRoomLayerOptions = OfficialRendererLayerOptions;

export type LiveRoomBooleanLayerKey =
  | 'showMyNames'
  | 'showHostileNames'
  | 'showFlags'
  | 'showFlagNames'
  | 'showCreepSpeech'
  | 'showDecorations'
  | 'visuals'
  | 'effects'
  | 'grid';

export interface LiveRoomTileCoord {
  x: number;
  y: number;
}

const DEMO_TICK_INTERVAL_MS = 1500;
const REST_FALLBACK_DELAY_MS = 900;
const LIVE_ROOM_BURST_THROTTLE_MS = 80;
const MAX_TERRAIN_CACHE = 64;

const displayOptionsStorage = createPlatformJsonStorage({
  fileName: 'room-display-options-v1.json',
  webKey: 'room_display_options_v1',
});

let sessionSeq = 0;
let activeWsClient: ScreepsWsClient | null = null;
let activeUnsubscribe: (() => void) | null = null;
let demoTimer: ReturnType<typeof setInterval> | null = null;
let restFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let roomFrameThrottle: BurstFrameThrottle | null = null;
let latestLiveState: LiveRoomState = createEmptyLiveRoomState();
let latestLiveFrameAt: string | null = null;
let hasReceivedWsFrame = false;
let activeChannelError: string | null = null;
let activeRoomParams: LiveRoomConnectionParams | null = null;
let hasUserMutatedLayers = false;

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

function stopRestFallbackTimer(): void {
  if (restFallbackTimer) {
    clearTimeout(restFallbackTimer);
    restFallbackTimer = null;
  }
}

function persistLayerOptions(layers: LiveRoomLayerOptions): void {
  void displayOptionsStorage.write(JSON.stringify(layers));
}

function teardownActiveConnections(): void {
  stopDemoTimer();
  stopRestFallbackTimer();
  if (roomFrameThrottle) {
    roomFrameThrottle.reset();
    roomFrameThrottle = null;
  }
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
  latestLiveFrameAt = null;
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
  toggleLayer: (layer: LiveRoomBooleanLayerKey) => void;
  setLighting: (mode: RoomLightingMode) => void;
  setSwampTexture: (mode: RoomSwampTextureMode) => void;
  resetLayers: () => void;
  reconnect: () => void;
  reset: (initialShard?: string) => void;
}

export const DEFAULT_LIVE_ROOM_LAYERS: LiveRoomLayerOptions = {
  ...DEFAULT_OFFICIAL_RENDERER_LAYERS,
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
    layers: {...DEFAULT_LIVE_ROOM_LAYERS},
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
          error: t('stores.liveRoom.invalidRoomCoord'),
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
          error: t('stores.liveRoom.signInRequired'),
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
      let restFallbackAllowed = false;
      let pendingRestSnapshot: LiveRoomState | null = null;
      let fetchedGameTime: number | null = null;

      // 1b. Parallel gameTime bootstrap so WS Frame #1 (which omits gameTime) has accurate tick
      //     immediately for spawn progress arcs and countdown timers.
      void api
        .getGameTime(cleanShard || undefined)
        .then(res => {
          const parsed = Number(res?.time);
          if (!Number.isInteger(parsed) || parsed <= 0) return;
          if (currentSeq !== sessionSeq) return;
          fetchedGameTime = parsed;
          if (pendingRestSnapshot && pendingRestSnapshot.gameTime === null) {
            pendingRestSnapshot = {...pendingRestSnapshot, gameTime: parsed};
          }
          if (latestLiveState.gameTime !== null) return;
          const patchedState: LiveRoomState = {
            ...latestLiveState,
            gameTime: parsed,
          };
          latestLiveState = patchedState;
          if (!get().paused) {
            set(state => (state.roomState.gameTime === null ? {roomState: patchedState} : state));
          }
        })
        .catch(() => {
          // Non-fatal: subsequent WS tick delta will supply gameTime
        });

      const applyRestFallbackSnapshot = (bootstrapped: LiveRoomState) => {
        if (currentSeq !== sessionSeq || hasReceivedWsFrame) return;
        latestLiveState = bootstrapped;
        if (!get().paused) {
          set({
            roomState: bootstrapped,
            loading: false,
          });
        } else {
          set({loading: false});
        }
      };

      const settleRestStatusIfNeeded = () => {
        if (currentSeq !== sessionSeq || !restSnapshotSettled) return;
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
      };

      // 2. Prefer first WebSocket frame to avoid stale REST -> WS teleport;
      //    only apply REST snapshot if WS hasn't delivered a frame within 900ms.
      stopRestFallbackTimer();
      restFallbackTimer = setTimeout(() => {
        restFallbackTimer = null;
        if (currentSeq !== sessionSeq || hasReceivedWsFrame) return;
        restFallbackAllowed = true;
        if (pendingRestSnapshot) {
          const snapshot = pendingRestSnapshot;
          pendingRestSnapshot = null;
          applyRestFallbackSnapshot(snapshot);
        }
        settleRestStatusIfNeeded();
      }, REST_FALLBACK_DELAY_MS);

      void api
        .getRoomObjects(cleanRoom, cleanShard || undefined)
        .then(res => {
          if (currentSeq !== sessionSeq || hasReceivedWsFrame) return;
          restSnapshotError = null;
          const bootstrapped = bootstrapRoomStateFromObjects(
            res.objects,
            res.users,
            fetchedGameTime,
          );
          if (restFallbackAllowed) {
            applyRestFallbackSnapshot(bootstrapped);
          } else {
            pendingRestSnapshot = bootstrapped;
          }
        })
        .catch(err => {
          if (currentSeq !== sessionSeq) return;
          restSnapshotError =
            err instanceof Error && err.message ? err.message : t('stores.liveRoom.snapshotFailed');
        })
        .finally(() => {
          if (currentSeq !== sessionSeq) return;
          restSnapshotSettled = true;
          if (restFallbackAllowed || restSnapshotError !== null || hasReceivedWsFrame) {
            settleRestStatusIfNeeded();
          }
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
                paused: wsStatus.paused,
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
      roomFrameThrottle = new BurstFrameThrottle({
        windowMs: LIVE_ROOM_BURST_THROTTLE_MS,
        onFlush: () => {
          if (currentSeq !== sessionSeq) return;
          const frameAt = latestLiveFrameAt ?? new Date().toISOString();
          if (get().paused) {
            set({
              status: 'live',
              loading: false,
              error: null,
              lastFrameAt: frameAt,
            });
          } else {
            set({
              status: 'live',
              loading: false,
              error: null,
              roomState: latestLiveState,
              lastFrameAt: frameAt,
            });
          }
        },
      });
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
            const channelErrMsg = frame.error || t('stores.liveRoom.subscribeFailed');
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

          stopRestFallbackTimer();
          pendingRestSnapshot = null;
          const baseState = hasReceivedWsFrame
            ? latestLiveState
            : {...createEmptyLiveRoomState(), gameTime: fetchedGameTime};
          const nextState = applyRoomDelta(baseState, frame.payload);
          hasReceivedWsFrame = true;
          activeChannelError = null;
          latestLiveState = nextState;

          const nowIso = new Date().toISOString();
          latestLiveFrameAt = nowIso;
          roomFrameThrottle?.trigger();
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
        roomFrameThrottle?.cancel();
        set({paused: true});
      } else {
        roomFrameThrottle?.cancel();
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
      hasUserMutatedLayers = true;
      set(state => {
        const nextLayers: LiveRoomLayerOptions = {
          ...state.layers,
          [layer]: !state.layers[layer],
        };
        persistLayerOptions(nextLayers);
        return {layers: nextLayers};
      });
    },

    setLighting: mode => {
      hasUserMutatedLayers = true;
      set(state => {
        if (state.layers.lighting === mode) return state;
        const nextLayers: LiveRoomLayerOptions = {
          ...state.layers,
          lighting: mode,
        };
        persistLayerOptions(nextLayers);
        return {layers: nextLayers};
      });
    },

    setSwampTexture: mode => {
      hasUserMutatedLayers = true;
      set(state => {
        if (state.layers.swampTexture === mode) return state;
        const nextLayers: LiveRoomLayerOptions = {
          ...state.layers,
          swampTexture: mode,
        };
        persistLayerOptions(nextLayers);
        return {layers: nextLayers};
      });
    },

    resetLayers: () => {
      hasUserMutatedLayers = true;
      const nextLayers: LiveRoomLayerOptions = {...DEFAULT_LIVE_ROOM_LAYERS};
      persistLayerOptions(nextLayers);
      set({layers: nextLayers});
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

    reset: initialShard => {
      const nextShard =
        typeof initialShard === 'string' && initialShard.trim() ? initialShard.trim() : 'shard0';
      sessionSeq += 1;
      teardownActiveConnections();
      activeRoomParams = null;
      set({
        roomName: null,
        shard: nextShard,
        status: 'idle',
        paused: false,
        loading: false,
        error: null,
        terrainEncoded: null,
        terrainCacheByKey: {},
        roomState: createEmptyLiveRoomState(),
        selectedTile: null,
        selectedObjectId: null,
        lastFrameAt: null,
      });
    },
  };
});

// Hydrate persisted room display preferences on startup (non-blocking)
void displayOptionsStorage.read().then(raw => {
  if (!raw || hasUserMutatedLayers) return;
  try {
    const parsed = JSON.parse(raw);
    const hydrated = normalizeOfficialRendererLayerOptions(parsed, DEFAULT_LIVE_ROOM_LAYERS);
    useLiveRoomStore.setState({layers: hydrated});
  } catch {
    // Ignore corrupted persisted preference file
  }
});

registerCacheClearHook('terrain', () => {
  // Keep current active room's terrainEncoded rendered so clearing cache never blackens the screen
  useLiveRoomStore.setState({terrainCacheByKey: {}});
});
