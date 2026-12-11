import {usePathname, useRouter} from 'expo-router';
import {FlashList} from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import {ChevronRight, LayoutGrid, List, RefreshCw} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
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
import {getServerPresets} from '@core/screeps-routing';
import {AppIcon} from '@/components/AppIcon';
import {OverviewStatsChart} from '@/components/OverviewStatsChart';
import {PlayerBadge} from '@/components/PlayerBadge';
import {ProgressBar} from '@/components/ProgressBar';
import {RateLimitPill} from '@/components/RateLimitPill';
import {RoomDetailModal} from '@/components/RoomDetailModal';
import {RoomTerrainThumb} from '@/components/RoomTerrainThumb';
import {StatusPill, type ConnectionBadgeTone} from '@/components/StatusPill';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useOverviewStore, type RoomViewMode} from '@/stores/useOverviewStore';
import {useRateLimitStore} from '@/stores/useRateLimitStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

export default function OverviewScreen() {
  const {palette} = useTheme();
  const {t, locale} = useAppTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const isFocused = pathname === '/' || pathname === '/index';
  const {width: screenWidth} = useWindowDimensions();

  const mode = useAuthStore(s => s.mode);
  const serverPreset = useAuthStore(s => s.serverPreset);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const activeProfileId = useAuthStore(s => s.activeProfileId);
  const token = useAuthStore(s => s.token);
  const username = useAuthStore(s => s.username);
  const badge = useAuthStore(s => s.badge);
  const switchServerOrAccount = useAuthStore(s => s.switchServerOrAccount);

  const overview = useOverviewStore(s => s.overview);
  const loading = useOverviewStore(s => s.loading);
  const refreshing = useOverviewStore(s => s.refreshing);
  const error = useOverviewStore(s => s.error);
  const selectedShard = useOverviewStore(s => s.selectedShard);
  const roomViewMode = useOverviewStore(s => s.roomViewMode);
  const selectedRoom = useOverviewStore(s => s.selectedRoom);
  const roomDetailLoading = useOverviewStore(s => s.roomDetailLoading);
  const roomDetailError = useOverviewStore(s => s.roomDetailError);
  const statsSeries = useOverviewStore(s => s.statsSeries);
  const statsStatName = useOverviewStore(s => s.statsStatName);
  const statsInterval = useOverviewStore(s => s.statsInterval);
  const statsLoading = useOverviewStore(s => s.statsLoading);
  const statsError = useOverviewStore(s => s.statsError);

  const setSelectedShard = useOverviewStore(s => s.setSelectedShard);
  const setRoomViewMode = useOverviewStore(s => s.setRoomViewMode);
  const openRoomDetail = useOverviewStore(s => s.openRoomDetail);
  const closeRoomDetail = useOverviewStore(s => s.closeRoomDetail);
  const refreshOverview = useOverviewStore(s => s.refreshOverview);
  const refreshRoomDetail = useOverviewStore(s => s.refreshRoomDetail);
  const fetchStatsSeries = useOverviewStore(s => s.fetchStatsSeries);

  const wsStatus = useConsoleStore(s => s.wsStatus);
  const shardLiveStates = useConsoleStore(s => s.shardLiveStates);
  const accountTelemetry = useConsoleStore(s => s.accountTelemetry);
  const recordShardTimes = useConsoleStore(s => s.recordShardTimes);
  const rateLimitUnlockEpoch = useRateLimitStore(s => s.unlockEpoch);
  const lastHandledUnlockEpochRef = useRef(rateLimitUnlockEpoch);

  const gridColumns = screenWidth >= 700 ? 3 : 2;

  const serverLabel = useMemo(() => {
    if (serverPreset === 'custom') return t('screens.overview.serverCustom');
    return (
      getServerPresets(locale).find(p => p.id === serverPreset)?.shortLabel ??
      t('screens.overview.serverOfficial')
    );
  }, [locale, serverPreset, t]);

  const connectionBadge = useMemo<{tone: ConnectionBadgeTone; label: string}>(() => {
    if (mode === 'demo') return {tone: 'demo', label: t('screens.overview.statusDemo')};
    if (wsStatus.authenticated) return {tone: 'live', label: t('screens.overview.statusLive')};
    if (wsStatus.connected || wsStatus.reconnectAttempts > 0) {
      return {tone: 'connecting', label: t('screens.overview.statusReconnecting')};
    }
    return {tone: 'offline', label: t('screens.overview.statusOffline')};
  }, [mode, t, wsStatus.authenticated, wsStatus.connected, wsStatus.reconnectAttempts]);

  const gcl = useMemo(() => computeGclProgress(overview?.account.gcl ?? 0), [overview?.account.gcl]);
  const gpl = useMemo(() => computeGplProgress(overview?.account.power ?? 0), [overview?.account.power]);

  const cpuSummary = useMemo(() => {
    const active = shardLiveStates.filter(s => s.cpu !== null || s.bucket !== null);
    const hasShardBucket = active.some(s => s.bucket !== null);
    const hasShardCpu = active.some(s => s.cpu !== null);
    const accountQuota = overview?.account.cpu ?? 0;

    if (hasShardBucket || hasShardCpu) {
      const totalCpu = active.reduce((acc, s) => acc + (s.cpu ?? 0), 0);
      const totalLimit = active.reduce((acc, s) => acc + (s.cpuLimit ?? 0), 0) || accountQuota;
      const buckets = active.map(s => s.bucket).filter((b): b is number => b !== null);
      const minBucket = buckets.length > 0 ? Math.min(...buckets) : null;
      return {
        mode: 'per-shard' as const,
        hasLive: hasShardCpu,
        totalCpu,
        totalLimit,
        minBucket,
        accountQuota,
        accountMemory: accountTelemetry.memory,
      };
    }

    return {
      mode: 'account' as const,
      hasLive: accountTelemetry.cpu !== null,
      totalCpu: accountTelemetry.cpu ?? 0,
      totalLimit: accountQuota,
      minBucket: accountTelemetry.bucket,
      accountQuota,
      accountMemory: accountTelemetry.memory,
    };
  }, [accountTelemetry.bucket, accountTelemetry.cpu, accountTelemetry.memory, overview?.account.cpu, shardLiveStates]);

  const shardCards = useMemo(() => {
    const names = new Set<string>();
    for (const sh of overview?.shards ?? []) names.add(sh);
    for (const info of overview?.shardInfos ?? []) names.add(info.name);
    for (const sh of Object.keys(overview?.account.cpuShard ?? {})) names.add(sh);
    for (const live of shardLiveStates) names.add(live.shard);
    if (names.size === 0 && defaultShard) names.add(defaultShard);

    const totalAccountCpu = overview?.account.cpu ?? 0;
    const isSingleShard = names.size === 1;

    const list = [...names].map(shard => {
      const info = overview?.shardInfos?.find(s => s.name === shard);
      const live = shardLiveStates.find(s => s.shard === shard);
      const shardRooms = (overview?.rooms ?? []).filter(r => r.shard === shard);
      const roomCount = shardRooms.length;
      const creepCount = shardRooms.reduce((acc, r) => acc + r.creeps, 0);

      const rawAllocated = overview?.account.cpuShard?.[shard];
      const cpuAllocated =
        rawAllocated !== undefined && Number.isFinite(Number(rawAllocated))
          ? Math.max(0, Number(rawAllocated))
          : live?.cpuLimit ?? (isSingleShard ? totalAccountCpu : 0);

      const rawTickMs =
        info?.tickDurationMs ??
        (info?.tick !== undefined && info.tick > 0 && info.tick < 60_000 ? info.tick : undefined);
      const tickDurationMs =
        rawTickMs !== undefined && Number.isFinite(rawTickMs) && rawTickMs > 0 ? rawTickMs : null;

      const gameTick = overview?.shardTimes?.[shard] ?? live?.gameTick ?? null;
      const users =
        info?.users !== undefined && Number.isFinite(info.users) ? info.users : null;
      const liveCpu = live?.cpu ?? null;
      const liveBucket = live?.bucket ?? null;
      const isActive = roomCount > 0 || cpuAllocated > 0 || liveCpu !== null;

      return {
        shard,
        gameTick,
        cpuAllocated,
        totalAccountCpu,
        roomCount,
        creepCount,
        tickDurationMs,
        users,
        liveCpu,
        liveBucket,
        isActive,
      };
    });

    const compareShard = (a: string, b: string) => {
      const ma = /^shard(\d+)$/i.exec(a);
      const mb = /^shard(\d+)$/i.exec(b);
      if (ma && mb) return Number(ma[1]) - Number(mb[1]);
      if (ma) return -1;
      if (mb) return 1;
      return a.localeCompare(b);
    };

    return list.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      if (b.roomCount !== a.roomCount) return b.roomCount - a.roomCount;
      if (b.cpuAllocated !== a.cpuAllocated) return b.cpuAllocated - a.cpuAllocated;
      return compareShard(a.shard, b.shard);
    });
  }, [
    defaultShard,
    overview?.account.cpu,
    overview?.account.cpuShard,
    overview?.rooms,
    overview?.shardInfos,
    overview?.shardTimes,
    overview?.shards,
    shardLiveStates,
  ]);

  const roomTotals = useMemo(() => {
    const rooms = overview?.rooms ?? [];
    const shardSet = new Set(rooms.map(r => r.shard));
    const totalCreeps = rooms.reduce((acc, r) => acc + r.creeps, 0);
    return {
      count: rooms.length,
      shardCount: shardSet.size,
      totalCreeps,
    };
  }, [overview?.rooms]);

  const shardFilterOptions = useMemo(() => {
    const rooms = overview?.rooms ?? [];
    const counts = new Map<string, number>();
    for (const r of rooms) {
      counts.set(r.shard, (counts.get(r.shard) || 0) + 1);
    }
    const items = [{shard: 'all', label: t('screens.overview.allFilterLabel', {count: rooms.length})}];
    for (const [shard, count] of [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      items.push({shard, label: `${shard} · ${count}`});
    }
    return items;
  }, [overview?.rooms, t]);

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

  const handleRefresh = useCallback(
    async (isPullToRefresh = false, silent = false) => {
      if (mode === 'unauthenticated') return;
      if (!isPullToRefresh && !silent) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      await refreshOverview(
        {
          serverUrl,
          token: token ?? '',
          defaultShard,
          profileId: activeProfileId,
          mode,
        },
        {isPullToRefresh, force: true},
      );
      const snap = useOverviewStore.getState().overview;
      if (snap?.shardTimes) {
        recordShardTimes(snap.shardTimes);
      }
    },
    [activeProfileId, defaultShard, mode, recordShardTimes, refreshOverview, serverUrl, token],
  );

  useEffect(() => {
    if (rateLimitUnlockEpoch === lastHandledUnlockEpochRef.current) return;
    lastHandledUnlockEpochRef.current = rateLimitUnlockEpoch;
    if (mode !== 'live') return;
    if (isFocused || Boolean(error)) {
      void handleRefresh(false, true);
    }
  }, [error, handleRefresh, isFocused, mode, rateLimitUnlockEpoch]);

  const handleToggleViewMode = (nextMode: RoomViewMode) => {
    if (roomViewMode === nextMode) return;
    void Haptics.selectionAsync();
    setRoomViewMode(nextMode);
  };

  const cpuRatio = cpuSummary.totalLimit > 0 ? cpuSummary.totalCpu / cpuSummary.totalLimit : 0;
  const cpuAccentColor =
    cpuRatio > 0.85 ? palette.danger : cpuRatio > 0.65 ? palette.warning : palette.accent;

  const renderHeader = () => (
    <View style={styles.headerSections}>
      <View style={styles.largeHeader}>
        <View style={styles.commanderIdentityRow}>
          <PlayerBadge
            username={overview?.account.username ?? username}
            badge={overview?.account.badge ?? badge}
            serverUrl={serverUrl}
            token={token}
            mode={mode}
            size={48}
          />
          <View style={styles.largeHeaderLeft}>
            <Text style={[styles.largeTitle, {color: palette.textPrimary}]} numberOfLines={1}>
              {overview?.account.username ?? username ?? t('screens.overview.fallbackTitle')}
            </Text>
            <View style={styles.topSubRow}>
              <View style={[styles.serverBadge, {backgroundColor: palette.bgMuted}]}>
                <Text style={[styles.serverBadgeText, {color: palette.textSecondary}]}>{serverLabel}</Text>
              </View>
              <StatusPill tone={connectionBadge.tone} label={connectionBadge.label} />
              <RateLimitPill />
            </View>
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('screens.overview.refreshA11y')}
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
            {t('screens.overview.demoBanner')}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync();
              switchServerOrAccount();
            }}
            style={({pressed}) => [styles.demoActionBtn, {opacity: pressed ? 0.6 : 1}]}>
            <Text style={[styles.demoActionText, {color: palette.accent}]}>
              {t('screens.overview.signIn')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {error ? (
        <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft}]}>
          <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.sectionBlock}>
        <Text style={[styles.sectionHeaderText, {color: palette.textSecondary}]}>
          {t('screens.overview.accountSummary')}
        </Text>
        <View style={styles.kpiGrid}>
          <View style={[styles.kpiCard, {backgroundColor: palette.bgCard}]}>
            <Text style={[styles.kpiLabel, {color: palette.textSecondary}]}>GCL / GPL</Text>
            <Text style={[styles.kpiValue, {color: palette.textPrimary}]}>
              Lv.{gcl.level}
              <Text style={[styles.kpiUnit, {color: palette.textMuted}]}> · P{gpl.level}</Text>
            </Text>
            <ProgressBar percent={gcl.progressPercent} color={palette.accent} height={4} />
            <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
              GCL {formatPercent(gcl.progressPercent)} · GPL {formatPercent(gpl.progressPercent)}
            </Text>
          </View>

          <View style={[styles.kpiCard, {backgroundColor: palette.bgCard}]}>
            <Text style={[styles.kpiLabel, {color: palette.textSecondary}]}>
              {cpuSummary.mode === 'per-shard' ? 'CPU & Bucket' : 'CPU & Memory'}
            </Text>
            {cpuSummary.mode === 'per-shard' ? (
              <>
                <Text style={[styles.kpiValue, {color: palette.textPrimary}]} numberOfLines={1}>
                  {cpuSummary.hasLive ? cpuSummary.totalCpu.toFixed(1) : '—'}
                  <Text style={[styles.kpiUnit, {color: palette.textMuted}]}>
                    {' '}
                    / {cpuSummary.totalLimit}
                  </Text>
                </Text>
                {cpuSummary.hasLive && cpuSummary.totalLimit > 0 ? (
                  <ProgressBar
                    percent={Math.min(100, cpuRatio * 100)}
                    color={cpuAccentColor}
                    height={4}
                  />
                ) : null}
                <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
                  {t('screens.overview.minBucket', {
                    value:
                      cpuSummary.minBucket !== null
                        ? formatNumber(cpuSummary.minBucket, 'full', locale)
                        : t('screens.overview.waitingSync'),
                  })}
                </Text>
              </>
            ) : (
              <>
                <Text style={[styles.kpiValue, {color: palette.textPrimary}]} numberOfLines={1}>
                  {cpuSummary.hasLive
                    ? cpuSummary.totalCpu.toFixed(1)
                    : formatNumber(cpuSummary.accountQuota, 'full', locale)}
                  <Text style={[styles.kpiUnit, {color: palette.textMuted}]}>
                    {cpuSummary.hasLive ? ` / ${cpuSummary.accountQuota}` : ' CPU'}
                  </Text>
                </Text>
                {cpuSummary.hasLive && cpuSummary.totalLimit > 0 ? (
                  <ProgressBar
                    percent={Math.min(100, cpuRatio * 100)}
                    color={cpuAccentColor}
                    height={4}
                  />
                ) : null}
                <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
                  {t('screens.overview.totalQuotaMem', {
                    quota: formatNumber(cpuSummary.accountQuota, 'full', locale),
                    mem:
                      cpuSummary.accountMemory !== null
                        ? formatBytes(cpuSummary.accountMemory)
                        : t('screens.overview.waitingPush'),
                  })}
                </Text>
              </>
            )}
          </View>

          <View style={[styles.kpiCard, {backgroundColor: palette.bgCard}]}>
            <Text style={[styles.kpiLabel, {color: palette.textSecondary}]}>Credits</Text>
            <Text style={[styles.kpiValue, {color: palette.textPrimary}]}>
              {formatNumber(overview?.account.money ?? 0, 'compact', locale)}
            </Text>
            <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
              {t('screens.overview.harvested', {
                value: formatNumber(overview?.userOverviewTotals.energyHarvested ?? 0, 'compact', locale),
              })}
            </Text>
          </View>

          <View style={[styles.kpiCard, {backgroundColor: palette.bgCard}]}>
            <Text style={[styles.kpiLabel, {color: palette.textSecondary}]}>
              {t('screens.overview.controlledRooms')}
            </Text>
            <Text style={[styles.kpiValue, {color: palette.textPrimary}]}>
              {roomTotals.count}
              {t('screens.overview.roomsUnit') ? (
                <Text style={[styles.kpiUnit, {color: palette.textMuted}]}>
                  {t('screens.overview.roomsUnit')}
                </Text>
              ) : null}
            </Text>
            <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
              {t('screens.overview.shardsAndCreeps', {
                shards: roomTotals.shardCount,
                creeps: roomTotals.totalCreeps,
              })}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.sectionBlock}>
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionHeaderText, {color: palette.textSecondary}]}>
            {t('screens.overview.shardLiveStatus')}
          </Text>
          <View style={styles.shardHeaderRight}>
            <Text style={[styles.sectionHeaderMeta, {color: palette.textMuted}]}>
              {t('screens.overview.updatedAt', {value: formatUpdated(overview?.collectedAt, locale)})}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.overview.allocateCpuA11y')}
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                router.push('/cpu-shards');
              }}
              style={({pressed}) => [{opacity: pressed ? 0.6 : 1}]}>
              <Text style={[styles.sectionActionLink, {color: palette.accent}]}>
                {t('screens.overview.allocateCpuLink')}
              </Text>
            </Pressable>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.shardRow}>
          {shardCards.map(card => {
            const hasLiveCpu = card.liveCpu !== null;
            const barPct = hasLiveCpu
              ? card.cpuAllocated > 0
                ? Math.min(100, ((card.liveCpu ?? 0) / card.cpuAllocated) * 100)
                : 0
              : card.totalAccountCpu > 0
                ? Math.min(100, (card.cpuAllocated / card.totalAccountCpu) * 100)
                : 0;
            const barColor = hasLiveCpu
              ? barPct > 85
                ? palette.danger
                : barPct > 65
                  ? palette.warning
                  : palette.accent
              : card.cpuAllocated > 0
                ? palette.accent
                : palette.textMuted;
            const isSelected = selectedShard === card.shard;

            return (
              <Pressable
                key={card.shard}
                accessibilityRole="button"
                accessibilityLabel={t('screens.overview.filterShardRoomsA11y', {shard: card.shard})}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSelectedShard(isSelected ? 'all' : card.shard);
                }}
                style={({pressed}) => [
                  styles.shardCard,
                  {
                    backgroundColor: pressed ? palette.bgPressed : palette.bgCard,
                    borderColor: isSelected ? palette.accent : 'transparent',
                    borderWidth: isSelected ? 1.5 : 0,
                  },
                ]}>
                <View style={styles.shardCardHead}>
                  <Text style={[styles.shardName, {color: palette.textPrimary}]}>{card.shard}</Text>
                  <Text style={[styles.shardTick, {color: palette.textMuted}]} numberOfLines={1}>
                    {card.gameTick !== null ? `#${formatNumber(card.gameTick, 'full', locale)}` : '—'}
                  </Text>
                </View>

                <View style={styles.shardMetricRow}>
                  <Text style={[styles.shardMetricLabel, {color: palette.textSecondary}]}>
                    {hasLiveCpu ? 'CPU' : t('screens.overview.quotaLabel')}
                  </Text>
                  <Text style={[styles.shardMetricVal, {color: palette.textPrimary}]} numberOfLines={1}>
                    {hasLiveCpu
                      ? `${card.liveCpu!.toFixed(1)} / ${card.cpuAllocated || '—'}`
                      : card.totalAccountCpu > 0
                        ? `${card.cpuAllocated} / ${card.totalAccountCpu} CPU`
                        : `${card.cpuAllocated} CPU`}
                  </Text>
                </View>
                <ProgressBar percent={barPct} color={barColor} height={4} />

                <Text
                  style={[
                    styles.shardRoomMeta,
                    {color: card.roomCount > 0 ? palette.textSecondary : palette.textMuted},
                  ]}
                  numberOfLines={1}>
                  {card.roomCount > 0
                    ? t('screens.overview.shardRoomsSummary', {
                        rooms: card.roomCount,
                        creeps: card.creepCount,
                      })
                    : t('screens.overview.noRooms')}
                </Text>

                <View style={styles.shardFootRow}>
                  <Text style={[styles.shardFootText, {color: palette.textSecondary}]} numberOfLines={1}>
                    {card.tickDurationMs !== null ? `${(card.tickDurationMs / 1000).toFixed(2)}s/t` : '—'}
                  </Text>
                  <Text style={[styles.shardFootText, {color: palette.textMuted}]} numberOfLines={1}>
                    {card.liveBucket !== null
                      ? t('screens.overview.bucketLabel', {
                          value: formatNumber(card.liveBucket, 'full', locale),
                        })
                      : card.users !== null
                        ? t('screens.overview.playersLabel', {
                            value: formatNumber(card.users, 'full', locale),
                          })
                        : '—'}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <View style={styles.sectionBlock}>
        <Text style={[styles.sectionHeaderText, {color: palette.textSecondary}]}>
          {t('screens.overview.intervalStats')}
        </Text>
        <OverviewStatsChart
          series={statsSeries}
          statName={statsStatName}
          interval={statsInterval}
          loading={statsLoading}
          error={statsError}
          onChangeStat={nextStat => {
            if (mode !== 'unauthenticated') {
              void fetchStatsSeries(
                {serverUrl, token: token ?? '', mode},
                nextStat,
                statsInterval,
              );
            }
          }}
          onChangeInterval={nextInterval => {
            if (mode !== 'unauthenticated') {
              void fetchStatsSeries(
                {serverUrl, token: token ?? '', mode},
                statsStatName,
                nextInterval,
              );
            }
          }}
        />
      </View>

      <View style={styles.sectionBlock}>
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionHeaderText, {color: palette.textSecondary}]}>
            {t('screens.overview.myRooms')}
          </Text>

          <View style={[styles.viewSwitcher, {backgroundColor: palette.segmentedBg}]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.overview.gridViewA11y')}
              accessibilityState={{selected: roomViewMode === 'grid'}}
              onPress={() => handleToggleViewMode('grid')}
              style={[
                styles.viewSwitchBtn,
                roomViewMode === 'grid' && {backgroundColor: palette.segmentedActive},
              ]}>
              <AppIcon
                sf="square.grid.2x2"
                size={13}
                color={roomViewMode === 'grid' ? palette.textPrimary : palette.textSecondary}
                fallback={
                  <LayoutGrid
                    size={13}
                    color={roomViewMode === 'grid' ? palette.textPrimary : palette.textSecondary}
                  />
                }
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.overview.listViewA11y')}
              accessibilityState={{selected: roomViewMode === 'list'}}
              onPress={() => handleToggleViewMode('list')}
              style={[
                styles.viewSwitchBtn,
                roomViewMode === 'list' && {backgroundColor: palette.segmentedActive},
              ]}>
              <AppIcon
                sf="list.bullet"
                size={13}
                color={roomViewMode === 'list' ? palette.textPrimary : palette.textSecondary}
                fallback={
                  <List
                    size={13}
                    color={roomViewMode === 'list' ? palette.textPrimary : palette.textSecondary}
                  />
                }
              />
            </Pressable>
          </View>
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

  const renderRoomGridItem = ({item, index}: {item: RoomSummary; index: number}) => {
    const hasCritical = item.hostileCreeps > 0 || item.incomingNukes.count > 0;
    const hasWarning = !hasCritical && item.towerCount > 0 && (item.towerMinEnergy ?? 999) < 300;
    const hasAlert = hasCritical || hasWarning;
    const colIndex = index % gridColumns;

    return (
      <View
        style={[
          styles.gridCell,
          colIndex === 0 ? styles.gridCellLeft : colIndex === gridColumns - 1 ? styles.gridCellRight : styles.gridCellMiddle,
        ]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync();
            openRoomDetail(item.name, item.shard);
          }}
          style={({pressed}) => [
            styles.gridCard,
            {
              backgroundColor: pressed ? palette.bgPressed : palette.bgCard,
            },
          ]}>
          <RoomTerrainThumb
            miniMap={item.miniMap}
            roomName={item.name}
            shard={item.shard}
            serverUrl={serverUrl}
            mode={mode}
            rcl={item.rcl}
            hasAlert={hasAlert}
            alertTone={hasCritical ? 'critical' : 'warning'}
            borderRadius={12}
          />

          <View style={styles.gridMeta}>
            <View style={styles.gridTitleRow}>
              <Text style={[styles.gridRoomName, {color: palette.textPrimary}]} numberOfLines={1}>
                {item.name}
              </Text>
              <Text style={[styles.gridShard, {color: palette.textMuted}]}>{item.shard}</Text>
            </View>
            <Text style={[styles.gridSub, {color: palette.textSecondary}]} numberOfLines={1}>
              {t('screens.overview.gridSubSummary', {
                energy: formatNumber(item.storageEnergy, 'compact', locale),
                creeps: item.creeps,
              })}
            </Text>
          </View>
        </Pressable>
      </View>
    );
  };

  const renderRoomListItem = ({item, index}: {item: RoomSummary; index: number}) => {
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
        <View style={styles.roomListBody}>
          <View style={styles.listThumbBox}>
            <RoomTerrainThumb
              miniMap={item.miniMap}
              roomName={item.name}
              shard={item.shard}
              serverUrl={serverUrl}
              mode={mode}
              hasAlert={hasAlert}
              showRclBadge={false}
              borderRadius={8}
            />
          </View>

          <View style={styles.listContentCol}>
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
                        ? t('screens.overview.nukeBadge', {count: item.incomingNukes.count})
                        : t('screens.overview.hostileBadge', {count: item.hostileCreeps})}
                    </Text>
                  </View>
                ) : null}
              </View>

              <View style={styles.roomTrailing}>
                <Text style={[styles.roomPct, {color: item.rcl >= 8 ? palette.success : palette.textSecondary}]}>
                  {item.rcl >= 8 ? t('screens.overview.maxLevel') : formatPercent(item.progressPercent)}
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
                {t('screens.overview.spawnSummary', {
                  available: formatNumber(item.energyAvailable, 'full', locale),
                  capacity: formatNumber(item.energyCapacity, 'full', locale),
                })}
              </Text>
              <Text style={[styles.roomSummarySep, {color: palette.textMuted}]}>·</Text>
              <Text style={[styles.roomSummaryItem, {color: palette.textSecondary}]} numberOfLines={1}>
                {t('screens.overview.storageSummary', {
                  energy: formatNumber(item.storageEnergy, 'compact', locale),
                })}
              </Text>
              <Text style={[styles.roomSummarySep, {color: palette.textMuted}]}>·</Text>
              <Text style={[styles.roomSummaryItem, {color: palette.textSecondary}]} numberOfLines={1}>
                {t('screens.overview.creepsAndTowers', {
                  creeps: item.creeps,
                  towers: item.towerCount,
                })}
              </Text>
            </View>
          </View>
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
        key={`${roomViewMode}-${gridColumns}`}
        data={filteredRooms}
        numColumns={roomViewMode === 'grid' ? gridColumns : 1}
        extraData={`${selectedShard}:${roomViewMode}:${filteredRooms.length}:${mode}:${serverUrl}:${locale}`}
        keyExtractor={item => `${item.shard}:${item.name}`}
        renderItem={roomViewMode === 'grid' ? renderRoomGridItem : renderRoomListItem}
        ListHeaderComponent={renderHeader()}
        ListEmptyComponent={
          <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
            <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
              {loading ? t('screens.overview.emptyLoadingTitle') : t('screens.overview.emptyTitle')}
            </Text>
            <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
              {loading ? t('screens.overview.emptyLoadingDesc') : t('screens.overview.emptyDesc')}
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
        visible={isFocused && Boolean(activeDetailRoom)}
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
    paddingBottom: Platform.OS === 'ios' ? 112 : 24,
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
  commanderIdentityRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  largeHeaderLeft: {
    flex: 1,
    gap: 5,
  },
  largeTitle: {
    ...TYPOGRAPHY.largeTitle,
    fontSize: 28,
    lineHeight: 33,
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
  shardHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sectionActionLink: {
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
    borderCurve: 'continuous',
    padding: SPACING.lg,
    gap: 8,
  },
  kpiLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  kpiValue: {
    fontSize: 24,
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
    width: 192,
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.md,
    gap: 7,
  },
  shardCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  shardName: {
    fontSize: 15,
    fontWeight: '700',
  },
  shardTick: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  shardMetricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  shardMetricLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  shardMetricVal: {
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  shardRoomMeta: {
    fontSize: 11.5,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  shardFootRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  shardFootText: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  viewSwitcher: {
    flexDirection: 'row',
    padding: 2,
    borderRadius: 9,
    borderCurve: 'continuous',
    gap: 2,
  },
  viewSwitchBtn: {
    width: 30,
    height: 26,
    borderRadius: 7,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChips: {
    gap: SPACING.sm,
  },
  filterChip: {
    minHeight: 40,
    paddingHorizontal: 15,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipText: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  gridCell: {
    flex: 1,
    marginBottom: SPACING.sm,
  },
  gridCellLeft: {
    paddingRight: 4,
  },
  gridCellMiddle: {
    paddingHorizontal: 4,
  },
  gridCellRight: {
    paddingLeft: 4,
  },
  gridCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.sm,
    gap: 8,
  },
  gridMeta: {
    paddingHorizontal: 2,
    gap: 2,
  },
  gridTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  gridRoomName: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  gridShard: {
    fontSize: 11,
    fontWeight: '600',
  },
  gridSub: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  roomRow: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 14,
    paddingBottom: 14,
    borderCurve: 'continuous',
    position: 'relative',
  },
  roomListBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  listThumbBox: {
    width: 48,
    height: 48,
  },
  listContentCol: {
    flex: 1,
    gap: 7,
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
    fontSize: 16,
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
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  roomSummarySep: {
    fontSize: 12,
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
