import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildPlayerProfileCacheKey,
  normalizePlayerProfileCacheKey,
  normalizePlayerProfileCacheSeason,
} from '../cache-keys.ts';
import {
  PERSISTENT_CACHE_SCHEMA_VERSION,
  PersistentJsonCache,
  type PersistentCacheStorage,
} from '../persistent-cache.ts';

function createMemoryStorage(initial: string | null = null): PersistentCacheStorage & {
  value: string | null;
  writeCount: number;
} {
  return {
    value: initial,
    writeCount: 0,
    async read() {
      return this.value;
    },
    async write(serialized: string) {
      this.writeCount += 1;
      this.value = serialized;
    },
    async remove() {
      this.value = null;
    },
  };
}

test('buildPlayerProfileCacheKey isolates seasons and normalizes empty/undefined/latest consistently', () => {
  const keyUndef = buildPlayerProfileCacheKey('https://screeps.com/', ' Alice ', undefined);
  const keyNull = buildPlayerProfileCacheKey('https://screeps.com', 'alice', null);
  const keyEmpty = buildPlayerProfileCacheKey('https://screeps.com', 'ALICE', '   ');
  const keyLatest = buildPlayerProfileCacheKey('https://screeps.com', 'Alice', 'latest');
  const keyLatestUpper = buildPlayerProfileCacheKey('https://screeps.com', 'Alice', ' LATEST ');

  assert.equal(keyUndef, 'https://screeps.com|latest|alice');
  assert.equal(keyNull, keyUndef);
  assert.equal(keyEmpty, keyUndef);
  assert.equal(keyLatest, keyUndef);
  assert.equal(keyLatestUpper, keyUndef);

  const keyFeb = buildPlayerProfileCacheKey('https://screeps.com', 'Alice', '2026-02');
  const keyMar = buildPlayerProfileCacheKey('https://screeps.com', 'Alice', ' 2026-03 ');
  const keyPtr = buildPlayerProfileCacheKey('https://screeps.com/ptr/', 'Alice', '2026-03');

  assert.equal(keyFeb, 'https://screeps.com|2026-02|alice');
  assert.equal(keyMar, 'https://screeps.com|2026-03|alice');
  assert.equal(keyPtr, 'https://screeps.com/ptr|2026-03|alice');
  assert.notEqual(keyFeb, keyMar);
  assert.notEqual(keyMar, keyUndef);
  assert.notEqual(keyMar, keyPtr);

  assert.equal(buildPlayerProfileCacheKey('', 'Alice', '2026-03'), null);
  assert.equal(buildPlayerProfileCacheKey('https://screeps.com', '   ', '2026-03'), null);
  assert.equal(normalizePlayerProfileCacheSeason(undefined), 'latest');
  assert.equal(normalizePlayerProfileCacheSeason('2026-04'), '2026-04');
});

test('PersistentJsonCache with season-scoped player profile keys isolates season snapshots and hits latest aliases', () => {
  const cache = new PersistentJsonCache<{season: string | null; worldRank: number}>({
    ttlMs: 3 * 60 * 1000,
    staleWhileRevalidate: true,
    normalizeKey: normalizePlayerProfileCacheKey,
  });

  const febKey = buildPlayerProfileCacheKey('https://screeps.com', 'Alice', '2026-02')!;
  const marKey = buildPlayerProfileCacheKey('https://screeps.com', 'Alice', '2026-03')!;
  const latestWriteKey = buildPlayerProfileCacheKey('https://screeps.com', 'Alice', undefined)!;

  cache.set(febKey, {season: '2026-02', worldRank: 42});
  cache.set(marKey, {season: '2026-03', worldRank: 15});
  cache.set(latestWriteKey, {season: '2026-03', worldRank: 11});

  assert.deepEqual(
    cache.get(buildPlayerProfileCacheKey('https://screeps.com', 'alice', '2026-02')!),
    {season: '2026-02', worldRank: 42},
  );
  assert.deepEqual(
    cache.get(buildPlayerProfileCacheKey('https://screeps.com', 'ALICE', '2026-03')!),
    {season: '2026-03', worldRank: 15},
  );
  assert.deepEqual(
    cache.get(buildPlayerProfileCacheKey('https://screeps.com', 'Alice', 'latest')!),
    {season: '2026-03', worldRank: 11},
  );
  assert.deepEqual(
    cache.get(buildPlayerProfileCacheKey('https://screeps.com', 'Alice', '')!),
    {season: '2026-03', worldRank: 11},
  );
  assert.equal(
    cache.get(buildPlayerProfileCacheKey('https://screeps.com', 'Alice', '2026-01')!),
    null,
  );
});

test('normalizePlayerProfileCacheKey self-heals legacy 2-segment keys on hydration', async () => {
  const payload = JSON.stringify({
    version: PERSISTENT_CACHE_SCHEMA_VERSION,
    entries: {
      'https://screeps.com|alice': {
        value: {season: '2026-01', worldRank: 99},
        fetchedAt: 1_000,
        accessedAt: 1_000,
      },
      'https://screeps.com|2026-03|alice': {
        value: {season: '2026-03', worldRank: 15},
        fetchedAt: 2_000,
        accessedAt: 2_000,
      },
    },
  });

  const storage = createMemoryStorage(payload);
  const cache = new PersistentJsonCache<{season: string; worldRank: number}>({
    storage,
    now: () => 3_000,
    ttlMs: 3 * 60 * 1000,
    staleWhileRevalidate: true,
    persistDebounceMs: 0,
    normalizeKey: normalizePlayerProfileCacheKey,
  });

  await cache.hydrate();
  await cache.flushPersistence();

  assert.equal(cache.getStats().entryCount, 1);
  assert.deepEqual(cache.get('https://screeps.com|2026-03|alice'), {
    season: '2026-03',
    worldRank: 15,
  });
  assert.equal(cache.get('https://screeps.com|latest|alice'), null);
  assert.equal(storage.writeCount, 1);
  assert.ok(storage.value && !storage.value.includes('"https://screeps.com|alice"'));
});
