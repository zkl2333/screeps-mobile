import {FlashList} from '@shopify/flash-list';
import {marketCacheKey} from '@core/cache-keys';
import {useMarketStore, type MarketClientParams} from '@/stores/useMarketStore';
import {useWorldMapStore} from '@/stores/useWorldMapStore';
import {
  Chips, MarketTradeSheet, NewOrderButton, TerminalPicker, TradeNotice,
  useTradePanel, useTerminal,
} from './MarketTradeSheets';
import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {BookOpen, ChevronRight, RefreshCw, X} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  TextInput,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import Svg, {Defs, Line, LinearGradient, Path, Stop} from 'react-native-svg';

import {formatNumber} from '@core/format';
import {
  buildMarketPricePaths,
  formatCompactOrExactCreditPrice,
  formatExactCreditPrice,
  buildOrderBookRows,
  type MarketOrderBookRow,
  type OrderBookSortMode,
  getMarketResourceInfo,
  getResourceVisualBadge,
  isAccountMarketResource,
  resolveDefaultOrderBookSide,
  resolveHeroPriceFontSize,
  type MarketOrderBookSummary,
  type MarketOrderEntry,
  type NormalizedMarketHistory,
} from '@core/market';
import {AppIcon} from '@/components/AppIcon';
import {ResourceIcon} from '@/components/ResourceIcon';
import {SegmentedControl, type SegmentOption} from '@/components/SegmentedControl';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

type OrderSideTab = 'sell' | 'buy';

interface MarketOrderBookModalProps {
  params: MarketClientParams;
  visible: boolean;
  resourceType: string | null;
  shard: string;
  orderBook: MarketOrderBookSummary | null;
  history: NormalizedMarketHistory | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRefresh: () => void;
}

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

export function MarketOrderBookModal({
  params,
  visible,
  resourceType,
  shard,
  orderBook,
  history,
  loading,
  error,
  onClose,
  onRefresh,
}: MarketOrderBookModalProps) {
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const {palette, appearance, isDark} = useTheme();
  const router = useRouter();
  const [side, setSide] = useState<OrderSideTab>('sell');
  const panel = useTradePanel();
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<OrderBookSortMode>();
  const userSelectedSideRef = useRef(false);
  const pendingDetailRef = useRef<{resourceType: string; shard: string} | null>(null);
  const [chartWidth, setChartWidth] = useState(320);
  const chartHeight = 132;

  const handleChangeSide = useCallback((nextSide: OrderSideTab) => {
    userSelectedSideRef.current = true;
    setSide(nextSide);
    setSort(undefined);
  }, []);

  useEffect(() => {
    if (!visible || !resourceType) return;
    pendingDetailRef.current = null;
    userSelectedSideRef.current = false;
    setSide('sell');
    setFilter('');
    setSort(undefined);
  }, [visible, resourceType, shard]);

  useEffect(() => {
    if (!visible || !resourceType || loading || userSelectedSideRef.current) return;
    if (!orderBook || orderBook.resourceType !== resourceType || orderBook.shard !== shard) {
      return;
    }
    setSide(resolveDefaultOrderBookSide(orderBook));
  }, [loading, orderBook, resourceType, shard, visible]);

  const info = useMemo(
    () => (resourceType ? getMarketResourceInfo(resourceType, locale) : null),
    [locale, resourceType],
  );

  const badge = useMemo(
    () => (resourceType ? getResourceVisualBadge(resourceType, appearance, locale) : null),
    [appearance, locale, resourceType],
  );

  const chartPaths = useMemo(
    () =>
      buildMarketPricePaths(history?.points ?? [], chartWidth, chartHeight, {
        top: 12,
        right: 8,
        bottom: 12,
        left: 8,
      }),
    [chartHeight, chartWidth, history?.points],
  );

  const sideOptions = useMemo<ReadonlyArray<SegmentOption<OrderSideTab>>>(
    () => [
      {
        value: 'sell',
        label: t('components.orderBook.sellSideTab', {count: orderBook?.sellOrders.length ?? 0}),
      },
      {
        value: 'buy',
        label: t('components.orderBook.buySideTab', {count: orderBook?.buyOrders.length ?? 0}),
      },
    ],
    [orderBook?.buyOrders.length, orderBook?.sellOrders.length, t],
  );

  const activeOrders: MarketOrderEntry[] = useMemo(
    () => (side === 'sell' ? orderBook?.sellOrders ?? [] : orderBook?.buyOrders ?? []),
    [orderBook?.buyOrders, orderBook?.sellOrders, side],
  );

  const terminal = useTerminal(shard);
  const targetRoomName = info?.isAccountItem ? undefined : terminal.selected?.name;
  const worldSize = useWorldMapStore(s => s.worldSizeByShard[shard]);
  const groups = useMarketStore(s => s.myOrderGroups);
  const energyUnitPrice = useMarketStore(s =>
    s.indexByShard[marketCacheKey(params, shard)]?.find(item => item.code === 'energy')?.avgPrice ?? 0);
  const own = useMemo(() => new Map(groups.flatMap(group =>
    group.orders.filter(order => order.resourceType === resourceType &&
      (info?.isAccountItem || order.shard === shard)).map(order => [order.id, order] as const))),
    [groups, info?.isAccountItem, resourceType, shard]);
  const modes: OrderBookSortMode[] = ['price_asc', 'price_desc'];
  if (targetRoomName && energyUnitPrice > 0) modes.push('effective_price');
  modes.push('amount_desc');
  if (targetRoomName) modes.push('distance_asc');
  const sortMode = sort && modes.includes(sort) ? sort : side === 'sell' ? 'price_asc' : 'price_desc';
  const rows = useMemo(() => buildOrderBookRows({
    orders: activeOrders, side, sortMode, filterQuery: filter, targetRoomName, energyUnitPrice,
    worldSize, myOrderIds: new Set(own.keys()), myRoomNames: terminal.roomNames,
  }), [activeOrders, side, sortMode, filter, targetRoomName, energyUnitPrice, worldSize, own, terminal.roomNames]);

  function close() {
    if (useMarketStore.getState().tradeSubmitting) return;
    panel.close();
    panel.dismiss();
    onClose();
  }

  const handleModalDismiss = useCallback(() => {
    const target = pendingDetailRef.current;
    if (!target) return;
    pendingDetailRef.current = null;
    router.push({
      pathname: '/resource/[type]',
      params: {type: target.resourceType, shard: target.shard},
    });
  }, [router]);

  const handleOpenResourceDetail = () => {
    if (!resourceType || useMarketStore.getState().tradeSubmitting) return;
    void Haptics.selectionAsync();
    const target = {resourceType, shard};
    if (Platform.OS === 'ios') {
      pendingDetailRef.current = target;
      close();
      return;
    }
    close();
    requestAnimationFrame(() => {
      router.push({
        pathname: '/resource/[type]',
        params: {type: target.resourceType, shard: target.shard},
      });
    });
  };

  if (!resourceType || !info || !badge) return null;

  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;
  const actionBtnBg = isDark ? palette.bgTertiary : palette.bgMuted;

  const firstDate = history?.points[0]?.date?.slice(5) ?? '—';
  const lastDate = history?.points[history.points.length - 1]?.date?.slice(5) ?? '—';

  const periodDelta = history?.periodChangePercent ?? history?.changePercent ?? null;
  const isUp = periodDelta !== null && periodDelta > 0;
  const isDown = periodDelta !== null && periodDelta < 0;

  const trendColor = isUp ? palette.success : isDown ? palette.danger : palette.accent;
  const deltaPillBg = isUp ? palette.successSoft : isDown ? palette.dangerSoft : palette.bgMuted;
  const deltaTextColor = isUp ? palette.success : isDown ? palette.danger : palette.textSecondary;

  const heroPrice = history?.latestPrice ?? orderBook?.bestSell ?? orderBook?.bestBuy ?? null;
  const heroPriceText = formatExactCreditPrice(heroPrice, locale);
  const heroPriceFontSize = resolveHeroPriceFontSize(heroPriceText);
  const heroPriceLabel =
    history?.latestPrice !== null && history?.latestPrice !== undefined
      ? t('components.orderBook.latestAvgPrice')
      : t('components.orderBook.referencePrice');

  const depthBarColor =
    side === 'buy'
      ? isDark
        ? 'rgba(48, 209, 88, 0.16)'
        : 'rgba(52, 199, 89, 0.12)'
      : isDark
        ? 'rgba(255, 69, 58, 0.16)'
        : 'rgba(255, 59, 48, 0.10)';

  const orderSideColor = side === 'sell' ? palette.danger : palette.success;

  const headerElement = (
    <View style={styles.scrollContent}>
      {error ? (
        <View style={[styles.errorBanner, {backgroundColor: palette.dangerSoft}]}>
          <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.heroPriceBlock}>
        <View style={styles.heroPriceTop}>
          <Text style={[styles.heroPriceCaption, {color: palette.textMuted}]}>
            {heroPriceLabel}
          </Text>
          <View style={styles.heroPriceValueLine}>
            <Text
              style={[
                styles.heroPriceValue,
                {color: palette.textPrimary, fontSize: heroPriceFontSize},
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.62}>
              {heroPriceText}
            </Text>
            <Text style={[styles.heroPriceUnit, {color: palette.textMuted}]}>Cr</Text>
          </View>
        </View>

        <View style={styles.heroMetaRow}>
          {periodDelta !== null ? (
            <View style={[styles.deltaPill, {backgroundColor: deltaPillBg}]}>
              <Text style={[styles.deltaPillText, {color: deltaTextColor}]}>
                {periodDelta > 0 ? '+' : ''}
                {periodDelta.toFixed(2)}%
              </Text>
              <Text style={[styles.deltaPillSub, {color: deltaTextColor}]}>
                {t('components.orderBook.days14')}
              </Text>
            </View>
          ) : null}
          <Text style={[styles.heroVolumeText, {color: palette.textSecondary}]}>
            {t('components.orderBook.volume14d', {
              volume: formatNumber(history?.totalVolume ?? 0, 'compact', locale, compactNumberStylePreference),
            })}
          </Text>
        </View>
      </View>

      <View style={[styles.kpiStrip, {backgroundColor: cardBg}]}>
        <View style={styles.kpiCell}>
          <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>
            {t('components.orderBook.bestSell')}
          </Text>
          <Text
            style={[styles.kpiValue, {color: palette.danger}]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.72}>
            {formatCompactOrExactCreditPrice(orderBook?.bestSell, locale, compactNumberStylePreference)}
          </Text>
          <Text
            style={[styles.kpiSub, {color: palette.textMuted}]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.72}>
            {t('components.orderBook.volumePrefix', {
              volume: formatNumber(orderBook?.totalSellVolume ?? 0, 'compact', locale, compactNumberStylePreference),
            })}
          </Text>
        </View>
        <View style={[styles.kpiDivider, {backgroundColor: palette.separator}]} />
        <View style={styles.kpiCell}>
          <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>
            {t('components.orderBook.bestBuy')}
          </Text>
          <Text
            style={[styles.kpiValue, {color: palette.success}]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.72}>
            {formatCompactOrExactCreditPrice(orderBook?.bestBuy, locale, compactNumberStylePreference)}
          </Text>
          <Text
            style={[styles.kpiSub, {color: palette.textMuted}]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.72}>
            {t('components.orderBook.volumePrefix', {
              volume: formatNumber(orderBook?.totalBuyVolume ?? 0, 'compact', locale, compactNumberStylePreference),
            })}
          </Text>
        </View>
        <View style={[styles.kpiDivider, {backgroundColor: palette.separator}]} />
        <View style={styles.kpiCell}>
          <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>
            {t('components.orderBook.spread')}
          </Text>
          <Text
            style={[styles.kpiValue, {color: palette.textPrimary}]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.72}>
            {orderBook?.spreadPercent !== null && orderBook?.spreadPercent !== undefined
              ? `${orderBook.spreadPercent.toFixed(1)}%`
              : '—'}
          </Text>
          <Text
            style={[styles.kpiSub, {color: palette.textMuted}]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.72}>
            {orderBook?.spread !== null && orderBook?.spread !== undefined
              ? `${formatCompactOrExactCreditPrice(orderBook.spread, locale, compactNumberStylePreference)} Cr`
              : t('components.orderBook.noSpread')}
          </Text>
        </View>
      </View>

      <View style={[styles.chartCard, {backgroundColor: cardBg}]}>
        <View style={styles.chartHeader}>
          <Text style={[styles.chartTitle, {color: palette.textSecondary}]}>
            {t('components.orderBook.priceTrend14d')}
          </Text>
          <Text style={[styles.chartRangeMeta, {color: palette.textMuted}]}>
            {t('components.orderBook.lowHigh', {
              low: formatCompactOrExactCreditPrice(history?.lowPrice, locale, compactNumberStylePreference),
              high: formatCompactOrExactCreditPrice(history?.highPrice, locale, compactNumberStylePreference),
            })}
          </Text>
        </View>

        <View
          style={styles.chartBox}
          onLayout={e => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 20 && Math.abs(w - chartWidth) > 2) {
              setChartWidth(w);
            }
          }}>
          {loading && !history?.points.length ? (
            <View style={styles.chartEmpty}>
              <ActivityIndicator size="small" color={palette.accent} />
            </View>
          ) : !history || history.points.length === 0 ? (
            <View style={styles.chartEmpty}>
              <Text style={[styles.emptyText, {color: palette.textMuted}]}>
                {t('components.orderBook.noHistory14d')}
              </Text>
            </View>
          ) : (
            <Svg width={chartWidth} height={chartHeight}>
              <Defs>
                <LinearGradient id="marketPriceArea" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={trendColor} stopOpacity="0.26" />
                  <Stop offset="1" stopColor={trendColor} stopOpacity="0.01" />
                </LinearGradient>
              </Defs>
              <Line
                x1={8}
                y1={12}
                x2={chartWidth - 8}
                y2={12}
                stroke={palette.separator}
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              <Line
                x1={8}
                y1={chartHeight / 2}
                x2={chartWidth - 8}
                y2={chartHeight / 2}
                stroke={palette.separator}
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              <Line
                x1={8}
                y1={chartHeight - 12}
                x2={chartWidth - 8}
                y2={chartHeight - 12}
                stroke={palette.separator}
                strokeWidth={1}
              />
              {chartPaths.areaPath ? (
                <Path d={chartPaths.areaPath} fill="url(#marketPriceArea)" />
              ) : null}
              {chartPaths.linePath ? (
                <Path
                  d={chartPaths.linePath}
                  stroke={trendColor}
                  strokeWidth={2.2}
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}
            </Svg>
          )}
        </View>

        <View style={styles.axisRow}>
          <Text style={[styles.axisText, {color: palette.textMuted}]}>{firstDate}</Text>
          <Text style={[styles.axisText, {color: palette.textMuted}]}>{lastDate}</Text>
        </View>
      </View>

      <View style={styles.bookSection}>
        <SegmentedControl
          options={sideOptions}
          value={side}
          onChange={handleChangeSide}
          size="compact"
        />

        <TerminalPicker terminal={terminal} resource={resourceType} />
        <Chips options={modes.map(value => ({
          value, label: t(`components.orderBook.sort.${value}`),
        }))} value={sortMode} onChange={setSort} />
        <View style={[styles.search, {backgroundColor: palette.bgInput}]}>
          <TextInput
            style={{flex: 1, color: palette.textPrimary}}
            autoCorrect={false}
            autoCapitalize="none"
            value={filter}
            onChangeText={setFilter}
            placeholderTextColor={palette.textMuted}
            placeholder={t('components.orderBook.filter')}
          />
          {filter ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('screens.market.clearSearchA11y')}
              hitSlop={10} onPress={() => setFilter('')}>
              <X size={18} color={palette.textSecondary} />
            </Pressable>
          ) : null}
        </View>
        <View style={[styles.bookHeadRow, {borderBottomColor: palette.separator}]}>
          <Text style={[styles.bookHeadText, {color: palette.textMuted}]}>
            {t('components.orderBook.colPrice')} · {rows.length}
          </Text>
          <Text style={[styles.bookHeadText, {color: palette.textMuted}]}>
            {t('components.orderBook.colAmountRoom')}
          </Text>
        </View>
      </View>
    </View>
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onDismiss={handleModalDismiss}
      onRequestClose={panel.sheet ? panel.close : close}>
      <SafeAreaView style={[styles.container, {backgroundColor: sheetBg}]} edges={['top', 'bottom']}>
        <View style={styles.grabberRow}>
          <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
        </View>

        <View style={styles.header}>
          <View style={styles.headerIdentity}>
            <ResourceIcon resourceType={resourceType} size={44} />

            <View style={styles.headerLeft}>
              <View style={styles.titleRow}>
                <Text style={[styles.title, {color: palette.textPrimary}]} numberOfLines={1}>
                  {info.shortName}
                </Text>
                <View style={[styles.pill, {backgroundColor: badge.softBg}]}>
                  <Text style={[styles.pillMonoText, {color: badge.tint}]}>{info.code}</Text>
                </View>
                <View style={[styles.pill, {backgroundColor: actionBtnBg}]}>
                  <Text style={[styles.pillText, {color: palette.textSecondary}]}>
                    {info.isAccountItem ? t('components.orderBook.globalMarket') : shard}
                  </Text>
                </View>
              </View>
              <View style={styles.subtitleRow}>
                <Text style={[styles.subtitle, {color: palette.textSecondary}]}>
                  {info.name} · {badge.tierLabel}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('components.orderBook.resourceDetailA11y')}
                  onPress={handleOpenResourceDetail}
                  hitSlop={6}
                  style={({pressed}) => [
                    styles.detailPillBtn,
                    {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
                  ]}>
                  <AppIcon
                    sf="book.closed"
                    size={11}
                    weight="semibold"
                    color={palette.accent}
                    fallback={<BookOpen size={11} color={palette.accent} />}
                  />
                  <Text style={[styles.detailPillText, {color: palette.accent}]}>
                    {t('components.orderBook.resourceDetailPill')}
                  </Text>
                  <AppIcon
                    sf="chevron.right"
                    size={9}
                    weight="bold"
                    color={palette.accent}
                    fallback={<ChevronRight size={11} color={palette.accent} />}
                  />
                </Pressable>
              </View>
            </View>
          </View>

          <View style={styles.headerActions}>
            {params.mode !== 'unauthenticated' && (
              <NewOrderButton onPress={() => panel.open({kind: 'create', resourceType})} />
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('components.orderBook.refreshA11y')}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onRefresh();
              }}
              hitSlop={4}
              style={({pressed}) => [
                styles.iconBtn,
                {backgroundColor: actionBtnBg, opacity: pressed ? 0.7 : 1},
              ]}>
              {loading ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : (
                <AppIcon
                  sf="arrow.clockwise"
                  size={15}
                  weight="semibold"
                  color={palette.accent}
                  fallback={<RefreshCw size={16} color={palette.accent} />}
                />
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('components.orderBook.closeA11y')}
              onPress={close}
              hitSlop={4}
              style={({pressed}) => [
                styles.iconBtn,
                {backgroundColor: actionBtnBg, opacity: pressed ? 0.7 : 1},
              ]}>
              <AppIcon
                sf="xmark"
                size={14}
                weight="semibold"
                color={palette.textSecondary}
                fallback={<X size={17} color={palette.textSecondary} />}
              />
            </Pressable>
          </View>
        </View>

        {panel.notice && (
          <View style={{paddingHorizontal: SPACING.lg, paddingBottom: SPACING.sm}}>
            <TradeNotice mode={params.mode} onClose={panel.dismiss} />
          </View>
        )}
        <FlashList<MarketOrderBookRow>
          data={rows}
          extraData={`${appearance}:${locale}:${compactNumberStylePreference}:${energyUnitPrice}:${params.mode}:${own.size}`}
          keyExtractor={row => row.order.id}
          maintainVisibleContentPosition={{disabled: true}}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{paddingHorizontal: SPACING.lg, paddingBottom: 40}}
          ListHeaderComponent={headerElement}
          ListEmptyComponent={
            <View style={styles.bookEmpty}>
              {loading ? <ActivityIndicator color={palette.accent} /> : (
                <Text style={[styles.emptyText, {color: palette.textMuted}]}>
                  {filter ? t('components.orderBook.noMatch') : side === 'sell'
                    ? t('components.orderBook.emptySellBook') : t('components.orderBook.emptyBuyBook')}
                </Text>
              )}
            </View>
          }
          renderItem={({item: row}) => {
            const {order, tradableAmount, distance, energyCostRatio} = row;
            const depth = Math.min(100, Math.max(3, Math.round(row.cumulativeRatio * 100)));
            const mine = own.get(order.id);
            return (
              <Pressable
                accessibilityRole="button"
                disabled={params.mode === 'unauthenticated' || (!row.isMine && !tradableAmount)}
                onPress={() => panel.open(row.isMine
                  ? {kind: 'manage', order: mine ?? order}
                  : {kind: 'deal', order})}
                style={({pressed}) => [styles.orderRowWrap, {
                  backgroundColor: pressed ? palette.bgPressed : cardBg, borderColor: palette.separator,
                }]}>
                <View pointerEvents="none" style={[styles.depthBar, {
                  width: `${depth}%`, backgroundColor: depthBarColor,
                }]} />
                <View style={styles.orderRow}>
                  <View style={styles.orderPriceCol}>
                    <Text style={[styles.orderPrice, {color: orderSideColor}]}>
                      {formatExactCreditPrice(order.price, locale)}
                    </Text>
                    <Text style={[styles.orderTotalValue, {color: palette.textSecondary}]}>
                      {energyCostRatio && energyUnitPrice > 0
                        ? `≈ ${formatExactCreditPrice(row.effectivePrice, locale)} Cr`
                        : t('components.orderBook.totalValue', {
                            value: formatExactCreditPrice(order.price * tradableAmount, locale),
                          })}
                    </Text>
                    <Text style={[styles.orderTotalValue, {color: palette.textSecondary}]}>
                      {t('components.orderBook.cumulative', {
                        amount: formatNumber(row.cumulativeAmount, 'compact', locale, compactNumberStylePreference),
                      })}
                    </Text>
                  </View>
                  <View style={styles.orderMetaCol}>
                    <Text style={[styles.orderAmount, {color: palette.textPrimary}]}>
                      {formatNumber(tradableAmount, 'full', locale)}
                    </Text>
                    <View style={styles.orderLocationRow}>
                      {(row.isMine || order.isNpc) && (
                        <Text style={[styles.npcBadge, styles.npcBadgeText, {
                          color: palette.accent, borderColor: palette.accent, backgroundColor: palette.accentSoft,
                        }]}>{row.isMine ? t('components.orderBook.mine') : 'NPC'}</Text>
                      )}
                      <Text style={[styles.orderLocation, {color: palette.textSecondary}]}>
                        {order.roomName ??
                          (isAccountMarketResource(order.resourceType)
                            ? t('components.orderBook.globalAccountItem')
                            : t('components.orderBook.unknownRoom'))}
                      </Text>
                    </View>
                    {distance !== null && energyCostRatio !== null && (
                      <Text style={[styles.orderTotalValue, {color: palette.textSecondary}]}>
                        {t('components.orderBook.route', {
                          distance, percent: Math.round(energyCostRatio * 100),
                          cost: formatNumber(row.fullEnergyCost ?? 0, 'full', locale),
                        })}
                      </Text>
                    )}
                  </View>
                </View>
              </Pressable>
            );
          }}
        />
        {panel.sheet && (
          <MarketTradeSheet sheet={panel.sheet} params={params} shard={shard}
            onClose={panel.close} onSuccess={panel.success} onViewBook={panel.close} />
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  grabberRow: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 2,
  },
  grabber: {
    width: 36,
    height: 5,
    borderRadius: 2.5,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    gap: SPACING.sm,
  },
  headerIdentity: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerLeft: {
    flex: 1,
    gap: 3,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  title: {
    fontSize: 21,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: RADIUS.pill,
  },
  pillMonoText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  pillText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: 6,
    rowGap: 4,
  },
  subtitle: {
    ...TYPOGRAPHY.footnote,
    flexShrink: 1,
  },
  detailPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: RADIUS.pill,
    flexShrink: 0,
  },
  detailPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingTop: 2,
    gap: SPACING.md,
  },
  errorBanner: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
  heroPriceBlock: {
    gap: 8,
    paddingHorizontal: 2,
  },
  heroPriceTop: {
    gap: 2,
  },
  heroPriceCaption: {
    fontSize: 12,
    fontWeight: '600',
  },
  heroPriceValueLine: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  heroPriceValue: {
    flexShrink: 1,
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  heroPriceUnit: {
    flexShrink: 0,
    fontSize: 14,
    fontWeight: '600',
  },
  heroMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: 10,
    rowGap: 6,
  },
  deltaPill: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  deltaPillText: {
    fontSize: 13.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  deltaPillSub: {
    fontSize: 10.5,
    fontWeight: '600',
    opacity: 0.85,
  },
  heroVolumeText: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  kpiStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    paddingVertical: 12,
    paddingHorizontal: 6,
  },
  kpiCell: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 4,
  },
  kpiDivider: {
    width: StyleSheet.hairlineWidth,
    height: 36,
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  kpiValue: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  kpiSub: {
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  chartCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.md,
    gap: 6,
  },
  chartHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    columnGap: SPACING.sm,
    rowGap: 4,
    paddingHorizontal: 4,
  },
  chartTitle: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  chartRangeMeta: {
    flexShrink: 1,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  chartBox: {
    height: 132,
    width: '100%',
    justifyContent: 'center',
  },
  chartEmpty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontSize: 13,
    textAlign: 'center',
  },
  axisRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  axisText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  bookSection: {
    gap: SPACING.sm,
  },
  search: {
    flexDirection: 'row', alignItems: 'center', minHeight: 42, paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
  },
  bookHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bookHeadText: {
    fontSize: 12,
    fontWeight: '600',
  },
  bookEmpty: {
    paddingVertical: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orderRowWrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    position: 'relative',
    overflow: 'hidden',
  },
  depthBar: {
    position: 'absolute',
    right: 0,
    top: 2,
    bottom: 2,
    borderTopLeftRadius: 6,
    borderBottomLeftRadius: 6,
  },
  orderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 11,
    gap: SPACING.md,
  },
  orderPriceCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  orderPrice: {
    fontSize: 15.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  orderTotalValue: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  orderMetaCol: {
    flex: 1.2,
    minWidth: 0,
    alignItems: 'flex-end',
    gap: 2,
  },
  orderAmount: {
    fontSize: 15,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  orderLocationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 5,
  },
  npcBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  npcBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    letterSpacing: 0.3,
  },
  orderLocation: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
  },
});
