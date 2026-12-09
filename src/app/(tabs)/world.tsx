import {GlassView, isLiquidGlassAvailable} from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import {usePathname, useRouter} from 'expo-router';
import {
  Check,
  ChevronDown,
  Home,
  Layers,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Trophy,
  X,
} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';

import type {PlayerProfileSummary} from '@core/leaderboard';
import {isValidRoomName} from '@core/screeps-routing';
import {
  getWorldBoundsFromSize,
  isWithinWorldBounds,
  parseRoomName,
  type VisibleRoomWindow,
} from '@core/world-coords';
import {getDisplayModeMeta, type MapRoomUser} from '@core/world-map';
import {AppIcon} from '@/components/AppIcon';
import {PlayerProfileSheet} from '@/components/PlayerProfileSheet';
import {RoomDetailModal} from '@/components/RoomDetailModal';
import {
  WorldMapCanvas,
  type WorldMapCanvasHandle,
} from '@/components/WorldMapCanvas';
import {WorldMapLayerSheet} from '@/components/WorldMapLayerSheet';
import {
  WorldMapMyRoomsModal,
  WorldMapRoomCard,
} from '@/components/WorldMapRoomSheet';
import {useAuthStore} from '@/stores/useAuthStore';
import {useLeaderboardStore} from '@/stores/useLeaderboardStore';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {mapRoomKey, useWorldMapStore} from '@/stores/useWorldMapStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
const DEFAULT_WORLD_BOUNDS = getWorldBoundsFromSize();
const VIEWPORT_FETCH_DEBOUNCE_MS = 260;

interface FloatingSurfaceProps {
  children: React.ReactNode;
  style?: any;
}

function FloatingSurface({children, style}: FloatingSurfaceProps) {
  const {palette, isDark, appearance} = useTheme();
  const useGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const fallbackBg = isDark ? 'rgba(28, 28, 30, 0.90)' : 'rgba(255, 255, 255, 0.92)';

  if (useGlass) {
    return (
      <GlassView
        glassEffectStyle="regular"
        colorScheme={appearance}
        style={[
          styles.surfaceBase,
          {borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.08)'},
          style,
        ]}>
        {children}
      </GlassView>
    );
  }

  return (
    <View
      style={[
        styles.surfaceBase,
        {
          backgroundColor: fallbackBg,
          borderColor: palette.border,
        },
        style,
      ]}>
      {children}
    </View>
  );
}

export default function WorldScreen() {
  const {palette, isDark} = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const pathname = usePathname();
  const isFocused = pathname === '/world';

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const userId = useAuthStore(s => s.userId);
  const username = useAuthStore(s => s.username);
  const defaultShard = useAuthStore(s => s.defaultShard);

  const overview = useOverviewStore(s => s.overview);
  const selectedDetailRoom = useOverviewStore(s => s.selectedRoom);
  const lookupRoom = useOverviewStore(s => s.lookupRoom);
  const roomDetailLoading = useOverviewStore(s => s.roomDetailLoading);
  const roomDetailError = useOverviewStore(s => s.roomDetailError);
  const closeRoomDetail = useOverviewStore(s => s.closeRoomDetail);
  const refreshRoomDetail = useOverviewStore(s => s.refreshRoomDetail);
  const lookupAndOpenRoom = useOverviewStore(s => s.lookupAndOpenRoom);
  const overviewTerrains = useOverviewStore(s => s.terrainByRoom);

  const playerProfileOpen = useLeaderboardStore(s => s.playerProfileOpen);
  const playerProfile = useLeaderboardStore(s => s.playerProfile);
  const playerProfileLoading = useLeaderboardStore(s => s.playerProfileLoading);
  const playerProfileError = useLeaderboardStore(s => s.playerProfileError);
  const playerTerrains = useLeaderboardStore(s => s.playerTerrains);
  const openPlayerProfile = useLeaderboardStore(s => s.openPlayerProfile);
  const closePlayerProfile = useLeaderboardStore(s => s.closePlayerProfile);

  const shard = useWorldMapStore(s => s.shard);
  const displayMode = useWorldMapStore(s => s.displayMode);
  const worldSizeByShard = useWorldMapStore(s => s.worldSizeByShard);
  const roomsByKey = useWorldMapStore(s => s.roomsByKey);
  const usersById = useWorldMapStore(s => s.usersById);
  const terrainsByKey = useWorldMapStore(s => s.terrainsByKey);
  const roomMap2ByKey = useWorldMapStore(s => s.roomMap2ByKey);
  const statsMaxByMode = useWorldMapStore(s => s.statsMaxByMode);
  const selectedRoomName = useWorldMapStore(s => s.selectedRoomName);
  const loadingStats = useWorldMapStore(s => s.loadingStats);
  const mapError = useWorldMapStore(s => s.error);
  const setShard = useWorldMapStore(s => s.setShard);
  const setDisplayMode = useWorldMapStore(s => s.setDisplayMode);
  const selectRoom = useWorldMapStore(s => s.selectRoom);
  const ensureWorldSize = useWorldMapStore(s => s.ensureWorldSize);
  const fetchViewportStats = useWorldMapStore(s => s.fetchViewportStats);
  const ensureFallbackTerrains = useWorldMapStore(s => s.ensureFallbackTerrains);
  const syncRoomMap2Subscriptions = useWorldMapStore(s => s.syncRoomMap2Subscriptions);

  const canvasRef = useRef<WorldMapCanvasHandle | null>(null);
  const lastWindowRef = useRef<VisibleRoomWindow | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasSyncedDefaultShardRef = useRef(false);

  const [pendingFocusRoom, setPendingFocusRoom] = useState<{
    shard: string;
    roomName: string;
  } | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [searchError, setSearchError] = useState<string | null>(null);
  const [layerSheetOpen, setLayerSheetOpen] = useState(false);
  const [myRoomsOpen, setMyRoomsOpen] = useState(false);
  const [shardPickerOpen, setShardPickerOpen] = useState(false);

  const availableShards = useMemo(() => {
    const raw = overview?.shards?.length
      ? overview.shards
      : defaultShard === 'shardSeason'
        ? ['shardSeason']
        : [defaultShard || 'shard0', 'shard1', 'shard2', 'shard3'];
    return [...new Set(raw.filter(Boolean))];
  }, [defaultShard, overview?.shards]);

  // Sync default shard once on login/account change
  useEffect(() => {
    if (mode === 'unauthenticated') {
      hasSyncedDefaultShardRef.current = false;
      return;
    }
    if (!hasSyncedDefaultShardRef.current) {
      hasSyncedDefaultShardRef.current = true;
      const target = availableShards.includes(defaultShard)
        ? defaultShard
        : (availableShards[0] ?? 'shard0');
      if (target && target !== shard) {
        setShard(target);
      }
    } else if (availableShards.length > 0 && !availableShards.includes(shard)) {
      setShard(availableShards[0]);
    }
  }, [availableShards, defaultShard, mode, setShard, shard]);

  const mapClientParams = useMemo(
    () => ({serverUrl, token, mode}),
    [mode, serverUrl, token],
  );

  // Fetch world size for active shard
  useEffect(() => {
    if (mode === 'unauthenticated') return;
    void ensureWorldSize(mapClientParams, shard);
  }, [ensureWorldSize, mapClientParams, mode, shard]);

  const activeBounds = worldSizeByShard[shard] ?? DEFAULT_WORLD_BOUNDS;

  const myRooms = useMemo(() => overview?.rooms ?? [], [overview?.rooms]);

  const initialFocusRoom = useMemo(() => {
    if (pendingFocusRoom && pendingFocusRoom.shard === shard) {
      return pendingFocusRoom.roomName;
    }
    const ownedOnShard = myRooms.find(r => r.shard === shard);
    if (ownedOnShard) return ownedOnShard.name;
    return 'W0N0';
  }, [myRooms, pendingFocusRoom, shard]);

  const scheduleViewportFetch = useCallback(
    (win: VisibleRoomWindow, force = false) => {
      if (mode === 'unauthenticated' || win.rooms.length === 0) return;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      const delay = force ? 0 : VIEWPORT_FETCH_DEBOUNCE_MS;
      debounceTimerRef.current = setTimeout(() => {
        void fetchViewportStats(mapClientParams, win.rooms, {
          force,
          shard,
          displayMode,
        });
        if (win.lod !== 'overview' && win.rooms.length > 0) {
          void ensureFallbackTerrains(mapClientParams, shard, win.rooms.slice(0, 160));
        }
      }, delay);
    },
    [displayMode, ensureFallbackTerrains, fetchViewportStats, mapClientParams, mode, shard],
  );

  const handleVisibleWindowChange = useCallback(
    (win: VisibleRoomWindow) => {
      lastWindowRef.current = win;
      scheduleViewportFetch(win, false);
      const shouldStreamMap2 =
        isFocused && mode !== 'unauthenticated' && win.lod !== 'overview' && win.rooms.length > 0;
      syncRoomMap2Subscriptions(mapClientParams, shard, win.rooms, shouldStreamMap2);
    },
    [isFocused, mapClientParams, mode, scheduleViewportFetch, shard, syncRoomMap2Subscriptions],
  );

  const handleTileImageError = useCallback(
    (roomName: string) => {
      if (mode !== 'live') return;
      void ensureFallbackTerrains(mapClientParams, shard, [roomName], {
        bypassOfficialCheck: true,
      });
    },
    [ensureFallbackTerrains, mapClientParams, mode, shard],
  );

  // Sync on-demand roomMap2 WebSocket subscriptions with tab focus, shard, and unmount lifecycle
  useEffect(() => {
    const win = lastWindowRef.current;
    const shouldStreamMap2 = Boolean(
      isFocused && mode !== 'unauthenticated' && win && win.lod !== 'overview' && win.rooms.length > 0,
    );
    syncRoomMap2Subscriptions(
      mapClientParams,
      shard,
      shouldStreamMap2 && win ? win.rooms : [],
      shouldStreamMap2,
    );
    return () => {
      syncRoomMap2Subscriptions(mapClientParams, shard, [], false);
    };
  }, [isFocused, mapClientParams, mode, shard, syncRoomMap2Subscriptions]);

  // Re-fetch active viewport whenever displayMode or shard changes
  useEffect(() => {
    if (lastWindowRef.current && lastWindowRef.current.rooms.length > 0) {
      scheduleViewportFetch(lastWindowRef.current, false);
    }
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [displayMode, scheduleViewportFetch, shard]);

  const activeDetailRoom = useMemo(() => {
    if (!selectedDetailRoom) return null;
    const owned = overview?.rooms.find(
      r => r.name === selectedDetailRoom.name && r.shard === selectedDetailRoom.shard,
    );
    if (owned) return owned;
    if (
      lookupRoom &&
      lookupRoom.name === selectedDetailRoom.name &&
      lookupRoom.shard === selectedDetailRoom.shard
    ) {
      return lookupRoom;
    }
    return null;
  }, [lookupRoom, overview?.rooms, selectedDetailRoom]);

  const selectedRoomStat = selectedRoomName
    ? roomsByKey[mapRoomKey(shard, selectedRoomName)]
    : undefined;
  const selectedRoomOwner = selectedRoomStat?.ownerUserId
    ? usersById[selectedRoomStat.ownerUserId]
    : undefined;

  const activeModeMeta = useMemo(() => getDisplayModeMeta(displayMode), [displayMode]);

  const handleSearchSubmit = () => {
    const normalized = searchInput.trim().toUpperCase();
    if (!normalized) {
      Keyboard.dismiss();
      return;
    }
    const parsed = parseRoomName(normalized);
    if (!isValidRoomName(normalized) || !parsed) {
      setSearchError('请输入有效坐标（如 W14N23）');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }
    if (!isWithinWorldBounds(parsed.wx, parsed.wy, activeBounds)) {
      setSearchError(`${normalized} 超出 ${shard} 世界边界`);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }
    setSearchError(null);
    Keyboard.dismiss();
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    selectRoom(normalized);
    canvasRef.current?.focusRoom(normalized, 104, true);
    void fetchViewportStats(mapClientParams, [normalized], {shard, displayMode});
  };

  const handleJumpToOwnedRoom = (roomName: string, targetShard: string) => {
    if (targetShard !== shard) {
      setPendingFocusRoom({shard: targetShard, roomName});
      setShard(targetShard);
      selectRoom(roomName);
    } else {
      setPendingFocusRoom(null);
      selectRoom(roomName);
      canvasRef.current?.focusRoom(roomName, 108, true);
    }
  };

  const handleOpenSelectedRoomDetail = async () => {
    if (!selectedRoomName || mode === 'unauthenticated') return;
    await lookupAndOpenRoom(
      {serverUrl, token: token ?? '', userId, mode},
      selectedRoomName,
      shard,
    );
  };

  const handleOpenOwnerProfile = (owner: MapRoomUser) => {
    if (mode === 'unauthenticated') return;
    void openPlayerProfile(
      {serverUrl, token, username, userId, defaultShard: shard, mode},
      {username: owner.username, userId: owner.id},
    );
  };

  const handleMessagePlayer = (profile: PlayerProfileSummary) => {
    useMessagesStore.setState(state => ({
      respondentMeta: {
        ...state.respondentMeta,
        [profile.userId]: {
          userId: profile.userId,
          username: profile.username,
          badge: profile.badge,
        },
      },
    }));
    closePlayerProfile();
    router.push({
      pathname: '/messages/[respondentId]',
      params: {respondentId: profile.userId, username: profile.username},
    });
  };

  const handleForceRefresh = () => {
    void Haptics.selectionAsync();
    if (lastWindowRef.current && lastWindowRef.current.rooms.length > 0) {
      scheduleViewportFetch(lastWindowRef.current, true);
    }
  };

  const topOffset = Math.max(insets.top, 12) + 8;
  const bottomCardOffset = Platform.OS === 'ios' ? 96 : 80;
  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;

  const activeDetailTerrain = useMemo(() => {
    if (!activeDetailRoom) return null;
    const key = mapRoomKey(activeDetailRoom.shard, activeDetailRoom.name);
    return overviewTerrains[key] ?? terrainsByKey[key] ?? null;
  }, [activeDetailRoom, overviewTerrains, terrainsByKey]);

  return (
    <View style={styles.root}>
      {/* Full-bleed interactive world map canvas */}
      <WorldMapCanvas
        ref={canvasRef}
        shard={shard}
        serverUrl={serverUrl}
        token={token}
        mode={mode}
        currentUserId={userId}
        bounds={activeBounds}
        displayMode={displayMode}
        roomsByKey={roomsByKey}
        usersById={usersById}
        terrainsByKey={terrainsByKey}
        roomMap2ByKey={roomMap2ByKey}
        statsMaxByMode={statsMaxByMode}
        selectedRoomName={selectedRoomName}
        initialFocusRoom={initialFocusRoom}
        onSelectRoom={roomName => {
          Keyboard.dismiss();
          selectRoom(roomName);
        }}
        onVisibleWindowChange={handleVisibleWindowChange}
        onTileImageError={handleTileImageError}
      />

      {/* Top floating Apple Maps control bar */}
      <View
        style={[styles.topOverlay, {top: topOffset}]}
        pointerEvents="box-none">
        <View style={styles.topRow}>
          {/* Left: Shard selector capsule */}
          <FloatingSurface style={styles.shardCapsule}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`切换分片，当前 ${shard}`}
              onPress={() => {
                void Haptics.selectionAsync();
                setShardPickerOpen(true);
              }}
              style={({pressed}) => [
                styles.shardBtn,
                {opacity: pressed ? 0.72 : 1},
              ]}>
              <Text style={[styles.shardBtnText, {color: palette.textPrimary}]}>{shard}</Text>
              <AppIcon
                sf="chevron.down"
                size={11}
                weight="semibold"
                color={palette.textSecondary}
                fallback={<ChevronDown size={13} color={palette.textSecondary} />}
              />
            </Pressable>
          </FloatingSurface>

          {/* Center: Compact room coordinate search */}
          <FloatingSurface style={styles.searchCapsule}>
            <View style={styles.searchRow}>
              <AppIcon
                sf="magnifyingglass"
                size={15}
                color={palette.textMuted}
                fallback={<Search size={15} color={palette.textMuted} />}
              />
              <TextInput
                value={searchInput}
                onChangeText={text => {
                  setSearchInput(text.toUpperCase());
                  if (searchError) setSearchError(null);
                }}
                placeholder="搜房间 W14N23"
                placeholderTextColor={palette.textMuted}
                autoCapitalize="characters"
                autoCorrect={false}
                returnKeyType="search"
                onSubmitEditing={handleSearchSubmit}
                style={[styles.searchInput, {color: palette.textPrimary}]}
              />
              {searchInput.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="清空搜索"
                  onPress={() => {
                    setSearchInput('');
                    setSearchError(null);
                  }}
                  hitSlop={8}>
                  <AppIcon
                    sf="xmark.circle.fill"
                    size={15}
                    color={palette.textMuted}
                    fallback={<X size={15} color={palette.textMuted} />}
                  />
                </Pressable>
              ) : null}
            </View>
          </FloatingSurface>

          {/* Right: Leaderboard quick entry (preserves 1.5B route) */}
          <FloatingSurface style={styles.iconCapsule}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="打开排行榜与玩家搜索"
              onPress={() => {
                void Haptics.selectionAsync();
                router.push('/leaderboard');
              }}
              style={({pressed}) => [
                styles.squareIconBtn,
                {opacity: pressed ? 0.72 : 1},
              ]}>
              <AppIcon
                sf="trophy.fill"
                size={17}
                color={palette.accent}
                fallback={<Trophy size={17} color={palette.accent} />}
              />
            </Pressable>
          </FloatingSurface>
        </View>

        {/* Sub-row: Active display mode legend pill + loading/error status */}
        <View style={styles.statusSubRow} pointerEvents="box-none">
          <FloatingSurface style={styles.modePillSurface}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="切换地图显示模式"
              onPress={() => {
                void Haptics.selectionAsync();
                setLayerSheetOpen(true);
              }}
              style={({pressed}) => [
                styles.modePillBtn,
                {opacity: pressed ? 0.75 : 1},
              ]}>
              <View
                style={[
                  styles.modeDot,
                  {backgroundColor: activeModeMeta.legend[0]?.color ?? palette.accent},
                ]}
              />
              <Text style={[styles.modePillText, {color: palette.textPrimary}]}>
                {activeModeMeta.label}
              </Text>
              {loadingStats ? (
                <ActivityIndicator size="small" color={palette.accent} style={styles.miniSpinner} />
              ) : null}
            </Pressable>
          </FloatingSurface>

          {searchError ? (
            <View style={[styles.errorPill, {backgroundColor: palette.danger}]}>
              <Text style={styles.errorPillText}>{searchError}</Text>
            </View>
          ) : mapError ? (
            <Pressable
              accessibilityRole="button"
              onPress={handleForceRefresh}
              style={[styles.errorPill, {backgroundColor: palette.warning}]}>
              <Text style={styles.errorPillText} numberOfLines={1}>
                加载受限 · 点此重试
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Right floating vertical controls */}
      <View
        style={[styles.rightRail, {top: topOffset + 96}]}
        pointerEvents="box-none">
        <FloatingSurface style={styles.controlGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="地图图层与显示模式"
            onPress={() => {
              void Haptics.selectionAsync();
              setLayerSheetOpen(true);
            }}
            style={({pressed}) => [styles.railBtn, {opacity: pressed ? 0.65 : 1}]}>
            <AppIcon
              sf="square.3.layers.3d"
              size={18}
              color={palette.accent}
              fallback={<Layers size={18} color={palette.accent} />}
            />
          </Pressable>

          <View style={[styles.railDivider, {backgroundColor: palette.separator}]} />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="快速跳转我的房间"
            onPress={() => {
              void Haptics.selectionAsync();
              if (myRooms.length === 1) {
                handleJumpToOwnedRoom(myRooms[0].name, myRooms[0].shard);
              } else {
                setMyRoomsOpen(true);
              }
            }}
            style={({pressed}) => [styles.railBtn, {opacity: pressed ? 0.65 : 1}]}>
            <AppIcon
              sf="location.fill"
              size={17}
              color={palette.textPrimary}
              fallback={<Home size={18} color={palette.textPrimary} />}
            />
          </Pressable>
        </FloatingSurface>

        <FloatingSurface style={styles.controlGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="放大地图"
            onPress={() => {
              void Haptics.selectionAsync();
              canvasRef.current?.zoomBy(1.38);
            }}
            style={({pressed}) => [styles.railBtn, {opacity: pressed ? 0.65 : 1}]}>
            <AppIcon
              sf="plus"
              size={17}
              weight="semibold"
              color={palette.textPrimary}
              fallback={<Plus size={18} color={palette.textPrimary} />}
            />
          </Pressable>

          <View style={[styles.railDivider, {backgroundColor: palette.separator}]} />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="缩小地图"
            onPress={() => {
              void Haptics.selectionAsync();
              canvasRef.current?.zoomBy(0.72);
            }}
            style={({pressed}) => [styles.railBtn, {opacity: pressed ? 0.65 : 1}]}>
            <AppIcon
              sf="minus"
              size={17}
              weight="semibold"
              color={palette.textPrimary}
              fallback={<Minus size={18} color={palette.textPrimary} />}
            />
          </Pressable>

          <View style={[styles.railDivider, {backgroundColor: palette.separator}]} />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="刷新当前视口地图数据"
            onPress={handleForceRefresh}
            style={({pressed}) => [styles.railBtn, {opacity: pressed ? 0.65 : 1}]}>
            <AppIcon
              sf="arrow.clockwise"
              size={16}
              weight="semibold"
              color={palette.textPrimary}
              fallback={<RefreshCw size={16} color={palette.textPrimary} />}
            />
          </Pressable>
        </FloatingSurface>
      </View>

      {/* Bottom floating selected room card or subtle gesture hint */}
      <View
        style={[styles.bottomOverlay, {bottom: bottomCardOffset}]}
        pointerEvents="box-none">
        {selectedRoomName ? (
          <WorldMapRoomCard
            roomName={selectedRoomName}
            shard={shard}
            stat={selectedRoomStat}
            owner={selectedRoomOwner}
            displayMode={displayMode}
            currentUserId={userId}
            serverUrl={serverUrl}
            token={token}
            mode={mode}
            detailLoading={roomDetailLoading}
            onCenterRoom={() => {
              canvasRef.current?.focusRoom(selectedRoomName, 112, true);
            }}
            onEnterLiveRoom={() => {
              router.push({
                pathname: '/room/[roomName]',
                params: {roomName: selectedRoomName, shard},
              });
            }}
            onEnterRoomHistory={() => {
              router.push({
                pathname: '/room/[roomName]',
                params: {roomName: selectedRoomName, shard, mode: 'history'},
              });
            }}
            onOpenRoomDetail={() => void handleOpenSelectedRoomDetail()}
            onOpenPlayerProfile={handleOpenOwnerProfile}
            onClose={() => selectRoom(null)}
          />
        ) : (
          <View style={styles.hintWrap} pointerEvents="none">
            <FloatingSurface style={styles.hintPill}>
              <Text style={[styles.hintText, {color: palette.textSecondary}]}>
                拖拽巡航 · 双指缩放 · 点选任意房间
              </Text>
            </FloatingSurface>
          </View>
        )}
      </View>

      {/* Shard Picker Sheet */}
      <Modal
        visible={shardPickerOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShardPickerOpen(false)}>
        <SafeAreaView style={[styles.modalContainer, {backgroundColor: sheetBg}]} edges={['top', 'bottom']}>
          <View style={styles.grabberRow}>
            <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
          </View>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, {color: palette.textPrimary}]}>选择 Shard 分片</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setShardPickerOpen(false)}
              style={[
                styles.modalCloseBtn,
                {backgroundColor: isDark ? palette.bgTertiary : palette.bgMuted},
              ]}>
              <AppIcon
                sf="xmark"
                size={15}
                weight="semibold"
                color={palette.textSecondary}
                fallback={<X size={16} color={palette.textSecondary} />}
              />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.shardList}>
            {availableShards.map(sh => {
              const active = sh === shard;
              const ownedCount = myRooms.filter(r => r.shard === sh).length;
              return (
                <Pressable
                  key={sh}
                  accessibilityRole="button"
                  accessibilityState={{selected: active}}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setPendingFocusRoom(null);
                    setShard(sh);
                    setShardPickerOpen(false);
                  }}
                  style={({pressed}) => [
                    styles.shardItem,
                    {
                      backgroundColor: cardBg,
                      borderColor: active ? palette.accent : palette.separator,
                      borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}>
                  <View style={styles.shardItemLeft}>
                    <Text style={[styles.shardItemName, {color: palette.textPrimary}]}>{sh}</Text>
                    <Text style={[styles.shardItemMeta, {color: palette.textSecondary}]}>
                      {ownedCount > 0 ? `己方 ${ownedCount} 座房间` : '自由探索世界版图'}
                    </Text>
                  </View>
                  {active ? (
                    <View style={[styles.checkCircle, {backgroundColor: palette.accent}]}>
                      <AppIcon
                        sf="checkmark"
                        size={13}
                        weight="bold"
                        color={palette.accentText}
                        fallback={<Check size={14} color={palette.accentText} />}
                      />
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Layer / Display Mode Sheet */}
      <WorldMapLayerSheet
        visible={layerSheetOpen}
        displayMode={displayMode}
        onSelectMode={setDisplayMode}
        onClose={() => setLayerSheetOpen(false)}
      />

      {/* My Rooms Quick Jump Sheet */}
      <WorldMapMyRoomsModal
        visible={myRoomsOpen}
        rooms={myRooms}
        currentShard={shard}
        onSelectRoom={handleJumpToOwnedRoom}
        onClose={() => setMyRoomsOpen(false)}
      />

      {/* Official Room Detail Modal (gated via usePathname) */}
      <RoomDetailModal
        visible={isFocused && Boolean(activeDetailRoom)}
        room={activeDetailRoom}
        encodedTerrain={activeDetailTerrain}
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

      {/* Official Player Profile Sheet (gated via usePathname) */}
      <PlayerProfileSheet
        visible={isFocused && playerProfileOpen}
        profile={playerProfile}
        loading={playerProfileLoading}
        error={playerProfileError}
        terrains={playerTerrains}
        serverUrl={serverUrl}
        token={token}
        currentUserId={userId}
        mode={mode}
        onClose={closePlayerProfile}
        onMessagePlayer={handleMessagePlayer}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0B0D12',
  },
  surfaceBase: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: {width: 0, height: 4},
    elevation: 6,
  },
  topOverlay: {
    position: 'absolute',
    left: 12,
    right: 12,
    gap: 8,
    zIndex: 30,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  shardCapsule: {
    borderRadius: RADIUS.pill,
  },
  shardBtn: {
    height: 42,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  shardBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  searchCapsule: {
    flex: 1,
    borderRadius: RADIUS.pill,
  },
  searchRow: {
    height: 42,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: {
    flex: 1,
    height: 40,
    fontSize: 14,
    fontFamily: MONO_FONT,
    fontWeight: '600',
  },
  iconCapsule: {
    borderRadius: 21,
  },
  squareIconBtn: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  modePillSurface: {
    borderRadius: RADIUS.pill,
  },
  modePillBtn: {
    height: 30,
    paddingHorizontal: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  modePillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  miniSpinner: {
    transform: [{scale: 0.72}],
  },
  errorPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  errorPillText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '700',
  },
  rightRail: {
    position: 'absolute',
    right: 12,
    gap: 10,
    zIndex: 25,
  },
  controlGroup: {
    width: 44,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  railBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  railDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 8,
  },
  bottomOverlay: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 30,
  },
  hintWrap: {
    alignItems: 'center',
  },
  hintPill: {
    borderRadius: RADIUS.pill,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  hintText: {
    fontSize: 12,
    fontWeight: '600',
  },
  modalContainer: {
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
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
  },
  modalTitle: {
    ...TYPOGRAPHY.headline,
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shardList: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: 32,
    gap: SPACING.sm,
  },
  shardItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
  },
  shardItemLeft: {
    gap: 2,
  },
  shardItemName: {
    fontSize: 16,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  shardItemMeta: {
    fontSize: 12,
  },
  checkCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
