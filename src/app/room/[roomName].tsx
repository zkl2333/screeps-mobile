import {GlassView, isLiquidGlassAvailable} from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import {useFocusEffect, useIsFocused, useLocalSearchParams, usePathname, useRouter} from 'expo-router';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronLeft,
  Compass,
  Layers,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Star,
  X,
} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Animated,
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
  selectHistoryRoomFrameData,
} from '@core/live-room-state';
import {AppIcon} from '@/components/AppIcon';
import {
  LiveRoomCanvas,
  type LiveRoomCanvasHandle,
} from '@/components/LiveRoomCanvas';
import {LiveRoomInspectorSheet} from '@/components/LiveRoomInspectorSheet';
import {OfficialRoomWebView} from '@/components/OfficialRoomWebView';
import {PlayerProfileSheet} from '@/components/PlayerProfileSheet';
import {roomSafeMode} from '@core/room-safe-mode';
import {isRoomBookmarked} from '@core/room-bookmarks';
import {SafeModeBadge} from '@/components/RoomIndicators';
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
import {useRoomBookmarksStore} from '@/stores/useRoomBookmarksStore';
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

export default function RoomHistoryScreen() {
  const {palette, isDark} = useTheme();
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const isFocused = useIsFocused();
  const pathname = usePathname();

  const renderEngineOptions = useMemo(
    () => [
      {value: 'webgl' as const, label: t('screens.liveRoom.renderEngines.webgl')},
      {value: 'svg' as const, label: t('screens.liveRoom.renderEngines.svg')},
    ],
    [t],
  );

  const params = useLocalSearchParams<{
    roomName?: string;
    shard?: string;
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

  const routeInitialTick = useMemo<number | null>(() => {
    const raw = Array.isArray(params.tick) ? params.tick[0] : params.tick;
    const cleaned = String(raw ?? '').trim();
    if (!/^\d+$/.test(cleaned)) return null;
    const parsed = Number(cleaned);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }, [params.tick]);

  const [activeRoomName, setActiveRoomName] = useState(routeRoomName);
  const [activeShard, setActiveShard] = useState(routeShard);
  const [selectedTile, setSelectedTile] = useState<LiveRoomTileCoord | null>(null);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);

  const prevRouteRef = useRef({
    roomName: routeRoomName,
    shard: routeShard,
    tick: routeInitialTick,
  });
  const historyTickTargetRef = useRef<number | null>(routeInitialTick);

  useEffect(() => {
    const prev = prevRouteRef.current;
    if (
      prev.roomName !== routeRoomName ||
      prev.shard !== routeShard ||
      prev.tick !== routeInitialTick
    ) {
      prevRouteRef.current = {
        roomName: routeRoomName,
        shard: routeShard,
        tick: routeInitialTick,
      };
      historyTickTargetRef.current = routeInitialTick;
      setSelectedTile(null);
      setSelectedObjectId(null);
      setActiveRoomName(routeRoomName);
      setActiveShard(routeShard);
    }
  }, [routeInitialTick, routeRoomName, routeShard]);

  // Shared persisted room display options only (no live room session or WS connection here)
  const layers = useLiveRoomStore(s => s.layers);
  const toggleLayer = useLiveRoomStore(s => s.toggleLayer);
  const setLighting = useLiveRoomStore(s => s.setLighting);
  const setSwampTexture = useLiveRoomStore(s => s.setSwampTexture);
  const resetLayers = useLiveRoomStore(s => s.resetLayers);

  const bookmarks = useRoomBookmarksStore(s => s.bookmarks);
  const toggleBookmark = useRoomBookmarksStore(s => s.toggleBookmark);
  const activeRoomBookmarked = useMemo(
    () => Boolean(activeRoomName && isRoomBookmarked(bookmarks, activeShard, activeRoomName)),
    [activeRoomName, activeShard, bookmarks],
  );

  const historyEnterId = useRoomHistoryStore(s => s.enterId);
  const historyActive = useRoomHistoryStore(s => s.active);
  const historyStoreRoomName = useRoomHistoryStore(s => s.roomName);
  const historyStoreShard = useRoomHistoryStore(s => s.shard);
  const historyTerrainEncoded = useRoomHistoryStore(s => s.terrainEncoded);
  const historyIsDemo = useRoomHistoryStore(s => s.isDemo);
  const historyDemoFirstTick = useRoomHistoryStore(s => s.demoFirstTick);
  const historyLatestTick = useRoomHistoryStore(s => s.latestTick);
  const seekId = useRoomHistoryStore(s => s.seekId);
  const historyCurrentTick = useRoomHistoryStore(s => s.currentTick);
  const historyChunkBase = useRoomHistoryStore(s => s.chunkBase);
  const historyChunkSize = useRoomHistoryStore(s => s.chunkSize);
  const historyWindowChunks = useRoomHistoryStore(s => s.windowChunks);
  const historyBufferedChunkBases = useRoomHistoryStore(s => s.bufferedChunkBases);
  const historyChunkActivitiesByBase = useRoomHistoryStore(s => s.chunkActivitiesByBase);
  const historyChunkTimestampsByBase = useRoomHistoryStore(s => s.chunkTimestampsByBase);
  const historyPlaying = useRoomHistoryStore(s => s.playing);
  const historySpeed = useRoomHistoryStore(s => s.speed);
  const historyLoading = useRoomHistoryStore(s => s.loading);
  const historyError = useRoomHistoryStore(s => s.error);
  const historyRoomState = useRoomHistoryStore(s => s.roomState);
  const historyPrevObjects = useRoomHistoryStore(s => s.prevObjects);
  const historyPrevTick = useRoomHistoryStore(s => s.prevTick);
  const enterHistory = useRoomHistoryStore(s => s.enterHistory);
  const seekHistoryTick = useRoomHistoryStore(s => s.seekToTick);
  const stepHistoryTick = useRoomHistoryStore(s => s.stepTick);
  const toggleHistoryPlay = useRoomHistoryStore(s => s.togglePlay);
  const cycleHistorySpeed = useRoomHistoryStore(s => s.cycleSpeed);
  const cycleHistoryWindowChunks = useRoomHistoryStore(s => s.cycleWindowChunks);
  const warmHistoryWindowChunks = useRoomHistoryStore(s => s.warmWindowChunks);
  const exitHistory = useRoomHistoryStore(s => s.exitHistory);

  const overview = useOverviewStore(s => s.overview);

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

  const startHistorySession = useCallback(
    (targetTick: number | null) => {
      if (!activeRoomName || mode === 'unauthenticated') return;
      const key = mapRoomKey(activeShard, activeRoomName);
      const seedTerrain =
        mode === 'live'
          ? useWorldMapStore.getState().terrainsByKey[key] ?? null
          : null;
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
        targetTick,
        seedTerrain,
      );
    },
    [activeRoomName, activeShard, enterHistory, mode, serverUrl, token, userId],
  );

  // Enter pure history replay on focus / room switch; stop playback and abort terrain fetch on blur
  useFocusEffect(
    useCallback(() => {
      startHistorySession(historyTickTargetRef.current);
      return () => {
        exitHistory();
      };
    }, [exitHistory, startHistorySession]),
  );

  const {terrainEncoded, roomState, isHistoryStoreMatched} = useMemo(
    () =>
      selectHistoryRoomFrameData({
        activeRoomName,
        activeShard,
        historyActive,
        historyStoreRoomName,
        historyStoreShard,
        historyTerrainEncoded,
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
      historyTerrainEncoded,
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
  const shardClock = useMemo(() => {
    const tick = overview?.shardTimes?.[activeShard];
    const tickMs = overview?.shardInfos?.find(info => info.name === activeShard)?.tickDurationMs;
    if (!overview || !tick || !tickMs) return null;
    return {tick, tickMs, sampledAt: Date.parse(overview.collectedAt)};
  }, [overview, activeShard]);

  const handleSelectTile = useCallback(
    (tile: LiveRoomTileCoord) => {
      const rawAt =
        normalized.byTile.get(`${tile.x},${tile.y}`) ??
        getObjectsAtTile(roomState.objects, tile.x, tile.y, normalized.flags);
      const objectsAt = mergeSpawningCreepsIntoSpawnsForInspect(rawAt);
      const topId = objectsAt[0]?._id ?? null;
      setSelectedTile(tile);
      setSelectedObjectId(topId);
    },
    [normalized.byTile, normalized.flags, roomState.objects],
  );

  const handleClearSelection = useCallback(() => {
    setSelectedTile(null);
    setSelectedObjectId(null);
  }, []);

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
      handleClearSelection();
      setRoomsModalOpen(false);
      historyTickTargetRef.current = historyCurrentTick;
      setActiveRoomName(normalizedTarget);
      setActiveShard(normalizedShard);
    },
    [activeRoomName, activeShard, handleClearSelection, historyCurrentTick],
  );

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
      useMessagesStore.getState().rememberRespondent(profile);
      closePlayerProfile();
      router.push({
        pathname: '/messages/[respondentId]',
        params: {respondentId: profile.userId, username: profile.username},
      });
    },
    [closePlayerProfile, router],
  );

  const handleSeekHistoryTick = useCallback(
    (tick: number) => {
      void seekHistoryTick(tick);
    },
    [seekHistoryTick],
  );

  const handleStepHistoryTick = useCallback(
    (delta: number) => {
      void stepHistoryTick(delta);
    },
    [stepHistoryTick],
  );

  const handleBackToWorld = useCallback(() => {
    void Haptics.selectionAsync();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.navigate('/(tabs)/world');
    }
  }, [router]);

  const statusColor = historyPlaying ? palette.accent : palette.warning;
  const displayedTick = isHistoryStoreMatched ? historyCurrentTick : null;
  const historyReady = isHistoryStoreMatched && !historyLoading && Boolean(historyRoomState);
  const rendererTickDuration = historyPlaying
    ? (HISTORY_TICK_DURATION_SEC[historySpeed] ?? 0.38)
    : 0;

  const safeMode = useMemo(
    () => roomSafeMode(roomState.objects, displayedTick, undefined, locale),
    [roomState.objects, displayedTick, locale],
  );
  const setMaxDpr = useLiveRoomStore(s => s.setMaxDpr);
  const setMaxFps = useLiveRoomStore(s => s.setMaxFps);
  const topOffset = Math.max(insets.top, 10) + 6;
  const scrubberBottomOffset = Math.max(insets.bottom, 10) + 6;
  const [scrubberHeight, setScrubberHeight] = useState(132);
  const shouldHideRightZoomRail = Boolean(effectiveSelectedTile);
  const [rightZoomRailVisible, setRightZoomRailVisible] = useState(!shouldHideRightZoomRail);
  const rightZoomRailAnim = useRef(new Animated.Value(shouldHideRightZoomRail ? 0 : 1)).current;

  useEffect(() => {
    if (shouldHideRightZoomRail) {
      Animated.timing(rightZoomRailAnim, {
        toValue: 0,
        duration: 150,
        useNativeDriver: true,
      }).start(({finished}) => {
        if (finished) setRightZoomRailVisible(false);
      });
    } else {
      setRightZoomRailVisible(true);
      Animated.timing(rightZoomRailAnim, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }).start();
    }
  }, [rightZoomRailAnim, shouldHideRightZoomRail]);

  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;

  return (
    <View style={styles.root}>
      {/* Full-bleed 50x50 History Replay Canvas (WebGL default, SVG fallback) */}
      {renderEngine === 'webgl' ? (
        <OfficialRoomWebView
          metricsTop={topOffset + 56}
          ref={canvasRef}
          enterId={historyEnterId}
          seekId={seekId}
          historyReady={historyReady}
          playing={historyPlaying}
          isFocused={isFocused}
          roomName={`${activeShard}:${activeRoomName}`}
          rawRoomName={activeRoomName}
          shard={activeShard}
          terrainEncoded={terrainEncoded}
          roomState={roomState}
          prevObjects={isHistoryStoreMatched ? historyPrevObjects : null}
          prevTick={isHistoryStoreMatched ? historyPrevTick : null}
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
          {/* Left: Back + Room Title + Replay Status / Tick */}
          <FloatingGlass style={styles.titleCapsule}>
            <View style={styles.titleInner}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.liveRoom.backA11y')}
                onPress={handleBackToWorld}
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
                accessibilityLabel={[
                  t('screens.liveRoom.switchRoomA11y'),
                  safeMode?.active && t('components.roomDisplayOptions.safeModeA11y', {ticks: safeMode.remainingTicks}),
                  safeMode?.duration,
                ].filter(Boolean).join(', ')}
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
                  <View style={[styles.statusDot, {backgroundColor: statusColor}]} />
                  <Text style={[styles.tickText, {color: palette.textSecondary}]} numberOfLines={1}>
                    {t('screens.liveRoom.statusReplay')}
                    {displayedTick !== null
                      ? ` · #${formatNumber(displayedTick, 'full', locale)}`
                      : ''}
                  </Text>
                  <SafeModeBadge state={safeMode} />
                </View>
              </Pressable>
            </View>
          </FloatingGlass>

          {/* Right: Play/Pause, Layers, Room Switcher */}
          <FloatingGlass style={styles.actionsCapsule}>
            <View style={styles.actionsInner}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  historyPlaying
                    ? t('screens.liveRoom.pauseHistoryA11y')
                    : t('screens.liveRoom.playHistoryA11y')
                }
                onPress={() => {
                  void Haptics.selectionAsync();
                  toggleHistoryPlay();
                }}
                style={({pressed}) => [styles.topIconBtn, {opacity: pressed ? 0.65 : 1}]}>
                <AppIcon
                  sf={historyPlaying ? 'pause.fill' : 'play.fill'}
                  size={15}
                  color={historyPlaying ? palette.accent : palette.warning}
                  fallback={
                    historyPlaying ? (
                      <Pause size={16} color={palette.accent} />
                    ) : (
                      <Play size={16} color={palette.warning} />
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
                accessibilityState={{selected: activeRoomBookmarked}}
                accessibilityLabel={t(
                  activeRoomBookmarked
                    ? 'components.roomBookmarks.unbookmarkA11y'
                    : 'components.roomBookmarks.bookmarkA11y',
                  {roomName: activeRoomName || '—'},
                )}
                onPress={() => {
                  if (!activeRoomName) return;
                  void Haptics.selectionAsync();
                  toggleBookmark(activeShard, activeRoomName);
                }}
                style={({pressed}) => [styles.topIconBtn, {opacity: pressed ? 0.65 : 1}]}>
                <Star
                  size={16}
                  color={activeRoomBookmarked ? '#F5B400' : palette.textPrimary}
                  fill={activeRoomBookmarked ? '#F5B400' : 'transparent'}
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

        {/* History Loading & Error Banner */}
        {historyError ? (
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
                      if (targetTick === null || !terrainEncoded) {
                        startHistorySession(targetTick ?? historyTickTargetRef.current);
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

      {/* Side Neighbor Room Quick-Jump Edge Pills */}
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

      {/* Bottom-Right Compact Floating Zoom Controls (anchored above RoomHistoryScrubber) */}
      {rightZoomRailVisible ? (
        <Animated.View
          pointerEvents={shouldHideRightZoomRail ? 'none' : 'box-none'}
          accessibilityElementsHidden={shouldHideRightZoomRail}
          importantForAccessibility={shouldHideRightZoomRail ? 'no-hide-descendants' : 'auto'}
          style={[
            styles.rightZoomRail,
            {
              bottom: scrubberBottomOffset + scrubberHeight + 12,
              opacity: rightZoomRailAnim,
              transform: [
                {
                  translateY: rightZoomRailAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [12, 0],
                  }),
                },
              ],
            },
          ]}>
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
        </Animated.View>
      ) : null}

      {/* Bottom Native Inspector Sheet (shown when a tile/object is selected) */}
      {effectiveSelectedTile ? (
        <LiveRoomInspectorSheet
          selectedTile={effectiveSelectedTile}
          tileObjects={tileObjects}
          rawTileObjects={rawTileObjects}
          activeObject={activeObject}
          terrainChar={selectedTerrainChar}
          users={roomState.users}
          gameTime={roomState.gameTime}
          shardClock={shardClock}
          currentUserId={effectiveUserId}
          summary={normalized.summary}
          serverUrl={serverUrl}
          token={token}
          mode={mode}
          shard={activeShard}
          bottomInset={computeFloatingBottomOffset({
            platform: Platform.OS,
            bottomInset: insets.bottom,
            hasTabBar: false,
            extraGap: 58,
          })}
          onSelectObjectId={setSelectedObjectId}
          onOpenPlayerProfile={handleOpenOwnerProfile}
          onClose={handleClearSelection}
        />
      ) : null}

      {/* Bottom History Playback Scrubber Floating Island */}
      <RoomHistoryScrubber
        sessionKey={historyEnterId}
        currentTick={historyCurrentTick}
        latestTick={historyLatestTick}
        demoFirstTick={historyDemoFirstTick}
        chunkSize={historyChunkSize}
        windowChunks={historyWindowChunks}
        bufferedChunkBases={historyBufferedChunkBases}
        chunkActivitiesByBase={historyChunkActivitiesByBase}
        chunkTimestampsByBase={historyChunkTimestampsByBase}
        playing={historyPlaying}
        speed={historySpeed}
        loading={historyLoading}
        isDemo={historyIsDemo}
        compact={Boolean(effectiveSelectedTile)}
        bottomInset={insets.bottom}
        onHeightChange={setScrubberHeight}
        onSeekTick={handleSeekHistoryTick}
        onStepTick={handleStepHistoryTick}
        onTogglePlay={toggleHistoryPlay}
        onCycleSpeed={cycleHistorySpeed}
        onCycleWindowChunks={cycleHistoryWindowChunks}
        onWarmWindow={warmHistoryWindowChunks}
      />

      {/* Room Display Options Sheet */}
      <RoomDisplayOptionsSheet
        visible={layerModalOpen}
        layers={layers}
        onToggleLayer={toggleLayer}
        onSetMaxDpr={setMaxDpr}
        onSetMaxFps={setMaxFps}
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
        statusBarTranslucent
        navigationBarTranslucent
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

            {bookmarks.length > 0 ? (
              <>
                <Text style={[styles.modalSectionHeader, {color: palette.textSecondary}]}>
                  {t('screens.liveRoom.bookmarksTitle', {count: bookmarks.length})}
                </Text>
                {bookmarks.map(item => {
                  const isCurrent = item.roomName === activeRoomName && item.shard === activeShard;
                  return (
                    <Pressable
                      key={`bm:${item.shard}:${item.roomName}`}
                      accessibilityRole="button"
                      onPress={() => handleNavigateRoom(item.roomName, item.shard)}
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
                          <Star size={14} color="#F5B400" fill="#F5B400" />
                          <Text style={[styles.myRoomName, {color: palette.textPrimary}]}>
                            {item.roomName}
                          </Text>
                          <View style={[styles.myRoomShardPill, {backgroundColor: palette.accentSoft}]}>
                            <Text style={[styles.myRoomShardText, {color: palette.accent}]}>
                              {item.shard}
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
                        {item.note ? (
                          <Text
                            style={[styles.myRoomMeta, {color: palette.textSecondary}]}
                            numberOfLines={1}>
                            {item.note}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </>
            ) : null}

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
                          energy: formatNumber(room.storedEnergy, 'compact', locale, compactNumberStylePreference),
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
  engineDesc: {
    fontSize: 12,
    lineHeight: 17,
  },
  neighborNorthRow: {
    alignItems: 'center',
    marginTop: 2,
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
