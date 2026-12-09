import * as Haptics from 'expo-haptics';
import {RefreshCw, X} from 'lucide-react-native';
import React, {useMemo, useState} from 'react';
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
  type MarketOrderBookSummary,
  type MarketOrderEntry,
  type NormalizedMarketHistory,
} from '@core/market';
import {AppIcon} from '@/components/AppIcon';
import {SegmentedControl, type SegmentOption} from '@/components/SegmentedControl';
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
  const {palette, isDark} = useTheme();
  const [side, setSide] = useState<OrderSideTab>('sell');
  const [chartWidth, setChartWidth] = useState(320);
  const chartHeight = 132;

  const info = useMemo(
    () => (resourceType ? getMarketResourceInfo(resourceType) : null),
    [resourceType],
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
      {value: 'sell', label: `卖单 (${orderBook?.sellOrders.length ?? 0})`},
      {value: 'buy', label: `买单 (${orderBook?.buyOrders.length ?? 0})`},
    ],
    [orderBook?.buyOrders.length, orderBook?.sellOrders.length],
  );

  if (!resourceType || !info) return null;

  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;
  const actionBtnBg = isDark ? palette.bgTertiary : palette.bgMuted;

  const activeOrders: MarketOrderEntry[] =
    side === 'sell' ? orderBook?.sellOrders ?? [] : orderBook?.buyOrders ?? [];
  const topOrders = activeOrders.slice(0, 60);

  const firstDate = history?.points[0]?.date?.slice(5) ?? '—';
  const lastDate = history?.points[history.points.length - 1]?.date?.slice(5) ?? '—';

  const changeToneColor =
    history?.changePercent === null || history?.changePercent === undefined
      ? palette.textSecondary
      : history.changePercent > 0
        ? palette.success
        : history.changePercent < 0
          ? palette.danger
          : palette.textSecondary;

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
          <View style={styles.headerLeft}>
            <View style={styles.titleRow}>
              <Text style={[styles.title, {color: palette.textPrimary}]} numberOfLines={1}>
                {info.shortName}
              </Text>
              <View style={[styles.pill, {backgroundColor: palette.accentSoft}]}>
                <Text style={[styles.pillMonoText, {color: palette.accent}]}>{info.code}</Text>
              </View>
              <View style={[styles.pill, {backgroundColor: actionBtnBg}]}>
                <Text style={[styles.pillText, {color: palette.textSecondary}]}>
                  {info.isAccountItem ? '全局市场' : shard}
                </Text>
              </View>
            </View>
            <Text style={[styles.subtitle, {color: palette.textSecondary}]} numberOfLines={1}>
              {info.name} · 卖盘总量 {formatNumber(orderBook?.totalSellVolume ?? 0)} · 买盘总量{' '}
              {formatNumber(orderBook?.totalBuyVolume ?? 0)}
            </Text>
          </View>

          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="刷新盘口"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onRefresh();
              }}
              style={({pressed}) => [
                styles.iconBtn,
                {backgroundColor: actionBtnBg, opacity: pressed ? 0.7 : 1},
              ]}>
              {loading ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : (
                <AppIcon
                  sf="arrow.clockwise"
                  size={16}
                  weight="semibold"
                  color={palette.accent}
                  fallback={<RefreshCw size={17} color={palette.accent} />}
                />
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭"
              onPress={onClose}
              style={({pressed}) => [
                styles.iconBtn,
                {backgroundColor: actionBtnBg, opacity: pressed ? 0.7 : 1},
              ]}>
              <AppIcon
                sf="xmark"
                size={15}
                weight="semibold"
                color={palette.textSecondary}
                fallback={<X size={18} color={palette.textSecondary} />}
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

          <View style={styles.kpiRow}>
            <View style={[styles.kpiCard, {backgroundColor: cardBg}]}>
              <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>最优卖价</Text>
              <Text style={[styles.kpiValue, {color: palette.warning}]}>
                {formatCreditPrice(orderBook?.bestSell)}
              </Text>
            </View>
            <View style={[styles.kpiCard, {backgroundColor: cardBg}]}>
              <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>最优买价</Text>
              <Text style={[styles.kpiValue, {color: palette.success}]}>
                {formatCreditPrice(orderBook?.bestBuy)}
              </Text>
            </View>
            <View style={[styles.kpiCard, {backgroundColor: cardBg}]}>
              <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>买卖价差</Text>
              <Text style={[styles.kpiValue, {color: palette.textPrimary}]}>
                {orderBook?.spreadPercent !== null && orderBook?.spreadPercent !== undefined
                  ? `${orderBook.spreadPercent.toFixed(1)}%`
                  : '—'}
              </Text>
            </View>
          </View>

          <View style={[styles.chartCard, {backgroundColor: cardBg}]}>
            <View style={styles.chartHeader}>
              <View>
                <Text style={[styles.chartTitle, {color: palette.textSecondary}]}>14 天均价走势</Text>
                <Text style={[styles.chartPrice, {color: palette.textPrimary}]}>
                  {formatCreditPrice(history?.latestPrice)}
                  <Text style={[styles.chartUnit, {color: palette.textMuted}]}> Cr</Text>
                </Text>
              </View>
              <View style={styles.chartRightMeta}>
                {history?.changePercent !== null && history?.changePercent !== undefined ? (
                  <Text style={[styles.changeText, {color: changeToneColor}]}>
                    {history.changePercent > 0 ? '+' : ''}
                    {history.changePercent.toFixed(2)}%
                  </Text>
                ) : null}
                <Text style={[styles.volumeMeta, {color: palette.textMuted}]}>
                  14日成交 {formatNumber(history?.totalVolume ?? 0)}
                </Text>
              </View>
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
                    暂无 14 天成交历史数据
                  </Text>
                </View>
              ) : (
                <Svg width={chartWidth} height={chartHeight}>
                  <Defs>
                    <LinearGradient id="marketPriceArea" x1="0" y1="0" x2="0" y2="1">
                      <Stop offset="0" stopColor={palette.accent} stopOpacity="0.28" />
                      <Stop offset="1" stopColor={palette.accent} stopOpacity="0.01" />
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
                  {chartPaths.areaPath ? <Path d={chartPaths.areaPath} fill="url(#marketPriceArea)" /> : null}
                  {chartPaths.linePath ? (
                    <Path
                      d={chartPaths.linePath}
                      stroke={palette.accent}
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
              <Text style={[styles.axisText, {color: palette.textSecondary}]}>
                低 {formatCreditPrice(history?.lowPrice)} · 高 {formatCreditPrice(history?.highPrice)}
              </Text>
              <Text style={[styles.axisText, {color: palette.textMuted}]}>{lastDate}</Text>
            </View>
          </View>

          <View style={styles.bookSection}>
            <SegmentedControl options={sideOptions} value={side} onChange={setSide} />

            <View style={[styles.bookCard, {backgroundColor: cardBg}]}>
              <View style={[styles.bookHeadRow, {borderBottomColor: palette.separator}]}>
                <Text style={[styles.bookHeadText, {color: palette.textMuted}]}>单价 (Cr)</Text>
                <Text style={[styles.bookHeadText, {color: palette.textMuted}]}>剩余量 / 房间</Text>
              </View>

              {loading && topOrders.length === 0 ? (
                <View style={styles.bookEmpty}>
                  <ActivityIndicator size="small" color={palette.accent} />
                </View>
              ) : topOrders.length === 0 ? (
                <View style={styles.bookEmpty}>
                  <Text style={[styles.emptyText, {color: palette.textMuted}]}>
                    当前{side === 'sell' ? '卖单' : '买单'}盘口为空
                  </Text>
                </View>
              ) : (
                topOrders.map((order, idx) => {
                  const qty = order.remainingAmount || order.amount;
                  const totalValue = order.price * qty;
                  const priceColor = side === 'sell' ? palette.warning : palette.success;
                  return (
                    <View key={order.id}>
                      <View style={styles.orderRow}>
                        <View style={styles.orderPriceCol}>
                          <Text style={[styles.orderPrice, {color: priceColor}]}>
                            {formatCreditPrice(order.price)}
                          </Text>
                          <Text style={[styles.orderTotalValue, {color: palette.textMuted}]}>
                            总额 {formatNumber(Math.round(totalValue))} Cr
                          </Text>
                        </View>
                        <View style={styles.orderMetaCol}>
                          <Text style={[styles.orderAmount, {color: palette.textPrimary}]}>
                            {formatNumber(qty, 'full')}
                          </Text>
                          <Text style={[styles.orderLocation, {color: palette.textSecondary}]}>
                            {order.roomName ? `${order.roomName} · ${order.shard}` : '全局账号物品'}
                          </Text>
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
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    gap: SPACING.md,
  },
  headerLeft: {
    flex: 1,
    gap: 4,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  pill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  pillMonoText: {
    fontSize: 12,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  subtitle: {
    ...TYPOGRAPHY.footnote,
    fontVariant: ['tabular-nums'],
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    paddingBottom: 40,
    gap: SPACING.lg,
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
  kpiRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  kpiCard: {
    flex: 1,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    padding: SPACING.md,
    gap: 4,
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  kpiValue: {
    fontSize: 17,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  chartCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  chartHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  chartTitle: {
    fontSize: 12,
    fontWeight: '600',
  },
  chartPrice: {
    fontSize: 22,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  chartUnit: {
    fontSize: 13,
    fontWeight: '500',
  },
  chartRightMeta: {
    alignItems: 'flex-end',
    gap: 2,
  },
  changeText: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  volumeMeta: {
    fontSize: 11,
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
  },
  axisText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  bookSection: {
    gap: SPACING.md,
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
  orderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    gap: SPACING.md,
  },
  orderPriceCol: {
    gap: 2,
  },
  orderPrice: {
    fontSize: 16,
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
  orderLocation: {
    fontSize: 12,
    fontFamily: MONO_FONT,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.lg,
  },
});
