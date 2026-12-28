import {GlassView, isLiquidGlassAvailable} from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import {
  ArrowUpToLine,
  ChevronRight,
  Crosshair,
  Eye,
  History,
  Home,
  PencilLine,
  Star,
  X,
} from 'lucide-react-native';
import React, {useEffect, useState} from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {isInvaderUser, isNpcUserId, isSourceKeeperUser} from '@core/badge';
import {formatNumber, formatRelativeTime} from '@core/format';
import type {RoomSummary} from '@core/overview';
import type {RoomBookmark} from '@core/room-bookmarks';
import {classifyRoomSector, parseRoomName} from '@core/world-coords';
import {
  formatWorldRoomTerminalNodeStatus,
  getDisplayModeMeta,
  formatZoneRemainingDuration,
  getMineralDensityLabel,
  getMineralLabel,
  isZoneActive,
  type MapRoomStat,
  type MapRoomUser,
  type WorldMapDisplayMode,
} from '@core/world-map';
import {
  isSafeModeActive,
  parseHeatMode,
  resolveSignTimestampMs,
  safeModeDeadline,
  type ShardClock,
} from '@core/world-map-stats';
import {AppIcon} from '@/components/AppIcon';
import {PlayerBadge} from '@/components/PlayerBadge';
import {ResourceIcon} from '@/components/ResourceIcon';
import {RoomBookmarkNoteModal} from '@/components/RoomBookmarkNoteModal';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

interface WorldMapRoomCardProps {
  roomName: string;
  shard: string;
  stat: MapRoomStat | undefined;
  owner: MapRoomUser | undefined;
  signer?: MapRoomUser | undefined;
  displayMode: WorldMapDisplayMode;
  shardClock?: ShardClock | null;
  currentUserId: string | null;
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  onCenterRoom: () => void;
  onEnterLiveRoom: () => void;
  onEnterRoomHistory?: () => void;
  onOpenPlayerProfile: (owner: MapRoomUser) => void;
  onClose: () => void;
  bookmarked?: boolean;
  onToggleBookmark?: () => void;
}

function getRoomBadges(
  roomName: string,
  stat: MapRoomStat | undefined,
  nowMs: number,
  locale: ReturnType<typeof useAppTranslation>['locale'],
  t: ReturnType<typeof useAppTranslation>['t'],
  isDark: boolean,
  clock?: ShardClock | null,
): Array<{label: string; bg: string; color: string}> {
  const parsed = parseRoomName(roomName);
  const sectorKind = parsed ? classifyRoomSector(parsed.wx, parsed.wy) : 'normal';
  const tags: Array<{label: string; bg: string; color: string}> = [];

  const timed = (label: string, until?: number | null) =>
    [label, formatZoneRemainingDuration(until, nowMs, locale)].filter(Boolean).join(' · ');
  if (isZoneActive(stat?.openTime, nowMs)) {
    tags.push({label: timed(t('world.opening'), stat?.openTime), bg: 'rgba(56,189,248,0.18)', color: '#38BDF8'});
  }
  if (stat?.status === 'closed' || stat?.status === 'out of borders') {
    tags.push({
      label: t('components.worldRoomSheet.badgeClosed'),
      bg: 'rgba(142,142,147,0.22)',
      color: '#8E8E93',
    });
    return tags;
  }

  if (sectorKind === 'highway') {
    tags.push({
      label: t('components.worldRoomSheet.badgeHighway'),
      bg: 'rgba(142,142,147,0.22)',
      color: '#A1A1AA',
    });
  } else if (sectorKind === 'center') {
    tags.push({
      label: t('components.worldRoomSheet.badgePortal'),
      bg: 'rgba(191,90,242,0.2)',
      color: '#BF5AF2',
    });
  } else if (sectorKind === 'sk') {
    tags.push({
      label: t('components.worldRoomSheet.badgeSk'),
      bg: 'rgba(255,159,10,0.2)',
      color: '#FF9F0A',
    });
  } else if (stat?.isClaimed) {
    tags.push({
      label: t('components.worldRoomSheet.badgeClaimed'),
      bg: 'rgba(48,209,88,0.18)',
      color: '#30D158',
    });
  } else if (stat?.isReserved) {
    tags.push({
      label: t('components.worldRoomSheet.badgeReserved'),
      bg: 'rgba(255,159,10,0.2)',
      color: '#FF9F0A',
    });
  } else {
    tags.push({
      label: t('components.worldRoomSheet.badgeUnclaimed'),
      bg: 'rgba(56,189,248,0.18)',
      color: '#38BDF8',
    });
  }

  if (isZoneActive(stat?.noviceUntil, nowMs)) {
    tags.push({
      label: timed(t('components.worldRoomSheet.badgeNovice'), stat?.noviceUntil),
      bg: 'rgba(52,199,89,0.2)',
      color: '#34C759',
    });
  }
  if (isZoneActive(stat?.respawnUntil, nowMs)) {
    tags.push({
      label: timed(t('components.worldRoomSheet.badgeRespawn'), stat?.respawnUntil),
      bg: 'rgba(59,130,246,0.2)',
      color: '#3B82F6',
    });
  }
  if (stat && isSafeModeActive(stat, nowMs, clock)) {
    const until = safeModeDeadline(stat.safeModeUntil, clock);
    tags.push({
      label: timed(t('world.safeMode'), until),
      bg: isDark ? 'rgba(255, 232, 0, 0.16)' : 'rgba(255, 232, 0, 0.28)',
      color: isDark ? '#CABE52' : '#7A5B00',
    });
  }

  return tags;
}

export function WorldMapRoomCard({
  roomName,
  shard,
  stat,
  owner,
  signer,
  displayMode,
  shardClock,
  currentUserId,
  serverUrl,
  token,
  mode,
  onCenterRoom,
  onEnterLiveRoom,
  onEnterRoomHistory,
  onOpenPlayerProfile,
  onClose,
  bookmarked = false,
  onToggleBookmark,
}: WorldMapRoomCardProps) {
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const {palette, isDark, appearance} = useTheme();
  const useGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const [, refresh] = React.useReducer(n => n + 1, 0);
  React.useEffect(() => {
    if (
      !stat?.openTime &&
      !stat?.noviceUntil &&
      !stat?.respawnUntil &&
      !stat?.safeModeUntil &&
      !stat?.sign?.datetime &&
      !stat?.sign?.time
    ) {
      return;
    }
    const timer = setInterval(refresh, 30000);
    return () => clearInterval(timer);
  }, [stat]);
  const nowMs = Date.now();
  const unavailable = stat?.status === 'closed' || stat?.status === 'out of borders' || isZoneActive(stat?.openTime, nowMs);
  const tags = getRoomBadges(roomName, stat, nowMs, locale, t, isDark, shardClock);
  const modeMeta = getDisplayModeMeta(displayMode, locale);
  const isMe = Boolean(stat?.ownerUserId && currentUserId && stat.ownerUserId === currentUserId);
  const ownerUserId = stat?.ownerUserId ?? null;
  const isInvader = isInvaderUser(ownerUserId, owner?.username);
  const isSourceKeeper = isSourceKeeperUser(ownerUserId, owner?.username);
  const isNpc = isNpcUserId(ownerUserId) || isInvader || isSourceKeeper;
  const resolvedOwner: MapRoomUser | undefined =
    owner ??
    (ownerUserId === '2'
      ? {id: '2', username: 'Invader', badge: null}
      : ownerUserId === '3'
        ? {id: '3', username: 'Source Keeper', badge: null}
        : undefined);
  const resolvedOwnerUsername = isInvader
    ? 'Invader'
    : isSourceKeeper
      ? 'Source Keeper'
      : (resolvedOwner?.username ?? '');

  const signText = stat?.sign?.text?.trim() ? stat.sign.text : null;
  const resolvedSigner = signer && signer.username ? signer : undefined;
  const isSignerInvader = resolvedSigner ? isInvaderUser(resolvedSigner.id, resolvedSigner.username) : false;
  const isSignerSourceKeeper = resolvedSigner ? isSourceKeeperUser(resolvedSigner.id, resolvedSigner.username) : false;
  const isSignerNpc = Boolean(
    resolvedSigner && (isNpcUserId(resolvedSigner.id) || isSignerInvader || isSignerSourceKeeper),
  );
  const resolvedSignerUsername = resolvedSigner
    ? isSignerInvader
      ? 'Invader'
      : isSignerSourceKeeper
        ? 'Source Keeper'
        : resolvedSigner.username
    : '';
  const signTimestampMs = signText ? resolveSignTimestampMs(stat?.sign, shardClock) : null;
  const signRelativeTime =
    signTimestampMs !== null ? formatRelativeTime(signTimestampMs, nowMs, locale) : null;

  const metricLabel = parseHeatMode(displayMode)
    ? modeMeta.label + ' · ' + (stat?.loadedModes[displayMode]
      ? formatNumber(stat.metrics[displayMode] ?? 0, 'compact', locale, compactNumberStylePreference)
      : '…')
    : null;

  const terminalNodeInfo = formatWorldRoomTerminalNodeStatus(stat, displayMode, locale);

  const fallbackBg = isDark ? 'rgba(28, 28, 30, 0.94)' : 'rgba(255, 255, 255, 0.95)';
  const innerPillBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)';

  const content = (
    <View style={styles.cardInner}>
      {/* Top row: Room name + tags + close */}
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <View style={styles.titleLine}>
            <Text style={[styles.roomTitle, {color: palette.textPrimary}]}>{roomName}</Text>
            <Text style={[styles.shardText, {color: palette.textSecondary}]}>· {shard}</Text>
          </View>
          <View style={styles.tagRow}>
            {tags.map(tag => (
              <View key={tag.label} style={[styles.tagPill, {backgroundColor: tag.bg}]}>
                <Text style={[styles.tagText, {color: tag.color}]}>{tag.label}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={styles.headerActions}>
          {onToggleBookmark ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{selected: bookmarked}}
              accessibilityLabel={t(
                bookmarked
                  ? 'components.roomBookmarks.unbookmarkA11y'
                  : 'components.roomBookmarks.bookmarkA11y',
                {roomName},
              )}
              onPress={() => {
                void Haptics.selectionAsync();
                onToggleBookmark();
              }}
              hitSlop={8}
              style={({pressed}) => [
                styles.closeIconBtn,
                {
                  backgroundColor: bookmarked
                    ? 'rgba(245, 180, 0, 0.16)'
                    : innerPillBg,
                  opacity: pressed ? 0.65 : 1,
                },
              ]}>
              <Star
                size={16}
                color={bookmarked ? '#F5B400' : palette.textSecondary}
                fill={bookmarked ? '#F5B400' : 'transparent'}
              />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.worldRoomSheet.deselectRoomA11y')}
            onPress={onClose}
            hitSlop={8}
            style={({pressed}) => [
              styles.closeIconBtn,
              {backgroundColor: innerPillBg, opacity: pressed ? 0.65 : 1},
            ]}>
            <AppIcon
              sf="xmark"
              size={13}
              weight="semibold"
              color={palette.textSecondary}
              fallback={<X size={15} color={palette.textSecondary} />}
            />
          </Pressable>
        </View>
      </View>

      {/* Owner / Reserver row -> opens PlayerProfileSheet for human players only; non-clickable for NPCs */}
      {resolvedOwner && ownerUserId ? (
        isNpc ? (
          <View style={[styles.ownerRow, {backgroundColor: innerPillBg}]}>
            <PlayerBadge
              username={resolvedOwnerUsername}
              badge={resolvedOwner.badge}
              serverUrl={serverUrl}
              token={token}
              mode={mode}
              size={30}
            />
            <View style={styles.ownerInfo}>
              <View style={styles.ownerNameLine}>
                <Text style={[styles.ownerName, {color: palette.textPrimary}]} numberOfLines={1}>
                  {resolvedOwnerUsername}
                </Text>
                <View
                  style={[
                    styles.meBadge,
                    {backgroundColor: isInvader ? palette.dangerSoft : palette.warningSoft},
                  ]}>
                  <Text
                    style={[
                      styles.meBadgeText,
                      {color: isInvader ? palette.danger : palette.warning},
                    ]}>
                    NPC
                  </Text>
                </View>
              </View>
              <Text style={[styles.ownerMeta, {color: palette.textSecondary}]}>
                {stat?.isClaimed
                  ? t('components.worldRoomSheet.npcControlled', {level: stat.ownerLevel})
                  : t('components.worldRoomSheet.npcReserved')}
              </Text>
            </View>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.worldRoomSheet.viewProfileA11y', {
              username: resolvedOwnerUsername,
            })}
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenPlayerProfile(resolvedOwner);
            }}
            style={({pressed}) => [
              styles.ownerRow,
              {backgroundColor: innerPillBg, opacity: pressed ? 0.75 : 1},
            ]}>
            <PlayerBadge
              username={resolvedOwnerUsername}
              badge={resolvedOwner.badge}
              serverUrl={serverUrl}
              token={token}
              mode={mode}
              size={30}
            />
            <View style={styles.ownerInfo}>
              <View style={styles.ownerNameLine}>
                <Text style={[styles.ownerName, {color: palette.textPrimary}]} numberOfLines={1}>
                  {resolvedOwnerUsername}
                </Text>
                {isMe ? (
                  <View style={[styles.meBadge, {backgroundColor: palette.successSoft}]}>
                    <Text style={[styles.meBadgeText, {color: palette.success}]}>
                      {t('components.worldRoomSheet.meTag')}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.ownerMeta, {color: palette.textSecondary}]}>
                {stat?.isClaimed
                  ? t('components.worldRoomSheet.controllerRcl', {level: stat.ownerLevel})
                  : t('components.worldRoomSheet.controllerReserved')}
              </Text>
            </View>
            <AppIcon
              sf="chevron.right"
              size={13}
              weight="semibold"
              color={palette.textMuted}
              fallback={<ChevronRight size={16} color={palette.textMuted} />}
            />
          </Pressable>
        )
      ) : null}

      {/* Mineral + Metric chips */}
      {stat?.isPowerEnabled || stat?.mineral || metricLabel ? (
        <View style={styles.metaRow}>
          {stat?.isPowerEnabled ? (
            <View style={[styles.metaChip, {backgroundColor: innerPillBg}]}>
              <Text style={[styles.metaChipText, {color: palette.textPrimary}]}>{t('world.powerEnabled')}</Text>
            </View>
          ) : null}
          {stat?.mineral ? (
            <View style={[styles.metaChip, {backgroundColor: innerPillBg}]}>
              <ResourceIcon resourceType={stat.mineral.type} size={18} />
              <Text style={[styles.metaChipText, {color: palette.textPrimary}]}>
                {getMineralLabel(stat.mineral.type, locale)} ·{' '}
                {getMineralDensityLabel(stat.mineral.density, locale)}
              </Text>
            </View>
          ) : null}
          {metricLabel ? (
            <View style={[styles.metaChip, {backgroundColor: innerPillBg}]}>
              <Text style={[styles.metaChipText, {color: palette.textPrimary}]}>
                {metricLabel}
              </Text>
            </View>
          ) : (
            <View style={[styles.metaChip, {backgroundColor: innerPillBg}]}>
              <Text style={[styles.metaChipText, {color: palette.textSecondary}]}>
                {t('components.worldRoomSheet.modePrefix', {label: modeMeta.label})}
              </Text>
            </View>
          )}
        </View>
      ) : null}

      {terminalNodeInfo ? (
        <View style={styles.metaRow}>
          <View style={[styles.metaChip, {backgroundColor: innerPillBg}]}>
            <View
              style={[
                styles.terminalDot,
                {
                  backgroundColor:
                    terminalNodeInfo.tone === 'active'
                      ? '#4FD8FF'
                      : terminalNodeInfo.tone === 'warning'
                        ? '#9A9A9A'
                        : palette.textMuted,
                },
              ]}
            />
            <Text style={[styles.metaChipText, {color: palette.textPrimary}]} numberOfLines={1}>
              {t('components.worldRoomSheet.terminalNodePrefix', {
                summary: terminalNodeInfo.summary,
              })}
            </Text>
          </View>
        </View>
      ) : null}

      {signText ? (
        <View style={[styles.signCard, {backgroundColor: innerPillBg}]}>
          <Text style={[styles.signLabel, {color: palette.textSecondary}]}>
            {t('components.worldRoomSheet.signLabel')}
          </Text>
          <Text style={[styles.signBody, {color: palette.textPrimary}]}>
            {`"${signText}"`}
          </Text>
          {resolvedSigner || signRelativeTime ? (
            <View style={styles.signMeta}>
              {resolvedSigner ? (
                isSignerNpc ? (
                  <View style={styles.signSignerRow}>
                    <Text style={[styles.signMetaDash, {color: palette.textSecondary}]}>—</Text>
                    <View style={styles.signBadgeWrap}>
                      <PlayerBadge
                        username={resolvedSignerUsername}
                        badge={resolvedSigner.badge}
                        serverUrl={serverUrl}
                        token={token}
                        mode={mode}
                        size={15}
                      />
                    </View>
                    <Text
                      style={[styles.signSignerName, {color: palette.textSecondary}]}
                      numberOfLines={1}>
                      {resolvedSignerUsername}
                    </Text>
                  </View>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('components.worldRoomSheet.viewProfileA11y', {
                      username: resolvedSignerUsername,
                    })}
                    hitSlop={6}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onOpenPlayerProfile(resolvedSigner);
                    }}
                    style={({pressed}) => [
                      styles.signSignerRow,
                      {opacity: pressed ? 0.65 : 1},
                    ]}>
                    <Text style={[styles.signMetaDash, {color: palette.textSecondary}]}>—</Text>
                    <View style={styles.signBadgeWrap}>
                      <PlayerBadge
                        username={resolvedSignerUsername}
                        badge={resolvedSigner.badge}
                        serverUrl={serverUrl}
                        token={token}
                        mode={mode}
                        size={15}
                      />
                    </View>
                    <Text
                      style={[styles.signSignerName, {color: palette.textPrimary}]}
                      numberOfLines={1}>
                      {resolvedSignerUsername}
                    </Text>
                  </Pressable>
                )
              ) : null}
              {signRelativeTime ? (
                <Text style={[styles.signTimeText, {color: palette.textMuted}]}>
                  {signRelativeTime}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Action Buttons */}
      <View style={styles.actionRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('components.worldRoomSheet.centerRoomA11y', {roomName})}
          onPress={() => {
            void Haptics.selectionAsync();
            onCenterRoom();
          }}
          style={({pressed}) => [
            styles.iconSecondaryBtn,
            {backgroundColor: innerPillBg, opacity: pressed ? 0.72 : 1},
          ]}>
          <AppIcon
            sf="scope"
            size={16}
            color={palette.textPrimary}
            fallback={<Crosshair size={16} color={palette.textPrimary} />}
          />
        </Pressable>

        {onEnterRoomHistory ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.worldRoomSheet.viewHistoryA11y', {roomName})}
            disabled={unavailable}
            onPress={() => {
              void Haptics.selectionAsync();
              onEnterRoomHistory();
            }}
            style={({pressed}) => [
              styles.secondaryBtn,
              {
                backgroundColor: innerPillBg,
                opacity: pressed || unavailable ? 0.65 : 1,
              },
            ]}>
            <AppIcon
              sf="clock.arrow.circlepath"
              size={14}
              color={palette.textPrimary}
              fallback={<History size={14} color={palette.textPrimary} />}
            />
            <Text style={[styles.secondaryBtnText, {color: palette.textPrimary}]} numberOfLines={1}>
              {t('components.worldRoomSheet.historyBtn')}
            </Text>
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('components.worldRoomSheet.enterLiveA11y', {roomName})}
          disabled={unavailable}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onEnterLiveRoom();
          }}
          style={({pressed}) => [
            styles.primaryBtn,
            {
              backgroundColor:
                unavailable ? palette.bgMuted : palette.accent,
              opacity: pressed ? 0.78 : 1,
            },
          ]}>
          <AppIcon
            sf="viewfinder"
            size={15}
            color={unavailable ? palette.textMuted : palette.accentText}
            fallback={
              <Eye
                size={15}
                color={unavailable ? palette.textMuted : palette.accentText}
              />
            }
          />
          <Text
            style={[
              styles.primaryBtnText,
              {color: unavailable ? palette.textMuted : palette.accentText},
            ]}
            numberOfLines={1}>
            {onEnterRoomHistory
              ? t('components.worldRoomSheet.liveBtnShort')
              : t('components.worldRoomSheet.liveBtnFull')}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  if (useGlass) {
    return (
      <GlassView
        glassEffectStyle="regular"
        colorScheme={appearance}
        style={[
          styles.cardShell,
          {borderColor: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)'},
        ]}>
        {content}
      </GlassView>
    );
  }

  return (
    <View
      style={[
        styles.cardShell,
        {
          backgroundColor: fallbackBg,
          borderColor: palette.border,
        },
      ]}>
      {content}
    </View>
  );
}

interface WorldMapMyRoomsModalProps {
  visible: boolean;
  rooms: RoomSummary[];
  bookmarks?: RoomBookmark[];
  currentShard: string;
  onSelectRoom: (roomName: string, shard: string) => void;
  onPinBookmark?: (shard: string, roomName: string) => void;
  onEditBookmarkNote?: (shard: string, roomName: string, note: string) => void;
  onRemoveBookmark?: (shard: string, roomName: string) => void;
  onClose: () => void;
}

export function WorldMapMyRoomsModal({
  visible,
  rooms,
  bookmarks = [],
  currentShard,
  onSelectRoom,
  onPinBookmark,
  onEditBookmarkNote,
  onRemoveBookmark,
  onClose,
}: WorldMapMyRoomsModalProps) {
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const {palette, isDark} = useTheme();
  const [editingBookmark, setEditingBookmark] = useState<RoomBookmark | null>(null);

  useEffect(() => {
    if (!visible) {
      setEditingBookmark(null);
    }
  }, [visible]);
  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;
  const closeBtnBg = isDark ? palette.bgTertiary : palette.bgMuted;
  const hasBookmarks = bookmarks.length > 0;
  const hasRooms = rooms.length > 0;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => {
        if (editingBookmark) {
          setEditingBookmark(null);
          return;
        }
        onClose();
      }}>
      <SafeAreaView style={[styles.modalContainer, {backgroundColor: sheetBg}]} edges={['top', 'bottom']}>
        <View style={styles.grabberRow}>
          <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
        </View>

        <View style={styles.modalHeader}>
          <View style={styles.modalTitleRow}>
            {hasBookmarks ? (
              <Star size={17} color="#F5B400" fill="#F5B400" />
            ) : (
              <AppIcon
                sf="house.fill"
                size={17}
                color={palette.accent}
                fallback={<Home size={17} color={palette.accent} />}
              />
            )}
            <Text style={[styles.modalTitle, {color: palette.textPrimary}]}>
              {t('components.worldRoomSheet.quickJumpTitle')}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.worldRoomSheet.closeMyRoomsA11y')}
            onPress={onClose}
            hitSlop={8}
            style={({pressed}) => [
              styles.closeIconBtn,
              {backgroundColor: closeBtnBg, opacity: pressed ? 0.7 : 1},
            ]}>
            <AppIcon
              sf="xmark"
              size={15}
              weight="semibold"
              color={palette.textSecondary}
              fallback={<X size={16} color={palette.textSecondary} />}
            />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.modalScroll} showsVerticalScrollIndicator={false}>
          {!hasBookmarks && !hasRooms ? (
            <View style={[styles.emptyCard, {backgroundColor: cardBg}]}>
              <Text style={[styles.emptyText, {color: palette.textSecondary}]}>
                {t('components.worldRoomSheet.quickJumpEmpty')}
              </Text>
            </View>
          ) : (
            <>
              {hasBookmarks ? (
                <View style={styles.modalSection}>
                  <Text style={[styles.modalSectionTitle, {color: palette.textSecondary}]}>
                    {t('components.worldRoomSheet.bookmarksSectionTitle', {count: bookmarks.length})}
                  </Text>
                  {bookmarks.map((item, idx) => {
                    const sameShard = item.shard === currentShard;
                    return (
                      <View
                        key={`bm:${item.shard}:${item.roomName}`}
                        style={[styles.myRoomRow, {backgroundColor: cardBg}]}>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => {
                            void Haptics.selectionAsync();
                            onSelectRoom(item.roomName, item.shard);
                            onClose();
                          }}
                          style={({pressed}) => [
                            styles.myRoomMain,
                            {opacity: pressed ? 0.72 : 1},
                          ]}>
                          <View style={styles.myRoomTop}>
                            <Star size={14} color="#F5B400" fill="#F5B400" />
                            <Text style={[styles.myRoomName, {color: palette.textPrimary}]}>
                              {item.roomName}
                            </Text>
                            <View
                              style={[
                                styles.myRoomShardPill,
                                {backgroundColor: sameShard ? palette.accentSoft : palette.bgMuted},
                              ]}>
                              <Text
                                style={[
                                  styles.myRoomShardText,
                                  {color: sameShard ? palette.accent : palette.textSecondary},
                                ]}>
                                {item.shard}
                              </Text>
                            </View>
                          </View>
                          {item.note ? (
                            <Text
                              style={[styles.myRoomMeta, {color: palette.textSecondary}]}
                              numberOfLines={1}>
                              {item.note}
                            </Text>
                          ) : null}
                        </Pressable>

                        <View style={styles.bookmarkRowActions}>
                          {onPinBookmark && idx > 0 ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t('components.roomBookmarks.pinToTopA11y', {
                                roomName: item.roomName,
                              })}
                              hitSlop={6}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                onPinBookmark(item.shard, item.roomName);
                              }}
                              style={({pressed}) => [
                                styles.rowActionBtn,
                                {backgroundColor: closeBtnBg, opacity: pressed ? 0.65 : 1},
                              ]}>
                              <ArrowUpToLine size={14} color={palette.textSecondary} />
                            </Pressable>
                          ) : null}
                          {onEditBookmarkNote ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t('components.roomBookmarks.editNoteA11y', {
                                roomName: item.roomName,
                              })}
                              hitSlop={6}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                setEditingBookmark(item);
                              }}
                              style={({pressed}) => [
                                styles.rowActionBtn,
                                {backgroundColor: closeBtnBg, opacity: pressed ? 0.65 : 1},
                              ]}>
                              <PencilLine size={14} color={palette.textSecondary} />
                            </Pressable>
                          ) : null}
                          {onRemoveBookmark ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t('components.roomBookmarks.unbookmarkA11y', {
                                roomName: item.roomName,
                              })}
                              hitSlop={6}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                onRemoveBookmark(item.shard, item.roomName);
                              }}
                              style={({pressed}) => [
                                styles.rowActionBtn,
                                {
                                  backgroundColor: 'rgba(245, 180, 0, 0.14)',
                                  opacity: pressed ? 0.65 : 1,
                                },
                              ]}>
                              <Star size={14} color="#F5B400" fill="#F5B400" />
                            </Pressable>
                          ) : null}
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : null}

              {hasRooms ? (
                <View style={styles.modalSection}>
                  <Text style={[styles.modalSectionTitle, {color: palette.textSecondary}]}>
                    {t('components.worldRoomSheet.myRoomsSectionTitle', {count: rooms.length})}
                  </Text>
                  {rooms.map(room => {
                    const sameShard = room.shard === currentShard;
                    return (
                      <Pressable
                        key={`${room.shard}:${room.name}`}
                        accessibilityRole="button"
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onSelectRoom(room.name, room.shard);
                          onClose();
                        }}
                        style={({pressed}) => [
                          styles.myRoomRow,
                          {
                            backgroundColor: cardBg,
                            opacity: pressed ? 0.76 : 1,
                          },
                        ]}>
                        <View style={styles.myRoomMain}>
                          <View style={styles.myRoomTop}>
                            <Text style={[styles.myRoomName, {color: palette.textPrimary}]}>
                              {room.name}
                            </Text>
                            <View
                              style={[
                                styles.myRoomShardPill,
                                {backgroundColor: sameShard ? palette.accentSoft : palette.bgMuted},
                              ]}>
                              <Text
                                style={[
                                  styles.myRoomShardText,
                                  {color: sameShard ? palette.accent : palette.textSecondary},
                                ]}>
                                {room.shard}
                              </Text>
                            </View>
                          </View>
                          <Text style={[styles.myRoomMeta, {color: palette.textSecondary}]}>
                            {t('components.worldRoomSheet.myRoomMeta', {
                              rcl: room.rcl,
                              sources: room.sources,
                              energy: formatNumber(
                                room.storedEnergy,
                                'compact',
                                locale,
                                compactNumberStylePreference,
                              ),
                            })}
                          </Text>
                        </View>
                        <AppIcon
                          sf="location.fill"
                          size={16}
                          color={palette.accent}
                          fallback={<Crosshair size={16} color={palette.accent} />}
                        />
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
            </>
          )}
        </ScrollView>

        <RoomBookmarkNoteModal
          inline
          visible={Boolean(editingBookmark)}
          roomName={editingBookmark?.roomName ?? ''}
          shard={editingBookmark?.shard ?? ''}
          initialNote={editingBookmark?.note}
          onSave={note => {
            if (editingBookmark && onEditBookmarkNote) {
              onEditBookmarkNote(editingBookmark.shard, editingBookmark.roomName, note);
            }
          }}
          onClose={() => setEditingBookmark(null)}
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  cardShell: {
    borderRadius: RADIUS.xl,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: {width: 0, height: 6},
    elevation: 8,
  },
  cardInner: {
    padding: 14,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleBlock: {
    flex: 1,
    gap: 5,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  roomTitle: {
    fontSize: 19,
    fontWeight: '800',
    fontFamily: MONO_FONT,
    letterSpacing: -0.3,
  },
  shardText: {
    fontSize: 13,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tagPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  tagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  closeIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ownerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  ownerInfo: {
    flex: 1,
    gap: 1,
  },
  ownerNameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ownerName: {
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  meBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: RADIUS.pill,
  },
  meBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  ownerMeta: {
    fontSize: 12,
    fontWeight: '500',
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  metaChipText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  terminalDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  signCard: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 4,
  },
  signLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  signBody: {
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '400',
  },
  signMeta: {
    alignItems: 'flex-end',
    gap: 2,
    marginTop: 2,
  },
  signSignerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '100%',
  },
  signMetaDash: {
    fontSize: 11.5,
    fontWeight: '500',
    flexShrink: 0,
  },
  signBadgeWrap: {
    flexShrink: 0,
  },
  signSignerName: {
    fontSize: 11.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  signTimeText: {
    fontSize: 11,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 2,
  },
  iconSecondaryBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 38,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 38,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  modalContainer: {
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
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
  },
  modalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modalTitle: {
    ...TYPOGRAPHY.headline,
  },
  modalScroll: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: 32,
    gap: SPACING.md,
  },
  modalSection: {
    gap: SPACING.sm,
  },
  modalSectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.2,
    paddingHorizontal: 2,
  },
  bookmarkRowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowActionBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCard: {
    borderRadius: RADIUS.lg,
    padding: SPACING.xl,
    alignItems: 'center',
  },
  emptyText: {
    ...TYPOGRAPHY.subhead,
    textAlign: 'center',
  },
  myRoomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    gap: SPACING.sm,
  },
  myRoomMain: {
    flex: 1,
    gap: 3,
  },
  myRoomTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  myRoomName: {
    fontSize: 16,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  myRoomShardPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  myRoomShardText: {
    fontSize: 11,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  myRoomMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
});
