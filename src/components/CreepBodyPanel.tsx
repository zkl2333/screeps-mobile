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
import Svg, {Circle, ClipPath, Defs, G, Rect} from 'react-native-svg';

import {
  BODY_MATRIX_COLS,
  computeCreepBodyDamageOverlay,
  computeCreepBodyDotCanvasMetrics,
  computeCreepBodyMatrixMetrics,
  getCreepBodyLayoutSignature,
  reconcileSelectedBodySlotIndex,
  selectBodySlotForCategory,
  toggleSelectedBodySlotIndex,
} from '@core/creep-body-layout';
import {formatNumber} from '@core/format';
import {
  type CreepBodyBoostTier,
  type CreepBodyCategorySummary,
  type CreepBodyPartSlot,
  type CreepBodySummary,
  formatCreepBodyCombatSummary,
  getCreepBodyBoostHint,
  getCreepBodyBoostTier,
  groupCreepBodyPartsInOrder,
  summarizeCreepBodyBoostTiers,
} from '@core/live-room-inspector';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {RADIUS} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
export {BODY_MATRIX_COLS};

interface BoostTierVisual {
  textColor: string;
  bgColor: string;
  borderColor?: string;
}

function getBoostTierVisual(
  tier: CreepBodyBoostTier | null,
  isDark: boolean,
  fallbackText: string,
  fallbackBg: string,
): BoostTierVisual {
  if (tier === 1) {
    return isDark
      ? {textColor: '#38BDF8', bgColor: 'rgba(56, 189, 248, 0.16)'}
      : {textColor: '#0369A1', bgColor: 'rgba(2, 132, 199, 0.12)'};
  }
  if (tier === 2) {
    return isDark
      ? {textColor: '#FBBF24', bgColor: 'rgba(251, 191, 36, 0.16)'}
      : {textColor: '#B45309', bgColor: 'rgba(217, 119, 6, 0.14)'};
  }
  if (tier === 3) {
    return isDark
      ? {
          textColor: '#C084FC',
          bgColor: 'rgba(192, 132, 252, 0.18)',
          borderColor: 'rgba(192, 132, 252, 0.34)',
        }
      : {
          textColor: '#7E22CE',
          bgColor: 'rgba(147, 51, 234, 0.13)',
          borderColor: 'rgba(147, 51, 234, 0.28)',
        };
  }
  return {textColor: fallbackText, bgColor: fallbackBg};
}

function formatBoostBadgeCode(boost: string, tier: CreepBodyBoostTier | null): string {
  return tier !== null ? `T${tier}·${boost}` : boost;
}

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
  boostDotSize: number;
  deadOverlayRadius: number;
  isDark: boolean;
  clipId: string;
}

function BodyPartDot({
  slot,
  baseDotSize,
  boostDotSize,
  deadOverlayRadius,
  isDark,
  clipId,
}: BodyPartDotProps) {
  const isBoosted = Boolean(slot.boost);
  const isWhiteTough = slot.type === 'tough';
  const outerSize = isBoosted ? boostDotSize : baseDotSize;
  const {canvasSize, center, outerRadius} = computeCreepBodyDotCanvasMetrics(outerSize);
  const innerRadius = baseDotSize / 2;
  const overlay = computeCreepBodyDamageOverlay(
    deadOverlayRadius,
    slot.hits,
    slot.maxHits,
  );
  const skipInnerCoreForIntactBoostedTough =
    isBoosted && slot.status === 'intact' && isWhiteTough;

  if (canvasSize <= 0) return null;

  return (
    <Svg
      width={canvasSize}
      height={canvasSize}
      viewBox={`0 0 ${canvasSize} ${canvasSize}`}>
      {isBoosted ? (
        <Circle cx={center} cy={center} r={outerRadius} fill="#FFFFFF" />
      ) : null}

      {!skipInnerCoreForIntactBoostedTough ? (
        <Circle cx={center} cy={center} r={innerRadius} fill={slot.color} />
      ) : null}

      {overlay.visible ? (
        overlay.deadRatio >= 1 ? (
          <Circle cx={center} cy={center} r={deadOverlayRadius} fill="#000000" />
        ) : (
          <>
            <Defs>
              <ClipPath id={clipId}>
                <Circle cx={center} cy={center} r={deadOverlayRadius} />
              </ClipPath>
            </Defs>
            <G clipPath={`url(#${clipId})`}>
              <Rect
                x={center - deadOverlayRadius}
                y={center - deadOverlayRadius}
                width={deadOverlayRadius * 2}
                height={overlay.coverHeight}
                fill="#000000"
              />
            </G>
          </>
        )
      ) : null}

      {!isDark && !isBoosted && isWhiteTough ? (
        <Circle
          cx={center}
          cy={center}
          r={Math.max(1, innerRadius - 0.45)}
          fill="none"
          stroke="rgba(15, 23, 42, 0.30)"
          strokeWidth={0.9}
        />
      ) : null}

      {!isDark && isBoosted ? (
        <Circle
          cx={center}
          cy={center}
          r={Math.max(1, outerRadius - 0.375)}
          fill="none"
          stroke="rgba(15, 23, 42, 0.25)"
          strokeWidth={0.75}
        />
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
    boostDotSize,
    deadOverlayRadius,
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

  const boostTierSummary = useMemo(
    () => summarizeCreepBodyBoostTiers(body.orderedParts),
    [body.orderedParts],
  );
  const headerBoostVisual = useMemo(
    () =>
      getBoostTierVisual(
        boostTierSummary.maxTier,
        isDark,
        palette.warning,
        palette.warningSoft,
      ),
    [boostTierSummary.maxTier, isDark, palette.warning, palette.warningSoft],
  );
  const headerBoostLabel = useMemo(() => {
    if (boostTierSummary.boostedCount <= 0 && body.boostedParts <= 0) return null;
    const count =
      boostTierSummary.boostedCount > 0 ? boostTierSummary.boostedCount : body.boostedParts;
    if (boostTierSummary.minTier !== null && boostTierSummary.maxTier !== null) {
      if (boostTierSummary.minTier === boostTierSummary.maxTier) {
        return t('components.inspectorSheet.bodyBoostTierSingle', {
          tier: boostTierSummary.maxTier,
          count,
        });
      }
      return t('components.inspectorSheet.bodyBoostTierRange', {
        min: boostTierSummary.minTier,
        max: boostTierSummary.maxTier,
        count,
      });
    }
    return t('components.inspectorSheet.bodyBoosted', {
      count,
    });
  }, [
    body.boostedParts,
    boostTierSummary.boostedCount,
    boostTierSummary.maxTier,
    boostTierSummary.minTier,
    t,
  ]);

  const selectedBoostHint = useMemo(
    () => (selectedSlot?.boost ? getCreepBodyBoostHint(selectedSlot.boost, locale) : null),
    [locale, selectedSlot?.boost],
  );
  const selectedBoostTier = useMemo(
    () => (selectedSlot?.boost ? getCreepBodyBoostTier(selectedSlot.boost) : null),
    [selectedSlot?.boost],
  );
  const selectedBoostVisual = useMemo(
    () =>
      getBoostTierVisual(
        selectedBoostTier,
        isDark,
        palette.warning,
        palette.warningSoft,
      ),
    [isDark, palette.warning, palette.warningSoft, selectedBoostTier],
  );
  const inactiveCombatColor = isDark
    ? 'rgba(248, 113, 113, 0.85)'
    : 'rgba(220, 38, 38, 0.82)';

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
            {headerBoostLabel ? (
              <View
                style={[
                  styles.boostHeaderBadge,
                  {
                    backgroundColor: headerBoostVisual.bgColor,
                    borderWidth: headerBoostVisual.borderColor ? 0.75 : 0,
                    borderColor: headerBoostVisual.borderColor ?? 'transparent',
                  },
                ]}>
                <Sparkles size={10.5} color={headerBoostVisual.textColor} />
                <Text style={[styles.boostHeaderText, {color: headerBoostVisual.textColor}]}>
                  {headerBoostLabel}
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
                      boostDotSize={boostDotSize}
                      deadOverlayRadius={deadOverlayRadius}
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
              <Sparkles size={11} color={selectedBoostVisual.textColor} />
              <View
                style={[
                  styles.slotBoostCodePill,
                  {
                    backgroundColor: selectedBoostVisual.bgColor,
                    borderWidth: selectedBoostVisual.borderColor ? 0.75 : 0,
                    borderColor: selectedBoostVisual.borderColor ?? 'transparent',
                  },
                ]}>
                <Text
                  style={[
                    styles.slotBoostCodeText,
                    {color: selectedBoostVisual.textColor},
                  ]}>
                  {formatBoostBadgeCode(selectedSlot.boost, selectedBoostTier)}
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
            ? t('components.inspectorSheet.bodyCategoryStatusDestroyed', {
                total: formatNumber(cat.totalCount, 'full', locale),
              })
            : isDamaged
              ? t('components.inspectorSheet.bodyCategoryStatusDamaged', {
                  active: formatNumber(cat.activeCount, 'full', locale),
                  total: formatNumber(cat.totalCount, 'full', locale),
                  hits: formatNumber(cat.hits, 'full', locale),
                })
              : t('components.inspectorSheet.bodyCategoryStatusFull', {
                  total: formatNumber(cat.totalCount, 'full', locale),
                });

          const statusColor = isAllDestroyed
            ? palette.danger
            : isDamaged
              ? palette.warning
              : palette.textSecondary;

          const combatSummary = formatCreepBodyCombatSummary(cat.combat, locale);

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
              <View style={styles.categoryMainRow}>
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
                  {cat.boosts.map(boostItem => {
                    const boostVisual = getBoostTierVisual(
                      boostItem.tier,
                      isDark,
                      palette.warning,
                      palette.warningSoft,
                    );
                    const isUniformAllBoosted =
                      cat.boosts.length === 1 && boostItem.count === cat.totalCount;
                    const codeText = formatBoostBadgeCode(boostItem.boost, boostItem.tier);
                    const badgeLabel = isUniformAllBoosted
                      ? codeText
                      : `${codeText} ×${boostItem.count}`;

                    return (
                      <View
                        key={`${cat.type}_${boostItem.boost}`}
                        style={[
                          styles.categoryBoostPill,
                          {
                            backgroundColor: boostVisual.bgColor,
                            borderWidth: boostVisual.borderColor ? 0.75 : 0,
                            borderColor: boostVisual.borderColor ?? 'transparent',
                          },
                        ]}>
                        <Text
                          style={[
                            styles.categoryBoostText,
                            {color: boostVisual.textColor},
                          ]}>
                          {badgeLabel}
                        </Text>
                      </View>
                    );
                  })}
                </View>

                <Text style={[styles.categoryStatusText, {color: statusColor}]}>
                  {statusText}
                </Text>
              </View>

              {combatSummary ? (
                <Text
                  style={[
                    styles.categoryCombatText,
                    isEmbedded && styles.categoryCombatTextCompact,
                    {color: isAllDestroyed ? inactiveCombatColor : palette.textSecondary},
                  ]}>
                  {combatSummary}
                </Text>
              ) : null}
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
    gap: 3.5,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: RADIUS.pill,
  },
  boostHeaderText: {
    fontSize: 10.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  bodyMatrixContainer: {
    width: '100%',
    alignItems: 'center',
    paddingVertical: 3,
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
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 6,
    rowGap: 4,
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
    flexShrink: 0,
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
    flexDirection: 'column',
    gap: 2.5,
    paddingHorizontal: 9,
    paddingVertical: 6.5,
  },
  categoryRowCompact: {
    gap: 1.5,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  categoryMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
  },
  categoryLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 6,
    rowGap: 4,
    flexWrap: 'wrap',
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
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
    textAlign: 'right',
  },
  categoryCombatText: {
    paddingLeft: 14.5,
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  categoryCombatTextCompact: {
    fontSize: 10,
    lineHeight: 13,
  },
});
