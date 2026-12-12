import type {beginTransition} from './room-transition.ts';

const MAX_DPR = 2;

export function clampRoomDpr(raw: number) {
  return Number.isFinite(raw) ? Math.min(MAX_DPR, Math.max(1, raw)) : 1;
}

interface RoomRenderInput {
  foreground: boolean;
  paused: boolean;
  interacting: boolean;
  phase: ReturnType<typeof beginTransition>['phase'] | undefined;
  dirty: boolean;
}

export function roomRenderMode({foreground, paused, interacting, phase, dirty}: RoomRenderInput) {
  if (!foreground || !phase || phase === 'preparing' || phase === 'recycled') return 'stopped';
  // A successful screen draw is acknowledged on the *next* ticker update.
  if (phase !== 'live' || interacting) return 'interactive';
  if (!paused) return 'live';
  return dirty ? 'oneShot' : 'stopped';
}

export function roomRenderFPS(mode: ReturnType<typeof roomRenderMode>) {
  return mode === 'interactive' ? 60 : mode === 'live' ? 30 : 0;
}
