import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildMapTileCacheKey,
  buildMapTileFallbackNotifKey,
  buildMapTileRetryContextKey,
  buildMapTileSourceKey,
  createMapTileRetryLivenessGuard,
  detectMapTileMime,
  encodeMapTileBytesToDataUri,
  evaluateMapTileFailures,
  isValidMapTileDataUri,
  isViewportTileProgressEqual,
  MAP_TILE_MAX_BYTE_LENGTH,
  MapTileCacheStore,
  matchesMapTileServer,
  normalizeMapTileScope,
  parseMapTileCacheKey,
  parseMapTileSyncKey,
  reduceMapTileSourceHealth,
  resolveTileProgressVisibilityAction,
  serializeMapTileSyncKey,
  summarizeViewportTileProgress,
  type MapTileRetryContext,
} from '../map-tile-cache.ts';
import type {PersistentCacheStorage} from '../persistent-cache.ts';
import {resolveViewportTileLod} from '../seamless-world-sync.ts';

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

test('evaluateMapTileFailures triggers terrain fallback on first failure, deduplicates keys, and picks earliest retry', () => {
  const notified = new Set<string>();
  const first = evaluateMapTileFailures({
    shard: 'shardSeason',
    mapScope: 'season12',
    nowMs: 10_000,
    notifiedKeys: notified,
    minRetryDelayMs: 50,
    retryJitterBufferMs: 25,
    snapshots: [
      {roomName: 'w1n1', status: 'failed', failureCount: 1, nextRetryAt: 11_500},
      {roomName: 'W1N1', status: 'failed', failureCount: 1, nextRetryAt: 11_200},
      {roomName: 'W2N2', status: 'loading', failureCount: 1, nextRetryAt: 10_100},
      {roomName: 'W3N3', status: 'ready', failureCount: 0, nextRetryAt: 0},
      {roomName: 'W4N4', status: 'failed', failureCount: 1, nextRetryAt: 9_900},
    ],
  });

  assert.deepEqual(first.fallbackRoomsToNotify, [
    {
      roomName: 'W1N1',
      notifKey: buildMapTileFallbackNotifKey('shardSeason', 'season12', 'W1N1'),
    },
    {
      roomName: 'W4N4',
      notifKey: buildMapTileFallbackNotifKey('shardSeason', 'season12', 'W4N4'),
    },
  ]);
  assert.equal(first.earliestRetryAt, 9_900);
  assert.equal(first.retryDelayMs, 50);

  for (const item of first.fallbackRoomsToNotify) {
    notified.add(item.notifKey);
  }

  // Subsequent failures in the same shard/scope must not re-notify already notified rooms
  const second = evaluateMapTileFailures({
    shard: 'shardSeason',
    mapScope: 'season12',
    nowMs: 10_000,
    notifiedKeys: notified,
    minRetryDelayMs: 50,
    retryJitterBufferMs: 25,
    snapshots: [
      {roomName: 'W1N1', status: 'failed', failureCount: 2, nextRetryAt: 14_000},
      {roomName: 'W4N4', status: 'failed', failureCount: 3, nextRetryAt: 12_000},
      {roomName: 'W5N5', status: 'failed', failureCount: 1, nextRetryAt: 11_000},
    ],
  });

  assert.deepEqual(second.fallbackRoomsToNotify, [
    {
      roomName: 'W5N5',
      notifKey: buildMapTileFallbackNotifKey('shardSeason', 'season12', 'W5N5'),
    },
  ]);
  assert.equal(second.earliestRetryAt, 11_000);
  assert.equal(second.retryDelayMs, 1025);

  // Changing scope allows fallback notification again for the same room
  const newScope = evaluateMapTileFailures({
    shard: 'shardSeason',
    mapScope: 'season13',
    nowMs: 10_000,
    notifiedKeys: notified,
    snapshots: [{roomName: 'W1N1', status: 'failed', failureCount: 1, nextRetryAt: 0}],
  });
  assert.equal(newScope.fallbackRoomsToNotify.length, 1);
  assert.equal(newScope.earliestRetryAt, null);
  assert.equal(newScope.retryDelayMs, null);
});

test('retry liveness guard keeps queued retries alive across tileRevision bumps and cancels on viewport/context/unmount changes', async () => {
  let fakeNow = 1_000;
  let shouldFail = true;
  const samplePng = encodeMapTileBytesToDataUri(makePngBytes(0x77))!;
  const attemptedOnRetry: string[] = [];

  const store = new MapTileCacheStore({
    now: () => fakeNow,
    maxConcurrency: 2,
    retryDelaysMs: [100],
    fetcher: async url => {
      if (!shouldFail) {
        attemptedOnRetry.push(url);
        return samplePng;
      }
      return null;
    },
  });

  const rooms = ['W1N1', 'W2N2', 'W3N3', 'W4N4', 'W5N5'];
  const items = rooms.map((roomName, i) => ({
    roomName,
    tileUrl: `url:${roomName}`,
    priority: i,
  }));

  // Initial pass: all 5 fail
  store.prefetchTiles({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    items,
  });
  await new Promise(resolve => setTimeout(resolve, 25));

  // Advance past retry delay and simulate React's tileRevision effect cleanup firing synchronously on notifyChange()
  fakeNow += 200;
  shouldFail = false;

  const baseKey = buildMapTileRetryContextKey({
    serverUrl: 'https://screeps.com/season',
    mapScope: 'season12',
    shard: 'shardSeason',
    lod: 'world',
    tileBaseUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/',
  });
  let currentContext: MapTileRetryContext = {
    active: true,
    contextKey: baseKey,
    visibleRooms: new Set(rooms),
  };
  let timerCleanupRan = false;
  const unsubscribe = store.subscribe(() => {
    // Emulate effect cleanup triggered by tileRevision bump right after enqueue
    timerCleanupRan = true;
  });

  const liveness = createMapTileRetryLivenessGuard(baseKey, () => currentContext);
  store.prefetchTiles({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    items,
    isCancelled: liveness.isCancelled,
    isRoomStillNeeded: liveness.isRoomStillNeeded,
  });
  await new Promise(resolve => setTimeout(resolve, 35));
  unsubscribe();

  assert.equal(timerCleanupRan, true);
  // All 5 tiles (including #3-#5 beyond maxConcurrency=2) must complete despite revision bump
  assert.deepEqual(
    attemptedOnRetry.slice().sort(),
    rooms.map(r => `url:${r}`).sort(),
  );

  // Now verify stale cancellation: leave viewport, change context, enter overview/unmount
  assert.equal(liveness.isRoomStillNeeded('w1n1'), true);

  currentContext = {
    ...currentContext,
    visibleRooms: new Set(['W1N1']),
  };
  assert.equal(liveness.isRoomStillNeeded('W1N1'), true);
  assert.equal(liveness.isRoomStillNeeded('W2N2'), false);
  assert.equal(liveness.isCancelled(), false);

  // Switching server/shard/scope/lod cancels the guard entirely
  const switchedKey = buildMapTileRetryContextKey({
    serverUrl: 'https://screeps.com',
    mapScope: 'official',
    shard: 'shard0',
    lod: 'world',
    tileBaseUrl: 'https://d3os7yzy2aylw5.cloudfront.net/map/',
  });
  currentContext = {
    ...currentContext,
    contextKey: switchedKey,
  };
  assert.equal(liveness.isCancelled(), true);
  assert.equal(liveness.isRoomStillNeeded('W1N1'), false);

  // Becoming inactive (overview or unmount) also cancels even when contextKey matches
  currentContext = {
    active: false,
    contextKey: baseKey,
    visibleRooms: new Set(rooms),
  };
  assert.equal(liveness.isCancelled(), true);
  assert.equal(liveness.isRoomStillNeeded('W1N1'), false);
});

test('leaving viewport mid-retry drops only scrolled-out queued rooms while keeping visible ones', async () => {
  const samplePng = encodeMapTileBytesToDataUri(makePngBytes(0x88))!;
  const started: string[] = [];
  const resolvers = new Map<string, (val: string | null) => void>();

  const store = new MapTileCacheStore({
    maxConcurrency: 2,
    fetcher: url =>
      new Promise(resolve => {
        started.push(url);
        resolvers.set(url, resolve);
      }),
  });

  const contextKey = buildMapTileRetryContextKey({
    serverUrl: 'https://screeps.com/season',
    mapScope: 'season12',
    shard: 'shardSeason',
    lod: 'world',
  });
  const currentContext: MapTileRetryContext = {
    active: true,
    contextKey,
    visibleRooms: new Set(['W1N1', 'W2N2', 'W3N3', 'W4N4']),
  };
  const liveness = createMapTileRetryLivenessGuard(contextKey, () => currentContext);

  store.prefetchTiles({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    items: [
      {roomName: 'W1N1', tileUrl: 'url:W1N1', priority: 1},
      {roomName: 'W2N2', tileUrl: 'url:W2N2', priority: 2},
      {roomName: 'W3N3', tileUrl: 'url:W3N3', priority: 3},
      {roomName: 'W4N4', tileUrl: 'url:W4N4', priority: 4},
    ],
    isCancelled: liveness.isCancelled,
    isRoomStillNeeded: liveness.isRoomStillNeeded,
  });

  assert.deepEqual(started, ['url:W1N1', 'url:W2N2']);

  // W3N3 leaves viewport before slots free up; W4N4 remains visible
  currentContext.visibleRooms = new Set(['W1N1', 'W2N2', 'W4N4']);
  resolvers.get('url:W1N1')?.(samplePng);
  resolvers.get('url:W2N2')?.(samplePng);
  await new Promise(resolve => setTimeout(resolve, 15));

  assert.deepEqual(started, ['url:W1N1', 'url:W2N2', 'url:W4N4']);
  resolvers.get('url:W4N4')?.(samplePng);
  await new Promise(resolve => setTimeout(resolve, 10));
});

test('summarizeViewportTileProgress aggregates ready, loading, fallback retrying, and pure retrying phases', () => {
  const readySnap = {status: 'ready' as const, dataUri: 'data:image/png;base64,AAAAAAAA'};
  const emptyReadySnap = {status: 'ready' as const, dataUri: '   '};
  const loadingSnap = {status: 'loading' as const, dataUri: null};
  const idleSnap = {status: 'idle' as const, dataUri: null};
  const failedSnap = {status: 'failed' as const, dataUri: null};

  // Disabled / overview / empty all yield ready with zero counts
  assert.equal(
    summarizeViewportTileProgress({
      enabled: false,
      isOverview: false,
      items: [{roomName: 'E1N1', snapshot: loadingSnap, hasTerrainFallback: false}],
    }).phase,
    'ready',
  );
  assert.equal(
    summarizeViewportTileProgress({
      enabled: true,
      isOverview: true,
      items: [{roomName: 'E1N1', snapshot: loadingSnap, hasTerrainFallback: false}],
    }).phase,
    'ready',
  );
  assert.deepEqual(
    summarizeViewportTileProgress({enabled: true, isOverview: false, items: []}),
    {
      phase: 'ready',
      total: 0,
      tileReady: 0,
      terrainFallbackReady: 0,
      loading: 0,
      failed: 0,
      failedWithFallback: 0,
      failedWithoutFallback: 0,
    },
  );

  // All tiles ready -> ready
  const allReady = summarizeViewportTileProgress({
    enabled: true,
    isOverview: false,
    items: [
      {roomName: 'E1N1', snapshot: readySnap, hasTerrainFallback: false},
      {roomName: 'E2N1', snapshot: readySnap, hasTerrainFallback: true},
    ],
  });
  assert.equal(allReady.phase, 'ready');
  assert.equal(allReady.tileReady, 2);
  assert.equal(allReady.total, 2);

  // Blank dataUri with ready status is not treated as loaded
  const blankReady = summarizeViewportTileProgress({
    enabled: true,
    isOverview: false,
    items: [{roomName: 'E1N1', snapshot: emptyReadySnap, hasTerrainFallback: false}],
  });
  assert.equal(blankReady.phase, 'loading');
  assert.equal(blankReady.tileReady, 0);
  assert.equal(blankReady.loading, 1);

  // Partial loading (no failures) -> loading
  const partialLoading = summarizeViewportTileProgress({
    enabled: true,
    isOverview: false,
    items: [
      {roomName: 'E1N1', snapshot: readySnap, hasTerrainFallback: false},
      {roomName: 'E2N1', snapshot: loadingSnap, hasTerrainFallback: false},
      {roomName: 'E3N1', snapshot: idleSnap, hasTerrainFallback: false},
    ],
  });
  assert.equal(partialLoading.phase, 'loading');
  assert.equal(partialLoading.tileReady, 1);
  assert.equal(partialLoading.loading, 2);
  assert.equal(partialLoading.failed, 0);

  // Failed tiles with terrain fallback and no active loading -> fallback_retrying
  const fallbackRetrying = summarizeViewportTileProgress({
    enabled: true,
    isOverview: false,
    items: [
      {roomName: 'E1N1', snapshot: readySnap, hasTerrainFallback: false},
      {roomName: 'E2N1', snapshot: failedSnap, hasTerrainFallback: true},
      {roomName: 'E3N1', snapshot: failedSnap, hasTerrainFallback: false},
    ],
  });
  assert.equal(fallbackRetrying.phase, 'fallback_retrying');
  assert.equal(fallbackRetrying.tileReady, 1);
  assert.equal(fallbackRetrying.terrainFallbackReady, 1);
  assert.equal(fallbackRetrying.failed, 2);
  assert.equal(fallbackRetrying.failedWithFallback, 1);
  assert.equal(fallbackRetrying.failedWithoutFallback, 1);
  assert.equal(fallbackRetrying.loading, 0);

  // Failed tiles with zero terrain fallback -> retrying
  const pureRetrying = summarizeViewportTileProgress({
    enabled: true,
    isOverview: false,
    items: [
      {roomName: 'E1N1', snapshot: readySnap, hasTerrainFallback: false},
      {roomName: 'E2N1', snapshot: failedSnap, hasTerrainFallback: false},
      {roomName: 'E3N1', snapshot: failedSnap, hasTerrainFallback: false},
    ],
  });
  assert.equal(pureRetrying.phase, 'retrying');
  assert.equal(pureRetrying.tileReady, 1);
  assert.equal(pureRetrying.failed, 2);
  assert.equal(pureRetrying.failedWithoutFallback, 2);

  // Initial bulk loading with a single fallback failure stays in loading until failures catch up
  const bulkLoading = summarizeViewportTileProgress({
    enabled: true,
    isOverview: false,
    items: [
      {roomName: 'E1N1', snapshot: loadingSnap, hasTerrainFallback: false},
      {roomName: 'E2N1', snapshot: loadingSnap, hasTerrainFallback: false},
      {roomName: 'E3N1', snapshot: failedSnap, hasTerrainFallback: true},
    ],
  });
  assert.equal(bulkLoading.phase, 'loading');

  // Once failures >= loading and fallback exists -> fallback_retrying
  const mostlyFallback = summarizeViewportTileProgress({
    enabled: true,
    isOverview: false,
    items: [
      {roomName: 'E1N1', snapshot: loadingSnap, hasTerrainFallback: false},
      {roomName: 'E2N1', snapshot: failedSnap, hasTerrainFallback: true},
      {roomName: 'E3N1', snapshot: failedSnap, hasTerrainFallback: true},
    ],
  });
  assert.equal(mostlyFallback.phase, 'fallback_retrying');
});

test('isViewportTileProgressEqual and resolveTileProgressVisibilityAction drive anti-flash behavior', () => {
  const a = summarizeViewportTileProgress({
    enabled: true,
    isOverview: false,
    items: [{roomName: 'E1N1', snapshot: {status: 'loading', dataUri: null}, hasTerrainFallback: false}],
  });
  const b = {...a};
  const c = {...a, tileReady: 1};

  assert.equal(isViewportTileProgressEqual(a, b), true);
  assert.equal(isViewportTileProgressEqual(a, c), false);

  assert.equal(resolveTileProgressVisibilityAction({nextPhase: 'ready', currentlyVisible: false}), 'hide');
  assert.equal(resolveTileProgressVisibilityAction({nextPhase: 'ready', currentlyVisible: true}), 'hide');
  assert.equal(resolveTileProgressVisibilityAction({nextPhase: 'loading', currentlyVisible: false}), 'schedule_show');
  assert.equal(resolveTileProgressVisibilityAction({nextPhase: 'loading', currentlyVisible: true}), 'show_immediately');
  assert.equal(resolveTileProgressVisibilityAction({nextPhase: 'fallback_retrying', currentlyVisible: true}), 'show_immediately');
});

test('buildMapTileRetryContextKey with resolveViewportTileLod keeps in-flight retries alive across mid-zoom tweaks', () => {
  const rooms = Array.from({length: 120}, (_, idx) => `E${idx % 12}S${Math.floor(idx / 12)}`);
  const makeKeyForCellPx = (cellPx: number) => {
    const lod = resolveViewportTileLod({
      rooms,
      cols: 12,
      rows: 10,
      lod: cellPx >= 56 ? 'standard' : 'overview',
      cellPx,
    });
    return {
      lod,
      contextKey: buildMapTileRetryContextKey({
        serverUrl: 'https://screeps.com',
        mapScope: 'official',
        shard: 'shard0',
        lod,
        tileBaseUrl: 'https://d3os7yzy2aylw5.cloudfront.net/map/',
      }),
    };
  };

  const at24 = makeKeyForCellPx(24);
  const at40 = makeKeyForCellPx(40);
  const at55 = makeKeyForCellPx(55);
  const at64 = makeKeyForCellPx(64);
  const at17 = makeKeyForCellPx(17);

  assert.equal(at24.lod, 'terrain');
  assert.equal(at40.contextKey, at24.contextKey);
  assert.equal(at55.contextKey, at24.contextKey);
  assert.equal(at64.contextKey, at24.contextKey);
  assert.equal(at17.lod, 'overview');
  assert.notEqual(at17.contextKey, at24.contextKey);

  let currentContext: MapTileRetryContext = {
    active: true,
    contextKey: at24.contextKey,
    visibleRooms: new Set(rooms),
  };
  const liveness = createMapTileRetryLivenessGuard(at24.contextKey, () => currentContext);

  // Subtle zoom adjustments within 18-55pt (or crossing 56pt) must not cancel the queued retry
  currentContext = {...currentContext, contextKey: at40.contextKey};
  assert.equal(liveness.isCancelled(), false);
  currentContext = {...currentContext, contextKey: at55.contextKey};
  assert.equal(liveness.isCancelled(), false);
  currentContext = {...currentContext, contextKey: at64.contextKey};
  assert.equal(liveness.isCancelled(), false);

  // Zooming out below 18pt into true overview changes contextKey and cancels the retry
  currentContext = {
    active: true,
    contextKey: at17.contextKey,
    visibleRooms: new Set(rooms),
  };
  assert.equal(liveness.isCancelled(), true);
  currentContext = {
    ...currentContext,
    active: false,
  };
  assert.equal(liveness.isCancelled(), true);
});

test('MapTileCacheStore aborts scrolled-out in-flight requests immediately, frees slots, and does not record failure backoff', async () => {
  const samplePng = encodeMapTileBytesToDataUri(makePngBytes(0x41))!;
  const abortedUrls: string[] = [];
  const started: string[] = [];
  const signals = new Map<string, AbortSignal>();
  const resolvers = new Map<string, (val: string | null) => void>();

  const store = new MapTileCacheStore({
    maxConcurrency: 2,
    retryDelaysMs: [5_000],
    fetcher: (url, signal) =>
      new Promise(resolve => {
        started.push(url);
        resolvers.set(url, resolve);
        if (signal) {
          signals.set(url, signal);
          signal.addEventListener(
            'abort',
            () => {
              abortedUrls.push(url);
            },
            {once: true},
          );
        }
      }),
  });

  let visible = new Set(['W1N1', 'W2N2']);
  store.prefetchTiles({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    items: [
      {roomName: 'W1N1', tileUrl: 'url:W1N1', priority: 0},
      {roomName: 'W2N2', tileUrl: 'url:W2N2', priority: 1},
    ],
    isRoomStillNeeded: roomName => visible.has(roomName),
  });

  assert.deepEqual(started, ['url:W1N1', 'url:W2N2']);
  assert.equal(signals.get('url:W1N1')?.aborted, false);
  assert.equal(signals.get('url:W2N2')?.aborted, false);

  // Pan completely away to W3N3, W4N4 before old hung S3 requests resolve
  visible = new Set(['W3N3', 'W4N4']);
  store.prefetchTiles({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    items: [
      {roomName: 'W3N3', tileUrl: 'url:W3N3', priority: 0},
      {roomName: 'W4N4', tileUrl: 'url:W4N4', priority: 1},
    ],
    isRoomStillNeeded: roomName => visible.has(roomName),
  });

  // Both scrolled-out requests abort immediately and new rooms start immediately
  assert.deepEqual(abortedUrls.sort(), ['url:W1N1', 'url:W2N2']);
  assert.deepEqual(started, ['url:W1N1', 'url:W2N2', 'url:W3N3', 'url:W4N4']);

  // Aborted rooms must NOT have failure backoff or increment source consecutive failures
  assert.equal(
    store.getSnapshot('https://screeps.com/season', 'season12', 'shardSeason', 'W1N1').status,
    'idle',
  );
  assert.equal(
    store.getSnapshot('https://screeps.com/season', 'season12', 'shardSeason', 'W1N1').failureCount,
    0,
  );
  assert.deepEqual(
    store.getSourceHealth('https://screeps.com/season', 'season12', 'shardSeason'),
    {consecutiveFailures: 0, fastFallbackActive: false},
  );

  // Late rejection/resolution from old aborted promises must not poison cache or source health
  resolvers.get('url:W1N1')?.(null);
  resolvers.get('url:W2N2')?.(samplePng);
  await new Promise(resolve => setTimeout(resolve, 10));

  assert.equal(
    store.getSnapshot('https://screeps.com/season', 'season12', 'shardSeason', 'W1N1').status,
    'idle',
  );
  assert.equal(
    store.getSnapshot('https://screeps.com/season', 'season12', 'shardSeason', 'W2N2').status,
    'idle',
  );

  // New rooms succeed cleanly
  resolvers.get('url:W3N3')?.(samplePng);
  resolvers.get('url:W4N4')?.(samplePng);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(
    store.getSnapshot('https://screeps.com/season', 'season12', 'shardSeason', 'W3N3').status,
    'ready',
  );

  // Panning back to W1N1 immediately re-requests it with no backoff wait
  visible = new Set(['W1N1']);
  store.prefetchTiles({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    items: [{roomName: 'W1N1', tileUrl: 'url:W1N1', priority: 0}],
    isRoomStillNeeded: roomName => visible.has(roomName),
  });
  assert.equal(started.filter(u => u === 'url:W1N1').length, 2);
});

test('MapTileCacheStore keeps shared in-flight requests alive when another subscriber still needs them', async () => {
  const samplePng = encodeMapTileBytesToDataUri(makePngBytes(0x52))!;
  let abortCount = 0;
  const resolveBox: {fn: ((val: string | null) => void) | null} = {fn: null};
  let capturedSignal: AbortSignal | undefined;

  const store = new MapTileCacheStore({
    maxConcurrency: 1,
    fetcher: (_url, signal) =>
      new Promise(resolve => {
        capturedSignal = signal;
        resolveBox.fn = resolve;
        signal?.addEventListener('abort', () => {
          abortCount += 1;
        });
      }),
  });

  let viewportNeeds = true;
  store.prefetchTiles({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    items: [{roomName: 'W1N1', tileUrl: 'url:W1N1', priority: 0}],
    isRoomStillNeeded: () => viewportNeeds,
  });

  // Thumbnail joins the same in-flight key with its own still-needed predicate
  let thumbNeeds = true;
  const thumbPromise = store.ensureTile({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    roomName: 'W1N1',
    tileUrl: 'url:W1N1',
    isStillNeeded: () => thumbNeeds,
  });

  // Viewport pans away -> thumbnail still needs W1N1, so request must stay alive
  viewportNeeds = false;
  assert.equal(store.pruneUnneededInFlight(), 0);
  assert.equal(capturedSignal?.aborted, false);
  assert.equal(abortCount, 0);

  // Thumbnail unmounts too -> now both callers are gone, so request aborts immediately
  thumbNeeds = false;
  assert.equal(store.pruneUnneededInFlight(), 1);
  assert.equal(capturedSignal?.aborted, true);
  assert.equal(abortCount, 1);
  assert.equal(await thumbPromise, null);
  resolveBox.fn?.(samplePng);
  await new Promise(resolve => setTimeout(resolve, 10));

  // Real failure (external signal NOT aborted) DOES record failure backoff
  const failStore = new MapTileCacheStore({
    maxConcurrency: 1,
    retryDelaysMs: [3_000],
    fetcher: async (_url, signal) => {
      assert.equal(signal?.aborted, false);
      return null;
    },
  });
  await failStore.ensureTile({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    roomName: 'W9N9',
    tileUrl: 'url:W9N9',
  });
  const failSnap = failStore.getSnapshot('https://screeps.com/season', 'season12', 'shardSeason', 'W9N9');
  assert.equal(failSnap.status, 'failed');
  assert.equal(failSnap.failureCount, 1);
  assert.equal(
    failStore.getSourceHealth('https://screeps.com/season', 'season12', 'shardSeason').consecutiveFailures,
    1,
  );
});

test('MapTileCacheStore aborts in-flight requests on deleteByServer, pruneServerOtherScopes, and clear without failure backoff', async () => {
  const aborted: string[] = [];
  const store = new MapTileCacheStore({
    maxConcurrency: 4,
    fetcher: (url, signal) =>
      new Promise(() => {
        signal?.addEventListener('abort', () => aborted.push(url));
      }),
  });

  store.prefetchTiles({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    items: [{roomName: 'W1N1', tileUrl: 's12:W1N1'}],
  });
  store.prefetchTiles({
    serverUrl: 'https://screeps.com/season',
    scope: 'season13',
    shard: 'shardSeason',
    items: [{roomName: 'W1N1', tileUrl: 's13:W1N1'}],
  });
  store.prefetchTiles({
    serverUrl: 'https://screeps.com',
    scope: 'official',
    shard: 'shard0',
    items: [{roomName: 'W1N1', tileUrl: 'off:W1N1'}],
  });

  // Pruning stale scope cancels only season12
  store.pruneServerOtherScopes('https://screeps.com/season', 'season13');
  assert.deepEqual(aborted, ['s12:W1N1']);

  // Deleting server cancels only remaining season13 request
  store.deleteByServer('https://screeps.com/season');
  assert.deepEqual(aborted, ['s12:W1N1', 's13:W1N1']);

  // Clear cancels official request
  await store.clear();
  assert.deepEqual(aborted, ['s12:W1N1', 's13:W1N1', 'off:W1N1']);
  assert.deepEqual(
    store.getSourceHealth('https://screeps.com', 'official', 'shard0'),
    {consecutiveFailures: 0, fastFallbackActive: false},
  );
});

test('reduceMapTileSourceHealth and MapTileCacheStore transition into fast fallback after consecutive failures and recover on one success', async () => {
  // Pure reducer transitions
  let health = reduceMapTileSourceHealth(undefined, 'failure', 3);
  assert.deepEqual(health, {consecutiveFailures: 1, fastFallbackActive: false});
  health = reduceMapTileSourceHealth(health, 'failure', 3);
  assert.deepEqual(health, {consecutiveFailures: 2, fastFallbackActive: false});
  health = reduceMapTileSourceHealth(health, 'failure', 3);
  assert.deepEqual(health, {consecutiveFailures: 3, fastFallbackActive: true});
  health = reduceMapTileSourceHealth(health, 'success', 3);
  assert.deepEqual(health, {consecutiveFailures: 0, fastFallbackActive: false});
  assert.notEqual(
    buildMapTileSourceKey('https://screeps.com/season', 'season12', 'shardSeason'),
    buildMapTileSourceKey('https://screeps.com', 'official', 'shard0'),
  );

  // Store-level fast fallback + concurrency convergence + instant recovery
  const samplePng = encodeMapTileBytesToDataUri(makePngBytes(0x63))!;
  let activeCount = 0;
  let peakWhileFallback = 0;
  const resolvers: Array<(val: string | null) => void> = [];

  const store = new MapTileCacheStore({
    maxConcurrency: 4,
    fastFallbackThreshold: 3,
    fastFallbackConcurrency: 2,
    retryDelaysMs: [10_000],
    fetcher: url => {
      if (url.startsWith('fail:')) {
        return Promise.resolve(null);
      }
      activeCount += 1;
      if (activeCount > peakWhileFallback) {
        peakWhileFallback = activeCount;
      }
      return new Promise(resolve => {
        resolvers.push(val => {
          activeCount -= 1;
          resolve(val);
        });
      });
    },
  });

  // Trigger 3 consecutive failures on season shard
  await Promise.all([
    store.ensureTile({
      serverUrl: 'https://screeps.com/season',
      scope: 'season12',
      shard: 'shardSeason',
      roomName: 'W1N1',
      tileUrl: 'fail:W1N1',
    }),
    store.ensureTile({
      serverUrl: 'https://screeps.com/season',
      scope: 'season12',
      shard: 'shardSeason',
      roomName: 'W2N2',
      tileUrl: 'fail:W2N2',
    }),
    store.ensureTile({
      serverUrl: 'https://screeps.com/season',
      scope: 'season12',
      shard: 'shardSeason',
      roomName: 'W3N3',
      tileUrl: 'fail:W3N3',
    }),
  ]);
  assert.deepEqual(
    store.getSourceHealth('https://screeps.com/season', 'season12', 'shardSeason'),
    {consecutiveFailures: 3, fastFallbackActive: true},
  );
  // Official shard health remains isolated and unaffected
  assert.deepEqual(
    store.getSourceHealth('https://screeps.com', 'official', 'shard0'),
    {consecutiveFailures: 0, fastFallbackActive: false},
  );

  // While in fast fallback, 5 queued rooms converge to fastFallbackConcurrency = 2
  store.prefetchTiles({
    serverUrl: 'https://screeps.com/season',
    scope: 'season12',
    shard: 'shardSeason',
    items: ['E1N1', 'E2N2', 'E3N3', 'E4N4', 'E5N5'].map((roomName, i) => ({
      roomName,
      tileUrl: `probe:${roomName}`,
      priority: i,
    })),
  });
  assert.equal(activeCount, 2);
  assert.equal(peakWhileFallback, 2);

  // One probe succeeds -> resets health immediately and opens up remaining concurrency slots
  resolvers.shift()?.(samplePng);
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.deepEqual(
    store.getSourceHealth('https://screeps.com/season', 'season12', 'shardSeason'),
    {consecutiveFailures: 0, fastFallbackActive: false},
  );
  // All 4 remaining probes are now active (full maxConcurrency = 4)
  assert.equal(activeCount, 4);
  while (resolvers.length > 0) {
    resolvers.shift()?.(samplePng);
  }
  await new Promise(resolve => setTimeout(resolve, 10));
});

test('evaluateMapTileFailures and summarizeViewportTileProgress handle fastFallbackActive for new rooms', () => {
  const evalNormal = evaluateMapTileFailures({
    shard: 'shardSeason',
    mapScope: 'season12',
    nowMs: 1_000,
    notifiedKeys: new Set(),
    fastFallbackActive: false,
    snapshots: [
      {roomName: 'W1N1', status: 'loading', failureCount: 0, nextRetryAt: 0},
      {roomName: 'W2N2', status: 'idle', failureCount: 0, nextRetryAt: 0},
    ],
  });
  assert.deepEqual(evalNormal.fallbackRoomsToNotify, []);

  const evalFast = evaluateMapTileFailures({
    shard: 'shardSeason',
    mapScope: 'season12',
    nowMs: 1_000,
    notifiedKeys: new Set(),
    fastFallbackActive: true,
    snapshots: [
      {roomName: 'W1N1', status: 'loading', failureCount: 0, nextRetryAt: 0},
      {roomName: 'W2N2', status: 'idle', failureCount: 0, nextRetryAt: 0},
      {roomName: 'W3N3', status: 'ready', failureCount: 0, nextRetryAt: 0},
    ],
  });
  assert.deepEqual(
    evalFast.fallbackRoomsToNotify.map(x => x.roomName),
    ['W1N1', 'W2N2'],
  );

  // Progress capsule switches to fallback_retrying immediately when fast fallback has terrain ready
  const progress = summarizeViewportTileProgress({
    enabled: true,
    isOverview: false,
    fastFallbackActive: true,
    items: [
      {roomName: 'W1N1', snapshot: {status: 'loading', dataUri: null}, hasTerrainFallback: true},
      {roomName: 'W2N2', snapshot: {status: 'loading', dataUri: null}, hasTerrainFallback: true},
    ],
  });
  assert.equal(progress.phase, 'fallback_retrying');
});

test('serializeMapTileSyncKey and parseMapTileSyncKey round-trip tile metadata accurately', () => {
  const readyKey = serializeMapTileSyncKey({
    key: 'https://screeps.com/season|season12|shardSeason|W1N1',
    status: 'ready',
    dataUri: 'data:image/png;base64,ABCDEFGH',
    failureCount: 0,
    nextRetryAt: 0,
  });
  assert.deepEqual(parseMapTileSyncKey(readyKey), {
    key: 'https://screeps.com/season|season12|shardSeason|W1N1',
    status: 'ready',
    dataUri: null,
    failureCount: 0,
    nextRetryAt: 0,
  });

  const failedKey = serializeMapTileSyncKey({
    key: 'https://screeps.com/season|season12|shardSeason|W2N2',
    status: 'failed',
    dataUri: null,
    failureCount: 3,
    nextRetryAt: 123456,
  });
  assert.deepEqual(parseMapTileSyncKey(failedKey), {
    key: 'https://screeps.com/season|season12|shardSeason|W2N2',
    status: 'failed',
    dataUri: null,
    failureCount: 3,
    nextRetryAt: 123456,
  });
});
