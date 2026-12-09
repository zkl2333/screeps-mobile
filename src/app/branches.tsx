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
import {useAuthStore} from '@/stores/useAuthStore';
import {useCodeBranchesStore} from '@/stores/useCodeBranchesStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});
const INITIAL_VISIBLE_LINES = 400;
const VISIBLE_LINES_STEP = 400;

export default function CodeBranchesScreen() {
  const {palette} = useTheme();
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

  const clientParams = useMemo(
    () => ({serverUrl, token, mode}),
    [mode, serverUrl, token],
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
    [branches, cloneNewName],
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
      Alert.alert('暂无可克隆分支', '当前没有任何代码分支可供克隆。');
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
      '确认克隆分支',
      `将从分支「${cloneSourceBranch}」完整复制代码并新建分支「${targetName}」？${mode === 'demo' ? '\n\n演示模式下仅在本地内存模拟生效。' : ''}`,
      [
        {text: '取消', style: 'cancel'},
        {
          text: '确认克隆',
          onPress: () => {
            void (async () => {
              const res = await cloneBranch(clientParams, cloneSourceBranch, targetName);
              if (res.ok) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                setCloneSourceBranch(null);
                setCloneNewName('');
              } else if (res.error) {
                Alert.alert('克隆失败', res.error);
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
      isWorld ? `切换 World 运行分支为「${item.branch}」` : `切换 Sim 运行分支为「${item.branch}」`,
      isWorld
        ? `切换 World 活跃分支将立即改变线上所有 shard 运行的 Bot 脚本。\n\n确认将线上运行分支切换为「${item.branch}」吗？`
        : `确认将模拟器（Sim）运行分支切换为「${item.branch}」吗？`,
      [
        {text: '取消', style: 'cancel'},
        {
          text: isWorld ? '确认切换 World 分支' : '确认切换 Sim 分支',
          onPress: () => {
            void (async () => {
              const res = await setActiveBranch(clientParams, item.branch, activeName);
              if (res.ok) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              } else if (res.error) {
                Alert.alert('切换失败', res.error);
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
      Alert.alert('无法删除活跃分支', guard.reason ?? '请先切换活跃分支后再删除');
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert(
      `删除分支「${item.branch}」`,
      `确认永久删除代码分支「${item.branch}」及其全部模块源码吗？此操作不可撤销。`,
      [
        {text: '取消', style: 'cancel'},
        {
          text: '确认删除',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const res = await deleteBranch(clientParams, item.branch);
              if (res.ok) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              } else if (res.error) {
                Alert.alert('删除失败', res.error);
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
        `${mod.name}（WASM 二进制模块）`,
        `该模块为已编译的 WebAssembly 二进制文件（约 ${formatBytes(mod.bytes)}），不支持以纯文本方式阅读。`,
        [{text: '知道了'}],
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

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View style={styles.navBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="返回"
          onPress={() => router.back()}
          style={({pressed}) => [styles.navBackBtn, {opacity: pressed ? 0.6 : 1}]}>
          <AppIcon
            sf="chevron.left"
            size={18}
            weight="semibold"
            color={palette.accent}
            fallback={<ChevronLeft size={22} color={palette.accent} />}
          />
          <Text style={[styles.navBackText, {color: palette.accent}]}>返回</Text>
        </Pressable>

        <Text style={[styles.navTitle, {color: palette.textPrimary}]}>代码分支</Text>

        <View style={styles.navRightGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="克隆新建分支"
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
            accessibilityLabel="刷新分支列表"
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

      <ScrollView
        contentContainerStyle={styles.scrollContent}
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
              演示模式：可浏览多模块只读源码、搜索关键字、切换活跃分支、克隆与删除非活跃分支（本地模拟）。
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
            <Text style={[styles.emptyText, {color: palette.textSecondary}]}>正在加载代码分支…</Text>
          </View>
        ) : branches.length === 0 ? (
          <View style={[styles.emptyCard, {backgroundColor: palette.bgCard}]}>
            <GitBranch size={28} color={palette.textMuted} />
            <Text style={[styles.emptyTitle, {color: palette.textPrimary}]}>暂无代码分支</Text>
            <Text style={[styles.emptyText, {color: palette.textSecondary}]}>
              请先通过官方客户端或部署工具上传脚本后在此查看与管理分支。
            </Text>
          </View>
        ) : (
          <GroupedSection
            title="代码分支列表"
            rightTitle={`${branches.length} 个分支`}
            footer="点击分支可浏览只读模块源码；点击右侧「···」可切换 World/Sim 运行分支、克隆或删除非活跃分支。">
            {branches.map((item, idx) => {
              const isSelected = item.branch === selectedBranch;
              const isLast = idx === branches.length - 1;

              return (
                <View key={item.branch}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`查看分支 ${item.branch}`}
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
                              World 运行中
                            </Text>
                          </View>
                        ) : null}
                        {item.activeSim ? (
                          <View style={[styles.activePill, {backgroundColor: palette.accentSoft}]}>
                            <Text style={[styles.activePillText, {color: palette.accent}]}>
                              Sim 运行中
                            </Text>
                          </View>
                        ) : null}
                      </View>

                      <Text style={[styles.branchSub, {color: palette.textMuted}]}>
                        {formatBranchTimestamp(item.timestamp)}
                        {item.moduleCount !== null ? ` · ${item.moduleCount} 个模块` : ''}
                      </Text>
                    </View>

                    <View style={styles.branchActions}>
                      {isSelected ? <Check size={16} color={palette.accent} /> : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`操作分支 ${item.branch}`}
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
            title={`模块清单 · ${selectedBranch}`}
            rightTitle={
              currentBranchCode
                ? `${currentBranchCode.modules.length} 个 · ${formatBytes(currentBranchCode.totalBytes)}`
                : undefined
            }
            footer={
              currentBranchCode
                ? `共 ${currentBranchCode.jsCount} 个 JS 模块${currentBranchCode.wasmCount > 0 ? `，${currentBranchCode.wasmCount} 个 WASM 二进制模块` : ''}。点击 JS 模块可只读查看与搜索源码。`
                : undefined
            }>
            {codeLoading && !currentBranchCode ? (
              <View style={styles.modulesLoadingWrap}>
                <ActivityIndicator size="small" color={palette.accent} />
                <Text style={[styles.emptyText, {color: palette.textSecondary}]}>
                  正在加载 {selectedBranch} 模块源码…
                </Text>
              </View>
            ) : codeError && !currentBranchCode ? (
              <View style={styles.modulesLoadingWrap}>
                <Text style={[styles.infoBannerText, {color: palette.danger}]}>{codeError}</Text>
              </View>
            ) : currentBranchCode && currentBranchCode.modules.length === 0 ? (
              <View style={styles.modulesLoadingWrap}>
                <Text style={[styles.emptyText, {color: palette.textSecondary}]}>
                  该分支下没有任何代码模块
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
                      accessibilityLabel={`查看模块 ${mod.name}`}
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
                            ? `二进制模块 · ${formatBytes(mod.bytes)}`
                            : `${mod.lineCount} 行 · ${formatBytes(mod.bytes)}`}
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
                  {selectedBranch} · {viewingModule.lineCount} 行 · {formatBytes(viewingModule.bytes)}
                </Text>
              </View>

              <View style={styles.viewerActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="复制代码"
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
                  accessibilityLabel="分享代码"
                  onPress={() => void handleShareCode()}
                  style={({pressed}) => [
                    styles.viewerIconBtn,
                    {backgroundColor: palette.bgMuted, opacity: pressed ? 0.65 : 1},
                  ]}>
                  <Share2 size={16} color={palette.textPrimary} />
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="关闭源码查看"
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
                  placeholder="在当前模块中搜索关键字…"
                  placeholderTextColor={palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.searchInput, {color: palette.textPrimary}]}
                />
                {codeQuery.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="清空搜索"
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
                    命中 {filteredCode.totalMatches} 行
                  </Text>
                </View>
              ) : null}
            </View>

            {copiedBanner ? (
              <View style={[styles.viewerNotice, {backgroundColor: palette.successSoft}]}>
                <Text style={[styles.viewerNoticeText, {color: palette.success}]}>
                  已复制完整模块源码到剪贴板
                </Text>
              </View>
            ) : null}

            {filteredCode.isMinifiedBundle || filteredCode.truncatedLongLines > 0 ? (
              <View style={[styles.viewerNotice, {backgroundColor: palette.warningSoft}]}>
                <Text style={[styles.viewerNoticeText, {color: palette.warning}]}>
                  检测到超长压缩代码行，已启用安全截断预览（每行上限 500 字符）以保持流畅；可用上方关键字检索或右上角复制/分享全文。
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
                    {codeQuery.trim() ? '未找到匹配的代码行' : '该模块内容为空'}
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
                    展开更多（当前显示 {filteredCode.lines.length} / {filteredCode.totalMatches} 行）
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
            <Text style={[styles.dialogTitle, {color: palette.textPrimary}]}>克隆新建分支</Text>
            <Text style={[styles.dialogSubtitle, {color: palette.textSecondary}]}>
              源分支：{cloneSourceBranch} · 新分支名需为 1~30 字符且不含空白。
            </Text>

            <TextInput
              value={cloneNewName}
              onChangeText={setCloneNewName}
              placeholder="例如 release-v4"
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
                <Text style={[styles.dialogBtnText, {color: palette.textPrimary}]}>取消</Text>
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
                <Text style={[styles.dialogBtnText, {color: palette.accentText}]}>下一步</Text>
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
                      分支：{actionBranch.branch}
                    </Text>
                    <Text style={[styles.sheetSubtitle, {color: palette.textSecondary}]} numberOfLines={1}>
                      {[
                        actionBranch.activeWorld ? 'World 运行中' : null,
                        actionBranch.activeSim ? 'Sim 运行中' : null,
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
                          设为 World 运行分支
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
                          设为 Sim 运行分支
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
                      克隆此分支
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
                          {delGuard.ok ? '删除分支' : '删除分支（活跃分支不可删）'}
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
                  <Text style={[styles.sheetCancelText, {color: palette.accent}]}>取消</Text>
                </Pressable>
              </Pressable>
            ) : null}
          </SafeAreaView>
        </Pressable>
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
