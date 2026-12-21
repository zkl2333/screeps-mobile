import * as Haptics from 'expo-haptics';
import {useFocusEffect, useRouter} from 'expo-router';
import {ChevronLeft, RefreshCw} from 'lucide-react-native';
import React, {useCallback, useMemo, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {AppIcon} from '@/components/AppIcon';
import {LeaderboardView} from '@/components/LeaderboardView';
import {PvpFeedView} from '@/components/PvpFeedView';
import {SegmentedControl, type SegmentOption} from '@/components/SegmentedControl';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useLeaderboardStore} from '@/stores/useLeaderboardStore';
import {useMarketStore} from '@/stores/useMarketStore';
import {usePvpStore, type ExploreTabKey} from '@/stores/usePvpStore';
import {SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

export default function ExploreScreen() {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<ExploreTabKey>('pvp');

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const username = useAuthStore(s => s.username);
  const userId = useAuthStore(s => s.userId);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const sharedShard = useMarketStore(s => s.selectedShard);

  const pvpInterval = usePvpStore(s => s.interval);
  const pvpLoading = usePvpStore(s => s.loading || s.refreshing);
  const fetchPvp = usePvpStore(s => s.fetchPvp);
  const consumePendingExploreTab = usePvpStore(s => s.consumePendingExploreTab);

  const leaderboardLoading = useLeaderboardStore(s => s.listLoading);
  const loadInitialLeaderboard = useLeaderboardStore(s => s.loadInitialLeaderboard);

  useFocusEffect(
    useCallback(() => {
      const pending = consumePendingExploreTab();
      if (pending) {
        setActiveTab(pending);
      }
    }, [consumePendingExploreTab]),
  );

  const segmentOptions = useMemo<ReadonlyArray<SegmentOption<ExploreTabKey>>>(
    () => [
      {value: 'pvp', label: t('screens.explore.segments.pvp')},
      {value: 'leaderboard', label: t('screens.explore.segments.leaderboard')},
    ],
    [t],
  );

  const isRefreshing = activeTab === 'pvp' ? pvpLoading : leaderboardLoading;

  const handleContextRefresh = () => {
    if (mode === 'unauthenticated') return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (activeTab === 'pvp') {
      void fetchPvp(
        {serverUrl, token, defaultShard, mode},
        {
          interval: pvpInterval,
          force: true,
          preferredShard: sharedShard || defaultShard,
        },
      );
      return;
    }
    void loadInitialLeaderboard(
      {serverUrl, token, username, userId, defaultShard, mode},
      true,
    );
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View style={styles.navBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('screens.explore.backA11y')}
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/(tabs)');
            }
          }}
          style={({pressed}) => [styles.navBackBtn, {opacity: pressed ? 0.6 : 1}]}>
          <AppIcon
            sf="chevron.left"
            size={18}
            weight="semibold"
            color={palette.accent}
            fallback={<ChevronLeft size={22} color={palette.accent} />}
          />
          <Text style={[styles.navBackText, {color: palette.accent}]}>
            {t('screens.explore.back')}
          </Text>
        </Pressable>

        <Text style={[styles.navTitle, {color: palette.textPrimary}]} numberOfLines={1}>
          {t('screens.explore.title')}
        </Text>

        <View style={styles.navRight}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.explore.refreshA11y')}
            onPress={handleContextRefresh}
            style={({pressed}) => [
              styles.refreshBtn,
              {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
            ]}>
            {isRefreshing ? (
              <ActivityIndicator size="small" color={palette.accent} />
            ) : (
              <AppIcon
                sf="arrow.clockwise"
                size={16}
                weight="semibold"
                color={palette.accent}
                fallback={<RefreshCw size={16} color={palette.accent} />}
              />
            )}
          </Pressable>
        </View>
      </View>

      <View style={styles.segmentWrap}>
        <SegmentedControl<ExploreTabKey>
          options={segmentOptions}
          value={activeTab}
          onChange={setActiveTab}
          size="compact"
        />
      </View>

      <View style={styles.body}>
        {activeTab === 'pvp' ? <PvpFeedView /> : <LeaderboardView embedded />}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    minHeight: 48,
  },
  navBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minWidth: 72,
    paddingVertical: 4,
    flexShrink: 0,
  },
  navBackText: {
    fontSize: 16,
    fontWeight: '500',
  },
  navTitle: {
    ...TYPOGRAPHY.headline,
    textAlign: 'center',
    flex: 1,
    minWidth: 0,
  },
  navRight: {
    minWidth: 72,
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  segmentWrap: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 2,
    paddingBottom: SPACING.xs,
  },
  refreshBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  body: {
    flex: 1,
  },
});
