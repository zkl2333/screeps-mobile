import {t, type SupportedLocale} from './i18n/index.ts';
import type {ServerPresetId} from './screeps-routing.ts';

export const OFFICIAL_RATE_LIMIT_HOST = 'screeps.com';
export const OFFICIAL_NO_RATE_LIMIT_URL = 'https://screeps.com/a/#!/account/auth-tokens/noratelimit';
export const OFFICIAL_QUERY_TOKEN_URL = 'https://screeps.com/api/auth/query-token';

export const LOW_REMAINING_THRESHOLD = 5;
export const LOW_REMAINING_RATIO = 0.1;
export const DEFAULT_429_BLOCK_FALLBACK_MS = 60_000;
export const ENDPOINT_FALLBACK_FRESHNESS_MS = 60 * 60 * 1000;

const MIN_REASONABLE_TIMESTAMP_MS = 1_500_000_000_000; // 2017-07
const MAX_REASONABLE_TIMESTAMP_MS = 4_102_444_800_000; // 2100-01

export type HeadersLike =
  | {get(name: string): string | null}
  | Record<string, string | number | null | undefined>;

export interface RateLimitSnapshot {
  limit: number | null;
  remaining: number | null;
  resetAtMs: number | null;
  retryAfterMs: number | null;
  isRateLimited: boolean;
}

export interface QueryTokenStatus {
  ok: boolean;
  tokenId: string | null;
  full: boolean;
  noRatelimitUntilMs: number | null;
  isNoRateLimitActive: boolean;
}

export type RateLimitAlertLevel = 'unblocked' | 'limited' | 'low' | 'normal';

export interface RateLimitEndpointRecord {
  endpoint: string;
  method: string;
  limit: number | null;
  remaining: number | null;
  resetAtMs: number | null;
  updatedAtMs: number;
}

export interface RateLimitBlockedRecord {
  endpoint: string;
  resetAtMs: number;
  atMs: number;
  retryAfterMs: number | null;
}

export interface RateLimitEvaluationInput {
  eligible: boolean;
  noRatelimitUntilMs: number | null;
  lastBlocked: RateLimitBlockedRecord | null;
  endpoints: Record<string, RateLimitEndpointRecord>;
}

export interface RateLimitAlertEvaluation {
  level: RateLimitAlertLevel;
  shouldShowPill: boolean;
  unblockedRemainingMs: number | null;
  blockedRemainingMs: number | null;
  blockedEndpoint: string | null;
  lowRemaining: number | null;
  lowLimit: number | null;
  lowResetAtMs: number | null;
  lowEndpoint: string | null;
}

export function isOfficialRateLimitServer(
  serverUrl?: string | null,
  serverPreset?: ServerPresetId | null,
): boolean {
  const raw = typeof serverUrl === 'string' ? serverUrl.trim() : '';
  if (raw) {
    const withProtocol = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) ? raw : `https://${raw}`;
    try {
      const parsed = new URL(withProtocol);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return false;
      }
      return parsed.hostname.toLowerCase() === OFFICIAL_RATE_LIMIT_HOST;
    } catch {
      return false;
    }
  }
  return serverPreset === 'official' || serverPreset === 'season' || serverPreset === 'ptr';
}

export function buildNoRateLimitUrl(token: string): string {
  const clean = String(token ?? '').trim();
  if (!clean) {
    throw new Error('Auth token is required to build no-ratelimit URL');
  }
  return `${OFFICIAL_NO_RATE_LIMIT_URL}?token=${encodeURIComponent(clean)}`;
}

export function buildQueryTokenUrl(token: string): string {
  const clean = String(token ?? '').trim();
  if (!clean) {
    throw new Error('Auth token is required to build query-token URL');
  }
  return `${OFFICIAL_QUERY_TOKEN_URL}?token=${encodeURIComponent(clean)}`;
}

export function normalizeRateLimitEndpoint(endpoint: string): string {
  const raw = String(endpoint ?? '').trim();
  if (!raw) return '/';

  let pathname = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      pathname = new URL(raw).pathname;
    } catch {
      pathname = raw;
    }
  }

  const queryIndex = pathname.indexOf('?');
  if (queryIndex !== -1) {
    pathname = pathname.slice(0, queryIndex);
  }

  pathname = pathname.replace(/^\/(?:season|ptr)(?=\/api\/)/i, '');
  if (!pathname.startsWith('/')) {
    pathname = `/${pathname}`;
  }
  return pathname.replace(/\/+$/, '') || '/';
}

function readHeaderValue(headers: HeadersLike | null | undefined, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as {get?: unknown}).get === 'function') {
    const value = (headers as {get(headerName: string): string | null}).get(name);
    return value === null || value === undefined ? null : String(value).trim() || null;
  }

  const lower = name.toLowerCase();
  for (const [key, val] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() === lower) {
      if (val === null || val === undefined) return null;
      const str = String(val).trim();
      return str || null;
    }
  }
  return null;
}

function parseNonNegativeInt(raw: string | null): number | null {
  if (!raw) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.floor(num);
}

function parseResetTimestampMs(raw: string | null): number | null {
  if (!raw) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  // Screeps X-RateLimit-Reset is UTC epoch seconds; accept ms defensively if already >= 1e11.
  const ms = num >= 100_000_000_000 ? Math.floor(num) : Math.floor(num * 1000);
  if (ms < MIN_REASONABLE_TIMESTAMP_MS || ms > MAX_REASONABLE_TIMESTAMP_MS) {
    return null;
  }
  return ms;
}

function extractBodyMessage(bodyTextOrError: unknown): string {
  if (typeof bodyTextOrError === 'string') {
    return bodyTextOrError;
  }
  if (bodyTextOrError && typeof bodyTextOrError === 'object') {
    const rec = bodyTextOrError as Record<string, unknown>;
    if (typeof rec.error === 'string') return rec.error;
    if (typeof rec.message === 'string') return rec.message;
  }
  return '';
}

function parseRetryAfterMsFromText(text: string): number | null {
  if (!text) return null;
  const msMatch = /retry\s+after\s+(\d+)\s*ms\b/i.exec(text);
  if (msMatch) {
    const ms = Number(msMatch[1]);
    if (Number.isFinite(ms) && ms > 0) return Math.floor(ms);
  }
  const secMatch = /retry\s+after\s+(\d+(?:\.\d+)?)\s*s(?:ec(?:ond)?s?)?\b/i.exec(text);
  if (secMatch) {
    const ms = Math.round(Number(secMatch[1]) * 1000);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return null;
}

export function parseRateLimitHeaders(
  headers: HeadersLike | null | undefined,
  bodyTextOrError?: unknown,
  nowMs = Date.now(),
  status?: number,
): RateLimitSnapshot | null {
  const limit = parseNonNegativeInt(readHeaderValue(headers, 'X-RateLimit-Limit'));
  const remaining = parseNonNegativeInt(readHeaderValue(headers, 'X-RateLimit-Remaining'));
  let resetAtMs = parseResetTimestampMs(readHeaderValue(headers, 'X-RateLimit-Reset'));

  const bodyText = extractBodyMessage(bodyTextOrError);
  let retryAfterMs = parseRetryAfterMsFromText(bodyText);

  if (retryAfterMs === null) {
    const retryAfterHeader = readHeaderValue(headers, 'Retry-After');
    if (retryAfterHeader) {
      const numericSeconds = Number(retryAfterHeader);
      if (Number.isFinite(numericSeconds) && numericSeconds > 0) {
        retryAfterMs = Math.round(numericSeconds * 1000);
      } else {
        const parsedDate = Date.parse(retryAfterHeader);
        if (Number.isFinite(parsedDate) && parsedDate > nowMs) {
          retryAfterMs = Math.max(0, Math.round(parsedDate - nowMs));
        }
      }
    }
  }

  if (resetAtMs === null && retryAfterMs !== null && retryAfterMs > 0) {
    resetAtMs = nowMs + retryAfterMs;
  }

  const isRateLimited =
    status === 429 ||
    (retryAfterMs !== null && retryAfterMs > 0) ||
    /rate\s*limit\s*exceeded/i.test(bodyText);

  if (
    limit === null &&
    remaining === null &&
    resetAtMs === null &&
    retryAfterMs === null &&
    !isRateLimited
  ) {
    return null;
  }

  return {
    limit,
    remaining,
    resetAtMs,
    retryAfterMs,
    isRateLimited,
  };
}

export function parseQueryTokenResponse(
  payload: unknown,
  nowMs = Date.now(),
): QueryTokenStatus {
  if (!payload || typeof payload !== 'object') {
    return {
      ok: false,
      tokenId: null,
      full: false,
      noRatelimitUntilMs: null,
      isNoRateLimitActive: false,
    };
  }

  const rec = payload as Record<string, unknown>;
  const ok = rec.ok === 1 || rec.ok === true;
  const tokenObj =
    rec.token && typeof rec.token === 'object' ? (rec.token as Record<string, unknown>) : null;

  const tokenId = tokenObj && typeof tokenObj._id === 'string' && tokenObj._id ? tokenObj._id : null;
  const full = Boolean(tokenObj && tokenObj.full === true);

  let noRatelimitUntilMs: number | null = null;
  if (tokenObj && tokenObj.noRatelimitUntil !== undefined && tokenObj.noRatelimitUntil !== null) {
    const rawUntil = Number(tokenObj.noRatelimitUntil);
    if (
      Number.isFinite(rawUntil) &&
      rawUntil >= MIN_REASONABLE_TIMESTAMP_MS &&
      rawUntil <= MAX_REASONABLE_TIMESTAMP_MS
    ) {
      noRatelimitUntilMs = Math.floor(rawUntil);
    }
  }

  const isNoRateLimitActive = noRatelimitUntilMs !== null && noRatelimitUntilMs > nowMs;

  return {
    ok,
    tokenId,
    full,
    noRatelimitUntilMs,
    isNoRateLimitActive,
  };
}

function isLowQuotaRecord(record: RateLimitEndpointRecord, nowMs: number): boolean {
  if (record.remaining === null || record.remaining < 0) return false;
  if (record.resetAtMs !== null) {
    if (record.resetAtMs <= nowMs) return false;
  } else if (nowMs - record.updatedAtMs > ENDPOINT_FALLBACK_FRESHNESS_MS) {
    return false;
  }

  if (record.remaining <= LOW_REMAINING_THRESHOLD) {
    return true;
  }
  if (record.limit !== null && record.limit > 0) {
    return record.remaining / record.limit <= LOW_REMAINING_RATIO;
  }
  return false;
}

export function evaluateRateLimitAlert(
  state: RateLimitEvaluationInput,
  nowMs = Date.now(),
): RateLimitAlertEvaluation {
  const empty: RateLimitAlertEvaluation = {
    level: 'normal',
    shouldShowPill: false,
    unblockedRemainingMs: null,
    blockedRemainingMs: null,
    blockedEndpoint: null,
    lowRemaining: null,
    lowLimit: null,
    lowResetAtMs: null,
    lowEndpoint: null,
  };

  if (!state.eligible) {
    return empty;
  }

  if (state.noRatelimitUntilMs !== null && state.noRatelimitUntilMs > nowMs) {
    return {
      ...empty,
      level: 'unblocked',
      shouldShowPill: false,
      unblockedRemainingMs: state.noRatelimitUntilMs - nowMs,
    };
  }

  if (state.lastBlocked !== null && state.lastBlocked.resetAtMs > nowMs) {
    return {
      ...empty,
      level: 'limited',
      shouldShowPill: true,
      blockedRemainingMs: state.lastBlocked.resetAtMs - nowMs,
      blockedEndpoint: state.lastBlocked.endpoint,
    };
  }

  let mostUrgent: RateLimitEndpointRecord | null = null;
  for (const record of Object.values(state.endpoints)) {
    if (!isLowQuotaRecord(record, nowMs)) continue;
    if (!mostUrgent) {
      mostUrgent = record;
      continue;
    }

    const curRem = record.remaining ?? Number.POSITIVE_INFINITY;
    const bestRem = mostUrgent.remaining ?? Number.POSITIVE_INFINITY;
    if (curRem < bestRem) {
      mostUrgent = record;
      continue;
    }
    if (curRem === bestRem) {
      const curRatio = record.limit && record.limit > 0 ? curRem / record.limit : 1;
      const bestRatio = mostUrgent.limit && mostUrgent.limit > 0 ? bestRem / mostUrgent.limit : 1;
      if (curRatio < bestRatio || (curRatio === bestRatio && record.updatedAtMs > mostUrgent.updatedAtMs)) {
        mostUrgent = record;
      }
    }
  }

  if (mostUrgent) {
    if (mostUrgent.remaining === 0) {
      return {
        ...empty,
        level: 'limited',
        shouldShowPill: true,
        blockedRemainingMs:
          mostUrgent.resetAtMs !== null ? Math.max(0, mostUrgent.resetAtMs - nowMs) : null,
        blockedEndpoint: mostUrgent.endpoint,
        lowRemaining: 0,
        lowLimit: mostUrgent.limit,
        lowResetAtMs: mostUrgent.resetAtMs,
        lowEndpoint: mostUrgent.endpoint,
      };
    }
    return {
      ...empty,
      level: 'low',
      shouldShowPill: true,
      lowRemaining: mostUrgent.remaining,
      lowLimit: mostUrgent.limit,
      lowResetAtMs: mostUrgent.resetAtMs,
      lowEndpoint: mostUrgent.endpoint,
    };
  }

  return empty;
}

export function isRateLimitApiError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as {
    status?: unknown;
    rateLimit?: {isRateLimited?: unknown} | null;
  };
  if (candidate.status === 429) return true;
  if (candidate.rateLimit && candidate.rateLimit.isRateLimited === true) return true;
  return false;
}

export function shouldShowMapErrorRetryPill(params: {
  mapError: string | null;
  mapErrorIsRateLimited: boolean;
  rateLimitPillVisible: boolean;
}): boolean {
  if (!params.mapError) return false;
  if (params.mapErrorIsRateLimited && params.rateLimitPillVisible) return false;
  return true;
}

export function formatRateLimitDuration(ms: number, locale?: SupportedLocale): string {
  const opts = locale ? {lng: locale} : undefined;
  const safeMs = Number.isFinite(ms) && ms > 0 ? ms : 0;

  if (safeMs < 60_000) {
    const seconds = safeMs === 0 ? 0 : Math.max(1, Math.ceil(safeMs / 1000));
    return t('account.rateLimit.durationSeconds', {...opts, seconds});
  }

  const totalMinutes = Math.floor(safeMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours > 0 && minutes > 0) {
    return t('account.rateLimit.durationHoursMinutes', {...opts, hours, minutes});
  }
  if (hours > 0) {
    return t('account.rateLimit.durationHours', {...opts, hours});
  }
  return t('account.rateLimit.durationMinutes', {...opts, minutes: Math.max(1, minutes)});
}
