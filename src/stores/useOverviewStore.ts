import {createAccountBuckets, isOverviewMatchingAccount, type AccountState} from '@core/account-buckets';
import {create} from 'zustand';

import {t} from '@core/i18n';
import {
  createDemoOverviewSnapshot,
  createDemoOverviewStatsRawPayload,
} from '@core/mock-data';
import {
  collectOfficialOverview,
  patchOverviewAccountFromMe,
  type OverviewSnapshot,
} from '@core/overview';
import {
  MAX_CACHED_OVERVIEW_ROOM_MAP2,
  OVERVIEW_ROOM_MAP2_DELAY_MS,
  OVERVIEW_ROOM_MAP2_FLUSH_INTERVAL_MS,
  OVERVIEW_ROOM_MAP2_MAX_CONCURRENT,
  collectOverviewRoomRefs,
  planProfileRoomMap2Batch,
  resolveProfileRoomMap2OwnershipAction,
  trimRoomMap2Cache,
  type OverviewRoomPreviewInput,
  type ProfileRoomRef,
} from '@core/profile-room-preview';
import {
  createDemoRoomMap2,
  formatRoomMap2Channel,
  normalizeRoomMap2Payload,
  type RoomMap2Data,
} from '@core/room-map2';
import {ScreepsApiClient, type ScreepsUserOverviewResponse} from '@core/screeps-api';
import {
  ScreepsWsClient,
  createWsChannelShardMode,
  fallbackWsChannelShardMode,
  resolveWsChannelShard,
  type WsChannelShardMode,
} from '@core/screeps-ws';
import type {
  NormalizedStatSeries,
  OfficialStatKey,
  OverviewInterval,
} from '@core/stats-chart';
import {normalizeOverviewSeries} from '@core/stats-chart';
import type {MapRoomStat} from '@core/world-map';
import {useWorldMapStore} from '@/stores/useWorldMapStore';
import {
  getCachedOverviewSnapshot,
  getCachedOverviewStats,
  overviewSnapshotCache,
  overviewStatsCache,
  registerCacheClearHook,
  setCachedOverviewSnapshot,
  setCachedOverviewStats,
} from '@/utils/cache-manager';

export type RoomViewMode = 'grid' | 'list';

export interface OverviewRoomMap2SyncParams {
  ownerId: string;
  visible: boolean;
  serverUrl: string;
  token: string | null;
  defaultShard?: string;
  profileId?: string | null;
  userId?: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  selectedShard?: string;
  targetRooms?: readonly OverviewRoomPreviewInput[];
}

function statsCacheKey(statName: OfficialStatKey, interval: OverviewInterval): string {
  return `${statName}:${interval}`;
}

const ACCOUNT_BALANCE_REFRESH_THROTTLE_MS = 1500;
const inFlightBalanceRefreshByKey = new Map<string, Promise<OverviewSnapshot | null>>();
const lastBalanceRefreshSuccessAtByKey = new Map<string, number>();

// Dedicated multi-shard roomMap2 WebSocket state for Overview (isolated from WorldMapStore & LeaderboardStore)
let overviewMap2Epoch = 0;
let overviewMap2DelayTimer: ReturnType<typeof setTimeout> | null = null;
let overviewMap2FlushTimer: ReturnType<typeof setTimeout> | null = null;
let overviewMap2WsClient: ScreepsWsClient | null = null;
let overviewMap2ShardMode: WsChannelShardMode = createWsChannelShardMode('');
let activeOverviewMap2OwnerId: string | null = null;
let activeOverviewMap2AccountKey: string | null = null;
let activeOverviewMap2SessionKey = '';
const overviewMap2UnsubsByKey = new Map<string, () => void>();
const overviewMap2RoomByKey = new Map<string, ProfileRoomRef>();
const overviewMap2LoadedKeys = new Set<string>();
const pendingOverviewMap2Updates = new Map<string, RoomMap2Data>();

function clearOverviewMap2DelayTimer(): void {
  if (overviewMap2DelayTimer) {
    clearTimeout(overviewMap2DelayTimer);
    overviewMap2DelayTimer = null;
  }
}

function clearOverviewMap2FlushTimer(): void {
  if (overviewMap2FlushTimer) {
    clearTimeout(overviewMap2FlushTimer);
    overviewMap2FlushTimer = null;
  }
}

function teardownOverviewRoomMap2(): void {
  overviewMap2Epoch += 1;
  clearOverviewMap2DelayTimer();
  clearOverviewMap2FlushTimer();
  pendingOverviewMap2Updates.clear();
  for (const unsub of overviewMap2UnsubsByKey.values()) {
    try {
      unsub();
    } catch {
      // ignore unsubscribe errors
    }
  }
  overviewMap2UnsubsByKey.clear();
  overviewMap2RoomByKey.clear();
  overviewMap2LoadedKeys.clear();
  if (overviewMap2WsClient) {
    try {
      overviewMap2WsClient.stop();
    } catch {
      // ignore close errors
    }
    overviewMap2WsClient = null;
  }
  overviewMap2ShardMode = createWsChannelShardMode('');
  activeOverviewMap2OwnerId = null;
  activeOverviewMap2AccountKey = null;
  activeOverviewMap2SessionKey = '';
}

function buildDemoOverviewRoomStat(
  room: ProfileRoomRef,
  userId: string,
  rcl: number,
): MapRoomStat {
  return {
    roomName: room.roomName,
    shard: room.shard,
    status: 'normal',
    noviceUntil: null,
    respawnUntil: null,
    openTime: null,
    ownerUserId: userId,
    ownerLevel: rcl,
    isClaimed: true,
    isReserved: false,
    sign: null,
    mineral: null,
    metrics: {},
    loadedModes: {},
  };
}

function buildDemoUnownedRoomStat(room: ProfileRoomRef): MapRoomStat {
  return {
    roomName: room.roomName,
    shard: room.shard,
    status: 'normal',
    noviceUntil: null,
    respawnUntil: null,
    openTime: null,
    ownerUserId: null,
    ownerLevel: 0,
    isClaimed: false,
    isReserved: false,
    sign: null,
    mineral: null,
    metrics: {},
    loadedModes: {},
  };
}

interface OverviewBucket {
  overview: OverviewSnapshot | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  selectedShard: string;
  lastLiveContext: {serverUrl: string; profileId: string} | null;
  statsStatName: OfficialStatKey;
  statsInterval: OverviewInterval;
  statsSeries: NormalizedStatSeries | null;
  statsCache: Record<string, NormalizedStatSeries>;
  statsRawCache: Record<string, ScreepsUserOverviewResponse>;
  statsLoading: boolean;
  statsError: string | null;
  roomMap2ByKey: Record<string, RoomMap2Data>;
  roomMap2Version: number;
}

interface OverviewState extends AccountState<OverviewBucket> {
  roomViewMode: RoomViewMode;
  setSelectedShard: (shard: string) => void;
  setRoomViewMode: (mode: RoomViewMode) => void;
  seedFromCache: (params: {
    serverUrl: string;
    profileId?: string | null;
    userId?: string | null;
    mode: 'live' | 'demo';
  }) => {overviewSeeded: boolean; statsSeeded: boolean};
  loadDemoOverview: () => void;
  refreshOverview: (
    params: {
      serverUrl: string;
      token: string;
      defaultShard: string;
      profileId?: string | null;
      userId?: string | null;
      mode: 'live' | 'demo';
    },
    options?: {isPullToRefresh?: boolean; force?: boolean},
  ) => Promise<OverviewSnapshot | null>;
  refreshAccountBalance: (params: {
    profileId?: string | null;
    userId?: string | null;
    serverUrl: string;
    token: string | null;
    mode: 'live' | 'demo' | 'unauthenticated';
    defaultShard?: string;
  }) => Promise<OverviewSnapshot | null>;
  fetchStatsSeries: (
    params: {profileId?: string | null; serverUrl: string; token: string; mode: 'live' | 'demo'},
    statName?: OfficialStatKey,
    interval?: OverviewInterval,
    force?: boolean,
  ) => Promise<void>;
  applyLocalCpuShards: (cpuShard: Record<string, number>, updatedTime?: number, profileId?: string | null) => void;
  syncOverviewRoomMap2: (params: OverviewRoomMap2SyncParams) => void;
  stopOverviewRoomMap2: (ownerId?: string) => void;
}

const emptyBucket = (): OverviewBucket => ({
  overview: null,
  loading: false,
  refreshing: false,
  error: null,
  selectedShard: 'all',
  lastLiveContext: null,
  statsStatName: 'energyHarvested',
  statsInterval: 8,
  statsSeries: null,
  statsCache: {},
  statsRawCache: {},
  statsLoading: false,
  statsError: null,
  roomMap2ByKey: {},
  roomMap2Version: 0,
});

export const useOverviewStore = create<OverviewState>((write, read) => {
  const {initial, scope} = createAccountBuckets(emptyBucket, read, write);

  const flushPendingOverviewMap2 = (
    expectedEpoch: number,
    account: NonNullable<ReturnType<typeof scope>>,
  ) => {
    clearOverviewMap2FlushTimer();
    if (
      expectedEpoch !== overviewMap2Epoch ||
      !account.current() ||
      pendingOverviewMap2Updates.size === 0
    ) {
      pendingOverviewMap2Updates.clear();
      return;
    }
    const batch = Array.from(pendingOverviewMap2Updates.entries());
    pendingOverviewMap2Updates.clear();
    account.set(state => {
      const next = {...state.roomMap2ByKey};
      for (const [key, data] of batch) {
        next[key] = data;
      }
      return {
        roomMap2ByKey: trimRoomMap2Cache(next, MAX_CACHED_OVERVIEW_ROOM_MAP2),
        roomMap2Version: state.roomMap2Version + 1,
      };
    });
  };

  const enqueueOverviewMap2Update = (
    key: string,
    data: RoomMap2Data,
    expectedEpoch: number,
    account: NonNullable<ReturnType<typeof scope>>,
  ) => {
    if (expectedEpoch !== overviewMap2Epoch || !account.current()) return;
    pendingOverviewMap2Updates.set(key, data);
    if (!overviewMap2FlushTimer) {
      overviewMap2FlushTimer = setTimeout(() => {
        flushPendingOverviewMap2(expectedEpoch, account);
      }, OVERVIEW_ROOM_MAP2_FLUSH_INTERVAL_MS);
    }
  };

  return {
    ...initial,
    activateAccount: (key, shard) => {
      if (key !== read().activeAccountKey || (activeOverviewMap2AccountKey && key !== activeOverviewMap2AccountKey)) {
        teardownOverviewRoomMap2();
      }
      initial.activateAccount(key, shard);
    },
    dropAccount: key => {
      inFlightBalanceRefreshByKey.delete(key);
      lastBalanceRefreshSuccessAtByKey.delete(key);
      if (key === read().activeAccountKey || key === activeOverviewMap2AccountKey) {
        teardownOverviewRoomMap2();
      }
      initial.dropAccount(key);
    },
    reset: shard => {
      inFlightBalanceRefreshByKey.clear();
      lastBalanceRefreshSuccessAtByKey.clear();
      teardownOverviewRoomMap2();
      initial.reset(shard);
    },
    roomViewMode: 'grid',

    setSelectedShard: shard =>
      scope()?.set(state => {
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

    setRoomViewMode: roomViewMode => write({roomViewMode}),

    seedFromCache: params => {
      if (params.mode !== 'live') {
        return {overviewSeeded: false, statsSeeded: false};
      }
      const account = scope(params);
      if (!account) {
        return {overviewSeeded: false, statsSeeded: false};
      }
      const {get, set} = account;
      const profileKey = account.key;
      const state = get();
      const patch: Partial<OverviewBucket> = {};
      let overviewSeeded = false;
      let statsSeeded = false;

      const cachedOverview = getCachedOverviewSnapshot(params.serverUrl, profileKey);
      if (cachedOverview && isOverviewMatchingAccount(cachedOverview.value, params)) {
        overviewSeeded = true;
        patch.overview = cachedOverview.value;
        patch.loading = false;
        patch.refreshing = false;
        patch.error = null;
        patch.lastLiveContext = {serverUrl: params.serverUrl, profileId: profileKey};
      }

      const statName = state.statsStatName;
      const interval = state.statsInterval;
      const shardFilter = state.selectedShard;
      const cachedStats = getCachedOverviewStats(params.serverUrl, profileKey, statName, interval);
      if (cachedStats) {
        statsSeeded = true;
        const rawKey = statsCacheKey(statName, interval);
        const cacheKey = `${rawKey}:${shardFilter}`;
        const normalized = normalizeOverviewSeries(
          cachedStats.value,
          statName,
          interval,
          shardFilter,
        );
        patch.statsSeries = normalized;
        patch.statsRawCache = {...state.statsRawCache, [rawKey]: cachedStats.value};
        patch.statsCache = {...state.statsCache, [cacheKey]: normalized};
        patch.statsLoading = false;
        patch.statsError = null;
      }

      if (overviewSeeded || statsSeeded) {
        set(patch);
      }
      return {overviewSeeded, statsSeeded};
    },

    loadDemoOverview: () => {
      const account = scope({mode: 'demo'});
      if (!account) return;
      const {get, set} = account;
      const snap = createDemoOverviewSnapshot();
      const statName = get().statsStatName;
      const interval = get().statsInterval;
      const rawKey = statsCacheKey(statName, interval);
      const rawPayload = createDemoOverviewStatsRawPayload(statName, interval);
      const initialSeries = normalizeOverviewSeries(rawPayload, statName, interval, 'all');

      set({
        overview: snap,
        loading: false,
        refreshing: false,
        error: null,
        selectedShard: 'all',
        statsSeries: initialSeries,
        statsCache: {[`${rawKey}:all`]: initialSeries},
        statsRawCache: {[rawKey]: rawPayload},
        statsLoading: false,
        statsError: null,
      });
    },

    refreshOverview: async (params, options = {}) => {
      const account = scope(params);
      if (!account) return null;
      const {get, set, current} = account;
      account.start('overview');
      const {isPullToRefresh = false, force = false} = options;

      if (params.mode === 'demo') {
        if (isPullToRefresh) set({refreshing: true});
        read().loadDemoOverview();
        return get().overview;
      }

      const profileKey = account.key;
      set({lastLiveContext: {serverUrl: params.serverUrl, profileId: profileKey}});

      let seededFromCache = false;
      try {
        if (!isPullToRefresh && !force) {
          if (!overviewSnapshotCache.isHydrated()) {
            await overviewSnapshotCache.hydrate();
            if (!current()) return null;
          }
          const cached = getCachedOverviewSnapshot(params.serverUrl, profileKey);
          if (cached && isOverviewMatchingAccount(cached.value, params)) {
            seededFromCache = true;
            const currentState = get();
            if (
              currentState.overview !== cached.value ||
              currentState.loading ||
              currentState.refreshing ||
              currentState.error !== null
            ) {
              set({
                overview: cached.value,
                loading: false,
                refreshing: false,
                error: null,
              });
            }
            if (!cached.isStale) {
              if (!overviewStatsCache.isHydrated()) {
                await overviewStatsCache.hydrate();
                if (!current()) return null;
              }
              const statName = get().statsStatName;
              const interval = get().statsInterval;
              const cachedStats = getCachedOverviewStats(
                params.serverUrl,
                profileKey,
                statName,
                interval,
              );
              if (!get().statsSeries || cachedStats?.isStale) {
                void read().fetchStatsSeries(
                  {...params, profileId: profileKey},
                  statName,
                  interval,
                  Boolean(cachedStats?.isStale),
                );
              }
              return cached.value;
            }
          }
        }

        if (!seededFromCache) {
          set({
            loading: !get().overview && !isPullToRefresh,
            refreshing: isPullToRefresh,
            error: null,
          });
        }

        const api = new ScreepsApiClient({
          serverUrl: params.serverUrl,
          token: params.token,
        });
        const snapshot = await collectOfficialOverview(api, params.defaultShard);
        if (!current()) return null;

        if (!isOverviewMatchingAccount(snapshot, params)) {
          throw new Error(t('stores.overview.refreshFailed'));
        }
        setCachedOverviewSnapshot(params.serverUrl, profileKey, snapshot);

        set({
          overview: snapshot,
          loading: false,
          refreshing: false,
          error: null,
        });

        void read().fetchStatsSeries(
          {...params, profileId: profileKey},
          get().statsStatName,
          get().statsInterval,
          true,
        );
        return snapshot;
      } catch (err: any) {
        if (!current()) return null;
        if (seededFromCache) {
          // Keep stale snapshot visible on background revalidation error
          return null;
        }
        set({
          loading: false,
          refreshing: false,
          error: err?.message ? String(err.message) : t('stores.overview.refreshFailed'),
        });
        return null;
      }
    },

    refreshAccountBalance: async params => {
      if (params.mode !== 'live' || !params.token || !params.serverUrl) {
        return read().overview;
      }
      const account = scope(params);
      if (!account) return null;
      const currentOverview = account.get().overview;
      if (!currentOverview) return null;

      const existing = inFlightBalanceRefreshByKey.get(account.key);
      if (existing) {
        return existing;
      }

      const lastSuccessAt = lastBalanceRefreshSuccessAtByKey.get(account.key);
      if (
        lastSuccessAt !== undefined &&
        Date.now() - lastSuccessAt < ACCOUNT_BALANCE_REFRESH_THROTTLE_MS
      ) {
        return currentOverview;
      }

      const task = (async (): Promise<OverviewSnapshot | null> => {
        try {
          const api = new ScreepsApiClient({
            serverUrl: params.serverUrl,
            token: params.token!,
          });
          const me = await api.getMe();
          if (!account.current()) return null;

          const latestOverview = account.get().overview;
          if (!latestOverview) return null;
          if (!isOverviewMatchingAccount(latestOverview, params)) return null;
          if (params.userId && me?._id && me._id !== params.userId) return null;

          const patched = patchOverviewAccountFromMe(latestOverview, me);
          if (!patched || patched === latestOverview) return null;

          lastBalanceRefreshSuccessAtByKey.set(account.key, Date.now());
          setCachedOverviewSnapshot(params.serverUrl, account.key, patched);
          account.set({overview: patched});
          return patched;
        } catch {
          return null;
        }
      })();

      inFlightBalanceRefreshByKey.set(account.key, task);
      void task.finally(() => {
        if (inFlightBalanceRefreshByKey.get(account.key) === task) {
          inFlightBalanceRefreshByKey.delete(account.key);
        }
      });
      return task;
    },

    fetchStatsSeries: async (params, nextStatName, nextInterval, force = false) => {
      const account = scope(params);
      if (!account) return;
      const {get, set, current} = account;
      account.start('stats');
      const profileKey = account.key;
      const statName = nextStatName ?? get().statsStatName;
      const interval = nextInterval ?? get().statsInterval;
      const shardFilter = get().selectedShard;
      const rawKey = statsCacheKey(statName, interval);
      const cacheKey = `${rawKey}:${shardFilter}`;

      set({statsStatName: statName, statsInterval: interval, statsError: null});

      if (params.mode === 'demo') {
        const existingRaw = get().statsRawCache[rawKey];
        const rawPayload = existingRaw && !force
          ? existingRaw
          : createDemoOverviewStatsRawPayload(statName, interval);
        const series = normalizeOverviewSeries(rawPayload, statName, interval, shardFilter);
        set(state => ({
          statsSeries: series,
          statsRawCache: {...state.statsRawCache, [rawKey]: rawPayload},
          statsCache: {...state.statsCache, [cacheKey]: series},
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

      if (!overviewStatsCache.isHydrated()) {
        await overviewStatsCache.hydrate();
        if (!current()) return;
      }

      const activeShardBeforeFetch = get().selectedShard;
      const activeCacheKeyBeforeFetch = `${rawKey}:${activeShardBeforeFetch}`;
      const cachedDisk = getCachedOverviewStats(params.serverUrl, profileKey, statName, interval);
      if (cachedDisk) {
        const normalizedDisk = normalizeOverviewSeries(
          cachedDisk.value,
          statName,
          interval,
          activeShardBeforeFetch,
        );
        set(state => ({
          statsSeries: normalizedDisk,
          statsRawCache: {...state.statsRawCache, [rawKey]: cachedDisk.value},
          statsCache: {...state.statsCache, [activeCacheKeyBeforeFetch]: normalizedDisk},
          statsLoading: false,
          statsError: null,
        }));
        if (!force && !cachedDisk.isStale) {
          return;
        }
      }

      const currentSeries = get().statsSeries;
      const hasMatchingSeries = Boolean(
        currentSeries &&
          currentSeries.statName === statName &&
          currentSeries.interval === interval,
      );
      if (!hasMatchingSeries) {
        set({statsLoading: true, statsError: null});
      }

      try {
        const api = new ScreepsApiClient({
          serverUrl: params.serverUrl,
          token: params.token,
        });
        const payload = await api.getUserOverview(interval, statName);
        if (!current()) return;
        setCachedOverviewStats(params.serverUrl, profileKey, statName, interval, payload);
        const activeShardFilter = get().selectedShard;
        const normalized = normalizeOverviewSeries(payload, statName, interval, activeShardFilter);
        const activeCacheKey = `${rawKey}:${activeShardFilter}`;
        set(state => {
          const nextRawCache = {...state.statsRawCache, [rawKey]: payload};
          const nextCache = {...state.statsCache, [activeCacheKey]: normalized};
          return {
            statsSeries: normalized,
            statsRawCache: nextRawCache,
            statsCache: nextCache,
            statsLoading: false,
            statsError: null,
          };
        });
      } catch (err: any) {
        if (!current()) return;
        if (hasMatchingSeries) {
          set({statsLoading: false});
          return;
        }
        set({
          statsLoading: false,
          statsError: err?.message ? String(err.message) : t('stores.overview.statsFetchFailed'),
        });
      }
    },

    applyLocalCpuShards: (cpuShard, updatedTime = Date.now(), profileId) => {
      scope(profileId ? {mode: 'live', profileId} : undefined)?.set(state => {
        const {lastLiveContext} = state;
        if (!state.overview) return state;
        const nextOverview: OverviewSnapshot = {
          ...state.overview,
          account: {
            ...state.overview.account,
            cpuShard: {...cpuShard},
            cpuShardUpdatedTime: updatedTime,
          },
        };
        if (lastLiveContext) {
          setCachedOverviewSnapshot(
            lastLiveContext.serverUrl,
            lastLiveContext.profileId,
            nextOverview,
          );
        }
        return {
          overview: nextOverview,
        };
      });
    },

    stopOverviewRoomMap2: ownerId => {
      if (ownerId) {
        const action = resolveProfileRoomMap2OwnershipAction({
          activeOwnerId: activeOverviewMap2OwnerId,
          callerOwnerId: ownerId,
          visible: false,
        });
        if (action !== 'release') return;
      }
      teardownOverviewRoomMap2();
    },

    syncOverviewRoomMap2: params => {
      const {ownerId, visible, serverUrl, token, defaultShard, mode, selectedShard} = params;
      const ownershipAction = resolveProfileRoomMap2OwnershipAction({
        activeOwnerId: activeOverviewMap2OwnerId,
        callerOwnerId: ownerId,
        visible,
      });

      if (ownershipAction === 'ignore') {
        return;
      }

      if (ownershipAction === 'release') {
        teardownOverviewRoomMap2();
        return;
      }

      const cleanOwnerId = ownerId.trim();

      if (mode === 'unauthenticated') {
        teardownOverviewRoomMap2();
        activeOverviewMap2OwnerId = cleanOwnerId;
        return;
      }

      const account = scope(params);
      if (!account) {
        teardownOverviewRoomMap2();
        activeOverviewMap2OwnerId = cleanOwnerId;
        return;
      }

      const bucket = account.get();
      const overviewRooms = bucket.overview?.rooms ?? [];
      const effectiveTargetRooms = params.targetRooms ?? overviewRooms;
      const effectivePreferredShard = selectedShard ?? bucket.selectedShard;
      const rooms = collectOverviewRoomRefs(effectiveTargetRooms, effectivePreferredShard);
      if (rooms.length === 0) {
        teardownOverviewRoomMap2();
        activeOverviewMap2OwnerId = cleanOwnerId;
        activeOverviewMap2AccountKey = account.key;
        return;
      }

      if (mode === 'demo') {
        teardownOverviewRoomMap2();
        activeOverviewMap2OwnerId = cleanOwnerId;
        activeOverviewMap2AccountKey = account.key;
        const existing = bucket.roomMap2ByKey;
        const worldState = useWorldMapStore.getState();
        const rclByKey = new Map<string, number>();
        for (const r of overviewRooms) {
          rclByKey.set(`${r.shard.trim()}:${r.name.trim().toUpperCase()}`, r.rcl);
        }
        const demoUserId = params.userId?.trim() || bucket.overview?.account.id || 'demo_user_001';
        const generated: Array<[string, RoomMap2Data]> = [];

        for (const room of rooms) {
          if (existing[room.key]) continue;
          const ownedRcl = rclByKey.get(room.key);
          const stat =
            worldState.roomsByKey[room.key] ??
            (ownedRcl !== undefined
              ? buildDemoOverviewRoomStat(room, demoUserId, ownedRcl)
              : buildDemoUnownedRoomStat(room));
          const encodedTerrain = worldState.terrainsByKey[room.key] ?? null;
          generated.push([room.key, createDemoRoomMap2(room.roomName, stat, encodedTerrain)]);
        }

        if (generated.length > 0) {
          account.set(state => {
            const next = {...state.roomMap2ByKey};
            for (const [key, data] of generated) {
              next[key] = data;
            }
            return {
              roomMap2ByKey: trimRoomMap2Cache(next, MAX_CACHED_OVERVIEW_ROOM_MAP2),
              roomMap2Version: state.roomMap2Version + 1,
            };
          });
        }
        return;
      }

      if (!serverUrl || !token) {
        teardownOverviewRoomMap2();
        activeOverviewMap2OwnerId = cleanOwnerId;
        activeOverviewMap2AccountKey = account.key;
        return;
      }

      const isLargeTerritory = rooms.length > OVERVIEW_ROOM_MAP2_MAX_CONCURRENT;
      const roomsSignature = isLargeTerritory
        ? rooms.map(r => r.key).join(',')
        : rooms.map(r => r.key).sort().join(',');
      const sessionKey = `${account.key}|${serverUrl}|${token}|${roomsSignature}`;
      if (
        sessionKey === activeOverviewMap2SessionKey &&
        (overviewMap2DelayTimer !== null || overviewMap2WsClient !== null)
      ) {
        activeOverviewMap2OwnerId = cleanOwnerId;
        return;
      }

      teardownOverviewRoomMap2();
      activeOverviewMap2OwnerId = cleanOwnerId;
      activeOverviewMap2AccountKey = account.key;
      activeOverviewMap2SessionKey = sessionKey;
      const epoch = overviewMap2Epoch;
      overviewMap2ShardMode = createWsChannelShardMode(serverUrl);

      if (isLargeTerritory) {
        const worldMap2ByKey = useWorldMapStore.getState().roomMap2ByKey;
        const cachedOverviewMap2ByKey = account.get().roomMap2ByKey;
        for (const room of rooms) {
          if (cachedOverviewMap2ByKey[room.key] || worldMap2ByKey[room.key]) {
            overviewMap2LoadedKeys.add(room.key);
          }
        }
      }

      overviewMap2DelayTimer = setTimeout(() => {
        overviewMap2DelayTimer = null;
        if (epoch !== overviewMap2Epoch || !account.current()) return;

        const initialPlan = planProfileRoomMap2Batch({
          rooms,
          loadedKeys: overviewMap2LoadedKeys,
          activeKeys: Array.from(overviewMap2UnsubsByKey.keys()),
          maxConcurrent: OVERVIEW_ROOM_MAP2_MAX_CONCURRENT,
        });

        if (initialPlan.toSubscribe.length === 0) {
          return;
        }

        const wsClient = new ScreepsWsClient({
          serverUrl,
          token,
          defaultShard: rooms[0]?.shard || defaultShard || 'shard0',
          subscribeUserStreams: false,
        });
        overviewMap2WsClient = wsClient;

        const applyBatchPlan = () => {
          if (
            epoch !== overviewMap2Epoch ||
            overviewMap2WsClient !== wsClient ||
            !account.current()
          ) {
            return;
          }

          const plan = planProfileRoomMap2Batch({
            rooms,
            loadedKeys: overviewMap2LoadedKeys,
            activeKeys: Array.from(overviewMap2UnsubsByKey.keys()),
            maxConcurrent: OVERVIEW_ROOM_MAP2_MAX_CONCURRENT,
          });

          for (const unsubKey of plan.toUnsubscribeKeys) {
            const unsub = overviewMap2UnsubsByKey.get(unsubKey);
            if (unsub) {
              try {
                unsub();
              } catch {
                // ignore unsubscribe errors
              }
              overviewMap2UnsubsByKey.delete(unsubKey);
            }
            overviewMap2RoomByKey.delete(unsubKey);
          }

          for (const room of plan.toSubscribe) {
            if (!overviewMap2UnsubsByKey.has(room.key)) {
              subscribeRoom(room, true);
            }
          }

          if (isLargeTerritory && plan.isComplete && overviewMap2UnsubsByKey.size === 0) {
            flushPendingOverviewMap2(epoch, account);
            if (overviewMap2WsClient === wsClient) {
              try {
                wsClient.stop();
              } catch {
                // ignore close errors
              }
              overviewMap2WsClient = null;
            }
          }
        };

        const subscribeRoom = (room: ProfileRoomRef, allowFallback: boolean) => {
          if (
            epoch !== overviewMap2Epoch ||
            overviewMap2WsClient !== wsClient ||
            !account.current()
          ) {
            return;
          }

          const channelShard = resolveWsChannelShard(room.shard, overviewMap2ShardMode);
          const channel = formatRoomMap2Channel(room.roomName, channelShard);

          const prevUnsub = overviewMap2UnsubsByKey.get(room.key);
          if (prevUnsub) {
            try {
              prevUnsub();
            } catch {
              // ignore unsubscribe errors
            }
            overviewMap2UnsubsByKey.delete(room.key);
          }

          const unsub = wsClient.subscribeChannel(channel, frame => {
            if (
              epoch !== overviewMap2Epoch ||
              overviewMap2WsClient !== wsClient ||
              !account.current()
            ) {
              return;
            }

            if (frame?.type === 'channel_error') {
              if (allowFallback) {
                const nextMode = fallbackWsChannelShardMode(overviewMap2ShardMode, room.shard);
                if (nextMode) {
                  overviewMap2ShardMode = nextMode;
                  const activeRooms = Array.from(overviewMap2RoomByKey.values());
                  for (const activeRoom of activeRooms) {
                    subscribeRoom(activeRoom, false);
                  }
                  return;
                }
              }

              if (isLargeTerritory && !overviewMap2LoadedKeys.has(room.key)) {
                overviewMap2LoadedKeys.add(room.key);
                applyBatchPlan();
              }
              return;
            }

            if (frame?.type === 'roomMap2' && frame.payload) {
              const normalized = normalizeRoomMap2Payload(frame.payload);
              enqueueOverviewMap2Update(room.key, normalized, epoch, account);

              if (!overviewMap2LoadedKeys.has(room.key)) {
                overviewMap2LoadedKeys.add(room.key);
                if (isLargeTerritory) {
                  applyBatchPlan();
                }
              }
            }
          });

          overviewMap2UnsubsByKey.set(room.key, unsub);
          overviewMap2RoomByKey.set(room.key, room);
        };

        applyBatchPlan();
        void wsClient.start();
      }, OVERVIEW_ROOM_MAP2_DELAY_MS);
    },
  };
});

registerCacheClearHook('snapshots', () => {
  inFlightBalanceRefreshByKey.clear();
  lastBalanceRefreshSuccessAtByKey.clear();
  teardownOverviewRoomMap2();
  useOverviewStore.setState(state => ({
    lastLiveContext: null,
    statsRawCache: {},
    statsCache: {},
    roomMap2ByKey: {},
    roomMap2Version: state.roomMap2Version + 1,
    buckets: Object.fromEntries(Object.entries(state.buckets).map(([key, bucket]) =>
      [
        key,
        {
          ...bucket,
          lastLiveContext: null,
          statsRawCache: {},
          statsCache: {},
          roomMap2ByKey: {},
          roomMap2Version: bucket.roomMap2Version + 1,
        },
      ],
    )),
  }));
});
