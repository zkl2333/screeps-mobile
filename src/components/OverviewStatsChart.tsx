import * as Haptics from 'expo-haptics';
import React, {useMemo, useState} from 'react';
import {ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import Svg, {Defs, Line, LinearGradient, Path, Stop} from 'react-native-svg';

import {formatNumber, formatOfficialStatLabel} from '@core/format';
import {
  OFFICIAL_STAT_KEYS,
  buildChartPaths,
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

const INTERVAL_OPTIONS: ReadonlyArray<SegmentOption<IntervalKey>> = [
  {value: '8', label: '1h'},
  {value: '180', label: '24h'},
  {value: '1440', label: '7d'},
];

interface OverviewStatsChartProps {
  series: NormalizedStatSeries | null;
  statName: OfficialStatKey;
  interval: OverviewInterval;
  loading: boolean;
  error: string | null;
  onChangeStat: (statName: OfficialStatKey) => void;
  onChangeInterval: (interval: OverviewInterval) => void;
}

export function OverviewStatsChart({
  series,
  statName,
  interval,
  loading,
  error,
  onChangeStat,
  onChangeInterval,
}: OverviewStatsChartProps) {
  const {t, locale} = useAppTranslation();
  const {palette} = useTheme();
  const [chartWidth, setChartWidth] = useState(320);
  const chartHeight = 148;

  const paths = useMemo(
    () =>
      buildChartPaths(series?.points ?? [], chartWidth, chartHeight, {
        top: 12,
        right: 8,
        bottom: 12,
        left: 8,
      }),
    [chartHeight, chartWidth, series?.points],
  );

  const startLabel = useMemo(() => {
    const pts = series?.points ?? [];
    if (pts.length === 0) return '—';
    return formatChartTickLabel(pts[0].endTime, interval);
  }, [interval, series?.points]);

  const endLabel = useMemo(() => {
    const pts = series?.points ?? [];
    if (pts.length === 0) return '—';
    return formatChartTickLabel(pts[pts.length - 1].endTime, interval);
  }, [interval, series?.points]);

  return (
    <View style={[styles.card, {backgroundColor: palette.bgCard}]}>
      <View style={styles.topRow}>
        <View style={styles.metricSummary}>
          <Text style={[styles.metricLabel, {color: palette.textSecondary}]}>
            {formatOfficialStatLabel(statName, locale)}
          </Text>
          <Text style={[styles.metricTotal, {color: palette.textPrimary}]}>
            {series ? formatNumber(series.total, 'compact', locale) : '—'}
          </Text>
        </View>

        <View style={styles.intervalWrap}>
          <SegmentedControl
            size="compact"
            options={INTERVAL_OPTIONS}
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

      <View
        style={styles.chartBox}
        onLayout={e => {
          const w = Math.round(e.nativeEvent.layout.width);
          if (w > 20 && Math.abs(w - chartWidth) > 2) {
            setChartWidth(w);
          }
        }}>
        {loading && !series?.points.length ? (
          <View style={styles.chartOverlay}>
            <ActivityIndicator size="small" color={palette.accent} />
          </View>
        ) : error && !series?.points.length ? (
          <View style={styles.chartOverlay}>
            <Text style={[styles.emptyChartText, {color: palette.danger}]}>{error}</Text>
          </View>
        ) : !series || series.points.length === 0 ? (
          <View style={styles.chartOverlay}>
            <Text style={[styles.emptyChartText, {color: palette.textMuted}]}>
              {t('components.overviewChart.emptyData')}
            </Text>
          </View>
        ) : (
          <Svg width={chartWidth} height={chartHeight}>
            <Defs>
              <LinearGradient id="overviewStatArea" x1="0" y1="0" x2="0" y2="1">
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

            {paths.areaPath ? <Path d={paths.areaPath} fill="url(#overviewStatArea)" /> : null}
            {paths.linePath ? (
              <Path
                d={paths.linePath}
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
        <Text style={[styles.axisText, {color: palette.textMuted}]}>{startLabel}</Text>
        <Text style={[styles.axisText, {color: palette.textSecondary}]}>
          {t('components.overviewChart.peakAvg', {
            peak: formatNumber(series?.peak ?? 0, 'compact', locale),
            avg: formatNumber(series?.average ?? 0, 'compact', locale),
          })}
        </Text>
        <Text style={[styles.axisText, {color: palette.textMuted}]}>{endLabel}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  metricSummary: {
    flex: 1,
    gap: 2,
  },
  metricLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  metricTotal: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  intervalWrap: {
    width: 146,
  },
  pillsRow: {
    gap: 6,
    paddingRight: SPACING.xs,
  },
  statPill: {
    minHeight: 32,
    paddingHorizontal: 11,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  chartBox: {
    height: 148,
    width: '100%',
    justifyContent: 'center',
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
  axisRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  axisText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
});
