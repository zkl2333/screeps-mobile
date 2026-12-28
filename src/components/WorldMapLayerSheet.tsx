import * as Haptics from 'expo-haptics';
import {Check, ChevronRight, Layers, X} from 'lucide-react-native';
import React from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  TERMINAL_ISLAND_PALETTE,
  TERMINAL_MAIN_NETWORK_COLOR,
} from '@core/terminal-network';
import {
  getWorldMapDisplayModes,
  partitionWorldMapDisplayModes,
  type WorldMapDisplayMode,
  type WorldMapDisplayModeMeta,
  type WorldMapHighlightMode,
  type WorldMapPreferenceKey,
  type WorldMapPreferences,
  type WorldMapUnitsColorMode,
} from '@core/world-map';
import {composeHeatMode, heatPeriods, parseHeatMode, type HeatPeriod} from '@core/world-map-stats';
import {AppIcon} from '@/components/AppIcon';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

export interface WorldMapLayerSheetProps {
  visible: boolean;
  overview?: boolean;
  displayMode: WorldMapDisplayMode;
  onSelectMode: (mode: WorldMapDisplayMode) => void;
  preferences?: WorldMapPreferences;
  onSetPreference?: <K extends WorldMapPreferenceKey>(key: K, value: WorldMapPreferences[K]) => void;
  onTogglePreference?: (key: WorldMapPreferenceKey) => void;
  showDecorations?: boolean;
  onToggleDecorations?: () => void;
  onOpenRecentPvp?: () => void;
  onClose: () => void;
}

const UNITS_COLOR_OPTIONS: readonly WorldMapUnitsColorMode[] = ['badge', 'classic'];
const HIGHLIGHT_OPTIONS: readonly WorldMapHighlightMode[] = ['none', 'claimable', 'power'];

export function WorldMapLayerSheet({
  visible,
  overview,
  displayMode,
  onSelectMode,
  preferences,
  onSetPreference,
  onTogglePreference,
  showDecorations,
  onToggleDecorations,
  onOpenRecentPvp,
  onClose,
}: WorldMapLayerSheetProps) {
  const {t, locale} = useAppTranslation();
  const {palette, isDark} = useTheme();
  const heat = parseHeatMode(displayMode);
  const [period, setPeriod] = React.useState<HeatPeriod>(heat?.period ?? 8);
  React.useEffect(() => {
    if (heat?.period) setPeriod(heat.period);
  }, [heat?.period]);
  const current = heat?.period ?? period;

  const {base: baseViews, heat: heatViews} = React.useMemo(
    () => partitionWorldMapDisplayModes(getWorldMapDisplayModes(locale, overview)),
    [locale, overview],
  );
  const visibleHeatViews = React.useMemo(
    () => heatViews.filter(item => parseHeatMode(item.id)?.period === current),
    [heatViews, current],
  );

  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;
  const closeBtnBg = isDark ? palette.bgTertiary : palette.bgMuted;

  function updatePreference<K extends WorldMapPreferenceKey>(
    key: K,
    value: WorldMapPreferences[K],
  ) {
    if (onSetPreference) {
      onSetPreference(key, value);
      return;
    }
    if (onTogglePreference && typeof value === 'boolean') {
      onTogglePreference(key);
    }
  }

  function renderMode(item: WorldMapDisplayModeMeta, compact = false) {
    const active = item.id === displayMode;
    const isPvpLayer = parseHeatMode(item.id)?.metric === 'pvpDamage';
    return (
      <Pressable
        key={item.id}
        accessibilityRole="button"
        accessibilityHint={compact ? item.description : undefined}
        accessibilityState={{selected: active}}
        onPress={() => {
          void Haptics.selectionAsync();
          onSelectMode(item.id);
          onClose();
        }}
        style={({pressed}) => [
          styles.modeCard,
          compact && styles.compactCard,
          {
            backgroundColor: cardBg,
            borderColor: active ? palette.accent : palette.separator,
            borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
            opacity: pressed ? 0.8 : 1,
          },
        ]}>
        <View style={styles.modeTopRow}>
          <View style={styles.modeTitleWrap}>
            <Text style={[styles.modeLabel, {color: palette.textPrimary}]}>
              {item.label}
            </Text>
          </View>
          {isPvpLayer && onOpenRecentPvp ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={6}
              onPress={e => {
                e.stopPropagation();
                void Haptics.selectionAsync();
                onClose();
                onOpenRecentPvp();
              }}
              style={({pressed}) => [
                styles.pvpJumpPill,
                {backgroundColor: palette.accentSoft, opacity: pressed ? 0.72 : 1},
              ]}>
              <Text style={[styles.pvpJumpPillText, {color: palette.accent}]}>
                {t('world.recentPvpLink')}
              </Text>
              <ChevronRight size={12} color={palette.accent} />
            </Pressable>
          ) : null}
          {active ? (
            <View style={[styles.checkCircle, {backgroundColor: palette.accent}]}>
              <AppIcon
                sf="checkmark"
                size={13}
                weight="bold"
                color={palette.accentText}
                fallback={<Check size={14} color={palette.accentText} />}
              />
            </View>
          ) : null}
        </View>

        {!compact && (
          <Text style={[styles.modeDesc, {color: palette.textSecondary}]}>
            {item.description}
          </Text>
        )}

        {!compact && item.id === 'terminal0' ? (
          <View style={styles.terminalLegendRow}>
            <View style={styles.terminalLegendItem}>
              <View style={[styles.terminalLegendLine, {backgroundColor: TERMINAL_MAIN_NETWORK_COLOR}]} />
              <Text style={[styles.terminalLegendLabel, {color: palette.textSecondary}]}>
                {t('world.terminalLegend.main')}
              </Text>
            </View>
            <View style={styles.terminalLegendItem}>
              <View style={styles.terminalLegendLineGroup}>
                <View style={[styles.terminalLegendLineShort, {backgroundColor: TERMINAL_ISLAND_PALETTE[0]}]} />
                <View style={[styles.terminalLegendLineShort, {backgroundColor: TERMINAL_ISLAND_PALETTE[1]}]} />
                <View style={[styles.terminalLegendLineShort, {backgroundColor: TERMINAL_ISLAND_PALETTE[2]}]} />
              </View>
              <Text style={[styles.terminalLegendLabel, {color: palette.textSecondary}]}>
                {t('world.terminalLegend.island')}
              </Text>
            </View>
            <Text style={[styles.terminalLegendScope, {color: palette.textMuted}]}>
              · {t('world.terminalLegend.loadedScope')}
            </Text>
          </View>
        ) : null}
      </Pressable>
    );
  }

  function renderPreferenceSection() {
    const hasPrefs = Boolean(preferences && (onSetPreference || onTogglePreference));
    const hasDecorations = showDecorations !== undefined && Boolean(onToggleDecorations);
    if (!hasPrefs && !hasDecorations) return null;

    return (
      <View style={styles.liveLayerSection}>
        <Text style={[styles.sectionTitle, {color: palette.textSecondary}]}>
          {t('components.worldLayerSheet.preferencesSectionTitle')}
        </Text>
        <View
          style={[
            styles.liveLayerCard,
            {backgroundColor: cardBg, borderColor: palette.separator},
          ]}>
          {hasPrefs && preferences ? (
            <>
              <View style={styles.liveLayerRow}>
                <View style={styles.liveLayerTextCol}>
                  <Text style={[styles.liveLayerLabel, {color: palette.textPrimary}]}>
                    {t('components.worldLayerSheet.showRoomObjects')}
                  </Text>
                  <Text style={[styles.liveLayerDesc, {color: palette.textSecondary}]}>
                    {t('components.worldLayerSheet.showRoomObjectsDesc')}
                  </Text>
                </View>
                <Switch
                  accessibilityLabel={t('components.worldLayerSheet.showRoomObjects')}
                  value={preferences.showPlayerUnits}
                  onValueChange={nextValue => {
                    void Haptics.selectionAsync();
                    updatePreference('showPlayerUnits', nextValue);
                  }}
                  trackColor={{false: palette.bgMuted, true: palette.accent}}
                />
              </View>

              {preferences.showPlayerUnits ? (
                <View style={styles.subSegmentBlock}>
                  <Text style={[styles.subSegmentLabel, {color: palette.textSecondary}]}>
                    {t('components.worldLayerSheet.unitsColorMode')}
                  </Text>
                  <View style={[styles.segmentedTrack, {backgroundColor: palette.bgMuted}]}>
                    {UNITS_COLOR_OPTIONS.map(option => {
                      const selected = preferences.unitsColorMode === option;
                      const labelKey =
                        option === 'badge'
                          ? 'components.worldLayerSheet.unitsColorBadge'
                          : 'components.worldLayerSheet.unitsColorClassic';
                      return (
                        <Pressable
                          key={option}
                          accessibilityRole="button"
                          accessibilityState={{selected}}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            updatePreference('unitsColorMode', option);
                          }}
                          style={[
                            styles.segmentedOption,
                            selected && {backgroundColor: palette.accent},
                          ]}>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.segmentedText,
                              {color: selected ? palette.accentText : palette.textPrimary},
                            ]}>
                            {t(labelKey)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} />

              <View style={styles.liveLayerRow}>
                <View style={styles.liveLayerTextCol}>
                  <Text style={[styles.liveLayerLabel, {color: palette.textPrimary}]}>
                    {t('components.worldLayerSheet.showMapVisuals')}
                  </Text>
                  <Text style={[styles.liveLayerDesc, {color: palette.textSecondary}]}>
                    {t('components.worldLayerSheet.showMapVisualsDesc')}
                  </Text>
                </View>
                <Switch
                  accessibilityLabel={t('components.worldLayerSheet.showMapVisuals')}
                  value={preferences.showMapVisuals}
                  onValueChange={nextValue => {
                    void Haptics.selectionAsync();
                    updatePreference('showMapVisuals', nextValue);
                  }}
                  trackColor={{false: palette.bgMuted, true: palette.accent}}
                />
              </View>

              <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} />

              <View style={styles.liveLayerRow}>
                <View style={styles.liveLayerTextCol}>
                  <Text style={[styles.liveLayerLabel, {color: palette.textPrimary}]}>
                    {t('components.worldLayerSheet.showZones')}
                  </Text>
                  <Text style={[styles.liveLayerDesc, {color: palette.textSecondary}]}>
                    {t('components.worldLayerSheet.showZonesDesc')}
                  </Text>
                </View>
                <Switch
                  accessibilityLabel={t('components.worldLayerSheet.showZones')}
                  value={preferences.showZones}
                  onValueChange={nextValue => {
                    void Haptics.selectionAsync();
                    updatePreference('showZones', nextValue);
                  }}
                  trackColor={{false: palette.bgMuted, true: palette.accent}}
                />
              </View>

              <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} />

              <View style={styles.highlightBlock}>
                <View style={styles.liveLayerTextCol}>
                  <Text style={[styles.liveLayerLabel, {color: palette.textPrimary}]}>
                    {t('components.worldLayerSheet.highlightMode')}
                  </Text>
                  <Text style={[styles.liveLayerDesc, {color: palette.textSecondary}]}>
                    {t('components.worldLayerSheet.highlightModeDesc')}
                  </Text>
                </View>
                <View style={[styles.segmentedTrack, {backgroundColor: palette.bgMuted}]}>
                  {HIGHLIGHT_OPTIONS.map(option => {
                    const selected = preferences.highlightMode === option;
                    const labelKey =
                      option === 'claimable'
                        ? 'components.worldLayerSheet.highlightClaimable'
                        : option === 'power'
                          ? 'components.worldLayerSheet.highlightPower'
                          : 'components.worldLayerSheet.highlightNone';
                    return (
                      <Pressable
                        key={option}
                        accessibilityRole="button"
                        accessibilityState={{selected}}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          updatePreference('highlightMode', option);
                        }}
                        style={[
                          styles.segmentedOption,
                          selected && {backgroundColor: palette.accent},
                        ]}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.segmentedText,
                            {color: selected ? palette.accentText : palette.textPrimary},
                          ]}>
                          {t(labelKey)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </>
          ) : null}

          {hasPrefs && hasDecorations ? (
            <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} />
          ) : null}

          {hasDecorations && onToggleDecorations ? (
            <View style={styles.liveLayerRow}>
              <View style={styles.liveLayerTextCol}>
                <Text style={[styles.liveLayerLabel, {color: palette.textPrimary}]}>
                  {t('components.worldLayerSheet.showDecorations')}
                </Text>
                <Text style={[styles.liveLayerDesc, {color: palette.textSecondary}]}>
                  {t('components.worldLayerSheet.showDecorationsDesc')}
                </Text>
              </View>
              <Switch
                accessibilityLabel={t('components.worldLayerSheet.showDecorations')}
                value={showDecorations}
                onValueChange={() => {
                  void Haptics.selectionAsync();
                  onToggleDecorations();
                }}
                trackColor={{false: palette.bgMuted, true: palette.accent}}
              />
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}>
      <SafeAreaView style={[styles.container, {backgroundColor: sheetBg}]} edges={['top', 'bottom']}>
        <View style={styles.grabberRow}>
          <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
        </View>

        <View style={styles.header}>
          <View style={styles.headerTitleRow}>
            <AppIcon
              sf="square.3.layers.3d"
              size={18}
              color={palette.accent}
              fallback={<Layers size={18} color={palette.accent} />}
            />
            <Text style={[styles.headerTitle, {color: palette.textPrimary}]}>
              {t('components.worldLayerSheet.title')}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.worldLayerSheet.closeA11y')}
            onPress={onClose}
            hitSlop={8}
            style={({pressed}) => [
              styles.closeBtn,
              {backgroundColor: closeBtnBg, opacity: pressed ? 0.72 : 1},
            ]}>
            <AppIcon
              sf="xmark"
              size={15}
              weight="semibold"
              color={palette.textSecondary}
              fallback={<X size={17} color={palette.textSecondary} />}
            />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.modeList}>
            <Text style={[styles.sectionTitle, {color: palette.textSecondary}]}>
              {t('world.baseViews')}
            </Text>
            {baseViews.map(item => renderMode(item, false))}
          </View>

          <View style={styles.modeList}>
            <Text style={[styles.sectionTitle, {color: palette.textSecondary}]}>
              {t('world.statViews')}
            </Text>
            <View style={[styles.periodRow, {backgroundColor: palette.bgMuted}]}>
              {heatPeriods.map(value => (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{selected: value === current}}
                  style={[styles.period, value === current && {backgroundColor: palette.accent}]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setPeriod(value);
                    if (heat) onSelectMode(composeHeatMode(heat.metric, value));
                  }}>
                  <Text
                    style={{
                      fontWeight: '600',
                      color: value === current ? palette.accentText : palette.textPrimary,
                    }}>
                    {t(`world.periods.p${value}`)}
                  </Text>
                </Pressable>
              ))}
            </View>
            {visibleHeatViews.map(item => renderMode(item, true))}
          </View>

          {renderPreferenceSection()}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  grabberRow: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 2,
  },
  grabber: {
    width: 36,
    height: 5,
    borderRadius: 2.5,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    ...TYPOGRAPHY.headline,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: 36,
    gap: SPACING.md,
  },
  modeList: {
    gap: SPACING.sm,
  },
  compactCard: {
    minHeight: 46,
    justifyContent: 'center',
    paddingVertical: SPACING.sm,
  },
  modeCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACING.md,
    gap: 8,
  },
  modeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  modeTitleWrap: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    flex: 1,
  },
  modeLabel: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: '700',
  },
  periodRow: {
    flexDirection: 'row',
    borderRadius: 12,
    padding: 3,
  },
  period: {
    flex: 1,
    alignItems: 'center',
    borderRadius: 10,
    paddingVertical: 10,
  },
  checkCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeDesc: {
    ...TYPOGRAPHY.footnote,
  },
  terminalLegendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    paddingTop: 2,
  },
  terminalLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  terminalLegendLineGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  terminalLegendLine: {
    width: 12,
    height: 3,
    borderRadius: 1.5,
  },
  terminalLegendLineShort: {
    width: 7,
    height: 3,
    borderRadius: 1.5,
  },
  terminalLegendLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  terminalLegendScope: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  liveLayerSection: {
    gap: 8,
    paddingTop: 4,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 4,
    letterSpacing: 0.2,
  },
  liveLayerCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  liveLayerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  subSegmentBlock: {
    paddingHorizontal: 14,
    paddingBottom: 12,
    gap: 6,
  },
  subSegmentLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  highlightBlock: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  segmentedTrack: {
    flexDirection: 'row',
    borderRadius: 10,
    padding: 3,
    gap: 3,
  },
  segmentedOption: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  segmentedText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  rowSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 14,
  },
  liveLayerTextCol: {
    flex: 1,
    gap: 2,
  },
  liveLayerLabel: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  liveLayerDesc: {
    fontSize: 12,
    lineHeight: 16,
  },
  pvpJumpPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    flexShrink: 0,
  },
  pvpJumpPillText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
});
