import {normalizeCacheServerUrl} from './cache-keys.ts';

export const SERVER_CAPABILITIES_RETRY_DELAYS_MS = [3000, 8000, 20000, 60000] as const;

export interface ServerCapabilitiesWatchTarget {
  serverUrl: string;
  token?: string | null;
}

export interface ServerCapabilitiesTimerApi {
  setTimeout: (callback: () => void, delayMs: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface ServerCapabilitiesRetrySchedulerOptions {
  retryDelaysMs?: readonly number[];
  onRetry: (target: ServerCapabilitiesWatchTarget) => void;
  isRefreshed: (normalizedKey: string) => boolean;
  timers?: ServerCapabilitiesTimerApi;
}

interface WatcherEntry {
  serverUrl: string;
  token: string | null;
}

interface ServerRetryState {
  failureCount: number;
  timerHandle: unknown | null;
}

export function resolveServerCapabilitiesRetryDelayMs(
  failureCount: number,
  retryDelaysMs: readonly number[] = SERVER_CAPABILITIES_RETRY_DELAYS_MS,
): number | null {
  if (!Number.isFinite(failureCount) || failureCount < 1 || retryDelaysMs.length === 0) {
    return null;
  }
  const index = Math.min(Math.floor(failureCount) - 1, retryDelaysMs.length - 1);
  const delay = retryDelaysMs[index];
  return Number.isFinite(delay) && delay >= 0 ? delay : null;
}

/**
 * Pure retry coordinator for `/api/version` server capability discovery.
 * Tracks active subscribers per normalized `serverUrl` so retries only run while a server
 * still has active listeners and has not succeeded in the current session.
 */
export class ServerCapabilitiesRetryScheduler {
  private readonly retryDelaysMs: readonly number[];
  private readonly onRetry: (target: ServerCapabilitiesWatchTarget) => void;
  private readonly isRefreshed: (normalizedKey: string) => boolean;
  private readonly timers: ServerCapabilitiesTimerApi;

  private nextWatcherId = 1;
  private readonly watchersByServer = new Map<string, Map<number, WatcherEntry>>();
  private readonly retryStateByServer = new Map<string, ServerRetryState>();

  constructor(options: ServerCapabilitiesRetrySchedulerOptions) {
    this.retryDelaysMs =
      options.retryDelaysMs && options.retryDelaysMs.length > 0
        ? options.retryDelaysMs
        : SERVER_CAPABILITIES_RETRY_DELAYS_MS;
    this.onRetry = options.onRetry;
    this.isRefreshed = options.isRefreshed;
    this.timers = options.timers ?? {
      setTimeout: (cb, ms) => setTimeout(cb, ms),
      clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
    };
  }

  public addWatcher(serverUrl: string | null | undefined, token?: string | null): () => void {
    const key = normalizeCacheServerUrl(serverUrl);
    if (!key || !serverUrl) {
      return () => {};
    }
    const cleanToken = typeof token === 'string' && token.length > 0 ? token : null;
    const watcherId = this.nextWatcherId++;
    let serverWatchers = this.watchersByServer.get(key);
    if (!serverWatchers) {
      serverWatchers = new Map();
      this.watchersByServer.set(key, serverWatchers);
    }
    serverWatchers.set(watcherId, {serverUrl, token: cleanToken});

    let released = false;
    return () => {
      if (released) return;
      released = true;
      const currentWatchers = this.watchersByServer.get(key);
      if (!currentWatchers) return;
      currentWatchers.delete(watcherId);
      if (currentWatchers.size === 0) {
        this.watchersByServer.delete(key);
        this.cancelTimer(key);
      }
    };
  }

  public hasActiveWatchers(serverUrlOrKey: string | null | undefined): boolean {
    const key = normalizeCacheServerUrl(serverUrlOrKey);
    if (!key) return false;
    const watchers = this.watchersByServer.get(key);
    return Boolean(watchers && watchers.size > 0);
  }

  public getFailureCount(serverUrlOrKey: string | null | undefined): number {
    const key = normalizeCacheServerUrl(serverUrlOrKey);
    if (!key) return 0;
    return this.retryStateByServer.get(key)?.failureCount ?? 0;
  }

  public hasScheduledRetry(serverUrlOrKey: string | null | undefined): boolean {
    const key = normalizeCacheServerUrl(serverUrlOrKey);
    if (!key) return false;
    const state = this.retryStateByServer.get(key);
    return Boolean(state && state.timerHandle !== null);
  }

  public getActiveTarget(
    serverUrlOrKey: string | null | undefined,
  ): ServerCapabilitiesWatchTarget | null {
    const key = normalizeCacheServerUrl(serverUrlOrKey);
    if (!key) return null;
    const watchers = this.watchersByServer.get(key);
    if (!watchers || watchers.size === 0) return null;
    let fallback: WatcherEntry | null = null;
    for (const entry of watchers.values()) {
      if (entry.token) {
        return {serverUrl: entry.serverUrl, token: entry.token};
      }
      if (!fallback) fallback = entry;
    }
    return fallback ? {serverUrl: fallback.serverUrl, token: fallback.token} : null;
  }

  public recordSuccess(serverUrlOrKey: string | null | undefined): void {
    const key = normalizeCacheServerUrl(serverUrlOrKey);
    if (!key) return;
    this.cancelTimer(key);
    this.retryStateByServer.delete(key);
  }

  public recordFailure(serverUrlOrKey: string | null | undefined): number | null {
    const key = normalizeCacheServerUrl(serverUrlOrKey);
    if (!key) return null;

    if (this.isRefreshed(key)) {
      this.recordSuccess(key);
      return null;
    }

    const prev = this.retryStateByServer.get(key);
    const nextCount = (prev?.failureCount ?? 0) + 1;
    this.cancelTimer(key);

    if (!this.hasActiveWatchers(key)) {
      this.retryStateByServer.set(key, {failureCount: nextCount, timerHandle: null});
      return null;
    }

    const delayMs = resolveServerCapabilitiesRetryDelayMs(nextCount, this.retryDelaysMs);
    if (delayMs === null) {
      this.retryStateByServer.set(key, {failureCount: nextCount, timerHandle: null});
      return null;
    }

    const handle = this.timers.setTimeout(() => {
      const current = this.retryStateByServer.get(key);
      if (current) {
        current.timerHandle = null;
      }
      if (this.isRefreshed(key)) {
        this.retryStateByServer.delete(key);
        return;
      }
      const target = this.getActiveTarget(key);
      if (!target) {
        return;
      }
      this.onRetry(target);
    }, delayMs);

    this.retryStateByServer.set(key, {
      failureCount: nextCount,
      timerHandle: handle,
    });
    return delayMs;
  }

  public cancelTimer(serverUrlOrKey: string | null | undefined): void {
    const key = normalizeCacheServerUrl(serverUrlOrKey);
    if (!key) return;
    const state = this.retryStateByServer.get(key);
    if (!state || state.timerHandle === null) return;
    const handle = state.timerHandle;
    state.timerHandle = null;
    this.timers.clearTimeout(handle);
  }

  public reset(): void {
    for (const state of this.retryStateByServer.values()) {
      if (state.timerHandle !== null) {
        this.timers.clearTimeout(state.timerHandle);
      }
    }
    this.retryStateByServer.clear();
  }
}
