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
