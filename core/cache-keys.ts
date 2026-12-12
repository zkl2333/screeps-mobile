export const DEFAULT_PLAYER_PROFILE_CACHE_SEASON = 'latest';

export function normalizeCacheServerUrl(serverUrl: string | null | undefined): string {
  if (typeof serverUrl !== 'string') return '';
  return serverUrl.trim().replace(/\/+$/, '');
}

export function normalizePlayerProfileCacheSeason(season: string | null | undefined): string {
  if (typeof season !== 'string') return DEFAULT_PLAYER_PROFILE_CACHE_SEASON;
  const trimmed = season.trim();
  if (!trimmed || trimmed.toLowerCase() === DEFAULT_PLAYER_PROFILE_CACHE_SEASON) {
    return DEFAULT_PLAYER_PROFILE_CACHE_SEASON;
  }
  return trimmed;
}

/**
 * Builds a server- and season-isolated cache key for player profile snapshots:
 * `${normalizedServerUrl}|${normalizedSeason}|${canonicalUsername}`.
 * Empty / undefined season normalizes to `'latest'`.
 */
export function buildPlayerProfileCacheKey(
  serverUrl: string | null | undefined,
  username: string | null | undefined,
  season?: string | null,
): string | null {
  const cleanServer = normalizeCacheServerUrl(serverUrl);
  const cleanName = typeof username === 'string' ? username.trim().toLowerCase() : '';
  if (!cleanServer || !cleanName) return null;
  const cleanSeason = normalizePlayerProfileCacheSeason(season);
  return `${cleanServer}|${cleanSeason}|${cleanName}`;
}

/**
 * Normalizes persisted player profile cache keys and rejects legacy 2-segment keys
 * without a season dimension so hydration can self-heal stale disk payloads.
 */
export function normalizePlayerProfileCacheKey(rawKey: string): string | null {
  if (typeof rawKey !== 'string') return null;
  const parts = rawKey.split('|');
  if (parts.length !== 3) return null;
  return buildPlayerProfileCacheKey(parts[0], parts[2], parts[1]);
}

export function marketCacheKey(
  {serverUrl, mode}: {serverUrl: string; mode: string},
  shard: string,
  resourceType?: string,
): string {
  const server = mode === 'demo' ? 'demo' : normalizeCacheServerUrl(serverUrl);
  return JSON.stringify([server, shard, resourceType]);
}
