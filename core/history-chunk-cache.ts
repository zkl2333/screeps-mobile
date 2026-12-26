import {normalizeCacheServerUrl} from './cache-keys.ts';
import {estimateUtf8ByteLength} from './persistent-cache.ts';
import type {ScreepsHistoryChunk} from './room-history.ts';
import type {HistoryChunkActivitySummary} from './room-history-timeline.ts';

/**
 * History replay disk cache (two-layer):
 *  - Hot layer: a small in-memory manifest (`index.json`, tens of KB) holding per-chunk metadata and the
 *    precomputed activity waveform summary. Always resident, queried synchronously.
 *  - Cold layer: one independent raw compact diff file per chunk (`ScreepsHistoryChunk`, ~50-200 KB),
 *    read/written asynchronously on demand and never kept resident.
 *
 * This module is pure logic: the platform file system is injected via `HistoryChunkDiskStorage`.
 */

export const HISTORY_CHUNK_CACHE_SCHEMA_VERSION = 2;
export const HISTORY_CHUNK_CACHE_DEFAULT_MAX_ENTRIES = 120;
export const HISTORY_CHUNK_CACHE_DEFAULT_MAX_BYTES = 32 * 1024 * 1024;
export const HISTORY_CHUNK_CACHE_MAX_SINGLE_CHUNK_BYTES = 8 * 1024 * 1024;
export const HISTORY_CHUNK_CACHE_DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const HISTORY_CHUNK_CACHE_DEFAULT_INDEX_DEBOUNCE_MS = 400;

export interface HistoryChunkDiskStorage {
  readIndex: () => Promise<string | null>;
  writeIndex: (serialized: string) => Promise<void>;
  readChunkFile: (fileName: string) => Promise<string | null>;
  writeChunkFile: (fileName: string, rawJson: string) => Promise<void>;
  deleteChunkFile: (fileName: string) => Promise<void>;
  listChunkFiles?: () => Promise<string[]>;
  clearAll: () => Promise<void>;
  cleanupLegacyFiles?: () => Promise<void>;
  getIndexDiskBytes?: () => number | null;
}

export interface HistoryChunkIndexEntry {
  key: string;
  server: string;
  shard: string;
  room: string;
  base: number;
  fileName: string;
  bytes: number;
  fetchedAt: number;
  accessedAt: number;
  chunkTimestamp: number | null;
  summary: HistoryChunkActivitySummary | null;
}

export interface HistoryChunkIndexPayload {
  version: number;
  entries: HistoryChunkIndexEntry[];
}

export interface HistoryChunkCacheOptions {
  storage?: HistoryChunkDiskStorage | null;
  now?: () => number;
  maxEntries?: number;
  maxBytes?: number;
  maxSingleChunkBytes?: number;
  ttlMs?: number;
  indexDebounceMs?: number;
}

export interface SaveHistoryChunkParams {
  serverUrl: string | null | undefined;
  shard: string | null | undefined;
  roomName: string | null | undefined;
  baseTick: number;
  rawChunk: ScreepsHistoryChunk;
  summary: HistoryChunkActivitySummary | null;
}

interface NormalizedChunkIdentity {
  key: string;
  server: string;
  shard: string;
  room: string;
  base: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeChunkIdentity(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
  baseTick: number,
): NormalizedChunkIdentity | null {
  const server = normalizeCacheServerUrl(serverUrl);
  const room = typeof roomName === 'string' ? roomName.trim().toUpperCase() : '';
  if (!server || !room || typeof baseTick !== 'number' || !Number.isFinite(baseTick)) return null;
  const cleanShard = typeof shard === 'string' ? shard.trim() : '';
  const base = Math.floor(baseTick);
  return {key: `${server}|${cleanShard}|${room}|${base}`, server, shard: cleanShard, room, base};
}

/** Canonical key shared by the hot index and cold file layer. */
export function buildHistoryChunkKey(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
  baseTick: number,
): string | null {
  return normalizeChunkIdentity(serverUrl, shard, roomName, baseTick)?.key ?? null;
}

function fnv1a32(text: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function toHex8(value: number): string {
  return (value >>> 0).toString(16).padStart(8, '0');
}

/**
 * Deterministic, path-safe file name: 16 hex chars (two independently seeded 32-bit FNV-1a hashes of the
 * canonical key) plus a human-readable room/base suffix. Never contains path separators or dots besides `.json`.
 */
export function buildHistoryChunkFileName(key: string, baseTick: number): string {
  const h1 = fnv1a32(key, 0x811c9dc5);
  const h2 = fnv1a32(key, 0x9747b28c);
  const roomPart = key.split('|')[2] ?? '';
  const safeRoom = roomPart.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const safeBase = Number.isFinite(baseTick) ? Math.max(0, Math.floor(baseTick)) : 0;
  return `${toHex8(h1)}${toHex8(h2)}_${safeRoom}_${safeBase}.json`;
}

function isHistoryChunkShape(raw: unknown): raw is ScreepsHistoryChunk {
  if (!isPlainObject(raw)) return false;
  if (typeof raw.room !== 'string' || !raw.room) return false;
  if (typeof raw.base !== 'number' || !Number.isFinite(raw.base)) return false;
  return isPlainObject(raw.ticks);
}

function isSummaryShape(raw: unknown): raw is HistoryChunkActivitySummary {
  if (!isPlainObject(raw)) return false;
  if (typeof raw.base !== 'number' || !Number.isFinite(raw.base)) return false;
  return isPlainObject(raw.byTick);
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function parseIndexEntry(raw: unknown): HistoryChunkIndexEntry | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.server !== 'string' || typeof raw.room !== 'string') return null;
  if (typeof raw.shard !== 'string') return null;
  if (typeof raw.base !== 'number' || !Number.isFinite(raw.base)) return null;
  const identity = normalizeChunkIdentity(raw.server, raw.shard, raw.room, raw.base);
  if (!identity) return null;
  // Rebuild everything derivable from the identity so a tampered index can never point outside the chunk dir.
  if (raw.key !== identity.key) return null;
  const fileName = buildHistoryChunkFileName(identity.key, identity.base);
  if (raw.fileName !== fileName) return null;
  const bytes = finiteNumber(raw.bytes, -1);
  if (bytes < 0) return null;
  const fetchedAt = finiteNumber(raw.fetchedAt, 0);
  return {
    key: identity.key,
    server: identity.server,
    shard: identity.shard,
    room: identity.room,
    base: identity.base,
    fileName,
    bytes,
    fetchedAt,
    accessedAt: finiteNumber(raw.accessedAt, fetchedAt),
    chunkTimestamp:
      typeof raw.chunkTimestamp === 'number' && Number.isFinite(raw.chunkTimestamp)
        ? raw.chunkTimestamp
        : null,
    summary: isSummaryShape(raw.summary) ? raw.summary : null,
  };
}

/** Parses a persisted manifest; returns `null` when it is unusable (corrupted or non-v2 schema). */
export function parseHistoryChunkIndex(raw: string): HistoryChunkIndexEntry[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed) || parsed.version !== HISTORY_CHUNK_CACHE_SCHEMA_VERSION) return null;
  if (!Array.isArray(parsed.entries)) return null;
  const out: HistoryChunkIndexEntry[] = [];
  const seen = new Set<string>();
  for (const item of parsed.entries) {
    const entry = parseIndexEntry(item);
    if (!entry || seen.has(entry.key)) continue;
    seen.add(entry.key);
    out.push(entry);
  }
  return out;
}

export function serializeHistoryChunkIndex(entries: Iterable<HistoryChunkIndexEntry>): string {
  const payload: HistoryChunkIndexPayload = {
    version: HISTORY_CHUNK_CACHE_SCHEMA_VERSION,
    entries: Array.from(entries),
  };
  return JSON.stringify(payload);
}

export class HistoryChunkCache {
  private readonly storage: HistoryChunkDiskStorage | null;
  private readonly now: () => number;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly maxSingleChunkBytes: number;
  private readonly ttlMs: number;
  private readonly indexDebounceMs: number;

  private readonly entries = new Map<string, HistoryChunkIndexEntry>();
  private readonly loadsInFlight = new Map<string, Promise<ScreepsHistoryChunk | null>>();
  private readonly pendingOps = new Set<Promise<void>>();
  private readonly writingFileNames = new Set<string>();

  private totalChunkBytes = 0;
  private indexSerializedBytes = 0;
  private hydrated = false;
  private hydrationPromise: Promise<void> | null = null;
  private clearEpoch = 0;

  private indexDirty = false;
  private indexTimer: ReturnType<typeof setTimeout> | null = null;
  private indexInFlight: Promise<void> | null = null;

  constructor(options: HistoryChunkCacheOptions = {}) {
    this.storage = options.storage ?? null;
    this.now = options.now ?? (() => Date.now());
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? HISTORY_CHUNK_CACHE_DEFAULT_MAX_ENTRIES));
    this.maxBytes = Math.max(1, Math.floor(options.maxBytes ?? HISTORY_CHUNK_CACHE_DEFAULT_MAX_BYTES));
    this.maxSingleChunkBytes = Math.max(
      1,
      Math.floor(options.maxSingleChunkBytes ?? HISTORY_CHUNK_CACHE_MAX_SINGLE_CHUNK_BYTES),
    );
    this.ttlMs = options.ttlMs ?? HISTORY_CHUNK_CACHE_DEFAULT_TTL_MS;
    this.indexDebounceMs = Math.max(
      0,
      options.indexDebounceMs ?? HISTORY_CHUNK_CACHE_DEFAULT_INDEX_DEBOUNCE_MS,
    );
  }

  // ---------------------------------------------------------------------------
  // Synchronous hot-index queries (zero disk I/O)
  // ---------------------------------------------------------------------------

  public isHydrated(): boolean {
    return this.hydrated;
  }

  public has(key: string): boolean {
    const entry = this.entries.get(key);
    return !!entry && !this.isExpired(entry, this.now());
  }

  public getMeta(key: string): HistoryChunkIndexEntry | null {
    const entry = this.entries.get(key);
    if (!entry || this.isExpired(entry, this.now())) return null;
    return entry;
  }

  public listRoomEntries(
    serverUrl: string | null | undefined,
    shard: string | null | undefined,
    roomName: string | null | undefined,
    options?: {minBase?: number; maxBase?: number},
  ): HistoryChunkIndexEntry[] {
    const server = normalizeCacheServerUrl(serverUrl);
    const room = typeof roomName === 'string' ? roomName.trim().toUpperCase() : '';
    const cleanShard = typeof shard === 'string' ? shard.trim() : '';
    if (!server || !room) return [];
    const nowMs = this.now();
    const out: HistoryChunkIndexEntry[] = [];
    for (const entry of this.entries.values()) {
      if (entry.server !== server || entry.shard !== cleanShard || entry.room !== room) continue;
      if (typeof options?.minBase === 'number' && entry.base < options.minBase) continue;
      if (typeof options?.maxBase === 'number' && entry.base > options.maxBase) continue;
      if (this.isExpired(entry, nowMs)) continue;
      out.push(entry);
    }
    out.sort((a, b) => a.base - b.base);
    return out;
  }

  public updateSummary(key: string, summary: HistoryChunkActivitySummary): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    if (entry.summary === summary) return;
    try {
      // Boundary refreshes recompute identical summaries on every frame; avoid rewriting the index for those.
      if (entry.summary && JSON.stringify(entry.summary) === JSON.stringify(summary)) return;
    } catch {
      // Fall through and store the new summary
    }
    entry.summary = summary;
    this.scheduleIndexFlush();
  }

  public getEntryCount(): number {
    return this.entries.size;
  }

  public getTotalBytes(): number {
    return this.totalChunkBytes + this.indexSerializedBytes;
  }

  // ---------------------------------------------------------------------------
  // Hydration
  // ---------------------------------------------------------------------------

  public hydrate(): Promise<void> {
    if (this.hydrated) return Promise.resolve();
    if (this.hydrationPromise) return this.hydrationPromise;
    const storage = this.storage;
    if (!storage) {
      this.hydrated = true;
      return Promise.resolve();
    }

    const startEpoch = this.clearEpoch;
    const promise: Promise<void> = (async () => {
      let raw: string | null = null;
      try {
        raw = await storage.readIndex();
      } catch {
        raw = null;
      }
      if (this.clearEpoch !== startEpoch) return;

      let discardedIndex = false;
      let needsIndexRewrite = false;
      if (raw !== null && raw.trim() !== '') {
        const parsed = parseHistoryChunkIndex(raw);
        if (parsed === null) {
          discardedIndex = true;
          // Wipe the directory BEFORE hydration is released, so a follow-up saveChunk() can never race it.
          try {
            await storage.clearAll();
          } catch {
            // Non-fatal: stale blobs are collected by the orphan sweep on a later hydrate
          }
          if (this.clearEpoch !== startEpoch) return;
        } else {
          this.indexSerializedBytes = estimateUtf8ByteLength(raw);
          const nowMs = this.now();
          for (const entry of parsed) {
            if (this.isExpired(entry, nowMs)) {
              this.queueFileDelete(entry.fileName);
              needsIndexRewrite = true;
              continue;
            }
            this.entries.set(entry.key, entry);
            this.totalChunkBytes += entry.bytes;
          }
          if (this.enforceLimits(null)) needsIndexRewrite = true;
        }
      }

      if (!discardedIndex) this.sweepOrphanFiles(startEpoch);
      if (needsIndexRewrite) this.scheduleIndexFlush();

      if (storage.cleanupLegacyFiles) {
        this.track(
          (async () => {
            try {
              await storage.cleanupLegacyFiles?.();
            } catch {
              // Legacy cleanup is best-effort
            }
          })(),
        );
      }
    })().finally(() => {
      // A concurrent clear() owns the hydration state once the epoch moved on.
      if (this.clearEpoch === startEpoch) this.hydrated = true;
      if (this.hydrationPromise === promise) this.hydrationPromise = null;
    });
    this.hydrationPromise = promise;
    return promise;
  }

  private sweepOrphanFiles(startEpoch: number): void {
    const storage = this.storage;
    if (!storage?.listChunkFiles) return;
    this.track(
      (async () => {
        let names: string[];
        try {
          names = await storage.listChunkFiles!();
        } catch {
          return;
        }
        if (this.clearEpoch !== startEpoch) return;
        for (const name of names) {
          // Re-check live state on every iteration: a saveChunk may have landed since the listing.
          if (this.clearEpoch !== startEpoch) return;
          if (this.writingFileNames.has(name) || this.isFileReferenced(name)) continue;
          try {
            await storage.deleteChunkFile(name);
          } catch {
            // Best-effort orphan cleanup
          }
        }
      })(),
    );
  }

  // ---------------------------------------------------------------------------
  // Cold chunk read/write
  // ---------------------------------------------------------------------------

  public async loadChunk(key: string): Promise<ScreepsHistoryChunk | null> {
    await this.hydrate();
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (this.isExpired(entry, this.now())) {
      this.removeEntry(key, true);
      this.scheduleIndexFlush();
      return null;
    }
    const storage = this.storage;
    if (!storage) return null;

    const inFlight = this.loadsInFlight.get(key);
    if (inFlight) return inFlight;

    const epoch = this.clearEpoch;
    const task = (async (): Promise<ScreepsHistoryChunk | null> => {
      let chunk: ScreepsHistoryChunk | null = null;
      try {
        const raw = await storage.readChunkFile(entry.fileName);
        if (raw !== null) {
          const parsed: unknown = JSON.parse(raw);
          if (
            isPlainObject(parsed) &&
            parsed.key === entry.key &&
            isHistoryChunkShape(parsed.chunk) &&
            parsed.chunk.base === entry.base
          ) {
            chunk = parsed.chunk;
          }
        }
      } catch {
        chunk = null;
      }
      if (this.clearEpoch !== epoch) return null;

      const current = this.entries.get(key);
      if (!chunk) {
        // Self-heal: drop dangling / corrupted index entry so the caller falls back to the network.
        if (current === entry) {
          this.removeEntry(key, true);
          this.scheduleIndexFlush();
        }
        return null;
      }
      if (current) {
        current.accessedAt = this.now();
        this.scheduleIndexFlush();
      }
      return chunk;
    })().finally(() => {
      if (this.loadsInFlight.get(key) === task) this.loadsInFlight.delete(key);
    });
    this.loadsInFlight.set(key, task);
    return task;
  }

  public async saveChunk(params: SaveHistoryChunkParams): Promise<void> {
    const identity = normalizeChunkIdentity(
      params.serverUrl,
      params.shard,
      params.roomName,
      params.baseTick,
    );
    if (!identity) return;
    await this.hydrate();
    const storage = this.storage;
    if (!storage) return;

    let rawJson: string;
    try {
      rawJson = JSON.stringify({key: identity.key, chunk: params.rawChunk});
    } catch {
      return;
    }
    const bytes = estimateUtf8ByteLength(rawJson);
    if (bytes > this.maxSingleChunkBytes) return;

    const fileName = buildHistoryChunkFileName(identity.key, identity.base);
    const epoch = this.clearEpoch;

    const task = (async () => {
      this.writingFileNames.add(fileName);
      try {
        try {
          await storage.writeChunkFile(fileName, rawJson);
        } catch {
          try {
            await storage.deleteChunkFile(fileName);
          } catch {
            // Ignore partial-write cleanup failure
          }
          return;
        }

        if (this.clearEpoch !== epoch) {
          // clear() ran while we were writing: never resurrect an entry, drop the stray blob.
          try {
            await storage.deleteChunkFile(fileName);
          } catch {
            // Ignore
          }
          return;
        }

        const nowMs = this.now();
        const previous = this.entries.get(identity.key);
        if (previous) this.totalChunkBytes -= previous.bytes;
        const rawTimestamp = params.rawChunk.timestamp;
        this.entries.set(identity.key, {
          key: identity.key,
          server: identity.server,
          shard: identity.shard,
          room: identity.room,
          base: identity.base,
          fileName,
          bytes,
          fetchedAt: nowMs,
          accessedAt: nowMs,
          chunkTimestamp:
            typeof rawTimestamp === 'number' && Number.isFinite(rawTimestamp) && rawTimestamp > 0
              ? rawTimestamp
              : null,
          summary: params.summary,
        });
        this.totalChunkBytes += bytes;
        this.enforceLimits(identity.key);
        this.scheduleIndexFlush();
      } finally {
        this.writingFileNames.delete(fileName);
      }
    })();
    this.track(task);
    await task;
  }

  public async clear(): Promise<void> {
    this.clearEpoch += 1;
    const epoch = this.clearEpoch;
    if (this.indexTimer !== null) {
      clearTimeout(this.indexTimer);
      this.indexTimer = null;
    }
    this.indexDirty = false;
    this.entries.clear();
    this.loadsInFlight.clear();
    this.totalChunkBytes = 0;
    this.indexSerializedBytes = 0;

    const storage = this.storage;
    if (!storage) {
      this.hydrated = true;
      this.hydrationPromise = null;
      return;
    }

    // Disk wipe is a hydration barrier: sync reads already see the empty state, while saveChunk()/loadChunk()
    // wait in `await hydrate()` until the directory is gone, so nothing they write can be swept away.
    const previousBarrier = this.hydrationPromise;
    this.hydrated = false;
    const barrier: Promise<void> = (async () => {
      if (previousBarrier) {
        try {
          await previousBarrier;
        } catch {
          // Ignore
        }
      }
      if (this.indexInFlight) {
        try {
          await this.indexInFlight;
        } catch {
          // Ignore
        }
      }
      if (this.pendingOps.size > 0) {
        await Promise.allSettled(Array.from(this.pendingOps));
      }
      if (this.clearEpoch !== epoch) return; // a newer clear() took over the wipe
      try {
        await storage.clearAll();
      } catch {
        // Non-fatal
      }
      try {
        await storage.cleanupLegacyFiles?.();
      } catch {
        // Non-fatal
      }
    })().finally(() => {
      if (this.clearEpoch === epoch) this.hydrated = true;
      if (this.hydrationPromise === barrier) this.hydrationPromise = null;
    });
    this.hydrationPromise = barrier;
    await barrier;
    await this.hydrate();
  }

  // ---------------------------------------------------------------------------
  // Persistence
  // ---------------------------------------------------------------------------

  /** Waits for every pending chunk write/delete and index flush to settle. */
  public async flushPersistence(): Promise<void> {
    if (this.indexTimer !== null) {
      clearTimeout(this.indexTimer);
      this.indexTimer = null;
    }
    if (this.hydrationPromise) {
      try {
        await this.hydrationPromise;
      } catch {
        // Ignore
      }
    }
    for (;;) {
      if (this.pendingOps.size > 0) {
        await Promise.allSettled(Array.from(this.pendingOps));
        continue;
      }
      if (this.indexInFlight) {
        try {
          await this.indexInFlight;
        } catch {
          // Ignore
        }
        continue;
      }
      if (!this.indexDirty) return;
      this.startIndexWrite();
    }
  }

  private startIndexWrite(): void {
    const storage = this.storage;
    this.indexDirty = false;
    if (!storage) return;
    let serialized: string;
    try {
      serialized = serializeHistoryChunkIndex(this.entries.values());
    } catch {
      return;
    }
    this.indexSerializedBytes = estimateUtf8ByteLength(serialized);
    const run: Promise<void> = (async () => {
      try {
        await storage.writeIndex(serialized);
      } catch {
        // Non-fatal: index is rebuilt (blobs become orphans) on next hydrate
      }
    })().finally(() => {
      if (this.indexInFlight === run) this.indexInFlight = null;
    });
    this.indexInFlight = run;
  }

  private scheduleIndexFlush(): void {
    if (!this.storage) return;
    this.indexDirty = true;
    if (this.indexTimer !== null) {
      clearTimeout(this.indexTimer);
      this.indexTimer = null;
    }
    if (this.indexDebounceMs === 0) {
      void this.flushPersistence();
      return;
    }
    this.indexTimer = setTimeout(() => {
      this.indexTimer = null;
      void this.flushPersistence();
    }, this.indexDebounceMs);
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private isExpired(entry: HistoryChunkIndexEntry, nowMs: number): boolean {
    return nowMs - entry.fetchedAt > this.ttlMs;
  }

  private isFileReferenced(fileName: string): boolean {
    for (const entry of this.entries.values()) {
      if (entry.fileName === fileName) return true;
    }
    return false;
  }

  private track(promise: Promise<void>): void {
    const tracked: Promise<void> = promise
      .catch(() => undefined)
      .finally(() => {
        this.pendingOps.delete(tracked);
      });
    this.pendingOps.add(tracked);
  }

  private queueFileDelete(fileName: string): void {
    const storage = this.storage;
    if (!storage) return;
    this.track(
      (async () => {
        try {
          await storage.deleteChunkFile(fileName);
        } catch {
          // Best-effort
        }
      })(),
    );
  }

  private removeEntry(key: string, deleteFile: boolean): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.totalChunkBytes = Math.max(0, this.totalChunkBytes - entry.bytes);
    if (deleteFile) this.queueFileDelete(entry.fileName);
  }

  /** Drops expired entries, then evicts least-recently-accessed ones until both watermarks hold. */
  private enforceLimits(protectKey: string | null): boolean {
    let changed = false;
    const nowMs = this.now();
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (key !== protectKey && this.isExpired(entry, nowMs)) {
        this.removeEntry(key, true);
        changed = true;
      }
    }
    while (this.entries.size > this.maxEntries || this.totalChunkBytes > this.maxBytes) {
      let oldest: HistoryChunkIndexEntry | null = null;
      for (const entry of this.entries.values()) {
        if (entry.key === protectKey) continue;
        if (!oldest || entry.accessedAt < oldest.accessedAt) oldest = entry;
      }
      if (!oldest) break;
      this.removeEntry(oldest.key, true);
      changed = true;
    }
    return changed;
  }
}
