import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react-native';
import React, {useEffect, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {computeGplProgress, formatNumber, formatPercent} from '@core/format';
import {
  POWER_CREEP_MAX_LEVEL,
  POWER_SKILL_MAX_LEVEL,
  calcFreePowerLevels,
  calcUsedPowerLevels,
  canUpgradePowerSkill,
  formatPowerCountdown,
  formatPowerSkillDuration,
  getOperatorPowerById,
  getOperatorPowers,
  getPowerCategoryMeta,
  getPowerCreepClassLabel,
  validatePowerCreepName,
  type OperatorPowerMeta,
  type PowerCreepItem,
} from '@core/power-creeps';
import {AppIcon} from '@/components/AppIcon';
import {GroupedSection} from '@/components/GroupedSection';
import {ProgressBar} from '@/components/ProgressBar';
import {SegmentedControl, type SegmentOption} from '@/components/SegmentedControl';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {usePowerCreepsStore} from '@/stores/usePowerCreepsStore';
import {useWorldMapStore} from '@/stores/useWorldMapStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

type SkillFilterMode = 'learned' | 'all';

function renderSkillDots(level: number, activeColor: string, mutedColor: string) {
  return (
    <View style={styles.dotsRow}>
      {Array.from({length: POWER_SKILL_MAX_LEVEL}, (_, idx) => {
        const filled = idx < level;
        return (
          <View
            key={idx}
            style={[
              styles.skillDot,
              {
                backgroundColor: filled ? activeColor : 'transparent',
                borderColor: filled ? activeColor : mutedColor,
              },
            ]}
          />
        );
      })}
    </View>
  );
}

export default function PowerCreepsScreen() {
  const {palette} = useTheme();
  const {t, locale, compactNumberStylePreference} = useAppTranslation();
  const router = useRouter();

  const operatorPowers = useMemo(() => getOperatorPowers(locale), [locale]);
  const powerCategories = useMemo(() => getPowerCategoryMeta(locale), [locale]);

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const overview = useOverviewStore(s => s.overview);

  const creeps = usePowerCreepsStore(s => s.creeps);
  const loading = usePowerCreepsStore(s => s.loading);
  const refreshing = usePowerCreepsStore(s => s.refreshing);
  const mutating = usePowerCreepsStore(s => s.mutating);
  const error = usePowerCreepsStore(s => s.error);
  const fetchPowerCreeps = usePowerCreepsStore(s => s.fetchPowerCreeps);
  const createPowerCreep = usePowerCreepsStore(s => s.createPowerCreep);
  const renamePowerCreep = usePowerCreepsStore(s => s.renamePowerCreep);
  const upgradePowerSkill = usePowerCreepsStore(s => s.upgradePowerSkill);
  const deletePowerCreep = usePowerCreepsStore(s => s.deletePowerCreep);
  const cancelDeletePowerCreep = usePowerCreepsStore(s => s.cancelDeletePowerCreep);

  const [selectedCreepId, setSelectedCreepId] = useState<string | null>(null);
  const [skillFilter, setSkillFilter] = useState<SkillFilterMode>('learned');

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createName, setCreateName] = useState('');

  const [renameTargetId, setRenameTargetId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const profileId = useAuthStore(s => s.activeProfileId);
  const clientParams = useMemo(
    () => ({profileId, serverUrl, token, mode}),
    [mode, profileId, serverUrl, token],
  );

  useEffect(() => {
    if (mode === 'unauthenticated') return;
    void fetchPowerCreeps(clientParams);
  }, [clientParams, fetchPowerCreeps, mode]);

  const gpl = useMemo(
    () => computeGplProgress(overview?.account.power ?? 0),
    [overview?.account.power],
  );
  const usedPowerLevels = useMemo(() => calcUsedPowerLevels(creeps), [creeps]);
  const freePowerLevels = useMemo(
    () => calcFreePowerLevels(gpl.level, creeps),
    [creeps, gpl.level],
  );

  const selectedCreep = useMemo(
    () => (selectedCreepId ? creeps.find(c => c.id === selectedCreepId) ?? null : null),
    [creeps, selectedCreepId],
  );

  const createValidation = useMemo(
    () => validatePowerCreepName(createName, creeps),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [createName, creeps, locale],
  );

  const renameValidation = useMemo(
    () => validatePowerCreepName(renameValue, creeps, renameTargetId ?? undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [creeps, locale, renameTargetId, renameValue],
  );

  const handleRefresh = (isPullToRefresh = false) => {
    if (!isPullToRefresh) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    void fetchPowerCreeps(clientParams, {force: true, isPullToRefresh});
  };

  const handleOpenRoom = (creep: PowerCreepItem) => {
    if (!creep.room || !creep.shard) return;
    void Haptics.selectionAsync();
    setSelectedCreepId(null);
    useWorldMapStore.getState().requestSeamlessRoomNavigation({
      shard: creep.shard,
      roomName: creep.room,
      enterLive: true,
    });
    router.navigate('/(tabs)/world');
  };

  const handleSubmitCreate = () => {
    if (!createValidation.ok || !createValidation.value) return;
    if (freePowerLevels < 1) {
      Alert.alert(
        t('screens.powerCreeps.insufficientGplTitle'),
        t('screens.powerCreeps.insufficientGplBody'),
      );
      return;
    }
    const targetName = createValidation.value;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      t('screens.powerCreeps.confirmCreateTitle'),
      `${t('screens.powerCreeps.confirmCreateBody', {
        name: targetName,
        remaining: freePowerLevels - 1,
      })}${mode === 'demo' ? t('screens.powerCreeps.confirmCreateDemoNote') : ''}`,
      [
        {text: t('common.actions.cancel'), style: 'cancel'},
        {
          text: t('screens.powerCreeps.confirmCreateAction'),
          onPress: () => {
            void (async () => {
              const res = await createPowerCreep(clientParams, targetName, 'operator');
              if (res.ok) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                setCreateModalOpen(false);
                setCreateName('');
              } else if (res.error) {
                Alert.alert(t('screens.powerCreeps.createFailed'), res.error);
              }
            })();
          },
        },
      ],
    );
  };

  const handleOpenRename = (creep: PowerCreepItem) => {
    void Haptics.selectionAsync();
    setRenameTargetId(creep.id);
    setRenameValue(creep.name);
  };

  const handleSubmitRename = () => {
    if (!renameTargetId || !renameValidation.ok || !renameValidation.value) return;
    const current = creeps.find(c => c.id === renameTargetId);
    if (!current) return;
    const nextName = renameValidation.value;
    if (nextName === current.name) {
      setRenameTargetId(null);
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      t('screens.powerCreeps.confirmRenameTitle'),
      t('screens.powerCreeps.confirmRenameBody', {current: current.name, next: nextName}),
      [
        {text: t('common.actions.cancel'), style: 'cancel'},
        {
          text: t('screens.powerCreeps.confirmRenameAction'),
          onPress: () => {
            void (async () => {
              const res = await renamePowerCreep(clientParams, renameTargetId, nextName);
              if (res.ok) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                setRenameTargetId(null);
              } else if (res.error) {
                Alert.alert(t('screens.powerCreeps.renameFailed'), res.error);
              }
            })();
          },
        },
      ],
    );
  };

  const handleConfirmUpgrade = (creep: PowerCreepItem, meta: OperatorPowerMeta) => {
    const check = canUpgradePowerSkill(creep, meta.id, freePowerLevels);
    if (!check.ok) {
      Alert.alert(
        t('screens.powerCreeps.cannotUpgradeTitle'),
        check.reason ?? t('screens.powerCreeps.cannotUpgradeFallback'),
      );
      return;
    }
    const nextEffect = meta.effects[check.nextLevel - 1];
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      t('screens.powerCreeps.confirmUpgradeTitle', {name: meta.name, level: check.nextLevel}),
      t('screens.powerCreeps.confirmUpgradeBody', {
        creepName: creep.name,
        code: meta.code,
        effect: nextEffect,
        nextCreepLevel: creep.level + 1,
        remaining: freePowerLevels - 1,
      }),
      [
        {text: t('common.actions.cancel'), style: 'cancel'},
        {
          text: t('screens.powerCreeps.confirmUpgradeAction'),
          onPress: () => {
            void (async () => {
              const res = await upgradePowerSkill(clientParams, creep.id, meta.id);
              if (res.ok) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              } else if (res.error) {
                Alert.alert(t('screens.powerCreeps.upgradeFailed'), res.error);
              }
            })();
          },
        },
      ],
    );
  };

  const handleConfirmDelete = (creep: PowerCreepItem) => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert(
      t('screens.powerCreeps.confirmDeleteTitle', {name: creep.name}),
      t('screens.powerCreeps.confirmDeleteBody', {
        name: creep.name,
        level: creep.level,
        refund: 1 + creep.level,
      }),
      [
        {text: t('common.actions.cancel'), style: 'cancel'},
        {
          text: t('screens.powerCreeps.confirmDeleteAction'),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const res = await deletePowerCreep(clientParams, creep.id);
              if (res.ok) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              } else if (res.error) {
                Alert.alert(t('screens.powerCreeps.deleteFailed'), res.error);
              }
            })();
          },
        },
      ],
    );
  };

  const handleConfirmCancelDelete = (creep: PowerCreepItem) => {
    void Haptics.selectionAsync();
    Alert.alert(
      t('screens.powerCreeps.confirmCancelDeleteTitle'),
      t('screens.powerCreeps.confirmCancelDeleteBody', {name: creep.name}),
      [
        {text: t('screens.powerCreeps.keepDeletingAction'), style: 'cancel'},
        {
          text: t('screens.powerCreeps.cancelDeleteAction'),
          onPress: () => {
            void (async () => {
              const res = await cancelDeletePowerCreep(clientParams, creep.id);
              if (res.ok) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              } else if (res.error) {
                Alert.alert(t('screens.powerCreeps.actionFailed'), res.error);
              }
            })();
          },
        },
      ],
    );
  };

  const getStatusDisplay = (creep: PowerCreepItem) => {
    switch (creep.status) {
      case 'spawned':
        return {
          label: creep.room
            ? t('screens.powerCreeps.statusSpawnedRoom', {
                shard: creep.shard ?? '',
                room: creep.room,
              })
            : t('screens.powerCreeps.statusSpawnedShard', {shard: creep.shard ?? ''}),
          color: palette.success,
          bg: palette.successSoft,
        };
      case 'deleting':
        return {
          label: t('screens.powerCreeps.statusDeleting', {
            remaining: formatPowerCountdown(creep.deleteTime),
          }),
          color: palette.danger,
          bg: palette.dangerSoft,
        };
      case 'cooldown':
        return {
          label: t('screens.powerCreeps.statusCooldown', {
            remaining: formatPowerCountdown(creep.spawnCooldownTime),
          }),
          color: palette.warning,
          bg: palette.warningSoft,
        };
      default:
        return {
          label: t('screens.powerCreeps.statusIdle'),
          color: palette.textSecondary,
          bg: palette.bgMuted,
        };
    }
  };

  const skillFilterOptions = useMemo<ReadonlyArray<SegmentOption<SkillFilterMode>>>(() => {
    const learnedCount = selectedCreep ? Object.keys(selectedCreep.powers).length : 0;
    return [
      {value: 'learned', label: t('screens.powerCreeps.filterLearned', {count: learnedCount})},
      {value: 'all', label: t('screens.powerCreeps.filterAll', {count: operatorPowers.length})},
    ];
  }, [operatorPowers.length, selectedCreep, t]);

  const renderSkillRow = (creep: PowerCreepItem, meta: OperatorPowerMeta, isLast: boolean) => {
    const skillState = creep.powers[String(meta.id)];
    const currentLvl = skillState?.level ?? 0;
    const check = canUpgradePowerSkill(creep, meta.id, freePowerLevels);
    const durationText = formatPowerSkillDuration(meta, currentLvl);
    const effectText = currentLvl > 0 ? meta.effects[currentLvl - 1] : `Lv.1: ${meta.effects[0]}`;
    const nextEffectText =
      currentLvl > 0 && currentLvl < POWER_SKILL_MAX_LEVEL
        ? t('screens.powerCreeps.nextLevelEffect', {effect: meta.effects[currentLvl]})
        : null;

    return (
      <View key={meta.id}>
        <View style={styles.skillRow}>
          <View style={styles.skillMain}>
            <View style={styles.skillTitleLine}>
              <Text style={[styles.skillName, {color: palette.textPrimary}]}>{meta.name}</Text>
              <Text style={[styles.skillCode, {color: palette.textMuted}]} numberOfLines={1}>
                {meta.code}
              </Text>
            </View>

            <View style={styles.skillDotsLine}>
              {renderSkillDots(currentLvl, palette.accent, palette.borderStrong)}
              <Text style={[styles.skillLevelLabel, {color: currentLvl > 0 ? palette.accent : palette.textMuted}]}>
                {currentLvl > 0 ? `Lv.${currentLvl}` : t('screens.powerCreeps.unlearned')}
              </Text>
            </View>

            <Text style={[styles.skillEffect, {color: palette.textSecondary}]}>
              {effectText}
              {nextEffectText ? ` · ${nextEffectText}` : ''}
            </Text>

            <View style={styles.skillMetaRow}>
              <Text style={[styles.skillMetaChip, {color: palette.textMuted, backgroundColor: palette.bgMuted}]}>
                {t('screens.powerCreeps.cooldownChip', {ticks: meta.cooldown})}
              </Text>
              <Text style={[styles.skillMetaChip, {color: palette.textMuted, backgroundColor: palette.bgMuted}]}>
                {t('screens.powerCreeps.opsChip', {ops: meta.ops})}
              </Text>
              {durationText ? (
                <Text style={[styles.skillMetaChip, {color: palette.textMuted, backgroundColor: palette.bgMuted}]}>
                  {t('screens.powerCreeps.durationChip', {duration: durationText})}
                </Text>
              ) : null}
            </View>

            {!check.ok && currentLvl < POWER_SKILL_MAX_LEVEL && check.reason ? (
              <Text style={[styles.skillLockHint, {color: palette.textMuted}]}>{check.reason}</Text>
            ) : null}
          </View>

          <View style={styles.skillActionCol}>
            {currentLvl >= POWER_SKILL_MAX_LEVEL ? (
              <View style={[styles.maxPill, {backgroundColor: palette.successSoft}]}>
                <Text style={[styles.maxPillText, {color: palette.success}]}>
                  {t('screens.powerCreeps.maxLevelPill')}
                </Text>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.powerCreeps.upgradeA11y', {name: meta.name})}
                disabled={!check.ok || mutating}
                onPress={() => handleConfirmUpgrade(creep, meta)}
                style={({pressed}) => [
                  styles.upgradeBtn,
                  {
                    backgroundColor: check.ok ? palette.accent : palette.bgMuted,
                    opacity: !check.ok || mutating ? 0.5 : pressed ? 0.78 : 1,
                  },
                ]}>
                <Text
                  style={[
                    styles.upgradeBtnText,
                    {color: check.ok ? palette.accentText : palette.textMuted},
                  ]}>
                  {t('screens.powerCreeps.upgradeBtn')}
                </Text>
              </Pressable>
            )}
          </View>
        </View>
        {!isLast ? <View style={[styles.skillSeparator, {backgroundColor: palette.separator}]} /> : null}
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View style={styles.navBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('screens.powerCreeps.back')}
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
            {t('screens.powerCreeps.back')}
          </Text>
        </Pressable>

        <Text style={[styles.navTitle, {color: palette.textPrimary}]}>
          {t('screens.powerCreeps.title')}
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('screens.powerCreeps.refreshA11y')}
          onPress={() => handleRefresh(false)}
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
            onRefresh={() => handleRefresh(true)}
            tintColor={palette.accent}
          />
        }>
        {mode === 'demo' ? (
          <View style={[styles.demoBanner, {backgroundColor: palette.accentSoft}]}>
            <Text style={[styles.demoBannerText, {color: palette.accent}]}>
              {t('screens.powerCreeps.demoBanner')}
            </Text>
          </View>
        ) : null}

        {error ? (
          <View style={[styles.errorCard, {backgroundColor: palette.dangerSoft}]}>
            <Text style={[styles.errorText, {color: palette.danger}]}>{error}</Text>
          </View>
        ) : null}

        {/* GPL Overview Hero Card */}
        <View style={[styles.gplCard, {backgroundColor: palette.bgCard}]}>
          <View style={styles.gplTopRow}>
            <View style={styles.gplTitleCol}>
              <Text style={[styles.gplEyebrow, {color: palette.textSecondary}]}>
                {t('screens.powerCreeps.gplEyebrow')}
              </Text>
              <View style={styles.gplLevelLine}>
                <Text style={[styles.gplLevelValue, {color: palette.textPrimary}]}>
                  Lv.{gpl.level}
                </Text>
                <Text style={[styles.gplPointsText, {color: palette.textMuted}]}>
                  {formatNumber(gpl.points, 'compact', locale, compactNumberStylePreference)} {t('screens.powerCreeps.powerUnit')} · {formatPercent(gpl.progressPercent)}
                </Text>
              </View>
            </View>
            <View style={[styles.gplBadge, {backgroundColor: palette.accentSoft}]}>
              <AppIcon
                sf="sparkles"
                size={18}
                color={palette.accent}
                fallback={<Sparkles size={18} color={palette.accent} />}
              />
            </View>
          </View>

          <ProgressBar percent={gpl.progressPercent} color={palette.accent} height={6} />

          <View style={[styles.gplDivider, {backgroundColor: palette.separator}]} />

          <View style={styles.gplStatsRow}>
            <View style={styles.gplStatCol}>
              <Text style={[styles.gplStatLabel, {color: palette.textMuted}]}>
                {t('screens.powerCreeps.usedLevels')}
              </Text>
              <Text style={[styles.gplStatValue, {color: palette.textPrimary}]}>
                {usedPowerLevels} / {gpl.level}
              </Text>
            </View>
            <View style={styles.gplStatCol}>
              <Text style={[styles.gplStatLabel, {color: palette.textMuted}]}>
                {t('screens.powerCreeps.freeLevels')}
              </Text>
              <Text
                style={[
                  styles.gplStatValue,
                  {color: freePowerLevels > 0 ? palette.success : palette.textSecondary},
                ]}>
                {t('screens.powerCreeps.freeLevelsValue', {count: freePowerLevels})}
              </Text>
            </View>
            <View style={styles.gplStatCol}>
              <Text style={[styles.gplStatLabel, {color: palette.textMuted}]}>
                {t('screens.powerCreeps.creepCount')}
              </Text>
              <Text style={[styles.gplStatValue, {color: palette.textPrimary}]}>
                {t('screens.powerCreeps.creepCountValue', {count: creeps.length})}
              </Text>
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.powerCreeps.createBtnA11y')}
            disabled={freePowerLevels < 1 || mutating}
            onPress={() => {
              void Haptics.selectionAsync();
              setCreateName('');
              setCreateModalOpen(true);
            }}
            style={({pressed}) => [
              styles.createBtn,
              {
                backgroundColor: freePowerLevels > 0 ? palette.accent : palette.bgMuted,
                opacity: freePowerLevels < 1 || mutating ? 0.55 : pressed ? 0.8 : 1,
              },
            ]}>
            <AppIcon
              sf="plus"
              size={15}
              weight="semibold"
              color={freePowerLevels > 0 ? palette.accentText : palette.textMuted}
              fallback={
                <Plus
                  size={16}
                  color={freePowerLevels > 0 ? palette.accentText : palette.textMuted}
                />
              }
            />
            <Text
              style={[
                styles.createBtnText,
                {color: freePowerLevels > 0 ? palette.accentText : palette.textMuted},
              ]}>
              {freePowerLevels > 0
                ? t('screens.powerCreeps.createBtnAvailable')
                : t('screens.powerCreeps.createBtnUnavailable')}
            </Text>
          </Pressable>
        </View>

        {/* Power Creeps List */}
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionHeaderText, {color: palette.textSecondary}]}>
            {t('screens.powerCreeps.myCreepsTitle')}
          </Text>
          <Text style={[styles.sectionHeaderMeta, {color: palette.textMuted}]}>
            {t('screens.powerCreeps.myCreepsHint')}
          </Text>
        </View>

        {loading && creeps.length === 0 ? (
          <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
            <ActivityIndicator size="small" color={palette.accent} />
            <Text style={[styles.emptyText, {color: palette.textSecondary}]}>
              {t('screens.powerCreeps.loading')}
            </Text>
          </View>
        ) : creeps.length === 0 ? (
          <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
            <AppIcon
              sf="bolt.circle"
              size={28}
              color={palette.textMuted}
              fallback={<Zap size={28} color={palette.textMuted} />}
            />
            <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
              {t('screens.powerCreeps.emptyTitle')}
            </Text>
            <Text style={[styles.emptyText, {color: palette.textSecondary}]}>
              {t('screens.powerCreeps.emptyDesc')}
            </Text>
          </View>
        ) : (
          <View style={styles.listGap}>
            {creeps.map(creep => {
              const statusDisplay = getStatusDisplay(creep);
              const hitsPercent = creep.hitsMax > 0 ? (creep.hits / creep.hitsMax) * 100 : 100;
              const learnedPowers = Object.entries(creep.powers)
                .map(([pid, st]) => ({
                  meta: getOperatorPowerById(Number(pid), locale),
                  level: st.level,
                }))
                .filter((x): x is {meta: OperatorPowerMeta; level: number} => Boolean(x.meta))
                .sort((a, b) => b.level - a.level);

              return (
                <Pressable
                  key={creep.id}
                  accessibilityRole="button"
                  accessibilityLabel={t('screens.powerCreeps.openSkillTreeA11y', {name: creep.name})}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSkillFilter(learnedPowers.length > 0 ? 'learned' : 'all');
                    setSelectedCreepId(creep.id);
                  }}
                  style={({pressed}) => [
                    styles.creepCard,
                    {
                      backgroundColor: pressed ? palette.bgPressed : palette.bgCard,
                    },
                  ]}>
                  <View style={styles.creepTopRow}>
                    <View style={styles.creepNameWrap}>
                      <Text style={[styles.creepName, {color: palette.textPrimary}]} numberOfLines={1}>
                        {creep.name}
                      </Text>
                      <View style={[styles.classPill, {backgroundColor: palette.bgMuted}]}>
                        <Text style={[styles.classPillText, {color: palette.textSecondary}]}>
                          {getPowerCreepClassLabel(creep.className, locale)}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.creepLevel, {color: palette.accent}]}>
                      Lv.{creep.level}
                      <Text style={[styles.creepLevelMax, {color: palette.textMuted}]}>
                        {' '}
                        / {POWER_CREEP_MAX_LEVEL}
                      </Text>
                    </Text>
                  </View>

                  <View style={styles.statusLine}>
                    <View style={[styles.statusBadge, {backgroundColor: statusDisplay.bg}]}>
                      <Text style={[styles.statusBadgeText, {color: statusDisplay.color}]}>
                        {statusDisplay.label}
                      </Text>
                    </View>
                    {creep.ticksToLive !== null ? (
                      <View style={styles.ttlRow}>
                        <Clock size={12} color={palette.textMuted} />
                        <Text style={[styles.ttlText, {color: palette.textMuted}]}>
                          {t('screens.powerCreeps.ttlFormat', {
                            ticks: formatNumber(creep.ticksToLive, 'full', locale),
                          })}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.metricsRow}>
                    <View style={styles.metricBlock}>
                      <View style={styles.metricHead}>
                        <Text style={[styles.metricLabel, {color: palette.textSecondary}]}>
                          {t('screens.powerCreeps.hitsLabel')}
                        </Text>
                        <Text style={[styles.metricVal, {color: palette.textPrimary}]}>
                          {formatNumber(creep.hits, 'full', locale)} /{' '}
                          {formatNumber(creep.hitsMax, 'full', locale)}
                        </Text>
                      </View>
                      <ProgressBar
                        percent={hitsPercent}
                        color={hitsPercent < 40 ? palette.danger : palette.success}
                        height={4}
                      />
                    </View>

                    <View style={styles.metricBlock}>
                      <View style={styles.metricHead}>
                        <Text style={[styles.metricLabel, {color: palette.textSecondary}]}>
                          {t('screens.powerCreeps.opsStoreLabel')}
                        </Text>
                        <Text style={[styles.metricVal, {color: palette.textPrimary}]}>
                          {formatNumber(creep.ops, 'full', locale)} /{' '}
                          {formatNumber(creep.storeCapacity, 'full', locale)}
                        </Text>
                      </View>
                      <ProgressBar
                        percent={creep.storeCapacity > 0 ? (creep.ops / creep.storeCapacity) * 100 : 0}
                        color={palette.accent}
                        height={4}
                      />
                    </View>
                  </View>

                  {learnedPowers.length > 0 ? (
                    <View style={styles.learnedChipsWrap}>
                      {learnedPowers.slice(0, 4).map(({meta, level}) => (
                        <View
                          key={meta.id}
                          style={[styles.learnedChip, {backgroundColor: palette.bgMuted}]}>
                          <Text style={[styles.learnedChipText, {color: palette.textSecondary}]}>
                            {meta.name} Lv.{level}
                          </Text>
                        </View>
                      ))}
                      {learnedPowers.length > 4 ? (
                        <View style={[styles.learnedChip, {backgroundColor: palette.bgMuted}]}>
                          <Text style={[styles.learnedChipText, {color: palette.textMuted}]}>
                            {t('screens.powerCreeps.morePowers', {count: learnedPowers.length - 4})}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ) : (
                    <Text style={[styles.noSkillHint, {color: palette.textMuted}]}>
                      {t('screens.powerCreeps.noPowersHint')}
                    </Text>
                  )}

                  <View style={[styles.creepFooterDivider, {backgroundColor: palette.separator}]} />

                  <View style={styles.creepFooterRow}>
                    <View style={styles.creepFooterLeft}>
                      <Text style={[styles.creepFooterHint, {color: palette.textSecondary}]}>
                        {t('screens.powerCreeps.skillTreeAndManage')}
                      </Text>
                      <ChevronRight size={15} color={palette.textMuted} />
                    </View>

                    {creep.status === 'spawned' && creep.room && creep.shard ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('screens.powerCreeps.enterRoomA11y', {
                          room: creep.room,
                        })}
                        onPress={e => {
                          e.stopPropagation();
                          handleOpenRoom(creep);
                        }}
                        style={({pressed}) => [
                          styles.enterRoomBtn,
                          {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
                        ]}>
                        <MapPin size={13} color={palette.accent} />
                        <Text style={[styles.enterRoomText, {color: palette.accent}]}>
                          {t('screens.powerCreeps.enterRoomBtn')}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Power Creep Detail & Skill Tree Modal */}
      <Modal
        visible={Boolean(selectedCreep)}
        animationType="slide"
        presentationStyle="pageSheet"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => setSelectedCreepId(null)}>
        {selectedCreep ? (
          <SafeAreaView style={[styles.modalContainer, {backgroundColor: palette.bgBase}]} edges={['top', 'bottom']}>
            <View style={[styles.modalHeader, {borderBottomColor: palette.separator}]}>
              <View style={styles.modalTitleCol}>
                <Text style={[styles.modalTitle, {color: palette.textPrimary}]} numberOfLines={1}>
                  {selectedCreep.name}
                </Text>
                <Text style={[styles.modalSub, {color: palette.textSecondary}]}>
                  {t('screens.powerCreeps.detailSubtitle', {
                    level: selectedCreep.level,
                    max: POWER_CREEP_MAX_LEVEL,
                    free: freePowerLevels,
                  })}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.powerCreeps.closeDetailA11y')}
                onPress={() => setSelectedCreepId(null)}
                style={({pressed}) => [
                  styles.closeBtn,
                  {backgroundColor: palette.bgMuted, opacity: pressed ? 0.65 : 1},
                ]}>
                <X size={17} color={palette.textPrimary} />
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={styles.modalScrollContent}
              showsVerticalScrollIndicator={false}>
              {/* Status & Management Actions */}
              <View style={[styles.manageCard, {backgroundColor: palette.bgCard}]}>
                <View style={styles.manageTopRow}>
                  <View
                    style={[
                      styles.statusBadge,
                      {backgroundColor: getStatusDisplay(selectedCreep).bg},
                    ]}>
                    <Text
                      style={[
                        styles.statusBadgeText,
                        {color: getStatusDisplay(selectedCreep).color},
                      ]}>
                      {getStatusDisplay(selectedCreep).label}
                    </Text>
                  </View>

                  {selectedCreep.status === 'spawned' && selectedCreep.room && selectedCreep.shard ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => handleOpenRoom(selectedCreep)}
                      style={({pressed}) => [
                        styles.enterRoomBtn,
                        {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
                      ]}>
                      <MapPin size={13} color={palette.accent} />
                      <Text style={[styles.enterRoomText, {color: palette.accent}]}>
                        {t('screens.powerCreeps.enterRoomBtn')}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                <View style={styles.manageActionsRow}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={selectedCreep.status === 'spawned' || mutating}
                    onPress={() => handleOpenRename(selectedCreep)}
                    style={({pressed}) => [
                      styles.manageActionBtn,
                      {
                        backgroundColor: palette.bgMuted,
                        opacity:
                          selectedCreep.status === 'spawned' || mutating
                            ? 0.42
                            : pressed
                              ? 0.72
                              : 1,
                      },
                    ]}>
                    <Edit3 size={15} color={palette.textPrimary} />
                    <Text style={[styles.manageActionText, {color: palette.textPrimary}]}>
                      {t('screens.powerCreeps.renameBtn')}
                    </Text>
                  </Pressable>

                  {selectedCreep.status === 'deleting' ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={mutating}
                      onPress={() => handleConfirmCancelDelete(selectedCreep)}
                      style={({pressed}) => [
                        styles.manageActionBtn,
                        {
                          backgroundColor: palette.accentSoft,
                          opacity: mutating ? 0.5 : pressed ? 0.72 : 1,
                        },
                      ]}>
                      <RotateCcw size={15} color={palette.accent} />
                      <Text style={[styles.manageActionText, {color: palette.accent}]}>
                        {t('screens.powerCreeps.cancelDeleteBtn')}
                      </Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      disabled={selectedCreep.status === 'spawned' || mutating}
                      onPress={() => handleConfirmDelete(selectedCreep)}
                      style={({pressed}) => [
                        styles.manageActionBtn,
                        {
                          backgroundColor: palette.dangerSoft,
                          opacity:
                            selectedCreep.status === 'spawned' || mutating
                              ? 0.42
                              : pressed
                                ? 0.72
                                : 1,
                        },
                      ]}>
                      <Trash2 size={15} color={palette.danger} />
                      <Text style={[styles.manageActionText, {color: palette.danger}]}>
                        {t('screens.powerCreeps.delete24hBtn')}
                      </Text>
                    </Pressable>
                  )}
                </View>

                {selectedCreep.status === 'spawned' ? (
                  <Text style={[styles.spawnedLockNote, {color: palette.textMuted}]}>
                    {t('screens.powerCreeps.spawnedLockNote')}
                  </Text>
                ) : null}
              </View>

              {/* Skill Filter */}
              <SegmentedControl
                options={skillFilterOptions}
                value={skillFilter}
                onChange={next => setSkillFilter(next)}
              />

              {/* Skill Tree */}
              {skillFilter === 'learned' ? (
                (() => {
                  const learned = operatorPowers.filter(
                    meta => (selectedCreep.powers[String(meta.id)]?.level ?? 0) > 0,
                  );
                  if (learned.length === 0) {
                    return (
                      <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
                        <Text style={[styles.emptyText, {color: palette.textSecondary}]}>
                          {t('screens.powerCreeps.emptyLearned')}
                        </Text>
                      </View>
                    );
                  }
                  return (
                    <GroupedSection
                      title={t('screens.powerCreeps.learnedSectionTitle')}
                      rightTitle={t('screens.powerCreeps.itemsCount', {count: learned.length})}>
                      {learned.map((meta, idx) =>
                        renderSkillRow(selectedCreep, meta, idx === learned.length - 1),
                      )}
                    </GroupedSection>
                  );
                })()
              ) : (
                <View style={styles.categoryStack}>
                  {powerCategories.map(cat => {
                    const items = operatorPowers.filter(m => m.category === cat.id);
                    return (
                      <GroupedSection
                        key={cat.id}
                        title={cat.label}
                        rightTitle={t('screens.powerCreeps.itemsCount', {count: items.length})}>
                        {items.map((meta, idx) =>
                          renderSkillRow(selectedCreep, meta, idx === items.length - 1),
                        )}
                      </GroupedSection>
                    );
                  })}
                </View>
              )}
            </ScrollView>
          </SafeAreaView>
        ) : null}
      </Modal>

      {/* Create Power Creep Modal */}
      <Modal
        visible={createModalOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => setCreateModalOpen(false)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.dialogBackdrop}>
          <View style={[styles.dialogCard, {backgroundColor: palette.bgElevated}]}>
            <Text style={[styles.dialogTitle, {color: palette.textPrimary}]}>
              {t('screens.powerCreeps.createDialogTitle')}
            </Text>
            <Text style={[styles.dialogSubtitle, {color: palette.textSecondary}]}>
              {t('screens.powerCreeps.createDialogSubtitle')}
            </Text>

            <TextInput
              value={createName}
              onChangeText={setCreateName}
              placeholder={t('screens.powerCreeps.createPlaceholder')}
              placeholderTextColor={palette.textMuted}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={50}
              style={[
                styles.dialogInput,
                {
                  backgroundColor: palette.bgInput,
                  color: palette.textPrimary,
                  borderColor:
                    createName.length > 0 && !createValidation.ok ? palette.danger : palette.border,
                },
              ]}
            />

            {createName.length > 0 && !createValidation.ok && createValidation.error ? (
              <Text style={[styles.dialogError, {color: palette.danger}]}>
                {createValidation.error}
              </Text>
            ) : null}

            <View style={styles.dialogBtnRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setCreateModalOpen(false)}
                style={({pressed}) => [
                  styles.dialogBtn,
                  {backgroundColor: palette.bgMuted, opacity: pressed ? 0.72 : 1},
                ]}>
                <Text style={[styles.dialogBtnText, {color: palette.textPrimary}]}>
                  {t('common.actions.cancel')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={!createValidation.ok || mutating}
                onPress={handleSubmitCreate}
                style={({pressed}) => [
                  styles.dialogBtn,
                  {
                    backgroundColor: palette.accent,
                    opacity: !createValidation.ok || mutating ? 0.45 : pressed ? 0.8 : 1,
                  },
                ]}>
                <Text style={[styles.dialogBtnText, {color: palette.accentText}]}>
                  {t('screens.powerCreeps.nextStep')}
                </Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Rename Power Creep Modal */}
      <Modal
        visible={Boolean(renameTargetId)}
        transparent
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => setRenameTargetId(null)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.dialogBackdrop}>
          <View style={[styles.dialogCard, {backgroundColor: palette.bgElevated}]}>
            <Text style={[styles.dialogTitle, {color: palette.textPrimary}]}>
              {t('screens.powerCreeps.renameDialogTitle')}
            </Text>
            <Text style={[styles.dialogSubtitle, {color: palette.textSecondary}]}>
              {t('screens.powerCreeps.renameDialogSubtitle')}
            </Text>

            <TextInput
              value={renameValue}
              onChangeText={setRenameValue}
              placeholder={t('screens.powerCreeps.renamePlaceholder')}
              placeholderTextColor={palette.textMuted}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={50}
              style={[
                styles.dialogInput,
                {
                  backgroundColor: palette.bgInput,
                  color: palette.textPrimary,
                  borderColor:
                    renameValue.length > 0 && !renameValidation.ok ? palette.danger : palette.border,
                },
              ]}
            />

            {renameValue.length > 0 && !renameValidation.ok && renameValidation.error ? (
              <Text style={[styles.dialogError, {color: palette.danger}]}>
                {renameValidation.error}
              </Text>
            ) : null}

            <View style={styles.dialogBtnRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setRenameTargetId(null)}
                style={({pressed}) => [
                  styles.dialogBtn,
                  {backgroundColor: palette.bgMuted, opacity: pressed ? 0.72 : 1},
                ]}>
                <Text style={[styles.dialogBtnText, {color: palette.textPrimary}]}>
                  {t('common.actions.cancel')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={!renameValidation.ok || mutating}
                onPress={handleSubmitRename}
                style={({pressed}) => [
                  styles.dialogBtn,
                  {
                    backgroundColor: palette.accent,
                    opacity: !renameValidation.ok || mutating ? 0.45 : pressed ? 0.8 : 1,
                  },
                ]}>
                <Text style={[styles.dialogBtnText, {color: palette.accentText}]}>
                  {t('screens.powerCreeps.confirmRenameAction')}
                </Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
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
  demoBanner: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
  },
  demoBannerText: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 17,
  },
  errorCard: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '500',
  },
  gplCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  gplTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  gplTitleCol: {
    flex: 1,
    gap: 2,
  },
  gplEyebrow: {
    fontSize: 12,
    fontWeight: '600',
  },
  gplLevelLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: SPACING.sm,
  },
  gplLevelValue: {
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
  gplPointsText: {
    fontSize: 13,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  gplBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gplDivider: {
    height: StyleSheet.hairlineWidth,
  },
  gplStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  gplStatCol: {
    flex: 1,
    gap: 2,
  },
  gplStatLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  gplStatValue: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  createBtn: {
    height: 44,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  createBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.xs,
  },
  sectionHeaderText: {
    ...TYPOGRAPHY.sectionHeader,
  },
  sectionHeaderMeta: {
    ...TYPOGRAPHY.caption,
  },
  listGap: {
    gap: SPACING.md,
  },
  emptyCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.xxl,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
  },
  emptyTitle: {
    ...TYPOGRAPHY.headline,
  },
  emptyText: {
    ...TYPOGRAPHY.footnote,
    textAlign: 'center',
  },
  creepCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  creepTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  creepNameWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  creepName: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  classPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  classPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  creepLevel: {
    fontSize: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  creepLevelMax: {
    fontSize: 13,
    fontWeight: '500',
  },
  statusLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    flexWrap: 'wrap',
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  ttlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  ttlText: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  metricsRow: {
    flexDirection: 'row',
    gap: SPACING.md,
  },
  metricBlock: {
    flex: 1,
    gap: 5,
  },
  metricHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  metricLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  metricVal: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  learnedChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  learnedChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
  },
  learnedChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  noSkillHint: {
    fontSize: 12,
  },
  creepFooterDivider: {
    height: StyleSheet.hairlineWidth,
  },
  creepFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  creepFooterLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  creepFooterHint: {
    fontSize: 13,
    fontWeight: '500',
  },
  enterRoomBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  enterRoomText: {
    fontSize: 12,
    fontWeight: '600',
  },
  modalContainer: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalTitleCol: {
    flex: 1,
    gap: 2,
  },
  modalTitle: {
    ...TYPOGRAPHY.title2,
  },
  modalSub: {
    ...TYPOGRAPHY.caption,
    fontVariant: ['tabular-nums'],
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalScrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.lg,
    paddingBottom: 40,
    gap: SPACING.lg,
  },
  manageCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  manageTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    flexWrap: 'wrap',
  },
  manageActionsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  manageActionBtn: {
    flex: 1,
    height: 40,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  manageActionText: {
    fontSize: 14,
    fontWeight: '600',
  },
  spawnedLockNote: {
    fontSize: 12,
    lineHeight: 17,
  },
  categoryStack: {
    gap: SPACING.lg,
  },
  skillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    gap: SPACING.md,
  },
  skillMain: {
    flex: 1,
    gap: 4,
  },
  skillTitleLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    flexWrap: 'wrap',
  },
  skillName: {
    fontSize: 15,
    fontWeight: '600',
  },
  skillCode: {
    fontSize: 10,
    fontFamily: MONO_FONT,
  },
  skillDotsLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  skillDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
  },
  skillLevelLabel: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  skillEffect: {
    fontSize: 12,
    lineHeight: 17,
  },
  skillMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  skillMetaChip: {
    fontSize: 11,
    fontWeight: '500',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
    fontVariant: ['tabular-nums'],
  },
  skillLockHint: {
    fontSize: 11,
    marginTop: 2,
  },
  skillActionCol: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  upgradeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
    minWidth: 72,
    alignItems: 'center',
  },
  upgradeBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  maxPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  maxPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  skillSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.lg,
  },
  dialogBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.52)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  dialogCard: {
    width: '100%',
    maxWidth: 380,
    borderRadius: RADIUS.xl,
    borderCurve: 'continuous',
    padding: SPACING.xl,
    gap: SPACING.md,
  },
  dialogTitle: {
    ...TYPOGRAPHY.headline,
  },
  dialogSubtitle: {
    ...TYPOGRAPHY.footnote,
  },
  dialogInput: {
    height: 44,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    fontSize: 16,
  },
  dialogError: {
    fontSize: 12,
    fontWeight: '500',
  },
  dialogBtnRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  dialogBtn: {
    flex: 1,
    height: 42,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialogBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
});
