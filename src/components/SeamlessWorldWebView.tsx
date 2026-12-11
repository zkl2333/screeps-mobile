import * as Haptics from 'expo-haptics';
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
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
  isInvaderUser,
  isSourceKeeperUser,
  resolveOfficialBadgeUsername,
  shouldFetchOfficialBadge,
} from '@core/badge';
import {resolveWebViewBadgeUri} from '@core/badge-cache';
import {t as tCore, type SupportedLocale} from '@core/i18n';
import {
  createEmptyLiveRoomState,
  selectActiveRoomFrameData,
  type LiveRoomState,
} from '@core/live-room-state';
import {
  buildInjectBridgeScript,
  parseOfficialRendererMessage,
  prepareOfficialRendererPayload,
  type OfficialRendererInboundMessage,
  type SeamlessFocusChangeReason,
  type SeamlessWorldCameraCommand,
} from '@core/official-renderer-bridge';
import type {RoomMap2Data} from '@core/room-map2';
import {
  resolveRoomDecorationFetchPlan,
  RoomDecorationRequestGuard,
  type NormalizedRoomDecorationItem,
} from '@core/room-decorations';
import {
  createRoomTickDurationEstimatorState,
  estimateNextTickDuration,
  resolveShardBaselineTickSeconds,
} from '@core/room-tick-duration';
import {SEAMLESS_DEFAULT_CELL_PX} from '@core/seamless-map';
import {
  advanceSeamlessBootStage,
  buildVisibleRoomWindowFromMessage,
  computeWorldDataDelta,
  resolveOfficialTileBaseUrl,
  resolveSeamlessWebViewBootState,
  type SeamlessBootStage,
  type SeamlessWorldSyncState,
} from '@core/seamless-world-sync';
import {WebViewRecoveryGuard} from '@core/webview-recovery';
import {formatRoomName, type VisibleRoomWindow, type WorldBounds} from '@core/world-coords';
import type {MapRoomStat, MapRoomUser, WorldMapDisplayMode} from '@core/world-map';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import type {LiveRoomLayerOptions, LiveRoomTileCoord} from '@/stores/useLiveRoomStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {mapRoomKey} from '@/stores/useWorldMapStore';
import {
  getFallbackBadgeDataUri,
  getOfficialBadgeSnapshot,
  prefetchOfficialBadges,
  subscribeOfficialBadgeCache,
} from '@/utils/official-badge-cache';
import {loadRoomDecorationsForWebView} from '@/utils/official-decoration-cache';
import {loadOfficialRendererHtml} from '@/utils/official-renderer-html';
import {useServerMapTileBaseUrl} from '@/utils/server-capabilities';

const INIT_TIMEOUT_MS = 12_000;
const BASE_URL = 'https://screeps.local/';
const MAX_BADGE_PREFETCH_PER_WINDOW = 64;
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
  displayMode: WorldMapDisplayMode;
  roomsByKey: Record<string, MapRoomStat>;
  usersById: Record<string, MapRoomUser>;
  terrainsByKey: Record<string, string>;
  roomMap2ByKey: Record<string, RoomMap2Data>;
  statsMaxByMode: Partial<Record<WorldMapDisplayMode, number>>;
  selectedRoomName: string | null;
  showPlayerUnits?: boolean;
  showMapVisuals?: boolean;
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
  liveGameTime: number | null;
  liveSelectedTile: LiveRoomTileCoord | null;
  liveLayers: LiveRoomLayerOptions;

  onVisibleWindowChange: (window: VisibleRoomWindow) => void;
  onUserCameraInteract?: () => void;
  onSeamlessFocusChanged: (event: SeamlessFocusChangeEvent) => void;
  onWorldRoomTap: (roomName: string, wx: number, wy: number) => void;
  onWorldRoomDoubleTap?: (roomName: string, wx: number, wy: number) => void;
  onSelectTile: (tile: LiveRoomTileCoord, roomName?: string) => void;
  onTileImageError?: (roomName: string, shard?: string) => void;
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
    roomsByKey,
    usersById,
    terrainsByKey,
    roomMap2ByKey,
    statsMaxByMode,
    selectedRoomName,
    showPlayerUnits = true,
    showMapVisuals = true,
    highlightClaimableRooms = true,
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
    liveGameTime,
    liveSelectedTile,
    liveLayers,
    onVisibleWindowChange,
    onUserCameraInteract,
    onSeamlessFocusChanged,
    onWorldRoomTap,
    onWorldRoomDoubleTap,
    onSelectTile,
    onTileImageError,
    onWorldReady,
    onEngineError,
  },
  ref,
) {
  const {t, locale} = useAppTranslation();
  const webViewRef = useRef<WebView<object> | null>(null);

  const [htmlContent, setHtmlContent] = useState<string | null>(null);
  const [hasActivatedWebView, setHasActivatedWebView] = useState<boolean>(isScreenFocused);
  const [worldReady, setWorldReady] = useState(false);
  const [maskVisible, setMaskVisible] = useState(true);
  const [bootStage, setBootStage] = useState<SeamlessBootStage>('loading_html');
  const [lastBridgeEvent, setLastBridgeEvent] = useState<string | null>(null);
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
  const [badgeRevision, setBadgeRevision] = useState(0);
  const [visibleRooms, setVisibleRooms] = useState<string[]>([]);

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
  const hadActiveLiveStageRef = useRef(false);
  const liveTickEstimatorRef = useRef(createRoomTickDurationEstimatorState());
  const lastSentLiveTerrainRef = useRef<string | null>(null);
  const lastSentLiveVisualRef = useRef<string>('');
  const lastSentLiveObjectCountRef = useRef<number>(0);
  const lastSentLiveBadgeMapRef = useRef<Record<string, string>>({});
  const liveDecorationGuardRef = useRef(new RoomDecorationRequestGuard());
  const loadedLiveDecorationsRef = useRef<{
    roomKey: string;
    items: NormalizedRoomDecorationItem[];
  } | null>(null);
  const liveLayersRef = useRef(liveLayers);
  liveLayersRef.current = liveLayers;
  const liveSelectedTileRef = useRef(liveSelectedTile);
  liveSelectedTileRef.current = liveSelectedTile;

  const shardInfos = useOverviewStore(s => s.overview?.shardInfos);
  const liveBaselineTickSeconds = useMemo(() => {
    if (mode === 'demo') return 1.5;
    return resolveShardBaselineTickSeconds(shardInfos, shard);
  }, [mode, shard, shardInfos]);

  const customMapTileBaseUrl = useServerMapTileBaseUrl(serverUrl, token, mode);

  const tileBaseUrl = useMemo(
    () => resolveOfficialTileBaseUrl(serverUrl, mode, shard, customMapTileBaseUrl),
    [customMapTileBaseUrl, mode, serverUrl, shard],
  );

  const effectiveMapVisual = showMapVisuals ? mapVisual : null;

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
    isDark,
    showDecorations: liveLayers.showDecorations,
    showPlayerUnits,
    showMapVisuals,
    highlightClaimableRooms,
    mapVisual: effectiveMapVisual,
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
    isDark,
    showDecorations: liveLayers.showDecorations,
    showPlayerUnits,
    showMapVisuals,
    highlightClaimableRooms,
    mapVisual: effectiveMapVisual,
  };

  const preparedHtml = useMemo(() => {
    if (!htmlContent) return null;
    const inlineBootTag = `<script>${SEAMLESS_INLINE_BOOT_JS}</script>`;
    if (htmlContent.includes('<head>')) {
      return htmlContent.replace('<head>', `<head>${inlineBootTag}`);
    }
    return `${inlineBootTag}${htmlContent}`;
  }, [htmlContent]);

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
    hadActiveLiveStageRef.current = false;
    liveTickEstimatorRef.current = createRoomTickDurationEstimatorState();
    lastSentLiveTerrainRef.current = null;
    lastSentLiveVisualRef.current = '';
    lastSentLiveObjectCountRef.current = 0;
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

  // Collect owner usernames for currently visible rooms (+ selected room) to throttle badge fetches
  const visibleOwnerUsernames = useMemo(() => {
    const names = new Set<string>();
    const addRoomOwner = (roomName: string) => {
      const stat = roomsByKey[mapRoomKey(shard, roomName)];
      if (!stat?.ownerUserId) return;
      const uid = stat.ownerUserId;
      const user = usersById[uid];
      if (isSourceKeeperUser(uid, user?.username)) return;
      const badgeUsername = resolveOfficialBadgeUsername(uid, user?.username);
      if (badgeUsername && shouldFetchOfficialBadge(uid, badgeUsername)) {
        names.add(badgeUsername);
      }
    };

    if (selectedRoomName) {
      addRoomOwner(selectedRoomName);
    }
    for (let i = 0; i < visibleRooms.length && names.size < MAX_BADGE_PREFETCH_PER_WINDOW; i++) {
      addRoomOwner(visibleRooms[i]);
    }
    return Array.from(names);
  }, [roomsByKey, selectedRoomName, shard, usersById, visibleRooms]);

  // Subscribe to shared official badge cache so disk hydration & cross-screen loads refresh world/room badges
  useEffect(() => {
    return subscribeOfficialBadgeCache(() => {
      setBadgeRevision(n => n + 1);
    });
  }, []);

  // Prefetch official player badge SVGs for visible world owners in live mode (bounded concurrency)
  useEffect(() => {
    if (engineError || mode !== 'live' || !serverUrl || visibleOwnerUsernames.length === 0) {
      return;
    }
    let cancelled = false;
    void prefetchOfficialBadges({
      serverUrl,
      token,
      usernames: visibleOwnerUsernames,
      concurrency: 4,
      isCancelled: () => cancelled,
    });
    return () => {
      cancelled = true;
    };
  }, [engineError, mode, serverUrl, token, visibleOwnerUsernames]);

  // Build world badge URI map:
  // - In live mode: only include cached official SVGs, or fallback after explicit fetch failure (never flash fake badges while loading).
  // - In demo / non-live mode: use procedural fallbacks immediately.
  const badgesByUsername = useMemo(() => {
    void badgeRevision;
    const map: Record<string, string> = {};
    const hasServerUrl = Boolean(serverUrl);
    const invaderSnapshot =
      mode === 'live' && serverUrl ? getOfficialBadgeSnapshot(serverUrl, 'Invader') : null;
    const invaderUri = resolveWebViewBadgeUri({
      mode,
      hasServerUrl,
      canFetchOfficial: true,
      cacheStatus: invaderSnapshot?.status ?? 'idle',
      officialDataUri: invaderSnapshot?.dataUri ?? null,
      getFallbackUri: () => getFallbackBadgeDataUri('Invader'),
    });
    if (invaderUri) {
      map.Invader = invaderUri;
      map['2'] = invaderUri;
    }

    for (const [uid, user] of Object.entries(usersById)) {
      if (!user || isSourceKeeperUser(uid, user.username)) continue;
      if (isInvaderUser(uid, user.username)) {
        if (invaderUri) {
          map.Invader = invaderUri;
          map['2'] = invaderUri;
        }
        continue;
      }
      const uname = typeof user.username === 'string' ? user.username.trim() : '';
      if (!uname) continue;
      const canFetch = shouldFetchOfficialBadge(uid, uname);
      const snapshot =
        mode === 'live' && serverUrl && canFetch
          ? getOfficialBadgeSnapshot(serverUrl, uname)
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
      shard,
      bounds,
      displayMode,
      statsMax: statsMaxByMode,
      selectedRoomName,
      currentUserId,
      tileBaseUrl,
      isDark,
      showDecorations: liveLayers.showDecorations,
      showPlayerUnits,
      showMapVisuals,
      highlightClaimableRooms,
      mapVisual: effectiveMapVisual,
      roomsByKey,
      usersById,
      terrainsByKey,
      roomMap2ByKey,
      badgesByUsername,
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
    highlightClaimableRooms,
    injectMessage,
    isDark,
    liveLayers.showDecorations,
    roomMap2ByKey,
    roomsByKey,
    selectedRoomName,
    serverUrl,
    shard,
    showMapVisuals,
    showPlayerUnits,
    statsMaxByMode,
    terrainsByKey,
    tileBaseUrl,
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
    for (const [uid, user] of Object.entries(matchedLiveRoomState.users ?? {})) {
      if (isSourceKeeperUser(uid, user?.username)) continue;
      const badgeUsername = resolveOfficialBadgeUsername(uid, user?.username);
      if (badgeUsername && shouldFetchOfficialBadge(uid, badgeUsername)) {
        usernames.add(badgeUsername);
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
    void badgeRevision;
    if (mode !== 'live' || !serverUrl || !focusedLiveRoom || !isLiveStoreMatched) {
      return undefined;
    }
    const map: Record<string, string> = {};
    for (const [uid, user] of Object.entries(matchedLiveRoomState.users ?? {})) {
      if (isSourceKeeperUser(uid, user?.username)) continue;
      const badgeUsername = resolveOfficialBadgeUsername(uid, user?.username);
      if (!badgeUsername || !shouldFetchOfficialBadge(uid, badgeUsername)) continue;
      const snapshot = getOfficialBadgeSnapshot(serverUrl, badgeUsername);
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
      const invaderSnapshot = getOfficialBadgeSnapshot(serverUrl, 'Invader');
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

  const liveOwnerBadgeMapRef = useRef(liveOwnerBadgeMap);
  liveOwnerBadgeMapRef.current = liveOwnerBadgeMap;

  // Synchronize live WebGL stage: pause immediately on zoom_out or tab_blur, push setRoom / updateFrame when matched
  useEffect(() => {
    if (engineError || !worldReady) return;

    if (!focusedLiveRoom || !isScreenFocused) {
      if (hadActiveLiveStageRef.current || lastSentLiveRoomKeyRef.current !== null) {
        hadActiveLiveStageRef.current = false;
        lastSentLiveRoomKeyRef.current = null;
        liveTickEstimatorRef.current = createRoomTickDurationEstimatorState();
        lastSentLiveTerrainRef.current = null;
        lastSentLiveVisualRef.current = '';
        lastSentLiveObjectCountRef.current = 0;
        lastSentLiveBadgeMapRef.current = {};
        injectMessage({
          type: 'pauseLiveStage',
          payload: {reason: !focusedLiveRoom ? 'zoom_out' : 'tab_blur'},
        });
      }
      return;
    }

    if (!isLiveStoreMatched) {
      return;
    }

    const objectCount = Object.keys(matchedLiveRoomState.objects ?? {}).length;
    const hasValidTerrain =
      typeof matchedLiveTerrain === 'string' && matchedLiveTerrain.length === 2500;
    const hasRenderableData = Boolean(
      hasValidTerrain || matchedLiveRoomState.gameTime !== null || objectCount > 0,
    );
    if (!hasRenderableData) {
      return;
    }

    // In live mode, wait for first WS frame (or fallback REST snapshot) before bootstrapping empty stage
    if (mode === 'live' && matchedLiveRoomState.gameTime === null && objectCount === 0 && !hasValidTerrain) {
      return;
    }

    const roomKey = `${shard}:${focusedLiveRoom}`;
    const isRoomSwitch = lastSentLiveRoomKeyRef.current !== roomKey;
    const nowMs = Date.now();
    const effectiveGameTime = matchedLiveRoomState.gameTime ?? liveGameTime;
    const estimated = estimateNextTickDuration(liveTickEstimatorRef.current, {
      roomKey,
      gameTime: effectiveGameTime,
      nowMs,
      baselineSeconds: liveBaselineTickSeconds,
      isReset: isRoomSwitch,
    });

    const currentVisual =
      typeof matchedLiveRoomState.visual === 'string' ? matchedLiveRoomState.visual : '';
    const terrainChanged = hasValidTerrain && matchedLiveTerrain !== lastSentLiveTerrainRef.current;
    const visualChanged = currentVisual !== lastSentLiveVisualRef.current;
    const objectsBootstrapped = lastSentLiveObjectCountRef.current === 0 && objectCount > 0;

    if (
      !isRoomSwitch &&
      estimated.isSameTick &&
      !terrainChanged &&
      !visualChanged &&
      !objectsBootstrapped
    ) {
      return;
    }

    liveTickEstimatorRef.current = estimated.state;

    const currentBadges = liveOwnerBadgeMapRef.current;
    const effectiveRoomState =
      matchedLiveRoomState.gameTime === null && effectiveGameTime !== null
        ? {...matchedLiveRoomState, gameTime: effectiveGameTime}
        : matchedLiveRoomState;
    const payload = prepareOfficialRendererPayload({
      roomName: focusedLiveRoom,
      shard,
      roomState: effectiveRoomState,
      encodedTerrain: matchedLiveTerrain,
      currentUserId,
      ownerBadgeMap: currentBadges,
      allowFallbackBadges: mode !== 'live' || !serverUrl,
      tickDuration: estimated.tickDuration,
      layerOptions: liveLayersRef.current,
      selectedTile: liveSelectedTileRef.current,
      isReset: isRoomSwitch,
    });

    hadActiveLiveStageRef.current = true;
    lastSentLiveRoomKeyRef.current = roomKey;
    lastSentLiveTerrainRef.current = hasValidTerrain ? matchedLiveTerrain : null;
    lastSentLiveVisualRef.current = currentVisual;
    lastSentLiveObjectCountRef.current = objectCount;
    if (isRoomSwitch) {
      lastSentLiveBadgeMapRef.current = {};
    }
    if (currentBadges) {
      for (const [k, v] of Object.entries(currentBadges)) {
        lastSentLiveBadgeMapRef.current[k] = v;
      }
    }
    injectMessage({type: isRoomSwitch ? 'setRoom' : 'updateFrame', payload});

    if (isRoomSwitch) {
      const loaded = loadedLiveDecorationsRef.current;
      if (
        liveLayersRef.current.showDecorations &&
        loaded &&
        loaded.roomKey === roomKey &&
        loaded.items.length > 0
      ) {
        injectMessage({
          type: 'setDecorations',
          payload: {
            roomName: focusedLiveRoom,
            shard,
            decorations: loaded.items,
          },
        });
      }
    }
  }, [
    currentUserId,
    engineError,
    focusedLiveRoom,
    injectMessage,
    isLiveStoreMatched,
    isScreenFocused,
    liveBaselineTickSeconds,
    liveGameTime,
    matchedLiveRoomState,
    matchedLiveTerrain,
    mode,
    serverUrl,
    shard,
    worldReady,
  ]);

  // Lightweight hot-swap live badge sync -> never triggers renderer.applyState
  useEffect(() => {
    if (
      engineError ||
      !worldReady ||
      !focusedLiveRoom ||
      lastSentLiveRoomKeyRef.current !== `${shard}:${focusedLiveRoom}` ||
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
  }, [engineError, focusedLiveRoom, injectMessage, liveOwnerBadgeMap, shard, worldReady]);

  // Lightweight live selection sync
  useEffect(() => {
    if (
      engineError ||
      !worldReady ||
      !focusedLiveRoom ||
      lastSentLiveRoomKeyRef.current !== `${shard}:${focusedLiveRoom}`
    ) {
      return;
    }
    injectMessage({type: 'setSelection', payload: liveSelectedTile});
  }, [engineError, focusedLiveRoom, injectMessage, liveSelectedTile, shard, worldReady]);

  // Lightweight live layers sync
  useEffect(() => {
    if (
      engineError ||
      !worldReady ||
      !focusedLiveRoom ||
      lastSentLiveRoomKeyRef.current !== `${shard}:${focusedLiveRoom}`
    ) {
      return;
    }
    injectMessage({type: 'setLayers', payload: liveLayers});
  }, [engineError, focusedLiveRoom, injectMessage, liveLayers, shard, worldReady]);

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

    if (!plan.shouldFetch || !plan.roomKey || !serverUrl) {
      guard.invalidate();
      loadedLiveDecorationsRef.current = null;
      if (lastSentLiveRoomKeyRef.current === `${shard}:${focusedLiveRoom}`) {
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
      if (lastSentLiveRoomKeyRef.current === plan.roomKey) {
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

  const handleWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => {
      const rawData = event.nativeEvent.data;
      const parsed = parseOfficialRendererMessage(rawData);
      if (!parsed) {
        const preview = typeof rawData === 'string' ? rawData.slice(0, 120) : String(rawData);
        setLastBridgeEvent(`unparsed:${preview}`);
        return;
      }

      setLastBridgeEvent(parsed.type);

      switch (parsed.type) {
        case 'ready': {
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

        case 'seamlessFocusChanged': {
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
      injectMessage,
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
                <Text style={styles.errorBadgeText}>ENGINE ERROR</Text>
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
