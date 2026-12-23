import {RoomMetricsHud, type MetricsHandle} from './RoomIndicators';
import {RoomFeedback, useRoomFrameBridge} from './RoomFrameBridge';
import * as Haptics from 'expo-haptics';
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {WebView, type WebViewMessageEvent} from 'react-native-webview';

import {
  computeBadgeFingerprint,
  isInvaderUser,
  isSourceKeeperUser,
  resolveOfficialBadgeUsername,
  shouldFetchOfficialBadge,
} from '@core/badge';
import {
  collectWorldBadgePrefetchUsernames,
  MAX_WORLD_BADGE_PREFETCH_BATCH,
  resolveWebViewBadgeUri,
} from '@core/badge-cache';
import {t as tCore, type SupportedLocale} from '@core/i18n';
import {
  buildMapTileRetryContextKey,
  createMapTileRetryLivenessGuard,
  EMPTY_VIEWPORT_TILE_PROGRESS,
  evaluateMapTileFailures,
  isViewportTileProgressEqual,
  summarizeViewportTileProgress,
  type MapTileRetryContext,
  type ViewportTileProgress,
} from '@core/map-tile-cache';
import {
  createEmptyLiveRoomState,
  selectActiveRoomFrameData,
  type LiveRoomState,
} from '@core/live-room-state';
import {
  buildInjectBridgeScript,
  parseOfficialRendererMessage,
  type OfficialRendererInboundMessage,
  type SeamlessFocusChangeReason,
  type SeamlessWorldCameraCommand,
} from '@core/official-renderer-bridge';
import type {RoomMap2Data} from '@core/room-map2';
import {
  createDemoRoomDecorations,
  resolveRoomDecorationFetchPlan,
  RoomDecorationRequestGuard,
  type NormalizedRoomDecorationItem,
} from '@core/room-decorations';
import {
  resolveShardBaselineTickSeconds,
} from '@core/room-tick-duration';
import {SEAMLESS_DEFAULT_CELL_PX} from '@core/seamless-map';
import {
  advanceSeamlessBootStage,
  buildVisibleRoomWindowFromMessage,
  computeWorldDataDelta,
  resolveOfficialTileBaseUrl,
  resolveSeamlessWebViewBootState,
  resolveViewportTileLod,
  type SeamlessBootStage,
  type SeamlessWorldSyncState,
  type ViewportTileLod,
} from '@core/seamless-world-sync';
import {WebViewRecoveryGuard} from '@core/webview-recovery';
import {formatRoomName, parseRoomName, type VisibleRoomWindow, type WorldBounds} from '@core/world-coords';
import {resolveCompactNumberStyle} from '@core/format';
import {
  buildOfficialMapTileUrl,
  type MapRoomStat,
  type MapRoomUser,
  type WorldMapDisplayMode,
  type WorldMapHighlightMode,
  type WorldMapUnitsColorMode,
} from '@core/world-map';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useLiveRoomStore, type LiveRoomLayerOptions, type LiveRoomTileCoord} from '@/stores/useLiveRoomStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {mapRoomKey} from '@/stores/useWorldMapStore';
import {registerCacheClearHook} from '@/utils/cache-manager';
import {
  getCachedMapTileDataUriForRevision,
  getMapTileCacheRevision,
  getMapTileSnapshotForRevision,
  getMapTileSourceHealth,
  prefetchMapTiles,
  pruneUnneededMapTiles,
  subscribeMapTileCache,
} from '@/utils/map-tile-cache';
import {
  getFallbackBadgeDataUri,
  getOfficialBadgeCacheRevision,
  getOfficialBadgeSnapshot,
  getOfficialBadgeSnapshotForRevision,
  isOfficialBadgeCacheHydrated,
  prefetchOfficialBadges,
  subscribeOfficialBadgeCache,
} from '@/utils/official-badge-cache';
import {loadRoomDecorationsForWebView} from '@/utils/official-decoration-cache';
import {loadOfficialRendererHtml} from '@/utils/official-renderer-html';
import {useServerCapabilities} from '@/utils/server-capabilities';

const INIT_TIMEOUT_MS = 12_000;
const BASE_URL = 'https://screeps.local/';
const SEAMLESS_INLINE_BOOT_JS = [
  "window.__SCREEPS_HOST_MODE__ = 'seamlessWorld';",
  '(function(){',
  '  if (window.__SCREEPS_ERR_HOOKED__) return;',
  '  window.__SCREEPS_ERR_HOOKED__ = true;',
  '  function report(prefix, detail) {',
  '    try {',
  '      if (window.ReactNativeWebView) {',
  "        window.ReactNativeWebView.postMessage(JSON.stringify({type: 'rendererError', message: prefix + ': ' + String(detail || 'Unknown error')}));",
  '      }',
  '    } catch (_) {}',
  '  }',
  "  window.addEventListener('error', function(e) {",
  '    var detail = (e && e.error && (e.error.stack || e.error.message)) || (e && e.message) || String(e);',
  "    report('JS Error', detail);",
  '  });',
  "  window.addEventListener('unhandledrejection', function(e) {",
  '    var r = e && e.reason;',
  '    var detail = (r && (r.stack || r.message)) || String(r || "Unhandled promise rejection");',
  "    report('Promise Rejection', detail);",
  '  });',
  '})();',
].join('\n');
const SEAMLESS_BOOT_SCRIPT = `${SEAMLESS_INLINE_BOOT_JS}\ntrue;`;
const EMPTY_LIVE_STATE = createEmptyLiveRoomState();

interface SeamlessEngineError {
  source: string;
  message: string;
  stage: SeamlessBootStage;
}

function getBootStageLabel(stage: SeamlessBootStage, locale?: SupportedLocale): string {
  const opts = locale ? {lng: locale} : undefined;
  switch (stage) {
    case 'loading_html':
      return tCore('components.webviews.worldStageLoadingHtml', opts);
    case 'waiting_focus':
      return tCore('components.webviews.worldStageWaitingFocus', opts);
    case 'mounting_webview':
      return tCore('components.webviews.worldStageMounting', opts);
    case 'loading_document':
      return tCore('components.webviews.worldStageLoadingDoc', opts);
    case 'waiting_ready':
      return tCore('components.webviews.worldStageWaitingReady', opts);
    case 'waiting_world_ready':
      return tCore('components.webviews.worldStageWaitingWorld', opts);
    case 'ready':
      return tCore('components.webviews.worldStageReady', opts);
  }
}

export interface SeamlessWorldWebViewHandle {
  focusRoom: (roomName: string, cellPx?: number, animate?: boolean) => void;
  fitLiveRoom: (roomName: string, animate?: boolean) => void;
  exitLiveToWorld: (targetCellPx?: number, animate?: boolean) => void;
  zoomBy: (factor: number, animate?: boolean) => void;
}

export interface SeamlessFocusChangeEvent {
  focusedRoom: string | null;
  shard: string;
  cellPx: number;
  reason: SeamlessFocusChangeReason;
}

export interface SeamlessWorldWebViewProps {
  shard: string;
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  currentUserId: string | null;
  bounds: WorldBounds;
  shardClock?: SeamlessWorldSyncState['shardClock'];
  displayMode: WorldMapDisplayMode;
  roomsByKey: Record<string, MapRoomStat>;
  usersById: Record<string, MapRoomUser>;
  terrainsByKey: Record<string, string>;
  roomMap2ByKey: Record<string, RoomMap2Data>;
  statsMaxByMode: Partial<Record<WorldMapDisplayMode, number>>;
  selectedRoomName: string | null;
  showPlayerUnits?: boolean;
  unitsColorMode?: WorldMapUnitsColorMode;
  showMapVisuals?: boolean;
  showZones?: boolean;
  highlightMode?: WorldMapHighlightMode;
  /** @deprecated Legacy alias preserved for external callers; prefer `highlightMode`. */
  highlightClaimableRooms?: boolean;
  mapVisual?: string | null;
  initialFocusRoom: string;
  initialCellPx?: number;
  isDark?: boolean;
  isScreenFocused?: boolean;

  focusedLiveRoom: string | null;
  liveStoreRoomName: string | null;
  liveStoreShard: string;
  liveTerrainEncoded: string | null;
  liveRoomState: LiveRoomState;
  liveSelectedTile: LiveRoomTileCoord | null;
  metricsTop: number;
  liveLayers: LiveRoomLayerOptions;

  onVisibleWindowChange: (window: VisibleRoomWindow) => void;
  onUserCameraInteract?: () => void;
  onSeamlessFocusChanged: (event: SeamlessFocusChangeEvent) => void;
  onWorldRoomTap: (roomName: string, wx: number, wy: number) => void;
  onWorldRoomDoubleTap?: (roomName: string, wx: number, wy: number) => void;
  onSelectTile: (tile: LiveRoomTileCoord, roomName?: string) => void;
  onTileImageError?: (roomName: string, shard?: string) => void;
  onTileProgressChange?: (progress: ViewportTileProgress) => void;
  onWorldReady?: () => void;
  onEngineError?: (reason: string | null) => void;
}

export const SeamlessWorldWebView = forwardRef<
  SeamlessWorldWebViewHandle,
  SeamlessWorldWebViewProps
>(function SeamlessWorldWebView(
  {
    shard,
    serverUrl,
    token,
    mode,
    currentUserId,
    bounds,
    displayMode,
    shardClock,
    roomsByKey,
    usersById,
    terrainsByKey,
    roomMap2ByKey,
    statsMaxByMode,
    selectedRoomName,
    showPlayerUnits = true,
    unitsColorMode = 'badge',
    showMapVisuals = true,
    showZones = true,
    highlightMode,
    highlightClaimableRooms = false,
    mapVisual = null,
    initialFocusRoom,
    initialCellPx = SEAMLESS_DEFAULT_CELL_PX,
    isDark = true,
    isScreenFocused = true,
    focusedLiveRoom,
    liveStoreRoomName,
    liveStoreShard,
    liveTerrainEncoded,
    liveRoomState,
    liveSelectedTile,
    metricsTop,
    liveLayers,
    onVisibleWindowChange,
    onUserCameraInteract,
    onSeamlessFocusChanged,
    onWorldRoomTap,
    onWorldRoomDoubleTap,
    onSelectTile,
    onTileImageError,
    onTileProgressChange,
    onWorldReady,
    onEngineError,
  },
  ref,
) {
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const compactStyle = resolveCompactNumberStyle(compactNumberStylePreference, locale);
  const webViewRef = useRef<WebView<object> | null>(null);

  const [htmlContent, setHtmlContent] = useState<string | null>(null);
  const [hasActivatedWebView, setHasActivatedWebView] = useState<boolean>(isScreenFocused);
  const [worldReady, setWorldReady] = useState(false);
  const [maskVisible, setMaskVisible] = useState(true);
  const [bootStage, setBootStage] = useState<SeamlessBootStage>('loading_html');
  const [lastBridgeEvent, setLastBridgeEvent] = useState<string | null>(null);
  const [focusId, setFocusId] = useState(0);
  const [retryKey, setRetryKey] = useState(0);
  const [engineError, setEngineError] = useState<SeamlessEngineError | null>(
    Platform.OS === 'web'
      ? {
          source: 'platform',
          message: tCore('components.webviews.worldWebUnsupported'),
          stage: 'loading_html',
        }
      : null,
  );
  const badgeRevision = useSyncExternalStore(
    subscribeOfficialBadgeCache,
    getOfficialBadgeCacheRevision,
    getOfficialBadgeCacheRevision,
  );
  const tileRevision = useSyncExternalStore(
    subscribeMapTileCache,
    getMapTileCacheRevision,
    getMapTileCacheRevision,
  );
  const [tileCacheResetRevision, setTileCacheResetRevision] = useState(0);
  const [visibleRooms, setVisibleRooms] = useState<string[]>([]);
  const [viewportTileLod, setViewportTileLod] = useState<ViewportTileLod>('overview');
  const visibleWindowCenterRef = useRef<{wx: number; wy: number}>({wx: 0, wy: 0});
  const fallbackNotifiedTilesRef = useRef(new Set<string>());
  const latestOnTileImageErrorRef = useRef(onTileImageError);
  latestOnTileImageErrorRef.current = onTileImageError;
  const lastEmittedTileProgressRef = useRef<ViewportTileProgress>(EMPTY_VIEWPORT_TILE_PROGRESS);
  const latestOnTileProgressChangeRef = useRef(onTileProgressChange);
  latestOnTileProgressChangeRef.current = onTileProgressChange;

  const overlayOpacity = useRef(new Animated.Value(1)).current;
  const bootStageRef = useRef<SeamlessBootStage>('loading_html');
  bootStageRef.current = bootStage;
  const lastBridgeEventRef = useRef<string | null>(null);
  lastBridgeEventRef.current = lastBridgeEvent;
  const hasSentInitWorldRef = useRef(false);
  const prevWorldSnapshotRef = useRef<SeamlessWorldSyncState | null>(null);
  const pendingCommandsRef = useRef<SeamlessWorldCameraCommand[]>([]);
  const lastVisibleGridSigRef = useRef('');
  const baselineVisibleCameraSigRef = useRef('');
  const ignoreVisibleWindowInteractUntilRef = useRef(0);
  const isScreenFocusedRef = useRef(isScreenFocused);
  isScreenFocusedRef.current = isScreenFocused;
  const focusedLiveRoomRef = useRef(focusedLiveRoom);
  focusedLiveRoomRef.current = focusedLiveRoom;
  const lastViewportContextRef = useRef<{
    shard: string;
    focusRoom: string;
    cellPx: number;
  } | null>(null);
  const recoveryGuardRef = useRef(new WebViewRecoveryGuard());

  const suppressVisibleWindowInteraction = useCallback((durationMs = 800) => {
    baselineVisibleCameraSigRef.current = '';
    ignoreVisibleWindowInteractUntilRef.current = Math.max(
      ignoreVisibleWindowInteractUntilRef.current,
      Date.now() + durationMs,
    );
  }, []);

  useEffect(() => {
    lastViewportContextRef.current = null;
    suppressVisibleWindowInteraction(450);
  }, [
    bounds.maxWx,
    bounds.maxWy,
    bounds.minWx,
    bounds.minWy,
    serverUrl,
    shard,
    suppressVisibleWindowInteraction,
  ]);

  // Live room sync refs
  const lastSentLiveRoomKeyRef = useRef<string | null>(null);
  const paused = useLiveRoomStore(s => s.paused);
  const lastSentLiveBadgeMapRef = useRef<Record<string, string>>({});
  const liveDecorationGuardRef = useRef(new RoomDecorationRequestGuard());
  const loadedLiveDecorationsRef = useRef<{
    roomKey: string;
    items: NormalizedRoomDecorationItem[];
  } | null>(null);
  const liveLayersRef = useRef(liveLayers);
  liveLayersRef.current = liveLayers;

  const shardInfos = useOverviewStore(s => s.overview?.shardInfos);
  const liveBaselineTickSeconds = useMemo(() => {
    if (mode === 'demo') return 1.5;
    return resolveShardBaselineTickSeconds(shardInfos, shard);
  }, [mode, shard, shardInfos]);

  const {mapTileBaseUrl: customMapTileBaseUrl, mapScope} = useServerCapabilities(serverUrl, token, mode);

  const tileBaseUrl = useMemo(
    () => resolveOfficialTileBaseUrl(serverUrl, mode, shard, customMapTileBaseUrl),
    [customMapTileBaseUrl, mode, serverUrl, shard],
  );
  const managedTileCache = Boolean(tileBaseUrl && mode === 'live' && serverUrl);

  useEffect(() => {
    fallbackNotifiedTilesRef.current.clear();
  }, [mapScope, serverUrl, shard, tileBaseUrl]);

  const effectiveMapVisual = showMapVisuals ? mapVisual : null;
  const resolvedHighlightMode: WorldMapHighlightMode =
    highlightMode ?? (highlightClaimableRooms ? 'claimable' : 'none');

  // Keep latest init props in ref so `ready` handler always uses current values without rebinding
  const latestInitPayloadRef = useRef({
    shard,
    bounds,
    serverUrl,
    authMode: mode,
    currentUserId,
    displayMode,
    initialFocusRoom,
    initialCellPx,
    tileBaseUrl,
    managedTileCache,
    isDark,
    showDecorations: liveLayers.showDecorations,
    showPlayerUnits,
    unitsColorMode,
    showMapVisuals,
    showZones,
    highlightMode: resolvedHighlightMode,
    mapVisual: effectiveMapVisual,
    maxDpr: liveLayers.maxDpr,
  });
  latestInitPayloadRef.current = {
    shard,
    bounds,
    serverUrl,
    authMode: mode,
    currentUserId,
    displayMode,
    initialFocusRoom,
    initialCellPx,
    tileBaseUrl,
    managedTileCache,
    isDark,
    showDecorations: liveLayers.showDecorations,
    showPlayerUnits,
    unitsColorMode,
    showMapVisuals,
    showZones,
    highlightMode: resolvedHighlightMode,
    mapVisual: effectiveMapVisual,
    maxDpr: liveLayers.maxDpr,
  };

  const preparedHtml = useMemo(() => {
    if (!htmlContent) return null;
    const inlineBootTag = `<script>window.__SCREEPS_VIEW_ID__=${retryKey};${SEAMLESS_INLINE_BOOT_JS}</script>`;
    if (htmlContent.includes('<head>')) {
      return htmlContent.replace('<head>', `<head>${inlineBootTag}`);
    }
    return `${inlineBootTag}${htmlContent}`;
  }, [htmlContent, retryKey]);

  useEffect(() => {
    if (isScreenFocused && !hasActivatedWebView) {
      setHasActivatedWebView(true);
    }
  }, [hasActivatedWebView, isScreenFocused]);

  const bootState = resolveSeamlessWebViewBootState({
    isScreenFocused,
    hasBeenFocusedOnce: hasActivatedWebView,
    hasPreparedHtml: Boolean(preparedHtml),
    worldReady,
    hasEngineError: Boolean(engineError),
  });

  const reportEngineError = useCallback(
    (source: string, message: string) => {
      const stage = bootStageRef.current;
      console.error(`[SeamlessWorldWebView][${source}][${stage}] ${message}`);
      setEngineError({source, message, stage});
      onEngineError?.(`[${source}] ${message}`);
    },
    [onEngineError],
  );

  const remountWebView = useCallback(() => {
    if (Platform.OS === 'web') return;
    hasSentInitWorldRef.current = false;
    prevWorldSnapshotRef.current = null;
    pendingCommandsRef.current = [];
    lastVisibleGridSigRef.current = '';
    suppressVisibleWindowInteraction(1000);
    lastSentLiveRoomKeyRef.current = null;
    lastSentLiveBadgeMapRef.current = {};
    liveDecorationGuardRef.current.invalidate();
    loadedLiveDecorationsRef.current = null;
    overlayOpacity.setValue(1);
    setHasActivatedWebView(isScreenFocusedRef.current);
    setWorldReady(false);
    setMaskVisible(true);
    setBootStage(
      preparedHtml
        ? isScreenFocusedRef.current
          ? 'mounting_webview'
          : 'waiting_focus'
        : 'loading_html',
    );
    setLastBridgeEvent(null);
    setEngineError(null);
    onEngineError?.(null);
    setRetryKey(k => k + 1);
  }, [onEngineError, overlayOpacity, preparedHtml, suppressVisibleWindowInteraction]);

  const handleRetryEngine = useCallback(() => {
    recoveryGuardRef.current.reset();
    remountWebView();
  }, [remountWebView]);

  const handleProcessTerminated = useCallback(
    (source: string, message: string) => {
      const decision = recoveryGuardRef.current.recordTerminationAndDecide();
      if (decision.shouldRecover) {
        console.warn(
          `[SeamlessWorldWebView][${source}] WebView process terminated; auto-recovering (${decision.attemptCountInWindow}/${decision.maxRecoveries})`,
        );
        remountWebView();
        return;
      }
      reportEngineError(source, message);
    },
    [remountWebView, reportEngineError],
  );

  const injectMessage = useCallback((message: OfficialRendererInboundMessage) => {
    const wv = webViewRef.current;
    if (!wv) return;
    wv.injectJavaScript(buildInjectBridgeScript(message));
  }, []);

  const sendCameraCommand = useCallback(
    (command: SeamlessWorldCameraCommand) => {
      if (engineError) {
        return;
      }

      const suppressMs = command.animate === false ? 350 : 650;
      if (!worldReady) {
        // Keep only the most recent camera command queued during cold boot
        pendingCommandsRef.current = [command];
        suppressVisibleWindowInteraction(suppressMs);
        return;
      }

      suppressVisibleWindowInteraction(suppressMs);
      injectMessage({type: 'worldCameraCommand', payload: command});
    },
    [engineError, injectMessage, suppressVisibleWindowInteraction, worldReady],
  );

  useImperativeHandle(
    ref,
    () => ({
      focusRoom: (roomName: string, cellPx?: number, animate = true) => {
        sendCameraCommand({action: 'focusRoom', roomName, cellPx, animate});
      },
      fitLiveRoom: (roomName: string, animate = true) => {
        sendCameraCommand({action: 'fitLiveRoom', roomName, animate});
      },
      exitLiveToWorld: (targetCellPx?: number, animate = true) => {
        sendCameraCommand({action: 'exitLiveToWorld', targetCellPx, animate});
      },
      zoomBy: (factor: number, animate = true) => {
        sendCameraCommand({action: 'zoomBy', factor, animate});
      },
    }),
    [sendCameraCommand],
  );

  // Preload shared offline bundled HTML asset in background so tab switch has zero disk latency
  useEffect(() => {
    if (Platform.OS === 'web' || !bootState.shouldPreloadHtml || htmlContent) return;
    let cancelled = false;
    setBootStage('loading_html');
    void loadOfficialRendererHtml()
      .then(html => {
        if (!cancelled) {
          setHtmlContent(html);
        }
      })
      .catch(err => {
        if (!cancelled) {
          const msg =
            err instanceof Error
              ? `${err.message}${err.stack ? `\n${err.stack}` : ''}`
              : String(err || tCore('components.webviews.worldOfflineLoadFailed'));
          reportEngineError('asset_load', msg);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [bootState.shouldPreloadHtml, htmlContent, reportEngineError, retryKey]);

  // Reflect waiting_focus vs mounting_webview once HTML is prepared
  useEffect(() => {
    if (engineError || !preparedHtml) return;
    setBootStage(prev =>
      advanceSeamlessBootStage(
        prev,
        bootState.shouldMountWebView ? 'mount_webview' : 'html_loaded_unfocused',
      ),
    );
  }, [bootState.shouldMountWebView, engineError, preparedHtml, retryKey]);

  // Startup timeout guard -> only runs while foregrounded, mounted, HTML ready, and not yet worldReady
  useEffect(() => {
    if (!bootState.shouldRunTimeoutGuard) return;
    const timer = setTimeout(() => {
      const stage = bootStageRef.current;
      const lastEvt = lastBridgeEventRef.current ?? tCore('components.webviews.worldNone');
      const kb = htmlContent ? `${Math.round(htmlContent.length / 1024)} KB` : '0 KB';
      reportEngineError(
        'boot_timeout',
        tCore('components.webviews.worldBootTimeout', {
          seconds: INIT_TIMEOUT_MS / 1000,
          stageLabel: getBootStageLabel(stage),
          stage,
          kb,
          lastEvt,
        }),
      );
    }, INIT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [bootState.shouldRunTimeoutGuard, htmlContent, reportEngineError]);

  // Fade out loading mask once worldReady arrives
  useEffect(() => {
    if (!worldReady) return;
    Animated.timing(overlayOpacity, {
      toValue: 0,
      duration: 200,
      useNativeDriver: true,
    }).start(({finished}) => {
      if (finished) setMaskVisible(false);
    });
  }, [overlayOpacity, worldReady]);

  // Collect owner usernames for currently visible rooms (+ selected room) ordered center-first
  const visibleOwnerUsernames = useMemo(
    () =>
      collectWorldBadgePrefetchUsernames({
        shard,
        roomsByKey,
        usersById,
        visibleRooms,
        selectedRoomName,
        viewportCenter: visibleWindowCenterRef.current,
        parseRoomCoord: parseRoomName,
        getRoomKey: mapRoomKey,
      }),
    [roomsByKey, selectedRoomName, shard, usersById, visibleRooms],
  );

  useEffect(() => {
    return registerCacheClearHook('tiles', () => {
      fallbackNotifiedTilesRef.current.clear();
      setTileCacheResetRevision(n => n + 1);
    });
  }, []);

  const buildVisibleTilePrefetchItems = useCallback(() => {
    if (!managedTileCache || !serverUrl || viewportTileLod !== 'terrain' || visibleRooms.length === 0) {
      return [];
    }
    const center = visibleWindowCenterRef.current;
    const items: Array<{roomName: string; tileUrl: string; priority: number}> = [];
    for (let i = 0; i < visibleRooms.length; i++) {
      const roomName = visibleRooms[i];
      const url = buildOfficialMapTileUrl(serverUrl, shard, roomName, customMapTileBaseUrl);
      if (!url) continue;
      const parsed = parseRoomName(roomName);
      const distSq = parsed
        ? (parsed.wx - center.wx) * (parsed.wx - center.wx) +
          (parsed.wy - center.wy) * (parsed.wy - center.wy)
        : i;
      items.push({roomName, tileUrl: url, priority: distSq});
    }
    return items;
  }, [customMapTileBaseUrl, managedTileCache, serverUrl, shard, viewportTileLod, visibleRooms]);

  const viewportTileProgress = useMemo<ViewportTileProgress>(() => {
    if (engineError || !managedTileCache || !serverUrl || viewportTileLod !== 'terrain') {
      return EMPTY_VIEWPORT_TILE_PROGRESS;
    }
    const rawItems = buildVisibleTilePrefetchItems();
    if (rawItems.length === 0) {
      return EMPTY_VIEWPORT_TILE_PROGRESS;
    }
    const sourceHealth = getMapTileSourceHealth(serverUrl, mapScope, shard);
    const progressItems = [];
    for (let i = 0; i < rawItems.length; i++) {
      const roomName = rawItems[i].roomName;
      const key = mapRoomKey(shard, roomName);
      const roomStatus = roomsByKey[key]?.status;
      if (roomStatus === 'closed' || roomStatus === 'out of borders') {
        continue;
      }
      const terrain = terrainsByKey[key];
      const hasTerrainFallback = typeof terrain === 'string' && terrain.length === 2500;
      const snap = getMapTileSnapshotForRevision(
        tileRevision,
        tileCacheResetRevision,
        serverUrl,
        mapScope,
        shard,
        roomName,
      );
      progressItems.push({
        roomName,
        snapshot: snap,
        hasTerrainFallback,
      });
    }
    return summarizeViewportTileProgress({
      enabled: managedTileCache && Boolean(serverUrl),
      isOverview: false,
      items: progressItems,
      fastFallbackActive: sourceHealth.fastFallbackActive,
    });
  }, [
    buildVisibleTilePrefetchItems,
    engineError,
    managedTileCache,
    mapScope,
    roomsByKey,
    serverUrl,
    shard,
    terrainsByKey,
    tileCacheResetRevision,
    tileRevision,
    viewportTileLod,
  ]);

  useEffect(() => {
    if (!isViewportTileProgressEqual(lastEmittedTileProgressRef.current, viewportTileProgress)) {
      lastEmittedTileProgressRef.current = viewportTileProgress;
      latestOnTileProgressChangeRef.current?.(viewportTileProgress);
    }
  }, [viewportTileProgress]);

  useEffect(() => {
    return () => {
      if (!isViewportTileProgressEqual(lastEmittedTileProgressRef.current, EMPTY_VIEWPORT_TILE_PROGRESS)) {
        lastEmittedTileProgressRef.current = EMPTY_VIEWPORT_TILE_PROGRESS;
        latestOnTileProgressChangeRef.current?.(EMPTY_VIEWPORT_TILE_PROGRESS);
      }
    };
  }, []);

  const isMountedRef = useRef(true);
  const tileRetryContextKey = useMemo(
    () =>
      buildMapTileRetryContextKey({
        serverUrl,
        mapScope,
        shard,
        lod: viewportTileLod,
        tileBaseUrl,
      }),
    [mapScope, serverUrl, shard, tileBaseUrl, viewportTileLod],
  );
  const latestTileRetryContextRef = useRef<MapTileRetryContext>({
    active: false,
    contextKey: tileRetryContextKey,
    visibleRooms: new Set<string>(),
  });
  const isTilePrefetchActive =
    !engineError &&
    managedTileCache &&
    Boolean(serverUrl) &&
    viewportTileLod === 'terrain';
  const activeVisibleTileRoomsSig = useMemo(() => {
    const names: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < visibleRooms.length; i++) {
      const roomName = visibleRooms[i].trim().toUpperCase();
      if (!roomName || seen.has(roomName)) continue;
      const status = roomsByKey[mapRoomKey(shard, roomName)]?.status;
      if (status === 'closed' || status === 'out of borders') continue;
      seen.add(roomName);
      names.push(roomName);
    }
    names.sort();
    return names.join(',');
  }, [roomsByKey, shard, visibleRooms]);
  const activeVisibleTileRooms = useMemo(
    () => new Set(activeVisibleTileRoomsSig ? activeVisibleTileRoomsSig.split(',') : []),
    [activeVisibleTileRoomsSig],
  );

  useEffect(() => {
    latestTileRetryContextRef.current = {
      active: isTilePrefetchActive,
      contextKey: tileRetryContextKey,
      visibleRooms: activeVisibleTileRooms,
    };
  }, [activeVisibleTileRooms, isTilePrefetchActive, tileRetryContextKey]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      latestTileRetryContextRef.current = {
        ...latestTileRetryContextRef.current,
        active: false,
      };
      pruneUnneededMapTiles();
    };
  }, []);

  // Prefetch visible map tiles in RN persistent storage (center-out, non-overview only).
  // Keep liveness tied to `latestTileRetryContextRef` so overlapping rooms stay in-flight across
  // pans while scrolled-out or out-of-borders rooms are aborted immediately to free slots.
  useEffect(() => {
    if (!isTilePrefetchActive || !serverUrl) {
      pruneUnneededMapTiles();
      return;
    }
    const items = buildVisibleTilePrefetchItems();
    if (items.length === 0) {
      pruneUnneededMapTiles();
      return;
    }
    const liveness = createMapTileRetryLivenessGuard(tileRetryContextKey, () => {
      const latest = latestTileRetryContextRef.current;
      return isMountedRef.current ? latest : {...latest, active: false};
    });
    prefetchMapTiles({
      serverUrl,
      scope: mapScope,
      shard,
      items,
      isCancelled: liveness.isCancelled,
      isRoomStillNeeded: liveness.isRoomStillNeeded,
    });
    pruneUnneededMapTiles();
  }, [
    activeVisibleTileRooms,
    buildVisibleTilePrefetchItems,
    isTilePrefetchActive,
    mapScope,
    serverUrl,
    shard,
    tileCacheResetRevision,
    tileRetryContextKey,
  ]);

  // Monitor tile failures: trigger rapid fallback terrain fetch on first failure (or immediately for
  // new rooms when the tile source enters fast-fallback mode) and auto-retry with backoff.
  // Keep queued retry task liveness decoupled from `tileRevision` effect cleanups so enqueueing retries
  // (which synchronously bumps `tileRevision`) never self-cancels tasks beyond the concurrency limit.
  useEffect(() => {
    if (!isTilePrefetchActive || !serverUrl) return;
    const items = buildVisibleTilePrefetchItems();
    if (items.length === 0) return;

    const sourceHealth = getMapTileSourceHealth(serverUrl, mapScope, shard);
    const snapshots = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const key = mapRoomKey(shard, item.roomName);
      const roomStatus = roomsByKey[key]?.status;
      if (roomStatus === 'closed' || roomStatus === 'out of borders') continue;
      const snap = getMapTileSnapshotForRevision(
        tileRevision,
        tileCacheResetRevision,
        serverUrl,
        mapScope,
        shard,
        item.roomName,
      );
      if (sourceHealth.fastFallbackActive && snap.status !== 'failed') {
        const terrain = terrainsByKey[key];
        if (typeof terrain === 'string' && terrain.length === 2500) {
          continue;
        }
      }
      snapshots.push({
        roomName: item.roomName,
        status: snap.status,
        failureCount: snap.failureCount,
        nextRetryAt: snap.nextRetryAt,
      });
    }

    const evaluation = evaluateMapTileFailures({
      shard,
      mapScope,
      snapshots,
      notifiedKeys: fallbackNotifiedTilesRef.current,
      nowMs: Date.now(),
      fastFallbackActive: sourceHealth.fastFallbackActive,
    });

    for (let i = 0; i < evaluation.fallbackRoomsToNotify.length; i++) {
      const {roomName, notifKey} = evaluation.fallbackRoomsToNotify[i];
      fallbackNotifiedTilesRef.current.add(notifKey);
      latestOnTileImageErrorRef.current?.(roomName, shard);
    }

    if (evaluation.retryDelayMs === null) return;
    const scheduledContextKey = tileRetryContextKey;
    let timerCleared = false;
    const timerId = setTimeout(() => {
      if (timerCleared) return;
      const liveness = createMapTileRetryLivenessGuard(scheduledContextKey, () => {
        const latest = latestTileRetryContextRef.current;
        return isMountedRef.current ? latest : {...latest, active: false};
      });
      if (liveness.isCancelled()) return;
      prefetchMapTiles({
        serverUrl,
        scope: mapScope,
        shard,
        items,
        isCancelled: liveness.isCancelled,
        isRoomStillNeeded: liveness.isRoomStillNeeded,
      });
    }, evaluation.retryDelayMs);

    return () => {
      timerCleared = true;
      clearTimeout(timerId);
    };
  }, [
    buildVisibleTilePrefetchItems,
    isTilePrefetchActive,
    mapScope,
    roomsByKey,
    serverUrl,
    shard,
    terrainsByKey,
    tileCacheResetRevision,
    tileRetryContextKey,
    tileRevision,
  ]);

  const tileDataUrisByKey = useMemo(() => {
    if (!managedTileCache || !serverUrl) return {};
    const map: Record<string, string> = {};
    const candidateRooms = new Set<string>(visibleRooms);
    for (const key of Object.keys(roomsByKey)) {
      const colonIdx = key.indexOf(':');
      if (colonIdx > 0 && key.slice(0, colonIdx) !== shard) continue;
      const roomName = colonIdx > 0 ? key.slice(colonIdx + 1) : key;
      if (roomName) candidateRooms.add(roomName);
    }
    for (const roomName of candidateRooms) {
      const dataUri = getCachedMapTileDataUriForRevision(
        tileRevision,
        tileCacheResetRevision,
        serverUrl,
        mapScope,
        shard,
        roomName,
      );
      if (dataUri) {
        map[mapRoomKey(shard, roomName)] = dataUri;
      }
    }
    return map;
  }, [
    managedTileCache,
    mapScope,
    roomsByKey,
    serverUrl,
    shard,
    tileCacheResetRevision,
    tileRevision,
    visibleRooms,
  ]);

  // Build a reference-stable username -> badge fingerprint map so prefetch re-runs only on actual changes.
  const prevWorldBadgeFingerprintsRef = useRef<Record<string, string>>({});
  const worldBadgeFingerprints = useMemo(() => {
    const next: Record<string, string> = {};
    for (const [uid, user] of Object.entries(usersById)) {
      if (!user || isSourceKeeperUser(uid, user.username)) continue;
      const badgeUsername = resolveOfficialBadgeUsername(uid, user.username);
      if (!badgeUsername || !shouldFetchOfficialBadge(uid, badgeUsername)) continue;
      const fp = computeBadgeFingerprint(user.badge);
      if (fp) {
        next[badgeUsername] = fp;
      }
    }
    const prev = prevWorldBadgeFingerprintsRef.current;
    const prevKeys = Object.keys(prev);
    const nextKeys = Object.keys(next);
    if (
      prevKeys.length === nextKeys.length &&
      nextKeys.every(k => prev[k] === next[k])
    ) {
      return prev;
    }
    prevWorldBadgeFingerprintsRef.current = next;
    return next;
  }, [usersById]);

  // Prefetch official player badge SVGs for visible world owners in live mode
  // (center-first, skip fresh/cooldown, revalidate stale or fingerprint-changed entries;
  // do NOT add `badgeRevision` to deps or each loaded badge would cancel the queued batch)
  useEffect(() => {
    if (engineError || mode !== 'live' || !serverUrl || visibleOwnerUsernames.length === 0) {
      return;
    }
    let cancelled = false;
    const isCancelled = () => cancelled;

    const runBatches = async () => {
      const processed = new Set<string>();
      let cursor = 0;

      while (!cancelled && cursor < visibleOwnerUsernames.length) {
        const hydrated = isOfficialBadgeCacheHydrated();
        const batch: string[] = [];

        while (
          cursor < visibleOwnerUsernames.length &&
          batch.length < MAX_WORLD_BADGE_PREFETCH_BATCH
        ) {
          const username = visibleOwnerUsernames[cursor++];
          if (processed.has(username)) continue;
          processed.add(username);

          if (hydrated) {
            const snap = getOfficialBadgeSnapshot(
              serverUrl,
              username,
              worldBadgeFingerprints[username],
            );
            if (snap.status === 'failed' || (snap.status === 'ready' && !snap.needsRevalidate)) {
              continue;
            }
          }
          batch.push(username);
        }

        if (batch.length === 0) {
          break;
        }

        await prefetchOfficialBadges({
          serverUrl,
          token,
          usernames: batch,
          badgeFingerprintsByUsername: worldBadgeFingerprints,
          concurrency: 4,
          isCancelled,
        });
      }
    };

    void runBatches();
    return () => {
      cancelled = true;
    };
  }, [engineError, mode, serverUrl, token, visibleOwnerUsernames, worldBadgeFingerprints]);

  // Build world badge URI map:
  // - In live mode: only include cached official SVGs, or fallback after explicit fetch failure (never flash fake badges while loading).
  // - In demo / non-live mode: use procedural fallbacks when badge metadata exists.
  const badgesByUsername = useMemo(() => {
    const map: Record<string, string> = {};
    const hasServerUrl = Boolean(serverUrl);
    let invaderUser: MapRoomUser | undefined;
    for (const [uid, user] of Object.entries(usersById)) {
      if (user && isInvaderUser(uid, user.username) && (!invaderUser || (!invaderUser.badge && user.badge))) {
        invaderUser = user;
      }
    }
    const invaderSnapshot =
      mode === 'live' && serverUrl
        ? getOfficialBadgeSnapshotForRevision(badgeRevision, serverUrl, 'Invader')
        : null;
    const invaderUri = resolveWebViewBadgeUri({
      mode,
      hasServerUrl,
      canFetchOfficial: true,
      cacheStatus: invaderSnapshot?.status ?? 'idle',
      officialDataUri: invaderSnapshot?.dataUri ?? null,
      getFallbackUri: () =>
        invaderUser?.badge ? getFallbackBadgeDataUri('Invader', invaderUser.badge) : null,
    });
    if (invaderUri) {
      map.Invader = invaderUri;
      map['2'] = invaderUri;
    }

    for (const [uid, user] of Object.entries(usersById)) {
      if (!user || isSourceKeeperUser(uid, user.username) || isInvaderUser(uid, user.username)) {
        continue;
      }
      const uname = typeof user.username === 'string' ? user.username.trim() : '';
      if (!uname) continue;
      const canFetch = shouldFetchOfficialBadge(uid, uname);
      const snapshot =
        mode === 'live' && serverUrl && canFetch
          ? getOfficialBadgeSnapshotForRevision(badgeRevision, serverUrl, uname)
          : null;
      const resolvedUri = resolveWebViewBadgeUri({
        mode,
        hasServerUrl,
        canFetchOfficial: canFetch,
        cacheStatus: snapshot?.status ?? 'idle',
        officialDataUri: snapshot?.dataUri ?? null,
        getFallbackUri: () => (user.badge ? getFallbackBadgeDataUri(uname, user.badge) : null),
      });
      if (resolvedUri) {
        map[uname] = resolvedUri;
      }
    }
    return map;
  }, [badgeRevision, mode, serverUrl, usersById]);

  // Incremental world data sync -> never serialize the full world on every render
  useEffect(() => {
    if (engineError || !worldReady) return;

    const nextSnapshot: SeamlessWorldSyncState = {
      serverUrl,
      authMode: mode,
      shard,
      bounds,
      displayMode,
      compactStyle,
      shardClock,
      statsMax: statsMaxByMode,
      selectedRoomName,
      currentUserId,
      tileBaseUrl,
      managedTileCache,
      tileCacheResetRevision,
      isDark,
      showDecorations: liveLayers.showDecorations,
      showPlayerUnits,
      unitsColorMode,
      showMapVisuals,
      showZones,
      highlightMode: resolvedHighlightMode,
      mapVisual: effectiveMapVisual,
      maxDpr: liveLayers.maxDpr,
      roomsByKey,
      usersById,
      terrainsByKey,
      roomMap2ByKey,
      badgesByUsername,
      tileDataUrisByKey,
    };

    const delta = computeWorldDataDelta(prevWorldSnapshotRef.current, nextSnapshot);
    prevWorldSnapshotRef.current = nextSnapshot;

    if (delta) {
      injectMessage({type: 'updateWorldData', payload: delta});
    }
  }, [
    badgesByUsername,
    bounds,
    currentUserId,
    displayMode,
    effectiveMapVisual,
    engineError,
    injectMessage,
    isDark,
    liveLayers.maxDpr,
    liveLayers.showDecorations,
    managedTileCache,
    mode,
    resolvedHighlightMode,
    roomMap2ByKey,
    roomsByKey,
    selectedRoomName,
    serverUrl,
    shard,
    showMapVisuals,
    showPlayerUnits,
    showZones,
    statsMaxByMode,
    compactStyle,
    shardClock,
    terrainsByKey,
    tileBaseUrl,
    tileCacheResetRevision,
    tileDataUrisByKey,
    unitsColorMode,
    usersById,
    worldReady,
  ]);

  // Strictly gate live room frame data so stale rooms from liveRoomStore never leak into focusedLiveRoom
  const {
    isLiveStoreMatched,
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

  const hasInvaderInLiveRoom = useMemo(() => {
    if (!focusedLiveRoom || !isLiveStoreMatched) return false;
    if (matchedLiveRoomState.users?.['2']) return true;
    for (const obj of Object.values(matchedLiveRoomState.objects ?? {})) {
      if (obj?.user === '2') return true;
    }
    return false;
  }, [focusedLiveRoom, isLiveStoreMatched, matchedLiveRoomState.objects, matchedLiveRoomState.users]);

  // Prefetch official badges for users present inside the focused live room
  useEffect(() => {
    if (engineError || !focusedLiveRoom || !isLiveStoreMatched || mode !== 'live' || !serverUrl) {
      return;
    }
    const usernames = new Set<string>();
    const badgeFingerprintsByUsername: Record<string, string> = {};
    for (const [uid, user] of Object.entries(matchedLiveRoomState.users ?? {})) {
      if (isSourceKeeperUser(uid, user?.username)) continue;
      const badgeUsername = resolveOfficialBadgeUsername(uid, user?.username);
      if (badgeUsername && shouldFetchOfficialBadge(uid, badgeUsername)) {
        usernames.add(badgeUsername);
        const fp = computeBadgeFingerprint(user?.badge);
        if (fp) {
          badgeFingerprintsByUsername[badgeUsername] = fp;
        }
      }
    }
    if (hasInvaderInLiveRoom) {
      usernames.add('Invader');
    }
    if (usernames.size === 0) return;

    let cancelled = false;
    void prefetchOfficialBadges({
      serverUrl,
      token,
      usernames,
      badgeFingerprintsByUsername,
      concurrency: 4,
      isCancelled: () => cancelled,
    });
    return () => {
      cancelled = true;
    };
  }, [
    engineError,
    focusedLiveRoom,
    hasInvaderInLiveRoom,
    isLiveStoreMatched,
    matchedLiveRoomState.users,
    mode,
    serverUrl,
    token,
  ]);

  const liveOwnerBadgeMap = useMemo(() => {
    if (mode !== 'live' || !serverUrl || !focusedLiveRoom || !isLiveStoreMatched) {
      return undefined;
    }
    const map: Record<string, string> = {};
    for (const [uid, user] of Object.entries(matchedLiveRoomState.users ?? {})) {
      if (isSourceKeeperUser(uid, user?.username)) continue;
      const badgeUsername = resolveOfficialBadgeUsername(uid, user?.username);
      if (!badgeUsername || !shouldFetchOfficialBadge(uid, badgeUsername)) continue;
      const snapshot = getOfficialBadgeSnapshotForRevision(badgeRevision, serverUrl, badgeUsername);
      const uri = resolveWebViewBadgeUri({
        mode,
        hasServerUrl: true,
        canFetchOfficial: true,
        cacheStatus: snapshot.status,
        officialDataUri: snapshot.dataUri,
        getFallbackUri: () => getFallbackBadgeDataUri(badgeUsername, user?.badge),
      });
      if (uri) {
        map[badgeUsername] = uri;
        if (badgeUsername === 'Invader') {
          map['2'] = uri;
        }
      }
    }
    if (!map.Invader) {
      const invaderSnapshot = getOfficialBadgeSnapshotForRevision(badgeRevision, serverUrl, 'Invader');
      const invaderUri = hasInvaderInLiveRoom
        ? resolveWebViewBadgeUri({
            mode,
            hasServerUrl: true,
            canFetchOfficial: true,
            cacheStatus: invaderSnapshot.status,
            officialDataUri: invaderSnapshot.dataUri,
            getFallbackUri: () => getFallbackBadgeDataUri('Invader'),
          })
        : invaderSnapshot.dataUri;
      if (invaderUri) {
        map.Invader = invaderUri;
        map['2'] = invaderUri;
      }
    }
    return Object.keys(map).length > 0 ? map : undefined;
  }, [
    badgeRevision,
    focusedLiveRoom,
    hasInvaderInLiveRoom,
    isLiveStoreMatched,
    matchedLiveRoomState.users,
    mode,
    serverUrl,
  ]);


  // The host owns the reverse fade. Only tab blur tears down an active stage immediately.
  useEffect(() => {
    if (engineError || !worldReady) return;

    if (!isScreenFocused || (!focusedLiveRoom && lastSentLiveRoomKeyRef.current !== null)) {
      lastSentLiveRoomKeyRef.current = null;
      lastSentLiveBadgeMapRef.current = {};
      injectMessage({
        type: 'pauseLiveStage',
        payload: {reason: !isScreenFocused ? 'tab_blur' : 'zoom_out'},
      });
    }
  }, [engineError, worldReady, focusedLiveRoom, isScreenFocused, injectMessage]);

  // Reset live badge diff cache across server/auth-mode changes even when shard/room name match
  useEffect(() => {
    lastSentLiveBadgeMapRef.current = {};
  }, [serverUrl, mode]);

  const scopedLiveRoomKey = focusedLiveRoom
    ? `${mode}|${serverUrl ?? ''}|${shard}:${focusedLiveRoom}`
    : null;

  const trusted = mode === 'demo' || !!matchedLiveRoomState.version?.source;
  const bridge = useRoomFrameBridge({
    hostReady: worldReady && !engineError, isFocused: isScreenFocused, paused,
    active: !!(worldReady && focusedLiveRoom && isScreenFocused && isLiveStoreMatched && !engineError),
    roomName: focusedLiveRoom ?? '', shard, server: serverUrl, mode, authMode: mode, viewId: retryKey, focusId,
    roomState: matchedLiveRoomState, encodedTerrain: matchedLiveTerrain, currentUserId, trusted,
    ownerBadgeMap: liveOwnerBadgeMap, allowFallbackBadges: mode !== 'live' || !serverUrl,
    baseline: liveBaselineTickSeconds, layerOptions: liveLayers, selectedTile: liveSelectedTile,
    send: injectMessage,
    sent: reset => {
      if (!scopedLiveRoomKey) return;
      lastSentLiveRoomKeyRef.current = scopedLiveRoomKey;
      if (!reset) return;
      lastSentLiveBadgeMapRef.current = {...liveOwnerBadgeMap};
    },
    decorations: () => {
      if (!liveLayers.showDecorations || !focusedLiveRoom) return undefined;
      if (mode === 'demo') {
        const demoItems = createDemoRoomDecorations(shard, focusedLiveRoom);
        return demoItems.length > 0 ? demoItems : undefined;
      }
      const loaded = loadedLiveDecorationsRef.current;
      return loaded?.roomKey === `${shard}:${focusedLiveRoom}`
        ? loaded.items : undefined;
    },
  });

  // Lightweight hot-swap live badge sync -> never triggers renderer.applyState
  useEffect(() => {
    if (
      engineError ||
      !worldReady ||
      !scopedLiveRoomKey ||
      lastSentLiveRoomKeyRef.current !== scopedLiveRoomKey ||
      !liveOwnerBadgeMap
    ) {
      return;
    }
    const diff: Record<string, string> = {};
    let hasDiff = false;
    for (const [key, uri] of Object.entries(liveOwnerBadgeMap)) {
      if (typeof uri === 'string' && uri && lastSentLiveBadgeMapRef.current[key] !== uri) {
        diff[key] = uri;
        lastSentLiveBadgeMapRef.current[key] = uri;
        hasDiff = true;
      }
    }
    if (hasDiff) {
      injectMessage({type: 'updateBadges', payload: diff});
    }
  }, [engineError, injectMessage, liveOwnerBadgeMap, scopedLiveRoomKey, worldReady]);

  // Lightweight live selection sync
  useEffect(() => {
    if (
      engineError ||
      !worldReady ||
      !scopedLiveRoomKey ||
      lastSentLiveRoomKeyRef.current !== scopedLiveRoomKey
    ) {
      return;
    }
    injectMessage({type: 'setSelection', payload: liveSelectedTile});
  }, [engineError, injectMessage, liveSelectedTile, scopedLiveRoomKey, worldReady]);

  // Lightweight live layers sync
  useEffect(() => {
    if (
      engineError ||
      !worldReady ||
      !scopedLiveRoomKey ||
      lastSentLiveRoomKeyRef.current !== scopedLiveRoomKey
    ) {
      return;
    }
    injectMessage({type: 'setLayers', payload: liveLayers});
  }, [engineError, injectMessage, liveLayers, scopedLiveRoomKey, worldReady]);

  // Race-safe focused live room decorations fetch & WebView sync
  useEffect(() => {
    if (engineError || !worldReady) return;

    const guard = liveDecorationGuardRef.current;
    if (!focusedLiveRoom || !isScreenFocused) {
      guard.invalidate();
      loadedLiveDecorationsRef.current = null;
      return;
    }

    const plan = resolveRoomDecorationFetchPlan({
      authMode: mode,
      showDecorations: liveLayers.showDecorations,
      serverUrl,
      roomName: focusedLiveRoom,
      shard,
    });

    if (mode === 'demo') {
      guard.invalidate();
      const demoItems =
        liveLayers.showDecorations && plan.roomKey
          ? createDemoRoomDecorations(plan.shard, plan.roomName)
          : [];
      loadedLiveDecorationsRef.current =
        liveLayers.showDecorations && plan.roomKey && demoItems.length > 0
          ? {roomKey: plan.roomKey, items: demoItems}
          : null;
      if (scopedLiveRoomKey && lastSentLiveRoomKeyRef.current === scopedLiveRoomKey) {
        injectMessage({
          type: 'setDecorations',
          payload: {
            roomName: plan.roomName || focusedLiveRoom,
            shard: plan.shard,
            decorations: demoItems,
          },
        });
      }
      return;
    }

    if (!plan.shouldFetch || !plan.roomKey || !serverUrl) {
      guard.invalidate();
      loadedLiveDecorationsRef.current = null;
      if (scopedLiveRoomKey && lastSentLiveRoomKeyRef.current === scopedLiveRoomKey) {
        injectMessage({
          type: 'setDecorations',
          payload: {
            roomName: plan.roomName || focusedLiveRoom,
            shard: plan.shard,
            decorations: [],
          },
        });
      }
      return;
    }

    const tokenSeq = guard.begin(plan.roomKey);
    let cancelled = false;
    const isStale = () => cancelled || !guard.isCurrent(tokenSeq, plan.roomKey);

    void loadRoomDecorationsForWebView({
      serverUrl,
      token,
      roomName: plan.roomName,
      shard: plan.shard,
      isCancelled: isStale,
    }).then(items => {
      if (!items || isStale() || !liveLayersRef.current.showDecorations) {
        return;
      }
      loadedLiveDecorationsRef.current = {
        roomKey: plan.roomKey!,
        items,
      };
      const expectedScopedKey = `${mode}|${serverUrl ?? ''}|${plan.roomKey}`;
      if (lastSentLiveRoomKeyRef.current === expectedScopedKey) {
        injectMessage({
          type: 'setDecorations',
          payload: {
            roomName: plan.roomName,
            shard: plan.shard,
            decorations: items,
          },
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    engineError,
    focusedLiveRoom,
    injectMessage,
    isScreenFocused,
    liveLayers.showDecorations,
    mode,
    serverUrl,
    shard,
    token,
    worldReady,
  ]);

  // Flush queued camera commands once worldReady turns true
  useEffect(() => {
    if (engineError || !worldReady || pendingCommandsRef.current.length === 0) return;
    suppressVisibleWindowInteraction(800);
    const queued = pendingCommandsRef.current.splice(0, pendingCommandsRef.current.length);
    for (const cmd of queued) {
      injectMessage({type: 'worldCameraCommand', payload: cmd});
    }
  }, [engineError, injectMessage, suppressVisibleWindowInteraction, worldReady]);

  const metricsRef = useRef<MetricsHandle>(null);
  const handleWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => {
      const rawData = event.nativeEvent.data;
      const parsed = parseOfficialRendererMessage(rawData, retryKey);
      if (!parsed) {
        setLastBridgeEvent('unparsed');
        return;
      }

      if (parsed.type === 'roomMetrics') {
        metricsRef.current?.update(parsed.metrics);
        return;
      }
      if (parsed.type !== 'frameReceived') setLastBridgeEvent(parsed.type);

      switch (parsed.type) {
        case 'ready': {
          if (parsed.protocol !== 2) {
            reportEngineError('bridge', tCore('stores.liveRoom.protocol'));
            break;
          }
          if (!hasSentInitWorldRef.current) {
            hasSentInitWorldRef.current = true;
            suppressVisibleWindowInteraction(1000);
            setBootStage(prev => advanceSeamlessBootStage(prev, 'bridge_ready'));
            const initPayload = {...latestInitPayloadRef.current};
            const savedViewport = lastViewportContextRef.current;
            if (savedViewport && savedViewport.shard === initPayload.shard) {
              initPayload.initialFocusRoom = focusedLiveRoomRef.current || savedViewport.focusRoom;
              if (Number.isFinite(savedViewport.cellPx) && savedViewport.cellPx > 0) {
                initPayload.initialCellPx = savedViewport.cellPx;
              }
            } else if (focusedLiveRoomRef.current) {
              initPayload.initialFocusRoom = focusedLiveRoomRef.current;
            }
            injectMessage({
              type: 'initWorld',
              payload: initPayload,
            });
          }
          break;
        }

        case 'worldReady': {
          prevWorldSnapshotRef.current = null;
          suppressVisibleWindowInteraction(450);
          setBootStage(prev => advanceSeamlessBootStage(prev, 'world_ready'));
          setWorldReady(true);
          onWorldReady?.();
          break;
        }

        case 'visibleWindowChanged': {
          const win = buildVisibleRoomWindowFromMessage(parsed);
          const centerWx = Math.floor((win.startWx + win.endWx) / 2);
          const centerWy = Math.floor((win.startWy + win.endWy) / 2);
          const winCellPx = win.cellPx;
          if (
            Number.isFinite(centerWx) &&
            Number.isFinite(centerWy) &&
            typeof winCellPx === 'number' &&
            Number.isFinite(winCellPx) &&
            winCellPx > 0
          ) {
            lastViewportContextRef.current = {
              shard: latestInitPayloadRef.current.shard,
              focusRoom: focusedLiveRoomRef.current || formatRoomName(centerWx, centerWy),
              cellPx: winCellPx,
            };
          }
          const gridSig = `${win.startWx}:${win.endWx}:${win.startWy}:${win.endWy}`;
          visibleWindowCenterRef.current = {
            wx: Number.isFinite(centerWx) ? centerWx : 0,
            wy: Number.isFinite(centerWy) ? centerWy : 0,
          };
          const nextTileLod = resolveViewportTileLod(win);
          setViewportTileLod(prev => (prev === nextTileLod ? prev : nextTileLod));
          if (gridSig !== lastVisibleGridSigRef.current) {
            lastVisibleGridSigRef.current = gridSig;
            setVisibleRooms(win.rooms);
          }
          const cameraSig = `${gridSig}:${Math.round(win.cellPx ?? 0)}`;
          if (
            !isScreenFocusedRef.current ||
            !baselineVisibleCameraSigRef.current ||
            Date.now() < ignoreVisibleWindowInteractUntilRef.current
          ) {
            baselineVisibleCameraSigRef.current = cameraSig;
          } else if (cameraSig !== baselineVisibleCameraSigRef.current) {
            baselineVisibleCameraSigRef.current = cameraSig;
            onUserCameraInteract?.();
          }
          onVisibleWindowChange(win);
          break;
        }

        case 'frameReceived':
        case 'firstFrameDrawn':
          bridge.accept(parsed);
          break;
        case 'seamlessFocusChanged': {
          setFocusId(parsed.focusId ?? 0);
          if (parsed.focusedRoom && parsed.cellPx > 0) {
            lastViewportContextRef.current = {
              shard: parsed.shard || latestInitPayloadRef.current.shard,
              focusRoom: parsed.focusedRoom,
              cellPx: parsed.cellPx,
            };
          }
          onSeamlessFocusChanged({
            focusedRoom: parsed.focusedRoom,
            shard: parsed.shard,
            cellPx: parsed.cellPx,
            reason: parsed.reason,
          });
          break;
        }

        case 'worldRoomTap': {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          onWorldRoomTap(parsed.roomName, parsed.wx, parsed.wy);
          break;
        }

        case 'worldRoomDoubleTap': {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          onWorldRoomDoubleTap?.(parsed.roomName, parsed.wx, parsed.wy);
          break;
        }

        case 'tileTap': {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          onSelectTile({x: parsed.x, y: parsed.y}, parsed.roomName);
          break;
        }

        case 'tileImageError': {
          onTileImageError?.(parsed.roomName, parsed.shard);
          break;
        }

        case 'rendererError': {
          reportEngineError('renderer', parsed.message);
          break;
        }

        case 'cameraChanged':
          break;
      }
    },
    [
      bridge.accept, injectMessage, retryKey,
      onSeamlessFocusChanged,
      onSelectTile,
      onTileImageError,
      onUserCameraInteract,
      onVisibleWindowChange,
      onWorldReady,
      onWorldRoomDoubleTap,
      onWorldRoomTap,
      reportEngineError,
      suppressVisibleWindowInteraction,
    ],
  );

  const handleContainerTouchMove = useCallback(() => {
    if (worldReady) {
      onUserCameraInteract?.();
    }
  }, [onUserCameraInteract, worldReady]);

  return (
    <View style={styles.container} onTouchMove={handleContainerTouchMove}>
      {bootState.shouldRenderWebView && preparedHtml ? (
        <WebView<object>
          key={retryKey}
          ref={webViewRef}
          source={{html: preparedHtml, baseUrl: BASE_URL}}
          injectedJavaScriptBeforeContentLoaded={SEAMLESS_BOOT_SCRIPT}
          style={styles.webview}
          originWhitelist={['*']}
          javaScriptEnabled
          domStorageEnabled
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          allowsInlineMediaPlayback
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          setBuiltInZoomControls={false}
          setDisplayZoomControls={false}
          scalesPageToFit={false}
          mixedContentMode="never"
          onLoadStart={() => {
            setLastBridgeEvent(prev => prev ?? 'webview:onLoadStart');
            setBootStage(prev => advanceSeamlessBootStage(prev, 'load_start'));
          }}
          onLoadEnd={() => {
            setLastBridgeEvent(prev =>
              !prev || prev === 'webview:onLoadStart' ? 'webview:onLoadEnd' : prev,
            );
            setBootStage(prev => advanceSeamlessBootStage(prev, 'load_end'));
          }}
          onMessage={handleWebViewMessage}
          onError={evt => {
            const code = evt.nativeEvent?.code;
            const desc =
              evt.nativeEvent?.description || tCore('components.webviews.roomWebViewLoadFailed');
            const domain = evt.nativeEvent?.domain;
            reportEngineError(
              'webview_error',
              `${desc}${code !== undefined ? ` (code=${code})` : ''}${domain ? ` [${domain}]` : ''}`,
            );
          }}
          onHttpError={evt => {
            const status = evt.nativeEvent?.statusCode;
            const url = evt.nativeEvent?.url || '';
            reportEngineError('webview_http', `HTTP ${status} (${url})`);
          }}
          onRenderProcessGone={evt => {
            const didCrash = evt.nativeEvent?.didCrash;
            handleProcessTerminated(
              'render_process_gone',
              tCore('components.webviews.worldRenderProcessGone', {didCrash: String(didCrash)}),
            );
          }}
          onContentProcessDidTerminate={() => {
            handleProcessTerminated(
              'content_process_terminated',
              tCore('components.webviews.worldContentTerminated'),
            );
          }}
        />
      ) : null}

      {liveLayers.showMetrics && focusedLiveRoom && bridge.drawn && !engineError && isScreenFocused && (
        <RoomMetricsHud key={bridge.epoch} ref={metricsRef} top={metricsTop} />
      )}
      {!!focusedLiveRoom && !engineError && !maskVisible && isScreenFocused && (
        <RoomFeedback key={bridge.epoch} mode="seamless" drawn={bridge.drawn} terrain={!!matchedLiveTerrain}
          objects={trusted} source={matchedLiveRoomState.version?.source} />
      )}
      {!engineError && maskVisible ? (
        <Animated.View
          style={[styles.loadingMask, {opacity: overlayOpacity}]}
          pointerEvents="none">
          <View style={styles.loadingBadge}>
            <ActivityIndicator size="small" color="#38BDF8" />
            <Text style={styles.loadingText}>
              {t('components.webviews.worldBooting', {
                stage: getBootStageLabel(bootStage, locale),
              })}
            </Text>
          </View>
        </Animated.View>
      ) : null}

      {engineError ? (
        <View style={styles.errorOverlay}>
          <View style={styles.errorCard}>
            <View style={styles.errorHeaderRow}>
              <View style={styles.errorBadge}>
                <Text style={styles.errorBadgeText}>
                  {t('components.webviews.engineErrorBadge')}
                </Text>
              </View>
              <Text style={styles.errorSourceText}>{engineError.source}</Text>
            </View>
            <Text style={styles.errorTitle}>{t('components.webviews.worldErrorTitle')}</Text>
            <Text style={styles.errorMeta}>
              {t('components.webviews.worldErrorMeta', {
                os: Platform.OS,
                stageLabel: getBootStageLabel(engineError.stage, locale),
                stage: engineError.stage,
                html: htmlContent
                  ? `${Math.round(htmlContent.length / 1024)} KB`
                  : t('components.webviews.worldNotLoaded'),
                lastEvt: lastBridgeEvent ?? t('components.webviews.worldNone'),
              })}
            </Text>
            <ScrollView style={styles.errorDetailScroll} contentContainerStyle={styles.errorDetailContent}>
              <Text selectable style={styles.errorMessageText}>
                {engineError.message}
              </Text>
            </ScrollView>
            {Platform.OS !== 'web' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('components.webviews.worldRetryA11y')}
                onPress={handleRetryEngine}
                style={({pressed}) => [styles.retryBtn, {opacity: pressed ? 0.78 : 1}]}>
                <Text style={styles.retryBtnText}>{t('components.webviews.worldRetryBtn')}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0B0E14',
  },
  webview: {
    flex: 1,
    backgroundColor: '#0B0E14',
  },
  loadingMask: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#0B0E14',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(24, 28, 38, 0.92)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  loadingText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#CBD5E1',
  },
  errorOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#0B0E14',
    paddingHorizontal: 20,
    paddingTop: 148,
    paddingBottom: 112,
    justifyContent: 'center',
  },
  errorCard: {
    borderRadius: 18,
    padding: 16,
    backgroundColor: '#161B26',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.45)',
    gap: 10,
    maxHeight: '100%',
  },
  errorHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  errorBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
  },
  errorBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#F87171',
    letterSpacing: 0.6,
  },
  errorSourceText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94A3B8',
    fontFamily: Platform.select({ios: 'Menlo', android: 'monospace'}),
  },
  errorTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  errorMeta: {
    fontSize: 12,
    lineHeight: 18,
    color: '#94A3B8',
    fontFamily: Platform.select({ios: 'Menlo', android: 'monospace'}),
  },
  errorDetailScroll: {
    maxHeight: 240,
    borderRadius: 10,
    backgroundColor: '#0D1119',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(148, 163, 184, 0.2)',
  },
  errorDetailContent: {
    padding: 12,
  },
  errorMessageText: {
    fontSize: 12,
    lineHeight: 18,
    color: '#FCA5A5',
    fontFamily: Platform.select({ios: 'Menlo', android: 'monospace'}),
  },
  retryBtn: {
    marginTop: 4,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
