import {ChevronRight} from 'lucide-react-native';
import React from 'react';
import {Platform, Pressable, StyleSheet, Text, View} from 'react-native';

import {AppIcon} from '@/components/AppIcon';
import {SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

interface GroupedRowProps {
  label?: string;
  value?: string;
  subtitle?: string;
  left?: React.ReactNode;
  right?: React.ReactNode;
  showChevron?: boolean;
  isLast?: boolean;
  destructive?: boolean;
  accent?: boolean;
  centered?: boolean;
  monoValue?: boolean;
  monoSubtitle?: boolean;
  subtitleFullWidth?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  children?: React.ReactNode;
}

export function GroupedRow({
  label,
  value,
  subtitle,
  left,
  right,
  showChevron = false,
  isLast = false,
  destructive = false,
  accent = false,
  centered = false,
  monoValue = false,
  monoSubtitle = false,
  subtitleFullWidth = false,
  onPress,
  accessibilityLabel,
  children,
}: GroupedRowProps) {
  const {palette} = useTheme();

  const labelColor = destructive
    ? palette.danger
    : accent
      ? palette.accent
      : palette.textPrimary;

  const mainRow = (
    <View style={styles.rowInner}>
      {left ? <View style={styles.leftSlot}>{left}</View> : null}
      <View style={styles.labelWrap}>
        <Text style={[styles.label, {color: labelColor}]} numberOfLines={2}>
          {label}
        </Text>
        {subtitle && !subtitleFullWidth ? (
          <Text
            style={[
              styles.subtitle,
              {color: palette.textSecondary},
              monoSubtitle && styles.monoSubtitle,
            ]}
            numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>

      <View style={styles.rightWrap}>
        {value !== undefined ? (
          <Text
            style={[
              styles.value,
              {color: palette.textSecondary},
              monoValue && styles.monoValue,
            ]}
            numberOfLines={1}>
            {value}
          </Text>
        ) : null}
        {right}
        {showChevron ? (
          <AppIcon
            sf="chevron.right"
            size={13}
            weight="semibold"
            color={palette.textMuted}
            fallback={<ChevronRight size={16} color={palette.textMuted} />}
          />
        ) : null}
      </View>
    </View>
  );

  const content = children ? (
    children
  ) : centered ? (
    <View style={styles.centeredWrap}>
      {left}
      <Text style={[styles.centeredLabel, {color: labelColor}]}>{label}</Text>
    </View>
  ) : subtitle && subtitleFullWidth ? (
    <View style={styles.fullWidthWrap}>
      {mainRow}
      <Text
        style={[
          styles.subtitle,
          styles.fullWidthSubtitle,
          {color: palette.textSecondary},
          monoSubtitle && styles.monoSubtitle,
        ]}>
        {subtitle}
      </Text>
    </View>
  ) : (
    mainRow
  );

  const separator = !isLast ? (
    <View style={[styles.separator, {backgroundColor: palette.separator}]} />
  ) : null;

  if (onPress) {
    return (
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel ?? label}
          onPress={onPress}
          style={({pressed}) => [
            styles.rowContainer,
            pressed && {backgroundColor: palette.bgPressed},
          ]}>
          {content}
        </Pressable>
        {separator}
      </View>
    );
  }

  return (
    <View>
      <View style={styles.rowContainer}>{content}</View>
      {separator}
    </View>
  );
}

const styles = StyleSheet.create({
  rowContainer: {
    minHeight: 48,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 11,
    justifyContent: 'center',
  },
  rowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  leftSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  labelWrap: {
    flexShrink: 1,
    gap: 2,
  },
  label: {
    ...TYPOGRAPHY.body,
    fontWeight: '400',
  },
  subtitle: {
    ...TYPOGRAPHY.footnote,
  },
  fullWidthWrap: {
    gap: 4,
  },
  fullWidthSubtitle: {
    width: '100%',
  },
  monoSubtitle: {
    fontSize: 12,
    lineHeight: 17,
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  rightWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  value: {
    ...TYPOGRAPHY.body,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  monoValue: {
    fontSize: 13,
    fontFamily: MONO_FONT,
  },
  centeredWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  centeredLabel: {
    ...TYPOGRAPHY.body,
    fontWeight: '500',
    textAlign: 'center',
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.lg,
  },
});
