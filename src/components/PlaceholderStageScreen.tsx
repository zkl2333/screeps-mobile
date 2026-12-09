import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import React from 'react';
import {Platform, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {GroupedRow} from '@/components/GroupedRow';
import {GroupedSection} from '@/components/GroupedSection';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

interface PlaceholderFeature {
  title: string;
  description: string;
}

interface PlaceholderStageScreenProps {
  title: string;
  stageLabel: string;
  headline: string;
  summary: string;
  icon: React.ReactNode;
  features: PlaceholderFeature[];
}

export function PlaceholderStageScreen({
  title,
  stageLabel,
  headline,
  summary,
  icon,
  features,
}: PlaceholderStageScreenProps) {
  const {palette} = useTheme();
  const router = useRouter();

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}>
        <View style={styles.largeHeader}>
          <Text style={[styles.largeTitle, {color: palette.textPrimary}]}>{title}</Text>
          <View style={[styles.stageBadge, {backgroundColor: palette.bgMuted}]}>
            <Text style={[styles.stageBadgeText, {color: palette.textSecondary}]}>{stageLabel}</Text>
          </View>
        </View>

        <View style={styles.unavailableView}>
          <View style={styles.unavailableIcon}>{icon}</View>
          <Text style={[styles.headline, {color: palette.textPrimary}]}>{headline}</Text>
          <Text style={[styles.summary, {color: palette.textSecondary}]}>{summary}</Text>
        </View>

        <GroupedSection title="能力规划">
          {features.map((item, idx) => (
            <GroupedRow
              key={item.title}
              label={item.title}
              subtitle={item.description}
              isLast={idx === features.length - 1}
            />
          ))}
        </GroupedSection>

        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync();
              router.navigate('/(tabs)');
            }}
            style={({pressed}) => [
              styles.primaryBtn,
              {backgroundColor: palette.accent, opacity: pressed ? 0.85 : 1},
            ]}>
            <Text style={[styles.primaryBtnText, {color: palette.accentText}]}>返回指挥总览</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync();
              router.navigate('/(tabs)/console');
            }}
            style={({pressed}) => [styles.secondaryTextBtn, {opacity: pressed ? 0.6 : 1}]}>
            <Text style={[styles.secondaryTextBtnLabel, {color: palette.accent}]}>前往实时终端</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    gap: SPACING.xl,
    paddingBottom: Platform.OS === 'ios' ? 112 : 92,
  },
  largeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: SPACING.xs,
  },
  largeTitle: {
    ...TYPOGRAPHY.largeTitle,
  },
  stageBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  stageBadgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  unavailableView: {
    alignItems: 'center',
    paddingVertical: SPACING.lg,
    paddingHorizontal: SPACING.md,
    gap: SPACING.sm,
  },
  unavailableIcon: {
    marginBottom: 4,
  },
  headline: {
    ...TYPOGRAPHY.title2,
    textAlign: 'center',
  },
  summary: {
    ...TYPOGRAPHY.subhead,
    textAlign: 'center',
    lineHeight: 22,
  },
  actions: {
    gap: SPACING.sm,
  },
  primaryBtn: {
    minHeight: 50,
    borderRadius: 14,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 17,
    fontWeight: '600',
  },
  secondaryTextBtn: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryTextBtnLabel: {
    fontSize: 15,
    fontWeight: '500',
  },
});
