import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildMapTileCacheKey,
  detectMapTileMime,
  encodeMapTileBytesToDataUri,
  isValidMapTileDataUri,
  MAP_TILE_MAX_BYTE_LENGTH,
  MapTileCacheStore,
  matchesMapTileServer,
  normalizeMapTileScope,
  parseMapTileCacheKey,
} from '../map-tile-cache.ts';
import type {PersistentCacheStorage} from '../persistent-cache.ts';

function makePngBytes(extraByte = 0x01): Uint8Array {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, extraByte,
  ]);
}

function makeWebpBytes(): Uint8Array {
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x0c, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x00, 0x00,
  ]);
}

function createMemoryStorage(initial: string | null = null): PersistentCacheStorage & {
  value: string | null;
  writes: number;
} {
  return {
    value: initial,
    writes: 0,
    async read() {
      return this.value;
    },
    async write(payload: string) {
      this.value = payload;
      this.writes += 1;
    },
    async remove() {
      this.value = null;
    },
  };
}

test('map-tile-cache key builder normalizes rooms/servers and avoids server prefix collisions', () => {
  const keySeason12 = buildMapTileCacheKey(
    'https://screeps.com/season/',
    'season12:https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/',
    'shardSeason',
    ' w12n34 ',
  );
  const keySeason13 = buildMapTileCacheKey(
    'https://screeps.com/season',
    'season13:https://s3.amazonaws.com/static.screeps.com/seasons/season13/map',
    'shardSeason',
    'W12N34',
  );
  const keyMain = buildMapTileCacheKey('https://screeps.com', 'official', 'shard0', 'W12N34');

  assert.equal(
    keySeason12,
    'https://screeps.com/season|season12:https://s3.amazonaws.com/static.screeps.com/seasons/season12/map|shardSeason|W12N34',
  );
  assert.notEqual(keySeason12, keySeason13);
  assert.ok(keySeason12 && keyMain);

  assert.deepEqual(parseMapTileCacheKey(keySeason12), {
    serverUrl: 'https://screeps.com/season',
    scope: 'season12:https://s3.amazonaws.com/static.screeps.com/seasons/season12/map',
    shard: 'shardSeason',
    roomName: 'W12N34',
  });

  // Prefix-similar server URLs must not cross-match
  assert.equal(matchesMapTileServer(keySeason12, 'https://screeps.com/season'), true);
  assert.equal(matchesMapTileServer(keySeason12, 'https://screeps.com'), false);
  assert.equal(matchesMapTileServer(keyMain, 'https://screeps.com'), true);
  assert.equal(matchesMapTileServer(keyMain, 'https://screeps.com/season'), false);

  assert.equal(normalizeMapTileScope(''), 'official');
  assert.equal(normalizeMapTileScope('a|b/'), 'a_b');
  assert.equal(buildMapTileCacheKey('', 'official', 'shard0', 'W1N1'), null);
  assert.equal(buildMapTileCacheKey('https://screeps.com', 'official', '', 'W1N1'), null);
  assert.equal(buildMapTileCacheKey('https://screeps.com', 'official', 'shard0', ''), null);
});

test('encodeMapTileBytesToDataUri detects PNG/WebP signatures and rejects invalid payloads', () => {
  const pngUri = encodeMapTileBytesToDataUri(makePngBytes(7));
  assert.ok(pngUri?.startsWith('data:image/png;base64,'));
  assert.equal(isValidMapTileDataUri(pngUri), true);

  const webpUri = encodeMapTileBytesToDataUri(makeWebpBytes());
  assert.ok(webpUri?.startsWith('data:image/webp;base64,'));
  assert.equal(isValidMapTileDataUri(webpUri), true);

  assert.equal(detectMapTileMime(new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e])), null);
  assert.equal(
    encodeMapTileBytesToDataUri(
      new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e]),
      'text/html',
    ),
    null,
  );
  assert.equal(encodeMapTileBytesToDataUri(new Uint8Array(0), 'image/png'), null);
  assert.equal(
    encodeMapTileBytesToDataUri(new Uint8Array(MAP_TILE_MAX_BYTE_LENGTH + 1), 'image/png'),
    null,
  );
  assert.equal(isValidMapTileDataUri('data:image/svg+xml;base64,AAAA'), false);
  assert.equal(isValidMapTileDataUri('https://example.com/W1N1.png'), false);
});

test('MapTileCacheStore persists across hydration, drops invalid values, and respects concurrency & priority', async () => {
  const storage = createMemoryStorage();
  const samplePngA = encodeMapTileBytesToDataUri(makePngBytes(0x11))!;
  const samplePngB = encodeMapTileBytesToDataUri(makePngBytes(0x22))!;
  const startedOrder: string[] = [];
  const resolvers = new Map<string, (val: string | null) => void>();

  const store1 = new MapTileCacheStore({
    storage,
    maxConcurrency: 2,
    persistDebounceMs: 0,
    fetcher: url =>
      new Promise(resolve => {
        startedOrder.push(url);
        resolvers.set(url, resolve);
      }),
  });
  await store1.hydrate();

  let cancelledNeeded = true;
  store1.prefetchTiles({
    serverUrl: 'https://screeps.com',
    scope: 'official',
    shard: 'shard0',
    items: [
      {roomName: 'E1N1', tileUrl: 'url:E1N1', priority: 25},
      {roomName: 'E0N0', tileUrl: 'url:E0N0', priority: 1},
      {roomName: 'E2N2', tileUrl: 'url:E2N2', priority: 5},
      {roomName: 'E3N3', tileUrl: 'url:E3N3', priority: 2},
    ],
    isRoomStillNeeded: roomName => (roomName === 'E2N2' ? cancelledNeeded : true),
  });

  // First 2 slots take highest-priority items (E0N0 p=1, E3N3 p=2)
  assert.deepEqual(startedOrder, ['url:E0N0', 'url:E3N3']);

  // Cancel E2N2 before slot frees up
  cancelledNeeded = false;
  resolvers.get('url:E0N0')?.(samplePngA);
  resolvers.get('url:E3N3')?.(samplePngB);
  await new Promise(resolve => setTimeout(resolve, 10));

  // E2N2 must have been skipped, E1N1 started next
  assert.deepEqual(startedOrder, ['url:E0N0', 'url:E3N3', 'url:E1N1']);
  resolvers.get('url:E1N1')?.(samplePngA);
  await new Promise(resolve => setTimeout(resolve, 10));
  await store1.flushPersistence();

  assert.equal(store1.getCachedDataUri('https://screeps.com', 'official', 'shard0', 'E0N0'), samplePngA);
  assert.equal(store1.getCachedDataUri('https://screeps.com', 'official', 'shard0', 'E3N3'), samplePngB);

  // Re-hydrate in a fresh store instance (long-term cache without TTL expiry)
  const store2 = new MapTileCacheStore({storage});
  await store2.hydrate();
  assert.equal(store2.getCachedDataUri('https://screeps.com', 'official', 'shard0', 'E0N0'), samplePngA);
  assert.equal(store2.getCachedDataUri('https://screeps.com', 'official', 'shard0', 'E3N3'), samplePngB);
  assert.equal(store2.getStats().entryCount, 3);
});

test('MapTileCacheStore backs off failures progressively without permanent blacklisting and supports force retry', async () => {
  let fakeNow = 10_000;
  let nextResult: string | null = null;
  let fetchCount = 0;
  const samplePng = encodeMapTileBytesToDataUri(makePngBytes(0x42))!;

  const store = new MapTileCacheStore({
    now: () => fakeNow,
    retryDelaysMs: [1500, 4000, 20000],
    fetcher: async () => {
      fetchCount += 1;
      return nextResult;
    },
  });

  // Failure #1 -> 1500ms cooldown
  assert.equal(
    await store.ensureTile({
      serverUrl: 'https://screeps.com/season',
      scope: 'season12',
      shard: 'shardSeason',
      roomName: 'W5N5',
      tileUrl: 'https://tiles.example/W5N5.png',
    }),
    null,
  );
  assert.equal(fetchCount, 1);
  assert.deepEqual(
    store.getSnapshot('https://screeps.com/season', 'season12', 'shardSeason', 'W5N5'),
    {
      key: 'https://screeps.com/season|season12|shardSeason|W5N5',
      status: 'failed',
      dataUri: null,
      failureCount: 1,
      nextRetryAt: 11_500,
    },
  );

  // Within cooldown -> skipped unless force=true
  fakeNow += 1000;
  assert.equal(
    await store.ensureTile({
      serverUrl: 'https://screeps.com/season',
      scope: 'season12',
      shard: 'shardSeason',
      roomName: 'W5N5',
      tileUrl: 'https://tiles.example/W5N5.png',
    }),
    null,
  );
  assert.equal(fetchCount, 1);

  // After 1500ms -> failure #2 enters 4000ms cooldown
  fakeNow += 500;
  await store.ensureTile({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    roomName: 'W5N5',
    tileUrl: 'https://tiles.example/W5N5.png',
  });
  assert.equal(fetchCount, 2);
  assert.equal(
    store.getSnapshot('https://screeps.com/season', 'season12', 'shardSeason', 'W5N5').failureCount,
    2,
  );
  assert.equal(
    store.getSnapshot('https://screeps.com/season', 'season12', 'shardSeason', 'W5N5').nextRetryAt,
    fakeNow + 4000,
  );

  // force=true bypasses cooldown and recovers immediately
  nextResult = samplePng;
  const recovered = await store.ensureTile({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    roomName: 'W5N5',
    tileUrl: 'https://tiles.example/W5N5.png',
    force: true,
  });
  assert.equal(recovered, samplePng);
  assert.equal(fetchCount, 3);
  assert.equal(
    store.getSnapshot('https://screeps.com/season', 'season12', 'shardSeason', 'W5N5').status,
    'ready',
  );
});

test('MapTileCacheStore pruneServerOtherScopes and deleteByServer isolate servers and season scopes precisely', async () => {
  const sampleA = encodeMapTileBytesToDataUri(makePngBytes(0x01))!;
  const sampleB = encodeMapTileBytesToDataUri(makePngBytes(0x02))!;
  const sampleC = encodeMapTileBytesToDataUri(makePngBytes(0x03))!;

  const store = new MapTileCacheStore();
  store.seedDataUri('https://screeps.com/season', 'season12', 'shardSeason', 'W1N1', sampleA);
  store.seedDataUri('https://screeps.com/season', 'season13', 'shardSeason', 'W1N1', sampleB);
  store.seedDataUri('https://screeps.com', 'official', 'shard0', 'W1N1', sampleC);

  const pruned = store.pruneServerOtherScopes('https://screeps.com/season', 'season13');
  assert.equal(pruned, 1);
  assert.equal(
    store.getCachedDataUri('https://screeps.com/season', 'season12', 'shardSeason', 'W1N1'),
    null,
  );
  assert.equal(
    store.getCachedDataUri('https://screeps.com/season', 'season13', 'shardSeason', 'W1N1'),
    sampleB,
  );
  assert.equal(store.getCachedDataUri('https://screeps.com', 'official', 'shard0', 'W1N1'), sampleC);

  const deletedMain = store.deleteByServer('https://screeps.com');
  assert.equal(deletedMain, 1);
  assert.equal(store.getCachedDataUri('https://screeps.com', 'official', 'shard0', 'W1N1'), null);
  assert.equal(
    store.getCachedDataUri('https://screeps.com/season', 'season13', 'shardSeason', 'W1N1'),
    sampleB,
  );

  await store.clear();
  assert.equal(store.getStats().entryCount, 0);
});

test('MapTileCacheStore cold-start hydrate before pruneServerOtherScopes prevents stale disk entries from resurrecting', async () => {
  const storage = createMemoryStorage();
  const sampleOld = encodeMapTileBytesToDataUri(makePngBytes(0x51))!;
  const sampleOtherServer = encodeMapTileBytesToDataUri(makePngBytes(0x52))!;

  const prevSession = new MapTileCacheStore({storage, persistDebounceMs: 0});
  await prevSession.hydrate();
  prevSession.seedDataUri('https://screeps.com/season', 'season12', 'shardSeason', 'E4S4', sampleOld);
  prevSession.seedDataUri('https://screeps.com', 'official', 'shard0', 'E4S4', sampleOtherServer);
  await prevSession.flushPersistence();

  const coldStartStore = new MapTileCacheStore({storage, persistDebounceMs: 0});
  await coldStartStore.hydrate();
  const removed = coldStartStore.pruneServerOtherScopes('https://screeps.com/season', 'season13');
  assert.equal(removed, 1);
  assert.equal(
    coldStartStore.getCachedDataUri('https://screeps.com/season', 'season12', 'shardSeason', 'E4S4'),
    null,
  );
  assert.equal(
    coldStartStore.getCachedDataUri('https://screeps.com', 'official', 'shard0', 'E4S4'),
    sampleOtherServer,
  );
});
