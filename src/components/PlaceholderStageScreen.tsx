import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import React from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {RADIUS, SPACING} from '@/theme/tokens';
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
      <View style={[styles.topBar, {borderBottomColor: palette.border}]}>
        <Text style={[styles.screenTitle, {color: palette.textPrimary}]}>{title}</Text>
        <View style={[styles.stageBadge, {backgroundColor: palette.accentSoft, borderColor: `${palette.accent}44`}]}>
          <Text style={[styles.stageBadgeText, {color: palette.accent}]}>{stageLabel}</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}>
        <View style={[styles.heroCard, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
          <View style={[styles.iconWrap, {backgroundColor: palette.accentSoft}]}>{icon}</View>
          <Text style={[styles.headline, {color: palette.textPrimary}]}>{headline}</Text>
          <Text style={[styles.summary, {color: palette.textSecondary}]}>{summary}</Text>
        </View>

        <View style={styles.list}>
          {features.map(item => (
            <View
              key={item.title}
              style={[styles.featureCard, {backgroundColor: palette.bgCard, borderColor: palette.border}]}>
              <Text style={[styles.featureTitle, {color: palette.textPrimary}]}>{item.title}</Text>
              <Text style={[styles.featureDesc, {color: palette.textMuted}]}>{item.description}</Text>
            </View>
          ))}
        </View>

        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync();
              router.navigate('/(tabs)');
            }}
            style={[styles.primaryBtn, {backgroundColor: palette.accent}]}>
            <Text style={[styles.primaryBtnText, {color: palette.accentText}]}>返回指挥总览</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync();
              router.navigate('/(tabs)/console');
            }}
            style={[styles.secondaryBtn, {backgroundColor: palette.bgCard, borderColor: palette.borderStrong}]}>
            <Text style={[styles.secondaryBtnText, {color: palette.textPrimary}]}>前往实时终端</Text>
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
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
  },
  screenTitle: {
    fontSize: 22,
    fontWeight: '700',
  },
  stageBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  stageBadgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  content: {
    padding: SPACING.lg,
    gap: SPACING.lg,
    paddingBottom: 110,
  },
  heroCard: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.xl,
    alignItems: 'center',
    gap: SPACING.md,
  },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headline: {
    fontSize: 19,
    fontWeight: '700',
    textAlign: 'center',
  },
  summary: {
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
  },
  list: {
    gap: SPACING.sm,
  },
  featureCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.lg,
    gap: 4,
  },
  featureTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  featureDesc: {
    fontSize: 13,
    lineHeight: 19,
  },
  actions: {
    gap: SPACING.sm,
  },
  primaryBtn: {
    minHeight: 48,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    minHeight: 48,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
});
