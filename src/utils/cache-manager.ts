import {Directory as ExpoDirectory, File as ExpoFile, Paths} from 'expo-file-system';
import {Image as ExpoImage} from 'expo-image';
import {Platform} from 'react-native';

import type {OfficialBadgeParams} from '@core/badge';
import {t, tDynamic} from '@core/i18n';
import {
  buildOverviewStatsCacheKey,
  buildPlayerProfileCacheKey,
  matchesProfileScopedCacheKey,
  normalizeCacheServerUrl,
  normalizePlayerProfileCacheKey,
  normalizePlayerProfileCacheSeason,
} from '@core/cache-keys';
import type {PlayerProfileSummary} from '@core/leaderboard';
import type {OverviewSnapshot} from '@core/overview';
import {
  PersistentJsonCache,
  type PersistentCacheReadResult,
} from '@core/persistent-cache';
import type {HistoryChunkFrameCache} from '@core/room-history';
import type {ScreepsUserOverviewResponse} from '@core/screeps-api';
import {isOverviewStatsPayloadValid} from '@core/startup-bootstrap';
import type {OfficialStatKey, OverviewInterval} from '@core/stats-chart';
import {
  buildStorageOverviewSummary,
  computeStorageSegments,
  resolveFastManagedBytes,
  resolveManagedBytes,
  type StorageCategoryId,
  type StorageCategorySummary,
  type StorageSegment,
} from '@core/storage-stats';
import {
  CACHE_ROOT_DIR_NAME,
  createPlatformJsonStorage,
} from '@/utils/cache-file-storage';
import {
  clearOfficialBadgeCache,
  flushOfficialBadgeCachePersistence,
  getOfficialBadgeCacheEntryCount,
  getOfficialBadgeCacheStats,
  getOfficialBadgeDiskBytes,
  hydrateOfficialBadgeCache,
  isOfficialBadgeCacheHydrated,
} from '@/utils/official-badge-cache';
import {
  clearOfficialDecorationCache,
  flushOfficialDecorationCachePersistence,
  hydrateOfficialDecorationCache,
} from '@/utils/official-decoration-cache';
import {
  clearMapTileCache,
  flushMapTileCachePersistence,
  getMapTileCacheEntryCount,
  getMapTileCacheStats,
  getMapTileDiskBytes,
  hydrateMapTileCache,
  isMapTileCacheHydrated,
  pruneStaleMapTilesForServer,
} from '@/utils/map-tile-cache';
import {
  clearServerCapabilitiesCache,
  hydrateServerCapabilitiesCache,
  registerServerMapScopeChangeHook,
} from '@/utils/server-capabilities';

export type {StorageCategoryId, StorageCategorySummary, StorageSegment};
export {
  buildOverviewStatsCacheKey,
  buildPlayerProfileCacheKey,
  normalizeCacheServerUrl,
  normalizePlayerProfileCacheSeason,
};

export interface CachedUserDirectoryEntry {
  _id: string;
  username: string;
  badge?: OfficialBadgeParams | null;
}

export interface StorageOverviewReport {
  totalBytes: number;
  summaryText: string;
  categories: StorageCategorySummary[];
  segments: StorageSegment[];
  hasUnmeasuredCategory: boolean;
  hasClearableData: boolean;
  measuredAt: number;
}

const TERRAIN_MAX_ENTRIES = 1200;
const USER_DIRECTORY_MAX_ENTRIES = 1000;
const USER_DIRECTORY_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const PLAYER_PROFILE_MAX_ENTRIES = 120;
const PLAYER_PROFILE_TTL_MS = 3 * 60 * 1000; // 3 minutes (SWR)
const HISTORY_CHUNK_MAX_ENTRIES = 48;
const HISTORY_CHUNK_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const OVERVIEW_SNAPSHOT_MAX_ENTRIES = 16;
const OVERVIEW_SNAPSHOT_TTL_MS = 3 * 60 * 1000; // 3 minutes (SWR)
const OVERVIEW_STATS_MAX_ENTRIES = 32;
const OVERVIEW_STATS_TTL_MS = 3 * 60 * 1000; // 3 minutes (SWR)

const CATEGORY_COLORS: Record<
  StorageCategoryId,
  {
    lightColor: string;
    darkColor: string;
  }
> = {
  terrain: {lightColor: '#E06D3B', darkColor: '#FF7A45'},
  tiles: {lightColor: '#007AFF', darkColor: '#0A84FF'},
  badges: {lightColor: '#AF52DE', darkColor: '#BF5AF2'},
  profiles: {lightColor: '#34C759', darkColor: '#30D158'},
  snapshots: {lightColor: '#E5A435', darkColor: '#FFD60A'},
};

export const STORAGE_CATEGORY_ORDER: readonly StorageCategoryId[] = [
  'terrain',
  'tiles',
  'badges',
  'profiles',
  'snapshots',
];

export function getStorageCategoryMeta(id: StorageCategoryId) {
  const colors = CATEGORY_COLORS[id];
  return {
    label: tDynamic(`stores.cache.${id}.label`),
    lightColor: colors.lightColor,
    darkColor: colors.darkColor,
    clearConfirmTitle: tDynamic(`stores.cache.${id}.clearTitle`),
    clearConfirmMessage: tDynamic(`stores.cache.${id}.clearMessage`),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function validateTerrainValue(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length !== 2500) return null;
  return raw;
}

function validateUserDirectoryEntry(raw: unknown): CachedUserDirectoryEntry | null {
  if (!isPlainObject(raw)) return null;
  const id = typeof raw._id === 'string' ? raw._id.trim() : '';
  const username = typeof raw.username === 'string' ? raw.username.trim() : '';
  if (!id || !username) return null;
  const badge = isPlainObject(raw.badge) ? (raw.badge as OfficialBadgeParams) : null;
  return {_id: id, username, badge};
}

function validatePlayerProfileSummary(raw: unknown): PlayerProfileSummary | null {
  if (!isPlainObject(raw)) return null;
  const userId = typeof raw.userId === 'string' ? raw.userId.trim() : '';
  const username = typeof raw.username === 'string' ? raw.username.trim() : '';
  if (!userId || !username) return null;
  if (!isPlainObject(raw.roomsByShard)) return null;
  return raw as unknown as PlayerProfileSummary;
}

function validateHistoryChunkFrameCache(raw: unknown): HistoryChunkFrameCache | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.room !== 'string' || !raw.room.trim()) return null;
  if (typeof raw.base !== 'number' || !Number.isFinite(raw.base)) return null;
  if (!Array.isArray(raw.recordedTicks) || !Array.isArray(raw.userIds)) return null;
  if (!isPlainObject(raw.frames)) return null;
  return raw as unknown as HistoryChunkFrameCache;
}

function validateOverviewSnapshot(raw: unknown): OverviewSnapshot | null {
  if (!isPlainObject(raw)) return null;
  if (!isPlainObject(raw.account) || typeof raw.account.username !== 'string') return null;
  if (!Array.isArray(raw.rooms)) return null;
  return raw as unknown as OverviewSnapshot;
}

function validateOverviewStatsPayload(raw: unknown): ScreepsUserOverviewResponse | null {
  return isOverviewStatsPayloadValid(raw) ? raw : null;
}

const terrainStorage = createPlatformJsonStorage({
  fileName: 'terrain-v1.json',
  webKey: 'terrain_v1',
});

const userDirectoryStorage = createPlatformJsonStorage({
  fileName: 'users-v1.json',
  webKey: 'users_v1',
});

const playerProfileStorage = createPlatformJsonStorage({
  fileName: 'profiles-v1.json',
  webKey: 'profiles_v1',
});

const historyChunkStorage = createPlatformJsonStorage({
  fileName: 'history-chunks-v1.json',
  webKey: 'history_chunks_v1',
});

const overviewSnapshotStorage = createPlatformJsonStorage({
  fileName: 'overview-v1.json',
  webKey: 'overview_v1',
});

const overviewStatsStorage = createPlatformJsonStorage({
  fileName: 'overview-stats-v1.json',
  webKey: 'overview_stats_v1',
});

export const terrainCache = new PersistentJsonCache<string>({
  storage: terrainStorage,
  maxEntries: TERRAIN_MAX_ENTRIES,
  ttlMs: null,
  staleWhileRevalidate: false,
  validateValue: validateTerrainValue,
});

export const userDirectoryCache = new PersistentJsonCache<CachedUserDirectoryEntry>({
  storage: userDirectoryStorage,
  maxEntries: USER_DIRECTORY_MAX_ENTRIES,
  ttlMs: USER_DIRECTORY_TTL_MS,
  staleWhileRevalidate: false,
  validateValue: validateUserDirectoryEntry,
});

export const playerProfileCache = new PersistentJsonCache<PlayerProfileSummary>({
  storage: playerProfileStorage,
  maxEntries: PLAYER_PROFILE_MAX_ENTRIES,
  ttlMs: PLAYER_PROFILE_TTL_MS,
  staleWhileRevalidate: true,
  normalizeKey: normalizePlayerProfileCacheKey,
  validateValue: validatePlayerProfileSummary,
});

export const historyChunkCache = new PersistentJsonCache<HistoryChunkFrameCache>({
  storage: historyChunkStorage,
  maxEntries: HISTORY_CHUNK_MAX_ENTRIES,
  ttlMs: HISTORY_CHUNK_TTL_MS,
  staleWhileRevalidate: false,
  validateValue: validateHistoryChunkFrameCache,
});

export const overviewSnapshotCache = new PersistentJsonCache<OverviewSnapshot>({
  storage: overviewSnapshotStorage,
  maxEntries: OVERVIEW_SNAPSHOT_MAX_ENTRIES,
  ttlMs: OVERVIEW_SNAPSHOT_TTL_MS,
  staleWhileRevalidate: true,
  validateValue: validateOverviewSnapshot,
});

export const overviewStatsCache = new PersistentJsonCache<ScreepsUserOverviewResponse>({
  storage: overviewStatsStorage,
  maxEntries: OVERVIEW_STATS_MAX_ENTRIES,
  ttlMs: OVERVIEW_STATS_TTL_MS,
  staleWhileRevalidate: true,
  validateValue: validateOverviewStatsPayload,
});

const clearHooksByCategory: Record<StorageCategoryId, Set<() => void>> = {
  terrain: new Set(),
  tiles: new Set(),
  badges: new Set(),
  profiles: new Set(),
  snapshots: new Set(),
};

const terrainServerResetHooks = new Set<(serverUrl: string) => void>();

let tilesClearedInSession = false;
let hydrateAllPromise: Promise<void> | null = null;

/**
 * Registers an in-memory store cleanup callback invoked when the given cache domain is cleared.
 */
export function registerCacheClearHook(
  category: StorageCategoryId,
  hook: () => void,
): () => void {
  clearHooksByCategory[category].add(hook);
  return () => {
    clearHooksByCategory[category].delete(hook);
  };
}

/**
 * Registers an in-memory terrain reset callback scoped to a specific normalized `serverUrl`
 * (used on seasonal rollovers without clearing unrelated servers).
 */
export function registerTerrainServerResetHook(
  hook: (serverUrl: string) => void,
): () => void {
  terrainServerResetHooks.add(hook);
  return () => {
    terrainServerResetHooks.delete(hook);
  };
}

function runClearHooks(category: StorageCategoryId): void {
  for (const hook of Array.from(clearHooksByCategory[category])) {
    try {
      hook();
    } catch {
      // Isolate individual store cleanup errors
    }
  }
}

// ---------------------------------------------------------------------------
// Domain 1: Terrain (permanent, server-isolated)
// ---------------------------------------------------------------------------

export function buildTerrainCacheKey(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
): string | null {
  const cleanServer = normalizeCacheServerUrl(serverUrl);
  const cleanRoom = typeof roomName === 'string' ? roomName.trim().toUpperCase() : '';
  if (!cleanServer || !cleanRoom) return null;
  const cleanShard = typeof shard === 'string' ? shard.trim() : '';
  return `${cleanServer}|${cleanShard}|${cleanRoom}`;
}

export function getCachedTerrain(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
): string | null {
  const key = buildTerrainCacheKey(serverUrl, shard, roomName);
  if (!key) return null;
  return terrainCache.get(key);
}

export function subscribeTerrainCache(listener: () => void): () => void {
  return terrainCache.subscribe(listener);
}

export function setCachedTerrain(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
  encoded: string | null | undefined,
): void {
  const key = buildTerrainCacheKey(serverUrl, shard, roomName);
  if (!key || typeof encoded !== 'string' || encoded.length !== 2500) return;
  terrainCache.set(key, encoded);
}

function matchesTerrainServerKey(key: string, serverUrl: string): boolean {
  const cleanServer = normalizeCacheServerUrl(serverUrl);
  if (!cleanServer) return false;
  const sepIndex = key.indexOf('|');
  return sepIndex > 0 && key.slice(0, sepIndex) === cleanServer;
}

/**
 * Clears persisted terrain entries belonging strictly to `serverUrl` (exact first-segment match)
 * and notifies server-scoped terrain listeners.
 */
export function clearCachedTerrainsForServer(serverUrl: string | null | undefined): number {
  const cleanServer = normalizeCacheServerUrl(serverUrl);
  if (!cleanServer) return 0;
  const removed = terrainCache.deleteWhere(key => matchesTerrainServerKey(key, cleanServer));
  for (const hook of Array.from(terrainServerResetHooks)) {
    try {
      hook(cleanServer);
    } catch {
      // Ignore cleanup hook failures
    }
  }
  return removed;
}

registerServerMapScopeChangeHook(async event => {
  await Promise.all([
    hydrateMapTileCache().catch(() => undefined),
    terrainCache.hydrate().catch(() => undefined),
  ]);
  await Promise.all([
    pruneStaleMapTilesForServer(event.serverUrl, event.nextScope),
    ExpoImage.clearDiskCache().catch(() => false),
    ExpoImage.clearMemoryCache().catch(() => false),
  ]);
  invalidateImageDiskCacheMeasurement();
  clearCachedTerrainsForServer(event.serverUrl);
  runClearHooks('tiles');
});

// ---------------------------------------------------------------------------
// Domain 4: User Directory + Player Profile Snapshots
// ---------------------------------------------------------------------------

export function buildUserDirectoryCacheKey(
  serverUrl: string | null | undefined,
  userId: string | null | undefined,
): string | null {
  const cleanServer = normalizeCacheServerUrl(serverUrl);
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanServer || !cleanId) return null;
  return `${cleanServer}|${cleanId}`;
}

export function getCachedUserDirectoryEntry(
  serverUrl: string | null | undefined,
  userId: string | null | undefined,
): CachedUserDirectoryEntry | null {
  const key = buildUserDirectoryCacheKey(serverUrl, userId);
  if (!key) return null;
  return userDirectoryCache.get(key);
}

export function subscribeUserDirectoryCache(listener: () => void): () => void {
  return userDirectoryCache.subscribe(listener);
}

export function getCachedUsersForServer(
  serverUrl: string | null | undefined,
): Record<string, CachedUserDirectoryEntry> {
  const cleanServer = normalizeCacheServerUrl(serverUrl);
  const out: Record<string, CachedUserDirectoryEntry> = {};
  if (!cleanServer) return out;
  const prefix = `${cleanServer}|`;
  for (const [key, item] of userDirectoryCache.entriesSnapshot()) {
    if (key.startsWith(prefix)) {
      out[item.value._id] = item.value;
    }
  }
  return out;
}

export function setCachedUserDirectoryEntry(
  serverUrl: string | null | undefined,
  entry: CachedUserDirectoryEntry | null | undefined,
): void {
  if (!entry) return;
  const key = buildUserDirectoryCacheKey(serverUrl, entry._id);
  if (!key || !entry.username?.trim()) return;
  userDirectoryCache.set(key, {
    _id: entry._id.trim(),
    username: entry.username.trim(),
    badge: entry.badge ?? null,
  });
}

export function setCachedUserDirectoryEntries(
  serverUrl: string | null | undefined,
  entries: Iterable<CachedUserDirectoryEntry>,
): void {
  const batch: Array<[string, CachedUserDirectoryEntry]> = [];
  for (const entry of entries) {
    const key = buildUserDirectoryCacheKey(serverUrl, entry?._id);
    const username = entry?.username?.trim();
    if (!key || !username) continue;
    batch.push([
      key,
      {
        _id: entry._id.trim(),
        username,
        badge: entry.badge ?? null,
      },
    ]);
  }
  if (batch.length > 0) {
    userDirectoryCache.setMany(batch);
  }
}

export function getCachedPlayerProfile(
  serverUrl: string | null | undefined,
  query: {username?: string | null; userId?: string | null},
  season?: string | null,
): PersistentCacheReadResult<PlayerProfileSummary> | null {
  const cleanServer = normalizeCacheServerUrl(serverUrl);
  if (!cleanServer) return null;

  let lookupUsername = query.username?.trim() ?? '';
  if (!lookupUsername && query.userId?.trim()) {
    const userEntry = getCachedUserDirectoryEntry(cleanServer, query.userId);
    if (userEntry?.username) {
      lookupUsername = userEntry.username;
    }
  }
  if (!lookupUsername) return null;

  const key = buildPlayerProfileCacheKey(cleanServer, lookupUsername, season);
  if (!key) return null;
  return playerProfileCache.getEntry(key);
}

export function setCachedPlayerProfile(
  serverUrl: string | null | undefined,
  profile: PlayerProfileSummary | null | undefined,
  season?: string | null,
): void {
  if (!profile) return;
  const key = buildPlayerProfileCacheKey(serverUrl, profile.username, season);
  if (!key) return;
  playerProfileCache.set(key, profile);
  if (profile.userId && profile.username) {
    setCachedUserDirectoryEntry(serverUrl, {
      _id: profile.userId,
      username: profile.username,
      badge: profile.badge ?? null,
    });
  }
}

// ---------------------------------------------------------------------------
// Domain 5: History Chunks + Overview Snapshots
// ---------------------------------------------------------------------------

export function buildHistoryChunkCacheKey(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
  baseTick: number,
): string | null {
  const cleanServer = normalizeCacheServerUrl(serverUrl);
  const cleanRoom = typeof roomName === 'string' ? roomName.trim().toUpperCase() : '';
  if (!cleanServer || !cleanRoom || !Number.isFinite(baseTick)) return null;
  const cleanShard = typeof shard === 'string' ? shard.trim() : '';
  return `${cleanServer}|${cleanShard}|${cleanRoom}|${Math.floor(baseTick)}`;
}

export function getCachedHistoryChunk(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
  baseTick: number,
): HistoryChunkFrameCache | null {
  const key = buildHistoryChunkCacheKey(serverUrl, shard, roomName, baseTick);
  if (!key) return null;
  return historyChunkCache.get(key);
}

export function setCachedHistoryChunk(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
  baseTick: number,
  chunk: HistoryChunkFrameCache,
): void {
  const key = buildHistoryChunkCacheKey(serverUrl, shard, roomName, baseTick);
  if (!key) return;
  historyChunkCache.set(key, chunk);
}

export function buildOverviewSnapshotCacheKey(
  serverUrl: string | null | undefined,
  profileId: string | null | undefined,
): string | null {
  const cleanServer = normalizeCacheServerUrl(serverUrl);
  if (!cleanServer) return null;
  const cleanProfile = typeof profileId === 'string' && profileId.trim() ? profileId.trim() : 'default';
  return `${cleanServer}|${cleanProfile}`;
}

export function getCachedOverviewSnapshot(
  serverUrl: string | null | undefined,
  profileId: string | null | undefined,
): PersistentCacheReadResult<OverviewSnapshot> | null {
  const key = buildOverviewSnapshotCacheKey(serverUrl, profileId);
  if (!key) return null;
  return overviewSnapshotCache.getEntry(key);
}

export function setCachedOverviewSnapshot(
  serverUrl: string | null | undefined,
  profileId: string | null | undefined,
  snapshot: OverviewSnapshot | null | undefined,
): void {
  if (!snapshot) return;
  const key = buildOverviewSnapshotCacheKey(serverUrl, profileId);
  if (!key) return;
  overviewSnapshotCache.set(key, snapshot);
}

export function getCachedOverviewStats(
  serverUrl: string | null | undefined,
  profileId: string | null | undefined,
  statName: OfficialStatKey,
  interval: OverviewInterval,
): PersistentCacheReadResult<ScreepsUserOverviewResponse> | null {
  const key = buildOverviewStatsCacheKey(serverUrl, profileId, statName, interval);
  if (!key) return null;
  return overviewStatsCache.getEntry(key);
}

export function setCachedOverviewStats(
  serverUrl: string | null | undefined,
  profileId: string | null | undefined,
  statName: OfficialStatKey,
  interval: OverviewInterval,
  payload: ScreepsUserOverviewResponse | null | undefined,
): void {
  if (!payload) return;
  const key = buildOverviewStatsCacheKey(serverUrl, profileId, statName, interval);
  if (!key) return;
  overviewStatsCache.set(key, payload);
}

export function clearCachedOverviewForProfile(profileId: string | null | undefined): void {
  const cleanProfile = typeof profileId === 'string' ? profileId.trim() : '';
  if (!cleanProfile) return;
  for (const [key] of overviewSnapshotCache.entriesSnapshot()) {
    if (matchesProfileScopedCacheKey(key, cleanProfile)) {
      overviewSnapshotCache.delete(key);
    }
  }
  for (const [key] of overviewStatsCache.entriesSnapshot()) {
    if (matchesProfileScopedCacheKey(key, cleanProfile)) {
      overviewStatsCache.delete(key);
    }
  }
}

// ---------------------------------------------------------------------------
// Hydration & Persistence Flush
// ---------------------------------------------------------------------------

/**
 * Idempotently hydrates only the two lightweight startup overview caches
 * (overview snapshot + overview stats series) so cold launch avoids reading
 * large terrain/user/history cache files on the critical path.
 */
export function hydrateStartupOverviewCaches(): Promise<void> {
  return Promise.all([
    overviewSnapshotCache.hydrate(),
    overviewStatsCache.hydrate(),
  ]).then(() => undefined);
}

/**
 * Idempotently hydrates all managed persistent caches in parallel without blocking initial render.
 */
export function hydrateAllCaches(): Promise<void> {
  if (!hydrateAllPromise) {
    hydrateAllPromise = Promise.all([
      hydrateMapTileCache(),
      hydrateOfficialBadgeCache(),
      hydrateOfficialDecorationCache(),
      hydrateServerCapabilitiesCache(),
      terrainCache.hydrate(),
      userDirectoryCache.hydrate(),
      playerProfileCache.hydrate(),
      historyChunkCache.hydrate(),
      overviewSnapshotCache.hydrate(),
      overviewStatsCache.hydrate(),
    ]).then(() => undefined);
  }
  return hydrateAllPromise;
}

export async function flushAllCachePersistence(): Promise<void> {
  await Promise.all([
    flushMapTileCachePersistence(),
    flushOfficialBadgeCachePersistence(),
    flushOfficialDecorationCachePersistence(),
    terrainCache.flushPersistence(),
    userDirectoryCache.flushPersistence(),
    playerProfileCache.flushPersistence(),
    historyChunkCache.flushPersistence(),
    overviewSnapshotCache.flushPersistence(),
    overviewStatsCache.flushPersistence(),
  ]);
}

// ---------------------------------------------------------------------------
// Domain 2: expo-image Disk Cache Probe & Cleanup
// ---------------------------------------------------------------------------

interface ImageDiskMeasurement {
  bytes: number;
  fileCount: number;
  measured: boolean;
}

const IMAGE_CACHE_DIR_CANDIDATES =
  Platform.OS === 'ios'
    ? ['com.hackemist.SDImageCache', 'SDImageCache', 'expo-image']
    : Platform.OS === 'android'
      ? ['image_manager_disk_cache', 'expo-image']
      : [];

const IMAGE_CACHE_DIR_MATCHERS = [
  'sdimagecache',
  'image_manager_disk_cache',
  'expo-image',
];

const IMAGE_SCAN_CHUNK_SIZE = 24;
const IMAGE_SCAN_MAX_DEPTH = 6;
const IMAGE_DISK_CACHE_TTL_MS = 20_000;

let imageDiskCacheEpoch = 0;
let imageDiskCacheSnapshot: {value: ImageDiskMeasurement; measuredAt: number} | null = null;
let inFlightImageDiskProbe: {epoch: number; promise: Promise<ImageDiskMeasurement>} | null = null;

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, 0);
  });
}

function invalidateImageDiskCacheMeasurement(): void {
  imageDiskCacheEpoch += 1;
  imageDiskCacheSnapshot = null;
  inFlightImageDiskProbe = null;
}

/**
 * Asynchronously traverses expo-image cache directories in small event-loop chunks
 * so large caches never freeze the JS thread.
 *
 * Note: `expo-file-system@58.0.17` exposes `Directory.size`, but both native
 * implementations (`FileSystemDirectory.swift` and `FileSystemDirectory.kt`)
 * walk subdirectories synchronously on the calling (JS) thread and iOS also sums
 * directory inode sizes. Chunked async traversal avoids blocking scroll/tap input
 * and keeps byte counts identical across Account and Storage screens.
 */
async function scanImageCacheDirsChunked(
  roots: readonly ExpoDirectory[],
  epoch: number,
): Promise<ImageDiskMeasurement> {
  const stack: Array<{dir: ExpoDirectory; depth: number}> = roots.map(dir => ({dir, depth: 0}));
  let bytes = 0;
  let fileCount = 0;
  let opsSinceYield = 0;

  while (stack.length > 0) {
    if (epoch !== imageDiskCacheEpoch) {
      return {bytes: 0, fileCount: 0, measured: false};
    }

    const current = stack.pop()!;
    if (current.depth > IMAGE_SCAN_MAX_DEPTH) {
      continue;
    }

    let items: Array<ExpoDirectory | ExpoFile>;
    try {
      if (!current.dir.exists) {
        continue;
      }
      items = current.dir.list();
    } catch {
      continue;
    }

    for (const item of items) {
      if (epoch !== imageDiskCacheEpoch) {
        return {bytes: 0, fileCount: 0, measured: false};
      }

      try {
        if (item instanceof ExpoDirectory) {
          if (item.name !== CACHE_ROOT_DIR_NAME && current.depth < IMAGE_SCAN_MAX_DEPTH) {
            stack.push({dir: item, depth: current.depth + 1});
          }
        } else if (item instanceof ExpoFile) {
          const size = Number(item.size);
          if (Number.isFinite(size) && size > 0) {
            bytes += size;
          }
          fileCount += 1;
        }
      } catch {
        // Skip unreadable entries gracefully
      }

      opsSinceYield += 1;
      if (opsSinceYield >= IMAGE_SCAN_CHUNK_SIZE) {
        opsSinceYield = 0;
        await yieldToEventLoop();
      }
    }

    opsSinceYield += 1;
    if (opsSinceYield >= IMAGE_SCAN_CHUNK_SIZE && stack.length > 0) {
      opsSinceYield = 0;
      await yieldToEventLoop();
    }
  }

  return {bytes, fileCount, measured: true};
}

async function runExpoImageDiskCacheProbe(epoch: number): Promise<ImageDiskMeasurement> {
  if (Platform.OS === 'web') {
    return {bytes: 0, fileCount: 0, measured: false};
  }

  try {
    const matchedDirs = new Map<string, ExpoDirectory>();

    for (const candidateName of IMAGE_CACHE_DIR_CANDIDATES) {
      try {
        const dir = new ExpoDirectory(Paths.cache, candidateName);
        if (dir.exists) {
          matchedDirs.set(dir.uri, dir);
        }
      } catch {
        // Ignore candidate probe error
      }
    }

    try {
      const cacheRoot = Paths.cache;
      if (cacheRoot.exists) {
        for (const child of cacheRoot.list()) {
          if (!(child instanceof ExpoDirectory)) continue;
          const lower = (child.name ?? '').toLowerCase();
          if (!lower || lower === CACHE_ROOT_DIR_NAME) continue;
          if (IMAGE_CACHE_DIR_MATCHERS.some(pattern => lower.includes(pattern))) {
            matchedDirs.set(child.uri, child);
          }
        }
      }
    } catch {
      // Ignore top-level cache enumeration errors
    }

    if (matchedDirs.size === 0) {
      return {
        bytes: 0,
        fileCount: 0,
        measured: tilesClearedInSession,
      };
    }

    await yieldToEventLoop();
    if (epoch !== imageDiskCacheEpoch) {
      return {bytes: 0, fileCount: 0, measured: false};
    }

    const result = await scanImageCacheDirsChunked(Array.from(matchedDirs.values()), epoch);
    if (epoch !== imageDiskCacheEpoch) {
      return {bytes: 0, fileCount: 0, measured: false};
    }

    if (result.fileCount > 0 || result.bytes > 0) {
      tilesClearedInSession = false;
    }

    return result;
  } catch {
    return {bytes: 0, fileCount: 0, measured: false};
  }
}

async function measureExpoImageDiskCacheAsync(options?: {
  forceRefresh?: boolean;
}): Promise<ImageDiskMeasurement> {
  if (Platform.OS === 'web') {
    return {bytes: 0, fileCount: 0, measured: false};
  }

  const now = Date.now();
  if (
    !options?.forceRefresh &&
    imageDiskCacheSnapshot &&
    now - imageDiskCacheSnapshot.measuredAt < IMAGE_DISK_CACHE_TTL_MS
  ) {
    return imageDiskCacheSnapshot.value;
  }

  if (
    !options?.forceRefresh &&
    inFlightImageDiskProbe &&
    inFlightImageDiskProbe.epoch === imageDiskCacheEpoch
  ) {
    return inFlightImageDiskProbe.promise;
  }

  const epoch = imageDiskCacheEpoch;
  const promise = runExpoImageDiskCacheProbe(epoch)
    .then(result => {
      if (epoch === imageDiskCacheEpoch) {
        imageDiskCacheSnapshot = {value: result, measuredAt: Date.now()};
      }
      return result;
    })
    .finally(() => {
      if (inFlightImageDiskProbe?.promise === promise) {
        inFlightImageDiskProbe = null;
      }
    });

  inFlightImageDiskProbe = {epoch, promise};
  return promise;
}

// ---------------------------------------------------------------------------
// Unified Measurement & Cleanup API
// ---------------------------------------------------------------------------

function buildCategorySubtitle(
  id: StorageCategoryId,
  params: {
    entryCount: number;
    measured: boolean;
    secondaryCount?: number;
  },
): string {
  const {entryCount, measured, secondaryCount = 0} = params;
  switch (id) {
    case 'terrain':
      return entryCount > 0
        ? t('stores.cache.terrain.subWithCount', {count: entryCount})
        : t('stores.cache.terrain.subEmpty');
    case 'tiles':
      if (!measured) {
        return t('stores.cache.tiles.subUnmeasured');
      }
      return entryCount > 0
        ? t('stores.cache.tiles.subWithCount', {count: entryCount})
        : t('stores.cache.tiles.subEmpty');
    case 'badges':
      return entryCount > 0
        ? t('stores.cache.badges.subWithCount', {count: entryCount})
        : t('stores.cache.badges.subEmpty');
    case 'profiles': {
      const profilesCount = entryCount;
      const usersCount = secondaryCount;
      if (profilesCount > 0 && usersCount > 0) {
        return t('stores.cache.profiles.subBoth', {
          profiles: profilesCount,
          users: usersCount,
        });
      }
      if (profilesCount > 0) {
        return t('stores.cache.profiles.subProfilesOnly', {profiles: profilesCount});
      }
      if (usersCount > 0) {
        return t('stores.cache.profiles.subUsersOnly', {users: usersCount});
      }
      return t('stores.cache.profiles.subEmpty');
    }
    case 'snapshots': {
      const chunksCount = entryCount;
      const overviewsCount = secondaryCount;
      if (chunksCount > 0 && overviewsCount > 0) {
        return t('stores.cache.snapshots.subBoth', {
          chunks: chunksCount,
          overviews: overviewsCount,
        });
      }
      if (chunksCount > 0) {
        return t('stores.cache.snapshots.subChunksOnly', {chunks: chunksCount});
      }
      if (overviewsCount > 0) {
        return t('stores.cache.snapshots.subOverviewsOnly', {overviews: overviewsCount});
      }
      return t('stores.cache.snapshots.subEmpty');
    }
  }
}

/**
 * Lightweight total-byte measurement for the Account tab.
 * Never forces `hydrateAllCaches()` or `flushAllCachePersistence()`, reads managed
 * cache file sizes directly, falls back lazily only when entries exist in memory
 * without a disk size, and probes the expo-image disk cache asynchronously with a
 * short TTL cache.
 */
export async function measureStorageTotalBytesFast(options?: {
  forceRefresh?: boolean;
}): Promise<number> {
  const terrainBytes = resolveFastManagedBytes({
    hydrated: terrainCache.isHydrated(),
    diskBytes: terrainStorage.getDiskBytes(),
    getEntryCount: () => terrainCache.getEntryCount(),
    getFallbackMemoryBytes: () => terrainCache.getStats().bytes,
  });

  const managedTilesBytes = resolveFastManagedBytes({
    hydrated: isMapTileCacheHydrated(),
    diskBytes: getMapTileDiskBytes(),
    getEntryCount: () => getMapTileCacheEntryCount(),
    getFallbackMemoryBytes: () => getMapTileCacheStats().bytes,
  });

  const badgeBytes = resolveFastManagedBytes({
    hydrated: isOfficialBadgeCacheHydrated(),
    diskBytes: getOfficialBadgeDiskBytes(),
    getEntryCount: () => getOfficialBadgeCacheEntryCount(),
    getFallbackMemoryBytes: () => getOfficialBadgeCacheStats().bytes,
  });

  const profilesBytes =
    resolveFastManagedBytes({
      hydrated: userDirectoryCache.isHydrated(),
      diskBytes: userDirectoryStorage.getDiskBytes(),
      getEntryCount: () => userDirectoryCache.getEntryCount(),
      getFallbackMemoryBytes: () => userDirectoryCache.getStats().bytes,
    }) +
    resolveFastManagedBytes({
      hydrated: playerProfileCache.isHydrated(),
      diskBytes: playerProfileStorage.getDiskBytes(),
      getEntryCount: () => playerProfileCache.getEntryCount(),
      getFallbackMemoryBytes: () => playerProfileCache.getStats().bytes,
    });

  const snapshotsBytes =
    resolveFastManagedBytes({
      hydrated: historyChunkCache.isHydrated(),
      diskBytes: historyChunkStorage.getDiskBytes(),
      getEntryCount: () => historyChunkCache.getEntryCount(),
      getFallbackMemoryBytes: () => historyChunkCache.getStats().bytes,
    }) +
    resolveFastManagedBytes({
      hydrated: overviewSnapshotCache.isHydrated(),
      diskBytes: overviewSnapshotStorage.getDiskBytes(),
      getEntryCount: () => overviewSnapshotCache.getEntryCount(),
      getFallbackMemoryBytes: () => overviewSnapshotCache.getStats().bytes,
    }) +
    resolveFastManagedBytes({
      hydrated: overviewStatsCache.isHydrated(),
      diskBytes: overviewStatsStorage.getDiskBytes(),
      getEntryCount: () => overviewStatsCache.getEntryCount(),
      getFallbackMemoryBytes: () => overviewStatsCache.getStats().bytes,
    });

  const tilesMeasurement = await measureExpoImageDiskCacheAsync({
    forceRefresh: options?.forceRefresh,
  });

  return (
    terrainBytes +
    managedTilesBytes +
    tilesMeasurement.bytes +
    badgeBytes +
    profilesBytes +
    snapshotsBytes
  );
}

/**
 * Ensures all managed caches are hydrated & flushed, then measures real disk usage
 * across all 5 cache domains for the Storage management screen.
 */
export async function measureStorageOverview(
  isDark: boolean,
  options?: {forceRefresh?: boolean},
): Promise<StorageOverviewReport> {
  await hydrateAllCaches();
  await flushAllCachePersistence();

  const terrainEntryCount = terrainCache.getEntryCount();
  const terrainBytes = resolveManagedBytes(
    terrainEntryCount,
    terrainStorage.getDiskBytes(),
    () => terrainCache.getStats().bytes,
  );

  const tilesMeasurement = await measureExpoImageDiskCacheAsync({
    forceRefresh: options?.forceRefresh,
  });
  const mapTileEntryCount = getMapTileCacheEntryCount();
  const managedTilesBytes = resolveManagedBytes(
    mapTileEntryCount,
    getMapTileDiskBytes(),
    () => getMapTileCacheStats().bytes,
  );
  const tilesBytes = managedTilesBytes + tilesMeasurement.bytes;
  const tilesEntryCount = mapTileEntryCount + tilesMeasurement.fileCount;
  const tilesMeasured =
    isMapTileCacheHydrated() || mapTileEntryCount > 0 || tilesMeasurement.measured;

  const badgeEntryCount = getOfficialBadgeCacheEntryCount();
  const badgeBytes = resolveManagedBytes(
    badgeEntryCount,
    getOfficialBadgeDiskBytes(),
    () => getOfficialBadgeCacheStats().bytes,
  );

  const userDirEntryCount = userDirectoryCache.getEntryCount();
  const profileEntryCount = playerProfileCache.getEntryCount();
  const profilesBytes =
    resolveManagedBytes(
      userDirEntryCount,
      userDirectoryStorage.getDiskBytes(),
      () => userDirectoryCache.getStats().bytes,
    ) +
    resolveManagedBytes(
      profileEntryCount,
      playerProfileStorage.getDiskBytes(),
      () => playerProfileCache.getStats().bytes,
    );
  const profilesEntryCount = userDirEntryCount + profileEntryCount;

  const historyEntryCount = historyChunkCache.getEntryCount();
  const overviewEntryCount = overviewSnapshotCache.getEntryCount();
  const overviewSeriesEntryCount = overviewStatsCache.getEntryCount();
  const snapshotsBytes =
    resolveManagedBytes(
      historyEntryCount,
      historyChunkStorage.getDiskBytes(),
      () => historyChunkCache.getStats().bytes,
    ) +
    resolveManagedBytes(
      overviewEntryCount,
      overviewSnapshotStorage.getDiskBytes(),
      () => overviewSnapshotCache.getStats().bytes,
    ) +
    resolveManagedBytes(
      overviewSeriesEntryCount,
      overviewStatsStorage.getDiskBytes(),
      () => overviewStatsCache.getStats().bytes,
    );
  const overviewSnapshotsCount = overviewEntryCount + overviewSeriesEntryCount;
  const snapshotsEntryCount = historyEntryCount + overviewSnapshotsCount;

  const pickColor = (id: StorageCategoryId) =>
    isDark ? CATEGORY_COLORS[id].darkColor : CATEGORY_COLORS[id].lightColor;

  const categories: StorageCategorySummary[] = [
    {
      id: 'terrain',
      label: getStorageCategoryMeta('terrain').label,
      color: pickColor('terrain'),
      bytes: terrainBytes,
      entryCount: terrainEntryCount,
      measured: true,
      subtitle: buildCategorySubtitle('terrain', {
        entryCount: terrainEntryCount,
        measured: true,
      }),
    },
    {
      id: 'tiles',
      label: getStorageCategoryMeta('tiles').label,
      color: pickColor('tiles'),
      bytes: tilesBytes,
      entryCount: tilesEntryCount,
      measured: tilesMeasured,
      subtitle: buildCategorySubtitle('tiles', {
        entryCount: tilesEntryCount,
        measured: tilesMeasured,
      }),
    },
    {
      id: 'badges',
      label: getStorageCategoryMeta('badges').label,
      color: pickColor('badges'),
      bytes: badgeBytes,
      entryCount: badgeEntryCount,
      measured: true,
      subtitle: buildCategorySubtitle('badges', {
        entryCount: badgeEntryCount,
        measured: true,
      }),
    },
    {
      id: 'profiles',
      label: getStorageCategoryMeta('profiles').label,
      color: pickColor('profiles'),
      bytes: profilesBytes,
      entryCount: profilesEntryCount,
      measured: true,
      subtitle: buildCategorySubtitle('profiles', {
        entryCount: profileEntryCount,
        measured: true,
        secondaryCount: userDirEntryCount,
      }),
    },
    {
      id: 'snapshots',
      label: getStorageCategoryMeta('snapshots').label,
      color: pickColor('snapshots'),
      bytes: snapshotsBytes,
      entryCount: snapshotsEntryCount,
      measured: true,
      subtitle: buildCategorySubtitle('snapshots', {
        entryCount: historyEntryCount,
        measured: true,
        secondaryCount: overviewSnapshotsCount,
      }),
    },
  ];

  const totalBytes = categories.reduce((sum, item) => sum + item.bytes, 0);
  const segments = computeStorageSegments(categories);
  const summaryText = buildStorageOverviewSummary(categories);
  const hasUnmeasuredCategory = categories.some(item => !item.measured);
  const hasClearableData =
    totalBytes > 0 ||
    categories.some(item => item.entryCount > 0) ||
    hasUnmeasuredCategory;

  return {
    totalBytes,
    summaryText,
    categories,
    segments,
    hasUnmeasuredCategory,
    hasClearableData,
    measuredAt: Date.now(),
  };
}

/**
 * Clears a single cache domain (both disk and registered in-memory stores).
 * Never touches SecureStore credentials or theme settings.
 */
export async function clearCacheCategory(category: StorageCategoryId): Promise<void> {
  switch (category) {
    case 'terrain':
      await terrainCache.clear();
      runClearHooks('terrain');
      break;
    case 'tiles':
      invalidateImageDiskCacheMeasurement();
      try {
        await Promise.all([
          clearMapTileCache().catch(() => undefined),
          ExpoImage.clearDiskCache().catch(() => false),
          ExpoImage.clearMemoryCache().catch(() => false),
          clearServerCapabilitiesCache().catch(() => undefined),
          clearOfficialDecorationCache().catch(() => undefined),
        ]);
      } catch {
        // Ignore platform image cache clear errors
      }
      if (Platform.OS !== 'web') {
        tilesClearedInSession = true;
      }
      invalidateImageDiskCacheMeasurement();
      runClearHooks('tiles');
      break;
    case 'badges':
      await clearOfficialBadgeCache();
      runClearHooks('badges');
      break;
    case 'profiles':
      await Promise.all([userDirectoryCache.clear(), playerProfileCache.clear()]);
      runClearHooks('profiles');
      break;
    case 'snapshots':
      await Promise.all([
        historyChunkCache.clear(),
        overviewSnapshotCache.clear(),
        overviewStatsCache.clear(),
      ]);
      runClearHooks('snapshots');
      break;
  }
}

/**
 * Concurrently clears all 5 managed cache domains.
 * Never logs the user out or removes saved server profiles / auth tokens / theme preferences.
 */
export async function clearAllCaches(): Promise<void> {
  await Promise.all(STORAGE_CATEGORY_ORDER.map(category => clearCacheCategory(category)));
}
