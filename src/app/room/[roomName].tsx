import {GlassView, isLiquidGlassAvailable} from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import {useFocusEffect, useLocalSearchParams, usePathname, useRouter} from 'expo-router';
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
  Text,
  View,
} from 'react-native';
import {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';

import {formatNumber} from '@core/format';
import {computeFloatingBottomOffset} from '@core/layout';
import type {PlayerProfileSummary} from '@core/leaderboard';
import type {ObjectInspectOwner} from '@core/live-room-inspector';
import {
  computeNeighborRooms,
  createEmptyLiveRoomState,
  getObjectsAtTile,
  mergeSpawningCreepsIntoSpawnsForInspect,
  normalizeRoomObjects,
  selectActiveRoomFrameData,
} from '@core/live-room-state';
import {AppIcon} from '@/components/AppIcon';
import {
  LiveRoomCanvas,
  type LiveRoomCanvasHandle,
} from '@/components/LiveRoomCanvas';
import {LiveRoomInspectorSheet} from '@/components/LiveRoomInspectorSheet';
import {OfficialRoomWebView} from '@/components/OfficialRoomWebView';
import {PlayerProfileSheet} from '@/components/PlayerProfileSheet';
import {RoomDetailModal} from '@/components/RoomDetailModal';
import {RoomDisplayOptionsSheet} from '@/components/RoomDisplayOptionsSheet';
import {RoomHistoryScrubber} from '@/components/RoomHistoryScrubber';
import {SegmentedControl} from '@/components/SegmentedControl';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useLeaderboardStore} from '@/stores/useLeaderboardStore';
import {
  useLiveRoomStore,
  type LiveRoomTileCoord,
} from '@/stores/useLiveRoomStore';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {
  useRoomHistoryStore,
  type HistoryPlaybackSpeed,
} from '@/stores/useRoomHistoryStore';
import {mapRoomKey, useWorldMapStore} from '@/stores/useWorldMapStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
const EMPTY_LIVE_STATE = createEmptyLiveRoomState();

type RoomRenderEngine = 'webgl' | 'svg';

const HISTORY_TICK_DURATION_SEC: Record<HistoryPlaybackSpeed, number> = {
  1: 0.95,
  2: 0.38,
  5: 0.16,
  10: 0.08,
};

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

export default function LiveRoomScreen() {
  const {palette, isDark} = useTheme();
  const {t, locale} = useAppTranslation();
  const insets = useSafeAreaInsets();

  const renderEngineOptions = useMemo(
    () => [
      {value: 'webgl' as const, label: t('screens.liveRoom.renderEngines.webgl')},
      {value: 'svg' as const, label: t('screens.liveRoom.renderEngines.svg')},
    ],
    [t],
  );
  const router = useRouter();
  const pathname = usePathname();
  const params = useLocalSearchParams<{
    roomName?: string;
    shard?: string;
    mode?: string;
    tick?: string;
  }>();

  const isRouteActive = pathname.startsWith('/room/');

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const userId = useAuthStore(s => s.userId);
  const username = useAuthStore(s => s.username);
  const defaultShard = useAuthStore(s => s.defaultShard);

  const routeRoomName = useMemo(() => {
    const raw = Array.isArray(params.roomName) ? params.roomName[0] : params.roomName;
    return String(raw ?? '').trim().toUpperCase();
  }, [params.roomName]);

  const routeShard = useMemo(() => {
    const raw = Array.isArray(params.shard) ? params.shard[0] : params.shard;
    const cleaned = String(raw ?? '').trim();
    return cleaned || defaultShard || 'shard0';
  }, [defaultShard, params.shard]);

  const routeInitialMode = useMemo<'live' | 'history'>(() => {
    const raw = Array.isArray(params.mode) ? params.mode[0] : params.mode;
    return String(raw ?? '').trim().toLowerCase() === 'history' ? 'history' : 'live';
  }, [params.mode]);

  const routeInitialTick = useMemo<number | null>(() => {
    const raw = Array.isArray(params.tick) ? params.tick[0] : params.tick;
    const cleaned = String(raw ?? '').trim();
    if (!/^\d+$/.test(cleaned)) return null;
    const parsed = Number(cleaned);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }, [params.tick]);

  const [activeRoomName, setActiveRoomName] = useState(routeRoomName);
  const [activeShard, setActiveShard] = useState(routeShard);
  const prevRouteRef = useRef({
    roomName: routeRoomName,
    shard: routeShard,
    mode: routeInitialMode,
    tick: routeInitialTick,
  });
  const viewModeRef = useRef<'live' | 'history'>(routeInitialMode);
  const historyTickTargetRef = useRef<number | null>(routeInitialTick);

  useEffect(() => {
    const prev = prevRouteRef.current;
    if (
      prev.roomName !== routeRoomName ||
      prev.shard !== routeShard ||
      prev.mode !== routeInitialMode ||
      prev.tick !== routeInitialTick
    ) {
      prevRouteRef.current = {
        roomName: routeRoomName,
        shard: routeShard,
        mode: routeInitialMode,
        tick: routeInitialTick,
      };
      viewModeRef.current = routeInitialMode;
      historyTickTargetRef.current = routeInitialTick;
      setActiveRoomName(routeRoomName);
      setActiveShard(routeShard);
    }
  }, [routeInitialMode, routeInitialTick, routeRoomName, routeShard]);

  const storeRoomName = useLiveRoomStore(s => s.roomName);
  const storeShard = useLiveRoomStore(s => s.shard);
  const status = useLiveRoomStore(s => s.status);
  const paused = useLiveRoomStore(s => s.paused);
  const loading = useLiveRoomStore(s => s.loading);
  const error = useLiveRoomStore(s => s.error);
  const liveTerrainEncoded = useLiveRoomStore(s => s.terrainEncoded);
  const liveRoomState = useLiveRoomStore(s => s.roomState);
  const selectedTile = useLiveRoomStore(s => s.selectedTile);
  const selectedObjectId = useLiveRoomStore(s => s.selectedObjectId);
  const layers = useLiveRoomStore(s => s.layers);
  const openRoom = useLiveRoomStore(s => s.openRoom);
  const closeRoom = useLiveRoomStore(s => s.closeRoom);
  const togglePaused = useLiveRoomStore(s => s.togglePaused);
  const setLivePaused = useLiveRoomStore(s => s.setPaused);
  const selectTile = useLiveRoomStore(s => s.selectTile);
  const selectObjectId = useLiveRoomStore(s => s.selectObjectId);
  const toggleLayer = useLiveRoomStore(s => s.toggleLayer);
  const setLighting = useLiveRoomStore(s => s.setLighting);
  const setSwampTexture = useLiveRoomStore(s => s.setSwampTexture);
  const resetLayers = useLiveRoomStore(s => s.resetLayers);
  const reconnect = useLiveRoomStore(s => s.reconnect);

  const historyActive = useRoomHistoryStore(s => s.active);
  const historyStoreRoomName = useRoomHistoryStore(s => s.roomName);
  const historyStoreShard = useRoomHistoryStore(s => s.shard);
  const historyIsDemo = useRoomHistoryStore(s => s.isDemo);
  const historyLatestTick = useRoomHistoryStore(s => s.latestTick);
  const seekId = useRoomHistoryStore(s => s.seekId);
  const historyCurrentTick = useRoomHistoryStore(s => s.currentTick);
  const historyChunkBase = useRoomHistoryStore(s => s.chunkBase);
  const historyChunkFirstTick = useRoomHistoryStore(s => s.chunkFirstTick);
  const historyChunkLastTick = useRoomHistoryStore(s => s.chunkLastTick);
  const historyChunkSize = useRoomHistoryStore(s => s.chunkSize);
  const historyChunkTimestamp = useRoomHistoryStore(s => s.chunkTimestamp);
  const historyPlaying = useRoomHistoryStore(s => s.playing);
  const historySpeed = useRoomHistoryStore(s => s.speed);
  const historyLoading = useRoomHistoryStore(s => s.loading);
  const historyError = useRoomHistoryStore(s => s.error);
  const historyRoomState = useRoomHistoryStore(s => s.roomState);
  const enterHistory = useRoomHistoryStore(s => s.enterHistory);
  const seekHistoryTick = useRoomHistoryStore(s => s.seekToTick);
  const stepHistoryTick = useRoomHistoryStore(s => s.stepTick);
  const toggleHistoryPlay = useRoomHistoryStore(s => s.togglePlay);
  const cycleHistorySpeed = useRoomHistoryStore(s => s.cycleSpeed);
  const exitHistory = useRoomHistoryStore(s => s.exitHistory);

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
  const openPlayerProfile = useLeaderboardStore(s => s.openPlayerProfile);
  const closePlayerProfile = useLeaderboardStore(s => s.closePlayerProfile);

  const canvasRef = useRef<LiveRoomCanvasHandle | null>(null);
  const [renderEngine, setRenderEngine] = useState<RoomRenderEngine>('webgl');
  const [webglFallbackBanner, setWebglFallbackBanner] = useState<string | null>(null);
  const [layerModalOpen, setLayerModalOpen] = useState(false);
  const [roomsModalOpen, setRoomsModalOpen] = useState(false);

  const handleWebglFallback = useCallback((reason: string) => {
    setWebglFallbackBanner(reason);
  }, []);

  // Subscribe on mount / room change; unsubscribe and teardown immediately on leave
  useFocusEffect(useCallback(() => {
    if (!activeRoomName || mode === 'unauthenticated') return;
    const key = mapRoomKey(activeShard, activeRoomName);
    const seedTerrain =
      mode === 'live'
        ? useWorldMapStore.getState().terrainsByKey[key] ?? null
        : null;

    const lease = openRoom(
      {serverUrl, token, mode, userId},
      activeRoomName,
      activeShard,
      seedTerrain,
    );

    if (viewModeRef.current === 'history') {
      setLivePaused(true);
      const authSnap = useAuthStore.getState();
      void enterHistory(
        {
          serverUrl,
          token,
          mode,
          userId,
          username: authSnap.username,
          badge: authSnap.badge,
        },
        activeRoomName,
        activeShard,
        historyTickTargetRef.current,
      );
    } else {
      exitHistory();
    }

    return () => {
      if (closeRoom(lease)) exitHistory();
    };
  }, [
    activeRoomName,
    activeShard,
    closeRoom,
    enterHistory,
    exitHistory,
    mode,
    openRoom,
    serverUrl,
    setLivePaused,
    token,
    userId,
  ]));

  const {terrainEncoded, roomState, isHistoryStoreMatched} = useMemo(
    () =>
      selectActiveRoomFrameData({
        activeRoomName,
        activeShard,
        liveStoreRoomName: storeRoomName,
        liveStoreShard: storeShard,
        liveTerrainEncoded,
        liveRoomState,
        historyActive,
        historyStoreRoomName,
        historyStoreShard,
        historyRoomState,
        emptyState: EMPTY_LIVE_STATE,
      }),
    [
      activeRoomName,
      activeShard,
      historyActive,
      historyRoomState,
      historyStoreRoomName,
      historyStoreShard,
      liveRoomState,
      liveTerrainEncoded,
      storeRoomName,
      storeShard,
    ],
  );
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

  const rawTileObjects = useMemo(() => {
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

  const tileObjects = useMemo(
    () => mergeSpawningCreepsIntoSpawnsForInspect(rawTileObjects),
    [rawTileObjects],
  );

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
      const rawAt =
        normalized.byTile.get(`${tile.x},${tile.y}`) ??
        getObjectsAtTile(roomState.objects, tile.x, tile.y, normalized.flags);
      const objectsAt = mergeSpawningCreepsIntoSpawnsForInspect(rawAt);
      const topId = objectsAt[0]?._id ?? null;
      selectTile(tile, topId);
    },
    [normalized.byTile, normalized.flags, roomState.objects, selectTile],
  );

  const handleSwitchViewMode = useCallback(
    (nextView: 'live' | 'history') => {
      if (nextView === 'history' && !historyActive) {
        void Haptics.selectionAsync();
        viewModeRef.current = 'history';
        historyTickTargetRef.current = null;
        setLivePaused(true);
        selectTile(null, null);
        const authSnap = useAuthStore.getState();
        void enterHistory(
          {
            serverUrl,
            token,
            mode,
            userId,
            username: authSnap.username,
            badge: authSnap.badge,
          },
          activeRoomName,
          activeShard,
          null,
        );
      } else if (nextView === 'live' && historyActive) {
        void Haptics.selectionAsync();
        viewModeRef.current = 'live';
        historyTickTargetRef.current = null;
        exitHistory();
        setLivePaused(false);
        selectTile(null, null);
      }
    },
    [
      activeRoomName,
      activeShard,
      enterHistory,
      exitHistory,
      historyActive,
      mode,
      selectTile,
      serverUrl,
      setLivePaused,
      token,
      userId,
    ],
  );

  const handleNavigateRoom = useCallback(
    (targetRoom: string, targetShard: string) => {
      const normalizedTarget = targetRoom.trim().toUpperCase();
      const normalizedShard = targetShard.trim() || activeShard;
      if (!normalizedTarget) return;
      if (normalizedTarget === activeRoomName && normalizedShard === activeShard) {
        setRoomsModalOpen(false);
        return;
      }
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      selectTile(null, null);
      setRoomsModalOpen(false);
      viewModeRef.current = historyActive ? 'history' : 'live';
      historyTickTargetRef.current = historyActive ? historyCurrentTick : null;
      setActiveRoomName(normalizedTarget);
      setActiveShard(normalizedShard);
    },
    [activeRoomName, activeShard, historyActive, historyCurrentTick, selectTile],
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
    if (historyActive) {
      return {
        label: t('screens.liveRoom.statusReplay'),
        color: historyPlaying ? palette.accent : palette.warning,
      };
    }
    if (paused) {
      return {label: t('screens.liveRoom.statusPaused'), color: palette.warning};
    }
    if (status === 'demo') {
      return {label: 'DEMO', color: palette.success};
    }
    if (status === 'live') {
      return {label: 'LIVE', color: palette.success};
    }
    if (status === 'reconnecting') {
      return {label: t('screens.liveRoom.statusReconnecting'), color: palette.warning};
    }
    if (status === 'error') {
      return {label: t('screens.liveRoom.statusError'), color: palette.danger};
    }
    return {label: t('screens.liveRoom.statusConnecting'), color: palette.accent};
  }, [
    historyActive,
    historyPlaying,
    palette.accent,
    palette.danger,
    palette.success,
    palette.warning,
    paused,
    status,
    t,
  ]);

  const displayedTick = historyActive
    ? isHistoryStoreMatched
      ? historyCurrentTick
      : null
    : roomState.gameTime;
  const rendererTickDuration = historyActive
    ? historyPlaying
      ? (HISTORY_TICK_DURATION_SEC[historySpeed] ?? 0.38)
      : 0
    : undefined;

  const topOffset = Math.max(insets.top, 10) + 6;
  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;

  return (
    <View style={styles.root}>
      {/* Full-bleed 50x50 Interactive Live Room Canvas (Official WebGL default, SVG fallback) */}
      {renderEngine === 'webgl' ? (
        <OfficialRoomWebView
          history={historyActive}
          seekId={seekId}
          historyReady={isHistoryStoreMatched && !historyLoading && !!historyRoomState}
          ref={canvasRef}
          roomName={`${activeShard}:${activeRoomName}`}
          rawRoomName={activeRoomName}
          shard={activeShard}
          terrainEncoded={terrainEncoded}
          roomState={roomState}
          normalized={normalized}
          gameTime={roomState.gameTime}
          currentUserId={effectiveUserId}
          selectedTile={effectiveSelectedTile}
          layers={layers}
          tickDurationSeconds={rendererTickDuration}
          serverUrl={serverUrl}
          token={token}
          authMode={mode}
          onSelectTile={handleSelectTile}
          onFallback={handleWebglFallback}
        />
      ) : (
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
      )}

      {/* Top Floating Glass Control Bar */}
      <View style={[styles.topOverlay, {top: topOffset}]} pointerEvents="box-none">
        <View style={styles.topRow}>
          {/* Left: Back + Room Title + Live Status / Tick */}
          <FloatingGlass style={styles.titleCapsule}>
            <View style={styles.titleInner}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.liveRoom.backA11y')}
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
                accessibilityLabel={t('screens.liveRoom.switchRoomA11y')}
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
                    {displayedTick !== null
                      ? ` · #${formatNumber(displayedTick, 'full', locale)}`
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
                accessibilityLabel={
                  historyActive
                    ? historyPlaying
                      ? t('screens.liveRoom.pauseHistoryA11y')
                      : t('screens.liveRoom.playHistoryA11y')
                    : paused
                      ? t('screens.liveRoom.resumeLiveA11y')
                      : t('screens.liveRoom.pauseLiveA11y')
                }
                onPress={() => {
                  void Haptics.selectionAsync();
                  if (historyActive) {
                    toggleHistoryPlay();
                  } else {
                    togglePaused();
                  }
                }}
                style={({pressed}) => [styles.topIconBtn, {opacity: pressed ? 0.65 : 1}]}>
                <AppIcon
                  sf={
                    historyActive
                      ? historyPlaying
                        ? 'pause.fill'
                        : 'play.fill'
                      : paused
                        ? 'play.fill'
                        : 'pause.fill'
                  }
                  size={15}
                  color={
                    historyActive
                      ? historyPlaying
                        ? palette.accent
                        : palette.warning
                      : paused
                        ? palette.warning
                        : palette.textPrimary
                  }
                  fallback={
                    historyActive ? (
                      historyPlaying ? (
                        <Pause size={16} color={palette.accent} />
                      ) : (
                        <Play size={16} color={palette.warning} />
                      )
                    ) : paused ? (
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
                accessibilityLabel={t('screens.liveRoom.displayOptionsA11y')}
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
                accessibilityLabel={t('screens.liveRoom.switchNeighborOrMyA11y')}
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
                accessibilityLabel={t('screens.liveRoom.openStatsA11y')}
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

        {/* Compact Segmented Mode Switcher: Live / Replay */}
        <View style={styles.modeSwitcherRow} pointerEvents="box-none">
          <FloatingGlass style={styles.modeCapsule}>
            <View style={styles.modeCapsuleInner}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{selected: !historyActive}}
                onPress={() => handleSwitchViewMode('live')}
                style={[
                  styles.modeSegment,
                  !historyActive && {
                    backgroundColor: isDark
                      ? 'rgba(255, 255, 255, 0.16)'
                      : 'rgba(0, 0, 0, 0.08)',
                  },
                ]}>
                <Text
                  style={[
                    styles.modeSegmentText,
                    {color: !historyActive ? palette.textPrimary : palette.textSecondary},
                  ]}>
                  {t('screens.liveRoom.modeLive')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{selected: historyActive}}
                onPress={() => handleSwitchViewMode('history')}
                style={[
                  styles.modeSegment,
                  historyActive && {
                    backgroundColor: isDark
                      ? 'rgba(255, 159, 10, 0.24)'
                      : 'rgba(255, 159, 10, 0.18)',
                  },
                ]}>
                <Text
                  style={[
                    styles.modeSegmentText,
                    {color: historyActive ? palette.warning : palette.textSecondary},
                  ]}>
                  {t('screens.liveRoom.modeReplay')}
                </Text>
              </Pressable>
            </View>
          </FloatingGlass>
        </View>

        {/* Non-blocking WebGL automatic fallback banner */}
        {renderEngine === 'webgl' && webglFallbackBanner ? (
          <View style={styles.bannerRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.liveRoom.dismissFallbackA11y')}
              onPress={() => setWebglFallbackBanner(null)}
              style={[
                styles.fallbackPill,
                {
                  backgroundColor: isDark
                    ? 'rgba(245, 158, 11, 0.22)'
                    : 'rgba(245, 158, 11, 0.16)',
                  borderColor: 'rgba(245, 158, 11, 0.45)',
                },
              ]}>
              <Text style={[styles.fallbackPillText, {color: palette.warning}]} numberOfLines={1}>
                {webglFallbackBanner}
              </Text>
              <X size={12} color={palette.warning} />
            </Pressable>
          </View>
        ) : null}

        {/* Connection / History Loading & Error Banner */}
        {historyActive ? (
          historyError ? (
            <View style={styles.bannerRow}>
              <FloatingGlass style={styles.historyErrorCard}>
                <View style={styles.historyErrorInner}>
                  <Text style={[styles.historyErrorText, {color: palette.danger}]}>
                    {historyError}
                  </Text>
                  <View style={styles.historyErrorActions}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        void Haptics.selectionAsync();
                        const targetTick = historyCurrentTick ?? historyLatestTick;
                        if (targetTick === null) {
                          const authSnap = useAuthStore.getState();
                          void enterHistory(
                            {
                              serverUrl,
                              token,
                              mode,
                              userId,
                              username: authSnap.username,
                              badge: authSnap.badge,
                            },
                            activeRoomName,
                            activeShard,
                            historyTickTargetRef.current,
                          );
                          return;
                        }
                        void seekHistoryTick(targetTick);
                      }}
                      style={({pressed}) => [
                        styles.historyActionChip,
                        {backgroundColor: palette.dangerSoft, opacity: pressed ? 0.72 : 1},
                      ]}>
                      <RefreshCw size={11} color={palette.danger} />
                      <Text style={[styles.historyActionText, {color: palette.danger}]}>
                        {t('screens.liveRoom.retry')}
                      </Text>
                    </Pressable>
                    {historyCurrentTick !== null || historyLatestTick !== null ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => {
                          void Haptics.selectionAsync();
                          void stepHistoryTick(-historyChunkSize);
                        }}
                        style={({pressed}) => [
                          styles.historyActionChip,
                          {
                            backgroundColor: isDark
                              ? 'rgba(255,255,255,0.1)'
                              : 'rgba(0,0,0,0.06)',
                            opacity: pressed ? 0.72 : 1,
                          },
                        ]}>
                        <Text style={[styles.historyActionText, {color: palette.textPrimary}]}>
                          {t('screens.liveRoom.prevChunk', {size: historyChunkSize})}
                        </Text>
                      </Pressable>
                    ) : null}
                    {historyLatestTick !== null ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => {
                          void Haptics.selectionAsync();
                          void seekHistoryTick(historyLatestTick);
                        }}
                        style={({pressed}) => [
                          styles.historyActionChip,
                          {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
                        ]}>
                        <Text style={[styles.historyActionText, {color: palette.accent}]}>
                          {t('screens.liveRoom.latestChunk')}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              </FloatingGlass>
            </View>
          ) : historyLoading ? (
            <View style={styles.bannerRow}>
              <FloatingGlass style={styles.loadingPill}>
                <View style={styles.loadingInner}>
                  <ActivityIndicator size="small" color={palette.warning} />
                  <Text style={[styles.loadingText, {color: palette.textSecondary}]}>
                    {historyChunkBase !== null
                      ? t('screens.liveRoom.loadingHistoryChunk', {
                          base: formatNumber(historyChunkBase, 'full', locale),
                        })
                      : t('screens.liveRoom.loadingHistory')}
                  </Text>
                </View>
              </FloatingGlass>
            </View>
          ) : null
        ) : error ? (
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
                {t('screens.liveRoom.errorReconnect', {error})}
              </Text>
            </Pressable>
          </View>
        ) : loading && (renderEngine === 'svg' || webglFallbackBanner) ? (
          <View style={styles.bannerRow}>
            <FloatingGlass style={styles.loadingPill}>
              <View style={styles.loadingInner}>
                <ActivityIndicator size="small" color={palette.accent} />
                <Text style={[styles.loadingText, {color: palette.textSecondary}]}>
                  {t('screens.liveRoom.subscribingLive')}
                </Text>
              </View>
            </FloatingGlass>
          </View>
        ) : null}

        {/* North Neighbor Quick-Jump Pill inside top stack so it never collides with banners */}
        {neighbors.north ? (
          <View style={styles.neighborNorthRow} pointerEvents="box-none">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.liveRoom.goNorthA11y', {room: neighbors.north})}
              onPress={() => handleNavigateRoom(neighbors.north!, activeShard)}
              style={({pressed}) => [styles.neighborPill, {opacity: pressed ? 0.9 : 0.78}]}>
              <ArrowUp size={11} color="#E2E8F0" />
              <Text style={styles.neighborText}>{neighbors.north}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {/* Side & South Neighbor Room Quick-Jump Edge Pills */}
      {neighbors.west ? (
        <View style={styles.neighborWestWrap} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.liveRoom.goWestA11y', {room: neighbors.west})}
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
            accessibilityLabel={t('screens.liveRoom.goEastA11y', {room: neighbors.east})}
            onPress={() => handleNavigateRoom(neighbors.east!, activeShard)}
            style={({pressed}) => [styles.neighborPill, {opacity: pressed ? 0.9 : 0.72}]}>
            <Text style={styles.neighborText}>{neighbors.east}</Text>
            <ArrowRight size={11} color="#E2E8F0" />
          </Pressable>
        </View>
      ) : null}

      {neighbors.south && !effectiveSelectedTile && !historyActive ? (
        <View
          style={[
            styles.neighborSouthWrap,
            {bottom: Math.max(insets.bottom, 10) + 56},
          ]}
          pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.liveRoom.goSouthA11y', {room: neighbors.south})}
            onPress={() => handleNavigateRoom(neighbors.south!, activeShard)}
            style={({pressed}) => [styles.neighborPill, {opacity: pressed ? 0.9 : 0.76}]}>
            <ArrowDown size={11} color="#E2E8F0" />
            <Text style={styles.neighborText}>{neighbors.south}</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Right-Side Compact Floating Zoom Controls */}
      <View style={[styles.rightZoomRail, {top: topOffset + 104}]} pointerEvents="box-none">
        <FloatingGlass style={styles.zoomGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.liveRoom.zoomInA11y')}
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
            accessibilityLabel={t('screens.liveRoom.zoomOutA11y')}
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
            accessibilityLabel={t('screens.liveRoom.resetFitA11y')}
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
      {!historyActive || Boolean(effectiveSelectedTile) ? (
        <LiveRoomInspectorSheet
          selectedTile={effectiveSelectedTile}
          tileObjects={tileObjects}
          rawTileObjects={rawTileObjects}
          activeObject={activeObject}
          terrainChar={selectedTerrainChar}
          users={roomState.users}
          gameTime={roomState.gameTime}
          currentUserId={effectiveUserId}
          summary={normalized.summary}
          serverUrl={serverUrl}
          token={token}
          mode={mode}
          bottomInset={computeFloatingBottomOffset({
            platform: Platform.OS,
            bottomInset: insets.bottom,
            hasTabBar: false,
            extraGap: historyActive ? 58 : 0,
          })}
          onSelectObjectId={id => selectObjectId(id)}
          onOpenPlayerProfile={handleOpenOwnerProfile}
          onClose={() => selectTile(null, null)}
        />
      ) : null}

      {/* Bottom History Playback Scrubber Floating Island */}
      {historyActive ? (
        <RoomHistoryScrubber
          currentTick={historyCurrentTick}
          latestTick={historyLatestTick}
          chunkBase={historyChunkBase}
          chunkFirstTick={historyChunkFirstTick}
          chunkLastTick={historyChunkLastTick}
          chunkSize={historyChunkSize}
          chunkTimestamp={historyChunkTimestamp}
          playing={historyPlaying}
          speed={historySpeed}
          loading={historyLoading}
          isDemo={historyIsDemo}
          compact={Boolean(effectiveSelectedTile)}
          bottomInset={insets.bottom}
          onSeekTick={tick => {
            void seekHistoryTick(tick);
          }}
          onStepTick={delta => {
            void stepHistoryTick(delta);
          }}
          onTogglePlay={toggleHistoryPlay}
          onCycleSpeed={cycleHistorySpeed}
        />
      ) : null}

      {/* Official Room Display Options Sheet */}
      <RoomDisplayOptionsSheet
        visible={layerModalOpen}
        layers={layers}
        onToggleLayer={toggleLayer}
        onSetLighting={setLighting}
        onSetSwampTexture={setSwampTexture}
        onResetDefaults={resetLayers}
        onClose={() => setLayerModalOpen(false)}
        extraBottomContent={
          <View style={styles.engineSection}>
            <Text style={[styles.modalSectionHeader, {color: palette.textSecondary}]}>
              {t('screens.liveRoom.renderEngineTitle')}
            </Text>
            <View
              style={[
                styles.modalCard,
                styles.engineCard,
                {backgroundColor: cardBg, borderWidth: StyleSheet.hairlineWidth, borderColor: palette.separator},
              ]}>
              <SegmentedControl
                size="compact"
                options={renderEngineOptions}
                value={renderEngine}
                onChange={next => {
                  setRenderEngine(next);
                  setWebglFallbackBanner(null);
                }}
              />
              <Text style={[styles.engineDesc, {color: palette.textSecondary}]}>
                {renderEngine === 'webgl'
                  ? t('screens.liveRoom.renderEngineWebglDesc')
                  : t('screens.liveRoom.renderEngineSvgDesc')}
              </Text>
            </View>
          </View>
        }
      />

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
            <Text style={[styles.modalTitle, {color: palette.textPrimary}]}>
              {t('screens.liveRoom.switchRoomTitle')}
            </Text>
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
              {t('screens.liveRoom.currentNeighborsTitle', {shard: activeShard})}
            </Text>
            <View style={styles.neighborGrid}>
              {(
                [
                  {dirKey: 'north', room: neighbors.north},
                  {dirKey: 'south', room: neighbors.south},
                  {dirKey: 'west', room: neighbors.west},
                  {dirKey: 'east', room: neighbors.east},
                ] as const
              ).map(item =>
                item.room ? (
                  <Pressable
                    key={item.dirKey}
                    accessibilityRole="button"
                    onPress={() => handleNavigateRoom(item.room!, activeShard)}
                    style={({pressed}) => [
                      styles.neighborTileBtn,
                      {backgroundColor: cardBg, opacity: pressed ? 0.72 : 1},
                    ]}>
                    <Text style={[styles.neighborDirLabel, {color: palette.textMuted}]}>
                      {t(`screens.liveRoom.neighborDir.${item.dirKey}`)}
                    </Text>
                    <Text style={[styles.neighborRoomLabel, {color: palette.textPrimary}]}>
                      {item.room}
                    </Text>
                  </Pressable>
                ) : null,
              )}
            </View>

            <Text style={[styles.modalSectionHeader, {color: palette.textSecondary}]}>
              {t('screens.liveRoom.myRoomsTitle', {count: myRooms.length})}
            </Text>
            {myRooms.length === 0 ? (
              <View style={[styles.emptyRoomsCard, {backgroundColor: cardBg}]}>
                <Text style={[styles.emptyRoomsText, {color: palette.textSecondary}]}>
                  {t('screens.liveRoom.emptyMyRooms')}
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
                              {t('screens.liveRoom.currentBadge')}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={[styles.myRoomMeta, {color: palette.textSecondary}]}>
                        {t('screens.liveRoom.myRoomMeta', {
                          rcl: room.rcl,
                          sources: room.sources,
                          energy: formatNumber(room.storedEnergy, 'compact', locale),
                        })}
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
    minWidth: 0,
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
    minWidth: 0,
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
    flexShrink: 1,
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
    flexShrink: 0,
  },
  tickText: {
    flexShrink: 1,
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
  modeSwitcherRow: {
    flexDirection: 'row',
    justifyContent: 'center',
  },
  modeCapsule: {
    borderRadius: RADIUS.pill,
  },
  modeCapsuleInner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    gap: 2,
  },
  modeSegment: {
    minWidth: 68,
    height: 28,
    paddingHorizontal: 14,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeSegmentText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  historyErrorCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    maxWidth: 360,
    width: '100%',
  },
  historyErrorInner: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  historyErrorText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 17,
  },
  historyErrorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  historyActionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  historyActionText: {
    fontSize: 11.5,
    fontWeight: '700',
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
  fallbackPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '92%',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  fallbackPillText: {
    flexShrink: 1,
    fontSize: 11.5,
    fontWeight: '600',
  },
  engineCard: {
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  engineTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  engineDesc: {
    fontSize: 12,
    lineHeight: 17,
  },
  neighborNorthRow: {
    alignItems: 'center',
    marginTop: 2,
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
    top: '46%',
    marginTop: -14,
    zIndex: 25,
  },
  neighborEastWrap: {
    position: 'absolute',
    right: 8,
    top: '46%',
    marginTop: -14,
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
  engineSection: {
    gap: 8,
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
