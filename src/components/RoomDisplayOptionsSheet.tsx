import * as Haptics from 'expo-haptics';
import {RotateCcw, X} from 'lucide-react-native';
import React from 'react';
import {
  Modal,
  PixelRatio,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {
  formatEffectiveDpr,
  resolveEffectiveRoomRenderBudget,
} from '@core/room-render-policy';
import {AppIcon} from '@/components/AppIcon';
import {SegmentedControl} from '@/components/SegmentedControl';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {
  DEFAULT_LIVE_ROOM_LAYERS,
  type LiveRoomBooleanLayerKey,
  type LiveRoomLayerOptions,
  type RoomLightingMode,
  type RoomSwampTextureMode,
} from '@/stores/useLiveRoomStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

interface ToggleOptionItem {
  key: LiveRoomBooleanLayerKey;
  label: string;
  desc: string;
}

function isDefaultLayers(layers: LiveRoomLayerOptions): boolean {
  return (
    layers.showMySpawnNames === DEFAULT_LIVE_ROOM_LAYERS.showMySpawnNames &&
    layers.showMyCreepNames === DEFAULT_LIVE_ROOM_LAYERS.showMyCreepNames &&
    layers.showHostileSpawnNames === DEFAULT_LIVE_ROOM_LAYERS.showHostileSpawnNames &&
    layers.showHostileCreepNames === DEFAULT_LIVE_ROOM_LAYERS.showHostileCreepNames &&
    layers.showFlags === DEFAULT_LIVE_ROOM_LAYERS.showFlags &&
    layers.showFlagNames === DEFAULT_LIVE_ROOM_LAYERS.showFlagNames &&
    layers.showCreepSpeech === DEFAULT_LIVE_ROOM_LAYERS.showCreepSpeech &&
    layers.showDecorations === DEFAULT_LIVE_ROOM_LAYERS.showDecorations &&
    layers.visuals === DEFAULT_LIVE_ROOM_LAYERS.visuals &&
    layers.effects === DEFAULT_LIVE_ROOM_LAYERS.effects &&
    layers.grid === DEFAULT_LIVE_ROOM_LAYERS.grid &&
    layers.renderQuality === DEFAULT_LIVE_ROOM_LAYERS.renderQuality &&
    layers.showMetrics === DEFAULT_LIVE_ROOM_LAYERS.showMetrics &&
    layers.lighting === DEFAULT_LIVE_ROOM_LAYERS.lighting &&
    layers.swampTexture === DEFAULT_LIVE_ROOM_LAYERS.swampTexture
  );
}

export interface RoomDisplayOptionsSheetProps {
  visible: boolean;
  layers: LiveRoomLayerOptions;
  onToggleLayer: (key: LiveRoomBooleanLayerKey) => void;
  onSetRenderQuality: (quality: LiveRoomLayerOptions['renderQuality']) => void;
  onSetLighting: (mode: RoomLightingMode) => void;
  onSetSwampTexture: (mode: RoomSwampTextureMode) => void;
  onResetDefaults: () => void;
  onClose: () => void;
  extraBottomContent?: React.ReactNode;
}

export function RoomDisplayOptionsSheet({
  visible,
  layers,
  onToggleLayer,
  onSetRenderQuality,
  onSetLighting,
  onSetSwampTexture,
  onResetDefaults,
  onClose,
  extraBottomContent,
}: RoomDisplayOptionsSheetProps) {
  const {t} = useAppTranslation();
  const {palette, isDark} = useTheme();
  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;
  const isAtDefault = isDefaultLayers(layers);

  const qualityTiers = (['low', 'balanced', 'high'] as const).map(value => ({
    value,
    label: t(`components.roomDisplayOptions.quality.${value}` as const),
    budget: resolveEffectiveRoomRenderBudget(PixelRatio.get(), value),
  }));
  const qualityOptions = qualityTiers.map(({value, label}) => ({value, label}));
  const activeQualityBudget =
    qualityTiers.find(item => item.value === layers.renderQuality)?.budget ??
    resolveEffectiveRoomRenderBudget(PixelRatio.get(), layers.renderQuality);
  const activeQualityDpr = formatEffectiveDpr(activeQualityBudget.effectiveDpr);
  const activeQualityMeta =
    activeQualityBudget.liveFps === activeQualityBudget.interactiveFps
      ? t('components.roomDisplayOptions.qualityFpsSame', {
          dpr: activeQualityDpr,
          fps: activeQualityBudget.liveFps,
        })
      : t('components.roomDisplayOptions.qualityFpsSplit', {
          dpr: activeQualityDpr,
          liveFps: activeQualityBudget.liveFps,
          interactiveFps: activeQualityBudget.interactiveFps,
        });
  const activeQualityDesc =
    activeQualityBudget.quality === 'high'
      ? activeQualityBudget.sharesDprWithBalanced
        ? t('components.roomDisplayOptions.qualityDescHighSameDpr', {
            deviceDpr: formatEffectiveDpr(activeQualityBudget.deviceDpr),
            dpr: activeQualityDpr,
            liveFps: activeQualityBudget.liveFps,
          })
        : t('components.roomDisplayOptions.qualityDescHigh', {
            dpr: activeQualityDpr,
            liveFps: activeQualityBudget.liveFps,
          })
      : activeQualityBudget.quality === 'low'
        ? t('components.roomDisplayOptions.qualityDescLow', {
            dpr: activeQualityDpr,
            liveFps: activeQualityBudget.liveFps,
            interactiveFps: activeQualityBudget.interactiveFps,
          })
        : t('components.roomDisplayOptions.qualityDescBalanced', {
            dpr: activeQualityDpr,
            liveFps: activeQualityBudget.liveFps,
            interactiveFps: activeQualityBudget.interactiveFps,
          });
  const lightingOptions: ReadonlyArray<{value: RoomLightingMode; label: string}> = [
    {value: 'normal', label: t('components.roomDisplayOptions.lightingNormal')},
    {value: 'low', label: t('components.roomDisplayOptions.lightingLow')},
    {value: 'disabled', label: t('components.roomDisplayOptions.lightingDisabled')},
  ];

  const swampTextureOptions: ReadonlyArray<{value: RoomSwampTextureMode; label: string}> = [
    {value: 'animated', label: t('components.roomDisplayOptions.swampAnimated')},
    {value: 'static', label: t('components.roomDisplayOptions.swampStatic')},
    {value: 'disabled', label: t('components.roomDisplayOptions.swampDisabled')},
  ];

  const nameAndSpeechItems: ReadonlyArray<ToggleOptionItem> = [
    {
      key: 'showMySpawnNames',
      label: t('components.roomDisplayOptions.showMySpawnNames'),
      desc: t('components.roomDisplayOptions.showMySpawnNamesDesc'),
    },
    {
      key: 'showMyCreepNames',
      label: t('components.roomDisplayOptions.showMyCreepNames'),
      desc: t('components.roomDisplayOptions.showMyCreepNamesDesc'),
    },
    {
      key: 'showHostileSpawnNames',
      label: t('components.roomDisplayOptions.showHostileSpawnNames'),
      desc: t('components.roomDisplayOptions.showHostileSpawnNamesDesc'),
    },
    {
      key: 'showHostileCreepNames',
      label: t('components.roomDisplayOptions.showHostileCreepNames'),
      desc: t('components.roomDisplayOptions.showHostileCreepNamesDesc'),
    },
    {
      key: 'showFlags',
      label: t('components.roomDisplayOptions.showFlags'),
      desc: t('components.roomDisplayOptions.showFlagsDesc'),
    },
    {
      key: 'showFlagNames',
      label: t('components.roomDisplayOptions.showFlagNames'),
      desc: t('components.roomDisplayOptions.showFlagNamesDesc'),
    },
    {
      key: 'showCreepSpeech',
      label: t('components.roomDisplayOptions.showCreepSpeech'),
      desc: t('components.roomDisplayOptions.showCreepSpeechDesc'),
    },
  ];

  const tacticalOverlayItems: ReadonlyArray<ToggleOptionItem> = [
    {
      key: 'showMetrics',
      label: t('components.roomDisplayOptions.showMetrics'),
      desc: t('components.roomDisplayOptions.showMetricsDesc'),
    },
    {
      key: 'showDecorations',
      label: t('components.roomDisplayOptions.showDecorations'),
      desc: t('components.roomDisplayOptions.showDecorationsDesc'),
    },
    {
      key: 'visuals',
      label: t('components.roomDisplayOptions.visuals'),
      desc: t('components.roomDisplayOptions.visualsDesc'),
    },
    {
      key: 'effects',
      label: t('components.roomDisplayOptions.effects'),
      desc: t('components.roomDisplayOptions.effectsDesc'),
    },
    {
      key: 'grid',
      label: t('components.roomDisplayOptions.grid'),
      desc: t('components.roomDisplayOptions.gridDesc'),
    },
  ];

  const renderToggleGroup = (title: string, items: ReadonlyArray<ToggleOptionItem>) => (
    <View style={styles.sectionBlock}>
      <Text style={[styles.sectionTitle, {color: palette.textSecondary}]}>{title}</Text>
      <View
        style={[
          styles.groupedCard,
          {backgroundColor: cardBg, borderColor: palette.separator},
        ]}>
        {items.map((item, idx) => {
          const disabledFlagName = item.key === 'showFlagNames' && !layers.showFlags;
          return (
            <View
              key={item.key}
              style={[
                styles.toggleRow,
                idx > 0 && {
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: palette.separator,
                },
                disabledFlagName && styles.rowDimmed,
              ]}>
              <View style={styles.rowTextCol}>
                <Text style={[styles.rowLabel, {color: palette.textPrimary}]}>{item.label}</Text>
                <Text style={[styles.rowDesc, {color: palette.textSecondary}]}>{item.desc}</Text>
              </View>
              <Switch
                accessibilityLabel={item.label}
                disabled={disabledFlagName}
                value={layers[item.key]}
                onValueChange={() => {
                  void Haptics.selectionAsync();
                  onToggleLayer(item.key);
                }}
                trackColor={{false: palette.bgMuted, true: palette.accent}}
              />
            </View>
          );
        })}
      </View>
    </View>
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}>
      <SafeAreaView style={[styles.root, {backgroundColor: sheetBg}]} edges={['top', 'bottom']}>
        <View style={styles.grabberRow}>
          <View style={[styles.grabber, {backgroundColor: palette.grabber}]} />
        </View>

        <View style={styles.header}>
          <Text style={[styles.title, {color: palette.textPrimary}]}>
            {t('components.roomDisplayOptions.title')}
          </Text>
          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('components.roomDisplayOptions.resetA11y')}
              disabled={isAtDefault}
              onPress={() => {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                onResetDefaults();
              }}
              style={({pressed}) => [
                styles.resetBtn,
                {
                  backgroundColor: isDark ? palette.bgTertiary : palette.bgMuted,
                  opacity: isAtDefault ? 0.42 : pressed ? 0.72 : 1,
                },
              ]}>
              <AppIcon
                sf="arrow.counterclockwise"
                size={12}
                weight="semibold"
                color={palette.textSecondary}
                fallback={<RotateCcw size={12} color={palette.textSecondary} />}
              />
              <Text style={[styles.resetBtnText, {color: palette.textSecondary}]}>
                {t('components.roomDisplayOptions.resetBtn')}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('components.roomDisplayOptions.closeA11y')}
              onPress={onClose}
              hitSlop={8}
              style={({pressed}) => [
                styles.closeBtn,
                {
                  backgroundColor: isDark ? palette.bgTertiary : palette.bgMuted,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}>
              <AppIcon
                sf="xmark"
                size={14}
                weight="semibold"
                color={palette.textSecondary}
                fallback={<X size={16} color={palette.textSecondary} />}
              />
            </Pressable>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}>
          {/* 1. Rendering & Terrain Effects */}
          <View style={styles.sectionBlock}>
            <Text style={[styles.sectionTitle, {color: palette.textSecondary}]}>
              {t('components.roomDisplayOptions.sectionRendering')}
            </Text>
            <View
              style={[
                styles.groupedCard,
                {backgroundColor: cardBg, borderColor: palette.separator},
              ]}>
              <View style={styles.segmentRow}>
                <View style={styles.segmentHeader}>
                  <Text style={[styles.rowLabel, {color: palette.textPrimary}]}>
                    {t('components.roomDisplayOptions.renderQuality')}
                  </Text>
                  <Text style={[styles.segmentMeta, styles.segmentMetaMono, {color: palette.textSecondary}]}>
                    {activeQualityMeta}
                  </Text>
                </View>
                <SegmentedControl
                  size="compact"
                  options={qualityOptions}
                  value={layers.renderQuality}
                  onChange={onSetRenderQuality}
                />
                <View style={styles.qualityTierSpecsRow}>
                  {qualityTiers.map(({value, budget}) => {
                    const selected = value === layers.renderQuality;
                    return (
                      <Text
                        key={value}
                        numberOfLines={1}
                        style={[
                          styles.qualityTierSpec,
                          {
                            color: selected ? palette.accent : palette.textMuted,
                            fontWeight: selected ? '600' : '500',
                          },
                        ]}>
                        {t('components.roomDisplayOptions.qualityTierSpec', {
                          dpr: formatEffectiveDpr(budget.effectiveDpr),
                          liveFps: budget.liveFps,
                        })}
                      </Text>
                    );
                  })}
                </View>
                <Text style={[styles.rowDesc, {color: palette.textSecondary}]}>
                  {activeQualityDesc}
                </Text>
              </View>
              <View style={[styles.segmentRow, {
                borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.separator,
              }]}>
                <View style={styles.segmentHeader}>
                  <Text style={[styles.rowLabel, {color: palette.textPrimary}]}>
                    {t('components.roomDisplayOptions.lighting')}
                  </Text>
                  <Text style={[styles.segmentMeta, {color: palette.textSecondary}]}>
                    {layers.lighting === 'normal'
                      ? t('components.roomDisplayOptions.lightingNormalDesc')
                      : layers.lighting === 'low'
                        ? t('components.roomDisplayOptions.lightingLowDesc')
                        : t('components.roomDisplayOptions.lightingDisabledDesc')}
                  </Text>
                </View>
                <SegmentedControl
                  size="compact"
                  options={lightingOptions}
                  value={layers.lighting}
                  onChange={onSetLighting}
                />
              </View>

              <View
                style={[
                  styles.segmentRow,
                  {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: palette.separator,
                  },
                ]}>
                <View style={styles.segmentHeader}>
                  <Text style={[styles.rowLabel, {color: palette.textPrimary}]}>
                    {t('components.roomDisplayOptions.swampTexture')}
                  </Text>
                  <Text style={[styles.segmentMeta, {color: palette.textSecondary}]}>
                    {layers.swampTexture === 'animated'
                      ? t('components.roomDisplayOptions.swampAnimatedDesc')
                      : layers.swampTexture === 'static'
                        ? t('components.roomDisplayOptions.swampStaticDesc')
                        : t('components.roomDisplayOptions.swampDisabledDesc')}
                  </Text>
                </View>
                <SegmentedControl
                  size="compact"
                  options={swampTextureOptions}
                  value={layers.swampTexture}
                  onChange={onSetSwampTexture}
                />
              </View>
            </View>
          </View>

          {/* 2. Names & Speech */}
          {renderToggleGroup(t('components.roomDisplayOptions.sectionNames'), nameAndSpeechItems)}

          {/* 3. Tactical & Overlays */}
          {renderToggleGroup(
            t('components.roomDisplayOptions.sectionOverlays'),
            tacticalOverlayItems,
          )}

          {/* Optional screen-specific settings (e.g. WebGL/SVG engine switch on single room screen) */}
          {extraBottomContent}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  grabberRow: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 4,
  },
  grabber: {
    width: 38,
    height: 4.5,
    borderRadius: 3,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: 6,
    paddingBottom: 12,
    gap: 10,
  },
  title: {
    ...TYPOGRAPHY.headline,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    height: 30,
    borderRadius: RADIUS.pill,
  },
  resetBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.xxl,
    gap: 18,
  },
  sectionBlock: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 4,
    letterSpacing: 0.2,
  },
  groupedCard: {
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  segmentRow: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 9,
  },
  segmentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  segmentMeta: {
    fontSize: 12,
    flexShrink: 1,
    textAlign: 'right',
  },
  segmentMetaMono: {
    fontVariant: ['tabular-nums'],
  },
  qualityTierSpecsRow: {
    flexDirection: 'row',
    gap: 2,
    paddingHorizontal: 3,
  },
  qualityTierSpec: {
    flex: 1,
    fontSize: 11,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12,
  },
  rowDimmed: {
    opacity: 0.45,
  },
  rowTextCol: {
    flex: 1,
    gap: 2,
  },
  rowLabel: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  rowDesc: {
    fontSize: 12,
    lineHeight: 16,
  },
});
