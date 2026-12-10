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
import {ActivityIndicator, Animated, Platform, StyleSheet, Text, View} from 'react-native';
import {WebView, type WebViewMessageEvent} from 'react-native-webview';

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
import {SEAMLESS_DEFAULT_CELL_PX} from '@core/seamless-map';
import {
  buildVisibleRoomWindowFromMessage,
  computeWorldDataDelta,
  resolveOfficialTileBaseUrl,
  type SeamlessWorldSyncState,
} from '@core/seamless-world-sync';
import type {VisibleRoomWindow, WorldBounds} from '@core/world-coords';
import type {MapRoomStat, MapRoomUser, WorldMapDisplayMode} from '@core/world-map';
import {WorldMapCanvas, type WorldMapCanvasHandle} from '@/components/WorldMapCanvas';
import type {LiveRoomLayerOptions, LiveRoomTileCoord} from '@/stores/useLiveRoomStore';
import {mapRoomKey} from '@/stores/useWorldMapStore';
import {
  getCachedOfficialBadgeMap,
  getCachedOfficialBadgeUri,
  getFallbackBadgeDataUri,
  prefetchOfficialBadges,
} from '@/utils/official-badge-cache';
import {loadOfficialRendererHtml} from '@/utils/official-renderer-html';

const INIT_TIMEOUT_MS = 8_000;
const BASE_URL = 'https://screeps.local/';
const MAX_BADGE_PREFETCH_PER_WINDOW = 64;
const SEAMLESS_BOOT_SCRIPT = "window.__SCREEPS_HOST_MODE__ = 'seamlessWorld'; true;";
const EMPTY_LIVE_STATE = createEmptyLiveRoomState();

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
  onSeamlessFocusChanged: (event: SeamlessFocusChangeEvent) => void;
  onWorldRoomTap: (roomName: string, wx: number, wy: number) => void;
  onWorldRoomDoubleTap?: (roomName: string, wx: number, wy: number) => void;
  onSelectTile: (tile: LiveRoomTileCoord, roomName?: string) => void;
  onTileImageError?: (roomName: string) => void;
  onFallback?: (reason: string) => void;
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
    onSeamlessFocusChanged,
    onWorldRoomTap,
    onWorldRoomDoubleTap,
    onSelectTile,
    onTileImageError,
    onFallback,
  },
  ref,
) {
  const webViewRef = useRef<WebView<object> | null>(null);
  const fallbackCanvasRef = useRef<WorldMapCanvasHandle | null>(null);

  const [htmlContent, setHtmlContent] = useState<string | null>(null);
  const [worldReady, setWorldReady] = useState(false);
  const [maskVisible, setMaskVisible] = useState(true);
  const [fallbackReason, setFallbackReason] = useState<string | null>(
    Platform.OS === 'web' ? 'Web 端使用兼容地图画布' : null,
  );
  const [badgeRevision, setBadgeRevision] = useState(0);
  const [visibleRooms, setVisibleRooms] = useState<string[]>([]);

  const overlayOpacity = useRef(new Animated.Value(1)).current;
  const fallbackTriggeredRef = useRef(Platform.OS === 'web');
  const hasSentInitWorldRef = useRef(false);
  const prevWorldSnapshotRef = useRef<SeamlessWorldSyncState | null>(null);
  const pendingCommandsRef = useRef<SeamlessWorldCameraCommand[]>([]);
  const lastVisibleGridSigRef = useRef('');

  // Live room sync refs
  const lastSentLiveRoomKeyRef = useRef<string | null>(null);
  const hadActiveLiveStageRef = useRef(false);
  const prevLiveGameTimeRef = useRef<number | null>(null);
  const lastLiveTickAtRef = useRef<number>(0);
  const liveLayersRef = useRef(liveLayers);
  liveLayersRef.current = liveLayers;
  const liveSelectedTileRef = useRef(liveSelectedTile);
  liveSelectedTileRef.current = liveSelectedTile;

  const tileBaseUrl = useMemo(
    () => resolveOfficialTileBaseUrl(serverUrl, mode, shard),
    [mode, serverUrl, shard],
  );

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
  };

  const triggerFallback = useCallback(
    (reason: string) => {
      if (fallbackTriggeredRef.current) return;
      fallbackTriggeredRef.current = true;
      setFallbackReason(reason);
      onFallback?.(reason);
    },
    [onFallback],
  );

  const injectMessage = useCallback((message: OfficialRendererInboundMessage) => {
    const wv = webViewRef.current;
    if (!wv) return;
    wv.injectJavaScript(buildInjectBridgeScript(message));
  }, []);

  const sendCameraCommand = useCallback(
    (command: SeamlessWorldCameraCommand) => {
      if (fallbackReason) {
        if (command.action === 'focusRoom') {
          fallbackCanvasRef.current?.focusRoom(
            command.roomName,
            command.cellPx,
            command.animate,
          );
        } else if (command.action === 'zoomBy') {
          fallbackCanvasRef.current?.zoomBy(command.factor);
        }
        return;
      }

      if (!worldReady) {
        // Keep only the most recent camera command queued during cold boot
        pendingCommandsRef.current = [command];
        return;
      }

      injectMessage({type: 'worldCameraCommand', payload: command});
    },
    [fallbackReason, injectMessage, worldReady],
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

  // Load shared offline bundled HTML asset once
  useEffect(() => {
    if (fallbackReason) return;
    let cancelled = false;
    void loadOfficialRendererHtml()
      .then(html => {
        if (!cancelled) {
          setHtmlContent(html);
        }
      })
      .catch(err => {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : '世界地图离线渲染器加载失败';
          triggerFallback(msg);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [fallbackReason, triggerFallback]);

  // Startup timeout guard -> smooth fallback to WorldMapCanvas
  useEffect(() => {
    if (fallbackReason || worldReady || !htmlContent) return;
    const timer = setTimeout(() => {
      triggerFallback('无缝世界渲染器启动超时，已自动切换为兼容视图');
    }, INIT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [fallbackReason, htmlContent, triggerFallback, worldReady]);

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
      const user = usersById[stat.ownerUserId];
      const uname = typeof user?.username === 'string' ? user.username.trim() : '';
      if (uname && uname !== '2' && uname !== '3') {
        names.add(uname);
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

  // Prefetch official player badge SVGs for visible world owners in live mode (bounded concurrency)
  useEffect(() => {
    if (fallbackReason || mode !== 'live' || !serverUrl || visibleOwnerUsernames.length === 0) {
      return;
    }
    let cancelled = false;
    void prefetchOfficialBadges({
      serverUrl,
      token,
      usernames: visibleOwnerUsernames,
      concurrency: 4,
      isCancelled: () => cancelled,
      onBadgeLoaded: () => {
        setBadgeRevision(n => n + 1);
      },
    });
    return () => {
      cancelled = true;
    };
  }, [fallbackReason, mode, serverUrl, token, visibleOwnerUsernames]);

  // Build world badge URI map (official cached SVG preferred; procedural fallback for immediate display & demo)
  const badgesByUsername = useMemo(() => {
    void badgeRevision;
    const map: Record<string, string> = {};
    for (const [uid, user] of Object.entries(usersById)) {
      if (uid === '2' || uid === '3' || !user) continue;
      const uname = typeof user.username === 'string' ? user.username.trim() : '';
      if (!uname) continue;
      const officialUri =
        mode === 'live' && serverUrl ? getCachedOfficialBadgeUri(serverUrl, uname) : null;
      if (officialUri) {
        map[uname] = officialUri;
      } else if (user.badge) {
        const fallbackUri = getFallbackBadgeDataUri(uname, user.badge);
        if (fallbackUri) {
          map[uname] = fallbackUri;
        }
      }
    }
    return map;
  }, [badgeRevision, mode, serverUrl, usersById]);

  // Incremental world data sync -> never serialize the full world on every render
  useEffect(() => {
    if (fallbackReason || !worldReady) return;

    const nextSnapshot: SeamlessWorldSyncState = {
      shard,
      bounds,
      displayMode,
      statsMax: statsMaxByMode,
      selectedRoomName,
      currentUserId,
      tileBaseUrl,
      isDark,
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
    fallbackReason,
    injectMessage,
    isDark,
    roomMap2ByKey,
    roomsByKey,
    selectedRoomName,
    shard,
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

  // Prefetch official badges for users present inside the focused live room
  useEffect(() => {
    if (fallbackReason || !focusedLiveRoom || !isLiveStoreMatched || mode !== 'live' || !serverUrl) {
      return;
    }
    const usernames: string[] = [];
    for (const [uid, user] of Object.entries(matchedLiveRoomState.users ?? {})) {
      if (uid === '2' || uid === '3') continue;
      const uname = typeof user?.username === 'string' ? user.username.trim() : '';
      if (uname) usernames.push(uname);
    }
    if (usernames.length === 0) return;

    let cancelled = false;
    void prefetchOfficialBadges({
      serverUrl,
      token,
      usernames,
      concurrency: 4,
      isCancelled: () => cancelled,
      onBadgeLoaded: () => {
        setBadgeRevision(n => n + 1);
      },
    });
    return () => {
      cancelled = true;
    };
  }, [
    fallbackReason,
    focusedLiveRoom,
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
    const usernames: string[] = [];
    for (const [uid, user] of Object.entries(matchedLiveRoomState.users ?? {})) {
      if (uid === '2' || uid === '3') continue;
      const uname = typeof user?.username === 'string' ? user.username.trim() : '';
      if (uname) usernames.push(uname);
    }
    const map = getCachedOfficialBadgeMap(serverUrl, usernames);
    return Object.keys(map).length > 0 ? map : undefined;
  }, [badgeRevision, focusedLiveRoom, isLiveStoreMatched, matchedLiveRoomState.users, mode, serverUrl]);

  // Synchronize live WebGL stage: pause immediately on zoom_out or tab_blur, push setRoom / updateFrame when matched
  useEffect(() => {
    if (fallbackReason || !worldReady) return;

    if (!focusedLiveRoom || !isScreenFocused) {
      if (hadActiveLiveStageRef.current || lastSentLiveRoomKeyRef.current !== null) {
        hadActiveLiveStageRef.current = false;
        lastSentLiveRoomKeyRef.current = null;
        prevLiveGameTimeRef.current = null;
        lastLiveTickAtRef.current = 0;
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

    const hasRenderableData = Boolean(
      matchedLiveTerrain ||
        matchedLiveRoomState.gameTime !== null ||
        Object.keys(matchedLiveRoomState.objects).length > 0,
    );
    if (!hasRenderableData) {
      return;
    }

    const roomKey = `${shard}:${focusedLiveRoom}`;
    const isRoomSwitch = lastSentLiveRoomKeyRef.current !== roomKey;
    const nowMs = Date.now();
    const effectiveGameTime = matchedLiveRoomState.gameTime ?? liveGameTime;
    let computedDuration = 0;

    if (isRoomSwitch) {
      prevLiveGameTimeRef.current = effectiveGameTime;
      lastLiveTickAtRef.current = nowMs;
      computedDuration = 0;
    } else if (
      effectiveGameTime !== null &&
      prevLiveGameTimeRef.current !== null &&
      effectiveGameTime > prevLiveGameTimeRef.current &&
      effectiveGameTime - prevLiveGameTimeRef.current <= 2
    ) {
      const elapsedSec =
        lastLiveTickAtRef.current > 0 ? (nowMs - lastLiveTickAtRef.current) / 1000 : 1;
      computedDuration = Math.max(0.25, Math.min(3.2, elapsedSec));
      prevLiveGameTimeRef.current = effectiveGameTime;
      lastLiveTickAtRef.current = nowMs;
    } else if (effectiveGameTime !== prevLiveGameTimeRef.current) {
      prevLiveGameTimeRef.current = effectiveGameTime;
      lastLiveTickAtRef.current = nowMs;
      computedDuration = 0;
    }

    const payload = prepareOfficialRendererPayload({
      roomName: focusedLiveRoom,
      shard,
      roomState: matchedLiveRoomState,
      encodedTerrain: matchedLiveTerrain,
      currentUserId,
      ownerBadgeMap: liveOwnerBadgeMap,
      tickDuration: computedDuration,
      layerOptions: liveLayersRef.current,
      selectedTile: liveSelectedTileRef.current,
      isReset: isRoomSwitch,
    });

    hadActiveLiveStageRef.current = true;
    lastSentLiveRoomKeyRef.current = roomKey;
    injectMessage({type: isRoomSwitch ? 'setRoom' : 'updateFrame', payload});
  }, [
    currentUserId,
    fallbackReason,
    focusedLiveRoom,
    injectMessage,
    isLiveStoreMatched,
    isScreenFocused,
    liveGameTime,
    liveOwnerBadgeMap,
    matchedLiveRoomState,
    matchedLiveTerrain,
    shard,
    worldReady,
  ]);

  // Lightweight live selection sync
  useEffect(() => {
    if (
      fallbackReason ||
      !worldReady ||
      !focusedLiveRoom ||
      lastSentLiveRoomKeyRef.current !== `${shard}:${focusedLiveRoom}`
    ) {
      return;
    }
    injectMessage({type: 'setSelection', payload: liveSelectedTile});
  }, [fallbackReason, focusedLiveRoom, injectMessage, liveSelectedTile, shard, worldReady]);

  // Lightweight live layers sync
  useEffect(() => {
    if (
      fallbackReason ||
      !worldReady ||
      !focusedLiveRoom ||
      lastSentLiveRoomKeyRef.current !== `${shard}:${focusedLiveRoom}`
    ) {
      return;
    }
    injectMessage({type: 'setLayers', payload: liveLayers});
  }, [fallbackReason, focusedLiveRoom, injectMessage, liveLayers, shard, worldReady]);

  // Flush queued camera commands once worldReady turns true
  useEffect(() => {
    if (fallbackReason || !worldReady || pendingCommandsRef.current.length === 0) return;
    const queued = pendingCommandsRef.current.splice(0, pendingCommandsRef.current.length);
    for (const cmd of queued) {
      injectMessage({type: 'worldCameraCommand', payload: cmd});
    }
  }, [fallbackReason, injectMessage, worldReady]);

  const handleWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => {
      const parsed = parseOfficialRendererMessage(event.nativeEvent.data);
      if (!parsed) return;

      switch (parsed.type) {
        case 'ready': {
          if (!hasSentInitWorldRef.current) {
            hasSentInitWorldRef.current = true;
            injectMessage({
              type: 'initWorld',
              payload: {...latestInitPayloadRef.current},
            });
          }
          break;
        }

        case 'worldReady': {
          prevWorldSnapshotRef.current = null;
          setWorldReady(true);
          break;
        }

        case 'visibleWindowChanged': {
          const win = buildVisibleRoomWindowFromMessage(parsed);
          const gridSig = `${win.startWx}:${win.endWx}:${win.startWy}:${win.endWy}`;
          if (gridSig !== lastVisibleGridSigRef.current) {
            lastVisibleGridSigRef.current = gridSig;
            setVisibleRooms(win.rooms);
          }
          onVisibleWindowChange(win);
          break;
        }

        case 'seamlessFocusChanged': {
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

        case 'rendererError': {
          triggerFallback(`无缝世界渲染异常（${parsed.message}），已自动切换为兼容视图`);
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
      onVisibleWindowChange,
      onWorldRoomDoubleTap,
      onWorldRoomTap,
      triggerFallback,
    ],
  );

  if (fallbackReason) {
    return (
      <WorldMapCanvas
        ref={fallbackCanvasRef}
        shard={shard}
        serverUrl={serverUrl}
        token={token}
        mode={mode}
        currentUserId={currentUserId}
        bounds={bounds}
        displayMode={displayMode}
        roomsByKey={roomsByKey}
        usersById={usersById}
        terrainsByKey={terrainsByKey}
        roomMap2ByKey={roomMap2ByKey}
        statsMaxByMode={statsMaxByMode}
        selectedRoomName={selectedRoomName}
        initialFocusRoom={initialFocusRoom}
        onSelectRoom={roomName => onWorldRoomTap(roomName, 0, 0)}
        onVisibleWindowChange={onVisibleWindowChange}
        onTileImageError={onTileImageError}
      />
    );
  }

  return (
    <View style={styles.container}>
      {htmlContent ? (
        <WebView<object>
          ref={webViewRef}
          source={{html: htmlContent, baseUrl: BASE_URL}}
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
          onMessage={handleWebViewMessage}
          onError={evt => {
            const desc = evt.nativeEvent?.description || 'WebView 加载失败';
            triggerFallback(`世界地图容器错误（${desc}），已自动切换为兼容视图`);
          }}
          onRenderProcessGone={() => {
            triggerFallback('世界地图渲染进程终止，已自动切换为兼容视图');
          }}
          onContentProcessDidTerminate={() => {
            triggerFallback('世界地图内容进程终止，已自动切换为兼容视图');
          }}
        />
      ) : null}

      {maskVisible ? (
        <Animated.View
          style={[styles.loadingMask, {opacity: overlayOpacity}]}
          pointerEvents="none">
          <View style={styles.loadingBadge}>
            <ActivityIndicator size="small" color="#38BDF8" />
            <Text style={styles.loadingText}>正在启动无缝世界引擎…</Text>
          </View>
        </Animated.View>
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
});
