import {
  clampSeamlessCamera,
  type SeamlessCamera,
  type SeamlessFocusChangeReason,
  type SeamlessViewport,
} from './seamless-map.ts';
import type {WorldBounds} from './world-coords.ts';

export type SeamlessFrameClockMode = 'liveTicker' | 'localRaf';

export interface SeamlessFrameClockState {
  webglReady: boolean;
  webglPaused: boolean;
  tickerStarted: boolean;
}

export interface SeamlessTweenMotionState {
  kind: 'tween';
  start: SeamlessCamera;
  target: SeamlessCamera;
  startAt: number;
  durationMs: number;
  reason: SeamlessFocusChangeReason;
  lastStepAt: number | null;
}

export interface SeamlessInertiaMotionState {
  kind: 'inertia';
  vx: number;
  vy: number;
  prevAt: number;
  lastStepAt: number | null;
}

export type SeamlessMotionState = SeamlessTweenMotionState | SeamlessInertiaMotionState;

export interface SeamlessMotionStepParams {
  state: SeamlessMotionState;
  now: number;
  currentCamera: SeamlessCamera;
  viewport: SeamlessViewport;
  bounds: WorldBounds;
  decayRate?: number;
  minSpeed?: number;
}

export interface SeamlessMotionStepResult {
  stepped: boolean;
  nextCamera: SeamlessCamera | null;
  reason: SeamlessFocusChangeReason;
  nextState: SeamlessMotionState | null;
  completed: boolean;
}

export const SEAMLESS_INERTIA_DECAY_RATE = 6.8;
export const SEAMLESS_INERTIA_MIN_SPEED = 18;
export const SEAMLESS_INERTIA_MAX_DT_SEC = 0.05;

/**
 * Determines which single master clock owns seamless world camera motion & rendering:
 * - 'liveTicker': PIXI Application ticker is running -> drive motion + world/clip/stage sync
 *   inside the ticker's HIGH priority pre-render hook so WebGL and 2D world share the exact same vsync frame.
 * - 'localRaf': WebGL is paused or not booted -> drive via a single local requestAnimationFrame loop.
 */
export function resolveSeamlessFrameClockMode(
  state: SeamlessFrameClockState,
): SeamlessFrameClockMode {
  return state.webglReady && !state.webglPaused && state.tickerStarted ? 'liveTicker' : 'localRaf';
}

export function createSeamlessTweenMotion(params: {
  start: SeamlessCamera;
  target: SeamlessCamera;
  startAt: number;
  durationMs: number;
  reason: SeamlessFocusChangeReason;
}): SeamlessTweenMotionState {
  return {
    kind: 'tween',
    start: {...params.start},
    target: {...params.target},
    startAt: params.startAt,
    durationMs: params.durationMs,
    reason: params.reason,
    lastStepAt: null,
  };
}

export function createSeamlessInertiaMotion(params: {
  vx: number;
  vy: number;
  startAt: number;
}): SeamlessInertiaMotionState {
  return {
    kind: 'inertia',
    vx: params.vx,
    vy: params.vy,
    prevAt: params.startAt,
    lastStepAt: null,
  };
}

/**
 * Pure single-frame step for seamless camera tween or inertia motion.
 * Guarantees monotonic timestamps (prevents duplicate stepping within the same vsync frame
 * during clock handoffs) and zero-bounce clamping against world bounds.
 */
export function stepSeamlessMotion(params: SeamlessMotionStepParams): SeamlessMotionStepResult {
  const {
    state,
    now,
    currentCamera,
    viewport,
    bounds,
    decayRate = SEAMLESS_INERTIA_DECAY_RATE,
    minSpeed = SEAMLESS_INERTIA_MIN_SPEED,
  } = params;

  const reason: SeamlessFocusChangeReason = state.kind === 'tween' ? state.reason : 'pan';

  if (state.lastStepAt !== null && now <= state.lastStepAt) {
    return {
      stepped: false,
      nextCamera: null,
      reason,
      nextState: state,
      completed: false,
    };
  }

  if (state.kind === 'tween') {
    const clampedTarget = clampSeamlessCamera(state.target, viewport, bounds);
    if (state.durationMs <= 0) {
      return {
        stepped: true,
        nextCamera: clampedTarget,
        reason,
        nextState: null,
        completed: true,
      };
    }

    const elapsed = Math.max(0, now - state.startAt);
    const t = Math.min(1, elapsed / state.durationMs);
    const ease = 1 - Math.pow(1 - t, 3);
    const interp: SeamlessCamera = {
      offsetX: state.start.offsetX + (clampedTarget.offsetX - state.start.offsetX) * ease,
      offsetY: state.start.offsetY + (clampedTarget.offsetY - state.start.offsetY) * ease,
      cellPx: state.start.cellPx + (clampedTarget.cellPx - state.start.cellPx) * ease,
    };
    const nextCamera = clampSeamlessCamera(interp, viewport, bounds);
    const completed = t >= 1;

    return {
      stepped: true,
      nextCamera,
      reason,
      nextState: completed
        ? null
        : {
            ...state,
            lastStepAt: now,
          },
      completed,
    };
  }

  // Inertia motion
  const rawDt = (now - state.prevAt) / 1000;
  if (rawDt <= 0) {
    return {
      stepped: false,
      nextCamera: null,
      reason: 'pan',
      nextState: state,
      completed: false,
    };
  }

  const dt = Math.min(SEAMLESS_INERTIA_MAX_DT_SEC, rawDt);
  const decay = Math.exp(-decayRate * dt);
  let vx = state.vx * decay;
  let vy = state.vy * decay;

  if (Math.hypot(vx, vy) < minSpeed) {
    return {
      stepped: false,
      nextCamera: null,
      reason: 'pan',
      nextState: null,
      completed: true,
    };
  }

  const unclampedOffsetX = currentCamera.offsetX + vx * dt;
  const unclampedOffsetY = currentCamera.offsetY + vy * dt;

  const nextCamera = clampSeamlessCamera(
    {
      offsetX: unclampedOffsetX,
      offsetY: unclampedOffsetY,
      cellPx: currentCamera.cellPx,
    },
    viewport,
    bounds,
  );

  // Zero-bounce boundary stop: only zero an axis when clampSeamlessCamera actually clipped it
  if (Math.abs(nextCamera.offsetX - unclampedOffsetX) > 1e-4) vx = 0;
  if (Math.abs(nextCamera.offsetY - unclampedOffsetY) > 1e-4) vy = 0;

  const stillMoving = Math.hypot(vx, vy) >= minSpeed;

  return {
    stepped: true,
    nextCamera,
    reason: 'pan',
    nextState: stillMoving
      ? {
          kind: 'inertia',
          vx,
          vy,
          prevAt: now,
          lastStepAt: now,
        }
      : null,
    completed: !stillMoving,
  };
}
