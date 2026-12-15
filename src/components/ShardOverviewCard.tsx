import * as Haptics from 'expo-haptics';
import React, {useMemo} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import {formatNumber} from '@core/format';
import {formatCompactTick} from '@core/overview-metrics';
import {getShardColor, getShardSoftColor} from '@core/shard-palette';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {RADIUS, SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

export interface ShardOverviewItem {
  shard: string;
  gameTick: number | null;
  cpuAllocated: number;
  totalAccountCpu: number;
  roomCount: number;
  creepCount: number;
  tickDurationMs: number | null;
  users: number | null;
  liveCpu: number | null;
  liveBucket: number | null;
  isActive: boolean;
}

interface ShardOverviewCardProps {
  shards: readonly ShardOverviewItem[];
  totalAccountCpu: number;
  selectedShard: string;
  shardColorMap: Readonly<Record<string, string>>;
  onSelectShard: (shard: string) => void;
}

export function ShardOverviewCard({
  shards,
  totalAccountCpu,
  selectedShard,
  shardColorMap,
  onSelectShard,
}: ShardOverviewCardProps) {
  const {palette} = useTheme();
  const {t, locale} = useAppTranslation();

  const orderedShardNames = useMemo(() => shards.map(s => s.shard), [shards]);

  const {visibleShards, inactiveShards} = useMemo(() => {
    const active = shards.filter(s => s.isActive);
    const inactive = shards.filter(s => !s.isActive);
    if (active.length === 0) {
      return {visibleShards: [...shards], inactiveShards: [] as ShardOverviewItem[]};
    }
    return {visibleShards: active, inactiveShards: inactive};
  }, [shards]);

  const allocatedSum = useMemo(
    () => visibleShards.reduce((acc, s) => acc + Math.max(0, s.cpuAllocated), 0),
    [visibleShards],
  );
  const cpuDenominator = totalAccountCpu > 0 ? totalAccountCpu : allocatedSum;

  const barSegments = useMemo(() => {
    const byCpu = visibleShards.filter(s => s.cpuAllocated > 0);
    if (byCpu.length > 0) {
      return byCpu.map(s => ({
        shard: s.shard,
        weight: s.cpuAllocated,
        color: getShardColor(s.shard, palette.appearance, shardColorMap),
      }));
    }
    return visibleShards.map(s => ({
      shard: s.shard,
      weight: Math.max(1, s.roomCount),
      color: getShardColor(s.shard, palette.appearance, shardColorMap),
    }));
  }, [palette.appearance, shardColorMap, visibleShards]);

  const selectedItem = useMemo(
    () => (selectedShard !== 'all' ? shards.find(s => s.shard === selectedShard) ?? null : null),
    [selectedShard, shards],
  );

  const headerRightText = useMemo(() => {
    if (selectedItem) {
      if (cpuDenominator > 0 && selectedItem.cpuAllocated > 0) {
        const pct = Math.round((selectedItem.cpuAllocated / cpuDenominator) * 100);
        return t('components.shardOverview.focusedShardSummary', {
          shard: selectedItem.shard,
          pct,
        });
      }
      return t('components.shardOverview.focusedShardOnly', {shard: selectedItem.shard});
    }
    return t('components.shardOverview.activeShardsCount', {count: visibleShards.length});
  }, [cpuDenominator, selectedItem, t, visibleShards.length]);

  const handleToggleShard = (shard: string) => {
    void Haptics.selectionAsync();
    onSelectShard(selectedShard === shard ? 'all' : shard);
  };

  const handleResetFilter = () => {
    if (selectedShard === 'all') return;
    void Haptics.selectionAsync();
    onSelectShard('all');
  };

  return (
    <View style={[styles.card, {backgroundColor: palette.bgCard}]}>
      <View style={styles.headerRow}>
        <Text style={[styles.headerTitle, {color: palette.textSecondary}]} numberOfLines={1}>
          {cpuDenominator > 0
            ? t('components.shardOverview.quotaTitle', {
                cpu: formatNumber(cpuDenominator, 'full', locale),
              })
            : t('components.shardOverview.quotaTitleNoLimit')}
        </Text>
        <Text style={[styles.headerMeta, {color: palette.textPrimary}]} numberOfLines={1}>
          {headerRightText}
        </Text>
      </View>

      {barSegments.length > 0 ? (
        <View style={[styles.stackedTrack, {backgroundColor: palette.progressTrack}]}>
          {barSegments.map(seg => {
            const isDimmed = selectedShard !== 'all' && selectedShard !== seg.shard;
            return (
              <Pressable
                key={seg.shard}
                accessibilityRole="button"
                accessibilityLabel={t('components.shardOverview.toggleShardA11y', {shard: seg.shard})}
                accessibilityState={{selected: selectedShard === seg.shard}}
                onPress={() => handleToggleShard(seg.shard)}
                style={[
                  styles.stackedSegment,
                  {
                    flex: seg.weight,
                    backgroundColor: seg.color,
                    opacity: isDimmed ? 0.24 : 1,
                  },
                ]}
              />
            );
          })}
        </View>
      ) : null}

      <View style={styles.rowsContainer}>
        {visibleShards.map(item => {
          const isSelected = selectedShard === item.shard;
          const isDimmed = selectedShard !== 'all' && !isSelected;
          const shardColor = getShardColor(item.shard, palette.appearance, shardColorMap);
          const shardSoft = getShardSoftColor(item.shard, palette.appearance, orderedShardNames);
          const sharePct =
            cpuDenominator > 0 ? Math.round((item.cpuAllocated / cpuDenominator) * 100) : null;

          const subText =
            item.roomCount > 0
              ? item.users !== null
                ? t('components.shardOverview.rowRoomsCreepsPlayers', {
                    rooms: item.roomCount,
                    creeps: item.creepCount,
                    players: formatNumber(item.users, 'full', locale),
                  })
                : t('components.shardOverview.rowRoomsCreeps', {
                    rooms: item.roomCount,
                    creeps: item.creepCount,
                  })
              : item.users !== null
                ? t('components.shardOverview.rowNoRoomsPlayers', {
                    players: formatNumber(item.users, 'full', locale),
                  })
                : t('screens.overview.noRooms');

          const hasLiveCpu = item.liveCpu !== null;
          const cpuPrimaryText = hasLiveCpu
            ? t('components.shardOverview.rowCpuLive', {
                used: item.liveCpu!.toFixed(1),
                limit: item.cpuAllocated > 0 ? item.cpuAllocated : '—',
              })
            : t('components.shardOverview.rowCpuQuota', {
                cpu: formatNumber(item.cpuAllocated, 'full', locale),
              });

          const cpuSecondaryText =
            item.liveBucket !== null
              ? t('components.shardOverview.rowBucket', {
                  value: formatNumber(item.liveBucket, 'full', locale),
                })
              : sharePct !== null
                ? `${sharePct}%`
                : '—';

          const speedText =
            item.tickDurationMs !== null
              ? `${(item.tickDurationMs / 1000).toFixed(2)}${t('components.shardOverview.speedUnit')}`
              : '—';

          return (
            <Pressable
              key={item.shard}
              accessibilityRole="button"
              accessibilityLabel={t('components.shardOverview.toggleShardA11y', {shard: item.shard})}
              accessibilityState={{selected: isSelected}}
              onPress={() => handleToggleShard(item.shard)}
              style={({pressed}) => [
                styles.shardRow,
                {
                  backgroundColor: isSelected
                    ? shardSoft
                    : pressed
                      ? palette.bgPressed
                      : 'transparent',
                  borderColor: isSelected ? shardColor : 'transparent',
                  opacity: isDimmed ? 0.45 : 1,
                },
              ]}>
              <View style={styles.rowLeft}>
                <View style={[styles.shardDot, {backgroundColor: shardColor}]} />
                <View style={styles.rowMain}>
                  <View style={styles.nameLine}>
                    <Text style={[styles.shardName, {color: palette.textPrimary}]} numberOfLines={1}>
                      {item.shard}
                    </Text>
                    {item.gameTick !== null ? (
                      <Text style={[styles.tickText, {color: palette.textMuted}]} numberOfLines={1}>
                        {formatCompactTick(item.gameTick)}
                      </Text>
                    ) : null}
                  </View>
                  <Text style={[styles.subText, {color: palette.textMuted}]} numberOfLines={1}>
                    {subText}
                  </Text>
                </View>
              </View>

              <View style={styles.rowRight}>
                <View style={styles.cpuCol}>
                  <Text style={[styles.cpuVal, {color: palette.textPrimary}]} numberOfLines={1}>
                    {cpuPrimaryText}
                  </Text>
                  <Text style={[styles.cpuSub, {color: palette.textMuted}]} numberOfLines={1}>
                    {cpuSecondaryText}
                  </Text>
                </View>
                <View style={[styles.speedPill, {backgroundColor: palette.bgMuted}]}>
                  <Text style={[styles.speedText, {color: palette.textSecondary}]} numberOfLines={1}>
                    {speedText}
                  </Text>
                </View>
              </View>
            </Pressable>
          );
        })}
      </View>

      {inactiveShards.length > 0 ? (
        <Text style={[styles.inactiveLine, {color: palette.textMuted}]} numberOfLines={1}>
          {t('components.shardOverview.inactiveShardsSummary', {
            count: inactiveShards.length,
            shards: inactiveShards.map(s => s.shard).join(', '),
          })}
        </Text>
      ) : null}

      <View style={[styles.hintRow, {borderTopColor: palette.separator}]}>
        <Text style={[styles.hintText, {color: palette.textMuted}]} numberOfLines={1}>
          {selectedShard === 'all'
            ? t('components.shardOverview.filterHintAll')
            : t('components.shardOverview.filterHintSelected', {shard: selectedShard})}
        </Text>
        {selectedShard !== 'all' ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={handleResetFilter}
            style={({pressed}) => [{opacity: pressed ? 0.6 : 1}]}>
            <Text style={[styles.showAllText, {color: palette.accent}]}>
              {t('components.shardOverview.showAllBtn')}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: 14,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  headerTitle: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  headerMeta: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  stackedTrack: {
    height: 11,
    width: '100%',
    borderRadius: RADIUS.pill,
    overflow: 'hidden',
    flexDirection: 'row',
    gap: 3,
  },
  stackedSegment: {
    height: '100%',
    borderRadius: 4,
  },
  rowsContainer: {
    gap: 4,
  },
  shardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 9,
    paddingVertical: 8,
    marginHorizontal: -5,
    borderRadius: 11,
    borderCurve: 'continuous',
    borderWidth: 1,
    gap: 8,
  },
  rowLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minWidth: 0,
  },
  shardDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    flexShrink: 0,
  },
  rowMain: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  shardName: {
    fontSize: 14,
    fontWeight: '700',
  },
  tickText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  subText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flexShrink: 0,
  },
  cpuCol: {
    alignItems: 'flex-end',
    gap: 1,
  },
  cpuVal: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  cpuSub: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  speedPill: {
    minWidth: 52,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 7,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  speedText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  inactiveLine: {
    fontSize: 11,
    paddingHorizontal: 2,
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  hintText: {
    fontSize: 11,
    flex: 1,
  },
  showAllText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
});
