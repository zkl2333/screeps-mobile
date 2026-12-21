import {usePathname, useRouter} from 'expo-router';
import {FlashList, type FlashListRef} from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import {ChevronDown, ChevronRight, Cpu, LayoutGrid, List, Mail, PencilLine, Settings, Star} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  RefreshControl,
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
import {
  OFFICIAL_ACCOUNT_CATALOG,
  formatCompactCredits,
  getMarketResourceInfo,
  isSeasonShard,
} from '@core/market';
import type {RoomSummary} from '@core/overview';
import {
  hasRoomIncomingNuke,
  summarizeEmpireRooms,
} from '@core/overview-metrics';
import {
  normalizeRoomPreviewKey,
  resolveOverviewRoomPreviewOverlay,
} from '@core/profile-room-preview';
import {
  buildOverviewSubscriptionTargets,
  filterRoomBookmarksByShard,
  type OverviewRoomsSectionTab,
  type RoomBookmark,
} from '@core/room-bookmarks';
import {getPowerCreepClassLabel} from '@core/power-creeps';
import {getServerPresets, isSeasonServerConfig} from '@core/screeps-routing';
import {collectAvailableSppShards} from '@core/spp-aggregate';
import {
  buildShardColorMap,
  compareShardName,
  getShardColor,
  getShardSoftColor,
} from '@core/shard-palette';
import {AppIcon} from '@/components/AppIcon';
import {AuthExpiredBanner} from '@/components/AuthExpiredBanner';
import {OverviewStatsChart, type OverviewChartStyle} from '@/components/OverviewStatsChart';
import {PlayerBadge} from '@/components/PlayerBadge';
import {ProgressBar} from '@/components/ProgressBar';
import {QuickSwitchServerSheet} from '@/components/QuickSwitchServerSheet';
import {RateLimitPill} from '@/components/RateLimitPill';
import {ResourceIcon} from '@/components/ResourceIcon';
import {RoomBookmarkNoteModal} from '@/components/RoomBookmarkNoteModal';
import {RoomTerrainThumb} from '@/components/RoomTerrainThumb';
import {SegmentedControl} from '@/components/SegmentedControl';
import {ShardOverviewCard, type ShardOverviewItem} from '@/components/ShardOverviewCard';
import {SppPanelView} from '@/components/SppPanelView';
import {StatusPill, type ConnectionBadgeTone} from '@/components/StatusPill';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useMarketStore} from '@/stores/useMarketStore';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {useOverviewStore, type RoomViewMode} from '@/stores/useOverviewStore';
import {usePowerCreepsStore} from '@/stores/usePowerCreepsStore';
import {useRateLimitStore} from '@/stores/useRateLimitStore';
import {useRoomBookmarksStore} from '@/stores/useRoomBookmarksStore';
import {useSppPanelStore} from '@/stores/useSppPanelStore';
import {useWorldMapStore} from '@/stores/useWorldMapStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

let nextOverviewOwnerSeq = 0;

type OverviewRoomListItem =
  | {kind: 'owned'; data: RoomSummary}
  | {kind: 'bookmark'; data: RoomBookmark};

export default function OverviewScreen() {
  const {palette, isDark} = useTheme();
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const isFocused = pathname === '/' || pathname === '/index';
  const {width: screenWidth} = useWindowDimensions();

  const mode = useAuthStore(s => s.mode);
  const serverPreset = useAuthStore(s => s.serverPreset);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const userId = useAuthStore(s => s.userId);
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
  const statsSeries = useOverviewStore(s => s.statsSeries);
  const statsStatName = useOverviewStore(s => s.statsStatName);
  const statsInterval = useOverviewStore(s => s.statsInterval);
  const statsLoading = useOverviewStore(s => s.statsLoading);
  const statsError = useOverviewStore(s => s.statsError);
  const overviewRoomMap2ByKey = useOverviewStore(s => s.roomMap2ByKey);
  const overviewRoomMap2Version = useOverviewStore(s => s.roomMap2Version);
  const worldMap2ByKey = useWorldMapStore(s => s.roomMap2ByKey);
  const bookmarks = useRoomBookmarksStore(s => s.bookmarks);
  const updateBookmarkNote = useRoomBookmarksStore(s => s.updateBookmarkNote);
  const removeBookmark = useRoomBookmarksStore(s => s.removeBookmark);

  const setSelectedShard = useOverviewStore(s => s.setSelectedShard);
  const setRoomViewMode = useOverviewStore(s => s.setRoomViewMode);
  const refreshOverview = useOverviewStore(s => s.refreshOverview);
  const fetchStatsSeries = useOverviewStore(s => s.fetchStatsSeries);
  const syncOverviewRoomMap2 = useOverviewStore(s => s.syncOverviewRoomMap2);
  const stopOverviewRoomMap2 = useOverviewStore(s => s.stopOverviewRoomMap2);

  const wsStatus = useConsoleStore(s => s.wsStatus);
  const shardLiveStates = useConsoleStore(s => s.shardLiveStates);
  const accountTelemetry = useConsoleStore(s => s.accountTelemetry);
  const recordShardTimes = useConsoleStore(s => s.recordShardTimes);
  const unreadCount = useMessagesStore(s => s.unreadCount);
  const refreshUnreadCount = useMessagesStore(s => s.refreshUnreadCount);
  const powerCreeps = usePowerCreepsStore(s => s.creeps);
  const powerCreepsLoaded = usePowerCreepsStore(s => s.loaded);
  const powerCreepsLoading = usePowerCreepsStore(s => s.loading);
  const fetchPowerCreeps = usePowerCreepsStore(s => s.fetchPowerCreeps);
  const rateLimitUnlockEpoch = useRateLimitStore(s => s.unlockEpoch);
  const lastHandledUnlockEpochRef = useRef(rateLimitUnlockEpoch);

  const listRef = useRef<FlashListRef<OverviewRoomListItem> | null>(null);
  const roomsSectionYRef = useRef(0);
  const ownerIdRef = useRef<string | null>(null);
  if (!ownerIdRef.current) {
    nextOverviewOwnerSeq += 1;
    ownerIdRef.current = `overview-screen-${nextOverviewOwnerSeq}`;
  }
  const overviewOwnerId = ownerIdRef.current;
  const [chartStyle, setChartStyle] = useState<OverviewChartStyle>('bar');
  const [roomsSectionTab, setRoomsSectionTab] = useState<OverviewRoomsSectionTab>('owned');
  const [editingBookmark, setEditingBookmark] = useState<RoomBookmark | null>(null);
  const [quickSwitchOpen, setQuickSwitchOpen] = useState(false);
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');

  useEffect(() => {
    setEditingBookmark(null);
    setQuickSwitchOpen(false);
  }, [activeProfileId, mode]);

  useEffect(() => {
    if (!isFocused || mode === 'unauthenticated') return;
    void refreshUnreadCount({
      profileId: activeProfileId,
      serverUrl,
      token,
      userId,
      mode,
    });
  }, [activeProfileId, isFocused, mode, refreshUnreadCount, serverUrl, token, userId]);

  useEffect(() => {
    if (roomsSectionTab !== 'assets' || mode === 'unauthenticated') return;
    void fetchPowerCreeps({
      profileId: activeProfileId,
      serverUrl,
      token,
      mode,
    });
  }, [activeProfileId, fetchPowerCreeps, mode, roomsSectionTab, serverUrl, token]);

  const sppEnabled = useSppPanelStore(s => s.enabled);
  const panelTab = useSppPanelStore(s => s.activeTab);
  const panelViewMode = useSppPanelStore(s => s.viewMode);
  const setPanelTab = useSppPanelStore(s => s.setActiveTab);
  const sharedShard = useMarketStore(s => s.selectedShard);
  const [panelRefreshing, setPanelRefreshing] = useState(false);
  const panelActive = sppEnabled && panelTab === 'panel';
  const activePanelShard = sharedShard?.trim() || defaultShard || 'shard0';
  const availablePanelShards = useMemo(
    () =>
      collectAvailableSppShards({
        overview,
        shardLiveStates,
        defaultShard,
        extraShards: [activePanelShard],
      }),
    [activePanelShard, defaultShard, overview, shardLiveStates],
  );
  const isSeasonAccount =
    isSeasonServerConfig({serverUrl}) || isSeasonShard(selectedShard !== 'all' ? selectedShard : defaultShard);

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

  const shardCards = useMemo<ShardOverviewItem[]>(() => {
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

    return list.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      if (b.roomCount !== a.roomCount) return b.roomCount - a.roomCount;
      if (b.cpuAllocated !== a.cpuAllocated) return b.cpuAllocated - a.cpuAllocated;
      return compareShardName(a.shard, b.shard);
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

  const shardOrder = useMemo(() => shardCards.map(s => s.shard), [shardCards]);

  const shardColorMap = useMemo(
    () => buildShardColorMap(shardOrder, palette.appearance),
    [palette.appearance, shardOrder],
  );

  const empireMetrics = useMemo(
    () => summarizeEmpireRooms(overview?.rooms ?? []),
    [overview?.rooms],
  );

  const nukeAlertLabel = useMemo(() => {
    if (!empireMetrics.hasNukeAlert) {
      return null;
    }
    return t('screens.overview.defenseNuke', {count: empireMetrics.nukeRoomCount});
  }, [empireMetrics.hasNukeAlert, empireMetrics.nukeRoomCount, t]);

  const filteredRooms = useMemo(() => {
    const rooms = overview?.rooms ?? [];
    return selectedShard === 'all' ? rooms : rooms.filter(r => r.shard === selectedShard);
  }, [overview?.rooms, selectedShard]);

  const ownedRoomByKey = useMemo(() => {
    const map = new Map<string, RoomSummary>();
    for (const room of overview?.rooms ?? []) {
      map.set(normalizeRoomPreviewKey(room.shard, room.name), room);
    }
    return map;
  }, [overview?.rooms]);

  const filteredBookmarks = useMemo(
    () => filterRoomBookmarksByShard(bookmarks, selectedShard),
    [bookmarks, selectedShard],
  );

  const sectionItems = useMemo<OverviewRoomListItem[]>(() => {
    if (roomsSectionTab === 'bookmarks') {
      return filteredBookmarks.map(data => ({kind: 'bookmark', data}));
    }
    return filteredRooms.map(data => ({kind: 'owned', data}));
  }, [filteredBookmarks, filteredRooms, roomsSectionTab]);

  const subscriptionTargetRooms = useMemo(
    () =>
      buildOverviewSubscriptionTargets({
        section: roomsSectionTab,
        ownedRooms: overview?.rooms,
        bookmarks,
      }),
    [bookmarks, overview?.rooms, roomsSectionTab],
  );

  const overviewRoomsSignature = useMemo(() => {
    if (subscriptionTargetRooms.length === 0) return '';
    return subscriptionTargetRooms
      .map(r => `${r.shard.trim()}:${r.name.trim().toUpperCase()}`)
      .join(',');
  }, [subscriptionTargetRooms]);

  const effectiveCurrentUserId = userId ?? overview?.account.id ?? null;

  const worldMap2PresenceKey = useMemo(() => {
    if (sectionItems.length === 0) return '';
    let mask = '';
    for (const entry of sectionItems) {
      const key =
        entry.kind === 'owned'
          ? normalizeRoomPreviewKey(entry.data.shard, entry.data.name)
          : normalizeRoomPreviewKey(entry.data.shard, entry.data.roomName);
      mask += worldMap2ByKey[key] ? '1' : '0';
    }
    return mask;
  }, [sectionItems, worldMap2ByKey]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', nextState => {
      setAppActive(nextState === 'active');
    });
    return () => {
      sub.remove();
    };
  }, []);

  const overviewRoomMap2Visible =
    isFocused && !panelActive && appActive && mode !== 'unauthenticated';

  useEffect(() => {
    syncOverviewRoomMap2({
      ownerId: overviewOwnerId,
      visible: overviewRoomMap2Visible,
      serverUrl,
      token,
      defaultShard,
      profileId: activeProfileId,
      userId: effectiveCurrentUserId,
      mode,
      selectedShard,
      targetRooms: subscriptionTargetRooms,
    });
  }, [
    activeProfileId,
    defaultShard,
    effectiveCurrentUserId,
    mode,
    overviewOwnerId,
    overviewRoomMap2Visible,
    overviewRoomsSignature,
    selectedShard,
    serverUrl,
    subscriptionTargetRooms,
    syncOverviewRoomMap2,
    token,
  ]);

  useEffect(() => {
    return () => {
      stopOverviewRoomMap2(overviewOwnerId);
    };
  }, [overviewOwnerId, stopOverviewRoomMap2]);

  const handleOpenLiveRoom = useCallback(
    (roomName: string, shard: string) => {
      void Haptics.selectionAsync();
      useWorldMapStore.getState().requestSeamlessRoomNavigation({
        shard,
        roomName,
        enterLive: true,
      });
      router.navigate('/(tabs)/world');
    },
    [router],
  );

  const handleOpenMarket = useCallback(() => {
    void Haptics.selectionAsync();
    router.navigate('/(tabs)/market');
  }, [router]);

  const handleScrollToRooms = useCallback(() => {
    void Haptics.selectionAsync();
    const targetOffset = Math.max(0, roomsSectionYRef.current - 8);
    listRef.current?.scrollToOffset({offset: targetOffset, animated: true});
  }, []);

  const handleOpenAssetsSection = useCallback(() => {
    void Haptics.selectionAsync();
    setRoomsSectionTab('assets');
    requestAnimationFrame(() => {
      const targetOffset = Math.max(0, roomsSectionYRef.current - 8);
      listRef.current?.scrollToOffset({offset: targetOffset, animated: true});
    });
  }, []);

  const handleOpenAccountItemMarket = useCallback(
    (resourceType: string) => {
      void Haptics.selectionAsync();
      useMarketStore.getState().requestOpenResourceDetail(resourceType);
      router.navigate('/(tabs)/market');
    },
    [router],
  );

  const handleRefresh = useCallback(
    async (isPullToRefresh = false, silent = false) => {
      if (mode === 'unauthenticated') return;
      if (!isPullToRefresh && !silent) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      const shouldRefreshPowerCreeps = roomsSectionTab === 'assets' || powerCreepsLoaded;
      const overviewPromise = refreshOverview(
        {
          serverUrl,
          token: token ?? '',
          defaultShard,
          profileId: activeProfileId,
          userId,
          mode,
        },
        {isPullToRefresh, force: true},
      );
      const powerCreepsPromise = shouldRefreshPowerCreeps
        ? fetchPowerCreeps(
            {
              profileId: activeProfileId,
              serverUrl,
              token,
              mode,
            },
            {force: true, isPullToRefresh},
          )
        : Promise.resolve();
      const [snap] = await Promise.all([overviewPromise, powerCreepsPromise]);
      const auth = useAuthStore.getState();
      if (snap?.shardTimes && auth.mode === mode && auth.activeProfileId === activeProfileId) {
        recordShardTimes(snap.shardTimes);
      }
    },
    [
      activeProfileId,
      defaultShard,
      fetchPowerCreeps,
      mode,
      powerCreepsLoaded,
      recordShardTimes,
      refreshOverview,
      roomsSectionTab,
      serverUrl,
      token,
      userId,
    ],
  );

  const handlePanelRefresh = useCallback(async () => {
    if (mode === 'unauthenticated') return;
    setPanelRefreshing(true);
    try {
      const requestParams = {
        mode,
        profileId: activeProfileId,
        serverUrl,
        token: token ?? null,
        defaultShard,
        demoShardTicks: overview?.shardTimes ?? null,
        demoLocale: locale,
      };
      const store = useSppPanelStore.getState();
      if (availablePanelShards.length >= 2 && panelViewMode === 'all') {
        await store.fetchAllShards(requestParams, availablePanelShards, {force: true});
      } else {
        await store.fetchSegment(requestParams, {shard: activePanelShard, force: true});
      }
    } finally {
      setPanelRefreshing(false);
    }
  }, [
    activePanelShard,
    activeProfileId,
    availablePanelShards,
    defaultShard,
    locale,
    mode,
    overview?.shardTimes,
    panelViewMode,
    serverUrl,
    token,
  ]);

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

  const handleSelectPanelTab = useCallback(
    (nextTab: 'empire' | 'panel') => {
      if (nextTab === panelTab) return;
      void Haptics.selectionAsync();
      setPanelTab(nextTab);
    },
    [panelTab, setPanelTab],
  );

  const cpuRatio = cpuSummary.totalLimit > 0 ? cpuSummary.totalCpu / cpuSummary.totalLimit : 0;
  const cpuLoadPct = Math.round(Math.max(0, cpuRatio) * 100);
  const cpuAccentColor =
    cpuRatio > 0.85 ? palette.danger : cpuRatio > 0.65 ? palette.warning : palette.accent;
  const cpuSoftColor =
    cpuRatio > 0.85 ? palette.dangerSoft : cpuRatio > 0.65 ? palette.warningSoft : palette.accentSoft;

  const renderHeader = () => (
    <View style={styles.headerSections}>
      <View style={styles.headerBlock}>
        <View style={styles.largeHeader}>
          <View style={styles.commanderIdentityRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.overview.openAccountA11y')}
              onPress={() => {
                void Haptics.selectionAsync();
                router.push('/account');
              }}
              style={({pressed}) => ({opacity: pressed ? 0.72 : 1, flexShrink: 0})}>
              <PlayerBadge
                username={overview?.account.username ?? username}
                badge={overview?.account.badge ?? badge}
                serverUrl={serverUrl}
                token={token}
                mode={mode}
                size={44}
              />
            </Pressable>
            <View style={styles.largeHeaderLeft}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.overview.openAccountA11y')}
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push('/account');
                }}
                style={({pressed}) => ({opacity: pressed ? 0.72 : 1})}>
                <Text
                  style={[styles.largeTitle, {color: palette.textPrimary}]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}>
                  {overview?.account.username ?? username ?? t('screens.overview.fallbackTitle')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.overview.quickSwitchA11y')}
                hitSlop={4}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setQuickSwitchOpen(true);
                }}
                style={({pressed}) => [styles.topSubRow, {opacity: pressed ? 0.68 : 1}]}>
                <StatusPill
                  compact
                  tone={connectionBadge.tone}
                  label={`${serverLabel} · ${connectionBadge.label}`}
                />
                <ChevronDown size={13} color={palette.textSecondary} />
              </Pressable>
            </View>
          </View>

          <View style={styles.headerActions}>
            {sppEnabled ? (
              <View style={[styles.sppSwitchTrack, {backgroundColor: palette.segmentedBg}]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{selected: panelTab === 'empire'}}
                  accessibilityLabel={t('spp.tabs.empire')}
                  hitSlop={4}
                  onPress={() => handleSelectPanelTab('empire')}
                  style={({pressed}) => [
                    styles.sppSwitchBtn,
                    panelTab === 'empire' && [
                      {backgroundColor: palette.segmentedActive},
                      !isDark && styles.sppSwitchBtnActiveLight,
                    ],
                    {opacity: pressed ? 0.6 : 1},
                  ]}>
                  <AppIcon
                    sf={panelTab === 'empire' ? 'square.grid.2x2.fill' : 'square.grid.2x2'}
                    size={14}
                    weight="semibold"
                    color={
                      panelTab === 'empire' ? palette.textPrimary : palette.textSecondary
                    }
                    fallback={
                      <LayoutGrid
                        size={14}
                        color={
                          panelTab === 'empire' ? palette.textPrimary : palette.textSecondary
                        }
                      />
                    }
                  />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{selected: panelTab === 'panel'}}
                  accessibilityLabel={t('spp.tabs.botPanel')}
                  hitSlop={4}
                  onPress={() => handleSelectPanelTab('panel')}
                  style={({pressed}) => [
                    styles.sppSwitchBtn,
                    panelTab === 'panel' && [
                      {backgroundColor: palette.segmentedActive},
                      !isDark && styles.sppSwitchBtnActiveLight,
                    ],
                    {opacity: pressed ? 0.6 : 1},
                  ]}>
                  <AppIcon
                    sf="cpu.fill"
                    size={14}
                    weight="semibold"
                    color={panelTab === 'panel' ? palette.accent : palette.textSecondary}
                    fallback={
                      <Cpu
                        size={14}
                        color={panelTab === 'panel' ? palette.accent : palette.textSecondary}
                      />
                    }
                  />
                </Pressable>
              </View>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.overview.openMessagesA11y')}
              hitSlop={4}
              onPress={() => {
                void Haptics.selectionAsync();
                router.push('/messages');
              }}
              style={({pressed}) => [
                styles.headerIconBtn,
                {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
              ]}>
              <AppIcon
                sf="envelope"
                size={16}
                weight="semibold"
                color={palette.textPrimary}
                fallback={<Mail size={16} color={palette.textPrimary} />}
              />
              {unreadCount > 0 ? (
                <View style={[styles.headerUnreadBadge, {backgroundColor: palette.danger}]}>
                  <Text style={styles.headerUnreadBadgeText}>
                    {unreadCount > 99 ? '99+' : String(unreadCount)}
                  </Text>
                </View>
              ) : null}
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.overview.openAccountA11y')}
              hitSlop={4}
              onPress={() => {
                void Haptics.selectionAsync();
                router.push('/account');
              }}
              style={({pressed}) => [
                styles.headerIconBtn,
                {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
              ]}>
              <AppIcon
                sf="gearshape"
                size={16}
                weight="semibold"
                color={palette.textPrimary}
                fallback={<Settings size={16} color={palette.textPrimary} />}
              />
            </Pressable>
          </View>
        </View>

        <RateLimitPill style={styles.rateLimitPill} />
      </View>

      {panelActive ? (
        <SppPanelView />
      ) : (
        <>
      {mode === 'demo' ? (
        <View style={[styles.demoStrip, {backgroundColor: palette.bgCard}]}>
          <View style={[styles.demoDot, {backgroundColor: palette.accent}]} />
          <Text style={[styles.demoText, {color: palette.textSecondary}]}>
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

      <AuthExpiredBanner />

      {error ? (
        <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft}]}>
          <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
        </View>
      ) : null}

      {/* Section 1: 2x2 Account Overview KPI Grid */}
      <View style={styles.sectionBlock}>
        <Text style={[styles.sectionHeaderText, {color: palette.textSecondary}]}>
          {t('screens.overview.accountSummary')}
        </Text>
        <View style={styles.kpiGrid}>
          {/* Card 1: GCL / GPL Dual Progress -> Scroll to Assets */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.overview.assetsCardA11y')}
            onPress={handleOpenAssetsSection}
            style={({pressed}) => [
              styles.kpiCard,
              {backgroundColor: pressed ? palette.bgPressed : palette.bgCard},
            ]}>
            <View style={styles.kpiTopRow}>
              <Text style={[styles.kpiLabel, {color: palette.textSecondary}]} numberOfLines={1}>
                GCL / GPL
              </Text>
              <Text style={[styles.creditsActionText, {color: palette.accent}]} numberOfLines={1}>
                {t('screens.overview.goAssets')}
              </Text>
            </View>
            <Text style={[styles.kpiValue, {color: palette.textPrimary}]} numberOfLines={1}>
              Lv.{gcl.level}
              <Text style={[styles.kpiUnit, {color: palette.textMuted}]}> · P{gpl.level}</Text>
            </Text>
            <View style={styles.dualBars}>
              <View style={styles.miniBarRow}>
                <Text style={[styles.miniBarTag, {color: palette.textMuted}]}>GCL</Text>
                <View style={styles.miniBarTrack}>
                  <ProgressBar percent={gcl.progressPercent} color={palette.accent} height={5} />
                </View>
                <Text style={[styles.miniBarPct, {color: palette.textSecondary}]}>
                  {Math.round(gcl.progressPercent)}%
                </Text>
              </View>
              <View style={styles.miniBarRow}>
                <Text style={[styles.miniBarTag, {color: palette.textMuted}]}>GPL</Text>
                <View style={styles.miniBarTrack}>
                  <ProgressBar percent={gpl.progressPercent} color={palette.purple} height={5} />
                </View>
                <Text style={[styles.miniBarPct, {color: palette.textSecondary}]}>
                  {Math.round(gpl.progressPercent)}%
                </Text>
              </View>
            </View>
          </Pressable>

          {/* Card 2: CPU & Memory / CPU & Bucket */}
          <View style={[styles.kpiCard, {backgroundColor: palette.bgCard}]}>
            <View style={styles.kpiTopRow}>
              <Text style={[styles.kpiLabel, {color: palette.textSecondary}]} numberOfLines={1}>
                {cpuSummary.mode === 'per-shard'
                  ? t('screens.overview.cpuAndBucket')
                  : t('screens.overview.cpuAndMemory')}
              </Text>
              {cpuSummary.hasLive && cpuSummary.totalLimit > 0 ? (
                <View style={[styles.kpiTagPill, {backgroundColor: cpuSoftColor}]}>
                  <Text style={[styles.kpiTagText, {color: cpuAccentColor}]}>{cpuLoadPct}%</Text>
                </View>
              ) : null}
            </View>

            <Text style={[styles.kpiValue, {color: palette.textPrimary}]} numberOfLines={1}>
              {cpuSummary.hasLive
                ? cpuSummary.totalCpu.toFixed(1)
                : formatNumber(cpuSummary.accountQuota, 'full', locale)}
              <Text style={[styles.kpiUnit, {color: palette.textMuted}]}>
                {cpuSummary.hasLive ? ` / ${cpuSummary.totalLimit}` : ' CPU'}
              </Text>
            </Text>

            {cpuSummary.hasLive && cpuSummary.totalLimit > 0 ? (
              <ProgressBar
                percent={Math.min(100, cpuRatio * 100)}
                color={cpuAccentColor}
                height={5}
              />
            ) : null}

            {cpuSummary.mode === 'per-shard' ? (
              <View style={styles.memFootRow}>
                <Text style={[styles.memPrimaryText, {color: palette.textSecondary}]} numberOfLines={1}>
                  {t('screens.overview.minBucket', {
                    value:
                      cpuSummary.minBucket !== null
                        ? formatNumber(cpuSummary.minBucket, 'full', locale)
                        : t('screens.overview.waitingSync'),
                  })}
                </Text>
                {cpuSummary.accountMemory !== null ? (
                  <Text style={[styles.memCapText, {color: palette.textMuted}]} numberOfLines={1}>
                    {formatBytes(cpuSummary.accountMemory)}
                  </Text>
                ) : null}
              </View>
            ) : (
              <View style={styles.memFootRow}>
                <View style={styles.memLeftGroup}>
                  <View style={[styles.memDot, {backgroundColor: palette.accent}]} />
                  <Text style={[styles.memPrimaryText, {color: palette.textSecondary}]} numberOfLines={1}>
                    {t('screens.overview.memoryUsage', {
                      value:
                        cpuSummary.accountMemory !== null
                          ? formatBytes(cpuSummary.accountMemory)
                          : t('screens.overview.waitingPush'),
                    })}
                  </Text>
                </View>
                {cpuSummary.accountMemory !== null ? (
                  <Text style={[styles.memCapText, {color: palette.textMuted}]} numberOfLines={1}>
                    {t('screens.overview.memoryLimit')}
                  </Text>
                ) : null}
              </View>
            )}
          </View>

          {/* Card 3: Credits Balance -> Navigate to Market */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.overview.creditsCardA11y')}
            onPress={handleOpenMarket}
            style={({pressed}) => [
              styles.kpiCard,
              {backgroundColor: pressed ? palette.bgPressed : palette.bgCard},
            ]}>
            <View style={styles.kpiTopRow}>
              <Text style={[styles.kpiLabel, {color: palette.textSecondary}]} numberOfLines={1}>
                {t('screens.overview.creditsTitle')}
              </Text>
            </View>
            <Text
              style={[styles.kpiValue, {color: palette.textPrimary}]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}>
              {formatCompactCredits(overview?.account.money ?? 0, locale, compactNumberStylePreference)}
            </Text>
            <View style={styles.creditsFootRow}>
              <Text style={[styles.creditsSubText, {color: palette.textMuted}]} numberOfLines={1}>
                {t('screens.overview.marketFunds')}
              </Text>
              <Text style={[styles.creditsActionText, {color: palette.accent}]} numberOfLines={1}>
                {t('screens.overview.goMarket')}
              </Text>
            </View>
          </Pressable>

          {/* Card 4: Controlled Rooms + Total Stored Energy + Defense Health -> Scroll to Rooms */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.overview.roomsCardA11y')}
            onPress={handleScrollToRooms}
            style={({pressed}) => [
              styles.kpiCard,
              {backgroundColor: pressed ? palette.bgPressed : palette.bgCard},
            ]}>
            <View style={styles.kpiTopRow}>
              <Text
                style={[styles.kpiLabel, {color: palette.textSecondary}]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}>
                {t('screens.overview.controlledRooms')}
              </Text>
              <View style={[styles.kpiTagPill, {backgroundColor: palette.bgMuted}]}>
                <Text style={[styles.kpiTagText, {color: palette.textSecondary}]} numberOfLines={1}>
                  {t('screens.overview.creepsPill', {count: empireMetrics.totalCreeps})}
                </Text>
              </View>
            </View>
            <Text style={[styles.kpiValue, {color: palette.textPrimary}]} numberOfLines={1}>
              {empireMetrics.roomCount}
              {t('screens.overview.roomsUnit') ? (
                <Text style={[styles.kpiUnit, {color: palette.textMuted}]}>
                  {t('screens.overview.roomsUnit')}
                </Text>
              ) : null}
            </Text>
            {nukeAlertLabel ? (
              <>
                <Text style={[styles.kpiStoredSub, {color: palette.textSecondary}]} numberOfLines={1}>
                  {t('screens.overview.totalStoredEnergy', {
                    value: formatNumber(empireMetrics.totalStoredEnergy, 'compact', locale, compactNumberStylePreference),
                  })}
                </Text>
                <View style={[styles.healthPill, {backgroundColor: palette.dangerSoft}]}>
                  <View style={[styles.healthDot, {backgroundColor: palette.danger}]} />
                  <Text style={[styles.healthText, {color: palette.danger}]} numberOfLines={1}>
                    {nukeAlertLabel}
                  </Text>
                </View>
              </>
            ) : (
              <View style={styles.creditsFootRow}>
                <Text style={[styles.creditsSubText, {color: palette.textMuted}]} numberOfLines={1}>
                  {t('screens.overview.totalStoredEnergy', {
                    value: formatNumber(empireMetrics.totalStoredEnergy, 'compact', locale, compactNumberStylePreference),
                  })}
                </Text>
                <Text style={[styles.creditsActionText, {color: palette.accent}]} numberOfLines={1}>
                  {t('screens.overview.goRooms')}
                </Text>
              </View>
            )}
          </Pressable>
        </View>
      </View>

      {/* Section 2: Full-width Stacked Shard Allocation + Interactive Rows */}
      <View style={styles.sectionBlock}>
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionHeaderText, {color: palette.textSecondary}]}>
            {t('screens.overview.shardLiveStatus')}
          </Text>
          <View style={styles.shardHeaderRight}>
            <Text style={[styles.sectionHeaderMeta, {color: palette.textMuted}]}>
              {formatUpdated(overview?.collectedAt, locale)}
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

        <ShardOverviewCard
          shards={shardCards}
          totalAccountCpu={overview?.account.cpu ?? 0}
          selectedShard={selectedShard}
          shardColorMap={shardColorMap}
          onSelectShard={setSelectedShard}
        />
      </View>

      {/* Section 3: Aligned Multi-Shard Stacked Bar / Smooth Line Stats Chart */}
      <View style={styles.sectionBlock}>
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionHeaderText, {color: palette.textSecondary}]}>
            {t('screens.overview.intervalStats')}
          </Text>
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => {
              void Haptics.selectionAsync();
              setChartStyle(prev => (prev === 'bar' ? 'line' : 'bar'));
            }}
            style={({pressed}) => [{opacity: pressed ? 0.6 : 1}]}>
            <Text style={[styles.chartStyleToggleText, {color: palette.accent}]}>
              {chartStyle === 'bar'
                ? t('components.overviewChart.switchToLine')
                : t('components.overviewChart.switchToBar')}
            </Text>
          </Pressable>
        </View>

        <OverviewStatsChart
          series={statsSeries}
          statName={statsStatName}
          interval={statsInterval}
          selectedShard={selectedShard}
          shardColorMap={shardColorMap}
          shardOrder={shardOrder}
          chartStyle={chartStyle}
          loading={statsLoading}
          error={statsError}
          onChangeStat={nextStat => {
            if (mode !== 'unauthenticated') {
              void fetchStatsSeries(
                {profileId: activeProfileId, serverUrl, token: token ?? '', mode},
                nextStat,
                statsInterval,
              );
            }
          }}
          onChangeInterval={nextInterval => {
            if (mode !== 'unauthenticated') {
              void fetchStatsSeries(
                {profileId: activeProfileId, serverUrl, token: token ?? '', mode},
                statsStatName,
                nextInterval,
              );
            }
          }}
        />
      </View>

      {/* Section 4: Linked Controlled Rooms / Bookmarks / Assets */}
      <View
        style={styles.sectionBlock}
        onLayout={e => {
          roomsSectionYRef.current = e.nativeEvent.layout.y;
        }}>
        <SegmentedControl<OverviewRoomsSectionTab>
          size="compact"
          value={roomsSectionTab}
          onChange={setRoomsSectionTab}
          options={[
            {
              value: 'owned',
              label: t('screens.overview.myRoomsSegment', {count: filteredRooms.length}),
            },
            {
              value: 'bookmarks',
              label: t('screens.overview.bookmarksSegment', {count: filteredBookmarks.length}),
            },
            {
              value: 'assets',
              label: t('screens.overview.assetsSegment'),
            },
          ]}
        />

        {roomsSectionTab !== 'assets' ? (
          <View style={styles.roomsSubFilterRow}>
            {selectedShard === 'all' ? (
              <Text style={[styles.sectionHeaderMeta, {color: palette.textMuted}]}>
                {t('screens.overview.allShardsScope')}
              </Text>
            ) : (
              <Pressable
                accessibilityRole="button"
                hitSlop={6}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSelectedShard('all');
                }}
                style={({pressed}) => [
                  styles.activeScopeBadge,
                  {
                    backgroundColor: getShardSoftColor(selectedShard, palette.appearance, shardOrder),
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}>
                <View
                  style={[
                    styles.roomShardDot,
                    {backgroundColor: getShardColor(selectedShard, palette.appearance, shardColorMap)},
                  ]}
                />
                <Text
                  style={[
                    styles.activeScopeText,
                    {color: getShardColor(selectedShard, palette.appearance, shardColorMap)},
                  ]}>
                  {selectedShard} ×
                </Text>
              </Pressable>
            )}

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
        ) : (
          <View style={styles.assetsWrap}>
            {!isSeasonAccount ? (
              <View style={styles.accountItemsGrid}>
                {OFFICIAL_ACCOUNT_CATALOG.map(code => {
                  const qty = overview?.account.resources?.[code] ?? 0;
                  const info = getMarketResourceInfo(code, locale);
                  return (
                    <Pressable
                      key={code}
                      accessibilityRole="button"
                      accessibilityLabel={t('screens.overview.accountItemA11y', {
                        name: info.shortName,
                        count: qty,
                      })}
                      onPress={() => handleOpenAccountItemMarket(code)}
                      style={({pressed}) => [
                        styles.accountItemCard,
                        {backgroundColor: pressed ? palette.bgPressed : palette.bgCard},
                      ]}>
                      <View style={styles.accountItemChevron} pointerEvents="none">
                        <ChevronRight size={12} color={palette.textMuted} />
                      </View>
                      <ResourceIcon resourceType={code} size={22} />
                      <Text
                        style={[styles.accountItemQty, {color: palette.textPrimary}]}
                        numberOfLines={1}>
                        {formatNumber(qty, 'full', locale)}
                      </Text>
                      <Text
                        style={[styles.accountItemLabel, {color: palette.textSecondary}]}
                        numberOfLines={1}>
                        {info.shortName}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            <View style={styles.pcSectionCardWrap}>
              <View style={styles.pcSectionHeader}>
                <View style={styles.pcSectionTitleLeft}>
                  <Text style={[styles.pcSectionTitle, {color: palette.textPrimary}]}>
                    Power Creeps
                  </Text>
                  <View style={[styles.gplMiniPill, {backgroundColor: palette.accentSoft}]}>
                    <Text style={[styles.gplMiniPillText, {color: palette.accent}]}>
                      {`GPL Lv.${gpl.level}`}
                    </Text>
                  </View>
                </View>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    router.push('/power-creeps');
                  }}
                  style={({pressed}) => [styles.pcManageLink, {opacity: pressed ? 0.65 : 1}]}>
                  <Text style={[styles.pcManageLinkText, {color: palette.accent}]}>
                    {t('screens.overview.managePowerCreeps')}
                  </Text>
                  <ChevronRight size={14} color={palette.accent} />
                </Pressable>
              </View>

              {powerCreepsLoading && !powerCreepsLoaded ? (
                <View style={[styles.pcEmptyCard, {backgroundColor: palette.bgCard}]}>
                  <ActivityIndicator size="small" color={palette.accent} />
                </View>
              ) : powerCreeps.length === 0 ? (
                <View style={[styles.pcEmptyCard, {backgroundColor: palette.bgCard}]}>
                  <Text style={[styles.pcEmptyTitle, {color: palette.textPrimary}]}>
                    {t('screens.overview.powerCreepsEmptyTitle')}
                  </Text>
                  <Text style={[styles.pcEmptyDesc, {color: palette.textSecondary}]}>
                    {t('screens.overview.powerCreepsEmptyDesc')}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      void Haptics.selectionAsync();
                      router.push('/power-creeps');
                    }}
                    style={({pressed}) => [
                      styles.emptyActionBtn,
                      {backgroundColor: palette.accentSoft, opacity: pressed ? 0.75 : 1},
                    ]}>
                    <Text style={[styles.emptyActionText, {color: palette.accent}]}>
                      {t('screens.overview.managePowerCreeps')}
                    </Text>
                  </Pressable>
                </View>
              ) : (
                <View style={[styles.pcListCard, {backgroundColor: palette.bgCard}]}>
                  {powerCreeps.map((pc, idx) => {
                    const isLast = idx === powerCreeps.length - 1;
                    const spawned = Boolean(pc.shard && pc.room);
                    return (
                      <View key={pc.id}>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => {
                            void Haptics.selectionAsync();
                            router.push('/power-creeps');
                          }}
                          style={({pressed}) => [
                            styles.pcRow,
                            {opacity: pressed ? 0.72 : 1},
                          ]}>
                          <View style={[styles.pcLevelBadge, {backgroundColor: palette.bgMuted}]}>
                            <Text style={[styles.pcLevelText, {color: palette.textPrimary}]}>
                              {`Lv.${pc.level}`}
                            </Text>
                          </View>
                          <View style={styles.pcInfoCol}>
                            <View style={styles.pcNameLine}>
                              <Text
                                style={[styles.pcName, {color: palette.textPrimary}]}
                                numberOfLines={1}>
                                {pc.name}
                              </Text>
                              <Text
                                style={[styles.pcClass, {color: palette.textMuted}]}
                                numberOfLines={1}>
                                {getPowerCreepClassLabel(pc.className, locale)}
                              </Text>
                            </View>
                            <Text
                              style={[
                                styles.pcMeta,
                                {color: spawned ? palette.textSecondary : palette.textMuted},
                              ]}
                              numberOfLines={1}>
                              {spawned
                                ? [
                                    pc.shard,
                                    pc.room,
                                    pc.ticksToLive !== null && pc.ticksToLive !== undefined
                                      ? `TTL ${formatNumber(pc.ticksToLive, 'full', locale)}`
                                      : null,
                                    `Ops ${formatNumber(pc.ops, 'full', locale)}`,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')
                                : pc.status === 'deleting'
                                  ? t('screens.overview.powerCreepDeleting')
                                  : pc.status === 'cooldown'
                                    ? t('screens.overview.powerCreepCooldown')
                                    : t('screens.overview.powerCreepUnspawned')}
                            </Text>
                          </View>
                          {spawned ? (
                            <Pressable
                              accessibilityRole="button"
                              hitSlop={6}
                              onPress={e => {
                                e.stopPropagation();
                                handleOpenLiveRoom(pc.room!, pc.shard!);
                              }}
                              style={({pressed}) => [
                                styles.pcActionPill,
                                {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
                              ]}>
                              <Text style={[styles.pcActionPillText, {color: palette.accent}]}>
                                {t('screens.overview.viewRoomShort')}
                              </Text>
                            </Pressable>
                          ) : (
                            <View style={styles.pcManageMini}>
                              <Text style={[styles.pcManageMiniText, {color: palette.textSecondary}]}>
                                {t('screens.overview.manageShort')}
                              </Text>
                              <ChevronRight size={13} color={palette.textMuted} />
                            </View>
                          )}
                        </Pressable>
                        {!isLast ? (
                          <View
                            style={[styles.rowSeparator, {backgroundColor: palette.separator}]}
                          />
                        ) : null}
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          </View>
        )}
      </View>
        </>
      )}
    </View>
  );

  const renderRoomGridItem = ({item, index}: {item: RoomSummary; index: number}) => {
    const hasNuke = hasRoomIncomingNuke(item);
    const colIndex = index % gridColumns;
    const shardColor = getShardColor(item.shard, palette.appearance, shardColorMap);
    const overlay = resolveOverviewRoomPreviewOverlay({
      shard: item.shard,
      roomName: item.name,
      overviewMap2ByKey: overviewRoomMap2ByKey,
      worldMap2ByKey,
      miniMap: item.miniMap,
    });

    return (
      <View
        style={[
          styles.gridCell,
          colIndex === 0 ? styles.gridCellLeft : colIndex === gridColumns - 1 ? styles.gridCellRight : styles.gridCellMiddle,
        ]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => handleOpenLiveRoom(item.name, item.shard)}
          style={({pressed}) => [
            styles.gridCard,
            {
              backgroundColor: pressed ? palette.bgPressed : palette.bgCard,
            },
          ]}>
          <RoomTerrainThumb
            roomMap2={overlay.roomMap2}
            miniMap={overlay.miniMap}
            currentUserId={effectiveCurrentUserId}
            roomName={item.name}
            shard={item.shard}
            serverUrl={serverUrl}
            mode={mode}
            rcl={item.rcl}
            hasAlert={hasNuke}
            borderRadius={12}
          />

          <View style={styles.gridMeta}>
            <View style={styles.gridTitleRow}>
              <View style={styles.gridNameWrap}>
                <View style={[styles.roomShardDot, {backgroundColor: shardColor}]} />
                <Text style={[styles.gridRoomName, {color: palette.textPrimary}]} numberOfLines={1}>
                  {item.name}
                </Text>
              </View>
              <Text style={[styles.gridShard, {color: palette.textMuted}]}>{item.shard}</Text>
            </View>
            {hasNuke ? (
              <Text style={[styles.gridAlertSub, {color: palette.danger}]} numberOfLines={1}>
                {t('screens.overview.nukeBadge', {count: item.incomingNukes.count})}
              </Text>
            ) : (
              <Text style={[styles.gridSub, {color: palette.textSecondary}]} numberOfLines={1}>
                {t('screens.overview.gridSubSummary', {
                  energy: formatNumber(item.storedEnergy, 'compact', locale, compactNumberStylePreference),
                  creeps: item.creeps,
                })}
              </Text>
            )}
          </View>
        </Pressable>
      </View>
    );
  };

  const renderRoomListItem = ({item, index}: {item: RoomSummary; index: number}) => {
    const isFirst = index === 0;
    const isLast = index === filteredRooms.length - 1;
    const hasNuke = hasRoomIncomingNuke(item);
    const controllerPct = item.rcl >= 8 ? 100 : item.progressPercent;
    const shardColor = getShardColor(item.shard, palette.appearance, shardColorMap);
    const overlay = resolveOverviewRoomPreviewOverlay({
      shard: item.shard,
      roomName: item.name,
      overviewMap2ByKey: overviewRoomMap2ByKey,
      worldMap2ByKey,
      miniMap: item.miniMap,
    });

    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => handleOpenLiveRoom(item.name, item.shard)}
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
              roomMap2={overlay.roomMap2}
              miniMap={overlay.miniMap}
              currentUserId={effectiveCurrentUserId}
              roomName={item.name}
              shard={item.shard}
              serverUrl={serverUrl}
              mode={mode}
              hasAlert={hasNuke}
              showRclBadge={false}
              borderRadius={8}
            />
          </View>

          <View style={styles.listContentCol}>
            <View style={styles.roomTopRow}>
              <View style={styles.roomIdentity}>
                <View style={[styles.roomShardDot, {backgroundColor: shardColor}]} />
                <Text style={[styles.roomName, {color: palette.textPrimary}]}>{item.name}</Text>
                <View style={[styles.metaChip, {backgroundColor: palette.bgMuted}]}>
                  <Text style={[styles.metaChipText, {color: palette.textSecondary}]}>{item.shard}</Text>
                </View>
                <View style={[styles.metaChip, {backgroundColor: palette.bgMuted}]}>
                  <Text style={[styles.metaChipText, {color: palette.textSecondary}]}>RCL {item.rcl}</Text>
                </View>
                {hasNuke ? (
                  <View style={[styles.metaChip, {backgroundColor: palette.dangerSoft}]}>
                    <Text style={[styles.metaChipText, {color: palette.danger}]}>
                      {t('screens.overview.nukeBadge', {count: item.incomingNukes.count})}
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
                  energy: formatNumber(item.storageEnergy, 'compact', locale, compactNumberStylePreference),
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

  const renderBookmarkGridItem = (bookmark: RoomBookmark, index: number) => {
    const colIndex = index % gridColumns;
    const shardColor = getShardColor(bookmark.shard, palette.appearance, shardColorMap);
    const owned = ownedRoomByKey.get(normalizeRoomPreviewKey(bookmark.shard, bookmark.roomName));
    const hasNuke = owned ? hasRoomIncomingNuke(owned) : false;
    const overlay = resolveOverviewRoomPreviewOverlay({
      shard: bookmark.shard,
      roomName: bookmark.roomName,
      overviewMap2ByKey: overviewRoomMap2ByKey,
      worldMap2ByKey,
      miniMap: owned?.miniMap,
    });

    return (
      <View
        style={[
          styles.gridCell,
          colIndex === 0 ? styles.gridCellLeft : colIndex === gridColumns - 1 ? styles.gridCellRight : styles.gridCellMiddle,
        ]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => handleOpenLiveRoom(bookmark.roomName, bookmark.shard)}
          style={({pressed}) => [
            styles.gridCard,
            {
              backgroundColor: pressed ? palette.bgPressed : palette.bgCard,
            },
          ]}>
          <RoomTerrainThumb
            roomMap2={overlay.roomMap2}
            miniMap={overlay.miniMap}
            currentUserId={effectiveCurrentUserId}
            roomName={bookmark.roomName}
            shard={bookmark.shard}
            serverUrl={serverUrl}
            mode={mode}
            rcl={owned?.rcl}
            showRclBadge={Boolean(owned)}
            hasAlert={hasNuke}
            borderRadius={12}
          />

          <View style={styles.gridMeta}>
            <View style={styles.gridTitleRow}>
              <View style={styles.gridNameWrap}>
                <View style={[styles.roomShardDot, {backgroundColor: shardColor}]} />
                <Text style={[styles.gridRoomName, {color: palette.textPrimary}]} numberOfLines={1}>
                  {bookmark.roomName}
                </Text>
              </View>
              <Text style={[styles.gridShard, {color: palette.textMuted}]}>{bookmark.shard}</Text>
            </View>

            <View style={styles.bookmarkGridFooter}>
              <Text
                style={[
                  styles.gridSub,
                  {
                    color: hasNuke ? palette.danger : palette.textSecondary,
                    flex: 1,
                    fontWeight: hasNuke ? '700' : '400',
                  },
                ]}
                numberOfLines={1}>
                {hasNuke && owned
                  ? t('screens.overview.nukeBadge', {count: owned.incomingNukes.count})
                  : bookmark.note
                    ? bookmark.note
                    : owned
                      ? t('screens.overview.gridSubSummary', {
                          energy: formatNumber(
                            owned.storedEnergy,
                            'compact',
                            locale,
                            compactNumberStylePreference,
                          ),
                          creeps: owned.creeps,
                        })
                      : t('components.roomBookmarks.bookmarkedBadge')}
              </Text>
              <View style={styles.bookmarkInlineActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('components.roomBookmarks.editNoteA11y', {
                    roomName: bookmark.roomName,
                  })}
                  hitSlop={6}
                  onPress={e => {
                    e.stopPropagation();
                    void Haptics.selectionAsync();
                    setEditingBookmark(bookmark);
                  }}
                  style={({pressed}) => [styles.bookmarkMiniBtn, {opacity: pressed ? 0.6 : 1}]}>
                  <PencilLine size={13} color={palette.textSecondary} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('components.roomBookmarks.unbookmarkA11y', {
                    roomName: bookmark.roomName,
                  })}
                  hitSlop={6}
                  onPress={e => {
                    e.stopPropagation();
                    void Haptics.selectionAsync();
                    removeBookmark(bookmark.shard, bookmark.roomName);
                  }}
                  style={({pressed}) => [styles.bookmarkMiniBtn, {opacity: pressed ? 0.6 : 1}]}>
                  <Star size={13} color="#F5B400" fill="#F5B400" />
                </Pressable>
              </View>
            </View>
          </View>
        </Pressable>
      </View>
    );
  };

  const renderBookmarkListItem = (bookmark: RoomBookmark, index: number) => {
    const isFirst = index === 0;
    const isLast = index === sectionItems.length - 1;
    const owned = ownedRoomByKey.get(normalizeRoomPreviewKey(bookmark.shard, bookmark.roomName));
    const hasNuke = owned ? hasRoomIncomingNuke(owned) : false;
    const shardColor = getShardColor(bookmark.shard, palette.appearance, shardColorMap);
    const overlay = resolveOverviewRoomPreviewOverlay({
      shard: bookmark.shard,
      roomName: bookmark.roomName,
      overviewMap2ByKey: overviewRoomMap2ByKey,
      worldMap2ByKey,
      miniMap: owned?.miniMap,
    });

    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => handleOpenLiveRoom(bookmark.roomName, bookmark.shard)}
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
              roomMap2={overlay.roomMap2}
              miniMap={overlay.miniMap}
              currentUserId={effectiveCurrentUserId}
              roomName={bookmark.roomName}
              shard={bookmark.shard}
              serverUrl={serverUrl}
              mode={mode}
              hasAlert={hasNuke}
              showRclBadge={false}
              borderRadius={8}
            />
          </View>

          <View style={styles.listContentCol}>
            <View style={styles.roomTopRow}>
              <View style={styles.roomIdentity}>
                <View style={[styles.roomShardDot, {backgroundColor: shardColor}]} />
                <Text style={[styles.roomName, {color: palette.textPrimary}]}>{bookmark.roomName}</Text>
                <View style={[styles.metaChip, {backgroundColor: palette.bgMuted}]}>
                  <Text style={[styles.metaChipText, {color: palette.textSecondary}]}>{bookmark.shard}</Text>
                </View>
                {owned ? (
                  <View style={[styles.metaChip, {backgroundColor: palette.bgMuted}]}>
                    <Text style={[styles.metaChipText, {color: palette.textSecondary}]}>RCL {owned.rcl}</Text>
                  </View>
                ) : (
                  <View style={[styles.metaChip, {backgroundColor: 'rgba(245, 180, 0, 0.14)'}]}>
                    <Text style={[styles.metaChipText, {color: isDark ? '#F5B400' : '#A16207'}]}>
                      {t('components.roomBookmarks.bookmarkedBadge')}
                    </Text>
                  </View>
                )}
              </View>

              <View style={styles.bookmarkInlineActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('components.roomBookmarks.editNoteA11y', {
                    roomName: bookmark.roomName,
                  })}
                  hitSlop={6}
                  onPress={e => {
                    e.stopPropagation();
                    void Haptics.selectionAsync();
                    setEditingBookmark(bookmark);
                  }}
                  style={({pressed}) => [
                    styles.bookmarkListBtn,
                    {backgroundColor: palette.bgMuted, opacity: pressed ? 0.65 : 1},
                  ]}>
                  <PencilLine size={14} color={palette.textSecondary} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('components.roomBookmarks.unbookmarkA11y', {
                    roomName: bookmark.roomName,
                  })}
                  hitSlop={6}
                  onPress={e => {
                    e.stopPropagation();
                    void Haptics.selectionAsync();
                    removeBookmark(bookmark.shard, bookmark.roomName);
                  }}
                  style={({pressed}) => [
                    styles.bookmarkListBtn,
                    {backgroundColor: 'rgba(245, 180, 0, 0.14)', opacity: pressed ? 0.65 : 1},
                  ]}>
                  <Star size={14} color="#F5B400" fill="#F5B400" />
                </Pressable>
              </View>
            </View>

            {bookmark.note ? (
              <Text style={[styles.roomSummaryItem, {color: palette.textSecondary}]} numberOfLines={1}>
                {bookmark.note}
              </Text>
            ) : owned ? (
              <View style={styles.roomSummaryLine}>
                <Text style={[styles.roomSummaryItem, {color: palette.textSecondary}]} numberOfLines={1}>
                  {t('screens.overview.storageSummary', {
                    energy: formatNumber(owned.storageEnergy, 'compact', locale, compactNumberStylePreference),
                  })}
                </Text>
                <Text style={[styles.roomSummarySep, {color: palette.textMuted}]}>·</Text>
                <Text style={[styles.roomSummaryItem, {color: palette.textSecondary}]} numberOfLines={1}>
                  {t('screens.overview.creepsAndTowers', {
                    creeps: owned.creeps,
                    towers: owned.towerCount,
                  })}
                </Text>
              </View>
            ) : null}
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
        ref={listRef}
        key={`${roomViewMode}-${gridColumns}`}
        data={panelActive || roomsSectionTab === 'assets' ? [] : sectionItems}
        numColumns={roomViewMode === 'grid' ? gridColumns : 1}
        getItemType={entry => entry.kind}
        maintainVisibleContentPosition={{disabled: true}}
        extraData={`${roomsSectionTab}:${selectedShard}:${roomViewMode}:${sectionItems.length}:${bookmarks.length}:${mode}:${serverUrl}:${effectiveCurrentUserId ?? ''}:${overviewRoomMap2Version}:${worldMap2PresenceKey}:${locale}:${compactNumberStylePreference}:${chartStyle}:${palette.appearance}:${panelActive}:${panelRefreshing}:${powerCreeps.length}:${powerCreepsLoaded}:${powerCreepsLoading}:${isSeasonAccount}`}
        keyExtractor={entry =>
          entry.kind === 'owned'
            ? `owned:${entry.data.shard}:${entry.data.name}`
            : `bm:${entry.data.shard}:${entry.data.roomName}`
        }
        renderItem={({item: entry, index}) => {
          if (entry.kind === 'bookmark') {
            return roomViewMode === 'grid'
              ? renderBookmarkGridItem(entry.data, index)
              : renderBookmarkListItem(entry.data, index);
          }
          return roomViewMode === 'grid'
            ? renderRoomGridItem({item: entry.data, index})
            : renderRoomListItem({item: entry.data, index});
        }}
        ListHeaderComponent={renderHeader()}
        ListEmptyComponent={
          panelActive || roomsSectionTab === 'assets' ? null : roomsSectionTab === 'bookmarks' ? (
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              <Star size={24} color="#F5B400" fill={bookmarks.length > 0 ? '#F5B400' : 'transparent'} />
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
                {bookmarks.length > 0
                  ? t('screens.overview.bookmarksFilteredEmptyTitle')
                  : t('screens.overview.bookmarksEmptyTitle')}
              </Text>
              <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
                {bookmarks.length > 0
                  ? t('screens.overview.bookmarksFilteredEmptyDesc')
                  : t('screens.overview.bookmarksEmptyDesc')}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  if (bookmarks.length > 0) {
                    setSelectedShard('all');
                  } else {
                    router.navigate('/(tabs)/world');
                  }
                }}
                style={({pressed}) => [
                  styles.emptyActionBtn,
                  {backgroundColor: palette.accentSoft, opacity: pressed ? 0.75 : 1},
                ]}>
                <Text style={[styles.emptyActionText, {color: palette.accent}]}>
                  {bookmarks.length > 0
                    ? t('screens.overview.showAllShardsBtn')
                    : t('screens.overview.goWorldMapBtn')}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
              <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
                {loading ? t('screens.overview.emptyLoadingTitle') : t('screens.overview.emptyTitle')}
              </Text>
              <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
                {loading ? t('screens.overview.emptyLoadingDesc') : t('screens.overview.emptyDesc')}
              </Text>
            </View>
          )
        }
        contentContainerStyle={styles.listContent}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            refreshing={panelActive ? panelRefreshing : refreshing}
            onRefresh={() => void (panelActive ? handlePanelRefresh() : handleRefresh(true))}
            tintColor={palette.accent}
          />
        }
      />

      <QuickSwitchServerSheet
        visible={quickSwitchOpen}
        onClose={() => setQuickSwitchOpen(false)}
      />

      <RoomBookmarkNoteModal
        visible={Boolean(editingBookmark)}
        roomName={editingBookmark?.roomName ?? ''}
        shard={editingBookmark?.shard ?? ''}
        initialNote={editingBookmark?.note}
        onSave={note => {
          if (editingBookmark) {
            updateBookmarkNote(editingBookmark.shard, editingBookmark.roomName, note);
          }
        }}
        onClose={() => setEditingBookmark(null)}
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
    gap: 18,
    marginBottom: SPACING.sm,
  },
  headerBlock: {
    gap: SPACING.sm,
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
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  largeHeaderLeft: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  largeTitle: {
    ...TYPOGRAPHY.largeTitle,
    fontSize: 24,
    lineHeight: 29,
  },
  topSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
  },
  rateLimitPill: {
    alignSelf: 'flex-start',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  headerIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  headerUnreadBadge: {
    position: 'absolute',
    top: -3,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerUnreadBadgeText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  sppSwitchTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    padding: 3,
    borderRadius: RADIUS.pill,
  },
  sppSwitchBtn: {
    width: 34,
    height: 30,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sppSwitchBtnActiveLight: {
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 3,
    shadowOffset: {width: 0, height: 1},
    elevation: 2,
  },
  refreshBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshBtnCompact: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  demoStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingVertical: 8,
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
    flexShrink: 0,
  },
  demoText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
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
    gap: SPACING.sm,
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
  chartStyleToggleText: {
    fontSize: 12,
    fontWeight: '600',
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiCard: {
    width: '48.5%',
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 6,
  },
  kpiTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  kpiLabel: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  kpiTagPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    flexShrink: 0,
  },
  kpiTagText: {
    fontSize: 10,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  kpiValue: {
    fontSize: 23,
    fontWeight: '700',
    letterSpacing: -0.5,
    lineHeight: 28,
    fontVariant: ['tabular-nums'],
  },
  kpiUnit: {
    fontSize: 14,
    fontWeight: '600',
  },
  dualBars: {
    gap: 5,
    marginTop: 2,
  },
  miniBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniBarTag: {
    fontSize: 10,
    fontWeight: '700',
    width: 22,
  },
  miniBarTrack: {
    flex: 1,
  },
  miniBarPct: {
    fontSize: 10,
    fontWeight: '600',
    width: 30,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  memFootRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    marginTop: 2,
  },
  memLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  memDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  memPrimaryText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  memCapText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  creditsFootRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    marginTop: 'auto',
    paddingTop: 4,
  },
  creditsSubText: {
    fontSize: 11,
    flexShrink: 1,
  },
  creditsActionText: {
    fontSize: 11,
    fontWeight: '600',
    flexShrink: 0,
  },
  kpiStoredSub: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  healthPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    marginTop: 1,
    maxWidth: '100%',
  },
  healthDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  healthText: {
    fontSize: 11,
    fontWeight: '600',
    flexShrink: 1,
  },
  roomsSubFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  assetsWrap: {
    gap: SPACING.md,
    paddingTop: 2,
  },
  accountItemsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  accountItemCard: {
    flex: 1,
    minWidth: 0,
    position: 'relative',
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  accountItemChevron: {
    position: 'absolute',
    top: 8,
    right: 7,
  },
  accountItemQty: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  accountItemLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  pcSectionCardWrap: {
    gap: 8,
  },
  pcSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 2,
  },
  pcSectionTitleLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pcSectionTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  gplMiniPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  gplMiniPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pcManageLink: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  pcManageLinkText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  pcEmptyCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    paddingVertical: 20,
    paddingHorizontal: SPACING.lg,
    alignItems: 'center',
    gap: 6,
  },
  pcEmptyTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  pcEmptyDesc: {
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
  pcListCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  pcRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  pcLevelBadge: {
    minWidth: 42,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    flexShrink: 0,
  },
  pcLevelText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pcInfoCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  pcNameLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    minWidth: 0,
  },
  pcName: {
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  pcClass: {
    fontSize: 11.5,
    fontWeight: '500',
    flexShrink: 0,
  },
  pcMeta: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  pcActionPill: {
    flexShrink: 0,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pcActionPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  pcManageMini: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  pcManageMiniText: {
    fontSize: 12,
    fontWeight: '600',
  },
  roomsSectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  roomsHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bookmarkGridFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  bookmarkInlineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  bookmarkMiniBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookmarkListBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyActionBtn: {
    marginTop: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
  },
  emptyActionText: {
    fontSize: 13,
    fontWeight: '700',
  },
  activeScopeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  activeScopeText: {
    fontSize: 11,
    fontWeight: '700',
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
  gridNameWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  roomShardDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    flexShrink: 0,
  },
  gridRoomName: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  gridShard: {
    fontSize: 11,
    fontWeight: '600',
  },
  gridSub: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  gridAlertSub: {
    fontSize: 11,
    fontWeight: '700',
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
