import {
  buildFallbackBadgeSvg,
  type OfficialBadgeParams,
} from '@core/badge';
import {
  BADGE_NEGATIVE_CACHE_TTL_MS,
  encodeOfficialBadgeSvgDataUri,
  OfficialBadgeCacheStore,
  type EnsureOfficialBadgeParams,
  type OfficialBadgeCacheStats,
  type OfficialBadgeEntrySnapshot,
  type PrefetchOfficialBadgesStoreParams,
} from '@core/badge-cache';
import {ScreepsApiClient} from '@core/screeps-api';
import {createPlatformJsonStorage} from '@/utils/cache-file-storage';

export {BADGE_NEGATIVE_CACHE_TTL_MS, encodeOfficialBadgeSvgDataUri};
export type {
  EnsureOfficialBadgeParams,
  OfficialBadgeCacheStats,
  OfficialBadgeEntrySnapshot,
  PrefetchOfficialBadgesStoreParams as PrefetchOfficialBadgesParams,
};

const BADGE_CACHE_FILE_NAME = 'badges-v1.json';
const BADGE_WEB_KEY = 'badges_v1';
const LEGACY_BADGE_CACHE_FILE_NAME = 'screeps-official-badge-cache-v1.json';
const LEGACY_BADGE_WEB_KEY = 'screeps_official_badge_cache_v1';

const fallbackBadgeDataUriCache = new Map<string, string>();

const badgeFileStorage = createPlatformJsonStorage({
  fileName: BADGE_CACHE_FILE_NAME,
  webKey: BADGE_WEB_KEY,
  legacyFileName: LEGACY_BADGE_CACHE_FILE_NAME,
  legacyWebKey: LEGACY_BADGE_WEB_KEY,
});

const sharedBadgeStore = new OfficialBadgeCacheStore({
  storage: badgeFileStorage,
  fetcher: async ({serverUrl, token, username, noCache}) => {
    const api = new ScreepsApiClient({
      serverUrl,
      token: token ?? undefined,
    });
    return api.getBadgeSvg(username, {noCache});
  },
});

/**
 * Idempotently hydrates the shared official badge cache from local disk (or localStorage on web),
 * automatically migrating the legacy `#324` cache file into `screeps-cache-v1/badges-v1.json`.
 */
export function hydrateOfficialBadgeCache(): Promise<void> {
  return sharedBadgeStore.hydrate();
}

export function subscribeOfficialBadgeCache(listener: () => void): () => void {
  return sharedBadgeStore.subscribe(listener);
}

export function getOfficialBadgeCacheRevision(): number {
  return sharedBadgeStore.getRevision();
}

export function getOfficialBadgeSnapshot(
  serverUrl: string | null | undefined,
  username: string | null | undefined,
  badgeFingerprint?: string | null,
): OfficialBadgeEntrySnapshot {
  return sharedBadgeStore.getSnapshot(serverUrl, username, badgeFingerprint);
}

export function getOfficialBadgeSnapshotForRevision(
  revision: number,
  serverUrl: string | null | undefined,
  username: string | null | undefined,
  badgeFingerprint?: string | null,
): OfficialBadgeEntrySnapshot {
  if (revision < 0) {
    return {
      key: null,
      status: 'idle',
      xml: null,
      dataUri: null,
      isStale: false,
      needsRevalidate: false,
      hydrated: false,
    };
  }
  return sharedBadgeStore.getSnapshot(serverUrl, username, badgeFingerprint);
}

export function getOfficialBadgeRenderToken(
  serverUrl: string | null | undefined,
  username: string | null | undefined,
): string {
  return sharedBadgeStore.getRenderToken(serverUrl, username);
}

export function seedBadgeXml(
  serverUrl: string,
  username: string,
  xml: string,
  badgeFingerprint?: string | null,
): Promise<void> {
  return sharedBadgeStore.seedBadgeXml(serverUrl, username, xml, badgeFingerprint);
}

export function prioritizeQueuedBadge(serverUrl: string, username: string, isStillNeeded: () => boolean): void {
  sharedBadgeStore.prioritizeQueuedBadge(serverUrl, username, isStillNeeded);
}

export function ensureOfficialBadge(params: EnsureOfficialBadgeParams): Promise<string | null> {
  return sharedBadgeStore.ensureBadge(params);
}

export function forceRefreshOfficialBadge(params: {
  serverUrl: string;
  token?: string | null;
  username: string;
  badgeFingerprint?: string | null;
}): Promise<string | null> {
  return sharedBadgeStore.ensureBadge({
    ...params,
    priority: 'high',
    forceRefresh: true,
  });
}

export function getCachedOfficialBadgeXml(
  serverUrl: string,
  username: string,
): string | null {
  return sharedBadgeStore.getCachedXml(serverUrl, username);
}

export function getCachedOfficialBadgeUri(
  serverUrl: string,
  username: string,
): string | null {
  return sharedBadgeStore.getCachedDataUri(serverUrl, username);
}

export function getCachedOfficialBadgeMap(
  serverUrl: string,
  usernames: Iterable<string>,
): Record<string, string> {
  return sharedBadgeStore.getCachedDataUriMap(serverUrl, usernames);
}

export function isOfficialBadgeCacheHydrated(): boolean {
  return sharedBadgeStore.isHydrated();
}

export function getOfficialBadgeCacheEntryCount(): number {
  return sharedBadgeStore.getEntryCount();
}

export function getOfficialBadgeCacheStats(): OfficialBadgeCacheStats {
  return sharedBadgeStore.getStats();
}

export function getOfficialBadgeDiskBytes(): number | null {
  return badgeFileStorage.getDiskBytes();
}

export function flushOfficialBadgeCachePersistence(): Promise<void> {
  return sharedBadgeStore.flushPersistence();
}

export async function clearOfficialBadgeCache(): Promise<void> {
  await sharedBadgeStore.clear();
}

/**
 * Fetches official player badge SVGs with global bounded concurrency, in-flight deduplication,
 * 5-minute negative caching, and debounced disk persistence shared across all surfaces.
 */
export function prefetchOfficialBadges(
  params: PrefetchOfficialBadgesStoreParams,
): Promise<void> {
  return sharedBadgeStore.prefetchBadges(params);
}

/**
 * Returns a cached procedural fallback badge data URI for demo mode or explicitly failed official fetches.
 */
export function getFallbackBadgeDataUri(
  username: string,
  badge?: OfficialBadgeParams | null,
): string | null {
  const cleanName = username.trim();
  if (!cleanName) return null;
  const key = badge
    ? `${cleanName}|${badge.type ?? ''}|${badge.color1 ?? ''}|${badge.color2 ?? ''}|${badge.color3 ?? ''}|${badge.param ?? ''}|${badge.flip ? 1 : 0}`
    : `${cleanName}|default`;

  const cached = fallbackBadgeDataUriCache.get(key);
  if (cached) return cached;

  const svg = buildFallbackBadgeSvg(badge ?? null, cleanName);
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
