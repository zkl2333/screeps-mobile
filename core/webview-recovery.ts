export interface WebViewRecoveryOptions {
  windowMs?: number;
  maxRecoveries?: number;
  now?: () => number;
}

export interface WebViewRecoveryDecision {
  shouldRecover: boolean;
  attemptCountInWindow: number;
  maxRecoveries: number;
  windowMs: number;
}

export const DEFAULT_WEBVIEW_RECOVERY_WINDOW_MS = 60_000;
export const DEFAULT_WEBVIEW_MAX_RECOVERIES = 2;

// Only time the document handshake and a continuous wait for the first screen
// draw of a complete room. Network latency belongs to the room's retry UI.
export function roomWebViewDeadline(state: {
  htmlLoaded: boolean;
  webViewReady: boolean;
  terrain: boolean;
  trusted: boolean;
  drawn: boolean;
}): 'init' | 'draw' | null {
  if (!state.htmlLoaded) return null;
  if (!state.webViewReady) return 'init';
  return state.terrain && state.trusted && !state.drawn ? 'draw' : null;
}

/**
 * Sliding-window recovery guard for WKWebView (`onContentProcessDidTerminate`) and
 * Android WebView (`onRenderProcessGone`) process terminations.
 * Allows up to `maxRecoveries` automatic remounts within `windowMs` (default: 2 per 60s),
 * then falls back to surfacing an engine error / SVG downgrade to prevent infinite reload loops.
 */
export class WebViewRecoveryGuard {
  private readonly windowMs: number;
  private readonly maxRecoveries: number;
  private readonly now: () => number;
  private recoveryTimestamps: number[] = [];

  constructor(options: WebViewRecoveryOptions = {}) {
    this.windowMs = Math.max(0, options.windowMs ?? DEFAULT_WEBVIEW_RECOVERY_WINDOW_MS);
    this.maxRecoveries = Math.max(0, Math.floor(options.maxRecoveries ?? DEFAULT_WEBVIEW_MAX_RECOVERIES));
    this.now = options.now ?? (() => Date.now());
  }

  recordTerminationAndDecide(nowMs?: number): WebViewRecoveryDecision {
    const ts = nowMs ?? this.now();
    this.pruneExpired(ts);

    if (this.recoveryTimestamps.length < this.maxRecoveries) {
      this.recoveryTimestamps.push(ts);
      return {
        shouldRecover: true,
        attemptCountInWindow: this.recoveryTimestamps.length,
        maxRecoveries: this.maxRecoveries,
        windowMs: this.windowMs,
      };
    }

    return {
      shouldRecover: false,
      attemptCountInWindow: this.recoveryTimestamps.length,
      maxRecoveries: this.maxRecoveries,
      windowMs: this.windowMs,
    };
  }

  getAttemptsInWindow(nowMs?: number): number {
    const ts = nowMs ?? this.now();
    this.pruneExpired(ts);
    return this.recoveryTimestamps.length;
  }

  reset(): void {
    this.recoveryTimestamps = [];
  }

  private pruneExpired(nowMs: number): void {
    if (this.windowMs <= 0) {
      this.recoveryTimestamps = [];
      return;
    }
    const cutoff = nowMs - this.windowMs;
    this.recoveryTimestamps = this.recoveryTimestamps.filter(ts => ts > cutoff);
  }
}
