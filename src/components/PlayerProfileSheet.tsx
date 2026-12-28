import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {MessageSquare, RefreshCw, X} from 'lucide-react-native';
import React, {useEffect, useMemo, useRef} from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {formatNumber, formatPercent} from '@core/format';
import type {PlayerProfileSummary} from '@core/leaderboard';
import {
  collectProfileRooms,
  resolveProfileRoomPreviewOverlay,
  type OverviewRoomMiniMapSource,
  type ProfileRoomRef,
} from '@core/profile-room-preview';
import {AppIcon} from '@/components/AppIcon';
import {PlayerBadge} from '@/components/PlayerBadge';
import {ProgressBar} from '@/components/ProgressBar';
import {RoomTerrainThumb} from '@/components/RoomTerrainThumb';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useLeaderboardStore} from '@/stores/useLeaderboardStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {useWorldMapStore} from '@/stores/useWorldMapStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';
import {forceRefreshOfficialBadge} from '@/utils/official-badge-cache';

interface PlayerProfileSheetProps {
  visible: boolean;
  profile: PlayerProfileSummary | null;
  loading: boolean;
  error: string | null;
  serverUrl: string;
  token: string | null;
  currentUserId: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  onClose: () => void;
  onMessagePlayer?: (profile: PlayerProfileSummary) => void;
}

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
let nextProfileSheetOwnerSeq = 0;

export function PlayerProfileSheet({
  visible,
  profile,
  loading,
  error,
  serverUrl,
  token,
  currentUserId,
  mode,
  onClose,
  onMessagePlayer,
}: PlayerProfileSheetProps) {
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const {palette, isDark} = useTheme();
  const router = useRouter();
  const ownerIdRef = useRef<string | null>(null);
  if (!ownerIdRef.current) {
    nextProfileSheetOwnerSeq += 1;
    ownerIdRef.current = `profile-sheet-${nextProfileSheetOwnerSeq}`;
  }
  const ownerId = ownerIdRef.current;

  const overview = useOverviewStore(s => s.overview);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const authUsername = useAuthStore(s => s.username);
  const worldMap2ByKey = useWorldMapStore(s => s.roomMap2ByKey);
  const profileMap2ByKey = useLeaderboardStore(s => s.playerRoomMap2ByKey);
  const openPlayerProfile = useLeaderboardStore(s => s.openPlayerProfile);
  const syncPlayerProfileRoomMap2 = useLeaderboardStore(s => s.syncPlayerProfileRoomMap2);
  const stopPlayerProfileRoomMap2 = useLeaderboardStore(s => s.stopPlayerProfileRoomMap2);

  useEffect(() => {
    syncPlayerProfileRoomMap2({
      ownerId,
      visible,
      profile,
      serverUrl,
      token,
      mode,
    });
  }, [mode, ownerId, profile, serverUrl, syncPlayerProfileRoomMap2, token, visible]);

  useEffect(() => {
    return () => {
      stopPlayerProfileRoomMap2(ownerId);
    };
  }, [ownerId, stopPlayerProfileRoomMap2]);

  const overviewRoomsByKey = useMemo(() => {
    const map: Record<string, OverviewRoomMiniMapSource> = {};
    for (const room of overview?.rooms ?? []) {
      map[`${room.shard}:${room.name.trim().toUpperCase()}`] = room;
    }
    return map;
  }, [overview?.rooms]);

  const handleRefreshProfile = () => {
    if (!profile || mode !== 'live' || loading) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (serverUrl && profile.username) {
      void forceRefreshOfficialBadge({
        serverUrl,
        token,
        username: profile.username,
      });
    }
    void openPlayerProfile(
      {
        serverUrl,
        token,
        username: authUsername,
        userId: currentUserId,
        defaultShard,
        mode,
      },
      {username: profile.username, userId: profile.userId},
      {force: true},
    );
  };

  const handleCloseSheet = () => {
    stopPlayerProfileRoomMap2(ownerId);
    onClose();
  };

  const handleEnterLiveRoom = (roomName: string, shard: string) => {
    void Haptics.selectionAsync();
    stopPlayerProfileRoomMap2(ownerId);
    onClose();
    useWorldMapStore.getState().requestSeamlessRoomNavigation({
      shard,
      roomName,
      enterLive: true,
    });
    router.navigate('/(tabs)/world');
  };

  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;
  const actionBtnBg = isDark ? palette.bgTertiary : palette.bgMuted;

  const shardEntries = useMemo<Array<[string, ProfileRoomRef[]]>>(() => {
    const rooms = collectProfileRooms(profile?.roomsByShard);
    const grouped = new Map<string, ProfileRoomRef[]>();
    for (const room of rooms) {
      const list = grouped.get(room.shard);
      if (list) {
        list.push(room);
      } else {
        grouped.set(room.shard, [room]);
      }
    }
    return Array.from(grouped.entries());
  }, [profile]);

  const canMessage = Boolean(
    profile &&
      onMessagePlayer &&
      profile.userId &&
      profile.userId !== currentUserId &&
      mode !== 'unauthenticated',
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={handleCloseSheet}>
      <SafeAreaView style={[styles.container, {backgroundColor: sheetBg}]} edges={['top', 'bottom']}>
        <View style={styles.grabberRow}>
          <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
        </View>

        <View style={styles.topBar}>
          <Text style={[styles.topBarTitle, {color: palette.textSecondary}]}>
            {t('components.playerProfile.title')}
          </Text>
          <View style={styles.topBarActions}>
            {canMessage && profile ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('components.playerProfile.sendMessageA11y', {
                  username: profile.username,
                })}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onMessagePlayer?.(profile);
                }}
                style={({pressed}) => [
                  styles.messageBtn,
                  {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
                ]}>
                <AppIcon
                  sf="message.fill"
                  size={14}
                  color={palette.accent}
                  fallback={<MessageSquare size={14} color={palette.accent} />}
                />
                <Text style={[styles.messageBtnText, {color: palette.accent}]}>
                  {t('components.playerProfile.sendMessage')}
                </Text>
              </Pressable>
            ) : null}

            {mode === 'live' && profile ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('components.playerProfile.refreshA11y')}
                disabled={loading}
                onPress={handleRefreshProfile}
                style={({pressed}) => [
                  styles.iconBtn,
                  {backgroundColor: actionBtnBg, opacity: pressed || loading ? 0.65 : 1},
                ]}>
                {loading ? (
                  <ActivityIndicator size="small" color={palette.accent} />
                ) : (
                  <AppIcon
                    sf="arrow.clockwise"
                    size={14}
                    weight="semibold"
                    color={palette.textSecondary}
                    fallback={<RefreshCw size={15} color={palette.textSecondary} />}
                  />
                )}
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('components.playerProfile.closeA11y')}
              onPress={handleCloseSheet}
              style={({pressed}) => [
                styles.iconBtn,
                {backgroundColor: actionBtnBg, opacity: pressed ? 0.7 : 1},
              ]}>
              <AppIcon
                sf="xmark"
                size={15}
                weight="semibold"
                color={palette.textSecondary}
                fallback={<X size={18} color={palette.textSecondary} />}
              />
            </Pressable>
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {loading && !profile ? (
            <View style={[styles.centerCard, {backgroundColor: cardBg}]}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={[styles.centerTitle, {color: palette.textPrimary}]}>
                {t('components.playerProfile.loading')}
              </Text>
            </View>
          ) : error && !profile ? (
            <View style={[styles.centerCard, {backgroundColor: palette.dangerSoft}]}>
              <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
            </View>
          ) : !profile ? (
            <View style={[styles.centerCard, {backgroundColor: cardBg}]}>
              <Text style={[styles.centerTitle, {color: palette.textSecondary}]}>
                {t('components.playerProfile.empty')}
              </Text>
            </View>
          ) : (
            <>
              <View style={[styles.heroCard, {backgroundColor: cardBg}]}>
                <View style={styles.heroRow}>
                  <PlayerBadge
                    username={profile.username}
                    badge={profile.badge}
                    serverUrl={serverUrl}
                    token={token}
                    mode={mode}
                    size={62}
                  />
                  <View style={styles.heroInfo}>
                    <Text style={[styles.username, {color: palette.textPrimary}]} numberOfLines={1}>
                      {profile.username}
                    </Text>
                    <Text style={[styles.userIdText, {color: palette.textMuted}]} numberOfLines={1}>
                      ID: {profile.userId}
                    </Text>
                    <View style={styles.heroTags}>
                      <View style={[styles.tagPill, {backgroundColor: palette.accentSoft}]}>
                        <Text style={[styles.tagPillText, {color: palette.accent}]}>
                          GCL Lv.{profile.gclLevel}
                        </Text>
                      </View>
                      <View style={[styles.tagPill, {backgroundColor: actionBtnBg}]}>
                        <Text style={[styles.tagPillText, {color: palette.textSecondary}]}>
                          GPL Lv.{profile.gplLevel}
                        </Text>
                      </View>
                      <View style={[styles.tagPill, {backgroundColor: actionBtnBg}]}>
                        <Text style={[styles.tagPillText, {color: palette.textSecondary}]}>
                          {t('components.playerProfile.roomsTag', {count: profile.totalRooms})}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>

                <View style={[styles.divider, {backgroundColor: palette.separator}]} />

                <View style={styles.progressBlock}>
                  <View style={styles.progressHead}>
                    <Text style={[styles.progressLabel, {color: palette.textPrimary}]}>
                      {t('components.playerProfile.gclTitle', {level: profile.gclLevel})}
                    </Text>
                    <Text style={[styles.progressMeta, {color: palette.textSecondary}]}>
                      {formatNumber(profile.gcl, 'compact', locale, compactNumberStylePreference)} ·{' '}
                      {formatPercent(profile.gclProgressPercent)}
                    </Text>
                  </View>
                  <ProgressBar percent={profile.gclProgressPercent} color={palette.accent} height={5} />
                </View>

                <View style={styles.progressBlock}>
                  <View style={styles.progressHead}>
                    <Text style={[styles.progressLabel, {color: palette.textPrimary}]}>
                      {t('components.playerProfile.gplTitle', {level: profile.gplLevel})}
                    </Text>
                    <Text style={[styles.progressMeta, {color: palette.textSecondary}]}>
                      {formatNumber(profile.power, 'compact', locale, compactNumberStylePreference)} ·{' '}
                      {formatPercent(profile.gplProgressPercent)}
                    </Text>
                  </View>
                  <ProgressBar percent={profile.gplProgressPercent} color={palette.success} height={5} />
                </View>
              </View>

              <View style={styles.rankGrid}>
                <View style={[styles.rankCard, {backgroundColor: cardBg}]}>
                  <Text style={[styles.rankLabel, {color: palette.textMuted}]}>
                    {t('components.playerProfile.worldRankTitle', {
                      season: profile.season ?? t('components.playerProfile.currentMonth'),
                    })}
                  </Text>
                  <Text style={[styles.rankValue, {color: palette.textPrimary}]}>
                    {profile.worldRank !== null
                      ? `#${profile.worldRank}`
                      : t('components.playerProfile.unranked')}
                  </Text>
                  <Text style={[styles.rankScore, {color: palette.textSecondary}]}>
                    {profile.worldScore !== null
                      ? t('components.playerProfile.scoreLabel', {
                          score: formatNumber(profile.worldScore, 'compact', locale, compactNumberStylePreference),
                        })
                      : '—'}
                  </Text>
                </View>

                <View style={[styles.rankCard, {backgroundColor: cardBg}]}>
                  <Text style={[styles.rankLabel, {color: palette.textMuted}]}>
                    {t('components.playerProfile.powerRankTitle', {
                      season: profile.season ?? t('components.playerProfile.currentMonth'),
                    })}
                  </Text>
                  <Text style={[styles.rankValue, {color: palette.textPrimary}]}>
                    {profile.powerRank !== null
                      ? `#${profile.powerRank}`
                      : t('components.playerProfile.unranked')}
                  </Text>
                  <Text style={[styles.rankScore, {color: palette.textSecondary}]}>
                    {profile.powerScore !== null
                      ? t('components.playerProfile.scoreLabel', {
                          score: formatNumber(profile.powerScore, 'compact', locale, compactNumberStylePreference),
                        })
                      : '—'}
                  </Text>
                </View>
              </View>

              <View style={styles.roomsSection}>
                <View style={styles.sectionHeader}>
                  <Text style={[styles.sectionTitle, {color: palette.textSecondary}]}>
                    {t('components.playerProfile.territorySectionTitle')}
                  </Text>
                  <Text style={[styles.sectionHint, {color: palette.textMuted}]}>
                    {t('components.playerProfile.territoryHint')}
                  </Text>
                </View>

                {shardEntries.length === 0 ? (
                  <View style={[styles.centerCard, {backgroundColor: cardBg}]}>
                    <Text style={[styles.centerTitle, {color: palette.textMuted}]}>
                      {t('components.playerProfile.noPublicRooms')}
                    </Text>
                  </View>
                ) : (
                  shardEntries.map(([shard, rooms]) => (
                    <View key={shard} style={styles.shardBlock}>
                      <View style={styles.shardTitleRow}>
                        <Text style={[styles.shardTitle, {color: palette.textPrimary}]}>{shard}</Text>
                        <Text style={[styles.shardCount, {color: palette.textMuted}]}>
                          {t('components.playerProfile.shardRoomCount', {count: rooms.length})}
                        </Text>
                      </View>

                      <View style={styles.thumbGrid}>
                        {rooms.map(room => {
                          const overlay = resolveProfileRoomPreviewOverlay({
                            key: room.key,
                            profileMap2ByKey,
                            worldMap2ByKey,
                            overviewRoomsByKey,
                          });
                          return (
                            <Pressable
                              key={room.key}
                              accessibilityRole="button"
                              accessibilityLabel={t('components.playerProfile.enterRoomA11y', {
                                roomName: room.roomName,
                              })}
                              onPress={() => handleEnterLiveRoom(room.roomName, room.shard)}
                              style={({pressed}) => [
                                styles.thumbCard,
                                {
                                  backgroundColor: cardBg,
                                  opacity: pressed ? 0.72 : 1,
                                },
                              ]}>
                              <RoomTerrainThumb
                                roomMap2={overlay.roomMap2}
                                miniMap={overlay.miniMap}
                                currentUserId={currentUserId}
                                roomName={room.roomName}
                                shard={room.shard}
                                serverUrl={serverUrl}
                                mode={mode}
                                showRclBadge={false}
                                borderRadius={10}
                              />
                              <Text style={[styles.thumbRoomName, {color: palette.textPrimary}]}>
                                {room.roomName}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  ))
                )}
              </View>
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  grabberRow: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 2,
  },
  grabber: {
    width: 36,
    height: 5,
    borderRadius: 2.5,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
  },
  topBarTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  topBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  messageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    height: 36,
    borderRadius: 18,
  },
  messageBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    paddingBottom: 40,
    gap: SPACING.lg,
  },
  centerCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.xl,
    alignItems: 'center',
    gap: SPACING.sm,
  },
  centerTitle: {
    ...TYPOGRAPHY.subhead,
    fontWeight: '600',
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  heroCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  heroInfo: {
    flex: 1,
    gap: 4,
  },
  username: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  userIdText: {
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  heroTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  tagPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  tagPillText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  progressBlock: {
    gap: 6,
  },
  progressHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  progressLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  progressMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  rankGrid: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  rankCard: {
    flex: 1,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    padding: SPACING.md,
    gap: 4,
  },
  rankLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  rankValue: {
    fontSize: 22,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  rankScore: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  roomsSection: {
    gap: SPACING.md,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  sectionTitle: {
    ...TYPOGRAPHY.sectionHeader,
  },
  sectionHint: {
    fontSize: 11,
  },
  shardBlock: {
    gap: SPACING.sm,
  },
  shardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shardTitle: {
    fontSize: 14,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  shardCount: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  thumbGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  thumbCard: {
    width: '31.5%',
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    padding: 6,
    gap: 5,
    alignItems: 'center',
  },
  thumbRoomName: {
    fontSize: 12,
    fontWeight: '600',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
});
