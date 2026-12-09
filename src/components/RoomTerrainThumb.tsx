import React, {useMemo} from 'react';
import {StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import Svg, {Circle, Path, Rect} from 'react-native-svg';

import {decodeTerrainRuns} from '@core/terrain';
import {useTheme} from '@/theme/useTheme';

interface RoomTerrainThumbProps {
  encodedTerrain?: string | null;
  rcl?: number;
  hasAlert?: boolean;
  alertTone?: 'critical' | 'warning';
  sourcesCount?: number;
  hasSpawn?: boolean;
  showOverlayDots?: boolean;
  showRclBadge?: boolean;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}

export function RoomTerrainThumb({
  encodedTerrain,
  rcl,
  hasAlert = false,
  alertTone = 'critical',
  sourcesCount = 0,
  hasSpawn = false,
  showOverlayDots = true,
  showRclBadge = true,
  borderRadius = 12,
  style,
}: RoomTerrainThumbProps) {
  const {palette} = useTheme();

  const decoded = useMemo(
    () => (encodedTerrain ? decodeTerrainRuns(encodedTerrain) : null),
    [encodedTerrain],
  );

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
          <Rect x={0} y={0} width={50} height={50} fill="#2B2B2E" />
          {decoded.swampPath ? <Path d={decoded.swampPath} fill="#2A3321" /> : null}
          {decoded.wallPath ? <Path d={decoded.wallPath} fill="#0D0D0F" /> : null}
          {showOverlayDots && sourcesCount >= 1 ? (
            <Circle cx={16} cy={22} r={1.6} fill="#FFD60A" opacity={0.85} />
          ) : null}
          {showOverlayDots && sourcesCount >= 2 ? (
            <Circle cx={34} cy={30} r={1.6} fill="#FFD60A" opacity={0.85} />
          ) : null}
          {showOverlayDots && hasSpawn ? (
            <Circle cx={25} cy={25} r={1.8} fill="#0A84FF" opacity={0.92} />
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
    backgroundColor: '#2B2B2E',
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
