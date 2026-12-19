import {isSeasonServerConfig} from '@core/screeps-routing';
import {
  MarketTradeSheet, NewOrderButton, TradeNotice, useTradePanel,
} from '@/components/MarketTradeSheets';
import {marketCacheKey} from '@core/cache-keys';
import {FlashList} from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import {usePathname, useRouter} from 'expo-router';
import {
  Check,
  ChevronDown,
  ChevronRight,
  MapPin,
  Minus,
  Percent,
  Plus,
  RotateCcw,
  Search,
  User,
  X,
} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {formatNumber} from '@core/format';
import type {PlayerProfileSummary} from '@core/leaderboard';
import {
  formatCompactCredits,
  formatExactCreditPrice,
  formatMarketCatalogSubtitle,
  formatMoneyHistoryShortId,
  formatOrdersCountLabel,
  isIntershardOrderGroup,
  isAccountMarketResource,
  OFFICIAL_ACCOUNT_CATALOG,
  formatCreditPrice,
  getMarketCategoryOptions,
  getMarketResourceInfo,
  getMoneyHistoryTypeLabel,
  isSeasonShard,
  matchesMarketResourceSearch,
  resolveAccountResourceOwnedCount,
  resolveMarketDetailShard,
  resolveMoneyHistoryCounterparty,
  shouldShowMarketCodeInline,
  type MarketOrderEntry,
  type MarketResourceIndexItem,
  type MoneyHistoryEntry,
} from '@core/market';
import {AppIcon} from '@/components/AppIcon';
import {GroupedSection} from '@/components/GroupedSection';
import {MarketOrderBookModal} from '@/components/MarketOrderBookModal';
import {MoneyHistoryDetailSheet} from '@/components/MoneyHistoryDetailSheet';
import {PlayerBadge} from '@/components/PlayerBadge';
import {PlayerProfileSheet} from '@/components/PlayerProfileSheet';
import {ProgressBar} from '@/components/ProgressBar';
import {RateLimitPill} from '@/components/RateLimitPill';
import {ResourceIcon} from '@/components/ResourceIcon';
import {SegmentedControl, type SegmentOption} from '@/components/SegmentedControl';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {resolveActiveShardAccountKey, sortMarketShards} from '@core/active-shard';
import {setSharedActiveShard} from '@/stores/activeShard';
import {useAuthStore} from '@/stores/useAuthStore';
import {useLeaderboardStore} from '@/stores/useLeaderboardStore';
import {useMarketStore, type MarketTabKey} from '@/stores/useMarketStore';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {useRateLimitStore} from '@/stores/useRateLimitStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';
import {
  prefetchMarketCounterparties,
  useResolvedUserDirectoryEntry,
} from '@/utils/market-counterparty-cache';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

type PendingHistoryAction =
  | {kind: 'orderBook'; resourceType: string; shard: string}
  | {kind: 'resourceGuide'; resourceType: string; shard: string}
  | {kind: 'room'; roomName: string; shard: string}
  | {kind: 'playerProfile'; userId: string};

function formatHistoryDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

export default function MarketScreen() {
  const account = useMarketStore(s => s.activeAccountKey);
  return <AccountMarket key={account} />;
}

function AccountMarket() {
  const {palette, appearance, isDark} = useTheme();
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const pathname = usePathname();
  const router = useRouter();
  const isMarketFocused = pathname === '/market';
  const [shardPickerVisible, setShardPickerVisible] = useState(false);
  const [myOrderFilter, setMyOrderFilter] = useState<'all' | 'buy' | 'sell'>('all');
  const [selectedHistoryItem, setSelectedHistoryItem] = useState<MoneyHistoryEntry | null>(null);
  const pendingHistoryActionRef = useRef<PendingHistoryAction | null>(null);

  const marketTabs = useMemo<ReadonlyArray<SegmentOption<MarketTabKey>>>(
    () => [
      {value: 'all', label: t('screens.market.tabs.all')},
      {value: 'my', label: t('screens.market.tabs.my')},
      {value: 'history', label: t('screens.market.tabs.history')},
    ],
    [t],
  );

  const categoryLabelMap = useMemo<Record<string, string>>(
    () => ({
      base: t('screens.market.categories.base'),
      compound: t('screens.market.categories.compound'),
      commodity: t('screens.market.categories.commodity'),
      account: t('screens.market.categories.account'),
    }),
    [t],
  );

  const profileId = useAuthStore(s => s.activeProfileId);
  const userId = useAuthStore(s => s.userId);
  const username = useAuthStore(s => s.username);
  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const playerProfileOpen = useLeaderboardStore(s => s.playerProfileOpen);
  const playerProfile = useLeaderboardStore(s => s.playerProfile);
  const playerProfileLoading = useLeaderboardStore(s => s.playerProfileLoading);
  const playerProfileError = useLeaderboardStore(s => s.playerProfileError);
  const openPlayerProfile = useLeaderboardStore(s => s.openPlayerProfile);
  const closePlayerProfile = useLeaderboardStore(s => s.closePlayerProfile);
  const accountKey = resolveActiveShardAccountKey(mode, profileId);
  const overview = useOverviewStore(s => s.overview);
  const refreshAccountBalance = useOverviewStore(s => s.refreshAccountBalance);
  const accountResources = overview?.account.resources;

  const activeTab = useMarketStore(s => s.activeTab);
  const activeShard = useMarketStore(s => s.selectedShard);
  const searchQuery = useMarketStore(s => s.searchQuery);
  const selectedCategory = useMarketStore(s => s.selectedCategory);
  const indexByShard = useMarketStore(s => s.indexByShard);
  const indexLoading = useMarketStore(s => s.indexLoading);
  const indexError = useMarketStore(s => s.indexError);
  const selectedResource = useMarketStore(s => s.selectedResource);
  const orderBookByKey = useMarketStore(s => s.orderBookByKey);
  const statsByKey = useMarketStore(s => s.statsByKey);
  const detailLoading = useMarketStore(s => s.detailLoading);
  const detailError = useMarketStore(s => s.detailError);
  const groups = useMarketStore(s => s.myOrderGroups);
  const season = isSeasonShard(activeShard) || isSeasonServerConfig({serverUrl});
  const myOrderGroups = useMemo(() => season
    ? groups.filter(g => !isIntershardOrderGroup(g.shard)).map(g => ({
        ...g, orders: g.orders.filter(o => !isAccountMarketResource(o.resourceType)),
      })).filter(g => g.orders.length)
    : groups, [groups, season]);
  const pending = useMarketStore(s => s.pendingOrderActions);
  const panel = useTradePanel();
  const nextBook = useRef<MarketOrderEntry | null>(null);
  const newButton = mode !== 'unauthenticated'
    ? <NewOrderButton onPress={() => panel.open({kind: 'create'})} /> : null;
  const myOrdersLoading = useMarketStore(s => s.myOrdersLoading);
  const myOrdersError = useMarketStore(s => s.myOrdersError);
  const moneyHistory = useMarketStore(s => s.moneyHistory);
  const moneyHistoryHasMore = useMarketStore(s => s.moneyHistoryHasMore);
  const moneyHistoryLoaded = useMarketStore(s => s.moneyHistoryLoaded);
  const moneyHistoryLoading = useMarketStore(s => s.moneyHistoryLoading);
  const moneyHistoryLoadingMore = useMarketStore(s => s.moneyHistoryLoadingMore);
  const moneyHistoryError = useMarketStore(s => s.moneyHistoryError);

  const setActiveTab = useMarketStore(s => s.setActiveTab);
  const setSearchQuery = useMarketStore(s => s.setSearchQuery);
  const setSelectedCategory = useMarketStore(s => s.setSelectedCategory);
  const fetchMarketIndex = useMarketStore(s => s.fetchMarketIndex);
  const openResourceDetail = useMarketStore(s => s.openResourceDetail);
  const refreshResourceDetail = useMarketStore(s => s.refreshResourceDetail);
  const closeResourceDetail = useMarketStore(s => s.closeResourceDetail);
  const fetchMyOrders = useMarketStore(s => s.fetchMyOrders);
  const fetchMoneyHistory = useMarketStore(s => s.fetchMoneyHistory);
  const rateLimitUnlockEpoch = useRateLimitStore(s => s.unlockEpoch);
  const lastHandledUnlockEpochRef = useRef(rateLimitUnlockEpoch);

  const availableShards = useMemo(
    () => sortMarketShards([...(overview?.shards ?? []), activeShard], overview?.rooms),
    [activeShard, overview?.rooms, overview?.shards],
  );

  const hasMultipleShards = availableShards.length > 1;

  const clientParams = useMemo(
    () => ({profileId, serverUrl, token, mode, defaultShard: activeShard}),
    [activeShard, mode, profileId, serverUrl, token],
  );

  const accountRefreshParams = useMemo(
    () => ({...clientParams, userId}),
    [clientParams, userId],
  );

  useEffect(() => {
    if (mode === 'unauthenticated') return;
    if (activeTab === 'all') {
      void fetchMarketIndex(clientParams, activeShard);
    } else if (activeTab === 'my') {
      void fetchMyOrders(clientParams);
    } else if (!moneyHistoryLoaded) {
      void fetchMoneyHistory(clientParams);
    }
  }, [activeShard, activeTab, clientParams, fetchMarketIndex, fetchMoneyHistory, fetchMyOrders, mode, moneyHistoryLoaded]);

  useEffect(() => {
    if (activeTab !== 'history' || mode !== 'live' || moneyHistory.length === 0) return;
    const candidateIds: string[] = [];
    const seen = new Set<string>();
    for (const entry of moneyHistory) {
      const counterparty = resolveMoneyHistoryCounterparty(entry, userId);
      if (counterparty.kind !== 'player' || seen.has(counterparty.userId)) continue;
      seen.add(counterparty.userId);
      candidateIds.push(counterparty.userId);
    }
    if (candidateIds.length === 0) return;
    const roundKey = `${serverUrl ?? ''}|${profileId ?? ''}|${moneyHistory[0]?.id ?? ''}:${moneyHistory.length}`;
    prefetchMarketCounterparties({serverUrl, token, mode, profileId}, candidateIds, {roundKey});
  }, [activeTab, mode, moneyHistory, profileId, serverUrl, token, userId]);

  const handleSelectShard = useCallback(
    (shard: string) => {
      setShardPickerVisible(false);
      setSharedActiveShard(accountKey, shard, {manual: true});
      if (shard === activeShard) return;
      void Haptics.selectionAsync();
    },
    [accountKey, activeShard],
  );

  const handleRefreshCurrent = useCallback(() => {
    if (mode === 'unauthenticated') return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (activeTab === 'all') {
      void fetchMarketIndex(clientParams, activeShard, true);
    } else if (activeTab === 'my') {
      void fetchMyOrders(clientParams, true);
    } else {
      void fetchMoneyHistory(clientParams, {loadMore: false});
    }
    void refreshAccountBalance(accountRefreshParams);
  }, [
    accountRefreshParams,
    activeShard,
    activeTab,
    clientParams,
    fetchMarketIndex,
    fetchMoneyHistory,
    fetchMyOrders,
    mode,
    refreshAccountBalance,
  ]);

  useEffect(() => {
    if (rateLimitUnlockEpoch === lastHandledUnlockEpochRef.current) return;
    lastHandledUnlockEpochRef.current = rateLimitUnlockEpoch;
    if (mode !== 'live') return;
    const hasError = Boolean(indexError || myOrdersError || moneyHistoryError || detailError);
    if (!isMarketFocused && !hasError) return;

    if (activeTab === 'all') {
      void fetchMarketIndex(clientParams, activeShard, true);
    } else if (activeTab === 'my') {
      void fetchMyOrders(clientParams, true);
    } else {
      void fetchMoneyHistory(clientParams, {loadMore: false});
    }
    if (selectedResource) {
      void refreshResourceDetail(clientParams, selectedResource.resourceType, selectedResource.shard);
    }
  }, [
    activeShard,
    activeTab,
    clientParams,
    detailError,
    fetchMarketIndex,
    fetchMoneyHistory,
    fetchMyOrders,
    indexError,
    isMarketFocused,
    mode,
    moneyHistoryError,
    myOrdersError,
    rateLimitUnlockEpoch,
    refreshResourceDetail,
    selectedResource,
  ]);

  const rawIndexItems = useMemo(
    () => indexByShard[marketCacheKey(clientParams, activeShard)] ?? [],
    [activeShard, clientParams, indexByShard],
  );

  function showOrderBook() {
    const order = nextBook.current;
    nextBook.current = null;
    if (!order) return;
    const shard = isIntershardOrderGroup(order.shard) ? activeShard : order.shard;
    void openResourceDetail(clientParams, order.resourceType, shard);
  }

  const visibleCategoryOptions = useMemo(() => {
    const options = getMarketCategoryOptions(locale);
    return season
      ? options.filter(cat => cat.value !== 'account')
      : options;
  }, [season, locale]);

  useEffect(() => {
    if (selectedCategory === 'account' && season) {
      setSelectedCategory('all');
    }
  }, [season, selectedCategory, setSelectedCategory]);

  const filteredIndexItems = useMemo(() => {
    return rawIndexItems.filter(item => {
      if (season && isAccountMarketResource(item.code)) return false;
      if (selectedCategory !== 'all' && item.category !== selectedCategory) return false;
      return matchesMarketResourceSearch(item.code, searchQuery, locale, item.name);
    });
  }, [locale, rawIndexItems, searchQuery, selectedCategory, season]);

  const myOrdersSummary = useMemo(() => {
    let total = 0;
    let active = 0;
    let buy = 0;
    let sell = 0;
    for (const group of myOrderGroups) {
      for (const order of group.orders) {
        total += 1;
        if (order.active) active += 1;
        if (order.type === 'buy') buy += 1;
        else sell += 1;
      }
    }
    return {total, active, buy, sell};
  }, [myOrderGroups]);

  const filteredMyOrderGroups = useMemo(() => {
    if (myOrderFilter === 'all') return myOrderGroups;
    return myOrderGroups
      .map(group => ({
        ...group,
        orders: group.orders.filter(order => order.type === myOrderFilter),
      }))
      .filter(group => group.orders.length > 0);
  }, [myOrderFilter, myOrderGroups]);

  const activeDetailKey = selectedResource
    ? marketCacheKey(clientParams, selectedResource.shard, selectedResource.resourceType)
    : '';
  const activeOrderBook = activeDetailKey ? orderBookByKey[activeDetailKey] ?? null : null;
  const activeHistory = activeDetailKey ? statsByKey[activeDetailKey] ?? null : null;

  const neutralPricePillBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(60, 60, 67, 0.06)';
  const sellTint = isDark ? palette.warning : '#C2610C';
  const creditsAmount = overview?.account.money ?? 0;
  const accountResourcesSignature = useMemo(() => {
    if (season || !accountResources) return 'none';
    return `${accountResources.cpuUnlock ?? 0}:${accountResources.pixel ?? 0}:${accountResources.accessKey ?? 0}:${accountResources.token ?? 0}`;
  }, [accountResources, season]);

  const handleOpenResourceGuide = useCallback(
    (code: string, amount?: number, shardOverride?: string) => {
      void Haptics.selectionAsync();
      router.push({
        pathname: '/resource/[type]',
        params: {
          type: code,
          shard: shardOverride ?? activeShard,
          ...(amount !== undefined ? {amount: String(amount)} : {}),
        },
      });
    },
    [activeShard, router],
  );

  const flushPendingHistoryAction = useCallback(() => {
    const action = pendingHistoryActionRef.current;
    pendingHistoryActionRef.current = null;
    if (!action) return;

    if (action.kind === 'orderBook') {
      void openResourceDetail(clientParams, action.resourceType, action.shard);
      return;
    }
    if (action.kind === 'resourceGuide') {
      handleOpenResourceGuide(action.resourceType, undefined, action.shard);
      return;
    }
    if (action.kind === 'room') {
      router.push({
        pathname: '/room/[roomName]',
        params: {roomName: action.roomName, shard: action.shard},
      });
      return;
    }
    if (action.kind === 'playerProfile') {
      void openPlayerProfile(
        {
          serverUrl,
          token,
          username,
          userId,
          defaultShard: activeShard,
          mode,
        },
        {userId: action.userId},
      );
    }
  }, [
    activeShard,
    clientParams,
    handleOpenResourceGuide,
    mode,
    openPlayerProfile,
    openResourceDetail,
    router,
    serverUrl,
    token,
    userId,
    username,
  ]);

  const queueHistoryAction = useCallback(
    (action: PendingHistoryAction) => {
      pendingHistoryActionRef.current = action;
      setSelectedHistoryItem(null);
      if (Platform.OS !== 'ios') {
        flushPendingHistoryAction();
      }
    },
    [flushPendingHistoryAction],
  );

  const handleCloseHistoryDetail = useCallback(() => {
    setSelectedHistoryItem(null);
  }, []);

  const handleMessagePlayer = useCallback(
    (profile: PlayerProfileSummary) => {
      useMessagesStore.getState().rememberRespondent(profile);
      closePlayerProfile();
      router.push({
        pathname: '/messages/[respondentId]',
        params: {respondentId: profile.userId, username: profile.username},
      });
    },
    [closePlayerProfile, router],
  );

  const renderIndexItem = ({item, index}: {item: MarketResourceIndexItem; index: number}) => {
    const isFirst = index === 0;
    const isLast = index === filteredIndexItems.length - 1;
    const info = getMarketResourceInfo(item.code, locale);
    const cachedHistory = statsByKey[marketCacheKey(clientParams, activeShard, item.code)];
    const cachedPrice = cachedHistory?.latestPrice ?? null;
    const displayPrice = cachedPrice ?? item.avgPrice;
    const periodDelta = cachedHistory?.periodChangePercent ?? null;

    const showCodeInline = shouldShowMarketCodeInline(info.shortName, item.code);
    const categoryLabel = categoryLabelMap[item.category] ?? item.category;
    const showCategoryInSubtitle = selectedCategory === 'all';
    const ownedCount = resolveAccountResourceOwnedCount({
      resourceType: item.code,
      accountResources,
      isSeason: season,
    });
    const volumeText =
      item.indexSource === 'mmo'
        ? formatNumber(item.volume14d ?? item.orderCount, 'compact', locale, compactNumberStylePreference)
        : undefined;
    const subtitleText = formatMarketCatalogSubtitle({
      indexSource: item.indexSource,
      categoryLabel,
      showCategory: showCategoryInSubtitle,
      volumeText,
      orderCount: item.orderCount,
      buyingCount: item.buyingCount,
      sellingCount: item.sellingCount,
      ownedCount,
      locale,
    });
    const ownedA11ySuffix =
      ownedCount !== null
        ? t('screens.market.ownedA11ySuffix', {amount: formatNumber(ownedCount, 'full', locale)})
        : '';

    let accessibilityLabel: string;
    if (item.indexSource === 'mmo') {
      accessibilityLabel = t('screens.market.mmoA11y', {
        name: info.name,
        volume: volumeText ?? '0',
        pricePart:
          displayPrice !== null
            ? t('screens.market.mmoA11yPrice', {
                price: formatCreditPrice(displayPrice, locale, compactNumberStylePreference),
              })
            : '',
      }) + ownedA11ySuffix;
    } else if (item.indexSource === 'pserver') {
      accessibilityLabel = t('screens.market.pserverA11y', {
        name: info.name,
        count: item.orderCount,
        split:
          item.buyingCount !== null && item.sellingCount !== null
            ? t('screens.market.pserverA11ySplit', {
                buy: item.buyingCount,
                sell: item.sellingCount,
              })
            : '',
      }) + ownedA11ySuffix;
    } else if (item.indexSource === 'count') {
      accessibilityLabel = t('screens.market.countA11y', {
        name: info.name,
        count: item.orderCount,
      }) + ownedA11ySuffix;
    } else {
      accessibilityLabel = t('screens.market.noRecentA11y', {name: info.name}) + ownedA11ySuffix;
    }

    const isOrderCountSource = item.indexSource === 'pserver' || item.indexSource === 'count';
    const pillText =
      displayPrice !== null
        ? formatCreditPrice(displayPrice, locale, compactNumberStylePreference)
        : isOrderCountSource
          ? t('screens.market.ordersPill', {count: item.orderCount})
          : t('screens.market.viewBookPill');

    const priceHintText =
      periodDelta !== null
        ? t('screens.market.delta14d', {
            delta: `${periodDelta > 0 ? '+' : ''}${periodDelta.toFixed(1)}`,
          })
        : cachedPrice !== null
          ? t('screens.market.latestAvgPrice')
          : item.indexSource === 'mmo' && item.avgPrice !== null
            ? t('screens.market.avgPrice14d')
            : isOrderCountSource
              ? t('screens.market.tapForBook')
              : t('screens.market.liveBook');

    const pricePillBg =
      periodDelta !== null && periodDelta > 0
        ? palette.successSoft
        : periodDelta !== null && periodDelta < 0
          ? palette.dangerSoft
          : neutralPricePillBg;

    const priceTextColor =
      periodDelta !== null && periodDelta > 0
        ? palette.success
        : periodDelta !== null && periodDelta < 0
          ? palette.danger
          : displayPrice !== null || isOrderCountSource
            ? palette.textPrimary
            : palette.textSecondary;

    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={() => {
          void Haptics.selectionAsync();
          void openResourceDetail(clientParams, item.code, activeShard);
        }}
        style={({pressed}) => [
          styles.indexRow,
          {backgroundColor: pressed ? palette.bgPressed : palette.bgCard},
          isFirst && styles.rowFirst,
          isLast && styles.rowLast,
        ]}>
        <View style={styles.indexRowInner}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.market.resourceDetailA11y', {name: info.name})}
            onPress={e => {
              e.stopPropagation?.();
              handleOpenResourceGuide(item.code);
            }}
            hitSlop={6}
            style={({pressed}) => [styles.indexIconBtn, pressed && {opacity: 0.68}]}>
            <ResourceIcon resourceType={item.code} size={38} />
          </Pressable>

          <View style={styles.indexMetaCol}>
            <View style={styles.indexTitleLine}>
              <Text style={[styles.indexName, {color: palette.textPrimary}]} numberOfLines={1}>
                {info.shortName}
              </Text>
              {showCodeInline ? (
                <Text style={[styles.indexCodeInline, {color: palette.textMuted}]} numberOfLines={1}>
                  {item.code}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.indexSub, {color: palette.textSecondary}]} numberOfLines={1}>
              {subtitleText}
            </Text>
          </View>

          <View style={styles.indexPriceCol}>
            <View style={[styles.pricePill, {backgroundColor: pricePillBg}]}>
              <Text style={[styles.indexPrice, {color: priceTextColor}]} numberOfLines={1}>
                {pillText}
              </Text>
            </View>
            <Text
              style={[
                styles.indexPriceHint,
                {
                  color:
                    periodDelta !== null && periodDelta > 0
                      ? palette.success
                      : periodDelta !== null && periodDelta < 0
                        ? palette.danger
                        : palette.textMuted,
                },
              ]}
              numberOfLines={1}>
              {priceHintText}
            </Text>
          </View>

          <AppIcon
            sf="chevron.right"
            size={12}
            weight="semibold"
            color={palette.textMuted}
            fallback={<ChevronRight size={15} color={palette.textMuted} />}
          />
        </View>
        {!isLast ? (
          <View style={[styles.indexRowSeparator, {backgroundColor: palette.separator}]} />
        ) : null}
      </Pressable>
    );
  };

  const renderMyOrderRow = (order: MarketOrderEntry, isLast: boolean) => {
    const info = getMarketResourceInfo(order.resourceType, locale);
    const total = Math.max(1, order.totalAmount || order.remainingAmount || 1);
    const remain = Math.max(0, order.remainingAmount);
    const remainPct = Math.min(100, (remain / total) * 100);
    const action = pending[order.id];
    const isBuy = order.type === 'buy';
    const sideColor = isBuy ? palette.success : sellTint;
    const sideSoftBg = isBuy ? palette.successSoft : palette.warningSoft;
    const locationLabel =
      order.roomName ??
      (isAccountMarketResource(order.resourceType)
        ? t('screens.market.globalShort')
        : t('components.orderBook.unknownRoom'));
    const remainLabel = t('components.marketTrade.remaining', {
      left: formatNumber(remain, 'full', locale),
      total: formatNumber(order.totalAmount, 'full', locale),
    });
    const availSuffix =
      order.active && order.amount < remain
        ? ` · ${t('components.marketTrade.available', {
            amount: formatNumber(order.amount, 'full', locale),
          })}`
        : '';
    const pausedSuffix = !order.active ? t('screens.market.pausedSuffix') : '';
    const metaLine = `${locationLabel} · ${remainLabel}${pausedSuffix}${availSuffix}`;

    return (
      <Pressable
        key={order.id}
        accessibilityRole="button"
        onPress={() => panel.open({kind: 'manage', order})}
        style={({pressed}) => [
          styles.myOrderRow,
          pressed && {backgroundColor: palette.bgPressed},
        ]}>
        <View style={[styles.myOrderContent, !order.active && styles.myOrderPaused]}>
          <ResourceIcon resourceType={order.resourceType} size={34} />

          <View style={styles.myOrderMain}>
            <View style={styles.myOrderTop}>
              <View style={styles.myOrderTitleWrap}>
                <View style={[styles.sideTag, {backgroundColor: sideSoftBg}]}>
                  <Text style={[styles.sideTagText, {color: sideColor}]}>
                    {isBuy ? t('screens.market.buyBadge') : t('screens.market.sellBadge')}
                  </Text>
                </View>
                <Text style={[styles.myOrderName, {color: palette.textPrimary}]} numberOfLines={1}>
                  {info.shortName}
                </Text>
                {shouldShowMarketCodeInline(info.shortName, info.code) ? (
                  <Text style={[styles.myOrderCode, {color: palette.textMuted}]} numberOfLines={1}>
                    {info.code}
                  </Text>
                ) : null}
              </View>

              <Text style={[styles.myOrderPrice, {color: palette.textPrimary}]} numberOfLines={1}>
                {formatExactCreditPrice(order.price, locale)}
                <Text style={[styles.myOrderPriceUnit, {color: palette.textMuted}]}> Cr</Text>
              </Text>
            </View>

            <View style={styles.myOrderSecondRow}>
              <Text style={[styles.myOrderMeta, {color: palette.textSecondary}]} numberOfLines={1}>
                {metaLine}
              </Text>
              {action ? (
                <View style={[styles.sideTag, {backgroundColor: palette.warningSoft}]}>
                  <Text style={[styles.sideTagText, {color: sellTint}]} numberOfLines={1}>
                    {t('components.marketTrade.pending')} · {t(`components.marketTrade.${action}`)}
                  </Text>
                </View>
              ) : null}
            </View>

            <ProgressBar percent={remainPct} color={sideColor} height={2.5} />
          </View>

          <AppIcon
            sf="chevron.right"
            size={12}
            weight="semibold"
            color={palette.textMuted}
            fallback={<ChevronRight size={15} color={palette.textMuted} />}
          />
        </View>

        {!isLast ? (
          <View style={[styles.myOrderSeparator, {backgroundColor: palette.separator}]} />
        ) : null}
      </Pressable>
    );
  };

  const handleSelectHistoryItem = useCallback((item: MoneyHistoryEntry) => {
    void Haptics.selectionAsync();
    setSelectedHistoryItem(item);
  }, []);

  const renderMoneyHistoryItem = useCallback(
    ({item, index}: {item: MoneyHistoryEntry; index: number}) => (
      <MoneyHistoryRow
        item={item}
        isFirst={index === 0}
        isLast={index === moneyHistory.length - 1}
        currentUserId={userId}
        serverUrl={serverUrl}
        token={token}
        mode={mode}
        profileId={profileId}
        onPress={handleSelectHistoryItem}
      />
    ),
    [handleSelectHistoryItem, mode, moneyHistory.length, profileId, serverUrl, token, userId],
  );

  const indexErrorHeader = useMemo(
    () =>
      indexError ? (
        <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft}]}>
          <Text style={[styles.errorText, {color: palette.danger}]}>{indexError}</Text>
        </View>
      ) : null,
    [indexError, palette.danger, palette.dangerSoft],
  );

  const historyErrorHeader = useMemo(
    () =>
      moneyHistoryError ? (
        <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft}]}>
          <Text style={[styles.errorText, {color: palette.danger}]}>{moneyHistoryError}</Text>
        </View>
      ) : null,
    [moneyHistoryError, palette.danger, palette.dangerSoft],
  );

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View style={styles.fixedChrome}>
        <View style={styles.headerBlock}>
          <View style={styles.topHeaderBar}>
            <View style={styles.headerTitleGroup}>
              <Text
                style={[styles.largeTitle, {color: palette.textPrimary}]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}>
                {t('screens.market.title')}
              </Text>

              {activeTab === 'all' && hasMultipleShards ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('screens.market.switchShardA11y', {shard: activeShard})}
                  accessibilityState={{expanded: shardPickerVisible}}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setShardPickerVisible(true);
                  }}
                  hitSlop={4}
                  style={({pressed}) => [
                    styles.shardTrigger,
                    {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
                  ]}>
                  <Text style={[styles.shardTriggerText, {color: palette.accent}]}>
                    {activeShard}
                  </Text>
                  <AppIcon
                    sf="chevron.down"
                    size={10}
                    weight="bold"
                    color={palette.accent}
                    fallback={<ChevronDown size={12} color={palette.accent} />}
                  />
                </Pressable>
              ) : hasMultipleShards ? (
                <View
                  accessible
                  accessibilityRole="text"
                  accessibilityLabel={t('screens.market.allShardsA11y')}
                  style={[styles.shardBadgeStatic, {backgroundColor: palette.bgMuted}]}>
                  <Text style={[styles.shardAllText, {color: palette.textSecondary}]}>
                    {t('screens.market.allShardsBadge')}
                  </Text>
                </View>
              ) : (
                <View
                  accessible
                  accessibilityRole="text"
                  accessibilityLabel={t('screens.market.currentShardA11y', {shard: activeShard})}
                  style={[styles.shardBadgeStatic, {backgroundColor: palette.bgMuted}]}>
                  <Text style={[styles.shardTriggerText, {color: palette.textSecondary}]}>
                    {activeShard}
                  </Text>
                </View>
              )}
            </View>

            {newButton}
          </View>

          <View
            accessible
            accessibilityLabel={t('screens.market.creditsA11y', {
              amount: formatNumber(creditsAmount, 'full', locale),
            })}
            style={styles.balanceSubRow}>
            <Text style={[styles.balanceSubLabel, {color: palette.textSecondary}]}>
              {t('screens.market.availableBalanceLabel')}
            </Text>
            <Text style={[styles.balanceSubValue, {color: palette.textPrimary}]} numberOfLines={1}>
              {formatCompactCredits(creditsAmount, locale, compactNumberStylePreference)}
              <Text style={[styles.balanceSubUnit, {color: palette.textMuted}]}> Cr</Text>
            </Text>
          </View>
        </View>

        {panel.notice && <TradeNotice mode={mode} onClose={panel.dismiss} />}
        <RateLimitPill style={styles.rateLimitPill} />

        <SegmentedControl
          options={marketTabs}
          value={activeTab}
          onChange={setActiveTab}
          size="compact"
        />

        {activeTab === 'all' ? (
          <View style={styles.filterBlock}>
            {!season && selectedCategory === 'account' && overview?.account.resources ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.accountStripContent}>
                {OFFICIAL_ACCOUNT_CATALOG.map((code, idx) => {
                  const qty = overview.account.resources[code] ?? 0;
                  const info = getMarketResourceInfo(code, locale);
                  return (
                    <View key={code} style={styles.accountStripItemWrap}>
                      {idx > 0 ? (
                        <View style={[styles.accountStripDivider, {backgroundColor: palette.separator}]} />
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('screens.market.resourceDetailA11y', {name: info.name})}
                        onPress={() => handleOpenResourceGuide(code, qty)}
                        style={({pressed}) => [styles.accountStripItem, pressed && {opacity: 0.65}]}>
                        <ResourceIcon resourceType={code} size={18} />
                        <Text style={[styles.accountStripName, {color: palette.textSecondary}]}>
                          {info.shortName}
                        </Text>
                        <Text style={[styles.accountStripQty, {color: palette.textPrimary}]}>
                          {formatNumber(qty, 'full', locale)}
                        </Text>
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>
            ) : null}
            <View style={[styles.searchBox, {backgroundColor: palette.bgInput}]}>
              <AppIcon
                sf="magnifyingglass"
                size={14}
                color={palette.textMuted}
                fallback={<Search size={14} color={palette.textMuted} />}
              />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder={t('screens.market.searchPlaceholder')}
                placeholderTextColor={palette.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                clearButtonMode="never"
                style={[styles.searchInput, {color: palette.textPrimary}]}
              />
              {searchQuery.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('screens.market.clearSearchA11y')}
                  onPress={() => setSearchQuery('')}
                  hitSlop={8}>
                  <AppIcon
                    sf="xmark.circle.fill"
                    size={15}
                    color={palette.textMuted}
                    fallback={<X size={15} color={palette.textMuted} />}
                  />
                </Pressable>
              ) : null}
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={[styles.categoryBarScroll, {borderBottomColor: palette.separator}]}
              contentContainerStyle={styles.categoryBarContent}>
              {visibleCategoryOptions.map(cat => {
                const active = selectedCategory === cat.value;
                return (
                  <Pressable
                    key={cat.value}
                    accessibilityRole="tab"
                    accessibilityState={{selected: active}}
                    onPress={() => {
                      if (selectedCategory !== cat.value) {
                        void Haptics.selectionAsync();
                        setSelectedCategory(cat.value);
                      }
                    }}
                    style={({pressed}) => [styles.categoryTab, pressed && {opacity: 0.7}]}>
                    <Text
                      style={[
                        styles.categoryTabText,
                        active ? styles.categoryTabTextActive : styles.categoryTabTextIdle,
                        {color: active ? palette.accent : palette.textSecondary},
                      ]}
                      numberOfLines={1}>
                      {cat.label}
                    </Text>
                    <View
                      style={[
                        styles.categoryIndicator,
                        {backgroundColor: active ? palette.accent : 'transparent'},
                      ]}
                    />
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
      </View>

      {activeTab === 'all' ? (
        <FlashList
          data={filteredIndexItems}
          maintainVisibleContentPosition={{disabled: true}}
          extraData={`${activeShard}:${selectedCategory}:${searchQuery}:${appearance}:${Object.keys(statsByKey).length}:${locale}:${compactNumberStylePreference}:${accountResourcesSignature}`}
          keyExtractor={item => `${activeShard}:${item.code}`}
          renderItem={renderIndexItem}
          ListHeaderComponent={indexErrorHeader}
          ListEmptyComponent={
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              {indexLoading ? <ActivityIndicator size="small" color={palette.accent} /> : null}
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
                {indexLoading
                  ? t('screens.market.emptyIndexLoadingTitle')
                  : t('screens.market.emptyIndexTitle')}
              </Text>
              <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
                {indexLoading
                  ? t('screens.market.emptyIndexLoadingDesc', {shard: activeShard})
                  : t('screens.market.emptyIndexDesc')}
              </Text>
            </View>
          }
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={
            <RefreshControl
              refreshing={indexLoading}
              onRefresh={handleRefreshCurrent}
              tintColor={palette.accent}
            />
          }
        />
      ) : activeTab === 'my' ? (
        <ScrollView
          contentContainerStyle={styles.scrollTabContent}
          refreshControl={
            <RefreshControl
              refreshing={myOrdersLoading}
              onRefresh={handleRefreshCurrent}
              tintColor={palette.accent}
            />
          }>
          {myOrdersError ? (
            <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft}]}>
              <Text style={[styles.errorText, {color: palette.danger}]}>{myOrdersError}</Text>
            </View>
          ) : null}

          <View style={[styles.summaryStrip, {backgroundColor: palette.bgCard}]}>
            {(
              [
                {
                  key: 'all' as const,
                  label: t('screens.market.filterAllOrders'),
                  value: myOrdersSummary.active,
                  totalSuffix:
                    myOrdersSummary.total > myOrdersSummary.active ? `/${myOrdersSummary.total}` : null,
                  accent: palette.accent,
                  softBg: palette.accentSoft,
                  border: isDark ? 'rgba(10, 132, 255, 0.36)' : 'rgba(0, 122, 255, 0.28)',
                  valueColor: palette.textPrimary,
                },
                {
                  key: 'buy' as const,
                  label: t('screens.market.buyOrdersLabel'),
                  value: myOrdersSummary.buy,
                  totalSuffix: null,
                  accent: palette.success,
                  softBg: palette.successSoft,
                  border: isDark ? 'rgba(48, 209, 88, 0.38)' : 'rgba(52, 199, 89, 0.34)',
                  valueColor: palette.success,
                },
                {
                  key: 'sell' as const,
                  label: t('screens.market.sellOrdersLabel'),
                  value: myOrdersSummary.sell,
                  totalSuffix: null,
                  accent: sellTint,
                  softBg: palette.warningSoft,
                  border: isDark ? 'rgba(255, 159, 10, 0.38)' : 'rgba(194, 97, 12, 0.32)',
                  valueColor: sellTint,
                },
              ]
            ).map(item => {
              const selected = myOrderFilter === item.key;
              return (
                <Pressable
                  key={item.key}
                  accessibilityRole="tab"
                  accessibilityState={{selected}}
                  onPress={() => {
                    if (myOrderFilter !== item.key) {
                      void Haptics.selectionAsync();
                      setMyOrderFilter(item.key);
                    }
                  }}
                  style={({pressed}) => [
                    styles.summaryCell,
                    selected && {
                      backgroundColor: item.softBg,
                      borderColor: item.border,
                    },
                    pressed && {opacity: 0.78},
                  ]}>
                  <Text
                    style={[
                      styles.summaryLabel,
                      {color: selected ? item.accent : palette.textMuted},
                    ]}>
                    {item.label}
                  </Text>
                  <Text
                    style={[
                      styles.summaryValue,
                      {color: selected && item.key === 'all' ? item.accent : item.valueColor},
                    ]}>
                    {item.value}
                    {item.totalSuffix ? (
                      <Text style={[styles.summaryTotalMuted, {color: palette.textMuted}]}>
                        {item.totalSuffix}
                      </Text>
                    ) : null}
                  </Text>
                  <View
                    style={[
                      styles.summaryIndicator,
                      {backgroundColor: selected ? item.accent : 'transparent'},
                    ]}
                  />
                </Pressable>
              );
            })}
          </View>

          {myOrdersLoading && myOrderGroups.length === 0 ? (
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
                {t('screens.market.loadingMyOrders')}
              </Text>
            </View>
          ) : myOrderGroups.length === 0 ? (
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
                {t('screens.market.emptyMyOrdersTitle')}
              </Text>
              <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
                {t('screens.market.emptyMyOrdersDesc')}
              </Text>
            </View>
          ) : filteredMyOrderGroups.length === 0 ? (
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
                {t('screens.market.emptyFilteredOrdersTitle')}
              </Text>
              <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
                {t('screens.market.emptyFilteredOrdersDesc')}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  setMyOrderFilter('all');
                }}
                style={({pressed}) => [
                  styles.resetFilterBtn,
                  {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
                ]}>
                <Text style={[styles.resetFilterBtnText, {color: palette.accent}]}>
                  {t('screens.market.showAllOrdersBtn')}
                </Text>
              </Pressable>
            </View>
          ) : (
            filteredMyOrderGroups.map(group => (
              <GroupedSection
                key={group.shard}
                title={isIntershardOrderGroup(group.shard) ? t('components.marketTrade.globalOrders') : group.shard}
                rightTitle={formatOrdersCountLabel(group.orders.length, locale)}>
                {group.orders.map((order, idx) =>
                  renderMyOrderRow(order, idx === group.orders.length - 1),
                )}
              </GroupedSection>
            ))
          )}
        </ScrollView>
      ) : (
        <FlashList
          data={moneyHistory}
          extraData={`${appearance}:${locale}:${compactNumberStylePreference}`}
          keyExtractor={item => item.id}
          renderItem={renderMoneyHistoryItem}
          ListHeaderComponent={historyErrorHeader}
          ListEmptyComponent={
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              {moneyHistoryLoading ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : null}
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
                {moneyHistoryLoading
                  ? t('screens.market.loadingHistoryTitle')
                  : t('screens.market.emptyHistoryTitle')}
              </Text>
              <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
                {moneyHistoryLoading
                  ? t('screens.market.loadingHistoryDesc')
                  : t('screens.market.emptyHistoryDesc')}
              </Text>
            </View>
          }
          ListFooterComponent={
            moneyHistory.length > 0 ? (
              <View style={styles.footerWrap}>
                {moneyHistoryHasMore ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={moneyHistoryLoadingMore}
                    onPress={() => void fetchMoneyHistory(clientParams, {loadMore: true})}
                    style={({pressed}) => [
                      styles.loadMoreBtn,
                      {backgroundColor: palette.bgCard, opacity: pressed ? 0.72 : 1},
                    ]}>
                    {moneyHistoryLoadingMore ? (
                      <ActivityIndicator size="small" color={palette.accent} />
                    ) : (
                      <Text style={[styles.loadMoreText, {color: palette.accent}]}>
                        {t('screens.market.loadMoreHistory')}
                      </Text>
                    )}
                  </Pressable>
                ) : (
                  <Text style={[styles.endHint, {color: palette.textMuted}]}>
                    {t('screens.market.allHistoryLoaded')}
                  </Text>
                )}
              </View>
            ) : null
          }
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={moneyHistoryLoading}
              onRefresh={handleRefreshCurrent}
              tintColor={palette.accent}
            />
          }
        />
      )}

      <Modal
        visible={shardPickerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setShardPickerVisible(false)}>
        <Pressable
          style={styles.popoverBackdrop}
          onPress={() => setShardPickerVisible(false)}>
          <SafeAreaView edges={['top']} style={styles.popoverSafeArea} pointerEvents="box-none">
            <View
              style={[
                styles.shardPopover,
                {
                  backgroundColor: isDark ? palette.bgTertiary : palette.bgCard,
                  borderColor: palette.border,
                },
              ]}>
              <Text style={[styles.popoverTitle, {color: palette.textMuted}]}>
                {t('screens.market.selectMarketShard')}
              </Text>
              {availableShards.map(({shard, roomCount}, idx) => {
                const selected = shard === activeShard;
                const shardInfo = overview?.shardInfos?.find(s => s.name === shard);
                return (
                  <View key={shard}>
                    {idx > 0 ? (
                      <View
                        style={[styles.popoverDivider, {backgroundColor: palette.separator}]}
                      />
                    ) : null}
                    <Pressable
                      accessibilityRole="menuitem"
                      accessibilityState={{selected}}
                      onPress={() => handleSelectShard(shard)}
                      style={({pressed}) => [
                        styles.popoverItem,
                        pressed && {backgroundColor: palette.bgPressed},
                      ]}>
                      <View style={styles.popoverItemLeft}>
                        <Text
                          style={[
                            styles.popoverItemText,
                            {color: selected ? palette.accent : palette.textPrimary},
                          ]}>
                          {shard}
                        </Text>
                        {roomCount > 0 ? (
                          <Text style={[styles.popoverItemSub, {color: palette.textSecondary}]}>
                            {t('screens.market.ownedRoomsCount', {count: roomCount})}
                          </Text>
                        ) : null}
                        {shardInfo?.users ? (
                          <Text style={[styles.popoverItemSub, {color: palette.textMuted}]}>
                            {t('screens.market.playersCount', {count: shardInfo.users})}
                          </Text>
                        ) : null}
                      </View>
                      {selected ? (
                        <AppIcon
                          sf="checkmark"
                          size={14}
                          weight="bold"
                          color={palette.accent}
                          fallback={<Check size={15} color={palette.accent} />}
                        />
                      ) : null}
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </SafeAreaView>
        </Pressable>
      </Modal>

      <Modal transparent animationType="fade"
        visible={isMarketFocused && !!panel.sheet && !selectedResource}
        onDismiss={showOrderBook} onRequestClose={panel.close}>
        {panel.sheet && (
          <MarketTradeSheet params={clientParams} shard={activeShard} sheet={panel.sheet}
            onClose={panel.close} onSuccess={panel.success}
            onViewBook={() => {
              if (panel.sheet?.kind !== 'manage') return;
              nextBook.current = panel.sheet.order;
              panel.close();
              if (Platform.OS !== 'ios') showOrderBook();
            }} />
        )}
      </Modal>

      <MarketOrderBookModal
        params={clientParams}
        visible={isMarketFocused && Boolean(selectedResource) && mode !== 'unauthenticated'}
        resourceType={selectedResource?.resourceType ?? null}
        shard={selectedResource?.shard ?? activeShard}
        orderBook={activeOrderBook}
        history={activeHistory}
        loading={detailLoading}
        error={detailError}
        onClose={closeResourceDetail}
        onRefresh={() => {
          if (selectedResource) {
            void refreshResourceDetail(
              clientParams,
              selectedResource.resourceType,
              selectedResource.shard,
            );
            void refreshAccountBalance(accountRefreshParams);
          }
        }}
      />

      <MoneyHistoryDetailSheet
        visible={
          isMarketFocused &&
          Boolean(selectedHistoryItem) &&
          !panel.sheet &&
          !selectedResource &&
          !playerProfileOpen
        }
        item={selectedHistoryItem}
        fallbackShard={activeShard}
        serverUrl={serverUrl}
        token={token}
        mode={mode}
        profileId={profileId}
        onClose={handleCloseHistoryDetail}
        onDismiss={flushPendingHistoryAction}
        onOpenPlayer={targetUserId =>
          queueHistoryAction({kind: 'playerProfile', userId: targetUserId})
        }
        onOpenRoom={(roomName, shard) =>
          queueHistoryAction({kind: 'room', roomName, shard})
        }
        onOpenOrderBook={(resourceType, shard) =>
          queueHistoryAction({
            kind: 'orderBook',
            resourceType,
            shard: resolveMarketDetailShard(shard, activeShard),
          })
        }
        onOpenResourceGuide={(resourceType, shard) =>
          queueHistoryAction({
            kind: 'resourceGuide',
            resourceType,
            shard: resolveMarketDetailShard(shard, activeShard),
          })
        }
      />

      <PlayerProfileSheet
        visible={isMarketFocused && playerProfileOpen}
        profile={playerProfile}
        loading={playerProfileLoading}
        error={playerProfileError}
        serverUrl={serverUrl}
        token={token}
        currentUserId={userId}
        mode={mode}
        onClose={closePlayerProfile}
        onMessagePlayer={handleMessagePlayer}
      />
    </SafeAreaView>
  );
}

const MoneyHistoryRow = React.memo(function MoneyHistoryRow({
  item,
  isFirst,
  isLast,
  currentUserId,
  serverUrl,
  token,
  mode,
  profileId,
  onPress,
}: {
  item: MoneyHistoryEntry;
  isFirst: boolean;
  isLast: boolean;
  currentUserId: string | null;
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  profileId: string | null;
  onPress: (item: MoneyHistoryEntry) => void;
}) {
  const {palette, isDark} = useTheme();
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const sellTint = isDark ? palette.warning : '#C2610C';
  const isIn = item.direction === 'in';
  const isOut = item.direction === 'out';
  const deltaColor = isIn ? palette.success : isOut ? palette.danger : palette.textSecondary;
  const isRefund = item.feeKind === 'refund';
  const isFee = item.type === 'market.fee' || (item.feeKind !== null && !isRefund);
  const resourceInfo = item.resourceType ? getMarketResourceInfo(item.resourceType, locale) : null;
  const showCodeInline = Boolean(
    item.resourceType &&
      resourceInfo &&
      shouldShowMarketCodeInline(resourceInfo.shortName, item.resourceType),
  );

  const counterparty = resolveMoneyHistoryCounterparty(item, currentUserId);
  const counterpartyPlayerId = counterparty.kind === 'player' ? counterparty.userId : null;
  const resolvedCounterparty = useResolvedUserDirectoryEntry({
    serverUrl,
    token,
    mode,
    profileId,
    userId: counterpartyPlayerId,
    fetchOnDemand: false,
  });

  let typeTag: {label: string; color: string; bg: string} | null = null;
  if (isRefund) {
    typeTag = {
      label: t('screens.market.historyTags.refund'),
      color: palette.success,
      bg: palette.successSoft,
    };
  } else if (item.type === 'market.sell') {
    typeTag = {
      label: t('screens.market.historyTags.sell'),
      color: palette.success,
      bg: palette.successSoft,
    };
  } else if (item.type === 'market.buy') {
    typeTag = {
      label: t('screens.market.historyTags.buy'),
      color: palette.danger,
      bg: palette.dangerSoft,
    };
  } else if (isFee) {
    typeTag = {
      label: t('screens.market.historyTags.fee'),
      color: sellTint,
      bg: palette.warningSoft,
    };
  } else if (item.type === 'market' && item.resourceType) {
    typeTag = {
      label: t('screens.market.historyTags.trade'),
      color: deltaColor,
      bg: isIn ? palette.successSoft : isOut ? palette.dangerSoft : palette.bgMuted,
    };
  }

  let primaryTitle: string;
  if (resourceInfo) {
    const amountSuffix =
      item.amount !== null ? ` × ${formatNumber(item.amount, 'full', locale)}` : '';
    primaryTitle = `${resourceInfo.shortName}${amountSuffix}`;
  } else if (item.feeKind === 'refund') {
    primaryTitle = t('market.moneyFeeActions.refund');
  } else if (item.feeKind === 'extend') {
    primaryTitle =
      item.amount !== null
        ? t('market.moneyFeeActions.extendWithAmount', {
            amount: formatNumber(item.amount, 'full', locale),
          })
        : t('market.moneyFeeActions.extend');
  } else if (item.feeKind === 'change_price') {
    primaryTitle = t('market.moneyFeeActions.change_price');
  } else if (item.feeKind === 'create') {
    primaryTitle = t('market.moneyFeeActions.create');
  } else {
    typeTag = null;
    primaryTitle = getMoneyHistoryTypeLabel(item.type, locale);
  }

  const orderSideTagLabel =
    (isFee || isRefund) && item.orderSide ? t(`market.orderSides.${item.orderSide}`) : null;

  const neutralChipBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(60, 60, 67, 0.07)';
  const fallbackIconBg = isRefund
    ? palette.successSoft
    : isFee
      ? palette.warningSoft
      : isIn
        ? palette.successSoft
        : isOut
          ? palette.dangerSoft
          : palette.bgMuted;

  const route = [item.roomName, item.targetRoomName]
    .filter((room): room is string => Boolean(room))
    .join(' → ');
  const shortOrderId = formatMoneyHistoryShortId(item.orderId);
  const shortCounterpartyId = formatMoneyHistoryShortId(counterpartyPlayerId);

  let priceLabel: string | null = null;
  if (item.feeKind === 'change_price' && item.oldPrice !== null && item.price !== null) {
    priceLabel = `@ ${formatCreditPrice(item.oldPrice, locale, compactNumberStylePreference)} → ${formatCreditPrice(item.price, locale, compactNumberStylePreference)}`;
  } else if (item.price !== null) {
    priceLabel = `@ ${formatCreditPrice(item.price, locale, compactNumberStylePreference)} Cr`;
  }

  const hasLeftMeta =
    counterparty.kind === 'player' ||
    counterparty.kind === 'npc' ||
    Boolean(route) ||
    Boolean(shortOrderId);
  const hasMetaRow = hasLeftMeta || Boolean(priceLabel);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('screens.market.historyItemA11y', {
        title: primaryTitle,
        delta: item.formattedChange,
      })}
      onPress={() => onPress(item)}
      style={({pressed}) => [
        styles.historyRow,
        {backgroundColor: pressed ? palette.bgPressed : palette.bgCard},
        isFirst && styles.rowFirst,
        isLast && styles.rowLast,
      ]}>
      <View style={styles.historyRowInner}>
        <View style={styles.historyIconCol}>
          {item.resourceType ? (
            <ResourceIcon resourceType={item.resourceType} size={32} />
          ) : (
            <View style={[styles.historyFallbackIcon, {backgroundColor: fallbackIconBg}]}>
              {isRefund ? (
                <AppIcon
                  sf="arrow.uturn.backward"
                  size={14}
                  weight="bold"
                  color={palette.success}
                  fallback={<RotateCcw size={14} strokeWidth={2.4} color={palette.success} />}
                />
              ) : isFee ? (
                <AppIcon
                  sf="percent"
                  size={14}
                  weight="bold"
                  color={sellTint}
                  fallback={<Percent size={14} strokeWidth={2.4} color={sellTint} />}
                />
              ) : isIn ? (
                <AppIcon
                  sf="plus"
                  size={14}
                  weight="bold"
                  color={palette.success}
                  fallback={<Plus size={15} strokeWidth={2.6} color={palette.success} />}
                />
              ) : isOut ? (
                <AppIcon
                  sf="minus"
                  size={14}
                  weight="bold"
                  color={palette.danger}
                  fallback={<Minus size={15} strokeWidth={2.6} color={palette.danger} />}
                />
              ) : (
                <View style={[styles.neutralDotInner, {backgroundColor: palette.textMuted}]} />
              )}
            </View>
          )}
        </View>

        <View style={styles.historyContentCol}>
          <View style={styles.historyTopRow}>
            <View style={styles.historyBadgesWrap}>
              {typeTag ? (
                <View style={[styles.sideTag, {backgroundColor: typeTag.bg}]}>
                  <Text style={[styles.sideTagText, {color: typeTag.color}]} numberOfLines={1}>
                    {typeTag.label}
                  </Text>
                </View>
              ) : null}
              {orderSideTagLabel ? (
                <View style={[styles.sideTag, {backgroundColor: neutralChipBg}]}>
                  <Text
                    style={[styles.sideTagText, {color: palette.textSecondary}]}
                    numberOfLines={1}>
                    {orderSideTagLabel}
                  </Text>
                </View>
              ) : null}
              {item.shard ? (
                <View style={[styles.shardMicroTag, {backgroundColor: neutralChipBg}]}>
                  <Text
                    style={[styles.shardMicroTagText, {color: palette.textSecondary}]}
                    numberOfLines={1}>
                    {item.shard}
                  </Text>
                </View>
              ) : null}
            </View>

            <Text style={[styles.historyDelta, {color: deltaColor}]} numberOfLines={1}>
              {item.formattedChange}
            </Text>
          </View>

          <Text
            style={[styles.historyMainTitle, {color: palette.textPrimary}]}
            numberOfLines={2}>
            {primaryTitle}
            {showCodeInline && item.resourceType ? (
              <Text style={[styles.historyMainCode, {color: palette.textMuted}]}>
                {`  ${item.resourceType}`}
              </Text>
            ) : null}
          </Text>

          {hasMetaRow ? (
            <View style={styles.historyMetaRow}>
              <View style={styles.historyMetaLeft}>
                {counterparty.kind === 'player' ? (
                  resolvedCounterparty?.username ? (
                    <>
                      <PlayerBadge
                        username={resolvedCounterparty.username}
                        badge={resolvedCounterparty.badge}
                        serverUrl={serverUrl}
                        token={token}
                        mode={mode}
                        size={18}
                      />
                      <Text
                        style={[styles.historyPartyName, {color: palette.textSecondary}]}
                        numberOfLines={1}>
                        {resolvedCounterparty.username}
                      </Text>
                    </>
                  ) : (
                    <>
                      <View
                        style={[
                          styles.historyAvatarPlaceholder,
                          {
                            backgroundColor: isDark
                              ? 'rgba(255, 255, 255, 0.08)'
                              : 'rgba(60, 60, 67, 0.08)',
                            borderColor: isDark
                              ? 'rgba(255, 255, 255, 0.14)'
                              : 'rgba(60, 60, 67, 0.12)',
                          },
                        ]}>
                        <AppIcon
                          sf="person.fill"
                          size={9}
                          color={palette.textMuted}
                          fallback={<User size={10} color={palette.textMuted} />}
                        />
                      </View>
                      {shortCounterpartyId ? (
                        <Text
                          style={[styles.historyMetaMono, {color: palette.textMuted}]}
                          numberOfLines={1}>
                          {shortCounterpartyId}
                        </Text>
                      ) : null}
                    </>
                  )
                ) : counterparty.kind === 'npc' ? (
                  <View style={[styles.sideTag, {backgroundColor: neutralChipBg}]}>
                    <Text
                      style={[styles.sideTagText, {color: palette.textSecondary}]}
                      numberOfLines={1}>
                      {t('market.npc')}
                    </Text>
                  </View>
                ) : route ? (
                  <>
                    <AppIcon
                      sf="mappin"
                      size={11}
                      color={palette.textMuted}
                      fallback={<MapPin size={12} color={palette.textMuted} />}
                    />
                    <Text
                      style={[styles.historyMetaMono, {color: palette.textSecondary}]}
                      numberOfLines={1}>
                      {route}
                    </Text>
                  </>
                ) : shortOrderId ? (
                  <Text
                    style={[styles.historyMetaMono, {color: palette.textMuted}]}
                    numberOfLines={1}>
                    {shortOrderId}
                  </Text>
                ) : null}
              </View>

              {priceLabel ? (
                <Text
                  style={[styles.historyUnitPrice, {color: palette.textSecondary}]}
                  numberOfLines={1}>
                  {priceLabel}
                </Text>
              ) : null}
            </View>
          ) : null}

          <View style={styles.historyBottomRow}>
            <Text style={[styles.historyTime, {color: palette.textMuted}]} numberOfLines={1}>
              {formatHistoryDateTime(item.date)}
            </Text>
            <Text style={[styles.historyBalance, {color: palette.textMuted}]} numberOfLines={1}>
              {t('screens.market.balanceLabel', {balance: item.formattedBalance})}
            </Text>
          </View>
        </View>

        <View style={styles.historyChevronCol}>
          <AppIcon
            sf="chevron.right"
            size={11}
            weight="semibold"
            color={palette.textMuted}
            fallback={<ChevronRight size={14} color={palette.textMuted} />}
          />
        </View>
      </View>
      {!isLast ? (
        <View style={[styles.historyRowSeparator, {backgroundColor: palette.separator}]} />
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  fixedChrome: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 4,
    paddingBottom: 10,
    gap: 10,
  },
  headerBlock: {
    gap: 2,
  },
  topHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  headerTitleGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  rateLimitPill: {
    alignSelf: 'flex-start',
  },
  largeTitle: {
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.5,
    lineHeight: 36,
    flexShrink: 1,
  },
  shardTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 30,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderCurve: 'continuous',
  },
  shardBadgeStatic: {
    minHeight: 28,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderCurve: 'continuous',
    justifyContent: 'center',
  },
  shardTriggerText: {
    fontSize: 12.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  shardAllText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  balanceSubRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  balanceSubLabel: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  balanceSubValue: {
    fontSize: 13.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  balanceSubUnit: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  accountStripContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
  },
  accountStripItemWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  accountStripDivider: {
    width: StyleSheet.hairlineWidth,
    height: 14,
    marginHorizontal: 10,
  },
  accountStripItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  accountStripName: {
    fontSize: 12,
    fontWeight: '500',
  },
  accountStripQty: {
    fontSize: 12.5,
    fontWeight: '600',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  filterBlock: {
    gap: 6,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 10,
    borderCurve: 'continuous',
    paddingHorizontal: 10,
    minHeight: 36,
  },
  searchInput: {
    flex: 1,
    fontSize: 14.5,
    paddingVertical: 6,
  },
  categoryBarScroll: {
    flexGrow: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  categoryBarContent: {
    flexDirection: 'row',
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'space-between',
    gap: 6,
  },
  categoryTab: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingTop: 6,
    gap: 5,
  },
  categoryTabText: {
    fontSize: 13,
  },
  categoryTabTextActive: {
    fontWeight: '600',
  },
  categoryTabTextIdle: {
    fontWeight: '500',
  },
  categoryIndicator: {
    width: 24,
    height: 2.5,
    borderRadius: 1.5,
  },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 2,
    paddingBottom: Platform.OS === 'ios' ? 112 : 24,
  },
  scrollTabContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 2,
    gap: SPACING.md,
    paddingBottom: Platform.OS === 'ios' ? 112 : 24,
  },
  errorCard: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    marginBottom: SPACING.sm,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
  emptyCard: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    padding: SPACING.xl,
    alignItems: 'center',
    gap: SPACING.sm,
  },
  resetFilterBtn: {
    marginTop: 4,
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetFilterBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  emptyTitle: {
    ...TYPOGRAPHY.headline,
  },
  emptyDesc: {
    ...TYPOGRAPHY.footnote,
    textAlign: 'center',
    lineHeight: 19,
  },
  indexRow: {
    overflow: 'hidden',
  },
  rowFirst: {
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
  },
  rowLast: {
    borderBottomLeftRadius: RADIUS.lg,
    borderBottomRightRadius: RADIUS.lg,
  },
  indexRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 62,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 10,
  },
  indexIconBtn: {
    flexShrink: 0,
  },
  indexMetaCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  indexTitleLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    minWidth: 0,
    overflow: 'hidden',
  },
  indexName: {
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  indexCodeInline: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    flexShrink: 3,
    minWidth: 0,
  },
  indexSub: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  indexPriceCol: {
    alignItems: 'flex-end',
    gap: 3,
  },
  pricePill: {
    minWidth: 74,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
    borderCurve: 'continuous',
    alignItems: 'flex-end',
  },
  indexPrice: {
    fontSize: 14.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  indexPriceHint: {
    fontSize: 11,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  indexRowSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 62,
  },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    padding: 4,
    gap: 4,
  },
  summaryCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 8,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
    gap: 2,
  },
  summaryLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  summaryValue: {
    fontSize: 18,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  summaryTotalMuted: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  summaryIndicator: {
    width: 18,
    height: 2,
    borderRadius: 1,
    marginTop: 3,
  },
  myOrderRow: {},
  myOrderContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 11,
  },
  myOrderPaused: {
    opacity: 0.72,
  },
  myOrderMain: {
    flex: 1,
    gap: 5,
    minWidth: 0,
  },
  myOrderTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  myOrderTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  sideTag: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    borderCurve: 'continuous',
    flexShrink: 0,
  },
  sideTagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  myOrderName: {
    fontSize: 14.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  myOrderCode: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    flexShrink: 2,
    minWidth: 0,
  },
  myOrderPrice: {
    fontSize: 14.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  myOrderPriceUnit: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  myOrderSecondRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  myOrderMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    flex: 1,
  },
  myOrderSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 59,
  },
  historyRow: {
    overflow: 'hidden',
  },
  historyRowInner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 11,
    gap: 10,
  },
  historyIconCol: {
    width: 32,
    alignItems: 'center',
    paddingTop: 1,
    flexShrink: 0,
  },
  historyFallbackIcon: {
    width: 32,
    height: 32,
    borderRadius: 9,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  neutralDotInner: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  historyContentCol: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  historyTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  historyBadgesWrap: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
  },
  shardMicroTag: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
    borderCurve: 'continuous',
    flexShrink: 0,
  },
  shardMicroTagText: {
    fontSize: 10.5,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  historyMainTitle: {
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  historyMainCode: {
    fontSize: 11.5,
    fontWeight: '500',
    fontFamily: MONO_FONT,
  },
  historyDelta: {
    fontSize: 14.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  historyMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 18,
  },
  historyMetaLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  historyAvatarPlaceholder: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  historyPartyName: {
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 1,
    minWidth: 0,
  },
  historyMetaMono: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
    minWidth: 0,
  },
  historyUnitPrice: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  historyBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 1,
  },
  historyTime: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  historyBalance: {
    flex: 1,
    minWidth: 0,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  historyChevronCol: {
    alignSelf: 'center',
    flexShrink: 0,
    paddingLeft: 2,
  },
  historyRowSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 54,
  },
  footerWrap: {
    paddingTop: SPACING.md,
    alignItems: 'center',
  },
  loadMoreBtn: {
    width: '100%',
    minHeight: 44,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreText: {
    fontSize: 14,
    fontWeight: '600',
  },
  endHint: {
    fontSize: 12,
    paddingVertical: SPACING.sm,
  },
  popoverBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.22)',
  },
  popoverSafeArea: {
    flex: 1,
    alignItems: 'flex-start',
    paddingTop: 50,
    paddingLeft: SPACING.lg,
  },
  shardPopover: {
    minWidth: 186,
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 16,
    shadowOffset: {width: 0, height: 8},
    elevation: 10,
  },
  popoverTitle: {
    fontSize: 11.5,
    fontWeight: '600',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 6,
  },
  popoverDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 14,
  },
  popoverItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12,
  },
  popoverItemLeft: {
    gap: 1,
  },
  popoverItemText: {
    fontSize: 14,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  popoverItemSub: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
});
