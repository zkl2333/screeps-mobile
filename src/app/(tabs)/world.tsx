import {GlassView, isLiquidGlassAvailable} from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import {usePathname, useRouter} from 'expo-router';
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronLeft,
  History,
  Home,
  Layers,
  Maximize2,
  Minus,
  Pause,
  Play,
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

import {isInvaderUser, isNpcUserId, isSourceKeeperUser} from '@core/badge';
import {formatNumber} from '@core/format';
import {computeFloatingBottomOffset} from '@core/layout';
import type {PlayerProfileSummary} from '@core/leaderboard';
import type {ObjectInspectOwner} from '@core/live-room-inspector';
import {
  createEmptyLiveRoomState,
  getObjectsAtTile,
  mergeSpawningCreepsIntoSpawnsForInspect,
  normalizeRoomObjects,
  selectActiveRoomFrameData,
} from '@core/live-room-state';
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
import {getDisplayModeMeta, type MapRoomUser} from '@core/world-map';
import {planSeamlessNavigationDispatch} from '@core/world-navigation';
import {
  isShardCompatibleWithServer,
  resolveSessionInitialShard,
  resolveWorldMapAvailableShards,
  resolveWorldStartRoomTarget,
  shouldApplyWorldStartRoom,
} from '@core/world-start-room';
import {AppIcon} from '@/components/AppIcon';
import {LiveRoomInspectorSheet} from '@/components/LiveRoomInspectorSheet';
import {PlayerProfileSheet} from '@/components/PlayerProfileSheet';
import {RateLimitPill} from '@/components/RateLimitPill';
import {RoomDetailModal} from '@/components/RoomDetailModal';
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
import {useAuthStore} from '@/stores/useAuthStore';
import {useLeaderboardStore} from '@/stores/useLeaderboardStore';
import {
  useLiveRoomStore,
  type LiveRoomTileCoord,
} from '@/stores/useLiveRoomStore';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {useRateLimitStore} from '@/stores/useRateLimitStore';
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
  const {t, locale} = useAppTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const pathname = usePathname();
  const isFocused = pathname === '/world';
  const isFocusedRef = useRef(isFocused);
  isFocusedRef.current = isFocused;

  const mode = useAuthStore(s => s.mode);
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
  const selectedDetailRoom = useOverviewStore(s => s.selectedRoom);
  const lookupRoom = useOverviewStore(s => s.lookupRoom);
  const roomDetailLoading = useOverviewStore(s => s.roomDetailLoading);
  const roomDetailError = useOverviewStore(s => s.roomDetailError);
  const closeRoomDetail = useOverviewStore(s => s.closeRoomDetail);
  const refreshRoomDetail = useOverviewStore(s => s.refreshRoomDetail);
  const lookupAndOpenRoom = useOverviewStore(s => s.lookupAndOpenRoom);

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
  const setShard = useWorldMapStore(s => s.setShard);
  const setDisplayMode = useWorldMapStore(s => s.setDisplayMode);
  const toggleWorldPreference = useWorldMapStore(s => s.togglePreference);
  const selectRoom = useWorldMapStore(s => s.selectRoom);
  const clearPendingNavigation = useWorldMapStore(s => s.clearPendingNavigation);
  const ensureWorldSize = useWorldMapStore(s => s.ensureWorldSize);
  const fetchWorldStartRoom = useWorldMapStore(s => s.fetchWorldStartRoom);
  const fetchViewportStats = useWorldMapStore(s => s.fetchViewportStats);
  const ensureFallbackTerrains = useWorldMapStore(s => s.ensureFallbackTerrains);
  const syncRoomMap2Subscriptions = useWorldMapStore(s => s.syncRoomMap2Subscriptions);
  const syncMapVisualSubscription = useWorldMapStore(s => s.syncMapVisualSubscription);

  const liveStoreRoomName = useLiveRoomStore(s => s.roomName);
  const liveStoreShard = useLiveRoomStore(s => s.shard);
  const liveStatus = useLiveRoomStore(s => s.status);
  const livePaused = useLiveRoomStore(s => s.paused);
  const liveLoading = useLiveRoomStore(s => s.loading);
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
  const rateLimitUnlockEpoch = useRateLimitStore(s => s.unlockEpoch);
  const lastHandledUnlockEpochRef = useRef(rateLimitUnlockEpoch);

  const seamlessRef = useRef<SeamlessWorldWebViewHandle | null>(null);
  const lastWindowRef = useRef<VisibleRoomWindow | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevShardRef = useRef(shard);
  const prevServerUrlRef = useRef(serverUrl);
  const shardRef = useRef(shard);
  shardRef.current = shard;
  const worldOpenedLiveRoomKeyRef = useRef<string | null>(null);

  const accountSessionKey =
    mode === 'unauthenticated'
      ? 'unauthenticated'
      : `${mode}|${serverUrl}|${userId ?? ''}|${effectiveDefaultShard}`;
  const accountSessionKeyRef = useRef(accountSessionKey);
  accountSessionKeyRef.current = accountSessionKey;
  const lastSyncedSessionKeyRef = useRef<string | null>(null);
  const startRoomReqSeqRef = useRef(0);
  const hasBootUserInteractedRef = useRef(false);
  const hasShardUserInteractedRef = useRef(false);

  const [worldReady, setWorldReady] = useState(false);
  const worldReadyRef = useRef(false);
  worldReadyRef.current = worldReady;
  const [focusedLiveRoom, setFocusedLiveRoom] = useState<string | null>(null);
  const focusedLiveRoomRef = useRef<string | null>(null);
  focusedLiveRoomRef.current = focusedLiveRoom;

  const [resolvedStartShard, setResolvedStartShard] = useState<string | null>(null);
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
        resolvedStartShard,
      }),
    [effectiveDefaultShard, overview?.shards, resolvedStartShard, serverPreset, serverUrl],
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
      setResolvedStartShard(null);
      setFocusedLiveRoom(null);
      setPendingFocusRoom(null);
      setShardPickerOpen(false);
      setMyRoomsOpen(false);
      return;
    }

    if (lastSyncedSessionKeyRef.current !== accountSessionKey) {
      lastSyncedSessionKeyRef.current = accountSessionKey;
      hasBootUserInteractedRef.current = false;
      hasShardUserInteractedRef.current = false;
      lastWindowRef.current = null;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      focusedLiveRoomRef.current = null;
      pendingFocusRoomRef.current = null;
      setResolvedStartShard(null);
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

      const fallbackInitialShard = resolveSessionInitialShard({
        availableShards,
        serverPreset,
        serverUrl,
        defaultShard: effectiveDefaultShard,
      });
      if (fallbackInitialShard && fallbackInitialShard !== shardRef.current) {
        setShard(fallbackInitialShard);
      }

      void fetchWorldStartRoom(mapClientParams, {defaultShard: effectiveDefaultShard}).then(res => {
        const latestOwnedRooms =
          useOverviewStore.getState().overview?.rooms ?? myRoomsRef.current;
        const target = resolveWorldStartRoomTarget({
          apiRooms: res?.room,
          defaultShard: effectiveDefaultShard,
          ownedRooms: latestOwnedRooms,
        });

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

        const effectiveTarget = isShardCompatibleWithServer(target.shard, {
          serverPreset,
          serverUrl,
          defaultShard: effectiveDefaultShard,
          availableShards,
        })
          ? target
          : {shard: fallbackInitialShard, roomName: 'W0N0', source: 'fallback' as const};

        if (effectiveTarget.source === 'api' || effectiveTarget.source === 'owned') {
          setResolvedStartShard(effectiveTarget.shard);
        }

        if (effectiveTarget.shard !== shardRef.current) {
          const nextFocus = {
            shard: effectiveTarget.shard,
            roomName: effectiveTarget.roomName,
            enterLive: false,
            selectOnFocus: false,
          };
          pendingFocusRoomRef.current = nextFocus;
          setPendingFocusRoom(nextFocus);
          focusedLiveRoomRef.current = null;
          setFocusedLiveRoom(null);
          setShard(effectiveTarget.shard);
          return;
        }

        if (worldReadyRef.current) {
          seamlessRef.current?.focusRoom(effectiveTarget.roomName, 88, false);
        } else {
          const nextFocus = {
            shard: effectiveTarget.shard,
            roomName: effectiveTarget.roomName,
            enterLive: false,
            selectOnFocus: false,
          };
          pendingFocusRoomRef.current = nextFocus;
          setPendingFocusRoom(nextFocus);
        }
      });
      return;
    }

    const hasCompatiblePendingNav = Boolean(
      pendingNavigation &&
        isShardCompatibleWithServer(pendingNavigation.shard, {
          serverPreset,
          serverUrl,
          defaultShard: effectiveDefaultShard,
          availableShards,
        }),
    );
    const hasCompatiblePendingFocus = Boolean(
      pendingFocusRoom &&
        isShardCompatibleWithServer(pendingFocusRoom.shard, {
          serverPreset,
          serverUrl,
          defaultShard: effectiveDefaultShard,
          availableShards,
        }),
    );

    if (
      !hasCompatiblePendingNav &&
      !hasCompatiblePendingFocus &&
      availableShards.length > 0 &&
      !availableShards.includes(shard)
    ) {
      setShard(availableShards[0]);
    }
  }, [
    accountSessionKey,
    availableShards,
    clearPendingNavigation,
    effectiveDefaultShard,
    fetchWorldStartRoom,
    mapClientParams,
    mode,
    pendingFocusRoom,
    pendingNavigation,
    serverPreset,
    serverUrl,
    setShard,
    shard,
  ]);

  // Fetch world size for active shard
  useEffect(() => {
    if (mode === 'unauthenticated') return;
    void ensureWorldSize(mapClientParams, shard);
  }, [ensureWorldSize, mapClientParams, mode, shard]);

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
    closeRoomDetail();
    closePlayerProfile();

    if (plan.kind === 'switch_shard') {
      setPendingFocusRoom({
        shard: plan.targetShard,
        roomName: plan.roomName,
        enterLive: plan.enterLive,
      });
      setFocusedLiveRoom(null);
      setShard(plan.targetShard);
      if (!plan.enterLive) {
        selectRoom(plan.roomName);
      }
      return;
    }

    if (plan.kind === 'queue_until_ready') {
      setPendingFocusRoom({
        shard: plan.targetShard,
        roomName: plan.roomName,
        enterLive: plan.enterLive,
      });
      if (!plan.enterLive) {
        selectRoom(plan.roomName);
      }
      return;
    }

    setPendingFocusRoom(null);
    if (plan.kind === 'fit_live_now') {
      selectRoom(null);
      seamlessRef.current?.fitLiveRoom(plan.roomName, true);
    } else {
      selectRoom(plan.roomName);
      seamlessRef.current?.focusRoom(plan.roomName, 108, true);
    }
  }, [
    clearPendingNavigation,
    closePlayerProfile,
    closeRoomDetail,
    isFocused,
    markUserInteracted,
    pendingNavigation,
    selectRoom,
    setShard,
    shard,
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

    if (shardChanged || serverChanged) {
      seamlessRef.current?.focusRoom(initialFocusRoom, 88, false);
    }
  }, [initialFocusRoom, pendingFocusRoom, selectRoom, serverUrl, shard, worldReady]);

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

      worldOpenedLiveRoomKeyRef.current = key;
      useLiveRoomStore.getState().openRoom(
        {serverUrl, token, mode, userId},
        decision.roomName,
        decision.shard,
        seedTerrain,
      );
      return;
    }

    if (worldOpenedLiveRoomKeyRef.current !== null) {
      const store = useLiveRoomStore.getState();
      const activeStoreKey = store.roomName ? mapRoomKey(store.shard, store.roomName) : null;
      if (isFocused || activeStoreKey === worldOpenedLiveRoomKeyRef.current) {
        store.closeRoom();
      }
      worldOpenedLiveRoomKeyRef.current = null;
    }
  }, [focusedLiveRoom, isFocused, mode, serverUrl, shard, token, userId]);

  // Clean up live room session if WorldScreen itself unmounts
  useEffect(() => {
    return () => {
      if (worldOpenedLiveRoomKeyRef.current !== null) {
        const store = useLiveRoomStore.getState();
        const activeStoreKey = store.roomName ? mapRoomKey(store.shard, store.roomName) : null;
        if (activeStoreKey === worldOpenedLiveRoomKeyRef.current) {
          store.closeRoom();
        }
        worldOpenedLiveRoomKeyRef.current = null;
      }
    };
  }, []);

  const releaseWorldLiveSessionBeforeRoute = useCallback(() => {
    if (worldOpenedLiveRoomKeyRef.current !== null) {
      useLiveRoomStore.getState().closeRoom();
      worldOpenedLiveRoomKeyRef.current = null;
    }
  }, []);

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
      syncRoomMap2Subscriptions(mapClientParams, shard, win.rooms, shouldStreamMap2);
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
      shouldStreamMap2,
    );
    return () => {
      syncRoomMap2Subscriptions(mapClientParams, shard, [], false);
    };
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
    roomState: matchedLiveRoomState,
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
    ],
  );

  const liveStatusMeta = useMemo(() => {
    if (livePaused) {
      return {label: t('screens.world.statusPaused'), color: palette.warning};
    }
    if (liveStatus === 'demo') {
      return {label: 'DEMO', color: palette.success};
    }
    if (liveStatus === 'live') {
      return {label: 'LIVE', color: palette.success};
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

  const activeModeMeta = useMemo(
    () => getDisplayModeMeta(displayMode, locale),
    [displayMode, locale],
  );

  const handleSearchSubmit = () => {
    const normalized = searchInput.trim().toUpperCase();
    if (!normalized) {
      Keyboard.dismiss();
      return;
    }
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
    selectRoom(normalized);
    seamlessRef.current?.focusRoom(normalized, 104, true);
    void fetchViewportStats(mapClientParams, [normalized], {shard, displayMode});
  };

  const handleJumpToOwnedRoom = (roomName: string, targetShard: string) => {
    startRoomReqSeqRef.current += 1;
    markUserInteracted();
    const enterLive = Boolean(focusedLiveRoom);
    if (targetShard !== shard) {
      setPendingFocusRoom({shard: targetShard, roomName, enterLive});
      setFocusedLiveRoom(null);
      setShard(targetShard);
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

      if (!nextShard || nextShard === shardRef.current) {
        return;
      }

      const reqSeq = ++startRoomReqSeqRef.current;
      const reqSessionKey = accountSessionKeyRef.current;
      hasShardUserInteractedRef.current = false;

      setPendingFocusRoom(null);
      setFocusedLiveRoom(null);
      setShard(nextShard);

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

  const handleOpenRoomStatsDetail = async (targetRoom: string | null) => {
    if (!targetRoom || mode === 'unauthenticated') return;
    void Haptics.selectionAsync();
    await lookupAndOpenRoom(
      {serverUrl, token: token ?? '', userId, mode},
      targetRoom,
      shard,
    );
  };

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
    if (!isFocused && !mapError && !liveError) return;

    if (lastWindowRef.current && lastWindowRef.current.rooms.length > 0) {
      scheduleViewportFetch(lastWindowRef.current, true);
    }
    if (focusedLiveRoom && liveError) {
      reconnectLiveRoom();
    }
  }, [
    focusedLiveRoom,
    isFocused,
    liveError,
    mapError,
    mode,
    rateLimitUnlockEpoch,
    reconnectLiveRoom,
    scheduleViewportFetch,
  ]);

  const handleEnterRoomHistory = (targetRoom: string) => {
    void Haptics.selectionAsync();
    releaseWorldLiveSessionBeforeRoute();
    router.push({
      pathname: '/room/[roomName]',
      params: {roomName: targetRoom, shard, mode: 'history'},
    });
  };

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

  return (
    <View style={styles.root}>
      {/* Full-bleed unified dual-layer seamless world + WebGL live room viewport */}
      <SeamlessWorldWebView
        ref={seamlessRef}
        shard={shard}
        serverUrl={serverUrl}
        token={token}
        mode={mode}
        currentUserId={effectiveUserId}
        bounds={activeBounds}
        displayMode={displayMode}
        roomsByKey={roomsByKey}
        usersById={usersById}
        terrainsByKey={terrainsByKey}
        roomMap2ByKey={roomMap2ByKey}
        statsMaxByMode={statsMaxByMode}
        selectedRoomName={selectedRoomName}
        showPlayerUnits={worldPreferences.showPlayerUnits}
        showMapVisuals={worldPreferences.showMapVisuals}
        highlightClaimableRooms={worldPreferences.highlightClaimableRooms}
        mapVisual={mapVisualByShard[shard] ?? null}
        initialFocusRoom={initialFocusRoom}
        isDark={isDark}
        isScreenFocused={isFocused}
        focusedLiveRoom={focusedLiveRoom}
        liveStoreRoomName={liveStoreRoomName}
        liveStoreShard={liveStoreShard}
        liveTerrainEncoded={liveTerrainEncoded}
        liveRoomState={liveRoomState}
        liveGameTime={liveRoomState.gameTime}
        liveSelectedTile={effectiveSelectedTile}
        liveLayers={liveLayers}
        onVisibleWindowChange={handleVisibleWindowChange}
        onUserCameraInteract={markUserInteracted}
        onSeamlessFocusChanged={handleSeamlessFocusChanged}
        onWorldRoomTap={handleWorldRoomTap}
        onWorldRoomDoubleTap={handleWorldRoomDoubleTap}
        onSelectTile={handleSelectLiveTile}
        onTileImageError={handleTileImageError}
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
                  accessibilityLabel={t('screens.world.switchMyRoomsA11y')}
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
                  </View>
                </Pressable>
              </View>
            </FloatingSurface>

            {/* Right: Pause/Resume, Live Layers, History Replay, Room Stats */}
            <FloatingSurface style={styles.liveActionsCapsule}>
              <View style={styles.liveActionsInner}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    livePaused ? t('screens.world.resumeLiveA11y') : t('screens.world.pauseLiveA11y')
                  }
                  onPress={() => {
                    void Haptics.selectionAsync();
                    toggleLivePaused();
                  }}
                  style={({pressed}) => [styles.liveTopIconBtn, {opacity: pressed ? 0.65 : 1}]}>
                  <AppIcon
                    sf={livePaused ? 'play.fill' : 'pause.fill'}
                    size={15}
                    color={livePaused ? palette.warning : palette.textPrimary}
                    fallback={
                      livePaused ? (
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
                  accessibilityLabel={t('screens.world.displayOptionsA11y')}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setLiveLayerModalOpen(true);
                  }}
                  style={({pressed}) => [styles.liveTopIconBtn, {opacity: pressed ? 0.65 : 1}]}>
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
                  accessibilityLabel={t('screens.world.openHistoryA11y')}
                  onPress={() => handleEnterRoomHistory(focusedLiveRoom)}
                  style={({pressed}) => [styles.liveTopIconBtn, {opacity: pressed ? 0.65 : 1}]}>
                  <AppIcon
                    sf="clock.arrow.circlepath"
                    size={16}
                    color={palette.textPrimary}
                    fallback={<History size={16} color={palette.textPrimary} />}
                  />
                </Pressable>

                <View style={[styles.vDivider, {backgroundColor: palette.separator}]} />

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('screens.world.openRoomStatsA11y')}
                  onPress={() => void handleOpenRoomStatsDetail(focusedLiveRoom)}
                  style={({pressed}) => [styles.liveTopIconBtn, {opacity: pressed ? 0.65 : 1}]}>
                  <AppIcon
                    sf="chart.bar.fill"
                    size={15}
                    color={palette.textPrimary}
                    fallback={<BarChart3 size={16} color={palette.textPrimary} />}
                  />
                </Pressable>
              </View>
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
          ) : liveLoading ? (
            <View style={styles.statusSubRow} pointerEvents="box-none">
              <FloatingSurface style={styles.modePillSurface}>
                <View style={styles.modePillBtn}>
                  <ActivityIndicator size="small" color={palette.accent} style={styles.miniSpinner} />
                  <Text style={[styles.modePillText, {color: palette.textSecondary}]}>
                    {t('screens.world.syncingLiveRoom', {roomName: focusedLiveRoom})}
                  </Text>
                </View>
              </FloatingSurface>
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
                    setSearchInput(text.toUpperCase());
                    if (searchError) setSearchError(null);
                  }}
                  placeholder={t('screens.world.searchPlaceholder')}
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
                    accessibilityLabel={t('screens.world.clearSearchA11y')}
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

          {/* Sub-row: Active display mode legend pill + loading/error status */}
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
                    {backgroundColor: activeModeMeta.legend[0]?.color ?? palette.accent},
                  ]}
                />
                <Text style={[styles.modePillText, {color: palette.textPrimary}]}>
                  {activeModeMeta.label}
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
                  {t('screens.world.mapLoadLimited')}
                </Text>
              </Pressable>
            ) : null}

            <RateLimitPill floating />
          </View>
        </View>
      )}

      {/* Adaptive Right Floating Vertical Controls */}
      {isLiveFocusMode && focusedLiveRoom ? (
        <View style={[styles.rightRail, {top: topOffset + 76}]} pointerEvents="box-none">
          <FloatingSurface style={styles.controlGroup}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.world.zoomInRoomA11y')}
              onPress={() => {
                void Haptics.selectionAsync();
                seamlessRef.current?.zoomBy(1.4, true);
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
              accessibilityLabel={t('screens.world.zoomOutRoomA11y')}
              onPress={() => {
                void Haptics.selectionAsync();
                seamlessRef.current?.zoomBy(0.7, true);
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
          </FloatingSurface>
        </View>
      ) : (
        <View style={[styles.rightRail, {top: topOffset + 96}]} pointerEvents="box-none">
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
              accessibilityLabel={t('screens.world.zoomInMapA11y')}
              onPress={() => {
                void Haptics.selectionAsync();
                markUserInteracted();
                seamlessRef.current?.zoomBy(1.38, true);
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
              accessibilityLabel={t('screens.world.zoomOutMapA11y')}
              onPress={() => {
                void Haptics.selectionAsync();
                markUserInteracted();
                seamlessRef.current?.zoomBy(0.72, true);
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
          </FloatingSurface>
        </View>
      )}

      {/* Adaptive Bottom Overlay: Live Inspector Sheet vs World Room Card / Gesture Hint */}
      {isLiveFocusMode ? (
        <LiveRoomInspectorSheet
          selectedTile={effectiveSelectedTile}
          tileObjects={liveTileObjects}
          rawTileObjects={rawLiveTileObjects}
          activeObject={activeLiveObject}
          terrainChar={selectedTerrainChar}
          users={matchedLiveRoomState.users}
          gameTime={matchedLiveRoomState.gameTime}
          currentUserId={effectiveUserId}
          summary={normalizedLiveRoom.summary}
          serverUrl={serverUrl}
          token={token}
          mode={mode}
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
              owner={selectedRoomOwner}
              displayMode={displayMode}
              currentUserId={effectiveUserId}
              serverUrl={serverUrl}
              token={token}
              mode={mode}
              detailLoading={roomDetailLoading}
              onCenterRoom={() => {
                seamlessRef.current?.focusRoom(selectedRoomName, 112, true);
              }}
              onEnterLiveRoom={() => {
                void Haptics.selectionAsync();
                seamlessRef.current?.fitLiveRoom(selectedRoomName, true);
              }}
              onEnterRoomHistory={() => handleEnterRoomHistory(selectedRoomName)}
              onOpenRoomDetail={() => void handleOpenRoomStatsDetail(selectedRoomName)}
              onOpenPlayerProfile={handleOpenOwnerProfile}
              onClose={() => selectRoom(null)}
            />
          ) : (
            <View style={styles.hintWrap} pointerEvents="none">
              <FloatingSurface style={styles.hintPill}>
                <Text style={[styles.hintText, {color: palette.textSecondary}]}>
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
        displayMode={displayMode}
        onSelectMode={setDisplayMode}
        preferences={worldPreferences}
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
        onSetLighting={setLiveLighting}
        onSetSwampTexture={setLiveSwampTexture}
        onResetDefaults={resetLiveLayers}
        onClose={() => setLiveLayerModalOpen(false)}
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
    fontSize: 11,
    fontWeight: '600',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  liveActionsCapsule: {
    borderRadius: RADIUS.pill,
  },
  liveActionsInner: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  liveTopIconBtn: {
    width: 38,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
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
