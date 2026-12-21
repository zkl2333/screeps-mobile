import React, {useMemo, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {BranchesView} from '@/components/BranchesView';
import {ConsoleView} from '@/components/ConsoleView';
import {SegmentedControl, type SegmentOption} from '@/components/SegmentedControl';
import {WebShortcutsView} from '@/components/WebShortcutsView';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

type TerminalTabKey = 'console' | 'branches' | 'web';

export default function TerminalScreen() {
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const [activeTab, setActiveTab] = useState<TerminalTabKey>('console');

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
        <Text style={[styles.compactTitle, {color: palette.textPrimary}]} numberOfLines={1}>
          {t('screens.terminal.title')}
        </Text>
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
          <BranchesView embedded />
        ) : (
          <WebShortcutsView embedded />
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
  compactTitle: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.35,
  },
  body: {
    flex: 1,
  },
});
