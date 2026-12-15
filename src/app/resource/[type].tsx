import {marketCacheKey} from '@core/cache-keys';
import {formatNumber} from '@core/format';
import {
  formatCompactOrExactCreditPrice,
  getMarketResourceInfo,
  getResourceVisualBadge,
  isAccountMarketResource,
  isSeasonShard,
} from '@core/market';
import {
  getResourceBoostDetail,
  getResourceClassification,
  getResourceRecipe,
  getResourceUsedIn,
  normalizeResourceCode,
  type FactoryRecipe,
  type ResourceClassification,
  type ResourceSourceType,
  type ResourceUsedInItem,
} from '@core/resource-catalog';
import {isSeasonServerConfig} from '@core/screeps-routing';
import * as Haptics from 'expo-haptics';
import {useLocalSearchParams, useRouter} from 'expo-router';
import {ChevronLeft, ChevronRight, RefreshCw, TrendingUp, Zap} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {AppIcon} from '@/components/AppIcon';
import {GroupedSection} from '@/components/GroupedSection';
import {ResourceIcon} from '@/components/ResourceIcon';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useMarketStore} from '@/stores/useMarketStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
const INITIAL_USED_IN_LIMIT = 12;

function resolveParamString(raw: string | string[] | undefined): string {
  if (Array.isArray(raw)) return (raw[0] ?? '').trim();
  return typeof raw === 'string' ? raw.trim() : '';
}

function resolveClassificationLabel(
  cls: ResourceClassification,
  t: (key: any, options?: any) => string,
): string {
  if (!cls.isKnown) {
    return t('screens.resourceDetail.unknownResourceTag');
  }
  switch (cls.glossaryCategory) {
    case 'account':
      return t('screens.resourceDetail.classifications.account');
    case 'base':
      return cls.isPowerResource
        ? t('screens.resourceDetail.classifications.power')
        : t('screens.resourceDetail.classifications.base');
    case 'mineral':
      return t('screens.resourceDetail.classifications.mineral');
    case 'deposit':
      return t('screens.resourceDetail.classifications.deposit');
    case 'compressed':
      return t('screens.resourceDetail.classifications.compressed');
    case 'compound':
      if (cls.boostTier) {
        return t('screens.resourceDetail.classifications.boostTier', {tier: cls.boostTier});
      }
      if (cls.isLabIntermediary) {
        return t('screens.resourceDetail.classifications.intermediary');
      }
      return t('screens.resourceDetail.classifications.compound');
    case 'commodity':
      if (cls.factoryLevel !== null) {
        return t('screens.resourceDetail.classifications.commodityLevel', {
          level: cls.factoryLevel,
        });
      }
      return t('screens.resourceDetail.classifications.commodity');
    default:
      return t('screens.resourceDetail.unknownResourceTag');
  }
}

function resolveSourceDescription(
  code: string,
  sourceType: ResourceSourceType,
  t: (key: any) => string,
): string {
  if (code === 'energy') return t('screens.resourceDetail.sourceDescriptions.energy');
  if (code === 'power') return t('screens.resourceDetail.sourceDescriptions.power');
  if (code === 'ops') return t('screens.resourceDetail.sourceDescriptions.ops');
  return t(`screens.resourceDetail.sourceDescriptions.${sourceType}`);
}

export default function ResourceDetailScreen() {
  const params = useLocalSearchParams<{
    type?: string | string[];
    amount?: string | string[];
    shard?: string | string[];
  }>();
  const router = useRouter();
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const {palette, appearance, isDark} = useTheme();

  const rawType = resolveParamString(params.type);
  const code = normalizeResourceCode(rawType) ?? rawType;

  const rawAmount = resolveParamString(params.amount);
  const heldAmount = useMemo(() => {
    if (!rawAmount) return null;
    const parsed = Number(rawAmount);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }, [rawAmount]);

  const profileId = useAuthStore(s => s.activeProfileId);
  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const defaultShard = useAuthStore(s => s.defaultShard);

  const marketSelectedShard = useMarketStore(s => s.selectedShard);
  const orderBookByKey = useMarketStore(s => s.orderBookByKey);
  const statsByKey = useMarketStore(s => s.statsByKey);
  const indexByShard = useMarketStore(s => s.indexByShard);
  const fetchResourceMarketSnapshot = useMarketStore(s => s.fetchResourceMarketSnapshot);
  const openResourceDetail = useMarketStore(s => s.openResourceDetail);
  const setActiveTab = useMarketStore(s => s.setActiveTab);

  const paramShard = resolveParamString(params.shard);
  const effectiveShard = paramShard || marketSelectedShard || defaultShard || 'shard0';

  const clientParams = useMemo(
    () => ({profileId, serverUrl, token, mode, defaultShard: effectiveShard}),
    [defaultShard, effectiveShard, mode, profileId, serverUrl, token],
  );

  const [marketLoading, setMarketLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [showAllUsedIn, setShowAllUsedIn] = useState(false);
  const fetchSeqRef = useRef(0);

  const info = useMemo(() => getMarketResourceInfo(code, locale), [code, locale]);
  const badge = useMemo(
    () => getResourceVisualBadge(code, appearance, locale),
    [appearance, code, locale],
  );
  const classification = useMemo(() => getResourceClassification(code), [code]);
  const classificationLabel = useMemo(
    () => resolveClassificationLabel(classification, t),
    [classification, t],
  );
  const boostDetail = useMemo(
    () => getResourceBoostDetail(code, locale),
    [code, locale],
  );
  const recipe = useMemo(() => getResourceRecipe(code), [code]);
  const usedIn = useMemo(() => getResourceUsedIn(code), [code]);

  const seasonBlockedAccountItem =
    isAccountMarketResource(code) &&
    (isSeasonShard(effectiveShard) || isSeasonServerConfig({serverUrl}));

  const marketKey = marketCacheKey(clientParams, effectiveShard, code);
  const indexKey = marketCacheKey(clientParams, effectiveShard);
  const orderBook = orderBookByKey[marketKey] ?? null;
  const stats = statsByKey[marketKey] ?? null;
  const indexItem = useMemo(
    () => (indexByShard[indexKey] ?? []).find(item => item.code === code) ?? null,
    [code, indexByShard, indexKey],
  );

  const loadMarketSnapshot = useCallback(
    async (options?: {forceStats?: boolean; isPullToRefresh?: boolean}) => {
      if (!code || mode === 'unauthenticated' || seasonBlockedAccountItem) {
        setMarketLoading(false);
        setRefreshing(false);
        setMarketError(null);
        return;
      }
      const seq = ++fetchSeqRef.current;
      if (options?.isPullToRefresh) {
        setRefreshing(true);
      } else {
        setMarketLoading(true);
      }
      setMarketError(null);
      try {
        const res = await fetchResourceMarketSnapshot(
          clientParams,
          code,
          effectiveShard,
          {forceStats: options?.forceStats},
        );
        if (seq !== fetchSeqRef.current) return;
        setMarketError(res.error);
      } finally {
        if (seq === fetchSeqRef.current) {
          setMarketLoading(false);
          setRefreshing(false);
        }
      }
    },
    [clientParams, code, effectiveShard, fetchResourceMarketSnapshot, mode, seasonBlockedAccountItem],
  );

  useEffect(() => {
    setShowAllUsedIn(false);
    void loadMarketSnapshot();
  }, [loadMarketSnapshot]);

  const handleBack = useCallback(() => {
    void Haptics.selectionAsync();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.navigate('/(tabs)/market');
    }
  }, [router]);

  const handleOpenResource = useCallback(
    (targetCode: string) => {
      void Haptics.selectionAsync();
      router.push({
        pathname: '/resource/[type]',
        params: {
          type: targetCode,
          ...(effectiveShard ? {shard: effectiveShard} : {}),
        },
      });
    },
    [effectiveShard, router],
  );

  const handleViewInMarket = useCallback(() => {
    if (!code || mode === 'unauthenticated' || seasonBlockedAccountItem) return;
    void Haptics.selectionAsync();
    setActiveTab('all');
    void openResourceDetail(clientParams, code, effectiveShard);
    router.navigate('/(tabs)/market');
  }, [
    clientParams,
    code,
    effectiveShard,
    mode,
    openResourceDetail,
    router,
    seasonBlockedAccountItem,
    setActiveTab,
  ]);

  const subtlePillBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(60, 60, 67, 0.08)';
  const subtleTileBg = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(60, 60, 67, 0.045)';
  const shardBadgeText = info.isAccountItem
    ? t('screens.resourceDetail.globalMarket')
    : effectiveShard;

  const visibleUsedIn = useMemo(() => {
    if (showAllUsedIn || usedIn.length <= INITIAL_USED_IN_LIMIT) return usedIn;
    return usedIn.slice(0, INITIAL_USED_IN_LIMIT);
  }, [showAllUsedIn, usedIn]);

  const avgPrice = stats?.latestPrice ?? indexItem?.avgPrice ?? null;
  const volume14d = stats?.totalVolume ?? indexItem?.volume14d ?? null;
  const periodDelta = stats?.periodChangePercent ?? null;

  const renderFactoryComponents = (factoryRecipe: FactoryRecipe) => {
    return factoryRecipe.components.map((comp, idx) => {
      const compInfo = getMarketResourceInfo(comp.resource, locale);
      const isLast = idx === factoryRecipe.components.length - 1;
      const showCompCode = compInfo.shortName.toLowerCase() !== comp.resource.toLowerCase();
      return (
        <View key={comp.resource}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.resourceDetail.ingredientA11y', {
              name: compInfo.name,
            })}
            onPress={() => handleOpenResource(comp.resource)}
            style={({pressed}) => [
              styles.componentRow,
              pressed && {backgroundColor: palette.bgPressed},
            ]}>
            <ResourceIcon resourceType={comp.resource} size={30} />
            <View style={styles.componentTextCol}>
              <Text style={[styles.componentName, {color: palette.textPrimary}]} numberOfLines={1}>
                {compInfo.shortName}
              </Text>
              {showCompCode ? (
                <Text style={[styles.componentCode, {color: palette.textMuted}]} numberOfLines={1}>
                  {comp.resource}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.componentAmount, {color: palette.textPrimary}]}>
              {t('screens.resourceDetail.componentAmount', {
                amount: formatNumber(comp.amount, 'full', locale),
              })}
            </Text>
            <AppIcon
              sf="chevron.right"
              size={12}
              weight="semibold"
              color={palette.textMuted}
              fallback={<ChevronRight size={15} color={palette.textMuted} />}
            />
          </Pressable>
          {!isLast ? (
            <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} />
          ) : null}
        </View>
      );
    });
  };

  const renderUsedInRow = (item: ResourceUsedInItem, idx: number, total: number) => {
    const outInfo = getMarketResourceInfo(item.output, locale);
    const outBadge = getResourceVisualBadge(item.output, appearance, locale);
    const isLast = idx === total - 1;
    const showOutCode = outInfo.shortName.toLowerCase() !== item.output.toLowerCase();

    let subtitle: string;
    let tagLabel: string;
    let tagColor = outBadge.tint;
    let tagBg = outBadge.softBg;

    if (item.kind === 'lab') {
      const partnerInfo = getMarketResourceInfo(item.partner, locale);
      subtitle = t('screens.resourceDetail.usedInLabSub', {
        partner: partnerInfo.shortName,
        cooldown: formatNumber(item.cooldown, 'full', locale),
      });
      tagLabel =
        item.tier > 0 ? `T${item.tier}` : t('screens.resourceDetail.usedInLabTag');
    } else {
      subtitle = t('screens.resourceDetail.usedInFactorySub', {
        required: formatNumber(item.requiredAmount, 'full', locale),
        amount: formatNumber(item.amount, 'full', locale),
        cooldown: formatNumber(item.cooldown, 'full', locale),
      });
      if (item.isDecompression) {
        tagLabel = t('screens.resourceDetail.usedInDecompressTag');
        tagColor = palette.accent;
        tagBg = palette.accentSoft;
      } else {
        tagLabel = t('screens.resourceDetail.usedInFactoryLevelTag', {
          level: item.level ?? 0,
        });
      }
    }

    return (
      <View key={`${item.kind}:${item.output}:${item.kind === 'factory' && item.isDecompression ? 'dec' : 'prod'}`}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('screens.resourceDetail.ingredientA11y', {name: outInfo.name})}
          onPress={() => handleOpenResource(item.output)}
          style={({pressed}) => [
            styles.componentRow,
            pressed && {backgroundColor: palette.bgPressed},
          ]}>
          <ResourceIcon resourceType={item.output} size={30} />
          <View style={styles.componentTextCol}>
            <View style={styles.usedInTitleLine}>
              <Text style={[styles.componentName, {color: palette.textPrimary}]} numberOfLines={1}>
                {outInfo.shortName}
              </Text>
              {showOutCode ? (
                <Text style={[styles.componentCode, {color: palette.textMuted}]} numberOfLines={1}>
                  {item.output}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.usedInSub, {color: palette.textSecondary}]} numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
          <View style={[styles.tagPill, {backgroundColor: tagBg}]}>
            <Text style={[styles.tagPillText, {color: tagColor}]}>{tagLabel}</Text>
          </View>
          <AppIcon
            sf="chevron.right"
            size={12}
            weight="semibold"
            color={palette.textMuted}
            fallback={<ChevronRight size={15} color={palette.textMuted} />}
          />
        </Pressable>
        {!isLast ? (
          <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} />
        ) : null}
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      {/* Top Navigation Bar */}
      <View style={styles.navBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('screens.resourceDetail.back')}
          onPress={handleBack}
          style={({pressed}) => [styles.navBackBtn, {opacity: pressed ? 0.6 : 1}]}>
          <AppIcon
            sf="chevron.left"
            size={18}
            weight="semibold"
            color={palette.accent}
            fallback={<ChevronLeft size={22} color={palette.accent} />}
          />
          <Text style={[styles.navBackText, {color: palette.accent}]}>
            {t('screens.resourceDetail.back')}
          </Text>
        </Pressable>

        <Text style={[styles.navTitle, {color: palette.textPrimary}]} numberOfLines={1}>
          {info.shortName || code}
        </Text>

        <View style={styles.navRightWrap}>
          {mode !== 'unauthenticated' && !seasonBlockedAccountItem ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.resourceDetail.refreshA11y')}
              disabled={marketLoading || refreshing}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                void loadMarketSnapshot({forceStats: true});
              }}
              style={({pressed}) => [
                styles.navRightBtn,
                {backgroundColor: palette.bgMuted, opacity: pressed ? 0.65 : 1},
              ]}>
              {marketLoading ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : (
                <AppIcon
                  sf="arrow.clockwise"
                  size={15}
                  weight="semibold"
                  color={palette.accent}
                  fallback={<RefreshCw size={15} color={palette.accent} />}
                />
              )}
            </Pressable>
          ) : (
            <View style={styles.navRightSpacer} />
          )}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          mode !== 'unauthenticated' && !seasonBlockedAccountItem ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadMarketSnapshot({forceStats: true, isPullToRefresh: true})}
              tintColor={palette.accent}
            />
          ) : undefined
        }>
        {/* 1. Hero Identity Card */}
        <GroupedSection>
          <View style={styles.heroBody}>
            <ResourceIcon resourceType={code} size={52} />
            <View style={styles.heroInfo}>
              <Text style={[styles.heroName, {color: palette.textPrimary}]} numberOfLines={2}>
                {info.name}
              </Text>
              <View style={styles.heroBadgeRow}>
                <View style={[styles.pill, {backgroundColor: badge.softBg}]}>
                  <Text style={[styles.pillMonoText, {color: badge.tint}]}>{info.code}</Text>
                </View>
                <View style={[styles.pill, {backgroundColor: subtlePillBg}]}>
                  <Text style={[styles.pillText, {color: palette.textSecondary}]}>
                    {classificationLabel}
                  </Text>
                </View>
                {!info.isAccountItem && mode !== 'unauthenticated' ? (
                  <View style={[styles.pill, {backgroundColor: palette.accentSoft}]}>
                    <Text style={[styles.pillText, {color: palette.accent}]}>
                      {shardBadgeText}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          </View>

          {heldAmount !== null ? (
            <>
              <View style={[styles.fullDivider, {backgroundColor: palette.separator}]} />
              <View style={styles.holdingStrip}>
                <Text style={[styles.holdingLabel, {color: palette.textSecondary}]}>
                  {t('screens.resourceDetail.inStoreLabel')}
                </Text>
                <Text style={[styles.holdingValue, {color: palette.textPrimary}]}>
                  {formatNumber(heldAmount, 'full', locale)}
                </Text>
              </View>
            </>
          ) : null}
        </GroupedSection>

        {/* 2. Creep Boost Effect Card (30 Boost compounds only) */}
        {boostDetail ? (
          <GroupedSection
            title={t('screens.resourceDetail.boostSectionTitle')}
            rightTitle={t('screens.resourceDetail.boostTierBadge', {tier: boostDetail.tier})}>
            <View style={styles.kvRow}>
              <Text style={[styles.kvLabel, {color: palette.textSecondary}]}>
                {t('screens.resourceDetail.boostPartLabel')}
              </Text>
              <View style={styles.boostPartValue}>
                <View style={[styles.partDot, {backgroundColor: boostDetail.partColor}]} />
                <Text style={[styles.kvMonoValue, {color: palette.textPrimary}]}>
                  {boostDetail.partLabel}
                </Text>
              </View>
            </View>
            <View style={[styles.kvDivider, {backgroundColor: palette.separator}]} />
            <View style={styles.kvRow}>
              <Text style={[styles.kvLabel, {color: palette.textSecondary}]}>
                {t('screens.resourceDetail.boostEffectLabel')}
              </Text>
              <View style={styles.boostEffectValue}>
                <Text style={[styles.boostEffectText, {color: badge.tint}]}>
                  {boostDetail.effectText}
                </Text>
                <View style={[styles.pill, {backgroundColor: badge.softBg}]}>
                  <Text style={[styles.pillMonoText, {color: badge.tint}]}>
                    {boostDetail.multiplier}×
                  </Text>
                </View>
              </View>
            </View>
            <View style={[styles.kvDivider, {backgroundColor: palette.separator}]} />
            <View style={styles.kvRow}>
              <Text style={[styles.kvLabel, {color: palette.textSecondary}]}>
                {t('screens.resourceDetail.boostCostLabel')}
              </Text>
              <View style={styles.boostCostWrap}>
                <Zap size={13} color={palette.warning} />
                <Text style={[styles.kvMonoValue, {color: palette.textPrimary}]}>
                  {t('screens.resourceDetail.boostCostSummary', {
                    mineral: boostDetail.mineralCost,
                    energy: boostDetail.energyCost,
                  })}
                </Text>
              </View>
            </View>
          </GroupedSection>
        ) : null}

        {/* 3A. Synthesis / Production Recipe or Source */}
        {recipe.kind === 'lab' ? (
          <GroupedSection
            title={t('screens.resourceDetail.recipeSectionLab')}
            rightTitle={t('screens.resourceDetail.labReactionMeta', {
              cooldown: formatNumber(recipe.cooldown, 'full', locale),
              amount: recipe.batchAmount,
            })}>
            <View style={styles.labBlock}>
              <View style={styles.labTilesRow}>
                {recipe.inputs.map((inputCode, idx) => {
                  const inputInfo = getMarketResourceInfo(inputCode, locale);
                  const showInputCode =
                    inputInfo.shortName.toLowerCase() !== inputCode.toLowerCase();
                  return (
                    <React.Fragment key={`${inputCode}:${idx}`}>
                      {idx > 0 ? (
                        <Text style={[styles.labPlus, {color: palette.textMuted}]}>+</Text>
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('screens.resourceDetail.ingredientA11y', {
                          name: inputInfo.name,
                        })}
                        onPress={() => handleOpenResource(inputCode)}
                        style={({pressed}) => [
                          styles.labTile,
                          {
                            backgroundColor: pressed ? palette.bgPressed : subtleTileBg,
                          },
                        ]}>
                        <ResourceIcon resourceType={inputCode} size={28} />
                        <View style={styles.labTileTextCol}>
                          <Text
                            style={[styles.labTileName, {color: palette.textPrimary}]}
                            numberOfLines={1}>
                            {inputInfo.shortName}
                          </Text>
                          {showInputCode ? (
                            <Text
                              style={[styles.labTileCode, {color: palette.textMuted}]}
                              numberOfLines={1}>
                              {inputCode}
                            </Text>
                          ) : null}
                        </View>
                        <AppIcon
                          sf="chevron.right"
                          size={11}
                          weight="semibold"
                          color={palette.textMuted}
                          fallback={<ChevronRight size={14} color={palette.textMuted} />}
                        />
                      </Pressable>
                    </React.Fragment>
                  );
                })}
              </View>

              <Text style={[styles.labCaption, {color: palette.textMuted}]}>
                {t('screens.resourceDetail.labFormulaCaption', {
                  batch: recipe.batchAmount,
                })}
              </Text>
            </View>

            {recipe.decompressRecipe ? (
              <>
                <View style={[styles.fullDivider, {backgroundColor: palette.separator}]} />
                <View style={styles.subHeaderStrip}>
                  <Text style={[styles.subHeaderTitle, {color: palette.textSecondary}]}>
                    {t('screens.resourceDetail.decompressionTitle')}
                  </Text>
                  <Text style={[styles.subHeaderMeta, {color: palette.textMuted}]}>
                    {t('screens.resourceDetail.decompressionMeta', {
                      cooldown: formatNumber(recipe.decompressRecipe.cooldown, 'full', locale),
                      amount: formatNumber(recipe.decompressRecipe.amount, 'full', locale),
                    })}
                  </Text>
                </View>
                {renderFactoryComponents(recipe.decompressRecipe)}
              </>
            ) : null}
          </GroupedSection>
        ) : recipe.kind === 'factory' ? (
          <GroupedSection
            title={t('screens.resourceDetail.recipeSectionFactory')}
            rightTitle={t('screens.resourceDetail.factoryRecipeMeta', {
              level: recipe.level ?? 0,
              cooldown: formatNumber(recipe.cooldown, 'full', locale),
              amount: formatNumber(recipe.amount, 'full', locale),
            })}>
            {renderFactoryComponents(recipe)}
          </GroupedSection>
        ) : recipe.kind === 'source' ? (
          <GroupedSection title={t('screens.resourceDetail.recipeSectionSource')}>
            <View style={styles.sourceDescWrap}>
              <Text style={[styles.sourceDescText, {color: palette.textSecondary}]}>
                {resolveSourceDescription(code, recipe.sourceType, t)}
              </Text>
            </View>

            {recipe.decompressRecipe ? (
              <>
                <View style={[styles.fullDivider, {backgroundColor: palette.separator}]} />
                <View style={styles.subHeaderStrip}>
                  <Text style={[styles.subHeaderTitle, {color: palette.textSecondary}]}>
                    {t('screens.resourceDetail.decompressionTitle')}
                  </Text>
                  <Text style={[styles.subHeaderMeta, {color: palette.textMuted}]}>
                    {t('screens.resourceDetail.decompressionMeta', {
                      cooldown: formatNumber(recipe.decompressRecipe.cooldown, 'full', locale),
                      amount: formatNumber(recipe.decompressRecipe.amount, 'full', locale),
                    })}
                  </Text>
                </View>
                {renderFactoryComponents(recipe.decompressRecipe)}
              </>
            ) : null}
          </GroupedSection>
        ) : (
          <GroupedSection title={t('screens.resourceDetail.recipeSectionUnknown')}>
            <View style={styles.sourceDescWrap}>
              <Text style={[styles.sourceDescText, {color: palette.textSecondary}]}>
                {t('screens.resourceDetail.unknownResourceDesc')}
              </Text>
            </View>
          </GroupedSection>
        )}

        {/* 3B. Downstream Used In */}
        {usedIn.length > 0 ? (
          <GroupedSection
            title={t('screens.resourceDetail.usedInSectionTitle')}
            rightTitle={t('screens.resourceDetail.usedInCount', {count: usedIn.length})}>
            {visibleUsedIn.map((item, idx) =>
              renderUsedInRow(
                item,
                idx,
                usedIn.length > INITIAL_USED_IN_LIMIT ? visibleUsedIn.length + 1 : visibleUsedIn.length,
              ),
            )}
            {usedIn.length > INITIAL_USED_IN_LIMIT ? (
              <>
                <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setShowAllUsedIn(prev => !prev);
                  }}
                  style={({pressed}) => [
                    styles.expandBtn,
                    pressed && {backgroundColor: palette.bgPressed},
                  ]}>
                  <Text style={[styles.expandBtnText, {color: palette.accent}]}>
                    {showAllUsedIn
                      ? t('screens.resourceDetail.showLessUsedIn')
                      : t('screens.resourceDetail.showAllUsedIn', {count: usedIn.length})}
                  </Text>
                </Pressable>
              </>
            ) : null}
          </GroupedSection>
        ) : null}

        {/* 4. Market Snapshot Card */}
        <GroupedSection
          title={t('screens.resourceDetail.marketSectionTitle')}
          rightTitle={shardBadgeText}>
          {mode === 'unauthenticated' ? (
            <View style={styles.sourceDescWrap}>
              <Text style={[styles.sourceDescText, {color: palette.textSecondary}]}>
                {t('screens.resourceDetail.marketUnauthDesc')}
              </Text>
            </View>
          ) : seasonBlockedAccountItem ? (
            <View style={styles.sourceDescWrap}>
              <Text style={[styles.sourceDescText, {color: palette.textSecondary}]}>
                {t('screens.resourceDetail.marketSeasonAccountDesc')}
              </Text>
            </View>
          ) : (
            <>
              {marketError ? (
                <View style={[styles.marketErrorRow, {backgroundColor: palette.dangerSoft}]}>
                  <Text style={[styles.marketErrorText, {color: palette.danger}]}>
                    {marketError}
                  </Text>
                </View>
              ) : null}

              <View style={styles.kpiStrip}>
                <View style={styles.kpiCell}>
                  <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>
                    {t('screens.resourceDetail.bestAskLabel')}
                  </Text>
                  <Text
                    style={[
                      styles.kpiValue,
                      {color: orderBook?.bestSell !== null && orderBook?.bestSell !== undefined ? palette.danger : palette.textPrimary},
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.72}>
                    {formatCompactOrExactCreditPrice(
                      orderBook?.bestSell,
                      locale,
                      compactNumberStylePreference,
                    )}
                  </Text>
                  <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
                    {orderBook
                      ? t('screens.resourceDetail.sellOrdersCount', {
                          count: orderBook.sellOrders.length,
                        })
                      : marketLoading
                        ? '…'
                        : t('screens.resourceDetail.noOrderBookData')}
                  </Text>
                </View>

                <View style={[styles.kpiDivider, {backgroundColor: palette.separator}]} />

                <View style={styles.kpiCell}>
                  <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>
                    {t('screens.resourceDetail.bestBidLabel')}
                  </Text>
                  <Text
                    style={[
                      styles.kpiValue,
                      {color: orderBook?.bestBuy !== null && orderBook?.bestBuy !== undefined ? palette.success : palette.textPrimary},
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.72}>
                    {formatCompactOrExactCreditPrice(
                      orderBook?.bestBuy,
                      locale,
                      compactNumberStylePreference,
                    )}
                  </Text>
                  <Text style={[styles.kpiSub, {color: palette.textMuted}]} numberOfLines={1}>
                    {orderBook
                      ? t('screens.resourceDetail.buyOrdersCount', {
                          count: orderBook.buyOrders.length,
                        })
                      : marketLoading
                        ? '…'
                        : t('screens.resourceDetail.noOrderBookData')}
                  </Text>
                </View>

                <View style={[styles.kpiDivider, {backgroundColor: palette.separator}]} />

                <View style={styles.kpiCell}>
                  <Text style={[styles.kpiLabel, {color: palette.textMuted}]}>
                    {t('screens.resourceDetail.avgPriceLabel')}
                  </Text>
                  <Text
                    style={[styles.kpiValue, {color: palette.textPrimary}]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.72}>
                    {formatCompactOrExactCreditPrice(
                      avgPrice,
                      locale,
                      compactNumberStylePreference,
                    )}
                  </Text>
                  <Text
                    style={[
                      styles.kpiSub,
                      {
                        color:
                          periodDelta !== null && periodDelta > 0
                            ? palette.success
                            : periodDelta !== null && periodDelta < 0
                              ? palette.danger
                              : palette.textMuted,
                      },
                    ]}
                    numberOfLines={1}>
                    {volume14d !== null
                      ? t('screens.resourceDetail.volume14dSub', {
                          volume: formatNumber(
                            volume14d,
                            'compact',
                            locale,
                            compactNumberStylePreference,
                          ),
                        })
                      : '—'}
                  </Text>
                </View>
              </View>

              <View style={[styles.fullDivider, {backgroundColor: palette.separator}]} />

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.resourceDetail.viewInMarketA11y', {
                  name: info.name,
                })}
                onPress={handleViewInMarket}
                style={({pressed}) => [
                  styles.marketCtaRow,
                  pressed && {backgroundColor: palette.bgPressed},
                ]}>
                <View style={styles.marketCtaLeft}>
                  <AppIcon
                    sf="chart.line.uptrend.xyaxis"
                    size={16}
                    weight="semibold"
                    color={palette.accent}
                    fallback={<TrendingUp size={17} color={palette.accent} />}
                  />
                  <Text style={[styles.marketCtaText, {color: palette.accent}]}>
                    {t('screens.resourceDetail.viewInMarketBtn')}
                  </Text>
                </View>
                <AppIcon
                  sf="chevron.right"
                  size={13}
                  weight="semibold"
                  color={palette.accent}
                  fallback={<ChevronRight size={16} color={palette.accent} />}
                />
              </Pressable>
            </>
          )}
        </GroupedSection>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.xs,
    paddingBottom: SPACING.sm,
    gap: SPACING.sm,
  },
  navBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minWidth: 72,
    paddingVertical: 4,
  },
  navBackText: {
    ...TYPOGRAPHY.headline,
  },
  navTitle: {
    flex: 1,
    textAlign: 'center',
    ...TYPOGRAPHY.headline,
  },
  navRightWrap: {
    minWidth: 72,
    alignItems: 'flex-end',
  },
  navRightBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navRightSpacer: {
    width: 32,
    height: 32,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    paddingBottom: SPACING.xxl + 16,
    gap: SPACING.lg,
  },
  heroBody: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md + 2,
    gap: 14,
  },
  heroInfo: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  heroName: {
    fontSize: 19,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  heroBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  pillMonoText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  pillText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  fullDivider: {
    height: StyleSheet.hairlineWidth,
  },
  holdingStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 11,
    gap: SPACING.md,
  },
  holdingLabel: {
    ...TYPOGRAPHY.subhead,
    fontWeight: '500',
  },
  holdingValue: {
    fontSize: 15.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    gap: SPACING.md,
  },
  kvDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.lg,
  },
  kvLabel: {
    ...TYPOGRAPHY.subhead,
  },
  kvMonoValue: {
    fontSize: 14,
    fontWeight: '600',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  boostPartValue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  partDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  boostEffectValue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  boostEffectText: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  boostCostWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  labBlock: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    gap: 8,
  },
  labTilesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  labPlus: {
    fontSize: 16,
    fontWeight: '700',
    paddingHorizontal: 2,
  },
  labTile: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  labTileTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  labTileName: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  labTileCode: {
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  labCaption: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 2,
  },
  subHeaderStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: 11,
    paddingBottom: 4,
    gap: SPACING.sm,
  },
  subHeaderTitle: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  subHeaderMeta: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  componentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 11,
    gap: 10,
  },
  componentTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  usedInTitleLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  componentName: {
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  componentCode: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    flexShrink: 0,
  },
  usedInSub: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  componentAmount: {
    fontSize: 14,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  tagPill: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: RADIUS.pill,
  },
  tagPillText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  rowSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 56,
  },
  expandBtn: {
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  expandBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  sourceDescWrap: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md + 2,
  },
  sourceDescText: {
    ...TYPOGRAPHY.subhead,
    lineHeight: 21,
  },
  marketErrorRow: {
    marginHorizontal: SPACING.md,
    marginTop: SPACING.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
  },
  marketErrorText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  kpiStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 6,
  },
  kpiCell: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 4,
  },
  kpiDivider: {
    width: StyleSheet.hairlineWidth,
    height: 36,
  },
  kpiLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  kpiValue: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  kpiSub: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  marketCtaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 13,
    gap: SPACING.sm,
  },
  marketCtaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  marketCtaText: {
    ...TYPOGRAPHY.headline,
  },
});
