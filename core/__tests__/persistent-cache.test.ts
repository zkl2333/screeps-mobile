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
