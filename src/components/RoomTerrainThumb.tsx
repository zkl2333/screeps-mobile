import {Image} from 'expo-image';
import React, {useMemo, useState} from 'react';
import {StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import Svg, {Path, Rect} from 'react-native-svg';

import {
  ROOM_THUMB_OVERLAY_COLORS,
  ROOM_THUMB_TERRAIN_COLORS,
  resolveRoomThumbTileUrl,
  type RoomThumbAuthMode,
} from '@core/room-thumb';
import {
  buildMiniMapPointPath,
  decodeTerrainRuns,
  type RoomMiniMapOverlay,
} from '@core/terrain';
import {useTheme} from '@/theme/useTheme';

interface RoomTerrainThumbProps {
  encodedTerrain?: string | null;
  miniMap?: RoomMiniMapOverlay | null;
  roomName?: string | null;
  shard?: string | null;
  serverUrl?: string | null;
  mode?: RoomThumbAuthMode;
  rcl?: number;
  hasAlert?: boolean;
  alertTone?: 'critical' | 'warning';
  showRclBadge?: boolean;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}

export function RoomTerrainThumb({
  encodedTerrain,
  miniMap,
  roomName,
  shard,
  serverUrl,
  mode,
  rcl,
  hasAlert = false,
  alertTone = 'critical',
  showRclBadge = true,
  borderRadius = 12,
  style,
}: RoomTerrainThumbProps) {
  const {palette} = useTheme();

  const tileUrl = useMemo(
    () => resolveRoomThumbTileUrl({serverUrl, mode, shard, roomName}),
    [mode, roomName, serverUrl, shard],
  );

  // Track the exact URL that failed instead of a boolean so FlashList cell recycling
  // never leaks a previous room's failure state onto a newly bound room.
  const [failedTileUrl, setFailedTileUrl] = useState<string | null>(null);
  const showOfficialTile = Boolean(tileUrl && failedTileUrl !== tileUrl);

  const decoded = useMemo(
    () => (encodedTerrain ? decodeTerrainRuns(encodedTerrain) : null),
    [encodedTerrain],
  );

  const miniPaths = useMemo(() => {
    if (!miniMap) return null;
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
  }, [miniMap]);

  const hasMiniOverlay = Boolean(miniPaths?.hasAny);
  const embedOverlayInTerrainSvg = Boolean(hasMiniOverlay && !showOfficialTile && decoded?.valid);
  const showStandaloneOverlay = Boolean(hasMiniOverlay && !embedOverlayInTerrainSvg);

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
      {decoded?.valid ? (
        <Svg
          viewBox="0 0 50 50"
          width="100%"
          height="100%"
          style={showOfficialTile ? StyleSheet.absoluteFill : undefined}>
          <Rect x={0} y={0} width={50} height={50} fill={ROOM_THUMB_TERRAIN_COLORS.plain} />
          {decoded.swampPath ? (
            <Path d={decoded.swampPath} fill={ROOM_THUMB_TERRAIN_COLORS.swamp} />
          ) : null}
          {decoded.wallPath ? (
            <Path d={decoded.wallPath} fill={ROOM_THUMB_TERRAIN_COLORS.wall} />
          ) : null}
          {embedOverlayInTerrainSvg ? renderMiniMapLayers() : null}
        </Svg>
      ) : (
        <View style={styles.placeholder}>
          <View style={styles.placeholderGrid} />
        </View>
      )}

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

      {showStandaloneOverlay ? (
        <Svg
          viewBox="0 0 50 50"
          width="100%"
          height="100%"
          style={StyleSheet.absoluteFill}
          pointerEvents="none">
          {renderMiniMapLayers()}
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
