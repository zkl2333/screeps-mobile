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
import type {LiveRoomState, NormalizedLiveRoom} from '@core/live-room-state';
import {
  buildInjectBridgeScript,
  parseOfficialRendererMessage,
  prepareOfficialRendererPayload,
  type OfficialRendererInboundMessage,
} from '@core/official-renderer-bridge';
import {LiveRoomCanvas, type LiveRoomCanvasHandle} from '@/components/LiveRoomCanvas';
import type {LiveRoomLayerOptions, LiveRoomTileCoord} from '@/stores/useLiveRoomStore';
import {
  getFallbackBadgeDataUri,
  getOfficialBadgeSnapshot,
  prefetchOfficialBadges,
  subscribeOfficialBadgeCache,
} from '@/utils/official-badge-cache';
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
    const webViewRef = useRef<WebView<object> | null>(null);
    const fallbackCanvasRef = useRef<LiveRoomCanvasHandle | null>(null);

    const [htmlContent, setHtmlContent] = useState<string | null>(null);
    const [webViewReady, setWebViewReady] = useState(false);
    const [maskVisible, setMaskVisible] = useState(true);
    const [fallbackReason, setFallbackReason] = useState<string | null>(
      Platform.OS === 'web' ? 'Web 端使用内置矢量渲染器' : null,
    );
    const [badgeRevision, setBadgeRevision] = useState(0);

    const overlayOpacity = useRef(new Animated.Value(1)).current;
    const fallbackTriggeredRef = useRef(Platform.OS === 'web');
    const hasSentInitialRoomRef = useRef(false);
    const lastSentRoomKeyRef = useRef<string | null>(null);
    const prevGameTimeRef = useRef<number | null>(null);
    const lastTickAtRef = useRef<number>(0);
    const layersRef = useRef(layers);
    layersRef.current = layers;
    const selectedTileRef = useRef(selectedTile);
    selectedTileRef.current = selectedTile;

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

    const triggerFallback = useCallback(
      (reason: string) => {
        if (fallbackTriggeredRef.current) return;
        fallbackTriggeredRef.current = true;
        setFallbackReason(reason);
        onFallback?.(reason);
      },
      [onFallback],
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
            const msg = err instanceof Error ? err.message : '离线渲染器加载失败';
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
        triggerFallback('WebGL 渲染器初始化超时，已自动切换为极速 SVG');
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

    // Push room/frame updates once WebView is ready
    useEffect(() => {
      if (fallbackReason || !webViewReady) return;

      const isRoomSwitch =
        !hasSentInitialRoomRef.current || lastSentRoomKeyRef.current !== roomName;
      const nowMs = Date.now();
      let computedDuration = 0;

      if (isRoomSwitch) {
        prevGameTimeRef.current = gameTime;
        lastTickAtRef.current = nowMs;
        computedDuration = 0;
      } else if (typeof tickDurationSeconds === 'number') {
        computedDuration = Math.max(0, tickDurationSeconds);
        prevGameTimeRef.current = gameTime;
        lastTickAtRef.current = nowMs;
      } else if (
        gameTime !== null &&
        prevGameTimeRef.current !== null &&
        gameTime > prevGameTimeRef.current &&
        gameTime - prevGameTimeRef.current <= 2
      ) {
        const elapsedSec = lastTickAtRef.current > 0 ? (nowMs - lastTickAtRef.current) / 1000 : 1;
        computedDuration = Math.max(0.25, Math.min(3.2, elapsedSec));
        prevGameTimeRef.current = gameTime;
        lastTickAtRef.current = nowMs;
      } else if (gameTime !== prevGameTimeRef.current) {
        prevGameTimeRef.current = gameTime;
        lastTickAtRef.current = nowMs;
        computedDuration = 0;
      }

      const payload = prepareOfficialRendererPayload({
        roomName: resolvedRoomName,
        shard: resolvedShard,
        roomState,
        encodedTerrain: terrainEncoded,
        currentUserId,
        ownerBadgeMap,
        allowFallbackBadges: authMode !== 'live' || !serverUrl,
        tickDuration: computedDuration,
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

      injectMessage({type: msgType, payload});
    }, [
      authMode,
      currentUserId,
      fallbackReason,
      gameTime,
      injectMessage,
      ownerBadgeMap,
      resolvedRoomName,
      resolvedShard,
      roomName,
      roomState,
      serverUrl,
      terrainEncoded,
      tickDurationSeconds,
      webViewReady,
    ]);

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
            triggerFallback(`WebGL 渲染异常（${parsed.message}），已自动切换为极速 SVG`);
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
              const desc = evt.nativeEvent?.description || 'WebView 加载失败';
              triggerFallback(`WebGL 容器错误（${desc}），已自动切换为极速 SVG`);
            }}
            onRenderProcessGone={() => {
              triggerFallback('WebView 渲染进程终止，已自动切换为极速 SVG');
            }}
            onContentProcessDidTerminate={() => {
              triggerFallback('WebView 内容进程终止，已自动切换为极速 SVG');
            }}
          />
        ) : null}

        {maskVisible ? (
          <Animated.View
            style={[styles.loadingMask, {opacity: overlayOpacity}]}
            pointerEvents="none">
            <View style={styles.loadingBadge}>
              <ActivityIndicator size="small" color="#38BDF8" />
              <Text style={styles.loadingText}>正在启动官方 WebGL 渲染器…</Text>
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
