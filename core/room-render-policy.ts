import type {beginTransition} from './room-transition.ts';

export type RoomDprCap = 1 | 2 | 3;
export type RoomTargetFps = 20 | 30 | 60 | 'native';

export const DEFAULT_ROOM_DPR_CAP: RoomDprCap = 3;
export const DEFAULT_ROOM_TARGET_FPS: RoomTargetFps = 60;
export const WORLD_MAP_TILE_SOURCE_PX = 150;

export function isRoomDprCap(value: unknown): value is RoomDprCap {
  return value === 1 || value === 2 || value === 3;
}

export function isRoomTargetFps(value: unknown): value is RoomTargetFps {
  return value === 20 || value === 30 || value === 60 || value === 'native';
}

export interface EffectiveRoomDpr {
  deviceDpr: number;
  maxDpr: RoomDprCap;
  effectiveDpr: number;
  cappedByDevice: boolean;
}

export interface RoomMetrics {
  fps: number;
  frameMs: number;
  dpr: number;
  objects: number;
}

export function formatRoomMetrics(m: RoomMetrics, objectLabel: string): string {
  return [
    Math.round(m.fps) + ' FPS',
    m.frameMs.toFixed(1) + ' ms',
    'DPR ' + Number(m.dpr.toFixed(2)),
    m.objects + ' ' + objectLabel,
  ].join(' · ');
}

export function clampRoomDpr(raw: number, maxDpr: RoomDprCap = DEFAULT_ROOM_DPR_CAP): number {
  const safeMaxDpr = isRoomDprCap(maxDpr) ? maxDpr : DEFAULT_ROOM_DPR_CAP;
  return Number.isFinite(raw) ? Math.min(safeMaxDpr, Math.max(1, raw)) : 1;
}

/**
 * Resolves the effective DPR on the current device for a user-selected DPR cap.
 */
export function resolveEffectiveRoomDpr(
  deviceDpr: number,
  maxDpr: RoomDprCap = DEFAULT_ROOM_DPR_CAP,
): EffectiveRoomDpr {
  const safeMaxDpr = isRoomDprCap(maxDpr) ? maxDpr : DEFAULT_ROOM_DPR_CAP;
  const safeDeviceDpr = Number.isFinite(deviceDpr) && deviceDpr > 0 ? Math.max(1, deviceDpr) : 1;
  const effectiveDpr = clampRoomDpr(safeDeviceDpr, safeMaxDpr);
  return {
    deviceDpr: safeDeviceDpr,
    maxDpr: safeMaxDpr,
    effectiveDpr,
    cappedByDevice: safeMaxDpr > effectiveDpr + 1e-6,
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

export type RoomRenderMode = ReturnType<typeof roomRenderMode>;

export type RoomRenderLoopTarget =
  | {active: false}
  | {active: true; targetFps: RoomTargetFps; pixiMaxFps: number};

export function resolveEffectiveInteractiveFps(
  maxFps: RoomTargetFps = DEFAULT_ROOM_TARGET_FPS,
): RoomTargetFps {
  const safe = isRoomTargetFps(maxFps) ? maxFps : DEFAULT_ROOM_TARGET_FPS;
  return safe === 'native' ? 'native' : 60;
}

/**
 * PIXI Ticker.update truncates `delta = (currentTime - _lastFrame) | 0` to integer milliseconds
 * before checking `delta < _minElapsedMS`. Setting `maxFPS = 60` yields `_minElapsedMS = 16.667`,
 * which rejects 16ms quantized frames on 60Hz WebKit and drops output to ~40 FPS.
 * Keeping `_minElapsedMS` strictly below `Math.floor(1000 / targetFps)` prevents truncation drops.
 */
export function resolvePixiTickerMaxFps(
  targetFps: RoomTargetFps = DEFAULT_ROOM_TARGET_FPS,
): number {
  const safe = isRoomTargetFps(targetFps) ? targetFps : DEFAULT_ROOM_TARGET_FPS;
  if (safe === 'native') return 0;
  const minMs = Math.max(1, Math.floor(1000 / safe) - 0.1);
  return 1000 / minMs;
}

export function resolveRoomRenderLoopTarget(
  mode: RoomRenderMode,
  maxFps: RoomTargetFps = DEFAULT_ROOM_TARGET_FPS,
): RoomRenderLoopTarget {
  const safe = isRoomTargetFps(maxFps) ? maxFps : DEFAULT_ROOM_TARGET_FPS;
  if (mode === 'live') {
    return {
      active: true,
      targetFps: safe,
      pixiMaxFps: resolvePixiTickerMaxFps(safe),
    };
  }
  if (mode === 'interactive') {
    const targetFps = resolveEffectiveInteractiveFps(safe);
    return {
      active: true,
      targetFps,
      pixiMaxFps: resolvePixiTickerMaxFps(targetFps),
    };
  }
  return {active: false};
}
