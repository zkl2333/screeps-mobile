import type {ShardInfoSummary} from './overview.ts';

export const DEFAULT_TICK_DURATION_SECONDS = 1.25;
export const MIN_BASELINE_TICK_SECONDS = 0.6;
export const MAX_BASELINE_TICK_SECONDS = 3.5;
export const MIN_ESTIMATED_TICK_SECONDS = 0.45;
export const MAX_ESTIMATED_TICK_SECONDS = 3.5;
export const PARTIAL_FIRST_INTERVAL_RATIO = 0.65;
export const TICK_DURATION_EMA_PREV_WEIGHT = 0.6;
export const TICK_DURATION_EMA_SAMPLE_WEIGHT = 0.4;

export interface RoomTickDurationEstimatorState {
  roomKey: string | null;
  lastGameTime: number | null;
  lastFrameAtMs: number;
  observedIntervals: number;
  emaSeconds: number | null;
}

export interface EstimateTickDurationInput {
  roomKey: string;
  gameTime: number | null;
  nowMs: number;
  baselineSeconds?: number;
  explicitSeconds?: number;
  isReset?: boolean;
}

export interface EstimateTickDurationResult {
  state: RoomTickDurationEstimatorState;
  tickDuration: number;
  isSameTick: boolean;
  wasPartialFirstInterval: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function normalizeBaselineTickSeconds(rawSeconds: unknown): number {
  const num = Number(rawSeconds);
  if (!Number.isFinite(num) || num <= 0) {
    return DEFAULT_TICK_DURATION_SECONDS;
  }
  return clamp(num, MIN_BASELINE_TICK_SECONDS, MAX_BASELINE_TICK_SECONDS);
}

export function resolveShardBaselineTickSeconds(
  shardInfos: ReadonlyArray<ShardInfoSummary> | null | undefined,
  shard: string | null | undefined,
): number {
  if (!Array.isArray(shardInfos) || shardInfos.length === 0) {
    return DEFAULT_TICK_DURATION_SECONDS;
  }
  const cleanShard = String(shard ?? '').trim().toLowerCase();
  const matched = cleanShard
    ? shardInfos.find(item => String(item?.name ?? '').trim().toLowerCase() === cleanShard)
    : shardInfos[0];
  const tickMs = Number(matched?.tickDurationMs ?? matched?.tick);
  if (!Number.isFinite(tickMs) || tickMs <= 0) {
    return DEFAULT_TICK_DURATION_SECONDS;
  }
  return normalizeBaselineTickSeconds(tickMs / 1000);
}

export function createRoomTickDurationEstimatorState(): RoomTickDurationEstimatorState {
  return {
    roomKey: null,
    lastGameTime: null,
    lastFrameAtMs: 0,
    observedIntervals: 0,
    emaSeconds: null,
  };
}

/**
 * Pure tick duration estimator for live room animations.
 *
 * - Room switch / reset always returns `tickDuration = 0` and resets interval observation.
 * - Duplicate updates with the same `gameTime` report `isSameTick = true` and preserve estimator state.
 * - First post-subscribe interval (`observedIntervals === 0`) shorter than `baseline * 0.65`
 *   is treated as a partial tail-of-tick subscription artifact: returns `baseline` directly without
 *   polluting the EMA.
 * - Subsequent single-tick (or 2-tick catch-up) intervals update an EMA clamped to `[0.45, 3.5]`.
 */
export function estimateNextTickDuration(
  prev: RoomTickDurationEstimatorState,
  input: EstimateTickDurationInput,
): EstimateTickDurationResult {
  const baseline = normalizeBaselineTickSeconds(input.baselineSeconds);
  const nowMs = Number.isFinite(input.nowMs) ? input.nowMs : 0;
  const gameTime =
    typeof input.gameTime === 'number' && Number.isFinite(input.gameTime) ? input.gameTime : null;
  const isRoomSwitch = Boolean(input.isReset || prev.roomKey !== input.roomKey);

  if (isRoomSwitch) {
    return {
      state: {
        roomKey: input.roomKey,
        lastGameTime: gameTime,
        lastFrameAtMs: gameTime !== null ? nowMs : 0,
        observedIntervals: 0,
        emaSeconds: null,
      },
      tickDuration: 0,
      isSameTick: false,
      wasPartialFirstInterval: false,
    };
  }

  if (typeof input.explicitSeconds === 'number' && Number.isFinite(input.explicitSeconds)) {
    const isSameTick = gameTime !== null && prev.lastGameTime !== null && gameTime === prev.lastGameTime;
    return {
      state: {
        ...prev,
        roomKey: input.roomKey,
        lastGameTime: gameTime,
        lastFrameAtMs: nowMs,
      },
      tickDuration: isSameTick ? 0 : Math.max(0, input.explicitSeconds),
      isSameTick,
      wasPartialFirstInterval: false,
    };
  }

  // Still awaiting first frame carrying a real gameTime
  if (gameTime === null) {
    return {
      state: prev,
      tickDuration: 0,
      isSameTick: prev.lastGameTime === null,
      wasPartialFirstInterval: false,
    };
  }

  // First real gameTime arriving after an empty/terrain-only room init
  if (prev.lastGameTime === null) {
    return {
      state: {
        roomKey: input.roomKey,
        lastGameTime: gameTime,
        lastFrameAtMs: nowMs,
        observedIntervals: 0,
        emaSeconds: null,
      },
      tickDuration: 0,
      isSameTick: false,
      wasPartialFirstInterval: false,
    };
  }

  const deltaTicks = gameTime - prev.lastGameTime;

  // Same gameTime re-emission (e.g. late terrain or unrelated re-render) -> never interrupt tween
  if (deltaTicks === 0) {
    return {
      state: prev,
      tickDuration: 0,
      isSameTick: true,
      wasPartialFirstInterval: false,
    };
  }

  // Backwards jump or > 2 tick skip -> snap cleanly and restart interval tracking
  if (deltaTicks < 0 || deltaTicks > 2) {
    return {
      state: {
        roomKey: input.roomKey,
        lastGameTime: gameTime,
        lastFrameAtMs: nowMs,
        observedIntervals: 0,
        emaSeconds: null,
      },
      tickDuration: 0,
      isSameTick: false,
      wasPartialFirstInterval: false,
    };
  }

  const rawElapsedSec =
    prev.lastFrameAtMs > 0 ? Math.max(0, (nowMs - prev.lastFrameAtMs) / 1000) : baseline;

  // Guard against subscribing near the end of a server tick (e.g. 80~250ms before T+1)
  if (prev.observedIntervals === 0 && rawElapsedSec < baseline * PARTIAL_FIRST_INTERVAL_RATIO) {
    return {
      state: {
        roomKey: input.roomKey,
        lastGameTime: gameTime,
        lastFrameAtMs: nowMs,
        observedIntervals: 1,
        emaSeconds: prev.emaSeconds,
      },
      tickDuration: clamp(baseline, MIN_ESTIMATED_TICK_SECONDS, MAX_ESTIMATED_TICK_SECONDS),
      isSameTick: false,
      wasPartialFirstInterval: true,
    };
  }

  const perTickSec = rawElapsedSec / deltaTicks;
  const clampedSample = clamp(perTickSec, MIN_ESTIMATED_TICK_SECONDS, MAX_ESTIMATED_TICK_SECONDS);
  const prevEma = prev.emaSeconds ?? baseline;
  const nextEma = clamp(
    prevEma * TICK_DURATION_EMA_PREV_WEIGHT + clampedSample * TICK_DURATION_EMA_SAMPLE_WEIGHT,
    MIN_ESTIMATED_TICK_SECONDS,
    MAX_ESTIMATED_TICK_SECONDS,
  );

  return {
    state: {
      roomKey: input.roomKey,
      lastGameTime: gameTime,
      lastFrameAtMs: nowMs,
      observedIntervals: prev.observedIntervals + 1,
      emaSeconds: nextEma,
    },
    tickDuration: nextEma,
    isSameTick: false,
    wasPartialFirstInterval: false,
  };
}
