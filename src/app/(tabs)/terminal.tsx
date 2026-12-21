import {Plus, RefreshCw} from 'lucide-react-native';
import React, {useMemo, useRef, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {AppIcon} from '@/components/AppIcon';
import {BranchesView, type BranchesViewHandle} from '@/components/BranchesView';
import {
  ConsoleHeaderActions,
  ConsoleHeaderStatus,
  ConsoleView,
} from '@/components/ConsoleView';
import {SegmentedControl, type SegmentOption} from '@/components/SegmentedControl';
import {
  WebShortcutsView,
  type WebShortcutsViewHandle,
} from '@/components/WebShortcutsView';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useCodeBranchesStore} from '@/stores/useCodeBranchesStore';
import {useWebShortcutsStore} from '@/stores/useWebShortcutsStore';
import {SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

type TerminalTabKey = 'console' | 'branches' | 'web';

export default function TerminalScreen() {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const [activeTab, setActiveTab] = useState<TerminalTabKey>('console');
  const branchesRef = useRef<BranchesViewHandle | null>(null);
  const webShortcutsRef = useRef<WebShortcutsViewHandle | null>(null);

  const branchesCount = useCodeBranchesStore(s => s.branches.length);
  const branchesBusy = useCodeBranchesStore(s => s.branchesLoading || s.branchesRefreshing);
  const branchesMutating = useCodeBranchesStore(s => s.mutating);
  const shortcutsReady = useWebShortcutsStore(s => s.loaded && !s.saving);

  const options = useMemo<ReadonlyArray<SegmentOption<TerminalTabKey>>>(
    () => [
      {value: 'console', label: t('screens.terminal.segments.console')},
      {value: 'branches', label: t('screens.terminal.segments.branches')},
      {value: 'web', label: t('screens.terminal.segments.web')},
    ],
    [t],
  );

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={styles.titleLeft}>
            <Text style={[styles.compactTitle, {color: palette.textPrimary}]} numberOfLines={1}>
              {t('screens.terminal.title')}
            </Text>
            {activeTab === 'console' ? <ConsoleHeaderStatus /> : null}
          </View>

          {activeTab === 'console' ? (
            <ConsoleHeaderActions />
          ) : activeTab === 'branches' ? (
            <View style={styles.headerActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('screens.branches.cloneNewA11y')}
                disabled={branchesCount === 0 || branchesMutating}
                onPress={() => branchesRef.current?.openClone()}
                hitSlop={4}
                style={({pressed}) => [
                  styles.iconBtn,
                  {
                    backgroundColor: palette.accentSoft,
                    opacity: branchesCount === 0 || branchesMutating ? 0.45 : pressed ? 0.7 : 1,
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
                onPress={() => branchesRef.current?.refresh()}
                hitSlop={4}
                style={({pressed}) => [
                  styles.iconBtn,
                  {backgroundColor: palette.bgMuted, opacity: pressed ? 0.7 : 1},
                ]}>
                {branchesBusy ? (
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
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('screens.shortcuts.add')}
              disabled={!shortcutsReady}
              onPress={() => webShortcutsRef.current?.openAdd()}
              hitSlop={4}
              style={({pressed}) => [
                styles.iconBtn,
                {
                  backgroundColor: palette.accentSoft,
                  opacity: !shortcutsReady ? 0.45 : pressed ? 0.7 : 1,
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
          )}
        </View>

        <SegmentedControl<TerminalTabKey>
          options={options}
          value={activeTab}
          onChange={setActiveTab}
          size="compact"
        />
      </View>

      <View style={styles.body}>
        {activeTab === 'console' ? (
          <ConsoleView embedded />
        ) : activeTab === 'branches' ? (
          <BranchesView ref={branchesRef} embedded />
        ) : (
          <WebShortcutsView ref={webShortcutsRef} embedded />
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 2,
    paddingBottom: SPACING.xs,
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    minHeight: 32,
  },
  titleLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactTitle: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.35,
  },
  body: {
    flex: 1,
  },
});
