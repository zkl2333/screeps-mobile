import {Image} from 'expo-image';
import React, {useCallback, useEffect, useMemo, useSyncExternalStore} from 'react';
import {StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import Svg, {Path, Rect} from 'react-native-svg';

import {
  ROOM_MAP2_COLORS,
  buildRoomMap2SvgPaths,
  type RoomMap2Data,
} from '@core/room-map2';
import {
  ROOM_THUMB_OVERLAY_COLORS,
  ROOM_THUMB_TERRAIN_COLORS,
  resolveRoomThumbTileUrl,
  type RoomThumbAuthMode,
} from '@core/room-thumb';
import {resolveServerMapScope} from '@core/screeps-api';
import {
  buildMiniMapPointPath,
  decodeTerrainRuns,
  type RoomMiniMapOverlay,
} from '@core/terrain';
import {useTheme} from '@/theme/useTheme';
import {getCachedTerrain, subscribeTerrainCache} from '@/utils/cache-manager';
import {
  ensureMapTile,
  getCachedMapTileDataUri,
  getMapTileSnapshot,
  subscribeMapTileCache,
} from '@/utils/map-tile-cache';
import {useServerCapabilities} from '@/utils/server-capabilities';

interface RoomTerrainThumbProps {
  roomMap2?: RoomMap2Data | null;
  currentUserId?: string | null;
  miniMap?: RoomMiniMapOverlay | null;
  terrainEncoded?: string | null;
  roomName?: string | null;
  shard?: string | null;
  serverUrl?: string | null;
  mode?: RoomThumbAuthMode;
  customMapTileBaseUrl?: string | null;
  rcl?: number;
  hasAlert?: boolean;
  alertTone?: 'critical' | 'warning';
  showRclBadge?: boolean;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}

export function RoomTerrainThumb({
  roomMap2,
  currentUserId,
  miniMap,
  terrainEncoded,
  roomName,
  shard,
  serverUrl,
  mode,
  customMapTileBaseUrl,
  rcl,
  hasAlert = false,
  alertTone = 'critical',
  showRclBadge = true,
  borderRadius = 12,
  style,
}: RoomTerrainThumbProps) {
  const {palette} = useTheme();

  const discoveredCaps = useServerCapabilities(
    customMapTileBaseUrl !== undefined ? null : serverUrl,
    undefined,
    customMapTileBaseUrl !== undefined ? undefined : mode,
  );
  const effectiveMapTileBaseUrl =
    customMapTileBaseUrl !== undefined ? customMapTileBaseUrl : discoveredCaps.mapTileBaseUrl;
  const effectiveMapScope = useMemo(
    () =>
      customMapTileBaseUrl !== undefined
        ? resolveServerMapScope({mapTileBaseUrl: customMapTileBaseUrl})
        : discoveredCaps.mapScope,
    [customMapTileBaseUrl, discoveredCaps.mapScope],
  );

  const tileUrl = useMemo(
    () =>
      resolveRoomThumbTileUrl({
        serverUrl,
        mode,
        shard,
        roomName,
        customMapTileBaseUrl: effectiveMapTileBaseUrl,
      }),
    [effectiveMapTileBaseUrl, mode, roomName, serverUrl, shard],
  );

  const getTileSyncKey = useCallback(() => {
    if (!tileUrl) return '';
    const snap = getMapTileSnapshot(serverUrl, effectiveMapScope, shard, roomName);
    return `${snap.key ?? ''}|${snap.status}|${snap.failureCount}|${snap.nextRetryAt}|${snap.dataUri ? 1 : 0}`;
  }, [effectiveMapScope, roomName, serverUrl, shard, tileUrl]);

  const tileSyncKey = useSyncExternalStore(
    subscribeMapTileCache,
    getTileSyncKey,
    getTileSyncKey,
  );

  const cachedTileDataUri = useMemo(() => {
    if (!tileUrl) return null;
    void tileSyncKey;
    return getCachedMapTileDataUri(serverUrl, effectiveMapScope, shard, roomName);
  }, [effectiveMapScope, roomName, serverUrl, shard, tileSyncKey, tileUrl]);

  const tileSnapshot = useMemo(() => {
    if (!tileUrl) {
      return {
        key: null,
        status: 'idle' as const,
        dataUri: null,
        failureCount: 0,
        nextRetryAt: 0,
      };
    }
    void tileSyncKey;
    return getMapTileSnapshot(serverUrl, effectiveMapScope, shard, roomName);
  }, [effectiveMapScope, roomName, serverUrl, shard, tileSyncKey, tileUrl]);

  useEffect(() => {
    if (!tileUrl || cachedTileDataUri) return;
    if (tileSnapshot.status === 'loading') return;

    const triggerFetch = () => {
      void ensureMapTile({
        serverUrl,
        scope: effectiveMapScope,
        shard,
        roomName,
        tileUrl,
      });
    };

    if (tileSnapshot.status === 'idle') {
      triggerFetch();
      return;
    }

    if (tileSnapshot.status === 'failed') {
      const waitMs = Math.max(0, tileSnapshot.nextRetryAt - Date.now());
      if (waitMs === 0) {
        triggerFetch();
        return;
      }
      const timerId = setTimeout(triggerFetch, waitMs + 25);
      return () => {
        clearTimeout(timerId);
      };
    }
  }, [
    cachedTileDataUri,
    effectiveMapScope,
    roomName,
    serverUrl,
    shard,
    tileSnapshot.nextRetryAt,
    tileSnapshot.status,
    tileUrl,
  ]);

  const getCachedTerrainStr = useCallback(() => {
    if (typeof terrainEncoded === 'string' && terrainEncoded.length === 2500) {
      return terrainEncoded;
    }
    return getCachedTerrain(serverUrl, shard, roomName) ?? '';
  }, [roomName, serverUrl, shard, terrainEncoded]);

  const resolvedTerrainEncoded = useSyncExternalStore(
    subscribeTerrainCache,
    getCachedTerrainStr,
    getCachedTerrainStr,
  );

  const decodedTerrain = useMemo(() => {
    if (cachedTileDataUri || !resolvedTerrainEncoded) return null;
    const decoded = decodeTerrainRuns(resolvedTerrainEncoded);
    return decoded.valid ? decoded : null;
  }, [cachedTileDataUri, resolvedTerrainEncoded]);

  const hasLocalTerrain = Boolean(decodedTerrain);

  const map2Paths = useMemo(
    () => (roomMap2 ? buildRoomMap2SvgPaths(roomMap2, currentUserId ?? null) : null),
    [currentUserId, roomMap2],
  );

  const hasMap2Overlay = Boolean(map2Paths?.hasAny);

  const miniPaths = useMemo(() => {
    if (hasMap2Overlay || !miniMap) return null;
    const roads = buildMiniMapPointPath(miniMap.roads);
    const walls = buildMiniMapPointPath(miniMap.walls);
    const structures = buildMiniMapPointPath(miniMap.structures);
    const ramparts = buildMiniMapPointPath(miniMap.ramparts);
    const sources = buildMiniMapPointPath(miniMap.sources);
    const minerals = buildMiniMapPointPath(miniMap.minerals);
    const controllers = buildMiniMapPointPath(miniMap.controllers);
    const creeps = buildMiniMapPointPath(miniMap.creeps);
    const hostiles = buildMiniMapPointPath(miniMap.hostiles);
    const hasSpawns = miniMap.spawns.length > 0;
    const hasAny = Boolean(
      roads ||
        walls ||
        structures ||
        ramparts ||
        sources ||
        minerals ||
        controllers ||
        creeps ||
        hostiles ||
        hasSpawns,
    );
    return {
      roads,
      walls,
      structures,
      ramparts,
      sources,
      minerals,
      controllers,
      creeps,
      hostiles,
      hasAny,
    };
  }, [hasMap2Overlay, miniMap]);

  const hasMiniOverlay = Boolean(!hasMap2Overlay && miniPaths?.hasAny);
  const showSvgLayer = hasLocalTerrain || hasMap2Overlay || hasMiniOverlay;

  const renderRoomMap2Layers = () => {
    if (!map2Paths || !map2Paths.hasAny) return null;
    return (
      <>
        {map2Paths.roadPath ? <Path d={map2Paths.roadPath} fill={ROOM_MAP2_COLORS.road} /> : null}
        {map2Paths.wallPath ? <Path d={map2Paths.wallPath} fill={ROOM_MAP2_COLORS.wall} /> : null}
        {map2Paths.sourcePath ? (
          <Path d={map2Paths.sourcePath} fill={ROOM_MAP2_COLORS.source} />
        ) : null}
        {map2Paths.mineralPath ? (
          <Path d={map2Paths.mineralPath} fill={ROOM_MAP2_COLORS.mineral} />
        ) : null}
        {map2Paths.controllerPath ? (
          <Path d={map2Paths.controllerPath} fill={ROOM_MAP2_COLORS.controller} />
        ) : null}
        {map2Paths.keeperLairPath ? (
          <Path d={map2Paths.keeperLairPath} fill={ROOM_MAP2_COLORS.keeperLair} />
        ) : null}
        {map2Paths.portalPath ? (
          <Path d={map2Paths.portalPath} fill={ROOM_MAP2_COLORS.portal} />
        ) : null}
        {map2Paths.powerBankPath ? (
          <Path d={map2Paths.powerBankPath} fill={ROOM_MAP2_COLORS.powerBank} />
        ) : null}
        {map2Paths.otherPath ? (
          <Path d={map2Paths.otherPath} fill={ROOM_MAP2_COLORS.other} />
        ) : null}
        {map2Paths.npcPath ? (
          <Path d={map2Paths.npcPath} fill={ROOM_MAP2_COLORS.npc} />
        ) : null}
        {map2Paths.ownPath ? (
          <Path d={map2Paths.ownPath} fill={ROOM_MAP2_COLORS.own} />
        ) : null}
      </>
    );
  };

  const renderMiniMapLayers = () => {
    if (!miniMap || !miniPaths) return null;
    return (
      <>
        {miniPaths.roads ? (
          <Path d={miniPaths.roads} fill={ROOM_THUMB_OVERLAY_COLORS.road} />
        ) : null}
        {miniPaths.walls ? (
          <Path d={miniPaths.walls} fill={ROOM_THUMB_OVERLAY_COLORS.wall} />
        ) : null}
        {miniPaths.structures ? (
          <Path d={miniPaths.structures} fill={ROOM_THUMB_OVERLAY_COLORS.structure} />
        ) : null}
        {miniPaths.ramparts ? (
          <Path d={miniPaths.ramparts} fill={ROOM_THUMB_OVERLAY_COLORS.rampart} />
        ) : null}
        {miniPaths.sources ? (
          <Path d={miniPaths.sources} fill={ROOM_THUMB_OVERLAY_COLORS.source} />
        ) : null}
        {miniPaths.minerals ? (
          <Path d={miniPaths.minerals} fill={ROOM_THUMB_OVERLAY_COLORS.mineral} />
        ) : null}
        {miniPaths.controllers ? (
          <Path d={miniPaths.controllers} fill={ROOM_THUMB_OVERLAY_COLORS.controller} />
        ) : null}
        {miniPaths.creeps ? (
          <Path d={miniPaths.creeps} fill={ROOM_THUMB_OVERLAY_COLORS.creep} />
        ) : null}
        {miniPaths.hostiles ? (
          <Path d={miniPaths.hostiles} fill={ROOM_THUMB_OVERLAY_COLORS.hostile} />
        ) : null}
        {miniMap.spawns.map(([sx, sy], idx) => (
          <React.Fragment key={`${sx}-${sy}-${idx}`}>
            <Rect
              x={sx - 0.25}
              y={sy - 0.25}
              width={1.5}
              height={1.5}
              rx={0.35}
              fill={ROOM_THUMB_OVERLAY_COLORS.spawnOuter}
            />
            <Rect
              x={sx + 0.15}
              y={sy + 0.15}
              width={0.7}
              height={0.7}
              rx={0.2}
              fill={ROOM_THUMB_OVERLAY_COLORS.spawnInner}
            />
          </React.Fragment>
        ))}
      </>
    );
  };

  return (
    <View
      style={[
        styles.container,
        {
          borderRadius,
          borderColor: palette.separator,
        },
        style,
      ]}>
      <View style={styles.placeholder}>
        {!cachedTileDataUri && !hasLocalTerrain && !hasMap2Overlay && !hasMiniOverlay ? (
          <View style={styles.placeholderGrid} />
        ) : null}
      </View>

      {cachedTileDataUri ? (
        <Image
          source={{uri: cachedTileDataUri}}
          recyclingKey={tileSnapshot.key ?? tileUrl ?? undefined}
          cachePolicy="memory"
          contentFit="cover"
          transition={120}
          style={StyleSheet.absoluteFill}
        />
      ) : null}

      {showSvgLayer ? (
        <Svg
          viewBox="0 0 50 50"
          width="100%"
          height="100%"
          style={StyleSheet.absoluteFill}
          pointerEvents="none">
          {decodedTerrain?.swampPath ? (
            <Path d={decodedTerrain.swampPath} fill={ROOM_THUMB_TERRAIN_COLORS.swamp} />
          ) : null}
          {decodedTerrain?.wallPath ? (
            <Path d={decodedTerrain.wallPath} fill={ROOM_THUMB_TERRAIN_COLORS.wall} />
          ) : null}
          {hasMap2Overlay ? renderRoomMap2Layers() : renderMiniMapLayers()}
        </Svg>
      ) : null}

      {showRclBadge && rcl !== undefined && rcl > 0 ? (
        <View style={styles.bottomRight}>
          {hasAlert ? (
            <View
              style={[
                styles.alertDot,
                {backgroundColor: alertTone === 'critical' ? palette.danger : palette.warning},
              ]}
            />
          ) : null}
          <View style={styles.rclBadge}>
            <Text style={styles.rclText}>RCL {rcl}</Text>
          </View>
        </View>
      ) : hasAlert ? (
        <View style={styles.bottomRight}>
          <View
            style={[
              styles.alertDot,
              {backgroundColor: alertTone === 'critical' ? palette.danger : palette.warning},
            ]}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    aspectRatio: 1,
    backgroundColor: ROOM_THUMB_TERRAIN_COLORS.plain,
    overflow: 'hidden',
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    position: 'relative',
  },
  placeholder: {
    flex: 1,
    backgroundColor: ROOM_THUMB_TERRAIN_COLORS.plain,
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholderGrid: {
    width: '46%',
    height: '46%',
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  bottomRight: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  alertDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#0D0D0F',
  },
  rclBadge: {
    backgroundColor: 'rgba(13, 13, 15, 0.78)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderCurve: 'continuous',
  },
  rclText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
