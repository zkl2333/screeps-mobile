import {normalizeCacheServerUrl} from './cache-keys.ts';

const MAX_KNOWN_TOKENS = 32;

export interface ActiveTokenSessionInfo {
  sessionGen: number;
}

export interface RegisterActiveTokenSessionOptions {
  serverUrl: string;
  initialToken: string;
  onTokenRotated?: (nextToken: string, info: ActiveTokenSessionInfo) => void;
  reauthenticate?: () => Promise<string | null>;
  onAuthExpired?: (info: ActiveTokenSessionInfo) => void;
}

interface ActiveTokenSession {
  gen: number;
  serverUrl: string;
  sessionHandleToken: string;
  currentToken: string;
  knownTokens: Set<string>;
  authExpired: boolean;
  inFlightReauth: Promise<string | null> | null;
  onTokenRotated?: (nextToken: string, info: ActiveTokenSessionInfo) => void;
  reauthenticate?: () => Promise<string | null>;
  onAuthExpired?: (info: ActiveTokenSessionInfo) => void;
  recoveryListeners: Set<(nextToken: string) => void>;
}

let nextSessionGen = 1;
let activeSession: ActiveTokenSession | null = null;

function rememberToken(session: ActiveTokenSession, token: string): void {
  const clean = token.trim();
  if (!clean) return;
  if (session.knownTokens.has(clean)) {
    session.knownTokens.delete(clean);
  }
  session.knownTokens.add(clean);
  while (session.knownTokens.size > MAX_KNOWN_TOKENS) {
    const oldest = session.knownTokens.values().next().value;
    if (oldest === undefined) break;
    session.knownTokens.delete(oldest);
  }
}

function getMatchingSession(
  serverUrl: string | null | undefined,
  configuredToken: string | null | undefined,
): ActiveTokenSession | null {
  if (!activeSession) return null;
  const cleanUrl = normalizeCacheServerUrl(serverUrl);
  const cleanToken = typeof configuredToken === 'string' ? configuredToken.trim() : '';
  if (!cleanUrl || !cleanToken) return null;
  if (activeSession.serverUrl !== cleanUrl) return null;
  if (
    cleanToken === activeSession.sessionHandleToken ||
    activeSession.knownTokens.has(cleanToken)
  ) {
    return activeSession;
  }
  return null;
}

function notifyRotated(
  session: ActiveTokenSession,
  nextToken: string,
  options: {notifyRotation: boolean; notifyRecovery: boolean},
): void {
  if (options.notifyRotation && session.onTokenRotated) {
    try {
      session.onTokenRotated(nextToken, {sessionGen: session.gen});
    } catch {
      // Never allow persistence observers to break token rotation
    }
  }
  if (options.notifyRecovery && session.recoveryListeners.size > 0) {
    for (const listener of [...session.recoveryListeners]) {
      try {
        listener(nextToken);
      } catch {
        // Never allow recovery subscribers to break token rotation
      }
    }
  }
}

function markAuthExpired(session: ActiveTokenSession): void {
  if (session.authExpired) return;
  session.authExpired = true;
  if (session.onAuthExpired) {
    try {
      session.onAuthExpired({sessionGen: session.gen});
    } catch {
      // Never allow UI observers to break auth expiration handling
    }
  }
}

function isAuthRejectionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const status = (error as {status?: unknown}).status;
  return status === 401 || status === 403;
}

/**
 * Registers the currently active authenticated session handle.
 *
 * Screeps `@screeps/backend` issues short-lived (60s TTL) session tokens that
 * rotate on HTTP responses (`X-Token`) and WebSocket handshakes (`auth ok <token>`).
 * Keeping `sessionHandleToken` stable while tracking mutable `currentToken` here
 * prevents React effects, WebSocket identities, and rate-limit buckets from resetting
 * on every rotation.
 */
export function registerActiveTokenSession(
  options: RegisterActiveTokenSessionOptions,
): () => void {
  const cleanUrl = normalizeCacheServerUrl(options.serverUrl);
  const cleanToken = typeof options.initialToken === 'string' ? options.initialToken.trim() : '';
  if (!cleanUrl || !cleanToken) {
    return () => {};
  }

  const gen = nextSessionGen++;
  const knownTokens = new Set<string>([cleanToken]);
  activeSession = {
    gen,
    serverUrl: cleanUrl,
    sessionHandleToken: cleanToken,
    currentToken: cleanToken,
    knownTokens,
    authExpired: false,
    inFlightReauth: null,
    onTokenRotated: options.onTokenRotated,
    reauthenticate: options.reauthenticate,
    onAuthExpired: options.onAuthExpired,
    recoveryListeners: new Set(),
  };

  return () => {
    if (activeSession && activeSession.gen === gen) {
      nextSessionGen += 1;
      activeSession = null;
    }
  };
}

export function clearActiveTokenSession(): void {
  nextSessionGen += 1;
  activeSession = null;
}

/**
 * Returns the latest rotated token only when `(serverUrl, configuredToken)` matches
 * the active session; otherwise returns `configuredToken` unchanged so standalone
 * clients, probes, and unit tests stay isolated.
 */
export function resolveSessionToken(
  serverUrl: string,
  configuredToken: string | undefined,
  fallbackToken?: string,
): string | undefined {
  if (!configuredToken) return configuredToken;
  const session = getMatchingSession(serverUrl, configuredToken);
  if (!session) return fallbackToken ?? configuredToken;
  return session.currentToken;
}

/**
 * Records a rotated token received from `@screeps/backend` HTTP `X-Token` headers
 * or WebSocket `auth ok <token>` frames.
 */
export function reportSessionTokenRotation(
  serverUrl: string,
  configuredToken: string | undefined,
  nextToken: string | null | undefined,
): boolean {
  const cleanNext = typeof nextToken === 'string' ? nextToken.trim() : '';
  if (!cleanNext) return false;
  const session = getMatchingSession(serverUrl, configuredToken);
  if (!session) return false;

  const prevToken = session.currentToken;
  const wasAuthExpired = session.authExpired;
  if (prevToken === cleanNext && !wasAuthExpired) {
    return false;
  }

  session.currentToken = cleanNext;
  rememberToken(session, cleanNext);
  session.authExpired = false;

  const changed = prevToken !== cleanNext;
  notifyRotated(session, cleanNext, {
    notifyRotation: changed,
    notifyRecovery: wasAuthExpired || changed,
  });
  return true;
}

/**
 * Attempts to recover an invalidated session token with single-flight reauthentication.
 *
 * - Returns `null` when the caller does not belong to the active session.
 * - Returns the newer `currentToken` immediately when another request already rotated it.
 * - Short-circuits to `null` once `authExpired` is tripped to avoid reauth storms.
 * - Trips `authExpired` on `null` results or 401/403 rejections; transient network/timeout/5xx
 *   errors leave `authExpired` false so later requests can retry.
 */
export async function recoverSessionToken(
  serverUrl: string,
  configuredToken: string | undefined,
  failedToken: string | undefined,
): Promise<string | null> {
  const session = getMatchingSession(serverUrl, configuredToken);
  if (!session) return null;

  const gen = session.gen;
  const cleanFailed = typeof failedToken === 'string' ? failedToken.trim() : '';

  if (session.currentToken !== cleanFailed && !session.authExpired) {
    return session.currentToken;
  }
  if (session.authExpired) {
    return null;
  }
  if (session.inFlightReauth) {
    return session.inFlightReauth;
  }
  if (!session.reauthenticate) {
    markAuthExpired(session);
    return null;
  }

  const reauthenticate = session.reauthenticate;
  let pending: Promise<string | null> | null = null;
  pending = (async () => {
    try {
      const result = await reauthenticate();
      if (!activeSession || activeSession.gen !== gen) {
        return null;
      }
      const cleanNext = typeof result === 'string' ? result.trim() : '';
      if (!cleanNext) {
        markAuthExpired(session);
        return null;
      }
      const prevToken = session.currentToken;
      const wasAuthExpired = session.authExpired;
      session.currentToken = cleanNext;
      rememberToken(session, cleanNext);
      session.authExpired = false;
      const changed = prevToken !== cleanNext;
      notifyRotated(session, cleanNext, {
        notifyRotation: changed,
        notifyRecovery: wasAuthExpired || changed,
      });
      return cleanNext;
    } catch (error) {
      if (!activeSession || activeSession.gen !== gen) {
        return null;
      }
      if (isAuthRejectionError(error)) {
        markAuthExpired(session);
      }
      return null;
    } finally {
      if (pending && session.inFlightReauth === pending) {
        session.inFlightReauth = null;
      }
    }
  })();

  session.inFlightReauth = pending;
  return pending;
}

/**
 * Subscribes to token recovery/rotation events for the matching active session so a
 * WebSocket stopped in `authFailed` state can reconnect once a fresh token arrives.
 */
export function subscribeSessionTokenRecovery(
  serverUrl: string,
  configuredToken: string | undefined,
  listener: (nextToken: string) => void,
): () => void {
  const session = getMatchingSession(serverUrl, configuredToken);
  if (!session) {
    return () => {};
  }
  session.recoveryListeners.add(listener);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    session.recoveryListeners.delete(listener);
  };
}
