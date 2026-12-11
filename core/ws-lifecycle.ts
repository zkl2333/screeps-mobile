export type AppLifecycleState = 'active' | 'background' | 'inactive' | (string & {});

export interface ManagedWsClientStatus {
  enabled: boolean;
  connected: boolean;
  authenticated: boolean;
  paused?: boolean;
  lastMessageAt: string | null;
}

export interface ManagedWsClient {
  pause(): void;
  resume(): void;
  isPaused(): boolean;
  reconnect(): boolean;
  getStatus(): ManagedWsClientStatus;
  isPrimaryUserStream?(): boolean;
  getStaleTimeoutMs?(): number;
}

export interface AppWsLifecycleControllerOptions {
  backgroundPauseDelayMs?: number;
  resumeStaggerMs?: number;
  staleCheckThresholdMs?: number;
  now?: () => number;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
}

export const DEFAULT_BACKGROUND_PAUSE_DELAY_MS = 2500;
export const DEFAULT_RESUME_STAGGER_MS = 120;
export const DEFAULT_STALE_CHECK_THRESHOLD_MS = 60_000;

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  (timer as {unref?: () => void})?.unref?.();
}

export class AppWsLifecycleController {
  private readonly backgroundPauseDelayMs: number;
  private readonly resumeStaggerMs: number;
  private readonly staleCheckThresholdMs: number;
  private readonly now: () => number;
  private readonly setTimeoutFn: typeof setTimeout;
  private readonly clearTimeoutFn: typeof clearTimeout;

  private readonly clients = new Set<ManagedWsClient>();
  private currentAppState: AppLifecycleState = 'active';
  private paused = false;
  private backgroundPauseTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly resumeStaggerTimers = new Set<ReturnType<typeof setTimeout>>();
  private lastNonActiveAtMs: number | null = null;

  constructor(options: AppWsLifecycleControllerOptions = {}) {
    this.backgroundPauseDelayMs =
      options.backgroundPauseDelayMs ?? DEFAULT_BACKGROUND_PAUSE_DELAY_MS;
    this.resumeStaggerMs = options.resumeStaggerMs ?? DEFAULT_RESUME_STAGGER_MS;
    this.staleCheckThresholdMs =
      options.staleCheckThresholdMs ?? DEFAULT_STALE_CHECK_THRESHOLD_MS;
    this.now = options.now ?? (() => Date.now());
    this.setTimeoutFn = options.setTimeoutFn ?? setTimeout;
    this.clearTimeoutFn = options.clearTimeoutFn ?? clearTimeout;
  }

  register(client: ManagedWsClient): void {
    this.clients.add(client);
  }

  unregister(client: ManagedWsClient): void {
    this.clients.delete(client);
  }

  getClientCount(): number {
    return this.clients.size;
  }

  isPaused(): boolean {
    return this.paused;
  }

  getAppState(): AppLifecycleState {
    return this.currentAppState;
  }

  handleAppStateChange(nextState: AppLifecycleState): void {
    if (nextState === 'background') {
      this.currentAppState = 'background';
      if (this.lastNonActiveAtMs === null) {
        this.lastNonActiveAtMs = this.now();
      }
      this.clearResumeStaggerTimers();
      if (this.paused || this.backgroundPauseTimer) {
        return;
      }
      if (this.backgroundPauseDelayMs <= 0) {
        this.pauseAll();
        return;
      }
      this.backgroundPauseTimer = this.setTimeoutFn(() => {
        this.backgroundPauseTimer = null;
        if (this.currentAppState === 'background' && !this.paused) {
          this.pauseAll();
        }
      }, this.backgroundPauseDelayMs);
      unrefTimer(this.backgroundPauseTimer);
      return;
    }

    if (nextState === 'active') {
      const nonActiveDurationMs =
        this.lastNonActiveAtMs !== null ? Math.max(0, this.now() - this.lastNonActiveAtMs) : 0;
      this.lastNonActiveAtMs = null;
      this.currentAppState = 'active';
      this.clearBackgroundPauseTimer();

      if (this.paused) {
        this.resumeAll();
      } else {
        this.checkConnectionHealthOnForeground(nonActiveDurationMs);
      }
      return;
    }

    // Transient states such as iOS 'inactive' (Control Center, Face ID, system sheets):
    // cancel any pending background pause timer without disconnecting active sockets.
    this.currentAppState = nextState;
    if (this.lastNonActiveAtMs === null) {
      this.lastNonActiveAtMs = this.now();
    }
    this.clearBackgroundPauseTimer();
  }

  pauseAll(): void {
    this.clearBackgroundPauseTimer();
    this.clearResumeStaggerTimers();
    this.paused = true;
    for (const client of Array.from(this.clients)) {
      try {
        client.pause();
      } catch {
        // Isolate per-client errors so remaining sockets still pause cleanly
      }
    }
  }

  resumeAll(): void {
    this.clearBackgroundPauseTimer();
    this.clearResumeStaggerTimers();
    this.paused = false;

    const toResume = Array.from(this.clients)
      .filter(client => {
        try {
          return client.isPaused();
        } catch {
          return false;
        }
      })
      .sort((a, b) => {
        const aPrimary = a.isPrimaryUserStream?.() ? 1 : 0;
        const bPrimary = b.isPrimaryUserStream?.() ? 1 : 0;
        return bPrimary - aPrimary;
      });

    for (let i = 0; i < toResume.length; i++) {
      const client = toResume[i];
      const delayMs = this.resumeStaggerMs > 0 ? i * this.resumeStaggerMs : 0;
      if (delayMs === 0) {
        this.safeResumeClient(client);
      } else {
        const timer = this.setTimeoutFn(() => {
          this.resumeStaggerTimers.delete(timer);
          if (this.paused || !this.clients.has(client)) return;
          this.safeResumeClient(client);
        }, delayMs);
        unrefTimer(timer);
        this.resumeStaggerTimers.add(timer);
      }
    }
  }

  cancelPendingTimers(): void {
    this.clearBackgroundPauseTimer();
    this.clearResumeStaggerTimers();
  }

  dispose(): void {
    this.cancelPendingTimers();
    this.clients.clear();
    this.paused = false;
    this.currentAppState = 'active';
    this.lastNonActiveAtMs = null;
  }

  private safeResumeClient(client: ManagedWsClient): void {
    try {
      if (client.isPaused()) {
        client.resume();
      }
    } catch {
      // Isolate per-client resume errors
    }
  }

  private checkConnectionHealthOnForeground(nonActiveDurationMs: number): void {
    const nowMs = this.now();
    for (const client of Array.from(this.clients)) {
      try {
        const status = client.getStatus();
        if (!status.enabled || client.isPaused()) continue;
        if (!status.connected) continue;

        const clientStaleMs = client.getStaleTimeoutMs?.();
        const effectiveThresholdMs =
          typeof clientStaleMs === 'number' && clientStaleMs > 0
            ? Math.min(clientStaleMs, this.staleCheckThresholdMs)
            : this.staleCheckThresholdMs;

        if (effectiveThresholdMs <= 0) continue;

        const lastMsgMs = status.lastMessageAt ? Date.parse(status.lastMessageAt) : NaN;
        const idleMs = Number.isFinite(lastMsgMs) ? nowMs - lastMsgMs : nonActiveDurationMs;

        const exceededClientStale =
          typeof clientStaleMs === 'number' && clientStaleMs > 0 && idleMs >= clientStaleMs;
        const exceededNonActiveStale =
          nonActiveDurationMs >= effectiveThresholdMs && idleMs >= effectiveThresholdMs;

        if (exceededClientStale || exceededNonActiveStale) {
          client.reconnect();
        }
      } catch {
        // Isolate per-client health check errors
      }
    }
  }

  private clearBackgroundPauseTimer(): void {
    if (this.backgroundPauseTimer) {
      this.clearTimeoutFn(this.backgroundPauseTimer);
      this.backgroundPauseTimer = null;
    }
  }

  private clearResumeStaggerTimers(): void {
    for (const timer of this.resumeStaggerTimers) {
      this.clearTimeoutFn(timer);
    }
    this.resumeStaggerTimers.clear();
  }
}

export const appWsLifecycleController = new AppWsLifecycleController();

export function registerManagedWsClient(client: ManagedWsClient): void {
  appWsLifecycleController.register(client);
}

export function unregisterManagedWsClient(client: ManagedWsClient): void {
  appWsLifecycleController.unregister(client);
}

export function isGlobalWsLifecyclePaused(): boolean {
  return appWsLifecycleController.isPaused();
}

export function handleAppWsLifecycleStateChange(nextState: AppLifecycleState): void {
  appWsLifecycleController.handleAppStateChange(nextState);
}

export function resetGlobalWsLifecycleForTests(): void {
  appWsLifecycleController.dispose();
}
