import {create} from 'zustand';

import {t} from '@core/i18n';
import {
  buildMarketOrderBook,
  normalizeMarketOrdersIndex,
  normalizeMarketStats,
  normalizeMoneyHistory,
  normalizeMyMarketOrders,
  type MarketOrderBookSummary,
  type MarketResourceCategory,
  type MarketResourceIndexItem,
  type MoneyHistoryEntry,
  type MyMarketOrderGroup,
  type NormalizedMarketHistory,
} from '@core/market';
import {
  createDemoMarketOrderBook,
  createDemoMarketOrdersIndex,
  createDemoMarketStats,
  createDemoMoneyHistory,
  createDemoMyMarketOrders,
} from '@core/mock-data';
import {ScreepsApiClient} from '@core/screeps-api';

export type MarketTabKey = 'all' | 'my' | 'history';

export interface MarketClientParams {
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  defaultShard?: string;
}

function bookKey(shard: string, resourceType: string): string {
  return `${shard}:${resourceType}`;
}

let indexReqSeq = 0;
let detailReqSeq = 0;
let myOrdersReqSeq = 0;
let moneyHistoryReqSeq = 0;

interface MarketState {
  activeTab: MarketTabKey;
  selectedShard: string;
  searchQuery: string;
  selectedCategory: MarketResourceCategory;

  indexByShard: Record<string, MarketResourceIndexItem[]>;
  indexLoading: boolean;
  indexError: string | null;

  selectedResource: {resourceType: string; shard: string} | null;
  orderBookByKey: Record<string, MarketOrderBookSummary>;
  statsByKey: Record<string, NormalizedMarketHistory>;
  detailLoading: boolean;
  detailError: string | null;

  myOrderGroups: MyMarketOrderGroup[];
  myOrdersLoaded: boolean;
  myOrdersLoading: boolean;
  myOrdersError: string | null;

  moneyHistory: MoneyHistoryEntry[];
  moneyHistoryPage: number;
  moneyHistoryHasMore: boolean;
  moneyHistoryLoaded: boolean;
  moneyHistoryLoading: boolean;
  moneyHistoryLoadingMore: boolean;
  moneyHistoryError: string | null;

  setActiveTab: (tab: MarketTabKey) => void;
  setSelectedShard: (shard: string) => void;
  setSearchQuery: (query: string) => void;
  setSelectedCategory: (category: MarketResourceCategory) => void;

  fetchMarketIndex: (params: MarketClientParams, shard?: string, force?: boolean) => Promise<void>;
  openResourceDetail: (params: MarketClientParams, resourceType: string, shard: string) => Promise<void>;
  refreshResourceDetail: (params: MarketClientParams, resourceType: string, shard: string) => Promise<void>;
  closeResourceDetail: () => void;

  fetchMyOrders: (params: MarketClientParams, force?: boolean) => Promise<void>;
  fetchMoneyHistory: (params: MarketClientParams, options?: {loadMore?: boolean}) => Promise<void>;
  reset: (initialShard?: string) => void;
}

export const useMarketStore = create<MarketState>((set, get) => ({
  activeTab: 'all',
  selectedShard: 'shard0',
  searchQuery: '',
  selectedCategory: 'all',

  indexByShard: {},
  indexLoading: false,
  indexError: null,

  selectedResource: null,
  orderBookByKey: {},
  statsByKey: {},
  detailLoading: false,
  detailError: null,

  myOrderGroups: [],
  myOrdersLoaded: false,
  myOrdersLoading: false,
  myOrdersError: null,

  moneyHistory: [],
  moneyHistoryPage: 0,
  moneyHistoryHasMore: true,
  moneyHistoryLoaded: false,
  moneyHistoryLoading: false,
  moneyHistoryLoadingMore: false,
  moneyHistoryError: null,

  setActiveTab: activeTab => set({activeTab}),
  setSelectedShard: selectedShard => set({selectedShard}),
  setSearchQuery: searchQuery => set({searchQuery}),
  setSelectedCategory: selectedCategory => set({selectedCategory}),

  fetchMarketIndex: async (params, shardOverride, force = false) => {
    if (params.mode === 'unauthenticated') return;
    const shard = shardOverride ?? get().selectedShard;
    if (shardOverride && get().selectedShard !== shardOverride) {
      set({selectedShard: shardOverride});
    }
    const cached = get().indexByShard[shard];
    if (!force && Array.isArray(cached) && cached.length > 0) {
      return;
    }

    const reqSeq = ++indexReqSeq;
    const isStale = () => reqSeq !== indexReqSeq || get().selectedShard !== shard;

    if (params.mode === 'demo') {
      const items = createDemoMarketOrdersIndex(shard);
      if (isStale()) return;
      set(state => ({
        indexByShard: {...state.indexByShard, [shard]: items},
        indexLoading: false,
        indexError: null,
      }));
      return;
    }

    set({indexLoading: true, indexError: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      const payload = await api.getMarketOrdersIndex(shard);
      if (isStale()) return;
      const items = normalizeMarketOrdersIndex(payload, shard);
      set(state => ({
        indexByShard: {...state.indexByShard, [shard]: items},
        indexLoading: false,
        indexError: null,
      }));
    } catch (err: any) {
      if (isStale()) return;
      set({
        indexLoading: false,
        indexError: err?.message ? String(err.message) : t('stores.market.fetchIndexFailed'),
      });
    }
  },

  openResourceDetail: async (params, resourceType, shard) => {
    detailReqSeq += 1;
    set({
      selectedResource: {resourceType, shard},
      detailLoading: false,
      detailError: null,
    });
    await get().refreshResourceDetail(params, resourceType, shard);
  },

  refreshResourceDetail: async (params, resourceType, shard) => {
    if (params.mode === 'unauthenticated') return;
    const reqSeq = ++detailReqSeq;
    const key = bookKey(shard, resourceType);
    const isStale = () => {
      const current = get().selectedResource;
      return (
        reqSeq !== detailReqSeq ||
        !current ||
        current.resourceType !== resourceType ||
        current.shard !== shard
      );
    };

    if (params.mode === 'demo') {
      const book = createDemoMarketOrderBook(resourceType, shard);
      const history = createDemoMarketStats(resourceType, shard);
      if (isStale()) return;
      set(state => ({
        orderBookByKey: {...state.orderBookByKey, [key]: book},
        statsByKey: {...state.statsByKey, [key]: history},
        detailLoading: false,
        detailError: null,
      }));
      return;
    }

    set({detailLoading: true, detailError: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      const [ordersPayload, statsPayload] = await Promise.all([
        api.getMarketOrders(resourceType, shard),
        api.getMarketStats(resourceType, shard).catch(() => null),
      ]);
      if (isStale()) return;
      const book = buildMarketOrderBook(ordersPayload, resourceType, shard);
      const history = normalizeMarketStats(statsPayload, resourceType, shard);
      set(state => ({
        orderBookByKey: {...state.orderBookByKey, [key]: book},
        statsByKey: {...state.statsByKey, [key]: history},
        detailLoading: false,
        detailError: null,
      }));
    } catch (err: any) {
      if (isStale()) return;
      set({
        detailLoading: false,
        detailError: err?.message ? String(err.message) : t('stores.market.fetchDepthFailed'),
      });
    }
  },

  closeResourceDetail: () => {
    detailReqSeq += 1;
    set({
      selectedResource: null,
      detailLoading: false,
      detailError: null,
    });
  },

  fetchMyOrders: async (params, force = false) => {
    if (params.mode === 'unauthenticated') return;
    if (!force && get().myOrdersLoaded) return;

    const reqSeq = ++myOrdersReqSeq;
    if (params.mode === 'demo') {
      const {groups} = createDemoMyMarketOrders();
      if (reqSeq !== myOrdersReqSeq) return;
      set({
        myOrderGroups: groups,
        myOrdersLoaded: true,
        myOrdersLoading: false,
        myOrdersError: null,
      });
      return;
    }

    set({myOrdersLoading: true, myOrdersError: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      const payload = await api.getMyMarketOrders();
      if (reqSeq !== myOrdersReqSeq) return;
      const {groups} = normalizeMyMarketOrders(payload, params.defaultShard ?? 'shard0');
      set({
        myOrderGroups: groups,
        myOrdersLoaded: true,
        myOrdersLoading: false,
        myOrdersError: null,
      });
    } catch (err: any) {
      if (reqSeq !== myOrdersReqSeq) return;
      set({
        myOrdersLoading: false,
        myOrdersError: err?.message ? String(err.message) : t('stores.market.fetchMyOrdersFailed'),
      });
    }
  },

  fetchMoneyHistory: async (params, options = {}) => {
    if (params.mode === 'unauthenticated') return;
    const {loadMore = false} = options;
    const nextPage = loadMore ? get().moneyHistoryPage + 1 : 0;

    if (loadMore && (!get().moneyHistoryHasMore || get().moneyHistoryLoadingMore)) {
      return;
    }

    const reqSeq = ++moneyHistoryReqSeq;
    if (params.mode === 'demo') {
      const res = createDemoMoneyHistory(nextPage);
      if (reqSeq !== moneyHistoryReqSeq) return;
      set(state => {
        const merged = loadMore
          ? [...state.moneyHistory, ...res.entries.filter(e => !state.moneyHistory.some(x => x.id === e.id))]
          : res.entries;
        return {
          moneyHistory: merged,
          moneyHistoryPage: nextPage,
          moneyHistoryHasMore: res.hasMore,
          moneyHistoryLoaded: true,
          moneyHistoryLoading: false,
          moneyHistoryLoadingMore: false,
          moneyHistoryError: null,
        };
      });
      return;
    }

    set({
      moneyHistoryLoading: !loadMore,
      moneyHistoryLoadingMore: loadMore,
      moneyHistoryError: null,
    });
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      const payload = await api.getMoneyHistory(nextPage);
      if (reqSeq !== moneyHistoryReqSeq) return;
      const entries = normalizeMoneyHistory(payload);
      const hasMore =
        typeof payload?.hasMore === 'boolean' ? payload.hasMore : entries.length >= 20;

      set(state => {
        const merged = loadMore
          ? [...state.moneyHistory, ...entries.filter(e => !state.moneyHistory.some(x => x.id === e.id))]
          : entries;
        return {
          moneyHistory: merged,
          moneyHistoryPage: nextPage,
          moneyHistoryHasMore: hasMore,
          moneyHistoryLoaded: true,
          moneyHistoryLoading: false,
          moneyHistoryLoadingMore: false,
          moneyHistoryError: null,
        };
      });
    } catch (err: any) {
      if (reqSeq !== moneyHistoryReqSeq) return;
      set({
        moneyHistoryLoading: false,
        moneyHistoryLoadingMore: false,
        moneyHistoryError: err?.message
          ? String(err.message)
          : t('stores.market.fetchMoneyHistoryFailed'),
      });
    }
  },

  reset: initialShard => {
    const nextShard =
      typeof initialShard === 'string' && initialShard.trim() ? initialShard.trim() : 'shard0';
    indexReqSeq += 1;
    detailReqSeq += 1;
    myOrdersReqSeq += 1;
    moneyHistoryReqSeq += 1;
    set({
      activeTab: 'all',
      selectedShard: nextShard,
      searchQuery: '',
      selectedCategory: 'all',
      indexByShard: {},
      indexLoading: false,
      indexError: null,
      selectedResource: null,
      orderBookByKey: {},
      statsByKey: {},
      detailLoading: false,
      detailError: null,
      myOrderGroups: [],
      myOrdersLoaded: false,
      myOrdersLoading: false,
      myOrdersError: null,
      moneyHistory: [],
      moneyHistoryPage: 0,
      moneyHistoryHasMore: true,
      moneyHistoryLoaded: false,
      moneyHistoryLoading: false,
      moneyHistoryLoadingMore: false,
      moneyHistoryError: null,
    });
  },
}));
