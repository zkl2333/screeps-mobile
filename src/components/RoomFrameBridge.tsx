import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {AppState, Pressable, Text} from 'react-native';
import {t} from '@core/i18n';
import {
  prepareOfficialRendererPayload, type OfficialRendererInboundMessage,
  type OfficialRendererOutboundMessage, type PrepareOfficialRendererPayloadParams,
} from '@core/official-renderer-bridge';
import {createRoomTickDurationEstimatorState, estimateNextTickDuration} from '@core/room-tick-duration';
import {planFrame, sameRoom, type FrameRevision} from '@core/room-transition';
import type {NormalizedRoomDecorationItem} from '@core/room-decorations';
import {roomKey} from '@core/room-session';
import {useLiveRoomStore} from '@/stores/useLiveRoomStore';

interface Options extends PrepareOfficialRendererPayloadParams {
  active: boolean;
  server?: string | null;
  mode: string;
  viewId: number;
  focusId?: number;
  baseline: number;
  trusted: boolean;
  send: (message: OfficialRendererInboundMessage) => void;
  decorations: () => NormalizedRoomDecorationItem[] | undefined;
  sent: (reset: boolean) => void;
}

export function useRoomFrameBridge(options: Options) {
  const enterId = useLiveRoomStore(s => s.enterId);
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

  useEffect(() => {
    if (!active) {
      previous.current = null;
      inFlight.current = null;
      queued.current = false;
      setProof('');
      return;
    }
    const sync = () => send({type: 'foreground', payload: AppState.currentState === 'active'});
    sync();
    const sub = AppState.addEventListener('change', sync);
    return () => sub.remove();
  }, [active, send]);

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
        flagsRev: version?.flagsRev ?? 0, clockRev: version?.clockRev ?? objectRev,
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
        const payload = prepareOfficialRendererPayload({
          ...opts, encodedTerrain: reset || plan === 'terrain' ? terrain : null, tickDuration, isReset: reset,
        });
        payload.revision = rev;
        payload.focusId = focusId;
        payload.seq = seq;
        if (reset) payload.decorations = opts.decorations();
        payload.confirmedEmpty = version?.confirmedEmpty ?? (trusted && !Object.keys(state.objects).length);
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

export function RoomFeedback({epoch, drawn, terrain, objects, source, simplified}: {
  simplified?: React.ReactNode;
  epoch: string; drawn: boolean; terrain: boolean; objects: boolean; source?: string | null;
}) {
  const [delay, setDelay] = useState(0);
  const retry = useLiveRoomStore(s => s.reconnect);
  const error = useLiveRoomStore(s => s.error);
  useEffect(() => {
    setDelay(0);
    if (drawn) return;
    const timers = [350, 1500, 4000].map(ms => setTimeout(() => setDelay(ms), ms));
    return () => timers.forEach(clearTimeout);
  }, [epoch, drawn]);
  const stalled = !drawn && delay >= 4000;
  const preview = source === 'preview';
  if (!preview && (drawn ? source !== 'http' : !delay)) return null;
  const label = stalled ? error || (!terrain ? t('stores.liveRoom.terrain') :
    !objects ? t('stores.liveRoom.objects') : t('stores.liveRoom.graphics')) :
    preview ? t('stores.liveRoom.recent') : delay >= 1500 && terrain && objects && !drawn ?
      t('stores.liveRoom.simple') : t('stores.liveRoom.syncing');
  return (
    <>
    {delay >= 1500 && !drawn && terrain && objects && simplified}
    <Pressable disabled={!stalled} onPress={retry} style={{position: 'absolute', top: '25%',
      alignSelf: 'center', backgroundColor: '#132033e6', padding: 10, borderRadius: 16}}>
      <Text style={{color: '#e2e8f0'}}>{label}{stalled ? ' · ' + t('stores.liveRoom.retry') : ''}</Text>
    </Pressable>
    </>
  );
}
