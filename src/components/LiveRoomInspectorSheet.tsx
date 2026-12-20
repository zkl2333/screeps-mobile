import {GlassView, isLiquidGlassAvailable} from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {ChevronRight, X} from 'lucide-react-native';
import React, {useCallback, useMemo} from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  formatHits,
  formatNumber,
  formatPercent,
  formatRelativeTime,
  formatTicks,
} from '@core/format';
import {
  buildObjectInspectSections,
  getObjectTypeLabel,
  type InspectTone,
  type ObjectInspectOwner,
} from '@core/live-room-inspector';
import {
  mergeSpawningCreepsIntoSpawnsForInspect,
  type LiveRoomObject,
  type LiveRoomSummaryStats,
  type LiveRoomUser,
} from '@core/live-room-state';
import {AppIcon} from '@/components/AppIcon';
import {CreepBodyPanel} from '@/components/CreepBodyPanel';
import {PlayerBadge} from '@/components/PlayerBadge';
import {ProgressBar} from '@/components/ProgressBar';
import {ResourceInventoryGrid} from '@/components/ResourceInventoryGrid';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import type {LiveRoomTileCoord} from '@/stores/useLiveRoomStore';
import type {ShardClock} from '@core/world-map-stats';
import {RADIUS} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

interface LiveRoomInspectorSheetProps {
  selectedTile: LiveRoomTileCoord | null;
  tileObjects: LiveRoomObject[];
  rawTileObjects?: LiveRoomObject[];
  activeObject: LiveRoomObject | null;
  actions?: React.ReactNode;
  terrainChar: string | null;
  users: Record<string, LiveRoomUser>;
  gameTime: number | null;
  shardClock?: ShardClock | null;
  currentUserId: string | null;
  summary?: LiveRoomSummaryStats;
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
  shard?: string;
  bottomInset: number;
  onSelectObjectId: (objectId: string) => void;
  onOpenPlayerProfile: (owner: ObjectInspectOwner) => void;
  onPressResource?: (resourceType: string, amount: number) => void;
  onClose: () => void;
}

function getTerrainSwatch(ch: string | null): string {
  if (ch === '1' || ch === '3') return '#111317';
  if (ch === '2') return '#2E4722';
  return '#3A3A40';
}

export function LiveRoomInspectorSheet({
  selectedTile,
  tileObjects,
  rawTileObjects,
  activeObject,
  actions,
  terrainChar,
  users,
  gameTime,
  shardClock,
  currentUserId,
  serverUrl,
  token,
  mode,
  shard,
  bottomInset,
  onSelectObjectId,
  onOpenPlayerProfile,
  onPressResource,
  onClose,
}: LiveRoomInspectorSheetProps) {
  const router = useRouter();
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const {palette, isDark, appearance} = useTheme();
  const useGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const fallbackBg = isDark ? 'rgba(20, 22, 28, 0.94)' : 'rgba(255, 255, 255, 0.96)';
  const subtleBg = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(0, 0, 0, 0.06)';
  const cardSurfaceBg = isDark ? 'rgba(10, 14, 22, 0.68)' : 'rgba(255, 255, 255, 0.84)';
  const embeddedSurfaceBg = isDark ? 'rgba(5, 8, 15, 0.90)' : 'rgba(15, 23, 42, 0.055)';
  const borderCol = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.09)';
  const cardBorderCol = isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(0, 0, 0, 0.07)';
  const embeddedBorderCol = isDark ? 'rgba(96, 165, 250, 0.24)' : 'rgba(15, 23, 42, 0.12)';
  const embeddedDividerCol = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.08)';

  const terrainLabel =
    terrainChar === '1' || terrainChar === '3'
      ? t('components.inspectorSheet.terrainWall')
      : terrainChar === '2'
        ? t('components.inspectorSheet.terrainSwamp')
        : t('components.inspectorSheet.terrainPlain');

  const switcherObjects = useMemo(
    () => mergeSpawningCreepsIntoSpawnsForInspect(tileObjects),
    [tileObjects],
  );
  const contextTileObjects = rawTileObjects ?? tileObjects;

  const [, refreshSignTime] = React.useReducer(n => n + 1, 0);

  const report = useMemo(() => {
    if (!activeObject) return null;
    return buildObjectInspectSections(
      activeObject,
      users,
      gameTime,
      currentUserId,
      Date.now(),
      locale,
      {tileObjects: contextTileObjects, shardClock},
    );
  }, [activeObject, contextTileObjects, currentUserId, gameTime, locale, shardClock, users]);

  const signTimestampMs = report?.sign?.timestampMs ?? null;
  React.useEffect(() => {
    if (signTimestampMs === null) return;
    const timer = setInterval(refreshSignTime, 30000);
    return () => clearInterval(timer);
  }, [signTimestampMs]);
  const signRelativeTime =
    signTimestampMs !== null ? formatRelativeTime(signTimestampMs, Date.now(), locale) : null;

  const handlePressResource = useCallback(
    (resourceType: string, amount: number) => {
      if (onPressResource) {
        onPressResource(resourceType, amount);
        return;
      }
      router.push({
        pathname: '/resource/[type]',
        params: {
          type: resourceType,
          amount: String(amount),
          ...(shard ? {shard} : {}),
        },
      });
    },
    [onPressResource, router, shard],
  );

  const bottomOffset = Math.max(0, bottomInset);

  const resolveToneColor = (tone: InspectTone | undefined, fallback: string) => {
    if (tone === 'danger') return palette.danger;
    if (tone === 'warning') return palette.warning;
    if (tone === 'success') return palette.success;
    if (tone === 'accent') return palette.accent;
    return fallback;
  };

  if (!selectedTile) {
    return null;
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
                {terrainLabel}
              </Text>
              <Text style={[styles.coordSubtitle, {color: palette.textSecondary}]}>
                {t('components.inspectorSheet.emptyTileSubtitle', {
                  x: selectedTile.x,
                  y: selectedTile.y,
                })}
              </Text>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.inspectorSheet.closeInspectorA11y')}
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
  const hasStoreCard = report.store.resources.length > 0 || report.store.capacity !== null;
  const showStoreBeforeSpawning = report.type === 'spawn' && hasStoreCard;

  const storeCardNode = hasStoreCard ? (
    <View
      style={[
        styles.blockCard,
        {backgroundColor: cardSurfaceBg, borderColor: cardBorderCol},
      ]}>
      <View style={styles.rowBetween}>
        <Text style={[styles.blockLabel, {color: palette.textSecondary}]}>
          {t('components.inspectorSheet.inventoryTitle')}
        </Text>
        <Text style={[styles.blockMonoVal, {color: palette.textPrimary}]}>
          {report.store.capacity === 0 && report.store.used > 0
            ? t('components.inspectorSheet.inventoryWithdrawOnly', {
                used: formatNumber(report.store.used, 'full', locale),
              })
            : `${formatNumber(report.store.used, 'full', locale)}${
                report.store.capacity !== null
                  ? ` / ${formatNumber(report.store.capacity, 'full', locale)}`
                  : ''
              }`}
        </Text>
      </View>
      {storeCapacityPercent !== null && (report.store.capacity ?? 0) > 0 ? (
        <ProgressBar percent={storeCapacityPercent} color={palette.accent} height={4} />
      ) : null}
      {report.store.resources.length === 0 ? (
        <Text style={[styles.emptyResText, {color: palette.textMuted}]}>
          {t('components.inspectorSheet.inventoryEmpty')}
        </Text>
      ) : (
        <ResourceInventoryGrid
          resources={report.store.resources}
          amountMode="full"
          variant="glass"
          onPressResource={handlePressResource}
        />
      )}
    </View>
  ) : null;

  const spawningTimeDisplay = report.spawning
    ? report.spawning.remainingTicks !== null && report.spawning.needTime !== null
      ? `${formatNumber(report.spawning.remainingTicks, 'full', locale)} / ${formatNumber(report.spawning.needTime, 'full', locale)}`
      : report.spawning.remainingTicks !== null
        ? formatTicks(report.spawning.remainingTicks, locale)
        : t('components.inspectorSheet.spawningActive')
    : null;

  const sheetBody = (
    <View style={styles.sheetInner}>
      {/* Multi-object switcher strip when > 1 inspectable object is on the same tile */}
      {switcherObjects.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.switcherRow}>
          {switcherObjects.map(item => {
            const active = item._id === activeObject._id;
            const shortLabel = item.name
              ? `${getObjectTypeLabel(item.type, locale)} · ${item.name}`
              : getObjectTypeLabel(item.type, locale);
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
              {report.say
                ? t('components.inspectorSheet.ttlWithSpeech', {
                    ticks: formatTicks(report.ttl, locale),
                    text: report.say,
                  })
                : t('components.inspectorSheet.ttlFormat', {
                    ticks: formatTicks(report.ttl, locale),
                  })}
            </Text>
          ) : report.say ? (
            <Text style={[styles.coordSubtitle, {color: palette.accent}]}>
              {t('components.inspectorSheet.speechPrefix', {text: report.say})}
            </Text>
          ) : null}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('components.inspectorSheet.closeObjectInspectA11y')}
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
                      ? `${formatHits(report.hits.current, locale, compactNumberStylePreference)} / ${formatHits(report.hits.max, locale, compactNumberStylePreference)}`
                      : formatHits(report.hits.current, locale, compactNumberStylePreference)}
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
                  <Text style={[styles.vitalLabel, {color: palette.textSecondary}]}>
                    {t('components.inspectorSheet.fatigue')}
                  </Text>
                  {report.fatigue! > 0 ? (
                    <View style={[styles.fatigueWarnPill, {backgroundColor: palette.warningSoft}]}>
                      <Text style={[styles.vitalMonoVal, {color: palette.warning}]}>
                        {formatNumber(report.fatigue, 'full', locale)}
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
                        {t('components.inspectorSheet.ttlLabel')}
                      </Text>
                      <Text
                        style={[
                          styles.vitalMonoVal,
                          {color: report.ttl < 150 ? palette.warning : palette.textPrimary},
                        ]}>
                        {formatTicks(report.ttl, locale)}
                      </Text>
                    </View>
                  </>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Spawn energy store shown alongside base vitals before embedded spawning panel */}
        {showStoreBeforeSpawning ? storeCardNode : null}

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
                  styles.progressLabel,
                  {color: resolveToneColor(report.progress.tone, palette.accent)},
                ]}>
                {report.progress.label}
              </Text>
              <Text
                style={[styles.blockMonoVal, styles.progressValue, {color: palette.textPrimary}]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}>
                {formatNumber(report.progress.current, 'full', locale)} /{' '}
                {formatNumber(report.progress.total, 'full', locale)} (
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
                    <Text style={[styles.roleTagText, {color: palette.success}]}>
                      {t('components.inspectorSheet.ownerMe')}
                    </Text>
                  </View>
                ) : report.owner.isNpc ? (
                  <View style={[styles.roleTag, {backgroundColor: palette.warningSoft}]}>
                    <Text style={[styles.roleTagText, {color: palette.warning}]}>NPC</Text>
                  </View>
                ) : (
                  <View style={[styles.roleTag, {backgroundColor: palette.dangerSoft}]}>
                    <Text style={[styles.roleTagText, {color: palette.danger}]}>
                      {t('components.inspectorSheet.ownerOther')}
                    </Text>
                  </View>
                )}
              </View>
              <Text style={[styles.ownerHint, {color: palette.textMuted}]}>
                {report.owner.isNpc
                  ? t('components.inspectorSheet.ownerNpcHint')
                  : t('components.inspectorSheet.ownerPlayerHint')}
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

        {/* Official-style Embedded Spawning Panel (Spawn / InvaderCore) */}
        {report.spawning ? (
          <View
            style={[
              styles.spawningEmbeddedCard,
              {
                backgroundColor: embeddedSurfaceBg,
                borderColor: embeddedBorderCol,
              },
            ]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.spawningHeaderTitle, {color: palette.accent}]}>
                {t('components.inspectorSheet.spawningTitle')}
              </Text>
              {report.spawning.progressPercent !== null ? (
                <Text style={[styles.spawningPercentText, {color: palette.textSecondary}]}>
                  {formatPercent(report.spawning.progressPercent)}
                </Text>
              ) : null}
            </View>

            {report.spawning.progressPercent !== null ? (
              <ProgressBar
                percent={report.spawning.progressPercent}
                color={palette.accent}
                height={4}
              />
            ) : null}

            <View style={styles.spawningMetaList}>
              <View style={styles.spawningMetaRow}>
                <Text style={[styles.kvLabel, {color: palette.textSecondary}]}>
                  {t('components.inspectorSheet.spawningTimeRemaining')}
                </Text>
                <Text style={[styles.blockMonoVal, {color: palette.textPrimary}]}>
                  {spawningTimeDisplay}
                </Text>
              </View>

              {report.spawning.directionArrows.length > 0 ? (
                <View
                  style={[
                    styles.spawningMetaRow,
                    {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: embeddedDividerCol,
                    },
                  ]}>
                  <Text style={[styles.kvLabel, {color: palette.textSecondary}]}>
                    {t('components.inspectorSheet.spawningDirections')}
                  </Text>
                  <View style={styles.spawningDirectionsRow}>
                    {report.spawning.directionArrows.map((arrow, idx) => (
                      <Text
                        key={`dir_${report.spawning!.directions[idx]}_${idx}`}
                        style={[styles.spawningDirectionArrow, {color: palette.textPrimary}]}>
                        {arrow}
                      </Text>
                    ))}
                  </View>
                </View>
              ) : null}

              <View
                style={[
                  styles.spawningMetaRow,
                  {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: embeddedDividerCol,
                  },
                ]}>
                <Text style={[styles.kvLabel, {color: palette.textSecondary}]}>
                  {t('components.inspectorSheet.spawningCreepName')}
                </Text>
                <Text
                  style={[styles.spawningCreepNameVal, {color: palette.textPrimary}]}
                  numberOfLines={1}>
                  {report.spawning.name}
                </Text>
              </View>
            </View>

            {report.spawning.body ? (
              <View
                style={[
                  styles.spawningBodySection,
                  {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: embeddedDividerCol,
                  },
                ]}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.kvLabel, {color: palette.textSecondary}]}>
                    {t('components.inspectorSheet.spawningBody')}
                  </Text>
                  <Text style={[styles.spawningBodyCount, {color: palette.textMuted}]}>
                    {t('components.inspectorSheet.spawningBodyCount', {
                      total: report.spawning.body.totalParts,
                    })}
                  </Text>
                </View>
                <CreepBodyPanel
                  body={report.spawning.body}
                  unitKey={`${activeObject._id}:spawning:${report.spawning.name}`}
                  variant="embedded"
                  cardBorderCol={embeddedDividerCol}
                />
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Creep Body Parts: Official 10-column circular dot matrix + ordered category breakdown */}
        {report.body ? (
          <CreepBodyPanel
            body={report.body}
            unitKey={activeObject._id}
            variant="card"
            cardSurfaceBg={cardSurfaceBg}
            cardBorderCol={cardBorderCol}
          />
        ) : null}

        {/* Store / Resources with high-contrast column-aligned table */}
        {!showStoreBeforeSpawning ? storeCardNode : null}

        {/* Structured sections (empty base section omitted by core inspector) */}
        {report.sections.map(section => {
          const sectionSign = section.id === 'controller' ? report.sign : undefined;
          return (
            <View
              key={section.id}
              style={[
                styles.blockCard,
                {backgroundColor: cardSurfaceBg, borderColor: cardBorderCol},
              ]}>
              <Text style={[styles.blockLabel, {color: palette.textSecondary}]}>
                {section.title}
              </Text>
              {section.rows.length > 0 ? (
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
                        <Text style={[styles.kvLabel, {color: palette.textSecondary}]}>
                          {row.label}
                        </Text>
                        <Text style={[styles.kvValue, {color: valueColor}]} numberOfLines={2}>
                          {row.value}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              ) : null}
              {sectionSign ? (
                <View
                  style={[
                    styles.signSection,
                    section.rows.length > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: cardBorderCol,
                      paddingTop: 8,
                    },
                  ]}>
                  <Text style={[styles.kvLabel, {color: palette.textSecondary}]}>
                    {sectionSign.label}
                  </Text>
                  <Text style={[styles.signBody, {color: palette.textPrimary}]}>
                    {`"${sectionSign.text}"`}
                  </Text>
                  {sectionSign.signer || signRelativeTime ? (
                    <View style={styles.signMeta}>
                      {sectionSign.signer ? (
                        sectionSign.signer.isNpc || !sectionSign.signer.userId ? (
                          <View style={styles.signSignerRow}>
                            <Text style={[styles.signMetaDash, {color: palette.textSecondary}]}>
                              —
                            </Text>
                            <View style={styles.signBadgeWrap}>
                              <PlayerBadge
                                username={sectionSign.signer.username}
                                badge={sectionSign.signer.badge}
                                serverUrl={serverUrl}
                                token={token}
                                mode={mode}
                                size={15}
                              />
                            </View>
                            <Text
                              style={[styles.signSignerName, {color: palette.textSecondary}]}
                              numberOfLines={1}>
                              {sectionSign.signer.username}
                            </Text>
                          </View>
                        ) : (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('components.worldRoomSheet.viewProfileA11y', {
                              username: sectionSign.signer.username,
                            })}
                            hitSlop={6}
                            onPress={() => {
                              if (!sectionSign.signer || sectionSign.signer.isNpc) return;
                              void Haptics.selectionAsync();
                              onOpenPlayerProfile(sectionSign.signer);
                            }}
                            style={({pressed}) => [
                              styles.signSignerRow,
                              {opacity: pressed ? 0.65 : 1},
                            ]}>
                            <Text style={[styles.signMetaDash, {color: palette.textSecondary}]}>
                              —
                            </Text>
                            <View style={styles.signBadgeWrap}>
                              <PlayerBadge
                                username={sectionSign.signer.username}
                                badge={sectionSign.signer.badge}
                                serverUrl={serverUrl}
                                token={token}
                                mode={mode}
                                size={15}
                              />
                            </View>
                            <Text
                              style={[styles.signSignerName, {color: palette.textPrimary}]}
                              numberOfLines={1}>
                              {sectionSign.signer.username}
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
            </View>
          );
        })}
        {actions}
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
  progressLabel: {
    flexShrink: 0,
  },
  blockMonoVal: {
    fontSize: 12.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  progressValue: {
    flex: 1,
    minWidth: 0,
    textAlign: 'right',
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
  spawningEmbeddedCard: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    padding: 10,
    gap: 7,
  },
  spawningHeaderTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  spawningPercentText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  spawningMetaList: {
    gap: 0,
  },
  spawningMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 5,
  },
  spawningDirectionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
  },
  spawningDirectionArrow: {
    fontSize: 14.5,
    fontWeight: '700',
    lineHeight: 18,
  },
  spawningCreepNameVal: {
    fontSize: 12.5,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'right',
  },
  spawningBodySection: {
    paddingTop: 7,
    gap: 6,
  },
  spawningBodyCount: {
    fontSize: 11,
    fontWeight: '600',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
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
  signSection: {
    gap: 4,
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
});
