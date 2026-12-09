import * as Haptics from 'expo-haptics';
import {RefreshCw, Shield, Sparkles, X, Zap} from 'lucide-react-native';
import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  formatHits,
  formatNumber,
  formatOfficialStatLabel,
  formatPercent,
  formatStructureLabel,
  formatTicks,
} from '@core/format';
import type {RoomSummary} from '@core/overview';
import {ProgressBar} from '@/components/ProgressBar';
import {RADIUS, SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

interface RoomDetailModalProps {
  visible: boolean;
  room: RoomSummary | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRefresh: () => void;
}

export function RoomDetailModal({
  visible,
  room,
  loading,
  error,
  onClose,
  onRefresh,
}: RoomDetailModalProps) {
  const {palette} = useTheme();

  if (!room) return null;

  const structureEntries = Object.entries(room.structures).sort((a, b) => b[1] - a[1]);
  const statEntries = Object.entries(room.officialStats).filter(([, v]) => Number(v) > 0);
  const resourceEntries = Object.entries(room.resources)
    .filter(([, v]) => Number(v) > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 8);

  const energyPct = room.energyCapacity > 0 ? (room.energyAvailable / room.energyCapacity) * 100 : 0;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}>
      <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top', 'bottom']}>
        <View style={[styles.header, {borderBottomColor: palette.border, backgroundColor: palette.bgElevated}]}>
          <View style={styles.headerTitleWrap}>
            <View style={styles.titleRow}>
              <Text style={[styles.roomTitle, {color: palette.textPrimary}]}>{room.name}</Text>
              <View style={[styles.badge, {backgroundColor: palette.accentSoft}]}>
                <Text style={[styles.badgeText, {color: palette.accent}]}>{room.shard}</Text>
              </View>
              <View style={[styles.badge, {backgroundColor: palette.successSoft}]}>
                <Text style={[styles.badgeText, {color: palette.success}]}>RCL {room.rcl}</Text>
              </View>
            </View>
            <Text style={[styles.subtitle, {color: palette.textMuted}]}>
              {room.mineral?.type ? `矿物 ${room.mineral.type} (${formatNumber(room.mineral.amount)}) · ` : ''}
              {room.sources} 个能量源 · {room.creeps} 个自有 creep
            </Text>
          </View>

          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="刷新房间详情"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onRefresh();
              }}
              style={[styles.iconBtn, {backgroundColor: palette.bgMuted}]}>
              {loading ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : (
                <RefreshCw size={18} color={palette.textPrimary} />
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭"
              onPress={onClose}
              style={[styles.iconBtn, {backgroundColor: palette.bgMuted}]}>
              <X size={20} color={palette.textPrimary} />
            </Pressable>
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {error ? (
            <View style={[styles.errorBanner, {backgroundColor: palette.dangerSoft, borderColor: palette.danger}]}>
              <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
            </View>
          ) : null}

          <View style={[styles.card, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
            <View style={styles.cardHeader}>
              <Sparkles size={16} color={palette.accent} />
              <Text style={[styles.cardTitle, {color: palette.textPrimary}]}>控制器与能量</Text>
            </View>

            <View style={styles.metricBlock}>
              <View style={styles.rowBetween}>
                <Text style={[styles.label, {color: palette.textSecondary}]}>控制器升级进度</Text>
                <Text style={[styles.valueMono, {color: palette.textPrimary}]}>
                  {room.rcl >= 8
                    ? '已满级 (RCL 8)'
                    : `${formatNumber(room.progress)} / ${formatNumber(room.progressTotal)} (${formatPercent(room.progressPercent)})`}
                </Text>
              </View>
              <ProgressBar
                percent={room.rcl >= 8 ? 100 : room.progressPercent}
                color={room.rcl >= 8 ? palette.success : palette.accent}
                height={7}
              />
              <Text style={[styles.caption, {color: palette.textMuted}]}>
                降级倒计时：{formatTicks(room.ticksToDowngrade)} · 可用安全模式：{room.safeModeAvailable} 次
              </Text>
            </View>

            <View style={[styles.divider, {backgroundColor: palette.border}]} />

            <View style={styles.metricBlock}>
              <View style={styles.rowBetween}>
                <Text style={[styles.label, {color: palette.textSecondary}]}>母巢与扩展可用能量</Text>
                <Text style={[styles.valueMono, {color: palette.textPrimary}]}>
                  {formatNumber(room.energyAvailable, 'full')} / {formatNumber(room.energyCapacity, 'full')}
                </Text>
              </View>
              <ProgressBar percent={energyPct} color={palette.warning} height={7} />
            </View>

            <View style={styles.statGrid}>
              <View style={[styles.miniStat, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
                <Text style={[styles.miniLabel, {color: palette.textMuted}]}>仓库能量</Text>
                <Text style={[styles.miniValue, {color: palette.textPrimary}]}>
                  {formatNumber(room.storageEnergy)}
                </Text>
              </View>
              <View style={[styles.miniStat, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
                <Text style={[styles.miniLabel, {color: palette.textMuted}]}>终端能量</Text>
                <Text style={[styles.miniValue, {color: palette.textPrimary}]}>
                  {formatNumber(room.terminalEnergy)}
                </Text>
              </View>
              <View style={[styles.miniStat, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
                <Text style={[styles.miniLabel, {color: palette.textMuted}]}>建筑工地</Text>
                <Text style={[styles.miniValue, {color: palette.textPrimary}]}>{room.constructionSites}</Text>
              </View>
            </View>
          </View>

          <View style={[styles.card, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
            <View style={styles.cardHeader}>
              <Shield size={16} color={room.hostileCreeps > 0 ? palette.danger : palette.success} />
              <Text style={[styles.cardTitle, {color: palette.textPrimary}]}>防务与孵化</Text>
            </View>

            <View style={styles.statGrid}>
              <View style={[styles.miniStat, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
                <Text style={[styles.miniLabel, {color: palette.textMuted}]}>塔数量 / 最低能量</Text>
                <Text style={[styles.miniValue, {color: palette.textPrimary}]}>
                  {room.towerCount} / {room.towerMinEnergy ?? '—'}
                </Text>
              </View>
              <View style={[styles.miniStat, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
                <Text style={[styles.miniLabel, {color: palette.textMuted}]}>城墙最低耐久</Text>
                <Text style={[styles.miniValue, {color: palette.textPrimary}]}>
                  {formatHits(room.minRampartHits)}
                </Text>
              </View>
              <View style={[styles.miniStat, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
                <Text style={[styles.miniLabel, {color: palette.textMuted}]}>建筑墙壁最低</Text>
                <Text style={[styles.miniValue, {color: palette.textPrimary}]}>
                  {formatHits(room.minWallHits)}
                </Text>
              </View>
            </View>

            {room.spawns.length > 0 ? (
              <View style={styles.spawnList}>
                {room.spawns.map(sp => (
                  <View
                    key={sp.name}
                    style={[styles.spawnRow, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
                    <Text style={[styles.spawnName, {color: palette.textPrimary}]}>母巢 · {sp.name}</Text>
                    <Text style={[styles.spawnState, {color: sp.spawning ? palette.accent : palette.textMuted}]}>
                      {sp.spawning ? `正在孵化 ${sp.spawning} (${sp.remainingTicks} tick)` : '空闲待命'}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>

          {statEntries.length > 0 ? (
            <View style={[styles.card, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
              <View style={styles.cardHeader}>
                <Zap size={16} color={palette.warning} />
                <Text style={[styles.cardTitle, {color: palette.textPrimary}]}>官方统计摘要</Text>
              </View>
              <View style={styles.chipGrid}>
                {statEntries.map(([key, val]) => (
                  <View
                    key={key}
                    style={[styles.chipItem, {backgroundColor: palette.bgInput, borderColor: palette.border}]}>
                    <Text style={[styles.miniLabel, {color: palette.textMuted}]}>
                      {formatOfficialStatLabel(key)}
                    </Text>
                    <Text style={[styles.miniValue, {color: palette.textPrimary}]}>{formatNumber(val)}</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {structureEntries.length > 0 || resourceEntries.length > 0 ? (
            <View style={[styles.card, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
              <Text style={[styles.cardTitle, {color: palette.textPrimary, marginBottom: SPACING.sm}]}>
                建筑与库存分布
              </Text>
              {structureEntries.length > 0 ? (
                <View style={styles.tagWrap}>
                  {structureEntries.map(([key, count]) => (
                    <View
                      key={key}
                      style={[styles.tag, {backgroundColor: palette.bgMuted, borderColor: palette.border}]}>
                      <Text style={[styles.tagText, {color: palette.textSecondary}]}>
                        {formatStructureLabel(key)} × {count}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
              {resourceEntries.length > 0 ? (
                <View style={[styles.tagWrap, {marginTop: SPACING.sm}]}>
                  {resourceEntries.map(([res, amount]) => (
                    <View
                      key={res}
                      style={[styles.tag, {backgroundColor: palette.accentSoft, borderColor: `${palette.accent}44`}]}>
                      <Text style={[styles.tagText, {color: palette.accent}]}>
                        {res}: {formatNumber(amount)}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
  },
  headerTitleWrap: {
    flex: 1,
    marginRight: SPACING.md,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  roomTitle: {
    fontSize: 20,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  subtitle: {
    fontSize: 13,
    marginTop: 3,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    padding: SPACING.lg,
    gap: SPACING.md,
    paddingBottom: 36,
  },
  errorBanner: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '500',
  },
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  metricBlock: {
    gap: 8,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
  },
  valueMono: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  caption: {
    fontSize: 12,
  },
  divider: {
    height: 1,
    width: '100%',
  },
  statGrid: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  miniStat: {
    flex: 1,
    padding: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 4,
  },
  miniLabel: {
    fontSize: 11,
    fontWeight: '500',
  },
  miniValue: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  spawnList: {
    gap: 6,
  },
  spawnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  spawnName: {
    fontSize: 13,
    fontWeight: '600',
  },
  spawnState: {
    fontSize: 12,
    fontWeight: '500',
  },
  chipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  chipItem: {
    width: '48%',
    padding: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 3,
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tag: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  tagText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
