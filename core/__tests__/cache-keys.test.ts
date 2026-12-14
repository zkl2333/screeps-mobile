import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildOverviewStatsCacheKey,
  buildPlayerProfileCacheKey,
  matchesProfileScopedCacheKey,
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

test('buildOverviewStatsCacheKey normalizes server URL, defaults profileId, isolates 4 dimensions, and rejects invalid inputs', () => {
  const keyDefaultUndef = buildOverviewStatsCacheKey(
    ' https://screeps.com/// ',
    undefined,
    ' energyHarvested ',
    8,
  );
  const keyDefaultEmpty = buildOverviewStatsCacheKey(
    'https://screeps.com',
    '   ',
    'energyHarvested',
    8,
  );
  const keyDefaultNull = buildOverviewStatsCacheKey(
    'https://screeps.com/',
    null,
    'energyHarvested',
    8,
  );

  assert.equal(keyDefaultUndef, 'https://screeps.com|default|energyHarvested|8');
  assert.equal(keyDefaultEmpty, keyDefaultUndef);
  assert.equal(keyDefaultNull, keyDefaultUndef);

  // 4-dimensional isolation: server, profile, statName, interval
  const kBase = buildOverviewStatsCacheKey('https://screeps.com', 'acc_1', 'energyHarvested', 8);
  const kDiffServer = buildOverviewStatsCacheKey('https://screeps.com/ptr/', 'acc_1', 'energyHarvested', 8);
  const kDiffProfile = buildOverviewStatsCacheKey('https://screeps.com', 'acc_2', 'energyHarvested', 8);
  const kDiffStat = buildOverviewStatsCacheKey('https://screeps.com', 'acc_1', 'energyControl', 8);
  const kDiffInterval24h = buildOverviewStatsCacheKey('https://screeps.com', 'acc_1', 'energyHarvested', 180);
  const kDiffInterval7d = buildOverviewStatsCacheKey('https://screeps.com', 'acc_1', 'energyHarvested', 1440);

  assert.equal(kBase, 'https://screeps.com|acc_1|energyHarvested|8');
  assert.equal(kDiffServer, 'https://screeps.com/ptr|acc_1|energyHarvested|8');
  assert.equal(kDiffInterval24h, 'https://screeps.com|acc_1|energyHarvested|180');
  assert.equal(kDiffInterval7d, 'https://screeps.com|acc_1|energyHarvested|1440');

  const uniqueKeys = new Set([
    kBase,
    kDiffServer,
    kDiffProfile,
    kDiffStat,
    kDiffInterval24h,
    kDiffInterval7d,
  ]);
  assert.equal(uniqueKeys.size, 6);

  // Invalid inputs return null
  assert.equal(buildOverviewStatsCacheKey('', 'acc_1', 'energyHarvested', 8), null);
  assert.equal(buildOverviewStatsCacheKey('   ', 'acc_1', 'energyHarvested', 8), null);
  assert.equal(buildOverviewStatsCacheKey('https://screeps.com', 'acc_1', '', 8), null);
  assert.equal(buildOverviewStatsCacheKey('https://screeps.com', 'acc_1', '   ', 8), null);
  assert.equal(buildOverviewStatsCacheKey('https://screeps.com', 'acc_1', 'energyHarvested', 0), null);
  assert.equal(buildOverviewStatsCacheKey('https://screeps.com', 'acc_1', 'energyHarvested', 60), null);
  assert.equal(buildOverviewStatsCacheKey('https://screeps.com', 'acc_1', 'energyHarvested', -8), null);
  assert.equal(buildOverviewStatsCacheKey('https://screeps.com', 'acc_1', 'energyHarvested', Number.NaN), null);
  assert.equal(buildOverviewStatsCacheKey('https://screeps.com', 'acc_1', 'energyHarvested', undefined), null);
});

test('matchesProfileScopedCacheKey matches exact 2nd segment without prefix collisions', () => {
  // Exact matches across 2-segment overview snapshot keys and 4-segment stats keys
  assert.equal(matchesProfileScopedCacheKey('https://screeps.com|acc_1', 'acc_1'), true);
  assert.equal(matchesProfileScopedCacheKey('https://screeps.com|acc_1', ' acc_1 '), true);
  assert.equal(
    matchesProfileScopedCacheKey('https://screeps.com|acc_1|energyHarvested|8', 'acc_1'),
    true,
  );
  assert.equal(
    matchesProfileScopedCacheKey('https://screeps.com/ptr|acc_1|creepsProduced|1440', 'acc_1'),
    true,
  );

  // No prefix collision between acc_1 and acc_10 / acc_1_alt
  assert.equal(matchesProfileScopedCacheKey('https://screeps.com|acc_10', 'acc_1'), false);
  assert.equal(
    matchesProfileScopedCacheKey('https://screeps.com|acc_10|energyHarvested|8', 'acc_1'),
    false,
  );
  assert.equal(
    matchesProfileScopedCacheKey('https://screeps.com|acc_1_alt|energyHarvested|8', 'acc_1'),
    false,
  );

  // Segment position matters (must not match 1st or 3rd segment)
  assert.equal(
    matchesProfileScopedCacheKey('https://acc_1.example.com|acc_2|acc_1|8', 'acc_1'),
    false,
  );

  // Malformed keys or empty profileId return false
  assert.equal(matchesProfileScopedCacheKey('acc_1', 'acc_1'), false);
  assert.equal(matchesProfileScopedCacheKey('|acc_1', 'acc_1'), false);
  assert.equal(matchesProfileScopedCacheKey('https://screeps.com|acc_1', ''), false);
  assert.equal(matchesProfileScopedCacheKey('https://screeps.com|acc_1', '   '), false);
});
