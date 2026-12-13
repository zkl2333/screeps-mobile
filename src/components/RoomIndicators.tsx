import {Shield} from 'lucide-react-native';
import React, {forwardRef, useImperativeHandle, useState} from 'react';
import {Platform, StyleSheet, Text, View} from 'react-native';

import {formatRoomMetrics, type RoomMetrics} from '@core/room-render-policy';
import type {roomSafeMode} from '@core/room-safe-mode';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useTheme} from '@/theme/useTheme';

export function SafeModeBadge({state}: {state: ReturnType<typeof roomSafeMode>}) {
  const {isDark} = useTheme();
  if (!state?.active) return null;
  const color = isDark ? '#FFD60A' : '#694000';
  return (
    <View style={[styles.badge, {backgroundColor: isDark ? '#423609' : '#FFEB96'}]}>
      <Shield size={10} strokeWidth={2.5} color={color} />
      <Text numberOfLines={1} style={[styles.value, {color}]}>{state.label}</Text>
    </View>
  );
}

export type MetricsHandle = {update: (sample: RoomMetrics) => void};

export const RoomMetricsHud = forwardRef<MetricsHandle, {top: number}>(function RoomMetricsHud({top}, ref) {
  const [sample, update] = useState<RoomMetrics | null>(null);
  useImperativeHandle(ref, () => ({update}), []);
  const {isDark, palette} = useTheme();
  const {t} = useAppTranslation();
  if (!sample) return null;
  const quality = t(`components.roomDisplayOptions.quality.${sample.quality}` as const);
  return (
    <View pointerEvents="none" style={[styles.hud, {top, backgroundColor: isDark
      ? 'rgba(15,15,18,0.82)' : 'rgba(255,255,255,0.88)'}]}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.value, {color: palette.textPrimary}]}>
        {formatRoomMetrics(sample, quality, t('components.roomDisplayOptions.objectUnit'))}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  badge: {flexDirection: 'row', alignItems: 'center', gap: 2, borderRadius: 6, paddingHorizontal: 4},
  value: {fontSize: 10, fontWeight: '600', fontFamily: Platform.select({ios: 'Menlo', android: 'monospace'})},
  hud: {position: 'absolute', left: 14, maxWidth: '78%', paddingHorizontal: 7, paddingVertical: 4, borderRadius: 7},
});
