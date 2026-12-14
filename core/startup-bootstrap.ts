import type {AuthMode} from './auth-session.ts';
import type {ScreepsUserOverviewResponse} from './screeps-api.ts';

export const STARTUP_SPLASH_FALLBACK_TIMEOUT_MS = 2000;
export const STARTUP_SPLASH_FADE_DURATION_MS = 220;

export interface StartupReadinessState {
  settingsLoaded: boolean;
  authHydrated: boolean;
  authMode: AuthMode;
  inLoginRoute: boolean;
  fallbackElapsed: boolean;
}

export function isStartupSplashReady(state: StartupReadinessState): boolean {
  if (state.fallbackElapsed) {
    return true;
  }
  if (!state.settingsLoaded || !state.authHydrated) {
    return false;
  }
  if (state.authMode === 'unauthenticated') {
    return state.inLoginRoute;
  }
  return state.authMode === 'live' || state.authMode === 'demo';
}

function isNonEmptyObjectOrArray(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (value !== null && typeof value === 'object') {
    return Object.keys(value).length > 0;
  }
  return false;
}

/**
 * Validates raw Screeps `/api/user/overview` payloads before persisting or hydrating
 * from disk so empty or error responses are never cached.
 */
export function isOverviewStatsPayloadValid(raw: unknown): raw is ScreepsUserOverviewResponse {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  const record = raw as Record<string, unknown>;
  if (record.error) {
    return false;
  }
  if (record.ok !== undefined && record.ok !== 1) {
    return false;
  }
  return (
    isNonEmptyObjectOrArray(record.shards) ||
    isNonEmptyObjectOrArray(record.stats) ||
    isNonEmptyObjectOrArray(record.totals) ||
    isNonEmptyObjectOrArray(record.rooms)
  );
}
