import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {ActivityIndicator, AppState, Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {computeFloatingBottomOffset} from '@core/layout';
import {
  prepareOfficialRendererPayload, type OfficialRendererInboundMessage,
  type OfficialRendererOutboundMessage, type PrepareOfficialRendererPayloadParams,
} from '@core/official-renderer-bridge';
import {computeRoomCombatNumbers} from '@core/room-combat-numbers';
import type {LiveRoomObject} from '@core/live-room-state';
import {createRoomTickDurationEstimatorState, estimateNextTickDuration} from '@core/room-tick-duration';
import {
  displayFlagsRev, planFrame, resolveRoomFeedback, roomFeedbackDelays, sameRoom,
  type FrameRevision, type RoomFeedbackInput,
} from '@core/room-transition';
import type {NormalizedRoomDecorationItem} from '@core/room-decorations';
import {roomKey} from '@core/room-session';
import {useAppTranslation} from '@/i18n/useAppTranslation';
import {useLiveRoomStore} from '@/stores/useLiveRoomStore';
import {RADIUS} from '@/theme/tokens';
import {useTheme} from '@/theme/useTheme';

interface Options extends PrepareOfficialRendererPayloadParams {
  active: boolean;
  hostReady: boolean;
  isFocused: boolean;
  paused: boolean;
  server?: string | null;
  mode: string;
  authMode?: 'live' | 'demo' | 'unauthenticated';
  enterId?: number;
  viewId: number;
  focusId?: number;
  baseline: number;
  trusted: boolean;
  prevObjects?: Record<string, LiveRoomObject> | null;
  prevTick?: number | null;
  send: (message: OfficialRendererInboundMessage) => void;
  decorations: () => NormalizedRoomDecorationItem[] | undefined;
  sent: (reset: boolean) => void;
}

export function useRoomFrameBridge(options: Options) {
  const liveEnterId = useLiveRoomStore(s => s.enterId);
  const enterId = options.enterId ?? liveEnterId;
  const {roomName, roomState, viewId, server, currentUserId, shard, active, mode, send, focusId = 0} = options;
  const key = React.useMemo(() => roomKey(server || 'https://screeps.com', currentUserId ?? '',
    shard ?? '', roomName, mode), [server, currentUserId, shard, roomName, mode]);
  const epoch = JSON.stringify([key, enterId, viewId, focusId]);
  const sequence = useRef(0);
  const inFlight = useRef<{seq: number; epoch: string} | null>(null);
  const queued = useRef(false);
  const [flush, setFlush] = useState(0);
  const [proof, setProof] = useState('');
  const previous = useRef<{
    rev: FrameRevision; terrain: string | null; state: typeof roomState; focusId: number;
  } | null>(null);
  const estimator = useRef(createRoomTickDurationEstimatorState());
  const latest = useRef(options);
  useLayoutEffect(() => { latest.current = options; });

  useLayoutEffect(() => {
    if (!options.trusted) setProof('');
  }, [options.trusted]);

  // A prewarmed host can own a ticker before there is a room frame to send.
  const {hostReady, isFocused, paused} = options;
  useLayoutEffect(() => {
    if (!hostReady) return;
    const sync = () => send({
      type: 'foreground', payload: isFocused && AppState.currentState === 'active', paused,
    });
    sync();
    const sub = AppState.addEventListener('change', sync);
    return () => sub.remove();
  }, [hostReady, isFocused, paused, send, viewId]);

  useLayoutEffect(() => {
    if (!active) {
      previous.current = null;
      inFlight.current = null;
      queued.current = false;
      setProof('');
    }
  }, [active]);

  useLayoutEffect(() => {
    if (!active) return;
    if (inFlight.current?.epoch === epoch) {
      queued.current = true;
      return;
    }
    const frame = requestAnimationFrame(() => {
      const opts = latest.current;
      const {encodedTerrain: terrain, roomState: state, trusted} = opts;
      const id = {roomKey: key, enterId, viewId};
      const last = previous.current;
      const prior = last && sameRoom(last.rev, id) && last.focusId === focusId ? last : null;
      const version = state.version;
      const objectRev = version?.objectRev ?? ((prior?.rev.objectRev ?? 0) + Number(state !== prior?.state));
      const rev: FrameRevision = {
        ...id, terrainRev: (prior?.rev.terrainRev ?? 0) + Number(!!terrain && terrain !== prior?.terrain),
        objectRev: trusted ? objectRev : 0, wallRev: 0, usersRev: version?.usersRev ?? 0,
        flagsRev: displayFlagsRev(prior?.rev.flagsRev ?? 0,
          prior?.state.version?.flagsRev !== version?.flagsRev, prior?.state.localRevision !== state.localRevision),
        clockRev: version?.clockRev ?? objectRev,
      };
      const plan = planFrame(prior?.rev ?? null, rev);
      if (plan === 'skip' && prior?.state.visual === state.visual) return;
      const reset = plan === 'reset' || (!!prior?.rev.objectRev && !rev.objectRev);
      const estimate = estimateNextTickDuration(estimator.current, {
        roomKey: key, gameTime: state.gameTime, nowMs: Date.now(),
        baselineSeconds: opts.baseline, explicitSeconds: opts.tickDuration, isReset: reset,
      });
      const seq = ++sequence.current;
      const tickDuration = prior?.state.version?.source === version?.source ? estimate.tickDuration : 0;
      inFlight.current = {seq, epoch};
      if (plan === 'clock' || plan === 'skip') {
        opts.send({type: 'roomClock', payload: {revision: rev, seq, focusId, gameTime: state.gameTime,
          visual: state.visual, tickDuration}});
      } else {
        const resolvedServerUrl =
          opts.serverUrl !== undefined
            ? opts.serverUrl
            : opts.server !== undefined
              ? (opts.server?.trim() ?? '')
              : undefined;
        const resolvedAuthMode =
          opts.authMode ??
          (opts.mode === 'live' || opts.mode === 'demo' || opts.mode === 'unauthenticated'
            ? opts.mode
            : undefined);
        const payload = prepareOfficialRendererPayload({
          ...opts,
          serverUrl: resolvedServerUrl,
          authMode: resolvedAuthMode,
          encodedTerrain: reset || plan === 'terrain' ? terrain : null,
          tickDuration,
          isReset: reset,
        });
        payload.revision = rev;
        payload.focusId = focusId;
        payload.seq = seq;
        if (reset) payload.decorations = opts.decorations();
        payload.confirmedEmpty = trusted && payload.confirmedEmpty;
        const hasExplicitPrev = opts.prevObjects !== undefined;
        payload.combatNumbers = hasExplicitPrev
          ? computeRoomCombatNumbers({
              prevObjects: opts.prevObjects,
              currObjects: state.objects,
              prevTick: opts.prevTick ?? null,
              currTick: state.gameTime,
            })
          : !reset && prior
            ? computeRoomCombatNumbers({
                prevObjects: prior.state.objects,
                currObjects: state.objects,
                prevTick: prior.state.gameTime,
                currTick: state.gameTime,
              })
            : [];
        opts.send({type: reset ? 'setRoom' : 'updateFrame', payload});
      }
      estimator.current = estimate.state;
      previous.current = {rev, terrain, state, focusId};
      opts.sent(reset);
    });
    return () => cancelAnimationFrame(frame);
  }, [active, key, enterId, viewId, focusId, epoch, flush, roomState, options.encodedTerrain, options.trusted]);

  const accept = useCallback((msg: Extract<OfficialRendererOutboundMessage, {type: 'firstFrameDrawn' | 'frameReceived'}>) => {
    if (msg.type === 'frameReceived') {
      if (msg.viewId !== viewId || msg.seq !== inFlight.current?.seq) return;
      inFlight.current = null;
      if (queued.current) {
        queued.current = false;
        setFlush(n => n + 1);
      }
      return;
    }
    const prev = previous.current;
    if (prev && sameRoom(prev.rev, msg) && prev.focusId === msg.focusId &&
        msg.viewId === viewId && msg.enterId === enterId && msg.roomKey === key && msg.focusId === focusId) {
      setProof(epoch);
    }
  }, [epoch, viewId, enterId, focusId, key]);
  return {drawn: active && options.trusted && proof === epoch, accept, epoch};
}

export function RoomFeedback(props: RoomFeedbackInput) {
  const {mode, drawn} = props;
  const {palette} = useTheme();
  const {t} = useAppTranslation();
  const insets = useSafeAreaInsets();
  const retry = useLiveRoomStore(s => s.reconnect);
  const error = useLiveRoomStore(s => s.error);
  const [delay, setDelay] = useState(0);

  useEffect(() => {
    setDelay(0);
    if (drawn || mode === 'history') return;
    const timers = Object.values(roomFeedbackDelays).map(ms => setTimeout(() => setDelay(ms), ms));
    return () => timers.forEach(clearTimeout);
  }, [drawn, mode]);

  const state = resolveRoomFeedback(props, delay, mode === 'seamless' && !!error);
  const {compact, retry: stalled, label} = state;
  if (!label) return null;
  const bottom = computeFloatingBottomOffset({
    platform: Platform.OS, bottomInset: insets.bottom, hasTabBar: mode === 'seamless',
  });

  return (
    <View pointerEvents="box-none" style={[
      styles.feedback, compact ? {bottom} : styles.centered,
    ]}>
      <View pointerEvents="box-none" style={[
        styles.pill, compact && styles.compact,
        {backgroundColor: palette.bgCard, borderColor: palette.border},
      ]}>
        <View pointerEvents="none" style={styles.message}>
          {!compact && !stalled && <ActivityIndicator size="small" color={palette.accent} />}
          <Text numberOfLines={2} style={[styles.label, {color: palette.textPrimary}]}>
            {t(label)}
          </Text>
        </View>
        {stalled && (
          <Pressable accessibilityRole="button" hitSlop={5} onPress={retry}
            style={({pressed}) => [styles.retry, {backgroundColor: pressed ? palette.bgPressed : palette.accentSoft}]}>
            <Text style={[styles.label, {color: palette.accent}]}>{t('stores.liveRoom.retry')}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  feedback: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  centered: {top: 0, bottom: 0, justifyContent: 'center'},
  pill: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  compact: {paddingHorizontal: 10, paddingVertical: 5},
  message: {flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1},
  label: {flexShrink: 1, fontSize: 12, fontWeight: '600'},
  retry: {paddingHorizontal: 12, minHeight: 34, justifyContent: 'center', borderRadius: RADIUS.pill},
});
