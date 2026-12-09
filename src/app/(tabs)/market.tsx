import {FlashList} from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import {usePathname} from 'expo-router';
import {ArrowUpDown, ChevronRight, RefreshCw, Search, X} from 'lucide-react-native';
import React, {useEffect, useMemo} from 'react';
import {
  ActivityIndicator,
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
  formatCreditPrice,
  getMarketResourceInfo,
  type MarketOrderEntry,
  type MarketResourceIndexItem,
  type MoneyHistoryEntry,
} from '@core/market';
import {getDemoMarketReferencePrice} from '@core/mock-data';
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

export default function MarketScreen() {
  const {palette} = useTheme();
  const pathname = usePathname();
  const isMarketFocused = pathname === '/market';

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

  const cycleShard = () => {
    if (availableShards.length <= 1) return;
    void Haptics.selectionAsync();
    const idx = availableShards.indexOf(activeShard);
    const next = availableShards[(idx + 1) % availableShards.length];
    setSelectedShard(next);
  };

  const handleRefreshCurrent = () => {
    if (mode === 'unauthenticated') return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (activeTab === 'all') {
      void fetchMarketIndex(clientParams, activeShard, true);
    } else if (activeTab === 'my') {
      void fetchMyOrders(clientParams, true);
    } else {
      void fetchMoneyHistory(clientParams, {loadMore: false});
    }
  };

  const rawIndexItems = useMemo(
    () => indexByShard[activeShard] ?? [],
    [activeShard, indexByShard],
  );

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

  const activeDetailKey = selectedResource
    ? `${selectedResource.shard}:${selectedResource.resourceType}`
    : '';
  const activeOrderBook = activeDetailKey ? orderBookByKey[activeDetailKey] ?? null : null;
  const activeHistory = activeDetailKey ? statsByKey[activeDetailKey] ?? null : null;

  const renderHeaderSection = () => (
    <View style={styles.topSection}>
      <View style={styles.largeHeader}>
        <View style={styles.headerTitleCol}>
          <Text style={[styles.largeTitle, {color: palette.textPrimary}]}>市场</Text>
          <Text style={[styles.creditsCaption, {color: palette.textSecondary}]}>
            可用 Credits：{formatNumber(overview?.account.money ?? 0, 'full')}
          </Text>
        </View>

        <View style={styles.headerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`切换 Shard，当前 ${activeShard}`}
            onPress={cycleShard}
            style={({pressed}) => [
              styles.shardCapsule,
              {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
            ]}>
            <Text style={[styles.shardCapsuleText, {color: palette.accent}]}>{activeShard}</Text>
            {availableShards.length > 1 ? (
              <AppIcon
                sf="arrow.up.arrow.down"
                size={11}
                weight="semibold"
                color={palette.accent}
                fallback={<ArrowUpDown size={12} color={palette.accent} />}
              />
            ) : null}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="刷新市场"
            onPress={handleRefreshCurrent}
            style={({pressed}) => [
              styles.refreshBtn,
              {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
            ]}>
            {(activeTab === 'all' && indexLoading) ||
            (activeTab === 'my' && myOrdersLoading) ||
            (activeTab === 'history' && moneyHistoryLoading) ? (
              <ActivityIndicator size="small" color={palette.accent} />
            ) : (
              <AppIcon
                sf="arrow.clockwise"
                size={16}
                weight="semibold"
                color={palette.accent}
                fallback={<RefreshCw size={16} color={palette.accent} />}
              />
            )}
          </Pressable>
        </View>
      </View>

      <SegmentedControl options={MARKET_TABS} value={activeTab} onChange={setActiveTab} />

      {activeTab === 'all' ? (
        <View style={styles.filterBlock}>
          <View style={[styles.searchBox, {backgroundColor: palette.bgInput}]}>
            <AppIcon
              sf="magnifyingglass"
              size={15}
              color={palette.textMuted}
              fallback={<Search size={15} color={palette.textMuted} />}
            />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="搜索资源代码或名称（如 energy / XLH2O / 像素）"
              placeholderTextColor={palette.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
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
                  size={16}
                  color={palette.textMuted}
                  fallback={<X size={16} color={palette.textMuted} />}
                />
              </Pressable>
            ) : null}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.categoryRow}>
            {MARKET_CATEGORY_OPTIONS.map(cat => {
              const active = selectedCategory === cat.value;
              return (
                <Pressable
                  key={cat.value}
                  accessibilityRole="button"
                  accessibilityState={{selected: active}}
                  onPress={() => {
                    if (selectedCategory !== cat.value) {
                      void Haptics.selectionAsync();
                      setSelectedCategory(cat.value);
                    }
                  }}
                  style={({pressed}) => [
                    styles.categoryPill,
                    {
                      backgroundColor: active ? palette.accent : palette.bgMuted,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.categoryPillText,
                      {color: active ? palette.accentText : palette.textPrimary},
                    ]}>
                    {cat.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );

  const renderIndexItem = ({item, index}: {item: MarketResourceIndexItem; index: number}) => {
    const isFirst = index === 0;
    const isLast = index === filteredIndexItems.length - 1;
    const cachedPrice =
      statsByKey[`${activeShard}:${item.code}`]?.latestPrice ??
      (mode === 'demo' ? getDemoMarketReferencePrice(item.code, activeShard) : null);

    return (
      <Pressable
        accessibilityRole="button"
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
          <View style={[styles.codeBadge, {backgroundColor: palette.accentSoft}]}>
            <Text style={[styles.codeBadgeText, {color: palette.accent}]} numberOfLines={1}>
              {item.code}
            </Text>
          </View>

          <View style={styles.indexMetaCol}>
            <Text style={[styles.indexName, {color: palette.textPrimary}]} numberOfLines={1}>
              {item.shortName}
            </Text>
            <Text style={[styles.indexSub, {color: palette.textSecondary}]} numberOfLines={1}>
              {CATEGORY_LABEL_MAP[item.category] ?? item.category} · {item.orderCount} 笔挂单
            </Text>
          </View>

          <View style={styles.indexPriceCol}>
            <Text style={[styles.indexPrice, {color: palette.textPrimary}]} numberOfLines={1}>
              {cachedPrice !== null ? `${formatCreditPrice(cachedPrice)} Cr` : `${item.orderCount} 单`}
            </Text>
            <Text style={[styles.indexPriceHint, {color: palette.textMuted}]}>
              {cachedPrice !== null ? (mode === 'demo' ? '参考均价' : '最新均价') : '查看盘口'}
            </Text>
          </View>

          <AppIcon
            sf="chevron.right"
            size={13}
            weight="semibold"
            color={palette.textMuted}
            fallback={<ChevronRight size={16} color={palette.textMuted} />}
          />
        </View>
        {!isLast ? <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} /> : null}
      </Pressable>
    );
  };

  const renderMyOrderRow = (order: MarketOrderEntry, isLast: boolean) => {
    const info = getMarketResourceInfo(order.resourceType);
    const total = Math.max(1, order.totalAmount || order.remainingAmount || 1);
    const remain = Math.max(0, order.remainingAmount);
    const remainPct = Math.min(100, (remain / total) * 100);
    const isBuy = order.type === 'buy';

    return (
      <Pressable
        key={order.id}
        accessibilityRole="button"
        onPress={() => {
          void Haptics.selectionAsync();
          void openResourceDetail(clientParams, order.resourceType, order.shard);
        }}
        style={({pressed}) => [
          styles.myOrderWrap,
          pressed && {backgroundColor: palette.bgPressed},
        ]}>
        <View style={styles.myOrderTop}>
          <View style={styles.myOrderLeft}>
            <View
              style={[
                styles.sideTag,
                {backgroundColor: isBuy ? palette.successSoft : palette.warningSoft},
              ]}>
              <Text
                style={[
                  styles.sideTagText,
                  {color: isBuy ? palette.success : palette.warning},
                ]}>
                {isBuy ? '买单' : '卖单'}
              </Text>
            </View>
            <Text style={[styles.myOrderName, {color: palette.textPrimary}]} numberOfLines={1}>
              {info.shortName}
            </Text>
            <Text style={[styles.myOrderCode, {color: palette.textMuted}]}>{info.code}</Text>
          </View>

          <View style={styles.myOrderRight}>
            <Text style={[styles.myOrderPrice, {color: palette.textPrimary}]}>
              {formatCreditPrice(order.price)} Cr
            </Text>
            <View
              style={[
                styles.statusTag,
                {backgroundColor: order.active ? palette.accentSoft : palette.bgMuted},
              ]}>
              <Text
                style={[
                  styles.statusTagText,
                  {color: order.active ? palette.accent : palette.textMuted},
                ]}>
                {order.active ? '活跃' : '暂停'}
              </Text>
            </View>
          </View>
        </View>

        <ProgressBar
          percent={remainPct}
          color={isBuy ? palette.success : palette.warning}
          height={4}
        />

        <View style={styles.myOrderBottom}>
          <Text style={[styles.myOrderMeta, {color: palette.textSecondary}]}>
            {order.roomName ? `房间 ${order.roomName} · ${order.shard}` : `全局账号物品 · ${order.shard}`}
          </Text>
          <Text style={[styles.myOrderMeta, {color: palette.textSecondary}]}>
            剩余 {formatNumber(remain, 'full')} / {formatNumber(total, 'full')}
          </Text>
        </View>

        {!isLast ? <View style={[styles.rowSeparatorNoMargin, {backgroundColor: palette.separator}]} /> : null}
      </Pressable>
    );
  };

  const renderMoneyHistoryItem = ({item, index}: {item: MoneyHistoryEntry; index: number}) => {
    const isFirst = index === 0;
    const isLast = index === moneyHistory.length - 1;
    const deltaColor =
      item.direction === 'in'
        ? palette.success
        : item.direction === 'out'
          ? palette.danger
          : palette.textSecondary;

    return (
      <View
        style={[
          styles.historyRow,
          {backgroundColor: palette.bgCard},
          isFirst && styles.rowFirst,
          isLast && styles.rowLast,
        ]}>
        <View style={styles.historyRowInner}>
          <View style={styles.historyLeft}>
            <Text style={[styles.historyType, {color: palette.textPrimary}]} numberOfLines={1}>
              {item.typeLabel}
            </Text>
            <Text style={[styles.historySub, {color: palette.textSecondary}]} numberOfLines={1}>
              {item.detail || formatHistoryDateTime(item.date)}
            </Text>
            {item.detail ? (
              <Text style={[styles.historyTime, {color: palette.textMuted}]}>
                {formatHistoryDateTime(item.date)}
                {item.tick !== null ? ` · t:${item.tick}` : ''}
              </Text>
            ) : null}
          </View>

          <View style={styles.historyRight}>
            <Text style={[styles.historyDelta, {color: deltaColor}]} numberOfLines={1}>
              {item.formattedChange}
            </Text>
            <Text style={[styles.historyBalance, {color: palette.textMuted}]} numberOfLines={1}>
              余额 {item.formattedBalance}
            </Text>
          </View>
        </View>
        {!isLast ? <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} /> : null}
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      {activeTab === 'all' ? (
        <FlashList
          data={filteredIndexItems}
          extraData={`${activeShard}:${selectedCategory}:${searchQuery}:${Object.keys(statsByKey).length}`}
          keyExtractor={item => `${activeShard}:${item.code}`}
          renderItem={renderIndexItem}
          ListHeaderComponent={
            <View>
              {renderHeaderSection()}
              {indexError ? (
                <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft}]}>
                  <Text style={[styles.errorText, {color: palette.danger}]}>{indexError}</Text>
                </View>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              {indexLoading ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : null}
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
                {indexLoading ? '正在同步全服行情…' : '暂无符合条件的市场资源'}
              </Text>
              <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
                {indexLoading ? `正在请求 ${activeShard} 市场索引` : '尝试清空搜索词或切换其他 shard'}
              </Text>
            </View>
          }
          contentContainerStyle={styles.listContent}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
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
          contentInsetAdjustmentBehavior="automatic"
          refreshControl={
            <RefreshControl
              refreshing={myOrdersLoading}
              onRefresh={handleRefreshCurrent}
              tintColor={palette.accent}
            />
          }>
          {renderHeaderSection()}

          {myOrdersError ? (
            <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft}]}>
              <Text style={[styles.errorText, {color: palette.danger}]}>{myOrdersError}</Text>
            </View>
          ) : null}

          {myOrdersLoading && myOrderGroups.length === 0 ? (
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>正在加载我的挂单…</Text>
            </View>
          ) : myOrderGroups.length === 0 ? (
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>当前暂无市场挂单</Text>
              <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
                游戏内通过 Game.market.createOrder 创建的挂单会按 shard 分组展示在此处。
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
          keyExtractor={item => item.id}
          renderItem={renderMoneyHistoryItem}
          ListHeaderComponent={
            <View>
              {renderHeaderSection()}
              {moneyHistoryError ? (
                <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft}]}>
                  <Text style={[styles.errorText, {color: palette.danger}]}>{moneyHistoryError}</Text>
                </View>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              {moneyHistoryLoading ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : null}
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
                {moneyHistoryLoading ? '正在加载资金流水…' : '暂无 Credits 资金流水'}
              </Text>
              <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
                {moneyHistoryLoading ? '正在同步最近交易与手续费记录' : '下拉刷新或等待新的市场结算'}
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
                      <Text style={[styles.loadMoreText, {color: palette.accent}]}>加载更多流水</Text>
                    )}
                  </Pressable>
                ) : (
                  <Text style={[styles.endHint, {color: palette.textMuted}]}>已展示全部资金流水</Text>
                )}
              </View>
            ) : null
          }
          contentContainerStyle={styles.listContent}
          contentInsetAdjustmentBehavior="automatic"
          refreshControl={
            <RefreshControl
              refreshing={moneyHistoryLoading}
              onRefresh={handleRefreshCurrent}
              tintColor={palette.accent}
            />
          }
        />
      )}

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
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: Platform.OS === 'ios' ? 112 : 92,
  },
  scrollTabContent: {
    paddingHorizontal: SPACING.lg,
    gap: SPACING.lg,
    paddingBottom: Platform.OS === 'ios' ? 112 : 92,
  },
  topSection: {
    paddingTop: SPACING.xs,
    paddingBottom: SPACING.md,
    gap: SPACING.md,
  },
  largeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  headerTitleCol: {
    flex: 1,
    gap: 2,
  },
  largeTitle: {
    ...TYPOGRAPHY.largeTitle,
  },
  creditsCaption: {
    fontSize: 13,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  shardCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
  },
  shardCapsuleText: {
    fontSize: 13,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBlock: {
    gap: SPACING.sm,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    paddingHorizontal: SPACING.md,
    minHeight: 40,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 8,
  },
  categoryRow: {
    gap: 6,
    paddingVertical: 2,
  },
  categoryPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  categoryPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  errorCard: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    marginBottom: SPACING.md,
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
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    gap: SPACING.md,
  },
  codeBadge: {
    minWidth: 64,
    maxWidth: 88,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  indexMetaCol: {
    flex: 1,
    gap: 2,
  },
  indexName: {
    fontSize: 15,
    fontWeight: '600',
  },
  indexSub: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  indexPriceCol: {
    alignItems: 'flex-end',
    gap: 2,
  },
  indexPrice: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  indexPriceHint: {
    fontSize: 11,
  },
  rowSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.lg,
  },
  rowSeparatorNoMargin: {
    height: StyleSheet.hairlineWidth,
    marginTop: 12,
  },
  myOrderWrap: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 14,
    paddingBottom: 12,
    gap: 8,
  },
  myOrderTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  myOrderLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sideTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  sideTagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  myOrderName: {
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  myOrderCode: {
    fontSize: 12,
    fontFamily: MONO_FONT,
  },
  myOrderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  myOrderPrice: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  statusTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  statusTagText: {
    fontSize: 11,
    fontWeight: '600',
  },
  myOrderBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  myOrderMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  historyRow: {
    overflow: 'hidden',
  },
  historyRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 13,
    gap: SPACING.md,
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
    fontSize: 11,
    fontVariant: ['tabular-nums'],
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
});
