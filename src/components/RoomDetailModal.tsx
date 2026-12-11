import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {Eye, History, RefreshCw, X} from 'lucide-react-native';
import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  formatHits,
  formatNumber,
  formatOfficialStatLabel,
  formatPercent,
  formatStructureLabel,
  formatTicks,
} from '@core/format';
import type {RoomSummary} from '@core/overview';
import {ROOM_THUMB_OVERLAY_COLORS, ROOM_THUMB_TERRAIN_COLORS} from '@core/room-thumb';
import {AppIcon} from '@/components/AppIcon';
import {GroupedRow} from '@/components/GroupedRow';
import {GroupedSection} from '@/components/GroupedSection';
import {ProgressBar} from '@/components/ProgressBar';
import {ResourceInventoryGrid} from '@/components/ResourceInventoryGrid';
import {RoomTerrainThumb} from '@/components/RoomTerrainThumb';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useWorldMapStore} from '@/stores/useWorldMapStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

interface RoomDetailModalProps {
  visible: boolean;
  room: RoomSummary | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRefresh: () => void;
  hideLiveRoomAction?: boolean;
  onEnterLiveRoom?: (roomName: string, shard: string) => void;
  onEnterRoomHistory?: (roomName: string, shard: string) => void;
}

export function RoomDetailModal({
  visible,
  room,
  loading,
  error,
  onClose,
  onRefresh,
  hideLiveRoomAction = false,
  onEnterLiveRoom,
  onEnterRoomHistory,
}: RoomDetailModalProps) {
  const {t, locale} = useAppTranslation();
  const {palette, isDark} = useTheme();
  const router = useRouter();
  const serverUrl = useAuthStore(s => s.serverUrl);
  const mode = useAuthStore(s => s.mode);

  if (!room) return null;

  const structureEntries = Object.entries(room.structures).sort((a, b) => b[1] - a[1]);
  const statEntries = Object.entries(room.officialStats).filter(([, v]) => Number(v) > 0);
  const resourceEntries = Object.entries(room.resources)
    .filter(([, v]) => Number(v) > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, 8);

  const energyPct = room.energyCapacity > 0 ? (room.energyAvailable / room.energyCapacity) * 100 : 0;
  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const actionBtnBg = isDark ? palette.bgTertiary : palette.bgMuted;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}>
      <SafeAreaView style={[styles.container, {backgroundColor: sheetBg}]} edges={['top', 'bottom']}>
        <View style={styles.grabberRow}>
          <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
        </View>

        <View style={styles.header}>
          <View style={styles.headerTitleWrap}>
            <View style={styles.titleRow}>
              <Text style={[styles.roomTitle, {color: palette.textPrimary}]}>{room.name}</Text>
              <View style={[styles.badge, {backgroundColor: actionBtnBg}]}>
                <Text style={[styles.badgeText, {color: palette.textSecondary}]}>{room.shard}</Text>
              </View>
              <View style={[styles.badge, {backgroundColor: palette.accentSoft}]}>
                <Text style={[styles.badgeText, {color: palette.accent}]}>RCL {room.rcl}</Text>
              </View>
            </View>
            <Text style={[styles.subtitle, {color: palette.textSecondary}]}>
              {room.mineral?.type
                ? t('components.roomDetail.mineralSummary', {
                    type: room.mineral.type,
                    amount: formatNumber(room.mineral.amount, 'compact', locale),
                  })
                : ''}
              {t('components.roomDetail.sourcesCreepsSummary', {
                sources: room.sources,
                creeps: room.creeps,
              })}
            </Text>
          </View>

          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('components.roomDetail.refreshA11y')}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onRefresh();
              }}
              style={({pressed}) => [
                styles.iconBtn,
                {backgroundColor: actionBtnBg, opacity: pressed ? 0.7 : 1},
              ]}>
              {loading ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : (
                <AppIcon
                  sf="arrow.clockwise"
                  size={16}
                  weight="semibold"
                  color={palette.accent}
                  fallback={<RefreshCw size={17} color={palette.accent} />}
                />
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('components.roomDetail.closeA11y')}
              onPress={onClose}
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
          {error ? (
            <View style={[styles.errorBanner, {backgroundColor: palette.dangerSoft}]}>
              <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
            </View>
          ) : null}

          {!hideLiveRoomAction ? (
            <View style={styles.ctaRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('components.roomDetail.enterLiveA11y', {roomName: room.name})}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  onClose();
                  if (onEnterLiveRoom) {
                    onEnterLiveRoom(room.name, room.shard);
                  } else {
                    useWorldMapStore.getState().requestSeamlessRoomNavigation({
                      shard: room.shard,
                      roomName: room.name,
                      enterLive: true,
                    });
                    router.navigate('/(tabs)/world');
                  }
                }}
                style={({pressed}) => [
                  styles.liveRoomCta,
                  {backgroundColor: palette.accent, opacity: pressed ? 0.8 : 1},
                ]}>
                <AppIcon
                  sf="viewfinder"
                  size={17}
                  weight="semibold"
                  color={palette.accentText}
                  fallback={<Eye size={17} color={palette.accentText} />}
                />
                <Text style={[styles.liveRoomCtaText, {color: palette.accentText}]}>
                  {t('components.roomDetail.liveRoomBtn')}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('components.roomDetail.viewHistoryA11y', {
                  roomName: room.name,
                })}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onClose();
                  if (onEnterRoomHistory) {
                    onEnterRoomHistory(room.name, room.shard);
                  } else {
                    router.push({
                      pathname: '/room/[roomName]',
                      params: {roomName: room.name, shard: room.shard, mode: 'history'},
                    });
                  }
                }}
                style={({pressed}) => [
                  styles.historyRoomCta,
                  {backgroundColor: actionBtnBg, opacity: pressed ? 0.76 : 1},
                ]}>
                <AppIcon
                  sf="clock.arrow.circlepath"
                  size={16}
                  weight="semibold"
                  color={palette.textPrimary}
                  fallback={<History size={16} color={palette.textPrimary} />}
                />
                <Text style={[styles.historyRoomCtaText, {color: palette.textPrimary}]}>
                  {t('components.roomDetail.historyBtn')}
                </Text>
              </Pressable>
            </View>
          ) : null}

          <View style={styles.terrainShowcaseWrap}>
            <View style={styles.terrainThumbBox}>
              <RoomTerrainThumb
                miniMap={room.miniMap}
                roomName={room.name}
                shard={room.shard}
                serverUrl={serverUrl}
                mode={mode}
                rcl={room.rcl}
                hasAlert={room.hostileCreeps > 0 || room.incomingNukes.count > 0}
                alertTone={room.incomingNukes.count > 0 || room.hostileCreeps > 0 ? 'critical' : 'warning'}
                borderRadius={16}
              />
            </View>
            <View style={styles.terrainLegendCol}>
              <Text style={[styles.terrainTitle, {color: palette.textPrimary}]}>
                {t('components.roomDetail.terrainTitle')}
              </Text>
              <Text style={[styles.terrainSub, {color: palette.textSecondary}]}>
                {room.owned
                  ? t('components.roomDetail.ownedRoom')
                  : t('components.roomDetail.publicRoom')}{' '}
                · {t('components.roomDetail.terrainSources', {count: room.sources})}
                {room.mineral?.type
                  ? ` · ${t('components.roomDetail.terrainMineral', {type: room.mineral.type})}`
                  : ''}
              </Text>
              <View style={styles.legendPills}>
                <View style={styles.legendItem}>
                  <View
                    style={[
                      styles.legendSwatch,
                      {backgroundColor: ROOM_THUMB_TERRAIN_COLORS.plain},
                    ]}
                  />
                  <Text style={[styles.legendLabel, {color: palette.textMuted}]}>
                    {t('components.roomDetail.legendPlain')}
                  </Text>
                </View>
                <View style={styles.legendItem}>
                  <View
                    style={[
                      styles.legendSwatch,
                      {backgroundColor: ROOM_THUMB_TERRAIN_COLORS.wall},
                    ]}
                  />
                  <Text style={[styles.legendLabel, {color: palette.textMuted}]}>
                    {t('components.roomDetail.legendWall')}
                  </Text>
                </View>
                <View style={styles.legendItem}>
                  <View
                    style={[
                      styles.legendSwatch,
                      {backgroundColor: ROOM_THUMB_TERRAIN_COLORS.swamp},
                    ]}
                  />
                  <Text style={[styles.legendLabel, {color: palette.textMuted}]}>
                    {t('components.roomDetail.legendSwamp')}
                  </Text>
                </View>
                {room.miniMap ? (
                  <>
                    <View style={styles.legendItem}>
                      <View
                        style={[
                          styles.legendSwatch,
                          {backgroundColor: ROOM_THUMB_OVERLAY_COLORS.structure},
                        ]}
                      />
                      <Text style={[styles.legendLabel, {color: palette.textMuted}]}>
                        {t('components.roomDetail.legendMine')}
                      </Text>
                    </View>
                    <View style={styles.legendItem}>
                      <View
                        style={[
                          styles.legendSwatch,
                          {backgroundColor: ROOM_THUMB_OVERLAY_COLORS.source},
                        ]}
                      />
                      <Text style={[styles.legendLabel, {color: palette.textMuted}]}>
                        {t('components.roomDetail.legendSource')}
                      </Text>
                    </View>
                  </>
                ) : null}
              </View>
            </View>
          </View>

          <GroupedSection title={t('components.roomDetail.sectionControllerEnergy')} surface="tertiary">
            <View style={styles.progressCell}>
              <View style={styles.rowBetween}>
                <Text style={[styles.cellLabel, {color: palette.textPrimary}]}>
                  {t('components.roomDetail.controllerUpgrade')}
                </Text>
                <Text style={[styles.cellValue, {color: palette.textSecondary}]}>
                  {room.rcl >= 8
                    ? t('components.roomDetail.maxRcl')
                    : `${formatNumber(room.progress, 'compact', locale)} / ${formatNumber(room.progressTotal, 'compact', locale)} · ${formatPercent(room.progressPercent)}`}
                </Text>
              </View>
              <ProgressBar
                percent={room.rcl >= 8 ? 100 : room.progressPercent}
                color={room.rcl >= 8 ? palette.success : palette.accent}
                height={5}
              />
              <Text style={[styles.cellCaption, {color: palette.textMuted}]}>
                {t('components.roomDetail.controllerCaption', {
                  downgrade: formatTicks(room.ticksToDowngrade, locale),
                  safeMode: room.safeModeAvailable,
                })}
              </Text>
            </View>

            <View style={[styles.insetDivider, {backgroundColor: palette.separator}]} />

            <View style={styles.progressCell}>
              <View style={styles.rowBetween}>
                <Text style={[styles.cellLabel, {color: palette.textPrimary}]}>
                  {t('components.roomDetail.spawnExtEnergy')}
                </Text>
                <Text style={[styles.cellValue, {color: palette.textSecondary}]}>
                  {formatNumber(room.energyAvailable, 'full', locale)} /{' '}
                  {formatNumber(room.energyCapacity, 'full', locale)}
                </Text>
              </View>
              <ProgressBar percent={energyPct} color={palette.warning} height={5} />
            </View>

            <View style={[styles.insetDivider, {backgroundColor: palette.separator}]} />

            <GroupedRow
              label={t('components.roomDetail.storageEnergy')}
              value={formatNumber(room.storageEnergy, 'compact', locale)}
            />
            <GroupedRow
              label={t('components.roomDetail.terminalEnergy')}
              value={formatNumber(room.terminalEnergy, 'compact', locale)}
            />
            <GroupedRow
              label={t('components.roomDetail.constructionSites')}
              value={String(room.constructionSites)}
              isLast
            />
          </GroupedSection>

          <GroupedSection
            title={t('components.roomDetail.sectionStructuresSpawning')}
            surface="tertiary">
            <GroupedRow
              label={t('components.roomDetail.towersAndMinEnergy')}
              value={t('components.roomDetail.towersValue', {
                count: room.towerCount,
                minEnergy: room.towerMinEnergy ?? '—',
              })}
            />
            <GroupedRow
              label={t('components.roomDetail.minRampartHits')}
              value={formatHits(room.minRampartHits, locale)}
            />
            <GroupedRow
              label={t('components.roomDetail.minWallHits')}
              value={formatHits(room.minWallHits, locale)}
              isLast={room.spawns.length === 0}
            />
            {room.spawns.map((sp, idx) => (
              <GroupedRow
                key={sp.name}
                label={t('components.roomDetail.spawnPrefix', {name: sp.name})}
                value={
                  sp.spawning
                    ? `${sp.spawning} · ${formatTicks(sp.remainingTicks, locale)}`
                    : t('components.roomDetail.spawnIdle')
                }
                isLast={idx === room.spawns.length - 1}
              />
            ))}
          </GroupedSection>

          {statEntries.length > 0 ? (
            <GroupedSection title={t('components.roomDetail.sectionOfficialStats')} surface="tertiary">
              {statEntries.map(([key, val], idx) => (
                <GroupedRow
                  key={key}
                  label={formatOfficialStatLabel(key, locale)}
                  value={formatNumber(val, 'compact', locale)}
                  isLast={idx === statEntries.length - 1}
                />
              ))}
            </GroupedSection>
          ) : null}

          {structureEntries.length > 0 || resourceEntries.length > 0 ? (
            <GroupedSection
              title={t('components.roomDetail.sectionStructuresInventory')}
              surface="tertiary">
              {structureEntries.length > 0 ? (
                <View style={styles.tagSection}>
                  <Text style={[styles.tagSectionLabel, {color: palette.textMuted}]}>
                    {t('components.roomDetail.structureCounts')}
                  </Text>
                  <View style={styles.tagWrap}>
                    {structureEntries.map(([key, count]) => (
                      <View key={key} style={[styles.tag, {backgroundColor: palette.bgMuted}]}>
                        <Text style={[styles.tagText, {color: palette.textPrimary}]}>
                          {formatStructureLabel(key, locale)} × {count}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {structureEntries.length > 0 && resourceEntries.length > 0 ? (
                <View style={[styles.insetDivider, {backgroundColor: palette.separator}]} />
              ) : null}

              {resourceEntries.length > 0 ? (
                <View style={styles.tagSection}>
                  <Text style={[styles.tagSectionLabel, {color: palette.textMuted}]}>
                    {t('components.roomDetail.primaryInventory')}
                  </Text>
                  <ResourceInventoryGrid
                    resources={resourceEntries.map(([type, amount]) => ({
                      type,
                      amount: Number(amount),
                    }))}
                    amountMode="compact"
                    variant="card"
                  />
                </View>
              ) : null}
            </GroupedSection>
          ) : null}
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
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    gap: SPACING.md,
  },
  headerTitleWrap: {
    flex: 1,
    gap: 4,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  roomTitle: {
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
  subtitle: {
    ...TYPOGRAPHY.footnote,
  },
  badge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    paddingBottom: 40,
    gap: SPACING.xl,
  },
  errorBanner: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
  ctaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  liveRoomCta: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  liveRoomCtaText: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  historyRoomCta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 46,
    paddingHorizontal: 16,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  historyRoomCtaText: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  terrainShowcaseWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
  },
  terrainThumbBox: {
    width: 118,
    height: 118,
  },
  terrainLegendCol: {
    flex: 1,
    gap: 6,
  },
  terrainTitle: {
    ...TYPOGRAPHY.headline,
  },
  terrainSub: {
    ...TYPOGRAPHY.footnote,
    fontVariant: ['tabular-nums'],
  },
  legendPills: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 4,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendSwatch: {
    width: 10,
    height: 10,
    borderRadius: 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  legendLabel: {
    fontSize: 11,
  },
  progressCell: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 14,
    gap: 8,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  cellLabel: {
    ...TYPOGRAPHY.body,
  },
  cellValue: {
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
    textAlign: 'right',
  },
  cellCaption: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.lg,
  },
  tagSection: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 14,
    gap: SPACING.sm,
  },
  tagSectionLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tag: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
  },
  tagText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
