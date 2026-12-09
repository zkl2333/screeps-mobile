import React from 'react';
import {StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';

import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

interface GroupedSectionProps {
  title?: string;
  rightTitle?: string;
  footer?: string;
  surface?: 'card' | 'tertiary';
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

export function GroupedSection({
  title,
  rightTitle,
  footer,
  surface = 'card',
  style,
  contentStyle,
  children,
}: GroupedSectionProps) {
  const {palette, isDark} = useTheme();

  const cardBackground =
    surface === 'tertiary'
      ? isDark
        ? palette.bgTertiary
        : palette.bgCard
      : palette.bgCard;

  return (
    <View style={[styles.wrapper, style]}>
      {title || rightTitle ? (
        <View style={styles.headerRow}>
          {title ? (
            <Text style={[styles.headerTitle, {color: palette.textSecondary}]}>{title}</Text>
          ) : (
            <View />
          )}
          {rightTitle ? (
            <Text style={[styles.headerRight, {color: palette.textMuted}]}>{rightTitle}</Text>
          ) : null}
        </View>
      ) : null}

      <View
        style={[
          styles.card,
          {
            backgroundColor: cardBackground,
          },
          contentStyle,
        ]}>
        {children}
      </View>

      {footer ? (
        <Text style={[styles.footer, {color: palette.textMuted}]}>{footer}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    gap: SPACING.sm,
  },
  headerTitle: {
    ...TYPOGRAPHY.sectionHeader,
  },
  headerRight: {
    ...TYPOGRAPHY.caption,
    fontVariant: ['tabular-nums'],
  },
  card: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  footer: {
    ...TYPOGRAPHY.footnote,
    paddingHorizontal: SPACING.lg,
    marginTop: SPACING.sm,
  },
});
