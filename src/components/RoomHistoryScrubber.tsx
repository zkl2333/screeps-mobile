import {GlassView, isLiquidGlassAvailable} from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Clock,
  Pause,
  Play,
  X,
} from 'lucide-react-native';
import React, {useCallback, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type GestureResponderEvent,
} from 'react-native';

import {formatNumber} from '@core/format';
import {
  formatEditableNumberDisplay,
  reconcileNumericInputChange,
} from '@core/market-number-input';
import {estimateHistoryFrameTimestamp, HISTORY_CHUNK_SIZE} from '@core/room-history';
import {AppIcon} from '@/components/AppIcon';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import type {HistoryPlaybackSpeed} from '@/stores/useRoomHistoryStore';
import {RADIUS, SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

export interface RoomHistoryScrubberProps {
  currentTick: number | null;
  latestTick: number | null;
  chunkBase: number | null;
  chunkFirstTick: number | null;
  chunkLastTick: number | null;
  chunkSize: number;
  chunkTimestamp: number | null;
  playing: boolean;
  speed: HistoryPlaybackSpeed;
  loading: boolean;
  isDemo: boolean;
  compact: boolean;
  bottomInset: number;
  onHeightChange?: (height: number) => void;
  onSeekTick: (tick: number) => void;
  onStepTick: (delta: number) => void;
  onTogglePlay: () => void;
  onCycleSpeed: () => void;
}

function formatEstimatedTime(tsMs: number | null): string | null {
  if (tsMs === null || !Number.isFinite(tsMs) || tsMs <= 0) return null;
  const d = new Date(tsMs);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function RoomHistoryScrubber({
  currentTick,
  latestTick,
  chunkBase,
  chunkFirstTick,
  chunkLastTick,
  chunkSize,
  chunkTimestamp,
  playing,
  speed,
  loading,
  isDemo,
  compact,
  bottomInset,
  onHeightChange,
  onSeekTick,
  onStepTick,
  onTogglePlay,
  onCycleSpeed,
}: RoomHistoryScrubberProps) {
  const {t, locale} = useAppTranslation();
  const {palette, isDark, appearance} = useTheme();
  const useGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const fallbackBg = isDark ? 'rgba(22, 24, 29, 0.94)' : 'rgba(255, 255, 255, 0.96)';
  const subtleBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)';
  const borderCol = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.08)';

  const [jumpModalOpen, setJumpModalOpen] = useState(false);
  const [jumpInput, setJumpInput] = useState('');
  const [jumpError, setJumpError] = useState<string | null>(null);

  const trackRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const trackMetricsRef = useRef({left: 0, width: 0});
  const lastScrubTickRef = useRef<number | null>(null);

  const safeChunkSize = chunkSize > 0 ? chunkSize : HISTORY_CHUNK_SIZE;
  const effectiveBase = chunkBase ?? (currentTick !== null ? Math.floor(currentTick / safeChunkSize) * safeChunkSize : 0);
  const rangeStart = chunkFirstTick ?? effectiveBase;
  const rangeEnd = chunkLastTick ?? effectiveBase + safeChunkSize - 1;
  const rangeSpan = Math.max(1, rangeEnd - rangeStart);
  const clampedTick =
    currentTick !== null
      ? Math.max(rangeStart, Math.min(rangeEnd, currentTick))
      : rangeStart;
  const progressRatio = Math.max(0, Math.min(1, (clampedTick - rangeStart) / rangeSpan));

  const estimatedTimeLabel = useMemo(() => {
    if (currentTick === null) return null;
    const ms = estimateHistoryFrameTimestamp(chunkTimestamp, effectiveBase, currentTick);
    return formatEstimatedTime(ms);
  }, [chunkTimestamp, currentTick, effectiveBase]);

  const scrubToPageX = useCallback(
    (pageX: number) => {
      const {left, width} = trackMetricsRef.current;
      if (width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (pageX - left) / width));
      const target = rangeStart + Math.round(ratio * rangeSpan);
      if (lastScrubTickRef.current !== target) {
        lastScrubTickRef.current = target;
        onSeekTick(target);
      }
    },
    [onSeekTick, rangeSpan, rangeStart],
  );

  const handleTrackGrant = useCallback(
    (evt: GestureResponderEvent) => {
      const pageX = evt.nativeEvent.pageX;
      lastScrubTickRef.current = null;
      const node = trackRef.current;
      if (node && typeof node.measureInWindow === 'function') {
        node.measureInWindow((x: number, _y: number, width: number) => {
          if (width > 0) {
            trackMetricsRef.current = {left: x, width};
          }
          scrubToPageX(pageX);
        });
      } else {
        scrubToPageX(pageX);
      }
    },
    [scrubToPageX],
  );

  const handleTrackMove = useCallback(
    (evt: GestureResponderEvent) => {
      scrubToPageX(evt.nativeEvent.pageX);
    },
    [scrubToPageX],
  );

  const handleOpenJumpModal = useCallback(() => {
    void Haptics.selectionAsync();
    setJumpInput(currentTick !== null ? String(currentTick) : '');
    setJumpError(null);
    setJumpModalOpen(true);
  }, [currentTick]);

  const handleConfirmJump = useCallback(() => {
    const cleaned = jumpInput.trim().replace(/,/g, '');
    if (!/^\d+$/.test(cleaned)) {
      setJumpError(t('components.historyScrubber.invalidTickInput'));
      return;
    }
    const parsed = Number(cleaned);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      setJumpError(t('components.historyScrubber.tickOutOfRange'));
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setJumpModalOpen(false);
    setJumpError(null);
    onSeekTick(parsed);
  }, [jumpInput, onSeekTick, t]);

  const handleQuickJump = useCallback(
    (targetTick: number) => {
      void Haptics.selectionAsync();
      setJumpModalOpen(false);
      setJumpError(null);
      onSeekTick(Math.max(0, Math.floor(targetTick)));
    },
    [onSeekTick],
  );

  const bottomOffset = Math.max(bottomInset, 10) + 6;
  const activeAccent = palette.warning;

  const renderContainer = (inner: React.ReactNode, shellStyle: any) =>
    useGlass ? (
      <GlassView
        glassEffectStyle="regular"
        colorScheme={appearance}
        style={[shellStyle, {borderColor: borderCol}]}>
        {inner}
      </GlassView>
    ) : (
      <View style={[shellStyle, {backgroundColor: fallbackBg, borderColor: borderCol}]}>
        {inner}
      </View>
    );

  // Compact single-row transport bar when Inspector Sheet is open so user can step ticks while inspecting
  const barContent = compact ? (
    <View style={styles.compactRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('components.historyScrubber.stepBack1A11y')}
        onPress={() => {
          void Haptics.selectionAsync();
          onStepTick(-1);
        }}
        style={({pressed}) => [styles.compactBtn, {backgroundColor: subtleBg, opacity: pressed ? 0.65 : 1}]}>
        <ChevronLeft size={16} color={palette.textPrimary} />
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          playing
            ? t('components.historyScrubber.pauseHistoryA11y')
            : t('components.historyScrubber.playHistoryA11y')
        }
        onPress={() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          onTogglePlay();
        }}
        style={({pressed}) => [
          styles.compactPlayBtn,
          {backgroundColor: activeAccent, opacity: pressed ? 0.8 : 1},
        ]}>
        {playing ? <Pause size={15} color="#111317" /> : <Play size={15} color="#111317" />}
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('components.historyScrubber.stepForward1A11y')}
        onPress={() => {
          void Haptics.selectionAsync();
          onStepTick(1);
        }}
        style={({pressed}) => [styles.compactBtn, {backgroundColor: subtleBg, opacity: pressed ? 0.65 : 1}]}>
        <ChevronRight size={16} color={palette.textPrimary} />
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('components.historyScrubber.jumpToTickA11y')}
        onPress={handleOpenJumpModal}
        style={({pressed}) => [styles.compactTickPill, {backgroundColor: subtleBg, opacity: pressed ? 0.72 : 1}]}>
        <Text
          style={[styles.compactTickText, {color: palette.textPrimary}]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.85}>
          {currentTick !== null ? `#${formatNumber(currentTick, 'full', locale)}` : '#—'}
        </Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('components.historyScrubber.cycleSpeedA11y', {speed})}
        onPress={() => {
          void Haptics.selectionAsync();
          onCycleSpeed();
        }}
        style={({pressed}) => [styles.speedPill, {backgroundColor: subtleBg, opacity: pressed ? 0.7 : 1}]}>
        <Text style={[styles.speedText, {color: activeAccent}]}>{speed}x</Text>
      </Pressable>
    </View>
  ) : (
    <View style={styles.fullInner}>
      {/* Row 1: Current Tick (tap to jump) + Right-Aligned Timestamp & Chunk Range */}
      <View style={styles.metaRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('components.historyScrubber.jumpToTickA11y')}
          onPress={handleOpenJumpModal}
          style={({pressed}) => [
            styles.tickJumpPill,
            {backgroundColor: subtleBg, opacity: pressed ? 0.72 : 1},
          ]}>
          <Clock size={12} color={activeAccent} />
          <Text style={[styles.tickJumpText, {color: palette.textPrimary}]} numberOfLines={1}>
            {currentTick !== null ? `#${formatNumber(currentTick, 'full', locale)}` : '#—'}
          </Text>
          {loading ? <ActivityIndicator size="small" color={activeAccent} style={styles.miniSpinner} /> : null}
        </Pressable>

        <View style={styles.chunkInfoGroup}>
          {isDemo ? (
            <View style={[styles.demoTag, {backgroundColor: palette.accentSoft}]}>
              <Text style={[styles.demoTagText, {color: palette.accent}]}>
                {t('components.historyScrubber.demoReplayTag')}
              </Text>
            </View>
          ) : estimatedTimeLabel ? (
            <Text style={[styles.timeText, {color: palette.textSecondary}]} numberOfLines={1}>
              {estimatedTimeLabel}
            </Text>
          ) : null}
          <Text
            style={[styles.chunkRangeText, {color: palette.textMuted}]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}>
            {formatNumber(rangeStart, 'full', locale)} ~ {formatNumber(rangeEnd, 'full', locale)}
          </Text>
        </View>
      </View>

      {/* Row 2: Smooth Tap & Drag Chunk Scrubber */}
      <View
        ref={trackRef}
        onLayout={evt => {
          const width = evt.nativeEvent.layout.width;
          if (width > 0) {
            trackMetricsRef.current.width = width;
          }
          trackRef.current?.measureInWindow((x: number, _y: number, measuredWidth: number) => {
            if (measuredWidth > 0) {
              trackMetricsRef.current = {left: x, width: measuredWidth};
            }
          });
        }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={handleTrackGrant}
        onResponderMove={handleTrackMove}
        accessibilityRole="adjustable"
        accessibilityLabel={t('components.historyScrubber.scrubberA11y')}
        style={styles.scrubberHitArea}>
        <View style={[styles.scrubberTrack, {backgroundColor: subtleBg}]}>
          <View
            style={[
              styles.scrubberFill,
              {
                width: `${progressRatio * 100}%`,
                backgroundColor: activeAccent,
              },
            ]}
          />
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.scrubberThumb,
            {
              left: `${progressRatio * 100}%`,
              backgroundColor: '#FFFFFF',
              borderColor: activeAccent,
            },
          ]}
        />
      </View>

      {/* Row 3: Centered Transport Controls + Speed Cycle */}
      <View style={styles.controlsRow}>
        <View style={styles.sideSlot}>
          <Text style={[styles.offsetBadge, {color: palette.textMuted}]} numberOfLines={1}>
            +{Math.max(0, clampedTick - rangeStart)}/{rangeSpan}
          </Text>
        </View>

        <View style={styles.transportCenter}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.historyScrubber.stepBackChunkA11y', {
              size: safeChunkSize,
            })}
            onPress={() => {
              void Haptics.selectionAsync();
              onStepTick(-safeChunkSize);
            }}
            style={({pressed}) => [
              styles.stepBtn,
              {backgroundColor: subtleBg, opacity: pressed ? 0.65 : 1},
            ]}>
            <ChevronsLeft size={12} color={palette.textPrimary} />
            <Text style={[styles.stepBtnText, {color: palette.textPrimary}]}>100</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.historyScrubber.stepBack1A11y')}
            onPress={() => {
              void Haptics.selectionAsync();
              onStepTick(-1);
            }}
            style={({pressed}) => [
              styles.frameBtn,
              {backgroundColor: subtleBg, opacity: pressed ? 0.65 : 1},
            ]}>
            <ChevronLeft size={16} color={palette.textPrimary} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              playing
                ? t('components.historyScrubber.pauseHistoryA11y')
                : t('components.historyScrubber.playHistoryA11y')
            }
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onTogglePlay();
            }}
            style={({pressed}) => [
              styles.playPrimaryBtn,
              {backgroundColor: activeAccent, opacity: pressed ? 0.8 : 1},
            ]}>
            <AppIcon
              sf={playing ? 'pause.fill' : 'play.fill'}
              size={15}
              color="#111317"
              fallback={
                playing ? (
                  <Pause size={17} color="#111317" />
                ) : (
                  <Play size={17} color="#111317" />
                )
              }
            />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.historyScrubber.stepForward1A11y')}
            onPress={() => {
              void Haptics.selectionAsync();
              onStepTick(1);
            }}
            style={({pressed}) => [
              styles.frameBtn,
              {backgroundColor: subtleBg, opacity: pressed ? 0.65 : 1},
            ]}>
            <ChevronRight size={16} color={palette.textPrimary} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.historyScrubber.stepForwardChunkA11y', {
              size: safeChunkSize,
            })}
            onPress={() => {
              void Haptics.selectionAsync();
              onStepTick(safeChunkSize);
            }}
            style={({pressed}) => [
              styles.stepBtn,
              {backgroundColor: subtleBg, opacity: pressed ? 0.65 : 1},
            ]}>
            <Text style={[styles.stepBtnText, {color: palette.textPrimary}]}>100</Text>
            <ChevronsRight size={12} color={palette.textPrimary} />
          </Pressable>
        </View>

        <View style={[styles.sideSlot, styles.sideSlotRight]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('components.historyScrubber.cycleSpeedA11y', {speed})}
            onPress={() => {
              void Haptics.selectionAsync();
              onCycleSpeed();
            }}
            style={({pressed}) => [
              styles.speedPill,
              {backgroundColor: subtleBg, opacity: pressed ? 0.68 : 1},
            ]}>
            <Text style={[styles.speedText, {color: activeAccent}]}>{speed}x</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );

  const modalCardBg = isDark ? palette.bgElevated : palette.bgCard;
  const inputBg = isDark ? palette.bgTertiary : palette.bgMuted;

  return (
    <>
      <View
        style={[styles.dockWrap, {bottom: bottomOffset}]}
        pointerEvents="box-none"
        onLayout={evt => {
          if (!compact && onHeightChange) {
            onHeightChange(Math.ceil(evt.nativeEvent.layout.height));
          }
        }}>
        {renderContainer(barContent, compact ? styles.compactShell : styles.fullShell)}
      </View>

      {/* Lightweight Jump-to-Tick Modal */}
      <Modal
        visible={jumpModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setJumpModalOpen(false)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.jumpBackdrop}>
          <Pressable style={styles.jumpBackdropTap} onPress={() => setJumpModalOpen(false)} />
          <View
            style={[
              styles.jumpCard,
              {
                backgroundColor: modalCardBg,
                borderColor: borderCol,
              },
            ]}>
            <View style={styles.jumpHeader}>
              <Text style={[styles.jumpTitle, {color: palette.textPrimary}]}>
                {t('components.historyScrubber.jumpModalTitle')}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('components.historyScrubber.closeJumpModalA11y')}
                onPress={() => setJumpModalOpen(false)}
                style={[styles.jumpCloseBtn, {backgroundColor: inputBg}]}>
                <X size={15} color={palette.textSecondary} />
              </Pressable>
            </View>

            <Text style={[styles.jumpSubtitle, {color: palette.textSecondary}]}>
              {isDemo
                ? t('components.historyScrubber.jumpDemoHint')
                : latestTick !== null
                  ? t('components.historyScrubber.jumpLatestHint', {
                      tick: formatNumber(latestTick, 'full', locale),
                    })
                  : t('components.historyScrubber.jumpDefaultHint')}
            </Text>

            <View style={styles.jumpInputRow}>
              <View
                style={[
                  styles.jumpInputBox,
                  {
                    backgroundColor: inputBg,
                    borderColor: jumpError ? palette.danger : palette.separator,
                  },
                ]}>
                <TextInput
                  value={formatEditableNumberDisplay(jumpInput, false)}
                  onChangeText={txt => {
                    const next = reconcileNumericInputChange(jumpInput, txt, {
                      allowDecimal: false,
                    });
                    if (next !== null) {
                      setJumpInput(next);
                      if (jumpError) setJumpError(null);
                    }
                  }}
                  keyboardType="number-pad"
                  textContentType="none"
                  autoComplete="off"
                  importantForAutofill="no"
                  autoCorrect={false}
                  spellCheck={false}
                  returnKeyType="go"
                  onSubmitEditing={handleConfirmJump}
                  placeholder={t('components.historyScrubber.jumpPlaceholder')}
                  placeholderTextColor={palette.textMuted}
                  autoFocus
                  style={[styles.jumpInput, {color: palette.textPrimary}]}
                />
                {jumpInput.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('components.marketTrade.clearInputA11y')}
                    hitSlop={6}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setJumpInput('');
                      if (jumpError) setJumpError(null);
                    }}
                    style={({pressed}) => [styles.jumpClearBtn, {opacity: pressed ? 0.6 : 1}]}>
                    <AppIcon
                      sf="xmark.circle.fill"
                      size={15}
                      color={palette.textMuted}
                      fallback={<X size={14} color={palette.textMuted} />}
                    />
                  </Pressable>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={handleConfirmJump}
                style={({pressed}) => [
                  styles.jumpGoBtn,
                  {backgroundColor: palette.accent, opacity: pressed ? 0.8 : 1},
                ]}>
                <Text style={[styles.jumpGoBtnText, {color: palette.accentText}]}>
                  {t('components.historyScrubber.jumpAction')}
                </Text>
              </Pressable>
            </View>

            {jumpError ? (
              <Text style={[styles.jumpErrorText, {color: palette.danger}]}>{jumpError}</Text>
            ) : null}

            <View style={styles.quickChipsRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => handleQuickJump((currentTick ?? latestTick ?? 0) - 1000)}
                style={({pressed}) => [
                  styles.quickChip,
                  {backgroundColor: inputBg, opacity: pressed ? 0.7 : 1},
                ]}>
                <Text style={[styles.quickChipText, {color: palette.textPrimary}]}>-1000</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                onPress={() => handleQuickJump((currentTick ?? latestTick ?? 0) - 100)}
                style={({pressed}) => [
                  styles.quickChip,
                  {backgroundColor: inputBg, opacity: pressed ? 0.7 : 1},
                ]}>
                <Text style={[styles.quickChipText, {color: palette.textPrimary}]}>-100</Text>
              </Pressable>

              {isDemo ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => handleQuickJump(10_145)}
                  style={({pressed}) => [
                    styles.quickChip,
                    {backgroundColor: palette.dangerSoft, opacity: pressed ? 0.75 : 1},
                  ]}>
                  <Text style={[styles.quickChipText, {color: palette.danger}]}>
                    {t('components.historyScrubber.demoRaidChip')}
                  </Text>
                </Pressable>
              ) : null}

              {latestTick !== null ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => handleQuickJump(latestTick)}
                  style={({pressed}) => [
                    styles.quickChip,
                    {backgroundColor: palette.accentSoft, opacity: pressed ? 0.75 : 1},
                  ]}>
                  <Text style={[styles.quickChipText, {color: palette.accent}]}>
                    {t('components.historyScrubber.latestChunkChip')}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  dockWrap: {
    position: 'absolute',
    left: 10,
    right: 10,
    zIndex: 42,
  },
  fullShell: {
    borderRadius: RADIUS.xl,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 16,
    shadowOffset: {width: 0, height: 6},
    elevation: 9,
  },
  compactShell: {
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: {width: 0, height: 4},
    elevation: 8,
  },
  fullInner: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 7,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  tickJumpPill: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  tickJumpText: {
    fontSize: 13.5,
    fontWeight: '800',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  miniSpinner: {
    transform: [{scale: 0.72}],
  },
  chunkInfoGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'column',
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 1,
  },
  chunkRangeText: {
    fontSize: 10.5,
    fontWeight: '600',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  timeText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  demoTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  demoTagText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  scrubberHitArea: {
    height: 26,
    marginHorizontal: 6,
    justifyContent: 'center',
    position: 'relative',
  },
  scrubberTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  scrubberFill: {
    height: '100%',
    borderRadius: 3,
  },
  scrubberThumb: {
    position: 'absolute',
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2.5,
    marginLeft: -9,
    top: 4,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 4,
    shadowOffset: {width: 0, height: 1},
    elevation: 4,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  sideSlot: {
    minWidth: 42,
    flexShrink: 0,
    justifyContent: 'center',
  },
  sideSlotRight: {
    alignItems: 'flex-end',
  },
  offsetBadge: {
    fontSize: 10.5,
    fontWeight: '600',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  transportCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    flexShrink: 1,
  },
  stepBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
    height: 32,
    paddingHorizontal: 7,
    borderRadius: RADIUS.pill,
  },
  stepBtnText: {
    fontSize: 10.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  frameBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playPrimaryBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  speedPill: {
    height: 30,
    minWidth: 42,
    paddingHorizontal: 8,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  speedText: {
    fontSize: 12,
    fontWeight: '800',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  compactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 44,
    paddingHorizontal: 8,
    gap: 5,
  },
  compactBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  compactPlayBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  compactTickPill: {
    flex: 1,
    minWidth: 0,
    height: 30,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  compactTickText: {
    fontSize: 12.5,
    fontWeight: '800',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  jumpBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.48)',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
  },
  jumpBackdropTap: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  jumpCard: {
    borderRadius: RADIUS.xl,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: SPACING.lg,
    gap: SPACING.md,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 20,
    shadowOffset: {width: 0, height: 8},
    elevation: 12,
  },
  jumpHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  jumpTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  jumpCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpSubtitle: {
    fontSize: 12.5,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
  jumpInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  jumpInputBox: {
    flex: 1,
    height: 42,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: 12,
    paddingRight: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  jumpInput: {
    flex: 1,
    height: '100%',
    fontSize: 15,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  jumpClearBtn: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  jumpGoBtn: {
    height: 42,
    paddingHorizontal: 18,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpGoBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  jumpErrorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  quickChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  quickChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
  },
  quickChipText: {
    fontSize: 12.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
});
