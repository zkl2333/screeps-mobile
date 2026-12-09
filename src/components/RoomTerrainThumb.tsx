import React, {useMemo} from 'react';
import {StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import Svg, {Path, Rect} from 'react-native-svg';

import {
  buildMiniMapPointPath,
  decodeTerrainRuns,
  type RoomMiniMapOverlay,
} from '@core/terrain';
import {useTheme} from '@/theme/useTheme';

interface RoomTerrainThumbProps {
  encodedTerrain?: string | null;
  miniMap?: RoomMiniMapOverlay | null;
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
  rcl,
  hasAlert = false,
  alertTone = 'critical',
  showRclBadge = true,
  borderRadius = 12,
  style,
}: RoomTerrainThumbProps) {
  const {palette} = useTheme();

  const decoded = useMemo(
    () => (encodedTerrain ? decodeTerrainRuns(encodedTerrain) : null),
    [encodedTerrain],
  );

  const miniPaths = useMemo(() => {
    if (!miniMap) return null;
    return {
      roads: buildMiniMapPointPath(miniMap.roads),
      walls: buildMiniMapPointPath(miniMap.walls),
      structures: buildMiniMapPointPath(miniMap.structures),
      ramparts: buildMiniMapPointPath(miniMap.ramparts),
      sources: buildMiniMapPointPath(miniMap.sources),
      minerals: buildMiniMapPointPath(miniMap.minerals),
      controllers: buildMiniMapPointPath(miniMap.controllers),
      creeps: buildMiniMapPointPath(miniMap.creeps),
      hostiles: buildMiniMapPointPath(miniMap.hostiles),
    };
  }, [miniMap]);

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
        <Svg viewBox="0 0 50 50" width="100%" height="100%">
          <Rect x={0} y={0} width={50} height={50} fill="#2B2B2B" />
          {decoded.swampPath ? <Path d={decoded.swampPath} fill="#232917" /> : null}
          {decoded.wallPath ? <Path d={decoded.wallPath} fill="#000000" /> : null}

          {miniPaths ? (
            <>
              {miniPaths.roads ? <Path d={miniPaths.roads} fill="#6E737D" opacity={0.72} /> : null}
              {miniPaths.walls ? <Path d={miniPaths.walls} fill="#0D0F12" /> : null}
              {miniPaths.ramparts ? (
                <Path d={miniPaths.ramparts} fill="#22C55E" opacity={0.38} />
              ) : null}
              {miniPaths.structures ? <Path d={miniPaths.structures} fill="#30D158" /> : null}
              {miniPaths.sources ? <Path d={miniPaths.sources} fill="#FFEB3B" /> : null}
              {miniPaths.minerals ? <Path d={miniPaths.minerals} fill="#94A3B8" /> : null}
              {miniPaths.controllers ? <Path d={miniPaths.controllers} fill="#CBD5E1" /> : null}
              {miniPaths.creeps ? <Path d={miniPaths.creeps} fill="#86EFAC" /> : null}
              {miniPaths.hostiles ? <Path d={miniPaths.hostiles} fill="#FF453A" /> : null}
              {miniMap?.spawns.map(([sx, sy], idx) => (
                <React.Fragment key={`sp_${idx}_${sx}_${sy}`}>
                  <Rect
                    x={sx - 0.25}
                    y={sy - 0.25}
                    width={1.5}
                    height={1.5}
                    rx={0.35}
                    fill="#86EFAC"
                  />
                  <Rect
                    x={sx + 0.15}
                    y={sy + 0.15}
                    width={0.7}
                    height={0.7}
                    rx={0.2}
                    fill="#14532D"
                  />
                </React.Fragment>
              ))}
            </>
          ) : null}
        </Svg>
      ) : (
        <View style={styles.placeholder}>
          <View style={styles.placeholderGrid} />
        </View>
      )}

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
    backgroundColor: '#2B2B2B',
    overflow: 'hidden',
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    position: 'relative',
  },
  placeholder: {
    flex: 1,
    backgroundColor: '#242426',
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
