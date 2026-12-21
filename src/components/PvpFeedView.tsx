import {FlashList} from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {History, Radio, Search, ShieldAlert, Star, Swords, X} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo} from 'react';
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

import {formatNumber} from '@core/format';
import {
  PVP_INTERVAL_OPTIONS,
  filterPvpRooms,
  groupPvpRoomsByRelation,
  resolveInitialPvpShard,
  type AnnotatedPvpRoomEntry,
  type PvpInterval,
} from '@core/pvp';
import {
  buildShardColorMap,
  getShardColor,
  getShardSoftColor,
} from '@core/shard-palette';
import {AppIcon} from '@/components/AppIcon';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useMarketStore} from '@/stores/useMarketStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {usePvpStore} from '@/stores/usePvpStore';
import {useRoomBookmarksStore} from '@/stores/useRoomBookmarksStore';
import {RADIUS, SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

type PvpListRow =
  | {kind: 'header'; key: string; title: string; count: number; accent: 'related' | 'all'}
  | {kind: 'room'; key: string; item: AnnotatedPvpRoomEntry; isRelated: boolean; isLastInGroup: boolean};

export function PvpFeedView() {
  const {palette} = useTheme();
  const {t, locale} = useAppTranslation();
  const router = useRouter();

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const sharedShard = useMarketStore(s => s.selectedShard);

  const ownedRooms = useOverviewStore(s => s.overview?.rooms);
  const bookmarks = useRoomBookmarksStore(s => s.bookmarks);

  const interval = usePvpStore(s => s.interval);
  const snapshotByInterval = usePvpStore(s => s.snapshotByInterval);
  const selectedShard = usePvpStore(s => s.selectedShard);
  const searchQuery = usePvpStore(s => s.searchQuery);
  const loading = usePvpStore(s => s.loading);
  const refreshing = usePvpStore(s => s.refreshing);
  const unsupported = usePvpStore(s => s.unsupported);
  const error = usePvpStore(s => s.error);

  const setSelectedShard = usePvpStore(s => s.setSelectedShard);
  const setSearchQuery = usePvpStore(s => s.setSearchQuery);
  const fetchPvp = usePvpStore(s => s.fetchPvp);

  const preferredShard = sharedShard?.trim() || defaultShard || 'shard0';

  const clientParams = useMemo(
    () => ({serverUrl, token, defaultShard, mode}),
    [defaultShard, mode, serverUrl, token],
  );

  useEffect(() => {
    if (mode === 'unauthenticated') return;
    void fetchPvp(clientParams, {preferredShard});
  }, [clientParams, fetchPvp, mode, preferredShard]);

  const snapshot = snapshotByInterval[interval] ?? null;
  const shardOrder = snapshot?.order ?? [];

  const activeShard = useMemo(() => {
    if (!snapshot) return selectedShard ?? preferredShard;
    return (
      resolveInitialPvpShard(snapshot.order, snapshot.shards, selectedShard ?? preferredShard) ??
      preferredShard
    );
  }, [preferredShard, selectedShard, snapshot]);

  const shardColorMap = useMemo(
    () => buildShardColorMap(shardOrder, palette.appearance),
    [palette.appearance, shardOrder],
  );

  const activeShardSnapshot = snapshot?.shards[activeShard] ?? null;

  const grouped = useMemo(() => {
    const rooms = activeShardSnapshot?.rooms ?? [];
    const filtered = filterPvpRooms(rooms, searchQuery);
    return groupPvpRoomsByRelation(filtered, {
      shard: activeShard,
      ownedRooms,
      bookmarks,
    });
  }, [activeShard, activeShardSnapshot?.rooms, bookmarks, ownedRooms, searchQuery]);

  const listRows = useMemo<PvpListRow[]>(() => {
    const rows: PvpListRow[] = [];
    if (grouped.related.length > 0) {
      rows.push({
        kind: 'header',
        key: 'hdr:related',
        title: t('screens.explore.pvp.relatedSection'),
        count: grouped.related.length,
        accent: 'related',
      });
      grouped.related.forEach((item, idx) => {
        rows.push({
          kind: 'room',
          key: `rel:${activeShard}:${item.roomName}`,
          item,
          isRelated: true,
          isLastInGroup: idx === grouped.related.length - 1,
        });
      });
    }
    if (grouped.others.length > 0) {
      rows.push({
        kind: 'header',
        key: 'hdr:all',
        title: t('screens.explore.pvp.allSection'),
        count: grouped.others.length,
        accent: 'all',
      });
      grouped.others.forEach((item, idx) => {
        rows.push({
          kind: 'room',
          key: `all:${activeShard}:${item.roomName}`,
          item,
          isRelated: false,
          isLastInGroup: idx === grouped.others.length - 1,
        });
      });
    }
    return rows;
  }, [activeShard, grouped.others, grouped.related, t]);

  const handleSelectInterval = useCallback(
    (nextInterval: PvpInterval) => {
      if (nextInterval === interval) return;
      void Haptics.selectionAsync();
      void fetchPvp(clientParams, {interval: nextInterval, preferredShard: activeShard});
    },
    [activeShard, clientParams, fetchPvp, interval],
  );

  const handleRefresh = useCallback(() => {
    if (mode === 'unauthenticated') return;
    void fetchPvp(clientParams, {
      interval,
      force: true,
      isPullToRefresh: true,
      preferredShard: activeShard,
    });
  }, [activeShard, clientParams, fetchPvp, interval, mode]);

  const handleOpenLive = useCallback(
    (roomName: string) => {
      void Haptics.selectionAsync();
      router.push({
        pathname: '/room/[roomName]',
        params: {roomName, shard: activeShard},
      });
    },
    [activeShard, router],
  );

  const handleOpenReplay = useCallback(
    (roomName: string, replayTick: number) => {
      void Haptics.selectionAsync();
      router.push({
        pathname: '/room/[roomName]',
        params: {roomName, shard: activeShard, tick: String(replayTick)},
      });
    },
    [activeShard, router],
  );

  const renderHeader = () => (
    <View style={styles.headerBlock}>
      {shardOrder.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.shardChipsRow}>
          {shardOrder.map(sh => {
            const active = sh === activeShard;
            const count = snapshot?.shards[sh]?.rooms.length ?? 0;
            const color = getShardColor(sh, palette.appearance, shardColorMap);
            const soft = getShardSoftColor(sh, palette.appearance, shardOrder);
            return (
              <Pressable
                key={sh}
                accessibilityRole="button"
                accessibilityState={{selected: active}}
                onPress={() => {
                  if (sh === activeShard) return;
                  void Haptics.selectionAsync();
                  setSelectedShard(sh);
                }}
                style={({pressed}) => [
                  styles.shardChip,
                  {
                    backgroundColor: active ? soft : palette.bgCard,
                    borderColor: active ? color : palette.separator,
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}>
                <View style={[styles.shardDot, {backgroundColor: color}]} />
                <Text
                  style={[
                    styles.shardChipText,
                    {color: active ? color : palette.textPrimary},
                  ]}>
                  {sh}
                </Text>
                <Text style={[styles.shardChipCount, {color: active ? color : palette.textMuted}]}>
                  ({count})
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      <View style={styles.filterRow}>
        <View style={[styles.searchBox, {backgroundColor: palette.bgInput}]}>
          <AppIcon
            sf="magnifyingglass"
            size={13}
            color={palette.textMuted}
            fallback={<Search size={13} color={palette.textMuted} />}
          />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t('screens.explore.pvp.searchPlaceholder')}
            placeholderTextColor={palette.textMuted}
            autoCapitalize="characters"
            autoCorrect={false}
            style={[styles.searchInput, {color: palette.textPrimary}]}
          />
          {searchQuery.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.explore.pvp.clearSearchA11y')}
              onPress={() => setSearchQuery('')}
              hitSlop={8}>
              <AppIcon
                sf="xmark.circle.fill"
                size={14}
                color={palette.textMuted}
                fallback={<X size={14} color={palette.textMuted} />}
              />
            </Pressable>
          ) : null}
        </View>

        <View style={[styles.intervalGroup, {backgroundColor: palette.segmentedBg}]}>
          {PVP_INTERVAL_OPTIONS.map(opt => {
            const active = opt === interval;
            return (
              <Pressable
                key={opt}
                accessibilityRole="button"
                accessibilityState={{selected: active}}
                onPress={() => handleSelectInterval(opt)}
                style={[
                  styles.intervalBtn,
                  active && {backgroundColor: palette.segmentedActive},
                ]}>
                <Text
                  style={[
                    styles.intervalText,
                    {color: active ? palette.textPrimary : palette.textSecondary},
                  ]}>
                  {`${opt}t`}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {error && !unsupported ? (
        <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft}]}>
          <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
        </View>
      ) : null}
    </View>
  );

  const renderRow = ({item}: {item: PvpListRow}) => {
    if (item.kind === 'header') {
      return (
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionTitleLeft}>
            {item.accent === 'related' ? (
              <ShieldAlert size={13} color={palette.danger} />
            ) : (
              <Swords size={13} color={palette.textSecondary} />
            )}
            <Text
              style={[
                styles.sectionHeaderTitle,
                {color: item.accent === 'related' ? palette.danger : palette.textSecondary},
              ]}>
              {item.title}
            </Text>
          </View>
          <Text style={[styles.sectionHeaderCount, {color: palette.textMuted}]}>
            {item.count}
          </Text>
        </View>
      );
    }

    const {item: room, isRelated, isLastInGroup} = item;
    const isLivePrimary = room.actionKind === 'live';
    const relationLabel =
      room.relation?.kind === 'owned'
        ? t('screens.explore.pvp.ownedTag')
        : room.relation?.kind === 'bookmark'
          ? room.relation.note
            ? t('screens.explore.pvp.bookmarkTagWithNote', {note: room.relation.note})
            : t('screens.explore.pvp.bookmarkTag')
          : null;

    return (
      <View
        style={[
          styles.roomRowWrap,
          {
            backgroundColor: palette.bgCard,
            borderBottomColor: isLastInGroup ? 'transparent' : palette.separator,
            borderBottomWidth: isLastInGroup ? 0 : StyleSheet.hairlineWidth,
            borderLeftColor: isRelated ? palette.danger : 'transparent',
            borderLeftWidth: isRelated ? 3 : 0,
            marginBottom: isLastInGroup ? SPACING.sm : 0,
            borderBottomLeftRadius: isLastInGroup ? RADIUS.md : 0,
            borderBottomRightRadius: isLastInGroup ? RADIUS.md : 0,
          },
        ]}>
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            isLivePrimary ? handleOpenLive(room.roomName) : handleOpenReplay(room.roomName, room.replayTick)
          }
          style={({pressed}) => [styles.roomMainTap, {opacity: pressed ? 0.65 : 1}]}>
          <View style={styles.roomTopLine}>
            <Text style={[styles.roomName, {color: palette.textPrimary}]} numberOfLines={1}>
              {room.roomName}
            </Text>
            {relationLabel ? (
              <View
                style={[
                  styles.relationBadge,
                  {
                    backgroundColor:
                      room.relation?.kind === 'owned' ? palette.dangerSoft : palette.warningSoft,
                  },
                ]}>
                {room.relation?.kind === 'bookmark' ? (
                  <Star size={9} color={palette.warning} fill={palette.warning} />
                ) : null}
                <Text
                  style={[
                    styles.relationBadgeText,
                    {color: room.relation?.kind === 'owned' ? palette.danger : palette.warning},
                  ]}
                  numberOfLines={1}>
                  {relationLabel}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.roomMetaLine}>
            <Text
              style={[
                styles.ticksAgoText,
                {color: isLivePrimary ? palette.danger : palette.textSecondary},
              ]}
              numberOfLines={1}>
              {t('screens.explore.pvp.ticksAgo', {
                ticks: formatNumber(room.ticksAgo, 'full', locale),
              })}
            </Text>
            <Text style={[styles.metaDot, {color: palette.textMuted}]}>·</Text>
            <Text style={[styles.lastTickText, {color: palette.textMuted}]} numberOfLines={1}>
              {`#${formatNumber(room.lastPvpTime, 'full', locale)}`}
            </Text>
          </View>
        </Pressable>

        <View style={styles.roomActions}>
          {isLivePrimary ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.explore.pvp.liveA11y', {room: room.roomName})}
                onPress={() => handleOpenLive(room.roomName)}
                style={({pressed}) => [
                  styles.primaryActionBtn,
                  {backgroundColor: palette.dangerSoft, opacity: pressed ? 0.72 : 1},
                ]}>
                <Radio size={12} color={palette.danger} />
                <Text style={[styles.primaryActionText, {color: palette.danger}]}>
                  {t('screens.explore.pvp.liveAction')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.explore.pvp.replayA11y', {room: room.roomName})}
                onPress={() => handleOpenReplay(room.roomName, room.replayTick)}
                hitSlop={4}
                style={({pressed}) => [
                  styles.secondaryActionBtn,
                  {backgroundColor: palette.bgMuted, opacity: pressed ? 0.72 : 1},
                ]}>
                <History size={13} color={palette.textSecondary} />
              </Pressable>
            </>
          ) : (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.explore.pvp.replayA11y', {room: room.roomName})}
                onPress={() => handleOpenReplay(room.roomName, room.replayTick)}
                style={({pressed}) => [
                  styles.primaryActionBtn,
                  {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
                ]}>
                <History size={12} color={palette.accent} />
                <Text style={[styles.primaryActionText, {color: palette.accent}]}>
                  {t('screens.explore.pvp.replayAction')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.explore.pvp.liveA11y', {room: room.roomName})}
                onPress={() => handleOpenLive(room.roomName)}
                hitSlop={4}
                style={({pressed}) => [
                  styles.secondaryActionBtn,
                  {backgroundColor: palette.bgMuted, opacity: pressed ? 0.72 : 1},
                ]}>
                <Radio size={13} color={palette.textSecondary} />
              </Pressable>
            </>
          )}
        </View>
      </View>
    );
  };

  return (
    <FlashList
      data={unsupported ? [] : listRows}
      extraData={`${activeShard}:${interval}:${searchQuery}:${locale}:${palette.appearance}:${grouped.related.length}:${grouped.others.length}`}
      keyExtractor={item => item.key}
      getItemType={item => item.kind}
      renderItem={renderRow}
      ListHeaderComponent={renderHeader()}
      ListEmptyComponent={
        <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
          {loading ? (
            <ActivityIndicator size="small" color={palette.accent} />
          ) : (
            <Swords size={24} color={palette.textMuted} />
          )}
          <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
            {loading
              ? t('screens.explore.pvp.loadingTitle')
              : unsupported
                ? t('screens.explore.pvp.unsupportedTitle')
                : searchQuery.trim()
                  ? t('screens.explore.pvp.emptyFilteredTitle')
                  : t('screens.explore.pvp.emptyTitle')}
          </Text>
          <Text style={[styles.emptyDesc, {color: palette.textSecondary}]}>
            {unsupported
              ? t('screens.explore.pvp.unsupportedDesc')
              : searchQuery.trim()
                ? t('screens.explore.pvp.emptyFilteredDesc')
                : t('screens.explore.pvp.emptyDesc')}
          </Text>
          {unsupported ? (
            <Pressable
              accessibilityRole="button"
              onPress={handleRefresh}
              style={({pressed}) => [
                styles.retryBtn,
                {backgroundColor: palette.accentSoft, opacity: pressed ? 0.75 : 1},
              ]}>
              <Text style={[styles.retryBtnText, {color: palette.accent}]}>
                {t('screens.explore.pvp.retry')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      }
      contentContainerStyle={styles.listContent}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={handleRefresh}
          tintColor={palette.accent}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    paddingBottom: Platform.OS === 'ios' ? 112 : 28,
  },
  headerBlock: {
    gap: SPACING.sm,
    marginBottom: SPACING.xs,
  },
  shardChipsRow: {
    gap: 6,
    paddingVertical: 2,
  },
  shardChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  shardDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  shardChipText: {
    fontSize: 12,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  shardChipCount: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchBox: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    paddingVertical: 0,
    fontFamily: MONO_FONT,
  },
  intervalGroup: {
    flexShrink: 0,
    flexDirection: 'row',
    padding: 2,
    borderRadius: 9,
    borderCurve: 'continuous',
    gap: 2,
  },
  intervalBtn: {
    height: 30,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  intervalText: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  errorCard: {
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  errorText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    paddingBottom: 6,
    paddingHorizontal: 2,
  },
  sectionTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  sectionHeaderTitle: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  sectionHeaderCount: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  roomRowWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  roomMainTap: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  roomTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  roomName: {
    fontSize: 14.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    flexShrink: 0,
  },
  relationBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    flexShrink: 1,
    minWidth: 0,
  },
  relationBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  roomMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  ticksAgoText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  metaDot: {
    fontSize: 12,
  },
  lastTickText: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  roomActions: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  primaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: RADIUS.pill,
  },
  primaryActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  secondaryActionBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCard: {
    marginTop: SPACING.md,
    borderRadius: RADIUS.lg,
    paddingVertical: 32,
    paddingHorizontal: SPACING.lg,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyDesc: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  retryBtn: {
    marginTop: 6,
    height: 34,
    paddingHorizontal: 16,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
