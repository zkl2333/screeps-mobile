import type {TranslationKey} from './i18n/index.ts';
import type {RoomVersion} from './room-frame-policy.ts';

export interface RoomIdentity {
  roomKey: string;
  enterId: number;
  viewId: number;
}
export interface FrameRevision extends RoomIdentity {
  terrainRev: number;
  objectRev: number;
  usersRev: number;
  flagsRev: number;
  clockRev: number;
  wallRev: number;
}

export function sameRoom(a: RoomIdentity, b: RoomIdentity): boolean {
  return a.roomKey === b.roomKey && a.enterId === b.enterId && a.viewId === b.viewId;
}

// The WebView also plans frames. Use its existing flags revision for display-only
// changes so objectRev keeps its server ordering and zero still means untrusted.
export function displayFlagsRev(previous: number, flagsChanged: boolean, editsChanged: boolean) {
  return previous + Number(flagsChanged || editsChanged);
}

export function planFrame(prev: FrameRevision | null, next: FrameRevision) {
  if (!prev || !sameRoom(prev, next)) return 'reset';
  if (prev.terrainRev !== next.terrainRev) return 'terrain';
  if (next.objectRev !== prev.objectRev || next.usersRev !== prev.usersRev ||
      next.flagsRev !== prev.flagsRev) return 'objects';
  return prev.clockRev === next.clockRev ? 'skip' : 'clock';
}

type Phase = 'preparing' | 'drawing_hidden' | 'ready_to_reveal' | 'fading_in' | 'live' | 'retained' | 'recycled';
interface Transition extends RoomIdentity {
  phase: Phase;
  start: number;
  opacity: number;
  from: number;
}
export function beginTransition(id: RoomIdentity, now: number): Transition {
  return {...id, phase: 'preparing', start: now, opacity: 0, from: 0};
}

export function stepTransition(state: Transition, id: RoomIdentity,
  event: 'applied' | 'drawn' | 'frame' | 'exit' | 'invalidate', now: number, reduced = false): Transition {
  if (!sameRoom(state, id) || state.phase === 'recycled') return state;
  if (event === 'exit') return {...state, phase: 'retained', start: now, from: state.opacity};
  if (state.phase === 'retained' && event !== 'frame') return state;
  if (event === 'invalidate' || (event === 'applied' && state.phase === 'preparing'))
    return {...state, phase: 'drawing_hidden', opacity: 0};
  if (event === 'drawn' && state.phase === 'drawing_hidden') return {...state, phase: 'ready_to_reveal'};
  if (event !== 'frame') return state;
  if (state.phase === 'ready_to_reveal') state = {...state, phase: 'fading_in', start: now};
  if (state.phase !== 'fading_in' && state.phase !== 'retained') return state;
  const leaving = state.phase === 'retained';
  const progress = reduced ? 1 : Math.min(1, Math.max(0, now - state.start) / (leaving ? 100 : 160));
  return {...state, opacity: leaving ? state.from * (1 - progress) : progress,
    phase: progress < 1 ? state.phase : leaving ? 'recycled' : 'live'};
}

export const roomFeedbackDelays = {hint: 350, retry: 4000} as const;

export interface RoomFeedbackInput {
  mode: 'seamless' | 'history';
  ready?: boolean;
  drawn: boolean;
  terrain: boolean;
  objects: boolean;
  source?: RoomVersion['source'];
}

export function resolveRoomFeedback(input: RoomFeedbackInput, elapsed: number, hasError: boolean) {
  const {mode, ready = true, drawn, terrain, objects, source} = input;
  const history = mode === 'history';
  const compact = mode === 'seamless' || drawn;
  const hidden = {label: null, compact, retry: false};
  // The route owns connection errors and the history scrubber owns chunk loading.
  if (history && (!objects || drawn)) return hidden;
  if (!history && hasError) return hidden;
  if (drawn && source !== 'preview' && source !== 'http') return hidden;
  if (mode === 'seamless' && !drawn && source !== 'preview' && elapsed < roomFeedbackDelays.hint) {
    return hidden;
  }
  const retry = !history && !drawn && elapsed >= roomFeedbackDelays.retry;
  const label = (): TranslationKey => {
    if (retry) {
      if (!terrain) return 'stores.liveRoom.terrain';
      if (!objects) return 'stores.liveRoom.objects';
      return 'stores.liveRoom.graphics';
    }
    if (!ready) return 'components.webviews.roomBooting';
    if (history) return 'stores.liveRoom.graphics';
    if (source === 'preview') return 'stores.liveRoom.recent';
    return 'stores.liveRoom.syncing';
  };
  return {label: label(), compact, retry};
}
