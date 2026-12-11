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
  isSourceKeeperUser,
  resolveOfficialBadgeUsername,
  shouldFetchOfficialBadge,
} from '@core/badge';
import {resolveWebViewBadgeUri} from '@core/badge-cache';
import {t as tCore} from '@core/i18n';
import type {LiveRoomState, NormalizedLiveRoom} from '@core/live-room-state';
import {
  buildInjectBridgeScript,
  parseOfficialRendererMessage,
  prepareOfficialRendererPayload,
  type OfficialRendererInboundMessage,
} from '@core/official-renderer-bridge';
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
import {WebViewRecoveryGuard} from '@core/webview-recovery';
import {LiveRoomCanvas, type LiveRoomCanvasHandle} from '@/components/LiveRoomCanvas';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import type {LiveRoomLayerOptions, LiveRoomTileCoord} from '@/stores/useLiveRoomStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {
  getFallbackBadgeDataUri,
  getOfficialBadgeSnapshot,
  prefetchOfficialBadges,
  subscribeOfficialBadgeCache,
} from '@/utils/official-badge-cache';
import {loadRoomDecorationsForWebView} from '@/utils/official-decoration-cache';
import {loadOfficialRendererHtml} from '@/utils/official-renderer-html';

const INIT_TIMEOUT_MS = 6_000;
const BASE_URL = 'https://screeps.local/';

export interface OfficialRoomWebViewProps {
  roomName: string;
  rawRoomName?: string;
  shard?: string;
  terrainEncoded: string | null;
  roomState: LiveRoomState;
  normalized: NormalizedLiveRoom;
  gameTime: number | null;
  currentUserId: string | null;
  selectedTile: LiveRoomTileCoord | null;
  layers: LiveRoomLayerOptions;
  tickDurationSeconds?: number;
  serverUrl?: string;
  token?: string | null;
  authMode?: 'live' | 'demo' | 'unauthenticated';
  onSelectTile: (tile: LiveRoomTileCoord) => void;
  onFallback?: (reason: string) => void;
}

export const OfficialRoomWebView = forwardRef<LiveRoomCanvasHandle, OfficialRoomWebViewProps>(
  function OfficialRoomWebView(
    {
      roomName,
      rawRoomName,
      shard = '',
      terrainEncoded,
      roomState,
      normalized,
      gameTime,
      currentUserId,
      selectedTile,
      layers,
      tickDurationSeconds,
      serverUrl,
      token,
      authMode = 'demo',
      onSelectTile,
      onFallback,
    },
    ref,
  ) {
    const {t} = useAppTranslation();
    const webViewRef = useRef<WebView<object> | null>(null);
    const fallbackCanvasRef = useRef<LiveRoomCanvasHandle | null>(null);

    const [htmlContent, setHtmlContent] = useState<string | null>(null);
    const [webViewKey, setWebViewKey] = useState(0);
    const [webViewReady, setWebViewReady] = useState(false);
    const [maskVisible, setMaskVisible] = useState(true);
    const [fallbackReason, setFallbackReason] = useState<string | null>(
      Platform.OS === 'web' ? tCore('components.webviews.roomWebFallback') : null,
    );
    const [badgeRevision, setBadgeRevision] = useState(0);

    const overlayOpacity = useRef(new Animated.Value(1)).current;
    const recoveryGuardRef = useRef(new WebViewRecoveryGuard());
    const fallbackTriggeredRef = useRef(Platform.OS === 'web');
    const hasSentInitialRoomRef = useRef(false);
    const lastSentRoomKeyRef = useRef<string | null>(null);
    const tickEstimatorRef = useRef(createRoomTickDurationEstimatorState());
    const lastSentTerrainRef = useRef<string | null>(null);
    const lastSentVisualRef = useRef<string>('');
    const lastSentObjectCountRef = useRef<number>(0);
    const lastSentBadgeMapRef = useRef<Record<string, string>>({});
    const decorationGuardRef = useRef(new RoomDecorationRequestGuard());
    const loadedDecorationsRef = useRef<{
      roomKey: string;
      items: NormalizedRoomDecorationItem[];
    } | null>(null);
    const layersRef = useRef(layers);
    layersRef.current = layers;
    const selectedTileRef = useRef(selectedTile);
    selectedTileRef.current = selectedTile;

    const shardInfos = useOverviewStore(s => s.overview?.shardInfos);

    const resolvedRoomName = useMemo(() => {
      if (rawRoomName && rawRoomName.trim()) return rawRoomName.trim().toUpperCase();
      const parts = String(roomName ?? '').split(':');
      return (parts[parts.length - 1] ?? '').trim().toUpperCase();
    }, [rawRoomName, roomName]);

    const resolvedShard = useMemo(() => {
      if (shard && shard.trim()) return shard.trim();
      const parts = String(roomName ?? '').split(':');
      return parts.length > 1 ? parts[0].trim() : '';
    }, [roomName, shard]);

    const baselineTickSeconds = useMemo(() => {
      if (authMode === 'demo') return 1.5;
      return resolveShardBaselineTickSeconds(shardInfos, resolvedShard);
    }, [authMode, resolvedShard, shardInfos]);

    const triggerFallback = useCallback(
      (reason: string) => {
        if (fallbackTriggeredRef.current) return;
        fallbackTriggeredRef.current = true;
        setFallbackReason(reason);
        onFallback?.(reason);
      },
      [onFallback],
    );

    const handleProcessTerminated = useCallback(
      (reason: string) => {
        if (fallbackTriggeredRef.current) return;
        const decision = recoveryGuardRef.current.recordTerminationAndDecide();
        if (decision.shouldRecover) {
          console.warn(
            `[OfficialRoomWebView] WebView process terminated; auto-recovering (${decision.attemptCountInWindow}/${decision.maxRecoveries})`,
          );
          hasSentInitialRoomRef.current = false;
          lastSentRoomKeyRef.current = null;
          tickEstimatorRef.current = createRoomTickDurationEstimatorState();
          lastSentTerrainRef.current = null;
          lastSentVisualRef.current = '';
          lastSentObjectCountRef.current = 0;
          lastSentBadgeMapRef.current = {};
          decorationGuardRef.current.invalidate();
          loadedDecorationsRef.current = null;
          overlayOpacity.setValue(1);
          setWebViewReady(false);
          setMaskVisible(true);
          setWebViewKey(k => k + 1);
          return;
        }
        triggerFallback(reason);
      },
      [overlayOpacity, triggerFallback],
    );

    // Load offline bundled HTML asset once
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
            const msg =
              err instanceof Error ? err.message : tCore('components.webviews.roomOfflineLoadFailed');
            triggerFallback(msg);
          }
        });
      return () => {
        cancelled = true;
      };
    }, [fallbackReason, triggerFallback]);

    // 6-second WebGL init timeout -> automatic smooth downgrade to SVG
    useEffect(() => {
      if (fallbackReason || webViewReady || !htmlContent) return;
      const timer = setTimeout(() => {
        triggerFallback(tCore('components.webviews.roomInitTimeout'));
      }, INIT_TIMEOUT_MS);
      return () => clearTimeout(timer);
    }, [fallbackReason, htmlContent, triggerFallback, webViewReady]);

    // Fade out loading overlay once WebView reports ready
    useEffect(() => {
      if (!webViewReady) return;
      Animated.timing(overlayOpacity, {
        toValue: 0,
        duration: 220,
        useNativeDriver: true,
      }).start(({finished}) => {
        if (finished) setMaskVisible(false);
      });
    }, [overlayOpacity, webViewReady]);

    const hasInvaderInRoom = useMemo(() => {
      if (roomState.users?.['2']) return true;
      for (const obj of Object.values(roomState.objects ?? {})) {
        if (obj?.user === '2') return true;
      }
      return false;
    }, [roomState.objects, roomState.users]);

    // Subscribe to shared badge cache so hydration and cross-surface fetches refresh room badges
    useEffect(() => {
      return subscribeOfficialBadgeCache(() => {
        setBadgeRevision(n => n + 1);
      });
    }, []);

    // Prefetch official player badge SVGs in live mode
    useEffect(() => {
      if (authMode !== 'live' || !serverUrl) return;
      const usernames = new Set<string>();
      for (const [uid, user] of Object.entries(roomState.users ?? {})) {
        if (isSourceKeeperUser(uid, user?.username)) continue;
        const badgeUsername = resolveOfficialBadgeUsername(uid, user?.username);
        if (badgeUsername && shouldFetchOfficialBadge(uid, badgeUsername)) {
          usernames.add(badgeUsername);
        }
      }
      if (hasInvaderInRoom) {
        usernames.add('Invader');
      }
      if (usernames.size === 0) return;

      let cancelled = false;
      void prefetchOfficialBadges({
        serverUrl,
        token,
        usernames,
        isCancelled: () => cancelled,
      });

      return () => {
        cancelled = true;
      };
    }, [authMode, hasInvaderInRoom, roomState.users, serverUrl, token]);

    const ownerBadgeMap = useMemo(() => {
      void badgeRevision;
      if (authMode !== 'live' || !serverUrl) return undefined;
      const map: Record<string, string> = {};
      for (const [uid, user] of Object.entries(roomState.users ?? {})) {
        if (isSourceKeeperUser(uid, user?.username)) continue;
        const badgeUsername = resolveOfficialBadgeUsername(uid, user?.username);
        if (!badgeUsername || !shouldFetchOfficialBadge(uid, badgeUsername)) continue;
        const snapshot = getOfficialBadgeSnapshot(serverUrl, badgeUsername);
        const uri = resolveWebViewBadgeUri({
          mode: authMode,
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
        const invaderUri = hasInvaderInRoom
          ? resolveWebViewBadgeUri({
              mode: authMode,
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
    }, [authMode, badgeRevision, hasInvaderInRoom, roomState.users, serverUrl]);

    const ownerBadgeMapRef = useRef(ownerBadgeMap);
    ownerBadgeMapRef.current = ownerBadgeMap;

    const injectMessage = useCallback((message: OfficialRendererInboundMessage) => {
      const wv = webViewRef.current;
      if (!wv) return;
      wv.injectJavaScript(buildInjectBridgeScript(message));
    }, []);

    // Expose LiveRoomCanvasHandle methods identically for WebGL and SVG fallback
    useImperativeHandle(
      ref,
      () => ({
        zoomBy: (factor: number) => {
          if (fallbackReason) {
            fallbackCanvasRef.current?.zoomBy(factor);
            return;
          }
          if (!webViewReady) return;
          injectMessage({type: 'cameraCommand', payload: {action: 'zoomBy', factor}});
        },
        resetFit: (animate = true) => {
          if (fallbackReason) {
            fallbackCanvasRef.current?.resetFit(animate);
            return;
          }
          if (!webViewReady) return;
          injectMessage({type: 'cameraCommand', payload: {action: 'reset', animate}});
        },
        focusTile: (x: number, y: number, zoomMultiplier = 2.6) => {
          if (fallbackReason) {
            fallbackCanvasRef.current?.focusTile(x, y, zoomMultiplier);
            return;
          }
          if (!webViewReady) return;
          injectMessage({
            type: 'cameraCommand',
            payload: {action: 'focusTile', x, y, zoomMultiplier},
          });
        },
      }),
      [fallbackReason, injectMessage, webViewReady],
    );

    // Push room/frame updates once WebView is ready (strictly decoupled from async badge fetches)
    useEffect(() => {
      if (fallbackReason || !webViewReady) return;

      const isRoomSwitch =
        !hasSentInitialRoomRef.current || lastSentRoomKeyRef.current !== roomName;
      const objectCount = Object.keys(roomState.objects ?? {}).length;
      const hasValidTerrain =
        typeof terrainEncoded === 'string' && terrainEncoded.length === 2500;

      // In live mode before first WS frame arrives and without cached terrain, avoid pushing an empty shell
      if (
        authMode === 'live' &&
        gameTime === null &&
        objectCount === 0 &&
        !hasValidTerrain &&
        !isRoomSwitch
      ) {
        return;
      }

      const nowMs = Date.now();
      const effectiveGameTime = roomState.gameTime ?? gameTime;
      const estimated = estimateNextTickDuration(tickEstimatorRef.current, {
        roomKey: roomName,
        gameTime: effectiveGameTime,
        nowMs,
        baselineSeconds: baselineTickSeconds,
        explicitSeconds: typeof tickDurationSeconds === 'number' ? tickDurationSeconds : undefined,
        isReset: isRoomSwitch,
      });

      const currentVisual = typeof roomState.visual === 'string' ? roomState.visual : '';
      const terrainChanged = hasValidTerrain && terrainEncoded !== lastSentTerrainRef.current;
      const visualChanged = currentVisual !== lastSentVisualRef.current;
      const objectsBootstrapped = lastSentObjectCountRef.current === 0 && objectCount > 0;

      // Never re-push same-tick frame with tickDuration=0 unless terrain/visual arrived or objects first appeared
      if (
        !isRoomSwitch &&
        estimated.isSameTick &&
        !terrainChanged &&
        !visualChanged &&
        !objectsBootstrapped
      ) {
        return;
      }

      tickEstimatorRef.current = estimated.state;

      const currentBadges = ownerBadgeMapRef.current;
      const effectiveRoomState =
        roomState.gameTime === null && effectiveGameTime !== null
          ? {...roomState, gameTime: effectiveGameTime}
          : roomState;
      const payload = prepareOfficialRendererPayload({
        roomName: resolvedRoomName,
        shard: resolvedShard,
        roomState: effectiveRoomState,
        encodedTerrain: terrainEncoded,
        currentUserId,
        ownerBadgeMap: currentBadges,
        allowFallbackBadges: authMode !== 'live' || !serverUrl,
        tickDuration: estimated.tickDuration,
        layerOptions: layersRef.current,
        selectedTile: selectedTileRef.current,
        isReset: isRoomSwitch,
      });

      const msgType = !hasSentInitialRoomRef.current
        ? 'init'
        : isRoomSwitch
          ? 'setRoom'
          : 'updateFrame';
      hasSentInitialRoomRef.current = true;
      lastSentRoomKeyRef.current = roomName;
      lastSentTerrainRef.current = hasValidTerrain ? terrainEncoded : null;
      lastSentVisualRef.current = currentVisual;
      lastSentObjectCountRef.current = objectCount;
      if (isRoomSwitch) {
        lastSentBadgeMapRef.current = {};
      }
      if (currentBadges) {
        for (const [k, v] of Object.entries(currentBadges)) {
          lastSentBadgeMapRef.current[k] = v;
        }
      }

      injectMessage({type: msgType, payload});

      if (isRoomSwitch) {
        const activeKey = `${resolvedShard}:${resolvedRoomName}`;
        const loaded = loadedDecorationsRef.current;
        if (
          layersRef.current.showDecorations &&
          loaded &&
          loaded.roomKey === activeKey &&
          loaded.items.length > 0
        ) {
          injectMessage({
            type: 'setDecorations',
            payload: {
              roomName: resolvedRoomName,
              shard: resolvedShard,
              decorations: loaded.items,
            },
          });
        }
      }
    }, [
      authMode,
      baselineTickSeconds,
      currentUserId,
      fallbackReason,
      gameTime,
      injectMessage,
      resolvedRoomName,
      resolvedShard,
      roomName,
      roomState,
      serverUrl,
      terrainEncoded,
      tickDurationSeconds,
      webViewReady,
    ]);

    // Lightweight hot-swap badge sync -> never triggers renderer.applyState or interrupts tweens
    useEffect(() => {
      if (fallbackReason || !webViewReady || !hasSentInitialRoomRef.current || !ownerBadgeMap) {
        return;
      }
      const diff: Record<string, string> = {};
      let hasDiff = false;
      for (const [key, uri] of Object.entries(ownerBadgeMap)) {
        if (typeof uri === 'string' && uri && lastSentBadgeMapRef.current[key] !== uri) {
          diff[key] = uri;
          lastSentBadgeMapRef.current[key] = uri;
          hasDiff = true;
        }
      }
      if (hasDiff) {
        injectMessage({type: 'updateBadges', payload: diff});
      }
    }, [fallbackReason, injectMessage, ownerBadgeMap, webViewReady]);

    // Lightweight selection sync
    useEffect(() => {
      if (fallbackReason || !webViewReady || !hasSentInitialRoomRef.current) return;
      injectMessage({type: 'setSelection', payload: selectedTile});
    }, [fallbackReason, injectMessage, selectedTile, webViewReady]);

    // Lightweight layer sync
    useEffect(() => {
      if (fallbackReason || !webViewReady || !hasSentInitialRoomRef.current) return;
      injectMessage({type: 'setLayers', payload: layers});
    }, [fallbackReason, injectMessage, layers, webViewReady]);

    // Race-safe room decorations fetch & WebView injection (skipped when disabled or non-live)
    useEffect(() => {
      if (fallbackReason) return;

      const plan = resolveRoomDecorationFetchPlan({
        authMode,
        showDecorations: layers.showDecorations,
        serverUrl,
        roomName: resolvedRoomName,
        shard: resolvedShard,
      });

      const guard = decorationGuardRef.current;

      if (!plan.shouldFetch || !plan.roomKey || !serverUrl) {
        guard.invalidate();
        loadedDecorationsRef.current = null;
        if (webViewReady && hasSentInitialRoomRef.current && plan.roomName) {
          injectMessage({
            type: 'setDecorations',
            payload: {
              roomName: plan.roomName,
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
        if (!items || isStale() || !layersRef.current.showDecorations) {
          return;
        }
        loadedDecorationsRef.current = {
          roomKey: plan.roomKey!,
          items,
        };
        if (webViewReady && hasSentInitialRoomRef.current) {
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
      authMode,
      fallbackReason,
      injectMessage,
      layers.showDecorations,
      resolvedRoomName,
      resolvedShard,
      serverUrl,
      token,
      webViewReady,
    ]);

    const handleWebViewMessage = useCallback(
      (event: WebViewMessageEvent) => {
        const parsed = parseOfficialRendererMessage(event.nativeEvent.data);
        if (!parsed) return;

        switch (parsed.type) {
          case 'ready':
            setWebViewReady(true);
            break;
          case 'tileTap':
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onSelectTile({x: parsed.x, y: parsed.y});
            break;
          case 'rendererError':
            triggerFallback(
              tCore('components.webviews.roomRendererError', {message: parsed.message}),
            );
            break;
          case 'cameraChanged':
            break;
        }
      },
      [onSelectTile, triggerFallback],
    );

    if (fallbackReason) {
      return (
        <LiveRoomCanvas
          ref={fallbackCanvasRef}
          roomName={roomName}
          terrainEncoded={terrainEncoded}
          normalized={normalized}
          gameTime={gameTime}
          currentUserId={currentUserId}
          selectedTile={selectedTile}
          layers={layers}
          onSelectTile={onSelectTile}
        />
      );
    }

    return (
      <View style={styles.container}>
        {htmlContent ? (
          <WebView<object>
            key={webViewKey}
            ref={webViewRef}
            source={{html: htmlContent, baseUrl: BASE_URL}}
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
              const desc =
                evt.nativeEvent?.description || tCore('components.webviews.roomWebViewLoadFailed');
              triggerFallback(tCore('components.webviews.roomContainerError', {desc}));
            }}
            onRenderProcessGone={() => {
              handleProcessTerminated(tCore('components.webviews.roomRenderProcessGone'));
            }}
            onContentProcessDidTerminate={() => {
              handleProcessTerminated(tCore('components.webviews.roomContentTerminated'));
            }}
          />
        ) : null}

        {maskVisible ? (
          <Animated.View
            style={[styles.loadingMask, {opacity: overlayOpacity}]}
            pointerEvents="none">
            <View style={styles.loadingBadge}>
              <ActivityIndicator size="small" color="#38BDF8" />
              <Text style={styles.loadingText}>{t('components.webviews.roomBooting')}</Text>
            </View>
          </Animated.View>
        ) : null}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0D1017',
  },
  webview: {
    flex: 1,
    backgroundColor: '#0D1017',
  },
  loadingMask: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#0D1017',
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
