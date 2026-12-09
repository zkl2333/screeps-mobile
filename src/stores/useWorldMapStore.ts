import {create} from 'zustand';

import {ScreepsApiClient} from '@core/screeps-api';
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
  mergeMapRoomStat,
  normalizeMapStatsResponse,
  type MapRoomStat,
  type MapRoomUser,
  type WorldMapDisplayMode,
} from '@core/world-map';

export interface WorldMapClientParams {
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
}

export function mapRoomKey(shard: string, roomName: string): string {
  return `${shard}:${roomName}`;
}

const DEFAULT_BOUNDS = getWorldBoundsFromSize();
const MAX_CACHED_TERRAINS = 120;

let sessionEpoch = 0;
let statsReqSeq = 0;
const sizeReqSeqByShard = new Map<string, number>();
const activeSizeShards = new Set<string>();
const activeTerrainReqs = new Set<string>();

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

interface WorldMapState {
  shard: string;
  displayMode: WorldMapDisplayMode;
  worldSizeByShard: Record<string, WorldBounds>;
  roomsByKey: Record<string, MapRoomStat>;
  usersById: Record<string, MapRoomUser>;
  terrainsByKey: Record<string, string>;
  statsMaxByMode: Partial<Record<WorldMapDisplayMode, number>>;
  selectedRoomName: string | null;
  loadingStats: boolean;
  error: string | null;

  setShard: (shard: string) => void;
  setDisplayMode: (mode: WorldMapDisplayMode) => void;
  selectRoom: (roomName: string | null) => void;
  clearError: () => void;

  ensureWorldSize: (params: WorldMapClientParams, shard: string) => Promise<WorldBounds>;
  fetchViewportStats: (
    params: WorldMapClientParams,
    rooms: readonly string[],
    options?: {force?: boolean; shard?: string; displayMode?: WorldMapDisplayMode},
  ) => Promise<void>;
  ensureFallbackTerrains: (
    params: WorldMapClientParams,
    shard: string,
    rooms: readonly string[],
  ) => Promise<void>;
  reset: () => void;
}

export const useWorldMapStore = create<WorldMapState>((set, get) => ({
  shard: 'shard0',
  displayMode: 'owner0',
  worldSizeByShard: {},
  roomsByKey: {},
  usersById: {},
  terrainsByKey: {},
  statsMaxByMode: {},
  selectedRoomName: null,
  loadingStats: false,
  error: null,

  setShard: nextShard => {
    if (!nextShard || nextShard === get().shard) return;
    statsReqSeq += 1;
    set({
      shard: nextShard,
      selectedRoomName: null,
      loadingStats: false,
      error: null,
    });
  },

  setDisplayMode: nextMode => {
    if (nextMode === get().displayMode) return;
    statsReqSeq += 1;
    set({
      displayMode: nextMode,
      loadingStats: false,
      error: null,
    });
  },

  selectRoom: roomName => {
    set({selectedRoomName: roomName ? roomName.trim().toUpperCase() : null});
  },

  clearError: () => set({error: null}),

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

  fetchViewportStats: async (params, rooms, options = {}) => {
    if (params.mode === 'unauthenticated') return;

    const targetShard = options.shard ?? get().shard;
    const targetMode = options.displayMode ?? get().displayMode;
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
        return {
          roomsByKey: nextRooms,
          usersById: {...state.usersById, ...demo.users},
          terrainsByKey: trimCache(nextTerrains, MAX_CACHED_TERRAINS),
          statsMaxByMode: {
            ...state.statsMaxByMode,
            ...demo.statsMax,
          },
          loadingStats: false,
          error: null,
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

    set({loadingStats: true, error: null});

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });

      const chunks = chunkRoomNames(missing, 250);
      const mergedRooms: Record<string, MapRoomStat> = {};
      const mergedUsers: Record<string, MapRoomUser> = {};
      let chunkStatsMax = 0;

      for (const chunk of chunks) {
        if (isStale()) return;

        let payload;
        try {
          payload = await api.getMapStats(chunk, targetMode, targetShard);
        } catch (err) {
          if (targetMode === 'power0') {
            payload = await api.getMapStats(chunk, 'owner0', targetShard);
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

      set(state => {
        const nextRooms = {...state.roomsByKey};
        for (const [roomName, stat] of Object.entries(mergedRooms)) {
          const key = mapRoomKey(targetShard, roomName);
          nextRooms[key] = mergeMapRoomStat(nextRooms[key], stat);
        }
        const prevMax = state.statsMaxByMode[targetMode] ?? 0;
        return {
          roomsByKey: nextRooms,
          usersById: {...state.usersById, ...mergedUsers},
          statsMaxByMode:
            chunkStatsMax > 0
              ? {
                  ...state.statsMaxByMode,
                  [targetMode]: Math.max(prevMax, chunkStatsMax),
                }
              : state.statsMaxByMode,
          loadingStats: false,
          error: null,
        };
      });
    } catch (err: any) {
      if (isStale()) return;
      set({
        loadingStats: false,
        error: err?.message ? String(err.message) : '拉取世界地图数据失败',
      });
    }
  },

  ensureFallbackTerrains: async (params, shard, rooms) => {
    if (params.mode !== 'live' || rooms.length === 0) return;

    // Official main server renders CloudFront PNG tiles directly via expo-image.
    if (buildOfficialMapTileUrl(params.serverUrl, shard, rooms[0]) !== null) {
      return;
    }

    const currentTerrains = get().terrainsByKey;
    const missing = rooms
      .filter(roomName => {
        const key = mapRoomKey(shard, roomName);
        return !currentTerrains[key] && !activeTerrainReqs.has(key);
      })
      .slice(0, 24);

    if (missing.length === 0) return;

    const api = new ScreepsApiClient({
      serverUrl: params.serverUrl,
      token: params.token ?? undefined,
    });

    const epoch = sessionEpoch;
    for (const roomName of missing) {
      activeTerrainReqs.add(mapRoomKey(shard, roomName));
    }

    await mapLimited(missing, 3, async roomName => {
      const key = mapRoomKey(shard, roomName);
      try {
        const encoded = await api.getRoomTerrainEncoded(roomName, shard);
        if (encoded && epoch === sessionEpoch) {
          set(state => ({
            terrainsByKey: trimCache(
              {...state.terrainsByKey, [key]: encoded},
              MAX_CACHED_TERRAINS,
            ),
          }));
        }
      } finally {
        if (epoch === sessionEpoch) {
          activeTerrainReqs.delete(key);
        }
      }
    });
  },

  reset: () => {
    sessionEpoch += 1;
    statsReqSeq += 1;
    sizeReqSeqByShard.clear();
    activeSizeShards.clear();
    activeTerrainReqs.clear();
    set({
      shard: 'shard0',
      displayMode: 'owner0',
      worldSizeByShard: {},
      roomsByKey: {},
      usersById: {},
      terrainsByKey: {},
      statsMaxByMode: {},
      selectedRoomName: null,
      loadingStats: false,
      error: null,
    });
  },
}));

function trimCache(
  record: Record<string, string>,
  maxSize: number,
): Record<string, string> {
  const keys = Object.keys(record);
  if (keys.length <= maxSize) return record;
  const trimmed: Record<string, string> = {};
  const keepKeys = keys.slice(keys.length - maxSize);
  for (const key of keepKeys) {
    trimmed[key] = record[key];
  }
  return trimmed;
}
