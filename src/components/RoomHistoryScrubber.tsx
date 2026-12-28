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
  Swords,
  X,
} from 'lucide-react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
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
import Svg, {Rect} from 'react-native-svg';

import {formatNumber} from '@core/format';
import {
  formatEditableNumberDisplay,
  reconcileNumericInputChange,
} from '@core/market-number-input';
import {getHistoryChunkBase, HISTORY_CHUNK_SIZE} from '@core/room-history';
import {
  buildTimelineWaveformBuckets,
  DEFAULT_WAVEFORM_BUCKET_COUNT,
  formatHistoryWindowSpan,
  mergeBufferedRanges,
  resolveHistoryTimelineWindow,
  resolveScrubPreviewSummary,
  type HistoryChunkActivitySummary,
  type HistoryWaveformKind,
  type HistoryWindowChunkMultiplier,
} from '@core/room-history-timeline';
import {AppIcon} from '@/components/AppIcon';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import type {HistoryPlaybackSpeed} from '@/stores/useRoomHistoryStore';
import {RADIUS, SPACING} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

const MONO_FONT = Platform.select({ios: 'Menlo', android: 'monospace'});

const TRACK_HIT_HEIGHT = 38;
const WAVEFORM_TOP = 2;
const WAVEFORM_MAX_HEIGHT = 22;
const WAVEFORM_BASELINE_Y = WAVEFORM_TOP + WAVEFORM_MAX_HEIGHT;
const RAIL_Y = 27;
const RAIL_HEIGHT = 5;
const RAIL_CENTER_Y = RAIL_Y + RAIL_HEIGHT / 2;
const THUMB_SIZE = 16;
const THUMB_ACTIVE_SIZE = 19;
const TRACK_SIDE_INSET = 12 + 6; // fullInner paddingHorizontal + scrubberHitArea marginHorizontal
const BUBBLE_WIDTH = 204;
const SCRUB_DEBOUNCE_MS = 180;
const LATEST_EDGE_TOLERANCE_TICKS = 2;

export interface RoomHistoryScrubberProps {
  sessionKey?: number | string;
  currentTick: number | null;
  latestTick: number | null;
  demoFirstTick: number | null;
  chunkSize: number;
  windowChunks: HistoryWindowChunkMultiplier;
  bufferedChunkBases: number[];
  chunkActivitiesByBase: Record<number, HistoryChunkActivitySummary>;
  chunkTimestampsByBase: Record<number, number>;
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
  onCycleWindowChunks: () => void;
  onWarmWindow: (windowStart: number, windowEnd: number) => void;
}

function formatEstimatedTime(tsMs: number | null, short = false): string | null {
  if (tsMs === null || !Number.isFinite(tsMs) || tsMs <= 0) return null;
  const d = new Date(tsMs);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const hms = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  if (short) return hms;
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hms}`;
}

export function RoomHistoryScrubber({
  sessionKey,
  currentTick,
  latestTick,
  demoFirstTick,
  chunkSize,
  windowChunks,
  bufferedChunkBases,
  chunkActivitiesByBase,
  chunkTimestampsByBase,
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
  onCycleWindowChunks,
  onWarmWindow,
}: RoomHistoryScrubberProps) {
  const {t, locale} = useAppTranslation();
  const {palette, isDark, appearance} = useTheme();
  const useGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const fallbackBg = isDark ? 'rgba(22, 24, 29, 0.94)' : 'rgba(255, 255, 255, 0.96)';
  const subtleBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)';
  const borderCol = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.08)';
  const unbufferedRailColor = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.09)';
  const bufferedRailColor = isDark ? 'rgba(255, 255, 255, 0.30)' : 'rgba(0, 0, 0, 0.22)';
  const bufferedBaselineTickColor = isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.13)';
  const bubbleBg = isDark ? 'rgba(28, 30, 36, 0.96)' : 'rgba(255, 255, 255, 0.97)';
  const bubbleBorder = isDark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(0, 0, 0, 0.10)';

  const [jumpModalOpen, setJumpModalOpen] = useState(false);
  const [jumpInput, setJumpInput] = useState('');
  const [jumpError, setJumpError] = useState<string | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTick, setScrubTick] = useState<number | null>(null);
  const [windowStartAnchor, setWindowStartAnchor] = useState<number | null>(null);

  const trackRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const trackMetricsRef = useRef({left: 0, width: 0});
  const scrubTickRef = useRef<number | null>(null);
  const lastSeekSentRef = useRef<number | null>(null);
  const scrubDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevWindowChunksRef = useRef(windowChunks);
  const prevIsDemoRef = useRef(isDemo);
  const prevSessionKeyRef = useRef(sessionKey);
  const lastWarmKeyRef = useRef<string | null>(null);

  const safeChunkSize = chunkSize > 0 ? Math.floor(chunkSize) : HISTORY_CHUNK_SIZE;
  const minTick = isDemo ? (demoFirstTick ?? 0) : 0;

  const effectiveAnchor =
    prevWindowChunksRef.current !== windowChunks ||
    prevIsDemoRef.current !== isDemo ||
    prevSessionKeyRef.current !== sessionKey
      ? null
      : windowStartAnchor;

  const timelineWindow = useMemo(
    () =>
      resolveHistoryTimelineWindow({
        currentTick,
        latestTick,
        minTick,
        chunkSize: safeChunkSize,
        windowChunks,
        currentWindowStart: effectiveAnchor,
        isDemo,
      }),
    [currentTick, effectiveAnchor, isDemo, latestTick, minTick, safeChunkSize, windowChunks],
  );

  useEffect(() => {
    const tierChanged = prevWindowChunksRef.current !== windowChunks;
    const demoChanged = prevIsDemoRef.current !== isDemo;
    const sessionChanged = prevSessionKeyRef.current !== sessionKey;
    prevWindowChunksRef.current = windowChunks;
    prevIsDemoRef.current = isDemo;
    prevSessionKeyRef.current = sessionKey;

    if (sessionChanged) {
      if (scrubDebounceTimerRef.current) {
        clearTimeout(scrubDebounceTimerRef.current);
        scrubDebounceTimerRef.current = null;
      }
      scrubTickRef.current = null;
      lastSeekSentRef.current = null;
      setIsScrubbing(false);
      setScrubTick(null);
      setWindowStartAnchor(timelineWindow.start);
      return;
    }

    if (tierChanged || demoChanged || windowStartAnchor !== timelineWindow.start) {
      if (!isScrubbing || tierChanged || demoChanged) {
        setWindowStartAnchor(timelineWindow.start);
      }
    }
  }, [isScrubbing, isDemo, sessionKey, timelineWindow.start, windowChunks, windowStartAnchor]);

  useEffect(() => {
    if ((!isDemo && latestTick === null) || (latestTick === null && currentTick === null)) {
      return;
    }
    const warmKey = `${sessionKey ?? ''}:${isDemo ? 'demo' : 'live'}:${safeChunkSize}:${windowChunks}:${timelineWindow.start}:${timelineWindow.end}`;
    if (lastWarmKeyRef.current === warmKey) return;
    lastWarmKeyRef.current = warmKey;
    onWarmWindow(timelineWindow.start, timelineWindow.end);
  }, [currentTick, isDemo, latestTick, onWarmWindow, safeChunkSize, sessionKey, timelineWindow.end, timelineWindow.start, windowChunks]);

  useEffect(
    () => () => {
      if (scrubDebounceTimerRef.current) {
        clearTimeout(scrubDebounceTimerRef.current);
        scrubDebounceTimerRef.current = null;
      }
    },
    [],
  );

  const bufferedSet = useMemo(() => new Set<number>(bufferedChunkBases), [bufferedChunkBases]);

  const bufferedRanges = useMemo(
    () =>
      mergeBufferedRanges({
        bufferedChunkBases,
        chunkSize: safeChunkSize,
        windowStart: timelineWindow.start,
        windowEnd: timelineWindow.end,
      }),
    [bufferedChunkBases, safeChunkSize, timelineWindow.end, timelineWindow.start],
  );

  const waveformBuckets = useMemo(
    () =>
      buildTimelineWaveformBuckets({
        windowStart: timelineWindow.start,
        windowEnd: timelineWindow.end,
        bucketCount: DEFAULT_WAVEFORM_BUCKET_COUNT,
        chunkSize: safeChunkSize,
        bufferedChunkBases,
        summariesByBase: chunkActivitiesByBase,
      }),
    [
      bufferedChunkBases,
      chunkActivitiesByBase,
      safeChunkSize,
      timelineWindow.end,
      timelineWindow.start,
    ],
  );

  const rangeStart = timelineWindow.start;
  const rangeEnd = timelineWindow.end;
  const rangeSpan = Math.max(1, rangeEnd - rangeStart);
  const displayedTick = isScrubbing && scrubTick !== null ? scrubTick : currentTick;
  const clampedTick =
    displayedTick !== null
      ? Math.max(rangeStart, Math.min(rangeEnd, displayedTick))
      : rangeStart;
  const progressRatio = Math.max(0, Math.min(1, (clampedTick - rangeStart) / rangeSpan));

  const windowSpanLabel = useMemo(
    () => formatHistoryWindowSpan(timelineWindow.span),
    [timelineWindow.span],
  );

  const currentSummary = useMemo(() => {
    if (displayedTick === null) return null;
    return resolveScrubPreviewSummary({
      tick: displayedTick,
      windowStart: rangeStart,
      windowEnd: rangeEnd,
      chunkSize: safeChunkSize,
      bufferedChunkBases,
      summariesByBase: chunkActivitiesByBase,
      chunkTimestampsByBase,
      latestTick,
    });
  }, [
    bufferedChunkBases,
    chunkActivitiesByBase,
    chunkTimestampsByBase,
    displayedTick,
    latestTick,
    rangeEnd,
    rangeStart,
    safeChunkSize,
  ]);

  const estimatedTimeLabel = useMemo(
    () => formatEstimatedTime(currentSummary?.estimatedTimestampMs ?? null, false),
    [currentSummary?.estimatedTimestampMs],
  );

  const previewTimeLabel = useMemo(
    () => formatEstimatedTime(currentSummary?.estimatedTimestampMs ?? null, true),
    [currentSummary?.estimatedTimestampMs],
  );

  const isAtLatest =
    latestTick !== null &&
    displayedTick !== null &&
    latestTick - displayedTick <= LATEST_EDGE_TOLERANCE_TICKS;

  const clearScrubDebounce = useCallback(() => {
    if (scrubDebounceTimerRef.current) {
      clearTimeout(scrubDebounceTimerRef.current);
      scrubDebounceTimerRef.current = null;
    }
  }, []);

  const applyScrubTarget = useCallback(
    (target: number) => {
      scrubTickRef.current = target;
      setScrubTick(target);

      const targetBase = getHistoryChunkBase(target, safeChunkSize);
      if (bufferedSet.has(targetBase)) {
        clearScrubDebounce();
        if (lastSeekSentRef.current !== target) {
          lastSeekSentRef.current = target;
          onSeekTick(target);
        }
        return;
      }

      // Unbuffered segment: preview smoothly without firing network requests during rapid drag.
      clearScrubDebounce();
      scrubDebounceTimerRef.current = setTimeout(() => {
        scrubDebounceTimerRef.current = null;
        if (lastSeekSentRef.current !== target) {
          lastSeekSentRef.current = target;
          onSeekTick(target);
        }
      }, SCRUB_DEBOUNCE_MS);
    },
    [bufferedSet, clearScrubDebounce, onSeekTick, safeChunkSize],
  );

  const scrubToPageX = useCallback(
    (pageX: number) => {
      const {left, width} = trackMetricsRef.current;
      if (width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (pageX - left) / width));
      const target = rangeStart + Math.round(ratio * rangeSpan);
      if (scrubTickRef.current !== target) {
        applyScrubTarget(target);
      }
    },
    [applyScrubTarget, rangeSpan, rangeStart],
  );

  const handleTrackGrant = useCallback(
    (evt: GestureResponderEvent) => {
      const pageX = evt.nativeEvent.pageX;
      clearScrubDebounce();
      scrubTickRef.current = null;
      lastSeekSentRef.current = null;
      setIsScrubbing(true);

      const node = trackRef.current;
      if (node && typeof node.measureInWindow === 'function') {
        node.measureInWindow((x: number, _y: number, width: number) => {
          if (width > 0) {
            trackMetricsRef.current = {left: x, width};
            if (Math.abs(width - trackWidth) > 0.5) {
              setTrackWidth(width);
            }
          }
          scrubToPageX(pageX);
        });
      } else {
        scrubToPageX(pageX);
      }
    },
    [clearScrubDebounce, scrubToPageX, trackWidth],
  );

  const handleTrackMove = useCallback(
    (evt: GestureResponderEvent) => {
      scrubToPageX(evt.nativeEvent.pageX);
    },
    [scrubToPageX],
  );

  const handleTrackRelease = useCallback(() => {
    clearScrubDebounce();
    const finalTarget = scrubTickRef.current;
    setIsScrubbing(false);
    setScrubTick(null);
    scrubTickRef.current = null;
    if (finalTarget !== null && lastSeekSentRef.current !== finalTarget) {
      lastSeekSentRef.current = finalTarget;
      onSeekTick(finalTarget);
    }
    lastSeekSentRef.current = null;
  }, [clearScrubDebounce, onSeekTick]);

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

  const waveformColor = useCallback(
    (kind: HistoryWaveformKind): string => {
      if (kind === 'combat') return palette.danger;
      if (kind === 'heal') return palette.success;
      if (kind === 'event') return palette.accent;
      return palette.warning;
    },
    [palette.accent, palette.danger, palette.success, palette.warning],
  );

  const bottomOffset = Math.max(bottomInset, 10) + 6;
  const activeAccent = palette.warning;
  const thumbSize = isScrubbing ? THUMB_ACTIVE_SIZE : THUMB_SIZE;

  const bubbleLeft = useMemo(() => {
    const thumbX = TRACK_SIDE_INSET + progressRatio * Math.max(0, trackWidth);
    const totalDockInnerWidth = Math.max(BUBBLE_WIDTH, trackWidth + TRACK_SIDE_INSET * 2);
    const maxLeft = Math.max(0, totalDockInnerWidth - BUBBLE_WIDTH);
    return Math.max(0, Math.min(maxLeft, thumbX - BUBBLE_WIDTH / 2));
  }, [progressRatio, trackWidth]);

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

  const renderWaveformSvg = () => {
    if (trackWidth <= 0) return null;
    const count = waveformBuckets.length || DEFAULT_WAVEFORM_BUCKET_COUNT;
    const slotW = trackWidth / count;
    const gap = slotW > 3.5 ? 1 : 0.5;
    const barW = Math.max(1.2, slotW - gap);
    const progressX = Math.max(0, Math.min(trackWidth, progressRatio * trackWidth));

    return (
      <Svg
        pointerEvents="none"
        width={trackWidth}
        height={TRACK_HIT_HEIGHT}
        style={styles.scrubberSvg}>
        {/* Waveform bars & buffered calm baseline ticks rising above the rail */}
        {waveformBuckets.map(bucket => {
          const x = bucket.index * slotW + gap * 0.5;
          if (bucket.kind === 'none') {
            if (!bucket.buffered) return null;
            return (
              <Rect
                key={bucket.index}
                x={x}
                y={WAVEFORM_BASELINE_Y - 2}
                width={barW}
                height={2}
                rx={Math.min(1, barW / 2)}
                fill={bufferedBaselineTickColor}
              />
            );
          }
          if (bucket.intensity <= 0) return null;
          const barH = Math.max(2.5, bucket.intensity * WAVEFORM_MAX_HEIGHT);
          const y = WAVEFORM_BASELINE_Y - barH;
          const passed = x + barW <= progressX + 1;
          const isEvent = bucket.kind === 'event';
          return (
            <Rect
              key={bucket.index}
              x={x}
              y={y}
              width={barW}
              height={barH}
              rx={Math.min(1.2, barW / 2)}
              fill={waveformColor(bucket.kind)}
              fillOpacity={isEvent ? (passed ? 0.78 : 0.5) : passed ? 0.98 : 0.78}
            />
          );
        })}

        {/* Base unbuffered rail */}
        <Rect
          x={0}
          y={RAIL_Y}
          width={trackWidth}
          height={RAIL_HEIGHT}
          rx={RAIL_HEIGHT / 2}
          fill={unbufferedRailColor}
        />

        {/* Buffered chunk segments */}
        {bufferedRanges.map((seg, idx) => {
          const x = seg.startRatio * trackWidth;
          const w = Math.max(2, (seg.endRatio - seg.startRatio) * trackWidth);
          return (
            <Rect
              key={idx}
              x={x}
              y={RAIL_Y}
              width={Math.min(w, trackWidth - x)}
              height={RAIL_HEIGHT}
              rx={RAIL_HEIGHT / 2}
              fill={bufferedRailColor}
            />
          );
        })}

        {/* Active playback progress fill */}
        {progressX > 0 ? (
          <Rect
            x={0}
            y={RAIL_Y}
            width={progressX}
            height={RAIL_HEIGHT}
            rx={RAIL_HEIGHT / 2}
            fill={activeAccent}
          />
        ) : null}
      </Svg>
    );
  };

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
      {/* Row 1: Current Tick (tap to jump) + Right-Aligned Timestamp, Window Range & Latest Status Dot */}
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
            {displayedTick !== null ? `#${formatNumber(displayedTick, 'full', locale)}` : '#—'}
          </Text>
          {loading ? <ActivityIndicator size="small" color={activeAccent} style={styles.miniSpinner} /> : null}
        </Pressable>

        <View style={styles.chunkInfoGroup}>
          <View style={styles.metaTopRightLine}>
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

            {latestTick !== null ? (
              <Pressable
                accessibilityRole="button"
                disabled={isAtLatest}
                accessibilityLabel={
                  isAtLatest
                    ? t('components.historyScrubber.latestStatusAt')
                    : t('components.historyScrubber.jumpToLatestA11y', {
                        tick: formatNumber(latestTick, 'full', locale),
                      })
                }
                onPress={() => {
                  if (isAtLatest) return;
                  void Haptics.selectionAsync();
                  onSeekTick(latestTick);
                }}
                style={({pressed}) => [
                  styles.latestPill,
                  {
                    backgroundColor: isAtLatest ? 'transparent' : subtleBg,
                    opacity: pressed ? 0.68 : 1,
                  },
                ]}>
                <View
                  style={[
                    styles.latestDot,
                    isAtLatest
                      ? {backgroundColor: activeAccent}
                      : {borderWidth: 1.5, borderColor: activeAccent, backgroundColor: 'transparent'},
                  ]}
                />
                <Text
                  style={[
                    styles.latestPillText,
                    {color: isAtLatest ? activeAccent : palette.textSecondary},
                  ]}
                  numberOfLines={1}>
                  {t('components.historyScrubber.latestStatusAt')}
                </Text>
              </Pressable>
            ) : null}
          </View>

          <Text
            style={[styles.chunkRangeText, {color: palette.textMuted}]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}>
            {formatNumber(rangeStart, 'full', locale)} ~ {formatNumber(rangeEnd, 'full', locale)}
          </Text>
        </View>
      </View>

      {/* Row 2: Continuous Multi-Chunk Timeline + SVG Combat Waveform */}
      <View
        ref={trackRef}
        onLayout={evt => {
          const width = evt.nativeEvent.layout.width;
          if (width > 0) {
            trackMetricsRef.current.width = width;
            setTrackWidth(prev => (Math.abs(prev - width) > 0.5 ? width : prev));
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
        onResponderRelease={handleTrackRelease}
        onResponderTerminate={handleTrackRelease}
        accessibilityRole="adjustable"
        accessibilityLabel={t('components.historyScrubber.scrubberA11y')}
        style={styles.scrubberHitArea}>
        {renderWaveformSvg()}
        <View
          pointerEvents="none"
          style={[
            styles.scrubberThumb,
            {
              left: `${progressRatio * 100}%`,
              width: thumbSize,
              height: thumbSize,
              borderRadius: thumbSize / 2,
              marginLeft: -thumbSize / 2,
              top: RAIL_CENTER_Y - thumbSize / 2,
              backgroundColor: '#FFFFFF',
              borderColor: activeAccent,
              borderWidth: isScrubbing ? 3 : 2.5,
            },
          ]}
        />
      </View>

      {/* Row 3: Window Span Capsule + Centered Transport Controls + Speed Cycle */}
      <View style={styles.controlsRow}>
        <View style={styles.sideSlot}>
          {isDemo ? (
            <View
              accessibilityLabel={t('components.historyScrubber.windowSpanBadgeA11y', {
                span: windowSpanLabel,
              })}
              style={[styles.windowPill, {backgroundColor: subtleBg}]}>
              <Text style={[styles.windowPillText, {color: palette.textSecondary}]} numberOfLines={1}>
                {windowSpanLabel}
              </Text>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('components.historyScrubber.cycleWindowA11y', {
                span: windowSpanLabel,
              })}
              onPress={() => {
                void Haptics.selectionAsync();
                onCycleWindowChunks();
              }}
              style={({pressed}) => [
                styles.windowPill,
                {backgroundColor: subtleBg, opacity: pressed ? 0.68 : 1},
              ]}>
              <Text style={[styles.windowPillText, {color: palette.textPrimary}]} numberOfLines={1}>
                {windowSpanLabel}
              </Text>
            </Pressable>
          )}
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
            <Text style={[styles.stepBtnText, {color: palette.textPrimary}]}>
              {safeChunkSize}
            </Text>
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
            <Text style={[styles.stepBtnText, {color: palette.textPrimary}]}>
              {safeChunkSize}
            </Text>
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

  const renderScrubBubble = () => {
    if (compact || !isScrubbing || !currentSummary) return null;
    const {
      isBuffered,
      hasCombat,
      damage,
      structureDamage,
      heal,
      deaths,
      hasEvent,
      spawns,
      builds,
      rclChanges,
      tombstones,
    } = currentSummary;

    const eventParts: string[] = [];
    if (hasEvent) {
      if (rclChanges > 0) {
        eventParts.push(t('components.historyScrubber.previewRclChange'));
      }
      if (builds > 0) {
        eventParts.push(t('components.historyScrubber.previewBuildsShort', {count: builds}));
      }
      if (spawns > 0) {
        eventParts.push(t('components.historyScrubber.previewSpawnsShort', {count: spawns}));
      }
      if (tombstones > 0) {
        eventParts.push(
          t('components.historyScrubber.previewTombstonesShort', {count: tombstones}),
        );
      }
    }
    const eventSummaryText = eventParts.slice(0, 3).join(' · ');

    return (
      <View
        pointerEvents="none"
        style={[
          styles.previewBubble,
          {
            left: bubbleLeft,
            backgroundColor: bubbleBg,
            borderColor: bubbleBorder,
          },
        ]}>
        <View style={styles.previewTopRow}>
          <Text style={[styles.previewTickText, {color: palette.textPrimary}]} numberOfLines={1}>
            #{formatNumber(currentSummary.tick, 'full', locale)}
          </Text>
          {previewTimeLabel ? (
            <Text style={[styles.previewTimeText, {color: palette.textSecondary}]} numberOfLines={1}>
              {previewTimeLabel}
            </Text>
          ) : null}
        </View>

        {!isBuffered ? (
          <Text style={[styles.previewMutedText, {color: palette.textSecondary}]} numberOfLines={1}>
            {t('components.historyScrubber.previewReleaseToLoad')}
          </Text>
        ) : hasCombat ? (
          <View style={styles.previewCombatRow}>
            {damage > 0 || structureDamage > 0 ? (
              <Swords size={11} color={damage > 0 ? palette.danger : palette.warning} />
            ) : null}
            {damage > 0 ? (
              <Text style={[styles.previewStatText, {color: palette.danger}]} numberOfLines={1}>
                -{formatNumber(damage, 'compact', locale)}
              </Text>
            ) : structureDamage > 0 ? (
              <Text style={[styles.previewStatText, {color: palette.warning}]} numberOfLines={1}>
                -{formatNumber(structureDamage, 'compact', locale)}
              </Text>
            ) : null}
            {heal > 0 ? (
              <Text style={[styles.previewStatText, {color: palette.success}]} numberOfLines={1}>
                +{formatNumber(heal, 'compact', locale)}
              </Text>
            ) : null}
            {deaths > 0 ? (
              <Text style={[styles.previewStatText, {color: palette.danger}]} numberOfLines={1}>
                · {t('components.historyScrubber.previewDeathsShort', {count: deaths})}
              </Text>
            ) : null}
          </View>
        ) : eventSummaryText ? (
          <Text style={[styles.previewMutedText, {color: palette.accent}]} numberOfLines={1}>
            {eventSummaryText}
          </Text>
        ) : (
          <Text style={[styles.previewMutedText, {color: palette.textMuted}]} numberOfLines={1}>
            {t('components.historyScrubber.previewCalm')}
          </Text>
        )}
      </View>
    );
  };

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
        {renderScrubBubble()}
        {renderContainer(barContent, compact ? styles.compactShell : styles.fullShell)}
      </View>

      {/* Lightweight Jump-to-Tick Modal */}
      <Modal
        visible={jumpModalOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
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
  previewBubble: {
    position: 'absolute',
    bottom: '100%',
    marginBottom: 8,
    width: BUBBLE_WIDTH,
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 3,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 10,
    shadowOffset: {width: 0, height: 4},
    elevation: 10,
    zIndex: 50,
  },
  previewTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  previewTickText: {
    fontSize: 12.5,
    fontWeight: '800',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  previewTimeText: {
    fontSize: 11,
    fontWeight: '600',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  previewCombatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexWrap: 'nowrap',
  },
  previewStatText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
  },
  previewMutedText: {
    fontSize: 11.5,
    fontWeight: '600',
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
    gap: 6,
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
  metaTopRightLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  latestPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  latestDot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 3.25,
  },
  latestPillText: {
    fontSize: 10.5,
    fontWeight: '700',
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
    height: TRACK_HIT_HEIGHT,
    marginHorizontal: 6,
    justifyContent: 'center',
    position: 'relative',
  },
  scrubberSvg: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  scrubberThumb: {
    position: 'absolute',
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
    minWidth: 46,
    flexShrink: 0,
    justifyContent: 'center',
  },
  sideSlotRight: {
    alignItems: 'flex-end',
  },
  windowPill: {
    height: 30,
    minWidth: 46,
    paddingHorizontal: 8,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  windowPillText: {
    fontSize: 11.5,
    fontWeight: '800',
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
