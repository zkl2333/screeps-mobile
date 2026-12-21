import {marketCacheKey} from '@core/cache-keys';
import {createAccountBuckets, type AccountState} from '@core/account-buckets';
import {create} from 'zustand';

import {t} from '@core/i18n';
import {
  buildMarketOrderBook,
  canApplyDemoOrderAction,
  isValidMarketOrdersPayload,
  isValidMarketStatsPayload,
  isValidMyMarketOrdersPayload,
  resolveGlobalMarketWriteShard,
  resolveMarketTradeErrorKey,
  isAccountMarketResource,
  isIntershardOrderGroup,
  isSeasonShard,
  normalizeCreditPrice,
  reconcileMarketDeals,
  reconcileMyMarketOrders,
  resolveMarketDetailShard,
  withoutDemoMarketCache,
  type PendingMarketOrders,
  summarizeMarketBook,
  tradable,
  type MarketOrderEntry,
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
import {isSeasonServerConfig} from '@core/screeps-routing';

export type MarketTabKey = 'all' | 'my' | 'history';

export interface MarketClientParams {
  profileId?: string | null;
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  defaultShard?: string;
}

export const MARKET_STATS_TTL_MS = 30 * 60 * 1000;

type TradeInputs = {
  create: Parameters<ScreepsApiClient['createMarketOrder']>[0] & {shard?: string};
  deal: Parameters<ScreepsApiClient['dealMarketOrder']>[0] & {resourceType: string; orderShard?: string};
  changePrice: Parameters<ScreepsApiClient['changeMarketOrderPrice']>[0] & {orderShard?: string};
  extend: Parameters<ScreepsApiClient['extendMarketOrder']>[0] & {orderShard?: string};
  cancel: {orderId: string; orderShard?: string};
};
type Trade = {[K in keyof TradeInputs]: TradeInputs[K] & {action: K}}[keyof TradeInputs];
type Submit<K extends keyof TradeInputs> = (params: MarketClientParams, input: TradeInputs[K]) => Promise<boolean>;

interface MarketBucket extends PendingMarketOrders {
  tradeRevision: number;
  pendingOwnRevisions: Record<string, number>;
  tradeSubmitting: boolean;
  tradeError: string | null;
  preferredTerminalRoomByShard: Record<string, string>;
  activeTab: MarketTabKey;
  selectedShard: string;
  searchQuery: string;
  selectedCategory: MarketResourceCategory;

  indexLoading: boolean;
  indexError: string | null;

  selectedResource: {resourceType: string; shard: string} | null;
  pendingOpenResourceType: string | null;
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
  statsFetchedAtByKey: Record<string, number>;
  setPreferredTerminalRoom: (shard: string, roomName: string) => void;
  clearTradeError: () => void;
  createOrder: Submit<'create'>;
  dealOrder: Submit<'deal'>;
  changeOrderPrice: Submit<'changePrice'>;
  extendOrder: Submit<'extend'>;
  cancelOrder: Submit<'cancel'>;
  setActiveTab: (tab: MarketTabKey) => void;
  applySharedShard: (shard: string) => void;
  setSearchQuery: (query: string) => void;
  setSelectedCategory: (category: MarketResourceCategory) => void;

  fetchMarketIndex: (params: MarketClientParams, shard?: string, force?: boolean) => Promise<void>;
  openResourceDetail: (params: MarketClientParams, resourceType: string, shard: string, options?: {forceStats?: boolean}) => Promise<void>;
  requestOpenResourceDetail: (resourceType: string) => void;
  consumePendingOpenResourceDetail: () => string | null;
  refreshResourceDetail: (params: MarketClientParams, resourceType: string, shard: string, options?: {forceStats?: boolean}) => Promise<void>;
  fetchResourceMarketSnapshot: (params: MarketClientParams, resourceType: string, shard: string, options?: {forceStats?: boolean}) => Promise<{shard: string; error: string | null}>;
  closeResourceDetail: () => void;

  fetchMyOrders: (params: MarketClientParams, force?: boolean) => Promise<void>;
  fetchMoneyHistory: (params: MarketClientParams, options?: {loadMore?: boolean}) => Promise<void>;
}

const emptyBucket = (initialShard?: string): MarketBucket => ({
  tradeSubmitting: false,
  tradeError: null,
  tradeRevision: 0,
  pendingOwnRevisions: {},
  pendingOrderActions: {},
  pendingDealBooks: {},
  preferredTerminalRoomByShard: {},
  activeTab: 'all',
  selectedShard: initialShard?.trim() || 'shard0',
  searchQuery: '',
  selectedCategory: 'all',

  indexLoading: false,
  indexError: null,

  selectedResource: null,
  pendingOpenResourceType: null,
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

function sendTrade(api: ScreepsApiClient, trade: Trade, shard?: string) {
  switch (trade.action) {
    case 'create': return api.createMarketOrder(trade, shard);
    case 'deal': return api.dealMarketOrder(trade, shard);
    case 'changePrice': return api.changeMarketOrderPrice(trade, shard);
    case 'extend': return api.extendMarketOrder(trade, shard);
    case 'cancel': return api.cancelMarketOrder(trade, shard);
  }
}

function demoBook(book: MarketOrderBookSummary, groups: MyMarketOrderGroup[]) {
  const {resourceType, shard} = book;
  const own = groups.flatMap(group => group.orders).filter(order =>
    order.active && order.resourceType === resourceType && (isAccountMarketResource(resourceType) || order.shard === shard));
  const orders = [...book.sellOrders, ...book.buyOrders, ...own];
  return summarizeMarketBook(resourceType, shard,
    orders.filter(o => o.type === 'sell'), orders.filter(o => o.type === 'buy'));
}

let demoOrderSeq = 0;

function applyDemoTrade(
  params: MarketClientParams, trade: Trade, shard: string, groups: MyMarketOrderGroup[],
  cache: MarketState['orderBookByKey'],
) {
  if (trade.action !== 'create' && !trade.orderId.trim()) throw new Error('invalid args');
  const quantity = trade.action === 'deal' ? trade.amount :
    trade.action === 'extend' ? trade.addAmount : trade.action === 'create' ? trade.totalAmount : undefined;
  if (quantity !== undefined && (!Number.isInteger(quantity) || quantity <= 0)) throw new Error('invalid args');
  if (trade.action === 'create' || trade.action === 'changePrice') {
    const price = normalizeCreditPrice(trade.action === 'create' ? trade.price : trade.newPrice);
    if (!Number.isFinite(price) || price <= 0) throw new Error('invalid args');
  }
  if (trade.action === 'create' && (!trade.resourceType.trim() ||
      (!isAccountMarketResource(trade.resourceType) && !trade.roomName?.trim()))) throw new Error('invalid args');

  const previous = groups.flatMap(group => group.orders);
  const ownIds = new Set(previous.map(o => o.id));
  if (trade.action !== 'create' && !canApplyDemoOrderAction(trade.action, trade.orderId.trim(), ownIds)) {
    throw new Error('invalid args');
  }
  const books = {...cache};
  let matched = false;
  function update(order: MarketOrderEntry): MarketOrderEntry[] {
    if (trade.action === 'create' || order.id !== trade.orderId.trim()) return [order];
    matched = true;
    switch (trade.action) {
      case 'cancel': return [];
      case 'changePrice': return [{...order, price: normalizeCreditPrice(trade.newPrice)}];
      case 'extend': return [{...order, amount: order.amount + trade.addAmount,
        remainingAmount: order.remainingAmount + trade.addAmount, totalAmount: order.totalAmount + trade.addAmount}];
      case 'deal': {
        if (trade.amount > tradable(order)) throw new Error('invalid args');
        const remainingAmount = Math.max(0, order.remainingAmount - trade.amount);
        return remainingAmount ? [{...order, remainingAmount, amount: Math.max(0, order.amount - trade.amount)}] : [];
      }
    }
  }
  const next = trade.action === 'deal' ? groups :
    groups.map(group => ({...group, orders: group.orders.flatMap(update)}));
  if (trade.action === 'create') {
    const resourceType = trade.resourceType.trim();
    const groupShard = isAccountMarketResource(resourceType) ? 'intershard' : shard;
    let group = next.find(g => g.shard === groupShard);
    if (!group) {
      group = {shard: groupShard, orders: []};
      next.push(group);
      next.sort((a, b) => Number(isIntershardOrderGroup(b.shard)) - Number(isIntershardOrderGroup(a.shard)) ||
        a.shard.localeCompare(b.shard));
    }
    group.orders.unshift({
      id: `demo_order_${++demoOrderSeq}`, type: trade.type, resourceType, shard: groupShard,
      amount: trade.totalAmount, remainingAmount: trade.totalAmount, totalAmount: trade.totalAmount,
      price: normalizeCreditPrice(trade.price), roomName: trade.roomName?.trim() || null,
      active: true, isNpc: false, created: null, createdTimestamp: Date.now(),
    });
    const key = marketCacheKey(params, shard, resourceType);
    books[key] ??= createDemoMarketOrderBook(resourceType, shard);
  }
  for (const [key, book] of Object.entries(books)) {
    if (key !== marketCacheKey(params, book.shard, book.resourceType)) continue;
    if (trade.action === 'deal' && key !== marketCacheKey(params, shard, trade.resourceType)) continue;
    const external = (orders: MarketOrderEntry[]) => {
      const others = orders.filter(o => !ownIds.has(o.id));
      return trade.action === 'deal' ? others.flatMap(update) : others;
    };
    books[key] = demoBook({...book, sellOrders: external(book.sellOrders), buyOrders: external(book.buyOrders)}, next);
  }
  if (trade.action !== 'create' && !matched) throw new Error('invalid args');
  return {books, groups: trade.action === 'deal' ? groups : next.filter(group => group.orders.length)};
}

export const useMarketStore = create<MarketState>((write, read) => {
  const {initial, scope} = createAccountBuckets(emptyBucket, read, write);
  // Public results can race across accounts even when both private requests are current.
  const latestPublic = new Map<string, symbol>();
  function beginPublic(key: string) {
    const request = Symbol();
    latestPublic.set(key, request);
    return () => latestPublic.get(key) === request;
  }

  async function submit(params: MarketClientParams, trade: Trade): Promise<boolean> {
    const account = scope(params);
    if (!account || account.get().tradeSubmitting) return false;
    const {get, set, current} = account;
    const orderShard = (trade.action === 'create' ? trade.shard : trade.orderShard)?.trim();
    const isGlobal = ('resourceType' in trade && isAccountMarketResource(trade.resourceType)) ||
      isIntershardOrderGroup(orderShard);
    const selected = get().selectedShard.trim() || params.defaultShard?.trim();
    const detailShard = resolveMarketDetailShard(
      orderShard, get().selectedResource?.shard, selected, params.defaultShard,
    );
    const writeShard = isGlobal
      ? resolveGlobalMarketWriteShard(orderShard, detailShard, selected, params.defaultShard, 'shard0')
      : detailShard;
    set({tradeSubmitting: true, tradeError: null});
    try {
      if (isGlobal && isSeasonServerConfig({serverUrl: params.serverUrl})) throw new Error('invalid args');
      if (params.mode === 'demo') {
        const groups = get().myOrdersLoaded ? get().myOrderGroups : createDemoMyMarketOrders().groups;
        const next = applyDemoTrade(params, trade, detailShard, groups, read().orderBookByKey);
        write({orderBookByKey: next.books});
        set({myOrderGroups: next.groups, myOrdersLoaded: true});
      } else {
        const api = new ScreepsApiClient({serverUrl: params.serverUrl, token: params.token ?? undefined});
        await sendTrade(api, trade, writeShard);
        if (!current()) return false;
        const revision = get().tradeRevision + 1;
        set(state => ({
          tradeRevision: revision,
          pendingOwnRevisions: trade.action === 'create' || trade.action === 'deal'
            ? state.pendingOwnRevisions
            : {...state.pendingOwnRevisions, [trade.orderId.trim()]: revision},
          myOrdersLoaded: false,
          pendingDealBooks: trade.action === 'deal' ? {
            ...state.pendingDealBooks,
            [trade.orderId.trim()]: {key: marketCacheKey(params, detailShard, trade.resourceType)},
          } : state.pendingDealBooks,
          pendingOrderActions: trade.action === 'create' ? state.pendingOrderActions :
            {...state.pendingOrderActions, [trade.orderId.trim()]: trade.action},
        }));
      }
      return true;
    } catch (error) {
      set({tradeError: t(resolveMarketTradeErrorKey(error))});
      return false;
    } finally {
      set({tradeSubmitting: false});
    }
  }

  function clearDemoCache() {
    write(state => ({
      orderBookByKey: withoutDemoMarketCache(state.orderBookByKey),
      indexByShard: withoutDemoMarketCache(state.indexByShard),
      statsByKey: withoutDemoMarketCache(state.statsByKey),
      statsFetchedAtByKey: withoutDemoMarketCache(state.statsFetchedAtByKey),
    }));
  }

  async function loadResourceMarketCache(
    params: MarketClientParams,
    resourceType: string,
    shard: string,
    options: {forceStats?: boolean} | undefined,
    isStale: () => boolean,
  ): Promise<{shard: string; error: string | null}> {
    const account = scope(params);
    if (!account) return {shard, error: null};
    const {get, set} = account;
    const key = marketCacheKey(params, shard, resourceType);
    const pending = get().pendingDealBooks;
    const cached = read().statsByKey[key];
    const fetchStats =
      options?.forceStats ||
      !cached ||
      Date.now() - (read().statsFetchedAtByKey[key] ?? 0) >= MARKET_STATS_TTL_MS;
    const latest = beginPublic(key);

    function cacheDetail(
      book: MarketOrderBookSummary,
      history: NormalizedMarketHistory | null,
    ): boolean {
      const accepted = latest();
      if (accepted) {
        write(state => ({
          orderBookByKey: {...state.orderBookByKey, [key]: book},
          ...(history
            ? {
                statsByKey: {...state.statsByKey, [key]: history},
                statsFetchedAtByKey: {...state.statsFetchedAtByKey, [key]: Date.now()},
              }
            : {}),
        }));
      }
      return accepted;
    }

    if (params.mode === 'demo') {
      const groups = get().myOrdersLoaded
        ? get().myOrderGroups
        : createDemoMyMarketOrders().groups;
      const book =
        read().orderBookByKey[key] ??
        demoBook(createDemoMarketOrderBook(resourceType, shard), groups);
      const history = fetchStats ? createDemoMarketStats(resourceType, shard) : null;
      if (isStale()) return {shard, error: null};
      cacheDetail(book, history);
      return {shard, error: null};
    }

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      const queryShard = isAccountMarketResource(resourceType) ? undefined : shard;
      const [ordersPayload, statsPayload] = await Promise.all([
        api.getMarketOrders(resourceType, queryShard),
        fetchStats ? api.getMarketStats(resourceType, queryShard).catch(() => null) : null,
      ]);
      if (isStale()) return {shard, error: null};
      if (!isValidMarketOrdersPayload(ordersPayload)) {
        throw new Error(t('stores.market.fetchDepthFailed'));
      }
      const book = buildMarketOrderBook(ordersPayload, resourceType, shard);
      const history = isValidMarketStatsPayload(statsPayload)
        ? normalizeMarketStats(statsPayload, resourceType, shard)
        : null;
      const accepted = cacheDetail(book, history);
      if (accepted) {
        set(state => reconcileMarketDeals(state, pending, key));
      }
      return {shard, error: null};
    } catch (err: any) {
      if (isStale()) return {shard, error: null};
      return {
        shard,
        error: err?.message ? String(err.message) : t('stores.market.fetchDepthFailed'),
      };
    }
  }

  return {
    ...initial,
    dropAccount(key) {
      initial.dropAccount(key);
      if (key === 'demo') clearDemoCache();
    },
    reset(initialShard) {
      initial.reset(initialShard);
      clearDemoCache();
    },
    indexByShard: {},
    orderBookByKey: {},
    statsByKey: {},
    statsFetchedAtByKey: {},
    setPreferredTerminalRoom: (shard, roomName) => scope()?.set(state => ({
      preferredTerminalRoomByShard: {...state.preferredTerminalRoomByShard, [shard]: roomName.trim()},
    })),
    clearTradeError: () => scope()?.set({tradeError: null}),
    createOrder: (params, input) => submit(params, {...input, action: 'create'}),
    dealOrder: (params, input) => submit(params, {...input, action: 'deal'}),
    changeOrderPrice: (params, input) => submit(params, {...input, action: 'changePrice'}),
    extendOrder: (params, input) => submit(params, {...input, action: 'extend'}),
    cancelOrder: (params, input) => submit(params, {...input, action: 'cancel'}),

    setActiveTab: activeTab => scope()?.set({activeTab}),
    applySharedShard: selectedShard => scope()?.set({selectedShard}),
    setSearchQuery: searchQuery => scope()?.set({searchQuery}),
    setSelectedCategory: selectedCategory => scope()?.set({selectedCategory}),

    fetchMarketIndex: async (params, shardOverride, force = false) => {
      const account = scope(params);
      if (!account) return;
      const {get, set, current} = account;
      const shard = shardOverride ?? get().selectedShard;
      if (params.mode === 'unauthenticated' || shard !== get().selectedShard) return;
      account.start('fetchMarketIndex');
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

    requestOpenResourceDetail: resourceType => {
      const clean = resourceType.trim();
      if (!clean) return;
      scope()?.set({pendingOpenResourceType: clean, activeTab: 'all'});
    },

    consumePendingOpenResourceDetail: () => {
      const account = scope();
      if (!account) return null;
      const pending = account.get().pendingOpenResourceType;
      if (!pending) return null;
      account.set({pendingOpenResourceType: null});
      return pending;
    },

    openResourceDetail: async (params, resourceType, requestedShard, options) => {
      const account = scope(params);
      if (!account) return;
      const shard = resolveMarketDetailShard(requestedShard, account.get().selectedShard, params.defaultShard);
      const {set} = account;
      set({
        selectedResource: {resourceType, shard},
        detailLoading: false,
        detailError: null,
      });
      await read().refreshResourceDetail({...params, profileId: account.key}, resourceType, shard, options);
    },

    refreshResourceDetail: async (params, resourceType, requestedShard, options) => {
      const account = scope(params);
      if (!account) return;
      const shard = resolveMarketDetailShard(requestedShard, account.get().selectedShard, params.defaultShard);
      const {get, set, current} = account;
      account.start('refreshResourceDetail');
      if (params.mode === 'unauthenticated') return;
      const isStale = () => {
        if (!current()) return true;
        const selected = get().selectedResource;
        return (
          !selected ||
          selected.resourceType !== resourceType ||
          selected.shard !== shard
        );
      };

      if (params.mode !== 'demo') {
        set({detailLoading: true, detailError: null});
      }
      const {error} = await loadResourceMarketCache(params, resourceType, shard, options, isStale);
      if (isStale()) return;
      set({
        detailLoading: false,
        detailError: error,
      });
    },

    fetchResourceMarketSnapshot: async (params, resourceType, requestedShard, options) => {
      const account = scope(params);
      const fallbackShard = requestedShard?.trim() || params.defaultShard?.trim() || 'shard0';
      if (!account) return {shard: fallbackShard, error: null};
      const shard = resolveMarketDetailShard(requestedShard, account.get().selectedShard, params.defaultShard);
      if (params.mode === 'unauthenticated') return {shard, error: null};
      if (
        isAccountMarketResource(resourceType) &&
        (isSeasonShard(shard) || isSeasonServerConfig({serverUrl: params.serverUrl}))
      ) {
        return {shard, error: null};
      }
      const {current} = account;
      return loadResourceMarketCache(params, resourceType, shard, options, () => !current());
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
      const {pendingOwnRevisions, tradeRevision} = get();
      const finish = (groups: MyMarketOrderGroup[]) => {
        set(state => ({
          ...(state.tradeRevision === tradeRevision ? {
            ...reconcileMyMarketOrders(state, pendingOwnRevisions),
            myOrderGroups: groups,
            myOrdersLoaded: true,
          } : {}),
          myOrdersLoading: false,
          myOrdersError: null,
        }));
      };
      if (params.mode === 'demo') {
        finish(get().myOrdersLoaded ? get().myOrderGroups : createDemoMyMarketOrders().groups);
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
        if (!isValidMyMarketOrdersPayload(payload)) throw new Error(t('stores.market.fetchMyOrdersFailed'));
        const {groups} = normalizeMyMarketOrders(payload, params.defaultShard ?? 'shard0');
        finish(groups);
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
