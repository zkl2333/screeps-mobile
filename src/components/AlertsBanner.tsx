import * as Haptics from 'expo-haptics';
import {AlertTriangle, ChevronDown, ChevronRight, ChevronUp} from 'lucide-react-native';
import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import type {EmpireAlert} from '@core/alerts';
import {AppIcon} from '@/components/AppIcon';
import {RADIUS, SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

interface AlertsBannerProps {
  alerts: EmpireAlert[];
  onOpenRoom: (roomName: string, shard: string) => void;
}

export function AlertsBanner({alerts, onOpenRoom}: AlertsBannerProps) {
  const {palette} = useTheme();
  const [expanded, setExpanded] = useState(false);

  if (alerts.length === 0) return null;

  const topAlert = alerts[0];
  const hasCritical = alerts.some(a => a.severity === 'critical');
  const toneColor = hasCritical ? palette.danger : palette.warning;
  const toneSoft = hasCritical ? palette.dangerSoft : palette.warningSoft;

  return (
    <View style={[styles.container, {backgroundColor: palette.bgCard, borderColor: toneSoft}]}>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          void Haptics.selectionAsync();
          setExpanded(v => !v);
        }}
        style={({pressed}) => [styles.summaryRow, pressed && {backgroundColor: palette.bgPressed}]}>
        <View style={[styles.iconWrap, {backgroundColor: toneSoft}]}>
          <AppIcon
            sf="exclamationmark.triangle.fill"
            size={15}
            color={toneColor}
            fallback={<AlertTriangle size={15} color={toneColor} />}
          />
        </View>

        <View style={styles.summaryTextWrap}>
          <Text style={[styles.summaryTitle, {color: toneColor}]} numberOfLines={1}>
            {alerts.length} 条帝国告警 · {topAlert.title}
          </Text>
          <Text style={[styles.summarySub, {color: palette.textSecondary}]} numberOfLines={1}>
            {topAlert.detail}
          </Text>
        </View>

        <AppIcon
          sf={expanded ? 'chevron.up' : 'chevron.down'}
          size={13}
          weight="semibold"
          color={palette.textMuted}
          fallback={
            expanded ? (
              <ChevronUp size={16} color={palette.textMuted} />
            ) : (
              <ChevronDown size={16} color={palette.textMuted} />
            )
          }
        />
      </Pressable>

      {expanded ? (
        <View style={[styles.listWrap, {borderTopColor: palette.separator}]}>
          {alerts.map((alert, idx) => {
            const itemColor = alert.severity === 'critical' ? palette.danger : palette.warning;
            const isLast = idx === alerts.length - 1;
            return (
              <View key={alert.id}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onOpenRoom(alert.roomName, alert.shard);
                  }}
                  style={({pressed}) => [
                    styles.alertRow,
                    pressed && {backgroundColor: palette.bgPressed},
                  ]}>
                  <View style={[styles.severityDot, {backgroundColor: itemColor}]} />
                  <View style={styles.alertInfo}>
                    <Text style={[styles.alertTitle, {color: palette.textPrimary}]} numberOfLines={1}>
                      {alert.title}
                    </Text>
                    <Text style={[styles.alertDetail, {color: palette.textSecondary}]} numberOfLines={2}>
                      {alert.detail}
                    </Text>
                  </View>
                  <AppIcon
                    sf="chevron.right"
                    size={12}
                    weight="semibold"
                    color={palette.textMuted}
                    fallback={<ChevronRight size={15} color={palette.textMuted} />}
                  />
                </Pressable>
                {!isLast ? (
                  <View style={[styles.insetDivider, {backgroundColor: palette.separator}]} />
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    borderWidth: 1,
    overflow: 'hidden',
  },
  summaryRow: {
    minHeight: 54,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  iconWrap: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryTextWrap: {
    flex: 1,
    gap: 2,
  },
  summaryTitle: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  summarySub: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  listWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  alertRow: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  severityDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  alertInfo: {
    flex: 1,
    gap: 2,
  },
  alertTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  alertDetail: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.md + 7 + SPACING.md,
  },
});
