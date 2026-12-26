import {editDemo, type DemoEdit} from '@core/room-tools';
import {AppState} from 'react-native';
import {
  httpInput, initialRoomData, PendingRoomPatches, reduceRoomInput,
  roomAccessDenied, roomChannelDenied, wsInput, type RoomInput,
} from '@core/room-frame-policy';
import {
  clearRoomRequests, roomCache, roomClock, roomKey, RoomConnections, snapshotRequests, terrainRequests,
} from '@core/room-session';
import {normalizeServerUrl} from '@core/screeps-routing';
import {create} from 'zustand';

import {t} from '@core/i18n';
import {BurstFrameThrottle} from '@core/console-frame-coalescer';
import {
  DEMO_USER_ID,
  createDemoLiveRoomSession,
  stepDemoLiveRoomState,
} from '@core/live-room-demo';
import {
  createEmptyLiveRoomState,
  parseRoomFlags,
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
  type RoomDprCap,
  type RoomLightingMode,
  type RoomSwampTextureMode,
  type RoomTargetFps,
} from '@core/official-renderer-bridge';
import {isRoomDprCap, isRoomTargetFps} from '@core/room-render-policy';
import {ScreepsApiClient, ScreepsApiError} from '@core/screeps-api';
import {isValidRoomName} from '@core/screeps-routing';
import {
  ScreepsWsClient,
  createWsChannelShardMode,
  fallbackWsChannelShardMode,
  resolveWsChannelShard,
} from '@core/screeps-ws';
import {createPlatformJsonStorage} from '@/utils/cache-file-storage';
import {
  getCachedTerrain,
  normalizeCacheServerUrl,
  registerCacheClearHook,
  registerTerrainServerResetHook,
  setCachedTerrain,
} from '@/utils/cache-manager';

export type {
  LiveRoomConnectionStatus,
  RoomDprCap,
  RoomLightingMode,
  RoomSwampTextureMode,
  RoomTargetFps,
};

export interface LiveRoomConnectionParams {
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  userId?: string | null;
}

export type LiveRoomLayerOptions = OfficialRendererLayerOptions;

export type LiveRoomBooleanLayerKey =
  | 'showMySpawnNames'
  | 'showMyCreepNames'
  | 'showHostileSpawnNames'
  | 'showHostileCreepNames'
  | 'showMetrics'
  | 'showFlags'
  | 'showFlagNames'
  | 'showCreepSpeech'
  | 'showDecorations'
  | 'visuals'
  | 'effects'
  | 'showCombatNumbers'
  | 'grid';

export interface LiveRoomTileCoord {
  x: number;
  y: number;
}

const DEMO_TICK_INTERVAL_MS = 1500;
const LIVE_ROOM_BURST_THROTTLE_MS = 80;


const displayOptionsStorage = createPlatformJsonStorage({
  fileName: 'room-display-options-v1.json',
  webKey: 'room_display_options_v1',
});

let sessionSeq = 0;
const connections = new RoomConnections();
let authGeneration = 0;
let identity: LiveRoomConnectionParams | null = null;
let releaseSession: (() => void) | null = null;
let cancelWarm: (() => void) | undefined;
let owner = 0;

function clearRoomCache() {
  cancelWarm?.();
  roomCache.clear();
  clearRoomRequests();
}

function resetIdentity() {
  authGeneration++;
  connections.stop();
  clearRoomCache();
  identity = null;
}

function sessionKey(params: LiveRoomConnectionParams, shard: string, room: string) {
  if (identity && (params.token !== identity.token || params.serverUrl !== identity.serverUrl ||
      params.userId !== identity.userId)) resetIdentity();
  identity = params;
  return roomKey(params.serverUrl, params.userId ?? '', shard, room, params.mode);
}

export function setRoomForeground(active: boolean) {
  connections.setForeground(active);
  if (!active) cancelWarm?.();
}

export function warmRoom(params: LiveRoomConnectionParams, shard: string, room: string) {
  cancelWarm?.();
  if (params.mode !== 'live' || AppState.currentState !== 'active') return;
  const server = normalizeServerUrl(params.serverUrl);
  const key = sessionKey(params, shard, room);
  const cache = roomCache.read(key, Date.now());
  let terrain = getCachedTerrain(server, shard, room) ?? cache?.terrain;
  if (!/^https:\/\/screeps\.com(\/|$)/.test(server)) return;
  const controller = new AbortController();
  const api = new ScreepsApiClient({serverUrl: server, token: params.token ?? undefined});
  const {signal} = controller;
  const ground = setTimeout(() => {
    if (terrain || getCachedTerrain(server, shard, room)) return;
    void terrainRequests.run(key, signal, signal =>
      api.getRoomTerrainEncoded(room, shard, {signal, prefetch: true})).then(value => {
        if (!value || signal.aborted) return;
        terrain = value;
        setCachedTerrain(server, shard, room, value);
      }).catch(() => {});
  }, 250);
  const objects = setTimeout(() => {
    if (cache?.data) return;
    void snapshotRequests.run(key, signal, signal =>
      api.getRoomObjects(room, shard, {signal, prefetch: true})).then(res => {
        if (signal.aborted) return;
        const data = reduceRoomInput(initialRoomData(), httpInput(res));
        if (data.version.source) roomCache.put(key, {data, terrain: terrain ?? null, at: Date.now()});
      }).catch(() => {});
  }, 500);
  cancelWarm = () => {
    clearTimeout(ground);
    clearTimeout(objects);
    controller.abort();
  };
  return cancelWarm;
}

let demoTimer: ReturnType<typeof setInterval> | null = null;
let roomFrameThrottle: BurstFrameThrottle | null = null;
let latestLiveState: LiveRoomState = createEmptyLiveRoomState();
let latestLiveFrameAt: string | null = null;
let activeRoomParams: LiveRoomConnectionParams | null = null;
let hasUserMutatedLayers = false;

function stopDemoTimer(): void {
  if (demoTimer) {
    clearInterval(demoTimer);
    demoTimer = null;
  }
}

function persistLayerOptions(layers: LiveRoomLayerOptions): void {
  void displayOptionsStorage.write(JSON.stringify(layers));
}

function teardownActiveConnections(): void {
  stopDemoTimer();
  roomFrameThrottle?.reset();
  roomFrameThrottle = null;
  releaseSession?.();
  releaseSession = null;
  latestLiveState = createEmptyLiveRoomState();
  latestLiveFrameAt = null;
}

function retainSelection(state: LiveRoomState, id: string | null) {
  if (!id || state.objects[id]) return id;
  return parseRoomFlags(state.flags).some(f => f.id === id) ? id : null;
}

interface LiveRoomStoreState {
  roomName: string | null;
  shard: string;
  status: LiveRoomConnectionStatus;
  paused: boolean;
  loading: boolean;
  error: string | null;
  terrainEncoded: string | null;
  enterId: number;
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
    existingOwner?: number,
  ) => number;
  closeRoom: (lease: number) => boolean;
  togglePaused: () => void;
  editDemoRoom: (edit: DemoEdit) => boolean;
  setPaused: (paused: boolean) => void;
  selectTile: (tile: LiveRoomTileCoord | null, preferredObjectId?: string | null) => void;
  selectObjectId: (objectId: string | null) => void;
  toggleLayer: (layer: LiveRoomBooleanLayerKey) => void;
  setMaxDpr: (maxDpr: RoomDprCap) => void;
  setMaxFps: (maxFps: RoomTargetFps) => void;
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
    enterId: 0,
    roomState: createEmptyLiveRoomState(),
    selectedTile: null,
    selectedObjectId: null,
    layers: {...DEFAULT_LIVE_ROOM_LAYERS},
    lastFrameAt: null,

    openRoom: (params, rawRoomName, rawShard, seedTerrain = null, existingOwner) => {
      const cleanRoom = String(rawRoomName ?? '').trim().toUpperCase();
      const cleanShard = typeof rawShard === 'string' ? rawShard.trim() : '';

      sessionSeq += 1;
      const currentSeq = sessionSeq;
      teardownActiveConnections();
      activeRoomParams = params;
      owner = existingOwner ?? currentSeq;

      if (!isValidRoomName(cleanRoom)) {
        set({
          enterId: currentSeq,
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
        return owner;
      }

      if (params.mode === 'unauthenticated') {
        resetIdentity();
        set({
          enterId: currentSeq,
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
        return owner;
      }

      // Demo mode: deterministic live 50x50 base advancing every 1.5s
      if (params.mode === 'demo') {
        resetIdentity();
        const resolvedShard = cleanShard || 'shard0';
        const session = createDemoLiveRoomSession(cleanRoom, resolvedShard);
        latestLiveState = session.state;
        set({
          enterId: currentSeq,
          roomName: cleanRoom,
          shard: resolvedShard,
          status: 'demo',
          paused: false,
          loading: false,
          error: null,
          terrainEncoded: session.terrainEncoded,
          roomState: session.state,
          selectedTile: null,
          selectedObjectId: null,
          lastFrameAt: new Date().toISOString(),
        });
        startDemoLoop(currentSeq);
        return owner;
      }

      const key = sessionKey(params, cleanShard, cleanRoom);
      const cached = roomCache.read(key, Date.now());
      const cachedTerrain = getCachedTerrain(params.serverUrl, cleanShard, cleanRoom) ??
        cached?.terrain ?? (seedTerrain && /^[0-3]{2500}$/.test(seedTerrain) ? seedTerrain : null);
      let data = initialRoomData();
      if (cached?.data) {
        data = {...cached.data, version: {...cached.data.version, source: 'preview', tick: null, connGen: 0}};
      }
      latestLiveState = data;
      set({
        enterId: currentSeq, roomName: cleanRoom, shard: cleanShard, status: 'connecting',
        paused: false, loading: !data.version.source, error: null, terrainEncoded: cachedTerrain,
        roomState: data, selectedTile: null, selectedObjectId: null, lastFrameAt: null,
      });

      const api = new ScreepsApiClient({serverUrl: params.serverUrl, token: params.token ?? undefined});
      const controller = new AbortController();
      const {signal} = controller;
      const hasBaseline = () => data.version.source === 'ws';
      let activeChannelError: string | null = null;
      let restSnapshotSettled = false;
      let restSnapshotError: string | null = null;
      let wsAuthenticated = false;
      let resynced = false;
      let snapshotId = 0;
      let snapshotController: AbortController | undefined;
      const pending = new PendingRoomPatches();
      let patchDeadline: ReturnType<typeof setTimeout> | undefined;
      let sampleAt = 0;
      let restricted = false;
      const cacheGeneration = authGeneration;
      let previewExpiry: ReturnType<typeof setTimeout> | undefined;
      if (cached?.data) {
        previewExpiry = setTimeout(() => {
          if (signal.aborted || data.version.source !== 'preview') return;
          latestLiveState = data = {...initialRoomData(), gameTime: data.gameTime,
            version: {...initialRoomData().version, connGen: data.version.connGen}};
          if (!get().paused) set({roomState: data, loading: true});
        }, Math.max(0, cached.at + 3000 - Date.now()));
      }

      const publish = (input: RoomInput) => {
        if (signal.aborted || restricted) return;
        if (input.kind === 'unknown' && input.reason === 'restricted') {
          restricted = true;
          clearTimeout(patchDeadline);
          clearRoomCache();
          connections.stop();
          latestLiveState = data = initialRoomData();
          roomFrameThrottle?.cancel();
          set({roomState: data, status: 'error', error: t('stores.liveRoom.restricted'),
            selectedObjectId: null, selectedTile: null, loading: false});
          return;
        }
        let next = reduceRoomInput(data, input);
        if (input.kind === 'snapshot') {
          clearTimeout(previewExpiry);
          restSnapshotError = null;
        }
        if (input.kind === 'snapshot' && input.source === 'ws') {
          clearTimeout(patchDeadline);
          patchDeadline = undefined;
          for (const changes of pending.drain(next.version.tick, Date.now())) {
            next = reduceRoomInput(next, {kind: 'patch', changes});
          }
        }
        if (next === data) return;
        latestLiveState = data = next;
        if (input.kind === 'snapshot' || (input.kind === 'patch' && input.changes.objects)) {
          sampleAt = Date.now();
          latestLiveFrameAt = new Date(sampleAt).toISOString();
        }
        if (hasBaseline()) {
          activeChannelError = null;
          roomFrameThrottle?.trigger();
        } else if (!get().paused) {
          set({roomState: data, loading: !data.version.source, lastFrameAt: latestLiveFrameAt});
        }
      };

      if (!cachedTerrain) {
        void terrainRequests.run(key, signal, signal =>
          api.getRoomTerrainEncoded(cleanRoom, cleanShard, {signal})).then(encoded => {
            if (!encoded || signal.aborted) return;
            setCachedTerrain(params.serverUrl, cleanShard, cleanRoom, encoded);
            set({terrainEncoded: encoded});
          }).catch(() => {});
      }
      void roomClock(api, cleanShard, signal).then(res =>
        publish({kind: 'clock', estimate: Number(res.time)})).catch(() => {});

      const fetchSnapshot = async () => {
        const requestId = ++snapshotId;
        snapshotController?.abort();
        snapshotController = new AbortController();
        try {
          const res = await snapshotRequests.run(key, snapshotController.signal, signal =>
            api.getRoomObjects(cleanRoom, cleanShard || undefined, {signal}));
          if (signal.aborted || restricted || requestId !== snapshotId) return;
          if (!hasBaseline() || roomAccessDenied(res)) publish(httpInput(res));
        } catch (error) {
          if (signal.aborted || restricted || requestId !== snapshotId) return;
          if (error instanceof ScreepsApiError && [401, 403].includes(error.status)) {
            publish({kind: 'unknown', reason: 'restricted'});
            return;
          }
          if (hasBaseline()) return;
          if (error instanceof ScreepsApiError && error.status === 429) {
            set({error: t('account.apiErrors.rateLimited')});
          }
          restSnapshotError = error instanceof Error ? error.message : t('stores.liveRoom.snapshotFailed');
        } finally {
          if (!signal.aborted && !restricted && requestId === snapshotId) {
            restSnapshotSettled = true;
            set(state => resolveRestSnapshotFinally(
              {status: state.status, error: state.error, loading: state.loading},
              {channelError: activeChannelError, hasReceivedWsFrame: hasBaseline(), wsAuthenticated, restSnapshotError},
            ));
          }
        }
      };
      void fetchSnapshot();

      const lease = connections.acquire(
        JSON.stringify([normalizeServerUrl(params.serverUrl), authGeneration]),
        onStateChange => new ScreepsWsClient({
          serverUrl: params.serverUrl, token: params.token ?? '', defaultShard: cleanShard || 'shard0',
          userId: params.userId ?? null, subscribeUserStreams: false, onStateChange,
        }),
        status => {
          if (signal.aborted || restricted) return;
          if (status.authFailed) {
            publish({kind: 'unknown', reason: 'restricted'});
            return;
          }
          wsAuthenticated = status.authenticated;
          if (status.authenticated && status.connGen !== data.version.connGen) {
            const reauth = data.version.connGen > 0;
            roomFrameThrottle?.reset();
            latestLiveState = data = {...data, version: {...data.version, connGen: status.connGen ?? 0,
              source: reauth && data.version.source ? 'preview' : data.version.source, tick: null}};
            if (!get().paused) set({roomState: data});
            if (reauth) {
              clearTimeout(patchDeadline);
              patchDeadline = undefined;
              pending.clear();
              resynced = false;
              void fetchSnapshot();
            }
          }
          set(state => resolveLiveRoomWsStateChange(
            {status: state.status, loading: state.loading, error: state.error}, status,
            {channelError: activeChannelError, hasReceivedWsFrame: hasBaseline(), restSnapshotSettled, restSnapshotError},
          ));
        },
      );
      releaseSession = () => {
        controller.abort();
        clearTimeout(previewExpiry);
        snapshotController?.abort();
        clearTimeout(patchDeadline);
        lease.release();
        if (sampleAt && data.version.source && cacheGeneration === authGeneration) {
          roomCache.put(key, {data, at: sampleAt, terrain: get().terrainEncoded});
        }
      };
      roomFrameThrottle = new BurstFrameThrottle({
        windowMs: LIVE_ROOM_BURST_THROTTLE_MS,
        onFlush: () => {
          if (currentSeq !== sessionSeq) return;
          const frameAt = latestLiveFrameAt ?? new Date().toISOString();
          const {paused, selectedObjectId} = get();
          set({
            status: 'live', loading: false, error: null, lastFrameAt: frameAt,
            ...(!paused ? {
              selectedObjectId: retainSelection(data, selectedObjectId),
              roomState: data,
            } : {}),
          });
        },
      });
      let channelShardMode = createWsChannelShardMode(api.serverUrl);

      const subscribeToRoomChannel = () => {
        const targetChannel = formatRoomChannel(
          resolveWsChannelShard(cleanShard, channelShardMode),
          cleanRoom,
        );
        lease.subscribe(targetChannel, frame => {
          if (currentSeq !== sessionSeq) return;

          if (frame?.type === 'channel_error') {
            if (roomChannelDenied(frame.error)) {
              publish({kind: 'unknown', reason: 'restricted'});
              return;
            }
            const nextShardMode = fallbackWsChannelShardMode(channelShardMode, cleanShard, {
              allowOfficialShardlessFallback: true,
            });
            if (nextShardMode) {
              channelShardMode = nextShardMode;
              subscribeToRoomChannel();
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

          const input = wsInput(frame.payload, hasBaseline(), true);
          if (input.kind === 'unknown' && input.reason === 'incomplete' && !hasBaseline()) {
            const expire = () => {
              pending.clear();
              patchDeadline = undefined;
              if (signal.aborted || restricted || hasBaseline()) return;
              if (!resynced) {
                resynced = true;
                if (restSnapshotSettled) void fetchSnapshot();
              } else {
                set({status: 'error', loading: false, error: t('stores.liveRoom.limited')});
              }
            };
            if (!pending.add(frame.payload, Date.now())) {
              clearTimeout(patchDeadline);
              expire();
            } else if (!patchDeadline) patchDeadline = setTimeout(expire, 2000);
            return;
          }
          publish(input);
        });
      };

      subscribeToRoomChannel();
      return owner;
    },

    closeRoom: lease => {
      if (lease !== owner) return false;
      owner = 0;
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
      return true;
    },

    editDemoRoom: edit => {
      if (get().status !== 'demo') return false;
      const next = editDemo(latestLiveState, DEMO_USER_ID, edit);
      if (next === latestLiveState) return false;
      latestLiveState = next;
      set({roomState: next, lastFrameAt: new Date().toISOString()});
      return true;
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
        const {selectedObjectId} = get();
        set({
          paused: false,
          selectedObjectId: retainSelection(latestLiveState, selectedObjectId),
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
      if (tile && !get().paused && get().roomState.version?.source === 'preview') return;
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

    setMaxDpr: maxDpr => {
      hasUserMutatedLayers = true;
      set(state => {
        if (state.layers.maxDpr === maxDpr) return state;
        const layers = {...state.layers, maxDpr};
        persistLayerOptions(layers);
        return {layers};
      });
    },
    setMaxFps: maxFps => {
      hasUserMutatedLayers = true;
      set(state => {
        if (state.layers.maxFps === maxFps) return state;
        const layers = {...state.layers, maxFps};
        persistLayerOptions(layers);
        return {layers};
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
      const paused = get().paused;
      get().openRoom(activeRoomParams, roomName, shard, get().terrainEncoded, owner);
      if (paused) get().setPaused(true);
    },

    reset: initialShard => {
      owner = 0;
      resetIdentity();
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
        enterId: 0,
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
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      ('renderQuality' in parsed ||
        !isRoomDprCap((parsed as Record<string, unknown>).maxDpr) ||
        !isRoomTargetFps((parsed as Record<string, unknown>).maxFps))
    ) {
      persistLayerOptions(hydrated);
    }
  } catch {
    // Ignore corrupted persisted preference file
  }
});

registerCacheClearHook('terrain', () => {
  authGeneration++;
  clearRoomCache();
});

registerTerrainServerResetHook(resetServerUrl => {
  if (!identity || normalizeCacheServerUrl(identity.serverUrl) === resetServerUrl) {
    authGeneration++;
    clearRoomCache();
  }
});
