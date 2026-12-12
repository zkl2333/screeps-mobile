import * as Haptics from 'expo-haptics';
import {Check, Layers, X} from 'lucide-react-native';
import React from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  getWorldMapDisplayModes,
  type WorldMapDisplayMode,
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
  const displayModes = React.useMemo(() => getWorldMapDisplayModes(locale, overview).filter(item => {
    const stat = parseHeatMode(item.id);
    return !stat || stat.period === current;
  }), [locale, overview, current]);
  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;
  const closeBtnBg = isDark ? palette.bgTertiary : palette.bgMuted;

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
          <Text style={[styles.subtitle, {color: palette.textSecondary}]}>
            {t('components.worldLayerSheet.subtitle')}
          </Text>

          {(['baseViews', 'heatViews'] as const).map(group => (
            <View key={group} style={styles.modeList}>
              <Text style={[styles.sectionTitle, {color: palette.textSecondary}]}>{t(`world.${group}`)}</Text>
              {group === 'heatViews' ? (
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
              ) : null}
              {displayModes.filter(item => !!parseHeatMode(item.id) === (group === 'heatViews')).map(item => {
                const active = item.id === displayMode;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityState={{selected: active}}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onSelectMode(item.id);
                      onClose();
                    }}
                    style={({pressed}) => [
                      styles.modeCard,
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

                    <Text style={[styles.modeDesc, {color: palette.textSecondary}]}>
                      {item.description}
                    </Text>

                    <View style={styles.legendRow}>
                      {item.legend.map(entry => (
                        <View
                          key={`${item.id}_${entry.label}`}
                          style={[styles.legendChip, {backgroundColor: palette.bgMuted}]}>
                          <View style={[styles.legendDot, {backgroundColor: entry.color}]} />
                          <Text style={[styles.legendText, {color: palette.textPrimary}]}>
                            {entry.label}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ))}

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
  subtitle: {
    ...TYPOGRAPHY.footnote,
    lineHeight: 19,
  },
  modeList: {
    gap: SPACING.md,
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
  legendChip: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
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
