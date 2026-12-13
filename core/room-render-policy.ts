import type {beginTransition} from './room-transition.ts';

export type RoomRenderQuality = 'low' | 'balanced' | 'high';

export function isRoomRenderQuality(value: unknown): value is RoomRenderQuality {
  return value === 'low' || value === 'balanced' || value === 'high';
}

const budgets = {
  low: {maxDpr: 1, live: 20, interactive: 45},
  balanced: {maxDpr: 2, live: 30, interactive: 60},
  high: {maxDpr: 3, live: 60, interactive: 60},
};

export interface RoomMetrics {
  fps: number;
  frameMs: number;
  dpr: number;
  quality: RoomRenderQuality;
  objects: number;
}

export function formatRoomMetrics(m: RoomMetrics, qualityLabel: string, objectLabel: string) {
  return [qualityLabel, Math.round(m.fps) + ' FPS', m.frameMs.toFixed(1) + ' ms',
    'DPR ' + Number(m.dpr.toFixed(2)), m.objects + ' ' + objectLabel].join(' · ');
}

export function clampRoomDpr(raw: number, quality: RoomRenderQuality = 'balanced') {
  return Number.isFinite(raw) ? Math.min(budgets[quality].maxDpr, Math.max(1, raw)) : 1;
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

type RenderMode = ReturnType<typeof roomRenderMode>;

export function roomRenderFPS(mode: RenderMode, quality: RoomRenderQuality): number;
export function roomRenderFPS(mode: RenderMode): number;
export function roomRenderFPS(mode: RenderMode, quality?: RoomRenderQuality) {
  const budget = budgets[isRoomRenderQuality(quality) ? quality : 'balanced'];
  return mode === 'interactive' || mode === 'live' ? budget[mode] : 0;
}
