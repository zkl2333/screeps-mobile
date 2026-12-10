import {Directory as ExpoDirectory, File as ExpoFile, Paths} from 'expo-file-system';
import {Image as ExpoImage} from 'expo-image';
import {Platform} from 'react-native';

import type {OfficialBadgeParams} from '@core/badge';
import {
  buildPlayerProfileCacheKey,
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
import {
  buildStorageOverviewSummary,
  computeStorageSegments,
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
  getOfficialBadgeCacheStats,
  getOfficialBadgeDiskBytes,
  hydrateOfficialBadgeCache,
} from '@/utils/official-badge-cache';
import {
  clearServerCapabilitiesCache,
  hydrateServerCapabilitiesCache,
} from '@/utils/server-capabilities';

export type {StorageCategoryId, StorageCategorySummary, StorageSegment};
export {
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
const HISTORY_CHUNK_MAX_ENTRIES = 16;
const HISTORY_CHUNK_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const OVERVIEW_SNAPSHOT_MAX_ENTRIES = 16;
const OVERVIEW_SNAPSHOT_TTL_MS = 3 * 60 * 1000; // 3 minutes (SWR)

const CATEGORY_META: Record<
  StorageCategoryId,
  {
    label: string;
    lightColor: string;
    darkColor: string;
    clearConfirmTitle: string;
    clearConfirmMessage: string;
  }
> = {
  terrain: {
    label: '房间地形',
    lightColor: '#E06D3B',
    darkColor: '#FF7A45',
    clearConfirmTitle: '清理房间地形缓存',
    clearConfirmMessage:
      '将清理本机保存的所有房间 50×50 地形网格。下次查看相关房间时会重新从服务器拉取，不影响登录状态。',
  },
  tiles: {
    label: '地图缩略图',
    lightColor: '#007AFF',
    darkColor: '#0A84FF',
    clearConfirmTitle: '清理地图缩略图缓存',
    clearConfirmMessage:
      '将清理系统图片缓存（含世界地图房间缩略图 PNG）。下次浏览地图时会重新加载，不影响登录状态。',
  },
  badges: {
    label: '玩家徽章',
    lightColor: '#AF52DE',
    darkColor: '#BF5AF2',
    clearConfirmTitle: '清理玩家徽章缓存',
    clearConfirmMessage:
      '将清理已缓存的官方玩家徽章 SVG。界面将在需要时重新拉取最新徽章，不影响登录状态。',
  },
  profiles: {
    label: '玩家资料',
    lightColor: '#34C759',
    darkColor: '#30D158',
    clearConfirmTitle: '清理玩家资料缓存',
    clearConfirmMessage:
      '将清理用户基础目录与玩家主页快照缓存。下次查看排行榜或房间归属信息时会重新拉取，不影响登录状态。',
  },
  snapshots: {
    label: '快照与回放',
    lightColor: '#E5A435',
    darkColor: '#FFD60A',
    clearConfirmTitle: '清理快照与回放缓存',
    clearConfirmMessage:
      '将清理帝国总览快照与房间历史回放分片缓存。下次进入总览或回放时会重新请求最新数据，不影响登录状态。',
  },
};

export const STORAGE_CATEGORY_ORDER: readonly StorageCategoryId[] = [
  'terrain',
  'tiles',
  'badges',
  'profiles',
  'snapshots',
];

export function getStorageCategoryMeta(id: StorageCategoryId) {
  return CATEGORY_META[id];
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

const clearHooksByCategory: Record<StorageCategoryId, Set<() => void>> = {
  terrain: new Set(),
  tiles: new Set(),
  badges: new Set(),
  profiles: new Set(),
  snapshots: new Set(),
};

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

// ---------------------------------------------------------------------------
// Hydration & Persistence Flush
// ---------------------------------------------------------------------------

/**
 * Idempotently hydrates all managed persistent caches in parallel without blocking initial render.
 */
export function hydrateAllCaches(): Promise<void> {
  if (!hydrateAllPromise) {
    hydrateAllPromise = Promise.all([
      hydrateOfficialBadgeCache(),
      hydrateServerCapabilitiesCache(),
      terrainCache.hydrate(),
      userDirectoryCache.hydrate(),
      playerProfileCache.hydrate(),
      historyChunkCache.hydrate(),
      overviewSnapshotCache.hydrate(),
    ]).then(() => undefined);
  }
  return hydrateAllPromise;
}

export async function flushAllCachePersistence(): Promise<void> {
  await Promise.all([
    flushOfficialBadgeCachePersistence(),
    terrainCache.flushPersistence(),
    userDirectoryCache.flushPersistence(),
    playerProfileCache.flushPersistence(),
    historyChunkCache.flushPersistence(),
    overviewSnapshotCache.flushPersistence(),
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

function accumulateDirectorySizeSafe(
  dir: ExpoDirectory,
  depth: number,
  acc: {bytes: number; fileCount: number},
): void {
  if (depth > 6) return;
  let items: Array<ExpoDirectory | ExpoFile>;
  try {
    if (!dir.exists) return;
    items = dir.list();
  } catch {
    return;
  }

  for (const item of items) {
    try {
      if (item instanceof ExpoDirectory) {
        if (item.name === CACHE_ROOT_DIR_NAME) continue;
        accumulateDirectorySizeSafe(item, depth + 1, acc);
      } else if (item instanceof ExpoFile) {
        const size = Number(item.size);
        if (Number.isFinite(size) && size > 0) {
          acc.bytes += size;
        }
        acc.fileCount += 1;
      }
    } catch {
      // Skip unreadable entries gracefully
    }
  }
}

function measureExpoImageDiskCache(): ImageDiskMeasurement {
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

    const acc = {bytes: 0, fileCount: 0};
    for (const dir of matchedDirs.values()) {
      accumulateDirectorySizeSafe(dir, 0, acc);
    }
    if (acc.fileCount > 0 || acc.bytes > 0) {
      tilesClearedInSession = false;
    }

    return {
      bytes: acc.bytes,
      fileCount: acc.fileCount,
      measured: true,
    };
  } catch {
    return {bytes: 0, fileCount: 0, measured: false};
  }
}

// ---------------------------------------------------------------------------
// Unified Measurement & Cleanup API
// ---------------------------------------------------------------------------

function resolveManagedBytes(entryCount: number, memoryBytes: number, diskBytes: number | null): number {
  if (entryCount <= 0) return 0;
  if (diskBytes !== null && diskBytes > 0) {
    return diskBytes;
  }
  return Math.max(0, memoryBytes);
}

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
        ? `${entryCount} 个房间 · 永久地形网格`
        : '暂无缓存 · 浏览地图或房间后自动保存';
    case 'tiles':
      if (!measured) {
        return '系统图片缓存 · 点击可清理';
      }
      return entryCount > 0
        ? `${entryCount} 张 · 图片磁盘缓存`
        : '暂无缓存 · 世界地图缩略图';
    case 'badges':
      return entryCount > 0
        ? `${entryCount} 枚 · 7 天自动更新`
        : '暂无缓存 · 官方玩家徽章 SVG';
    case 'profiles': {
      const profilesCount = entryCount;
      const usersCount = secondaryCount;
      if (profilesCount > 0 && usersCount > 0) {
        return `${profilesCount} 份主页快照 · ${usersCount} 条用户目录`;
      }
      if (profilesCount > 0) {
        return `${profilesCount} 份玩家主页 · 3 分钟自动更新`;
      }
      if (usersCount > 0) {
        return `${usersCount} 条用户目录 · 7 天自动更新`;
      }
      return '暂无缓存 · 玩家主页与用户目录';
    }
    case 'snapshots': {
      const chunksCount = entryCount;
      const overviewsCount = secondaryCount;
      if (chunksCount > 0 && overviewsCount > 0) {
        return `${chunksCount} 个回放分片 · ${overviewsCount} 份总览快照`;
      }
      if (chunksCount > 0) {
        return `${chunksCount} 个历史回放分片 · 24 小时有效`;
      }
      if (overviewsCount > 0) {
        return `${overviewsCount} 份帝国总览快照 · 3 分钟自动更新`;
      }
      return '暂无缓存 · 帝国总览与历史回放';
    }
  }
}

/**
 * Ensures all managed caches are hydrated & flushed, then measures real disk usage
 * across all 5 cache domains for the Storage management screen & Account entry.
 */
export async function measureStorageOverview(isDark: boolean): Promise<StorageOverviewReport> {
  await hydrateAllCaches();
  await flushAllCachePersistence();

  const terrainStats = terrainCache.getStats();
  const terrainBytes = resolveManagedBytes(
    terrainStats.entryCount,
    terrainStats.bytes,
    terrainStorage.getDiskBytes(),
  );

  const tilesMeasurement = measureExpoImageDiskCache();

  const badgeStats = getOfficialBadgeCacheStats();
  const badgeBytes = resolveManagedBytes(
    badgeStats.entryCount,
    badgeStats.bytes,
    getOfficialBadgeDiskBytes(),
  );

  const userDirStats = userDirectoryCache.getStats();
  const profileStats = playerProfileCache.getStats();
  const profilesBytes =
    resolveManagedBytes(
      userDirStats.entryCount,
      userDirStats.bytes,
      userDirectoryStorage.getDiskBytes(),
    ) +
    resolveManagedBytes(
      profileStats.entryCount,
      profileStats.bytes,
      playerProfileStorage.getDiskBytes(),
    );
  const profilesEntryCount = userDirStats.entryCount + profileStats.entryCount;

  const historyStats = historyChunkCache.getStats();
  const overviewStats = overviewSnapshotCache.getStats();
  const snapshotsBytes =
    resolveManagedBytes(
      historyStats.entryCount,
      historyStats.bytes,
      historyChunkStorage.getDiskBytes(),
    ) +
    resolveManagedBytes(
      overviewStats.entryCount,
      overviewStats.bytes,
      overviewSnapshotStorage.getDiskBytes(),
    );
  const snapshotsEntryCount = historyStats.entryCount + overviewStats.entryCount;

  const pickColor = (id: StorageCategoryId) =>
    isDark ? CATEGORY_META[id].darkColor : CATEGORY_META[id].lightColor;

  const categories: StorageCategorySummary[] = [
    {
      id: 'terrain',
      label: CATEGORY_META.terrain.label,
      color: pickColor('terrain'),
      bytes: terrainBytes,
      entryCount: terrainStats.entryCount,
      measured: true,
      subtitle: buildCategorySubtitle('terrain', {
        entryCount: terrainStats.entryCount,
        measured: true,
      }),
    },
    {
      id: 'tiles',
      label: CATEGORY_META.tiles.label,
      color: pickColor('tiles'),
      bytes: tilesMeasurement.bytes,
      entryCount: tilesMeasurement.fileCount,
      measured: tilesMeasurement.measured,
      subtitle: buildCategorySubtitle('tiles', {
        entryCount: tilesMeasurement.fileCount,
        measured: tilesMeasurement.measured,
      }),
    },
    {
      id: 'badges',
      label: CATEGORY_META.badges.label,
      color: pickColor('badges'),
      bytes: badgeBytes,
      entryCount: badgeStats.entryCount,
      measured: true,
      subtitle: buildCategorySubtitle('badges', {
        entryCount: badgeStats.entryCount,
        measured: true,
      }),
    },
    {
      id: 'profiles',
      label: CATEGORY_META.profiles.label,
      color: pickColor('profiles'),
      bytes: profilesBytes,
      entryCount: profilesEntryCount,
      measured: true,
      subtitle: buildCategorySubtitle('profiles', {
        entryCount: profileStats.entryCount,
        measured: true,
        secondaryCount: userDirStats.entryCount,
      }),
    },
    {
      id: 'snapshots',
      label: CATEGORY_META.snapshots.label,
      color: pickColor('snapshots'),
      bytes: snapshotsBytes,
      entryCount: snapshotsEntryCount,
      measured: true,
      subtitle: buildCategorySubtitle('snapshots', {
        entryCount: historyStats.entryCount,
        measured: true,
        secondaryCount: overviewStats.entryCount,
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
      try {
        await Promise.all([
          ExpoImage.clearDiskCache().catch(() => false),
          ExpoImage.clearMemoryCache().catch(() => false),
          clearServerCapabilitiesCache().catch(() => undefined),
        ]);
      } catch {
        // Ignore platform image cache clear errors
      }
      if (Platform.OS !== 'web') {
        tilesClearedInSession = true;
      }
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
      await Promise.all([historyChunkCache.clear(), overviewSnapshotCache.clear()]);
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
