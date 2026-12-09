import {FlashList} from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import {ChevronRight, RefreshCw} from 'lucide-react-native';
import React, {useMemo} from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  computeGclProgress,
  computeGplProgress,
  formatBytes,
  formatNumber,
  formatPercent,
  formatUpdated,
} from '@core/format';
import type {RoomSummary} from '@core/overview';
import {SERVER_PRESETS} from '@core/screeps-routing';
import {AppIcon} from '@/components/AppIcon';
import {ProgressBar} from '@/components/ProgressBar';
import {RoomDetailModal} from '@/components/RoomDetailModal';
import {StatusPill, type ConnectionBadgeTone} from '@/components/StatusPill';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

export default function OverviewScreen() {
  const {palette} = useTheme();
  const mode = useAuthStore(s => s.mode);
  const serverPreset = useAuthStore(s => s.serverPreset);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const token = useAuthStore(s => s.token);
  const username = useAuthStore(s => s.username);
  const switchServerOrAccount = useAuthStore(s => s.switchServerOrAccount);

  const overview = useOverviewStore(s => s.overview);
  const loading = useOverviewStore(s => s.loading);
  const refreshing = useOverviewStore(s => s.refreshing);
  const error = useOverviewStore(s => s.error);
  const selectedShard = useOverviewStore(s => s.selectedShard);
  const selectedRoom = useOverviewStore(s => s.selectedRoom);
  const roomDetailLoading = useOverviewStore(s => s.roomDetailLoading);
  const roomDetailError = useOverviewStore(s => s.roomDetailError);
  const setSelectedShard = useOverviewStore(s => s.setSelectedShard);
  const openRoomDetail = useOverviewStore(s => s.openRoomDetail);
  const closeRoomDetail = useOverviewStore(s => s.closeRoomDetail);
  const refreshOverview = useOverviewStore(s => s.refreshOverview);
  const refreshRoomDetail = useOverviewStore(s => s.refreshRoomDetail);

  const wsStatus = useConsoleStore(s => s.wsStatus);
  const shardLiveStates = useConsoleStore(s => s.shardLiveStates);
  const recordShardTimes = useConsoleStore(s => s.recordShardTimes);

  const serverLabel = useMemo(() => {
    if (serverPreset === 'custom') return '自定义服';
    return SERVER_PRESETS.find(p => p.id === serverPreset)?.shortLabel ?? '正式服';
  }, [serverPreset]);

  const connectionBadge = useMemo<{tone: ConnectionBadgeTone; label: string}>(() => {
    if (mode === 'demo') return {tone: 'demo', label: '演示模式'};
    if (wsStatus.authenticated) return {tone: 'live', label: '已连接'};
    if (wsStatus.connected || wsStatus.reconnectAttempts > 0) return {tone: 'connecting', label: '重连中'};
    return {tone: 'offline', label: '未连接'};
  }, [mode, wsStatus.authenticated, wsStatus.connected, wsStatus.reconnectAttempts]);

  const gcl = useMemo(() => computeGclProgress(overview?.account.gcl ?? 0), [overview?.account.gcl]);
  const gpl = useMemo(() => computeGplProgress(overview?.account.power ?? 0), [overview?.account.power]);

  const cpuSummary = useMemo(() => {
    const active = shardLiveStates.filter(s => s.cpu !== null || s.bucket !== null);
    const totalCpu = active.reduce((acc, s) => acc + (s.cpu ?? 0), 0);
    const totalLimit = active.reduce((acc, s) => acc + (s.cpuLimit ?? 0), 0) || overview?.account.cpu || 0;
    const buckets = active.map(s => s.bucket).filter((b): b is number => b !== null);
    const minBucket = buckets.length > 0 ? Math.min(...buckets) : null;
    return {
      hasLive: active.some(s => s.cpu !== null),
      totalCpu,
      totalLimit,
      minBucket,
    };
  }, [overview?.account.cpu, shardLiveStates]);

  const shardFilterOptions = useMemo(() => {
    const rooms = overview?.rooms ?? [];
    const counts = new Map<string, number>();
    for (const r of rooms) {
      counts.set(r.shard, (counts.get(r.shard) || 0) + 1);
    }
    const items = [{shard: 'all', label: `全部 · ${rooms.length}`}];
    for (const [shard, count] of [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      items.push({shard, label: `${shard} · ${count}`});
    }
    return items;
  }, [overview?.rooms]);

  const filteredRooms = useMemo(() => {
    const rooms = overview?.rooms ?? [];
    if (selectedShard === 'all') return rooms;
    return rooms.filter(r => r.shard === selectedShard);
  }, [overview?.rooms, selectedShard]);

  const activeDetailRoom = useMemo(() => {
    if (!selectedRoom || !overview) return null;
    return (
      overview.rooms.find(r => r.name === selectedRoom.name && r.shard === selectedRoom.shard) ?? null
    );
  }, [overview, selectedRoom]);

  const handleRefresh = async (isPullToRefresh = false) => {
    if (mode === 'unauthenticated') return;
    if (!isPullToRefresh) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    await refreshOverview(
      {
        serverUrl,
        token: token ?? '',
        defaultShard,
        mode,
      },
      {isPullToRefresh},
    );
    const snap = useOverviewStore.getState().overview;
    if (snap?.shardTimes) {
      recordShardTimes(snap.shardTimes);
    }
  };

  const cpuRatio = cpuSummary.totalLimit > 0 ? cpuSummary.totalCpu / cpuSummary.totalLimit : 0;
  const cpuAccentColor =
    cpuRatio > 0.85 ? palette.danger : cpuRatio > 0.65 ? palette.warning : palette.accent;

  const renderHeader = () => (
    <View style={styles.headerSections}>
      <View style={styles.largeHeader}>
        <View style={styles.largeHeaderLeft}>
          <Text style={[styles.largeTitle, {color: palette.textPrimary}]} numberOfLines={1}>
            {overview?.account.username ?? username ?? '总览'}
          </Text>
          <View style={styles.topSubRow}>
            <View style={[styles.serverBadge, {backgroundColor: palette.bgMuted}]}>
              <Text style={[styles.serverBadgeText, {color: palette.textSecondary}]}>{serverLabel}</Text>
            </View>
            <StatusPill tone={connectionBadge.tone} label={connectionBadge.label} />
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="刷新总览"
          onPress={() => void handleRefresh(false)}
          style={({pressed}) => [
            styles.refreshBtn,
            {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
          ]}>
          {loading || refreshing ? (
            <ActivityIndicator size="small" color={palette.accent} />
          ) : (
            <AppIcon
              sf="arrow.clockwise"
              size={18}
              weight="semibold"
              color={palette.accent}
              fallback={<RefreshCw size={18} color={palette.accent} />}
            />
          )}
        </Pressable>
      </View>

      {mode === 'demo' ? (
        <View style={[styles.demoStrip, {backgroundColor: palette.bgCard}]}>
          <View style={[styles.demoDot, {backgroundColor: palette.accent}]} />
          <Text style={[styles.demoText, {color: palette.textSecondary}]} numberOfLines={1}>
            演示模式 · 正在展示本地多 shard 模拟数据
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync();
              switchServerOrAccount();
            }}
            style={({pressed}) => [styles.demoActionBtn, {opacity: pressed ? 0.6 : 1}]}>
            <Text style={[styles.demoActionText, {color: palette.accent}]}>登录</Text>
          </Pressable>
        </View>
      ) : null}

      {error ? (
        <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft}]}>
          <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.sectionBlock}>
        <Text style={[styles.sectionHeaderText, {color: palette.textSecondary}]}>帝国概况</Text>
        <View style={styles.kpiGrid}>
          <View style={[styles.kpiCard, {backgroundColor: palette.bgCard}]}>
            <Text style={[styles.kpiLabel, {color: palette.textSecondary}]}>GCL 等级</Text>
            <Text style={[styles.kpiValue, {color: palette.textPrimary}]}>Lv.{gcl.level}</Text>
            <ProgressBar percent={gcl.progressPercent} color={palette.accent} height={4} />
            <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
              {formatPercent(gcl.progressPercent)} · {formatNumber(gcl.points)}
            </Text>
          </View>

          <View style={[styles.kpiCard, {backgroundColor: palette.bgCard}]}>
            <Text style={[styles.kpiLabel, {color: palette.textSecondary}]}>GPL 等级</Text>
            <Text style={[styles.kpiValue, {color: palette.textPrimary}]}>Lv.{gpl.level}</Text>
            <ProgressBar percent={gpl.progressPercent} color={palette.accent} height={4} />
            <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
              {formatPercent(gpl.progressPercent)} · {formatNumber(gpl.points)} pwr
            </Text>
          </View>

          <View style={[styles.kpiCard, {backgroundColor: palette.bgCard}]}>
            <Text style={[styles.kpiLabel, {color: palette.textSecondary}]}>Credits</Text>
            <Text style={[styles.kpiValue, {color: palette.textPrimary}]}>
              {formatNumber(overview?.account.money ?? 0)}
            </Text>
            <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
              采集 {formatNumber(overview?.userOverviewTotals.energyHarvested ?? 0)}
            </Text>
          </View>

          <View style={[styles.kpiCard, {backgroundColor: palette.bgCard}]}>
            <Text style={[styles.kpiLabel, {color: palette.textSecondary}]}>全局 CPU</Text>
            <Text style={[styles.kpiValue, {color: palette.textPrimary}]}>
              {cpuSummary.hasLive ? cpuSummary.totalCpu.toFixed(1) : '—'}
              <Text style={[styles.kpiUnit, {color: palette.textMuted}]}>
                {' '}
                / {cpuSummary.totalLimit}
              </Text>
            </Text>
            {cpuSummary.hasLive && cpuSummary.totalLimit > 0 ? (
              <ProgressBar
                percent={cpuRatio * 100}
                color={cpuAccentColor}
                height={4}
              />
            ) : null}
            <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
              最小桶 {cpuSummary.minBucket !== null ? formatNumber(cpuSummary.minBucket, 'full') : '等待同步'}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.sectionBlock}>
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionHeaderText, {color: palette.textSecondary}]}>分片实时状态</Text>
          <Text style={[styles.sectionHeaderMeta, {color: palette.textMuted}]}>
            更新：{formatUpdated(overview?.collectedAt)}
          </Text>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.shardRow}>
          {(shardLiveStates.length > 0
            ? shardLiveStates
            : (overview?.shards ?? [defaultShard]).map(sh => ({
                shard: sh,
                cpu: null,
                cpuLimit: overview?.account.cpuShard?.[sh] ?? null,
                bucket: null,
                memory: null,
                memoryLimit: null,
                gameTick: overview?.shardTimes?.[sh] ?? null,
                lastWsAt: null,
                updatedAt: null,
              }))
          ).map(shardState => {
            const cpuPct =
              shardState.cpu !== null && shardState.cpuLimit
                ? (shardState.cpu / shardState.cpuLimit) * 100
                : 0;
            const barColor =
              cpuPct > 85 ? palette.danger : cpuPct > 65 ? palette.warning : palette.accent;
            return (
              <View key={shardState.shard} style={[styles.shardCard, {backgroundColor: palette.bgCard}]}>
                <View style={styles.shardCardHead}>
                  <Text style={[styles.shardName, {color: palette.textPrimary}]}>{shardState.shard}</Text>
                  <Text style={[styles.shardTick, {color: palette.textMuted}]}>
                    {shardState.gameTick !== null ? `#${formatNumber(shardState.gameTick, 'full')}` : '—'}
                  </Text>
                </View>

                <View style={styles.shardMetricRow}>
                  <Text style={[styles.shardMetricLabel, {color: palette.textSecondary}]}>CPU</Text>
                  <Text style={[styles.shardMetricVal, {color: palette.textPrimary}]}>
                    {shardState.cpu !== null ? shardState.cpu.toFixed(1) : '—'} / {shardState.cpuLimit ?? '—'}
                  </Text>
                </View>
                <ProgressBar percent={cpuPct} color={barColor} height={4} />

                <View style={styles.shardFootRow}>
                  <Text style={[styles.shardFootText, {color: palette.textSecondary}]}>
                    桶 {shardState.bucket !== null ? formatNumber(shardState.bucket, 'full') : '—'}
                  </Text>
                  <Text style={[styles.shardFootText, {color: palette.textMuted}]}>
                    Mem {formatBytes(shardState.memory)}
                  </Text>
                </View>
              </View>
            );
          })}
        </ScrollView>
      </View>

      <View style={styles.sectionBlock}>
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionHeaderText, {color: palette.textSecondary}]}>我的房间</Text>
          <Text style={[styles.sectionHeaderMeta, {color: palette.textMuted}]}>点按查看详情</Text>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterChips}>
          {shardFilterOptions.map(opt => {
            const active = selectedShard === opt.shard;
            return (
              <Pressable
                key={opt.shard}
                accessibilityRole="button"
                accessibilityState={{selected: active}}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSelectedShard(opt.shard);
                }}
                style={({pressed}) => [
                  styles.filterChip,
                  {
                    backgroundColor: active ? palette.accent : palette.bgMuted,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}>
                <Text
                  style={[
                    styles.filterChipText,
                    {color: active ? palette.accentText : palette.textPrimary},
                  ]}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );

  const renderRoomItem = ({item, index}: {item: RoomSummary; index: number}) => {
    const isFirst = index === 0;
    const isLast = index === filteredRooms.length - 1;
    const hasAlert = item.hostileCreeps > 0 || item.incomingNukes.count > 0;
    const controllerPct = item.rcl >= 8 ? 100 : item.progressPercent;

    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          void Haptics.selectionAsync();
          openRoomDetail(item.name, item.shard);
        }}
        style={({pressed}) => [
          styles.roomRow,
          {
            backgroundColor: pressed ? palette.bgPressed : palette.bgCard,
            borderTopLeftRadius: isFirst ? RADIUS.lg : 0,
            borderTopRightRadius: isFirst ? RADIUS.lg : 0,
            borderBottomLeftRadius: isLast ? RADIUS.lg : 0,
            borderBottomRightRadius: isLast ? RADIUS.lg : 0,
          },
        ]}>
        <View style={styles.roomTopRow}>
          <View style={styles.roomIdentity}>
            <Text style={[styles.roomName, {color: palette.textPrimary}]}>{item.name}</Text>
            <View style={[styles.metaChip, {backgroundColor: palette.bgMuted}]}>
              <Text style={[styles.metaChipText, {color: palette.textSecondary}]}>{item.shard}</Text>
            </View>
            <View style={[styles.metaChip, {backgroundColor: palette.bgMuted}]}>
              <Text style={[styles.metaChipText, {color: palette.textSecondary}]}>RCL {item.rcl}</Text>
            </View>
            {hasAlert ? (
              <View style={[styles.metaChip, {backgroundColor: palette.dangerSoft}]}>
                <Text style={[styles.metaChipText, {color: palette.danger}]}>
                  {item.incomingNukes.count > 0
                    ? `核弹 ×${item.incomingNukes.count}`
                    : `敌情 ×${item.hostileCreeps}`}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.roomTrailing}>
            <Text style={[styles.roomPct, {color: item.rcl >= 8 ? palette.success : palette.textSecondary}]}>
              {item.rcl >= 8 ? '满级' : formatPercent(item.progressPercent)}
            </Text>
            <AppIcon
              sf="chevron.right"
              size={13}
              weight="semibold"
              color={palette.textMuted}
              fallback={<ChevronRight size={16} color={palette.textMuted} />}
            />
          </View>
        </View>

        <ProgressBar
          percent={controllerPct}
          color={item.rcl >= 8 ? palette.success : palette.accent}
          height={3}
        />

        <View style={styles.roomSummaryLine}>
          <Text style={[styles.roomSummaryItem, {color: palette.textSecondary}]} numberOfLines={1}>
            母巢 {formatNumber(item.energyAvailable, 'full')}/{formatNumber(item.energyCapacity, 'full')}
          </Text>
          <Text style={[styles.roomSummarySep, {color: palette.textMuted}]}>·</Text>
          <Text style={[styles.roomSummaryItem, {color: palette.textSecondary}]} numberOfLines={1}>
            仓库 {formatNumber(item.storageEnergy)}
          </Text>
          <Text style={[styles.roomSummarySep, {color: palette.textMuted}]}>·</Text>
          <Text style={[styles.roomSummaryItem, {color: palette.textSecondary}]} numberOfLines={1}>
            creep {item.creeps} / 塔 {item.towerCount}
          </Text>
        </View>

        {!isLast ? (
          <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} />
        ) : null}
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <FlashList
        data={filteredRooms}
        extraData={`${selectedShard}:${filteredRooms.length}`}
        keyExtractor={item => `${item.shard}:${item.name}`}
        renderItem={renderRoomItem}
        ListHeaderComponent={renderHeader}
        ListEmptyComponent={
          <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
            <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
              {loading ? '正在同步官方服务器数据…' : '当前筛选下暂无控制房间'}
            </Text>
            <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
              {loading ? '正在拉取账号概况、shard 时间与房间摘要' : '下拉刷新或切换其他 shard 查看房间'}
            </Text>
          </View>
        }
        contentContainerStyle={styles.listContent}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleRefresh(true)}
            tintColor={palette.accent}
          />
        }
      />

      <RoomDetailModal
        visible={Boolean(activeDetailRoom)}
        room={activeDetailRoom}
        loading={roomDetailLoading}
        error={roomDetailError}
        onClose={closeRoomDetail}
        onRefresh={() => {
          if (activeDetailRoom && mode !== 'unauthenticated') {
            void refreshRoomDetail(
              {serverUrl, token: token ?? '', mode},
              activeDetailRoom.name,
              activeDetailRoom.shard,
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
    paddingTop: SPACING.sm,
    paddingBottom: Platform.OS === 'ios' ? 112 : 92,
  },
  headerSections: {
    gap: SPACING.xl,
    marginBottom: SPACING.sm,
  },
  largeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
    paddingTop: SPACING.xs,
  },
  largeHeaderLeft: {
    flex: 1,
    gap: 6,
  },
  largeTitle: {
    ...TYPOGRAPHY.largeTitle,
  },
  topSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    flexWrap: 'wrap',
  },
  serverBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  serverBadgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  refreshBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  demoStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingLeft: SPACING.md,
    paddingRight: SPACING.xs,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    gap: SPACING.sm,
  },
  demoDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  demoText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
  },
  demoActionBtn: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  demoActionText: {
    fontSize: 15,
    fontWeight: '600',
  },
  errorCard: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
  sectionBlock: {
    gap: SPACING.sm,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.xs,
  },
  sectionHeaderText: {
    ...TYPOGRAPHY.sectionHeader,
    paddingHorizontal: SPACING.xs,
  },
  sectionHeaderMeta: {
    ...TYPOGRAPHY.caption,
    fontVariant: ['tabular-nums'],
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  kpiCard: {
    width: '48.7%',
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.lg,
    gap: 8,
  },
  kpiLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  kpiValue: {
    fontSize: 25,
    fontWeight: '700',
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
  kpiUnit: {
    fontSize: 14,
    fontWeight: '600',
  },
  kpiSub: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  shardRow: {
    gap: SPACING.sm,
    paddingRight: SPACING.xs,
  },
  shardCard: {
    width: 184,
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.md,
    gap: 8,
  },
  shardCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shardName: {
    fontSize: 15,
    fontWeight: '700',
  },
  shardTick: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  shardMetricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shardMetricLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  shardMetricVal: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  shardFootRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shardFootText: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  filterChips: {
    gap: SPACING.sm,
  },
  filterChip: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipText: {
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  roomRow: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 14,
    paddingBottom: 14,
    borderCurve: 'continuous',
    gap: 9,
    position: 'relative',
  },
  roomTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  roomIdentity: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  roomName: {
    fontSize: 17,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  metaChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  metaChipText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  roomTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  roomPct: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  roomSummaryLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  roomSummaryItem: {
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  roomSummarySep: {
    fontSize: 13,
  },
  rowSeparator: {
    position: 'absolute',
    left: SPACING.lg,
    right: 0,
    bottom: 0,
    height: StyleSheet.hairlineWidth,
  },
  emptyCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.xl,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  emptyDesc: {
    fontSize: 13,
    textAlign: 'center',
  },
});
