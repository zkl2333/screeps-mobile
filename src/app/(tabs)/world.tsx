import {GlassView, isLiquidGlassAvailable} from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import {usePathname, useRouter} from 'expo-router';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Home,
  Layers,
  Maximize2,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trophy,
  X,
} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Animated,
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

import {isInvaderUser, isNpcUserId, isSourceKeeperUser} from '@core/badge';
import {formatNumber} from '@core/format';
import {computeFloatingBottomOffset} from '@core/layout';
import {
  EMPTY_VIEWPORT_TILE_PROGRESS,
  resolveTileProgressVisibilityAction,
  VIEWPORT_TILE_PROGRESS_SHOW_DELAY_MS,
  type ViewportTileProgress,
} from '@core/map-tile-cache';
import {
  TERMINAL_ISLAND_PALETTE,
  TERMINAL_ISOLATED_NODE_COLOR,
  TERMINAL_MAIN_NETWORK_COLOR,
} from '@core/terminal-network';
import {normalizeUserRoomsByShard, type PlayerProfileSummary} from '@core/leaderboard';
import type {ObjectInspectOwner} from '@core/live-room-inspector';
import {
  createEmptyLiveRoomState,
  getObjectsAtTile,
  mergeSpawningCreepsIntoSpawnsForInspect,
  normalizeRoomObjects,
  selectActiveRoomFrameData,
} from '@core/live-room-state';
import {
  evaluateRateLimitAlert,
  isOfficialRateLimitServer,
  shouldShowMapErrorRetryPill,
} from '@core/rate-limit';
import {isRoomBookmarked} from '@core/room-bookmarks';
import {ScreepsApiClient, ScreepsApiError} from '@core/screeps-api';
import {isValidRoomName, resolveServerDefaultShard} from '@core/screeps-routing';
import {
  selectSkinnedRoomsNeedingTerrain,
  shouldFetchViewportFallbackTerrains,
  shouldSyncLiveRoomSession,
} from '@core/seamless-world-sync';
import {
  getWorldBoundsFromSize,
  isWithinWorldBounds,
  parseRoomName,
  type VisibleRoomWindow,
} from '@core/world-coords';
import {parseHeatMode} from '@core/world-map-stats';
import {getDemoWorldRooms, getDisplayModeMeta, parseWorldSearch, pickRandomWorldRoom, type MapRoomUser} from '@core/world-map';
import {
  evaluateSeamlessShardSwitchResult,
  planSeamlessNavigationDispatch,
  resolveSeamlessNavigationExecution,
} from '@core/world-navigation';
import {
  isShardCompatibleWithServer,
  resolveWorldMapAvailableShards,
  resolveWorldStartRoomTarget,
  shouldApplyWorldStartRoom,
} from '@core/world-start-room';
import {AppIcon} from '@/components/AppIcon';
import {InspectorActions, RoomActions, RoomToolDock} from '@/components/RoomToolControls';
import {useRoomTools} from '@/components/useRoomTools';
import {LiveRoomInspectorSheet} from '@/components/LiveRoomInspectorSheet';
import {PlayerProfileSheet} from '@/components/PlayerProfileSheet';
import {RateLimitPill} from '@/components/RateLimitPill';
import {roomSafeMode} from '@core/room-safe-mode';
import {SafeModeBadge} from '@/components/RoomIndicators';
import {RoomDisplayOptionsSheet} from '@/components/RoomDisplayOptionsSheet';
import {
  SeamlessWorldWebView,
  type SeamlessFocusChangeEvent,
  type SeamlessWorldWebViewHandle,
} from '@/components/SeamlessWorldWebView';
import {WorldMapLayerSheet} from '@/components/WorldMapLayerSheet';
import {
  WorldMapMyRoomsModal,
  WorldMapRoomCard,
} from '@/components/WorldMapRoomSheet';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {resolveActiveShardAccountKey} from '@core/active-shard';
import {getActiveShardSession, setSharedActiveShard} from '@/stores/activeShard';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useLeaderboardStore} from '@/stores/useLeaderboardStore';
import {
  useLiveRoomStore,
  warmRoom,
  type LiveRoomTileCoord,
} from '@/stores/useLiveRoomStore';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {useRateLimitStore} from '@/stores/useRateLimitStore';
import {useRoomBookmarksStore} from '@/stores/useRoomBookmarksStore';
import {mapRoomKey, useWorldMapStore} from '@/stores/useWorldMapStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
const DEFAULT_WORLD_BOUNDS = getWorldBoundsFromSize();
const VIEWPORT_FETCH_DEBOUNCE_MS = 260;
const EMPTY_LIVE_STATE = createEmptyLiveRoomState();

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
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const pathname = usePathname();
  const isFocused = pathname === '/world';
  const isFocusedRef = useRef(isFocused);
  isFocusedRef.current = isFocused;

  const mode = useAuthStore(s => s.mode);
  const profileId = useAuthStore(s => s.activeProfileId);
  const accountKey = resolveActiveShardAccountKey(mode, profileId);
  const serverPreset = useAuthStore(s => s.serverPreset);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const userId = useAuthStore(s => s.userId);
  const username = useAuthStore(s => s.username);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const effectiveDefaultShard = useMemo(
    () => resolveServerDefaultShard({serverPreset, serverUrl, defaultShard}),
    [defaultShard, serverPreset, serverUrl],
  );
  const effectiveUserId = mode === 'demo' ? 'demo_user_001' : userId;

  const overview = useOverviewStore(s => s.overview);
  const bookmarks = useRoomBookmarksStore(s => s.bookmarks);
  const toggleBookmark = useRoomBookmarksStore(s => s.toggleBookmark);
  const pinBookmarkToTop = useRoomBookmarksStore(s => s.pinBookmarkToTop);
  const updateBookmarkNote = useRoomBookmarksStore(s => s.updateBookmarkNote);
  const removeBookmark = useRoomBookmarksStore(s => s.removeBookmark);

  const playerProfileOpen = useLeaderboardStore(s => s.playerProfileOpen);
  const playerProfile = useLeaderboardStore(s => s.playerProfile);
  const playerProfileLoading = useLeaderboardStore(s => s.playerProfileLoading);
  const playerProfileError = useLeaderboardStore(s => s.playerProfileError);
  const openPlayerProfile = useLeaderboardStore(s => s.openPlayerProfile);
  const closePlayerProfile = useLeaderboardStore(s => s.closePlayerProfile);

  const shard = useWorldMapStore(s => s.shard);
  const displayMode = useWorldMapStore(s => s.displayMode);
  const worldPreferences = useWorldMapStore(s => s.preferences);
  const worldSizeByShard = useWorldMapStore(s => s.worldSizeByShard);
  const roomsByKey = useWorldMapStore(s => s.roomsByKey);
  const usersById = useWorldMapStore(s => s.usersById);
  const terrainsByKey = useWorldMapStore(s => s.terrainsByKey);
  const roomMap2ByKey = useWorldMapStore(s => s.roomMap2ByKey);
  const mapVisualByShard = useWorldMapStore(s => s.mapVisualByShard);
  const statsMaxByMode = useWorldMapStore(s => s.statsMaxByMode);
  const selectedRoomName = useWorldMapStore(s => s.selectedRoomName);
  const pendingNavigation = useWorldMapStore(s => s.pendingNavigation);
  const loadingStats = useWorldMapStore(s => s.loadingStats);
  const mapError = useWorldMapStore(s => s.error);
  const mapErrorIsRateLimited = useWorldMapStore(s => s.errorIsRateLimited);
  const clearMapError = useWorldMapStore(s => s.clearError);
  const mapNotice = useWorldMapStore(s => s.notice);
  const clearMapNotice = useWorldMapStore(s => s.clearNotice);
  const setShard = useCallback(
    (next: string) => setSharedActiveShard(accountKey, next, {manual: true}),
    [accountKey],
  );
  const setDisplayMode = useWorldMapStore(s => s.setDisplayMode);
  const setWorldPreference = useWorldMapStore(s => s.setPreference);
  const toggleWorldPreference = useWorldMapStore(s => s.togglePreference);
  const selectRoom = useWorldMapStore(s => s.selectRoom);
  const clearPendingNavigation = useWorldMapStore(s => s.clearPendingNavigation);
  const ensureWorldSize = useWorldMapStore(s => s.ensureWorldSize);
  const ensureBoundsIncludeRooms = useWorldMapStore(s => s.ensureBoundsIncludeRooms);
  const fetchWorldStartRoom = useWorldMapStore(s => s.fetchWorldStartRoom);
  const fetchViewportStats = useWorldMapStore(s => s.fetchViewportStats);
  const ensureFallbackTerrains = useWorldMapStore(s => s.ensureFallbackTerrains);
  const syncRoomMap2Subscriptions = useWorldMapStore(s => s.syncRoomMap2Subscriptions);
  const syncMapVisualSubscription = useWorldMapStore(s => s.syncMapVisualSubscription);

  const liveStoreRoomName = useLiveRoomStore(s => s.roomName);
  const liveStoreShard = useLiveRoomStore(s => s.shard);
  const liveStatus = useLiveRoomStore(s => s.status);
  const livePaused = useLiveRoomStore(s => s.paused);
  const liveError = useLiveRoomStore(s => s.error);
  const liveTerrainEncoded = useLiveRoomStore(s => s.terrainEncoded);
  const liveRoomState = useLiveRoomStore(s => s.roomState);
  const liveSelectedTile = useLiveRoomStore(s => s.selectedTile);
  const liveSelectedObjectId = useLiveRoomStore(s => s.selectedObjectId);
  const liveLayers = useLiveRoomStore(s => s.layers);
  const toggleLivePaused = useLiveRoomStore(s => s.togglePaused);
  const selectLiveTile = useLiveRoomStore(s => s.selectTile);
  const selectLiveObjectId = useLiveRoomStore(s => s.selectObjectId);
  const toggleLiveLayer = useLiveRoomStore(s => s.toggleLayer);
  const setLiveLighting = useLiveRoomStore(s => s.setLighting);
  const setLiveSwampTexture = useLiveRoomStore(s => s.setSwampTexture);
  const resetLiveLayers = useLiveRoomStore(s => s.resetLayers);
  const reconnectLiveRoom = useLiveRoomStore(s => s.reconnect);
  const rateLimitEligible = useRateLimitStore(s => s.eligible);
  const rateLimitNoUntilMs = useRateLimitStore(s => s.noRatelimitUntilMs);
  const rateLimitLastBlocked = useRateLimitStore(s => s.lastBlocked);
  const rateLimitEndpoints = useRateLimitStore(s => s.endpoints);
  const rateLimitUnlockEpoch = useRateLimitStore(s => s.unlockEpoch);
  const lastHandledUnlockEpochRef = useRef(rateLimitUnlockEpoch);
  const lastExpiredBlockedAtRef = useRef<number | null>(null);
  const [rateLimitNowMs, setRateLimitNowMs] = useState(() => Date.now());

  const isOfficialRateLimitEligible =
    rateLimitEligible &&
    mode === 'live' &&
    Boolean(token?.trim()) &&
    isOfficialRateLimitServer(serverUrl, serverPreset);

  const hasRateLimitActiveWindow =
    isOfficialRateLimitEligible &&
    (rateLimitLastBlocked !== null || Object.keys(rateLimitEndpoints).length > 0);

  useEffect(() => {
    if (!hasRateLimitActiveWindow) return;
    setRateLimitNowMs(Date.now());
    const timer = setInterval(() => {
      setRateLimitNowMs(Date.now());
    }, 5_000);
    return () => {
      clearInterval(timer);
    };
  }, [hasRateLimitActiveWindow, rateLimitEndpoints, rateLimitLastBlocked, rateLimitNoUntilMs]);

  const isRateLimitPillVisible = useMemo(() => {
    return evaluateRateLimitAlert(
      {
        eligible: isOfficialRateLimitEligible,
        noRatelimitUntilMs: rateLimitNoUntilMs,
        lastBlocked: rateLimitLastBlocked,
        endpoints: rateLimitEndpoints,
      },
      rateLimitNowMs,
    ).shouldShowPill;
  }, [
    isOfficialRateLimitEligible,
    rateLimitEndpoints,
    rateLimitLastBlocked,
    rateLimitNoUntilMs,
    rateLimitNowMs,
  ]);

  const showMapErrorRetryPill = shouldShowMapErrorRetryPill({
    mapError,
    mapErrorIsRateLimited,
    rateLimitPillVisible: isRateLimitPillVisible,
  });

  const seamlessRef = useRef<SeamlessWorldWebViewHandle | null>(null);
  const lastWindowRef = useRef<VisibleRoomWindow | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevShardRef = useRef(shard);
  const prevServerUrlRef = useRef(serverUrl);
  const shardRef = useRef(shard);
  shardRef.current = shard;
  const worldLeaseRef = useRef<number | null>(null);

  const accountSessionKey =
    mode === 'unauthenticated'
      ? 'unauthenticated'
      : `${mode}|${accountKey}|${serverUrl}|${userId ?? ''}|${effectiveDefaultShard}`;
  const accountSessionKeyRef = useRef(accountSessionKey);
  accountSessionKeyRef.current = accountSessionKey;
  const lastSyncedSessionKeyRef = useRef<string | null>(null);
  const startRoomReqSeqRef = useRef(0);
  const hasBootUserInteractedRef = useRef(false);
  const hasShardUserInteractedRef = useRef(false);

  const awaitingOwnedRoom = useRef(false);
  const [worldReady, setWorldReady] = useState(false);
  const worldReadyRef = useRef(false);
  const [tileProgress, setTileProgress] = useState<ViewportTileProgress>(EMPTY_VIEWPORT_TILE_PROGRESS);
  const [tileProgressVisible, setTileProgressVisible] = useState(false);
  const tileProgressVisibleRef = useRef(false);
  tileProgressVisibleRef.current = tileProgressVisible;
  const tileProgressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTileProgressTimer = useCallback(() => {
    if (tileProgressTimerRef.current) {
      clearTimeout(tileProgressTimerRef.current);
      tileProgressTimerRef.current = null;
    }
  }, []);

  const handleTileProgressChange = useCallback(
    (next: ViewportTileProgress) => {
      setTileProgress(next);
      const action = resolveTileProgressVisibilityAction({
        nextPhase: next.phase,
        currentlyVisible: tileProgressVisibleRef.current,
      });
      if (action === 'hide') {
        clearTileProgressTimer();
        setTileProgressVisible(false);
        return;
      }
      if (action === 'show_immediately') {
        clearTileProgressTimer();
        return;
      }
      if (!tileProgressTimerRef.current) {
        tileProgressTimerRef.current = setTimeout(() => {
          tileProgressTimerRef.current = null;
          setTileProgressVisible(true);
        }, VIEWPORT_TILE_PROGRESS_SHOW_DELAY_MS);
      }
    },
    [clearTileProgressTimer],
  );

  useEffect(() => {
    clearTileProgressTimer();
    setTileProgress(EMPTY_VIEWPORT_TILE_PROGRESS);
    setTileProgressVisible(false);
  }, [clearTileProgressTimer, serverUrl, shard]);

  useEffect(() => {
    return () => {
      clearTileProgressTimer();
    };
  }, [clearTileProgressTimer]);
  worldReadyRef.current = worldReady;
  const [focusedLiveRoom, setFocusedLiveRoom] = useState<string | null>(null);
  const focusedLiveRoomRef = useRef<string | null>(null);
  focusedLiveRoomRef.current = focusedLiveRoom;

  const [pendingFocusRoom, setPendingFocusRoom] = useState<{
    shard: string;
    roomName: string;
    enterLive?: boolean;
    selectOnFocus?: boolean;
  } | null>(null);
  const pendingFocusRoomRef = useRef(pendingFocusRoom);
  pendingFocusRoomRef.current = pendingFocusRoom;
  const pendingNavigationRef = useRef(pendingNavigation);
  pendingNavigationRef.current = pendingNavigation;
  const [searchInput, setSearchInput] = useState('');
  const [searchError, setSearchError] = useState<string | null>(null);
  const [layerSheetOpen, setLayerSheetOpen] = useState(false);
  const [liveLayerModalOpen, setLiveLayerModalOpen] = useState(false);
  const [myRoomsOpen, setMyRoomsOpen] = useState(false);
  const [shardPickerOpen, setShardPickerOpen] = useState(false);

  const markUserInteracted = useCallback(() => {
    hasBootUserInteractedRef.current = true;
    hasShardUserInteractedRef.current = true;
  }, []);

  const availableShards = useMemo(
    () =>
      resolveWorldMapAvailableShards({
        overviewShards: overview?.shards,
        serverPreset,
        serverUrl,
        defaultShard: effectiveDefaultShard,
        resolvedStartShard: shard,
      }),
    [effectiveDefaultShard, overview?.shards, serverPreset, serverUrl, shard],
  );

  const mapClientParams = useMemo(
    () => ({serverUrl, token, mode, userId}),
    [mode, serverUrl, token, userId],
  );

  const myRooms = useMemo(() => overview?.rooms ?? [], [overview?.rooms]);
  const myRoomsRef = useRef(myRooms);
  myRoomsRef.current = myRooms;

  // Sync default shard & resolve official /api/user/world-start-room on cold boot or account switch
  useEffect(() => {
    if (mode === 'unauthenticated') {
      lastSyncedSessionKeyRef.current = null;
      startRoomReqSeqRef.current += 1;
      hasBootUserInteractedRef.current = false;
      hasShardUserInteractedRef.current = false;
      lastWindowRef.current = null;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      focusedLiveRoomRef.current = null;
      pendingFocusRoomRef.current = null;
      setFocusedLiveRoom(null);
      setPendingFocusRoom(null);
      setShardPickerOpen(false);
      setMyRoomsOpen(false);
      return;
    }

    if (lastSyncedSessionKeyRef.current !== accountSessionKey) {
      lastSyncedSessionKeyRef.current = accountSessionKey;
      awaitingOwnedRoom.current = false;
      hasBootUserInteractedRef.current = false;
      hasShardUserInteractedRef.current = false;
      lastWindowRef.current = null;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      focusedLiveRoomRef.current = null;
      pendingFocusRoomRef.current = null;
      setFocusedLiveRoom(null);
      setPendingFocusRoom(null);
      setShardPickerOpen(false);
      setMyRoomsOpen(false);

      const reqSeq = ++startRoomReqSeqRef.current;
      const reqSessionKey = accountSessionKey;

      const pendingNav = pendingNavigationRef.current;
      if (pendingNav) {
        if (
          isShardCompatibleWithServer(pendingNav.shard, {
            serverPreset,
            serverUrl,
            defaultShard: effectiveDefaultShard,
            availableShards,
          })
        ) {
          return;
        }
        clearPendingNavigation(pendingNav.seq);
      }

      const session = getActiveShardSession();
      if (!session || session.key !== accountKey) return;
      const preferredShard = session.preferred;
      void fetchWorldStartRoom(mapClientParams, {
        defaultShard: effectiveDefaultShard,
        shard: preferredShard,
      }).then(res => {
        if (getActiveShardSession() !== session) return;
        const latestOwnedRooms =
          useOverviewStore.getState().overview?.rooms ?? myRoomsRef.current;
        const target = resolveWorldStartRoomTarget({
          apiRooms: res?.room,
          preferredShard,
          defaultShard: effectiveDefaultShard,
          ownedRooms: latestOwnedRooms,
        });

        if (serverPreset === 'custom') {
          const startRooms = [
            ...(res?.room ?? []),
            ...(target.source !== 'fallback' ? [target.roomName] : []),
          ];
          if (startRooms.length > 0) {
            ensureBoundsIncludeRooms(startRooms, target.shard);
          }
        }

        const canApply = shouldApplyWorldStartRoom({
          isStaleRequest:
            reqSeq !== startRoomReqSeqRef.current ||
            accountSessionKeyRef.current !== reqSessionKey,
          hasPendingNavigation: Boolean(pendingNavigationRef.current),
          hasPendingFocusRoom: Boolean(pendingFocusRoomRef.current),
          hasUserInteracted: hasBootUserInteractedRef.current,
        });
        if (!canApply) {
          return;
        }

        if (target.source === 'fallback') {
          awaitingOwnedRoom.current = !latestOwnedRooms.length;
          return;
        }
        if (!isShardCompatibleWithServer(target.shard, {
          serverPreset,
          serverUrl,
          defaultShard: effectiveDefaultShard,
          availableShards,
        })) return;
        if (!preferredShard && !setSharedActiveShard(accountKey, target.shard, {manual: false})) return;

        if (target.shard !== shardRef.current) {
          const nextFocus = {
            shard: target.shard,
            roomName: target.roomName,
            enterLive: false,
            selectOnFocus: false,
          };
          pendingFocusRoomRef.current = nextFocus;
          setPendingFocusRoom(nextFocus);
          focusedLiveRoomRef.current = null;
          setFocusedLiveRoom(null);
          return;
        }

        if (worldReadyRef.current) {
          seamlessRef.current?.focusRoom(target.roomName, 88, false);
        } else {
          const nextFocus = {
            shard: target.shard,
            roomName: target.roomName,
            enterLive: false,
            selectOnFocus: false,
          };
          pendingFocusRoomRef.current = nextFocus;
          setPendingFocusRoom(nextFocus);
        }
      });
    }
  }, [
    accountKey,
    accountSessionKey,
    availableShards,
    clearPendingNavigation,
    effectiveDefaultShard,
    ensureBoundsIncludeRooms,
    fetchWorldStartRoom,
    mapClientParams,
    mode,
    serverPreset,
    serverUrl,
  ]);

  // Fetch world size for active shard
  useEffect(() => {
    if (mode === 'unauthenticated') return;
    void ensureWorldSize(mapClientParams, shard);
  }, [ensureWorldSize, mapClientParams, mode, shard]);

  // Expand custom private-server world bounds to guarantee owned rooms remain inside bounds
  useEffect(() => {
    if (mode !== 'live' || serverPreset !== 'custom' || myRooms.length === 0) return;
    const roomsOnActiveShard = myRooms
      .filter(r => !r.shard || r.shard === shard)
      .map(r => r.name);
    if (roomsOnActiveShard.length > 0) {
      ensureBoundsIncludeRooms(roomsOnActiveShard, shard);
    }
  }, [ensureBoundsIncludeRooms, mode, myRooms, serverPreset, shard]);

  const shardClock = useMemo(() => {
    const tick = overview?.shardTimes?.[shard];
    const tickMs = overview?.shardInfos?.find(info => info.name === shard)?.tickDurationMs;
    if (!overview || !tick || !tickMs) return null;
    return {tick, tickMs, sampledAt: Date.parse(overview.collectedAt)};
  }, [overview, shard]);
  const activeBounds = worldSizeByShard[shard] ?? DEFAULT_WORLD_BOUNDS;

  const initialFocusRoom = useMemo(() => {
    if (pendingNavigation && pendingNavigation.shard === shard) {
      return pendingNavigation.roomName;
    }
    if (pendingFocusRoom && pendingFocusRoom.shard === shard) {
      return pendingFocusRoom.roomName;
    }
    const ownedOnShard = myRooms.find(r => r.shard === shard);
    if (ownedOnShard) return ownedOnShard.name;
    return 'W0N0';
  }, [myRooms, pendingFocusRoom, pendingNavigation, shard]);

  // Consume cross-tab / modal seamless room navigation requests (Overview / PlayerProfile -> World Live)
  useEffect(() => {
    const plan = planSeamlessNavigationDispatch({
      isFocused,
      worldReady,
      currentShard: shard,
      pending: pendingNavigation,
    });
    if (plan.kind === 'noop' || !pendingNavigation) {
      return;
    }

    const execution = resolveSeamlessNavigationExecution({
      plan,
      pendingShard: pendingNavigation.shard,
      isSessionReady: getActiveShardSession()?.key === accountKey,
    });
    if (execution.kind === 'noop' || execution.kind === 'wait_for_session') {
      return;
    }

    // Consume first to prevent duplicate execution across re-renders
    clearPendingNavigation(pendingNavigation.seq);
    startRoomReqSeqRef.current += 1;
    markUserInteracted();

    // Dismiss any blocking overlays or keyboard on WorldScreen
    Keyboard.dismiss();
    setSearchError(null);
    setLayerSheetOpen(false);
    setLiveLayerModalOpen(false);
    setMyRoomsOpen(false);
    setShardPickerOpen(false);
    closePlayerProfile();

    const setShardSucceeded = setShard(pendingNavigation.shard);
    if (
      evaluateSeamlessShardSwitchResult({
        planKind: execution.kind,
        setShardSucceeded,
      }) === 'abort_unavailable'
    ) {
      useWorldMapStore.getState().setNotice(
        t('screens.world.navigationShardUnavailable', {
          shard: pendingNavigation.shard,
        }),
      );
      return;
    }

    ensureBoundsIncludeRooms([execution.roomName], execution.targetShard);

    if (execution.kind === 'switch_shard') {
      setPendingFocusRoom({
        shard: execution.targetShard,
        roomName: execution.roomName,
        enterLive: execution.enterLive,
      });
      setFocusedLiveRoom(null);
      if (!execution.enterLive) {
        selectRoom(execution.roomName);
      }
      return;
    }

    if (execution.kind === 'queue_until_ready') {
      setPendingFocusRoom({
        shard: execution.targetShard,
        roomName: execution.roomName,
        enterLive: execution.enterLive,
      });
      if (!execution.enterLive) {
        selectRoom(execution.roomName);
      }
      return;
    }

    setPendingFocusRoom(null);
    if (execution.kind === 'fit_live_now') {
      selectRoom(null);
      seamlessRef.current?.fitLiveRoom(execution.roomName, true);
    } else {
      selectRoom(execution.roomName);
      seamlessRef.current?.focusRoom(execution.roomName, 108, true);
    }
  }, [
    accountKey,
    accountSessionKey,
    clearPendingNavigation,
    closePlayerProfile,
    ensureBoundsIncludeRooms,
    isFocused,
    markUserInteracted,
    pendingNavigation,
    selectRoom,
    setShard,
    shard,
    t,
    worldReady,
  ]);

  // React to shard/server switches & cold-boot worldReady once SeamlessWorldWebView has synced shard data
  useEffect(() => {
    const shardChanged = prevShardRef.current !== shard;
    const serverChanged = prevServerUrlRef.current !== serverUrl;
    if (shardChanged) {
      prevShardRef.current = shard;
      focusedLiveRoomRef.current = null;
      setFocusedLiveRoom(null);
    }
    if (serverChanged) {
      prevServerUrlRef.current = serverUrl;
      focusedLiveRoomRef.current = null;
      setFocusedLiveRoom(null);
    }

    if (!worldReady) {
      return;
    }

    if (pendingFocusRoom && pendingFocusRoom.shard === shard) {
      const target = pendingFocusRoom;
      pendingFocusRoomRef.current = null;
      setPendingFocusRoom(null);
      if (target.enterLive) {
        selectRoom(null);
        seamlessRef.current?.fitLiveRoom(target.roomName, true);
      } else if (target.selectOnFocus === false) {
        seamlessRef.current?.focusRoom(target.roomName, 88, false);
      } else {
        selectRoom(target.roomName);
        seamlessRef.current?.focusRoom(target.roomName, 108, true);
      }
      return;
    }

    const ownedRoomArrived = awaitingOwnedRoom.current && myRooms.some(room => room.shard === shard);
    if (ownedRoomArrived) awaitingOwnedRoom.current = false;
    if (shardChanged || serverChanged || (ownedRoomArrived && !hasBootUserInteractedRef.current)) {
      seamlessRef.current?.focusRoom(initialFocusRoom, 88, false);
    }
  }, [initialFocusRoom, myRooms, pendingFocusRoom, selectRoom, serverUrl, shard, worldReady]);

  // Auto-open/switch/close live room WebSocket when entering/leaving seamless live focus or tab
  useEffect(() => {
    const decision = shouldSyncLiveRoomSession({
      isScreenFocused: isFocused,
      focusedLiveRoom,
      shard,
      authMode: mode,
    });

    if (decision.shouldOpen && decision.roomName) {
      const key = mapRoomKey(decision.shard, decision.roomName);
      const seedTerrain =
        mode === 'live'
          ? useWorldMapStore.getState().terrainsByKey[key] ?? null
          : null;

      worldLeaseRef.current = useLiveRoomStore.getState().openRoom(
        {serverUrl, token, mode, userId},
        decision.roomName,
        decision.shard,
        seedTerrain,
      );
      return;
    }

    if (worldLeaseRef.current !== null) {
      useLiveRoomStore.getState().closeRoom(worldLeaseRef.current);
      worldLeaseRef.current = null;
    }
  }, [focusedLiveRoom, isFocused, mode, serverUrl, shard, token, userId]);

  const releaseWorldLiveSessionBeforeRoute = useCallback(() => {
    if (worldLeaseRef.current !== null) {
      useLiveRoomStore.getState().closeRoom(worldLeaseRef.current);
      worldLeaseRef.current = null;
    }
  }, []);
  useEffect(() => releaseWorldLiveSessionBeforeRoute, [releaseWorldLiveSessionBeforeRoute]);

  const online = useConsoleStore(s => s.wsStatus.authenticated);
  useEffect(() => {
    if (!isFocused || !selectedRoomName || focusedLiveRoom || !online) return;
    const cancel = warmRoom(mapClientParams, shard, selectedRoomName);
    // Let the focus effect claim shared requests before dropping the card subscription.
    return () => { if (cancel) queueMicrotask(cancel); };
  }, [isFocused, selectedRoomName, focusedLiveRoom, online, mapClientParams, shard]);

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
        if (shouldFetchViewportFallbackTerrains(win)) {
          void ensureFallbackTerrains(mapClientParams, shard, win.rooms);
        }
        if (mode === 'live' && liveLayers.showDecorations && win.lod !== 'overview') {
          const storeState = useWorldMapStore.getState();
          const missingSkinned = selectSkinnedRoomsNeedingTerrain({
            shard,
            rooms: win.rooms,
            roomsByKey: storeState.roomsByKey,
            terrainsByKey: storeState.terrainsByKey,
            showDecorations: liveLayers.showDecorations,
          });
          if (missingSkinned.length > 0) {
            void ensureFallbackTerrains(mapClientParams, shard, missingSkinned, {
              bypassOfficialCheck: true,
            });
          }
        }
      }, delay);
    },
    [
      displayMode,
      ensureFallbackTerrains,
      fetchViewportStats,
      liveLayers.showDecorations,
      mapClientParams,
      mode,
      shard,
    ],
  );

  const handleVisibleWindowChange = useCallback(
    (win: VisibleRoomWindow) => {
      setWorldReady(true);
      lastWindowRef.current = win;
      scheduleViewportFetch(win, false);
      const shouldStreamMap2 =
        isFocused && mode !== 'unauthenticated' && win.lod !== 'overview' && win.rooms.length > 0;
      syncRoomMap2Subscriptions(mapClientParams, shard, win.rooms, shouldStreamMap2, !!focusedLiveRoomRef.current);
    },
    [isFocused, mapClientParams, mode, scheduleViewportFetch, shard, syncRoomMap2Subscriptions],
  );

  const handleTileImageError = useCallback(
    (roomName: string, eventShard?: string) => {
      if (mode !== 'live') return;
      if (eventShard && eventShard !== shardRef.current) return;
      void ensureFallbackTerrains(mapClientParams, shardRef.current, [roomName], {
        bypassOfficialCheck: true,
      });
    },
    [ensureFallbackTerrains, mapClientParams, mode],
  );

  const handleSeamlessFocusChanged = useCallback(
    (event: SeamlessFocusChangeEvent) => {
      setWorldReady(true);
      if (event.shard && event.shard !== shardRef.current) {
        return;
      }
      if (event.focusedRoom === focusedLiveRoomRef.current) {
        return;
      }

      void Haptics.selectionAsync();
      if (
        isFocusedRef.current &&
        (event.focusedRoom || event.reason === 'zoom' || event.reason === 'pan')
      ) {
        markUserInteracted();
      }
      setFocusedLiveRoom(event.focusedRoom);

      if (event.focusedRoom) {
        Keyboard.dismiss();
        selectRoom(null);
      }
    },
    [markUserInteracted, selectRoom],
  );

  const handleWorldRoomTap = useCallback(
    (roomName: string) => {
      markUserInteracted();
      Keyboard.dismiss();
      selectRoom(roomName);
    },
    [markUserInteracted, selectRoom],
  );

  const handleWorldRoomDoubleTap = useCallback(() => {
    markUserInteracted();
    Keyboard.dismiss();
    selectRoom(null);
  }, [markUserInteracted, selectRoom]);

  const handleWorldReady = useCallback(() => {
    setWorldReady(true);
  }, []);

  const handleSeamlessEngineError = useCallback((reason: string | null) => {
    if (reason) {
      setFocusedLiveRoom(null);
      setWorldReady(false);
    }
  }, []);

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
      shouldStreamMap2, !!focusedLiveRoom,
    );
  }, [isFocused, mapClientParams, mode, shard, syncRoomMap2Subscriptions, focusedLiveRoom]);

  useEffect(() => () => {
    syncRoomMap2Subscriptions(mapClientParams, shard, [], false);
  }, [isFocused, mapClientParams, mode, shard, syncRoomMap2Subscriptions]);

  // Sync on-demand mapVisual WebSocket subscription (auto-unsubscribe when disabled, unfocused, or switching shard/account)
  useEffect(() => {
    const shouldStreamMapVisual = Boolean(
      isFocused && mode === 'live' && worldPreferences.showMapVisuals && userId,
    );
    syncMapVisualSubscription(mapClientParams, shard, shouldStreamMapVisual);
    return () => {
      syncMapVisualSubscription(mapClientParams, shard, false);
    };
  }, [
    isFocused,
    mapClientParams,
    mode,
    shard,
    syncMapVisualSubscription,
    userId,
    worldPreferences.showMapVisuals,
  ]);

  // Hydrate/fetch local terrain encoding for visible skinned rooms so skinned tiles render locally
  // without issuing any extra /api/game/room-decorations requests
  useEffect(() => {
    if (mode !== 'live' || !liveLayers.showDecorations) return;
    const win = lastWindowRef.current;
    if (!win || win.lod === 'overview' || win.rooms.length === 0) return;
    const missingSkinnedRooms = selectSkinnedRoomsNeedingTerrain({
      shard,
      rooms: win.rooms,
      roomsByKey,
      terrainsByKey,
      showDecorations: liveLayers.showDecorations,
    });
    if (missingSkinnedRooms.length > 0) {
      void ensureFallbackTerrains(mapClientParams, shard, missingSkinnedRooms, {
        bypassOfficialCheck: true,
      });
    }
  }, [
    ensureFallbackTerrains,
    liveLayers.showDecorations,
    mapClientParams,
    mode,
    roomsByKey,
    shard,
    terrainsByKey,
  ]);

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

  // Strictly match live room state for inspector & HUD
  const {
    terrainEncoded: matchedLiveTerrain,
    roomState: authoritativeRoomState,
  } = useMemo(
    () =>
      selectActiveRoomFrameData({
        activeRoomName: focusedLiveRoom,
        activeShard: shard,
        liveStoreRoomName,
        liveStoreShard,
        liveTerrainEncoded,
        liveRoomState,
        historyActive: false,
        historyStoreRoomName: null,
        historyStoreShard: null,
        historyRoomState: null,
        emptyState: EMPTY_LIVE_STATE,
      }),
    [
      focusedLiveRoom,
      liveRoomState,
      liveStoreRoomName,
      liveStoreShard,
      liveTerrainEncoded,
      shard,
    ],
  );

  const tools = useRoomTools({
    room: isFocused ? focusedLiveRoom : null, shard, serverUrl, token,
    omitShard: serverPreset === 'custom' && shard === 'shard0' && overview?.shardInfos?.length === 0,
    demo: mode === 'demo', userId: effectiveUserId, frame: authoritativeRoomState,
  });

  const matchedLiveRoomState = tools.view;
  const normalizedLiveRoom = useMemo(
    () =>
      focusedLiveRoom
        ? normalizeRoomObjects(matchedLiveRoomState, effectiveUserId, focusedLiveRoom)
        : normalizeRoomObjects(EMPTY_LIVE_STATE, effectiveUserId, ''),
    [effectiveUserId, focusedLiveRoom, matchedLiveRoomState],
  );

  // Follow selected object smoothly if it is a moving creep
  const trackedLiveObject = useMemo(() => {
    if (!focusedLiveRoom || !liveSelectedObjectId) return null;
    return matchedLiveRoomState.objects[liveSelectedObjectId] ?? null;
  }, [focusedLiveRoom, liveSelectedObjectId, matchedLiveRoomState.objects]);

  const effectiveSelectedTile: LiveRoomTileCoord | null = useMemo(() => {
    if (!focusedLiveRoom) return null;
    if (
      trackedLiveObject &&
      Number.isInteger(trackedLiveObject.x) &&
      Number.isInteger(trackedLiveObject.y)
    ) {
      return {x: trackedLiveObject.x, y: trackedLiveObject.y};
    }
    return liveSelectedTile;
  }, [focusedLiveRoom, liveSelectedTile, trackedLiveObject]);

  const rawLiveTileObjects = useMemo(() => {
    if (!effectiveSelectedTile) return [];
    const fromMap = normalizedLiveRoom.byTile.get(
      `${effectiveSelectedTile.x},${effectiveSelectedTile.y}`,
    );
    if (fromMap) return fromMap;
    return getObjectsAtTile(
      matchedLiveRoomState.objects,
      effectiveSelectedTile.x,
      effectiveSelectedTile.y,
      normalizedLiveRoom.flags,
    );
  }, [
    effectiveSelectedTile,
    matchedLiveRoomState.objects,
    normalizedLiveRoom.byTile,
    normalizedLiveRoom.flags,
  ]);

  const liveTileObjects = useMemo(
    () => mergeSpawningCreepsIntoSpawnsForInspect(rawLiveTileObjects),
    [rawLiveTileObjects],
  );

  const activeLiveObject = useMemo(() => {
    if (liveTileObjects.length === 0) return null;
    if (liveSelectedObjectId) {
      const matched = liveTileObjects.find(o => o._id === liveSelectedObjectId);
      if (matched) return matched;
    }
    return liveTileObjects[0] ?? null;
  }, [liveSelectedObjectId, liveTileObjects]);

  const selectedTerrainChar = useMemo(() => {
    if (!effectiveSelectedTile || !matchedLiveTerrain || matchedLiveTerrain.length !== 2500) {
      return null;
    }
    return matchedLiveTerrain[effectiveSelectedTile.y * 50 + effectiveSelectedTile.x] ?? null;
  }, [effectiveSelectedTile, matchedLiveTerrain]);

  const handleSelectLiveTile = useCallback(
    (tile: LiveRoomTileCoord, tappedRoomName?: string) => {
      if (!focusedLiveRoomRef.current) return;
      if (tappedRoomName && tappedRoomName !== focusedLiveRoomRef.current) return;
      if (tools.place(tile)) return;
      const rawAt =
        normalizedLiveRoom.byTile.get(`${tile.x},${tile.y}`) ??
        getObjectsAtTile(matchedLiveRoomState.objects, tile.x, tile.y, normalizedLiveRoom.flags);
      const objectsAt = mergeSpawningCreepsIntoSpawnsForInspect(rawAt);
      const topId = objectsAt[0]?._id ?? null;
      selectLiveTile(tile, topId);
    },
    [
      matchedLiveRoomState.objects,
      normalizedLiveRoom.byTile,
      normalizedLiveRoom.flags,
      selectLiveTile,
      tools,
    ],
  );

  const liveStatusMeta = useMemo(() => {
    if (livePaused) {
      return {label: t('screens.world.statusPaused'), color: palette.warning};
    }
    if (liveStatus === 'demo') {
      return {label: t('screens.world.statusDemo'), color: palette.success};
    }
    if (liveStatus === 'live') {
      return {label: t('screens.world.statusLive'), color: palette.success};
    }
    if (liveStatus === 'reconnecting') {
      return {label: t('screens.world.statusReconnecting'), color: palette.warning};
    }
    if (liveStatus === 'error') {
      return {label: t('screens.world.statusError'), color: palette.danger};
    }
    return {label: t('screens.world.statusConnecting'), color: palette.accent};
  }, [
    livePaused,
    liveStatus,
    palette.accent,
    palette.danger,
    palette.success,
    palette.warning,
    t,
  ]);

  const selectedRoomStat = selectedRoomName
    ? roomsByKey[mapRoomKey(shard, selectedRoomName)]
    : undefined;
  const selectedRoomOwner = selectedRoomStat?.ownerUserId
    ? usersById[selectedRoomStat.ownerUserId]
    : undefined;
  const selectedRoomSigner = selectedRoomStat?.sign?.user
    ? usersById[selectedRoomStat.sign.user]
    : undefined;

  const activeModeMeta = useMemo(
    () => getDisplayModeMeta(displayMode, locale),
    [displayMode, locale],
  );

  const searchSeq = useRef(0);
  const randomAt = useRef(0);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    setSearching(false);
    setSearchError(null);
    return () => { searchSeq.current++; };
  }, [shard, serverUrl, mode, userId, isFocused, focusedLiveRoom, displayMode]);

  const cancelSearch = () => {
    searchSeq.current++;
    setSearching(false);
    setSearchError(null);
  };

  const focusSearchRoom = (normalized: string) => {
    const parsed = parseRoomName(normalized);
    if (!isValidRoomName(normalized) || !parsed) {
      setSearchError(t('screens.world.invalidCoord'));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }
    if (!isWithinWorldBounds(parsed.wx, parsed.wy, activeBounds)) {
      setSearchError(t('screens.world.outOfBounds', {roomName: normalized, shard}));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }
    setSearchError(null);
    markUserInteracted();
    Keyboard.dismiss();
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    startRoomReqSeqRef.current++;
    selectRoom(normalized);
    seamlessRef.current?.focusRoom(normalized, 104, true);
    void fetchViewportStats(mapClientParams, [normalized], {shard, displayMode});
  };

  const handleSearchSubmit = async () => {
    cancelSearch();
    Keyboard.dismiss();
    const intent = parseWorldSearch(searchInput);
    if (!intent) return;
    if (intent.kind === 'room') return focusSearchRoom(intent.query);

    const seq = searchSeq.current;
    const query = intent.query;
    const missing = () => setSearchError(t('stores.leaderboard.playerNotFound', {query}));
    if (mode === 'demo') {
      const player = Object.values(usersById).find(u => u.username.toLowerCase() === query.toLowerCase());
      if (!player) return missing();
      const room = getDemoWorldRooms(player.id)?.[shard]?.[0];
      if (room) focusSearchRoom(room);
      else handleOpenOwnerProfile(player);
      return;
    }
    if (mode !== 'live') return;
    setSearching(true);
    try {
      const api = new ScreepsApiClient({serverUrl, token: token ?? undefined});
      const user = await api.findUserByUsername(query);
      if (seq !== searchSeq.current) return;
      if (!user.user?._id) return missing();
      const rooms = await api.getUserRooms(user.user._id);
      if (seq !== searchSeq.current) return;
      const first = normalizeUserRoomsByShard(rooms, shard)[shard]?.find(isValidRoomName);
      if (first) {
        focusSearchRoom(first.toUpperCase());
      } else {
        void openPlayerProfile(
          {serverUrl, token, username, userId, defaultShard: shard, mode},
          {username: user.user.username, userId: user.user._id},
          {force: true, lookup: {user, rooms}},
        );
      }
    } catch (error) {
      if (seq !== searchSeq.current) return;
      if (error instanceof ScreepsApiError && (error.status === 404 || /not found|\u4e0d\u5b58\u5728/i.test(error.message))) {
        missing();
      } else {
        setSearchError(t('world.searchFailed'));
      }
    } finally {
      if (seq === searchSeq.current) setSearching(false);
    }
  };

  const handleRandomRoom = () => {
    const now = Date.now();
    if (now - randomAt.current < 450) return;
    randomAt.current = now;
    cancelSearch();
    const rooms = Object.fromEntries(Object.entries(roomsByKey).filter(([, room]) => room.shard === shard));
    const room = pickRandomWorldRoom(rooms, activeBounds, selectedRoomName);
    setSearchInput(room);
    focusSearchRoom(room);
  };

  const handleJumpToOwnedRoom = (roomName: string, targetShard: string) => {
    startRoomReqSeqRef.current += 1;
    markUserInteracted();
    const enterLive = Boolean(focusedLiveRoom);
    if (!setShard(targetShard)) return;
    if (targetShard !== shard) {
      setPendingFocusRoom({shard: targetShard, roomName, enterLive});
      setFocusedLiveRoom(null);
      if (!enterLive) {
        selectRoom(roomName);
      }
      return;
    }

    if (!worldReady) {
      setPendingFocusRoom({shard: targetShard, roomName, enterLive});
      if (!enterLive) {
        selectRoom(roomName);
      }
      return;
    }

    setPendingFocusRoom(null);
    if (enterLive) {
      seamlessRef.current?.fitLiveRoom(roomName, true);
    } else {
      selectRoom(roomName);
      seamlessRef.current?.focusRoom(roomName, 108, true);
    }
  };

  const handleSelectShard = useCallback(
    (nextShard: string) => {
      void Haptics.selectionAsync();
      setShardPickerOpen(false);
      hasBootUserInteractedRef.current = true;

      const sameShard = nextShard === shardRef.current;
      if (!setShard(nextShard) || sameShard) {
        return;
      }

      const reqSeq = ++startRoomReqSeqRef.current;
      const reqSessionKey = accountSessionKeyRef.current;
      const session = getActiveShardSession();
      hasShardUserInteractedRef.current = false;

      setPendingFocusRoom(null);
      setFocusedLiveRoom(null);

      const ownedOnTarget = (
        useOverviewStore.getState().overview?.rooms ?? myRoomsRef.current
      ).find(r => r.shard === nextShard);
      if (ownedOnTarget || mode !== 'live') {
        return;
      }

      void fetchWorldStartRoom(mapClientParams, {
        shard: nextShard,
        defaultShard: effectiveDefaultShard,
      }).then(res => {
        const latestOwnedRooms =
          useOverviewStore.getState().overview?.rooms ?? myRoomsRef.current;
        const target = resolveWorldStartRoomTarget({
          apiRooms: res?.room,
          defaultShard: effectiveDefaultShard,
          ownedRooms: latestOwnedRooms,
          preferredShard: nextShard,
        });

        if (target.source === 'fallback') {
          return;
        }

        const canApply = shouldApplyWorldStartRoom({
          isStaleRequest:
            getActiveShardSession() !== session ||
            reqSeq !== startRoomReqSeqRef.current ||
            accountSessionKeyRef.current !== reqSessionKey,
          hasPendingNavigation: Boolean(pendingNavigationRef.current),
          hasPendingFocusRoom: Boolean(pendingFocusRoomRef.current),
          hasUserInteracted: hasShardUserInteractedRef.current,
          currentShard: shardRef.current,
          expectedShard: nextShard,
        });
        if (!canApply) {
          return;
        }

        if (worldReadyRef.current) {
          seamlessRef.current?.focusRoom(target.roomName, 88, false);
        } else {
          setPendingFocusRoom({
            shard: nextShard,
            roomName: target.roomName,
            enterLive: false,
            selectOnFocus: false,
          });
        }
      });
    },
    [effectiveDefaultShard, fetchWorldStartRoom, mapClientParams, mode, setShard],
  );

  const handleOpenOwnerProfile = (owner: MapRoomUser) => {
    if (
      mode === 'unauthenticated' ||
      isNpcUserId(owner.id) ||
      isInvaderUser(owner.id, owner.username) ||
      isSourceKeeperUser(owner.id, owner.username)
    ) {
      return;
    }
    void openPlayerProfile(
      {serverUrl, token, username, userId, defaultShard: shard, mode},
      {username: owner.username, userId: owner.id},
    );
  };

  const handleOpenLiveInspectorOwnerProfile = useCallback(
    (owner: ObjectInspectOwner) => {
      if (owner.isNpc || mode === 'unauthenticated') return;
      void openPlayerProfile(
        {serverUrl, token, username, userId, defaultShard: shard, mode},
        {username: owner.username, userId: owner.userId},
      );
    },
    [mode, openPlayerProfile, serverUrl, shard, token, userId, username],
  );

  const handleMessagePlayer = (profile: PlayerProfileSummary) => {
    useMessagesStore.getState().rememberRespondent(profile);
    closePlayerProfile();
    router.push({
      pathname: '/messages/[respondentId]',
      params: {respondentId: profile.userId, username: profile.username},
    });
  };

  const handleForceRefresh = useCallback(() => {
    void Haptics.selectionAsync();
    if (lastWindowRef.current && lastWindowRef.current.rooms.length > 0) {
      scheduleViewportFetch(lastWindowRef.current, true);
    }
  }, [scheduleViewportFetch]);

  useEffect(() => {
    if (rateLimitUnlockEpoch === lastHandledUnlockEpochRef.current) return;
    lastHandledUnlockEpochRef.current = rateLimitUnlockEpoch;
    if (mode !== 'live') return;
    if (mapErrorIsRateLimited) {
      clearMapError();
    }
    if (!isFocused && !mapError && !liveError) return;

    if (lastWindowRef.current && lastWindowRef.current.rooms.length > 0) {
      scheduleViewportFetch(lastWindowRef.current, true);
    }
    if (focusedLiveRoom && liveError) {
      reconnectLiveRoom();
    }
  }, [
    clearMapError,
    focusedLiveRoom,
    isFocused,
    liveError,
    mapError,
    mapErrorIsRateLimited,
    mode,
    rateLimitUnlockEpoch,
    reconnectLiveRoom,
    scheduleViewportFetch,
  ]);

  useEffect(() => {
    if (
      !isOfficialRateLimitEligible ||
      !mapErrorIsRateLimited ||
      isRateLimitPillVisible ||
      !rateLimitLastBlocked
    ) {
      return;
    }
    if (rateLimitLastBlocked.resetAtMs > rateLimitNowMs) return;
    if (lastExpiredBlockedAtRef.current === rateLimitLastBlocked.atMs) return;
    lastExpiredBlockedAtRef.current = rateLimitLastBlocked.atMs;
    clearMapError();
    if (isFocused && lastWindowRef.current && lastWindowRef.current.rooms.length > 0) {
      scheduleViewportFetch(lastWindowRef.current, true);
    }
  }, [
    clearMapError,
    isFocused,
    isOfficialRateLimitEligible,
    isRateLimitPillVisible,
    mapErrorIsRateLimited,
    rateLimitLastBlocked,
    rateLimitNowMs,
    scheduleViewportFetch,
  ]);

  const handleEnterRoomHistory = (targetRoom: string) => {
    void Haptics.selectionAsync();
    selectRoom(null);
    releaseWorldLiveSessionBeforeRoute();
    router.push({
      pathname: '/room/[roomName]',
      params: {roomName: targetRoom, shard},
    });
  };

  const safeMode = useMemo(
    () => roomSafeMode(matchedLiveRoomState.objects, matchedLiveRoomState.gameTime, shardClock?.tickMs, locale),
    [matchedLiveRoomState.objects, matchedLiveRoomState.gameTime, shardClock?.tickMs, locale],
  );
  const setMaxDpr = useLiveRoomStore(s => s.setMaxDpr);
  const setMaxFps = useLiveRoomStore(s => s.setMaxFps);
  const topOffset = Math.max(insets.top, 12) + 8;
  const floatingTabBottomOffset = computeFloatingBottomOffset({
    platform: Platform.OS,
    bottomInset: insets.bottom,
    hasTabBar: true,
  });
  const bottomCardOffset = floatingTabBottomOffset;
  const liveInspectorBottomInset = floatingTabBottomOffset;
  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;
  const isLiveFocusMode = Boolean(focusedLiveRoom);
  const shouldHideRightRail = isLiveFocusMode
    ? Boolean(effectiveSelectedTile) || tools.mode !== 'view' || Boolean(tools.notice)
    : Boolean(selectedRoomName);
  const [rightRailVisible, setRightRailVisible] = useState(!shouldHideRightRail);
  const rightRailAnim = useRef(new Animated.Value(shouldHideRightRail ? 0 : 1)).current;

  useEffect(() => {
    if (shouldHideRightRail) {
      Animated.timing(rightRailAnim, {
        toValue: 0,
        duration: 150,
        useNativeDriver: true,
      }).start(({finished}) => {
        if (finished) setRightRailVisible(false);
      });
    } else {
      setRightRailVisible(true);
      Animated.timing(rightRailAnim, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }).start();
    }
  }, [rightRailAnim, shouldHideRightRail]);

  return (
    <View style={styles.root}>
      {/* Full-bleed unified dual-layer seamless world + WebGL live room viewport */}
      <SeamlessWorldWebView
        metricsTop={topOffset + 56}
        ref={seamlessRef}
        shard={shard}
        serverUrl={serverUrl}
        token={token}
        mode={mode}
        currentUserId={effectiveUserId}
        bounds={activeBounds}
        shardClock={shardClock}
        displayMode={displayMode}
        roomsByKey={roomsByKey}
        usersById={usersById}
        terrainsByKey={terrainsByKey}
        roomMap2ByKey={roomMap2ByKey}
        statsMaxByMode={statsMaxByMode}
        selectedRoomName={selectedRoomName}
        showPlayerUnits={worldPreferences.showPlayerUnits}
        unitsColorMode={worldPreferences.unitsColorMode}
        showMapVisuals={worldPreferences.showMapVisuals}
        showZones={worldPreferences.showZones}
        highlightMode={worldPreferences.highlightMode}
        mapVisual={mapVisualByShard[shard] ?? null}
        initialFocusRoom={initialFocusRoom}
        isDark={isDark}
        isScreenFocused={isFocused}
        focusedLiveRoom={focusedLiveRoom}
        liveStoreRoomName={liveStoreRoomName}
        liveStoreShard={liveStoreShard}
        liveTerrainEncoded={liveTerrainEncoded}
        liveRoomState={matchedLiveRoomState}
        liveSelectedTile={effectiveSelectedTile}
        liveLayers={liveLayers}
        onVisibleWindowChange={handleVisibleWindowChange}
        onUserCameraInteract={markUserInteracted}
        onSeamlessFocusChanged={handleSeamlessFocusChanged}
        onWorldRoomTap={handleWorldRoomTap}
        onWorldRoomDoubleTap={handleWorldRoomDoubleTap}
        onSelectTile={handleSelectLiveTile}
        onTileImageError={handleTileImageError}
        onTileProgressChange={handleTileProgressChange}
        onWorldReady={handleWorldReady}
        onEngineError={handleSeamlessEngineError}
      />

      {/* Adaptive Top Floating Liquid Glass HUD */}
      {isLiveFocusMode && focusedLiveRoom ? (
        <View style={[styles.topOverlay, {top: topOffset}]} pointerEvents="box-none">
          <View style={styles.topRow}>
            {/* Left: Back to World Map + Room Title / Tick (tap to switch My Rooms) */}
            <FloatingSurface style={styles.liveTitleCapsule}>
              <View style={styles.liveTitleInner}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('screens.world.backToWorldA11y')}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    seamlessRef.current?.exitLiveToWorld(108, true);
                  }}
                  style={({pressed}) => [
                    styles.liveBackBtn,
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
                    t('screens.world.switchMyRoomsA11y'),
                    safeMode?.active && t('components.roomDisplayOptions.safeModeA11y', {ticks: safeMode.remainingTicks}),
                    safeMode?.duration,
                  ].filter(Boolean).join(', ')}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setMyRoomsOpen(true);
                  }}
                  style={({pressed}) => [
                    styles.liveRoomMetaBtn,
                    {opacity: pressed ? 0.75 : 1},
                  ]}>
                  <View style={styles.liveRoomNameLine}>
                    <Text
                      style={[styles.liveRoomTitle, {color: palette.textPrimary}]}
                      numberOfLines={1}>
                      {focusedLiveRoom}
                    </Text>
                    {isRoomBookmarked(bookmarks, shard, focusedLiveRoom) ? (
                      <Star size={11} color="#F5B400" fill="#F5B400" />
                    ) : null}
                    <Text
                      style={[styles.liveShardLabel, {color: palette.textSecondary}]}
                      numberOfLines={1}>
                      · {shard}
                    </Text>
                  </View>
                  <View style={styles.liveTickLine}>
                    <View
                      style={[styles.liveStatusDot, {backgroundColor: liveStatusMeta.color}]}
                    />
                    <Text
                      style={[styles.liveTickText, {color: palette.textSecondary}]}
                      numberOfLines={1}>
                      {liveStatusMeta.label}
                      {matchedLiveRoomState.gameTime !== null
                        ? ` · #${formatNumber(matchedLiveRoomState.gameTime, 'full', locale)}`
                        : ''}
                    </Text>
                    <SafeModeBadge state={safeMode} />
                  </View>
                </Pressable>
              </View>
            </FloatingSurface>

            <FloatingSurface style={styles.liveActionsCapsule}>
              <RoomActions
                tools={tools}
                paused={livePaused}
                top={topOffset}
                pause={toggleLivePaused}
                history={() => handleEnterRoomHistory(focusedLiveRoom)}
                layers={() => setLiveLayerModalOpen(true)}
                bookmarked={isRoomBookmarked(bookmarks, shard, focusedLiveRoom)}
                onToggleBookmark={() => {
                  void Haptics.selectionAsync();
                  toggleBookmark(shard, focusedLiveRoom);
                }}
              />
            </FloatingSurface>
          </View>

          {/* Non-blocking live connecting / error / rate-limit status pill */}
          {liveError ? (
            <View style={styles.statusSubRow} pointerEvents="box-none">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.world.liveErrorRetryA11y')}
                onPress={() => {
                  void Haptics.selectionAsync();
                  reconnectLiveRoom();
                }}
                style={({pressed}) => [
                  styles.errorPill,
                  {backgroundColor: palette.danger, opacity: pressed ? 0.78 : 1},
                ]}>
                <Text style={styles.errorPillText} numberOfLines={1}>
                  {t('screens.world.liveErrorRetry', {error: liveError})}
                </Text>
              </Pressable>
              <RateLimitPill floating />
            </View>
          ) : (
            <RateLimitPill floating style={styles.liveRateLimitPill} />
          )}
        </View>
      ) : (
        <View style={[styles.topOverlay, {top: topOffset}]} pointerEvents="box-none">
          <View style={styles.topRow}>
            {/* Left: Shard selector capsule */}
            <FloatingSurface style={styles.shardCapsule}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.world.switchShardA11y', {shard})}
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
                    cancelSearch();
                    setSearchInput(text);
                  }}
                  placeholder={t('screens.world.searchPlaceholder')}
                  placeholderTextColor={palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                  onSubmitEditing={handleSearchSubmit}
                  style={[styles.searchInput, {color: palette.textPrimary}]}
                />
                {searching ? <ActivityIndicator size="small" color={palette.accent} /> : null}
                {searchInput.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('screens.world.clearSearchA11y')}
                    onPress={() => {
                      setSearchInput('');
                      cancelSearch();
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

            {/* Right: Leaderboard quick entry */}
            <FloatingSurface style={styles.iconCapsule}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.world.openLeaderboardA11y')}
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

          {/* Sub-row: Active display mode pill + loading/error status */}
          <View style={styles.statusSubRow} pointerEvents="box-none">
            <FloatingSurface style={styles.modePillSurface}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.world.switchDisplayModeA11y')}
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
                    {backgroundColor: activeModeMeta.accentColor ?? palette.accent},
                  ]}
                />
                <Text style={[styles.modePillText, {color: palette.textPrimary}]}>
                  {activeModeMeta.label}
                  {parseHeatMode(displayMode) && selectedRoomStat?.loadedModes[displayMode]
                    ? ' · ' + formatNumber(selectedRoomStat.metrics[displayMode] ?? 0, 'compact', locale, compactNumberStylePreference)
                    : ''}
                </Text>
                {loadingStats ? (
                  <ActivityIndicator
                    size="small"
                    color={palette.accent}
                    style={styles.miniSpinner}
                  />
                ) : null}
              </Pressable>
            </FloatingSurface>

            <FloatingSurface style={styles.modePillSurface}>
              <Pressable accessibilityRole="button" onPress={handleRandomRoom} style={styles.modePillBtn} hitSlop={5}>
                <Text style={[styles.modePillText, {color: palette.accent}]}>{t('world.randomRoom')}</Text>
              </Pressable>
            </FloatingSurface>

            {tileProgressVisible && tileProgress.phase !== 'ready' ? (
              <FloatingSurface style={styles.modePillSurface}>
                <View style={styles.progressPillInner} accessibilityLiveRegion="polite">
                  {tileProgress.phase === 'fallback_retrying' ? (
                    <View style={[styles.modeDot, {backgroundColor: palette.warning}]} />
                  ) : (
                    <ActivityIndicator
                      size="small"
                      color={tileProgress.phase === 'retrying' ? palette.warning : palette.accent}
                      style={styles.miniSpinner}
                    />
                  )}
                  <Text
                    numberOfLines={1}
                    style={[styles.progressPillText, {color: palette.textSecondary}]}>
                    {tileProgress.phase === 'fallback_retrying'
                      ? t('screens.world.tileFallbackRetrying', {count: tileProgress.failed})
                      : tileProgress.phase === 'retrying'
                        ? t('screens.world.tileRetryingProgress', {
                            ready: tileProgress.tileReady,
                            total: tileProgress.total,
                          })
                        : t('screens.world.tileLoadingProgress', {
                            ready: tileProgress.tileReady,
                            total: tileProgress.total,
                          })}
                  </Text>
                </View>
              </FloatingSurface>
            ) : null}

            {displayMode === 'terminal0' ? (
              <FloatingSurface style={styles.modePillSurface}>
                <View style={styles.terminalLegendPill}>
                  <View style={styles.terminalLegendItem}>
                    <View style={[styles.legendDot, {backgroundColor: TERMINAL_MAIN_NETWORK_COLOR}]} />
                    <Text style={[styles.terminalLegendText, {color: palette.textSecondary}]}>
                      {t('world.terminalLegend.main')}
                    </Text>
                  </View>
                  <View style={styles.terminalLegendItem}>
                    <View style={styles.legendDotPair}>
                      <View style={[styles.legendDot, {backgroundColor: TERMINAL_ISLAND_PALETTE[0]}]} />
                      <View style={[styles.legendDot, {backgroundColor: TERMINAL_ISLAND_PALETTE[1]}]} />
                    </View>
                    <Text style={[styles.terminalLegendText, {color: palette.textSecondary}]}>
                      {t('world.terminalLegend.island')}
                    </Text>
                  </View>
                  <View style={styles.terminalLegendItem}>
                    <View style={[styles.legendDot, {backgroundColor: TERMINAL_ISOLATED_NODE_COLOR}]} />
                    <Text style={[styles.terminalLegendText, {color: palette.textSecondary}]}>
                      {t('world.terminalLegend.isolated')}
                    </Text>
                  </View>
                  <Text style={[styles.terminalLegendScope, {color: palette.textMuted}]}>
                    · {t('world.terminalLegend.loadedScope')}
                  </Text>
                </View>
              </FloatingSurface>
            ) : null}

            {searchError ? (
              <View style={[styles.errorPill, {backgroundColor: palette.danger}]}>
                <Text style={styles.errorPillText}>{searchError}</Text>
              </View>
            ) : showMapErrorRetryPill ? (
              <Pressable
                accessibilityRole="button"
                onPress={handleForceRefresh}
                style={[styles.errorPill, {backgroundColor: palette.warning}]}>
                <Text style={styles.errorPillText} numberOfLines={1}>
                  {mapErrorIsRateLimited
                    ? t('screens.world.mapLoadLimited')
                    : t('screens.world.mapLoadFailed')}
                </Text>
              </Pressable>
            ) : mapNotice ? (
              <Pressable
                accessibilityRole="button"
                onPress={clearMapNotice}
                style={[styles.errorPill, {backgroundColor: palette.warning}]}>
                <Text style={styles.errorPillText} numberOfLines={2}>
                  {mapNotice}
                </Text>
              </Pressable>
            ) : null}

            <RateLimitPill floating />
          </View>
        </View>
      )}

      {/* Unified Bottom-Right Floating Controls (zero vertical jump across world <-> live room) */}
      {rightRailVisible ? (
        <Animated.View
          pointerEvents={shouldHideRightRail ? 'none' : 'box-none'}
          accessibilityElementsHidden={shouldHideRightRail}
          importantForAccessibility={shouldHideRightRail ? 'no-hide-descendants' : 'auto'}
          style={[
            styles.rightRail,
            {
              bottom: floatingTabBottomOffset + 12,
              opacity: rightRailAnim,
              transform: [
                {
                  translateY: rightRailAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [12, 0],
                  }),
                },
              ],
            },
          ]}>
          {!isLiveFocusMode ? (
            <FloatingSurface style={styles.controlGroup}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.world.mapLayersA11y')}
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
                accessibilityLabel={t('screens.world.jumpMyRoomsA11y')}
                onPress={() => {
                  void Haptics.selectionAsync();
                  if (myRooms.length === 1 && bookmarks.length === 0) {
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
          ) : null}

          <FloatingSurface style={styles.controlGroup}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                isLiveFocusMode
                  ? t('screens.world.zoomInRoomA11y')
                  : t('screens.world.zoomInMapA11y')
              }
              onPress={() => {
                void Haptics.selectionAsync();
                if (!isLiveFocusMode) markUserInteracted();
                seamlessRef.current?.zoomBy(isLiveFocusMode ? 1.4 : 1.38, true);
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
              accessibilityLabel={
                isLiveFocusMode
                  ? t('screens.world.zoomOutRoomA11y')
                  : t('screens.world.zoomOutMapA11y')
              }
              onPress={() => {
                void Haptics.selectionAsync();
                if (!isLiveFocusMode) markUserInteracted();
                seamlessRef.current?.zoomBy(isLiveFocusMode ? 0.7 : 0.72, true);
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

            {isLiveFocusMode && focusedLiveRoom ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.world.fitRoomA11y')}
                onPress={() => {
                  void Haptics.selectionAsync();
                  seamlessRef.current?.fitLiveRoom(focusedLiveRoom, true);
                }}
                style={({pressed}) => [styles.railBtn, {opacity: pressed ? 0.65 : 1}]}>
                <AppIcon
                  sf="viewfinder"
                  size={16}
                  weight="semibold"
                  color={palette.accent}
                  fallback={<Maximize2 size={16} color={palette.accent} />}
                />
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.world.refreshViewportA11y')}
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
            )}
          </FloatingSurface>
        </Animated.View>
      ) : null}

      {isLiveFocusMode && (
        <RoomToolDock tools={tools} bottom={liveInspectorBottomInset} top={topOffset}
          inspecting={!!effectiveSelectedTile}/>
      )}

      {/* Adaptive Bottom Overlay: Live Inspector Sheet vs World Room Card / Gesture Hint */}
      {isLiveFocusMode ? (
        <LiveRoomInspectorSheet
          selectedTile={effectiveSelectedTile}
          tileObjects={liveTileObjects}
          rawTileObjects={rawLiveTileObjects}
          activeObject={activeLiveObject}
          actions={activeLiveObject && (
            <InspectorActions tools={tools} object={activeLiveObject}
              key={JSON.stringify([activeLiveObject._id, activeLiveObject.color, activeLiveObject.secondaryColor])}/>
          )}
          terrainChar={selectedTerrainChar}
          users={matchedLiveRoomState.users}
          gameTime={matchedLiveRoomState.gameTime}
          shardClock={shardClock}
          currentUserId={effectiveUserId}
          summary={normalizedLiveRoom.summary}
          serverUrl={serverUrl}
          token={token}
          mode={mode}
          shard={shard}
          bottomInset={liveInspectorBottomInset}
          onSelectObjectId={selectLiveObjectId}
          onOpenPlayerProfile={handleOpenLiveInspectorOwnerProfile}
          onClose={() => selectLiveTile(null, null)}
        />
      ) : (
        <View
          style={[styles.bottomOverlay, {bottom: bottomCardOffset}]}
          pointerEvents="box-none">
          {selectedRoomName ? (
            <WorldMapRoomCard
              roomName={selectedRoomName}
              shard={shard}
              stat={selectedRoomStat}
              shardClock={shardClock}
              owner={selectedRoomOwner}
              signer={selectedRoomSigner}
              displayMode={displayMode}
              currentUserId={effectiveUserId}
              serverUrl={serverUrl}
              token={token}
              mode={mode}
              onCenterRoom={() => {
                seamlessRef.current?.focusRoom(selectedRoomName, 112, true);
              }}
              onEnterLiveRoom={() => {
                void Haptics.selectionAsync();
                seamlessRef.current?.fitLiveRoom(selectedRoomName, true);
              }}
              onEnterRoomHistory={() => handleEnterRoomHistory(selectedRoomName)}
              onOpenPlayerProfile={handleOpenOwnerProfile}
              onClose={() => selectRoom(null)}
              bookmarked={isRoomBookmarked(bookmarks, shard, selectedRoomName)}
              onToggleBookmark={() => {
                toggleBookmark(shard, selectedRoomName);
              }}
            />
          ) : (
            <View style={styles.hintWrap} pointerEvents="none">
              <FloatingSurface style={styles.hintPill}>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.82}
                  style={[styles.hintText, {color: palette.textSecondary}]}>
                  {t('screens.world.gestureHint')}
                </Text>
              </FloatingSurface>
            </View>
          )}
        </View>
      )}

      {/* Shard Picker Sheet */}
      <Modal
        visible={shardPickerOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShardPickerOpen(false)}>
        <SafeAreaView
          style={[styles.modalContainer, {backgroundColor: sheetBg}]}
          edges={['top', 'bottom']}>
          <View style={styles.grabberRow}>
            <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
          </View>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, {color: palette.textPrimary}]}>
              {t('screens.world.selectShardTitle')}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.world.closeShardPickerA11y')}
              onPress={() => setShardPickerOpen(false)}
              hitSlop={8}
              style={({pressed}) => [
                styles.modalCloseBtn,
                {
                  backgroundColor: isDark ? palette.bgTertiary : palette.bgMuted,
                  opacity: pressed ? 0.72 : 1,
                },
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
                  onPress={() => handleSelectShard(sh)}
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
                      {ownedCount > 0
                        ? t('screens.world.ownedRoomsCount', {count: ownedCount})
                        : t('screens.world.exploreWorld')}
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

      {/* World Map Display Mode Sheet */}
      <WorldMapLayerSheet
        visible={layerSheetOpen}
        overview={lastWindowRef.current?.lod === 'overview'}
        displayMode={displayMode}
        onSelectMode={setDisplayMode}
        preferences={worldPreferences}
        onSetPreference={setWorldPreference}
        onTogglePreference={toggleWorldPreference}
        showDecorations={liveLayers.showDecorations}
        onToggleDecorations={() => toggleLiveLayer('showDecorations')}
        onClose={() => setLayerSheetOpen(false)}
      />

      {/* Official Live Room Display Options Sheet */}
      <RoomDisplayOptionsSheet
        visible={liveLayerModalOpen}
        layers={liveLayers}
        onToggleLayer={toggleLiveLayer}
        onSetMaxDpr={setMaxDpr}
        onSetMaxFps={setMaxFps}
        onSetLighting={setLiveLighting}
        onSetSwampTexture={setLiveSwampTexture}
        onResetDefaults={resetLiveLayers}
        onClose={() => setLiveLayerModalOpen(false)}
      />

      {/* My Rooms & Bookmarks Quick Jump Sheet */}
      <WorldMapMyRoomsModal
        visible={myRoomsOpen}
        rooms={myRooms}
        bookmarks={bookmarks}
        currentShard={shard}
        onSelectRoom={handleJumpToOwnedRoom}
        onPinBookmark={pinBookmarkToTop}
        onEditBookmarkNote={updateBookmarkNote}
        onRemoveBookmark={removeBookmark}
        onClose={() => setMyRoomsOpen(false)}
      />

      {/* Official Player Profile Sheet (gated via usePathname) */}
      <PlayerProfileSheet
        visible={isFocused && playerProfileOpen}
        profile={playerProfile}
        loading={playerProfileLoading}
        error={playerProfileError}
        serverUrl={serverUrl}
        token={token}
        currentUserId={effectiveUserId}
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
  liveTitleCapsule: {
    flex: 1,
    borderRadius: RADIUS.pill,
  },
  liveTitleInner: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 4,
    paddingRight: 12,
    gap: 2,
  },
  liveBackBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveRoomMetaBtn: {
    flex: 1,
    justifyContent: 'center',
    gap: 1,
  },
  liveRoomNameLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  liveRoomTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  liveShardLabel: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  liveTickLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  liveStatusDot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 3.25,
  },
  liveTickText: {
    flexShrink: 1,
    fontSize: 11,
    fontWeight: '600',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  liveActionsCapsule: {
    borderRadius: RADIUS.pill,
  },
  vDivider: {
    width: StyleSheet.hairlineWidth,
    height: 20,
  },
  statusSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  liveRateLimitPill: {
    alignSelf: 'flex-start',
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
  progressPillInner: {
    height: 30,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  progressPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  terminalLegendPill: {
    minHeight: 30,
    paddingHorizontal: 10,
    paddingVertical: 5,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  terminalLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  legendDotPair: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  terminalLegendText: {
    fontSize: 11,
    fontWeight: '600',
  },
  terminalLegendScope: {
    fontSize: 11,
    fontWeight: '500',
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
    alignItems: 'flex-end',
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
    paddingRight: 56,
  },
  hintPill: {
    maxWidth: '100%',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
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
    width: 34,
    height: 34,
    borderRadius: 17,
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
  liveLayerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    gap: SPACING.md,
  },
  liveLayerInfo: {
    flex: 1,
    gap: 3,
  },
  liveLayerLabel: {
    fontSize: 15,
    fontWeight: '700',
  },
  liveLayerDesc: {
    fontSize: 12,
    lineHeight: 17,
  },
});
