import {Image} from 'expo-image';
import React, {useMemo, useState} from 'react';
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
import {
  buildMiniMapPointPath,
  type RoomMiniMapOverlay,
} from '@core/terrain';
import {useTheme} from '@/theme/useTheme';
import {useServerMapTileBaseUrl} from '@/utils/server-capabilities';

interface RoomTerrainThumbProps {
  roomMap2?: RoomMap2Data | null;
  currentUserId?: string | null;
  miniMap?: RoomMiniMapOverlay | null;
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

  const discoveredMapTileBaseUrl = useServerMapTileBaseUrl(
    customMapTileBaseUrl !== undefined ? null : serverUrl,
    undefined,
    customMapTileBaseUrl !== undefined ? undefined : mode,
  );
  const effectiveMapTileBaseUrl =
    customMapTileBaseUrl !== undefined ? customMapTileBaseUrl : discoveredMapTileBaseUrl;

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

  // Track the exact URL that failed instead of a boolean so FlashList cell recycling
  // never leaks a previous room's failure state onto a newly bound room.
  const [failedTileUrl, setFailedTileUrl] = useState<string | null>(null);
  const showOfficialTile = Boolean(tileUrl && failedTileUrl !== tileUrl);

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
        {map2Paths.portalPath ? (
          <Path d={map2Paths.portalPath} fill={ROOM_MAP2_COLORS.portal} />
        ) : null}
        {map2Paths.keeperLairPath ? (
          <Path d={map2Paths.keeperLairPath} fill={ROOM_MAP2_COLORS.keeperLair} />
        ) : null}
        {map2Paths.powerBankPath ? (
          <Path d={map2Paths.powerBankPath} fill={ROOM_MAP2_COLORS.powerBank} />
        ) : null}
        {map2Paths.npcPath ? <Path d={map2Paths.npcPath} fill={ROOM_MAP2_COLORS.npc} /> : null}
        {map2Paths.otherPath ? (
          <Path d={map2Paths.otherPath} fill={ROOM_MAP2_COLORS.other} />
        ) : null}
        {map2Paths.ownPath ? <Path d={map2Paths.ownPath} fill={ROOM_MAP2_COLORS.own} /> : null}
      </>
    );
  };

  const renderMiniMapLayers = () => {
    if (!miniPaths) return null;
    return (
      <>
        {miniPaths.roads ? <Path d={miniPaths.roads} fill={ROOM_THUMB_OVERLAY_COLORS.road} /> : null}
        {miniPaths.walls ? <Path d={miniPaths.walls} fill={ROOM_THUMB_OVERLAY_COLORS.wall} /> : null}
        {miniPaths.ramparts ? (
          <Path d={miniPaths.ramparts} fill={ROOM_THUMB_OVERLAY_COLORS.rampart} />
        ) : null}
        {miniPaths.structures ? (
          <Path d={miniPaths.structures} fill={ROOM_THUMB_OVERLAY_COLORS.structure} />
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
        {miniMap?.spawns.map(([sx, sy], idx) => (
          <React.Fragment key={`sp_${idx}_${sx}_${sy}`}>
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
        {!showOfficialTile && !hasMap2Overlay && !hasMiniOverlay ? (
          <View style={styles.placeholderGrid} />
        ) : null}
      </View>

      {showOfficialTile && tileUrl ? (
        <Image
          source={tileUrl}
          recyclingKey={tileUrl}
          cachePolicy="memory-disk"
          contentFit="cover"
          transition={120}
          style={StyleSheet.absoluteFill}
          onError={() => {
            setFailedTileUrl(tileUrl);
          }}
        />
      ) : null}

      {hasMap2Overlay || hasMiniOverlay ? (
        <Svg
          viewBox="0 0 50 50"
          width="100%"
          height="100%"
          style={StyleSheet.absoluteFill}
          pointerEvents="none">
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
