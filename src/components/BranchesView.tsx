import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileCode2,
  GitBranch,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Share2,
  X,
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
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  canDeleteBranch,
  filterModuleLines,
  formatBranchTimestamp,
  validateBranchName,
  type BranchSummary,
  type CodeModuleItem,
} from '@core/code-branches';
import {formatBytes} from '@core/format';
import {AppIcon} from '@/components/AppIcon';
import {GroupedSection} from '@/components/GroupedSection';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useAuthStore} from '@/stores/useAuthStore';
import {useCodeBranchesStore} from '@/stores/useCodeBranchesStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
const INITIAL_VISIBLE_LINES = 400;
const VISIBLE_LINES_STEP = 400;

export function BranchesView({embedded = false}: {embedded?: boolean}) {
  const {palette} = useTheme();
  const {t, locale} = useAppTranslation();
  const router = useRouter();

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);

  const branches = useCodeBranchesStore(s => s.branches);
  const selectedBranch = useCodeBranchesStore(s => s.selectedBranch);
  const codeByBranch = useCodeBranchesStore(s => s.codeByBranch);
  const branchesLoading = useCodeBranchesStore(s => s.branchesLoading);
  const branchesRefreshing = useCodeBranchesStore(s => s.branchesRefreshing);
  const codeLoading = useCodeBranchesStore(s => s.codeLoading);
  const mutating = useCodeBranchesStore(s => s.mutating);
  const error = useCodeBranchesStore(s => s.error);
  const codeError = useCodeBranchesStore(s => s.codeError);

  const fetchBranches = useCodeBranchesStore(s => s.fetchBranches);
  const selectBranch = useCodeBranchesStore(s => s.selectBranch);
  const setActiveBranch = useCodeBranchesStore(s => s.setActiveBranch);
  const cloneBranch = useCodeBranchesStore(s => s.cloneBranch);
  const deleteBranch = useCodeBranchesStore(s => s.deleteBranch);

  const [viewingModule, setViewingModule] = useState<CodeModuleItem | null>(null);
  const [codeQuery, setCodeQuery] = useState('');
  const [visibleLinesCap, setVisibleLinesCap] = useState(INITIAL_VISIBLE_LINES);
  const [copiedBanner, setCopiedBanner] = useState(false);

  const [cloneSourceBranch, setCloneSourceBranch] = useState<string | null>(null);
  const [cloneNewName, setCloneNewName] = useState('');
  const [actionBranch, setActionBranch] = useState<BranchSummary | null>(null);

  const profileId = useAuthStore(s => s.activeProfileId);
  const clientParams = useMemo(
    () => ({profileId, serverUrl, token, mode}),
    [mode, profileId, serverUrl, token],
  );

  useEffect(() => {
    if (mode === 'unauthenticated') return;
    void fetchBranches(clientParams);
  }, [clientParams, fetchBranches, mode]);

  const currentBranchCode = useMemo(
    () => (selectedBranch ? codeByBranch[selectedBranch] ?? null : null),
    [codeByBranch, selectedBranch],
  );

  const cloneValidation = useMemo(
    () => validateBranchName(cloneNewName, branches),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [branches, cloneNewName, locale],
  );

  const filteredCode = useMemo(() => {
    if (!viewingModule || viewingModule.kind !== 'js' || viewingModule.content === null) {
      return null;
    }
    return filterModuleLines(viewingModule.content, codeQuery, visibleLinesCap);
  }, [codeQuery, viewingModule, visibleLinesCap]);

  const handleRefresh = (isPullToRefresh = false) => {
    if (!isPullToRefresh) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    void fetchBranches(clientParams, {force: true, isPullToRefresh});
  };

  const handleOpenCloneModal = (sourceBranch?: string) => {
    const fallback = sourceBranch ?? selectedBranch ?? branches[0]?.branch ?? null;
    if (!fallback) {
      Alert.alert(t('screens.branches.noCloneSourceTitle'), t('screens.branches.noCloneSourceBody'));
      return;
    }
    void Haptics.selectionAsync();
    setCloneSourceBranch(fallback);
    setCloneNewName('');
  };

  const handleSubmitClone = () => {
    if (!cloneSourceBranch || !cloneValidation.ok || !cloneValidation.value) return;
    const targetName = cloneValidation.value;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      t('screens.branches.confirmCloneTitle'),
      `${t('screens.branches.confirmCloneBody', {source: cloneSourceBranch, target: targetName})}${mode === 'demo' ? t('screens.branches.confirmCloneDemoNote') : ''}`,
      [
        {text: t('common.actions.cancel'), style: 'cancel'},
        {
          text: t('screens.branches.confirmCloneAction'),
          onPress: () => {
            void (async () => {
              const res = await cloneBranch(clientParams, cloneSourceBranch, targetName);
              if (res.ok) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                setCloneSourceBranch(null);
                setCloneNewName('');
              } else if (res.error) {
                Alert.alert(t('screens.branches.cloneFailed'), res.error);
              }
            })();
          },
        },
      ],
    );
  };

  const handleConfirmSwitchActive = (
    item: BranchSummary,
    activeName: 'activeWorld' | 'activeSim',
  ) => {
    const isWorld = activeName === 'activeWorld';
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert(
      isWorld
        ? t('screens.branches.switchWorldTitle', {branch: item.branch})
        : t('screens.branches.switchSimTitle', {branch: item.branch}),
      isWorld
        ? t('screens.branches.switchWorldBody', {branch: item.branch})
        : t('screens.branches.switchSimBody', {branch: item.branch}),
      [
        {text: t('common.actions.cancel'), style: 'cancel'},
        {
          text: isWorld
            ? t('screens.branches.switchWorldAction')
            : t('screens.branches.switchSimAction'),
          onPress: () => {
            void (async () => {
              const res = await setActiveBranch(clientParams, item.branch, activeName);
              if (res.ok) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              } else if (res.error) {
                Alert.alert(t('screens.branches.switchFailed'), res.error);
              }
            })();
          },
        },
      ],
    );
  };

  const handleConfirmDeleteBranch = (item: BranchSummary) => {
    const guard = canDeleteBranch(item);
    if (!guard.ok) {
      Alert.alert(
        t('screens.branches.cannotDeleteActiveTitle'),
        guard.reason ?? t('screens.branches.cannotDeleteActiveFallback'),
      );
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert(
      t('screens.branches.deleteTitle', {branch: item.branch}),
      t('screens.branches.deleteBody', {branch: item.branch}),
      [
        {text: t('common.actions.cancel'), style: 'cancel'},
        {
          text: t('screens.branches.deleteAction'),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const res = await deleteBranch(clientParams, item.branch);
              if (res.ok) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              } else if (res.error) {
                Alert.alert(t('screens.branches.deleteFailed'), res.error);
              }
            })();
          },
        },
      ],
    );
  };

  const handleOpenBranchActions = (item: BranchSummary) => {
    void Haptics.selectionAsync();
    setActionBranch(item);
  };

  const runBranchAction = (fn: () => void) => {
    setActionBranch(null);
    setTimeout(fn, Platform.OS === 'ios' ? 180 : 60);
  };

  const handleOpenModule = (mod: CodeModuleItem) => {
    void Haptics.selectionAsync();
    if (mod.kind === 'wasm') {
      Alert.alert(
        t('screens.branches.wasmAlertTitle', {name: mod.name}),
        t('screens.branches.wasmAlertBody', {size: formatBytes(mod.bytes)}),
        [{text: t('screens.branches.gotIt')}],
      );
      return;
    }
    setCodeQuery('');
    setVisibleLinesCap(INITIAL_VISIBLE_LINES);
    setCopiedBanner(false);
    setViewingModule(mod);
  };

  const handleCopyCode = async () => {
    if (!viewingModule?.content) return;
    await Clipboard.setStringAsync(viewingModule.content);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopiedBanner(true);
    setTimeout(() => setCopiedBanner(false), 1800);
  };

  const handleShareCode = async () => {
    if (!viewingModule?.content) return;
    void Haptics.selectionAsync();
    try {
      await Share.share({
        title: `${selectedBranch ?? 'branch'}/${viewingModule.name}.js`,
        message: viewingModule.content,
      });
    } catch {
      // ignore user cancel
    }
  };

  const body = (
    <>
      {!embedded ? (
        <View style={styles.navBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('screens.branches.back')}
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
              {t('screens.branches.back')}
            </Text>
          </Pressable>

          <Text style={[styles.navTitle, {color: palette.textPrimary}]}>
            {t('screens.branches.title')}
          </Text>

          <View style={styles.navRightGroup}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.branches.cloneNewA11y')}
              disabled={branches.length === 0 || mutating}
              onPress={() => handleOpenCloneModal()}
              style={({pressed}) => [
                styles.navIconBtn,
                {
                  backgroundColor: palette.accentSoft,
                  opacity: branches.length === 0 || mutating ? 0.45 : pressed ? 0.7 : 1,
                },
              ]}>
              <AppIcon
                sf="plus"
                size={16}
                weight="semibold"
                color={palette.accent}
                fallback={<Plus size={16} color={palette.accent} />}
              />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.branches.refreshA11y')}
              onPress={() => handleRefresh(false)}
              style={({pressed}) => [
                styles.navIconBtn,
                {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
              ]}>
              {branchesLoading || branchesRefreshing ? (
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
        </View>
      ) : (
        <View style={styles.embeddedToolbar}>
          <Text style={[styles.embeddedSubtitle, {color: palette.textSecondary}]} numberOfLines={1}>
            {t('screens.branches.title')}
          </Text>
          <View style={styles.navRightGroup}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.branches.cloneNewA11y')}
              disabled={branches.length === 0 || mutating}
              onPress={() => handleOpenCloneModal()}
              style={({pressed}) => [
                styles.navIconBtn,
                {
                  backgroundColor: palette.accentSoft,
                  opacity: branches.length === 0 || mutating ? 0.45 : pressed ? 0.7 : 1,
                },
              ]}>
              <AppIcon
                sf="plus"
                size={15}
                weight="semibold"
                color={palette.accent}
                fallback={<Plus size={15} color={palette.accent} />}
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.branches.refreshA11y')}
              onPress={() => handleRefresh(false)}
              style={({pressed}) => [
                styles.navIconBtn,
                {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
              ]}>
              {branchesLoading || branchesRefreshing ? (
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
          </View>
        </View>
      )}

      <ScrollView
        contentContainerStyle={[styles.scrollContent, embedded && styles.embeddedScrollContent]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={branchesRefreshing}
            onRefresh={() => handleRefresh(true)}
            tintColor={palette.accent}
          />
        }>
        {mode === 'demo' ? (
          <View style={[styles.infoBanner, {backgroundColor: palette.accentSoft}]}>
            <Text style={[styles.infoBannerText, {color: palette.accent}]}>
              {t('screens.branches.demoBanner')}
            </Text>
          </View>
        ) : null}

        {error ? (
          <View style={[styles.infoBanner, {backgroundColor: palette.dangerSoft}]}>
            <Text style={[styles.infoBannerText, {color: palette.danger}]}>{error}</Text>
          </View>
        ) : null}

        {/* Branch List */}
        {branchesLoading && branches.length === 0 ? (
          <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
            <ActivityIndicator size="small" color={palette.accent} />
            <Text style={[styles.emptyText, {color: palette.textSecondary}]}>
              {t('screens.branches.loadingBranches')}
            </Text>
          </View>
        ) : branches.length === 0 ? (
          <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
            <GitBranch size={28} color={palette.textMuted} />
            <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>
              {t('screens.branches.emptyTitle')}
            </Text>
            <Text style={[styles.emptyText, {color: palette.textSecondary}]}>
              {t('screens.branches.emptyDesc')}
            </Text>
          </View>
        ) : (
          <GroupedSection
            title={t('screens.branches.branchListTitle')}
            rightTitle={t('screens.branches.branchCount', {count: branches.length})}
            footer={t('screens.branches.branchListFooter')}>
            {branches.map((item, idx) => {
              const isSelected = item.branch === selectedBranch;
              const isLast = idx === branches.length - 1;

              return (
                <View key={item.branch}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('screens.branches.viewBranchA11y', {branch: item.branch})}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      void selectBranch(clientParams, item.branch);
                    }}
                    style={({pressed}) => [
                      styles.branchRow,
                      {
                        backgroundColor: pressed
                          ? palette.bgPressed
                          : isSelected
                            ? palette.accentSoft
                            : 'transparent',
                      },
                    ]}>
                    <View style={styles.branchMain}>
                      <View style={styles.branchTitleLine}>
                        <GitBranch
                          size={15}
                          color={isSelected ? palette.accent : palette.textSecondary}
                        />
                        <Text
                          style={[
                            styles.branchName,
                            {color: isSelected ? palette.accent : palette.textPrimary},
                          ]}
                          numberOfLines={1}>
                          {item.branch}
                        </Text>
                        {item.activeWorld ? (
                          <View style={[styles.activePill, {backgroundColor: palette.successSoft}]}>
                            <Text style={[styles.activePillText, {color: palette.success}]}>
                              {t('screens.branches.worldActive')}
                            </Text>
                          </View>
                        ) : null}
                        {item.activeSim ? (
                          <View style={[styles.activePill, {backgroundColor: palette.accentSoft}]}>
                            <Text style={[styles.activePillText, {color: palette.accent}]}>
                              {t('screens.branches.simActive')}
                            </Text>
                          </View>
                        ) : null}
                      </View>

                      <Text style={[styles.branchSub, {color: palette.textMuted}]}>
                        {formatBranchTimestamp(item.timestamp)}
                        {item.moduleCount !== null
                          ? t('screens.branches.moduleCountSuffix', {count: item.moduleCount})
                          : ''}
                      </Text>
                    </View>

                    <View style={styles.branchActions}>
                      {isSelected ? <Check size={16} color={palette.accent} /> : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('screens.branches.branchActionsA11y', {
                          branch: item.branch,
                        })}
                        hitSlop={10}
                        onPress={e => {
                          e.stopPropagation();
                          handleOpenBranchActions(item);
                        }}
                        style={({pressed}) => [styles.moreBtn, {opacity: pressed ? 0.5 : 1}]}>
                        <MoreHorizontal size={18} color={palette.textSecondary} />
                      </Pressable>
                    </View>
                  </Pressable>
                  {!isLast ? (
                    <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} />
                  ) : null}
                </View>
              );
            })}
          </GroupedSection>
        )}

        {/* Modules of Selected Branch */}
        {selectedBranch ? (
          <GroupedSection
            title={t('screens.branches.modulesTitle', {branch: selectedBranch})}
            rightTitle={
              currentBranchCode
                ? t('screens.branches.modulesRight', {
                    count: currentBranchCode.modules.length,
                    size: formatBytes(currentBranchCode.totalBytes),
                  })
                : undefined
            }
            footer={
              currentBranchCode
                ? currentBranchCode.wasmCount > 0
                  ? t('screens.branches.modulesFooterWithWasm', {
                      js: currentBranchCode.jsCount,
                      wasm: currentBranchCode.wasmCount,
                    })
                  : t('screens.branches.modulesFooterJsOnly', {js: currentBranchCode.jsCount})
                : undefined
            }>
            {codeLoading && !currentBranchCode ? (
              <View style={styles.modulesLoadingWrap}>
                <ActivityIndicator size="small" color={palette.accent} />
                <Text style={[styles.emptyText, {color: palette.textSecondary}]}>
                  {t('screens.branches.loadingModules', {branch: selectedBranch})}
                </Text>
              </View>
            ) : codeError && !currentBranchCode ? (
              <View style={styles.modulesLoadingWrap}>
                <Text style={[styles.infoBannerText, {color: palette.danger}]}>{codeError}</Text>
              </View>
            ) : currentBranchCode && currentBranchCode.modules.length === 0 ? (
              <View style={styles.modulesLoadingWrap}>
                <Text style={[styles.emptyText, {color: palette.textSecondary}]}>
                  {t('screens.branches.emptyModules')}
                </Text>
              </View>
            ) : currentBranchCode ? (
              currentBranchCode.modules.map((mod, idx) => {
                const isLast = idx === currentBranchCode.modules.length - 1;
                const isWasm = mod.kind === 'wasm';
                return (
                  <View key={mod.name}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('screens.branches.viewModuleA11y', {name: mod.name})}
                      onPress={() => handleOpenModule(mod)}
                      style={({pressed}) => [
                        styles.moduleRow,
                        pressed && {backgroundColor: palette.bgPressed},
                      ]}>
                      <View
                        style={[
                          styles.kindBadge,
                          {backgroundColor: isWasm ? palette.warningSoft : palette.accentSoft},
                        ]}>
                        <Text
                          style={[
                            styles.kindBadgeText,
                            {color: isWasm ? palette.warning : palette.accent},
                          ]}>
                          {isWasm ? 'WASM' : 'JS'}
                        </Text>
                      </View>

                      <View style={styles.moduleInfo}>
                        <Text style={[styles.moduleName, {color: palette.textPrimary}]} numberOfLines={1}>
                          {mod.name}
                        </Text>
                        <Text style={[styles.moduleMeta, {color: palette.textMuted}]}>
                          {isWasm
                            ? t('screens.branches.wasmModuleMeta', {size: formatBytes(mod.bytes)})
                            : t('screens.branches.jsModuleMeta', {
                                lines: mod.lineCount,
                                size: formatBytes(mod.bytes),
                              })}
                        </Text>
                      </View>

                      <ChevronRight size={16} color={palette.textMuted} />
                    </Pressable>
                    {!isLast ? (
                      <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} />
                    ) : null}
                  </View>
                );
              })
            ) : null}
          </GroupedSection>
        ) : null}
      </ScrollView>

      {/* Read-Only Code Viewer Modal */}
      <Modal
        visible={Boolean(viewingModule)}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setViewingModule(null)}>
        {viewingModule && filteredCode ? (
          <SafeAreaView style={[styles.viewerContainer, {backgroundColor: palette.bgBase}]} edges={['top', 'bottom']}>
            <View style={[styles.viewerHeader, {borderBottomColor: palette.separator}]}>
              <View style={styles.viewerTitleWrap}>
                <View style={styles.viewerTitleLine}>
                  <FileCode2 size={16} color={palette.accent} />
                  <Text style={[styles.viewerTitle, {color: palette.textPrimary}]} numberOfLines={1}>
                    {viewingModule.name}.js
                  </Text>
                </View>
                <Text style={[styles.viewerSub, {color: palette.textMuted}]} numberOfLines={1}>
                  {t('screens.branches.viewerMeta', {
                    branch: selectedBranch ?? '',
                    lines: viewingModule.lineCount,
                    size: formatBytes(viewingModule.bytes),
                  })}
                </Text>
              </View>

              <View style={styles.viewerActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('screens.branches.copyCodeA11y')}
                  onPress={() => void handleCopyCode()}
                  style={({pressed}) => [
                    styles.viewerIconBtn,
                    {backgroundColor: palette.bgMuted, opacity: pressed ? 0.65 : 1},
                  ]}>
                  {copiedBanner ? (
                    <Check size={16} color={palette.success} />
                  ) : (
                    <Copy size={16} color={palette.textPrimary} />
                  )}
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('screens.branches.shareCodeA11y')}
                  onPress={() => void handleShareCode()}
                  style={({pressed}) => [
                    styles.viewerIconBtn,
                    {backgroundColor: palette.bgMuted, opacity: pressed ? 0.65 : 1},
                  ]}>
                  <Share2 size={16} color={palette.textPrimary} />
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('screens.branches.closeViewerA11y')}
                  onPress={() => setViewingModule(null)}
                  style={({pressed}) => [
                    styles.viewerIconBtn,
                    {backgroundColor: palette.bgMuted, opacity: pressed ? 0.65 : 1},
                  ]}>
                  <X size={17} color={palette.textPrimary} />
                </Pressable>
              </View>
            </View>

            {/* Search bar */}
            <View style={[styles.viewerSearchBar, {borderBottomColor: palette.separator}]}>
              <View style={[styles.searchInputWrap, {backgroundColor: palette.bgInput}]}>
                <Search size={15} color={palette.textMuted} />
                <TextInput
                  value={codeQuery}
                  onChangeText={text => {
                    setCodeQuery(text);
                    setVisibleLinesCap(INITIAL_VISIBLE_LINES);
                  }}
                  placeholder={t('screens.branches.searchCodePlaceholder')}
                  placeholderTextColor={palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.searchInput, {color: palette.textPrimary}]}
                />
                {codeQuery.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('screens.branches.clearSearchA11y')}
                    onPress={() => {
                      setCodeQuery('');
                      setVisibleLinesCap(INITIAL_VISIBLE_LINES);
                    }}
                    hitSlop={8}>
                    <X size={15} color={palette.textMuted} />
                  </Pressable>
                ) : null}
              </View>

              {codeQuery.trim().length > 0 ? (
                <View style={[styles.matchPill, {backgroundColor: palette.accentSoft}]}>
                  <Text style={[styles.matchPillText, {color: palette.accent}]}>
                    {t('screens.branches.matchedLines', {count: filteredCode.totalMatches})}
                  </Text>
                </View>
              ) : null}
            </View>

            {copiedBanner ? (
              <View style={[styles.viewerNotice, {backgroundColor: palette.successSoft}]}>
                <Text style={[styles.viewerNoticeText, {color: palette.success}]}>
                  {t('screens.branches.copiedNotice')}
                </Text>
              </View>
            ) : null}

            {filteredCode.isMinifiedBundle || filteredCode.truncatedLongLines > 0 ? (
              <View style={[styles.viewerNotice, {backgroundColor: palette.warningSoft}]}>
                <Text style={[styles.viewerNoticeText, {color: palette.warning}]}>
                  {t('screens.branches.minifiedNotice')}
                </Text>
              </View>
            ) : null}

            <ScrollView
              style={[styles.codeScroll, {backgroundColor: palette.terminalBg}]}
              contentContainerStyle={styles.codeContent}
              showsVerticalScrollIndicator>
              {filteredCode.lines.length === 0 ? (
                <View style={styles.codeEmptyWrap}>
                  <Text style={[styles.emptyText, {color: palette.textMuted}]}>
                    {codeQuery.trim()
                      ? t('screens.branches.noMatchingLines')
                      : t('screens.branches.emptyModuleContent')}
                  </Text>
                </View>
              ) : (
                filteredCode.lines.map(line => (
                  <View key={line.lineNumber} style={styles.codeLineRow}>
                    <Text style={[styles.codeLineNo, {color: palette.textMuted}]}>
                      {line.lineNumber}
                    </Text>
                    <Text
                      selectable
                      style={[styles.codeLineText, {color: palette.textPrimary}]}>
                      {line.text || ' '}
                    </Text>
                  </View>
                ))
              )}

              {filteredCode.hasMore ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setVisibleLinesCap(prev => prev + VISIBLE_LINES_STEP);
                  }}
                  style={({pressed}) => [
                    styles.loadMoreBtn,
                    {backgroundColor: palette.bgCard, opacity: pressed ? 0.75 : 1},
                  ]}>
                  <Text style={[styles.loadMoreText, {color: palette.accent}]}>
                    {t('screens.branches.loadMoreLines', {
                      shown: filteredCode.lines.length,
                      total: filteredCode.totalMatches,
                    })}
                  </Text>
                </Pressable>
              ) : null}
            </ScrollView>
          </SafeAreaView>
        ) : null}
      </Modal>

      {/* Clone Branch Modal */}
      <Modal
        visible={Boolean(cloneSourceBranch)}
        transparent
        animationType="fade"
        onRequestClose={() => setCloneSourceBranch(null)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.dialogBackdrop}>
          <View style={[styles.dialogCard, {backgroundColor: palette.bgElevated}]}>
            <Text style={[styles.dialogTitle, {color: palette.textPrimary}]}>
              {t('screens.branches.cloneDialogTitle')}
            </Text>
            <Text style={[styles.dialogSubtitle, {color: palette.textSecondary}]}>
              {t('screens.branches.cloneDialogSubtitle', {source: cloneSourceBranch ?? ''})}
            </Text>

            <TextInput
              value={cloneNewName}
              onChangeText={setCloneNewName}
              placeholder={t('screens.branches.cloneNamePlaceholder')}
              placeholderTextColor={palette.textMuted}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={30}
              style={[
                styles.dialogInput,
                {
                  backgroundColor: palette.bgInput,
                  color: palette.textPrimary,
                  borderColor:
                    cloneNewName.length > 0 && !cloneValidation.ok ? palette.danger : palette.border,
                },
              ]}
            />

            {cloneNewName.length > 0 && !cloneValidation.ok && cloneValidation.error ? (
              <Text style={[styles.dialogError, {color: palette.danger}]}>
                {cloneValidation.error}
              </Text>
            ) : null}

            <View style={styles.dialogBtnRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setCloneSourceBranch(null)}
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
                disabled={!cloneValidation.ok || mutating}
                onPress={handleSubmitClone}
                style={({pressed}) => [
                  styles.dialogBtn,
                  {
                    backgroundColor: palette.accent,
                    opacity: !cloneValidation.ok || mutating ? 0.45 : pressed ? 0.8 : 1,
                  },
                ]}>
                <Text style={[styles.dialogBtnText, {color: palette.accentText}]}>
                  {t('screens.branches.nextStep')}
                </Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      {/* Cross-platform Branch Action Sheet (supports >3 actions cleanly on iOS & Android) */}
      <Modal
        visible={actionBranch !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setActionBranch(null)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setActionBranch(null)}>
          <SafeAreaView edges={['bottom']} style={styles.sheetSafeWrap}>
            {actionBranch ? (
              <Pressable onPress={() => {}} style={styles.sheetContainer}>
                <View style={[styles.sheetCard, {backgroundColor: palette.bgElevated}]}>
                  <View style={styles.sheetHeader}>
                    <Text style={[styles.sheetTitle, {color: palette.textPrimary}]} numberOfLines={1}>
                      {t('screens.branches.actionSheetTitle', {branch: actionBranch.branch})}
                    </Text>
                    <Text style={[styles.sheetSubtitle, {color: palette.textSecondary}]} numberOfLines={1}>
                      {[
                        actionBranch.activeWorld ? t('screens.branches.worldActive') : null,
                        actionBranch.activeSim ? t('screens.branches.simActive') : null,
                        formatBranchTimestamp(actionBranch.timestamp),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>

                  {!actionBranch.activeWorld ? (
                    <>
                      <View style={[styles.sheetDivider, {backgroundColor: palette.separator}]} />
                      <Pressable
                        accessibilityRole="button"
                        disabled={mutating}
                        onPress={() =>
                          runBranchAction(() => handleConfirmSwitchActive(actionBranch, 'activeWorld'))
                        }
                        style={({pressed}) => [
                          styles.sheetOptionBtn,
                          {opacity: mutating ? 0.45 : pressed ? 0.65 : 1},
                        ]}>
                        <Text style={[styles.sheetOptionText, {color: palette.accent}]}>
                          {t('screens.branches.setWorldBranch')}
                        </Text>
                      </Pressable>
                    </>
                  ) : null}

                  {!actionBranch.activeSim ? (
                    <>
                      <View style={[styles.sheetDivider, {backgroundColor: palette.separator}]} />
                      <Pressable
                        accessibilityRole="button"
                        disabled={mutating}
                        onPress={() =>
                          runBranchAction(() => handleConfirmSwitchActive(actionBranch, 'activeSim'))
                        }
                        style={({pressed}) => [
                          styles.sheetOptionBtn,
                          {opacity: mutating ? 0.45 : pressed ? 0.65 : 1},
                        ]}>
                        <Text style={[styles.sheetOptionText, {color: palette.accent}]}>
                          {t('screens.branches.setSimBranch')}
                        </Text>
                      </Pressable>
                    </>
                  ) : null}

                  <View style={[styles.sheetDivider, {backgroundColor: palette.separator}]} />
                  <Pressable
                    accessibilityRole="button"
                    disabled={mutating}
                    onPress={() =>
                      runBranchAction(() => handleOpenCloneModal(actionBranch.branch))
                    }
                    style={({pressed}) => [
                      styles.sheetOptionBtn,
                      {opacity: mutating ? 0.45 : pressed ? 0.65 : 1},
                    ]}>
                    <Text style={[styles.sheetOptionText, {color: palette.textPrimary}]}>
                      {t('screens.branches.cloneThisBranch')}
                    </Text>
                  </Pressable>

                  <View style={[styles.sheetDivider, {backgroundColor: palette.separator}]} />
                  {(() => {
                    const delGuard = canDeleteBranch(actionBranch);
                    return (
                      <Pressable
                        accessibilityRole="button"
                        disabled={mutating}
                        onPress={() =>
                          runBranchAction(() => handleConfirmDeleteBranch(actionBranch))
                        }
                        style={({pressed}) => [
                          styles.sheetOptionBtn,
                          {opacity: mutating ? 0.45 : pressed ? 0.65 : 1},
                        ]}>
                        <Text
                          style={[
                            styles.sheetOptionText,
                            {color: delGuard.ok ? palette.danger : palette.textMuted},
                          ]}>
                          {delGuard.ok
                            ? t('screens.branches.deleteBranch')
                            : t('screens.branches.deleteBranchDisabled')}
                        </Text>
                      </Pressable>
                    );
                  })()}
                </View>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => setActionBranch(null)}
                  style={({pressed}) => [
                    styles.sheetCancelBtn,
                    {backgroundColor: palette.bgElevated, opacity: pressed ? 0.72 : 1},
                  ]}>
                  <Text style={[styles.sheetCancelText, {color: palette.accent}]}>
                    {t('common.actions.cancel')}
                  </Text>
                </Pressable>
              </Pressable>
            ) : null}
          </SafeAreaView>
        </Pressable>
      </Modal>
    </>
  );

  if (embedded) {
    return <View style={styles.container}>{body}</View>;
  }

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  embeddedToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: 2,
    paddingBottom: 6,
  },
  embeddedSubtitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  embeddedScrollContent: {
    paddingBottom: Platform.OS === 'ios' ? 112 : 28,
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
  navRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
  emptyTitle: {
    ...TYPOGRAPHY.headline,
  },
  emptyText: {
    ...TYPOGRAPHY.footnote,
    textAlign: 'center',
  },
  branchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 13,
    gap: SPACING.md,
  },
  branchMain: {
    flex: 1,
    gap: 4,
  },
  branchTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  branchName: {
    fontSize: 15,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  activePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  activePillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  branchSub: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  branchActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  moreBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: SPACING.lg,
  },
  modulesLoadingWrap: {
    padding: SPACING.xl,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
  },
  moduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    gap: SPACING.md,
  },
  kindBadge: {
    minWidth: 46,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    alignItems: 'center',
  },
  kindBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  moduleInfo: {
    flex: 1,
    gap: 2,
  },
  moduleName: {
    fontSize: 15,
    fontWeight: '600',
    fontFamily: MONO_FONT,
  },
  moduleMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  viewerContainer: {
    flex: 1,
  },
  viewerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: SPACING.sm,
  },
  viewerTitleWrap: {
    flex: 1,
    gap: 2,
  },
  viewerTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  viewerTitle: {
    fontSize: 17,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    flexShrink: 1,
  },
  viewerSub: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  viewerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  viewerIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: SPACING.sm,
  },
  searchInputWrap: {
    flex: 1,
    height: 38,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  matchPill: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  matchPillText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  viewerNotice: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 8,
  },
  viewerNoticeText: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  },
  codeScroll: {
    flex: 1,
  },
  codeContent: {
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.sm,
    paddingBottom: 40,
  },
  codeEmptyWrap: {
    padding: SPACING.xxl,
    alignItems: 'center',
  },
  codeLineRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 1.5,
  },
  codeLineNo: {
    width: 44,
    textAlign: 'right',
    paddingRight: 10,
    fontSize: 11,
    lineHeight: 18,
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  codeLineText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
    fontFamily: MONO_FONT,
  },
  loadMoreBtn: {
    marginTop: SPACING.lg,
    marginHorizontal: SPACING.md,
    height: 42,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreText: {
    fontSize: 14,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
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
    fontSize: 15,
    fontFamily: MONO_FONT,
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
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.48)',
    justifyContent: 'flex-end',
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.sm,
  },
  sheetSafeWrap: {
    width: '100%',
  },
  sheetContainer: {
    width: '100%',
    gap: SPACING.sm,
  },
  sheetCard: {
    borderRadius: RADIUS.xl,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  sheetHeader: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    alignItems: 'center',
    gap: 3,
  },
  sheetTitle: {
    fontSize: 14,
    fontWeight: '700',
    fontFamily: MONO_FONT,
  },
  sheetSubtitle: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  sheetDivider: {
    height: StyleSheet.hairlineWidth,
  },
  sheetOptionBtn: {
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
  },
  sheetOptionText: {
    fontSize: 16,
    fontWeight: '500',
  },
  sheetCancelBtn: {
    height: 50,
    borderRadius: RADIUS.xl,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCancelText: {
    fontSize: 16,
    fontWeight: '700',
  },
});
