export const PERSISTENT_CACHE_SCHEMA_VERSION = 1;
export const PERSISTENT_CACHE_DEFAULT_MAX_ENTRIES = 200;
export const PERSISTENT_CACHE_DEFAULT_DEBOUNCE_MS = 400;

export interface PersistentCacheStorage {
  read: () => Promise<string | null>;
  write: (serialized: string) => Promise<void>;
  remove?: () => Promise<void>;
}

export interface PersistedJsonEntry<TValue> {
  value: TValue;
  fetchedAt: number;
  accessedAt: number;
}

export interface PersistedJsonCachePayload<TValue> {
  version: number;
  entries: Record<string, PersistedJsonEntry<TValue>>;
}

export interface PersistentCacheReadResult<TValue> {
  value: TValue;
  fetchedAt: number;
  accessedAt: number;
  isStale: boolean;
}

export interface PersistentCacheStats {
  entryCount: number;
  bytes: number;
  updatedAt: number | null;
}

export interface PersistentJsonCacheOptions<TValue> {
  storage?: PersistentCacheStorage | null;
  now?: () => number;
  maxEntries?: number;
  ttlMs?: number | null;
  staleWhileRevalidate?: boolean;
  persistDebounceMs?: number;
  normalizeKey?: (rawKey: string) => string | null;
  validateValue?: (raw: unknown) => TValue | null;
}

export interface DeserializePersistentCacheResult<TValue> {
  entries: Array<[string, PersistedJsonEntry<TValue>]>;
  corrupted: boolean;
}

/**
 * Computes exact UTF-8 byte length of a string without platform-specific dependencies.
 */
export function estimateUtf8ByteLength(text: string): number {
  if (!text) return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function defaultNormalizeCacheKey(rawKey: string): string | null {
  if (typeof rawKey !== 'string') return null;
  const trimmed = rawKey.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function serializePersistentCacheEntries<TValue>(
  entries: Map<string, PersistedJsonEntry<TValue>>,
  maxEntries = PERSISTENT_CACHE_DEFAULT_MAX_ENTRIES,
): string {
  const safeLimit = Math.max(1, Math.floor(maxEntries));
  const sorted = Array.from(entries.entries()).sort((a, b) => a[1].accessedAt - b[1].accessedAt);
  const kept = sorted.length > safeLimit ? sorted.slice(sorted.length - safeLimit) : sorted;

  const outEntries: Record<string, PersistedJsonEntry<TValue>> = {};
  for (const [key, entry] of kept) {
    outEntries[key] = {
      value: entry.value,
      fetchedAt: entry.fetchedAt,
      accessedAt: entry.accessedAt,
    };
  }

  const payload: PersistedJsonCachePayload<TValue> = {
    version: PERSISTENT_CACHE_SCHEMA_VERSION,
    entries: outEntries,
  };
  return JSON.stringify(payload);
}

export function deserializePersistentCachePayload<TValue>(
  rawJson: string,
  options?: {
    maxEntries?: number;
    nowMs?: number;
    ttlMs?: number | null;
    staleWhileRevalidate?: boolean;
    normalizeKey?: (rawKey: string) => string | null;
    validateValue?: (raw: unknown) => TValue | null;
  },
): DeserializePersistentCacheResult<TValue> {
  const maxEntries = Math.max(
    1,
    Math.floor(options?.maxEntries ?? PERSISTENT_CACHE_DEFAULT_MAX_ENTRIES),
  );
  const fallbackNow = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? null;
  const staleWhileRevalidate = Boolean(options?.staleWhileRevalidate);
  const normalizeKey = options?.normalizeKey ?? defaultNormalizeCacheKey;
  const validateValue = options?.validateValue;

  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return {entries: [], corrupted: true};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {entries: [], corrupted: true};
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {entries: [], corrupted: true};
  }

  const record = parsed as Record<string, unknown>;
  if (record.version !== PERSISTENT_CACHE_SCHEMA_VERSION) {
    return {entries: [], corrupted: true};
  }

  if (!record.entries || typeof record.entries !== 'object' || Array.isArray(record.entries)) {
    return {entries: [], corrupted: true};
  }

  let corrupted = false;
  const deduped = new Map<string, PersistedJsonEntry<TValue>>();

  for (const [rawKey, rawVal] of Object.entries(record.entries as Record<string, unknown>)) {
    const cleanKey = normalizeKey(rawKey);
    if (!cleanKey || !rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) {
      corrupted = true;
      continue;
    }
    if (cleanKey !== rawKey) {
      corrupted = true;
    }

    const item = rawVal as Record<string, unknown>;
    if (!('value' in item)) {
      corrupted = true;
      continue;
    }

    let validatedValue: TValue | null;
    if (validateValue) {
      try {
        validatedValue = validateValue(item.value);
      } catch {
        validatedValue = null;
      }
      if (validatedValue === null || validatedValue === undefined) {
        corrupted = true;
        continue;
      }
    } else {
      if (item.value === undefined) {
        corrupted = true;
        continue;
      }
      validatedValue = item.value as TValue;
    }

    const fetchedAt =
      typeof item.fetchedAt === 'number' && Number.isFinite(item.fetchedAt) && item.fetchedAt > 0
        ? item.fetchedAt
        : fallbackNow;
    const accessedAt =
      typeof item.accessedAt === 'number' && Number.isFinite(item.accessedAt) && item.accessedAt > 0
        ? item.accessedAt
        : fetchedAt;

    if (fetchedAt !== item.fetchedAt || accessedAt !== item.accessedAt) {
      corrupted = true;
    }

    if (ttlMs !== null && !staleWhileRevalidate && fallbackNow - fetchedAt > ttlMs) {
      corrupted = true;
      continue;
    }

    const prev = deduped.get(cleanKey);
    if (!prev || fetchedAt >= prev.fetchedAt) {
      deduped.set(cleanKey, {
        value: validatedValue,
        fetchedAt,
        accessedAt,
      });
    } else {
      corrupted = true;
    }
  }

  const normalized = Array.from(deduped.entries()).sort(
    (a, b) => a[1].accessedAt - b[1].accessedAt,
  );
  const kept =
    normalized.length > maxEntries ? normalized.slice(normalized.length - maxEntries) : normalized;
  if (kept.length !== normalized.length) {
    corrupted = true;
  }

  return {entries: kept, corrupted};
}

/**
 * Pure platform-agnostic persistent JSON key-value cache with:
 * - Synchronous in-memory reads/writes
 * - LRU eviction, optional TTL & stale-while-revalidate
 * - Debounced batched persistence with versioned JSON
 * - Partial corruption self-healing on hydration
 * - Exact UTF-8 serialized byte statistics & safe clear()
 */
export class PersistentJsonCache<TValue> {
  private readonly storage: PersistentCacheStorage | null;
  private readonly now: () => number;
  private readonly maxEntries: number;
  private readonly ttlMs: number | null;
  private readonly staleWhileRevalidate: boolean;
  private readonly persistDebounceMs: number;
  private readonly normalizeKey: (rawKey: string) => string | null;
  private readonly validateValue?: (raw: unknown) => TValue | null;

  private readonly entries = new Map<string, PersistedJsonEntry<TValue>>();
  private readonly listeners = new Set<() => void>();
  private revision = 0;
  private clearEpoch = 0;

  private hydrationState: 'idle' | 'hydrating' | 'hydrated' = 'idle';
  private hydrationPromise: Promise<void> | null = null;

  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private persistDirty = false;
  private persistInFlight: Promise<void> | null = null;

  private updatedAt: number | null = null;
  private cachedSerializedBytes: number | null = 0;

  constructor(options: PersistentJsonCacheOptions<TValue> = {}) {
    this.storage = options.storage ?? null;
    this.now = options.now ?? (() => Date.now());
    this.maxEntries = Math.max(
      1,
      Math.floor(options.maxEntries ?? PERSISTENT_CACHE_DEFAULT_MAX_ENTRIES),
    );
    this.ttlMs =
      typeof options.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs > 0
        ? options.ttlMs
        : null;
    this.staleWhileRevalidate = Boolean(options.staleWhileRevalidate);
    this.persistDebounceMs = Math.max(
      0,
      options.persistDebounceMs ?? PERSISTENT_CACHE_DEFAULT_DEBOUNCE_MS,
    );
    this.normalizeKey = options.normalizeKey ?? defaultNormalizeCacheKey;
    this.validateValue = options.validateValue;
  }

  public getRevision(): number {
    return this.revision;
  }

  public isHydrated(): boolean {
    return this.hydrationState === 'hydrated';
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    this.revision += 1;
    for (const listener of Array.from(this.listeners)) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private invalidateBytesCache(): void {
    this.cachedSerializedBytes = null;
  }

  private isEntryExpired(entry: PersistedJsonEntry<TValue>, nowMs: number): boolean {
    if (this.ttlMs === null) return false;
    return nowMs - entry.fetchedAt > this.ttlMs;
  }

  private pruneExpiredNonSwr(nowMs: number): boolean {
    if (this.ttlMs === null || this.staleWhileRevalidate) return false;
    let removed = false;
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (this.isEntryExpired(entry, nowMs)) {
        this.entries.delete(key);
        removed = true;
      }
    }
    if (removed) {
      this.invalidateBytesCache();
      this.schedulePersist();
    }
    return removed;
  }

  private touchEntry(key: string, entry: PersistedJsonEntry<TValue>, nowMs: number): void {
    entry.accessedAt = nowMs;
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private evictLruIfNeeded(): void {
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  public hydrate(): Promise<void> {
    if (this.hydrationState === 'hydrated') {
      return Promise.resolve();
    }
    if (this.hydrationPromise) {
      return this.hydrationPromise;
    }
    if (!this.storage) {
      this.hydrationState = 'hydrated';
      return Promise.resolve();
    }

    const startClearEpoch = this.clearEpoch;
    this.hydrationState = 'hydrating';
    const task = (async () => {
      let changed = false;
      try {
        const raw = await this.storage!.read();
        if (this.clearEpoch !== startClearEpoch) {
          return;
        }
        if (raw !== null && raw.trim() !== '') {
          const nowMs = this.now();
          const {entries, corrupted} = deserializePersistentCachePayload<TValue>(raw, {
            maxEntries: this.maxEntries,
            nowMs,
            ttlMs: this.ttlMs,
            staleWhileRevalidate: this.staleWhileRevalidate,
            normalizeKey: this.normalizeKey,
            validateValue: this.validateValue,
          });

          const hadEntriesBeforeHydrate = this.entries.size > 0;
          let latestFetchedAt = this.updatedAt ?? 0;
          for (const [key, loaded] of entries) {
            const existing = this.entries.get(key);
            if (!existing || loaded.fetchedAt > existing.fetchedAt) {
              this.entries.delete(key);
              this.entries.set(key, loaded);
              changed = true;
            }
            if (loaded.fetchedAt > latestFetchedAt) {
              latestFetchedAt = loaded.fetchedAt;
            }
          }

          this.evictLruIfNeeded();
          if (latestFetchedAt > 0) {
            this.updatedAt = latestFetchedAt;
          }

          if (corrupted) {
            this.invalidateBytesCache();
            this.schedulePersist();
          } else if (!hadEntriesBeforeHydrate && this.entries.size === entries.length) {
            this.cachedSerializedBytes =
              this.entries.size === 0 ? 0 : estimateUtf8ByteLength(raw);
          } else {
            this.invalidateBytesCache();
          }
        }
      } catch {
        // Storage read errors degrade gracefully to in-memory cache
      } finally {
        this.hydrationState = 'hydrated';
        this.hydrationPromise = null;
        if (changed) {
          this.emitChange();
        }
      }
    })();

    this.hydrationPromise = task;
    return task;
  }

  public getEntry(rawKey: string): PersistentCacheReadResult<TValue> | null {
    const key = this.normalizeKey(rawKey);
    if (!key) return null;

    const entry = this.entries.get(key);
    if (!entry) return null;

    const nowMs = this.now();
    const expired = this.isEntryExpired(entry, nowMs);
    if (expired && !this.staleWhileRevalidate) {
      this.entries.delete(key);
      this.invalidateBytesCache();
      this.schedulePersist();
      return null;
    }

    this.touchEntry(key, entry, nowMs);
    return {
      value: entry.value,
      fetchedAt: entry.fetchedAt,
      accessedAt: entry.accessedAt,
      isStale: expired,
    };
  }

  public get(rawKey: string): TValue | null {
    return this.getEntry(rawKey)?.value ?? null;
  }

  public has(rawKey: string): boolean {
    const key = this.normalizeKey(rawKey);
    if (!key) return false;
    const entry = this.entries.get(key);
    if (!entry) return false;
    if (!this.staleWhileRevalidate && this.isEntryExpired(entry, this.now())) {
      this.entries.delete(key);
      this.invalidateBytesCache();
      this.schedulePersist();
      return false;
    }
    return true;
  }

  public set(rawKey: string, value: TValue, fetchedAt?: number): boolean {
    const key = this.normalizeKey(rawKey);
    if (!key) return false;

    let cleanValue: TValue | null = value;
    if (this.validateValue) {
      try {
        cleanValue = this.validateValue(value);
      } catch {
        cleanValue = null;
      }
      if (cleanValue === null || cleanValue === undefined) {
        return false;
      }
    }

    const nowMs = this.now();
    const ts =
      typeof fetchedAt === 'number' && Number.isFinite(fetchedAt) && fetchedAt > 0
        ? fetchedAt
        : nowMs;

    this.entries.delete(key);
    this.entries.set(key, {
      value: cleanValue,
      fetchedAt: ts,
      accessedAt: nowMs,
    });
    this.evictLruIfNeeded();
    this.updatedAt = nowMs;
    this.invalidateBytesCache();
    this.schedulePersist();
    this.emitChange();
    return true;
  }

  public setMany(items: Iterable<[string, TValue]>, fetchedAt?: number): number {
    const nowMs = this.now();
    const ts =
      typeof fetchedAt === 'number' && Number.isFinite(fetchedAt) && fetchedAt > 0
        ? fetchedAt
        : nowMs;
    let written = 0;

    for (const [rawKey, value] of items) {
      const key = this.normalizeKey(rawKey);
      if (!key) continue;
      let cleanValue: TValue | null = value;
      if (this.validateValue) {
        try {
          cleanValue = this.validateValue(value);
        } catch {
          cleanValue = null;
        }
        if (cleanValue === null || cleanValue === undefined) continue;
      }

      this.entries.delete(key);
      this.entries.set(key, {
        value: cleanValue,
        fetchedAt: ts,
        accessedAt: nowMs,
      });
      written += 1;
    }

    if (written > 0) {
      this.evictLruIfNeeded();
      this.updatedAt = nowMs;
      this.invalidateBytesCache();
      this.schedulePersist();
      this.emitChange();
    }
    return written;
  }

  public delete(rawKey: string): boolean {
    const key = this.normalizeKey(rawKey);
    if (!key || !this.entries.has(key)) return false;
    this.entries.delete(key);
    this.updatedAt = this.now();
    this.invalidateBytesCache();
    this.schedulePersist();
    this.emitChange();
    return true;
  }

  /**
   * Deletes all entries matching `predicate` in one batch, emitting a single change event
   * and scheduling a single debounced disk write when at least one entry was removed.
   */
  public deleteWhere(predicate: (key: string) => boolean): number {
    let removed = 0;
    for (const key of Array.from(this.entries.keys())) {
      let matched = false;
      try {
        matched = predicate(key);
      } catch {
        matched = false;
      }
      if (!matched) continue;
      if (this.entries.delete(key)) {
        removed += 1;
      }
    }
    if (removed > 0) {
      this.updatedAt = this.now();
      this.invalidateBytesCache();
      this.schedulePersist();
      this.emitChange();
    }
    return removed;
  }

  public entriesSnapshot(): Array<[string, PersistentCacheReadResult<TValue>]> {
    const nowMs = this.now();
    this.pruneExpiredNonSwr(nowMs);
    const out: Array<[string, PersistentCacheReadResult<TValue>]> = [];
    for (const [key, entry] of this.entries.entries()) {
      out.push([
        key,
        {
          value: entry.value,
          fetchedAt: entry.fetchedAt,
          accessedAt: entry.accessedAt,
          isStale: this.isEntryExpired(entry, nowMs),
        },
      ]);
    }
    return out;
  }

  public getEntryCount(): number {
    this.pruneExpiredNonSwr(this.now());
    return this.entries.size;
  }

  public getStats(): PersistentCacheStats {
    this.pruneExpiredNonSwr(this.now());
    if (this.entries.size === 0) {
      this.cachedSerializedBytes = 0;
      return {
        entryCount: 0,
        bytes: 0,
        updatedAt: this.updatedAt,
      };
    }

    if (this.cachedSerializedBytes === null) {
      const serialized = serializePersistentCacheEntries(this.entries, this.maxEntries);
      this.cachedSerializedBytes = estimateUtf8ByteLength(serialized);
    }

    return {
      entryCount: this.entries.size,
      bytes: this.cachedSerializedBytes,
      updatedAt: this.updatedAt,
    };
  }

  private schedulePersist(): void {
    if (!this.storage) return;
    this.persistDirty = true;

    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }

    if (this.persistDebounceMs === 0) {
      void this.flushPersistence();
      return;
    }

    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.flushPersistence();
    }, this.persistDebounceMs);
  }

  /**
   * Serializes the whole table; if serialization throws (e.g. `RangeError: String length exceeds limit`
   * on Hermes), evicts the oldest-accessed half of the entries (at least one) and retries until it succeeds
   * or the table is empty. Returns `null` when persistence must be abandoned for this round.
   */
  private serializeForPersistenceSafely(): string | null {
    for (;;) {
      try {
        return serializePersistentCacheEntries(this.entries, this.maxEntries);
      } catch {
        if (this.entries.size === 0) return null;
        const byAge = Array.from(this.entries.entries()).sort(
          (a, b) => a[1].accessedAt - b[1].accessedAt,
        );
        const dropCount = Math.max(1, Math.floor(byAge.length / 2));
        for (let i = 0; i < dropCount; i += 1) {
          this.entries.delete(byAge[i][0]);
        }
        this.invalidateBytesCache();
        this.emitChange();
      }
    }
  }

  public async flushPersistence(): Promise<void> {
    if (!this.storage) return;
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (!this.persistDirty && !this.persistInFlight) return;

    if (this.persistInFlight) {
      await this.persistInFlight;
      if (!this.persistDirty) return;
    }

    const writeLoop = async () => {
      while (this.persistDirty) {
        this.persistDirty = false;
        if (this.entries.size === 0 && this.storage?.remove) {
          this.cachedSerializedBytes = 0;
          try {
            await this.storage.remove();
          } catch {
            // Non-fatal remove error
          }
          continue;
        }
        const serialized = this.serializeForPersistenceSafely();
        if (serialized === null) {
          // Even a trimmed cache could not be serialized: skip this write but keep surviving memory entries.
          this.cachedSerializedBytes = null;
          continue;
        }
        this.cachedSerializedBytes =
          this.entries.size === 0 ? 0 : estimateUtf8ByteLength(serialized);
        try {
          await this.storage!.write(serialized);
        } catch {
          // Non-fatal persistence failure; keep in-memory cache intact
        }
      }
    };

    const run = writeLoop().finally(() => {
      if (this.persistInFlight === run) {
        this.persistInFlight = null;
      }
    });
    this.persistInFlight = run;
    await run;
  }

  public async clear(): Promise<void> {
    const clearEpochAtStart = ++this.clearEpoch;

    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.persistDirty = false;
    this.entries.clear();
    this.cachedSerializedBytes = 0;
    this.updatedAt = null;

    if (this.persistInFlight) {
      try {
        await this.persistInFlight;
      } catch {
        // Ignore in-flight write failure before clearing
      }
    }

    // Only clear backing storage if no newer writes happened while awaiting in-flight flush
    if (this.storage && this.clearEpoch === clearEpochAtStart && this.entries.size === 0) {
      try {
        if (this.storage.remove) {
          await this.storage.remove();
        } else {
          await this.storage.write(serializePersistentCacheEntries(new Map(), this.maxEntries));
        }
      } catch {
        // Non-fatal storage clear failure
      }
    }

    this.emitChange();
  }
}
