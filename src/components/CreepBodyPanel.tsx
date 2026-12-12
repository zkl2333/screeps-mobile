import {Sparkles} from 'lucide-react-native';
import React, {useCallback, useMemo, useState} from 'react';
import {type LayoutChangeEvent, Platform, StyleSheet, Text, View} from 'react-native';

import {
  BODY_MATRIX_COLS,
  computeCreepBodyMatrixMetrics,
} from '@core/creep-body-layout';
import {formatNumber} from '@core/format';
import type {CreepBodyPartSlot, CreepBodySummary} from '@core/live-room-inspector';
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

interface CreepBodyPanelProps {
  body: CreepBodySummary;
  variant?: 'card' | 'embedded';
  cardSurfaceBg?: string;
  cardBorderCol?: string;
}

export function CreepBodyPanel({
  body,
  variant = 'card',
  cardSurfaceBg,
  cardBorderCol,
}: CreepBodyPanelProps) {
  const {t, locale} = useAppTranslation();
  const {palette, isDark} = useTheme();

  const isEmbedded = variant === 'embedded';
  const surfaceBg =
    cardSurfaceBg ?? (isDark ? 'rgba(10, 14, 22, 0.68)' : 'rgba(255, 255, 255, 0.84)');
  const borderCol =
    cardBorderCol ?? (isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(0, 0, 0, 0.07)');
  const rows = chunkBodySlots(body.orderedParts, BODY_MATRIX_COLS);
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
    deadOverlayInset,
    deadOverlayRadius,
  } = metrics;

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
                const isBoosted = Boolean(slot.boost);
                const isWhiteTough = slot.type === 'tough';
                const deadPercent =
                  slot.hits < slot.maxHits
                    ? Math.max(0, Math.min(100, Math.round(100 - slot.healthPercent)))
                    : 0;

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

                const outerSize = isBoosted ? boostDotSize : baseDotSize;
                const outerRadius = outerSize / 2;
                const needsLightOutline = !isDark && (isBoosted || isWhiteTough);

                return (
                  <View
                    key={`part_${slot.index}`}
                    style={[
                      styles.bodyDotCell,
                      {width: cellSize, height: cellSize},
                    ]}>
                    <View
                      accessibilityLabel={a11yLabel}
                      style={[
                        styles.bodyDotBase,
                        isDark
                          ? styles.bodyDotShadowDark
                          : needsLightOutline && styles.bodyDotShadowLight,
                        {
                          width: outerSize,
                          height: outerSize,
                          borderRadius: outerRadius,
                          backgroundColor: slot.color,
                          borderWidth: isBoosted
                            ? boostBorderWidth
                            : isWhiteTough && !isDark
                              ? 1
                              : 0,
                          borderColor: isBoosted
                            ? '#FFFFFF'
                            : isWhiteTough && !isDark
                              ? 'rgba(15, 23, 42, 0.26)'
                              : 'transparent',
                        },
                      ]}>
                      {deadPercent > 0 ? (
                        <View
                          style={[
                            styles.deadOverlay,
                            {
                              top: deadOverlayInset,
                              left: deadOverlayInset,
                              right: deadOverlayInset,
                              bottom: deadOverlayInset,
                              borderRadius: deadOverlayRadius,
                            },
                          ]}>
                          <View
                            style={[
                              styles.deadOverlayFill,
                              {height: `${deadPercent}%`},
                            ]}
                          />
                        </View>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </View>

      {/* Damaged / destroyed part callout strip (only shown when non-intact parts exist) */}
      {body.woundedParts > 0 || body.destroyedParts > 0 ? (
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
            const nonIntact = body.orderedParts.filter(s => s.status !== 'intact');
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
                    <View
                      style={[
                        styles.damagedTagDot,
                        {
                          backgroundColor: slot.color,
                          borderWidth: slot.type === 'tough' && !isDark ? StyleSheet.hairlineWidth : 0,
                          borderColor: 'rgba(15, 23, 42, 0.28)',
                        },
                      ]}
                    />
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
                    {t('components.inspectorSheet.bodyDamagedMore', {count: hiddenCount})}
                  </Text>
                ) : null}
              </View>
            );
          })()}
        </View>
      ) : null}

      {/* Compact category summary chips */}
      <View style={[styles.chipWrap, isEmbedded && styles.chipWrapCompact]}>
        {body.parts.map(part => {
          const isCategoryDamaged = part.hits < part.maxHits;
          return (
            <View
              key={part.type}
              style={[
                styles.bodyChip,
                isEmbedded && styles.bodyChipCompact,
                {
                  backgroundColor: isDark
                    ? 'rgba(255,255,255,0.06)'
                    : 'rgba(15,23,42,0.045)',
                  borderColor: isCategoryDamaged
                    ? palette.warning
                    : part.boostType
                      ? 'rgba(245, 158, 11, 0.55)'
                      : borderCol,
                },
              ]}>
              <View
                style={[
                  styles.partDot,
                  {
                    backgroundColor: part.color,
                    borderWidth: part.type === 'tough' && !isDark ? StyleSheet.hairlineWidth : 0,
                    borderColor: 'rgba(15, 23, 42, 0.30)',
                  },
                ]}
              />
              <Text style={[styles.bodyChipLabel, {color: palette.textPrimary}]}>
                {part.label}
              </Text>
              <Text
                style={[
                  styles.bodyChipCount,
                  {color: isCategoryDamaged ? palette.warning : palette.textSecondary},
                ]}>
                {isCategoryDamaged
                  ? `${part.active}/${part.total} · ${formatNumber(part.hits, 'full', locale)}/${formatNumber(part.maxHits, 'full', locale)}`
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
    paddingVertical: 1,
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
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyDotBase: {
    position: 'relative',
  },
  bodyDotShadowDark: {
    shadowColor: '#000000',
    shadowOffset: {width: 0, height: 1},
    shadowOpacity: 0.6,
    shadowRadius: 1,
  },
  bodyDotShadowLight: {
    shadowColor: '#0F172A',
    shadowOffset: {width: 0, height: 0.5},
    shadowOpacity: 0.3,
    shadowRadius: 1.5,
    elevation: 2,
  },
  deadOverlay: {
    position: 'absolute',
    overflow: 'hidden',
  },
  deadOverlayFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: '#000000',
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
    borderRadius: 999,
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
  chipWrapCompact: {
    gap: 5,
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
  bodyChipCompact: {
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  partDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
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
});
