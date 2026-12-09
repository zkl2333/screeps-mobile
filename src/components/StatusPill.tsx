import React from 'react';
import {StyleSheet, Text, View} from 'react-native';

import {useTheme} from '@/theme/useTheme';

export type ConnectionBadgeTone = 'live' | 'connecting' | 'demo' | 'offline';

interface StatusPillProps {
  tone: ConnectionBadgeTone;
  label: string;
}

export function StatusPill({tone, label}: StatusPillProps) {
  const {palette} = useTheme();

  const colorMap: Record<ConnectionBadgeTone, {dot: string; bg: string; text: string}> = {
    live: {dot: palette.success, bg: palette.successSoft, text: palette.success},
    connecting: {dot: palette.warning, bg: palette.warningSoft, text: palette.warning},
    demo: {dot: palette.accent, bg: palette.accentSoft, text: palette.accent},
    offline: {dot: palette.danger, bg: palette.dangerSoft, text: palette.danger},
  };

  const c = colorMap[tone];

  return (
    <View style={[styles.pill, {backgroundColor: c.bg}]}>
      <View style={[styles.dot, {backgroundColor: c.dot}]} />
      <Text style={[styles.label, {color: c.text}]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
  },
});
