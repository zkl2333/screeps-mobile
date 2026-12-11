import * as Haptics from 'expo-haptics';
import {RefreshCw, X} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import Svg, {Defs, Line, LinearGradient, Path, Stop} from 'react-native-svg';

import {formatNumber} from '@core/format';
import {
  buildMarketPricePaths,
  formatCreditPrice,
  getMarketResourceInfo,
  getResourceVisualBadge,
  resolveDefaultOrderBookSide,
  type MarketOrderBookSummary,
  type MarketOrderEntry,
  type NormalizedMarketHistory,
} from '@core/market';
import {AppIcon} from '@/components/AppIcon';
import {SegmentedControl, type SegmentOption} from '@/components/SegmentedControl';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

type OrderSideTab = 'sell' | 'buy';

interface MarketOrderBookModalProps {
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

function getHeaderBadgeFontSize(symbol: string): number {
  if (symbol.length <= 2) return 16;
  if (symbol.length === 3) return 13;
  return 11;
}

export function MarketOrderBookModal({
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
  const {t, locale} = useAppTranslation();
  const {palette, appearance, isDark} = useTheme();
  const [side, setSide] = useState<OrderSideTab>('sell');
  const userSelectedSideRef = useRef(false);
  const [chartWidth, setChartWidth] = useState(320);
  const chartHeight = 132;

  const handleChangeSide = useCallback((nextSide: OrderSideTab) => {
    userSelectedSideRef.current = true;
    setSide(nextSide);
  }, []);

  useEffect(() => {
    if (!visible || !resourceType) return;
    userSelectedSideRef.current = false;
    setSide('sell');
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

  const topOrders = useMemo(() => activeOrders.slice(0, 60), [activeOrders]);

  const maxOrderQty = useMemo(() => {
    let max = 1;
    for (const order of topOrders) {
      const qty = order.remainingAmount || order.amount;
      if (qty > max) max = qty;
    }
    return max;
  }, [topOrders]);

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

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}>
      <SafeAreaView style={[styles.container, {backgroundColor: sheetBg}]} edges={['top', 'bottom']}>
        <View style={styles.grabberRow}>
          <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
        </View>

        <View style={styles.header}>
          <View style={styles.headerIdentity}>
            <View style={[styles.headerBadge, {backgroundColor: badge.softBg}]}>
              <Text
                style={[
                  styles.headerBadgeText,
                  {color: badge.tint, fontSize: getHeaderBadgeFontSize(badge.symbol)},
                ]}
                numberOfLines={1}>
                {badge.symbol}
              </Text>
            </View>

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
              <Text style={[styles.subtitle, {color: palette.textSecondary}]} numberOfLines={1}>
                {info.name} · {badge.tierLabel}
              </Text>
            </View>
          </View>

          <View style={styles.headerActions}>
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
              onPress={onClose}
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

        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {error ? (
            <View style={[styles.errorBanner, {backgroundColor: palette.dangerSoft}]}>
              <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
            </View>
          ) : null}

          <View style={styles.heroPriceRow}>
            <View style={styles.heroPriceLeft}>
              <Text style={[styles.heroPriceCaption, {color: palette.textMuted}]}>
                {heroPriceLabel}
              </Text>
              <View style={styles.heroPriceValueLine}>
                <Text style={[styles.heroPriceValue, {color: palette.textPrimary}]} numberOfLines={1}>
                  {formatCreditPrice(heroPrice)}
                </Text>
                <Text style={[styles.heroPriceUnit, {color: palette.textMuted}]}>Cr</Text>
              </View>
            </View>

            <View style={styles.heroPriceRight}>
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
                  volume: formatNumber(history?.totalVolume ?? 0, 'compact', locale),
                })}
              </Text>
            </View>
          </View>

          <View style={[styles.kpiStrip, {backgroundColor: cardBg}]}>
            <View style={styles.kpiCell}>
              <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>
                {t('components.orderBook.bestSell')}
              </Text>
              <Text style={[styles.kpiValue, {color: palette.danger}]} numberOfLines={1}>
                {formatCreditPrice(orderBook?.bestSell, locale)}
              </Text>
              <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
                {t('components.orderBook.volumePrefix', {
                  volume: formatNumber(orderBook?.totalSellVolume ?? 0, 'compact', locale),
                })}
              </Text>
            </View>
            <View style={[styles.kpiDivider, {backgroundColor: palette.separator}]} />
            <View style={styles.kpiCell}>
              <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>
                {t('components.orderBook.bestBuy')}
              </Text>
              <Text style={[styles.kpiValue, {color: palette.success}]} numberOfLines={1}>
                {formatCreditPrice(orderBook?.bestBuy, locale)}
              </Text>
              <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
                {t('components.orderBook.volumePrefix', {
                  volume: formatNumber(orderBook?.totalBuyVolume ?? 0, 'compact', locale),
                })}
              </Text>
            </View>
            <View style={[styles.kpiDivider, {backgroundColor: palette.separator}]} />
            <View style={styles.kpiCell}>
              <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>
                {t('components.orderBook.spread')}
              </Text>
              <Text style={[styles.kpiValue, {color: palette.textPrimary}]} numberOfLines={1}>
                {orderBook?.spreadPercent !== null && orderBook?.spreadPercent !== undefined
                  ? `${orderBook.spreadPercent.toFixed(1)}%`
                  : '—'}
              </Text>
              <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
                {orderBook?.spread !== null && orderBook?.spread !== undefined
                  ? `${formatCreditPrice(orderBook.spread, locale)} Cr`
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
                  low: formatCreditPrice(history?.lowPrice, locale),
                  high: formatCreditPrice(history?.highPrice, locale),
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

            <View style={[styles.bookCard, {backgroundColor: cardBg}]}>
              <View style={[styles.bookHeadRow, {borderBottomColor: palette.separator}]}>
                <Text style={[styles.bookHeadText, {color: palette.textMuted}]}>
                  {t('components.orderBook.colPrice')}
                </Text>
                <Text style={[styles.bookHeadText, {color: palette.textMuted}]}>
                  {t('components.orderBook.colAmountRoom')}
                </Text>
              </View>

              {loading && topOrders.length === 0 ? (
                <View style={styles.bookEmpty}>
                  <ActivityIndicator size="small" color={palette.accent} />
                </View>
              ) : topOrders.length === 0 ? (
                <View style={styles.bookEmpty}>
                  <Text style={[styles.emptyText, {color: palette.textMuted}]}>
                    {side === 'sell'
                      ? t('components.orderBook.emptySellBook')
                      : t('components.orderBook.emptyBuyBook')}
                  </Text>
                </View>
              ) : (
                topOrders.map((order, idx) => {
                  const qty = order.remainingAmount || order.amount;
                  const totalValue = order.price * qty;
                  const depthPct = Math.min(100, Math.max(4, Math.round((qty / maxOrderQty) * 100)));

                  return (
                    <View key={order.id}>
                      <View style={styles.orderRowWrap}>
                        <View
                          pointerEvents="none"
                          style={[
                            styles.depthBar,
                            {
                              width: `${depthPct}%`,
                              backgroundColor: depthBarColor,
                            },
                          ]}
                        />
                        <View style={styles.orderRow}>
                          <View style={styles.orderPriceCol}>
                            <Text style={[styles.orderPrice, {color: orderSideColor}]}>
                              {formatCreditPrice(order.price)}
                            </Text>
                            <Text style={[styles.orderTotalValue, {color: palette.textMuted}]}>
                              {t('components.orderBook.totalValue', {
                                value: formatNumber(Math.round(totalValue), 'compact', locale),
                              })}
                            </Text>
                          </View>
                          <View style={styles.orderMetaCol}>
                            <Text style={[styles.orderAmount, {color: palette.textPrimary}]}>
                              {formatNumber(qty, 'full', locale)}
                            </Text>
                            <View style={styles.orderLocationRow}>
                              {order.isNpc ? (
                                <View
                                  accessible
                                  accessibilityLabel={t('components.orderBook.npcOrderA11y')}
                                  style={[
                                    styles.npcBadge,
                                    {
                                      backgroundColor: palette.accentSoft,
                                      borderColor: isDark
                                        ? 'rgba(10, 132, 255, 0.34)'
                                        : 'rgba(0, 122, 255, 0.24)',
                                    },
                                  ]}>
                                  <Text style={[styles.npcBadgeText, {color: palette.accent}]}>
                                    NPC
                                  </Text>
                                </View>
                              ) : null}
                              <Text style={[styles.orderLocation, {color: palette.textSecondary}]}>
                                {order.roomName
                                  ? `${order.roomName} · ${order.shard}`
                                  : t('components.orderBook.globalAccountItem')}
                              </Text>
                            </View>
                          </View>
                        </View>
                      </View>
                      {idx < topOrders.length - 1 ? (
                        <View style={[styles.separator, {backgroundColor: palette.separator}]} />
                      ) : null}
                    </View>
                  );
                })
              )}
            </View>
          </View>
        </ScrollView>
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
  headerBadge: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBadgeText: {
    fontWeight: '800',
    fontFamily: MONO_FONT,
    letterSpacing: -0.2,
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
  subtitle: {
    ...TYPOGRAPHY.footnote,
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
    paddingHorizontal: SPACING.lg,
    paddingTop: 2,
    paddingBottom: 40,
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
  heroPriceRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: SPACING.md,
    paddingHorizontal: 2,
  },
  heroPriceLeft: {
    gap: 2,
  },
  heroPriceCaption: {
    fontSize: 12,
    fontWeight: '600',
  },
  heroPriceValueLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  heroPriceValue: {
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  heroPriceUnit: {
    fontSize: 14,
    fontWeight: '600',
  },
  heroPriceRight: {
    alignItems: 'flex-end',
    gap: 5,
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
    paddingHorizontal: 4,
  },
  chartTitle: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  chartRangeMeta: {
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
  bookCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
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
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.lg,
  },
});
