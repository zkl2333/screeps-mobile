import {FlashList} from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {ChevronLeft, ChevronRight, RefreshCw, Search, Trophy, X} from 'lucide-react-native';
import React, {useEffect, useMemo} from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {formatNumber} from '@core/format';
import {computeGclProgress} from '@core/format';
import {
  getLeaderboardTabModes,
  resolveEffectiveLeaderboardTab,
  type LeaderboardEntry,
  type LeaderboardTabMode,
  type PlayerProfileSummary,
} from '@core/leaderboard';
import {AppIcon} from '@/components/AppIcon';
import {PlayerBadge} from '@/components/PlayerBadge';
import {PlayerProfileSheet} from '@/components/PlayerProfileSheet';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useLeaderboardStore} from '@/stores/useLeaderboardStore';
import {useMessagesStore} from '@/stores/useMessagesStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MEDAL_COLORS = ['#FFD60A', '#C7C7CC', '#D98A4E'] as const;

export function LeaderboardView({embedded = false}: {embedded?: boolean}) {
  const {palette} = useTheme();
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const router = useRouter();

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const username = useAuthStore(s => s.username);
  const userId = useAuthStore(s => s.userId);
  const badge = useAuthStore(s => s.badge);
  const defaultShard = useAuthStore(s => s.defaultShard);

  const tabMode = useLeaderboardStore(s => s.tabMode);
  const availabilityContext = useMemo(
    () => ({serverUrl, defaultShard, mode}),
    [defaultShard, mode, serverUrl],
  );
  const effectiveTabMode = useMemo(
    () => resolveEffectiveLeaderboardTab(tabMode, availabilityContext),
    [availabilityContext, tabMode],
  );
  const modeOptions = useMemo<ReadonlyArray<{value: LeaderboardTabMode; label: string}>>(() => {
    const labels: Record<LeaderboardTabMode, string> = {
      world: t('screens.leaderboard.modes.world'),
      power: t('screens.leaderboard.modes.power'),
      scoreboard: t('screens.leaderboard.modes.scoreboard'),
    };
    return getLeaderboardTabModes(availabilityContext).map(value => ({
      value,
      label: labels[value],
    }));
  }, [availabilityContext, t]);
  const seasons = useLeaderboardStore(s => s.seasons);
  const selectedSeason = useLeaderboardStore(s => s.selectedSeason);
  const entries = useLeaderboardStore(s => s.entries);
  const hasMore = useLeaderboardStore(s => s.hasMore);
  const listLoading = useLeaderboardStore(s => s.listLoading);
  const loadingMore = useLeaderboardStore(s => s.loadingMore);
  const listError = useLeaderboardStore(s => s.listError);
  const scoreboardUnsupported = useLeaderboardStore(s => s.scoreboardUnsupported);
  const myRank = useLeaderboardStore(s => s.myRank);
  const myRankLoading = useLeaderboardStore(s => s.myRankLoading);
  const playerProfileOpen = useLeaderboardStore(s => s.playerProfileOpen);
  const playerProfile = useLeaderboardStore(s => s.playerProfile);
  const playerProfileLoading = useLeaderboardStore(s => s.playerProfileLoading);
  const playerProfileError = useLeaderboardStore(s => s.playerProfileError);

  const setTabMode = useLeaderboardStore(s => s.setTabMode);
  const setSelectedSeason = useLeaderboardStore(s => s.setSelectedSeason);
  const loadInitialLeaderboard = useLeaderboardStore(s => s.loadInitialLeaderboard);
  const fetchLeaderboardPage = useLeaderboardStore(s => s.fetchLeaderboardPage);
  const fetchMyRank = useLeaderboardStore(s => s.fetchMyRank);
  const openPlayerProfile = useLeaderboardStore(s => s.openPlayerProfile);
  const closePlayerProfile = useLeaderboardStore(s => s.closePlayerProfile);

  const searchText = useLeaderboardStore(s => s.searchText);
  const searchPending = useLeaderboardStore(s => s.searchPending);
  const updateSearch = useLeaderboardStore(s => s.setSearchText);
  const setSearchText = (text: string) => updateSearch(text, mode !== 'live');

  const clientParams = useMemo(
    () => ({serverUrl, token, username, userId, defaultShard, mode}),
    [defaultShard, mode, serverUrl, token, userId, username],
  );

  useEffect(() => {
    if (mode === 'unauthenticated') return;
    void loadInitialLeaderboard(clientParams);
  }, [clientParams, loadInitialLeaderboard, mode]);

  useEffect(() => {
    if (!searchPending || effectiveTabMode !== 'scoreboard' || mode !== 'live') return;
    const timer = setTimeout(() => {
      void fetchLeaderboardPage(clientParams, {loadMore: false, search: searchText});
    }, 300);
    return () => clearTimeout(timer);
  }, [clientParams, effectiveTabMode, fetchLeaderboardPage, mode, searchPending, searchText]);

  const handleTabChange = (nextMode: LeaderboardTabMode) => {
    const resolvedMode = resolveEffectiveLeaderboardTab(nextMode, availabilityContext);
    if (resolvedMode === effectiveTabMode && tabMode === resolvedMode) return;
    void Haptics.selectionAsync();
    setTabMode(resolvedMode);
    void fetchLeaderboardPage(clientParams, {loadMore: false, search: searchText});
    void fetchMyRank(clientParams);
  };

  const handleSeasonChange = (seasonId: string) => {
    if (seasonId === selectedSeason) return;
    void Haptics.selectionAsync();
    setSelectedSeason(seasonId);
    void fetchLeaderboardPage(clientParams, {loadMore: false, search: searchText});
    void fetchMyRank(clientParams);
  };

  const handleSearchPlayer = () => {
    const clean = searchText.trim();
    if (!clean) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    void openPlayerProfile(clientParams, {username: clean});
  };

  const handleRefresh = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    void loadInitialLeaderboard(clientParams, true);
  };

  const handleMessagePlayer = (profile: PlayerProfileSummary) => {
    useMessagesStore.getState().rememberRespondent(profile);
    closePlayerProfile();
    router.push({
      pathname: '/messages/[respondentId]',
      params: {respondentId: profile.userId, username: profile.username},
    });
  };

  const filteredEntries = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q || (effectiveTabMode === 'scoreboard' && mode === 'live')) return entries;
    return entries.filter(item => item.username.toLowerCase().includes(q));
  }, [effectiveTabMode, entries, mode, searchText]);

  const renderHeader = () => (
    <View style={styles.headerBlock}>
      <View style={styles.searchRow}>
        <View style={[styles.searchInputWrap, {backgroundColor: palette.bgInput}]}>
          <AppIcon
            sf="magnifyingglass"
            size={15}
            color={palette.textMuted}
            fallback={<Search size={15} color={palette.textMuted} />}
          />
          <TextInput
            value={searchText}
            onChangeText={setSearchText}
            placeholder={t('screens.leaderboard.searchPlaceholder')}
            placeholderTextColor={palette.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={handleSearchPlayer}
            style={[styles.searchInput, {color: palette.textPrimary}]}
          />
          {searchText.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.leaderboard.clearSearchA11y')}
              onPress={() => setSearchText('')}
              hitSlop={8}>
              <AppIcon
                sf="xmark.circle.fill"
                size={16}
                color={palette.textMuted}
                fallback={<X size={16} color={palette.textMuted} />}
              />
            </Pressable>
          ) : null}
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={handleSearchPlayer}
          style={({pressed}) => [
            styles.searchBtn,
            {backgroundColor: palette.accent, opacity: pressed ? 0.78 : 1},
          ]}>
          <Text style={[styles.searchBtnText, {color: palette.accentText}]}>
            {t('screens.leaderboard.searchButton')}
          </Text>
        </Pressable>
      </View>

      <View style={[styles.modeTabBar, {borderBottomColor: palette.separator}]}>
        {modeOptions.map(opt => {
          const active = opt.value === effectiveTabMode;
          return (
            <Pressable
              key={opt.value}
              accessibilityRole="tab"
              accessibilityState={{selected: active}}
              onPress={() => handleTabChange(opt.value)}
              hitSlop={{top: 4, bottom: 4, left: 6, right: 6}}
              style={({pressed}) => [styles.modeTab, pressed && {opacity: 0.7}]}>
              <Text
                style={[
                  styles.modeTabText,
                  active ? styles.modeTabTextActive : styles.modeTabTextIdle,
                  {color: active ? palette.accent : palette.textSecondary},
                ]}
                numberOfLines={1}>
                {opt.label}
              </Text>
              <View
                style={[
                  styles.modeTabIndicator,
                  {backgroundColor: active ? palette.accent : 'transparent'},
                ]}
              />
            </Pressable>
          );
        })}
      </View>

      {effectiveTabMode !== 'scoreboard' && seasons.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.seasonRow}>
          {seasons.map(season => {
            const active = season.id === selectedSeason;
            return (
              <Pressable
                key={season.id}
                accessibilityRole="button"
                accessibilityState={{selected: active}}
                onPress={() => handleSeasonChange(season.id)}
                style={({pressed}) => [
                  styles.seasonPill,
                  {
                    backgroundColor: active ? palette.accent : palette.bgMuted,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}>
                <Text
                  style={[
                    styles.seasonPillText,
                    {color: active ? palette.accentText : palette.textPrimary},
                  ]}>
                  {season.id}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {username ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => void openPlayerProfile(clientParams, {username})}
          style={({pressed}) => [
            styles.myRankCard,
            {backgroundColor: palette.bgCard, opacity: pressed ? 0.8 : 1},
          ]}>
          <PlayerBadge
            username={username}
            badge={badge}
            serverUrl={serverUrl}
            token={token}
            mode={mode}
            size={40}
          />
          <View style={styles.myRankMeta}>
            <Text style={[styles.myRankTitle, {color: palette.textSecondary}]}>
              {effectiveTabMode === 'scoreboard'
                ? t('screens.leaderboard.mySeasonRankTitle')
                : t('screens.leaderboard.myRankTitle', {
                    kind: effectiveTabMode === 'power' ? t('screens.leaderboard.kindPower') : 'GCL',
                    season: selectedSeason ?? t('screens.leaderboard.currentMonth'),
                  })}
            </Text>
            <Text style={[styles.myRankName, {color: palette.textPrimary}]} numberOfLines={1}>
              {username}
            </Text>
          </View>
          <View style={styles.myRankRight}>
            {myRankLoading ? (
              <ActivityIndicator size="small" color={palette.accent} />
            ) : myRank ? (
              <>
                <Text style={[styles.myRankNumber, {color: palette.accent}]}>#{myRank.rank}</Text>
                <Text style={[styles.myRankScore, {color: palette.textMuted}]}>
                  {formatNumber(myRank.score, 'compact', locale, compactNumberStylePreference)}
                </Text>
              </>
            ) : (
              <Text style={[styles.myRankUnranked, {color: palette.textMuted}]}>
                {effectiveTabMode === 'scoreboard'
                  ? t('screens.leaderboard.seasonUnranked')
                  : t('screens.leaderboard.unranked')}
              </Text>
            )}
          </View>
        </Pressable>
      ) : null}

      {listError ? (
        <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft}]}>
          <Text style={[styles.errorText, {color: palette.danger}]}>{listError}</Text>
        </View>
      ) : null}
    </View>
  );

  const renderItem = ({item, index}: {item: LeaderboardEntry; index: number}) => {
    const isFirst = index === 0;
    const isLast = index === filteredEntries.length - 1;
    const isTop3 = item.rank >= 1 && item.rank <= 3;
    const medalColor = isTop3 ? MEDAL_COLORS[item.rank - 1] : palette.textSecondary;
    const gclLevel = computeGclProgress(item.gcl).level;

    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          void Haptics.selectionAsync();
          void openPlayerProfile(clientParams, {
            username: item.username,
            userId: item.userId,
          });
        }}
        style={({pressed}) => [
          styles.rowCard,
          {backgroundColor: pressed ? palette.bgPressed : palette.bgCard},
          isFirst && styles.rowFirst,
          isLast && styles.rowLast,
        ]}>
        <View style={styles.rowInner}>
          <View
            style={[
              styles.rankBadge,
              {
                backgroundColor: isTop3 ? `${medalColor}22` : palette.bgMuted,
              },
            ]}>
            {item.rank === 1 ? (
              <AppIcon
                sf="trophy.fill"
                size={13}
                color={medalColor}
                fallback={<Trophy size={13} color={medalColor} />}
              />
            ) : null}
            <Text style={[styles.rankBadgeText, {color: isTop3 ? medalColor : palette.textSecondary}]}>
              {item.rank}
            </Text>
          </View>

          <PlayerBadge
            username={item.username}
            badge={item.badge}
            serverUrl={serverUrl}
            token={token}
            mode={mode}
            size={36}
          />

          <View style={styles.playerMeta}>
            <Text style={[styles.playerName, {color: palette.textPrimary}]} numberOfLines={1}>
              {item.username}
            </Text>
            {item.gcl > 0 ? (
              <Text style={[styles.playerSub, {color: palette.textMuted}]}>
                GCL Lv.{gclLevel}
              </Text>
            ) : null}
          </View>

          <View style={styles.scoreCol}>
            <Text style={[styles.scoreValue, {color: palette.textPrimary}]} numberOfLines={1}>
              {formatNumber(item.score, 'compact', locale, compactNumberStylePreference)}
            </Text>
            <Text style={[styles.scoreUnit, {color: palette.textMuted}]}>
              {t('screens.leaderboard.scoreUnit')}
            </Text>
          </View>

          <AppIcon
            sf="chevron.right"
            size={13}
            weight="semibold"
            color={palette.textMuted}
            fallback={<ChevronRight size={16} color={palette.textMuted} />}
          />
        </View>
        {!isLast ? <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} /> : null}
      </Pressable>
    );
  };

  const listNode = (
    <>
      {!embedded ? (
        <View style={styles.navBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.leaderboard.back')}
            onPress={() => router.back()}
            style={({pressed}) => [styles.navBackBtn, {opacity: pressed ? 0.6 : 1}]}>
            <AppIcon
              sf="chevron.left"
              size={18}
              weight="semibold"
              color={palette.accent}
              fallback={<ChevronLeft size={22} color={palette.accent} />}
            />
            <Text style={[styles.navBackText, {color: palette.accent}]}>
              {t('screens.leaderboard.back')}
            </Text>
          </Pressable>

          <Text style={[styles.navTitle, {color: palette.textPrimary}]}>
            {t('screens.leaderboard.title')}
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.leaderboard.refreshA11y')}
            onPress={handleRefresh}
            style={({pressed}) => [
              styles.navRightBtn,
              {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
            ]}>
            {listLoading ? (
              <ActivityIndicator size="small" color={palette.accent} />
            ) : (
              <AppIcon
                sf="arrow.clockwise"
                size={15}
                weight="semibold"
                color={palette.accent}
                fallback={<RefreshCw size={15} color={palette.accent} />}
              />
            )}
          </Pressable>
        </View>
      ) : null}

      <FlashList
        data={filteredEntries}
        maintainVisibleContentPosition={{disabled: true}}
        extraData={`${effectiveTabMode}:${selectedSeason}:${searchText}:${filteredEntries.length}:${locale}:${compactNumberStylePreference}`}
        keyExtractor={item => `${item.userId}:${item.rank}`}
        renderItem={renderItem}
        ListHeaderComponent={renderHeader()}
        ListEmptyComponent={
          <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
            {listLoading ? (
              <ActivityIndicator size="small" color={palette.accent} />
            ) : null}
            <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
              {listLoading
                ? t('screens.leaderboard.loadingTitle')
                : scoreboardUnsupported
                  ? t('screens.leaderboard.scoreboardUnsupportedTitle')
                  : searchText.trim()
                    ? t('screens.leaderboard.noSearchMatchTitle')
                    : t('screens.leaderboard.emptyTitle')}
            </Text>
            <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
              {scoreboardUnsupported
                ? t('screens.leaderboard.scoreboardUnsupportedDesc')
                : searchText.trim()
                  ? t('screens.leaderboard.noSearchMatchDesc')
                  : t('screens.leaderboard.emptyDesc')}
            </Text>
          </View>
        }
        ListFooterComponent={
          filteredEntries.length > 0 && hasMore && (effectiveTabMode === 'scoreboard' || !searchText.trim()) ? (
            <View style={styles.footerWrap}>
              <Pressable
                accessibilityRole="button"
                disabled={loadingMore}
                onPress={() => void fetchLeaderboardPage(clientParams, {loadMore: true, search: searchText})}
                style={({pressed}) => [
                  styles.loadMoreBtn,
                  {backgroundColor: palette.bgCard, opacity: pressed ? 0.72 : 1},
                ]}>
                {loadingMore ? (
                  <ActivityIndicator size="small" color={palette.accent} />
                ) : (
                  <Text style={[styles.loadMoreText, {color: palette.accent}]}>
                    {t('screens.leaderboard.loadMore')}
                  </Text>
                )}
              </Pressable>
            </View>
          ) : null
        }
        contentContainerStyle={[styles.listContent, embedded && styles.embeddedListContent]}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={listLoading}
            onRefresh={handleRefresh}
            tintColor={palette.accent}
          />
        }
      />

      <PlayerProfileSheet
        visible={playerProfileOpen}
        profile={playerProfile}
        loading={playerProfileLoading}
        error={playerProfileError}
        serverUrl={serverUrl}
        token={token}
        currentUserId={userId}
        mode={mode}
        onClose={closePlayerProfile}
        onMessagePlayer={handleMessagePlayer}
      />
    </>
  );

  if (embedded) {
    return <View style={styles.container}>{listNode}</View>;
  }

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      {listNode}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  embeddedListContent: {
    paddingBottom: Platform.OS === 'ios' ? 112 : 28,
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
  },
  navBackText: {
    fontSize: 16,
    fontWeight: '500',
  },
  navTitle: {
    ...TYPOGRAPHY.headline,
  },
  navRightBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 38,
  },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: Platform.OS === 'ios' ? 40 : 28,
  },
  headerBlock: {
    gap: SPACING.sm,
    paddingBottom: SPACING.md,
  },
  modeTabBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modeTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingTop: 6,
    gap: 5,
  },
  modeTabText: {
    fontSize: 13,
  },
  modeTabTextActive: {
    fontWeight: '600',
  },
  modeTabTextIdle: {
    fontWeight: '500',
  },
  modeTabIndicator: {
    width: 28,
    height: 2.5,
    borderRadius: 1.5,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  searchInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    paddingHorizontal: SPACING.md,
    minHeight: 42,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 8,
  },
  searchBtn: {
    minHeight: 42,
    paddingHorizontal: 16,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  seasonRow: {
    gap: 6,
  },
  seasonPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  seasonPillText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  myRankCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    gap: SPACING.md,
  },
  myRankMeta: {
    flex: 1,
    gap: 2,
  },
  myRankTitle: {
    fontSize: 12,
    fontWeight: '600',
  },
  myRankName: {
    fontSize: 16,
    fontWeight: '700',
  },
  myRankRight: {
    alignItems: 'flex-end',
    gap: 1,
  },
  myRankNumber: {
    fontSize: 20,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  myRankScore: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  myRankUnranked: {
    fontSize: 12,
    fontWeight: '600',
  },
  errorCard: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
  rowCard: {
    overflow: 'hidden',
  },
  rowFirst: {
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
  },
  rowLast: {
    borderBottomLeftRadius: RADIUS.lg,
    borderBottomRightRadius: RADIUS.lg,
  },
  rowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    gap: SPACING.md,
  },
  rankBadge: {
    minWidth: 38,
    height: 28,
    paddingHorizontal: 7,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  rankBadgeText: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  playerMeta: {
    flex: 1,
    gap: 2,
  },
  playerName: {
    fontSize: 15,
    fontWeight: '600',
  },
  playerSub: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  scoreCol: {
    alignItems: 'flex-end',
    gap: 1,
  },
  scoreValue: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  scoreUnit: {
    fontSize: 11,
  },
  rowSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.lg,
  },
  emptyCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.xl,
    alignItems: 'center',
    gap: SPACING.sm,
  },
  emptyTitle: {
    ...TYPOGRAPHY.headline,
  },
  emptyDesc: {
    ...TYPOGRAPHY.footnote,
    textAlign: 'center',
    lineHeight: 19,
  },
  footerWrap: {
    paddingTop: SPACING.md,
  },
  loadMoreBtn: {
    minHeight: 44,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
