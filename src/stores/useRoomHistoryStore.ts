import {create} from 'zustand';

import type {OfficialBadgeParams} from '@core/badge';
import type {LiveRoomState, LiveRoomUser} from '@core/live-room-state';
import {
  buildChunkFrameCache,
  createDemoHistorySession,
  explainHistory404,
  getHistoryChunkBase,
  getLatestCompleteHistoryTick,
  HISTORY_CHUNK_SIZE,
  historyFrameToLiveRoomState,
  SPECIAL_HISTORY_USERS,
  type DemoHistorySession,
  type HistoryChunkFrameCache,
} from '@core/room-history';
import {ScreepsApiClient, ScreepsApiError} from '@core/screeps-api';
import {isValidRoomName} from '@core/screeps-routing';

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
let playbackTimer: ReturnType<typeof setTimeout> | null = null;
let activeParams: RoomHistoryConnectionParams | null = null;
let activeDemoSession: DemoHistorySession | null = null;

// LRU chunk cache: key = `${shard}:${roomName}:${baseTick}`
const chunkLruCache = new Map<string, HistoryChunkFrameCache>();
const inFlightPrefetchKeys = new Set<string>();
const inFlightUserLookups = new Set<string>();

function chunkCacheKey(shard: string, roomName: string, baseTick: number): string {
  return `${shard}:${roomName}:${baseTick}`;
}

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
  }
}

function clearPlaybackTimer(): void {
  if (playbackTimer) {
    clearTimeout(playbackTimer);
    playbackTimer = null;
  }
}

function findNearestTickInChunk(cache: HistoryChunkFrameCache, targetTick: number): number | null {
  if (cache.frames[targetTick]) return targetTick;
  if (cache.recordedTicks.length === 0) return null;

  let nearest = cache.recordedTicks[0];
  let bestDist = Math.abs(nearest - targetTick);
  for (const tick of cache.recordedTicks) {
    const dist = Math.abs(tick - targetTick);
    if (dist < bestDist) {
      bestDist = dist;
      nearest = tick;
    }
  }
  return nearest;
}

interface RoomHistoryStoreState {
  active: boolean;
  isDemo: boolean;
  roomName: string | null;
  shard: string | null;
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
  usersCache: Record<string, LiveRoomUser>;

  enterHistory: (
    params: RoomHistoryConnectionParams,
    roomName: string,
    shard?: string,
    initialTick?: number | null,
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
    const missing = userIds.filter(uid => {
      if (!uid || uid in SPECIAL_HISTORY_USERS) return false;
      if (currentCache[uid]) return false;
      if (inFlightUserLookups.has(uid)) return false;
      return true;
    });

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
          if (expectedEpoch !== sessionEpoch) return;
          const user = res?.user;
          if (!user?.username) return;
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
    const key = chunkCacheKey(shard, roomName, baseTick);
    const cached = getCachedChunk(key);
    if (cached) return cached;

    if (params.mode === 'demo') {
      const demo = activeDemoSession;
      const chunk = demo?.chunks[baseTick];
      if (!chunk) {
        throw new ScreepsApiError(404, `demo://${roomName}/${baseTick}`, '演示回放块不存在');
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

    const key = chunkCacheKey(shard, roomName, nextBase);
    if (chunkLruCache.has(key) || inFlightPrefetchKeys.has(key)) return;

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

  const applyFrameFromCache = (
    cache: HistoryChunkFrameCache,
    requestedTick: number,
    expectedEpoch: number,
  ): boolean => {
    const resolvedTick = findNearestTickInChunk(cache, requestedTick);
    if (resolvedTick === null || !cache.frames[resolvedTick]) {
      set({
        chunkBase: cache.base,
        chunkFirstTick: cache.firstTick,
        chunkLastTick: cache.lastTick,
        chunkTimestamp: cache.timestamp,
        loading: false,
        playing: false,
        error: `回放块 #${cache.base} 中没有可渲染的帧数据`,
      });
      return false;
    }

    const usersCache = get().usersCache;
    const liveState = historyFrameToLiveRoomState(
      cache.frames[resolvedTick],
      usersCache,
      resolvedTick,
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
    });

    if (activeParams && cache.userIds.length > 0) {
      resolveUsersInBackground(cache.userIds, activeParams, expectedEpoch);
    }

    return true;
  };

  const scheduleNextPlaybackStep = (expectedEpoch: number) => {
    clearPlaybackTimer();
    const state = get();
    if (!state.active || !state.playing || expectedEpoch !== sessionEpoch) return;

    const delayMs = PLAYBACK_INTERVAL_MS[state.speed] ?? 1_000;
    playbackTimer = setTimeout(() => {
      playbackTimer = null;
      void runPlaybackTick(expectedEpoch);
    }, delayMs);
  };

  const runPlaybackTick = async (expectedEpoch: number) => {
    const state = get();
    if (!state.active || !state.playing || expectedEpoch !== sessionEpoch) return;

    if (state.loading) {
      scheduleNextPlaybackStep(expectedEpoch);
      return;
    }

    const cur = state.currentTick ?? state.chunkFirstTick ?? 0;
    const nextTick = cur + 1;

    if (state.latestTick !== null && nextTick > state.latestTick) {
      clearPlaybackTimer();
      set({playing: false});
      return;
    }

    const ok = await get().seekToTick(nextTick);
    if (!ok) {
      clearPlaybackTimer();
      return;
    }

    const after = get();
    if (!after.active || !after.playing || expectedEpoch !== sessionEpoch) return;

    if (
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
        expectedEpoch,
      );
    }

    scheduleNextPlaybackStep(expectedEpoch);
  };

  return {
    active: false,
    isDemo: false,
    roomName: null,
    shard: null,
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
    usersCache: {},

    enterHistory: async (params, rawRoomName, rawShard, initialTick = null) => {
      const cleanRoom = String(rawRoomName ?? '').trim().toUpperCase();
      const cleanShard = typeof rawShard === 'string' ? rawShard.trim() : '';

      clearPlaybackTimer();
      sessionEpoch += 1;
      loadReqSeq += 1;
      const myEpoch = sessionEpoch;
      activeParams = params;
      activeDemoSession = null;

      if (!isValidRoomName(cleanRoom)) {
        set({
          active: true,
          isDemo: params.mode === 'demo',
          roomName: cleanRoom || null,
          shard: cleanShard || 'shard0',
          playing: false,
          loading: false,
          error: '房间坐标格式无效，无法加载历史回放',
        });
        return;
      }

      if (params.mode === 'unauthenticated') {
        set({
          active: true,
          isDemo: false,
          roomName: cleanRoom,
          shard: cleanShard || 'shard0',
          playing: false,
          loading: false,
          error: '请先登录或进入演示模式',
        });
        return;
      }

      // Seed self user & special NPCs in usersCache
      const seededUsers: Record<string, LiveRoomUser> = {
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
          active: true,
          isDemo: true,
          roomName: cleanRoom,
          shard: resolvedShard,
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
          usersCache: demoUsers,
        });

        await get().seekToTick(targetTick);
        return;
      }

      // Live Mode: fetch gameTime (and optional version historyChunkSize) first
      set({
        active: true,
        isDemo: false,
        roomName: cleanRoom,
        shard: cleanShard,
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
        usersCache: seededUsers,
      });

      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });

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

        const targetTick =
          initialTick !== null && initialTick !== undefined && Number.isFinite(initialTick)
            ? Math.max(0, Math.floor(initialTick))
            : latestComplete !== null
              ? Math.max(0, latestComplete - 50)
              : 0;

        set({
          chunkSize,
          currentGameTime: hasValidTime ? Math.floor(gameTime) : null,
          latestTick: latestComplete,
          currentTick: targetTick,
          chunkBase: getHistoryChunkBase(targetTick, chunkSize),
        });

        await get().seekToTick(targetTick);
      } catch (err: any) {
        if (myEpoch !== sessionEpoch) return;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : '获取服务器当前 tick 失败，无法加载历史回放';
        set({
          loading: false,
          playing: false,
          error: msg,
        });
      }
    },

    seekToTick: async rawTick => {
      const state = get();
      if (!state.active || !state.roomName || !activeParams) return false;

      const myEpoch = sessionEpoch;
      const targetTick = Math.max(0, Math.floor(Number(rawTick) || 0));
      const roomName = state.roomName;
      const shard = state.shard ?? '';
      const chunkSize = state.chunkSize || HISTORY_CHUNK_SIZE;
      const targetBase = getHistoryChunkBase(targetTick, chunkSize);
      const key = chunkCacheKey(shard, roomName, targetBase);

      // O(1) synchronous path when chunk is already in LRU cache
      const cached = getCachedChunk(key);
      if (cached) {
        loadReqSeq += 1;
        return applyFrameFromCache(cached, targetTick, myEpoch);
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
          return false;
        }
        return applyFrameFromCache(frameCache, targetTick, myEpoch);
      } catch (err: any) {
        if (myEpoch !== sessionEpoch || myReqSeq !== loadReqSeq) {
          return false;
        }

        clearPlaybackTimer();
        let errorMsg: string;
        if (err instanceof ScreepsApiError && err.status === 404) {
          if (state.isDemo && activeDemoSession) {
            errorMsg = `演示回放仅包含 #${activeDemoSession.firstTick} ~ #${activeDemoSession.latestTick} 区间（共 300 tick）。`;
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
              : `加载回放块 #${targetBase} 失败`;
        }

        set({
          loading: false,
          playing: false,
          error: errorMsg,
        });
        return false;
      }
    },

    stepTick: async delta => {
      const state = get();
      if (!state.active) return false;
      const base = state.currentTick ?? state.latestTick ?? 0;
      let nextTick = Math.max(0, Math.floor(base + delta));
      if (state.isDemo && activeDemoSession) {
        nextTick = Math.max(
          activeDemoSession.firstTick,
          Math.min(activeDemoSession.latestTick, nextTick),
        );
      } else if (state.latestTick !== null) {
        nextTick = Math.min(state.latestTick, nextTick);
      }
      return get().seekToTick(nextTick);
    },

    setPlaying: nextPlaying => {
      const state = get();
      if (!state.active) return;

      if (!nextPlaying) {
        clearPlaybackTimer();
        if (state.playing) {
          set({playing: false});
        }
        return;
      }

      // If at the very end, don't start an empty play loop
      if (
        state.latestTick !== null &&
        state.currentTick !== null &&
        state.currentTick >= state.latestTick
      ) {
        clearPlaybackTimer();
        set({playing: false});
        return;
      }

      if (!state.playing) {
        set({playing: true, error: null});
      }
      scheduleNextPlaybackStep(sessionEpoch);
    },

    togglePlay: () => {
      get().setPlaying(!get().playing);
    },

    setSpeed: nextSpeed => {
      set({speed: nextSpeed});
      if (get().active && get().playing) {
        scheduleNextPlaybackStep(sessionEpoch);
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
      sessionEpoch += 1;
      loadReqSeq += 1;
      activeParams = null;
      activeDemoSession = null;
      set({
        active: false,
        isDemo: false,
        roomName: null,
        shard: null,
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
      });
    },

    reset: () => {
      clearPlaybackTimer();
      sessionEpoch += 1;
      loadReqSeq += 1;
      activeParams = null;
      activeDemoSession = null;
      chunkLruCache.clear();
      inFlightPrefetchKeys.clear();
      inFlightUserLookups.clear();
      set({
        active: false,
        isDemo: false,
        roomName: null,
        shard: null,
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
        usersCache: {},
      });
    },
  };
});
