import {FlashList} from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import {usePathname} from 'expo-router';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Minus,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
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
import {
  MARKET_CATEGORY_OPTIONS,
  formatCompactCredits,
  formatCreditPrice,
  getMarketResourceInfo,
  getResourceVisualBadge,
  isSeasonShard,
  type MarketOrderEntry,
  type MarketResourceIndexItem,
  type MoneyHistoryEntry,
} from '@core/market';
import {AppIcon} from '@/components/AppIcon';
import {GroupedSection} from '@/components/GroupedSection';
import {MarketOrderBookModal} from '@/components/MarketOrderBookModal';
import {ProgressBar} from '@/components/ProgressBar';
import {SegmentedControl, type SegmentOption} from '@/components/SegmentedControl';
import {useAuthStore} from '@/stores/useAuthStore';
import {useMarketStore, type MarketTabKey} from '@/stores/useMarketStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

const MARKET_TABS: ReadonlyArray<SegmentOption<MarketTabKey>> = [
  {value: 'all', label: '全服行情'},
  {value: 'my', label: '我的挂单'},
  {value: 'history', label: '资金流水'},
];

const CATEGORY_LABEL_MAP: Record<string, string> = {
  base: '基础资源',
  compound: '强化化合物',
  commodity: '商品/压缩',
  account: '账号物品',
};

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

function getBadgeFontSize(symbol: string, compact = false): number {
  if (compact) {
    if (symbol.length <= 2) return 12;
    if (symbol.length === 3) return 10.5;
    if (symbol.length === 4) return 9.5;
    return 8.5;
  }
  if (symbol.length <= 2) return 14;
  if (symbol.length === 3) return 11.5;
  if (symbol.length === 4) return 10;
  return 9;
}

export default function MarketScreen() {
  const {palette, appearance, isDark} = useTheme();
  const pathname = usePathname();
  const isMarketFocused = pathname === '/market';
  const [shardPickerVisible, setShardPickerVisible] = useState(false);

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const overview = useOverviewStore(s => s.overview);

  const activeTab = useMarketStore(s => s.activeTab);
  const selectedShard = useMarketStore(s => s.selectedShard);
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
  const myOrderGroups = useMarketStore(s => s.myOrderGroups);
  const myOrdersLoading = useMarketStore(s => s.myOrdersLoading);
  const myOrdersError = useMarketStore(s => s.myOrdersError);
  const moneyHistory = useMarketStore(s => s.moneyHistory);
  const moneyHistoryHasMore = useMarketStore(s => s.moneyHistoryHasMore);
  const moneyHistoryLoading = useMarketStore(s => s.moneyHistoryLoading);
  const moneyHistoryLoadingMore = useMarketStore(s => s.moneyHistoryLoadingMore);
  const moneyHistoryError = useMarketStore(s => s.moneyHistoryError);

  const setActiveTab = useMarketStore(s => s.setActiveTab);
  const setSelectedShard = useMarketStore(s => s.setSelectedShard);
  const setSearchQuery = useMarketStore(s => s.setSearchQuery);
  const setSelectedCategory = useMarketStore(s => s.setSelectedCategory);
  const fetchMarketIndex = useMarketStore(s => s.fetchMarketIndex);
  const openResourceDetail = useMarketStore(s => s.openResourceDetail);
  const refreshResourceDetail = useMarketStore(s => s.refreshResourceDetail);
  const closeResourceDetail = useMarketStore(s => s.closeResourceDetail);
  const fetchMyOrders = useMarketStore(s => s.fetchMyOrders);
  const fetchMoneyHistory = useMarketStore(s => s.fetchMoneyHistory);

  const availableShards = useMemo(() => {
    const list = overview?.shards?.length ? overview.shards : [defaultShard || 'shard0'];
    return [...new Set(list)];
  }, [defaultShard, overview?.shards]);

  const activeShard = availableShards.includes(selectedShard)
    ? selectedShard
    : availableShards[0] ?? 'shard0';

  const hasMultipleShards = availableShards.length > 1;

  const clientParams = useMemo(
    () => ({serverUrl, token, mode, defaultShard: activeShard}),
    [activeShard, mode, serverUrl, token],
  );

  useEffect(() => {
    if (mode === 'unauthenticated') return;
    if (activeTab === 'all') {
      void fetchMarketIndex(clientParams, activeShard);
    } else if (activeTab === 'my') {
      void fetchMyOrders(clientParams);
    } else {
      void fetchMoneyHistory(clientParams);
    }
  }, [activeShard, activeTab, clientParams, fetchMarketIndex, fetchMoneyHistory, fetchMyOrders, mode]);

  const handleSelectShard = useCallback(
    (shard: string) => {
      setShardPickerVisible(false);
      if (shard === activeShard) return;
      void Haptics.selectionAsync();
      setSelectedShard(shard);
    },
    [activeShard, setSelectedShard],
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
  }, [activeShard, activeTab, clientParams, fetchMarketIndex, fetchMoneyHistory, fetchMyOrders, mode]);

  const rawIndexItems = useMemo(
    () => indexByShard[activeShard] ?? [],
    [activeShard, indexByShard],
  );

  const hasAccountItems = useMemo(
    () => rawIndexItems.some(item => item.category === 'account'),
    [rawIndexItems],
  );

  const visibleCategoryOptions = useMemo(
    () =>
      isSeasonShard(activeShard) && !hasAccountItems
        ? MARKET_CATEGORY_OPTIONS.filter(cat => cat.value !== 'account')
        : MARKET_CATEGORY_OPTIONS,
    [activeShard, hasAccountItems],
  );

  useEffect(() => {
    if (selectedCategory === 'account' && isSeasonShard(activeShard) && !hasAccountItems) {
      setSelectedCategory('all');
    }
  }, [activeShard, hasAccountItems, selectedCategory, setSelectedCategory]);

  const filteredIndexItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rawIndexItems.filter(item => {
      if (selectedCategory !== 'all' && item.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        item.code.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.shortName.toLowerCase().includes(q)
      );
    });
  }, [rawIndexItems, searchQuery, selectedCategory]);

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

  const activeDetailKey = selectedResource
    ? `${selectedResource.shard}:${selectedResource.resourceType}`
    : '';
  const activeOrderBook = activeDetailKey ? orderBookByKey[activeDetailKey] ?? null : null;
  const activeHistory = activeDetailKey ? statsByKey[activeDetailKey] ?? null : null;

  const isCurrentTabLoading =
    (activeTab === 'all' && indexLoading) ||
    (activeTab === 'my' && myOrdersLoading) ||
    (activeTab === 'history' && moneyHistoryLoading);

  const neutralPricePillBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(60, 60, 67, 0.06)';
  const creditsAmount = overview?.account.money ?? 0;

  const renderIndexItem = ({item, index}: {item: MarketResourceIndexItem; index: number}) => {
    const isFirst = index === 0;
    const isLast = index === filteredIndexItems.length - 1;
    const badge = getResourceVisualBadge(item.code, appearance);
    const cachedHistory = statsByKey[`${activeShard}:${item.code}`];
    const cachedPrice = cachedHistory?.latestPrice ?? null;
    const displayPrice = cachedPrice ?? item.avgPrice;
    const periodDelta = cachedHistory?.periodChangePercent ?? null;

    const showCodeInline = item.shortName.toLowerCase() !== item.code.toLowerCase();
    const categoryLabel = CATEGORY_LABEL_MAP[item.category] ?? item.category;

    let subtitleText: string;
    let accessibilityLabel: string;
    if (item.indexSource === 'mmo') {
      const volumeText = formatNumber(item.volume14d ?? item.orderCount);
      subtitleText = `${categoryLabel} · 14日量 ${volumeText}`;
      accessibilityLabel = `${item.name}，14日成交量 ${volumeText}${
        displayPrice !== null ? `，均价 ${formatCreditPrice(displayPrice)} Credits` : ''
      }`;
    } else if (item.indexSource === 'pserver') {
      const splitLabel =
        item.buyingCount !== null && item.sellingCount !== null
          ? `（买 ${item.buyingCount} / 卖 ${item.sellingCount}）`
          : '';
      subtitleText = `${categoryLabel} · ${item.orderCount} 笔挂单${splitLabel}`;
      accessibilityLabel = `${item.name}，${item.orderCount} 笔挂单${
        item.buyingCount !== null && item.sellingCount !== null
          ? `，买单 ${item.buyingCount}，卖单 ${item.sellingCount}`
          : ''
      }`;
    } else if (item.indexSource === 'count') {
      subtitleText = `${categoryLabel} · ${item.orderCount} 笔挂单`;
      accessibilityLabel = `${item.name}，${item.orderCount} 笔挂单`;
    } else {
      subtitleText = `${categoryLabel} · 暂无近期成交`;
      accessibilityLabel = `${item.name}，暂无近期成交，点击查看实时盘口`;
    }

    const isOrderCountSource = item.indexSource === 'pserver' || item.indexSource === 'count';
    const pillText =
      displayPrice !== null
        ? formatCreditPrice(displayPrice)
        : isOrderCountSource
          ? `${item.orderCount} 单`
          : '查盘口';

    const priceHintText =
      periodDelta !== null
        ? `${periodDelta > 0 ? '+' : ''}${periodDelta.toFixed(1)}% · 14日`
        : cachedPrice !== null
          ? '最新均价'
          : item.indexSource === 'mmo' && item.avgPrice !== null
            ? '14日均价'
            : isOrderCountSource
              ? '点看盘口'
              : '实时盘口';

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
          <View style={[styles.elementTile, {backgroundColor: badge.softBg}]}>
            <Text
              style={[
                styles.elementTileText,
                {
                  color: badge.tint,
                  fontSize: getBadgeFontSize(badge.symbol),
                },
              ]}
              numberOfLines={1}>
              {badge.symbol}
            </Text>
          </View>

          <View style={styles.indexMetaCol}>
            <View style={styles.indexTitleLine}>
              <Text style={[styles.indexName, {color: palette.textPrimary}]} numberOfLines={1}>
                {item.shortName}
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
    const info = getMarketResourceInfo(order.resourceType);
    const badge = getResourceVisualBadge(order.resourceType, appearance);
    const total = Math.max(1, order.totalAmount || order.remainingAmount || 1);
    const remain = Math.max(0, order.remainingAmount);
    const remainPct = Math.min(100, (remain / total) * 100);
    const isBuy = order.type === 'buy';
    const sideColor = isBuy ? palette.success : palette.warning;
    const sideSoftBg = isBuy ? palette.successSoft : palette.warningSoft;

    return (
      <Pressable
        key={order.id}
        accessibilityRole="button"
        onPress={() => {
          void Haptics.selectionAsync();
          void openResourceDetail(clientParams, order.resourceType, order.shard);
        }}
        style={({pressed}) => [
          styles.myOrderRow,
          pressed && {backgroundColor: palette.bgPressed},
        ]}>
        <View style={styles.myOrderContent}>
          <View
            style={[
              styles.myOrderSideBar,
              {backgroundColor: sideColor, opacity: order.active ? 1 : 0.38},
            ]}
          />

          <View style={[styles.elementTileCompact, {backgroundColor: badge.softBg}]}>
            <Text
              style={[
                styles.elementTileText,
                {
                  color: badge.tint,
                  fontSize: getBadgeFontSize(badge.symbol, true),
                },
              ]}
              numberOfLines={1}>
              {badge.symbol}
            </Text>
          </View>

          <View style={styles.myOrderMain}>
            <View style={styles.myOrderTop}>
              <View style={styles.myOrderTitleWrap}>
                <View style={[styles.sideTag, {backgroundColor: sideSoftBg}]}>
                  <Text style={[styles.sideTagText, {color: sideColor}]}>
                    {isBuy ? '买单' : '卖单'}
                  </Text>
                </View>
                <Text style={[styles.myOrderName, {color: palette.textPrimary}]} numberOfLines={1}>
                  {info.shortName}
                </Text>
                {info.shortName.toLowerCase() !== info.code.toLowerCase() ? (
                  <Text style={[styles.myOrderCode, {color: palette.textMuted}]} numberOfLines={1}>
                    {info.code}
                  </Text>
                ) : null}
              </View>

              <Text style={[styles.myOrderPrice, {color: palette.textPrimary}]} numberOfLines={1}>
                {formatCreditPrice(order.price)}
                <Text style={[styles.myOrderPriceUnit, {color: palette.textMuted}]}> Cr</Text>
              </Text>
            </View>

            <ProgressBar percent={remainPct} color={sideColor} height={3.5} />

            <View style={styles.myOrderBottom}>
              <Text style={[styles.myOrderMeta, {color: palette.textSecondary}]} numberOfLines={1}>
                {order.roomName ? `房间 ${order.roomName}` : '全局账号物品'}
                {!order.active ? ' · 已暂停' : ''}
              </Text>
              <Text style={[styles.myOrderQty, {color: palette.textSecondary}]} numberOfLines={1}>
                {formatNumber(remain, 'full')} / {formatNumber(total, 'full')}
              </Text>
            </View>
          </View>
        </View>

        {!isLast ? (
          <View style={[styles.myOrderSeparator, {backgroundColor: palette.separator}]} />
        ) : null}
      </Pressable>
    );
  };

  const renderMoneyHistoryItem = ({item, index}: {item: MoneyHistoryEntry; index: number}) => {
    const isFirst = index === 0;
    const isLast = index === moneyHistory.length - 1;
    const isIn = item.direction === 'in';
    const isOut = item.direction === 'out';
    const deltaColor = isIn ? palette.success : isOut ? palette.danger : palette.textSecondary;
    const dotBg = isIn ? palette.successSoft : isOut ? palette.dangerSoft : palette.bgMuted;

    return (
      <View
        style={[
          styles.historyRow,
          {backgroundColor: palette.bgCard},
          isFirst && styles.rowFirst,
          isLast && styles.rowLast,
        ]}>
        <View style={styles.historyRowInner}>
          <View style={[styles.historyDot, {backgroundColor: dotBg}]}>
            {isIn ? (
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

          <View style={styles.historyLeft}>
            <Text style={[styles.historyType, {color: palette.textPrimary}]} numberOfLines={1}>
              {item.typeLabel}
            </Text>
            {item.detail ? (
              <Text style={[styles.historySub, {color: palette.textSecondary}]} numberOfLines={1}>
                {item.detail}
              </Text>
            ) : null}
            <Text style={[styles.historyTime, {color: palette.textMuted}]} numberOfLines={1}>
              {formatHistoryDateTime(item.date)}
              {item.tick !== null ? ` · t:${item.tick}` : ''}
            </Text>
          </View>

          <View style={styles.historyRight}>
            <Text style={[styles.historyDelta, {color: deltaColor}]} numberOfLines={1}>
              {item.formattedChange}
            </Text>
            <Text style={[styles.historyBalance, {color: palette.textMuted}]} numberOfLines={1}>
              余 {item.formattedBalance}
            </Text>
          </View>
        </View>
        {!isLast ? (
          <View style={[styles.historyRowSeparator, {backgroundColor: palette.separator}]} />
        ) : null}
      </View>
    );
  };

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
        <View style={styles.topHeaderBar}>
          <Text style={[styles.largeTitle, {color: palette.textPrimary}]}>市场</Text>

          <View style={styles.headerActions}>
            <View
              accessible
              accessibilityLabel={`可用 Credits ${formatNumber(creditsAmount, 'full')}`}
              style={[styles.creditsChip, {backgroundColor: palette.bgCard}]}>
              <Text style={[styles.creditsChipValue, {color: palette.textPrimary}]} numberOfLines={1}>
                {formatCompactCredits(creditsAmount)}
              </Text>
              <Text style={[styles.creditsChipUnit, {color: palette.textMuted}]}>Cr</Text>
            </View>

            {hasMultipleShards ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`切换 Shard，当前 ${activeShard}`}
                accessibilityState={{expanded: shardPickerVisible}}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setShardPickerVisible(true);
                }}
                hitSlop={4}
                style={({pressed}) => [
                  styles.shardCapsule,
                  {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
                ]}>
                <Text style={[styles.shardCapsuleText, {color: palette.accent}]}>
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
            ) : (
              <View
                accessible
                accessibilityRole="text"
                accessibilityLabel={`当前 ${activeShard}`}
                style={[styles.shardCapsule, {backgroundColor: palette.bgMuted}]}>
                <Text style={[styles.shardCapsuleText, {color: palette.textSecondary}]}>
                  {activeShard}
                </Text>
              </View>
            )}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="刷新市场"
              onPress={handleRefreshCurrent}
              hitSlop={6}
              style={({pressed}) => [
                styles.refreshBtn,
                {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
              ]}>
              {isCurrentTabLoading ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : (
                <AppIcon
                  sf="arrow.clockwise"
                  size={15}
                  weight="semibold"
                  color={palette.accent}
                  fallback={<RefreshCw size={15} color={palette.accent} />}
                />
              )}
            </Pressable>
          </View>
        </View>

        <SegmentedControl
          options={MARKET_TABS}
          value={activeTab}
          onChange={setActiveTab}
          size="compact"
        />

        {activeTab === 'all' ? (
          <View style={styles.filterBlock}>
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
                placeholder="搜索资源代码或名称（如 energy / XLH2O）"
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
                  accessibilityLabel="清空搜索"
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

            <View style={[styles.categoryBar, {borderBottomColor: palette.separator}]}>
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
            </View>
          </View>
        ) : null}
      </View>

      {activeTab === 'all' ? (
        <FlashList
          data={filteredIndexItems}
          extraData={`${activeShard}:${selectedCategory}:${searchQuery}:${appearance}:${Object.keys(statsByKey).length}`}
          keyExtractor={item => `${activeShard}:${item.code}`}
          renderItem={renderIndexItem}
          ListHeaderComponent={indexErrorHeader}
          ListEmptyComponent={
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              {indexLoading ? <ActivityIndicator size="small" color={palette.accent} /> : null}
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
                {indexLoading ? '正在同步全服行情…' : '暂无符合条件的市场资源'}
              </Text>
              <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
                {indexLoading
                  ? `正在请求 ${activeShard} 市场索引`
                  : '尝试清空搜索词或切换其他分类与 Shard'}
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
            <View style={styles.summaryCell}>
              <Text style={[styles.summaryLabel, {color: palette.textMuted}]}>活跃挂单</Text>
              <Text style={[styles.summaryValue, {color: palette.textPrimary}]}>
                {myOrdersSummary.active}
                {myOrdersSummary.total > myOrdersSummary.active ? (
                  <Text style={[styles.summaryTotalMuted, {color: palette.textMuted}]}>
                    /{myOrdersSummary.total}
                  </Text>
                ) : null}
              </Text>
            </View>
            <View style={[styles.summaryDivider, {backgroundColor: palette.separator}]} />
            <View style={styles.summaryCell}>
              <Text style={[styles.summaryLabel, {color: palette.textMuted}]}>买单</Text>
              <Text style={[styles.summaryValue, {color: palette.success}]}>
                {myOrdersSummary.buy}
              </Text>
            </View>
            <View style={[styles.summaryDivider, {backgroundColor: palette.separator}]} />
            <View style={styles.summaryCell}>
              <Text style={[styles.summaryLabel, {color: palette.textMuted}]}>卖单</Text>
              <Text style={[styles.summaryValue, {color: palette.warning}]}>
                {myOrdersSummary.sell}
              </Text>
            </View>
          </View>

          {myOrdersLoading && myOrderGroups.length === 0 ? (
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>正在加载我的挂单…</Text>
            </View>
          ) : myOrderGroups.length === 0 ? (
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>当前暂无市场挂单</Text>
              <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
                游戏内通过 Game.market.createOrder 创建的挂单会按 Shard 分组展示在此处。
              </Text>
            </View>
          ) : (
            myOrderGroups.map(group => (
              <GroupedSection
                key={group.shard}
                title={group.shard}
                rightTitle={`${group.orders.length} 笔挂单`}>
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
          extraData={appearance}
          keyExtractor={item => item.id}
          renderItem={renderMoneyHistoryItem}
          ListHeaderComponent={historyErrorHeader}
          ListEmptyComponent={
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              {moneyHistoryLoading ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : null}
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
                {moneyHistoryLoading ? '正在加载资金流水…' : '暂无 Credits 资金流水'}
              </Text>
              <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
                {moneyHistoryLoading
                  ? '正在同步最近交易与手续费记录'
                  : '下拉刷新或等待新的市场结算'}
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
                        加载更多流水
                      </Text>
                    )}
                  </Pressable>
                ) : (
                  <Text style={[styles.endHint, {color: palette.textMuted}]}>已展示全部资金流水</Text>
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
              <Text style={[styles.popoverTitle, {color: palette.textMuted}]}>选择市场 Shard</Text>
              {availableShards.map((shard, idx) => {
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
                        {shardInfo?.users ? (
                          <Text style={[styles.popoverItemSub, {color: palette.textMuted}]}>
                            {shardInfo.users} 位玩家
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

      <MarketOrderBookModal
        visible={isMarketFocused && Boolean(selectedResource)}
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
          }
        }}
      />
    </SafeAreaView>
  );
}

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
  topHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  largeTitle: {
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.5,
    lineHeight: 36,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  creditsChip: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 3,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  creditsChipValue: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    fontFamily: MONO_FONT,
  },
  creditsChipUnit: {
    fontSize: 11,
    fontWeight: '600',
  },
  shardCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  shardCapsuleText: {
    fontSize: 12.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  refreshBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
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
  categoryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  categoryTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 5,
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
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.xl,
    alignItems: 'center',
    gap: SPACING.sm,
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
    gap: 12,
  },
  elementTile: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  elementTileCompact: {
    width: 34,
    height: 34,
    borderRadius: 9,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  elementTileText: {
    fontWeight: '800',
    fontFamily: MONO_FONT,
    letterSpacing: -0.2,
  },
  indexMetaCol: {
    flex: 1,
    gap: 2,
  },
  indexTitleLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  indexName: {
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  indexCodeInline: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    flexShrink: 0,
  },
  indexSub: {
    fontSize: 12,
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
    marginLeft: 64,
  },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  summaryCell: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
  },
  summaryLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  summaryValue: {
    fontSize: 19,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  summaryTotalMuted: {
    fontSize: 13,
    fontWeight: '500',
  },
  summaryDivider: {
    width: StyleSheet.hairlineWidth,
    height: 28,
  },
  myOrderRow: {
    paddingTop: 12,
  },
  myOrderContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 12,
    gap: 10,
  },
  myOrderSideBar: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 2,
  },
  myOrderMain: {
    flex: 1,
    gap: 7,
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
  },
  sideTag: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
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
  },
  myOrderPrice: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  myOrderPriceUnit: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  myOrderBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  myOrderMeta: {
    fontSize: 12,
    flexShrink: 1,
  },
  myOrderQty: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  myOrderSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 62,
  },
  historyRow: {
    overflow: 'hidden',
  },
  historyRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  historyDot: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  neutralDotInner: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  historyLeft: {
    flex: 1,
    gap: 2,
  },
  historyType: {
    fontSize: 15,
    fontWeight: '600',
  },
  historySub: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  historyTime: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  historyRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  historyDelta: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  historyBalance: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  historyRowSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 60,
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
    alignItems: 'flex-end',
    paddingTop: 50,
    paddingRight: SPACING.lg,
  },
  shardPopover: {
    minWidth: 186,
    borderRadius: 14,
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
