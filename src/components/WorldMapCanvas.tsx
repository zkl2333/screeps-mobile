import {Image} from 'expo-image';
import * as Haptics from 'expo-haptics';
import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {LayoutChangeEvent, Platform, StyleSheet, Text, View} from 'react-native';
import {Gesture, GestureDetector} from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, {Line, Rect} from 'react-native-svg';
import {scheduleOnRN} from 'react-native-worklets';

import {formatNumber} from '@core/format';
import {
  clampCameraToBounds,
  computeCameraToCenterRoom,
  computeVisibleRoomWindow,
  DEFAULT_TILE_SCALE,
  MAX_TILE_SCALE,
  MIN_TILE_SCALE,
  parseRoomName,
  screenPointToRoomCoords,
  worldCoordToAxisNumber,
  type MapCamera,
  type MapViewport,
  type RoomSectorKind,
  type VisibleRoomWindow,
  type WorldBounds,
} from '@core/world-coords';
import {
  buildOfficialMapTileUrl,
  getHeatColor,
  getMineralColor,
  getPlayerColor,
  isZoneActive,
  type MapRoomStat,
  type MapRoomUser,
  type WorldMapDisplayMode,
} from '@core/world-map';
import {PlayerBadge} from '@/components/PlayerBadge';
import {RoomTerrainThumb} from '@/components/RoomTerrainThumb';
import {mapRoomKey} from '@/stores/useWorldMapStore';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

export interface WorldMapCanvasHandle {
  focusRoom: (roomName: string, targetScale?: number, animate?: boolean) => boolean;
  zoomBy: (factor: number) => void;
}

interface WorldMapCanvasProps {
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
  statsMaxByMode: Partial<Record<WorldMapDisplayMode, number>>;
  selectedRoomName: string | null;
  initialFocusRoom: string;
  onSelectRoom: (roomName: string) => void;
  onVisibleWindowChange: (window: VisibleRoomWindow) => void;
}

interface RenderSnapshot {
  window: VisibleRoomWindow;
  tileSize: number;
}

function resolveTileTint(params: {
  displayMode: WorldMapDisplayMode;
  stat: MapRoomStat | undefined;
  sectorKind: RoomSectorKind;
  currentUserId: string | null;
  statsMax: number;
  nowMs: number;
}): {
  fill: string;
  borderColor?: string;
  badgeText?: string;
  badgeColor?: string;
} {
  const {displayMode, stat, sectorKind, currentUserId, statsMax, nowMs} = params;

  if (stat?.status === 'closed') {
    return {fill: 'rgba(10, 12, 16, 0.88)'};
  }

  const isMe = Boolean(stat?.ownerUserId && currentUserId && stat.ownerUserId === currentUserId);
  const isNovice = isZoneActive(stat?.noviceUntil, nowMs);
  const isRespawn = isZoneActive(stat?.respawnUntil, nowMs);
  const zoneBorder = isNovice ? '#34C759' : isRespawn ? '#FFD60A' : undefined;

  if (displayMode === 'owner0') {
    if (sectorKind === 'highway') {
      return {fill: 'rgba(42, 48, 58, 0.56)', borderColor: zoneBorder};
    }
    if (sectorKind === 'center') {
      return {fill: 'rgba(147, 51, 234, 0.28)', borderColor: zoneBorder};
    }
    if (sectorKind === 'sk') {
      return {fill: 'rgba(217, 119, 6, 0.22)', borderColor: zoneBorder};
    }
    if (stat?.ownerUserId) {
      const baseColor = getPlayerColor(stat.ownerUserId, isMe);
      const alpha = stat.isClaimed ? (isMe ? '66' : '52') : '2B';
      return {
        fill: `${baseColor}${alpha}`,
        borderColor: zoneBorder ?? (isMe ? '#30D158' : baseColor),
      };
    }
    return {fill: 'rgba(30, 34, 42, 0.14)', borderColor: zoneBorder};
  }

  if (displayMode === 'claim0') {
    if (sectorKind === 'highway') {
      return {fill: 'rgba(34, 39, 48, 0.62)', borderColor: zoneBorder};
    }
    if (sectorKind === 'center' || sectorKind === 'sk') {
      return {fill: 'rgba(120, 53, 15, 0.34)', borderColor: zoneBorder};
    }
    if (stat?.isClaimed) {
      return {
        fill: isMe ? 'rgba(48, 209, 88, 0.44)' : 'rgba(255, 69, 58, 0.38)',
        borderColor: zoneBorder ?? (isMe ? '#30D158' : '#FF453A'),
      };
    }
    if (stat?.isReserved) {
      return {
        fill: 'rgba(255, 159, 10, 0.34)',
        borderColor: zoneBorder ?? '#FF9F0A',
      };
    }
    return {
      fill: isNovice
        ? 'rgba(52, 199, 89, 0.22)'
        : isRespawn
          ? 'rgba(255, 214, 10, 0.22)'
          : 'rgba(56, 189, 248, 0.22)',
      borderColor: zoneBorder ?? 'rgba(56, 189, 248, 0.65)',
    };
  }

  if (displayMode === 'minerals0') {
    if (sectorKind === 'highway') {
      return {fill: 'rgba(32, 37, 45, 0.62)', borderColor: zoneBorder};
    }
    if (stat?.mineral?.type) {
      const mColor = getMineralColor(stat.mineral.type);
      return {
        fill: `${mColor}4D`,
        borderColor: zoneBorder ?? mColor,
        badgeText: stat.mineral.type,
        badgeColor: mColor,
      };
    }
    return {fill: 'rgba(28, 32, 38, 0.22)', borderColor: zoneBorder};
  }

  if (displayMode === 'power0') {
    const powerVal = stat?.metrics.power0 ?? 0;
    if (sectorKind === 'highway') {
      return {
        fill: powerVal > 10 ? 'rgba(255, 55, 95, 0.56)' : 'rgba(255, 69, 58, 0.34)',
        borderColor: powerVal > 10 ? '#FF375F' : 'rgba(255, 69, 58, 0.6)',
        badgeText: powerVal > 10 ? formatNumber(powerVal) : undefined,
        badgeColor: '#FF375F',
      };
    }
    if (sectorKind === 'center') {
      return {
        fill: 'rgba(191, 90, 242, 0.48)',
        borderColor: '#BF5AF2',
        badgeText: '传送门',
        badgeColor: '#BF5AF2',
      };
    }
    if (sectorKind === 'sk') {
      return {
        fill: 'rgba(255, 159, 10, 0.30)',
        borderColor: 'rgba(255, 159, 10, 0.65)',
      };
    }
    if (powerVal > 0) {
      return {
        fill: 'rgba(255, 55, 95, 0.28)',
        borderColor: '#FF375F',
      };
    }
    return {fill: 'rgba(24, 28, 36, 0.36)', borderColor: zoneBorder};
  }

  if (displayMode === 'energyHarvested8' || displayMode === 'energyControl8') {
    const metricVal = stat?.metrics[displayMode] ?? 0;
    const heat = getHeatColor(metricVal, statsMax, displayMode);
    if (heat) {
      return {
        fill: heat,
        borderColor: zoneBorder,
        badgeText: formatNumber(metricVal),
        badgeColor: displayMode === 'energyHarvested8' ? '#F59E0B' : '#38BDF8',
      };
    }
    if (sectorKind === 'highway') {
      return {fill: 'rgba(30, 34, 42, 0.54)', borderColor: zoneBorder};
    }
    return {fill: 'rgba(24, 28, 36, 0.32)', borderColor: zoneBorder};
  }

  return {fill: 'rgba(30, 34, 42, 0.2)', borderColor: zoneBorder};
}

interface RoomTileProps {
  roomName: string;
  left: number;
  top: number;
  size: number;
  sectorKind: RoomSectorKind;
  tileUrl: string | null;
  encodedTerrain: string | null;
  renderSvgTerrain: boolean;
  displayMode: WorldMapDisplayMode;
  stat: MapRoomStat | undefined;
  owner: MapRoomUser | undefined;
  currentUserId: string | null;
  statsMax: number;
  selected: boolean;
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  nowMs: number;
  isDark: boolean;
}

const RoomTile = memo(function RoomTile({
  roomName,
  left,
  top,
  size,
  sectorKind,
  tileUrl,
  encodedTerrain,
  renderSvgTerrain,
  displayMode,
  stat,
  owner,
  currentUserId,
  statsMax,
  selected,
  serverUrl,
  token,
  mode,
  nowMs,
  isDark,
}: RoomTileProps) {
  const visual = resolveTileTint({
    displayMode,
    stat,
    sectorKind,
    currentUserId,
    statsMax,
    nowMs,
  });

  const isClosed = stat?.status === 'closed';
  const showDetailBadge = size >= 78 && displayMode === 'owner0' && Boolean(stat?.isClaimed && owner);
  const showRclPill =
    size >= 60 &&
    (displayMode === 'owner0' || displayMode === 'claim0') &&
    Boolean(stat?.isClaimed && stat.ownerLevel > 0);
  const showReservedTag =
    size >= 66 &&
    (displayMode === 'owner0' || displayMode === 'claim0') &&
    Boolean(stat?.isReserved);
  const showRoomLabel = size >= 62;
  const isNovice = isZoneActive(stat?.noviceUntil, nowMs);
  const isRespawn = isZoneActive(stat?.respawnUntil, nowMs);

  const groundBg = isClosed
    ? '#0B0D12'
    : sectorKind === 'highway'
      ? isDark
        ? '#1A1E26'
        : '#353C49'
      : isDark
        ? '#262A32'
        : '#444A54';

  return (
    <View
      style={[
        styles.tile,
        {
          left,
          top,
          width: size,
          height: size,
          backgroundColor: groundBg,
          borderColor: selected
            ? '#FFFFFF'
            : visual.borderColor ?? 'rgba(255, 255, 255, 0.08)',
          borderWidth: selected ? 2.2 : isNovice || isRespawn ? 1.4 : StyleSheet.hairlineWidth,
          zIndex: selected ? 20 : 1,
        },
      ]}>
      {!isClosed && tileUrl ? (
        <Image
          source={{uri: tileUrl}}
          cachePolicy="memory-disk"
          recyclingKey={tileUrl}
          contentFit="fill"
          transition={120}
          style={StyleSheet.absoluteFill}
        />
      ) : !isClosed && renderSvgTerrain && encodedTerrain ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <RoomTerrainThumb
            encodedTerrain={encodedTerrain}
            showOverlayDots={false}
            showRclBadge={false}
            borderRadius={0}
            style={styles.terrainFill}
          />
        </View>
      ) : null}

      <View style={[StyleSheet.absoluteFill, {backgroundColor: visual.fill}]} pointerEvents="none" />

      {showRoomLabel ? (
        <View style={styles.roomNamePill} pointerEvents="none">
          <Text
            style={[
              styles.roomNameText,
              {fontSize: size >= 92 ? 10 : 8.5},
            ]}
            numberOfLines={1}>
            {roomName}
          </Text>
        </View>
      ) : null}

      {showDetailBadge && owner ? (
        <View style={styles.centerBadgeWrap} pointerEvents="none">
          <PlayerBadge
            username={owner.username}
            badge={owner.badge}
            serverUrl={serverUrl}
            token={token}
            mode={mode}
            size={Math.min(34, Math.max(20, Math.round(size * 0.28)))}
          />
        </View>
      ) : null}

      {visual.badgeText ? (
        <View style={styles.centerPillWrap} pointerEvents="none">
          <View
            style={[
              styles.centerMetricPill,
              {
                backgroundColor: 'rgba(12, 14, 20, 0.84)',
                borderColor: visual.badgeColor ?? 'rgba(255,255,255,0.28)',
              },
            ]}>
            <Text
              style={[
                styles.centerMetricText,
                {color: visual.badgeColor ?? '#FFFFFF', fontSize: size >= 84 ? 11 : 9.5},
              ]}
              numberOfLines={1}>
              {visual.badgeText}
            </Text>
          </View>
        </View>
      ) : null}

      {showRclPill && stat ? (
        <View style={styles.bottomRightPill} pointerEvents="none">
          <Text style={styles.bottomRightText}>R{stat.ownerLevel}</Text>
        </View>
      ) : showReservedTag ? (
        <View style={styles.bottomRightPill} pointerEvents="none">
          <Text style={[styles.bottomRightText, {color: '#FFD60A'}]}>预订</Text>
        </View>
      ) : isNovice && size >= 68 ? (
        <View style={styles.bottomRightPill} pointerEvents="none">
          <Text style={[styles.bottomRightText, {color: '#34C759'}]}>新手</Text>
        </View>
      ) : isRespawn && size >= 68 ? (
        <View style={styles.bottomRightPill} pointerEvents="none">
          <Text style={[styles.bottomRightText, {color: '#FFD60A'}]}>重生</Text>
        </View>
      ) : null}
    </View>
  );
});

export const WorldMapCanvas = forwardRef<WorldMapCanvasHandle, WorldMapCanvasProps>(
  function WorldMapCanvas(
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
      statsMaxByMode,
      selectedRoomName,
      initialFocusRoom,
      onSelectRoom,
      onVisibleWindowChange,
    },
    ref,
  ) {
    const {isDark} = useTheme();
    const [viewport, setViewport] = useState<MapViewport>({width: 0, height: 0});
    const [renderSnapshot, setRenderSnapshot] = useState<RenderSnapshot | null>(null);

    const tx = useSharedValue(0);
    const ty = useSharedValue(0);
    const scale = useSharedValue(DEFAULT_TILE_SCALE);

    // Anchor values synced in useLayoutEffect so transform stays invariant on re-windowing
    const anchorWx = useSharedValue(0);
    const anchorWy = useSharedValue(0);
    const anchorTile = useSharedValue(DEFAULT_TILE_SCALE);
    const anchorLayerW = useSharedValue(1);
    const anchorLayerH = useSharedValue(1);

    // Gesture scratch values on UI thread
    const panStartTx = useSharedValue(0);
    const panStartTy = useSharedValue(0);
    const lastPanSyncTx = useSharedValue(0);
    const lastPanSyncTy = useSharedValue(0);
    const pinchStartTx = useSharedValue(0);
    const pinchStartTy = useSharedValue(0);
    const pinchStartScale = useSharedValue(DEFAULT_TILE_SCALE);
    const pinchStartFocalX = useSharedValue(0);
    const pinchStartFocalY = useSharedValue(0);
    const viewW = useSharedValue(0);
    const viewH = useSharedValue(0);
    const boundsMinWx = useSharedValue(bounds.minWx);
    const boundsMaxWx = useSharedValue(bounds.maxWx);
    const boundsMinWy = useSharedValue(bounds.minWy);
    const boundsMaxWy = useSharedValue(bounds.maxWy);

    const initializedShardRef = useRef<string | null>(null);
    const appliedInitialFocusRef = useRef<string | null>(null);
    const userInteractedRef = useRef<boolean>(false);
    const lastSyncedBoundsKeyRef = useRef<string | null>(null);
    const lastSyncedViewportKeyRef = useRef<string | null>(null);
    const lastWindowKeyRef = useRef<string>('');
    const [nowMs] = useState(() => Date.now());

    const markUserInteracted = useCallback(() => {
      userInteractedRef.current = true;
    }, []);

    useEffect(() => {
      boundsMinWx.value = bounds.minWx;
      boundsMaxWx.value = bounds.maxWx;
      boundsMinWy.value = bounds.minWy;
      boundsMaxWy.value = bounds.maxWy;
    }, [bounds, boundsMaxWx, boundsMaxWy, boundsMinWx, boundsMinWy]);

    const commitCameraToRender = useCallback(
      (nextTx: number, nextTy: number, nextScale: number, vpOverride?: MapViewport) => {
        const vp = vpOverride ?? viewport;
        if (vp.width <= 0 || vp.height <= 0) return;

        const safeScale = Math.max(MIN_TILE_SCALE, Math.min(MAX_TILE_SCALE, nextScale));
        const overscan = safeScale < 56 ? 2 : 1;
        const win = computeVisibleRoomWindow(
          vp,
          {tx: nextTx, ty: nextTy, scale: safeScale},
          bounds,
          overscan,
        );

        const snappedTile = Math.max(MIN_TILE_SCALE, Math.min(MAX_TILE_SCALE, Math.round(safeScale)));
        setRenderSnapshot({window: win, tileSize: snappedTile});

        const windowKey = `${shard}:${win.startWx},${win.endWx},${win.startWy},${win.endWy},${win.lod}`;
        if (windowKey !== lastWindowKeyRef.current) {
          lastWindowKeyRef.current = windowKey;
          onVisibleWindowChange(win);
        }
      },
      [bounds, onVisibleWindowChange, shard, viewport],
    );

    const moveCamera = useCallback(
      (targetCam: MapCamera, animate: boolean) => {
        const clamped = clampCameraToBounds(targetCam, viewport, bounds);
        cancelAnimation(tx);
        cancelAnimation(ty);
        cancelAnimation(scale);

        if (animate) {
          const animConfig = {duration: 280};
          tx.value = withTiming(clamped.tx, animConfig);
          ty.value = withTiming(clamped.ty, animConfig);
          scale.value = withTiming(clamped.scale, animConfig, finished => {
            if (finished) {
              scheduleOnRN(commitCameraToRender, clamped.tx, clamped.ty, clamped.scale);
            }
          });
        } else {
          tx.value = clamped.tx;
          ty.value = clamped.ty;
          scale.value = clamped.scale;
          commitCameraToRender(clamped.tx, clamped.ty, clamped.scale);
        }
      },
      [bounds, commitCameraToRender, scale, tx, ty, viewport],
    );

    // Initial focus when layout is measured, shard changes, or initialFocusRoom resolves
    // before the user has manually interacted on the current shard.
    useEffect(() => {
      if (viewport.width <= 0 || viewport.height <= 0) return;

      const shardChanged = initializedShardRef.current !== shard;
      if (shardChanged) {
        initializedShardRef.current = shard;
        userInteractedRef.current = false;
        appliedInitialFocusRef.current = null;
        lastWindowKeyRef.current = '';
      }

      const focusKey = `${shard}:${initialFocusRoom}`;
      if (
        !shardChanged &&
        (userInteractedRef.current || appliedInitialFocusRef.current === focusKey)
      ) {
        return;
      }

      appliedInitialFocusRef.current = focusKey;
      lastSyncedBoundsKeyRef.current = `${bounds.minWx},${bounds.maxWx},${bounds.minWy},${bounds.maxWy}`;
      lastSyncedViewportKeyRef.current = `${viewport.width}x${viewport.height}`;

      const cam =
        computeCameraToCenterRoom(initialFocusRoom, viewport, DEFAULT_TILE_SCALE) ??
        computeCameraToCenterRoom('W0N0', viewport, DEFAULT_TILE_SCALE)!;
      const clamped = clampCameraToBounds(cam, viewport, bounds);
      cancelAnimation(tx);
      cancelAnimation(ty);
      cancelAnimation(scale);
      tx.value = clamped.tx;
      ty.value = clamped.ty;
      scale.value = clamped.scale;
      commitCameraToRender(clamped.tx, clamped.ty, clamped.scale, viewport);
    }, [bounds, commitCameraToRender, initialFocusRoom, scale, shard, tx, ty, viewport]);

    // Re-clamp camera and refresh visible window when world bounds or viewport change
    // without moving the user's current focal area back to initialFocusRoom.
    useEffect(() => {
      if (viewport.width <= 0 || viewport.height <= 0) return;
      if (initializedShardRef.current !== shard) return;

      const boundsKey = `${bounds.minWx},${bounds.maxWx},${bounds.minWy},${bounds.maxWy}`;
      const viewportKey = `${viewport.width}x${viewport.height}`;
      const prevBoundsKey = lastSyncedBoundsKeyRef.current;
      const prevViewportKey = lastSyncedViewportKeyRef.current;

      lastSyncedBoundsKeyRef.current = boundsKey;
      lastSyncedViewportKeyRef.current = viewportKey;

      if (prevBoundsKey === boundsKey && prevViewportKey === viewportKey) {
        return;
      }

      const curCam: MapCamera = {
        tx: tx.value,
        ty: ty.value,
        scale: scale.value,
      };
      const clamped = clampCameraToBounds(curCam, viewport, bounds);
      const needsClamp =
        Math.abs(clamped.tx - curCam.tx) > 0.5 ||
        Math.abs(clamped.ty - curCam.ty) > 0.5 ||
        Math.abs(clamped.scale - curCam.scale) > 0.01;

      if (needsClamp) {
        cancelAnimation(tx);
        cancelAnimation(ty);
        cancelAnimation(scale);
        tx.value = clamped.tx;
        ty.value = clamped.ty;
        scale.value = clamped.scale;
      }

      commitCameraToRender(clamped.tx, clamped.ty, clamped.scale, viewport);
    }, [bounds, commitCameraToRender, scale, shard, tx, ty, viewport]);

    useLayoutEffect(() => {
      if (!renderSnapshot) return;
      const {window, tileSize} = renderSnapshot;
      anchorWx.value = window.startWx;
      anchorWy.value = window.startWy;
      anchorTile.value = tileSize;
      anchorLayerW.value = Math.max(1, window.cols * tileSize);
      anchorLayerH.value = Math.max(1, window.rows * tileSize);
    }, [anchorLayerH, anchorLayerW, anchorTile, anchorWx, anchorWy, renderSnapshot]);

    useImperativeHandle(
      ref,
      () => ({
        focusRoom: (roomName: string, targetScale?: number, animate = true) => {
          if (viewport.width <= 0 || viewport.height <= 0) return false;
          const parsed = parseRoomName(roomName);
          if (!parsed) return false;
          userInteractedRef.current = true;
          const desiredScale = targetScale ?? Math.max(scale.value, 92);
          const cam = computeCameraToCenterRoom(parsed, viewport, desiredScale);
          if (!cam) return false;
          moveCamera(cam, animate);
          return true;
        },
        zoomBy: (factor: number) => {
          if (viewport.width <= 0 || viewport.height <= 0) return;
          userInteractedRef.current = true;
          const curScale = scale.value;
          const nextScale = Math.max(MIN_TILE_SCALE, Math.min(MAX_TILE_SCALE, curScale * factor));
          const cx = viewport.width / 2;
          const cy = viewport.height / 2;
          const worldX = (cx - tx.value) / curScale;
          const worldY = (cy - ty.value) / curScale;
          moveCamera(
            {
              tx: cx - worldX * nextScale,
              ty: cy - worldY * nextScale,
              scale: nextScale,
            },
            true,
          );
        },
      }),
      [moveCamera, scale, tx, ty, viewport],
    );

    const handleSingleTapAt = useCallback(
      (tapX: number, tapY: number, curTx: number, curTy: number, curScale: number) => {
        const hit = screenPointToRoomCoords(
          tapX,
          tapY,
          {tx: curTx, ty: curTy, scale: curScale},
          bounds,
        );
        if (!hit) return;
        userInteractedRef.current = true;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onSelectRoom(hit.roomName);
      },
      [bounds, onSelectRoom],
    );

    const handleDoubleTapAt = useCallback(
      (tapX: number, tapY: number, curTx: number, curTy: number, curScale: number) => {
        const hit = screenPointToRoomCoords(
          tapX,
          tapY,
          {tx: curTx, ty: curTy, scale: curScale},
          bounds,
        );
        if (!hit) return;
        userInteractedRef.current = true;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        onSelectRoom(hit.roomName);
        const nextScale = Math.min(MAX_TILE_SCALE, Math.max(108, curScale * 1.6));
        const cam = computeCameraToCenterRoom(hit, viewport, nextScale);
        if (cam) {
          moveCamera(cam, true);
        }
      },
      [bounds, moveCamera, onSelectRoom, viewport],
    );

    const composedGesture = useMemo(() => {
      const clampTranslateWorklet = (
        rawTx: number,
        rawTy: number,
        curScale: number,
      ): {tx: number; ty: number} => {
        'worklet';
        const wCount = boundsMaxWx.value - boundsMinWx.value + 1;
        const hCount = boundsMaxWy.value - boundsMinWy.value + 1;
        const worldW = wCount * curScale;
        const worldH = hCount * curScale;
        const margin = curScale;

        let clampedTx = rawTx;
        let clampedTy = rawTy;

        if (worldW <= viewW.value) {
          clampedTx = (viewW.value - worldW) / 2 - boundsMinWx.value * curScale;
        } else {
          const maxTx = -boundsMinWx.value * curScale + margin;
          const minTx = viewW.value - (boundsMaxWx.value + 1) * curScale - margin;
          clampedTx = Math.max(minTx, Math.min(maxTx, rawTx));
        }

        if (worldH <= viewH.value) {
          clampedTy = (viewH.value - worldH) / 2 - boundsMinWy.value * curScale;
        } else {
          const maxTy = -boundsMinWy.value * curScale + margin;
          const minTy = viewH.value - (boundsMaxWy.value + 1) * curScale - margin;
          clampedTy = Math.max(minTy, Math.min(maxTy, rawTy));
        }

        return {tx: clampedTx, ty: clampedTy};
      };

      const pan = Gesture.Pan()
        .maxPointers(1)
        .minDistance(6)
        .onStart(() => {
          cancelAnimation(tx);
          cancelAnimation(ty);
          panStartTx.value = tx.value;
          panStartTy.value = ty.value;
          lastPanSyncTx.value = tx.value;
          lastPanSyncTy.value = ty.value;
          scheduleOnRN(markUserInteracted);
        })
        .onUpdate(e => {
          const nextTx = panStartTx.value + e.translationX;
          const nextTy = panStartTy.value + e.translationY;
          tx.value = nextTx;
          ty.value = nextTy;

          const threshold = Math.max(48, scale.value * 1.15);
          if (
            Math.abs(nextTx - lastPanSyncTx.value) > threshold ||
            Math.abs(nextTy - lastPanSyncTy.value) > threshold
          ) {
            lastPanSyncTx.value = nextTx;
            lastPanSyncTy.value = nextTy;
            scheduleOnRN(commitCameraToRender, nextTx, nextTy, scale.value);
          }
        })
        .onEnd(e => {
          const curScale = scale.value;
          const wCount = boundsMaxWx.value - boundsMinWx.value + 1;
          const hCount = boundsMaxWy.value - boundsMinWy.value + 1;
          const maxTx = -boundsMinWx.value * curScale + curScale;
          const minTx = viewW.value - (boundsMaxWx.value + 1) * curScale - curScale;
          const maxTy = -boundsMinWy.value * curScale + curScale;
          const minTy = viewH.value - (boundsMaxWy.value + 1) * curScale - curScale;

          const clamped = clampTranslateWorklet(tx.value, ty.value, curScale);
          const outOfBounds =
            Math.abs(clamped.tx - tx.value) > 0.5 || Math.abs(clamped.ty - ty.value) > 0.5;

          if (outOfBounds || wCount * curScale <= viewW.value || hCount * curScale <= viewH.value) {
            tx.value = withSpring(clamped.tx, {damping: 22, stiffness: 220});
            ty.value = withSpring(clamped.ty, {damping: 22, stiffness: 220}, finished => {
              if (finished) {
                scheduleOnRN(commitCameraToRender, clamped.tx, clamped.ty, curScale);
              }
            });
            scheduleOnRN(commitCameraToRender, clamped.tx, clamped.ty, curScale);
            return;
          }

          const speed = Math.hypot(e.velocityX, e.velocityY);
          if (speed > 140) {
            tx.value = withDecay(
              {
                velocity: e.velocityX,
                clamp: [minTx, maxTx],
                deceleration: 0.994,
              },
              finished => {
                if (finished) {
                  scheduleOnRN(commitCameraToRender, tx.value, ty.value, scale.value);
                }
              },
            );
            ty.value = withDecay(
              {
                velocity: e.velocityY,
                clamp: [minTy, maxTy],
                deceleration: 0.994,
              },
              finished => {
                if (finished) {
                  scheduleOnRN(commitCameraToRender, tx.value, ty.value, scale.value);
                }
              },
            );
          } else {
            scheduleOnRN(commitCameraToRender, tx.value, ty.value, curScale);
          }
        });

      const pinch = Gesture.Pinch()
        .onStart(e => {
          cancelAnimation(tx);
          cancelAnimation(ty);
          cancelAnimation(scale);
          pinchStartTx.value = tx.value;
          pinchStartTy.value = ty.value;
          pinchStartScale.value = scale.value;
          pinchStartFocalX.value = e.focalX;
          pinchStartFocalY.value = e.focalY;
          scheduleOnRN(markUserInteracted);
        })
        .onUpdate(e => {
          const nextScale = Math.max(
            MIN_TILE_SCALE,
            Math.min(MAX_TILE_SCALE, pinchStartScale.value * e.scale),
          );
          const worldX = (pinchStartFocalX.value - pinchStartTx.value) / pinchStartScale.value;
          const worldY = (pinchStartFocalY.value - pinchStartTy.value) / pinchStartScale.value;
          scale.value = nextScale;
          tx.value = e.focalX - worldX * nextScale;
          ty.value = e.focalY - worldY * nextScale;
        })
        .onEnd(() => {
          const curScale = scale.value;
          const clamped = clampTranslateWorklet(tx.value, ty.value, curScale);
          if (Math.abs(clamped.tx - tx.value) > 0.5 || Math.abs(clamped.ty - ty.value) > 0.5) {
            tx.value = withSpring(clamped.tx, {damping: 22, stiffness: 220});
            ty.value = withSpring(clamped.ty, {damping: 22, stiffness: 220});
          }
          scheduleOnRN(commitCameraToRender, clamped.tx, clamped.ty, curScale);
        });

      const doubleTap = Gesture.Tap()
        .numberOfTaps(2)
        .maxDistance(20)
        .onEnd((e, success) => {
          if (success) {
            scheduleOnRN(handleDoubleTapAt, e.x, e.y, tx.value, ty.value, scale.value);
          }
        });

      const singleTap = Gesture.Tap()
        .numberOfTaps(1)
        .maxDistance(12)
        .onEnd((e, success) => {
          if (success) {
            scheduleOnRN(handleSingleTapAt, e.x, e.y, tx.value, ty.value, scale.value);
          }
        });

      return Gesture.Simultaneous(
        Gesture.Simultaneous(pan, pinch),
        Gesture.Exclusive(doubleTap, singleTap),
      );
    }, [
      boundsMaxWx,
      boundsMaxWy,
      boundsMinWx,
      boundsMinWy,
      commitCameraToRender,
      handleDoubleTapAt,
      handleSingleTapAt,
      lastPanSyncTx,
      lastPanSyncTy,
      markUserInteracted,
      panStartTx,
      panStartTy,
      pinchStartFocalX,
      pinchStartFocalY,
      pinchStartScale,
      pinchStartTx,
      pinchStartTy,
      scale,
      tx,
      ty,
      viewH,
      viewW,
    ]);

    const animatedWorldStyle = useAnimatedStyle(() => {
      const baseTile = anchorTile.value > 0 ? anchorTile.value : DEFAULT_TILE_SCALE;
      const ratio = scale.value / baseTile;
      const translateX =
        tx.value + anchorWx.value * scale.value - (anchorLayerW.value / 2) * (1 - ratio);
      const translateY =
        ty.value + anchorWy.value * scale.value - (anchorLayerH.value / 2) * (1 - ratio);

      return {
        transform: [{translateX}, {translateY}, {scale: ratio}],
      };
    });

    const handleLayout = useCallback(
      (event: LayoutChangeEvent) => {
        const {width, height} = event.nativeEvent.layout;
        if (width <= 0 || height <= 0) return;
        viewW.value = width;
        viewH.value = height;
        setViewport(prev =>
          Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1
            ? prev
            : {width, height},
        );
      },
      [viewH, viewW],
    );

    const activeStatsMax = statsMaxByMode[displayMode] ?? 250_000;
    const isOverviewLod = renderSnapshot?.window.lod === 'overview';
    const renderSvgTerrain = Boolean(
      renderSnapshot &&
        renderSnapshot.window.lod === 'detail' &&
        renderSnapshot.window.cells.length <= 36,
    );

    const layerW = renderSnapshot ? renderSnapshot.window.cols * renderSnapshot.tileSize : 1;
    const layerH = renderSnapshot ? renderSnapshot.window.rows * renderSnapshot.tileSize : 1;

    // Sector grid line coordinates (every highway axis where xNum % 10 === 0 or yNum % 10 === 0)
    const sectorGridLines = useMemo(() => {
      if (!renderSnapshot) return {verticals: [] as number[], horizontals: [] as number[]};
      const {startWx, endWx, startWy, endWy} = renderSnapshot.window;
      const verticals: number[] = [];
      const horizontals: number[] = [];
      for (let wx = startWx; wx <= endWx; wx++) {
        if (worldCoordToAxisNumber(wx) % 10 === 0) {
          verticals.push(wx - startWx);
        }
      }
      for (let wy = startWy; wy <= endWy; wy++) {
        if (worldCoordToAxisNumber(wy) % 10 === 0) {
          horizontals.push(wy - startWy);
        }
      }
      return {verticals, horizontals};
    }, [renderSnapshot]);

    const canvasBg = isDark ? '#0B0D12' : '#1B1F27';

    return (
      <View style={[styles.container, {backgroundColor: canvasBg}]} onLayout={handleLayout}>
        <GestureDetector gesture={composedGesture}>
          <View style={styles.gestureStage}>
            {renderSnapshot ? (
              <Animated.View
                style={[
                  styles.worldLayer,
                  {width: layerW, height: layerH},
                  animatedWorldStyle,
                ]}>
                {isOverviewLod ? (
                  <Svg
                    width={layerW}
                    height={layerH}
                    viewBox={`0 0 ${renderSnapshot.window.cols} ${renderSnapshot.window.rows}`}>
                    <Rect
                      x={0}
                      y={0}
                      width={renderSnapshot.window.cols}
                      height={renderSnapshot.window.rows}
                      fill={isDark ? '#14171F' : '#252B36'}
                    />
                    {renderSnapshot.window.cells.map(cell => {
                      const stat = roomsByKey[mapRoomKey(shard, cell.roomName)];
                      const visual = resolveTileTint({
                        displayMode,
                        stat,
                        sectorKind: cell.sectorKind,
                        currentUserId,
                        statsMax: activeStatsMax,
                        nowMs,
                      });
                      const x = cell.wx - renderSnapshot.window.startWx;
                      const y = cell.wy - renderSnapshot.window.startWy;
                      const isNovice = isZoneActive(stat?.noviceUntil, nowMs);
                      const isRespawn = isZoneActive(stat?.respawnUntil, nowMs);
                      return (
                        <React.Fragment key={cell.roomName}>
                          <Rect
                            x={x + 0.03}
                            y={y + 0.03}
                            width={0.94}
                            height={0.94}
                            fill={visual.fill}
                          />
                          {isNovice || isRespawn ? (
                            <Rect
                              x={x + 0.06}
                              y={y + 0.06}
                              width={0.88}
                              height={0.88}
                              fill="none"
                              stroke={isNovice ? '#34C759' : '#FFD60A'}
                              strokeWidth={0.1}
                            />
                          ) : null}
                        </React.Fragment>
                      );
                    })}

                    {/* Sector highway grid lines */}
                    {sectorGridLines.verticals.map(col => (
                      <Line
                        key={`v_${col}`}
                        x1={col + 0.5}
                        y1={0}
                        x2={col + 0.5}
                        y2={renderSnapshot.window.rows}
                        stroke="rgba(255, 255, 255, 0.14)"
                        strokeWidth={0.12}
                      />
                    ))}
                    {sectorGridLines.horizontals.map(row => (
                      <Line
                        key={`h_${row}`}
                        x1={0}
                        y1={row + 0.5}
                        x2={renderSnapshot.window.cols}
                        y2={row + 0.5}
                        stroke="rgba(255, 255, 255, 0.14)"
                        strokeWidth={0.12}
                      />
                    ))}

                    {selectedRoomName
                      ? (() => {
                          const p = parseRoomName(selectedRoomName);
                          if (
                            !p ||
                            p.wx < renderSnapshot.window.startWx ||
                            p.wx > renderSnapshot.window.endWx ||
                            p.wy < renderSnapshot.window.startWy ||
                            p.wy > renderSnapshot.window.endWy
                          ) {
                            return null;
                          }
                          return (
                            <Rect
                              x={p.wx - renderSnapshot.window.startWx + 0.05}
                              y={p.wy - renderSnapshot.window.startWy + 0.05}
                              width={0.9}
                              height={0.9}
                              fill="none"
                              stroke="#FFFFFF"
                              strokeWidth={0.14}
                            />
                          );
                        })()
                      : null}
                  </Svg>
                ) : (
                  <>
                    {renderSnapshot.window.cells.map(cell => {
                      const key = mapRoomKey(shard, cell.roomName);
                      const stat = roomsByKey[key];
                      const owner = stat?.ownerUserId ? usersById[stat.ownerUserId] : undefined;
                      const tileUrl =
                        mode === 'live'
                          ? buildOfficialMapTileUrl(serverUrl, shard, cell.roomName)
                          : null;
                      return (
                        <RoomTile
                          key={cell.roomName}
                          roomName={cell.roomName}
                          left={(cell.wx - renderSnapshot.window.startWx) * renderSnapshot.tileSize}
                          top={(cell.wy - renderSnapshot.window.startWy) * renderSnapshot.tileSize}
                          size={renderSnapshot.tileSize}
                          sectorKind={cell.sectorKind}
                          tileUrl={tileUrl}
                          encodedTerrain={terrainsByKey[key] ?? null}
                          renderSvgTerrain={renderSvgTerrain}
                          displayMode={displayMode}
                          stat={stat}
                          owner={owner}
                          currentUserId={currentUserId}
                          statsMax={activeStatsMax}
                          selected={selectedRoomName === cell.roomName}
                          serverUrl={serverUrl}
                          token={token}
                          mode={mode}
                          nowMs={nowMs}
                          isDark={isDark}
                        />
                      );
                    })}

                    {/* Sector Grid Lines Overlay */}
                    {sectorGridLines.verticals.map(col => (
                      <View
                        key={`sv_${col}`}
                        pointerEvents="none"
                        style={[
                          styles.sectorLineV,
                          {
                            left: col * renderSnapshot.tileSize,
                            height: layerH,
                          },
                        ]}
                      />
                    ))}
                    {sectorGridLines.horizontals.map(row => (
                      <View
                        key={`sh_${row}`}
                        pointerEvents="none"
                        style={[
                          styles.sectorLineH,
                          {
                            top: row * renderSnapshot.tileSize,
                            width: layerW,
                          },
                        ]}
                      />
                    ))}
                  </>
                )}
              </Animated.View>
            ) : null}
          </View>
        </GestureDetector>
      </View>
    );
  },
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    overflow: 'hidden',
  },
  gestureStage: {
    flex: 1,
    overflow: 'hidden',
  },
  worldLayer: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  tile: {
    position: 'absolute',
    overflow: 'hidden',
  },
  terrainFill: {
    borderWidth: 0,
    borderRadius: 0,
  },
  roomNamePill: {
    position: 'absolute',
    left: 3,
    top: 3,
    backgroundColor: 'rgba(10, 12, 16, 0.72)',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
  },
  roomNameText: {
    color: 'rgba(255, 255, 255, 0.92)',
    fontFamily: MONO_FONT,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  centerBadgeWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerPillWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerMetricPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  centerMetricText: {
    fontFamily: MONO_FONT,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  bottomRightPill: {
    position: 'absolute',
    right: 3,
    bottom: 3,
    backgroundColor: 'rgba(10, 12, 16, 0.78)',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
  },
  bottomRightText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  sectorLineV: {
    position: 'absolute',
    top: 0,
    width: 1.5,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    zIndex: 12,
  },
  sectorLineH: {
    position: 'absolute',
    left: 0,
    height: 1.5,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    zIndex: 12,
  },
});
