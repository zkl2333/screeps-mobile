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
  type ObjectInspectOwner,
} from '@core/live-room-inspector';
import type {
  LiveRoomObject,
  LiveRoomSummaryStats,
  LiveRoomUser,
} from '@core/live-room-state';
import {getMarketResourceInfo, getResourceVisualBadge} from '@core/market';
import {AppIcon} from '@/components/AppIcon';
import {PlayerBadge} from '@/components/PlayerBadge';
import {ProgressBar} from '@/components/ProgressBar';
import type {LiveRoomTileCoord} from '@/stores/useLiveRoomStore';
import {RADIUS, SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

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
  const fallbackBg = isDark ? 'rgba(22, 24, 29, 0.94)' : 'rgba(255, 255, 255, 0.96)';
  const subtleBg = isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(0, 0, 0, 0.05)';
  const borderCol = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.08)';

  const report = useMemo(() => {
    if (!activeObject) return null;
    return buildObjectInspectSections(activeObject, users, gameTime, currentUserId);
  }, [activeObject, currentUserId, gameTime, users]);

  const bottomOffset = Math.max(bottomInset, 10) + 6;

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
              ⚡ {formatNumber(summary.energyAvailable)}/{formatNumber(summary.energyCapacity)}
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

  const hitsColor =
    report.hits?.percent !== null && report.hits?.percent !== undefined
      ? report.hits.percent < 35
        ? palette.danger
        : report.hits.percent < 75
          ? palette.warning
          : palette.success
      : palette.accent;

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
          {report.ttl !== null ? (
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
        {/* Hits bar */}
        {report.hits ? (
          <View style={[styles.blockCard, {backgroundColor: subtleBg}]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.blockLabel, {color: palette.textSecondary}]}>耐久度</Text>
              <Text style={[styles.blockMonoVal, {color: palette.textPrimary}]}>
                {report.hits.max
                  ? `${formatHits(report.hits.current)} / ${formatHits(report.hits.max)}`
                  : formatHits(report.hits.current)}
              </Text>
            </View>
            {report.hits.percent !== null ? (
              <ProgressBar percent={report.hits.percent} color={hitsColor} height={5} />
            ) : null}
          </View>
        ) : null}

        {/* Spawning Progress */}
        {report.spawning ? (
          <View style={[styles.blockCard, {backgroundColor: subtleBg}]}>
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
              <ProgressBar percent={report.spawning.progressPercent} color={palette.accent} height={5} />
            ) : null}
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
              {backgroundColor: subtleBg, opacity: pressed && !report.owner?.isNpc ? 0.75 : 1},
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

        {/* Creep Body Parts */}
        {report.body ? (
          <View style={[styles.blockCard, {backgroundColor: subtleBg}]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.blockLabel, {color: palette.textSecondary}]}>
                body 部件 ({report.body.activeParts}/{report.body.totalParts})
              </Text>
              {report.body.boostedParts > 0 ? (
                <View style={styles.boostHeaderBadge}>
                  <Sparkles size={11} color={palette.warning} />
                  <Text style={[styles.boostHeaderText, {color: palette.warning}]}>
                    已强化 {report.body.boostedParts}
                  </Text>
                </View>
              ) : null}
            </View>
            <View style={styles.chipWrap}>
              {report.body.parts.map(part => (
                <View
                  key={part.type}
                  style={[
                    styles.bodyChip,
                    {
                      backgroundColor: isDark
                        ? 'rgba(255,255,255,0.06)'
                        : 'rgba(0,0,0,0.04)',
                      borderColor: part.boostType ? palette.warning : borderCol,
                    },
                  ]}>
                  <View style={[styles.partDot, {backgroundColor: part.color}]} />
                  <Text style={[styles.bodyChipLabel, {color: palette.textPrimary}]}>
                    {part.label}
                  </Text>
                  <Text style={[styles.bodyChipCount, {color: palette.textSecondary}]}>
                    {part.active < part.total ? `${part.active}/${part.total}` : `×${part.total}`}
                  </Text>
                  {part.boostType ? (
                    <Text style={[styles.bodyBoostTag, {color: palette.warning}]}>
                      {part.boostType}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* Store / Resources with official resource visual badges */}
        {report.store.resources.length > 0 || report.store.capacity !== null ? (
          <View style={[styles.blockCard, {backgroundColor: subtleBg}]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.blockLabel, {color: palette.textSecondary}]}>库存资源</Text>
              <Text style={[styles.blockMonoVal, {color: palette.textPrimary}]}>
                {formatNumber(report.store.used, 'full')}
                {report.store.capacity !== null
                  ? ` / ${formatNumber(report.store.capacity, 'full')}`
                  : ''}
              </Text>
            </View>
            {report.store.resources.length === 0 ? (
              <Text style={[styles.emptyResText, {color: palette.textMuted}]}>当前为空</Text>
            ) : (
              <View style={styles.chipWrap}>
                {report.store.resources.map(res => {
                  const visual = getResourceVisualBadge(res.type, appearance);
                  const info = getMarketResourceInfo(res.type);
                  return (
                    <View
                      key={res.type}
                      style={[
                        styles.resourceChip,
                        {backgroundColor: visual.softBg, borderColor: `${visual.tint}44`},
                      ]}>
                      <View style={[styles.resSymbolPill, {backgroundColor: visual.tint}]}>
                        <Text style={styles.resSymbolText}>{visual.symbol}</Text>
                      </View>
                      <Text style={[styles.resName, {color: palette.textPrimary}]}>
                        {info.shortName}
                      </Text>
                      <Text style={[styles.resAmount, {color: visual.tint}]}>
                        {formatNumber(res.amount, 'full')}
                      </Text>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        ) : null}

        {/* Structured sections */}
        {report.sections.map(section => (
          <View key={section.id} style={[styles.blockCard, {backgroundColor: subtleBg}]}>
            <Text style={[styles.blockLabel, {color: palette.textSecondary}]}>{section.title}</Text>
            <View style={styles.rowsWrap}>
              {section.rows.map((row, idx) => {
                const valueColor =
                  row.tone === 'danger'
                    ? palette.danger
                    : row.tone === 'warning'
                      ? palette.warning
                      : row.tone === 'success'
                        ? palette.success
                        : row.tone === 'accent'
                          ? palette.accent
                          : palette.textPrimary;
                return (
                  <View
                    key={`${section.id}_${row.label}_${idx}`}
                    style={[
                      styles.kvRow,
                      idx > 0 && {borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: borderCol},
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
    left: 12,
    right: 12,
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
    left: 10,
    right: 10,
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
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 8,
    maxHeight: 330,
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
    maxHeight: 245,
  },
  detailScrollContent: {
    gap: 8,
    paddingBottom: 2,
  },
  blockCard: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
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
  boostHeaderBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  boostHeaderText: {
    fontSize: 11.5,
    fontWeight: '700',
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
  resourceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  resSymbolPill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
  },
  resSymbolText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#FFFFFF',
    fontFamily: MONO_FONT,
  },
  resName: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  resAmount: {
    fontSize: 11.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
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
