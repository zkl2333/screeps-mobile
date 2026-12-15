import * as Haptics from 'expo-haptics';
import {useRouter} from 'expo-router';
import {ChevronLeft, RefreshCw} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {resolveAccountBucketKey} from '@core/account-buckets';
import {formatBytes} from '@core/format';
import {compareShardName} from '@core/shard-palette';
import {
  extractSppSummaryStats,
  normalizeSppSegmentNumber,
} from '@core/spp-panel';
import {AppIcon} from '@/components/AppIcon';
import {GroupedRow} from '@/components/GroupedRow';
import {GroupedSection} from '@/components/GroupedSection';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {setSharedActiveShard} from '@/stores/activeShard';
import {useAuthStore} from '@/stores/useAuthStore';
import {useConsoleStore} from '@/stores/useConsoleStore';
import {useMarketStore} from '@/stores/useMarketStore';
import {useOverviewStore} from '@/stores/useOverviewStore';
import {
  useSppPanelStore,
  type SppStoredSnapshot,
} from '@/stores/useSppPanelStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const DOCS_REPO_URL = 'https://github.com/zkl2333/screeps-panel-protocol';
const DOCS_ZH_URL = `${DOCS_REPO_URL}/blob/main/SPEC.zh-CN.md`;
const DOCS_EN_URL = `${DOCS_REPO_URL}/blob/main/SPEC.md`;

type DiagTone = 'success' | 'warning' | 'neutral';

interface TestDiagnostic {
  tone: DiagTone;
  title: string;
  summary: string | null;
  detail: string | null;
  ok: boolean;
  cached: boolean;
  warnings: number;
  skippedBlocks: number;
}

export default function BotPanelSettingsScreen() {
  const {palette} = useTheme();
  const {t, locale} = useAppTranslation();
  const router = useRouter();

  const mode = useAuthStore(s => s.mode);
  const serverUrl = useAuthStore(s => s.serverUrl);
  const token = useAuthStore(s => s.token);
  const activeProfileId = useAuthStore(s => s.activeProfileId);
  const defaultShard = useAuthStore(s => s.defaultShard);

  const enabled = useSppPanelStore(s => s.enabled);
  const segment = useSppPanelStore(s => s.segment);
  const setEnabled = useSppPanelStore(s => s.setEnabled);
  const setSegment = useSppPanelStore(s => s.setSegment);
  const testReadCurrentShard = useSppPanelStore(s => s.testReadCurrentShard);
  const setActiveTab = useSppPanelStore(s => s.setActiveTab);

  const overview = useOverviewStore(s => s.overview);
  const shardLiveStates = useConsoleStore(s => s.shardLiveStates);
  const sharedShard = useMarketStore(s => s.selectedShard);

  const accountKey = resolveAccountBucketKey(mode, activeProfileId);
  const fallbackShard = defaultShard || 'shard0';

  const [testShard, setTestShard] = useState(
    () => sharedShard?.trim() || fallbackShard,
  );
  useEffect(() => {
    const next = sharedShard?.trim();
    if (next) setTestShard(next);
  }, [sharedShard, activeProfileId, mode]);

  const [segmentDraft, setSegmentDraft] = useState(() => String(segment));
  useEffect(() => {
    if (normalizeSppSegmentNumber(segmentDraft) !== segment) {
      setSegmentDraft(String(segment));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountKey, segment]);
  const segmentDraftValid = normalizeSppSegmentNumber(segmentDraft) !== null;

  const availableShards = useMemo(() => {
    const names = new Set<string>();
    for (const shard of overview?.shards ?? []) names.add(shard);
    for (const info of overview?.shardInfos ?? []) names.add(info.name);
    for (const shard of Object.keys(overview?.account?.cpuShard ?? {})) names.add(shard);
    for (const shard of Object.keys(overview?.shardTimes ?? {})) names.add(shard);
    for (const live of shardLiveStates) names.add(live.shard);
    if (fallbackShard) names.add(fallbackShard);
    if (testShard) names.add(testShard);
    return [...names].sort(compareShardName);
  }, [fallbackShard, overview, shardLiveStates, testShard]);

  const currentTick = useMemo(() => {
    const fromOverview = overview?.shardTimes?.[testShard];
    if (typeof fromOverview === 'number' && Number.isFinite(fromOverview)) {
      return fromOverview;
    }
    const live = shardLiveStates.find(state => state.shard === testShard);
    return typeof live?.gameTick === 'number' && Number.isFinite(live.gameTick)
      ? live.gameTick
      : null;
  }, [overview?.shardTimes, shardLiveStates, testShard]);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<SppStoredSnapshot | null>(null);
  const testSeqRef = useRef(0);

  useEffect(() => {
    testSeqRef.current += 1;
    setTesting(false);
    setTestResult(null);
  }, [accountKey, segment, testShard]);

  const handleSegmentChange = useCallback(
    (text: string) => {
      const digits = text.replace(/[^\d]/g, '').slice(0, 3);
      setSegmentDraft(digits);
      const normalized = normalizeSppSegmentNumber(digits);
      if (normalized !== null && normalized !== segment) {
        void setSegment(normalized);
      }
    },
    [segment, setSegment],
  );

  const handleSelectTestShard = useCallback(
    (shard: string) => {
      if (shard === testShard) return;
      void Haptics.selectionAsync();
      setTestShard(shard);
      if (accountKey) {
        setSharedActiveShard(accountKey, shard, {manual: true});
      }
    },
    [accountKey, testShard],
  );

  const handleTestRead = useCallback(async () => {
    if (mode === 'unauthenticated') return;
    if (!segmentDraftValid) return;
    const seq = ++testSeqRef.current;
    setTesting(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const result = await testReadCurrentShard(
        {
          mode,
          profileId: activeProfileId,
          serverUrl,
          token: token ?? null,
          defaultShard,
          demoTick: currentTick,
          demoLocale: locale,
        },
        {shard: testShard},
      );
      if (seq !== testSeqRef.current) return;
      setTestResult(result);
    } finally {
      if (seq === testSeqRef.current) setTesting(false);
    }
  }, [
    activeProfileId,
    currentTick,
    defaultShard,
    locale,
    mode,
    serverUrl,
    segmentDraftValid,
    setTesting,
    testReadCurrentShard,
    testShard,
    token,
  ]);

  const diagnostic = useMemo<TestDiagnostic | null>(() => {
    if (!testResult) return null;
    const parse = testResult.parse;
    if (!parse && testResult.error) {
      return {
        tone: 'warning',
        title:
          testResult.errorStatus === 429
            ? t('spp.settings.statusRateLimited')
            : t('spp.settings.statusNetworkFailed'),
        summary: null,
        detail: testResult.error,
        ok: false,
        cached: false,
        warnings: 0,
        skippedBlocks: 0,
      };
    }
    if (!parse) return null;
    const cached = Boolean(testResult.error);
    if (parse.status === 'ok') {
      const stats = extractSppSummaryStats(parse.payload);
      return {
        tone: 'success',
        title: t('spp.settings.statusOk'),
        summary: t('spp.settings.summary', {
          cards: stats.cardCount,
          alerts: stats.alertCount,
          size: formatBytes(stats.bytes),
        }),
        detail: testResult.error
          ? t('spp.panel.refreshFailed', {message: testResult.error})
          : null,
        ok: true,
        cached,
        warnings: parse.warnings.length,
        skippedBlocks: parse.skippedUnknownBlocks,
      };
    }
    const title =
      parse.status === 'empty'
        ? t('spp.settings.statusEmpty', {segment: testResult.segment})
        : parse.status === 'too_large'
          ? t('spp.settings.statusTooLarge')
          : parse.status === 'invalid_json'
            ? t('spp.settings.statusInvalidJson')
            : parse.status === 'not_spp'
              ? t('spp.settings.statusNotSpp')
              : parse.status === 'unsupported_version'
                ? t('spp.settings.statusUnsupportedVersion')
                : t('spp.settings.statusInvalidPayload');
    return {
      tone: 'neutral',
      title,
      summary: null,
      detail: parse.errors[0]?.message ?? null,
      ok: false,
      cached,
      warnings: parse.warnings.length,
      skippedBlocks: parse.skippedUnknownBlocks,
    };
  }, [t, testResult]);

  const diagTone = useMemo(() => {
    if (!diagnostic) return {fg: palette.accent, bg: palette.accentSoft};
    if (diagnostic.tone === 'success') {
      return {fg: palette.success, bg: palette.successSoft};
    }
    if (diagnostic.tone === 'warning') {
      return {fg: palette.warning, bg: palette.warningSoft};
    }
    return {fg: palette.accent, bg: palette.accentSoft};
  }, [diagnostic, palette]);

  const handleGoToPanel = useCallback(() => {
    void Haptics.selectionAsync();
    setActiveTab('panel');
    router.dismissTo('/(tabs)');
  }, [router, setActiveTab]);

  const openExternal = useCallback(async (url: string) => {
    void Haptics.selectionAsync();
    try {
      await Linking.openURL(url);
    } catch {
      // Ignore external open failures.
    }
  }, []);

  return (
    <SafeAreaView style={[styles.container, {backgroundColor: palette.bgBase}]} edges={['top']}>
      <View style={styles.navBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('spp.settings.back')}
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
            {t('spp.settings.back')}
          </Text>
        </Pressable>
        <Text style={[styles.navTitle, {color: palette.textPrimary}]} numberOfLines={1}>
          {t('spp.settings.title')}
        </Text>
        <View style={styles.navSpacer} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled">
        <GroupedSection title={t('spp.settings.enableSectionTitle')}>
          <View style={styles.switchRow}>
            <View style={styles.switchTextCol}>
              <Text style={[styles.rowLabel, {color: palette.textPrimary}]}>
                {t('spp.settings.enableLabel')}
              </Text>
              <Text style={[styles.rowSubtitle, {color: palette.textSecondary}]}>
                {t('spp.settings.enableSubtitle')}
              </Text>
            </View>
            <Switch
              accessibilityLabel={t('spp.settings.enableLabel')}
              value={enabled}
              onValueChange={value => {
                void Haptics.selectionAsync();
                void setEnabled(value);
              }}
              trackColor={{false: palette.bgMuted, true: palette.accent}}
            />
          </View>
          {!enabled ? (
            <Text style={[styles.hintText, {color: palette.textMuted}]}>
              {t('spp.settings.notEnabledHint')}
            </Text>
          ) : null}
        </GroupedSection>

        <GroupedSection
          title={t('spp.settings.segmentSectionTitle')}
          footer={t('spp.settings.segmentPrivacy')}>
          <View style={styles.segmentRow}>
            <Text style={[styles.rowLabel, {color: palette.textPrimary}]}>
              {t('spp.settings.segmentLabel')}
            </Text>
            <TextInput
              accessibilityLabel={t('spp.settings.segmentLabel')}
              value={segmentDraft}
              onChangeText={handleSegmentChange}
              keyboardType="number-pad"
              maxLength={3}
              textContentType="none"
              autoComplete="off"
              importantForAutofill="no"
              placeholder={t('spp.settings.segmentPlaceholder')}
              placeholderTextColor={palette.textMuted}
              style={[
                styles.segmentInput,
                {
                  backgroundColor: palette.bgInput,
                  color: palette.textPrimary,
                  borderColor: segmentDraftValid ? palette.border : palette.warning,
                },
              ]}
            />
          </View>
          <Text
            style={[
              styles.hintText,
              styles.segmentHint,
              {color: segmentDraftValid ? palette.textMuted : palette.warning},
            ]}>
            {segmentDraftValid
              ? t('spp.settings.segmentHint')
              : t('spp.settings.segmentInvalid')}
          </Text>
        </GroupedSection>

        <GroupedSection
          title={t('spp.settings.testSectionTitle')}
          footer={t('spp.settings.testHint')}>
          <View style={styles.testBody}>
            {mode === 'demo' ? (
              <View style={[styles.demoBanner, {backgroundColor: palette.accentSoft}]}>
                <Text style={[styles.demoBannerText, {color: palette.accent}]}>
                  {t('spp.settings.demoNotice')}
                </Text>
              </View>
            ) : null}

            <Text style={[styles.fieldLabel, {color: palette.textSecondary}]}>
              {t('spp.settings.testShardLabel')}
            </Text>
            {availableShards.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.shardPills}>
                {availableShards.map(shard => {
                  const active = shard === testShard;
                  return (
                    <Pressable
                      key={shard}
                      accessibilityRole="button"
                      accessibilityState={{selected: active}}
                      accessibilityLabel={t('spp.panel.shardSwitcherA11y', {shard})}
                      onPress={() => handleSelectTestShard(shard)}
                      style={({pressed}) => [
                        styles.shardPill,
                        {
                          backgroundColor: active ? palette.accent : palette.bgMuted,
                          opacity: pressed ? 0.7 : 1,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.shardPillText,
                          {color: active ? palette.accentText : palette.textSecondary},
                        ]}
                        numberOfLines={1}>
                        {shard}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : (
              <Text style={[styles.singleShardText, {color: palette.textPrimary}]}>
                {testShard}
              </Text>
            )}

            <Pressable
              accessibilityRole="button"
              disabled={testing || mode === 'unauthenticated' || !segmentDraftValid}
              onPress={() => void handleTestRead()}
              style={({pressed}) => [
                styles.testBtn,
                {
                  backgroundColor: palette.accent,
                  opacity:
                    testing || mode === 'unauthenticated' || !segmentDraftValid
                      ? 0.55
                      : pressed
                        ? 0.8
                        : 1,
                },
              ]}>
              {testing ? (
                <ActivityIndicator size="small" color={palette.accentText} />
              ) : (
                <RefreshCw size={14} color={palette.accentText} />
              )}
              <Text style={[styles.testBtnText, {color: palette.accentText}]}>
                {testing ? t('spp.settings.testReading') : t('spp.settings.testButton')}
              </Text>
            </Pressable>

            {diagnostic ? (
              <View style={[styles.diagBox, {backgroundColor: diagTone.bg}]}>
                <Text style={[styles.diagTitle, {color: diagTone.fg}]}>
                  {diagnostic.summary
                    ? `${diagnostic.title} · ${diagnostic.summary}`
                    : diagnostic.title}
                </Text>
                {diagnostic.detail ? (
                  <Text style={[styles.diagDetail, {color: palette.textSecondary}]}>
                    {diagnostic.detail}
                  </Text>
                ) : null}
                {diagnostic.cached || diagnostic.warnings > 0 || diagnostic.skippedBlocks > 0 ? (
                  <View style={styles.diagChips}>
                    {diagnostic.cached ? (
                      <View style={[styles.diagChip, {backgroundColor: palette.warningSoft}]}>
                        <Text style={[styles.diagChipText, {color: palette.warning}]}>
                          {t('spp.settings.statusCached')}
                        </Text>
                      </View>
                    ) : null}
                    {diagnostic.warnings > 0 ? (
                      <View style={[styles.diagChip, {backgroundColor: palette.bgMuted}]}>
                        <Text style={[styles.diagChipText, {color: palette.textSecondary}]}>
                          {t('spp.settings.warnings', {count: diagnostic.warnings})}
                        </Text>
                      </View>
                    ) : null}
                    {diagnostic.skippedBlocks > 0 ? (
                      <View style={[styles.diagChip, {backgroundColor: palette.bgMuted}]}>
                        <Text style={[styles.diagChipText, {color: palette.textSecondary}]}>
                          {t('spp.settings.skippedBlocks', {
                            count: diagnostic.skippedBlocks,
                          })}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ) : null}
                {diagnostic.ok && enabled ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={handleGoToPanel}
                    style={({pressed}) => [
                      styles.goPanelBtn,
                      {backgroundColor: palette.accent, opacity: pressed ? 0.8 : 1},
                    ]}>
                    <Text style={[styles.goPanelBtnText, {color: palette.accentText}]}>
                      {t('spp.settings.goToPanel')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        </GroupedSection>

        <GroupedSection title={t('spp.settings.docsTitle')}>
          <Text style={[styles.docsDesc, {color: palette.textSecondary}]}>
            {t('spp.settings.docsDesc')}
          </Text>
          <GroupedRow
            label="GitHub"
            value="screeps-panel-protocol"
            showChevron
            onPress={() => void openExternal(DOCS_REPO_URL)}
          />
          <GroupedRow
            label={t('spp.settings.openDocsZh')}
            value="SPEC.zh-CN.md"
            showChevron
            onPress={() => void openExternal(DOCS_ZH_URL)}
          />
          <GroupedRow
            label={t('spp.settings.openDocsEn')}
            value="SPEC.md"
            showChevron
            isLast
            onPress={() => void openExternal(DOCS_EN_URL)}
          />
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
    flexShrink: 1,
  },
  navSpacer: {
    width: 68,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: 40,
    gap: SPACING.lg,
  },
  rowLabel: {
    ...TYPOGRAPHY.body,
  },
  rowSubtitle: {
    ...TYPOGRAPHY.footnote,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
  },
  switchTextCol: {
    flex: 1,
    gap: 3,
  },
  hintText: {
    ...TYPOGRAPHY.footnote,
    paddingHorizontal: SPACING.lg,
    paddingBottom: 12,
  },
  segmentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingTop: 12,
    paddingBottom: 10,
  },
  segmentInput: {
    width: 88,
    minHeight: 38,
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  segmentHint: {
    paddingBottom: 12,
  },
  testBody: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    gap: SPACING.sm,
  },
  demoBanner: {
    borderRadius: RADIUS.sm,
    borderCurve: 'continuous',
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
  },
  demoBannerText: {
    ...TYPOGRAPHY.footnote,
  },
  fieldLabel: {
    ...TYPOGRAPHY.caption,
    fontWeight: '600',
  },
  shardPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  shardPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  shardPillText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  singleShardText: {
    ...TYPOGRAPHY.subhead,
    fontWeight: '600',
  },
  testBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    marginTop: 2,
  },
  testBtnText: {
    ...TYPOGRAPHY.subhead,
    fontWeight: '600',
  },
  diagBox: {
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    padding: SPACING.md,
    gap: 6,
  },
  diagTitle: {
    ...TYPOGRAPHY.subhead,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  diagDetail: {
    ...TYPOGRAPHY.footnote,
  },
  diagChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  diagChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  diagChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  goPanelBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    marginTop: 2,
  },
  goPanelBtnText: {
    ...TYPOGRAPHY.footnote,
    fontWeight: '600',
  },
  docsDesc: {
    ...TYPOGRAPHY.footnote,
    paddingHorizontal: SPACING.lg,
    paddingTop: 12,
    paddingBottom: 8,
  },
});
