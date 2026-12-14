import type {beginTransition} from './room-transition.ts';

export type RoomRenderQuality = 'low' | 'balanced' | 'high';

export const DEFAULT_ROOM_RENDER_QUALITY: RoomRenderQuality = 'high';
export const WORLD_MAP_TILE_SOURCE_PX = 150;

export function isRoomRenderQuality(value: unknown): value is RoomRenderQuality {
  return value === 'low' || value === 'balanced' || value === 'high';
}

const budgets = {
  low: {maxDpr: 1, live: 20, interactive: 45},
  balanced: {maxDpr: 2, live: 30, interactive: 60},
  high: {maxDpr: 3, live: 60, interactive: 60},
};

export interface EffectiveRoomRenderBudget {
  quality: RoomRenderQuality;
  deviceDpr: number;
  effectiveDpr: number;
  maxDpr: number;
  liveFps: number;
  interactiveFps: number;
  sharesDprWithBalanced: boolean;
}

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

export function clampRoomDpr(raw: number, quality: RoomRenderQuality = DEFAULT_ROOM_RENDER_QUALITY) {
  const safeQuality = isRoomRenderQuality(quality) ? quality : DEFAULT_ROOM_RENDER_QUALITY;
  return Number.isFinite(raw) ? Math.min(budgets[safeQuality].maxDpr, Math.max(1, raw)) : 1;
}

/**
 * Resolves the effective DPR and FPS budget on the current device for a quality preset.
 */
export function resolveEffectiveRoomRenderBudget(
  deviceDpr: number,
  quality: RoomRenderQuality = DEFAULT_ROOM_RENDER_QUALITY,
): EffectiveRoomRenderBudget {
  const safeQuality = isRoomRenderQuality(quality) ? quality : DEFAULT_ROOM_RENDER_QUALITY;
  const safeDeviceDpr = Number.isFinite(deviceDpr) && deviceDpr > 0 ? deviceDpr : 1;
  const budget = budgets[safeQuality];
  const effectiveDpr = clampRoomDpr(safeDeviceDpr, safeQuality);
  const balancedDpr = clampRoomDpr(safeDeviceDpr, 'balanced');
  return {
    quality: safeQuality,
    deviceDpr: safeDeviceDpr,
    effectiveDpr,
    maxDpr: budget.maxDpr,
    liveFps: budget.live,
    interactiveFps: budget.interactive,
    sharesDprWithBalanced:
      safeQuality === 'high' && Math.abs(effectiveDpr - balancedDpr) < 1e-6,
  };
}

export function formatEffectiveDpr(dpr: number): string {
  if (!Number.isFinite(dpr) || dpr <= 0) return '1x';
  return `${Number(dpr.toFixed(2))}x`;
}

/**
 * Enables bilinear smoothing only while downscaling a 150x150 world room PNG tile
 * below its native physical pixel resolution; disables smoothing at >= 1:1 physical pixels
 * so crisp pixel-art structures and walls never blur on 2x/3x screens.
 */
export function shouldSmoothWorldRoomTile(
  cellPx: number,
  dpr: number,
  sourceTilePx = WORLD_MAP_TILE_SOURCE_PX,
): boolean {
  if (!Number.isFinite(cellPx) || cellPx <= 0) return false;
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const safeSourcePx =
    Number.isFinite(sourceTilePx) && sourceTilePx > 0 ? sourceTilePx : WORLD_MAP_TILE_SOURCE_PX;
  return cellPx * safeDpr < safeSourcePx;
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
  const budget = budgets[isRoomRenderQuality(quality) ? quality : DEFAULT_ROOM_RENDER_QUALITY];
  return mode === 'interactive' || mode === 'live' ? budget[mode] : 0;
}
