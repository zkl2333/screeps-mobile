import * as Haptics from 'expo-haptics';
import {Sparkles, X} from 'lucide-react-native';
import React, {useCallback, useId, useMemo, useState} from 'react';
import {
  type LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, {Circle, ClipPath, Defs, G, Line, Rect} from 'react-native-svg';

import {
  BODY_MATRIX_COLS,
  computeCreepBodyMatrixMetrics,
  getCreepBodyLayoutSignature,
  reconcileSelectedBodySlotIndex,
  selectBodySlotForCategory,
  toggleSelectedBodySlotIndex,
} from '@core/creep-body-layout';
import {formatNumber} from '@core/format';
import {
  type CreepBodyCategorySummary,
  type CreepBodyPartSlot,
  type CreepBodySummary,
  getCreepBodyBoostHint,
  groupCreepBodyPartsInOrder,
} from '@core/live-room-inspector';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {RADIUS} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
export {BODY_MATRIX_COLS};

function chunkBodySlots(slots: CreepBodyPartSlot[], cols: number): CreepBodyPartSlot[][] {
  const rows: CreepBodyPartSlot[][] = [];
  for (let i = 0; i < slots.length; i += cols) {
    rows.push(slots.slice(i, i + cols));
  }
  return rows;
}

interface BodyPartDotProps {
  slot: CreepBodyPartSlot;
  baseDotSize: number;
  boostBorderWidth: number;
  boostDotSize: number;
  isDark: boolean;
  clipId: string;
}

function BodyPartDot({
  slot,
  baseDotSize,
  boostBorderWidth,
  boostDotSize,
  isDark,
  clipId,
}: BodyPartDotProps) {
  const isBoosted = Boolean(slot.boost);
  const isWhiteTough = slot.type === 'tough';
  const outerSize = isBoosted ? boostDotSize : baseDotSize;
  const center = outerSize / 2;
  const innerRadius = baseDotSize / 2;
  const recessBg = isDark ? '#090D16' : '#1E293B';
  const lightToughEdge = !isDark && isWhiteTough ? 'rgba(15, 23, 42, 0.30)' : null;

  const renderInnerCore = () => {
    if (slot.status === 'intact') {
      return (
        <>
          <Circle cx={center} cy={center} r={innerRadius} fill={slot.color} />
          {lightToughEdge && !isBoosted ? (
            <Circle
              cx={center}
              cy={center}
              r={Math.max(1, innerRadius - 0.45)}
              fill="none"
              stroke={lightToughEdge}
              strokeWidth={0.9}
            />
          ) : null}
        </>
      );
    }

    if (slot.status === 'damaged') {
      const ringWidth = Math.max(1.8, baseDotSize * 0.15);
      const coreRadius = Math.max(1.5, innerRadius - ringWidth);
      const visualRatio = Math.max(0.16, Math.min(0.84, slot.healthPercent / 100));
      const fillTopY = center + coreRadius - coreRadius * 2 * visualRatio;

      return (
        <>
          <Defs>
            <ClipPath id={clipId}>
              <Circle cx={center} cy={center} r={coreRadius} />
            </ClipPath>
          </Defs>
          <Circle cx={center} cy={center} r={coreRadius} fill={recessBg} />
          <G clipPath={`url(#${clipId})`}>
            <Rect
              x={center - coreRadius}
              y={fillTopY}
              width={coreRadius * 2}
              height={coreRadius * 2}
              fill={slot.color}
            />
            <Line
              x1={center - coreRadius}
              y1={fillTopY}
              x2={center + coreRadius}
              y2={fillTopY}
              stroke="rgba(15, 23, 42, 0.55)"
              strokeWidth={0.9}
            />
          </G>
          <Circle
            cx={center}
            cy={center}
            r={Math.max(1, innerRadius - ringWidth / 2)}
            fill="none"
            stroke={slot.color}
            strokeWidth={ringWidth}
          />
          {lightToughEdge && !isBoosted ? (
            <Circle
              cx={center}
              cy={center}
              r={Math.max(1, innerRadius - 0.375)}
              fill="none"
              stroke={lightToughEdge}
              strokeWidth={0.75}
            />
          ) : null}
        </>
      );
    }

    // Destroyed (0 HP): bold original-color ring + dark hollow core + colored diagonal slash
    const ringWidth = Math.max(2.2, baseDotSize * 0.19);
    const coreRadius = Math.max(1.5, innerRadius - ringWidth);
    const slashHalf = coreRadius * 0.58;

    return (
      <>
        <Circle cx={center} cy={center} r={coreRadius} fill={recessBg} />
        <Line
          x1={center - slashHalf}
          y1={center + slashHalf}
          x2={center + slashHalf}
          y2={center - slashHalf}
          stroke={slot.color}
          strokeWidth={Math.max(1.25, baseDotSize * 0.085)}
          strokeLinecap="round"
          strokeOpacity={0.9}
        />
        <Circle
          cx={center}
          cy={center}
          r={Math.max(1, innerRadius - ringWidth / 2)}
          fill="none"
          stroke={slot.color}
          strokeWidth={ringWidth}
        />
        {lightToughEdge && !isBoosted ? (
          <Circle
            cx={center}
            cy={center}
            r={Math.max(1, innerRadius - 0.375)}
            fill="none"
            stroke={lightToughEdge}
            strokeWidth={0.75}
          />
        ) : null}
      </>
    );
  };

  return (
    <Svg width={outerSize} height={outerSize}>
      {renderInnerCore()}
      {isBoosted ? (
        <>
          <Circle
            cx={center}
            cy={center}
            r={Math.max(1, innerRadius + 0.35)}
            fill="none"
            stroke="rgba(15, 23, 42, 0.42)"
            strokeWidth={0.7}
          />
          <Circle
            cx={center}
            cy={center}
            r={Math.max(1, outerSize / 2 - boostBorderWidth / 2)}
            fill="none"
            stroke="#FFFFFF"
            strokeWidth={boostBorderWidth}
          />
          {!isDark ? (
            <Circle
              cx={center}
              cy={center}
              r={Math.max(1, outerSize / 2 - 0.375)}
              fill="none"
              stroke="rgba(15, 23, 42, 0.25)"
              strokeWidth={0.75}
            />
          ) : null}
        </>
      ) : null}
    </Svg>
  );
}

interface CreepBodyPanelProps {
  body: CreepBodySummary;
  unitKey?: string;
  variant?: 'card' | 'embedded';
  cardSurfaceBg?: string;
  cardBorderCol?: string;
}

export function CreepBodyPanel({
  body,
  unitKey,
  variant = 'card',
  cardSurfaceBg,
  cardBorderCol,
}: CreepBodyPanelProps) {
  const {t, locale} = useAppTranslation();
  const {palette, isDark} = useTheme();
  const rawPanelId = useId();
  const panelId = useMemo(() => rawPanelId.replace(/[^a-zA-Z0-9_-]/g, ''), [rawPanelId]);

  const isEmbedded = variant === 'embedded';
  const surfaceBg =
    cardSurfaceBg ?? (isDark ? 'rgba(10, 14, 22, 0.68)' : 'rgba(255, 255, 255, 0.84)');
  const borderCol =
    cardBorderCol ?? (isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(0, 0, 0, 0.07)');
  const tableSurfaceBg = isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.03)';
  const rowDividerCol = isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(15, 23, 42, 0.07)';

  const rows = useMemo(() => chunkBodySlots(body.orderedParts, BODY_MATRIX_COLS), [body.orderedParts]);
  const categories = useMemo<CreepBodyCategorySummary[]>(
    () => body.categories ?? groupCreepBodyPartsInOrder(body.orderedParts),
    [body.categories, body.orderedParts],
  );
  const bodySignature = useMemo(
    () => getCreepBodyLayoutSignature(body.orderedParts),
    [body.orderedParts],
  );

  const [selection, setSelection] = useState<{
    unitKey: string | undefined;
    signature: string;
    index: number | null;
  }>({
    unitKey,
    signature: bodySignature,
    index: null,
  });

  const activeSelectedIndex =
    selection.unitKey === unitKey && selection.signature === bodySignature
      ? reconcileSelectedBodySlotIndex(selection.index, body.orderedParts)
      : null;

  const selectedSlot =
    activeSelectedIndex !== null ? body.orderedParts[activeSelectedIndex] ?? null : null;

  const handleToggleSlot = useCallback(
    (slotIndex: number) => {
      void Haptics.selectionAsync();
      setSelection({
        unitKey,
        signature: bodySignature,
        index: toggleSelectedBodySlotIndex(
          activeSelectedIndex,
          slotIndex,
          body.orderedParts.length,
        ),
      });
    },
    [activeSelectedIndex, body.orderedParts.length, bodySignature, unitKey],
  );

  const handleClearSelection = useCallback(() => {
    void Haptics.selectionAsync();
    setSelection({unitKey, signature: bodySignature, index: null});
  }, [bodySignature, unitKey]);

  const handlePressCategory = useCallback(
    (categoryType: string) => {
      void Haptics.selectionAsync();
      setSelection({
        unitKey,
        signature: bodySignature,
        index: selectBodySlotForCategory(body.orderedParts, categoryType, activeSelectedIndex),
      });
    },
    [activeSelectedIndex, body.orderedParts, bodySignature, unitKey],
  );

  const [matrixWidth, setMatrixWidth] = useState<number | undefined>(undefined);
  const handleMatrixLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = Math.floor(event.nativeEvent.layout.width);
    if (measured <= 0) return;
    setMatrixWidth(prev => (prev !== undefined && Math.abs(prev - measured) < 1 ? prev : measured));
  }, []);

  const metrics = useMemo(
    () =>
      computeCreepBodyMatrixMetrics(matrixWidth, {
        cols: BODY_MATRIX_COLS,
        embedded: isEmbedded,
      }),
    [isEmbedded, matrixWidth],
  );
  const {
    baseDotSize,
    boostBorderWidth,
    boostDotSize,
    cellSize,
    cellGap,
    rowGap,
    totalWidth,
  } = metrics;

  const selectedStatusMeta = useMemo(() => {
    if (!selectedSlot) return null;
    if (selectedSlot.status === 'destroyed') {
      return {
        label: t('components.inspectorSheet.bodySlotStatusDestroyed'),
        textColor: palette.danger,
        bgColor: palette.dangerSoft,
      };
    }
    if (selectedSlot.status === 'damaged') {
      return {
        label: t('components.inspectorSheet.bodySlotStatusDamaged'),
        textColor: palette.warning,
        bgColor: palette.warningSoft,
      };
    }
    return {
      label: t('components.inspectorSheet.bodySlotStatusIntact'),
      textColor: palette.success,
      bgColor: palette.successSoft,
    };
  }, [palette.danger, palette.dangerSoft, palette.success, palette.successSoft, palette.warning, palette.warningSoft, selectedSlot, t]);

  const selectedBoostHint = useMemo(
    () => (selectedSlot?.boost ? getCreepBodyBoostHint(selectedSlot.boost, locale) : null),
    [locale, selectedSlot?.boost],
  );

  const content = (
    <>
      {!isEmbedded ? (
        <View style={styles.rowBetween}>
          <Text style={[styles.blockLabel, {color: palette.textSecondary}]}>
            {t('components.inspectorSheet.bodyPartsHeader', {
              active: body.activeParts,
              total: body.totalParts,
            })}
          </Text>
          <View style={styles.bodyHeaderBadges}>
            {body.woundedParts > 0 ? (
              <View style={[styles.bodyStatusPill, {backgroundColor: palette.warningSoft}]}>
                <Text style={[styles.bodyStatusText, {color: palette.warning}]}>
                  {t('components.inspectorSheet.bodyWounded', {
                    count: body.woundedParts,
                  })}
                </Text>
              </View>
            ) : null}
            {body.destroyedParts > 0 ? (
              <View style={[styles.bodyStatusPill, {backgroundColor: palette.dangerSoft}]}>
                <Text style={[styles.bodyStatusText, {color: palette.danger}]}>
                  {t('components.inspectorSheet.bodyDestroyed', {
                    count: body.destroyedParts,
                  })}
                </Text>
              </View>
            ) : null}
            {body.boostedParts > 0 ? (
              <View style={styles.boostHeaderBadge}>
                <Sparkles size={11} color={palette.warning} />
                <Text style={[styles.boostHeaderText, {color: palette.warning}]}>
                  {t('components.inspectorSheet.bodyBoosted', {
                    count: body.boostedParts,
                  })}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* 10-column circular body parts matrix (front-to-back damage order) */}
      <View
        onLayout={handleMatrixLayout}
        style={[
          styles.bodyMatrixContainer,
          isEmbedded && styles.bodyMatrixContainerEmbedded,
        ]}>
        <View
          style={[
            styles.bodyMatrixWrap,
            {width: totalWidth, gap: rowGap},
          ]}>
          {rows.map((row, rowIdx) => (
            <View
              key={`body_row_${rowIdx}`}
              style={[styles.bodyMatrixRow, {gap: cellGap}]}>
              {row.map(slot => {
                const isSelected = activeSelectedIndex === slot.index;
                const a11yLabel = t('components.inspectorSheet.bodySlotA11y', {
                  index: slot.index + 1,
                  label: slot.label,
                  hits: slot.hits,
                  maxHits: slot.maxHits,
                  boost: slot.boost
                    ? t('components.inspectorSheet.bodySlotBoostSuffix', {
                        boost: slot.boost,
                      })
                    : '',
                });
                const selectionRingSize = cellSize + 4;

                return (
                  <Pressable
                    key={`part_${slot.index}`}
                    accessibilityRole="button"
                    accessibilityLabel={a11yLabel}
                    accessibilityState={{selected: isSelected}}
                    hitSlop={4}
                    onPress={() => handleToggleSlot(slot.index)}
                    style={({pressed}) => [
                      styles.bodyDotCell,
                      {
                        width: cellSize,
                        height: cellSize,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}>
                    {isSelected ? (
                      <View
                        pointerEvents="none"
                        style={[
                          styles.selectedDotRing,
                          {
                            width: selectionRingSize,
                            height: selectionRingSize,
                            borderRadius: selectionRingSize / 2,
                            borderColor: palette.accent,
                            backgroundColor: palette.accentSoft,
                          },
                        ]}
                      />
                    ) : null}
                    <BodyPartDot
                      slot={slot}
                      baseDotSize={baseDotSize}
                      boostBorderWidth={boostBorderWidth}
                      boostDotSize={boostDotSize}
                      isDark={isDark}
                      clipId={`creep_dot_${panelId}_${slot.index}`}
                    />
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      </View>

      {/* Interactive single-slot detail strip directly beneath the dot matrix */}
      {selectedSlot && selectedStatusMeta ? (
        <View
          style={[
            styles.slotDetailCard,
            {
              backgroundColor: isDark
                ? 'rgba(10, 132, 255, 0.11)'
                : 'rgba(0, 122, 255, 0.06)',
              borderColor: isDark
                ? 'rgba(10, 132, 255, 0.36)'
                : 'rgba(0, 122, 255, 0.24)',
            },
          ]}>
          <View style={styles.slotDetailTopRow}>
            <View style={styles.slotDetailLeft}>
              <View
                style={[
                  styles.slotDetailDot,
                  {
                    backgroundColor: selectedSlot.color,
                    borderWidth:
                      selectedSlot.type === 'tough' && !isDark ? StyleSheet.hairlineWidth : 0,
                    borderColor: 'rgba(15, 23, 42, 0.30)',
                  },
                ]}
              />
              <Text style={[styles.slotDetailTitle, {color: palette.textPrimary}]}>
                #{selectedSlot.index + 1} · {selectedSlot.label}
              </Text>
              <View
                style={[
                  styles.slotDetailStatusPill,
                  {backgroundColor: selectedStatusMeta.bgColor},
                ]}>
                <Text
                  style={[
                    styles.slotDetailStatusText,
                    {color: selectedStatusMeta.textColor},
                  ]}>
                  {selectedStatusMeta.label}
                </Text>
              </View>
            </View>

            <View style={styles.slotDetailRight}>
              <Text style={[styles.slotDetailHp, {color: palette.textPrimary}]}>
                {t('components.inspectorSheet.bodySlotHits', {
                  hits: formatNumber(selectedSlot.hits, 'full', locale),
                  maxHits: formatNumber(selectedSlot.maxHits, 'full', locale),
                })}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('components.inspectorSheet.bodySlotCloseA11y')}
                hitSlop={6}
                onPress={handleClearSelection}
                style={({pressed}) => [
                  styles.slotDetailCloseBtn,
                  {
                    backgroundColor: isDark
                      ? 'rgba(255, 255, 255, 0.10)'
                      : 'rgba(15, 23, 42, 0.08)',
                    opacity: pressed ? 0.65 : 1,
                  },
                ]}>
                <X size={11} color={palette.textSecondary} />
              </Pressable>
            </View>
          </View>

          {selectedSlot.boost ? (
            <View style={styles.slotDetailBoostRow}>
              <Sparkles size={11} color={palette.warning} />
              <View style={[styles.slotBoostCodePill, {backgroundColor: palette.warningSoft}]}>
                <Text style={[styles.slotBoostCodeText, {color: palette.warning}]}>
                  {selectedSlot.boost}
                </Text>
              </View>
              {selectedBoostHint ? (
                <Text style={[styles.slotBoostHintText, {color: palette.textSecondary}]}>
                  {selectedBoostHint}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Ordered category breakdown table (strictly matching front-to-back appearance order) */}
      <View
        style={[
          styles.categoryTable,
          {
            backgroundColor: tableSurfaceBg,
            borderColor: borderCol,
          },
        ]}>
        {categories.map((cat, idx) => {
          const isAllDestroyed = cat.activeCount === 0;
          const isDamaged = cat.activeCount < cat.totalCount || cat.hits < cat.hitsMax;
          const isHighlighted = selectedSlot?.type === cat.type;

          const statusText = isAllDestroyed
            ? t('components.inspectorSheet.bodyCategoryDestroyed', {
                total: formatNumber(cat.totalCount, 'full', locale),
              })
            : isDamaged
              ? t('components.inspectorSheet.bodyCategoryActiveHits', {
                  active: formatNumber(cat.activeCount, 'full', locale),
                  total: formatNumber(cat.totalCount, 'full', locale),
                  hits: formatNumber(cat.hits, 'full', locale),
                  hitsMax: formatNumber(cat.hitsMax, 'full', locale),
                })
              : t(
                  cat.totalCount === 1
                    ? 'components.inspectorSheet.bodyCategoryFullOne'
                    : 'components.inspectorSheet.bodyCategoryFull',
                  {total: formatNumber(cat.totalCount, 'full', locale)},
                );

          const statusColor = isAllDestroyed
            ? palette.danger
            : isDamaged
              ? palette.warning
              : palette.textSecondary;

          return (
            <Pressable
              key={cat.type}
              accessibilityRole="button"
              onPress={() => handlePressCategory(cat.type)}
              style={({pressed}) => [
                styles.categoryRow,
                isEmbedded && styles.categoryRowCompact,
                idx > 0 && {
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: rowDividerCol,
                },
                isHighlighted && {backgroundColor: palette.accentSoft},
                pressed && {opacity: 0.72},
              ]}>
              <View style={styles.categoryLeft}>
                <View
                  style={[
                    styles.partDot,
                    {
                      backgroundColor: cat.color,
                      borderWidth:
                        cat.type === 'tough' && !isDark ? StyleSheet.hairlineWidth : 0,
                      borderColor: 'rgba(15, 23, 42, 0.30)',
                    },
                  ]}
                />
                <Text style={[styles.categoryLabel, {color: palette.textPrimary}]}>
                  {cat.label}
                </Text>
                {cat.boosts.map(boostItem => (
                  <View
                    key={`${cat.type}_${boostItem.boost}`}
                    style={[
                      styles.categoryBoostPill,
                      {backgroundColor: palette.warningSoft},
                    ]}>
                    <Text style={[styles.categoryBoostText, {color: palette.warning}]}>
                      {boostItem.boost} ×{boostItem.count}
                    </Text>
                  </View>
                ))}
              </View>

              <Text style={[styles.categoryStatusText, {color: statusColor}]}>
                {statusText}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );

  if (isEmbedded) {
    return <View style={styles.embeddedWrap}>{content}</View>;
  }

  return (
    <View style={[styles.blockCard, {backgroundColor: surfaceBg, borderColor: borderCol}]}>
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  blockCard: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 8,
  },
  embeddedWrap: {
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
  bodyMatrixContainer: {
    width: '100%',
    alignItems: 'center',
    paddingVertical: 2,
  },
  bodyMatrixContainerEmbedded: {
    alignItems: 'flex-start',
  },
  bodyMatrixWrap: {
    alignItems: 'flex-start',
  },
  bodyMatrixRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  bodyDotCell: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  selectedDotRing: {
    position: 'absolute',
    borderWidth: 1.75,
  },
  slotDetailCard: {
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 7,
    gap: 5,
  },
  slotDetailTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  slotDetailLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    flexWrap: 'wrap',
  },
  slotDetailDot: {
    width: 9,
    height: 9,
    borderRadius: 999,
  },
  slotDetailTitle: {
    fontSize: 12,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  slotDetailStatusPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: RADIUS.pill,
  },
  slotDetailStatusText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  slotDetailRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  slotDetailHp: {
    fontSize: 11.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  slotDetailCloseBtn: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotDetailBoostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  slotBoostCodePill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: RADIUS.sm,
  },
  slotBoostCodeText: {
    fontSize: 10.5,
    fontWeight: '800',
    fontFamily: MONO_FONT,
  },
  slotBoostHintText: {
    fontSize: 11,
    fontWeight: '600',
    flexShrink: 1,
  },
  categoryTable: {
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    columnGap: 8,
    rowGap: 3,
    paddingHorizontal: 9,
    paddingVertical: 6.5,
  },
  categoryRowCompact: {
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  categoryLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    flexShrink: 1,
  },
  partDot: {
    width: 8.5,
    height: 8.5,
    borderRadius: 999,
  },
  categoryLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  categoryBoostPill: {
    paddingHorizontal: 5.5,
    paddingVertical: 1,
    borderRadius: RADIUS.sm,
  },
  categoryBoostText: {
    fontSize: 10,
    fontWeight: '800',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  categoryStatusText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    marginLeft: 'auto',
    textAlign: 'right',
  },
});
