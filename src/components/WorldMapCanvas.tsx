import {Image} from 'expo-image';
import * as Haptics from 'expo-haptics';
import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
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
import Svg, {Line, Path, Rect} from 'react-native-svg';
import {scheduleOnRN} from 'react-native-worklets';

import {formatNumber} from '@core/format';
import {
  buildRoomMap2SvgPaths,
  ROOM_MAP2_COLORS,
  type RoomMap2Data,
} from '@core/room-map2';
import {
  BASE_TILE_PX,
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
  type MapLodLevel,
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
  roomMap2ByKey?: Record<string, RoomMap2Data>;
  statsMaxByMode: Partial<Record<WorldMapDisplayMode, number>>;
  selectedRoomName: string | null;
  initialFocusRoom: string;
  onSelectRoom: (roomName: string) => void;
  onVisibleWindowChange: (window: VisibleRoomWindow) => void;
  onTileImageError?: (roomName: string) => void;
}

function resolveTileTint(params: {
  displayMode: WorldMapDisplayMode;
  stat: MapRoomStat | undefined;
  sectorKind: RoomSectorKind;
  currentUserId: string | null;
  statsMax: number;
  nowMs: number;
  overview?: boolean;
}): {
  fill: string;
  borderColor?: string;
  badgeText?: string;
  badgeColor?: string;
} {
  const {displayMode, stat, sectorKind, currentUserId, statsMax, nowMs, overview = false} = params;

  if (stat?.status === 'closed') {
    return {fill: 'rgba(10, 12, 16, 0.88)'};
  }

  const isMe = Boolean(stat?.ownerUserId && currentUserId && stat.ownerUserId === currentUserId);
  const isNovice = isZoneActive(stat?.noviceUntil, nowMs);
  const isRespawn = isZoneActive(stat?.respawnUntil, nowMs);
  const zoneBorder = isNovice ? '#34C759' : isRespawn ? '#FFD60A' : undefined;

  if (displayMode === 'none') {
    if (overview) {
      if (sectorKind === 'highway') return {fill: '#23262C', borderColor: zoneBorder};
      if (sectorKind === 'center') return {fill: '#2E2638', borderColor: zoneBorder};
      if (sectorKind === 'sk') return {fill: '#2F2A22', borderColor: zoneBorder};
      return {fill: '#2B2B2B', borderColor: zoneBorder};
    }
    return {fill: 'transparent', borderColor: zoneBorder};
  }

  if (displayMode === 'owner0') {
    if (sectorKind === 'highway') {
      return {
        fill: overview ? 'rgba(38, 42, 50, 0.72)' : 'rgba(20, 24, 30, 0.24)',
        borderColor: zoneBorder,
      };
    }
    if (sectorKind === 'center') {
      return {
        fill: overview ? 'rgba(147, 51, 234, 0.36)' : 'rgba(147, 51, 234, 0.14)',
        borderColor: zoneBorder ?? 'rgba(168, 85, 247, 0.45)',
      };
    }
    if (sectorKind === 'sk') {
      return {
        fill: overview ? 'rgba(217, 119, 6, 0.30)' : 'rgba(217, 119, 6, 0.11)',
        borderColor: zoneBorder ?? 'rgba(245, 158, 11, 0.38)',
      };
    }
    if (stat?.ownerUserId) {
      const baseColor = getPlayerColor(stat.ownerUserId, isMe);
      if (overview) {
        const alpha = stat.isClaimed ? (isMe ? '88' : '6E') : '3B';
        return {
          fill: `${baseColor}${alpha}`,
          borderColor: zoneBorder ?? (isMe ? '#30D158' : baseColor),
        };
      }
      // Subtle official-style territory tint (~16% own, ~14% others, ~10% reserved)
      const alpha = stat.isClaimed ? (isMe ? '29' : '24') : '1A';
      return {
        fill: `${baseColor}${alpha}`,
        borderColor: zoneBorder ?? (isMe ? 'rgba(48, 209, 88, 0.78)' : `${baseColor}B3`),
      };
    }
    return {
      fill: overview ? 'rgba(43, 43, 43, 0.65)' : 'transparent',
      borderColor: zoneBorder,
    };
  }

  if (displayMode === 'claim0') {
    if (sectorKind === 'highway') {
      return {
        fill: overview ? 'rgba(34, 39, 48, 0.72)' : 'rgba(20, 24, 30, 0.30)',
        borderColor: zoneBorder,
      };
    }
    if (sectorKind === 'center' || sectorKind === 'sk') {
      return {
        fill: overview ? 'rgba(120, 53, 15, 0.42)' : 'rgba(120, 53, 15, 0.18)',
        borderColor: zoneBorder,
      };
    }
    if (stat?.isClaimed) {
      return {
        fill: isMe
          ? overview
            ? 'rgba(48, 209, 88, 0.56)'
            : 'rgba(48, 209, 88, 0.22)'
          : overview
            ? 'rgba(255, 69, 58, 0.48)'
            : 'rgba(255, 69, 58, 0.20)',
        borderColor: zoneBorder ?? (isMe ? '#30D158' : '#FF453A'),
      };
    }
    if (stat?.isReserved) {
      return {
        fill: overview ? 'rgba(255, 159, 10, 0.44)' : 'rgba(255, 159, 10, 0.18)',
        borderColor: zoneBorder ?? '#FF9F0A',
      };
    }
    return {
      fill: isNovice
        ? 'rgba(52, 199, 89, 0.16)'
        : isRespawn
          ? 'rgba(255, 214, 10, 0.16)'
          : overview
            ? 'rgba(56, 189, 248, 0.26)'
            : 'rgba(56, 189, 248, 0.12)',
      borderColor: zoneBorder ?? 'rgba(56, 189, 248, 0.55)',
    };
  }

  if (displayMode === 'minerals0') {
    if (sectorKind === 'highway') {
      return {
        fill: overview ? 'rgba(32, 37, 45, 0.70)' : 'rgba(20, 24, 30, 0.32)',
        borderColor: zoneBorder,
      };
    }
    if (stat?.mineral?.type) {
      const mColor = getMineralColor(stat.mineral.type);
      return {
        fill: `${mColor}${overview ? '66' : '2E'}`,
        borderColor: zoneBorder ?? mColor,
        badgeText: stat.mineral.type,
        badgeColor: mColor,
      };
    }
    return {fill: overview ? 'rgba(28, 32, 38, 0.52)' : 'rgba(20, 24, 30, 0.12)', borderColor: zoneBorder};
  }

  if (displayMode === 'power0') {
    const powerVal = stat?.metrics.power0 ?? 0;
    if (sectorKind === 'highway') {
      return {
        fill: powerVal > 10 ? 'rgba(255, 55, 95, 0.34)' : 'rgba(255, 69, 58, 0.18)',
        borderColor: powerVal > 10 ? '#FF375F' : 'rgba(255, 69, 58, 0.52)',
        badgeText: powerVal > 10 ? formatNumber(powerVal) : undefined,
        badgeColor: '#FF375F',
      };
    }
    if (sectorKind === 'center') {
      return {
        fill: 'rgba(191, 90, 242, 0.26)',
        borderColor: '#BF5AF2',
        badgeText: '传送门',
        badgeColor: '#BF5AF2',
      };
    }
    if (sectorKind === 'sk') {
      return {
        fill: 'rgba(255, 159, 10, 0.18)',
        borderColor: 'rgba(255, 159, 10, 0.52)',
      };
    }
    if (powerVal > 0) {
      return {
        fill: 'rgba(255, 55, 95, 0.18)',
        borderColor: '#FF375F',
      };
    }
    return {fill: overview ? 'rgba(24, 28, 36, 0.52)' : 'rgba(18, 20, 26, 0.18)', borderColor: zoneBorder};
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
      return {fill: overview ? 'rgba(30, 34, 42, 0.66)' : 'rgba(20, 24, 30, 0.28)', borderColor: zoneBorder};
    }
    return {fill: overview ? 'rgba(24, 28, 36, 0.48)' : 'rgba(18, 20, 26, 0.18)', borderColor: zoneBorder};
  }

  return {fill: 'transparent', borderColor: zoneBorder};
}

interface RoomMap2OverlayProps {
  data: RoomMap2Data;
  currentUserId: string | null;
}

const RoomMap2Overlay = memo(function RoomMap2Overlay({
  data,
  currentUserId,
}: RoomMap2OverlayProps) {
  const paths = useMemo(
    () => buildRoomMap2SvgPaths(data, currentUserId),
    [data, currentUserId],
  );

  if (!paths.hasAny) return null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg viewBox="0 0 50 50" width="100%" height="100%">
        {paths.roadPath ? <Path d={paths.roadPath} fill={ROOM_MAP2_COLORS.road} /> : null}
        {paths.wallPath ? <Path d={paths.wallPath} fill={ROOM_MAP2_COLORS.wall} /> : null}
        {paths.mineralPath ? <Path d={paths.mineralPath} fill={ROOM_MAP2_COLORS.mineral} /> : null}
        {paths.keeperLairPath ? (
          <Path d={paths.keeperLairPath} fill={ROOM_MAP2_COLORS.keeperLair} />
        ) : null}
        {paths.sourcePath ? <Path d={paths.sourcePath} fill={ROOM_MAP2_COLORS.source} /> : null}
        {paths.portalPath ? <Path d={paths.portalPath} fill={ROOM_MAP2_COLORS.portal} /> : null}
        {paths.powerBankPath ? (
          <Path d={paths.powerBankPath} fill={ROOM_MAP2_COLORS.powerBank} />
        ) : null}
        {paths.controllerPath ? (
          <Path
            d={paths.controllerPath}
            fill={ROOM_MAP2_COLORS.controller}
            stroke="#0F172A"
            strokeWidth={0.45}
          />
        ) : null}
        {paths.otherPath ? <Path d={paths.otherPath} fill={ROOM_MAP2_COLORS.other} /> : null}
        {paths.npcPath ? <Path d={paths.npcPath} fill={ROOM_MAP2_COLORS.npc} /> : null}
        {paths.ownPath ? <Path d={paths.ownPath} fill={ROOM_MAP2_COLORS.own} /> : null}
      </Svg>
    </View>
  );
});

interface RoomTileProps {
  roomName: string;
  left: number;
  top: number;
  lod: Exclude<MapLodLevel, 'overview'>;
  sectorKind: RoomSectorKind;
  tileUrl: string | null;
  encodedTerrain: string | null;
  roomMap2: RoomMap2Data | undefined;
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
  onTileImageError?: (roomName: string) => void;
}

const RoomTile = memo(function RoomTile({
  roomName,
  left,
  top,
  lod,
  sectorKind,
  tileUrl,
  encodedTerrain,
  roomMap2,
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
  onTileImageError,
}: RoomTileProps) {
  const [failedTileUrl, setFailedTileUrl] = useState<string | null>(null);

  const visual = resolveTileTint({
    displayMode,
    stat,
    sectorKind,
    currentUserId,
    statsMax,
    nowMs,
    overview: false,
  });

  const isClosed = stat?.status === 'closed';
  const isDetail = lod === 'detail';
  const useOfficialPng = Boolean(!isClosed && tileUrl && failedTileUrl !== tileUrl);

  const showDetailBadge =
    isDetail && displayMode === 'owner0' && Boolean(stat?.isClaimed && owner);
  const showRclPill =
    (displayMode === 'owner0' || displayMode === 'claim0') &&
    Boolean(stat?.isClaimed && stat.ownerLevel > 0);
  const showReservedTag =
    (displayMode === 'owner0' || displayMode === 'claim0') && Boolean(stat?.isReserved);
  const isNovice = isZoneActive(stat?.noviceUntil, nowMs);
  const isRespawn = isZoneActive(stat?.respawnUntil, nowMs);

  const groundBg = isClosed
    ? '#0B0D12'
    : sectorKind === 'highway'
      ? '#21242B'
      : '#2B2B2B';

  const handleImageError = useCallback(() => {
    if (tileUrl) {
      setFailedTileUrl(tileUrl);
      onTileImageError?.(roomName);
    }
  }, [onTileImageError, roomName, tileUrl]);

  return (
    <View
      style={[
        styles.tile,
        {
          left,
          top,
          width: BASE_TILE_PX,
          height: BASE_TILE_PX,
          backgroundColor: groundBg,
          borderColor: selected
            ? '#FFFFFF'
            : visual.borderColor ?? 'rgba(255, 255, 255, 0.09)',
          borderWidth: selected ? 2.2 : isNovice || isRespawn ? 1.4 : 0.7,
          zIndex: selected ? 20 : 1,
        },
      ]}>
      {useOfficialPng && tileUrl ? (
        <Image
          source={{uri: tileUrl}}
          cachePolicy="memory-disk"
          recyclingKey={tileUrl}
          contentFit="fill"
          transition={0}
          onError={handleImageError}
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

      {visual.fill !== 'transparent' ? (
        <View
          style={[StyleSheet.absoluteFill, {backgroundColor: visual.fill}]}
          pointerEvents="none"
        />
      ) : null}

      {!isClosed && roomMap2 ? (
        <RoomMap2Overlay data={roomMap2} currentUserId={currentUserId} />
      ) : null}

      <View style={styles.roomNamePill} pointerEvents="none">
        <Text style={styles.roomNameText} numberOfLines={1}>
          {roomName}
        </Text>
      </View>

      {showDetailBadge && owner ? (
        <View style={styles.centerBadgeWrap} pointerEvents="none">
          <View style={styles.badgeHalo}>
            <PlayerBadge
              username={owner.username}
              badge={owner.badge}
              serverUrl={serverUrl}
              token={token}
              mode={mode}
              size={26}
            />
          </View>
        </View>
      ) : null}

      {visual.badgeText ? (
        <View style={styles.centerPillWrap} pointerEvents="none">
          <View
            style={[
              styles.centerMetricPill,
              {
                backgroundColor: 'rgba(12, 14, 20, 0.80)',
                borderColor: visual.badgeColor ?? 'rgba(255,255,255,0.28)',
              },
            ]}>
            <Text
              style={[
                styles.centerMetricText,
                {color: visual.badgeColor ?? '#FFFFFF'},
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
      ) : isNovice ? (
        <View style={styles.bottomRightPill} pointerEvents="none">
          <Text style={[styles.bottomRightText, {color: '#34C759'}]}>新手</Text>
        </View>
      ) : isRespawn ? (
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
      roomMap2ByKey,
      statsMaxByMode,
      selectedRoomName,
      initialFocusRoom,
      onSelectRoom,
      onVisibleWindowChange,
      onTileImageError,
    },
    ref,
  ) {
    const {isDark} = useTheme();
    const [viewport, setViewport] = useState<MapViewport>({width: 0, height: 0});
    const [renderWindow, setRenderWindow] = useState<VisibleRoomWindow | null>(null);

    const worldCols = Math.max(1, bounds.maxWx - bounds.minWx + 1);
    const worldRows = Math.max(1, bounds.maxWy - bounds.minWy + 1);
    const fixedWorldW = worldCols * BASE_TILE_PX;
    const fixedWorldH = worldRows * BASE_TILE_PX;

    const tx = useSharedValue(0);
    const ty = useSharedValue(0);
    const scale = useSharedValue(DEFAULT_TILE_SCALE);

    // Fixed world bounds synced only when bounds change (never mutated during pan/pinch/re-window)
    const boundsMinWx = useSharedValue(bounds.minWx);
    const boundsMaxWx = useSharedValue(bounds.maxWx);
    const boundsMinWy = useSharedValue(bounds.minWy);
    const boundsMaxWy = useSharedValue(bounds.maxWy);
    const fixedWorldWVal = useSharedValue(fixedWorldW);
    const fixedWorldHVal = useSharedValue(fixedWorldH);

    // UI-thread gesture state machine
    const isPinching = useSharedValue(false);
    const gestureSeq = useSharedValue(0);
    const panAnchorTx = useSharedValue(0);
    const panAnchorTy = useSharedValue(0);
    const panRefTransX = useSharedValue(0);
    const panRefTransY = useSharedValue(0);
    const panNeedsRebase = useSharedValue(false);
    const decayPending = useSharedValue(0);
    const lastPanSyncTx = useSharedValue(0);
    const lastPanSyncTy = useSharedValue(0);
    const pinchStartTx = useSharedValue(0);
    const pinchStartTy = useSharedValue(0);
    const pinchStartScale = useSharedValue(DEFAULT_TILE_SCALE);
    const pinchStartFocalX = useSharedValue(0);
    const pinchStartFocalY = useSharedValue(0);
    const viewW = useSharedValue(0);
    const viewH = useSharedValue(0);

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
      fixedWorldWVal.value = fixedWorldW;
      fixedWorldHVal.value = fixedWorldH;
    }, [
      bounds.maxWx,
      bounds.maxWy,
      bounds.minWx,
      bounds.minWy,
      boundsMaxWx,
      boundsMaxWy,
      boundsMinWx,
      boundsMinWy,
      fixedWorldH,
      fixedWorldHVal,
      fixedWorldW,
      fixedWorldWVal,
    ]);

    const commitCameraToRender = useCallback(
      (nextTx: number, nextTy: number, nextScale: number, vpOverride?: MapViewport) => {
        const vp = vpOverride ?? viewport;
        if (vp.width <= 0 || vp.height <= 0) return;

        const safeScale = Math.max(MIN_TILE_SCALE, Math.min(MAX_TILE_SCALE, nextScale));
        const overscan = safeScale < 56 ? 3 : 2;
        const win = computeVisibleRoomWindow(
          vp,
          {tx: nextTx, ty: nextTy, scale: safeScale},
          bounds,
          overscan,
        );

        const windowKey = `${shard}:${win.startWx},${win.endWx},${win.startWy},${win.endWy},${win.lod}`;
        if (windowKey === lastWindowKeyRef.current) {
          return;
        }
        lastWindowKeyRef.current = windowKey;
        setRenderWindow(win);
        onVisibleWindowChange(win);
      },
      [bounds, onVisibleWindowChange, shard, viewport],
    );

    const moveCamera = useCallback(
      (targetCam: MapCamera, animate: boolean) => {
        const clamped = clampCameraToBounds(targetCam, viewport, bounds);
        const seq = gestureSeq.value + 1;
        gestureSeq.value = seq;
        cancelAnimation(tx);
        cancelAnimation(ty);
        cancelAnimation(scale);

        if (animate) {
          const animConfig = {duration: 280};
          tx.value = withTiming(clamped.tx, animConfig);
          ty.value = withTiming(clamped.ty, animConfig);
          scale.value = withTiming(clamped.scale, animConfig, finished => {
            if (finished && gestureSeq.value === seq) {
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
      [bounds, commitCameraToRender, gestureSeq, scale, tx, ty, viewport],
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
      gestureSeq.value += 1;
      cancelAnimation(tx);
      cancelAnimation(ty);
      cancelAnimation(scale);
      tx.value = clamped.tx;
      ty.value = clamped.ty;
      scale.value = clamped.scale;
      lastWindowKeyRef.current = '';
      commitCameraToRender(clamped.tx, clamped.ty, clamped.scale, viewport);
    }, [bounds, commitCameraToRender, gestureSeq, initialFocusRoom, scale, shard, tx, ty, viewport]);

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
        gestureSeq.value += 1;
        cancelAnimation(tx);
        cancelAnimation(ty);
        cancelAnimation(scale);
        tx.value = clamped.tx;
        ty.value = clamped.ty;
        scale.value = clamped.scale;
      }

      lastWindowKeyRef.current = '';
      commitCameraToRender(clamped.tx, clamped.ty, clamped.scale, viewport);
    }, [bounds, commitCameraToRender, gestureSeq, scale, shard, tx, ty, viewport]);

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
        .onStart(e => {
          if (isPinching.value) {
            panNeedsRebase.value = true;
            return;
          }
          gestureSeq.value += 1;
          cancelAnimation(tx);
          cancelAnimation(ty);
          panAnchorTx.value = tx.value;
          panAnchorTy.value = ty.value;
          panRefTransX.value = e.translationX;
          panRefTransY.value = e.translationY;
          panNeedsRebase.value = false;
          lastPanSyncTx.value = tx.value;
          lastPanSyncTy.value = ty.value;
          scheduleOnRN(markUserInteracted);
        })
        .onUpdate(e => {
          if (isPinching.value) {
            panNeedsRebase.value = true;
            return;
          }
          if (panNeedsRebase.value) {
            gestureSeq.value += 1;
            cancelAnimation(tx);
            cancelAnimation(ty);
            panAnchorTx.value = tx.value;
            panAnchorTy.value = ty.value;
            panRefTransX.value = e.translationX;
            panRefTransY.value = e.translationY;
            panNeedsRebase.value = false;
            lastPanSyncTx.value = tx.value;
            lastPanSyncTy.value = ty.value;
            return;
          }

          const nextTx = panAnchorTx.value + (e.translationX - panRefTransX.value);
          const nextTy = panAnchorTy.value + (e.translationY - panRefTransY.value);
          tx.value = nextTx;
          ty.value = nextTy;

          const threshold = Math.max(56, scale.value * 1.2);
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
          if (isPinching.value || panNeedsRebase.value) {
            return;
          }

          const seq = gestureSeq.value;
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
            const springConfig = {damping: 22, stiffness: 220};
            const dx = Math.abs(clamped.tx - tx.value);
            const dy = Math.abs(clamped.ty - ty.value);
            const onSpringDone = (finished?: boolean) => {
              'worklet';
              if (finished && gestureSeq.value === seq) {
                scheduleOnRN(commitCameraToRender, clamped.tx, clamped.ty, curScale);
              }
            };
            if (dx >= dy) {
              tx.value = withSpring(clamped.tx, springConfig, onSpringDone);
              ty.value = withSpring(clamped.ty, springConfig);
            } else {
              tx.value = withSpring(clamped.tx, springConfig);
              ty.value = withSpring(clamped.ty, springConfig, onSpringDone);
            }
            return;
          }

          const speed = Math.hypot(e.velocityX, e.velocityY);
          if (speed > 140) {
            decayPending.value = 2;
            const onAxisDone = (finished?: boolean) => {
              'worklet';
              if (!finished || gestureSeq.value !== seq) return;
              decayPending.value = Math.max(0, decayPending.value - 1);
              if (decayPending.value === 0) {
                scheduleOnRN(commitCameraToRender, tx.value, ty.value, scale.value);
              }
            };
            tx.value = withDecay(
              {
                velocity: e.velocityX,
                clamp: [minTx, maxTx],
                deceleration: 0.994,
              },
              onAxisDone,
            );
            ty.value = withDecay(
              {
                velocity: e.velocityY,
                clamp: [minTy, maxTy],
                deceleration: 0.994,
              },
              onAxisDone,
            );
          } else {
            scheduleOnRN(commitCameraToRender, tx.value, ty.value, curScale);
          }
        });

      const pinch = Gesture.Pinch()
        .onStart(e => {
          gestureSeq.value += 1;
          isPinching.value = true;
          panNeedsRebase.value = true;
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
          const seq = gestureSeq.value;
          const curScale = scale.value;
          const clamped = clampTranslateWorklet(tx.value, ty.value, curScale);
          const needsSpring =
            Math.abs(clamped.tx - tx.value) > 0.5 || Math.abs(clamped.ty - ty.value) > 0.5;
          if (needsSpring) {
            const springConfig = {damping: 22, stiffness: 220};
            const dx = Math.abs(clamped.tx - tx.value);
            const dy = Math.abs(clamped.ty - ty.value);
            const onSpringDone = (finished?: boolean) => {
              'worklet';
              if (finished && gestureSeq.value === seq) {
                scheduleOnRN(commitCameraToRender, clamped.tx, clamped.ty, curScale);
              }
            };
            if (dx >= dy) {
              tx.value = withSpring(clamped.tx, springConfig, onSpringDone);
              ty.value = withSpring(clamped.ty, springConfig);
            } else {
              tx.value = withSpring(clamped.tx, springConfig);
              ty.value = withSpring(clamped.ty, springConfig, onSpringDone);
            }
          } else {
            scheduleOnRN(commitCameraToRender, tx.value, ty.value, curScale);
          }
        })
        .onFinalize(() => {
          isPinching.value = false;
          panNeedsRebase.value = true;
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
      decayPending,
      gestureSeq,
      handleDoubleTapAt,
      handleSingleTapAt,
      isPinching,
      lastPanSyncTx,
      lastPanSyncTy,
      markUserInteracted,
      panAnchorTx,
      panAnchorTy,
      panNeedsRebase,
      panRefTransX,
      panRefTransY,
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
      const ratio = scale.value / BASE_TILE_PX;
      const translateX =
        tx.value + boundsMinWx.value * scale.value - (fixedWorldWVal.value / 2) * (1 - ratio);
      const translateY =
        ty.value + boundsMinWy.value * scale.value - (fixedWorldHVal.value / 2) * (1 - ratio);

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
    const isOverviewLod = renderWindow?.lod === 'overview';
    const renderSvgTerrain = Boolean(
      renderWindow && renderWindow.lod !== 'overview' && renderWindow.cells.length <= 80,
    );

    // Sector highway axis coordinates in absolute world coordinates
    const sectorGridAxes = useMemo(() => {
      if (!renderWindow) return {verticals: [] as number[], horizontals: [] as number[]};
      const {startWx, endWx, startWy, endWy} = renderWindow;
      const verticals: number[] = [];
      const horizontals: number[] = [];
      for (let wx = startWx; wx <= endWx; wx++) {
        if (worldCoordToAxisNumber(wx) % 10 === 0) {
          verticals.push(wx);
        }
      }
      for (let wy = startWy; wy <= endWy; wy++) {
        if (worldCoordToAxisNumber(wy) % 10 === 0) {
          horizontals.push(wy);
        }
      }
      return {verticals, horizontals};
    }, [renderWindow]);

    const canvasBg = isDark ? '#0B0D12' : '#181B22';

    return (
      <View style={[styles.container, {backgroundColor: canvasBg}]} onLayout={handleLayout}>
        <GestureDetector gesture={composedGesture}>
          <View style={styles.gestureStage}>
            {renderWindow ? (
              <Animated.View
                style={[
                  styles.worldLayer,
                  {width: fixedWorldW, height: fixedWorldH},
                  animatedWorldStyle,
                ]}>
                {isOverviewLod ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: (renderWindow.startWx - bounds.minWx) * BASE_TILE_PX,
                      top: (renderWindow.startWy - bounds.minWy) * BASE_TILE_PX,
                      width: renderWindow.cols * BASE_TILE_PX,
                      height: renderWindow.rows * BASE_TILE_PX,
                    }}>
                    <Svg
                      width={renderWindow.cols * BASE_TILE_PX}
                      height={renderWindow.rows * BASE_TILE_PX}
                      viewBox={`0 0 ${renderWindow.cols} ${renderWindow.rows}`}>
                      <Rect
                        x={0}
                        y={0}
                        width={renderWindow.cols}
                        height={renderWindow.rows}
                        fill={isDark ? '#14171F' : '#252B36'}
                      />
                      {renderWindow.cells.map(cell => {
                        const stat = roomsByKey[mapRoomKey(shard, cell.roomName)];
                        const visual = resolveTileTint({
                          displayMode,
                          stat,
                          sectorKind: cell.sectorKind,
                          currentUserId,
                          statsMax: activeStatsMax,
                          nowMs,
                          overview: true,
                        });
                        const x = cell.wx - renderWindow.startWx;
                        const y = cell.wy - renderWindow.startWy;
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
                      {sectorGridAxes.verticals.map(wx => {
                        const col = wx - renderWindow.startWx;
                        return (
                          <Line
                            key={`v_${wx}`}
                            x1={col + 0.5}
                            y1={0}
                            x2={col + 0.5}
                            y2={renderWindow.rows}
                            stroke="rgba(255, 255, 255, 0.14)"
                            strokeWidth={0.12}
                          />
                        );
                      })}
                      {sectorGridAxes.horizontals.map(wy => {
                        const row = wy - renderWindow.startWy;
                        return (
                          <Line
                            key={`h_${wy}`}
                            x1={0}
                            y1={row + 0.5}
                            x2={renderWindow.cols}
                            y2={row + 0.5}
                            stroke="rgba(255, 255, 255, 0.14)"
                            strokeWidth={0.12}
                          />
                        );
                      })}

                      {selectedRoomName
                        ? (() => {
                            const p = parseRoomName(selectedRoomName);
                            if (
                              !p ||
                              p.wx < renderWindow.startWx ||
                              p.wx > renderWindow.endWx ||
                              p.wy < renderWindow.startWy ||
                              p.wy > renderWindow.endWy
                            ) {
                              return null;
                            }
                            return (
                              <Rect
                                x={p.wx - renderWindow.startWx + 0.05}
                                y={p.wy - renderWindow.startWy + 0.05}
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
                  </View>
                ) : (
                  <>
                    {renderWindow.cells.map(cell => {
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
                          left={(cell.wx - bounds.minWx) * BASE_TILE_PX}
                          top={(cell.wy - bounds.minWy) * BASE_TILE_PX}
                          lod={renderWindow.lod === 'detail' ? 'detail' : 'standard'}
                          sectorKind={cell.sectorKind}
                          tileUrl={tileUrl}
                          encodedTerrain={terrainsByKey[key] ?? null}
                          roomMap2={roomMap2ByKey?.[key]}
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
                          onTileImageError={onTileImageError}
                        />
                      );
                    })}

                    {/* Sector Grid Lines Overlay in fixed world coordinates */}
                    {sectorGridAxes.verticals.map(wx => (
                      <View
                        key={`sv_${wx}`}
                        pointerEvents="none"
                        style={[
                          styles.sectorLineV,
                          {
                            left: (wx - bounds.minWx) * BASE_TILE_PX,
                            top: (renderWindow.startWy - bounds.minWy) * BASE_TILE_PX,
                            height: renderWindow.rows * BASE_TILE_PX,
                          },
                        ]}
                      />
                    ))}
                    {sectorGridAxes.horizontals.map(wy => (
                      <View
                        key={`sh_${wy}`}
                        pointerEvents="none"
                        style={[
                          styles.sectorLineH,
                          {
                            left: (renderWindow.startWx - bounds.minWx) * BASE_TILE_PX,
                            top: (wy - bounds.minWy) * BASE_TILE_PX,
                            width: renderWindow.cols * BASE_TILE_PX,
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
    left: 2.5,
    top: 2.5,
    backgroundColor: 'rgba(10, 12, 16, 0.56)',
    paddingHorizontal: 3.5,
    paddingVertical: 1,
    borderRadius: 3,
  },
  roomNameText: {
    color: 'rgba(255, 255, 255, 0.9)',
    fontFamily: MONO_FONT,
    fontSize: 8.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  centerBadgeWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeHalo: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(10, 12, 16, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerPillWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerMetricPill: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 5,
    borderWidth: 1,
  },
  centerMetricText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  bottomRightPill: {
    position: 'absolute',
    right: 2.5,
    bottom: 2.5,
    backgroundColor: 'rgba(10, 12, 16, 0.72)',
    paddingHorizontal: 3.5,
    paddingVertical: 1,
    borderRadius: 3,
  },
  bottomRightText: {
    color: '#FFFFFF',
    fontSize: 8.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  sectorLineV: {
    position: 'absolute',
    width: 1.5,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    zIndex: 12,
  },
  sectorLineH: {
    position: 'absolute',
    height: 1.5,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    zIndex: 12,
  },
});
