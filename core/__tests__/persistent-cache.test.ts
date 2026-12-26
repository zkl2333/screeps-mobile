import assert from 'node:assert/strict';
import test from 'node:test';

import {
  deserializePersistentCachePayload,
  estimateUtf8ByteLength,
  PERSISTENT_CACHE_SCHEMA_VERSION,
  PersistentJsonCache,
  type PersistentCacheStorage,
} from '../persistent-cache.ts';

function createMemoryStorage(initial: string | null = null): PersistentCacheStorage & {
  value: string | null;
  readCount: number;
  writeCount: number;
  removeCount: number;
} {
  return {
    value: initial,
    readCount: 0,
    writeCount: 0,
    removeCount: 0,
    async read() {
      this.readCount += 1;
      return this.value;
    },
    async write(serialized: string) {
      this.writeCount += 1;
      this.value = serialized;
    },
    async remove() {
      this.removeCount += 1;
      this.value = null;
    },
  };
}

test('PersistentJsonCache enforces LRU eviction and updates recency on read', async () => {
  let now = 1_000;
  const cache = new PersistentJsonCache<string>({
    now: () => now,
    maxEntries: 2,
    ttlMs: null,
  });

  cache.set('k1', 'v1');
  now += 10;
  cache.set('k2', 'v2');
  now += 10;

  // Touch k1 so k2 becomes the least-recently-used entry
  assert.equal(cache.get('k1'), 'v1');
  now += 10;

  cache.set('k3', 'v3');
  assert.equal(cache.get('k1'), 'v1');
  assert.equal(cache.get('k2'), null);
  assert.equal(cache.get('k3'), 'v3');
  assert.equal(cache.getStats().entryCount, 2);
});

test('PersistentJsonCache supports permanent entries (ttlMs: null) vs hard TTL expiration', () => {
  let now = 10_000;
  const permanent = new PersistentJsonCache<string>({
    now: () => now,
    ttlMs: null,
  });
  const expiring = new PersistentJsonCache<string>({
    now: () => now,
    ttlMs: 5_000,
    staleWhileRevalidate: false,
  });

  permanent.set('room', '0123');
  expiring.set('user', 'Alice');

  now += 4_999;
  assert.equal(expiring.get('user'), 'Alice');

  now += 2; // 5_001ms elapsed > 5_000ms TTL
  assert.equal(permanent.get('room'), '0123');
  assert.equal(expiring.get('user'), null);
  assert.equal(expiring.has('user'), false);
  assert.equal(expiring.getStats().entryCount, 0);
});

test('PersistentJsonCache supports stale-while-revalidate reads with isStale flag', () => {
  let now = 1_000;
  const cache = new PersistentJsonCache<{rank: number}>({
    now: () => now,
    ttlMs: 3_000,
    staleWhileRevalidate: true,
  });

  cache.set('alice', {rank: 12});

  const fresh = cache.getEntry('alice');
  assert.ok(fresh);
  assert.equal(fresh.value.rank, 12);
  assert.equal(fresh.isStale, false);

  now += 5_000;
  const stale = cache.getEntry('alice');
  assert.ok(stale);
  assert.equal(stale.value.rank, 12);
  assert.equal(stale.isStale, true);

  // Overwriting with refreshed data clears staleness
  cache.set('alice', {rank: 8});
  const refreshed = cache.getEntry('alice');
  assert.ok(refreshed);
  assert.equal(refreshed.value.rank, 8);
  assert.equal(refreshed.isStale, false);
});

test('deserializePersistentCachePayload and hydrate self-heal corrupted JSON and partial invalid entries', async () => {
  assert.deepEqual(deserializePersistentCachePayload('{not valid json'), {
    entries: [],
    corrupted: true,
  });
  assert.deepEqual(
    deserializePersistentCachePayload(
      JSON.stringify({version: PERSISTENT_CACHE_SCHEMA_VERSION + 1, entries: {}}),
    ),
    {entries: [], corrupted: true},
  );

  const mixedPayload = JSON.stringify({
    version: PERSISTENT_CACHE_SCHEMA_VERSION,
    entries: {
      'valid-room': {value: 'abcd', fetchedAt: 1_000, accessedAt: 1_200},
      'bad-value': {value: 42, fetchedAt: 1_000, accessedAt: 1_000},
      '   ': {value: 'xxxx', fetchedAt: 1_000, accessedAt: 1_000},
      'broken-entry': null,
    },
  });

  const storage = createMemoryStorage(mixedPayload);
  const cache = new PersistentJsonCache<string>({
    storage,
    now: () => 5_000,
    persistDebounceMs: 0,
    validateValue: raw => (typeof raw === 'string' && raw.length === 4 ? raw : null),
  });

  await cache.hydrate();
  await cache.flushPersistence();

  assert.equal(cache.get('valid-room'), 'abcd');
  assert.equal(cache.get('bad-value'), null);
  assert.equal(cache.getStats().entryCount, 1);
  // Self-healing rewrote cleaned payload back to storage
  assert.equal(storage.writeCount, 1);
  assert.ok(storage.value && !storage.value.includes('bad-value'));
});

test('PersistentJsonCache debounces batched writes into a single persistence call', async () => {
  const storage = createMemoryStorage();
  const cache = new PersistentJsonCache<number>({
    storage,
    persistDebounceMs: 30,
  });

  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);
  assert.equal(storage.writeCount, 0);

  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(storage.writeCount, 1);
  assert.ok(storage.value);

  const rehydrated = new PersistentJsonCache<number>({storage});
  await rehydrated.hydrate();
  assert.equal(rehydrated.get('a'), 1);
  assert.equal(rehydrated.get('b'), 2);
  assert.equal(rehydrated.get('c'), 3);
});

test('PersistentJsonCache clear cancels pending debounce, empties memory, removes storage, and notifies subscribers', async () => {
  const storage = createMemoryStorage();
  const cache = new PersistentJsonCache<string>({
    storage,
    persistDebounceMs: 50,
  });

  let notifications = 0;
  const unsub = cache.subscribe(() => {
    notifications += 1;
  });

  cache.set('k1', 'hello');
  const revBeforeClear = cache.getRevision();
  const notifBeforeClear = notifications;

  await cache.clear();
  await new Promise(resolve => setTimeout(resolve, 80));

  assert.equal(cache.get('k1'), null);
  assert.equal(cache.getStats().entryCount, 0);
  assert.equal(cache.getStats().bytes, 0);
  assert.equal(storage.writeCount, 0);
  assert.equal(storage.removeCount, 1);
  assert.equal(cache.getRevision(), revBeforeClear + 1);
  assert.equal(notifications, notifBeforeClear + 1);

  unsub();
});

test('PersistentJsonCache getStats reports accurate UTF-8 serialized byte size including CJK text', async () => {
  const storage = createMemoryStorage();
  const cache = new PersistentJsonCache<string>({
    storage,
    persistDebounceMs: 0,
  });

  assert.deepEqual(cache.getStats(), {entryCount: 0, bytes: 0, updatedAt: null});

  cache.set('zh', '母巢与控制器');
  await cache.flushPersistence();

  const stats = cache.getStats();
  assert.equal(stats.entryCount, 1);
  assert.ok(storage.value);
  assert.equal(stats.bytes, Buffer.byteLength(storage.value, 'utf8'));
  assert.equal(stats.bytes, estimateUtf8ByteLength(storage.value));
  assert.ok(stats.updatedAt !== null && stats.updatedAt > 0);
});

test('PersistentJsonCache cold hydrate preserves serialized byte cache and skips JSON.stringify on getStats', async () => {
  const payload = JSON.stringify({
    version: PERSISTENT_CACHE_SCHEMA_VERSION,
    entries: {
      'W1N1': {value: '母巢地形-0001', fetchedAt: 1_000, accessedAt: 1_000},
      'W2N2': {value: '沼泽地形-0002', fetchedAt: 2_000, accessedAt: 2_000},
    },
  });
  const storage = createMemoryStorage(payload);
  const cache = new PersistentJsonCache<string>({
    storage,
    now: () => 5_000,
    persistDebounceMs: 0,
  });

  await cache.hydrate();

  const origStringify = JSON.stringify;
  let stringifyCalls = 0;
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
    stringifyCalls += 1;
    return origStringify(...args);
  }) as typeof JSON.stringify;
  try {
    assert.equal(cache.getEntryCount(), 2);
    const stats = cache.getStats();
    assert.equal(stats.entryCount, 2);
    assert.equal(stats.bytes, Buffer.byteLength(payload, 'utf8'));
    assert.equal(stringifyCalls, 0);
  } finally {
    JSON.stringify = origStringify;
  }
});

test('PersistentJsonCache invalidates cached byte count when hydrate merges with existing entries or truncates via LRU, and syncs on flushPersistence', async () => {
  // Merge with pre-existing in-memory entry
  const diskPayload = JSON.stringify({
    version: PERSISTENT_CACHE_SCHEMA_VERSION,
    entries: {
      'k1': {value: 'from-disk', fetchedAt: 1_000, accessedAt: 1_000},
      'k2': {value: 'extra-disk', fetchedAt: 1_500, accessedAt: 1_500},
    },
  });
  const mergeStorage = createMemoryStorage(diskPayload);
  const mergedCache = new PersistentJsonCache<string>({
    storage: mergeStorage,
    now: () => 2_000,
    persistDebounceMs: 1_000,
  });
  mergedCache.set('k1', 'newer-mem', 1_800);
  await mergedCache.hydrate();

  const mergedStats = mergedCache.getStats();
  assert.equal(mergedStats.entryCount, 2);
  await mergedCache.flushPersistence();
  assert.ok(mergeStorage.value);
  assert.equal(mergedStats.bytes, Buffer.byteLength(mergeStorage.value, 'utf8'));

  // flushPersistence updates cachedSerializedBytes so subsequent getStats avoids JSON.stringify
  mergedCache.set('k3', '中文内容', 2_100);
  await mergedCache.flushPersistence();
  const flushedPayload = mergeStorage.value!;

  const origStringify = JSON.stringify;
  let stringifyCalls = 0;
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
    stringifyCalls += 1;
    return origStringify(...args);
  }) as typeof JSON.stringify;
  try {
    const afterFlush = mergedCache.getStats();
    assert.equal(afterFlush.entryCount, 3);
    assert.equal(afterFlush.bytes, Buffer.byteLength(flushedPayload, 'utf8'));
    assert.equal(stringifyCalls, 0);
  } finally {
    JSON.stringify = origStringify;
  }

  // LRU truncation during hydrate invalidates raw byte cache and recomputes accurately
  const truncatedStorage = createMemoryStorage(diskPayload);
  const truncatedCache = new PersistentJsonCache<string>({
    storage: truncatedStorage,
    now: () => 2_000,
    maxEntries: 1,
    persistDebounceMs: 0,
  });
  await truncatedCache.hydrate();
  await truncatedCache.flushPersistence();
  assert.equal(truncatedCache.getEntryCount(), 1);
  assert.ok(truncatedStorage.value);
  assert.equal(truncatedCache.getStats().bytes, Buffer.byteLength(truncatedStorage.value, 'utf8'));

  // getEntryCount prunes expired non-SWR entries without serializing
  let nowMs = 1_000;
  const expiring = new PersistentJsonCache<string>({
    now: () => nowMs,
    ttlMs: 500,
    staleWhileRevalidate: false,
  });
  expiring.set('a', '1');
  nowMs += 600;
  assert.equal(expiring.getEntryCount(), 0);
});

test('PersistentJsonCache.flushPersistence evicts oldest entries when serialization throws instead of rejecting', async () => {
  let now = 1_000;
  const storage = createMemoryStorage();
  const cache = new PersistentJsonCache<unknown>({
    storage,
    now: () => now,
    ttlMs: null,
    persistDebounceMs: 60_000,
  });
  const poison = {
    toJSON() {
      throw new RangeError('String length exceeds limit');
    },
  };

  cache.set('poison', poison);
  now += 10;
  cache.set('old', 'v-old');
  now += 10;
  cache.set('mid', 'v-mid');
  now += 10;
  cache.set('new', 'v-new');

  await assert.doesNotReject(() => cache.flushPersistence());

  assert.equal(cache.get('poison'), null);
  assert.equal(cache.get('mid'), 'v-mid');
  assert.equal(cache.get('new'), 'v-new');
  assert.ok(storage.value);
  const persisted = JSON.parse(storage.value as string);
  assert.deepEqual(Object.keys(persisted.entries).sort(), ['mid', 'new']);
});

test('PersistentJsonCache.flushPersistence abandons the write but keeps memory data when nothing can be serialized', async () => {
  const storage = createMemoryStorage();
  const cache = new PersistentJsonCache<unknown>({
    storage,
    ttlMs: null,
    persistDebounceMs: 0,
  });
  const originalStringify = JSON.stringify;
  JSON.stringify = () => {
    throw new RangeError('String length exceeds limit');
  };
  try {
    cache.set('a', 'x');
    await assert.doesNotReject(() => cache.flushPersistence());
  } finally {
    JSON.stringify = originalStringify;
  }
  assert.equal(storage.writeCount, 0);
});
