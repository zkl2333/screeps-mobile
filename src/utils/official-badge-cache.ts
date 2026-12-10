import {File as ExpoFile, Paths} from 'expo-file-system';
import {Platform} from 'react-native';

import {
  buildFallbackBadgeSvg,
  buildInvaderFallbackBadgeSvg,
  isInvaderUser,
  type OfficialBadgeParams,
} from '@core/badge';
import {
  BADGE_NEGATIVE_CACHE_TTL_MS,
  encodeOfficialBadgeSvgDataUri,
  OfficialBadgeCacheStore,
  type BadgeCacheStorage,
  type EnsureOfficialBadgeParams,
  type OfficialBadgeEntrySnapshot,
  type PrefetchOfficialBadgesStoreParams,
} from '@core/badge-cache';
import {ScreepsApiClient} from '@core/screeps-api';

export {BADGE_NEGATIVE_CACHE_TTL_MS, encodeOfficialBadgeSvgDataUri};
export type {
  EnsureOfficialBadgeParams,
  OfficialBadgeEntrySnapshot,
  PrefetchOfficialBadgesStoreParams as PrefetchOfficialBadgesParams,
};

const CACHE_FILE_NAME = 'screeps-official-badge-cache-v1.json';
const WEB_STORAGE_KEY = 'screeps_official_badge_cache_v1';

const fallbackBadgeDataUriCache = new Map<string, string>();

function getWebLocalStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Restricted browser context (e.g. private browsing / sandboxed iframe)
  }
  return null;
}

function createPlatformBadgeStorage(): BadgeCacheStorage {
  if (Platform.OS === 'web') {
    return {
      async read(): Promise<string | null> {
        const storage = getWebLocalStorage();
        if (!storage) return null;
        try {
          return storage.getItem(WEB_STORAGE_KEY);
        } catch {
          return null;
        }
      },
      async write(serialized: string): Promise<void> {
        const storage = getWebLocalStorage();
        if (!storage) return;
        try {
          storage.setItem(WEB_STORAGE_KEY, serialized);
        } catch {
          // Quota exceeded or disabled storage -> degrade gracefully to memory cache
        }
      },
    };
  }

  return {
    async read(): Promise<string | null> {
      try {
        const file = new ExpoFile(Paths.cache, CACHE_FILE_NAME);
        if (!file.exists) return null;
        return await file.text();
      } catch {
        return null;
      }
    },
    async write(serialized: string): Promise<void> {
      try {
        const file = new ExpoFile(Paths.cache, CACHE_FILE_NAME);
        if (!file.exists) {
          file.create({intermediates: true, overwrite: true});
        }
        await file.write(serialized, {encoding: 'utf8'});
      } catch {
        // Non-fatal disk error -> keep in-memory cache working
      }
    },
  };
}

const sharedBadgeStore = new OfficialBadgeCacheStore({
  storage: createPlatformBadgeStorage(),
  fetcher: async ({serverUrl, token, username}) => {
    const api = new ScreepsApiClient({
      serverUrl,
      token: token ?? undefined,
    });
    return api.getBadgeSvg(username);
  },
});

/**
 * Idempotently hydrates the shared official badge cache from local disk (or localStorage on web).
 * Safe to invoke concurrently at app boot and from lazy consumers.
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
): OfficialBadgeEntrySnapshot {
  return sharedBadgeStore.getSnapshot(serverUrl, username);
}

export function getOfficialBadgeRenderToken(
  serverUrl: string | null | undefined,
  username: string | null | undefined,
): string {
  return sharedBadgeStore.getRenderToken(serverUrl, username);
}

export function ensureOfficialBadge(params: EnsureOfficialBadgeParams): Promise<string | null> {
  return sharedBadgeStore.ensureBadge(params);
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
