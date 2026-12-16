import * as Haptics from 'expo-haptics';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';

import {formatNumber} from '@core/format';
import {getMarketResourceInfo, shouldShowMarketCodeInline} from '@core/market';
import {
  buildResourceRecipeTree,
  collectRecipeTreeRawTotals,
  getAllExpandableRecipeNodeIds,
  getDefaultExpandedRecipeNodeIds,
  type FactoryRecipe,
  type LabRecipe,
  type ResourceRecipeTreeNode,
} from '@core/resource-catalog';
import {GroupedSection} from '@/components/GroupedSection';
import {ResourceIcon} from '@/components/ResourceIcon';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {RADIUS, SPACING} from '@/theme/tokens';
import type {ThemePalette} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
const BATCH_MULTIPLIERS = [1, 10, 100] as const;
type BatchMultiplier = (typeof BATCH_MULTIPLIERS)[number];

const CARD_WIDTH = 120;
const CHILD_GAP = 10;
const LINE_THICKNESS = 1.5;
const STEM_HEIGHT = 12;

export interface RecipeTreeViewProps {
  code: string;
  onOpenResource: (targetCode: string) => void;
  footerSlot?: React.ReactNode;
}

interface RecipeBadgeVisual {
  label: string;
  tint: string;
  bg: string;
}

function resolveRecipeBadgeVisual(
  recipe: LabRecipe | FactoryRecipe,
  palette: ThemePalette,
  isDark: boolean,
  formatCooldown: (cooldown: number) => string,
  t: (key: any, options?: any) => string,
): RecipeBadgeVisual {
  if (recipe.kind === 'lab') {
    return {
      label: t('screens.resourceDetail.recipeTreeLabPill', {
        cooldown: formatCooldown(recipe.cooldown),
      }),
      tint: palette.success,
      bg: palette.successSoft,
    };
  }

  const level = recipe.level ?? 0;
  if (level === 0) {
    return {
      label: t('screens.resourceDetail.recipeTreeFactoryPill', {
        level,
        cooldown: formatCooldown(recipe.cooldown),
      }),
      tint: isDark ? '#94A3B8' : '#475569',
      bg: isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(71, 85, 105, 0.11)',
    };
  }
  if (level <= 2) {
    return {
      label: t('screens.resourceDetail.recipeTreeFactoryPill', {
        level,
        cooldown: formatCooldown(recipe.cooldown),
      }),
      tint: palette.warning,
      bg: palette.warningSoft,
    };
  }
  return {
    label: t('screens.resourceDetail.recipeTreeFactoryPill', {
      level,
      cooldown: formatCooldown(recipe.cooldown),
    }),
    tint: palette.purple,
    bg: palette.purpleSoft,
  };
}

interface RecipeTreeBranchProps {
  node: ResourceRecipeTreeNode;
  expandedIds: ReadonlySet<string>;
  lineColor: string;
  onToggleExpand: (nodeId: string) => void;
  onOpenResource: (code: string) => void;
}

function RecipeTreeBranch({
  node,
  expandedIds,
  lineColor,
  onToggleExpand,
  onOpenResource,
}: RecipeTreeBranchProps) {
  const {t, locale} = useAppTranslation();
  const {palette, isDark} = useTheme();

  const info = getMarketResourceInfo(node.code, locale);
  const showCodeInline = shouldShowMarketCodeInline(info.shortName, node.code);
  const isRoot = node.depth === 0;
  const isCraftable = node.recipe !== null && node.children.length > 0;
  const isExpanded = isCraftable && expandedIds.has(node.id);

  const badgeVisual =
    isCraftable && node.recipe
      ? resolveRecipeBadgeVisual(
          node.recipe,
          palette,
          isDark,
          cooldown => formatNumber(cooldown, 'full', locale),
          t,
        )
      : null;

  const formattedAmount = t('screens.resourceDetail.recipeTreeAmount', {
    amount: formatNumber(node.amount, 'full', locale),
  });

  const handleCardPress = () => {
    void Haptics.selectionAsync();
    if (isCraftable) {
      onToggleExpand(node.id);
    } else if (!isRoot) {
      onOpenResource(node.code);
    }
  };

  const handleIconPress = (e: GestureResponderEvent) => {
    e.stopPropagation?.();
    void Haptics.selectionAsync();
    onOpenResource(node.code);
  };

  const cardBg = isRoot
    ? isDark
      ? 'rgba(10, 132, 255, 0.11)'
      : 'rgba(0, 122, 255, 0.06)'
    : isCraftable
      ? isDark
        ? palette.bgTertiary
        : '#FFFFFF'
      : isDark
        ? 'rgba(255, 255, 255, 0.04)'
        : 'rgba(60, 60, 67, 0.04)';

  const cardBorder = isRoot ? palette.accent : palette.border;

  return (
    <View style={styles.branchCol}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          isCraftable
            ? t('screens.resourceDetail.recipeTreeToggleNodeA11y', {name: info.name})
            : t('screens.resourceDetail.recipeTreeOpenNodeA11y', {name: info.name})
        }
        onPress={handleCardPress}
        style={({pressed}) => [
          styles.nodeCard,
          {
            backgroundColor: pressed ? palette.bgPressed : cardBg,
            borderColor: cardBorder,
            borderWidth: isRoot ? 1.5 : StyleSheet.hairlineWidth,
          },
          pressed && styles.nodeCardPressed,
        ]}>
        <View style={styles.nodeTopRow}>
          {isRoot ? (
            <View style={styles.rootIconWrap}>
              <ResourceIcon resourceType={node.code} size={26} />
            </View>
          ) : (
            <Pressable
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('screens.resourceDetail.recipeTreeOpenNodeA11y', {
                name: info.name,
              })}
              onPress={handleIconPress}
              style={({pressed}) => [styles.iconBtn, pressed && styles.iconBtnPressed]}>
              <ResourceIcon resourceType={node.code} size={26} />
            </Pressable>
          )}
          <Text
            style={[
              styles.nodeAmountText,
              {color: isRoot ? palette.accent : palette.textPrimary},
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.72}>
            {formattedAmount}
          </Text>
        </View>

        <View style={styles.nodeLabelCol}>
          <Text style={[styles.nodeName, {color: palette.textPrimary}]} numberOfLines={1}>
            {info.shortName}
          </Text>
          {showCodeInline ? (
            <Text style={[styles.nodeCode, {color: palette.textMuted}]} numberOfLines={1}>
              {node.code}
            </Text>
          ) : null}
        </View>

        {badgeVisual ? (
          <View style={[styles.nodeCapsule, {backgroundColor: badgeVisual.bg}]}>
            <Text style={[styles.nodeCapsuleText, {color: badgeVisual.tint}]} numberOfLines={1}>
              {badgeVisual.label}
            </Text>
            <Text style={[styles.nodeCapsuleChevron, {color: badgeVisual.tint}]}>
              {isExpanded ? '▾' : '▸'}
            </Text>
          </View>
        ) : null}
      </Pressable>

      {isExpanded ? (
        <>
          <View style={[styles.parentStem, {backgroundColor: lineColor}]} />
          <View style={styles.childrenRow}>
            {node.children.map((child, idx) => {
              const totalChildren = node.children.length;
              const isSingle = totalChildren === 1;
              const hasLeftBar = !isSingle && idx > 0;
              const hasRightBar = !isSingle && idx < totalChildren - 1;
              return (
                <View key={child.id} style={styles.childSlot}>
                  {isSingle ? (
                    <View style={[styles.singleChildStem, {backgroundColor: lineColor}]} />
                  ) : (
                    <View style={styles.forkHeader}>
                      <View style={styles.forkHalf}>
                        {hasLeftBar ? (
                          <View style={[styles.forkHorizBar, {backgroundColor: lineColor}]} />
                        ) : null}
                      </View>
                      <View style={[styles.forkCenterStem, {backgroundColor: lineColor}]} />
                      <View style={styles.forkHalf}>
                        {hasRightBar ? (
                          <View style={[styles.forkHorizBar, {backgroundColor: lineColor}]} />
                        ) : null}
                      </View>
                    </View>
                  )}
                  <View style={styles.childBranchWrap}>
                    <RecipeTreeBranch
                      node={child}
                      expandedIds={expandedIds}
                      lineColor={lineColor}
                      onToggleExpand={onToggleExpand}
                      onOpenResource={onOpenResource}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        </>
      ) : null}
    </View>
  );
}

export function RecipeTreeView({code, onOpenResource, footerSlot}: RecipeTreeViewProps) {
  const {t, locale} = useAppTranslation();
  const {palette, isDark} = useTheme();

  const [multiplier, setMultiplier] = useState<BatchMultiplier>(1);

  const baseTree = useMemo(() => buildResourceRecipeTree(code), [code]);
  const baseUnitAmount = baseTree.amount;
  const targetAmount = baseUnitAmount * multiplier;

  const tree = useMemo(
    () => buildResourceRecipeTree(code, targetAmount),
    [code, targetAmount],
  );
  const rawTotals = useMemo(() => collectRecipeTreeRawTotals(tree), [tree]);
  const allExpandableIds = useMemo(() => getAllExpandableRecipeNodeIds(tree), [tree]);

  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(getDefaultExpandedRecipeNodeIds(baseTree)),
  );

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const viewportWidthRef = useRef(0);
  const pendingCenterRef = useRef(true);

  useEffect(() => {
    setMultiplier(1);
    setExpandedIds(new Set(getDefaultExpandedRecipeNodeIds(baseTree)));
    pendingCenterRef.current = true;
  }, [baseTree, code]);

  const isAllExpanded = useMemo(
    () =>
      allExpandableIds.length > 0 &&
      allExpandableIds.every(id => expandedIds.has(id)),
    [allExpandableIds, expandedIds],
  );

  const handleToggleExpandNode = useCallback((nodeId: string) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }, []);

  const handleToggleExpandAll = useCallback(() => {
    void Haptics.selectionAsync();
    pendingCenterRef.current = true;
    setExpandedIds(prev => {
      const currentlyAll =
        allExpandableIds.length > 0 &&
        allExpandableIds.every(id => prev.has(id));
      if (currentlyAll) {
        return new Set([tree.id]);
      }
      return new Set(allExpandableIds);
    });
  }, [allExpandableIds, tree.id]);

  const handleScrollLayout = useCallback((e: LayoutChangeEvent) => {
    viewportWidthRef.current = e.nativeEvent.layout.width;
  }, []);

  const handleContentSizeChange = useCallback((contentWidth: number) => {
    const viewportWidth = viewportWidthRef.current;
    if (!pendingCenterRef.current || viewportWidth <= 0) return;
    pendingCenterRef.current = false;
    if (contentWidth > viewportWidth) {
      scrollRef.current?.scrollTo({
        x: Math.max(0, (contentWidth - viewportWidth) / 2),
        animated: false,
      });
    } else {
      scrollRef.current?.scrollTo({x: 0, animated: false});
    }
  }, []);

  const lineColor = isDark ? 'rgba(235, 235, 245, 0.24)' : 'rgba(60, 60, 67, 0.22)';
  const rawCardBg = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(60, 60, 67, 0.045)';
  const rawCardBorder = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(60, 60, 67, 0.10)';

  const rawRows: Array<[(typeof rawTotals)[number], (typeof rawTotals)[number] | null]> = [];
  for (let i = 0; i < rawTotals.length; i += 2) {
    rawRows.push([rawTotals[i], rawTotals[i + 1] ?? null]);
  }

  return (
    <GroupedSection
      title={t('screens.resourceDetail.recipeTreeTitle')}
      rightTitle={t('screens.resourceDetail.recipeTreeYieldMeta', {
        amount: formatNumber(targetAmount, 'full', locale),
      })}>
      {/* Top Controls Bar: Batch Multiplier + Expand/Collapse */}
      <View style={styles.toolbar}>
        <View style={[styles.batchTrack, {backgroundColor: palette.segmentedBg}]}>
          {BATCH_MULTIPLIERS.map(option => {
            const active = multiplier === option;
            return (
              <Pressable
                key={option}
                accessibilityRole="button"
                accessibilityState={{selected: active}}
                accessibilityLabel={t('screens.resourceDetail.recipeTreeBatchA11y', {
                  multiplier: option,
                })}
                onPress={() => {
                  if (multiplier === option) return;
                  void Haptics.selectionAsync();
                  setMultiplier(option);
                }}
                style={({pressed}) => [
                  styles.batchBtn,
                  active && {backgroundColor: palette.segmentedActive},
                  pressed && !active && {opacity: 0.7},
                ]}>
                <Text
                  style={[
                    styles.batchBtnText,
                    {color: active ? palette.textPrimary : palette.textSecondary},
                  ]}>
                  {t('screens.resourceDetail.recipeTreeBatchOption', {multiplier: option})}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {allExpandableIds.length > 1 ? (
          <Pressable
            accessibilityRole="button"
            onPress={handleToggleExpandAll}
            style={({pressed}) => [
              styles.expandToggleBtn,
              {
                backgroundColor: palette.accentSoft,
                opacity: pressed ? 0.72 : 1,
              },
            ]}>
            <Text style={[styles.expandToggleText, {color: palette.accent}]}>
              {isAllExpanded
                ? t('screens.resourceDetail.recipeTreeTopLayerOnly')
                : t('screens.resourceDetail.recipeTreeExpandAll')}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <View style={[styles.hairlineDivider, {backgroundColor: palette.separator}]} />

      {/* Horizontal Scrollable Top-Down Tree */}
      <ScrollView
        ref={scrollRef}
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        onLayout={handleScrollLayout}
        onContentSizeChange={handleContentSizeChange}
        contentContainerStyle={styles.treeScrollContent}>
        <RecipeTreeBranch
          node={tree}
          expandedIds={expandedIds}
          lineColor={lineColor}
          onToggleExpand={handleToggleExpandNode}
          onOpenResource={onOpenResource}
        />
      </ScrollView>

      {/* Total Raw Materials 2-Column Summary */}
      {rawTotals.length > 0 ? (
        <>
          <View style={[styles.hairlineDivider, {backgroundColor: palette.separator}]} />
          <View style={styles.rawSection}>
            <View style={styles.rawHeaderRow}>
              <Text style={[styles.rawHeaderTitle, {color: palette.textSecondary}]}>
                {t('screens.resourceDetail.recipeTreeRawTotalsTitle')}
              </Text>
              <Text style={[styles.rawHeaderCount, {color: palette.textMuted}]}>
                {t('screens.resourceDetail.recipeTreeRawTotalsCount', {
                  count: rawTotals.length,
                })}
              </Text>
            </View>

            <View style={styles.rawGrid}>
              {rawRows.map(([left, right]) => (
                <View key={left.code} style={styles.rawGridRow}>
                  {[left, right].map((item, colIdx) => {
                    if (!item) {
                      return <View key={`spacer:${colIdx}`} style={styles.rawCardSpacer} />;
                    }
                    const itemInfo = getMarketResourceInfo(item.code, locale);
                    const showItemCode = shouldShowMarketCodeInline(
                      itemInfo.shortName,
                      item.code,
                    );
                    return (
                      <Pressable
                        key={item.code}
                        accessibilityRole="button"
                        accessibilityLabel={t('screens.resourceDetail.ingredientA11y', {
                          name: itemInfo.name,
                        })}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onOpenResource(item.code);
                        }}
                        style={({pressed}) => [
                          styles.rawCard,
                          {
                            backgroundColor: pressed ? palette.bgPressed : rawCardBg,
                            borderColor: rawCardBorder,
                          },
                          pressed && styles.rawCardPressed,
                        ]}>
                        <ResourceIcon resourceType={item.code} size={26} />
                        <View style={styles.rawCardTextCol}>
                          <Text
                            style={[styles.rawCardName, {color: palette.textPrimary}]}
                            numberOfLines={1}>
                            {itemInfo.shortName}
                          </Text>
                          {showItemCode ? (
                            <Text
                              style={[styles.rawCardCode, {color: palette.textMuted}]}
                              numberOfLines={1}>
                              {item.code}
                            </Text>
                          ) : null}
                        </View>
                        <Text
                          style={[styles.rawCardAmount, {color: palette.textPrimary}]}
                          numberOfLines={1}>
                          {t('screens.resourceDetail.recipeTreeAmount', {
                            amount: formatNumber(item.amount, 'full', locale),
                          })}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          </View>
        </>
      ) : null}

      {footerSlot}
    </GroupedSection>
  );
}

const styles = StyleSheet.create({
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    gap: SPACING.sm,
  },
  batchTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
    padding: 2,
    gap: 2,
  },
  batchBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm - 2,
    borderCurve: 'continuous',
  },
  batchBtnText: {
    fontSize: 12,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  expandToggleBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  expandToggleText: {
    fontSize: 12,
    fontWeight: '600',
  },
  hairlineDivider: {
    height: StyleSheet.hairlineWidth,
  },
  treeScrollContent: {
    minWidth: '100%',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md + 2,
  },
  branchCol: {
    alignItems: 'center',
  },
  nodeCard: {
    width: CARD_WIDTH,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    paddingHorizontal: 9,
    paddingVertical: 8,
    gap: 6,
  },
  nodeCardPressed: {
    transform: [{scale: 0.985}],
  },
  nodeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  rootIconWrap: {
    padding: 1,
  },
  iconBtn: {
    borderRadius: 8,
    padding: 1,
  },
  iconBtnPressed: {
    opacity: 0.65,
    transform: [{scale: 0.94}],
  },
  nodeAmountText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  nodeLabelCol: {
    gap: 1,
  },
  nodeName: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  nodeCode: {
    fontSize: 10.5,
    fontFamily: MONO_FONT,
  },
  nodeCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    gap: 4,
  },
  nodeCapsuleText: {
    flexShrink: 1,
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  nodeCapsuleChevron: {
    fontSize: 10,
    fontWeight: '700',
  },
  parentStem: {
    width: LINE_THICKNESS,
    height: STEM_HEIGHT,
  },
  childrenRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  childSlot: {
    alignItems: 'center',
  },
  childBranchWrap: {
    paddingHorizontal: CHILD_GAP / 2,
    alignItems: 'center',
  },
  singleChildStem: {
    width: LINE_THICKNESS,
    height: STEM_HEIGHT,
  },
  forkHeader: {
    alignSelf: 'stretch',
    height: STEM_HEIGHT,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  forkHalf: {
    flex: 1,
    height: LINE_THICKNESS,
  },
  forkHorizBar: {
    width: '100%',
    height: LINE_THICKNESS,
  },
  forkCenterStem: {
    width: LINE_THICKNESS,
    height: STEM_HEIGHT,
  },
  rawSection: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    gap: SPACING.sm + 2,
  },
  rawHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  rawHeaderTitle: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  rawHeaderCount: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  rawGrid: {
    gap: 7,
  },
  rawGridRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 7,
  },
  rawCard: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 8,
    borderRadius: RADIUS.md - 2,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  rawCardPressed: {
    transform: [{scale: 0.985}],
  },
  rawCardSpacer: {
    flex: 1,
    minWidth: 0,
  },
  rawCardTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  rawCardName: {
    fontSize: 13,
    fontWeight: '600',
  },
  rawCardCode: {
    fontSize: 10.5,
    fontFamily: MONO_FONT,
  },
  rawCardAmount: {
    fontSize: 12.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
});
