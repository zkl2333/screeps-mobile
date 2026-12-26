import {Directory as ExpoDirectory, File as ExpoFile, Paths} from 'expo-file-system';
import {Platform} from 'react-native';

import {
  buildHistoryChunkKey,
  HistoryChunkCache,
  type HistoryChunkDiskStorage,
  type HistoryChunkIndexEntry,
  type SaveHistoryChunkParams,
} from '@core/history-chunk-cache';
import type {ScreepsHistoryChunk} from '@core/room-history';
import type {HistoryChunkActivitySummary} from '@core/room-history-timeline';
import {getManagedCacheRootDirectory} from '@/utils/cache-file-storage';

const HISTORY_CHUNK_DIR_NAME = 'history-chunks-v2';
const HISTORY_CHUNK_BLOB_DIR_NAME = 'chunks';
const HISTORY_CHUNK_INDEX_FILE_NAME = 'index.json';
const LEGACY_HISTORY_CHUNK_FILE_NAME = 'history-chunks-v1.json';

function getHistoryChunkRootDirectory(): ExpoDirectory {
  return new ExpoDirectory(getManagedCacheRootDirectory(), HISTORY_CHUNK_DIR_NAME);
}

function getHistoryChunkBlobDirectory(): ExpoDirectory {
  return new ExpoDirectory(getHistoryChunkRootDirectory(), HISTORY_CHUNK_BLOB_DIR_NAME);
}

function ensureDirectory(dir: ExpoDirectory): ExpoDirectory {
  if (!dir.exists) {
    dir.create({intermediates: true, idempotent: true});
  }
  return dir;
}

function isSafeChunkFileName(fileName: string): boolean {
  return /^[0-9A-Za-z_]+\.json$/.test(fileName);
}

async function writeTextFile(file: ExpoFile, text: string): Promise<void> {
  if (!file.exists) {
    file.create({intermediates: true, overwrite: true});
  }
  await file.write(text, {encoding: 'utf8'});
}

/**
 * Native file-backed storage:
 *   <cache>/screeps-cache-v1/history-chunks-v2/index.json     (hot manifest)
 *   <cache>/screeps-cache-v1/history-chunks-v2/chunks/<name>  (one raw diff blob per chunk)
 */
export function createNativeHistoryChunkStorage(): HistoryChunkDiskStorage {
  return {
    async readIndex() {
      try {
        const file = new ExpoFile(getHistoryChunkRootDirectory(), HISTORY_CHUNK_INDEX_FILE_NAME);
        return file.exists ? await file.text() : null;
      } catch {
        return null;
      }
    },

    async writeIndex(serialized) {
      const dir = ensureDirectory(getHistoryChunkRootDirectory());
      await writeTextFile(new ExpoFile(dir, HISTORY_CHUNK_INDEX_FILE_NAME), serialized);
    },

    async readChunkFile(fileName) {
      if (!isSafeChunkFileName(fileName)) return null;
      try {
        const file = new ExpoFile(getHistoryChunkBlobDirectory(), fileName);
        return file.exists ? await file.text() : null;
      } catch {
        return null;
      }
    },

    async writeChunkFile(fileName, rawJson) {
      if (!isSafeChunkFileName(fileName)) {
        throw new Error('Unsafe history chunk file name');
      }
      const dir = ensureDirectory(getHistoryChunkBlobDirectory());
      await writeTextFile(new ExpoFile(dir, fileName), rawJson);
    },

    async deleteChunkFile(fileName) {
      if (!isSafeChunkFileName(fileName)) return;
      try {
        const file = new ExpoFile(getHistoryChunkBlobDirectory(), fileName);
        if (file.exists) file.delete();
      } catch {
        // Best-effort delete
      }
    },

    async listChunkFiles() {
      try {
        const dir = getHistoryChunkBlobDirectory();
        if (!dir.exists) return [];
        const names: string[] = [];
        for (const item of dir.list()) {
          if (item instanceof ExpoFile) names.push(item.name);
        }
        return names;
      } catch {
        return [];
      }
    },

    async clearAll() {
      try {
        const dir = getHistoryChunkRootDirectory();
        if (dir.exists) dir.delete();
      } catch {
        // Non-fatal
      }
    },

    async cleanupLegacyFiles() {
      const candidates = [
        () => new ExpoFile(getManagedCacheRootDirectory(), LEGACY_HISTORY_CHUNK_FILE_NAME),
        () => new ExpoFile(Paths.cache, LEGACY_HISTORY_CHUNK_FILE_NAME),
      ];
      for (const build of candidates) {
        try {
          const file = build();
          if (file.exists) file.delete();
        } catch {
          // Legacy cleanup is best-effort
        }
      }
    },

    getIndexDiskBytes() {
      try {
        const file = new ExpoFile(getHistoryChunkRootDirectory(), HISTORY_CHUNK_INDEX_FILE_NAME);
        if (!file.exists) return 0;
        const size = Number(file.size);
        return Number.isFinite(size) && size >= 0 ? size : 0;
      } catch {
        return null;
      }
    },
  };
}

// Web `localStorage` quota (~5 MB) cannot hold replay chunks: stay memory-only (store-level LRU) there.
const historyChunkCache = new HistoryChunkCache({
  storage: Platform.OS === 'web' ? null : createNativeHistoryChunkStorage(),
});

export {buildHistoryChunkKey as buildHistoryChunkCacheKey};
export type {HistoryChunkIndexEntry};

export function hydrateHistoryChunkCache(): Promise<void> {
  return historyChunkCache.hydrate();
}

export function isHistoryChunkCacheHydrated(): boolean {
  return historyChunkCache.isHydrated();
}

export function flushHistoryChunkCachePersistence(): Promise<void> {
  return historyChunkCache.flushPersistence();
}

export function clearHistoryChunkCache(): Promise<void> {
  return historyChunkCache.clear();
}

export function getHistoryChunkCacheEntryCount(): number {
  return historyChunkCache.getEntryCount();
}

export function getHistoryChunkCacheTotalBytes(): number {
  return historyChunkCache.getTotalBytes();
}

export function hasCachedHistoryChunk(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
  baseTick: number,
): boolean {
  const key = buildHistoryChunkKey(serverUrl, shard, roomName, baseTick);
  return key ? historyChunkCache.has(key) : false;
}

export function getCachedHistoryChunkMeta(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
  baseTick: number,
): HistoryChunkIndexEntry | null {
  const key = buildHistoryChunkKey(serverUrl, shard, roomName, baseTick);
  return key ? historyChunkCache.getMeta(key) : null;
}

export function listCachedHistoryRoomEntries(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
  options?: {minBase?: number; maxBase?: number},
): HistoryChunkIndexEntry[] {
  return historyChunkCache.listRoomEntries(serverUrl, shard, roomName, options);
}

export async function loadCachedHistoryChunk(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
  baseTick: number,
): Promise<ScreepsHistoryChunk | null> {
  const key = buildHistoryChunkKey(serverUrl, shard, roomName, baseTick);
  if (!key) return null;
  return historyChunkCache.loadChunk(key);
}

export function saveCachedHistoryChunk(params: SaveHistoryChunkParams): Promise<void> {
  return historyChunkCache.saveChunk(params).catch(() => undefined);
}

export function updateCachedHistoryChunkSummary(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
  baseTick: number,
  summary: HistoryChunkActivitySummary,
): void {
  const key = buildHistoryChunkKey(serverUrl, shard, roomName, baseTick);
  if (key) historyChunkCache.updateSummary(key, summary);
}
