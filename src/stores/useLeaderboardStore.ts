import {create} from 'zustand';

import {normalizeCacheServerUrl} from '@core/cache-keys';
import {t} from '@core/i18n';
import {
  buildPlayerProfileSummary,
  findScoreboardMyRank,
  mergeScoreboardPage,
  resolveDefaultLeaderboardTab,
  resolveEffectiveLeaderboardTab,
  normalizeLeaderboardEntries,
  normalizeLeaderboardFindRank,
  normalizeLeaderboardSeasons,
  pickLatestSeasonId,
  type LeaderboardAvailabilityContext,
  type LeaderboardEntry,
  type LeaderboardFindResult,
  type LeaderboardSeason,
  type LeaderboardTabMode,
  type PlayerProfileSummary,
} from '@core/leaderboard';
import {
  createDemoLeaderboardData,
  createDemoLeaderboardSeasons,
  createDemoPlayerProfile,
} from '@core/mock-data';
import {
  PROFILE_ROOM_MAP2_DELAY_MS,
  PROFILE_ROOM_MAP2_FLUSH_INTERVAL_MS,
  PROFILE_ROOM_MAP2_MAX_CONCURRENT,
  collectProfileRooms,
  planProfileRoomMap2Batch,
  resolveProfileRoomMap2OwnershipAction,
  type ProfileRoomRef,
} from '@core/profile-room-preview';
import {
  createDemoRoomMap2,
  formatRoomMap2Channel,
  normalizeRoomMap2Payload,
  type RoomMap2Data,
} from '@core/room-map2';
import {ScreepsApiClient, ScreepsApiError, type ScreepsUserFindResponse, type ScreepsUserRoomsResponse} from '@core/screeps-api';
import {inferServerPreset} from '@core/screeps-routing';
import {ScreepsWsClient} from '@core/screeps-ws';
import type {MapRoomStat} from '@core/world-map';
import {useWorldMapStore} from '@/stores/useWorldMapStore';
import {
  getCachedPlayerProfile,
  registerCacheClearHook,
  setCachedPlayerProfile,
} from '@/utils/cache-manager';

export interface LeaderboardClientParams {
  serverUrl: string;
  token: string | null;
  username: string | null;
  userId: string | null;
  defaultShard?: string;
  mode: 'live' | 'demo' | 'unauthenticated';
}

export interface ProfileRoomMap2SyncParams {
  ownerId: string;
  visible: boolean;
  profile: PlayerProfileSummary | null;
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
}

function toLeaderboardAvailabilityContext(
  params: Pick<LeaderboardClientParams, 'serverUrl' | 'defaultShard' | 'mode'>,
): LeaderboardAvailabilityContext {
  return {
    serverUrl: params.serverUrl,
    defaultShard: params.defaultShard,
    mode: params.mode,
  };
}

function resolveEffectiveTabForParams(
  tabMode: LeaderboardTabMode,
  params: Pick<LeaderboardClientParams, 'serverUrl' | 'defaultShard' | 'mode'>,
): LeaderboardTabMode {
  return resolveEffectiveLeaderboardTab(tabMode, toLeaderboardAvailabilityContext(params));
}

function parseLeaderboardCacheKey(serverShard?: string): LeaderboardAvailabilityContext | null {
  if (!serverShard) return null;
  try {
    const parsed: unknown = JSON.parse(serverShard);
    if (!Array.isArray(parsed) || typeof parsed[0] !== 'string') return null;
    const defaultShard = typeof parsed[1] === 'string' ? parsed[1] : undefined;
    if (parsed[0] === 'demo') {
      return {serverUrl: 'https://screeps.com', defaultShard, mode: 'demo'};
    }
    return {serverUrl: parsed[0], defaultShard, mode: 'live'};
  } catch {
    return null;
  }
}

const PAGE_SIZE = 20;
const MAX_CACHED_PROFILE_ROOM_MAP2 = 240;
let initReqSeq = 0;
let listReqSeq = 0;
let myRankReqSeq = 0;
let profileReqSeq = 0;

// Dedicated multi-shard roomMap2 WebSocket state for PlayerProfileSheet (isolated from WorldMapStore)
let profileMap2Epoch = 0;
let profileMap2DelayTimer: ReturnType<typeof setTimeout> | null = null;
let profileMap2FlushTimer: ReturnType<typeof setTimeout> | null = null;
let profileMap2WsClient: ScreepsWsClient | null = null;
let profileMap2UseShardlessChannel = false;
let activeProfileMap2SessionKey = '';
let activeProfileMap2OwnerId: string | null = null;
const profileMap2UnsubsByKey = new Map<string, () => void>();
const profileMap2RoomByKey = new Map<string, ProfileRoomRef>();
const profileMap2LoadedKeys = new Set<string>();
const pendingProfileMap2Updates = new Map<string, RoomMap2Data>();

function clearProfileMap2DelayTimer(): void {
  if (profileMap2DelayTimer) {
    clearTimeout(profileMap2DelayTimer);
    profileMap2DelayTimer = null;
  }
}

function clearProfileMap2FlushTimer(): void {
  if (profileMap2FlushTimer) {
    clearTimeout(profileMap2FlushTimer);
    profileMap2FlushTimer = null;
  }
}

function teardownProfileRoomMap2(): void {
  profileMap2Epoch += 1;
  clearProfileMap2DelayTimer();
  clearProfileMap2FlushTimer();
  pendingProfileMap2Updates.clear();
  for (const unsub of profileMap2UnsubsByKey.values()) {
    try {
      unsub();
    } catch {
      // ignore unsubscribe errors
    }
  }
  profileMap2UnsubsByKey.clear();
  profileMap2RoomByKey.clear();
  profileMap2LoadedKeys.clear();
  if (profileMap2WsClient) {
    try {
      profileMap2WsClient.stop();
    } catch {
      // ignore close errors
    }
    profileMap2WsClient = null;
  }
  profileMap2UseShardlessChannel = false;
  activeProfileMap2SessionKey = '';
  activeProfileMap2OwnerId = null;
}

function trimProfileRoomMap2Cache(
  record: Record<string, RoomMap2Data>,
  maxSize: number,
): Record<string, RoomMap2Data> {
  const keys = Object.keys(record);
  if (keys.length <= maxSize) return record;
  const trimmed: Record<string, RoomMap2Data> = {};
  const keepKeys = keys.slice(keys.length - maxSize);
  for (const key of keepKeys) {
    trimmed[key] = record[key];
  }
  return trimmed;
}

function buildDemoProfileRoomStat(room: ProfileRoomRef, userId: string): MapRoomStat {
  return {
    roomName: room.roomName,
    shard: room.shard,
    status: 'normal',
    noviceUntil: null,
    respawnUntil: null,
    openTime: null,
    ownerUserId: userId,
    ownerLevel: 7,
    isClaimed: true,
    isReserved: false,
    sign: null,
    mineral: null,
    metrics: {},
    loadedModes: {},
  };
}

interface LeaderboardState {
  tabMode: LeaderboardTabMode;
  searchText: string;
  searchPending: boolean;
  setSearchText: (text: string, localOnly: boolean) => void;
  seasons: LeaderboardSeason[];
  selectedSeason: string | null;
  seasonsLoading: boolean;

  entries: LeaderboardEntry[];
  totalCount: number;
  hasMore: boolean;
  listLoading: boolean;
  loadingMore: boolean;
  listError: string | null;
  scoreboardUnsupported: boolean;

  myRank: LeaderboardFindResult | null;
  myRankLoading: boolean;

  playerProfileOpen: boolean;
  playerProfile: PlayerProfileSummary | null;
  playerProfileLoading: boolean;
  playerProfileError: string | null;
  playerRoomMap2ByKey: Record<string, RoomMap2Data>;

  setTabMode: (mode: LeaderboardTabMode) => void;
  setSelectedSeason: (season: string) => void;

  loadInitialLeaderboard: (params: LeaderboardClientParams, force?: boolean) => Promise<void>;
  fetchLeaderboardPage: (
    params: LeaderboardClientParams,
    options?: {loadMore?: boolean; search?: string},
  ) => Promise<void>;
  fetchMyRank: (params: LeaderboardClientParams) => Promise<void>;

  openPlayerProfile: (
    params: LeaderboardClientParams,
    query: {username?: string; userId?: string},
    options?: {force?: boolean; lookup?: {user: ScreepsUserFindResponse; rooms: ScreepsUserRoomsResponse}},
  ) => Promise<void>;
  closePlayerProfile: () => void;
  syncPlayerProfileRoomMap2: (params: ProfileRoomMap2SyncParams) => void;
  stopPlayerProfileRoomMap2: (ownerId: string) => void;
  reset: (serverShard?: string) => void;
}

type PublicRanking = Pick<LeaderboardState,
  'tabMode' | 'seasons' | 'selectedSeason' | 'entries' | 'totalCount' | 'hasMore'
>;
const rankings = new Map<string, PublicRanking>();
let currentRankingKey: string | undefined;
let activeRankingSession: string | undefined;

export const useLeaderboardStore = create<LeaderboardState>((set, get) => {
  const flushPendingProfileMap2 = (expectedEpoch: number) => {
    clearProfileMap2FlushTimer();
    if (expectedEpoch !== profileMap2Epoch || pendingProfileMap2Updates.size === 0) {
      return;
    }
    const batch = Array.from(pendingProfileMap2Updates.entries());
    pendingProfileMap2Updates.clear();
    set(state => {
      const next = {...state.playerRoomMap2ByKey};
      for (const [key, data] of batch) {
        next[key] = data;
      }
      return {
        playerRoomMap2ByKey: trimProfileRoomMap2Cache(next, MAX_CACHED_PROFILE_ROOM_MAP2),
      };
    });
  };

  const enqueueProfileMap2Update = (
    key: string,
    data: RoomMap2Data,
    expectedEpoch: number,
  ) => {
    if (expectedEpoch !== profileMap2Epoch) return;
    pendingProfileMap2Updates.set(key, data);
    if (!profileMap2FlushTimer) {
      profileMap2FlushTimer = setTimeout(() => {
        flushPendingProfileMap2(expectedEpoch);
      }, PROFILE_ROOM_MAP2_FLUSH_INTERVAL_MS);
    }
  };

  return {
    tabMode: 'world',
    searchText: '',
    searchPending: false,
    seasons: [],
    selectedSeason: null,
    seasonsLoading: false,

    entries: [],
    totalCount: 0,
    hasMore: false,
    listLoading: false,
    loadingMore: false,
    listError: null,
    scoreboardUnsupported: false,

    myRank: null,
    myRankLoading: false,

    playerProfileOpen: false,
    playerProfile: null,
    playerProfileLoading: false,
    playerProfileError: null,
    playerRoomMap2ByKey: {},

  setSearchText: (searchText, localOnly) => {
    if (localOnly || get().tabMode !== 'scoreboard' || get().searchText.trim() === searchText.trim()) {
      set({searchText});
      return;
    }
    listReqSeq += 1;
    set({searchText, entries: [], totalCount: 0, searchPending: true, loadingMore: false, listLoading: true, hasMore: false});
  },

  setTabMode: tabMode => {
    listReqSeq += 1;
    myRankReqSeq += 1;
    set({
      tabMode,
      entries: [],
      totalCount: 0,
      hasMore: false,
      myRank: null,
      searchPending: false,
      listLoading: false,
      loadingMore: false,
      myRankLoading: false,
    });
  },
  setSelectedSeason: selectedSeason => {
    listReqSeq += 1;
    myRankReqSeq += 1;
    set({
      selectedSeason,
      listLoading: false,
      loadingMore: false,
      myRankLoading: false,
    });
  },

  loadInitialLeaderboard: async (params, force = false) => {
    if (params.mode === 'unauthenticated') return;

    const server = params.mode === 'demo' ? 'demo' : normalizeCacheServerUrl(params.serverUrl);
    const key = JSON.stringify([server, params.defaultShard]);
    const session = JSON.stringify([key, params.userId, params.username]);
    if (session !== activeRankingSession) {
      if (currentRankingKey !== key || activeRankingSession) get().reset(key);
      activeRankingSession = session;
      const tab = resolveEffectiveTabForParams(
        resolveDefaultLeaderboardTab(params.serverUrl, params.defaultShard),
        params,
      );
      if (get().tabMode !== tab && (tab === 'scoreboard' || get().tabMode === 'scoreboard')) {
        get().setTabMode(tab);
      }
    }

    const effectiveTab = resolveEffectiveTabForParams(get().tabMode, params);
    if (effectiveTab !== get().tabMode) {
      get().setTabMode(effectiveTab);
    }

    if (params.mode === 'demo') {
      initReqSeq += 1;
      const seasons = createDemoLeaderboardSeasons();
      const currentSeason = get().selectedSeason ?? pickLatestSeasonId(seasons);
      set({seasons, selectedSeason: currentSeason, seasonsLoading: false});
      await Promise.all([
        get().fetchLeaderboardPage(params),
        get().fetchMyRank(params),
      ]);
      return;
    }

    if (!force && get().seasons.length > 0 && get().entries.length > 0) {
      if (!get().myRank) await get().fetchMyRank(params);
      return;
    }

    const reqSeq = ++initReqSeq;
    const initialListSeq = listReqSeq;
    set({seasonsLoading: true, listError: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      const seasonsPayload = await api.getLeaderboardSeasons().catch(() => null);
      if (reqSeq !== initReqSeq) return;

      const seasons = normalizeLeaderboardSeasons(seasonsPayload);
      const fallbackMonth = new Date().toISOString().slice(0, 7);
      const nextSeason = get().selectedSeason ?? pickLatestSeasonId(seasons) ?? fallbackMonth;
      set({
        seasons: seasons.length > 0 ? seasons : [{id: nextSeason, label: nextSeason, date: ''}],
        selectedSeason: nextSeason,
        seasonsLoading: false,
      });

      await Promise.all([
        initialListSeq === listReqSeq ? get().fetchLeaderboardPage(params) : undefined,
        get().fetchMyRank(params),
      ]);
    } catch (err: any) {
      if (reqSeq !== initReqSeq) return;
      set({
        seasonsLoading: false,
        listError: err?.message ? String(err.message) : t('stores.leaderboard.initFailed'),
      });
    }
  },

  fetchLeaderboardPage: async (params, options = {}) => {
    if (params.mode === 'unauthenticated') return;
    const {loadMore = false, search = get().searchText} = options;
    const rawTabMode = get().tabMode;
    const tabMode = resolveEffectiveTabForParams(rawTabMode, params);
    if (tabMode !== rawTabMode) {
      get().setTabMode(tabMode);
    }
    if (tabMode === 'scoreboard' && search.trim() !== get().searchText.trim()) {
      if (loadMore) return;
      set({searchText: search});
    }
    if (loadMore && (!get().hasMore || get().loadingMore || get().listLoading)) {
      return;
    }

    const reqSeq = ++listReqSeq;
    set({searchPending: false});
    const season = get().selectedSeason ?? new Date().toISOString().slice(0, 7);
    const offset = loadMore ? get().entries.length : 0;

    const isStale = () => {
      const current = get();
      return (
        reqSeq !== listReqSeq ||
        (tabMode === 'scoreboard' && current.searchText.trim() !== search.trim()) ||
        current.tabMode !== tabMode ||
        (tabMode !== 'scoreboard' &&
          current.selectedSeason !== null &&
          current.selectedSeason !== season)
      );
    };

    if (params.mode === 'demo') {
      const demo = createDemoLeaderboardData(tabMode, season, offset, 10);
      if (isStale()) return;
      set(state => {
        const merged = loadMore
          ? [...state.entries, ...demo.entries.filter(e => !state.entries.some(x => x.userId === e.userId))]
          : demo.entries;
        return {
          entries: merged,
          totalCount: demo.totalCount,
          hasMore: merged.length < demo.totalCount,
          listLoading: false,
          loadingMore: false,
          listError: null,
          scoreboardUnsupported: false,
        };
      });
      return;
    }

    set({
      listLoading: !loadMore,
      loadingMore: loadMore,
      listError: null,
      ...(loadMore ? {} : {scoreboardUnsupported: false}),
    });

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });

      if (tabMode === 'scoreboard') {
        try {
          const payload = await api.getScoreboardList(PAGE_SIZE, offset, search.trim());
          if (isStale()) return;
          const {entries, totalCount} = normalizeLeaderboardEntries(payload, offset);
          set(state => {
            return {
              ...mergeScoreboardPage(loadMore ? state.entries : [], entries, totalCount),
              totalCount,
              listLoading: false,
              loadingMore: false,
              listError: null,
              scoreboardUnsupported: false,
            };
          });
          return;
        } catch (err: any) {
          if (isStale()) return;
          if (err instanceof ScreepsApiError && (err.status === 404 || err.status === 400 || err.status === 501)) {
            set({
              entries: [],
              totalCount: 0,
              hasMore: false,
              listLoading: false,
              loadingMore: false,
              listError: null,
              scoreboardUnsupported: true,
            });
            return;
          }
          throw err;
        }
      }

      const payload = await api.getLeaderboardList(tabMode, season, PAGE_SIZE, offset);
      if (isStale()) return;
      const {entries, totalCount} = normalizeLeaderboardEntries(payload, offset);
      set(state => {
        const merged = loadMore
          ? [...state.entries, ...entries.filter(e => !state.entries.some(x => x.userId === e.userId))]
          : entries;
        return {
          entries: merged,
          totalCount,
          hasMore: entries.length >= PAGE_SIZE && merged.length < totalCount,
          listLoading: false,
          loadingMore: false,
          listError: null,
          scoreboardUnsupported: false,
        };
      });
    } catch (err: any) {
      if (isStale()) return;
      set({
        listLoading: false,
        loadingMore: false,
        listError: err?.message ? String(err.message) : t('stores.leaderboard.fetchFailed'),
      });
    }
  },

  fetchMyRank: async params => {
    if (params.mode === 'unauthenticated') return;
    const reqSeq = ++myRankReqSeq;
    const rawTabMode = get().tabMode;
    const tabMode = resolveEffectiveTabForParams(rawTabMode, params);
    if (tabMode !== rawTabMode) {
      get().setTabMode(tabMode);
    }

    const season = get().selectedSeason ?? new Date().toISOString().slice(0, 7);
    const isStale = () => {
      const current = get();
      return (
        reqSeq !== myRankReqSeq ||
        current.tabMode !== tabMode ||
        (tabMode !== 'scoreboard' && current.selectedSeason !== null && current.selectedSeason !== season)
      );
    };

    if (params.mode === 'demo') {
      const demo = createDemoLeaderboardData(tabMode, season, 0, 10);
      if (isStale()) return;
      set({myRank: demo.myRank, myRankLoading: false});
      return;
    }

    if (!params.username) {
      set({myRank: null, myRankLoading: false});
      return;
    }
    set({myRankLoading: true});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      const myRank = tabMode === 'scoreboard'
        ? findScoreboardMyRank(await api.getScoreboardList(PAGE_SIZE, 0, params.username), params)
        : normalizeLeaderboardFindRank(await api.findLeaderboardRank(tabMode, season, params.username), season);
      if (isStale()) return;
      set({myRank, myRankLoading: false});
    } catch {
      if (isStale()) return;
      set({myRank: null, myRankLoading: false});
    }
  },

  openPlayerProfile: async (params, query, options = {}) => {
    const cleanUsername = query.username?.trim();
    const cleanUserId = query.userId?.trim();
    if (!cleanUsername && !cleanUserId) return;

    const force = Boolean(options.force);
    const reqSeq = ++profileReqSeq;
    const isStale = () => reqSeq !== profileReqSeq || !get().playerProfileOpen;

    const season = get().selectedSeason ?? undefined;

    if (params.mode === 'demo') {
      set({
        playerProfileOpen: true,
        playerProfile: null,
        playerProfileLoading: true,
        playerProfileError: null,
      });
      const profile = createDemoPlayerProfile(cleanUsername || cleanUserId || '', season);
      if (isStale()) return;
      if (!profile) {
        set({
          playerProfile: null,
          playerProfileLoading: false,
          playerProfileError: t('stores.leaderboard.profileNotFound'),
        });
        return;
      }
      set({
        playerProfile: profile,
        playerProfileLoading: false,
        playerProfileError: null,
      });
      return;
    }

    const cachedEntry = !force
      ? getCachedPlayerProfile(
          params.serverUrl,
          {
            username: cleanUsername,
            userId: cleanUserId,
          },
          season,
        )
      : null;

    if (cachedEntry && !cachedEntry.isStale) {
      set({
        playerProfileOpen: true,
        playerProfile: cachedEntry.value,
        playerProfileLoading: false,
        playerProfileError: null,
      });
      return;
    }

    const hasSeededProfile = Boolean(cachedEntry?.value);
    if (hasSeededProfile) {
      // Stale-while-revalidate: render cached snapshot immediately and refresh silently in background
      set({
        playerProfileOpen: true,
        playerProfile: cachedEntry!.value,
        playerProfileLoading: false,
        playerProfileError: null,
      });
    } else {
      const keepExistingOnForce = force ? get().playerProfile : null;
      set({
        playerProfileOpen: true,
        playerProfile: keepExistingOnForce,
        playerProfileLoading: true,
        playerProfileError: null,
      });
    }

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });

      const userPayload = options.lookup?.user ?? (cleanUsername
        ? await api.findUserByUsername(cleanUsername)
        : await api.findUserById(cleanUserId!));
      if (isStale()) return;

      const user = userPayload?.user;
      if (!user?._id) {
        if (hasSeededProfile) return;
        set({
          playerProfile: null,
          playerProfileLoading: false,
          playerProfileError: t('stores.leaderboard.playerNotFound', {
            query: cleanUsername || cleanUserId,
          }),
        });
        return;
      }

      const [roomsPayload, worldFindPayload, powerFindPayload] = await Promise.all([
        options.lookup?.rooms ?? api.getUserRooms(user._id).catch(() => null),
        api.findLeaderboardRank('world', season, user.username).catch(() => null),
        api.findLeaderboardRank('power', season, user.username).catch(() => null),
      ]);
      if (isStale()) return;

      const profile = buildPlayerProfileSummary({
        user,
        worldFind: normalizeLeaderboardFindRank(worldFindPayload, season),
        powerFind: normalizeLeaderboardFindRank(powerFindPayload, season),
        roomsPayload,
        season: season ?? null,
        defaultShard: params.defaultShard ?? 'shard0',
      });

      setCachedPlayerProfile(params.serverUrl, profile, season);

      set({
        playerProfile: profile,
        playerProfileLoading: false,
        playerProfileError: null,
      });
    } catch (err: any) {
      if (isStale()) return;
      if (hasSeededProfile) return;
      set({
        playerProfile: force ? get().playerProfile : null,
        playerProfileLoading: false,
        playerProfileError: err?.message
          ? String(err.message)
          : t('stores.leaderboard.profileFetchFailed'),
      });
    }
  },

  closePlayerProfile: () => {
    profileReqSeq += 1;
    teardownProfileRoomMap2();
    set({
      playerProfileOpen: false,
      playerProfileLoading: false,
      playerProfileError: null,
    });
  },

  stopPlayerProfileRoomMap2: ownerId => {
    const action = resolveProfileRoomMap2OwnershipAction({
      activeOwnerId: activeProfileMap2OwnerId,
      callerOwnerId: ownerId,
      visible: false,
    });
    if (action === 'release') {
      teardownProfileRoomMap2();
    }
  },

  syncPlayerProfileRoomMap2: params => {
    const {ownerId, visible, profile, serverUrl, token, mode} = params;
    const ownershipAction = resolveProfileRoomMap2OwnershipAction({
      activeOwnerId: activeProfileMap2OwnerId,
      callerOwnerId: ownerId,
      visible,
    });

    if (ownershipAction === 'ignore') {
      return;
    }

    if (ownershipAction === 'release') {
      teardownProfileRoomMap2();
      return;
    }

    const cleanOwnerId = ownerId.trim();

    if (!profile || mode === 'unauthenticated') {
      teardownProfileRoomMap2();
      activeProfileMap2OwnerId = cleanOwnerId;
      return;
    }

    const rooms = collectProfileRooms(profile.roomsByShard);
    if (rooms.length === 0) {
      teardownProfileRoomMap2();
      activeProfileMap2OwnerId = cleanOwnerId;
      return;
    }

    if (mode === 'demo') {
      teardownProfileRoomMap2();
      activeProfileMap2OwnerId = cleanOwnerId;
      const existing = get().playerRoomMap2ByKey;
      const worldState = useWorldMapStore.getState();
      const generated: Array<[string, RoomMap2Data]> = [];

      for (const room of rooms) {
        if (existing[room.key]) continue;
        const stat =
          worldState.roomsByKey[room.key] ??
          buildDemoProfileRoomStat(room, profile.userId);
        const encodedTerrain = worldState.terrainsByKey[room.key] ?? null;
        generated.push([room.key, createDemoRoomMap2(room.roomName, stat, encodedTerrain)]);
      }

      if (generated.length > 0) {
        set(state => {
          const next = {...state.playerRoomMap2ByKey};
          for (const [key, data] of generated) {
            next[key] = data;
          }
          return {
            playerRoomMap2ByKey: trimProfileRoomMap2Cache(next, MAX_CACHED_PROFILE_ROOM_MAP2),
          };
        });
      }
      return;
    }

    if (!serverUrl || !token) {
      teardownProfileRoomMap2();
      activeProfileMap2OwnerId = cleanOwnerId;
      return;
    }

    const roomsSignature = rooms.map(r => r.key).join(',');
    const sessionKey = `${serverUrl}|${token}|${profile.userId}|${roomsSignature}`;
    if (
      sessionKey === activeProfileMap2SessionKey &&
      (profileMap2DelayTimer !== null || profileMap2WsClient !== null)
    ) {
      activeProfileMap2OwnerId = cleanOwnerId;
      return;
    }

    teardownProfileRoomMap2();
    activeProfileMap2OwnerId = cleanOwnerId;
    activeProfileMap2SessionKey = sessionKey;
    const epoch = profileMap2Epoch;

    const worldMap2ByKey = useWorldMapStore.getState().roomMap2ByKey;
    for (const room of rooms) {
      if (worldMap2ByKey[room.key]) {
        profileMap2LoadedKeys.add(room.key);
      }
    }

    const isLargeTerritory = rooms.length > PROFILE_ROOM_MAP2_MAX_CONCURRENT;
    const isCustomServer = inferServerPreset(serverUrl) === 'custom';

    profileMap2DelayTimer = setTimeout(() => {
      profileMap2DelayTimer = null;
      if (epoch !== profileMap2Epoch) return;

      const initialPlan = planProfileRoomMap2Batch({
        rooms,
        loadedKeys: profileMap2LoadedKeys,
        activeKeys: Array.from(profileMap2UnsubsByKey.keys()),
        maxConcurrent: PROFILE_ROOM_MAP2_MAX_CONCURRENT,
      });

      if (initialPlan.toSubscribe.length === 0) {
        return;
      }

      const wsClient = new ScreepsWsClient({
        serverUrl,
        token,
        defaultShard: rooms[0]?.shard || 'shard0',
        subscribeUserStreams: false,
      });
      profileMap2WsClient = wsClient;

      const applyBatchPlan = () => {
        if (epoch !== profileMap2Epoch || profileMap2WsClient !== wsClient) return;

        const plan = planProfileRoomMap2Batch({
          rooms,
          loadedKeys: profileMap2LoadedKeys,
          activeKeys: Array.from(profileMap2UnsubsByKey.keys()),
          maxConcurrent: PROFILE_ROOM_MAP2_MAX_CONCURRENT,
        });

        for (const unsubKey of plan.toUnsubscribeKeys) {
          const unsub = profileMap2UnsubsByKey.get(unsubKey);
          if (unsub) {
            try {
              unsub();
            } catch {
              // ignore unsubscribe errors
            }
            profileMap2UnsubsByKey.delete(unsubKey);
          }
          profileMap2RoomByKey.delete(unsubKey);
        }

        for (const room of plan.toSubscribe) {
          if (!profileMap2UnsubsByKey.has(room.key)) {
            subscribeRoom(room, true);
          }
        }

        if (isLargeTerritory && plan.isComplete && profileMap2UnsubsByKey.size === 0) {
          flushPendingProfileMap2(epoch);
          if (profileMap2WsClient === wsClient) {
            try {
              wsClient.stop();
            } catch {
              // ignore close errors
            }
            profileMap2WsClient = null;
          }
        }
      };

      const subscribeRoom = (room: ProfileRoomRef, allowShardlessFallback: boolean) => {
        if (epoch !== profileMap2Epoch || profileMap2WsClient !== wsClient) return;

        const channelShard =
          isCustomServer && profileMap2UseShardlessChannel ? undefined : room.shard || undefined;
        const channel = formatRoomMap2Channel(room.roomName, channelShard);

        const prevUnsub = profileMap2UnsubsByKey.get(room.key);
        if (prevUnsub) {
          try {
            prevUnsub();
          } catch {
            // ignore unsubscribe errors
          }
          profileMap2UnsubsByKey.delete(room.key);
        }

        const unsub = wsClient.subscribeChannel(channel, frame => {
          if (epoch !== profileMap2Epoch || profileMap2WsClient !== wsClient) return;

          if (frame?.type === 'channel_error') {
            if (
              allowShardlessFallback &&
              isCustomServer &&
              !profileMap2UseShardlessChannel &&
              room.shard
            ) {
              profileMap2UseShardlessChannel = true;
              const activeRooms = Array.from(profileMap2RoomByKey.values());
              for (const activeRoom of activeRooms) {
                subscribeRoom(activeRoom, false);
              }
              return;
            }

            if (isLargeTerritory && !profileMap2LoadedKeys.has(room.key)) {
              profileMap2LoadedKeys.add(room.key);
              applyBatchPlan();
            }
            return;
          }

          if (frame?.type === 'roomMap2' && frame.payload) {
            const normalized = normalizeRoomMap2Payload(frame.payload);
            enqueueProfileMap2Update(room.key, normalized, epoch);

            if (!profileMap2LoadedKeys.has(room.key)) {
              profileMap2LoadedKeys.add(room.key);
              if (isLargeTerritory) {
                applyBatchPlan();
              }
            }
          }
        });

        profileMap2UnsubsByKey.set(room.key, unsub);
        profileMap2RoomByKey.set(room.key, room);
      };

      applyBatchPlan();
      void wsClient.start();
    }, PROFILE_ROOM_MAP2_DELAY_MS);
  },

  reset: serverShard => {
    activeRankingSession = undefined;
    if (currentRankingKey) {
      const {tabMode, seasons, selectedSeason, entries, totalCount, hasMore, listLoading} = get();
      const keyContext = parseLeaderboardCacheKey(currentRankingKey);
      const canCacheTab = !keyContext || resolveEffectiveLeaderboardTab(tabMode, keyContext) === tabMode;
      if (canCacheTab && !listLoading && entries.length && !(tabMode === 'scoreboard' && get().searchText.trim())) {
        rankings.set(currentRankingKey, {tabMode, seasons, selectedSeason, entries, totalCount, hasMore});
      }
    }
    currentRankingKey = serverShard;
    initReqSeq += 1;
    listReqSeq += 1;
    myRankReqSeq += 1;
    profileReqSeq += 1;
    teardownProfileRoomMap2();
    const cachedRanking = serverShard ? rankings.get(serverShard) : undefined;
    const nextContext = parseLeaderboardCacheKey(serverShard);
    const restoredRanking =
      cachedRanking && (!nextContext || resolveEffectiveLeaderboardTab(cachedRanking.tabMode, nextContext) === cachedRanking.tabMode)
        ? cachedRanking
        : undefined;
    if (serverShard && cachedRanking && !restoredRanking) {
      rankings.delete(serverShard);
    }
    set({
      tabMode: 'world',
      searchText: '',
      searchPending: false,
      seasons: [],
      selectedSeason: null,
      seasonsLoading: false,
      entries: [],
      totalCount: 0,
      hasMore: false,
      ...restoredRanking,
      listLoading: false,
      loadingMore: false,
      listError: null,
      scoreboardUnsupported: false,
      myRank: null,
      myRankLoading: false,
      playerProfileOpen: false,
      playerProfile: null,
      playerProfileLoading: false,
      playerProfileError: null,
      playerRoomMap2ByKey: {},
    });
  },
  };
});

registerCacheClearHook('profiles', () => {
  if (!useLeaderboardStore.getState().playerProfileOpen) {
    useLeaderboardStore.setState({playerProfile: null});
  }
});
