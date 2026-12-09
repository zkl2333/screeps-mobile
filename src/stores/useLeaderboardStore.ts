import {create} from 'zustand';

import {
  buildPlayerProfileSummary,
  normalizeLeaderboardEntries,
  normalizeLeaderboardFindRank,
  normalizeLeaderboardSeasons,
  pickLatestSeasonId,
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
import {ScreepsApiClient, ScreepsApiError} from '@core/screeps-api';
import {generateMockTerrainEncoded} from '@core/terrain';

export interface LeaderboardClientParams {
  serverUrl: string;
  token: string | null;
  username: string | null;
  userId: string | null;
  defaultShard?: string;
  mode: 'live' | 'demo' | 'unauthenticated';
}

const PAGE_SIZE = 20;
const activePlayerTerrainReqs = new Set<string>();
let initReqSeq = 0;
let listReqSeq = 0;
let myRankReqSeq = 0;
let profileReqSeq = 0;

async function mapLimited<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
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

interface LeaderboardState {
  tabMode: LeaderboardTabMode;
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
  playerTerrains: Record<string, string>;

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
  ) => Promise<void>;
  closePlayerProfile: () => void;
  ensurePlayerTerrains: (
    params: LeaderboardClientParams,
    rooms: Array<{name: string; shard: string}>,
  ) => Promise<void>;
  reset: () => void;
}

export const useLeaderboardStore = create<LeaderboardState>((set, get) => ({
  tabMode: 'world',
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
  playerTerrains: {},

  setTabMode: tabMode => {
    listReqSeq += 1;
    myRankReqSeq += 1;
    set({
      tabMode,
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
      return;
    }

    const reqSeq = ++initReqSeq;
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
        get().fetchLeaderboardPage(params),
        get().fetchMyRank(params),
      ]);
    } catch (err: any) {
      if (reqSeq !== initReqSeq) return;
      set({
        seasonsLoading: false,
        listError: err?.message ? String(err.message) : '初始化排行榜失败',
      });
    }
  },

  fetchLeaderboardPage: async (params, options = {}) => {
    if (params.mode === 'unauthenticated') return;
    const {loadMore = false, search = ''} = options;
    if (loadMore && (!get().hasMore || get().loadingMore)) {
      return;
    }

    const reqSeq = ++listReqSeq;
    const tabMode = get().tabMode;
    const season = get().selectedSeason ?? new Date().toISOString().slice(0, 7);
    const offset = loadMore ? get().entries.length : 0;

    const isStale = () => {
      const current = get();
      return (
        reqSeq !== listReqSeq ||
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
        listError: err?.message ? String(err.message) : '拉取排行榜失败',
      });
    }
  },

  fetchMyRank: async params => {
    if (params.mode === 'unauthenticated' || !params.username) return;
    const reqSeq = ++myRankReqSeq;
    const tabMode = get().tabMode;
    if (tabMode === 'scoreboard') {
      set({myRank: null, myRankLoading: false});
      return;
    }

    const season = get().selectedSeason ?? new Date().toISOString().slice(0, 7);
    const isStale = () => {
      const current = get();
      return (
        reqSeq !== myRankReqSeq ||
        current.tabMode !== tabMode ||
        (current.selectedSeason !== null && current.selectedSeason !== season)
      );
    };

    if (params.mode === 'demo') {
      const demo = createDemoLeaderboardData(tabMode, season, 0, 10);
      if (isStale()) return;
      set({myRank: demo.myRank, myRankLoading: false});
      return;
    }

    set({myRankLoading: true});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      const payload = await api.findLeaderboardRank(tabMode, season, params.username);
      if (isStale()) return;
      set({
        myRank: normalizeLeaderboardFindRank(payload, season),
        myRankLoading: false,
      });
    } catch {
      if (isStale()) return;
      set({myRank: null, myRankLoading: false});
    }
  },

  openPlayerProfile: async (params, query) => {
    const cleanUsername = query.username?.trim();
    const cleanUserId = query.userId?.trim();
    if (!cleanUsername && !cleanUserId) return;

    const reqSeq = ++profileReqSeq;
    const isStale = () => reqSeq !== profileReqSeq || !get().playerProfileOpen;

    set({
      playerProfileOpen: true,
      playerProfile: null,
      playerProfileLoading: true,
      playerProfileError: null,
    });

    const season = get().selectedSeason ?? undefined;

    if (params.mode === 'demo') {
      const profile = createDemoPlayerProfile(cleanUsername || cleanUserId || '', season);
      if (isStale()) return;
      if (!profile) {
        set({
          playerProfile: null,
          playerProfileLoading: false,
          playerProfileError: '未找到该玩家档案',
        });
        return;
      }
      const rooms: Array<{name: string; shard: string}> = [];
      for (const [shard, list] of Object.entries(profile.roomsByShard)) {
        for (const name of list) rooms.push({name, shard});
      }
      set({
        playerProfile: profile,
        playerProfileLoading: false,
        playerProfileError: null,
      });
      void get().ensurePlayerTerrains(params, rooms);
      return;
    }

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });

      const userPayload = cleanUsername
        ? await api.findUserByUsername(cleanUsername)
        : await api.findUserById(cleanUserId!);
      if (isStale()) return;

      const user = userPayload?.user;
      if (!user?._id) {
        set({
          playerProfile: null,
          playerProfileLoading: false,
          playerProfileError: `未找到玩家「${cleanUsername || cleanUserId}」`,
        });
        return;
      }

      const [roomsPayload, worldFindPayload, powerFindPayload] = await Promise.all([
        api.getUserRooms(user._id).catch(() => null),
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

      set({
        playerProfile: profile,
        playerProfileLoading: false,
        playerProfileError: null,
      });

      if (profile) {
        const rooms: Array<{name: string; shard: string}> = [];
        for (const [shard, list] of Object.entries(profile.roomsByShard)) {
          for (const name of list) rooms.push({name, shard});
        }
        void get().ensurePlayerTerrains(params, rooms.slice(0, 18));
      }
    } catch (err: any) {
      if (isStale()) return;
      set({
        playerProfile: null,
        playerProfileLoading: false,
        playerProfileError: err?.message ? String(err.message) : '查询玩家档案失败',
      });
    }
  },

  closePlayerProfile: () => {
    profileReqSeq += 1;
    set({
      playerProfileOpen: false,
      playerProfileLoading: false,
      playerProfileError: null,
    });
  },

  ensurePlayerTerrains: async (params, rooms) => {
    if (!rooms.length) return;

    if (params.mode === 'demo') {
      const nextMap: Record<string, string> = {};
      for (const r of rooms) {
        const key = `${r.shard}:${r.name}`;
        if (!get().playerTerrains[key]) {
          nextMap[key] = generateMockTerrainEncoded(r.name);
        }
      }
      if (Object.keys(nextMap).length > 0) {
        set(state => ({playerTerrains: {...state.playerTerrains, ...nextMap}}));
      }
      return;
    }

    const missing = rooms.filter(r => {
      const key = `${r.shard}:${r.name}`;
      return !get().playerTerrains[key] && !activePlayerTerrainReqs.has(key);
    });
    if (!missing.length) return;

    const api = new ScreepsApiClient({
      serverUrl: params.serverUrl,
      token: params.token ?? undefined,
    });

    for (const r of missing) {
      activePlayerTerrainReqs.add(`${r.shard}:${r.name}`);
    }

    await mapLimited(missing, 3, async r => {
      const key = `${r.shard}:${r.name}`;
      try {
        const encoded = await api.getRoomTerrainEncoded(r.name, r.shard);
        if (encoded) {
          set(state => ({
            playerTerrains: {...state.playerTerrains, [key]: encoded},
          }));
        }
      } finally {
        activePlayerTerrainReqs.delete(key);
      }
    });
  },

  reset: () => {
    initReqSeq += 1;
    listReqSeq += 1;
    myRankReqSeq += 1;
    profileReqSeq += 1;
    activePlayerTerrainReqs.clear();
    set({
      tabMode: 'world',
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
      playerTerrains: {},
    });
  },
}));
