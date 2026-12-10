import * as Haptics from 'expo-haptics';
import {RotateCcw, X} from 'lucide-react-native';
import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {AppIcon} from '@/components/AppIcon';
import {SegmentedControl} from '@/components/SegmentedControl';
import {
  DEFAULT_LIVE_ROOM_LAYERS,
  type LiveRoomBooleanLayerKey,
  type LiveRoomLayerOptions,
  type RoomLightingMode,
  type RoomSwampTextureMode,
} from '@/stores/useLiveRoomStore';
import {RADIUS, SPACING, TYPOGRAPHY} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const LIGHTING_OPTIONS: ReadonlyArray<{value: RoomLightingMode; label: string}> = [
  {value: 'normal', label: '正常'},
  {value: 'low', label: '低'},
  {value: 'disabled', label: '关闭'},
];

const SWAMP_TEXTURE_OPTIONS: ReadonlyArray<{value: RoomSwampTextureMode; label: string}> = [
  {value: 'animated', label: '动态'},
  {value: 'static', label: '静态'},
  {value: 'disabled', label: '关闭'},
];

interface ToggleOptionItem {
  key: LiveRoomBooleanLayerKey;
  label: string;
  desc: string;
}

const NAME_AND_SPEECH_ITEMS: ReadonlyArray<ToggleOptionItem> = [
  {
    key: 'showMyNames',
    label: '显示己方名称',
    desc: '在画布上显示己方 creep、power creep 与母巢名称',
  },
  {
    key: 'showHostileNames',
    label: '显示敌方名称',
    desc: '显示敌方玩家名、Invader 与 Source Keeper 名称',
  },
  {
    key: 'showFlags',
    label: '显示旗帜（flag）',
    desc: '在房间中渲染己方与场景旗帜标记',
  },
  {
    key: 'showFlagNames',
    label: '显示旗帜名称',
    desc: '在旗帜下方展示对应的旗帜名称标签',
  },
  {
    key: 'showCreepSpeech',
    label: '显示 creep 的对话气泡',
    desc: '显示 creep 通过 say 发出的公开或己方对话气泡',
  },
];

const TACTICAL_OVERLAY_ITEMS: ReadonlyArray<ToggleOptionItem> = [
  {
    key: 'visuals',
    label: '显示房间视觉效果（RoomVisual）',
    desc: '显示脚本绘制的图形、圈选与文本注释',
  },
  {
    key: 'effects',
    label: '显示动作射线与特效',
    desc: '显示攻击激光、治疗、建造、维修与升级光束',
  },
  {
    key: 'grid',
    label: '50×50 坐标网格',
    desc: '叠加细网格线辅助查看精确格子坐标',
  },
];

function isDefaultLayers(layers: LiveRoomLayerOptions): boolean {
  return (
    layers.showMyNames === DEFAULT_LIVE_ROOM_LAYERS.showMyNames &&
    layers.showHostileNames === DEFAULT_LIVE_ROOM_LAYERS.showHostileNames &&
    layers.showFlags === DEFAULT_LIVE_ROOM_LAYERS.showFlags &&
    layers.showFlagNames === DEFAULT_LIVE_ROOM_LAYERS.showFlagNames &&
    layers.showCreepSpeech === DEFAULT_LIVE_ROOM_LAYERS.showCreepSpeech &&
    layers.visuals === DEFAULT_LIVE_ROOM_LAYERS.visuals &&
    layers.effects === DEFAULT_LIVE_ROOM_LAYERS.effects &&
    layers.grid === DEFAULT_LIVE_ROOM_LAYERS.grid &&
    layers.lighting === DEFAULT_LIVE_ROOM_LAYERS.lighting &&
    layers.swampTexture === DEFAULT_LIVE_ROOM_LAYERS.swampTexture
  );
}

export interface RoomDisplayOptionsSheetProps {
  visible: boolean;
  layers: LiveRoomLayerOptions;
  onToggleLayer: (key: LiveRoomBooleanLayerKey) => void;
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
  onSetLighting,
  onSetSwampTexture,
  onResetDefaults,
  onClose,
  extraBottomContent,
}: RoomDisplayOptionsSheetProps) {
  const {palette, isDark} = useTheme();
  const sheetBg = isDark ? palette.bgElevated : palette.bgBase;
  const cardBg = isDark ? palette.bgTertiary : palette.bgCard;
  const isAtDefault = isDefaultLayers(layers);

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
          <Text style={[styles.title, {color: palette.textPrimary}]}>显示设置</Text>
          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="恢复官方默认显示设置"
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
              <Text style={[styles.resetBtnText, {color: palette.textSecondary}]}>恢复官方默认</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭显示设置"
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
              渲染与地形效果
            </Text>
            <View
              style={[
                styles.groupedCard,
                {backgroundColor: cardBg, borderColor: palette.separator},
              ]}>
              <View style={styles.segmentRow}>
                <View style={styles.segmentHeader}>
                  <Text style={[styles.rowLabel, {color: palette.textPrimary}]}>光照</Text>
                  <Text style={[styles.segmentMeta, {color: palette.textSecondary}]}>
                    {layers.lighting === 'normal'
                      ? '完整光影与环境发光'
                      : layers.lighting === 'low'
                        ? '柔和低对比光影'
                        : '关闭光影（高对比平坦亮度）'}
                  </Text>
                </View>
                <SegmentedControl
                  size="compact"
                  options={LIGHTING_OPTIONS}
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
                  <Text style={[styles.rowLabel, {color: palette.textPrimary}]}>沼泽纹理</Text>
                  <Text style={[styles.segmentMeta, {color: palette.textSecondary}]}>
                    {layers.swampTexture === 'animated'
                      ? '官方动态流动噪声纹理'
                      : layers.swampTexture === 'static'
                        ? '静态沼泽纹理（省电）'
                        : '纯色沼泽（极致性能）'}
                  </Text>
                </View>
                <SegmentedControl
                  size="compact"
                  options={SWAMP_TEXTURE_OPTIONS}
                  value={layers.swampTexture}
                  onChange={onSetSwampTexture}
                />
              </View>
            </View>
          </View>

          {/* 2. Names & Speech */}
          {renderToggleGroup('名称与气泡', NAME_AND_SPEECH_ITEMS)}

          {/* 3. Tactical & Overlays */}
          {renderToggleGroup('战术与叠加层', TACTICAL_OVERLAY_ITEMS)}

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
