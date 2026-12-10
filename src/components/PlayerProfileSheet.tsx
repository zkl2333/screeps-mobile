import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {MessageSquare, X} from 'lucide-react-native';
import React, {useMemo, useState} from 'react';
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
import type {RoomSummary} from '@core/overview';
import {AppIcon} from '@/components/AppIcon';
import {PlayerBadge} from '@/components/PlayerBadge';
import {ProgressBar} from '@/components/ProgressBar';
import {RoomDetailModal} from '@/components/RoomDetailModal';
import {RoomTerrainThumb} from '@/components/RoomTerrainThumb';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {useWorldMapStore} from '@/stores/useWorldMapStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

interface PlayerProfileSheetProps {
  visible: boolean;
  profile: PlayerProfileSummary | null;
  loading: boolean;
  error: string | null;
  terrains: Record<string, string>;
  serverUrl: string;
  token: string | null;
  currentUserId: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  onClose: () => void;
  onMessagePlayer?: (profile: PlayerProfileSummary) => void;
}

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

export function PlayerProfileSheet({
  visible,
  profile,
  loading,
  error,
  terrains,
  serverUrl,
  token,
  currentUserId,
  mode,
  onClose,
  onMessagePlayer,
}: PlayerProfileSheetProps) {
  const {palette, isDark} = useTheme();
  const router = useRouter();
  const [selectedRoomRef, setSelectedRoomRef] = useState<{name: string; shard: string} | null>(null);

  const overview = useOverviewStore(s => s.overview);
  const lookupRoom = useOverviewStore(s => s.lookupRoom);
  const roomDetailLoading = useOverviewStore(s => s.roomDetailLoading);
  const roomDetailError = useOverviewStore(s => s.roomDetailError);
  const lookupAndOpenRoom = useOverviewStore(s => s.lookupAndOpenRoom);
  const refreshRoomDetail = useOverviewStore(s => s.refreshRoomDetail);
  const closeRoomDetail = useOverviewStore(s => s.closeRoomDetail);

  const activeRoomDetail = useMemo<RoomSummary | null>(() => {
    if (!selectedRoomRef) return null;
    const owned = overview?.rooms.find(
      r => r.name === selectedRoomRef.name && r.shard === selectedRoomRef.shard,
    );
    if (owned) return owned;
    if (
      lookupRoom &&
      lookupRoom.name === selectedRoomRef.name &&
      lookupRoom.shard === selectedRoomRef.shard
    ) {
      return lookupRoom;
    }
    return null;
  }, [lookupRoom, overview?.rooms, selectedRoomRef]);

  const handleOpenRoom = async (roomName: string, shard: string) => {
    if (mode === 'unauthenticated') return;
    void Haptics.selectionAsync();
    setSelectedRoomRef({name: roomName, shard});
    await lookupAndOpenRoom(
      {serverUrl, token: token ?? '', userId: currentUserId, mode},
      roomName,
      shard,
    );
  };

  const handleCloseRoom = () => {
    setSelectedRoomRef(null);
    closeRoomDetail();
  };

  const handleCloseSheet = () => {
    setSelectedRoomRef(null);
    closeRoomDetail();
    onClose();
  };

  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;
  const actionBtnBg = isDark ? palette.bgTertiary : palette.bgMuted;

  const shardEntries = useMemo(
    () =>
      profile
        ? Object.entries(profile.roomsByShard).sort((a, b) => a[0].localeCompare(b[0]))
        : [],
    [profile],
  );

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
      onRequestClose={handleCloseSheet}>
      <SafeAreaView style={[styles.container, {backgroundColor: sheetBg}]} edges={['top', 'bottom']}>
        <View style={styles.grabberRow}>
          <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
        </View>

        <View style={styles.topBar}>
          <Text style={[styles.topBarTitle, {color: palette.textSecondary}]}>玩家主页</Text>
          <View style={styles.topBarActions}>
            {canMessage && profile ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`向 ${profile.username} 发站内信`}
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
                <Text style={[styles.messageBtnText, {color: palette.accent}]}>发站内信</Text>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭玩家主页"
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
          {loading ? (
            <View style={[styles.centerCard, {backgroundColor: cardBg}]}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={[styles.centerTitle, {color: palette.textPrimary}]}>正在检索玩家档案…</Text>
            </View>
          ) : error ? (
            <View style={[styles.centerCard, {backgroundColor: palette.dangerSoft}]}>
              <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
            </View>
          ) : !profile ? (
            <View style={[styles.centerCard, {backgroundColor: cardBg}]}>
              <Text style={[styles.centerTitle, {color: palette.textSecondary}]}>暂无玩家档案信息</Text>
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
                          {profile.totalRooms} 房间
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>

                <View style={[styles.divider, {backgroundColor: palette.separator}]} />

                <View style={styles.progressBlock}>
                  <View style={styles.progressHead}>
                    <Text style={[styles.progressLabel, {color: palette.textPrimary}]}>
                      全局控制等级 (GCL {profile.gclLevel})
                    </Text>
                    <Text style={[styles.progressMeta, {color: palette.textSecondary}]}>
                      {formatNumber(profile.gcl)} · {formatPercent(profile.gclProgressPercent)}
                    </Text>
                  </View>
                  <ProgressBar percent={profile.gclProgressPercent} color={palette.accent} height={5} />
                </View>

                <View style={styles.progressBlock}>
                  <View style={styles.progressHead}>
                    <Text style={[styles.progressLabel, {color: palette.textPrimary}]}>
                      超能等级 (GPL {profile.gplLevel})
                    </Text>
                    <Text style={[styles.progressMeta, {color: palette.textSecondary}]}>
                      {formatNumber(profile.power)} · {formatPercent(profile.gplProgressPercent)}
                    </Text>
                  </View>
                  <ProgressBar percent={profile.gplProgressPercent} color={palette.success} height={5} />
                </View>
              </View>

              <View style={styles.rankGrid}>
                <View style={[styles.rankCard, {backgroundColor: cardBg}]}>
                  <Text style={[styles.rankLabel, {color: palette.textMuted}]}>
                    世界榜 ({profile.season ?? '当月'})
                  </Text>
                  <Text style={[styles.rankValue, {color: palette.textPrimary}]}>
                    {profile.worldRank !== null ? `#${profile.worldRank}` : '未上榜'}
                  </Text>
                  <Text style={[styles.rankScore, {color: palette.textSecondary}]}>
                    {profile.worldScore !== null ? `积分 ${formatNumber(profile.worldScore)}` : '—'}
                  </Text>
                </View>

                <View style={[styles.rankCard, {backgroundColor: cardBg}]}>
                  <Text style={[styles.rankLabel, {color: palette.textMuted}]}>
                    Power 榜 ({profile.season ?? '当月'})
                  </Text>
                  <Text style={[styles.rankValue, {color: palette.textPrimary}]}>
                    {profile.powerRank !== null ? `#${profile.powerRank}` : '未上榜'}
                  </Text>
                  <Text style={[styles.rankScore, {color: palette.textSecondary}]}>
                    {profile.powerScore !== null ? `积分 ${formatNumber(profile.powerScore)}` : '—'}
                  </Text>
                </View>
              </View>

              <View style={styles.roomsSection}>
                <View style={styles.sectionHeader}>
                  <Text style={[styles.sectionTitle, {color: palette.textSecondary}]}>
                    领地与控制房间
                  </Text>
                  <Text style={[styles.sectionHint, {color: palette.textMuted}]}>
                    点击地形缩略图查看房间详情
                  </Text>
                </View>

                {shardEntries.length === 0 ? (
                  <View style={[styles.centerCard, {backgroundColor: cardBg}]}>
                    <Text style={[styles.centerTitle, {color: palette.textMuted}]}>
                      该玩家当前名下暂无公开房间
                    </Text>
                  </View>
                ) : (
                  shardEntries.map(([shard, rooms]) => (
                    <View key={shard} style={styles.shardBlock}>
                      <View style={styles.shardTitleRow}>
                        <Text style={[styles.shardTitle, {color: palette.textPrimary}]}>{shard}</Text>
                        <Text style={[styles.shardCount, {color: palette.textMuted}]}>
                          {rooms.length} 座
                        </Text>
                      </View>

                      <View style={styles.thumbGrid}>
                        {rooms.map(roomName => {
                          const key = `${shard}:${roomName}`;
                          const encoded = terrains[key] ?? null;
                          return (
                            <Pressable
                              key={key}
                              accessibilityRole="button"
                              accessibilityLabel={`查看房间 ${roomName}`}
                              onPress={() => void handleOpenRoom(roomName, shard)}
                              style={({pressed}) => [
                                styles.thumbCard,
                                {
                                  backgroundColor: cardBg,
                                  opacity: pressed ? 0.72 : 1,
                                },
                              ]}>
                              <RoomTerrainThumb
                                encodedTerrain={encoded}
                                roomName={roomName}
                                shard={shard}
                                serverUrl={serverUrl}
                                mode={mode}
                                showRclBadge={false}
                                borderRadius={10}
                              />
                              <Text style={[styles.thumbRoomName, {color: palette.textPrimary}]}>
                                {roomName}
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

        <RoomDetailModal
          visible={visible && Boolean(selectedRoomRef && activeRoomDetail)}
          room={activeRoomDetail}
          encodedTerrain={
            selectedRoomRef
              ? terrains[`${selectedRoomRef.shard}:${selectedRoomRef.name}`] ?? null
              : null
          }
          loading={roomDetailLoading}
          error={roomDetailError}
          onClose={handleCloseRoom}
          onEnterLiveRoom={(roomName, shard) => {
            handleCloseSheet();
            useWorldMapStore.getState().requestSeamlessRoomNavigation({
              shard,
              roomName,
              enterLive: true,
            });
            router.navigate('/(tabs)/world');
          }}
          onRefresh={() => {
            if (selectedRoomRef && mode !== 'unauthenticated') {
              void refreshRoomDetail(
                {serverUrl, token: token ?? '', mode},
                selectedRoomRef.name,
                selectedRoomRef.shard,
              );
            }
          }}
        />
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
