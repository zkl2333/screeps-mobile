import {GlassView, isLiquidGlassAvailable} from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import {useLocalSearchParams, usePathname, useRouter} from 'expo-router';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BarChart3,
  ChevronLeft,
  Compass,
  Layers,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';

import {formatNumber} from '@core/format';
import type {PlayerProfileSummary} from '@core/leaderboard';
import type {ObjectInspectOwner} from '@core/live-room-inspector';
import {
  computeNeighborRooms,
  getObjectsAtTile,
  normalizeRoomObjects,
} from '@core/live-room-state';
import {AppIcon} from '@/components/AppIcon';
import {
  LiveRoomCanvas,
  type LiveRoomCanvasHandle,
} from '@/components/LiveRoomCanvas';
import {LiveRoomInspectorSheet} from '@/components/LiveRoomInspectorSheet';
import {PlayerProfileSheet} from '@/components/PlayerProfileSheet';
import {RoomDetailModal} from '@/components/RoomDetailModal';
import {useAuthStore} from '@/stores/useAuthStore';
import {useLeaderboardStore} from '@/stores/useLeaderboardStore';
import {
  useLiveRoomStore,
  type LiveRoomLayerOptions,
  type LiveRoomTileCoord,
} from '@/stores/useLiveRoomStore';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {mapRoomKey, useWorldMapStore} from '@/stores/useWorldMapStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

interface FloatingGlassProps {
  children: React.ReactNode;
  style?: any;
}

function FloatingGlass({children, style}: FloatingGlassProps) {
  const {palette, isDark, appearance} = useTheme();
  const useGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const fallbackBg = isDark ? 'rgba(24, 26, 32, 0.90)' : 'rgba(255, 255, 255, 0.92)';

  if (useGlass) {
    return (
      <GlassView
        glassEffectStyle="regular"
        colorScheme={appearance}
        style={[
          styles.glassBase,
          {borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.08)'},
          style,
        ]}>
        {children}
      </GlassView>
    );
  }

  return (
    <View
      style={[
        styles.glassBase,
        {backgroundColor: fallbackBg, borderColor: palette.border},
        style,
      ]}>
      {children}
    </View>
  );
}

const LAYER_CONFIG: Array<{
  key: keyof LiveRoomLayerOptions;
  label: string;
  desc: string;
}> = [
  {key: 'visuals', label: 'RoomVisual 标注', desc: '显示脚本绘制的图形、圈选与文本注释'},
  {key: 'effects', label: '射线与动作特效', desc: '显示攻击激光、治疗、建造、维修与升级光束'},
  {key: 'labels', label: 'creep 名称与气泡', desc: '在画布上展示 creep 名称与 say 发言气泡'},
  {key: 'grid', label: '50×50 坐标网格', desc: '叠加细网格线辅助查看精确格子坐标'},
];

export default function LiveRoomScreen() {
  const {palette, isDark} = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const pathname = usePathname();
  const params = useLocalSearchParams<{roomName?: string; shard?: string}>();

  const isRouteActive = pathname.startsWith('/room/');

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const userId = useAuthStore(s => s.userId);
  const username = useAuthStore(s => s.username);
  const defaultShard = useAuthStore(s => s.defaultShard);

  const activeRoomName = useMemo(() => {
    const raw = Array.isArray(params.roomName) ? params.roomName[0] : params.roomName;
    return String(raw ?? '').trim().toUpperCase();
  }, [params.roomName]);

  const activeShard = useMemo(() => {
    const raw = Array.isArray(params.shard) ? params.shard[0] : params.shard;
    const cleaned = String(raw ?? '').trim();
    return cleaned || defaultShard || 'shard0';
  }, [defaultShard, params.shard]);

  const status = useLiveRoomStore(s => s.status);
  const paused = useLiveRoomStore(s => s.paused);
  const loading = useLiveRoomStore(s => s.loading);
  const error = useLiveRoomStore(s => s.error);
  const terrainEncoded = useLiveRoomStore(s => s.terrainEncoded);
  const roomState = useLiveRoomStore(s => s.roomState);
  const selectedTile = useLiveRoomStore(s => s.selectedTile);
  const selectedObjectId = useLiveRoomStore(s => s.selectedObjectId);
  const layers = useLiveRoomStore(s => s.layers);
  const openRoom = useLiveRoomStore(s => s.openRoom);
  const closeRoom = useLiveRoomStore(s => s.closeRoom);
  const togglePaused = useLiveRoomStore(s => s.togglePaused);
  const selectTile = useLiveRoomStore(s => s.selectTile);
  const selectObjectId = useLiveRoomStore(s => s.selectObjectId);
  const toggleLayer = useLiveRoomStore(s => s.toggleLayer);
  const reconnect = useLiveRoomStore(s => s.reconnect);

  const overview = useOverviewStore(s => s.overview);
  const selectedDetailRoom = useOverviewStore(s => s.selectedRoom);
  const lookupRoom = useOverviewStore(s => s.lookupRoom);
  const roomDetailLoading = useOverviewStore(s => s.roomDetailLoading);
  const roomDetailError = useOverviewStore(s => s.roomDetailError);
  const lookupAndOpenRoom = useOverviewStore(s => s.lookupAndOpenRoom);
  const refreshRoomDetail = useOverviewStore(s => s.refreshRoomDetail);
  const closeRoomDetail = useOverviewStore(s => s.closeRoomDetail);

  const playerProfileOpen = useLeaderboardStore(s => s.playerProfileOpen);
  const playerProfile = useLeaderboardStore(s => s.playerProfile);
  const playerProfileLoading = useLeaderboardStore(s => s.playerProfileLoading);
  const playerProfileError = useLeaderboardStore(s => s.playerProfileError);
  const playerTerrains = useLeaderboardStore(s => s.playerTerrains);
  const openPlayerProfile = useLeaderboardStore(s => s.openPlayerProfile);
  const closePlayerProfile = useLeaderboardStore(s => s.closePlayerProfile);

  const canvasRef = useRef<LiveRoomCanvasHandle | null>(null);
  const [layerModalOpen, setLayerModalOpen] = useState(false);
  const [roomsModalOpen, setRoomsModalOpen] = useState(false);

  // Subscribe on mount / room change; unsubscribe and teardown immediately on leave
  useEffect(() => {
    if (!activeRoomName || mode === 'unauthenticated') return;
    const key = mapRoomKey(activeShard, activeRoomName);
    const seedTerrain =
      mode === 'live'
        ? useOverviewStore.getState().terrainByRoom[key] ??
          useWorldMapStore.getState().terrainsByKey[key] ??
          null
        : null;

    openRoom(
      {serverUrl, token, mode, userId},
      activeRoomName,
      activeShard,
      seedTerrain,
    );

    return () => {
      closeRoom();
    };
  }, [activeRoomName, activeShard, closeRoom, mode, openRoom, serverUrl, token, userId]);

  const effectiveUserId = mode === 'demo' ? 'demo_user_001' : userId;

  const normalized = useMemo(
    () => normalizeRoomObjects(roomState, effectiveUserId, activeRoomName),
    [activeRoomName, effectiveUserId, roomState],
  );

  // Follow selected object smoothly if it is a moving creep
  const trackedObject = useMemo(() => {
    if (!selectedObjectId) return null;
    return roomState.objects[selectedObjectId] ?? null;
  }, [roomState.objects, selectedObjectId]);

  const effectiveSelectedTile: LiveRoomTileCoord | null = useMemo(() => {
    if (trackedObject && Number.isInteger(trackedObject.x) && Number.isInteger(trackedObject.y)) {
      return {x: trackedObject.x, y: trackedObject.y};
    }
    return selectedTile;
  }, [selectedTile, trackedObject]);

  const tileObjects = useMemo(() => {
    if (!effectiveSelectedTile) return [];
    const fromMap = normalized.byTile.get(`${effectiveSelectedTile.x},${effectiveSelectedTile.y}`);
    if (fromMap) return fromMap;
    return getObjectsAtTile(
      roomState.objects,
      effectiveSelectedTile.x,
      effectiveSelectedTile.y,
      normalized.flags,
    );
  }, [effectiveSelectedTile, normalized.byTile, normalized.flags, roomState.objects]);

  const activeObject = useMemo(() => {
    if (tileObjects.length === 0) return null;
    if (selectedObjectId) {
      const matched = tileObjects.find(o => o._id === selectedObjectId);
      if (matched) return matched;
    }
    return tileObjects[0] ?? null;
  }, [selectedObjectId, tileObjects]);

  const selectedTerrainChar = useMemo(() => {
    if (!effectiveSelectedTile || !terrainEncoded || terrainEncoded.length !== 2500) return null;
    return terrainEncoded[effectiveSelectedTile.y * 50 + effectiveSelectedTile.x] ?? null;
  }, [effectiveSelectedTile, terrainEncoded]);

  const neighbors = useMemo(() => computeNeighborRooms(activeRoomName), [activeRoomName]);
  const myRooms = useMemo(() => overview?.rooms ?? [], [overview?.rooms]);

  const handleSelectTile = useCallback(
    (tile: LiveRoomTileCoord) => {
      const objectsAt =
        normalized.byTile.get(`${tile.x},${tile.y}`) ??
        getObjectsAtTile(roomState.objects, tile.x, tile.y, normalized.flags);
      const topId = objectsAt[0]?._id ?? null;
      selectTile(tile, topId);
    },
    [normalized.byTile, normalized.flags, roomState.objects, selectTile],
  );

  const handleNavigateRoom = useCallback(
    (targetRoom: string, targetShard: string) => {
      if (!targetRoom) return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setRoomsModalOpen(false);
      router.replace({
        pathname: '/room/[roomName]',
        params: {roomName: targetRoom, shard: targetShard},
      });
    },
    [router],
  );

  const handleOpenStatsDetail = useCallback(() => {
    if (!activeRoomName || mode === 'unauthenticated') return;
    void Haptics.selectionAsync();
    void lookupAndOpenRoom(
      {serverUrl, token: token ?? '', userId, mode},
      activeRoomName,
      activeShard,
    );
  }, [activeRoomName, activeShard, lookupAndOpenRoom, mode, serverUrl, token, userId]);

  const handleOpenOwnerProfile = useCallback(
    (owner: ObjectInspectOwner) => {
      if (owner.isNpc || mode === 'unauthenticated') return;
      void openPlayerProfile(
        {serverUrl, token, username, userId, defaultShard: activeShard, mode},
        {username: owner.username, userId: owner.userId},
      );
    },
    [activeShard, mode, openPlayerProfile, serverUrl, token, userId, username],
  );

  const handleMessagePlayer = useCallback(
    (profile: PlayerProfileSummary) => {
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
    },
    [closePlayerProfile, router],
  );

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

  const statusMeta = useMemo(() => {
    if (paused) {
      return {label: '已暂停', color: palette.warning};
    }
    if (status === 'demo') {
      return {label: 'DEMO', color: palette.success};
    }
    if (status === 'live') {
      return {label: 'LIVE', color: palette.success};
    }
    if (status === 'reconnecting') {
      return {label: '重连中', color: palette.warning};
    }
    if (status === 'error') {
      return {label: '连接异常', color: palette.danger};
    }
    return {label: '连接中', color: palette.accent};
  }, [palette.accent, palette.danger, palette.success, palette.warning, paused, status]);

  const topOffset = Math.max(insets.top, 10) + 6;
  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;

  return (
    <View style={styles.root}>
      {/* Full-bleed 50x50 Interactive Live Room Canvas */}
      <LiveRoomCanvas
        ref={canvasRef}
        roomName={`${activeShard}:${activeRoomName}`}
        terrainEncoded={terrainEncoded}
        normalized={normalized}
        gameTime={roomState.gameTime}
        currentUserId={effectiveUserId}
        selectedTile={effectiveSelectedTile}
        layers={layers}
        onSelectTile={handleSelectTile}
      />

      {/* Top Floating Glass Control Bar */}
      <View style={[styles.topOverlay, {top: topOffset}]} pointerEvents="box-none">
        <View style={styles.topRow}>
          {/* Left: Back + Room Title + Live Status / Tick */}
          <FloatingGlass style={styles.titleCapsule}>
            <View style={styles.titleInner}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="返回上一页"
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.back();
                }}
                style={({pressed}) => [
                  styles.backBtn,
                  {opacity: pressed ? 0.65 : 1},
                ]}>
                <AppIcon
                  sf="chevron.left"
                  size={16}
                  weight="semibold"
                  color={palette.textPrimary}
                  fallback={<ChevronLeft size={19} color={palette.textPrimary} />}
                />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="切换房间"
                onPress={() => {
                  void Haptics.selectionAsync();
                  setRoomsModalOpen(true);
                }}
                style={({pressed}) => [
                  styles.roomMetaBtn,
                  {opacity: pressed ? 0.75 : 1},
                ]}>
                <View style={styles.roomNameLine}>
                  <Text style={[styles.roomTitle, {color: palette.textPrimary}]} numberOfLines={1}>
                    {activeRoomName || '—'}
                  </Text>
                  <Text style={[styles.shardLabel, {color: palette.textSecondary}]} numberOfLines={1}>
                    · {activeShard}
                  </Text>
                </View>
                <View style={styles.tickLine}>
                  <View style={[styles.statusDot, {backgroundColor: statusMeta.color}]} />
                  <Text style={[styles.tickText, {color: palette.textSecondary}]} numberOfLines={1}>
                    {statusMeta.label}
                    {roomState.gameTime !== null
                      ? ` · #${formatNumber(roomState.gameTime, 'full')}`
                      : ''}
                  </Text>
                </View>
              </Pressable>
            </View>
          </FloatingGlass>

          {/* Right: Pause/Resume, Layers, Room Switcher, Stats */}
          <FloatingGlass style={styles.actionsCapsule}>
            <View style={styles.actionsInner}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={paused ? '恢复实时流' : '暂停实时流'}
                onPress={() => {
                  void Haptics.selectionAsync();
                  togglePaused();
                }}
                style={({pressed}) => [styles.topIconBtn, {opacity: pressed ? 0.65 : 1}]}>
                <AppIcon
                  sf={paused ? 'play.fill' : 'pause.fill'}
                  size={15}
                  color={paused ? palette.warning : palette.textPrimary}
                  fallback={
                    paused ? (
                      <Play size={16} color={palette.warning} />
                    ) : (
                      <Pause size={16} color={palette.textPrimary} />
                    )
                  }
                />
              </Pressable>

              <View style={[styles.vDivider, {backgroundColor: palette.separator}]} />

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="图层开关"
                onPress={() => {
                  void Haptics.selectionAsync();
                  setLayerModalOpen(true);
                }}
                style={({pressed}) => [styles.topIconBtn, {opacity: pressed ? 0.65 : 1}]}>
                <AppIcon
                  sf="square.3.layers.3d"
                  size={16}
                  color={palette.accent}
                  fallback={<Layers size={16} color={palette.accent} />}
                />
              </Pressable>

              <View style={[styles.vDivider, {backgroundColor: palette.separator}]} />

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="切换邻房或我的房间"
                onPress={() => {
                  void Haptics.selectionAsync();
                  setRoomsModalOpen(true);
                }}
                style={({pressed}) => [styles.topIconBtn, {opacity: pressed ? 0.65 : 1}]}>
                <AppIcon
                  sf="safari"
                  size={16}
                  color={palette.textPrimary}
                  fallback={<Compass size={16} color={palette.textPrimary} />}
                />
              </Pressable>

              <View style={[styles.vDivider, {backgroundColor: palette.separator}]} />

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="打开房间统计详情"
                onPress={handleOpenStatsDetail}
                style={({pressed}) => [styles.topIconBtn, {opacity: pressed ? 0.65 : 1}]}>
                <AppIcon
                  sf="chart.bar.fill"
                  size={15}
                  color={palette.textPrimary}
                  fallback={<BarChart3 size={16} color={palette.textPrimary} />}
                />
              </Pressable>
            </View>
          </FloatingGlass>
        </View>

        {/* Connection Loading / Error Banner */}
        {error ? (
          <View style={styles.bannerRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync();
                reconnect();
              }}
              style={[styles.errorPill, {backgroundColor: palette.danger}]}>
              <RefreshCw size={12} color="#FFFFFF" />
              <Text style={styles.errorPillText} numberOfLines={1}>
                {error} · 点击重连
              </Text>
            </Pressable>
          </View>
        ) : loading ? (
          <View style={styles.bannerRow}>
            <FloatingGlass style={styles.loadingPill}>
              <View style={styles.loadingInner}>
                <ActivityIndicator size="small" color={palette.accent} />
                <Text style={[styles.loadingText, {color: palette.textSecondary}]}>
                  正在订阅房间实时流…
                </Text>
              </View>
            </FloatingGlass>
          </View>
        ) : null}
      </View>

      {/* Four-Direction Neighbor Room Quick-Jump Edge Pills */}
      {neighbors.north ? (
        <View
          style={[styles.neighborNorthWrap, {top: topOffset + 58}]}
          pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`前往北邻房 ${neighbors.north}`}
            onPress={() => handleNavigateRoom(neighbors.north!, activeShard)}
            style={({pressed}) => [styles.neighborPill, {opacity: pressed ? 0.9 : 0.76}]}>
            <ArrowUp size={11} color="#E2E8F0" />
            <Text style={styles.neighborText}>{neighbors.north}</Text>
          </Pressable>
        </View>
      ) : null}

      {neighbors.west ? (
        <View style={styles.neighborWestWrap} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`前往西邻房 ${neighbors.west}`}
            onPress={() => handleNavigateRoom(neighbors.west!, activeShard)}
            style={({pressed}) => [styles.neighborPill, {opacity: pressed ? 0.9 : 0.72}]}>
            <ArrowLeft size={11} color="#E2E8F0" />
            <Text style={styles.neighborText}>{neighbors.west}</Text>
          </Pressable>
        </View>
      ) : null}

      {neighbors.east ? (
        <View style={styles.neighborEastWrap} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`前往东邻房 ${neighbors.east}`}
            onPress={() => handleNavigateRoom(neighbors.east!, activeShard)}
            style={({pressed}) => [styles.neighborPill, {opacity: pressed ? 0.9 : 0.72}]}>
            <Text style={styles.neighborText}>{neighbors.east}</Text>
            <ArrowRight size={11} color="#E2E8F0" />
          </Pressable>
        </View>
      ) : null}

      {neighbors.south && !effectiveSelectedTile ? (
        <View
          style={[styles.neighborSouthWrap, {bottom: Math.max(insets.bottom, 10) + 52}]}
          pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`前往南邻房 ${neighbors.south}`}
            onPress={() => handleNavigateRoom(neighbors.south!, activeShard)}
            style={({pressed}) => [styles.neighborPill, {opacity: pressed ? 0.9 : 0.76}]}>
            <ArrowDown size={11} color="#E2E8F0" />
            <Text style={styles.neighborText}>{neighbors.south}</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Right-Side Compact Floating Zoom Controls */}
      <View style={[styles.rightZoomRail, {top: topOffset + 74}]} pointerEvents="box-none">
        <FloatingGlass style={styles.zoomGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="放大房间画面"
            onPress={() => {
              void Haptics.selectionAsync();
              canvasRef.current?.zoomBy(1.42);
            }}
            style={({pressed}) => [styles.zoomBtn, {opacity: pressed ? 0.65 : 1}]}>
            <AppIcon
              sf="plus"
              size={16}
              weight="semibold"
              color={palette.textPrimary}
              fallback={<Plus size={17} color={palette.textPrimary} />}
            />
          </Pressable>

          <View style={[styles.hDivider, {backgroundColor: palette.separator}]} />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="缩小房间画面"
            onPress={() => {
              void Haptics.selectionAsync();
              canvasRef.current?.zoomBy(0.7);
            }}
            style={({pressed}) => [styles.zoomBtn, {opacity: pressed ? 0.65 : 1}]}>
            <AppIcon
              sf="minus"
              size={16}
              weight="semibold"
              color={palette.textPrimary}
              fallback={<Minus size={17} color={palette.textPrimary} />}
            />
          </Pressable>

          <View style={[styles.hDivider, {backgroundColor: palette.separator}]} />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="居中适配 50×50 全房"
            onPress={() => {
              void Haptics.selectionAsync();
              canvasRef.current?.resetFit(true);
            }}
            style={({pressed}) => [styles.zoomBtn, {opacity: pressed ? 0.65 : 1}]}>
            <AppIcon
              sf="arrow.up.left.and.arrow.down.right"
              size={14}
              weight="semibold"
              color={palette.accent}
              fallback={<Maximize2 size={15} color={palette.accent} />}
            />
          </Pressable>
        </FloatingGlass>
      </View>

      {/* Bottom Native Inspector Sheet / Summary Capsule */}
      <LiveRoomInspectorSheet
        selectedTile={effectiveSelectedTile}
        tileObjects={tileObjects}
        activeObject={activeObject}
        terrainChar={selectedTerrainChar}
        users={roomState.users}
        gameTime={roomState.gameTime}
        currentUserId={effectiveUserId}
        summary={normalized.summary}
        serverUrl={serverUrl}
        token={token}
        mode={mode}
        bottomInset={insets.bottom}
        onSelectObjectId={id => selectObjectId(id)}
        onOpenPlayerProfile={handleOpenOwnerProfile}
        onClose={() => selectTile(null, null)}
      />

      {/* Layer Toggles Modal */}
      <Modal
        visible={layerModalOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setLayerModalOpen(false)}>
        <SafeAreaView style={[styles.modalRoot, {backgroundColor: sheetBg}]} edges={['top', 'bottom']}>
          <View style={styles.grabberRow}>
            <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
          </View>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, {color: palette.textPrimary}]}>图层显示设置</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setLayerModalOpen(false)}
              style={[
                styles.modalCloseBtn,
                {backgroundColor: isDark ? palette.bgTertiary : palette.bgMuted},
              ]}>
              <AppIcon
                sf="xmark"
                size={14}
                weight="semibold"
                color={palette.textSecondary}
                fallback={<X size={16} color={palette.textSecondary} />}
              />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.modalBody}>
            <View style={[styles.modalCard, {backgroundColor: cardBg}]}>
              {LAYER_CONFIG.map((item, idx) => (
                <View
                  key={item.key}
                  style={[
                    styles.layerRow,
                    idx > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: palette.separator,
                    },
                  ]}>
                  <View style={styles.layerTextCol}>
                    <Text style={[styles.layerTitle, {color: palette.textPrimary}]}>{item.label}</Text>
                    <Text style={[styles.layerDesc, {color: palette.textSecondary}]}>{item.desc}</Text>
                  </View>
                  <Switch
                    value={layers[item.key]}
                    onValueChange={() => {
                      void Haptics.selectionAsync();
                      toggleLayer(item.key);
                    }}
                    trackColor={{false: palette.bgMuted, true: palette.accent}}
                  />
                </View>
              ))}
            </View>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Neighbor & My Rooms Quick Switcher Modal */}
      <Modal
        visible={roomsModalOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setRoomsModalOpen(false)}>
        <SafeAreaView style={[styles.modalRoot, {backgroundColor: sheetBg}]} edges={['top', 'bottom']}>
          <View style={styles.grabberRow}>
            <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
          </View>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, {color: palette.textPrimary}]}>切换实时房间</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setRoomsModalOpen(false)}
              style={[
                styles.modalCloseBtn,
                {backgroundColor: isDark ? palette.bgTertiary : palette.bgMuted},
              ]}>
              <AppIcon
                sf="xmark"
                size={14}
                weight="semibold"
                color={palette.textSecondary}
                fallback={<X size={16} color={palette.textSecondary} />}
              />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.modalBody}>
            <Text style={[styles.modalSectionHeader, {color: palette.textSecondary}]}>
              当前邻房 · {activeShard}
            </Text>
            <View style={styles.neighborGrid}>
              {(
                [
                  {dir: '北', room: neighbors.north},
                  {dir: '南', room: neighbors.south},
                  {dir: '西', room: neighbors.west},
                  {dir: '东', room: neighbors.east},
                ] as const
              ).map(item =>
                item.room ? (
                  <Pressable
                    key={item.dir}
                    accessibilityRole="button"
                    onPress={() => handleNavigateRoom(item.room!, activeShard)}
                    style={({pressed}) => [
                      styles.neighborTileBtn,
                      {backgroundColor: cardBg, opacity: pressed ? 0.72 : 1},
                    ]}>
                    <Text style={[styles.neighborDirLabel, {color: palette.textMuted}]}>
                      {item.dir}邻房
                    </Text>
                    <Text style={[styles.neighborRoomLabel, {color: palette.textPrimary}]}>
                      {item.room}
                    </Text>
                  </Pressable>
                ) : null,
              )}
            </View>

            <Text style={[styles.modalSectionHeader, {color: palette.textSecondary}]}>
              我的房间 ({myRooms.length})
            </Text>
            {myRooms.length === 0 ? (
              <View style={[styles.emptyRoomsCard, {backgroundColor: cardBg}]}>
                <Text style={[styles.emptyRoomsText, {color: palette.textSecondary}]}>
                  当前账号暂无已加载的自有房间列表
                </Text>
              </View>
            ) : (
              myRooms.map(room => {
                const isCurrent = room.name === activeRoomName && room.shard === activeShard;
                return (
                  <Pressable
                    key={`${room.shard}:${room.name}`}
                    accessibilityRole="button"
                    onPress={() => handleNavigateRoom(room.name, room.shard)}
                    style={({pressed}) => [
                      styles.myRoomRow,
                      {
                        backgroundColor: cardBg,
                        borderColor: isCurrent ? palette.accent : 'transparent',
                        borderWidth: isCurrent ? 1.5 : 0,
                        opacity: pressed ? 0.75 : 1,
                      },
                    ]}>
                    <View style={styles.myRoomInfo}>
                      <View style={styles.myRoomTop}>
                        <Text style={[styles.myRoomName, {color: palette.textPrimary}]}>
                          {room.name}
                        </Text>
                        <View style={[styles.myRoomShardPill, {backgroundColor: palette.accentSoft}]}>
                          <Text style={[styles.myRoomShardText, {color: palette.accent}]}>
                            {room.shard}
                          </Text>
                        </View>
                        {isCurrent ? (
                          <View style={[styles.myRoomShardPill, {backgroundColor: palette.successSoft}]}>
                            <Text style={[styles.myRoomShardText, {color: palette.success}]}>
                              当前
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={[styles.myRoomMeta, {color: palette.textSecondary}]}>
                        RCL {room.rcl} · 能量源 {room.sources} · 储能 {formatNumber(room.storedEnergy)}
                      </Text>
                    </View>
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Room Statistical Detail Modal */}
      <RoomDetailModal
        visible={isRouteActive && Boolean(activeDetailRoom)}
        room={activeDetailRoom}
        encodedTerrain={
          activeDetailRoom?.name === activeRoomName && activeDetailRoom?.shard === activeShard
            ? terrainEncoded
            : null
        }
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
        hideLiveRoomAction={
          activeDetailRoom?.name === activeRoomName && activeDetailRoom?.shard === activeShard
        }
      />

      {/* Player Profile Sheet */}
      <PlayerProfileSheet
        visible={isRouteActive && playerProfileOpen}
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
    backgroundColor: '#111317',
  },
  glassBase: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: {width: 0, height: 4},
    elevation: 6,
  },
  topOverlay: {
    position: 'absolute',
    left: 10,
    right: 10,
    zIndex: 40,
    gap: 8,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleCapsule: {
    flex: 1,
    borderRadius: RADIUS.pill,
  },
  titleInner: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 46,
    paddingLeft: 4,
    paddingRight: 12,
    gap: 4,
  },
  backBtn: {
    width: 34,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomMetaBtn: {
    flex: 1,
    justifyContent: 'center',
    gap: 1,
  },
  roomNameLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  roomTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    fontFamily: MONO_FONT,
    letterSpacing: -0.2,
  },
  shardLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  tickLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  statusDot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 3.25,
  },
  tickText: {
    fontSize: 11,
    fontWeight: '600',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  actionsCapsule: {
    borderRadius: RADIUS.pill,
  },
  actionsInner: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 46,
    paddingHorizontal: 3,
  },
  topIconBtn: {
    width: 36,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vDivider: {
    width: StyleSheet.hairlineWidth,
    height: 20,
  },
  bannerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
  },
  errorPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  errorPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  loadingPill: {
    borderRadius: RADIUS.pill,
  },
  loadingInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  loadingText: {
    fontSize: 12,
    fontWeight: '600',
  },
  neighborNorthWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 25,
  },
  neighborSouthWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 25,
  },
  neighborWestWrap: {
    position: 'absolute',
    left: 8,
    top: '48%',
    zIndex: 25,
  },
  neighborEastWrap: {
    position: 'absolute',
    right: 8,
    top: '48%',
    zIndex: 25,
  },
  neighborPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(17, 19, 23, 0.72)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  neighborText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#E2E8F0',
    fontFamily: MONO_FONT,
  },
  rightZoomRail: {
    position: 'absolute',
    right: 10,
    zIndex: 30,
  },
  zoomGroup: {
    borderRadius: RADIUS.lg,
    width: 40,
  },
  zoomBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 8,
  },
  modalRoot: {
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
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBody: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: 36,
    gap: SPACING.md,
  },
  modalCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  layerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 14,
    gap: SPACING.md,
  },
  layerTextCol: {
    flex: 1,
    gap: 2,
  },
  layerTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  layerDesc: {
    fontSize: 12.5,
  },
  modalSectionHeader: {
    fontSize: 12.5,
    fontWeight: '700',
    marginTop: 4,
  },
  neighborGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  neighborTileBtn: {
    width: '48%',
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    gap: 3,
  },
  neighborDirLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  neighborRoomLabel: {
    fontSize: 16,
    fontWeight: '800',
    fontFamily: MONO_FONT,
  },
  emptyRoomsCard: {
    padding: SPACING.lg,
    borderRadius: RADIUS.md,
    alignItems: 'center',
  },
  emptyRoomsText: {
    fontSize: 13,
  },
  myRoomRow: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  myRoomInfo: {
    gap: 3,
  },
  myRoomTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  myRoomName: {
    fontSize: 16,
    fontWeight: '800',
    fontFamily: MONO_FONT,
  },
  myRoomShardPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  myRoomShardText: {
    fontSize: 11,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  myRoomMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
});
