import * as Haptics from 'expo-haptics';
import {Check, ChevronDown, ChevronRight, Layers, X} from 'lucide-react-native';
import React from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  getWorldMapDisplayModes,
  isAdvancedWorldMapDisplayMode,
  partitionWorldMapDisplayModes,
  type WorldMapDisplayMode,
  type WorldMapDisplayModeMeta,
  type WorldMapPreferenceKey,
  type WorldMapPreferences,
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
  onTogglePreference?: (key: WorldMapPreferenceKey) => void;
  showDecorations?: boolean;
  onToggleDecorations?: () => void;
  onClose: () => void;
}

export function WorldMapLayerSheet({
  visible,
  overview,
  displayMode,
  onSelectMode,
  preferences,
  onTogglePreference,
  showDecorations,
  onToggleDecorations,
  onClose,
}: WorldMapLayerSheetProps) {
  const {t, locale} = useAppTranslation();
  const {palette, isDark} = useTheme();
  const heat = parseHeatMode(displayMode);
  const [period, setPeriod] = React.useState<HeatPeriod>(heat?.period ?? 8);
  const current = heat?.period ?? period;
  const advanced = isAdvancedWorldMapDisplayMode(displayMode);
  const [expanded, setExpanded] = React.useState(advanced);
  React.useLayoutEffect(() => {
    if (visible) setExpanded(advanced);
  }, [visible, advanced]);

  const {primary, extraBase, heat: heatViews} = React.useMemo(
    () => partitionWorldMapDisplayModes(getWorldMapDisplayModes(locale, overview)),
    [locale, overview],
  );
  const selectedAdvanced = (heat ? heatViews : extraBase).find(item => item.id === displayMode);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;
  const closeBtnBg = isDark ? palette.bgTertiary : palette.bgMuted;

  function renderMode(item: WorldMapDisplayModeMeta, compact = false) {
    const active = item.id === displayMode;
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

        {item.legend.length > 0 && (
          <View style={[styles.legendRow, compact && styles.compactLegendRow]}>
            {item.legend.map(entry => (
              <View
                key={`${item.id}_${entry.label}`}
                style={[
                  styles.legendChip,
                  compact && styles.compactLegendChip,
                  {backgroundColor: palette.bgMuted},
                ]}>
                <View
                  style={[
                    styles.legendDot,
                    {backgroundColor: entry.color},
                    entry.color === 'transparent' && {
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: palette.textMuted,
                    },
                  ]}
                />
                <Text
                  style={[
                    styles.legendText,
                    compact && styles.compactLegendText,
                    {color: palette.textPrimary},
                  ]}>
                  {entry.label}
                </Text>
              </View>
            ))}
          </View>
        )}
      </Pressable>
    );
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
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
              {t('world.primaryViews')}
            </Text>
            {primary.map(item => renderMode(item, true))}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{expanded}}
            accessibilityHint={t(expanded ? 'world.collapseAdvancedLayers' : 'world.expandAdvancedLayers')}
            onPress={() => {
              void Haptics.selectionAsync();
              setExpanded(value => !value);
            }}
            style={({pressed}) => [
              styles.modeCard,
              styles.modeTopRow,
              {backgroundColor: palette.bgMuted, opacity: pressed ? 0.75 : 1},
            ]}>
            <View style={styles.liveLayerTextCol}>
              <Text style={[styles.modeLabel, {color: palette.textPrimary}]}>
                {t('world.advancedLayers')}
              </Text>
              {!expanded && (
                <Text style={[styles.liveLayerDesc, {color: palette.textSecondary}]}>
                  {t('world.advancedLayersSummary')}
                </Text>
              )}
            </View>
            {selectedAdvanced && (
              <Text style={[styles.badge, {backgroundColor: palette.accent, color: palette.accentText}]}>
                {selectedAdvanced.shortLabel}
              </Text>
            )}
            <AppIcon
              sf={expanded ? 'chevron.down' : 'chevron.right'}
              size={15}
              color={palette.accent}
              fallback={<Chevron size={18} color={palette.accent} />}
            />
          </Pressable>

          {expanded && (
            <>
              <View style={styles.modeList}>
                <Text style={[styles.sectionTitle, {color: palette.textSecondary}]}>
                  {t('world.extraViews')}
                </Text>
                {extraBase.map(item => renderMode(item))}
              </View>
              <View style={styles.modeList}>
                <Text style={[styles.sectionTitle, {color: palette.textSecondary}]}>
                  {t('world.heatViews')}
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
                      <Text style={{color: value === current ? palette.accentText : palette.textPrimary}}>
                        {t(`world.periods.p${value}`)}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                {heatViews.filter(item => parseHeatMode(item.id)?.period === current).map(item => renderMode(item))}
              </View>
            </>
          )}

          {preferences && onTogglePreference ? (
            <View style={styles.liveLayerSection}>
              <Text style={[styles.sectionTitle, {color: palette.textSecondary}]}>
                {t('components.worldLayerSheet.preferencesSectionTitle')}
              </Text>
              <View
                style={[
                  styles.liveLayerCard,
                  {backgroundColor: cardBg, borderColor: palette.separator},
                ]}>
                <View style={styles.liveLayerRow}>
                  <View style={styles.liveLayerTextCol}>
                    <Text style={[styles.liveLayerLabel, {color: palette.textPrimary}]}>
                      {t('components.worldLayerSheet.showPlayerUnits')}
                    </Text>
                    <Text style={[styles.liveLayerDesc, {color: palette.textSecondary}]}>
                      {t('components.worldLayerSheet.showPlayerUnitsDesc')}
                    </Text>
                  </View>
                  <Switch
                    accessibilityLabel={t('components.worldLayerSheet.showPlayerUnits')}
                    value={preferences.showPlayerUnits}
                    onValueChange={() => {
                      void Haptics.selectionAsync();
                      onTogglePreference('showPlayerUnits');
                    }}
                    trackColor={{false: palette.bgMuted, true: palette.accent}}
                  />
                </View>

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
                    onValueChange={() => {
                      void Haptics.selectionAsync();
                      onTogglePreference('showMapVisuals');
                    }}
                    trackColor={{false: palette.bgMuted, true: palette.accent}}
                  />
                </View>

                <View style={[styles.rowSeparator, {backgroundColor: palette.separator}]} />

                <View style={styles.liveLayerRow}>
                  <View style={styles.liveLayerTextCol}>
                    <Text style={[styles.liveLayerLabel, {color: palette.textPrimary}]}>
                      {t('components.worldLayerSheet.highlightClaimableRooms')}
                    </Text>
                    <Text style={[styles.liveLayerDesc, {color: palette.textSecondary}]}>
                      {t('components.worldLayerSheet.highlightClaimableRoomsDesc')}
                    </Text>
                  </View>
                  <Switch
                    accessibilityLabel={t('components.worldLayerSheet.highlightClaimableRooms')}
                    value={preferences.highlightClaimableRooms}
                    onValueChange={() => {
                      void Haptics.selectionAsync();
                      onTogglePreference('highlightClaimableRooms');
                    }}
                    trackColor={{false: palette.bgMuted, true: palette.accent}}
                  />
                </View>
              </View>
            </View>
          ) : null}

          {showDecorations !== undefined && onToggleDecorations ? (
            <View style={styles.liveLayerSection}>
              <Text style={[styles.sectionTitle, {color: palette.textSecondary}]}>
                {t('components.worldLayerSheet.liveRoomSectionTitle')}
              </Text>
              <View
                style={[
                  styles.liveLayerCard,
                  {backgroundColor: cardBg, borderColor: palette.separator},
                ]}>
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
              </View>
            </View>
          ) : null}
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
  badge: {
    ...TYPOGRAPHY.footnote,
    maxWidth: '45%',
    borderRadius: RADIUS.md,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 4,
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
  periodRow: {flexDirection: 'row', borderRadius: 12, padding: 3},
  period: {flex: 1, alignItems: 'center', borderRadius: 10, paddingVertical: 10},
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
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingTop: 2,
  },
  compactLegendRow: {
    gap: 5,
    paddingTop: 0,
  },
  legendChip: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  compactLegendChip: {
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    flexShrink: 1,
    fontSize: 11,
    fontWeight: '600',
  },
  compactLegendText: {
    fontSize: 10.5,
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
});
