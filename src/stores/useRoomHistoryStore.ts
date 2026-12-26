import {normalizeCacheServerUrl} from '@core/cache-keys';
import {create} from 'zustand';

import type {OfficialBadgeParams} from '@core/badge';
import {t} from '@core/i18n';
import type {LiveRoomObject, LiveRoomState, LiveRoomUser} from '@core/live-room-state';
import {
  buildChunkFrameCache,
  createDemoHistorySession,
  explainHistory404,
  findTargetTickInChunk,
  getHistoryChunkBase,
  getLatestCompleteHistoryTick,
  resolveInitialHistoryTargetTick,
  HISTORY_CHUNK_SIZE,
  historyFrameToLiveRoomState,
  resolveNextPlaybackTick,
  resolvePlaybackAfterSeek,
  resolvePreviousPlaybackTick,
  SPECIAL_HISTORY_USERS,
  type DemoHistorySession,
  type HistoryChunkFrameCache,
  type HistorySeekOutcome,
  type HistoryTickResolveDirection,
} from '@core/room-history';
import {
  computeChunkActivitySummary,
  DEFAULT_HISTORY_WINDOW_CHUNKS,
  HISTORY_WINDOW_CHUNK_MULTIPLIERS,
  listWindowChunkBases,
  type HistoryChunkActivitySummary,
  type HistoryWindowChunkMultiplier,
} from '@core/room-history-timeline';
import {roomCache, roomKey, terrainRequests} from '@core/room-session';
import {ScreepsApiClient, ScreepsApiError} from '@core/screeps-api';
import {isValidRoomName} from '@core/screeps-routing';
import {
  getCachedHistoryChunkMeta,
  getCachedTerrain,
  getCachedUserDirectoryEntry,
  getCachedUsersForServer,
  hasCachedHistoryChunk,
  hydrateHistoryChunkCache,
  listCachedHistoryRoomEntries,
  loadCachedHistoryChunk,
  registerCacheClearHook,
  saveCachedHistoryChunk,
  setCachedTerrain,
  setCachedUserDirectoryEntry,
  updateCachedHistoryChunkSummary,
} from '@/utils/cache-manager';

export type HistoryPlaybackSpeed = 1 | 2 | 5 | 10;

export const HISTORY_SPEED_OPTIONS: readonly HistoryPlaybackSpeed[] = [1, 2, 5, 10];

// 1x = 1 tick/s, 2x = 2.5 tick/s, 5x = 6 tick/s, 10x = 12 tick/s
const PLAYBACK_INTERVAL_MS: Record<HistoryPlaybackSpeed, number> = {
  1: 1_000,
  2: 400,
  5: 167,
  10: 83,
};

const MAX_CACHED_CHUNKS = 24;
const PREFETCH_REMAINING_TICKS = 30;
const WARM_WINDOW_MAX_CHUNKS = 5;

export interface RoomHistoryConnectionParams {
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  userId?: string | null;
  username?: string | null;
  badge?: OfficialBadgeParams | null;
}

let sessionEpoch = 0;
let loadReqSeq = 0;
let playbackEpoch = 0;
let warmRunSeq = 0;
let playbackTimer: ReturnType<typeof setTimeout> | null = null;
let terrainAbortController: AbortController | null = null;
let activeParams: RoomHistoryConnectionParams | null = null;
let activeDemoSession: DemoHistorySession | null = null;

// Shared across profiles on the same server.
const chunkLruCache = new Map<string, HistoryChunkFrameCache>();
const chunkActivityCache = new Map<string, HistoryChunkActivitySummary>();
const inFlightPrefetchKeys = new Set<string>();
const inFlightUserLookups = new Set<string>();

function chunkCacheKey(
  params: RoomHistoryConnectionParams | null,
  shard: string,
  roomName: string,
  baseTick: number,
): string {
  const server = params?.mode === 'live' ? normalizeCacheServerUrl(params.serverUrl) : 'demo';
  return `${server}|${shard}:${roomName}:${baseTick}`;
}

function roomCachePrefix(
  params: RoomHistoryConnectionParams | null,
  shard: string,
  roomName: string,
): string {
  const server = params?.mode === 'live' ? normalizeCacheServerUrl(params.serverUrl) : 'demo';
  return `${server}|${shard}:${roomName}:`;
}

/**
 * Synchronous in-memory lookup only (expanded frames). Disk-backed raw chunks are loaded
 * asynchronously by `loadPersistedChunkIntoMemory` so the hot path never blocks on I/O.
 */
function getCachedChunk(key: string): HistoryChunkFrameCache | null {
  const existing = chunkLruCache.get(key);
  if (!existing) return null;
  // Refresh LRU recency
  chunkLruCache.delete(key);
  chunkLruCache.set(key, existing);
  return existing;
}

function setCachedChunk(key: string, cache: HistoryChunkFrameCache): void {
  if (chunkLruCache.has(key)) {
    chunkLruCache.delete(key);
  }
  chunkLruCache.set(key, cache);
  while (chunkLruCache.size > MAX_CACHED_CHUNKS) {
    const oldestKey = chunkLruCache.keys().next().value;
    if (oldestKey === undefined) break;
    chunkLruCache.delete(oldestKey);
    chunkActivityCache.delete(oldestKey);
  }
}

function getOrComputeActivitySummary(
  params: RoomHistoryConnectionParams | null,
  shard: string,
  roomName: string,
  cache: HistoryChunkFrameCache,
  chunkSize: number,
  forceRecompute = false,
): HistoryChunkActivitySummary {
  const key = chunkCacheKey(params, shard, roomName, cache.base);
  if (!forceRecompute) {
    const existing = chunkActivityCache.get(key);
    if (existing) return existing;
  }

  const prevBase = cache.base - chunkSize;
  let prevTailFrame: Record<string, LiveRoomObject> | null = null;
  let prevTailTick: number | null = null;

  if (prevBase >= 0) {
    const prevKey = chunkCacheKey(params, shard, roomName, prevBase);
    const prevChunk = chunkLruCache.get(prevKey);
    const wantedPrevTick = cache.base - 1;
    const frame = prevChunk?.frames[wantedPrevTick];
    if (frame) {
      prevTailFrame = frame;
      prevTailTick = wantedPrevTick;
    }
  }

  const summary = computeChunkActivitySummary(cache, prevTailFrame, prevTailTick);
  chunkActivityCache.set(key, summary);
  return summary;
}

function insertSortedUnique(list: readonly number[], value: number): number[] {
  if (list.includes(value)) return list as number[];
  const next = [...list, value];
  next.sort((a, b) => a - b);
  return next;
}

function areNumberArraysEqual(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function clearPlaybackTimer(): void {
  if (playbackTimer) {
    clearTimeout(playbackTimer);
    playbackTimer = null;
  }
}

function abortTerrainFetch(): void {
  if (terrainAbortController) {
    terrainAbortController.abort();
    terrainAbortController = null;
  }
}

interface RoomHistoryStoreState {
  enterId: number;
  seekId: number;
  active: boolean;
  isDemo: boolean;
  demoFirstTick: number | null;
  roomName: string | null;
  shard: string | null;
  terrainEncoded: string | null;
  chunkSize: number;
  windowChunks: HistoryWindowChunkMultiplier;
  bufferedChunkBases: number[];
  chunkActivitiesByBase: Record<number, HistoryChunkActivitySummary>;
  chunkTimestampsByBase: Record<number, number>;
  currentGameTime: number | null;
  latestTick: number | null;
  currentTick: number | null;
  chunkBase: number | null;
  chunkFirstTick: number | null;
  chunkLastTick: number | null;
  chunkTimestamp: number | null;
  playing: boolean;
  speed: HistoryPlaybackSpeed;
  loading: boolean;
  error: string | null;
  roomState: LiveRoomState | null;
  prevObjects: Record<string, LiveRoomObject> | null;
  prevTick: number | null;
  usersCache: Record<string, LiveRoomUser>;

  enterHistory: (
    params: RoomHistoryConnectionParams,
    roomName: string,
    shard?: string,
    initialTick?: number | null,
    seedTerrain?: string | null,
  ) => Promise<void>;
  seekToTick: (tick: number) => Promise<boolean>;
  stepTick: (delta: number) => Promise<boolean>;
  setWindowChunks: (chunks: HistoryWindowChunkMultiplier) => void;
  cycleWindowChunks: () => void;
  warmWindowChunks: (windowStart: number, windowEnd: number) => void;
  togglePlay: () => void;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: HistoryPlaybackSpeed) => void;
  cycleSpeed: () => void;
  exitHistory: () => void;
  reset: () => void;
}

export const useRoomHistoryStore = create<RoomHistoryStoreState>((set, get) => {
  const resolveUsersInBackground = (
    userIds: string[],
    params: RoomHistoryConnectionParams,
    expectedEpoch: number,
  ) => {
    if (params.mode !== 'live' || userIds.length === 0) return;

    const currentCache = get().usersCache;
    const hydratedFromShared: Record<string, LiveRoomUser> = {};
    const missing: string[] = [];

    for (const uid of userIds) {
      if (!uid || uid in SPECIAL_HISTORY_USERS) continue;
      if (currentCache[uid]) continue;

      const sharedEntry = getCachedUserDirectoryEntry(params.serverUrl, uid);
      if (sharedEntry) {
        hydratedFromShared[uid] = {
          _id: sharedEntry._id,
          username: sharedEntry.username,
          badge: sharedEntry.badge ?? null,
        };
        continue;
      }

      if (inFlightUserLookups.has(uid)) continue;
      missing.push(uid);
    }

    if (Object.keys(hydratedFromShared).length > 0) {
      set(state => {
        const nextUsersCache: Record<string, LiveRoomUser> = {
          ...state.usersCache,
          ...hydratedFromShared,
        };
        const nextRoomState = state.roomState
          ? historyFrameToLiveRoomState(
              state.roomState.objects,
              nextUsersCache,
              state.roomState.gameTime,
            )
          : state.roomState;
        return {
          usersCache: nextUsersCache,
          roomState: nextRoomState,
        };
      });
    }

    if (missing.length === 0) return;

    const api = new ScreepsApiClient({
      serverUrl: params.serverUrl,
      token: params.token ?? undefined,
    });

    for (const uid of missing) {
      inFlightUserLookups.add(uid);
      void api
        .findUserById(uid)
        .then(res => {
          const user = res?.user;
          if (!user?.username) return;
          setCachedUserDirectoryEntry(params.serverUrl, {
            _id: uid,
            username: user.username,
            badge: user.badge ?? null,
          });
          if (expectedEpoch !== sessionEpoch) return;
          set(state => {
            const nextUsersCache: Record<string, LiveRoomUser> = {
              ...state.usersCache,
              [uid]: {
                _id: uid,
                username: user.username,
                badge: user.badge ?? null,
              },
            };
            const nextRoomState = state.roomState
              ? historyFrameToLiveRoomState(
                  state.roomState.objects,
                  nextUsersCache,
                  state.roomState.gameTime,
                )
              : state.roomState;
            return {
              usersCache: nextUsersCache,
              roomState: nextRoomState,
            };
          });
        })
        .catch(() => {
          // Ignore single user lookup failures silently
        })
        .finally(() => {
          inFlightUserLookups.delete(uid);
        });
    }
  };

  /**
   * Reads one raw diff file from the cold disk layer (0 network), expands it into the in-memory LRU,
   * and keeps the hot-index waveform summary in sync. Resolves `null` when the chunk is not on disk
   * (or the file was missing/corrupted and got self-healed out of the index).
   */
  const loadPersistedChunkIntoMemory = async (
    params: RoomHistoryConnectionParams,
    roomName: string,
    shard: string,
    baseTick: number,
  ): Promise<HistoryChunkFrameCache | null> => {
    if (params.mode !== 'live') return null;
    const key = chunkCacheKey(params, shard, roomName, baseTick);
    const rawChunk = await loadCachedHistoryChunk(params.serverUrl, shard, roomName, baseTick);
    if (!rawChunk) return null;

    // Another path may have expanded this chunk while we were reading the file.
    const raced = getCachedChunk(key);
    if (raced) return raced;

    const frameCache = buildChunkFrameCache(rawChunk);
    setCachedChunk(key, frameCache);
    const persistedSummary = getCachedHistoryChunkMeta(
      params.serverUrl,
      shard,
      roomName,
      baseTick,
    )?.summary;
    if (persistedSummary) {
      chunkActivityCache.set(key, persistedSummary);
    } else {
      const summary = getOrComputeActivitySummary(
        params,
        shard,
        roomName,
        frameCache,
        get().chunkSize || HISTORY_CHUNK_SIZE,
      );
      updateCachedHistoryChunkSummary(params.serverUrl, shard, roomName, baseTick, summary);
    }
    return frameCache;
  };

  const fetchAndCacheChunk = async (
    params: RoomHistoryConnectionParams,
    roomName: string,
    shard: string,
    baseTick: number,
  ): Promise<HistoryChunkFrameCache> => {
    const key = chunkCacheKey(params, shard, roomName, baseTick);
    const cached = getCachedChunk(key);
    if (cached) return cached;

    if (params.mode === 'demo') {
      const demo = activeDemoSession;
      const chunk = demo?.chunks[baseTick];
      if (!chunk) {
        throw new ScreepsApiError(
          404,
          `demo://${roomName}/${baseTick}`,
          t('stores.roomHistory.demoChunkNotFound'),
        );
      }
      const frameCache = buildChunkFrameCache(chunk);
      setCachedChunk(key, frameCache);
      return frameCache;
    }

    const persisted = await loadPersistedChunkIntoMemory(params, roomName, shard, baseTick);
    if (persisted) return persisted;

    const api = new ScreepsApiClient({
      serverUrl: params.serverUrl,
      token: params.token ?? undefined,
    });
    const rawChunk = await api.getRoomHistoryChunk(roomName, baseTick, shard || undefined);
    const frameCache = buildChunkFrameCache(rawChunk);
    setCachedChunk(key, frameCache);
    const summary = getOrComputeActivitySummary(
      params,
      shard,
      roomName,
      frameCache,
      get().chunkSize || HISTORY_CHUNK_SIZE,
    );
    // Persist the compact raw diff (50-200 KB) as an independent file; never the expanded frames.
    void saveCachedHistoryChunk({
      serverUrl: params.serverUrl,
      shard,
      roomName,
      baseTick,
      rawChunk,
      summary,
    });
    return frameCache;
  };

  const recordChunkIntoTimeline = (
    params: RoomHistoryConnectionParams,
    roomName: string,
    shard: string,
    cache: HistoryChunkFrameCache,
    chunkSize: number,
  ) => {
    const summary = getOrComputeActivitySummary(params, shard, roomName, cache, chunkSize);

    // If the immediately following chunk is already cached, refresh its boundary summary
    // so its first tick reflects transitions from this chunk's tail frame.
    const nextBase = cache.base + chunkSize;
    const nextKey = chunkCacheKey(params, shard, roomName, nextBase);
    const nextCached = chunkLruCache.get(nextKey) ?? null;
    const nextSummary = nextCached
      ? getOrComputeActivitySummary(params, shard, roomName, nextCached, chunkSize, true)
      : null;

    if (params.mode === 'live') {
      updateCachedHistoryChunkSummary(params.serverUrl, shard, roomName, cache.base, summary);
      if (nextSummary) {
        updateCachedHistoryChunkSummary(params.serverUrl, shard, roomName, nextBase, nextSummary);
      }
    }

    const tailTick = nextBase - 1;
    const tailFrame = cache.frames[tailTick] ?? null;

    set(state => {
      if (!state.active || state.roomName !== roomName || (state.shard ?? '') !== shard) {
        return {};
      }

      const patch: Partial<RoomHistoryStoreState> = {};

      if (!state.bufferedChunkBases.includes(cache.base)) {
        patch.bufferedChunkBases = insertSortedUnique(state.bufferedChunkBases, cache.base);
      }

      let nextActivities = state.chunkActivitiesByBase;
      if (nextActivities[cache.base] !== summary) {
        nextActivities = {...nextActivities, [cache.base]: summary};
      }
      if (nextSummary && nextActivities[nextBase] !== nextSummary) {
        nextActivities = {...nextActivities, [nextBase]: nextSummary};
      }
      if (nextActivities !== state.chunkActivitiesByBase) {
        patch.chunkActivitiesByBase = nextActivities;
      }

      if (
        cache.timestamp !== null &&
        cache.timestamp > 0 &&
        state.chunkTimestampsByBase[cache.base] !== cache.timestamp
      ) {
        patch.chunkTimestampsByBase = {
          ...state.chunkTimestampsByBase,
          [cache.base]: cache.timestamp,
        };
      }

      // Seamlessly backfill prevObjects when parked at the first tick of the next chunk.
      if (tailFrame && state.currentTick === nextBase && state.prevObjects === null) {
        patch.prevObjects = tailFrame;
        patch.prevTick = tailTick;
      }

      return patch;
    });
  };

  const syncTimelineIndexesFromCache = (
    params: RoomHistoryConnectionParams,
    roomName: string,
    shard: string,
    chunkSize: number,
  ) => {
    const state = get();
    if (!state.active || state.roomName !== roomName || (state.shard ?? '') !== shard) {
      return;
    }

    const prefix = roomCachePrefix(params, shard, roomName);
    const basesSet = new Set<number>(state.bufferedChunkBases);
    let nextActivities = state.chunkActivitiesByBase;
    let nextTimestamps = state.chunkTimestampsByBase;

    const addChunkMeta = (chunk: HistoryChunkFrameCache) => {
      basesSet.add(chunk.base);
      const summary = getOrComputeActivitySummary(params, shard, roomName, chunk, chunkSize);
      if (nextActivities[chunk.base] !== summary) {
        if (nextActivities === state.chunkActivitiesByBase) {
          nextActivities = {...state.chunkActivitiesByBase};
        }
        nextActivities[chunk.base] = summary;
      }
      if (
        chunk.timestamp !== null &&
        chunk.timestamp > 0 &&
        nextTimestamps[chunk.base] !== chunk.timestamp
      ) {
        if (nextTimestamps === state.chunkTimestampsByBase) {
          nextTimestamps = {...state.chunkTimestampsByBase};
        }
        nextTimestamps[chunk.base] = chunk.timestamp;
      }
    };

    const memoryBases = new Set<number>();
    for (const [key, chunk] of chunkLruCache.entries()) {
      if (key.startsWith(prefix)) {
        addChunkMeta(chunk);
        memoryBases.add(chunk.base);
      }
    }

    // Hot manifest: every persisted chunk of this room (all window sizes) lights up with zero disk I/O.
    if (params.mode === 'live') {
      const entries = listCachedHistoryRoomEntries(params.serverUrl, shard, roomName);
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        basesSet.add(entry.base);
        if (memoryBases.has(entry.base)) continue;
        if (entry.summary && nextActivities[entry.base] !== entry.summary) {
          if (nextActivities === state.chunkActivitiesByBase) {
            nextActivities = {...state.chunkActivitiesByBase};
          }
          nextActivities[entry.base] = entry.summary;
        }
        if (
          entry.chunkTimestamp !== null &&
          entry.chunkTimestamp > 0 &&
          nextTimestamps[entry.base] !== entry.chunkTimestamp
        ) {
          if (nextTimestamps === state.chunkTimestampsByBase) {
            nextTimestamps = {...state.chunkTimestampsByBase};
          }
          nextTimestamps[entry.base] = entry.chunkTimestamp;
        }
      }
    }

    const nextBases = [...basesSet].sort((a, b) => a - b);
    const basesChanged = !areNumberArraysEqual(nextBases, state.bufferedChunkBases);
    const activitiesChanged = nextActivities !== state.chunkActivitiesByBase;
    const timestampsChanged = nextTimestamps !== state.chunkTimestampsByBase;

    if (!basesChanged && !activitiesChanged && !timestampsChanged) {
      return;
    }

    const patch: Partial<RoomHistoryStoreState> = {};
    if (basesChanged) patch.bufferedChunkBases = nextBases;
    if (activitiesChanged) patch.chunkActivitiesByBase = nextActivities;
    if (timestampsChanged) patch.chunkTimestampsByBase = nextTimestamps;
    set(patch);
  };

  const prefetchSingleBase = (
    params: RoomHistoryConnectionParams,
    roomName: string,
    shard: string,
    targetBase: number,
    chunkSize: number,
    minTick: number,
    latestTick: number | null,
    expectedEpoch: number,
  ) => {
    const minBase = getHistoryChunkBase(Math.max(0, minTick), chunkSize);
    if (targetBase < minBase) return;
    if (latestTick !== null && targetBase > latestTick) return;

    const key = chunkCacheKey(params, shard, roomName, targetBase);
    if (chunkLruCache.has(key) || inFlightPrefetchKeys.has(key)) {
      return;
    }

    inFlightPrefetchKeys.add(key);
    void fetchAndCacheChunk(params, roomName, shard, targetBase)
      .then(cache => {
        if (expectedEpoch !== sessionEpoch) return;
        recordChunkIntoTimeline(params, roomName, shard, cache, chunkSize);
        resolveUsersInBackground(cache.userIds, params, expectedEpoch);
      })
      .catch(() => {
        // Silent prefetch failure; real error will surface only if user actually seeks into it
      })
      .finally(() => {
        inFlightPrefetchKeys.delete(key);
      });
  };

  const maybePrefetchAdjacentChunks = (
    params: RoomHistoryConnectionParams,
    roomName: string,
    shard: string,
    currentTick: number,
    chunkBase: number,
    chunkLastTick: number | null,
    chunkSize: number,
    latestTick: number | null,
    minTick: number,
    speed: HistoryPlaybackSpeed,
    mode: 'seek' | 'playback',
    expectedEpoch: number,
  ) => {
    if (mode === 'seek') {
      prefetchSingleBase(
        params,
        roomName,
        shard,
        chunkBase - chunkSize,
        chunkSize,
        minTick,
        latestTick,
        expectedEpoch,
      );
      prefetchSingleBase(
        params,
        roomName,
        shard,
        chunkBase + chunkSize,
        chunkSize,
        minTick,
        latestTick,
        expectedEpoch,
      );
      return;
    }

    if (speed === 5 || speed === 10) {
      prefetchSingleBase(
        params,
        roomName,
        shard,
        chunkBase + chunkSize,
        chunkSize,
        minTick,
        latestTick,
        expectedEpoch,
      );
      prefetchSingleBase(
        params,
        roomName,
        shard,
        chunkBase + chunkSize * 2,
        chunkSize,
        minTick,
        latestTick,
        expectedEpoch,
      );
      return;
    }

    if (chunkLastTick !== null && currentTick >= chunkLastTick - PREFETCH_REMAINING_TICKS) {
      prefetchSingleBase(
        params,
        roomName,
        shard,
        chunkBase + chunkSize,
        chunkSize,
        minTick,
        latestTick,
        expectedEpoch,
      );
    }
  };

  const lookupPrevFrame = (
    shard: string,
    roomName: string,
    targetTick: number,
    chunkSize: number,
    currentCache: HistoryChunkFrameCache,
  ): {prevObjects: Record<string, LiveRoomObject> | null; prevTick: number | null} => {
    const wantedPrevTick = targetTick - 1;
    if (wantedPrevTick < 0) return {prevObjects: null, prevTick: null};
    if (wantedPrevTick >= currentCache.base && wantedPrevTick < currentCache.base + chunkSize) {
      const frame = currentCache.frames[wantedPrevTick];
      return frame
        ? {prevObjects: frame, prevTick: wantedPrevTick}
        : {prevObjects: null, prevTick: null};
    }
    const prevBase = getHistoryChunkBase(wantedPrevTick, chunkSize);
    const key = chunkCacheKey(activeParams, shard, roomName, prevBase);
    const prevChunk = chunkLruCache.get(key);
    const frame = prevChunk?.frames[wantedPrevTick];
    return frame
      ? {prevObjects: frame, prevTick: wantedPrevTick}
      : {prevObjects: null, prevTick: null};
  };

  const applyFrameFromCache = (
    cache: HistoryChunkFrameCache,
    requestedTick: number,
    expectedEpoch: number,
    direction: HistoryTickResolveDirection = 'nearest',
    source: 'manual' | 'playback' | 'init' = 'manual',
  ): HistorySeekOutcome => {
    let resolvedTick = findTargetTickInChunk(cache.recordedTicks, requestedTick, direction);
    if (resolvedTick === null && direction !== 'nearest' && cache.recordedTicks.length > 0) {
      resolvedTick = findTargetTickInChunk(cache.recordedTicks, requestedTick, 'nearest');
    }
    if (resolvedTick === null || !cache.frames[resolvedTick]) {
      clearPlaybackTimer();
      playbackEpoch += 1;
      set({
        chunkBase: cache.base,
        chunkFirstTick: cache.firstTick,
        chunkLastTick: cache.lastTick,
        chunkTimestamp: cache.timestamp,
        loading: false,
        playing: false,
        prevObjects: null,
        prevTick: null,
        error: t('stores.roomHistory.chunkNoRenderableFrames', {base: cache.base}),
      });
      return 'failed';
    }

    const state = get();
    const shard = state.shard ?? '';
    const roomName = state.roomName ?? cache.room;
    const chunkSize = state.chunkSize || HISTORY_CHUNK_SIZE;
    const liveState = historyFrameToLiveRoomState(
      cache.frames[resolvedTick],
      state.usersCache,
      resolvedTick,
    );
    const {prevObjects, prevTick} = lookupPrevFrame(
      shard,
      roomName,
      resolvedTick,
      chunkSize,
      cache,
    );

    const nextBuffered = state.bufferedChunkBases.includes(cache.base)
      ? state.bufferedChunkBases
      : insertSortedUnique(state.bufferedChunkBases, cache.base);
    const summary = activeParams
      ? getOrComputeActivitySummary(activeParams, shard, roomName, cache, chunkSize)
      : null;
    let nextActivities =
      summary && state.chunkActivitiesByBase[cache.base] !== summary
        ? {...state.chunkActivitiesByBase, [cache.base]: summary}
        : state.chunkActivitiesByBase;
    if (activeParams?.mode === 'live' && summary) {
      updateCachedHistoryChunkSummary(
        activeParams.serverUrl,
        shard,
        roomName,
        cache.base,
        summary,
      );
    }
    if (activeParams) {
      const nextBase = cache.base + chunkSize;
      const tailTick = nextBase - 1;
      if (cache.frames[tailTick]) {
        const nextKey = chunkCacheKey(activeParams, shard, roomName, nextBase);
        const nextCached = chunkLruCache.get(nextKey) ?? null;
        if (nextCached) {
          const nextSummary = getOrComputeActivitySummary(
            activeParams,
            shard,
            roomName,
            nextCached,
            chunkSize,
            true,
          );
          if (nextActivities[nextBase] !== nextSummary) {
            if (nextActivities === state.chunkActivitiesByBase) {
              nextActivities = {...state.chunkActivitiesByBase};
            }
            nextActivities[nextBase] = nextSummary;
          }
          if (activeParams.mode === 'live') {
            updateCachedHistoryChunkSummary(
              activeParams.serverUrl,
              shard,
              roomName,
              nextBase,
              nextSummary,
            );
          }
        }
      }
    }
    const nextTimestamps =
      cache.timestamp !== null &&
      cache.timestamp > 0 &&
      state.chunkTimestampsByBase[cache.base] !== cache.timestamp
        ? {...state.chunkTimestampsByBase, [cache.base]: cache.timestamp}
        : state.chunkTimestampsByBase;

    set({
      currentTick: resolvedTick,
      chunkBase: cache.base,
      chunkFirstTick: cache.firstTick,
      chunkLastTick: cache.lastTick,
      chunkTimestamp: cache.timestamp,
      bufferedChunkBases: nextBuffered,
      chunkActivitiesByBase: nextActivities,
      chunkTimestampsByBase: nextTimestamps,
      loading: false,
      error: null,
      roomState: liveState,
      prevObjects,
      prevTick,
    });

    if (activeParams) {
      if (cache.userIds.length > 0) {
        resolveUsersInBackground(cache.userIds, activeParams, expectedEpoch);
      }
      if (source === 'init' || source === 'manual') {
        const after = get();
        const minTick = after.isDemo && activeDemoSession ? activeDemoSession.firstTick : 0;
        const maxTick =
          after.isDemo && activeDemoSession ? activeDemoSession.latestTick : after.latestTick;
        maybePrefetchAdjacentChunks(
          activeParams,
          roomName,
          shard,
          resolvedTick,
          cache.base,
          cache.lastTick,
          chunkSize,
          maxTick,
          minTick,
          after.speed,
          'seek',
          expectedEpoch,
        );
      }
    }

    return 'applied';
  };

  const scheduleNextPlaybackStep = (
    expectedSessionEpoch: number,
    expectedPlaybackEpoch: number,
  ) => {
    clearPlaybackTimer();
    const state = get();
    if (
      !state.active ||
      !state.playing ||
      expectedSessionEpoch !== sessionEpoch ||
      expectedPlaybackEpoch !== playbackEpoch
    ) {
      return;
    }

    const delayMs = PLAYBACK_INTERVAL_MS[state.speed] ?? 1_000;
    playbackTimer = setTimeout(() => {
      playbackTimer = null;
      void runPlaybackTick(expectedSessionEpoch, expectedPlaybackEpoch);
    }, delayMs);
  };

  const performSeek = async (
    rawTick: number,
    direction: HistoryTickResolveDirection = 'nearest',
    source: 'manual' | 'playback' | 'init' = 'manual',
  ): Promise<HistorySeekOutcome> => {
    const state = get();
    if (!state.active || !state.roomName || !activeParams) return 'failed';

    if (source === 'manual') set({seekId: state.seekId + 1});
    const myEpoch = sessionEpoch;
    const targetTick = Math.max(0, Math.floor(Number(rawTick) || 0));
    const roomName = state.roomName;
    const shard = state.shard ?? '';
    const chunkSize = state.chunkSize || HISTORY_CHUNK_SIZE;
    const targetBase = getHistoryChunkBase(targetTick, chunkSize);
    const key = chunkCacheKey(activeParams, shard, roomName, targetBase);

    const resumePlaybackIfNeeded = () => {
      if (source !== 'manual' || myEpoch !== sessionEpoch) return;
      const after = get();
      if (after.active && after.playing) {
        playbackEpoch += 1;
        scheduleNextPlaybackStep(myEpoch, playbackEpoch);
      }
    };

    // O(1) synchronous path when the expanded chunk is already in the in-memory LRU cache
    const cached = getCachedChunk(key);
    if (cached) {
      loadReqSeq += 1;
      const outcome = applyFrameFromCache(cached, targetTick, myEpoch, direction, source);
      if (outcome === 'applied') {
        resumePlaybackIfNeeded();
      }
      return outcome;
    }

    loadReqSeq += 1;
    const myReqSeq = loadReqSeq;

    set({
      currentTick: targetTick,
      chunkBase: targetBase,
      loading: true,
      error: null,
    });

    try {
      const frameCache = await fetchAndCacheChunk(activeParams, roomName, shard, targetBase);
      if (myEpoch !== sessionEpoch || myReqSeq !== loadReqSeq) {
        return 'superseded';
      }
      const outcome = applyFrameFromCache(frameCache, targetTick, myEpoch, direction, source);
      if (outcome === 'applied') {
        resumePlaybackIfNeeded();
      }
      return outcome;
    } catch (err: any) {
      if (myEpoch !== sessionEpoch || myReqSeq !== loadReqSeq) {
        return 'superseded';
      }

      clearPlaybackTimer();
      playbackEpoch += 1;
      let errorMsg: string;
      if (err instanceof ScreepsApiError && err.status === 404) {
        if (get().isDemo && activeDemoSession) {
          errorMsg = t('stores.roomHistory.demoRangeLimit', {
            firstTick: activeDemoSession.firstTick,
            latestTick: activeDemoSession.latestTick,
          });
        } else {
          errorMsg = explainHistory404(
            roomName,
            targetBase,
            targetTick,
            get().currentGameTime,
            chunkSize,
          );
        }
      } else {
        errorMsg =
          err instanceof Error && err.message
            ? err.message
            : t('stores.roomHistory.loadChunkFailed', {base: targetBase});
      }

      set({
        loading: false,
        playing: false,
        error: errorMsg,
      });
      return 'failed';
    }
  };

  const runPlaybackTick = async (
    expectedSessionEpoch: number,
    expectedPlaybackEpoch: number,
  ) => {
    const state = get();
    if (
      !state.active ||
      !state.playing ||
      !state.roomName ||
      expectedSessionEpoch !== sessionEpoch ||
      expectedPlaybackEpoch !== playbackEpoch
    ) {
      return;
    }

    if (state.loading) {
      scheduleNextPlaybackStep(expectedSessionEpoch, expectedPlaybackEpoch);
      return;
    }

    const cur = state.currentTick ?? state.chunkFirstTick ?? 0;
    const chunkSize = state.chunkSize || HISTORY_CHUNK_SIZE;
    const chunkBase = state.chunkBase ?? getHistoryChunkBase(cur, chunkSize);
    const maxTick =
      state.isDemo && activeDemoSession ? activeDemoSession.latestTick : state.latestTick;
    const cached = getCachedChunk(
      chunkCacheKey(activeParams, state.shard ?? '', state.roomName, chunkBase),
    );
    const nextTick = resolveNextPlaybackTick(
      cached?.recordedTicks ?? [],
      cur,
      chunkBase,
      chunkSize,
      maxTick,
    );

    if (nextTick === null) {
      clearPlaybackTimer();
      playbackEpoch += 1;
      set({playing: false});
      return;
    }

    const outcome = await performSeek(nextTick, 'forward', 'playback');
    const after = get();
    const continuation = resolvePlaybackAfterSeek(outcome, {
      active: after.active,
      playing: after.playing,
      sameSession: expectedSessionEpoch === sessionEpoch,
      samePlayback: expectedPlaybackEpoch === playbackEpoch,
    });

    if (continuation === 'stop_and_pause') {
      clearPlaybackTimer();
      playbackEpoch += 1;
      if (after.playing) {
        set({playing: false});
      }
      return;
    }

    if (continuation === 'noop') {
      return;
    }

    if (
      outcome === 'applied' &&
      activeParams &&
      after.roomName &&
      after.shard !== null &&
      after.currentTick !== null &&
      after.chunkBase !== null
    ) {
      const minTick = after.isDemo && activeDemoSession ? activeDemoSession.firstTick : 0;
      const latestTick =
        after.isDemo && activeDemoSession ? activeDemoSession.latestTick : after.latestTick;
      maybePrefetchAdjacentChunks(
        activeParams,
        after.roomName,
        after.shard,
        after.currentTick,
        after.chunkBase,
        after.chunkLastTick,
        after.chunkSize,
        latestTick,
        minTick,
        after.speed,
        'playback',
        expectedSessionEpoch,
      );
    }

    scheduleNextPlaybackStep(expectedSessionEpoch, expectedPlaybackEpoch);
  };

  return {
    enterId: 0,
    active: false,
    seekId: 0,
    isDemo: false,
    demoFirstTick: null,
    roomName: null,
    shard: null,
    terrainEncoded: null,
    chunkSize: HISTORY_CHUNK_SIZE,
    windowChunks: DEFAULT_HISTORY_WINDOW_CHUNKS,
    bufferedChunkBases: [],
    chunkActivitiesByBase: {},
    chunkTimestampsByBase: {},
    currentGameTime: null,
    latestTick: null,
    currentTick: null,
    chunkBase: null,
    chunkFirstTick: null,
    chunkLastTick: null,
    chunkTimestamp: null,
    playing: false,
    speed: 2,
    loading: false,
    error: null,
    roomState: null,
    prevObjects: null,
    prevTick: null,
    usersCache: {},

    enterHistory: async (params, rawRoomName, rawShard, initialTick = null, seedTerrain = null) => {
      const cleanRoom = String(rawRoomName ?? '').trim().toUpperCase();
      const cleanShard = typeof rawShard === 'string' ? rawShard.trim() : '';

      clearPlaybackTimer();
      abortTerrainFetch();
      sessionEpoch += 1;
      loadReqSeq += 1;
      playbackEpoch += 1;
      warmRunSeq += 1;
      const myEpoch = sessionEpoch;
      activeParams = params;
      activeDemoSession = null;

      if (!isValidRoomName(cleanRoom)) {
        set({
          enterId: myEpoch,
          active: true,
          isDemo: params.mode === 'demo',
          demoFirstTick: null,
          roomName: cleanRoom || null,
          shard: cleanShard || 'shard0',
          terrainEncoded: null,
          bufferedChunkBases: [],
          chunkActivitiesByBase: {},
          chunkTimestampsByBase: {},
          playing: false,
          loading: false,
          error: t('stores.roomHistory.invalidRoomCoord'),
        });
        return;
      }

      if (params.mode === 'unauthenticated') {
        set({
          enterId: myEpoch,
          active: true,
          isDemo: false,
          demoFirstTick: null,
          roomName: cleanRoom,
          shard: cleanShard || 'shard0',
          terrainEncoded: null,
          bufferedChunkBases: [],
          chunkActivitiesByBase: {},
          chunkTimestampsByBase: {},
          playing: false,
          loading: false,
          error: t('stores.roomHistory.signInRequired'),
        });
        return;
      }

      // Seed shared user directory (live only), self user & special NPCs in usersCache
      const sharedUsers =
        params.mode === 'live' ? getCachedUsersForServer(params.serverUrl) : {};
      const seededUsers: Record<string, LiveRoomUser> = {
        ...sharedUsers,
        ...get().usersCache,
        '2': {_id: '2', username: 'Invader'},
        '3': {_id: '3', username: 'Source Keeper'},
      };
      if (params.userId && params.username) {
        seededUsers[params.userId] = {
          _id: params.userId,
          username: params.username,
          badge: params.badge ?? null,
        };
      }

      // Demo Mode: deterministic 3 chunks (10000 ~ 10299)
      if (params.mode === 'demo') {
        const resolvedShard = cleanShard || 'shard0';
        const demoSession = createDemoHistorySession(cleanRoom, resolvedShard);
        activeDemoSession = demoSession;

        const demoUsers: Record<string, LiveRoomUser> = {
          ...seededUsers,
          ...demoSession.users,
        };

        const defaultTick = Math.max(demoSession.firstTick, demoSession.latestTick - 50);
        const targetTick =
          initialTick !== null && initialTick !== undefined && Number.isFinite(initialTick)
            ? Math.max(demoSession.firstTick, Math.min(demoSession.latestTick, Math.floor(initialTick)))
            : defaultTick;

        set({
          enterId: myEpoch,
          active: true,
          isDemo: true,
          demoFirstTick: demoSession.firstTick,
          roomName: cleanRoom,
          shard: resolvedShard,
          terrainEncoded: demoSession.terrainEncoded,
          chunkSize: demoSession.chunkSize,
          bufferedChunkBases: [],
          chunkActivitiesByBase: {},
          chunkTimestampsByBase: {},
          currentGameTime: demoSession.latestTick + 1,
          latestTick: demoSession.latestTick,
          currentTick: targetTick,
          chunkBase: getHistoryChunkBase(targetTick, demoSession.chunkSize),
          chunkFirstTick: null,
          chunkLastTick: null,
          chunkTimestamp: null,
          playing: false,
          loading: true,
          error: null,
          roomState: null,
          prevObjects: null,
          prevTick: null,
          usersCache: demoUsers,
        });

        await performSeek(targetTick, 'nearest', 'init');
        if (myEpoch === sessionEpoch) {
          syncTimelineIndexesFromCache(params, cleanRoom, resolvedShard, demoSession.chunkSize);
        }
        return;
      }

      const terrainKey = roomKey(params.serverUrl, params.userId ?? '', cleanShard, cleanRoom, 'live');
      const cachedSession = roomCache.read(terrainKey, Date.now());
      const cachedTerrain =
        getCachedTerrain(params.serverUrl, cleanShard, cleanRoom) ??
        cachedSession?.terrain ??
        (seedTerrain && /^[0-3]{2500}$/.test(seedTerrain) ? seedTerrain : null);

      // Live Mode: fetch terrain (if uncached) & gameTime/version in parallel without opening a room WS
      set({
        enterId: myEpoch,
        active: true,
        isDemo: false,
        demoFirstTick: null,
        roomName: cleanRoom,
        shard: cleanShard,
        terrainEncoded: cachedTerrain,
        chunkSize: HISTORY_CHUNK_SIZE,
        bufferedChunkBases: [],
        chunkActivitiesByBase: {},
        chunkTimestampsByBase: {},
        currentGameTime: null,
        latestTick: null,
        currentTick:
          initialTick !== null && initialTick !== undefined && Number.isFinite(initialTick)
            ? Math.max(0, Math.floor(initialTick))
            : null,
        chunkBase: null,
        chunkFirstTick: null,
        chunkLastTick: null,
        chunkTimestamp: null,
        playing: false,
        loading: true,
        error: null,
        roomState: null,
        prevObjects: null,
        prevTick: null,
        usersCache: seededUsers,
      });

      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });

      if (!cachedTerrain) {
        const controller = new AbortController();
        terrainAbortController = controller;
        const {signal} = controller;
        void terrainRequests
          .run(terrainKey, signal, reqSignal =>
            api.getRoomTerrainEncoded(cleanRoom, cleanShard, {signal: reqSignal}),
          )
          .then(encoded => {
            if (!encoded || signal.aborted || myEpoch !== sessionEpoch) return;
            setCachedTerrain(params.serverUrl, cleanShard, cleanRoom, encoded);
            set({terrainEncoded: encoded});
          })
          .catch(() => {});
      }

      try {
        // Hydrate the hot chunk manifest (tens of KB) in parallel so the timeline lights up on first paint.
        const [timeRes, versionRes] = await Promise.all([
          api.getGameTime(cleanShard || undefined),
          api.getServerVersion().catch(() => null),
          hydrateHistoryChunkCache().catch(() => undefined),
        ]);

        if (myEpoch !== sessionEpoch) return;

        const rawChunkSize = Number(versionRes?.serverData?.historyChunkSize);
        const chunkSize =
          Number.isFinite(rawChunkSize) && rawChunkSize >= 1
            ? Math.floor(rawChunkSize)
            : HISTORY_CHUNK_SIZE;

        const gameTime = Number(timeRes?.time);
        const hasValidTime = Number.isFinite(gameTime) && gameTime >= 0;
        const latestComplete = hasValidTime
          ? Math.max(0, getLatestCompleteHistoryTick(gameTime, chunkSize))
          : null;

        const targetTick = resolveInitialHistoryTargetTick(initialTick, latestComplete);

        set({
          chunkSize,
          currentGameTime: hasValidTime ? Math.floor(gameTime) : null,
          latestTick: latestComplete,
          currentTick: targetTick,
          chunkBase: getHistoryChunkBase(targetTick, chunkSize),
        });
        syncTimelineIndexesFromCache(params, cleanRoom, cleanShard, chunkSize);

        await performSeek(targetTick, 'nearest', 'init');
        if (myEpoch === sessionEpoch) {
          syncTimelineIndexesFromCache(params, cleanRoom, cleanShard, chunkSize);
        }
      } catch (err: any) {
        if (myEpoch !== sessionEpoch) return;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : t('stores.roomHistory.fetchTickFailed');
        set({
          loading: false,
          playing: false,
          error: msg,
        });
      }
    },

    seekToTick: async rawTick => {
      const outcome = await performSeek(rawTick, 'nearest', 'manual');
      return outcome === 'applied';
    },

    stepTick: async delta => {
      const state = get();
      if (!state.active || !state.roomName || !activeParams) return false;
      const numericDelta = Math.trunc(Number(delta));
      if (!Number.isFinite(numericDelta) || numericDelta === 0) return false;

      const cur = state.currentTick ?? state.chunkFirstTick ?? state.latestTick ?? 0;
      const chunkSize = state.chunkSize || HISTORY_CHUNK_SIZE;
      const chunkBase = state.chunkBase ?? getHistoryChunkBase(cur, chunkSize);
      const minTick = state.isDemo && activeDemoSession ? activeDemoSession.firstTick : 0;
      const maxTick =
        state.isDemo && activeDemoSession ? activeDemoSession.latestTick : state.latestTick;

      if (numericDelta === 1) {
        const cached = getCachedChunk(
          chunkCacheKey(activeParams, state.shard ?? '', state.roomName, chunkBase),
        );
        const nextTick = resolveNextPlaybackTick(
          cached?.recordedTicks ?? [],
          cur,
          chunkBase,
          chunkSize,
          maxTick,
        );
        if (nextTick === null) return false;
        const outcome = await performSeek(nextTick, 'forward', 'manual');
        return outcome === 'applied';
      }

      if (numericDelta === -1) {
        const cached = getCachedChunk(
          chunkCacheKey(activeParams, state.shard ?? '', state.roomName, chunkBase),
        );
        const prevTick = resolvePreviousPlaybackTick(
          cached?.recordedTicks ?? [],
          cur,
          chunkBase,
          minTick,
        );
        if (prevTick === null) return false;
        const outcome = await performSeek(prevTick, 'backward', 'manual');
        return outcome === 'applied';
      }

      let nextTick = Math.max(minTick, Math.floor(cur + numericDelta));
      if (maxTick !== null) {
        nextTick = Math.min(maxTick, nextTick);
      }
      const outcome = await performSeek(nextTick, 'nearest', 'manual');
      return outcome === 'applied';
    },

    setWindowChunks: nextChunks => {
      if (nextChunks > 5) {
        warmRunSeq += 1;
      }
      set({windowChunks: nextChunks});
    },

    cycleWindowChunks: () => {
      const current = get().windowChunks;
      const idx = HISTORY_WINDOW_CHUNK_MULTIPLIERS.indexOf(current);
      const next =
        HISTORY_WINDOW_CHUNK_MULTIPLIERS[
          (idx + 1) % HISTORY_WINDOW_CHUNK_MULTIPLIERS.length
        ] ?? DEFAULT_HISTORY_WINDOW_CHUNKS;
      get().setWindowChunks(next);
    },

    warmWindowChunks: (windowStart, windowEnd) => {
      const state = get();
      if (!state.active || !state.roomName || !activeParams) return;
      if (!state.isDemo && state.latestTick === null) return;

      const params = activeParams;
      const roomName = state.roomName;
      const shard = state.shard ?? '';
      const chunkSize = state.chunkSize || HISTORY_CHUNK_SIZE;

      // Always hydrate already-cached memory & disk chunks for the visible window (zero network cost).
      syncTimelineIndexesFromCache(params, roomName, shard, chunkSize);

      // Network light-warming is strictly restricted to the smallest window (5 chunks) or Demo mode.
      if (!state.isDemo && state.windowChunks !== 5) return;

      const minTick = state.isDemo && activeDemoSession ? activeDemoSession.firstTick : 0;
      const maxTick =
        state.isDemo && activeDemoSession ? activeDemoSession.latestTick : state.latestTick;
      const minBase = getHistoryChunkBase(Math.max(0, minTick), chunkSize);
      const anchorTick = state.currentTick ?? windowStart;

      const windowBases = listWindowChunkBases(windowStart, windowEnd, chunkSize)
        .filter(base => {
          if (base < minBase) return false;
          if (maxTick !== null && base > maxTick) return false;
          const key = chunkCacheKey(params, shard, roomName, base);
          return !chunkLruCache.has(key) && !inFlightPrefetchKeys.has(key);
        })
        .sort((a, b) => Math.abs(a - anchorTick) - Math.abs(b - anchorTick));

      // Step 1: chunks already on disk are expanded into the memory LRU (zero network cost) so scrubbing
      // inside the default 500t window stays on the synchronous fast path.
      const diskBases =
        params.mode === 'live'
          ? windowBases.filter(base => hasCachedHistoryChunk(params.serverUrl, shard, roomName, base))
          : [];
      const diskBaseSet = new Set(diskBases);
      // Step 2: only chunks missing from both memory and disk are fetched, serially and lightly.
      const missingBases = windowBases
        .filter(base => !diskBaseSet.has(base))
        .slice(0, WARM_WINDOW_MAX_CHUNKS);

      if (diskBases.length === 0 && missingBases.length === 0) return;

      warmRunSeq += 1;
      const myWarmSeq = warmRunSeq;
      const myEpoch = sessionEpoch;

      const isWarmStillValid = () => {
        const curState = get();
        return (
          myEpoch === sessionEpoch &&
          myWarmSeq === warmRunSeq &&
          curState.active &&
          (curState.isDemo || curState.windowChunks === 5)
        );
      };

      void (async () => {
        for (let i = 0; i < diskBases.length; i += 1) {
          if (!isWarmStillValid()) return;
          const base = diskBases[i];
          const key = chunkCacheKey(params, shard, roomName, base);
          if (chunkLruCache.has(key) || inFlightPrefetchKeys.has(key)) continue;

          inFlightPrefetchKeys.add(key);
          try {
            const cache = await loadPersistedChunkIntoMemory(params, roomName, shard, base);
            if (myEpoch !== sessionEpoch) return;
            if (cache) {
              recordChunkIntoTimeline(params, roomName, shard, cache, chunkSize);
              resolveUsersInBackground(cache.userIds, params, myEpoch);
            }
          } catch {
            // Disk warm-up is best-effort; the chunk is re-fetched lazily on demand.
          } finally {
            inFlightPrefetchKeys.delete(key);
          }
        }

        for (let i = 0; i < missingBases.length; i += 1) {
          if (!isWarmStillValid()) break;

          const base = missingBases[i];
          const key = chunkCacheKey(params, shard, roomName, base);
          if (chunkLruCache.has(key) || inFlightPrefetchKeys.has(key)) {
            continue;
          }

          inFlightPrefetchKeys.add(key);
          try {
            const cache = await fetchAndCacheChunk(params, roomName, shard, base);
            if (myEpoch !== sessionEpoch) break;
            recordChunkIntoTimeline(params, roomName, shard, cache, chunkSize);
            resolveUsersInBackground(cache.userIds, params, myEpoch);
          } catch {
            // Abort warming immediately on any failure (404 / 429 / network) without surfacing errors.
            break;
          } finally {
            inFlightPrefetchKeys.delete(key);
          }
        }
      })();
    },

    setPlaying: nextPlaying => {
      const state = get();
      if (!state.active) return;

      if (!nextPlaying) {
        clearPlaybackTimer();
        playbackEpoch += 1;
        if (state.playing) {
          set({playing: false});
        }
        return;
      }

      // If at the very end (or no next valid frame <= latestTick), don't start an empty play loop
      if (!state.loading && state.roomName && state.currentTick !== null) {
        const chunkSize = state.chunkSize || HISTORY_CHUNK_SIZE;
        const chunkBase = state.chunkBase ?? getHistoryChunkBase(state.currentTick, chunkSize);
        const maxTick =
          state.isDemo && activeDemoSession ? activeDemoSession.latestTick : state.latestTick;
        const cached = getCachedChunk(
          chunkCacheKey(activeParams, state.shard ?? '', state.roomName, chunkBase),
        );
        const nextPlayable = resolveNextPlaybackTick(
          cached?.recordedTicks ?? [],
          state.currentTick,
          chunkBase,
          chunkSize,
          maxTick,
        );
        if (nextPlayable === null) {
          clearPlaybackTimer();
          playbackEpoch += 1;
          set({playing: false});
          return;
        }
      } else if (
        state.latestTick !== null &&
        state.currentTick !== null &&
        state.currentTick >= state.latestTick
      ) {
        clearPlaybackTimer();
        playbackEpoch += 1;
        set({playing: false});
        return;
      }

      playbackEpoch += 1;
      if (!state.playing) {
        set({playing: true, error: null});
      }
      scheduleNextPlaybackStep(sessionEpoch, playbackEpoch);
    },

    togglePlay: () => {
      get().setPlaying(!get().playing);
    },

    setSpeed: nextSpeed => {
      set({speed: nextSpeed});
      if (get().active && get().playing) {
        playbackEpoch += 1;
        scheduleNextPlaybackStep(sessionEpoch, playbackEpoch);
      }
    },

    cycleSpeed: () => {
      const current = get().speed;
      const idx = HISTORY_SPEED_OPTIONS.indexOf(current);
      const next = HISTORY_SPEED_OPTIONS[(idx + 1) % HISTORY_SPEED_OPTIONS.length] ?? 1;
      get().setSpeed(next);
    },

    exitHistory: () => {
      clearPlaybackTimer();
      abortTerrainFetch();
      sessionEpoch += 1;
      loadReqSeq += 1;
      playbackEpoch += 1;
      warmRunSeq += 1;
      activeParams = null;
      activeDemoSession = null;
      set({
        active: false,
        isDemo: false,
        demoFirstTick: null,
        roomName: null,
        shard: null,
        terrainEncoded: null,
        bufferedChunkBases: [],
        chunkActivitiesByBase: {},
        chunkTimestampsByBase: {},
        currentGameTime: null,
        latestTick: null,
        currentTick: null,
        chunkBase: null,
        chunkFirstTick: null,
        chunkLastTick: null,
        chunkTimestamp: null,
        playing: false,
        loading: false,
        error: null,
        roomState: null,
        prevObjects: null,
        prevTick: null,
      });
    },

    reset: () => {
      clearPlaybackTimer();
      abortTerrainFetch();
      sessionEpoch += 1;
      loadReqSeq += 1;
      playbackEpoch += 1;
      warmRunSeq += 1;
      activeParams = null;
      activeDemoSession = null;
      inFlightPrefetchKeys.clear();
      inFlightUserLookups.clear();
      set({
        active: false,
        isDemo: false,
        demoFirstTick: null,
        roomName: null,
        shard: null,
        terrainEncoded: null,
        chunkSize: HISTORY_CHUNK_SIZE,
        windowChunks: DEFAULT_HISTORY_WINDOW_CHUNKS,
        bufferedChunkBases: [],
        chunkActivitiesByBase: {},
        chunkTimestampsByBase: {},
        currentGameTime: null,
        latestTick: null,
        currentTick: null,
        chunkBase: null,
        chunkFirstTick: null,
        chunkLastTick: null,
        chunkTimestamp: null,
        playing: false,
        speed: 2,
        loading: false,
        error: null,
        roomState: null,
        prevObjects: null,
        prevTick: null,
        usersCache: {},
      });
    },
  };
});

registerCacheClearHook('snapshots', () => {
  chunkLruCache.clear();
  chunkActivityCache.clear();
});

registerCacheClearHook('profiles', () => {
  useRoomHistoryStore.setState({
    usersCache: {
      '2': {_id: '2', username: 'Invader'},
      '3': {_id: '3', username: 'Source Keeper'},
    },
  });
});
