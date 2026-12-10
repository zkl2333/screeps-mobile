import {GlassView, isLiquidGlassAvailable} from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import {ChevronRight, Sparkles, X} from 'lucide-react-native';
import React, {useMemo} from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {formatHits, formatNumber, formatPercent, formatTicks} from '@core/format';
import {
  buildObjectInspectSections,
  getObjectTypeLabel,
  type CreepBodyPartSlot,
  type InspectTone,
  type ObjectInspectOwner,
} from '@core/live-room-inspector';
import type {
  LiveRoomObject,
  LiveRoomSummaryStats,
  LiveRoomUser,
} from '@core/live-room-state';
import {AppIcon} from '@/components/AppIcon';
import {PlayerBadge} from '@/components/PlayerBadge';
import {ProgressBar} from '@/components/ProgressBar';
import {ResourceInventoryGrid} from '@/components/ResourceInventoryGrid';
import type {LiveRoomTileCoord} from '@/stores/useLiveRoomStore';
import {RADIUS} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
const BODY_MATRIX_COLS = 10;

function chunkBodySlots(slots: CreepBodyPartSlot[], cols: number): CreepBodyPartSlot[][] {
  const rows: CreepBodyPartSlot[][] = [];
  for (let i = 0; i < slots.length; i += cols) {
    rows.push(slots.slice(i, i + cols));
  }
  return rows;
}

interface LiveRoomInspectorSheetProps {
  selectedTile: LiveRoomTileCoord | null;
  tileObjects: LiveRoomObject[];
  activeObject: LiveRoomObject | null;
  terrainChar: string | null;
  users: Record<string, LiveRoomUser>;
  gameTime: number | null;
  currentUserId: string | null;
  summary: LiveRoomSummaryStats;
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  bottomInset: number;
  onSelectObjectId: (objectId: string) => void;
  onOpenPlayerProfile: (owner: ObjectInspectOwner) => void;
  onClose: () => void;
}

function getTerrainLabel(ch: string | null): string {
  if (ch === '1' || ch === '3') return '天然墙壁';
  if (ch === '2') return '沼泽地形（移动消耗 5 倍）';
  return '平地地形';
}

function getTerrainSwatch(ch: string | null): string {
  if (ch === '1' || ch === '3') return '#111317';
  if (ch === '2') return '#2E4722';
  return '#3A3A40';
}

export function LiveRoomInspectorSheet({
  selectedTile,
  tileObjects,
  activeObject,
  terrainChar,
  users,
  gameTime,
  currentUserId,
  summary,
  serverUrl,
  token,
  mode,
  bottomInset,
  onSelectObjectId,
  onOpenPlayerProfile,
  onClose,
}: LiveRoomInspectorSheetProps) {
  const {palette, isDark, appearance} = useTheme();
  const useGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const fallbackBg = isDark ? 'rgba(20, 22, 28, 0.94)' : 'rgba(255, 255, 255, 0.96)';
  const subtleBg = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(0, 0, 0, 0.06)';
  const cardSurfaceBg = isDark ? 'rgba(10, 14, 22, 0.68)' : 'rgba(255, 255, 255, 0.84)';
  const borderCol = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.09)';
  const cardBorderCol = isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(0, 0, 0, 0.07)';

  const report = useMemo(() => {
    if (!activeObject) return null;
    return buildObjectInspectSections(activeObject, users, gameTime, currentUserId);
  }, [activeObject, currentUserId, gameTime, users]);

  const bottomOffset = Math.max(0, bottomInset);

  const resolveToneColor = (tone: InspectTone | undefined, fallback: string) => {
    if (tone === 'danger') return palette.danger;
    if (tone === 'warning') return palette.warning;
    if (tone === 'success') return palette.success;
    if (tone === 'accent') return palette.accent;
    return fallback;
  };

  // Compact summary bar when no tile is selected
  if (!selectedTile) {
    const summaryInner = (
      <View style={styles.summaryBarInner}>
        <View style={styles.summaryMetricGroup}>
          <View style={styles.summaryPill}>
            <View style={[styles.dot, {backgroundColor: palette.success}]} />
            <Text style={[styles.summaryText, {color: palette.textPrimary}]}>
              己方 {summary.myCreeps}
            </Text>
          </View>
          {summary.hostileCreeps > 0 ? (
            <View style={[styles.summaryPill, {backgroundColor: palette.dangerSoft}]}>
              <View style={[styles.dot, {backgroundColor: palette.danger}]} />
              <Text style={[styles.summaryText, {color: palette.danger}]}>
                敌方 {summary.hostileCreeps}
              </Text>
            </View>
          ) : (
            <View style={styles.summaryPill}>
              <View style={[styles.dot, {backgroundColor: palette.textMuted}]} />
              <Text style={[styles.summaryText, {color: palette.textSecondary}]}>
                敌方 0
              </Text>
            </View>
          )}
          <View style={styles.summaryPill}>
            <Text style={[styles.summaryText, {color: palette.warning}]}>
              {summary.energyCapacity > 0
                ? `⚡ ${formatNumber(summary.energyAvailable)}/${formatNumber(summary.energyCapacity)}`
                : summary.sourceCount > 0
                  ? `⚡ 能量源 ${formatNumber(summary.sourceEnergyAvailable)}/${formatNumber(summary.sourceEnergyCapacity)}`
                  : `⚡ ${formatNumber(summary.energyAvailable)}/${formatNumber(summary.energyCapacity)}`}
            </Text>
          </View>
        </View>
        <Text style={[styles.summaryHint, {color: palette.textMuted}]} numberOfLines={1}>
          点击格子查详情
        </Text>
      </View>
    );

    return (
      <View style={[styles.summaryWrap, {bottom: bottomOffset}]} pointerEvents="box-none">
        {useGlass ? (
          <GlassView
            glassEffectStyle="regular"
            colorScheme={appearance}
            style={[styles.summaryShell, {borderColor: borderCol}]}>
            {summaryInner}
          </GlassView>
        ) : (
          <View style={[styles.summaryShell, {backgroundColor: fallbackBg, borderColor: borderCol}]}>
            {summaryInner}
          </View>
        )}
      </View>
    );
  }

  // Empty terrain tile inspector
  if (!activeObject || !report) {
    const emptyInner = (
      <View style={styles.emptySheetInner}>
        <View style={styles.sheetHeader}>
          <View style={styles.emptyTitleRow}>
            <View
              style={[
                styles.terrainSwatch,
                {backgroundColor: getTerrainSwatch(terrainChar), borderColor: borderCol},
              ]}
            />
            <View style={styles.headerTitleCol}>
              <Text style={[styles.objectTitle, {color: palette.textPrimary}]}>
                {getTerrainLabel(terrainChar)}
              </Text>
              <Text style={[styles.coordSubtitle, {color: palette.textSecondary}]}>
                坐标 ({selectedTile.x}, {selectedTile.y}) · 该格无建筑或 creep
              </Text>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭检查面板"
            onPress={onClose}
            hitSlop={7}
            style={({pressed}) => [
              styles.closeBtn,
              {backgroundColor: subtleBg, opacity: pressed ? 0.65 : 1},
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
    );

    return (
      <View style={[styles.sheetWrap, {bottom: bottomOffset}]} pointerEvents="box-none">
        {useGlass ? (
          <GlassView
            glassEffectStyle="regular"
            colorScheme={appearance}
            style={[styles.sheetShell, {borderColor: borderCol}]}>
            {emptyInner}
          </GlassView>
        ) : (
          <View style={[styles.sheetShell, {backgroundColor: fallbackBg, borderColor: borderCol}]}>
            {emptyInner}
          </View>
        )}
      </View>
    );
  }

  const hitsColor = resolveToneColor(report.hits?.tone, palette.accent);
  const showCreepStatusStrip = report.fatigue !== null;
  const showHeaderTtl = !showCreepStatusStrip && report.ttl !== null;
  const storeCapacityPercent =
    report.store.capacity !== null && report.store.capacity > 0
      ? Math.max(0, Math.min(100, (report.store.used / report.store.capacity) * 100))
      : null;

  const sheetBody = (
    <View style={styles.sheetInner}>
      {/* Multi-object switcher strip when > 1 object is on the same tile */}
      {tileObjects.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.switcherRow}>
          {tileObjects.map(item => {
            const active = item._id === activeObject._id;
            const shortLabel = item.name
              ? `${getObjectTypeLabel(item.type)} · ${item.name}`
              : getObjectTypeLabel(item.type);
            return (
              <Pressable
                key={item._id}
                accessibilityRole="button"
                accessibilityState={{selected: active}}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onSelectObjectId(item._id);
                }}
                style={({pressed}) => [
                  styles.switcherPill,
                  {
                    backgroundColor: active ? palette.accent : subtleBg,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}>
                <Text
                  style={[
                    styles.switcherText,
                    {color: active ? palette.accentText : palette.textPrimary},
                  ]}
                  numberOfLines={1}>
                  {shortLabel}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {/* Header */}
      <View style={styles.sheetHeader}>
        <View style={styles.headerTitleCol}>
          <View style={styles.titleLine}>
            <Text style={[styles.objectTitle, {color: palette.textPrimary}]} numberOfLines={1}>
              {report.title}
            </Text>
            <View style={[styles.coordPill, {backgroundColor: subtleBg}]}>
              <Text style={[styles.coordPillText, {color: palette.textSecondary}]}>
                ({report.x}, {report.y})
              </Text>
            </View>
          </View>
          {showHeaderTtl ? (
            <Text style={[styles.coordSubtitle, {color: palette.textSecondary}]}>
              TTL {formatTicks(report.ttl)}
              {report.say ? ` · 「${report.say}」` : ''}
            </Text>
          ) : report.say ? (
            <Text style={[styles.coordSubtitle, {color: palette.accent}]}>
              发言：「{report.say}」
            </Text>
          ) : null}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭对象检查"
          onPress={onClose}
          hitSlop={7}
          style={({pressed}) => [
            styles.closeBtn,
            {backgroundColor: subtleBg, opacity: pressed ? 0.65 : 1},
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

      {/* Scrollable Inspector Details */}
      <ScrollView
        style={styles.detailScroll}
        contentContainerStyle={styles.detailScrollContent}
        showsVerticalScrollIndicator={false}>
        {/* Primary Vitals Card: Hits (+ Fatigue & TTL for creeps) */}
        {report.hits || showCreepStatusStrip ? (
          <View
            style={[
              styles.blockCard,
              {backgroundColor: cardSurfaceBg, borderColor: cardBorderCol},
            ]}>
            {report.hits ? (
              <>
                <View style={styles.rowBetween}>
                  <Text style={[styles.blockLabel, {color: palette.textSecondary}]}>
                    {report.hits.label}
                  </Text>
                  <Text style={[styles.blockMonoVal, {color: palette.textPrimary}]}>
                    {report.hits.max
                      ? `${formatHits(report.hits.current)} / ${formatHits(report.hits.max)}`
                      : formatHits(report.hits.current)}
                  </Text>
                </View>
                {report.hits.percent !== null ? (
                  <ProgressBar percent={report.hits.percent} color={hitsColor} height={5} />
                ) : null}
              </>
            ) : null}

            {showCreepStatusStrip ? (
              <View
                style={[
                  styles.vitalsStrip,
                  report.hits && {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: cardBorderCol,
                    paddingTop: 7,
                  },
                ]}>
                <View style={styles.vitalCell}>
                  <Text style={[styles.vitalLabel, {color: palette.textSecondary}]}>疲劳</Text>
                  {report.fatigue! > 0 ? (
                    <View style={[styles.fatigueWarnPill, {backgroundColor: palette.warningSoft}]}>
                      <Text style={[styles.vitalMonoVal, {color: palette.warning}]}>
                        {formatNumber(report.fatigue, 'full')}
                      </Text>
                    </View>
                  ) : (
                    <Text style={[styles.vitalMonoVal, {color: palette.success}]}>0</Text>
                  )}
                </View>

                {report.ttl !== null ? (
                  <>
                    <View style={[styles.vitalDivider, {backgroundColor: cardBorderCol}]} />
                    <View style={styles.vitalCell}>
                      <Text style={[styles.vitalLabel, {color: palette.textSecondary}]}>
                        剩余寿命
                      </Text>
                      <Text
                        style={[
                          styles.vitalMonoVal,
                          {color: report.ttl < 150 ? palette.warning : palette.textPrimary},
                        ]}>
                        {formatTicks(report.ttl)}
                      </Text>
                    </View>
                  </>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Spawning Progress */}
        {report.spawning ? (
          <View
            style={[
              styles.blockCard,
              {backgroundColor: cardSurfaceBg, borderColor: cardBorderCol},
            ]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.blockLabel, {color: palette.accent}]}>
                正在孵化 · {report.spawning.name}
              </Text>
              <Text style={[styles.blockMonoVal, {color: palette.textPrimary}]}>
                {report.spawning.remainingTicks !== null
                  ? formatTicks(report.spawning.remainingTicks)
                  : '孵化中'}
                {report.spawning.progressPercent !== null
                  ? ` · ${formatPercent(report.spawning.progressPercent)}`
                  : ''}
              </Text>
            </View>
            {report.spawning.progressPercent !== null ? (
              <ProgressBar
                percent={report.spawning.progressPercent}
                color={palette.accent}
                height={5}
              />
            ) : null}
          </View>
        ) : null}

        {/* Controller / ConstructionSite Progress */}
        {report.progress ? (
          <View
            style={[
              styles.blockCard,
              {backgroundColor: cardSurfaceBg, borderColor: cardBorderCol},
            ]}>
            <View style={styles.rowBetween}>
              <Text
                style={[
                  styles.blockLabel,
                  {color: resolveToneColor(report.progress.tone, palette.accent)},
                ]}>
                {report.progress.label}
              </Text>
              <Text style={[styles.blockMonoVal, {color: palette.textPrimary}]}>
                {formatNumber(report.progress.current, 'full')} /{' '}
                {formatNumber(report.progress.total, 'full')} (
                {formatPercent(
                  report.progress.total > 0
                    ? (report.progress.current / report.progress.total) * 100
                    : report.progress.percent,
                )}
                )
              </Text>
            </View>
            <ProgressBar
              percent={report.progress.percent}
              color={resolveToneColor(report.progress.tone, palette.accent)}
              height={5}
            />
          </View>
        ) : null}

        {/* Owner row -> clickable to PlayerProfileSheet for human players */}
        {report.owner ? (
          <Pressable
            accessibilityRole="button"
            disabled={report.owner.isNpc}
            onPress={() => {
              if (!report.owner || report.owner.isNpc) return;
              void Haptics.selectionAsync();
              onOpenPlayerProfile(report.owner);
            }}
            style={({pressed}) => [
              styles.ownerRow,
              {
                backgroundColor: cardSurfaceBg,
                borderColor: cardBorderCol,
                opacity: pressed && !report.owner?.isNpc ? 0.75 : 1,
              },
            ]}>
            <PlayerBadge
              username={report.owner.username}
              badge={report.owner.badge}
              serverUrl={serverUrl}
              token={token}
              mode={mode}
              size={28}
            />
            <View style={styles.ownerInfo}>
              <View style={styles.ownerLine}>
                <Text style={[styles.ownerName, {color: palette.textPrimary}]} numberOfLines={1}>
                  {report.owner.username}
                </Text>
                {report.owner.isMe ? (
                  <View style={[styles.roleTag, {backgroundColor: palette.successSoft}]}>
                    <Text style={[styles.roleTagText, {color: palette.success}]}>己方</Text>
                  </View>
                ) : report.owner.isNpc ? (
                  <View style={[styles.roleTag, {backgroundColor: palette.warningSoft}]}>
                    <Text style={[styles.roleTagText, {color: palette.warning}]}>NPC</Text>
                  </View>
                ) : (
                  <View style={[styles.roleTag, {backgroundColor: palette.dangerSoft}]}>
                    <Text style={[styles.roleTagText, {color: palette.danger}]}>其他玩家</Text>
                  </View>
                )}
              </View>
              <Text style={[styles.ownerHint, {color: palette.textMuted}]}>
                {report.owner.isNpc ? '系统 NPC 单位' : '点击查看玩家档案'}
              </Text>
            </View>
            {!report.owner.isNpc ? (
              <AppIcon
                sf="chevron.right"
                size={13}
                weight="semibold"
                color={palette.textMuted}
                fallback={<ChevronRight size={15} color={palette.textMuted} />}
              />
            ) : null}
          </Pressable>
        ) : null}

        {/* Creep Body Parts: Per-part HP matrix (1..N damage order) + category summary */}
        {report.body ? (
          <View
            style={[
              styles.blockCard,
              {backgroundColor: cardSurfaceBg, borderColor: cardBorderCol},
            ]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.blockLabel, {color: palette.textSecondary}]}>
                身体部件 (存活 {report.body.activeParts}/{report.body.totalParts})
              </Text>
              <View style={styles.bodyHeaderBadges}>
                {report.body.woundedParts > 0 ? (
                  <View style={[styles.bodyStatusPill, {backgroundColor: palette.warningSoft}]}>
                    <Text style={[styles.bodyStatusText, {color: palette.warning}]}>
                      受损 {report.body.woundedParts}
                    </Text>
                  </View>
                ) : null}
                {report.body.destroyedParts > 0 ? (
                  <View style={[styles.bodyStatusPill, {backgroundColor: palette.dangerSoft}]}>
                    <Text style={[styles.bodyStatusText, {color: palette.danger}]}>
                      损毁 {report.body.destroyedParts}
                    </Text>
                  </View>
                ) : null}
                {report.body.boostedParts > 0 ? (
                  <View style={styles.boostHeaderBadge}>
                    <Sparkles size={11} color={palette.warning} />
                    <Text style={[styles.boostHeaderText, {color: palette.warning}]}>
                      已强化 {report.body.boostedParts}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>

            {/* Ordered per-part HP matrix (10 columns per row, front-to-back damage order) */}
            <View style={styles.bodyMatrixWrap}>
              {chunkBodySlots(report.body.orderedParts, BODY_MATRIX_COLS).map((row, rowIdx) => (
                <View key={`body_row_${rowIdx}`} style={styles.bodyMatrixRow}>
                  {row.map(slot => {
                    const isDestroyed = slot.status === 'destroyed';
                    const isDamaged = slot.status === 'damaged';
                    const isBoosted = Boolean(slot.boost);
                    const slotBorderColor = isDamaged
                      ? palette.warning
                      : isDestroyed
                        ? isDark
                          ? 'rgba(148,163,184,0.28)'
                          : 'rgba(15,23,42,0.2)'
                        : isBoosted
                          ? '#F59E0B'
                          : isDark
                            ? 'rgba(0,0,0,0.38)'
                            : 'rgba(0,0,0,0.14)';

                    return (
                      <View
                        key={`part_${slot.index}`}
                        accessibilityLabel={`第 ${slot.index + 1} 部件 ${slot.label} 血量 ${slot.hits}/${slot.maxHits}${slot.boost ? ` 强化 ${slot.boost}` : ''}`}
                        style={[
                          styles.bodySlot,
                          {
                            backgroundColor: isDark
                              ? 'rgba(255,255,255,0.07)'
                              : 'rgba(15,23,42,0.08)',
                            borderColor: slotBorderColor,
                            borderWidth: isDamaged || isBoosted ? 1.5 : StyleSheet.hairlineWidth,
                            borderStyle: isDestroyed ? 'dashed' : 'solid',
                          },
                        ]}>
                        {isDestroyed ? (
                          <>
                            <View
                              style={[
                                styles.bodySlotDestroyedTopLine,
                                {backgroundColor: slot.color},
                              ]}
                            />
                            <Text
                              style={[
                                styles.bodySlotDestroyedMark,
                                {color: palette.textMuted},
                              ]}>
                              ×
                            </Text>
                          </>
                        ) : isDamaged ? (
                          <View
                            style={[
                              styles.bodySlotFill,
                              {
                                height: `${Math.max(14, Math.round(slot.healthPercent))}%`,
                                backgroundColor: slot.color,
                              },
                            ]}
                          />
                        ) : (
                          <View
                            style={[
                              styles.bodySlotFull,
                              {backgroundColor: slot.color},
                            ]}
                          />
                        )}

                        {isBoosted && !isDestroyed ? (
                          <View style={styles.bodySlotBoostDot} />
                        ) : null}
                      </View>
                    );
                  })}
                  {row.length < BODY_MATRIX_COLS
                    ? Array.from({length: BODY_MATRIX_COLS - row.length}).map((_, padIdx) => (
                        <View
                          key={`body_pad_${rowIdx}_${padIdx}`}
                          style={styles.bodySlotSpacer}
                        />
                      ))
                    : null}
                </View>
              ))}
            </View>

            {/* Damaged / destroyed part callout strip */}
            {report.body.woundedParts > 0 || report.body.destroyedParts > 0 ? (
              <View
                style={[
                  styles.damagedStrip,
                  {
                    backgroundColor: isDark
                      ? 'rgba(245, 158, 11, 0.10)'
                      : 'rgba(245, 158, 11, 0.08)',
                    borderColor: isDark
                      ? 'rgba(245, 158, 11, 0.25)'
                      : 'rgba(245, 158, 11, 0.22)',
                  },
                ]}>
                {(() => {
                  const nonIntact = report.body.orderedParts.filter(s => s.status !== 'intact');
                  const wounded = nonIntact.filter(s => s.status === 'damaged');
                  const destroyed = nonIntact.filter(s => s.status === 'destroyed');
                  const highlights = [...wounded, ...destroyed].slice(0, 4);
                  const hiddenCount = nonIntact.length - highlights.length;
                  return (
                    <View style={styles.damagedListRow}>
                      {highlights.map(slot => (
                        <View
                          key={`dmg_${slot.index}`}
                          style={[
                            styles.damagedTag,
                            {
                              backgroundColor:
                                slot.status === 'destroyed'
                                  ? palette.dangerSoft
                                  : palette.warningSoft,
                            },
                          ]}>
                          <View style={[styles.damagedTagDot, {backgroundColor: slot.color}]} />
                          <Text
                            style={[
                              styles.damagedTagText,
                              {
                                color:
                                  slot.status === 'destroyed'
                                    ? palette.danger
                                    : palette.warning,
                              },
                            ]}>
                            #{slot.index + 1} {slot.label} {slot.hits}/{slot.maxHits}
                          </Text>
                        </View>
                      ))}
                      {hiddenCount > 0 ? (
                        <Text style={[styles.damagedMoreText, {color: palette.textSecondary}]}>
                          +{hiddenCount} 块受损
                        </Text>
                      ) : null}
                    </View>
                  );
                })()}
              </View>
            ) : null}

            {/* Category summary chips */}
            <View style={styles.chipWrap}>
              {report.body.parts.map(part => {
                const isCategoryDamaged = part.hits < part.maxHits;
                return (
                  <View
                    key={part.type}
                    style={[
                      styles.bodyChip,
                      {
                        backgroundColor: isDark
                          ? 'rgba(255,255,255,0.06)'
                          : 'rgba(0,0,0,0.04)',
                        borderColor: isCategoryDamaged
                          ? palette.warning
                          : part.boostType
                            ? palette.warning
                            : cardBorderCol,
                      },
                    ]}>
                    <View style={[styles.partDot, {backgroundColor: part.color}]} />
                    <Text style={[styles.bodyChipLabel, {color: palette.textPrimary}]}>
                      {part.label}
                    </Text>
                    <Text
                      style={[
                        styles.bodyChipCount,
                        {color: isCategoryDamaged ? palette.warning : palette.textSecondary},
                      ]}>
                      {isCategoryDamaged
                        ? `${part.active}/${part.total} · ${formatNumber(part.hits, 'full')}/${formatNumber(part.maxHits, 'full')}`
                        : `×${part.total}`}
                    </Text>
                    {part.boostType ? (
                      <Text style={[styles.bodyBoostTag, {color: palette.warning}]}>
                        {part.boostType}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Store / Resources with high-contrast column-aligned table */}
        {report.store.resources.length > 0 || report.store.capacity !== null ? (
          <View
            style={[
              styles.blockCard,
              {backgroundColor: cardSurfaceBg, borderColor: cardBorderCol},
            ]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.blockLabel, {color: palette.textSecondary}]}>库存资源</Text>
              <Text style={[styles.blockMonoVal, {color: palette.textPrimary}]}>
                {formatNumber(report.store.used, 'full')}
                {report.store.capacity !== null
                  ? ` / ${formatNumber(report.store.capacity, 'full')}`
                  : ''}
              </Text>
            </View>
            {storeCapacityPercent !== null ? (
              <ProgressBar percent={storeCapacityPercent} color={palette.accent} height={4} />
            ) : null}
            {report.store.resources.length === 0 ? (
              <Text style={[styles.emptyResText, {color: palette.textMuted}]}>当前为空</Text>
            ) : (
              <ResourceInventoryGrid
                resources={report.store.resources}
                amountMode="full"
                variant="glass"
              />
            )}
          </View>
        ) : null}

        {/* Structured sections (empty base section omitted by core inspector) */}
        {report.sections.map(section => (
          <View
            key={section.id}
            style={[
              styles.blockCard,
              {backgroundColor: cardSurfaceBg, borderColor: cardBorderCol},
            ]}>
            <Text style={[styles.blockLabel, {color: palette.textSecondary}]}>{section.title}</Text>
            <View style={styles.rowsWrap}>
              {section.rows.map((row, idx) => {
                const valueColor = resolveToneColor(row.tone, palette.textPrimary);
                return (
                  <View
                    key={`${section.id}_${row.label}_${idx}`}
                    style={[
                      styles.kvRow,
                      idx > 0 && {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: cardBorderCol,
                      },
                    ]}>
                    <Text style={[styles.kvLabel, {color: palette.textSecondary}]}>{row.label}</Text>
                    <Text style={[styles.kvValue, {color: valueColor}]} numberOfLines={2}>
                      {row.value}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );

  return (
    <View style={[styles.sheetWrap, {bottom: bottomOffset}]} pointerEvents="box-none">
      {useGlass ? (
        <GlassView
          glassEffectStyle="regular"
          colorScheme={appearance}
          style={[styles.sheetShell, {borderColor: borderCol}]}>
          {sheetBody}
        </GlassView>
      ) : (
        <View style={[styles.sheetShell, {backgroundColor: fallbackBg, borderColor: borderCol}]}>
          {sheetBody}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  summaryWrap: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 30,
  },
  summaryShell: {
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: {width: 0, height: 4},
    elevation: 6,
  },
  summaryBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  summaryMetricGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  summaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  summaryText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  summaryHint: {
    fontSize: 11,
    fontWeight: '500',
  },
  sheetWrap: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 35,
  },
  sheetShell: {
    borderRadius: RADIUS.xl,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.34,
    shadowRadius: 18,
    shadowOffset: {width: 0, height: 8},
    elevation: 10,
  },
  emptySheetInner: {
    padding: 14,
  },
  emptyTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  terrainSwatch: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
  },
  sheetInner: {
    paddingHorizontal: 13,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 8,
    maxHeight: 456,
  },
  switcherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingBottom: 2,
  },
  switcherPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  switcherText: {
    fontSize: 12,
    fontWeight: '700',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerTitleCol: {
    flex: 1,
    gap: 2,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  objectTitle: {
    fontSize: 16,
    fontWeight: '800',
    flexShrink: 1,
  },
  coordPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  coordPillText: {
    fontSize: 11,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  coordSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailScroll: {
    maxHeight: 372,
  },
  detailScrollContent: {
    gap: 8,
    paddingBottom: 2,
  },
  blockCard: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 7,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  blockLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  blockMonoVal: {
    fontSize: 12.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  vitalsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  vitalCell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  vitalDivider: {
    width: StyleSheet.hairlineWidth,
    height: 16,
  },
  vitalLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  vitalMonoVal: {
    fontSize: 12,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  fatigueWarnPill: {
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: RADIUS.pill,
  },
  ownerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  ownerInfo: {
    flex: 1,
    gap: 1,
  },
  ownerLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ownerName: {
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  ownerHint: {
    fontSize: 11,
  },
  roleTag: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: RADIUS.pill,
  },
  roleTagText: {
    fontSize: 10,
    fontWeight: '700',
  },
  bodyHeaderBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
  },
  bodyStatusPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: RADIUS.pill,
  },
  bodyStatusText: {
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  boostHeaderBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  boostHeaderText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  bodyMatrixWrap: {
    gap: 4,
  },
  bodyMatrixRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  bodySlot: {
    flex: 1,
    height: 18,
    borderRadius: 4,
    overflow: 'hidden',
    justifyContent: 'flex-end',
    alignItems: 'center',
    position: 'relative',
  },
  bodySlotSpacer: {
    flex: 1,
    height: 18,
  },
  bodySlotFull: {
    width: '100%',
    height: '100%',
  },
  bodySlotFill: {
    width: '100%',
  },
  bodySlotDestroyedTopLine: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 2.5,
    opacity: 0.48,
  },
  bodySlotDestroyedMark: {
    fontSize: 10,
    fontWeight: '700',
    lineHeight: 14,
    opacity: 0.65,
  },
  bodySlotBoostDot: {
    position: 'absolute',
    top: 1.5,
    right: 1.5,
    width: 4.5,
    height: 4.5,
    borderRadius: 2.25,
    backgroundColor: '#F59E0B',
    borderWidth: 0.8,
    borderColor: '#111827',
  },
  damagedStrip: {
    borderRadius: RADIUS.sm,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 7,
    paddingVertical: 5,
  },
  damagedListRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
  },
  damagedTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.sm,
  },
  damagedTagDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  damagedTagText: {
    fontSize: 10.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  damagedMoreText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  bodyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  partDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  bodyChipLabel: {
    fontSize: 11,
    fontWeight: '700',
  },
  bodyChipCount: {
    fontSize: 11,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  bodyBoostTag: {
    fontSize: 10.5,
    fontWeight: '800',
    fontFamily: MONO_FONT,
  },
  emptyResText: {
    fontSize: 12,
  },
  rowsWrap: {
    gap: 0,
  },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 5,
  },
  kvLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  kvValue: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
});
