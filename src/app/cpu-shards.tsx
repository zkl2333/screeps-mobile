import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {
  AlertCircle,
  ChevronLeft,
  Clock,
  Cpu,
  Equal,
  RefreshCw,
  RotateCcw,
  Users,
} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  createDemoShardsInfo,
  diffShardCpuAllocation,
  distributeCpuEvenly,
  formatCpuCooldown,
  formatShardTickDuration,
  normalizeShardCpuAllocation,
  validateShardCpuDraft,
  type ShardCpuAllocationSnapshot,
} from '@core/cpu-shards';
import {formatNumber} from '@core/format';
import {ScreepsApiClient} from '@core/screeps-api';
import {AppIcon} from '@/components/AppIcon';
import {GroupedSection} from '@/components/GroupedSection';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const SHARD_SEGMENT_COLORS = [
  '#0A84FF',
  '#30D158',
  '#FF9F0A',
  '#BF5AF2',
  '#64D2FF',
  '#FF375F',
] as const;

export default function CpuShardsScreen() {
  const {palette} = useTheme();
  const {t, locale} = useAppTranslation();
  const router = useRouter();

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const defaultShard = useAuthStore(s => s.defaultShard);
  const userId = useAuthStore(s => s.userId);
  const activeProfileId = useAuthStore(s => s.activeProfileId);

  const overview = useOverviewStore(s => s.overview);
  const refreshOverview = useOverviewStore(s => s.refreshOverview);
  const applyLocalCpuShards = useOverviewStore(s => s.applyLocalCpuShards);

  const [allocation, setAllocation] = useState<ShardCpuAllocationSnapshot | null>(null);
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reqSeqRef = useRef(0);

  const loadAllocation = useCallback(
    async (options: {isPullToRefresh?: boolean} = {}) => {
      const {isPullToRefresh = false} = options;
      if (mode === 'unauthenticated') return;

      if (mode === 'demo') {
        const account = useOverviewStore.getState().overview?.account;
        const snap = normalizeShardCpuAllocation(
          {
            cpu: account?.cpu ?? 180,
            cpuShard: account?.cpuShard ?? {shard0: 90, shard1: 60, shard2: 30, shard3: 0},
            cpuShardUpdatedTime: account?.cpuShardUpdatedTime,
          },
          createDemoShardsInfo(),
        );
        setAllocation(snap);
        setDraft({...snap.currentMap});
        setLoading(false);
        setRefreshing(false);
        setError(null);
        return;
      }

      const seq = ++reqSeqRef.current;
      setLoading(!allocation && !isPullToRefresh);
      setRefreshing(isPullToRefresh);
      setError(null);

      try {
        const api = new ScreepsApiClient({
          serverUrl,
          token: token ?? undefined,
        });
        const [me, shardsInfo] = await Promise.all([
          api.getMe(),
          api.getShardsInfo().catch(() => null),
        ]);
        if (seq !== reqSeqRef.current) return;
        const snap = normalizeShardCpuAllocation(me, shardsInfo);
        setAllocation(snap);
        setDraft({...snap.currentMap});
        setLoading(false);
        setRefreshing(false);
        setError(null);
      } catch (err: any) {
        if (seq !== reqSeqRef.current) return;
        const fallbackAccount = useOverviewStore.getState().overview?.account;
        if (fallbackAccount && !allocation) {
          const fallbackSnap = normalizeShardCpuAllocation(
            fallbackAccount,
            {shards: useOverviewStore.getState().overview?.shardInfos ?? []},
          );
          setAllocation(fallbackSnap);
          setDraft({...fallbackSnap.currentMap});
        }
        setLoading(false);
        setRefreshing(false);
        setError(err?.message ? String(err.message) : t('screens.cpuShards.loadFailed'));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, serverUrl, token],
  );

  useEffect(() => {
    void loadAllocation();
  }, [loadAllocation]);

  // Keep demo view synced if overview store resets/updates
  useEffect(() => {
    if (mode === 'demo' && overview?.account) {
      const snap = normalizeShardCpuAllocation(
        {
          cpu: overview.account.cpu,
          cpuShard: overview.account.cpuShard,
          cpuShardUpdatedTime: overview.account.cpuShardUpdatedTime,
        },
        createDemoShardsInfo(),
      );
      setAllocation(snap);
      setDraft({...snap.currentMap});
    }
  }, [mode, overview?.account]);

  const shardNames = useMemo(
    () => (allocation ? allocation.entries.map(e => e.shard) : []),
    [allocation],
  );

  const validation = useMemo(() => {
    if (!allocation) {
      return {
        ok: false,
        reason: undefined,
        allocated: 0,
        remaining: 0,
        overBy: 0,
        hasChanges: false,
      };
    }
    return validateShardCpuDraft(draft, allocation.totalCpu, shardNames, allocation.currentMap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allocation, draft, locale, shardNames]);

  const diffs = useMemo(() => {
    if (!allocation) return [];
    return diffShardCpuAllocation(allocation.currentMap, draft);
  }, [allocation, draft]);

  const isLockedByCooldown = (allocation?.cooldownRemainingMs ?? 0) > 0;
  const isEditable = Boolean(allocation?.isMultiShard) && !isLockedByCooldown && !saving;

  const handleStep = (shard: string, delta: number) => {
    if (!allocation || !isEditable) return;
    void Haptics.selectionAsync();
    setDraft(prev => {
      const currentVal = prev[shard] ?? 0;
      const nextVal = Math.max(0, Math.min(allocation.totalCpu, currentVal + delta));
      if (nextVal === currentVal) return prev;
      return {...prev, [shard]: nextVal};
    });
  };

  const handleResetDraft = () => {
    if (!allocation) return;
    void Haptics.selectionAsync();
    setDraft({...allocation.currentMap});
  };

  const handleDistributeEvenly = () => {
    if (!allocation || !isEditable) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDraft(distributeCpuEvenly(allocation.totalCpu, shardNames));
  };

  const handleSave = () => {
    if (!allocation || !validation.ok || isLockedByCooldown || !allocation.isMultiShard) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    const diffLines = diffs
      .map(item => {
        const sign = item.delta > 0 ? `+${item.delta}` : `${item.delta}`;
        return `• ${item.shard}: ${item.before} → ${item.after} (${sign})`;
      })
      .join('\n');

    const unallocatedLine =
      validation.remaining > 0
        ? t('screens.cpuShards.unallocatedLine', {count: validation.remaining})
        : '';

    Alert.alert(
      t('screens.cpuShards.confirmTitle'),
      `${t('screens.cpuShards.confirmBody', {diffLines, unallocatedLine})}${mode === 'demo' ? t('screens.cpuShards.confirmDemoNote') : ''}`,
      [
        {text: t('common.actions.cancel'), style: 'cancel'},
        {
          text: t('screens.cpuShards.confirmSaveAction'),
          onPress: () => {
            void executeSave();
          },
        },
      ],
    );
  };

  const executeSave = async () => {
    if (!allocation) return;
    const payload: Record<string, number> = {};
    for (const shard of shardNames) {
      payload[shard] = draft[shard] ?? 0;
    }

    if (mode === 'demo') {
      const now = Date.now();
      applyLocalCpuShards(payload, now);
      const nextSnap = normalizeShardCpuAllocation(
        {
          cpu: allocation.totalCpu,
          cpuShard: payload,
          cpuShardUpdatedTime: now,
        },
        createDemoShardsInfo(),
        now,
      );
      setAllocation(nextSnap);
      setDraft({...nextSnap.currentMap});
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const api = new ScreepsApiClient({
        serverUrl,
        token: token ?? undefined,
      });
      await api.setCpuShards(payload);
      applyLocalCpuShards(payload, Date.now(), activeProfileId);
      setSaving(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await Promise.all([
        loadAllocation({isPullToRefresh: false}),
        refreshOverview(
          {
            serverUrl,
            token: token ?? '',
            defaultShard,
            profileId: activeProfileId,
            userId,
            mode: 'live',
          },
          {force: true},
        ),
      ]);
    } catch (err: any) {
      const msg = err?.message ? String(err.message) : t('screens.cpuShards.saveFailedFallback');
      setSaving(false);
      setError(msg);
      Alert.alert(t('screens.cpuShards.saveFailed'), msg);
    }
  };

  const totalCpu = allocation?.totalCpu ?? 0;
  const barDenominator = Math.max(totalCpu, validation.allocated, 1);

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View style={styles.navBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('screens.cpuShards.back')}
          onPress={() => router.back()}
          style={({pressed}) => [styles.navBackBtn, {opacity: pressed ? 0.6 : 1}]}>
          <AppIcon
            sf="chevron.left"
            size={18}
            weight="semibold"
            color={palette.accent}
            fallback={<ChevronLeft size={22} color={palette.accent} />}
          />
          <Text style={[styles.navBackText, {color: palette.accent}]}>
            {t('screens.cpuShards.back')}
          </Text>
        </Pressable>

        <Text style={[styles.navTitle, {color: palette.textPrimary}]}>
          {t('screens.cpuShards.title')}
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('screens.cpuShards.refreshA11y')}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            void loadAllocation({isPullToRefresh: false});
          }}
          style={({pressed}) => [
            styles.navIconBtn,
            {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
          ]}>
          {loading || refreshing ? (
            <ActivityIndicator size="small" color={palette.accent} />
          ) : (
            <AppIcon
              sf="arrow.clockwise"
              size={16}
              weight="semibold"
              color={palette.accent}
              fallback={<RefreshCw size={16} color={palette.accent} />}
            />
          )}
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadAllocation({isPullToRefresh: true})}
            tintColor={palette.accent}
          />
        }>
        {mode === 'demo' ? (
          <View style={[styles.infoBanner, {backgroundColor: palette.accentSoft}]}>
            <Text style={[styles.infoBannerText, {color: palette.accent}]}>
              {t('screens.cpuShards.demoBanner')}
            </Text>
          </View>
        ) : null}

        {error ? (
          <View style={[styles.infoBanner, {backgroundColor: palette.dangerSoft}]}>
            <Text style={[styles.infoBannerText, {color: palette.danger}]}>{error}</Text>
          </View>
        ) : null}

        {loading && !allocation ? (
          <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
            <ActivityIndicator size="small" color={palette.accent} />
            <Text style={[styles.emptyText, {color: palette.textSecondary}]}>
              {t('screens.cpuShards.loading')}
            </Text>
          </View>
        ) : allocation ? (
          <>
            {/* Total CPU Hero Card */}
            <View style={[styles.summaryCard, {backgroundColor: palette.bgCard}]}>
              <View style={styles.summaryTopRow}>
                <View style={styles.summaryTitleCol}>
                  <Text style={[styles.summaryEyebrow, {color: palette.textSecondary}]}>
                    {t('screens.cpuShards.totalQuotaEyebrow')}
                  </Text>
                  <View style={styles.summaryNumberLine}>
                    <Text
                      style={[
                        styles.summaryBigNum,
                        {color: validation.overBy > 0 ? palette.danger : palette.textPrimary},
                      ]}>
                      {validation.allocated}
                    </Text>
                    <Text style={[styles.summaryDenom, {color: palette.textMuted}]}>
                      {' '}
                      / {totalCpu} CPU
                    </Text>
                  </View>
                </View>

                <View style={[styles.cpuIconBadge, {backgroundColor: palette.accentSoft}]}>
                  <AppIcon
                    sf="cpu"
                    size={18}
                    color={palette.accent}
                    fallback={<Cpu size={18} color={palette.accent} />}
                  />
                </View>
              </View>

              {/* Stacked Distribution Bar */}
              <View style={[styles.stackedTrack, {backgroundColor: palette.progressTrack}]}>
                {allocation.entries.map((entry, idx) => {
                  const val = draft[entry.shard] ?? 0;
                  if (val <= 0) return null;
                  const pct = (val / barDenominator) * 100;
                  const color = SHARD_SEGMENT_COLORS[idx % SHARD_SEGMENT_COLORS.length];
                  return (
                    <View
                      key={entry.shard}
                      style={[
                        styles.stackedSegment,
                        {
                          width: `${pct}%`,
                          backgroundColor: validation.overBy > 0 ? palette.danger : color,
                        },
                      ]}
                    />
                  );
                })}
              </View>

              {/* Legend */}
              <View style={styles.legendRow}>
                {allocation.entries.map((entry, idx) => {
                  const color = SHARD_SEGMENT_COLORS[idx % SHARD_SEGMENT_COLORS.length];
                  const val = draft[entry.shard] ?? 0;
                  return (
                    <View key={entry.shard} style={styles.legendItem}>
                      <View style={[styles.legendDot, {backgroundColor: color}]} />
                      <Text style={[styles.legendLabel, {color: palette.textSecondary}]}>
                        {entry.shard}
                      </Text>
                      <Text style={[styles.legendVal, {color: palette.textPrimary}]}>{val}</Text>
                    </View>
                  );
                })}
              </View>

              {/* Allocation status hint */}
              <View style={[styles.summaryDivider, {backgroundColor: palette.separator}]} />

              {validation.overBy > 0 ? (
                <View style={styles.statusHintRow}>
                  <AlertCircle size={14} color={palette.danger} />
                  <Text style={[styles.statusHintText, {color: palette.danger}]}>
                    {t('screens.cpuShards.overQuotaHint', {count: validation.overBy})}
                  </Text>
                </View>
              ) : validation.remaining > 0 ? (
                <View style={styles.statusHintRow}>
                  <Text style={[styles.statusHintText, {color: palette.warning}]}>
                    {t('screens.cpuShards.remainingHint', {count: validation.remaining})}
                  </Text>
                </View>
              ) : (
                <View style={styles.statusHintRow}>
                  <Text style={[styles.statusHintText, {color: palette.success}]}>
                    {t('screens.cpuShards.fullyAllocatedHint', {total: totalCpu})}
                  </Text>
                </View>
              )}

              {/* Cooldown Banner */}
              <View
                style={[
                  styles.cooldownPill,
                  {
                    backgroundColor: isLockedByCooldown ? palette.warningSoft : palette.bgMuted,
                  },
                ]}>
                <Clock
                  size={14}
                  color={isLockedByCooldown ? palette.warning : palette.textSecondary}
                />
                <Text
                  style={[
                    styles.cooldownText,
                    {color: isLockedByCooldown ? palette.warning : palette.textSecondary},
                  ]}>
                  {isLockedByCooldown
                    ? t('screens.cpuShards.cooldownActive', {
                        remaining: formatCpuCooldown(allocation.cooldownRemainingMs),
                      })
                    : t('screens.cpuShards.cooldownNotice')}
                </Text>
              </View>
            </View>

            {/* Single-shard server read-only notice */}
            {!allocation.isMultiShard ? (
              <View style={[styles.infoBanner, {backgroundColor: palette.bgCard}]}>
                <Text style={[styles.infoBannerText, {color: palette.textSecondary}]}>
                  {t('screens.cpuShards.singleShardNotice')}
                </Text>
              </View>
            ) : null}

            {/* Per-shard Steppers */}
            <GroupedSection
              title={t('screens.cpuShards.sectionTitle')}
              rightTitle={t('screens.cpuShards.shardsCount', {count: allocation.entries.length})}
              footer={t('screens.cpuShards.sectionFooter')}>
              {allocation.entries.map((entry, idx) => {
                const color = SHARD_SEGMENT_COLORS[idx % SHARD_SEGMENT_COLORS.length];
                const draftVal = draft[entry.shard] ?? 0;
                const delta = draftVal - entry.currentLimit;
                const isLast = idx === allocation.entries.length - 1;

                return (
                  <View key={entry.shard}>
                    <View style={styles.shardRow}>
                      <View style={styles.shardHeaderLine}>
                        <View style={styles.shardNameGroup}>
                          <View style={[styles.shardDot, {backgroundColor: color}]} />
                          <Text style={[styles.shardName, {color: palette.textPrimary}]}>
                            {entry.shard}
                          </Text>
                          {delta !== 0 ? (
                            <View
                              style={[
                                styles.deltaBadge,
                                {
                                  backgroundColor:
                                    delta > 0 ? palette.successSoft : palette.dangerSoft,
                                },
                              ]}>
                              <Text
                                style={[
                                  styles.deltaBadgeText,
                                  {color: delta > 0 ? palette.success : palette.danger},
                                ]}>
                                {delta > 0 ? `+${delta}` : `${delta}`}
                              </Text>
                            </View>
                          ) : null}
                        </View>

                        <View style={styles.shardMetaRight}>
                          <Text style={[styles.shardMetaText, {color: palette.textMuted}]}>
                            {formatShardTickDuration(entry.tickMs)}
                          </Text>
                          {entry.users !== null ? (
                            <View style={styles.usersInline}>
                              <Users size={11} color={palette.textMuted} />
                              <Text style={[styles.shardMetaText, {color: palette.textMuted}]}>
                                {formatNumber(entry.users, 'full', locale)}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      </View>

                      <View style={styles.stepperRow}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('screens.cpuShards.decrease10A11y', {
                            shard: entry.shard,
                          })}
                          disabled={!isEditable || draftVal <= 0}
                          onPress={() => handleStep(entry.shard, -10)}
                          style={({pressed}) => [
                            styles.stepBtn,
                            {
                              backgroundColor: palette.bgMuted,
                              opacity: !isEditable || draftVal <= 0 ? 0.38 : pressed ? 0.7 : 1,
                            },
                          ]}>
                          <Text style={[styles.stepBtnText, {color: palette.textPrimary}]}>-10</Text>
                        </Pressable>

                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('screens.cpuShards.decrease1A11y', {
                            shard: entry.shard,
                          })}
                          disabled={!isEditable || draftVal <= 0}
                          onPress={() => handleStep(entry.shard, -1)}
                          style={({pressed}) => [
                            styles.stepBtn,
                            {
                              backgroundColor: palette.bgMuted,
                              opacity: !isEditable || draftVal <= 0 ? 0.38 : pressed ? 0.7 : 1,
                            },
                          ]}>
                          <Text style={[styles.stepBtnText, {color: palette.textPrimary}]}>-1</Text>
                        </Pressable>

                        <View style={[styles.valueBox, {backgroundColor: palette.bgInput}]}>
                          <Text style={[styles.valueBoxText, {color: palette.textPrimary}]}>
                            {draftVal}
                          </Text>
                          <Text style={[styles.valueBoxSub, {color: palette.textMuted}]}>
                            {t('screens.cpuShards.originalValue', {value: entry.currentLimit})}
                          </Text>
                        </View>

                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('screens.cpuShards.increase1A11y', {
                            shard: entry.shard,
                          })}
                          disabled={!isEditable || draftVal >= totalCpu}
                          onPress={() => handleStep(entry.shard, 1)}
                          style={({pressed}) => [
                            styles.stepBtn,
                            {
                              backgroundColor: palette.bgMuted,
                              opacity: !isEditable || draftVal >= totalCpu ? 0.38 : pressed ? 0.7 : 1,
                            },
                          ]}>
                          <Text style={[styles.stepBtnText, {color: palette.textPrimary}]}>+1</Text>
                        </Pressable>

                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('screens.cpuShards.increase10A11y', {
                            shard: entry.shard,
                          })}
                          disabled={!isEditable || draftVal >= totalCpu}
                          onPress={() => handleStep(entry.shard, 10)}
                          style={({pressed}) => [
                            styles.stepBtn,
                            {
                              backgroundColor: palette.bgMuted,
                              opacity: !isEditable || draftVal >= totalCpu ? 0.38 : pressed ? 0.7 : 1,
                            },
                          ]}>
                          <Text style={[styles.stepBtnText, {color: palette.textPrimary}]}>+10</Text>
                        </Pressable>
                      </View>
                    </View>
                    {!isLast ? (
                      <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} />
                    ) : null}
                  </View>
                );
              })}
            </GroupedSection>

            {/* Quick Action Bar */}
            <View style={styles.actionsBlock}>
              <View style={styles.quickBtnRow}>
                <Pressable
                  accessibilityRole="button"
                  disabled={!validation.hasChanges || saving}
                  onPress={handleResetDraft}
                  style={({pressed}) => [
                    styles.secondaryBtn,
                    {
                      backgroundColor: palette.bgCard,
                      opacity: !validation.hasChanges || saving ? 0.45 : pressed ? 0.72 : 1,
                    },
                  ]}>
                  <RotateCcw size={15} color={palette.textPrimary} />
                  <Text style={[styles.secondaryBtnText, {color: palette.textPrimary}]}>
                    {t('screens.cpuShards.resetDraft')}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  disabled={!isEditable}
                  onPress={handleDistributeEvenly}
                  style={({pressed}) => [
                    styles.secondaryBtn,
                    {
                      backgroundColor: palette.bgCard,
                      opacity: !isEditable ? 0.45 : pressed ? 0.72 : 1,
                    },
                  ]}>
                  <Equal size={15} color={palette.accent} />
                  <Text style={[styles.secondaryBtnText, {color: palette.accent}]}>
                    {t('screens.cpuShards.distributeEvenly')}
                  </Text>
                </Pressable>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.cpuShards.saveA11y')}
                disabled={!validation.ok || !isEditable}
                onPress={handleSave}
                style={({pressed}) => [
                  styles.saveBtn,
                  {
                    backgroundColor:
                      validation.ok && isEditable ? palette.accent : palette.bgMuted,
                    opacity: !validation.ok || !isEditable ? 0.55 : pressed ? 0.8 : 1,
                  },
                ]}>
                {saving ? (
                  <ActivityIndicator size="small" color={palette.accentText} />
                ) : (
                  <Text
                    style={[
                      styles.saveBtnText,
                      {
                        color:
                          validation.ok && isEditable ? palette.accentText : palette.textMuted,
                      },
                    ]}>
                    {isLockedByCooldown
                      ? t('screens.cpuShards.saveCooldown')
                      : !allocation.isMultiShard
                        ? t('screens.cpuShards.saveSingleShard')
                        : validation.ok
                          ? t('screens.cpuShards.saveWithChanges', {count: diffs.length})
                          : validation.reason ?? t('screens.cpuShards.saveDefault')}
                  </Text>
                )}
              </Pressable>
            </View>
          </>
        ) : null}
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
    paddingVertical: SPACING.sm,
  },
  navBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minWidth: 68,
    paddingVertical: 4,
  },
  navBackText: {
    fontSize: 16,
    fontWeight: '500',
  },
  navTitle: {
    ...TYPOGRAPHY.headline,
  },
  navIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: 40,
    gap: SPACING.lg,
  },
  infoBanner: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
  },
  infoBannerText: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 17,
  },
  emptyCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.xxl,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
  },
  emptyText: {
    ...TYPOGRAPHY.footnote,
  },
  summaryCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  summaryTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  summaryTitleCol: {
    flex: 1,
    gap: 2,
  },
  summaryEyebrow: {
    fontSize: 12,
    fontWeight: '600',
  },
  summaryNumberLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  summaryBigNum: {
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  summaryDenom: {
    fontSize: 15,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  cpuIconBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stackedTrack: {
    height: 10,
    borderRadius: RADIUS.pill,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  stackedSegment: {
    height: '100%',
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.md,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  legendVal: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  summaryDivider: {
    height: StyleSheet.hairlineWidth,
  },
  statusHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusHintText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  cooldownPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: SPACING.md,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
  },
  cooldownText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  },
  shardRow: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 14,
    gap: SPACING.md,
  },
  shardHeaderLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  shardNameGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  shardDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  shardName: {
    fontSize: 16,
    fontWeight: '700',
  },
  deltaBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  deltaBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  shardMetaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  usersInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  shardMetaText: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepBtn: {
    width: 46,
    height: 38,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  valueBox: {
    flex: 1,
    height: 38,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  valueBoxText: {
    fontSize: 17,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  valueBoxSub: {
    fontSize: 11,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  rowSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.lg,
  },
  actionsBlock: {
    gap: SPACING.md,
  },
  quickBtnRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  secondaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  saveBtn: {
    height: 48,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
  },
  saveBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
});
