import {marketCacheKey} from '@core/cache-keys';
import {createAccountBuckets, type AccountState} from '@core/account-buckets';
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
  profileId?: string | null;
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  defaultShard?: string;
}

interface MarketBucket {
  activeTab: MarketTabKey;
  selectedShard: string;
  searchQuery: string;
  selectedCategory: MarketResourceCategory;

  indexLoading: boolean;
  indexError: string | null;

  selectedResource: {resourceType: string; shard: string} | null;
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
}

interface MarketState extends AccountState<MarketBucket> {
  indexByShard: Record<string, MarketResourceIndexItem[]>;
  orderBookByKey: Record<string, MarketOrderBookSummary>;
  statsByKey: Record<string, NormalizedMarketHistory>;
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
}

const emptyBucket = (initialShard?: string): MarketBucket => ({
  activeTab: 'all',
  selectedShard: initialShard?.trim() || 'shard0',
  searchQuery: '',
  selectedCategory: 'all',

  indexLoading: false,
  indexError: null,

  selectedResource: null,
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

export const useMarketStore = create<MarketState>((write, read) => {
  const {initial, scope} = createAccountBuckets(emptyBucket, read, write);
  // Public results can race across accounts even when both private requests are current.
  const latestPublic = new Map<string, symbol>();
  function beginPublic(key: string) {
    const request = Symbol();
    latestPublic.set(key, request);
    return () => latestPublic.get(key) === request;
  }

  return {
    ...initial,
    indexByShard: {},
    orderBookByKey: {},
    statsByKey: {},

    setActiveTab: activeTab => scope()?.set({activeTab}),
    setSelectedShard: selectedShard => scope()?.set({selectedShard}),
    setSearchQuery: searchQuery => scope()?.set({searchQuery}),
    setSelectedCategory: selectedCategory => scope()?.set({selectedCategory}),

    fetchMarketIndex: async (params, shardOverride, force = false) => {
      const account = scope(params);
      if (!account) return;
      const {get, set, current} = account;
      account.start('fetchMarketIndex');
      if (params.mode === 'unauthenticated') return;
      const shard = shardOverride ?? get().selectedShard;
      if (shardOverride && get().selectedShard !== shardOverride) {
        set({selectedShard: shardOverride});
      }
      const key = marketCacheKey(params, shard);
      const cached = read().indexByShard[key];
      if (!force && cached) {
        set({indexLoading: false, indexError: null});
        return;
      }
      const latest = beginPublic(key);
      const isStale = () => !current() || get().selectedShard !== shard;

      if (params.mode === 'demo') {
        const items = createDemoMarketOrdersIndex(shard);
        if (isStale()) return;
        if (latest()) write(state => ({
          indexByShard: {...state.indexByShard, [key]: items},
        }));
        set({indexLoading: false, indexError: null});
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
        if (latest()) write(state => ({
          indexByShard: {...state.indexByShard, [key]: items},
        }));
        set({indexLoading: false, indexError: null});
      } catch (err: any) {
        if (isStale()) return;
        set({
          indexLoading: false,
          indexError: err?.message ? String(err.message) : t('stores.market.fetchIndexFailed'),
        });
      }
    },

    openResourceDetail: async (params, resourceType, shard) => {
      const account = scope(params);
      if (!account) return;
      const {set} = account;
      set({
        selectedResource: {resourceType, shard},
        detailLoading: false,
        detailError: null,
      });
      await read().refreshResourceDetail({...params, profileId: account.key}, resourceType, shard);
    },

    refreshResourceDetail: async (params, resourceType, shard) => {
      const account = scope(params);
      if (!account) return;
      const {get, set, current} = account;
      account.start('refreshResourceDetail');
      if (params.mode === 'unauthenticated') return;
      const key = marketCacheKey(params, shard, resourceType);
      const latest = beginPublic(key);
      const isStale = () => {
        if (!current()) return true;
        const selected = get().selectedResource;
        return (
          !selected ||
          selected.resourceType !== resourceType ||
          selected.shard !== shard
        );
      };

      if (params.mode === 'demo') {
        const book = createDemoMarketOrderBook(resourceType, shard);
        const history = createDemoMarketStats(resourceType, shard);
        if (isStale()) return;
        if (latest()) write(state => ({
          orderBookByKey: {...state.orderBookByKey, [key]: book},
          statsByKey: {...state.statsByKey, [key]: history},
        }));
        set({detailLoading: false, detailError: null});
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
        if (latest()) write(state => ({
          orderBookByKey: {...state.orderBookByKey, [key]: book},
          statsByKey: {...state.statsByKey, [key]: history},
        }));
        set({detailLoading: false, detailError: null});
      } catch (err: any) {
        if (isStale()) return;
        set({
          detailLoading: false,
          detailError: err?.message ? String(err.message) : t('stores.market.fetchDepthFailed'),
        });
      }
    },

    closeResourceDetail: () => {
      scope()?.set({
        selectedResource: null,
        detailLoading: false,
        detailError: null,
      });
    },

    fetchMyOrders: async (params, force = false) => {
      const account = scope(params);
      if (!account) return;
      const {get, set, current} = account;
      if (params.mode === 'unauthenticated') return;
      if (!force && get().myOrdersLoaded) return;

      account.start('fetchMyOrders');
      if (params.mode === 'demo') {
        const {groups} = createDemoMyMarketOrders();
        if (!current()) return;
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
        if (!current()) return;
        const {groups} = normalizeMyMarketOrders(payload, params.defaultShard ?? 'shard0');
        set({
          myOrderGroups: groups,
          myOrdersLoaded: true,
          myOrdersLoading: false,
          myOrdersError: null,
        });
      } catch (err: any) {
        if (!current()) return;
        set({
          myOrdersLoading: false,
          myOrdersError: err?.message ? String(err.message) : t('stores.market.fetchMyOrdersFailed'),
        });
      }
    },

    fetchMoneyHistory: async (params, options = {}) => {
      const account = scope(params);
      if (!account) return;
      const {get, set, current} = account;
      if (params.mode === 'unauthenticated') return;
      const {loadMore = false} = options;
      const nextPage = loadMore ? get().moneyHistoryPage + 1 : 0;

      if (loadMore && (!get().moneyHistoryHasMore || get().moneyHistoryLoading || get().moneyHistoryLoadingMore)) {
        return;
      }

      account.start('fetchMoneyHistory');
      if (params.mode === 'demo') {
        const res = createDemoMoneyHistory(nextPage);
        if (!current()) return;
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
        if (!current()) return;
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
        if (!current()) return;
        set({
          moneyHistoryLoading: false,
          moneyHistoryLoadingMore: false,
          moneyHistoryError: err?.message
            ? String(err.message)
            : t('stores.market.fetchMoneyHistoryFailed'),
        });
      }
    },
  };
});
