import * as Haptics from 'expo-haptics';
import React, {useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';

import {formatAxisNumber, formatNumber, formatOfficialStatLabel, formatOfficialStatUnit} from '@core/format';
import {getShardColor, getShardSoftColor} from '@core/shard-palette';
import {
  OFFICIAL_STAT_KEYS,
  buildSmoothChartPaths,
  formatChartTickLabel,
  type NormalizedStatSeries,
  type OfficialStatKey,
  type OverviewInterval,
} from '@core/stats-chart';
import {SegmentedControl, type SegmentOption} from '@/components/SegmentedControl';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {RADIUS, SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

type IntervalKey = '8' | '180' | '1440';
export type OverviewChartStyle = 'bar' | 'line';

const CHART_HEIGHT = 166;
const PAD_RIGHT = 8;
const PAD_TOP = 14;
const PAD_BOTTOM = 22;

interface OverviewStatsChartProps {
  series: NormalizedStatSeries | null;
  statName: OfficialStatKey;
  interval: OverviewInterval;
  selectedShard?: string;
  shardColorMap?: Readonly<Record<string, string>>;
  shardOrder?: readonly string[];
  chartStyle?: OverviewChartStyle;
  loading: boolean;
  error: string | null;
  onChangeStat: (statName: OfficialStatKey) => void;
  onChangeInterval: (interval: OverviewInterval) => void;
}

export function OverviewStatsChart({
  series,
  statName,
  interval,
  selectedShard = 'all',
  shardColorMap,
  shardOrder,
  chartStyle = 'bar',
  loading,
  error,
  onChangeStat,
  onChangeInterval,
}: OverviewStatsChartProps) {
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const {palette} = useTheme();
  const [chartWidth, setChartWidth] = useState(320);
  const [activeBucketIndex, setActiveBucketIndex] = useState<number | null>(null);

  useEffect(() => {
    setActiveBucketIndex(null);
  }, [interval, selectedShard, series, statName]);

  const isSingleShard = selectedShard !== 'all';
  const intervalOptions = useMemo<ReadonlyArray<SegmentOption<IntervalKey>>>(
    () => [
      {value: '8', label: t('components.overviewChart.interval1h')},
      {value: '180', label: t('components.overviewChart.interval24h')},
      {value: '1440', label: t('components.overviewChart.interval7d')},
    ],
    [t],
  );
  const points = useMemo(() => series?.points ?? [], [series?.points]);

  // Determine consistent shard display/stack order aligned with the shard overview card
  const activeShards = useMemo(() => {
    const seriesShards = series?.shards ?? [];
    if (isSingleShard) {
      return [selectedShard];
    }
    if (seriesShards.length === 0) return [];
    if (!shardOrder || shardOrder.length === 0) return seriesShards;
    const orderIndex = new Map<string, number>();
    shardOrder.forEach((sh, idx) => orderIndex.set(sh, idx));
    return [...seriesShards].sort((a, b) => {
      const ia = orderIndex.get(a) ?? Number.MAX_SAFE_INTEGER;
      const ib = orderIndex.get(b) ?? Number.MAX_SAFE_INTEGER;
      return ia - ib;
    });
  }, [isSingleShard, selectedShard, series?.shards, shardOrder]);

  const hasMultiShardBreakdown = useMemo(
    () => !isSingleShard && activeShards.length > 0 && points.some(p => p.byShard),
    [activeShards.length, isSingleShard, points],
  );

  const plotH = Math.max(10, CHART_HEIGHT - PAD_TOP - PAD_BOTTOM);
  const peak = series?.peak ?? 0;
  const average = series?.average ?? 0;
  const latest = series?.latest ?? 0;
  const unit = formatOfficialStatUnit(statName, locale);
  const splitLines = chartStyle === 'line' && hasMultiShardBreakdown && activeShards.length > 1;
  const axisPeak = useMemo(
    () => splitLines
      ? Math.max(0, ...points.flatMap(pt => activeShards.map(sh => pt.byShard?.[sh] ?? 0)))
      : peak,
    [activeShards, peak, points, splitLines],
  );
  const maxY = Math.max(axisPeak * 1.16, 1);

  const axisTicks = useMemo(
    () => [0, 0.5, 1].map(ratio => {
      const value = axisPeak > 0 ? maxY * ratio : 0;
      const label = formatAxisNumber(value, locale, compactNumberStylePreference);
      return {ratio, value, label};
    }),
    [axisPeak, compactNumberStylePreference, locale, maxY],
  );
  // 10pt 轴标签中，数字约占 6pt，全宽单位约占 10pt。
  const padLeft = Math.max(42, ...axisTicks.map(({label}) =>
    8 + label.replace(/[^\x00-\x7f]/g, '  ').length * 6,
  ));
  const plotW = Math.max(10, chartWidth - padLeft - PAD_RIGHT);
  const yOf = (val: number) => PAD_TOP + plotH - (Math.max(0, val) / maxY) * plotH;

  const primaryLineColor = activeShards.length === 1
    ? getShardColor(activeShards[0], palette.appearance, shardColorMap)
    : palette.accent;

  const lines = useMemo(() => {
    if (chartStyle !== 'line') return [];
    const padding = {top: PAD_TOP, right: PAD_RIGHT, bottom: PAD_BOTTOM, left: padLeft};
    const build = (data: typeof points) =>
      buildSmoothChartPaths(data, chartWidth, CHART_HEIGHT, padding, maxY);
    if (!splitLines) return [{key: 'total', color: primaryLineColor, paths: build(points)}];
    return activeShards.map(shard => ({
      key: shard,
      color: getShardColor(shard, palette.appearance, shardColorMap),
      paths: build(points.map(pt => ({...pt, value: pt.byShard?.[shard] ?? 0}))),
    }));
  }, [
    activeShards, chartStyle, chartWidth, maxY, padLeft, palette.appearance,
    points, primaryLineColor, shardColorMap, splitLines,
  ]);
  const timeline = lines[0]?.paths.coords ?? [];
  const focusedCoord = activeBucketIndex !== null ? timeline[activeBucketIndex] : undefined;

  const scopeBadgeStyle = useMemo(() => {
    if (!isSingleShard) {
      return {
        bg: palette.bgMuted,
        fg: palette.textSecondary,
        label: t('components.overviewChart.scopeAll'),
      };
    }
    return {
      bg: getShardSoftColor(selectedShard, palette.appearance, shardOrder),
      fg: getShardColor(selectedShard, palette.appearance, shardColorMap),
      label: t('components.overviewChart.scopeSingle', {shard: selectedShard}),
    };
  }, [
    isSingleShard,
    palette.appearance,
    palette.bgMuted,
    palette.textSecondary,
    selectedShard,
    shardColorMap,
    shardOrder,
    t,
  ]);

  const shareSubtitle = useMemo(() => {
    if (!series) return '';
    if (isSingleShard && series.allShardsTotal > 0) {
      const pct = Math.round((series.total / series.allShardsTotal) * 100);
      return t('components.overviewChart.shareOfAccount', {pct});
    }
    if (interval === 8) return t('components.overviewChart.periodSum1h');
    if (interval === 180) return t('components.overviewChart.periodSum24h');
    return t('components.overviewChart.periodSum7d');
  }, [interval, isSingleShard, series, t]);

  const latestDelta = useMemo(() => {
    if (!series || series.points.length === 0 || average <= 0) return null;
    const pct = Math.round(((latest - average) / average) * 100);
    return {
      pct,
      label: pct >= 0 ? `+${pct}%` : `${pct}%`,
      isPositive: pct >= 0,
    };
  }, [average, latest, series]);

  const activePoint =
    activeBucketIndex !== null && points[activeBucketIndex] ? points[activeBucketIndex] : null;

  const bucketLabel = (point: (typeof points)[number]) => {
    const time = formatChartTickLabel(point.endTime, interval);
    return point.partial ? `${time} · ${t('components.overviewChart.inProgress')}` : time;
  };

  const avgLineY = !splitLines && average > 0 ? yOf(average) : null;
  const avgLabelText = avgLineY === null ? '' : t('components.overviewChart.avgLabel', {
    value: formatAxisNumber(average, locale, compactNumberStylePreference),
  });
  const avgBadgeWidth = Math.max(46, Math.min(82, avgLabelText.length * 6.5 + 10));
  const avgBadgeRight = chartWidth - PAD_RIGHT - (series?.hasPartialTail ? 12 : 0);
  const avgBadgeY = avgLineY !== null ? Math.max(2, Math.min(PAD_TOP + plotH - 14, avgLineY - 9)) : 0;

  const xLabelStride = Math.max(1, Math.ceil(points.length / Math.max(1, Math.floor(plotW / 34))));
  const showTimeLabel = (idx: number) =>
    idx === activeBucketIndex || idx === points.length - 1 ||
    (idx % xLabelStride === 0 && points.length - 1 - idx >= xLabelStride);
  const slotW = points.length > 0 ? plotW / points.length : plotW;
  const barW = Math.min(24, Math.max(7, slotW * 0.58));

  const focusBgColor =
    palette.appearance === 'light' ? 'rgba(0, 0, 0, 0.045)' : 'rgba(255, 255, 255, 0.065)';

  const handleToggleBucket = (idx: number) => {
    void Haptics.selectionAsync();
    setActiveBucketIndex(prev => (prev === idx ? null : idx));
  };

  return (
    <View style={[styles.card, {backgroundColor: palette.bgCard}]}>
      <View style={styles.topRow}>
        <View style={styles.metricSummary}>
          <View style={styles.labelScopeRow}>
            <Text style={[styles.metricLabel, {color: palette.textSecondary}]} numberOfLines={1}>
              {formatOfficialStatLabel(statName, locale)}
            </Text>
            <View style={[styles.scopeChip, {backgroundColor: scopeBadgeStyle.bg}]}>
              <Text style={[styles.scopeChipText, {color: scopeBadgeStyle.fg}]} numberOfLines={1}>
                {scopeBadgeStyle.label}
              </Text>
            </View>
          </View>
          <View style={styles.totalRow}>
            <Text style={[styles.metricTotal, {color: palette.textPrimary}]} numberOfLines={1} adjustsFontSizeToFit>
              {series ? formatNumber(series.total, 'compact', locale, compactNumberStylePreference) : '—'}
              {series ? <Text style={[styles.shareNote, {color: palette.textSecondary}]}> {unit}</Text> : null}
            </Text>
            {shareSubtitle ? (
              <Text style={[styles.shareNote, {color: palette.textMuted}]} numberOfLines={1}>
                {shareSubtitle}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={styles.intervalWrap}>
          <SegmentedControl
            size="compact"
            fitContent
            options={intervalOptions}
            value={String(interval) as IntervalKey}
            onChange={val => onChangeInterval(Number(val) as OverviewInterval)}
          />
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.pillsRow}>
        {OFFICIAL_STAT_KEYS.map(key => {
          const active = key === statName;
          return (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityState={{selected: active}}
              onPress={() => {
                if (key !== statName) {
                  void Haptics.selectionAsync();
                  onChangeStat(key);
                }
              }}
              style={({pressed}) => [
                styles.statPill,
                {
                  backgroundColor: active ? palette.accentSoft : palette.bgMuted,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}>
              <Text
                style={[
                  styles.statPillText,
                  {color: active ? palette.accent : palette.textSecondary},
                ]}>
                {formatOfficialStatLabel(key, locale)}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {points.length > 0 ? (
        <View style={[styles.inspectorBar, {backgroundColor: palette.bgMuted}]}>
          {activePoint ? (
            <>
              <View style={styles.inspectorLeft}>
                <Text style={[styles.inspectorTime, {color: palette.textPrimary}]} numberOfLines={1}>
                  {bucketLabel(activePoint)}
                </Text>
                <Text style={[styles.inspectorTotal, {color: palette.textSecondary}]} numberOfLines={1}>
                  {t('components.overviewChart.inspectorTotal', {
                    unit,
                    value: formatNumber(activePoint.value, 'compact', locale, compactNumberStylePreference),
                  })}
                </Text>
              </View>
              <View style={styles.inspectorRight}>
                {isSingleShard ? (
                  <View style={styles.legendItem}>
                    <View
                      style={[
                        styles.legendDot,
                        {backgroundColor: getShardColor(selectedShard, palette.appearance, shardColorMap)},
                      ]}
                    />
                    <Text style={[styles.legendText, {color: palette.textSecondary}]} numberOfLines={1}>
                      {activePoint.allShardsValue && activePoint.allShardsValue > 0
                        ? t('components.overviewChart.inspectorShare', {
                            pct: Math.round((activePoint.value / activePoint.allShardsValue) * 100),
                          })
                        : formatNumber(activePoint.value, 'compact', locale, compactNumberStylePreference)}
                    </Text>
                  </View>
                ) : hasMultiShardBreakdown ? (
                  activeShards.map(sh => {
                    const val = activePoint.byShard?.[sh] ?? 0;
                    return (
                      <View key={sh} style={styles.legendItem}>
                        <View
                          style={[
                            styles.legendDot,
                            {backgroundColor: getShardColor(sh, palette.appearance, shardColorMap)},
                          ]}
                        />
                        <Text style={[styles.legendText, {color: palette.textSecondary}]} numberOfLines={1}>
                          {formatNumber(val, 'compact', locale, compactNumberStylePreference)}
                        </Text>
                      </View>
                    );
                  })
                ) : null}
              </View>
            </>
          ) : (
            <>
              <Text style={[styles.inspectorHint, {color: palette.textSecondary}]} numberOfLines={1}>
                {series?.hasPartialTail
                  ? t('components.overviewChart.partialHint')
                  : isSingleShard
                    ? t('components.overviewChart.legendHintSingle', {shard: selectedShard})
                    : activeShards.length > 0
                      ? t('components.overviewChart.legendHintAll')
                      : t('components.overviewChart.legendHintPlain')}
              </Text>
              {activeShards.length > 0 ? (
                <View style={styles.inspectorRight}>
                  {activeShards.map(sh => (
                    <View key={sh} style={styles.legendItem}>
                      <View
                        style={[
                          styles.legendDot,
                          {backgroundColor: getShardColor(sh, palette.appearance, shardColorMap)},
                        ]}
                      />
                      <Text style={[styles.legendText, {color: palette.textSecondary}]} numberOfLines={1}>
                        {sh}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </>
          )}
        </View>
      ) : null}

      <View
        style={styles.chartBox}
        onLayout={e => {
          const w = Math.round(e.nativeEvent.layout.width);
          if (w > 20 && Math.abs(w - chartWidth) > 2) {
            setChartWidth(w);
          }
        }}>
        {loading && !points.length ? (
          <View style={styles.chartOverlay}>
            <ActivityIndicator size="small" color={palette.accent} />
          </View>
        ) : error && !points.length ? (
          <View style={styles.chartOverlay}>
            <Text style={[styles.emptyChartText, {color: palette.danger}]}>{error}</Text>
          </View>
        ) : !series || points.length === 0 ? (
          <View style={styles.chartOverlay}>
            <Text style={[styles.emptyChartText, {color: palette.textMuted}]}>
              {t('components.overviewChart.emptyData')}
            </Text>
          </View>
        ) : (
          <>
            <Svg width={chartWidth} height={CHART_HEIGHT}>
              <Defs>
                <LinearGradient id="overviewStatArea" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={primaryLineColor} stopOpacity="0.28" />
                  <Stop offset="1" stopColor={primaryLineColor} stopOpacity="0.01" />
                </LinearGradient>
              </Defs>

              {/* Y-Axis grid lines & labels (0, 50%, 100%) */}
              {axisTicks.map(({ratio, value, label}) => {
                const y = yOf(value);
                return (
                  <React.Fragment key={ratio}>
                    <Line
                      x1={padLeft}
                      y1={y}
                      x2={chartWidth - PAD_RIGHT}
                      y2={y}
                      stroke={palette.separator}
                      strokeWidth={1}
                      strokeDasharray={ratio > 0 ? '3 3' : undefined}
                    />
                    <SvgText
                      x={padLeft - 6}
                      y={y + 3.5}
                      textAnchor="end"
                      fill={palette.textMuted}
                      fontSize={10}
                      fontWeight="600">
                      {label}
                    </SvgText>
                  </React.Fragment>
                );
              })}

              {chartStyle === 'bar' ? (
                points.map((pt, idx) => {
                  const cx = padLeft + slotW * idx + slotW / 2;
                  const x = cx - barW / 2;
                  const isFocused = activeBucketIndex === idx;
                  const isDim = activeBucketIndex !== null && !isFocused;
                  const opacity = (isDim ? 0.34 : 1) * (pt.partial ? 0.38 : 1);
                  let topColor = primaryLineColor;
                  const barHeight = Math.max(3, (pt.value / maxY) * plotH);
                  const stackRects: React.ReactNode[] = [];
                  if (hasMultiShardBreakdown && pt.byShard) {
                    let currentY = PAD_TOP + plotH;
                    const nonZeroShards = activeShards.filter(sh => (pt.byShard?.[sh] ?? 0) > 0);
                    nonZeroShards.forEach((sh, layerIdx) => {
                      const segVal = pt.byShard?.[sh] ?? 0;
                      const segH = (segVal / maxY) * plotH;
                      const gap = layerIdx > 0 ? 1.5 : 0;
                      const drawH = Math.max(2, segH - gap);
                      const drawY = Math.max(PAD_TOP, currentY - segH);
                      const isTop = layerIdx === nonZeroShards.length - 1;
                      const color = getShardColor(sh, palette.appearance, shardColorMap);
                      if (isTop) topColor = color;
                      const rx = isTop ? 4 : 1.5;
                      stackRects.push(
                        <Rect
                          key={sh}
                          x={x}
                          y={drawY}
                          width={barW}
                          height={drawH}
                          rx={rx}
                          fill={color}
                          opacity={opacity}
                        />,
                      );
                      currentY = drawY;
                    });
                  } else if (pt.value > 0) {
                    const y = PAD_TOP + plotH - barHeight;
                    stackRects.push(
                      <Rect
                        key="single"
                        x={x}
                        y={y}
                        width={barW}
                        height={barHeight}
                        rx={4.5}
                        fill={primaryLineColor}
                        opacity={opacity}
                      />,
                    );
                  }

                  return (
                    <React.Fragment key={`${pt.endTime}-${idx}`}>
                      {isFocused ? (
                        <Rect
                          x={cx - slotW * 0.44}
                          y={PAD_TOP}
                          width={slotW * 0.88}
                          height={plotH}
                          rx={6}
                          fill={focusBgColor}
                        />
                      ) : null}
                      {stackRects}
                      {pt.partial ? (
                        <Rect
                          x={x}
                          y={PAD_TOP + plotH - barHeight}
                          width={barW}
                          height={barHeight}
                          rx={4}
                          fill="none"
                          stroke={topColor}
                          strokeWidth={1.2}
                          strokeDasharray="3 2"
                          opacity={isDim ? 0.34 : 1}
                        />
                      ) : null}
                      {showTimeLabel(idx) ? (
                        <SvgText
                          x={cx}
                          y={CHART_HEIGHT - 5}
                          textAnchor="middle"
                          fill={isFocused ? palette.textPrimary : palette.textMuted}
                          fontSize={10}
                          fontWeight={isFocused ? '700' : '500'}>
                          {formatChartTickLabel(pt.endTime, interval)}
                        </SvgText>
                      ) : null}
                    </React.Fragment>
                  );
                })
              ) : (
                <>
                  {focusedCoord ? (
                    <Line
                      x1={focusedCoord.x}
                      y1={PAD_TOP}
                      x2={focusedCoord.x}
                      y2={PAD_TOP + plotH}
                      stroke={splitLines ? palette.textSecondary : primaryLineColor}
                      strokeWidth={1}
                      strokeDasharray="2 2"
                    />
                  ) : null}
                  {lines.map(({key, color, paths}) => (
                    <React.Fragment key={key}>
                      {!splitLines && paths.areaPath ? (
                        <Path d={paths.areaPath} fill="url(#overviewStatArea)" />
                      ) : null}
                      {paths.linePath ? (
                        <Path
                          d={paths.linePath}
                          stroke={color}
                          strokeWidth={2.4}
                          fill="none"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      ) : null}
                      {paths.partialLinePath ? (
                        <Path
                          d={paths.partialLinePath}
                          stroke={color}
                          strokeWidth={2.4}
                          fill="none"
                          strokeDasharray="4 3"
                          strokeOpacity={0.78}
                        />
                      ) : null}
                      {paths.coords.map((coord, idx) => (
                        <Circle
                          key={idx}
                          cx={coord.x}
                          cy={coord.y}
                          r={activeBucketIndex === idx ? 4.8 : 2.8}
                          fill={points[idx].partial ? palette.bgCard : color}
                          stroke={points[idx].partial ? color : palette.bgCard}
                          strokeWidth={points[idx].partial ? 2 : 1.5}
                        />
                      ))}
                    </React.Fragment>
                  ))}
                  {timeline.map((coord, idx) => {
                    const isFocused = activeBucketIndex === idx;
                    if (!showTimeLabel(idx)) return null;
                    return (
                      <SvgText
                        key={idx}
                        x={Math.min(coord.x, chartWidth - 15)}
                        y={CHART_HEIGHT - 5}
                        textAnchor="middle"
                        fill={isFocused ? palette.textPrimary : palette.textMuted}
                        fontSize={10}
                        fontWeight={isFocused ? '700' : '500'}>
                        {formatChartTickLabel(coord.endTime, interval)}
                      </SvgText>
                    );
                  })}
                </>
              )}

              {/* Average dashed reference line */}
              {avgLineY !== null ? (
                <>
                  <Line
                    x1={padLeft}
                    y1={avgLineY}
                    x2={chartWidth - PAD_RIGHT}
                    y2={avgLineY}
                    stroke={palette.textSecondary}
                    strokeOpacity={0.55}
                    strokeWidth={1.2}
                    strokeDasharray="4 3"
                  />
                  <Rect
                    x={avgBadgeRight - avgBadgeWidth}
                    y={avgBadgeY}
                    width={avgBadgeWidth}
                    height={14}
                    rx={4}
                    fill={palette.bgCard}
                    opacity={0.92}
                  />
                  <SvgText
                    x={avgBadgeRight - 4}
                    y={avgBadgeY + 10.5}
                    textAnchor="end"
                    fill={palette.textSecondary}
                    fontSize={9}
                    fontWeight="700">
                    {avgLabelText}
                  </SvgText>
                </>
              ) : null}
            </Svg>

            {/* Native Pressable hit columns overlay: responsive taps without hijacking parent vertical scroll */}
            <View
              pointerEvents="box-none"
              style={[
                styles.touchOverlay,
                {
                  left: padLeft,
                  right: PAD_RIGHT,
                  top: PAD_TOP,
                  bottom: 0,
                },
              ]}>
              {points.map((pt, idx) => (
                <Pressable
                  key={`hit-${pt.endTime}-${idx}`}
                  accessibilityRole="button"
                  accessibilityState={{selected: activeBucketIndex === idx}}
                  accessibilityLabel={t('components.overviewChart.bucketA11y', {
                    label: bucketLabel(pt),
                    unit,
                    value: formatNumber(pt.value, 'compact', locale, compactNumberStylePreference),
                  })}
                  onPress={() => handleToggleBucket(idx)}
                  style={styles.touchColumn}
                />
              ))}
            </View>
          </>
        )}
      </View>

      <View style={styles.footRow}>
        <Text style={[styles.footItem, {color: palette.textMuted}]} numberOfLines={1}>
          {t('components.overviewChart.footPeak')}{' '}
          <Text style={[styles.footStrong, {color: palette.textSecondary}]}>
            {formatNumber(peak, 'compact', locale, compactNumberStylePreference)}
          </Text>
        </Text>
        <Text style={[styles.footItem, {color: palette.textMuted}]} numberOfLines={1}>
          {t('components.overviewChart.footAvg')}{' '}
          <Text style={[styles.footStrong, {color: palette.textSecondary}]}>
            {formatNumber(average, 'compact', locale, compactNumberStylePreference)}
          </Text>
        </Text>
        <Text style={[styles.footItem, {color: palette.textMuted}]} numberOfLines={1}>
          {t('components.overviewChart.footLatest')}{' '}
          <Text style={[styles.footStrong, {color: palette.textSecondary}]}>
            {formatNumber(latest, 'compact', locale, compactNumberStylePreference)}
          </Text>
          {latestDelta ? (
            <Text
              style={[
                styles.footDelta,
                {color: latestDelta.isPositive ? palette.success : palette.warning},
              ]}>
              {' '}
              ({latestDelta.label})
            </Text>
          ) : null}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingTop: 15,
    paddingBottom: 13,
    gap: 11,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  metricSummary: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  labelScopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  metricLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  scopeChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    flexShrink: 0,
  },
  scopeChipText: {
    fontSize: 10,
    fontWeight: '700',
  },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    flexWrap: 'wrap',
  },
  metricTotal: {
    flexShrink: 1,
    fontSize: 23,
    fontWeight: '700',
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
  shareNote: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  intervalWrap: {
    flexShrink: 0,
  },
  pillsRow: {
    gap: 6,
    paddingRight: SPACING.xs,
  },
  statPill: {
    minHeight: 30,
    paddingHorizontal: 11,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  inspectorBar: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  inspectorLeft: {
    gap: 2,
  },
  inspectorTime: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  inspectorTotal: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  inspectorHint: {
    fontSize: 11,
    fontWeight: '600',
    flexShrink: 1,
  },
  inspectorRight: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: 8,
    flexShrink: 1,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  legendDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  legendText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  chartBox: {
    height: CHART_HEIGHT,
    width: '100%',
    justifyContent: 'center',
    position: 'relative',
  },
  touchOverlay: {
    position: 'absolute',
    flexDirection: 'row',
  },
  touchColumn: {
    flex: 1,
    height: '100%',
  },
  chartOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyChartText: {
    fontSize: 13,
    textAlign: 'center',
  },
  footRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    paddingTop: 2,
  },
  footItem: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  footStrong: {
    fontWeight: '600',
  },
  footDelta: {
    fontWeight: '700',
  },
});
