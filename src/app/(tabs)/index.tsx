import {FlashList} from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import {
  Activity,
  ChevronRight,
  Coins,
  Cpu,
  Layers,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react-native';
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
import {ProgressBar} from '@/components/ProgressBar';
import {RoomDetailModal} from '@/components/RoomDetailModal';
import {StatusPill, type ConnectionBadgeTone} from '@/components/StatusPill';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {RADIUS, SPACING} from '@/theme/tokens';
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
    if (wsStatus.authenticated) return {tone: 'live', label: 'WS 已连接'};
    if (wsStatus.connected || wsStatus.reconnectAttempts > 0) return {tone: 'connecting', label: 'WS 重连中'};
    return {tone: 'offline', label: 'WS 未连接'};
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
    const items = [{shard: 'all', label: `全部 (${rooms.length})`}];
    for (const [shard, count] of [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      items.push({shard, label: `${shard} (${count})`});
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

  const renderHeader = () => (
    <View style={styles.headerSections}>
      {mode === 'demo' ? (
        <View style={[styles.demoBanner, {backgroundColor: palette.violetSoft, borderColor: `${palette.violet}44`}]}>
          <View style={styles.demoTextWrap}>
            <Text style={[styles.demoTitle, {color: palette.violet}]}>演示模式运行中</Text>
            <Text style={[styles.demoSubtitle, {color: palette.textSecondary}]}>
              当前展示本地多 shard 模拟数据，可随时接入官方 Auth Token
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync();
              switchServerOrAccount();
            }}
            style={[styles.demoSwitchBtn, {backgroundColor: palette.bgCard, borderColor: palette.borderStrong}]}>
            <Text style={[styles.demoSwitchText, {color: palette.textPrimary}]}>去登录</Text>
          </Pressable>
        </View>
      ) : null}

      {error ? (
        <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft, borderColor: palette.danger}]}>
          <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.kpiGrid}>
        <View style={[styles.kpiCard, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
          <View style={styles.kpiTop}>
            <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>GCL 等级</Text>
            <Sparkles size={15} color={palette.accent} />
          </View>
          <Text style={[styles.kpiValue, {color: palette.textPrimary}]}>GCL {gcl.level}</Text>
          <ProgressBar percent={gcl.progressPercent} color={palette.accent} height={5} />
          <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
            {formatPercent(gcl.progressPercent)} · {formatNumber(gcl.points)} pts
          </Text>
        </View>

        <View style={[styles.kpiCard, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
          <View style={styles.kpiTop}>
            <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>GPL 等级</Text>
            <Layers size={15} color={palette.violet} />
          </View>
          <Text style={[styles.kpiValue, {color: palette.textPrimary}]}>GPL {gpl.level}</Text>
          <ProgressBar percent={gpl.progressPercent} color={palette.violet} height={5} />
          <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
            {formatPercent(gpl.progressPercent)} · {formatNumber(gpl.points)} pwr
          </Text>
        </View>

        <View style={[styles.kpiCard, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
          <View style={styles.kpiTop}>
            <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>Credits</Text>
            <Coins size={15} color={palette.warning} />
          </View>
          <Text style={[styles.kpiValue, {color: palette.textPrimary}]}>
            {formatNumber(overview?.account.money ?? 0)}
          </Text>
          <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
            能量采集 {formatNumber(overview?.userOverviewTotals.energyHarvested ?? 0)}
          </Text>
        </View>

        <View style={[styles.kpiCard, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
          <View style={styles.kpiTop}>
            <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>全局 CPU & 桶</Text>
            <Cpu size={15} color={palette.success} />
          </View>
          <Text style={[styles.kpiValue, {color: palette.textPrimary}]}>
            {cpuSummary.hasLive ? `${cpuSummary.totalCpu.toFixed(1)}` : '—'}
            <Text style={[styles.kpiUnit, {color: palette.textMuted}]}> / {cpuSummary.totalLimit}</Text>
          </Text>
          <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
            最小桶 {cpuSummary.minBucket !== null ? formatNumber(cpuSummary.minBucket, 'full') : '等待 WS'}
          </Text>
        </View>
      </View>

      <View style={styles.sectionBlock}>
        <View style={styles.sectionTitleRow}>
          <View style={styles.sectionTitleLeft}>
            <Activity size={16} color={palette.accent} />
            <Text style={[styles.sectionTitle, {color: palette.textPrimary}]}>分片实时状态</Text>
          </View>
          <Text style={[styles.sectionMeta, {color: palette.textMuted}]}>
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
            return (
              <View
                key={shardState.shard}
                style={[styles.shardCard, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
                <View style={styles.shardCardHead}>
                  <Text style={[styles.shardName, {color: palette.textPrimary}]}>{shardState.shard}</Text>
                  <Text style={[styles.shardTick, {color: palette.textMuted}]}>
                    {shardState.gameTick !== null ? `#${formatNumber(shardState.gameTick, 'full')}` : '—'}
                  </Text>
                </View>

                <View style={styles.shardMetricRow}>
                  <Text style={[styles.shardMetricLabel, {color: palette.textMuted}]}>CPU</Text>
                  <Text style={[styles.shardMetricVal, {color: palette.textPrimary}]}>
                    {shardState.cpu !== null ? shardState.cpu.toFixed(1) : '—'} / {shardState.cpuLimit ?? '—'}
                  </Text>
                </View>
                <ProgressBar
                  percent={cpuPct}
                  color={cpuPct > 85 ? palette.danger : cpuPct > 65 ? palette.warning : palette.accent}
                  height={4}
                />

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
        <View style={styles.sectionTitleRow}>
          <Text style={[styles.sectionTitle, {color: palette.textPrimary}]}>我的房间</Text>
          <Text style={[styles.sectionMeta, {color: palette.textMuted}]}>点击查看房间详情</Text>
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
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? palette.accent : palette.bgCard,
                    borderColor: active ? palette.accent : palette.border,
                  },
                ]}>
                <Text
                  style={[
                    styles.filterChipText,
                    {color: active ? palette.accentText : palette.textSecondary},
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

  const renderRoomItem = ({item}: {item: RoomSummary}) => {
    const energyPct = item.energyCapacity > 0 ? (item.energyAvailable / item.energyCapacity) * 100 : 0;
    const hasAlert = item.hostileCreeps > 0 || item.incomingNukes.count > 0;

    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          void Haptics.selectionAsync();
          openRoomDetail(item.name, item.shard);
        }}
        style={({pressed}) => [
          styles.roomCard,
          {
            backgroundColor: palette.bgCard,
            borderColor: hasAlert ? palette.danger : palette.border,
            opacity: pressed ? 0.88 : 1,
          },
        ]}>
        <View style={styles.roomCardHead}>
          <View style={styles.roomIdentity}>
            <Text style={[styles.roomName, {color: palette.textPrimary}]}>{item.name}</Text>
            <View style={[styles.pillTag, {backgroundColor: palette.accentSoft}]}>
              <Text style={[styles.pillTagText, {color: palette.accent}]}>{item.shard}</Text>
            </View>
            <View style={[styles.pillTag, {backgroundColor: palette.successSoft}]}>
              <Text style={[styles.pillTagText, {color: palette.success}]}>RCL {item.rcl}</Text>
            </View>
            {hasAlert ? (
              <View style={[styles.pillTag, {backgroundColor: palette.dangerSoft}]}>
                <ShieldAlert size={11} color={palette.danger} />
                <Text style={[styles.pillTagText, {color: palette.danger}]}>
                  {item.incomingNukes.count > 0
                    ? `核弹 ×${item.incomingNukes.count}`
                    : `敌情 ×${item.hostileCreeps}`}
                </Text>
              </View>
            ) : null}
          </View>
          <ChevronRight size={18} color={palette.textMuted} />
        </View>

        <View style={styles.roomProgressBlock}>
          <View style={styles.roomProgressLabels}>
            <Text style={[styles.roomSubLabel, {color: palette.textMuted}]}>控制器进度</Text>
            <Text style={[styles.roomSubVal, {color: palette.textSecondary}]}>
              {item.rcl >= 8 ? '已满级' : formatPercent(item.progressPercent)}
            </Text>
          </View>
          <ProgressBar
            percent={item.rcl >= 8 ? 100 : item.progressPercent}
            color={item.rcl >= 8 ? palette.success : palette.accent}
            height={5}
          />
        </View>

        <View style={styles.roomStatsRow}>
          <View style={styles.roomStatCell}>
            <Text style={[styles.roomStatLabel, {color: palette.textMuted}]}>母巢能量</Text>
            <Text style={[styles.roomStatVal, {color: palette.textPrimary}]}>
              {formatNumber(item.energyAvailable, 'full')} / {formatNumber(item.energyCapacity, 'full')}
            </Text>
            <ProgressBar percent={energyPct} color={palette.warning} height={3} />
          </View>

          <View style={styles.roomStatCell}>
            <Text style={[styles.roomStatLabel, {color: palette.textMuted}]}>仓库能量</Text>
            <Text style={[styles.roomStatVal, {color: palette.textPrimary}]}>
              {formatNumber(item.storageEnergy)}
            </Text>
          </View>

          <View style={styles.roomStatCell}>
            <Text style={[styles.roomStatLabel, {color: palette.textMuted}]}>creep / 塔</Text>
            <Text style={[styles.roomStatVal, {color: palette.textPrimary}]}>
              {item.creeps} / {item.towerCount}
            </Text>
          </View>
        </View>
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View style={[styles.topBar, {borderBottomColor: palette.border}]}>
        <View style={styles.topLeft}>
          <Text style={[styles.topTitle, {color: palette.textPrimary}]} numberOfLines={1}>
            {overview?.account.username ?? username ?? '指挥官'}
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
          style={[styles.refreshBtn, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
          {loading || refreshing ? (
            <ActivityIndicator size="small" color={palette.accent} />
          ) : (
            <RefreshCw size={18} color={palette.textPrimary} />
          )}
        </Pressable>
      </View>

      <FlashList
        data={filteredRooms}
        keyExtractor={item => `${item.shard}:${item.name}`}
        renderItem={renderRoomItem}
        ListHeaderComponent={renderHeader}
        ListEmptyComponent={
          <View style={[styles.emptyCard, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
            <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
              {loading ? '正在同步官方服务器数据…' : '当前筛选下暂无控制房间'}
            </Text>
            <Text style={[styles.emptyDesc, {color: palette.textMuted}]}>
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
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
  },
  topLeft: {
    flex: 1,
    gap: 6,
    marginRight: SPACING.md,
  },
  topTitle: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  topSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  serverBadge: {
    paddingHorizontal: 9,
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
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: Platform.OS === 'ios' ? 110 : 90,
  },
  headerSections: {
    gap: SPACING.lg,
    marginBottom: SPACING.md,
  },
  demoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  demoTextWrap: {
    flex: 1,
    gap: 2,
  },
  demoTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  demoSubtitle: {
    fontSize: 12,
  },
  demoSwitchBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    justifyContent: 'center',
  },
  demoSwitchText: {
    fontSize: 12,
    fontWeight: '700',
  },
  errorCard: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  kpiCard: {
    width: '48.7%',
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: 6,
  },
  kpiTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  kpiLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  kpiValue: {
    fontSize: 20,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  kpiUnit: {
    fontSize: 13,
    fontWeight: '600',
  },
  kpiSub: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  sectionBlock: {
    gap: SPACING.sm,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  sectionMeta: {
    fontSize: 12,
  },
  shardRow: {
    gap: SPACING.sm,
    paddingRight: SPACING.sm,
  },
  shardCard: {
    width: 184,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: 8,
  },
  shardCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shardName: {
    fontSize: 14,
    fontWeight: '700',
  },
  shardTick: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  shardMetricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shardMetricLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  shardMetricVal: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  shardFootRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shardFootText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  filterChips: {
    gap: SPACING.sm,
  },
  filterChip: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  roomCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  roomCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  pillTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  pillTagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  roomProgressBlock: {
    gap: 5,
  },
  roomProgressLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  roomSubLabel: {
    fontSize: 11,
  },
  roomSubVal: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  roomStatsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    paddingTop: 4,
  },
  roomStatCell: {
    flex: 1,
    gap: 3,
  },
  roomStatLabel: {
    fontSize: 11,
  },
  roomStatVal: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  emptyCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.xl,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptyDesc: {
    fontSize: 13,
    textAlign: 'center',
  },
});
