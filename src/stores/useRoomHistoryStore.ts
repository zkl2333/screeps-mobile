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
import {roomCache, roomKey, terrainRequests} from '@core/room-session';
import {ScreepsApiClient, ScreepsApiError} from '@core/screeps-api';
import {isValidRoomName} from '@core/screeps-routing';
import {
  getCachedHistoryChunk,
  getCachedTerrain,
  getCachedUserDirectoryEntry,
  getCachedUsersForServer,
  registerCacheClearHook,
  setCachedHistoryChunk,
  setCachedTerrain,
  setCachedUserDirectoryEntry,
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

const MAX_CACHED_CHUNKS = 8;
const PREFETCH_REMAINING_TICKS = 15;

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
let playbackTimer: ReturnType<typeof setTimeout> | null = null;
let terrainAbortController: AbortController | null = null;
let activeParams: RoomHistoryConnectionParams | null = null;
let activeDemoSession: DemoHistorySession | null = null;

// Shared across profiles on the same server.
const chunkLruCache = new Map<string, HistoryChunkFrameCache>();
const inFlightPrefetchKeys = new Set<string>();
const inFlightUserLookups = new Set<string>();

function chunkCacheKey(params: RoomHistoryConnectionParams | null, shard: string, roomName: string, baseTick: number): string {
  const server = params?.mode === 'live' ? normalizeCacheServerUrl(params.serverUrl) : 'demo';
  return `${server}|${shard}:${roomName}:${baseTick}`;
}

function getCachedChunk(
  key: string,
  liveLookup?: {serverUrl: string; shard: string; roomName: string; baseTick: number} | null,
): HistoryChunkFrameCache | null {
  const existing = chunkLruCache.get(key);
  if (existing) {
    // Refresh LRU recency
    chunkLruCache.delete(key);
    chunkLruCache.set(key, existing);
    return existing;
  }
  if (liveLookup) {
    const persisted = getCachedHistoryChunk(
      liveLookup.serverUrl,
      liveLookup.shard,
      liveLookup.roomName,
      liveLookup.baseTick,
    );
    if (persisted) {
      setCachedChunk(key, persisted);
      return persisted;
    }
  }
  return null;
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
  }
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
  roomName: string | null;
  shard: string | null;
  terrainEncoded: string | null;
  chunkSize: number;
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

  const fetchAndCacheChunk = async (
    params: RoomHistoryConnectionParams,
    roomName: string,
    shard: string,
    baseTick: number,
  ): Promise<HistoryChunkFrameCache> => {
    const key = chunkCacheKey(params, shard, roomName, baseTick);
    const cached = getCachedChunk(
      key,
      params.mode === 'live'
        ? {serverUrl: params.serverUrl, shard, roomName, baseTick}
        : null,
    );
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

    const api = new ScreepsApiClient({
      serverUrl: params.serverUrl,
      token: params.token ?? undefined,
    });
    const rawChunk = await api.getRoomHistoryChunk(roomName, baseTick, shard || undefined);
    const frameCache = buildChunkFrameCache(rawChunk);
    setCachedChunk(key, frameCache);
    setCachedHistoryChunk(params.serverUrl, shard, roomName, baseTick, frameCache);
    return frameCache;
  };

  const maybePrefetchNextChunk = (
    params: RoomHistoryConnectionParams,
    roomName: string,
    shard: string,
    currentTick: number,
    chunkBase: number,
    chunkLastTick: number | null,
    chunkSize: number,
    latestTick: number | null,
    expectedEpoch: number,
  ) => {
    if (chunkLastTick === null) return;
    if (currentTick < chunkLastTick - PREFETCH_REMAINING_TICKS) return;

    const nextBase = chunkBase + chunkSize;
    if (latestTick !== null && nextBase > latestTick) return;

    const key = chunkCacheKey(params, shard, roomName, nextBase);
    if (
      chunkLruCache.has(key) ||
      (params.mode === 'live' && getCachedHistoryChunk(params.serverUrl, shard, roomName, nextBase)) ||
      inFlightPrefetchKeys.has(key)
    ) {
      return;
    }

    inFlightPrefetchKeys.add(key);
    void fetchAndCacheChunk(params, roomName, shard, nextBase)
      .then(cache => {
        if (expectedEpoch !== sessionEpoch) return;
        resolveUsersInBackground(cache.userIds, params, expectedEpoch);
      })
      .catch(() => {
        // Silent prefetch failure; real error will surface only if user actually seeks into it
      })
      .finally(() => {
        inFlightPrefetchKeys.delete(key);
      });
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
    const prevChunk =
      chunkLruCache.get(key) ??
      (activeParams?.mode === 'live'
        ? getCachedHistoryChunk(activeParams.serverUrl, shard, roomName, prevBase)
        : null);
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

    const usersCache = get().usersCache;
    const liveState = historyFrameToLiveRoomState(
      cache.frames[resolvedTick],
      usersCache,
      resolvedTick,
    );
    const state = get();
    const {prevObjects, prevTick} = lookupPrevFrame(
      state.shard ?? '',
      state.roomName ?? cache.room,
      resolvedTick,
      state.chunkSize || HISTORY_CHUNK_SIZE,
      cache,
    );

    set({
      currentTick: resolvedTick,
      chunkBase: cache.base,
      chunkFirstTick: cache.firstTick,
      chunkLastTick: cache.lastTick,
      chunkTimestamp: cache.timestamp,
      loading: false,
      error: null,
      roomState: liveState,
      prevObjects,
      prevTick,
    });

    if (activeParams && cache.userIds.length > 0) {
      resolveUsersInBackground(cache.userIds, activeParams, expectedEpoch);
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

    // O(1) synchronous path when chunk is already in LRU cache or shared persistent cache
    const cached = getCachedChunk(
      key,
      activeParams.mode === 'live'
        ? {serverUrl: activeParams.serverUrl, shard, roomName, baseTick: targetBase}
        : null,
    );
    if (cached) {
      loadReqSeq += 1;
      const outcome = applyFrameFromCache(cached, targetTick, myEpoch, direction);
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
      const outcome = applyFrameFromCache(frameCache, targetTick, myEpoch, direction);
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
    const cached = getCachedChunk(chunkCacheKey(activeParams, state.shard ?? '', state.roomName, chunkBase));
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
      maybePrefetchNextChunk(
        activeParams,
        after.roomName,
        after.shard,
        after.currentTick,
        after.chunkBase,
        after.chunkLastTick,
        after.chunkSize,
        after.latestTick,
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
    roomName: null,
    shard: null,
    terrainEncoded: null,
    chunkSize: HISTORY_CHUNK_SIZE,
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
      const myEpoch = sessionEpoch;
      activeParams = params;
      activeDemoSession = null;

      if (!isValidRoomName(cleanRoom)) {
        set({
          enterId: myEpoch,
          active: true,
          isDemo: params.mode === 'demo',
          roomName: cleanRoom || null,
          shard: cleanShard || 'shard0',
          terrainEncoded: null,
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
          roomName: cleanRoom,
          shard: cleanShard || 'shard0',
          terrainEncoded: null,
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
          roomName: cleanRoom,
          shard: resolvedShard,
          terrainEncoded: demoSession.terrainEncoded,
          chunkSize: demoSession.chunkSize,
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
        roomName: cleanRoom,
        shard: cleanShard,
        terrainEncoded: cachedTerrain,
        chunkSize: HISTORY_CHUNK_SIZE,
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
        const [timeRes, versionRes] = await Promise.all([
          api.getGameTime(cleanShard || undefined),
          api.getServerVersion().catch(() => null),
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

        await performSeek(targetTick, 'nearest', 'init');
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
        const cached = getCachedChunk(chunkCacheKey(activeParams, state.shard ?? '', state.roomName, chunkBase));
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
        const cached = getCachedChunk(chunkCacheKey(activeParams, state.shard ?? '', state.roomName, chunkBase));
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
        const cached = getCachedChunk(chunkCacheKey(activeParams, state.shard ?? '', state.roomName, chunkBase));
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
      activeParams = null;
      activeDemoSession = null;
      set({
        active: false,
        isDemo: false,
        roomName: null,
        shard: null,
        terrainEncoded: null,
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
      activeParams = null;
      activeDemoSession = null;
      inFlightPrefetchKeys.clear();
      inFlightUserLookups.clear();
      set({
        active: false,
        isDemo: false,
        roomName: null,
        shard: null,
        terrainEncoded: null,
        chunkSize: HISTORY_CHUNK_SIZE,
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
});

registerCacheClearHook('profiles', () => {
  useRoomHistoryStore.setState({
    usersCache: {
      '2': {_id: '2', username: 'Invader'},
      '3': {_id: '3', username: 'Source Keeper'},
    },
  });
});
