import {
  buildFallbackBadgeSvg,
  buildInvaderFallbackBadgeSvg,
  isInvaderUser,
  sanitizeSvgXml,
  shouldFetchOfficialBadge,
  type OfficialBadgeParams,
} from '@core/badge';
import {utf8ToBase64} from '@core/official-renderer-bridge';
import {ScreepsApiClient} from '@core/screeps-api';

export const BADGE_NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_BADGE_CONCURRENCY = 4;

const officialBadgeDataUriCache = new Map<string, string>();
const officialBadgeFailureUntil = new Map<string, number>();
const inFlightBadgeFetches = new Map<string, Promise<string | null>>();
const fallbackBadgeDataUriCache = new Map<string, string>();

function badgeCacheKey(serverUrl: string, username: string): string {
  const canonical = isInvaderUser(null, username) ? 'Invader' : username.trim();
  return `${serverUrl}|${canonical}`;
}

/**
 * Sanitizes a raw SVG document, ensures explicit 128x128 dimensions for reliable
 * WKWebView / Canvas 2D / PixiJS decoding, and encodes it as a base64 data URI.
 */
export function encodeOfficialBadgeSvgDataUri(rawSvg: string): string | null {
  const sanitized = sanitizeSvgXml(rawSvg);
  if (!sanitized) return null;

  let withDims = sanitized;
  const openMatch = withDims.match(/^<svg\b([^>]*)>/i);
  if (openMatch) {
    const attrs = openMatch[1] ?? '';
    const adds: string[] = [];
    if (!/\bwidth\s*=/i.test(attrs)) adds.push('width="128"');
    if (!/\bheight\s*=/i.test(attrs)) adds.push('height="128"');
    if (adds.length > 0) {
      withDims = withDims.replace(/^<svg\b/i, `<svg ${adds.join(' ')}`);
    }
  }

  return `data:image/svg+xml;base64,${utf8ToBase64(withDims)}`;
}

/**
 * Returns a cached procedural fallback badge data URI for demo mode or before official SVGs load.
 */
export function getFallbackBadgeDataUri(
  username: string,
  badge?: OfficialBadgeParams | null,
): string | null {
  const cleanName = username.trim();
  if (!cleanName) return null;
  const isInvader = isInvaderUser(null, cleanName);
  const key = isInvader
    ? 'Invader|npc'
    : badge
      ? `${cleanName}|${badge.type ?? ''}|${badge.color1 ?? ''}|${badge.color2 ?? ''}|${badge.color3 ?? ''}|${badge.param ?? ''}|${badge.flip ? 1 : 0}`
      : `${cleanName}|default`;

  const cached = fallbackBadgeDataUriCache.get(key);
  if (cached) return cached;

  const svg = isInvader
    ? buildInvaderFallbackBadgeSvg()
    : buildFallbackBadgeSvg(badge ?? null, cleanName);
  const encoded = encodeOfficialBadgeSvgDataUri(svg);
  if (!encoded) return null;

  if (fallbackBadgeDataUriCache.size > 400) {
    const firstKey = fallbackBadgeDataUriCache.keys().next().value;
    if (firstKey !== undefined) {
      fallbackBadgeDataUriCache.delete(firstKey);
    }
  }
  fallbackBadgeDataUriCache.set(key, encoded);
  return encoded;
}

export function getCachedOfficialBadgeUri(serverUrl: string, username: string): string | null {
  const cleanName = username.trim();
  if (!serverUrl || !cleanName) return null;
  return officialBadgeDataUriCache.get(badgeCacheKey(serverUrl, cleanName)) ?? null;
}

export function getCachedOfficialBadgeMap(
  serverUrl: string,
  usernames: Iterable<string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!serverUrl) return out;
  for (const raw of usernames) {
    const cleanName = raw.trim();
    if (!shouldFetchOfficialBadge(null, cleanName)) continue;
    const uri = officialBadgeDataUriCache.get(badgeCacheKey(serverUrl, cleanName));
    if (uri) {
      out[cleanName] = uri;
    }
  }
  return out;
}

export interface PrefetchOfficialBadgesParams {
  serverUrl: string;
  token?: string | null;
  usernames: Iterable<string>;
  concurrency?: number;
  isCancelled?: () => boolean;
  onBadgeLoaded?: (username: string, dataUri: string) => void;
}

/**
 * Fetches official player badge SVGs with bounded concurrency and 5-minute negative caching,
 * deduplicating in-flight requests across Live Room and World Map surfaces.
 */
export async function prefetchOfficialBadges(
  params: PrefetchOfficialBadgesParams,
): Promise<void> {
  const {
    serverUrl,
    token,
    usernames,
    concurrency = DEFAULT_BADGE_CONCURRENCY,
    isCancelled,
    onBadgeLoaded,
  } = params;

  if (!serverUrl) return;

  const nowMs = Date.now();
  const toFetch: string[] = [];
  const toAwait: Array<{username: string; promise: Promise<string | null>}> = [];
  const seen = new Set<string>();

  for (const raw of usernames) {
    const rawName = typeof raw === 'string' ? raw.trim() : '';
    if (!shouldFetchOfficialBadge(null, rawName)) continue;
    const uname = isInvaderUser(null, rawName) ? 'Invader' : rawName;
    if (seen.has(uname)) continue;
    seen.add(uname);

    const key = badgeCacheKey(serverUrl, uname);
    if (officialBadgeDataUriCache.has(key)) continue;

    const existingPromise = inFlightBadgeFetches.get(key);
    if (existingPromise) {
      toAwait.push({username: uname, promise: existingPromise});
      continue;
    }

    const failureUntil = officialBadgeFailureUntil.get(key) ?? 0;
    if (failureUntil > nowMs) continue;

    toFetch.push(uname);
  }

  // Attach listeners to already in-flight badge fetches so callers still get notified
  for (const item of toAwait) {
    void item.promise.then(uri => {
      if (uri && !isCancelled?.()) {
        onBadgeLoaded?.(item.username, uri);
      }
    });
  }

  if (toFetch.length === 0) return;

  const api = new ScreepsApiClient({
    serverUrl,
    token: token ?? undefined,
  });

  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, toFetch.length));

  const runWorker = async () => {
    while (cursor < toFetch.length) {
      if (isCancelled?.()) return;
      const uname = toFetch[cursor++];
      const key = badgeCacheKey(serverUrl, uname);

      // Re-check cache / in-flight in case another caller started it while queued
      const cached = officialBadgeDataUriCache.get(key);
      if (cached) {
        if (!isCancelled?.()) {
          onBadgeLoaded?.(uname, cached);
        }
        continue;
      }
      const existing = inFlightBadgeFetches.get(key);
      if (existing) {
        const uri = await existing;
        if (uri && !isCancelled?.()) {
          onBadgeLoaded?.(uname, uri);
        }
        continue;
      }

      const fetchPromise: Promise<string | null> = api
        .getBadgeSvg(uname)
        .then(svg => {
          const dataUri = svg ? encodeOfficialBadgeSvgDataUri(svg) : null;
          if (dataUri) {
            officialBadgeFailureUntil.delete(key);
            officialBadgeDataUriCache.set(key, dataUri);
            return dataUri;
          }
          officialBadgeFailureUntil.set(key, Date.now() + BADGE_NEGATIVE_CACHE_TTL_MS);
          return null;
        })
        .catch(() => {
          officialBadgeFailureUntil.set(key, Date.now() + BADGE_NEGATIVE_CACHE_TTL_MS);
          return null;
        })
        .finally(() => {
          inFlightBadgeFetches.delete(key);
        });

      inFlightBadgeFetches.set(key, fetchPromise);
      const dataUri = await fetchPromise;
      if (dataUri && !isCancelled?.()) {
        onBadgeLoaded?.(uname, dataUri);
      }
    }
  };

  await Promise.all(Array.from({length: workerCount}, () => runWorker()));
}
