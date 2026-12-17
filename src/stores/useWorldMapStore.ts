import {roomKey, terrainRequests} from '@core/room-session';
import {create} from 'zustand';

import {t} from '@core/i18n';
import {formatMapVisualChannel} from '@core/map-visual';
import {isRateLimitApiError} from '@core/rate-limit';
import {
  createDemoRoomMap2,
  formatRoomMap2Channel,
  normalizeRoomMap2Payload,
  type RoomMap2Data,
} from '@core/room-map2';
import {ScreepsApiClient, type ScreepsWorldStartRoomResponse} from '@core/screeps-api';
import {inferServerPreset, isSeasonServerConfig} from '@core/screeps-routing';
import {ScreepsWsClient} from '@core/screeps-ws';
import {
  FALLBACK_TERRAIN_BATCH_CONCURRENCY,
  selectNextFallbackTerrainBatch,
} from '@core/seamless-world-sync';
import {
  chunkRoomNames,
  getWorldBoundsFromSize,
  isWithinWorldBounds,
  parseRoomName,
  type WorldBounds,
} from '@core/world-coords';
import {
  buildOfficialMapTileUrl,
  createDemoWorldMapState,
  DEFAULT_WORLD_MAP_PREFERENCES,
  getDisplayModeMeta,
  mergeMapRoomStat,
  normalizeMapStatsResponse,
  normalizeWorldMapDisplayMode,
  normalizeWorldMapPreferences,
  type MapRoomStat,
  type MapRoomUser,
  type WorldMapDisplayMode,
  type WorldMapPreferenceKey,
  type WorldMapPreferences,
} from '@core/world-map';
import {
  normalizeSeamlessRoomNavigation,
  shouldClearPendingNavigation,
  type PendingSeamlessNavigation,
  type SeamlessRoomNavigationInput,
} from '@core/world-navigation';
import {createPlatformJsonStorage} from '@/utils/cache-file-storage';
import {
  getCachedTerrain,
  getCachedUsersForServer,
  normalizeCacheServerUrl,
  registerCacheClearHook,
  registerTerrainServerResetHook,
  setCachedTerrain,
  setCachedUserDirectoryEntries,
} from '@/utils/cache-manager';
import {getCachedServerMapTileBaseUrl} from '@/utils/server-capabilities';

export type {PendingSeamlessNavigation, WorldMapPreferenceKey, WorldMapPreferences};

export interface WorldMapClientParams {
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  userId?: string | null;
}

export function mapRoomKey(shard: string, roomName: string): string {
  return `${shard}:${roomName}`;
}

const DEFAULT_BOUNDS = getWorldBoundsFromSize();
const MAX_CACHED_TERRAINS = 520;
const MAX_CACHED_ROOM_MAP2 = 180;
const MAX_LIVE_ROOM_MAP2_SUBSCRIPTIONS = 28;
const ROOM_MAP2_FLUSH_INTERVAL_MS = 200;

const worldMapPreferencesStorage = createPlatformJsonStorage({
  fileName: 'world-map-preferences-v1.json',
  webKey: 'world_map_preferences_v1',
});

let hasUserMutatedPreferences = false;

function persistWorldMapPreferences(prefs: WorldMapPreferences): void {
  void worldMapPreferencesStorage.write(JSON.stringify(prefs));
}

let sessionEpoch = 0;
let fallbackTerrainEpoch = 0;
let statsReqSeq = 0;
let navigationReqSeq = 0;
const sizeReqSeqByShard = new Map<string, number>();
const activeSizeShards = new Set<string>();
const activeTerrainReqs = new Set<string>();

interface FallbackTerrainQueueState {
  params: WorldMapClientParams;
  viewportRooms: string[];
  forcedRooms: Set<string>;
  failedKeys: Set<string>;
  running: boolean;
}

const fallbackQueueByShard = new Map<string, FallbackTerrainQueueState>();

// Dedicated on-demand roomMap2 WebSocket state (isolated from console & live room)
let roomMap2WsClient: ScreepsWsClient | null = null;
let roomMap2WsIdentity = '';
let roomMap2UseShardlessChannel = false;
const roomMap2UnsubsByRoom = new Map<string, () => void>();
const pendingRoomMap2Updates = new Map<string, RoomMap2Data>();
let roomFocused = false;
let roomMap2FlushTimer: ReturnType<typeof setTimeout> | null = null;

function clearRoomMap2FlushTimer(): void {
  if (roomMap2FlushTimer) {
    clearTimeout(roomMap2FlushTimer);
    roomMap2FlushTimer = null;
  }
}

function teardownRoomMap2Ws(): void {
  clearRoomMap2FlushTimer();
  pendingRoomMap2Updates.clear();
  for (const unsub of roomMap2UnsubsByRoom.values()) {
    try {
      unsub();
    } catch {
      // ignore unsubscribe errors
    }
  }
  roomMap2UnsubsByRoom.clear();
  if (roomMap2WsClient) {
    try {
      roomMap2WsClient.stop();
    } catch {
      // ignore close errors
    }
    roomMap2WsClient = null;
  }
  roomMap2WsIdentity = '';
  roomMap2UseShardlessChannel = false;
}

// Dedicated on-demand mapVisual WebSocket state (subscribes only when world map is focused & showMapVisuals is ON)
let mapVisualWsClient: ScreepsWsClient | null = null;
let mapVisualWsIdentity = '';
let mapVisualUnsub: (() => void) | null = null;
let mapVisualUseShardlessChannel = false;

function teardownMapVisualWs(): void {
  if (mapVisualUnsub) {
    try {
      mapVisualUnsub();
    } catch {
      // ignore unsubscribe errors
    }
    mapVisualUnsub = null;
  }
  if (mapVisualWsClient) {
    try {
      mapVisualWsClient.stop();
    } catch {
      // ignore close errors
    }
    mapVisualWsClient = null;
  }
  mapVisualWsIdentity = '';
  mapVisualUseShardlessChannel = false;
}

async function mapLimited<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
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

function prioritizeRoomsByCenter(
  rooms: readonly string[],
  roomsByKey: Record<string, MapRoomStat>,
  shard: string,
  limit: number,
): string[] {
  const parsedList: Array<{roomName: string; wx: number; wy: number}> = [];
  const seen = new Set<string>();

  for (const raw of rooms) {
    const parsed = parseRoomName(raw);
    if (!parsed || seen.has(parsed.roomName)) continue;
    seen.add(parsed.roomName);

    const stat = roomsByKey[mapRoomKey(shard, parsed.roomName)];
    if (stat?.status === 'closed') continue;
    parsedList.push({roomName: parsed.roomName, wx: parsed.wx, wy: parsed.wy});
  }

  if (parsedList.length === 0) return [];

  let sumWx = 0;
  let sumWy = 0;
  for (const item of parsedList) {
    sumWx += item.wx;
    sumWy += item.wy;
  }
  const cx = sumWx / parsedList.length;
  const cy = sumWy / parsedList.length;

  parsedList.sort((a, b) => {
    const da = (a.wx - cx) * (a.wx - cx) + (a.wy - cy) * (a.wy - cy);
    const db = (b.wx - cx) * (b.wx - cx) + (b.wy - cy) * (b.wy - cy);
    return da - db;
  });

  return parsedList.slice(0, limit).map(item => item.roomName);
}

interface WorldMapState {
  shard: string;
  displayMode: WorldMapDisplayMode;
  preferences: WorldMapPreferences;
  worldSizeByShard: Record<string, WorldBounds>;
  roomsByKey: Record<string, MapRoomStat>;
  usersById: Record<string, MapRoomUser>;
  terrainsByKey: Record<string, string>;
  roomMap2ByKey: Record<string, RoomMap2Data>;
  roomMap2Connected: boolean;
  mapVisualByShard: Record<string, string | null>;
  statsMaxByMode: Partial<Record<WorldMapDisplayMode, number>>;
  selectedRoomName: string | null;
  pendingNavigation: PendingSeamlessNavigation | null;
  loadingStats: boolean;
  error: string | null;
  errorIsRateLimited: boolean;
  notice: string | null;

  applySharedShard: (shard: string) => void;
  setDisplayMode: (mode: WorldMapDisplayMode) => void;
  setPreference: <K extends WorldMapPreferenceKey>(key: K, value: WorldMapPreferences[K]) => void;
  togglePreference: (key: WorldMapPreferenceKey) => void;
  resetPreferences: () => void;
  selectRoom: (roomName: string | null) => void;
  requestSeamlessRoomNavigation: (params: SeamlessRoomNavigationInput) => void;
  clearPendingNavigation: (seq?: number) => void;
  clearError: () => void;
  clearNotice: () => void;

  ensureWorldSize: (params: WorldMapClientParams, shard: string) => Promise<WorldBounds>;
  fetchWorldStartRoom: (
    params: WorldMapClientParams,
    options?: {shard?: string; defaultShard?: string},
  ) => Promise<ScreepsWorldStartRoomResponse | null>;
  fetchViewportStats: (
    params: WorldMapClientParams,
    rooms: readonly string[],
    options?: {force?: boolean; shard?: string; displayMode?: WorldMapDisplayMode},
  ) => Promise<void>;
  ensureFallbackTerrains: (
    params: WorldMapClientParams,
    shard: string,
    rooms: readonly string[],
    options?: {bypassOfficialCheck?: boolean},
  ) => Promise<void>;
  syncRoomMap2Subscriptions: (
    params: WorldMapClientParams,
    shard: string,
    rooms: readonly string[],
    enabled: boolean,
    focused?: boolean,
  ) => void;
  syncMapVisualSubscription: (
    params: WorldMapClientParams,
    shard: string,
    enabled: boolean,
  ) => void;
  reset: (initialShard?: string, server?: string) => void;
}

type SharedWorld = Pick<WorldMapState,
  'worldSizeByShard' | 'roomsByKey' | 'usersById' | 'terrainsByKey' | 'roomMap2ByKey'
>;
const worlds = new Map<string, SharedWorld>();
let currentServer: string | undefined;

export const useWorldMapStore = create<WorldMapState>((set, get) => {
  const flushPendingRoomMap2 = (expectedEpoch: number) => {
    roomMap2FlushTimer = null;
    if (expectedEpoch !== sessionEpoch || pendingRoomMap2Updates.size === 0) {
      pendingRoomMap2Updates.clear();
      return;
    }

    const batch = Array.from(pendingRoomMap2Updates.entries());
    pendingRoomMap2Updates.clear();

    set(state => {
      const next: Record<string, RoomMap2Data> = {...state.roomMap2ByKey};
      for (const [key, data] of batch) {
        // Refresh LRU recency order by deleting and re-inserting at the tail
        if (Object.prototype.hasOwnProperty.call(next, key)) {
          delete next[key];
        }
        next[key] = data;
      }
      return {
        roomMap2ByKey: trimRecordCache(next, MAX_CACHED_ROOM_MAP2),
      };
    });
  };

  const enqueueRoomMap2Update = (key: string, data: RoomMap2Data, expectedEpoch: number) => {
    if (expectedEpoch !== sessionEpoch) return;
    pendingRoomMap2Updates.set(key, data);
    if (!roomMap2FlushTimer) {
      roomMap2FlushTimer = setTimeout(() => {
        flushPendingRoomMap2(expectedEpoch);
      }, roomFocused ? 500 : ROOM_MAP2_FLUSH_INTERVAL_MS);
    }
  };

  return {
    shard: 'shard0',
    displayMode: 'owner0',
    preferences: {...DEFAULT_WORLD_MAP_PREFERENCES},
    worldSizeByShard: {},
    roomsByKey: {},
    usersById: {},
    terrainsByKey: {},
    roomMap2ByKey: {},
    roomMap2Connected: false,
    mapVisualByShard: {},
    statsMaxByMode: {},
    selectedRoomName: null,
    pendingNavigation: null,
    loadingStats: false,
    error: null,
    errorIsRateLimited: false,
    notice: null,

    applySharedShard: nextShard => {
      if (!nextShard || nextShard === get().shard) return;
      statsReqSeq += 1;
      fallbackTerrainEpoch += 1;
      fallbackQueueByShard.clear();
      teardownRoomMap2Ws();
      teardownMapVisualWs();
      set({
        shard: nextShard,
        selectedRoomName: null,
        loadingStats: false,
        roomMap2Connected: false,
        error: null,
        errorIsRateLimited: false,
        notice: null,
      });
    },

    setDisplayMode: nextMode => {
      const normalizedMode = normalizeWorldMapDisplayMode(nextMode);
      if (normalizedMode === get().displayMode) return;
      statsReqSeq += 1;
      set({
        displayMode: normalizedMode,
        loadingStats: false,
        error: null,
        errorIsRateLimited: false,
        notice: null,
      });
    },

    setPreference: (key, value) => {
      hasUserMutatedPreferences = true;
      set(state => {
        if (state.preferences[key] === value) return state;
        const nextPrefs: WorldMapPreferences = {
          ...state.preferences,
          [key]: value,
        };
        persistWorldMapPreferences(nextPrefs);
        if (key === 'showMapVisuals' && value === false) {
          teardownMapVisualWs();
        }
        return {preferences: nextPrefs};
      });
    },

    togglePreference: key => {
      const current = get().preferences[key];
      if (typeof current !== 'boolean') return;
      get().setPreference(key, !current as WorldMapPreferences[typeof key]);
    },

    resetPreferences: () => {
      hasUserMutatedPreferences = true;
      const nextPrefs: WorldMapPreferences = {...DEFAULT_WORLD_MAP_PREFERENCES};
      persistWorldMapPreferences(nextPrefs);
      set({preferences: nextPrefs});
    },

    selectRoom: roomName => {
      set({selectedRoomName: roomName ? roomName.trim().toUpperCase() : null});
    },

    requestSeamlessRoomNavigation: params => {
      const nextSeq = ++navigationReqSeq;
      const normalized = normalizeSeamlessRoomNavigation(params, nextSeq);
      if (!normalized) return;
      set({pendingNavigation: normalized});
    },

    clearPendingNavigation: seq => {
      const current = get().pendingNavigation;
      if (!shouldClearPendingNavigation(current, seq)) return;
      set({pendingNavigation: null});
    },

    clearError: () => set({error: null, errorIsRateLimited: false}),

    clearNotice: () => set({notice: null}),

    ensureWorldSize: async (params, shard) => {
      const existing = get().worldSizeByShard[shard];
      if (existing) return existing;

      if (params.mode === 'demo' || params.mode === 'unauthenticated') {
        const bounds = DEFAULT_BOUNDS;
        set(state => ({
          worldSizeByShard: {...state.worldSizeByShard, [shard]: bounds},
        }));
        return bounds;
      }

      if (activeSizeShards.has(shard)) {
        return DEFAULT_BOUNDS;
      }

      const epoch = sessionEpoch;
      const seq = (sizeReqSeqByShard.get(shard) ?? 0) + 1;
      sizeReqSeqByShard.set(shard, seq);
      activeSizeShards.add(shard);
      const isCurrentSizeReq = () =>
        epoch === sessionEpoch && sizeReqSeqByShard.get(shard) === seq;
      try {
        const api = new ScreepsApiClient({
          serverUrl: params.serverUrl,
          token: params.token ?? undefined,
        });
        const res = await api.getWorldSize(shard);
        const bounds = getWorldBoundsFromSize(res.width, res.height);
        if (isCurrentSizeReq()) {
          set(state => ({
            worldSizeByShard: {...state.worldSizeByShard, [shard]: bounds},
          }));
        }
        return bounds;
      } catch {
        const fallback = DEFAULT_BOUNDS;
        if (isCurrentSizeReq()) {
          set(state => ({
            worldSizeByShard: state.worldSizeByShard[shard]
              ? state.worldSizeByShard
              : {...state.worldSizeByShard, [shard]: fallback},
          }));
        }
        return fallback;
      } finally {
        if (isCurrentSizeReq()) {
          activeSizeShards.delete(shard);
        }
      }
    },

    fetchWorldStartRoom: async (params, options = {}) => {
      if (params.mode !== 'live' || !params.serverUrl) {
        return null;
      }

      const epoch = sessionEpoch;
      const requestedShard =
        typeof options.shard === 'string' && options.shard.trim()
          ? options.shard.trim()
          : undefined;
      const routeShard =
        requestedShard ??
        (isSeasonServerConfig({
          serverUrl: params.serverUrl,
          defaultShard: options.defaultShard,
        })
          ? 'shardSeason'
          : undefined);

      try {
        const api = new ScreepsApiClient({
          serverUrl: params.serverUrl,
          token: params.token ?? undefined,
        });
        const response = await api.getWorldStartRoom(
          requestedShard,
          routeShard ? {shard: routeShard} : {},
        );
        if (epoch !== sessionEpoch) {
          return null;
        }
        return response ?? null;
      } catch {
        // Silently degrade to owned rooms / W0N0 without showing an error banner on the world map
        return null;
      }
    },

    fetchViewportStats: async (params, rooms, options = {}) => {
      if (params.mode === 'unauthenticated') return;

      const targetShard = options.shard ?? get().shard;
      const targetMode = options.displayMode ?? get().displayMode;
      const apiStatName = getDisplayModeMeta(targetMode).statName;
      const force = Boolean(options.force);
      const bounds = get().worldSizeByShard[targetShard] ?? DEFAULT_BOUNDS;
      const currentRooms = get().roomsByKey;

      const missing: string[] = [];
      const seen = new Set<string>();
      for (const raw of rooms) {
        const parsed = parseRoomName(raw);
        if (!parsed) continue;
        if (!isWithinWorldBounds(parsed.wx, parsed.wy, bounds)) continue;
        if (seen.has(parsed.roomName)) continue;
        seen.add(parsed.roomName);

        const cached = currentRooms[mapRoomKey(targetShard, parsed.roomName)];
        if (!force && cached) {
          if (cached.status === 'closed') continue;
          if (cached.loadedModes[targetMode]) continue;
        }
        missing.push(parsed.roomName);
      }

      if (missing.length === 0) return;

      if (params.mode === 'demo') {
        const demo = createDemoWorldMapState(targetShard, missing);
        set(state => {
          const nextRooms = {...state.roomsByKey};
          for (const [roomName, stat] of Object.entries(demo.rooms)) {
            const key = mapRoomKey(targetShard, roomName);
            nextRooms[key] = mergeMapRoomStat(nextRooms[key], stat);
          }
          const nextTerrains = {...state.terrainsByKey};
          for (const [roomName, encoded] of Object.entries(demo.terrains)) {
            nextTerrains[mapRoomKey(targetShard, roomName)] = encoded;
          }
          const nextMap2 = {...state.roomMap2ByKey};
          for (const [roomName, stat] of Object.entries(demo.rooms)) {
            const key = mapRoomKey(targetShard, roomName);
            nextMap2[key] = createDemoRoomMap2(roomName, stat, demo.terrains[roomName]);
          }
          const statsMaxByMode = {...state.statsMaxByMode};
          for (const key of Object.keys(demo.statsMax) as WorldMapDisplayMode[]) {
            statsMaxByMode[key] = Math.max(statsMaxByMode[key] ?? 0, demo.statsMax[key]);
          }
          return {
            roomsByKey: nextRooms,
            usersById: {...state.usersById, ...demo.users},
            terrainsByKey: trimRecordCache(nextTerrains, MAX_CACHED_TERRAINS),
            roomMap2ByKey: trimRecordCache(nextMap2, MAX_CACHED_ROOM_MAP2),
            statsMaxByMode,
            loadingStats: false,
            error: null,
            errorIsRateLimited: false,
            notice: null,
          };
        });
        return;
      }

      const epoch = sessionEpoch;
      const reqSeq = ++statsReqSeq;
      const isStale = () =>
        epoch !== sessionEpoch ||
        reqSeq !== statsReqSeq ||
        get().shard !== targetShard ||
        get().displayMode !== targetMode;

      set({loadingStats: true, error: null, errorIsRateLimited: false});

      try {
        const api = new ScreepsApiClient({
          serverUrl: params.serverUrl,
          token: params.token ?? undefined,
        });

        const chunks = chunkRoomNames(missing, 250);
        const mergedRooms: Record<string, MapRoomStat> = {};
        const mergedUsers: Record<string, MapRoomUser> = {};
        let chunkStatsMax = 0;
        let usedTerminalFallback = false;

        for (const chunk of chunks) {
          if (isStale()) return;

          let payload;
          try {
            payload = await api.getMapStats(chunk, apiStatName, targetShard);
          } catch (err) {
            if (apiStatName === 'terminal0' && !isRateLimitApiError(err)) {
              payload = await api.getMapStats(chunk, 'owner0', targetShard);
              usedTerminalFallback = true;
            } else {
              throw err;
            }
          }
          if (isStale()) return;

          const normalized = normalizeMapStatsResponse(payload, targetShard, targetMode);
          if (normalized.statsMax > chunkStatsMax) {
            chunkStatsMax = normalized.statsMax;
          }
          for (const [uid, user] of Object.entries(normalized.users)) {
            mergedUsers[uid] = user;
          }
          for (const [roomName, stat] of Object.entries(normalized.rooms)) {
            mergedRooms[roomName] = mergeMapRoomStat(mergedRooms[roomName], stat);
          }
        }

        if (isStale()) return;

        const dirEntries = Object.values(mergedUsers)
          .filter(u => u.id && u.id !== '2' && u.id !== '3' && u.username)
          .map(u => ({
            _id: u.id,
            username: u.username,
            badge: u.badge ?? null,
          }));
        if (dirEntries.length > 0) {
          setCachedUserDirectoryEntries(params.serverUrl, dirEntries);
        }
        const sharedDirUsers = getCachedUsersForServer(params.serverUrl);
        const sharedUsers: Record<string, MapRoomUser> = {};
        for (const [uid, entry] of Object.entries(sharedDirUsers)) {
          sharedUsers[uid] = {
            id: entry._id,
            username: entry.username,
            badge: entry.badge ?? null,
          };
        }

        set(state => {
          const nextRooms = {...state.roomsByKey};
          for (const [roomName, stat] of Object.entries(mergedRooms)) {
            const key = mapRoomKey(targetShard, roomName);
            nextRooms[key] = mergeMapRoomStat(nextRooms[key], stat);
          }
          const prevMax = state.statsMaxByMode[targetMode] ?? 0;
          return {
            roomsByKey: nextRooms,
            usersById: {...sharedUsers, ...state.usersById, ...mergedUsers},
            statsMaxByMode:
              chunkStatsMax > 0
                ? {
                    ...state.statsMaxByMode,
                    [targetMode]: Math.max(prevMax, chunkStatsMax),
                  }
                : state.statsMaxByMode,
            loadingStats: false,
            error: null,
            errorIsRateLimited: false,
            notice: usedTerminalFallback
              ? t('stores.worldMap.terminalLayerUnsupported')
              : apiStatName === 'terminal0'
                ? null
                : state.notice,
          };
        });
      } catch (err: any) {
        if (isStale()) return;
        set({
          loadingStats: false,
          error: err?.message ? String(err.message) : t('stores.worldMap.fetchFailed'),
          errorIsRateLimited: isRateLimitApiError(err),
        });
      }
    },

    ensureFallbackTerrains: async (params, shard, rooms, options?: {bypassOfficialCheck?: boolean}) => {
      if (params.mode !== 'live' || rooms.length === 0) return;

      const normalizedRooms: string[] = [];
      const seenRooms = new Set<string>();
      for (const raw of rooms) {
        const parsed = parseRoomName(raw);
        if (!parsed || seenRooms.has(parsed.roomName)) continue;
        seenRooms.add(parsed.roomName);
        normalizedRooms.push(parsed.roomName);
      }
      if (normalizedRooms.length === 0) return;

      const hydrateFromSharedCache = (targetRooms: readonly string[], serverUrl: string): void => {
        const currentTerrains = get().terrainsByKey;
        const hydratedFromShared: Record<string, string> = {};
        for (const roomName of targetRooms) {
          const key = mapRoomKey(shard, roomName);
          if (currentTerrains[key]) continue;
          const sharedTerrain = getCachedTerrain(serverUrl, shard, roomName);
          if (sharedTerrain) {
            hydratedFromShared[key] = sharedTerrain;
          }
        }
        if (Object.keys(hydratedFromShared).length > 0) {
          set(state => ({
            terrainsByKey: trimRecordCache(
              {...state.terrainsByKey, ...hydratedFromShared},
              MAX_CACHED_TERRAINS,
            ),
          }));
        }
      };

      // Always zero-network hydrate from local persistent terrainCache regardless of whether
      // static PNG tiles are configured, giving instant fallback while remote PNG tiles load.
      hydrateFromSharedCache(normalizedRooms, params.serverUrl);

      // Official main server & dynamically resolved map-url-replace servers render PNG tiles
      // directly, unless explicitly bypassed as an onError fallback for a failed tile.
      const customMapTileBaseUrl = getCachedServerMapTileBaseUrl(params.serverUrl);
      if (
        !options?.bypassOfficialCheck &&
        buildOfficialMapTileUrl(params.serverUrl, shard, normalizedRooms[0], customMapTileBaseUrl) !== null
      ) {
        return;
      }

      let queue = fallbackQueueByShard.get(shard);
      if (!queue) {
        queue = {
          params,
          viewportRooms: [],
          forcedRooms: new Set<string>(),
          failedKeys: new Set<string>(),
          running: false,
        };
        fallbackQueueByShard.set(shard, queue);
      } else {
        queue.params = params;
      }

      if (options?.bypassOfficialCheck) {
        const currentTerrains = get().terrainsByKey;
        for (const roomName of normalizedRooms) {
          const key = mapRoomKey(shard, roomName);
          if (!currentTerrains[key]) {
            queue.failedKeys.delete(key);
            queue.forcedRooms.add(roomName);
          }
        }
      } else {
        queue.viewportRooms = normalizedRooms;
      }

      if (queue.running) {
        return;
      }

      const expectedSessionEpoch = sessionEpoch;
      const expectedFallbackEpoch = fallbackTerrainEpoch;
      queue.running = true;

      try {
        while (
          expectedSessionEpoch === sessionEpoch &&
          expectedFallbackEpoch === fallbackTerrainEpoch &&
          get().shard === shard &&
          fallbackQueueByShard.get(shard) === queue
        ) {
          const activeParams = queue.params;
          if (activeParams.mode !== 'live') break;

          if (queue.forcedRooms.size > 0) {
            hydrateFromSharedCache(Array.from(queue.forcedRooms), activeParams.serverUrl);
            const loadedTerrains = get().terrainsByKey;
            for (const roomName of Array.from(queue.forcedRooms)) {
              if (loadedTerrains[mapRoomKey(shard, roomName)]) {
                queue.forcedRooms.delete(roomName);
              }
            }
          }
          if (queue.viewportRooms.length > 0) {
            hydrateFromSharedCache(queue.viewportRooms, activeParams.serverUrl);
          }

          const state = get();
          const {batch} = selectNextFallbackTerrainBatch({
            shard,
            forcedRooms: Array.from(queue.forcedRooms),
            viewportRooms: queue.viewportRooms,
            roomsByKey: state.roomsByKey,
            terrainsByKey: state.terrainsByKey,
            inFlightKeys: activeTerrainReqs,
            failedKeys: queue.failedKeys,
            batchSize: FALLBACK_TERRAIN_BATCH_CONCURRENCY,
          });

          if (batch.length === 0) {
            break;
          }

          const api = new ScreepsApiClient({
            serverUrl: activeParams.serverUrl,
            token: activeParams.token ?? undefined,
          });

          for (const roomName of batch) {
            activeTerrainReqs.add(mapRoomKey(shard, roomName));
          }

          await mapLimited(batch, roomFocused ? 1 : FALLBACK_TERRAIN_BATCH_CONCURRENCY, async roomName => {
            const key = mapRoomKey(shard, roomName);
            try {
              const requestKey = roomKey(activeParams.serverUrl, activeParams.userId ?? '', shard, roomName, 'live');
              const encoded = await terrainRequests.run(requestKey, new AbortController().signal,
                signal => api.getRoomTerrainEncoded(roomName, shard, {signal}));
              if (encoded) {
                setCachedTerrain(activeParams.serverUrl, shard, roomName, encoded);
                if (expectedSessionEpoch === sessionEpoch) {
                  set(prev => ({
                    terrainsByKey: trimRecordCache(
                      {...prev.terrainsByKey, [key]: encoded},
                      MAX_CACHED_TERRAINS,
                    ),
                  }));
                }
              } else {
                queue.failedKeys.add(key);
              }
            } catch {
              queue.failedKeys.add(key);
            } finally {
              queue.forcedRooms.delete(roomName);
              if (expectedSessionEpoch === sessionEpoch) {
                activeTerrainReqs.delete(key);
              }
            }
          });
        }
      } finally {
        queue.running = false;
      }
    },

    syncRoomMap2Subscriptions: (params, shard, rooms, enabled, focused = false) => {
      roomFocused = focused;
      if (!enabled || params.mode === 'unauthenticated' || rooms.length === 0) {
        teardownRoomMap2Ws();
        if (get().roomMap2Connected) {
          set({roomMap2Connected: false});
        }
        return;
      }

      if (params.mode === 'demo') {
        teardownRoomMap2Ws();
        if (get().roomMap2Connected) {
          set({roomMap2Connected: false});
        }

        const state = get();
        const prioritized = prioritizeRoomsByCenter(
          rooms,
          state.roomsByKey,
          shard,
          64,
        );
        const generated: Array<[string, RoomMap2Data]> = [];
        for (const roomName of prioritized) {
          const key = mapRoomKey(shard, roomName);
          if (state.roomMap2ByKey[key]) continue;
          const stat = state.roomsByKey[key];
          const encodedTerrain = state.terrainsByKey[key] ?? null;
          generated.push([key, createDemoRoomMap2(roomName, stat, encodedTerrain)]);
        }

        if (generated.length > 0) {
          set(prev => {
            const next = {...prev.roomMap2ByKey};
            for (const [key, data] of generated) {
              next[key] = data;
            }
            return {
              roomMap2ByKey: trimRecordCache(next, MAX_CACHED_ROOM_MAP2),
            };
          });
        }
        return;
      }

      // Live mode: on-demand WS subscription (max 28 rooms closest to viewport center)
      if (!params.token || !params.serverUrl) {
        teardownRoomMap2Ws();
        if (get().roomMap2Connected) {
          set({roomMap2Connected: false});
        }
        return;
      }

      const state = get();
      const targetRooms = prioritizeRoomsByCenter(
        rooms,
        state.roomsByKey,
        shard,
        focused ? 9 : MAX_LIVE_ROOM_MAP2_SUBSCRIPTIONS,
      );

      if (targetRooms.length === 0) {
        teardownRoomMap2Ws();
        if (get().roomMap2Connected) {
          set({roomMap2Connected: false});
        }
        return;
      }

      const epoch = sessionEpoch;
      const cleanShard = shard.trim();
      const identity = `${params.serverUrl}|${params.token}|${cleanShard}`;

      if (!roomMap2WsClient || roomMap2WsIdentity !== identity) {
        teardownRoomMap2Ws();
        roomMap2WsIdentity = identity;
        roomMap2UseShardlessChannel = false;

        const wsClient = new ScreepsWsClient({
          serverUrl: params.serverUrl,
          token: params.token,
          defaultShard: cleanShard || 'shard0',
          subscribeUserStreams: false,
          onStateChange: status => {
            if (epoch !== sessionEpoch || roomMap2WsClient !== wsClient) return;
            const connected = Boolean(status.connected && status.authenticated);
            if (get().roomMap2Connected !== connected) {
              set({roomMap2Connected: connected});
            }
          },
        });
        roomMap2WsClient = wsClient;
        void wsClient.start();
      }

      const ws = roomMap2WsClient;
      if (!ws) return;

      const targetSet = new Set(targetRooms);
      const isCustomServer = inferServerPreset(params.serverUrl) === 'custom';

      // Unsubscribe rooms that moved out of the prioritized window
      for (const [roomName, unsub] of Array.from(roomMap2UnsubsByRoom.entries())) {
        if (!targetSet.has(roomName)) {
          try {
            unsub();
          } catch {
            // ignore
          }
          roomMap2UnsubsByRoom.delete(roomName);
        }
      }

      const subscribeRoom = (roomName: string, allowShardlessFallback: boolean) => {
        if (epoch !== sessionEpoch || roomMap2WsClient !== ws) return;
        const channelShard =
          isCustomServer && roomMap2UseShardlessChannel ? undefined : cleanShard || undefined;
        const channel = formatRoomMap2Channel(roomName, channelShard);

        const prevUnsub = roomMap2UnsubsByRoom.get(roomName);
        if (prevUnsub) {
          try {
            prevUnsub();
          } catch {
            // ignore
          }
          roomMap2UnsubsByRoom.delete(roomName);
        }

        const unsub = ws.subscribeChannel(channel, frame => {
          if (epoch !== sessionEpoch || roomMap2WsClient !== ws) return;

          if (frame?.type === 'channel_error') {
            if (
              allowShardlessFallback &&
              isCustomServer &&
              !roomMap2UseShardlessChannel &&
              cleanShard
            ) {
              roomMap2UseShardlessChannel = true;
              const activeRooms = Array.from(roomMap2UnsubsByRoom.keys());
              for (const rName of activeRooms) {
                subscribeRoom(rName, false);
              }
            }
            return;
          }

          if (frame?.type === 'roomMap2' && frame.payload) {
            const normalized = normalizeRoomMap2Payload(frame.payload);
            const key = mapRoomKey(cleanShard || frame.shard || 'shard0', roomName);
            enqueueRoomMap2Update(key, normalized, epoch);
          }
        });

        roomMap2UnsubsByRoom.set(roomName, unsub);
      };

      // Subscribe newly visible rooms
      for (const roomName of targetRooms) {
        if (!roomMap2UnsubsByRoom.has(roomName)) {
          subscribeRoom(roomName, true);
        }
      }
    },

    syncMapVisualSubscription: (params, shard, enabled) => {
      const cleanUserId = typeof params.userId === 'string' ? params.userId.trim() : '';
      const cleanShard = typeof shard === 'string' ? shard.trim() : '';

      if (
        !enabled ||
        params.mode !== 'live' ||
        !params.token ||
        !params.serverUrl ||
        !cleanUserId
      ) {
        teardownMapVisualWs();
        return;
      }

      const epoch = sessionEpoch;
      const isCustomServer = inferServerPreset(params.serverUrl) === 'custom';
      const identity = `${params.serverUrl}|${params.token}|${cleanUserId}|${cleanShard}`;

      if (mapVisualWsClient && mapVisualWsIdentity === identity && mapVisualUnsub) {
        return;
      }

      teardownMapVisualWs();
      mapVisualWsIdentity = identity;
      mapVisualUseShardlessChannel = false;

      const wsClient = new ScreepsWsClient({
        serverUrl: params.serverUrl,
        token: params.token,
        defaultShard: cleanShard || 'shard0',
        userId: cleanUserId,
        subscribeUserStreams: false,
      });
      mapVisualWsClient = wsClient;

      const subscribeMapVisual = (allowShardlessFallback: boolean) => {
        if (epoch !== sessionEpoch || mapVisualWsClient !== wsClient) return;
        const channelShard =
          isCustomServer && mapVisualUseShardlessChannel ? undefined : cleanShard || undefined;
        const channel = formatMapVisualChannel(cleanUserId, channelShard);
        if (!channel) return;

        if (mapVisualUnsub) {
          try {
            mapVisualUnsub();
          } catch {
            // ignore
          }
          mapVisualUnsub = null;
        }

        mapVisualUnsub = wsClient.subscribeChannel(channel, frame => {
          if (epoch !== sessionEpoch || mapVisualWsClient !== wsClient) return;

          if (frame?.type === 'channel_error') {
            if (
              allowShardlessFallback &&
              isCustomServer &&
              !mapVisualUseShardlessChannel &&
              cleanShard
            ) {
              mapVisualUseShardlessChannel = true;
              subscribeMapVisual(false);
            }
            return;
          }

          if (frame?.type === 'mapVisual') {
            const targetShard = cleanShard || frame.shard || 'shard0';
            const nextPayload = typeof frame.payload === 'string' ? frame.payload : null;
            const prevPayload = get().mapVisualByShard[targetShard] ?? null;
            if (prevPayload !== nextPayload) {
              set(state => ({
                mapVisualByShard: {
                  ...state.mapVisualByShard,
                  [targetShard]: nextPayload,
                },
              }));
            }
          }
        });
      };

      subscribeMapVisual(true);
      void wsClient.start();
    },

    reset: (initialShard, server) => {
      if (currentServer) {
        const {worldSizeByShard, roomsByKey, usersById, terrainsByKey, roomMap2ByKey} = get();
        worlds.set(currentServer, {worldSizeByShard, roomsByKey, usersById, terrainsByKey, roomMap2ByKey});
      }
      currentServer = server;
      const shared = server ? worlds.get(server) : undefined;
      const nextShard =
        typeof initialShard === 'string' && initialShard.trim() ? initialShard.trim() : 'shard0';
      sessionEpoch += 1;
      fallbackTerrainEpoch += 1;
      statsReqSeq += 1;
      sizeReqSeqByShard.clear();
      activeSizeShards.clear();
      activeTerrainReqs.clear();
      fallbackQueueByShard.clear();
      teardownRoomMap2Ws();
      teardownMapVisualWs();
      set({
        shard: nextShard,
        displayMode: 'owner0',
        worldSizeByShard: {},
        roomsByKey: {},
        usersById: {},
        terrainsByKey: {},
        roomMap2ByKey: {},
        ...shared,
        roomMap2Connected: false,
        mapVisualByShard: {},
        statsMaxByMode: {},
        selectedRoomName: null,
        pendingNavigation: null,
        loadingStats: false,
        error: null,
        errorIsRateLimited: false,
        notice: null,
      });
    },
  };
});

// Hydrate persisted world map preferences on startup (non-blocking)
void worldMapPreferencesStorage.read().then(raw => {
  if (!raw || hasUserMutatedPreferences) return;
  try {
    const parsed = JSON.parse(raw);
    const hydrated = normalizeWorldMapPreferences(parsed, DEFAULT_WORLD_MAP_PREFERENCES);
    useWorldMapStore.setState({preferences: hydrated});
  } catch {
    // Ignore corrupted persisted preference file
  }
});

function trimRecordCache<T>(
  record: Record<string, T>,
  maxSize: number,
): Record<string, T> {
  const keys = Object.keys(record);
  if (keys.length <= maxSize) return record;
  const trimmed: Record<string, T> = {};
  const keepKeys = keys.slice(keys.length - maxSize);
  for (const key of keepKeys) {
    trimmed[key] = record[key];
  }
  return trimmed;
}

registerCacheClearHook('terrain', () => {
  for (const queue of fallbackQueueByShard.values()) {
    queue.failedKeys.clear();
  }
  for (const world of worlds.values()) world.terrainsByKey = {};
  useWorldMapStore.setState({terrainsByKey: {}});
});

registerTerrainServerResetHook(resetServerUrl => {
  for (const queue of fallbackQueueByShard.values()) {
    if (normalizeCacheServerUrl(queue.params.serverUrl) === resetServerUrl) {
      queue.failedKeys.clear();
    }
  }
  for (const [worldKey, world] of worlds.entries()) {
    if (normalizeCacheServerUrl(worldKey) === resetServerUrl) {
      world.terrainsByKey = {};
    }
  }
  if (!currentServer || normalizeCacheServerUrl(currentServer) === resetServerUrl) {
    useWorldMapStore.setState({terrainsByKey: {}});
  }
});

registerCacheClearHook('profiles', () => {
  for (const world of worlds.values()) world.usersById = {};
  useWorldMapStore.setState({usersById: {}});
});
