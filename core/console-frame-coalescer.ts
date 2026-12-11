export interface ConsoleFrameFlushPayload {
  bufferDirty: boolean;
  lastServerTime: number | null;
}

export interface ConsoleFrameCoalescerOptions {
  windowMs?: number;
  onFlush: (payload: ConsoleFrameFlushPayload) => void;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
}

export const DEFAULT_CONSOLE_COALESCE_WINDOW_MS = 120;

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  (timer as {unref?: () => void})?.unref?.();
}

/**
 * Fixed-window trailing coalescer for high-frequency console/CPU/time WS frames.
 * - Guarantees bounded first-frame latency (at most `windowMs`, never starved like debounce).
 * - Collapses bursts of frames arriving within `windowMs` into a single flush callback.
 */
export class ConsoleFrameCoalescer {
  private readonly windowMs: number;
  private readonly onFlush: (payload: ConsoleFrameFlushPayload) => void;
  private readonly setTimeoutFn: typeof setTimeout;
  private readonly clearTimeoutFn: typeof clearTimeout;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private bufferDirty = false;
  private pendingServerTime: number | null = null;

  constructor(options: ConsoleFrameCoalescerOptions) {
    this.windowMs = options.windowMs ?? DEFAULT_CONSOLE_COALESCE_WINDOW_MS;
    this.onFlush = options.onFlush;
    this.setTimeoutFn = options.setTimeoutFn ?? setTimeout;
    this.clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
  }

  markBufferDirty(): void {
    this.bufferDirty = true;
    this.ensureScheduled();
  }

  markServerTime(time: number | null): void {
    if (time === null || !Number.isFinite(time)) return;
    this.pendingServerTime = time;
    this.ensureScheduled();
  }

  hasPending(): boolean {
    return this.timer !== null || this.bufferDirty || this.pendingServerTime !== null;
  }

  flush(): void {
    this.clearTimer();
    if (!this.bufferDirty && this.pendingServerTime === null) {
      return;
    }
    const payload: ConsoleFrameFlushPayload = {
      bufferDirty: this.bufferDirty,
      lastServerTime: this.pendingServerTime,
    };
    this.bufferDirty = false;
    this.pendingServerTime = null;
    this.onFlush(payload);
  }

  cancel(): void {
    this.clearTimer();
    this.bufferDirty = false;
    this.pendingServerTime = null;
  }

  private ensureScheduled(): void {
    if (this.timer !== null) return;
    if (this.windowMs <= 0) {
      this.flush();
      return;
    }
    this.timer = this.setTimeoutFn(() => {
      this.timer = null;
      this.flush();
    }, this.windowMs);
    unrefTimer(this.timer);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      this.clearTimeoutFn(this.timer);
      this.timer = null;
    }
  }
}

export interface BurstThrottleOptions {
  windowMs?: number;
  onFlush: () => void;
  now?: () => number;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
}

/**
 * Leading+trailing throttle for burst protection (e.g. LiveRoom WS reconnect burst or fast private shards):
 * - Normal ticks spaced >= `windowMs` apart commit immediately with 0ms delay.
 * - Rapid frame bursts within `windowMs` coalesce into a single trailing commit at window end.
 */
export class BurstFrameThrottle {
  private readonly windowMs: number;
  private readonly onFlush: () => void;
  private readonly now: () => number;
  private readonly setTimeoutFn: typeof setTimeout;
  private readonly clearTimeoutFn: typeof clearTimeout;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastFlushAtMs: number | null = null;

  constructor(options: BurstThrottleOptions) {
    this.windowMs = options.windowMs ?? 80;
    this.onFlush = options.onFlush;
    this.now = options.now ?? (() => Date.now());
    this.setTimeoutFn = options.setTimeoutFn ?? setTimeout;
    this.clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
  }

  trigger(): void {
    const nowMs = this.now();
    if (
      this.timer === null &&
      (this.windowMs <= 0 ||
        this.lastFlushAtMs === null ||
        nowMs - this.lastFlushAtMs >= this.windowMs)
    ) {
      this.lastFlushAtMs = nowMs;
      this.onFlush();
      return;
    }

    if (this.timer !== null) {
      return;
    }

    const elapsed = this.lastFlushAtMs !== null ? nowMs - this.lastFlushAtMs : 0;
    const remaining = Math.max(1, this.windowMs - elapsed);
    this.timer = this.setTimeoutFn(() => {
      this.timer = null;
      this.lastFlushAtMs = this.now();
      this.onFlush();
    }, remaining);
    unrefTimer(this.timer);
  }

  cancel(): void {
    if (this.timer !== null) {
      this.clearTimeoutFn(this.timer);
      this.timer = null;
    }
  }

  reset(): void {
    this.cancel();
    this.lastFlushAtMs = null;
  }
}
