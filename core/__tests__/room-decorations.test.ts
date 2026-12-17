import assert from 'node:assert/strict';
import test from 'node:test';

import type {PersistentCacheStorage} from '../persistent-cache.ts';
import {
  bytesToBase64,
  createDemoRoomDecorations,
  DECORATION_TEXTURE_CACHE_SCHEMA_VERSION,
  DecorationTextureCacheStore,
  deserializeDecorationTextureCachePayload,
  encodeDecorationImageDataUri,
  extractDecorationTextureUrls,
  getDemoWorldMapRoomSkin,
  isAllowedDecorationTextureUrl,
  normalizeDecorationSvgXml,
  normalizeRoomDecorations,
  resolveRoomDecorationFetchPlan,
  rewriteDecorationTextureUrls,
  RoomDecorationMetadataCache,
  RoomDecorationRequestGuard,
  type RawRoomDecorationItem,
} from '../room-decorations.ts';

const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const WEBP_HEADER = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

function createMemoryStorage(initial: string | null = null): {
  storage: PersistentCacheStorage;
  getRaw: () => string | null;
  writes: string[];
} {
  let raw = initial;
  const writes: string[] = [];
  return {
    storage: {
      async read() {
        return raw;
      },
      async write(serialized: string) {
        raw = serialized;
        writes.push(serialized);
      },
      async remove() {
        raw = null;
      },
    },
    getRaw: () => raw,
    writes,
  };
}

test('normalizeRoomDecorations flattens all 5 official decoration types with props.default fallback, numeric string coercion, and dirty item filtering', () => {
  const rawItems: unknown[] = [
    // 1. floorLandscape with props.default fallback + numeric strings
    {
      _id: 'd_floor',
      user: 'u1',
      active: {
        floorBackgroundColor: '#123',
        floorBackgroundBrightness: '0.85',
        roadsBrightness: '1.2',
        floorForegroundAlpha: '1.5',
      },
      decoration: {
        _id: 'spec_floor',
        type: 'floorLandscape',
        floorForegroundUrl: 'https://s3.amazonaws.com/static.screeps.com/decorations/floor.png',
        tileScale: '4',
        props: {
          roadsColor: {default: '#8899aa'},
          roadsBrightness: {default: 1},
          swampColor: {default: '#224411'},
          swampStrokeColor: {default: '#112200'},
          swampStrokeWidth: {default: '40'},
          floorBackgroundColor: {default: '#555555'},
          floorBackgroundBrightness: {default: 1},
          floorForegroundColor: {default: '#eef'},
          floorForegroundBrightness: {default: '0.9'},
          floorForegroundAlpha: {default: 0.5},
        },
      },
    },
    // 2. wallLandscape
    {
      _id: 'd_wall',
      user: 'u1',
      active: {
        backgroundColor: '#223344',
        backgroundBrightness: '0.7',
        strokeWidth: '14',
        strokeLighting: '0.4',
        foregroundAlpha: '0.65',
      },
      decoration: {
        _id: 'spec_wall',
        type: 'wallLandscape',
        foregroundUrl: 'https://s3.amazonaws.com/static.screeps.com/decorations/wall.png',
        props: {
          strokeColor: {default: '#000'},
          strokeBrightness: {default: '1.1'},
          foregroundColor: {default: '#aabbcc'},
          foregroundBrightness: {default: 1},
        },
      },
    },
    // 3. combined landscape (both wall + floor)
    {
      _id: 'd_land',
      active: {
        floorForegroundBrightness: 'not-a-number',
        strokeWidth: '-5',
      },
      decoration: {
        type: 'landscape',
        foregroundUrl: 'https://s3.amazonaws.com/static.screeps.com/decorations/land-wall.png',
        floorForegroundUrl: 'https://s3.amazonaws.com/static.screeps.com/decorations/land-floor.png',
      },
    },
    // 4. wallGraffiti with dynamic graphic color/visible props & invalid animation filtered
    {
      _id: 'd_graf',
      active: {
        x: '12',
        y: '18',
        width: '6',
        height: '4',
        tileScale: '2',
        alpha: '0.8',
        brightness: '1.25',
        flip: 'true',
        rotation: '1.57',
        lighting: '1',
        animation: 'neon',
        color1: '#f0a',
        showAccent: 'false',
      },
      decoration: {
        type: 'wallGraffiti',
        tiling: true,
        graphics: [
          {
            url: 'https://s3.amazonaws.com/static.screeps.com/decorations/graf-base.svg',
            color: 'color1',
          },
          {
            url: 'https://s3.amazonaws.com/static.screeps.com/decorations/graf-accent.svg',
            color: 'color2',
            visible: 'showAccent',
          },
        ],
        props: {
          color2: {default: '#00ff88'},
          showAccent: {default: true},
        },
      },
    },
    // 5. creep decoration missing nameFilter -> defaults to '' so split(/!SEP!/) never throws
    {
      _id: 'd_creep',
      user: 'u1',
      active: {
        brightness: '1',
        width: '120',
        height: '120',
        exclude: false,
        syncRotate: 'true',
        lighting: true,
        animation: 'unsupported_anim_name',
        accentAlpha: '0.6',
      },
      decoration: {
        type: 'creep',
        graphics: [
          {
            url: 'https://s3.amazonaws.com/static.screeps.com/decorations/creep-aura.svg',
            color: 'primaryColor',
            alpha: 'accentAlpha',
          },
        ],
        props: {
          primaryColor: {default: '#33ccff'},
          position: {default: 'below'},
        },
      },
    },
    // 6. object decoration
    {
      _id: 'd_obj',
      user: 'u1',
      active: {
        width: '160',
        height: '160',
        brightness: '1.1',
        lighting: 'true',
        animation: 'slow',
        mainColor: '#ffaa00',
      },
      decoration: {
        type: 'object',
        objectType: 'controller',
        graphics: [
          {
            url: 'https://s3.amazonaws.com/static.screeps.com/decorations/controller-skin.svg',
            color: 'mainColor',
          },
        ],
      },
    },
    // Dirty items that must be dropped
    null,
    {_id: 'no_active', decoration: {type: 'wallGraffiti', graphics: [{url: 'https://a.test/1.png'}]}},
    {_id: 'null_active', active: null, decoration: {type: 'wallGraffiti', graphics: [{url: 'https://a.test/1.png'}]}},
    {_id: 'no_type', active: {}, decoration: {}},
    {_id: 'unknown_type', active: {}, decoration: {type: 'weather'}},
    {_id: 'empty_graphics', active: {}, decoration: {type: 'wallGraffiti', graphics: []}},
    {_id: 'creep_no_user', active: {}, decoration: {type: 'creep', graphics: [{url: 'https://a.test/c.svg'}]}},
    {_id: 'object_no_objectType', active: {}, decoration: {type: 'object', graphics: [{url: 'https://a.test/o.svg'}]}},
  ];

  const items = normalizeRoomDecorations(rawItems);
  assert.equal(items.length, 6);

  const [floor, wall, land, graf, creep, obj] = items;

  assert.equal(floor.decoration.type, 'floorLandscape');
  assert.equal(floor.decoration.tileScale, 4);
  assert.equal(floor.floorBackgroundColor, '#112233');
  assert.equal(floor.floorBackgroundBrightness, 0.85);
  assert.equal(floor.roadsColor, '#8899aa');
  assert.equal(floor.roadsBrightness, 1.2);
  assert.equal(floor.swampStrokeWidth, 40);
  assert.equal(floor.floorForegroundColor, '#eeeeff');
  assert.equal(floor.floorForegroundBrightness, 0.9);
  assert.equal(floor.floorForegroundAlpha, 1);

  assert.equal(wall.decoration.type, 'wallLandscape');
  assert.equal(wall.backgroundColor, '#223344');
  assert.equal(wall.backgroundBrightness, 0.7);
  assert.equal(wall.strokeColor, '#000000');
  assert.equal(wall.strokeBrightness, 1.1);
  assert.equal(wall.strokeWidth, 14);
  assert.equal(wall.strokeLighting, 0.4);
  assert.equal(wall.foregroundColor, '#aabbcc');
  assert.equal(wall.foregroundAlpha, 0.65);

  assert.equal(land.decoration.type, 'landscape');
  assert.equal(land.floorForegroundBrightness, 1);
  assert.equal(land.strokeWidth, 10);

  assert.equal(graf.decoration.type, 'wallGraffiti');
  assert.equal(graf.decoration.tiling, true);
  assert.equal(graf.x, 12);
  assert.equal(graf.y, 18);
  assert.equal(graf.width, 6);
  assert.equal(graf.height, 4);
  assert.equal(graf.tileScale, 2);
  assert.equal(graf.alpha, 0.8);
  assert.equal(graf.brightness, 1.25);
  assert.equal(graf.flip, true);
  assert.equal(graf.rotation, 1.57);
  assert.equal(graf.lighting, true);
  assert.equal(graf.animation, 'neon');
  assert.equal(graf.color1, '#ff00aa');
  assert.equal(graf.color2, '#00ff88');
  assert.equal(graf.showAccent, false);

  assert.equal(creep.decoration.type, 'creep');
  assert.equal(creep.user, 'u1');
  assert.equal(creep.nameFilter, '');
  assert.deepEqual(creep.nameFilter?.split(/!SEP!/), ['']);
  assert.equal(creep.syncRotate, true);
  assert.equal(creep.position, 'below');
  assert.equal(creep.width, 120);
  assert.equal(creep.height, 120);
  assert.equal(creep.animation, undefined);
  assert.equal(creep.primaryColor, '#33ccff');
  assert.equal(creep.accentAlpha, 0.6);

  assert.equal(obj.decoration.type, 'object');
  assert.equal(obj.decoration.objectType, 'controller');
  assert.equal(obj.width, 160);
  assert.equal(obj.height, 160);
  assert.equal(obj.lighting, true);
  assert.equal(obj.animation, 'slow');
  assert.equal(obj.mainColor, '#ffaa00');
});

test('extractDecorationTextureUrls and rewriteDecorationTextureUrls inline data URIs without mutating inputs or leaking remote URLs', () => {
  const floorUrl = 'https://s3.amazonaws.com/static.screeps.com/decorations/floor.png';
  const wallUrl = 'https://s3.amazonaws.com/static.screeps.com/decorations/wall.png';
  const grafUrl = 'https://s3.amazonaws.com/static.screeps.com/decorations/graf.svg';
  const failedUrl = 'https://s3.amazonaws.com/static.screeps.com/decorations/missing.png';
  const insecureUrl = 'http://insecure.example/evil.png';

  const normalized = normalizeRoomDecorations([
    {
      _id: 'combined_partial',
      active: {},
      decoration: {
        type: 'landscape',
        floorForegroundUrl: floorUrl,
        foregroundUrl: failedUrl,
      },
    },
    {
      _id: 'graf_ok',
      active: {width: 4, height: 4},
      decoration: {
        type: 'wallGraffiti',
        graphics: [{url: grafUrl}],
      },
    },
    {
      _id: 'graf_bad_protocol',
      active: {width: 4, height: 4},
      decoration: {
        type: 'wallGraffiti',
        graphics: [{url: insecureUrl}],
      },
    },
    {
      _id: 'wall_ok',
      active: {},
      decoration: {
        type: 'wallLandscape',
        foregroundUrl: wallUrl,
      },
    },
  ]);

  const urls = extractDecorationTextureUrls(normalized);
  assert.deepEqual(urls, [failedUrl, floorUrl, grafUrl, wallUrl]);
  assert.equal(isAllowedDecorationTextureUrl(insecureUrl), false);
  assert.equal(isAllowedDecorationTextureUrl('file:///etc/passwd'), false);
  assert.equal(isAllowedDecorationTextureUrl('javascript:alert(1)'), false);
  assert.equal(isAllowedDecorationTextureUrl('data:image/png;base64,AA=='), false);

  const floorData = encodeDecorationImageDataUri(PNG_HEADER, 'image/png', floorUrl)!;
  const wallData = encodeDecorationImageDataUri(WEBP_HEADER, 'image/webp', wallUrl)!;
  const svgBytes = new TextEncoder().encode(
    '<svg viewBox="0 0 120 80"><script>alert(1)</script><rect width="120" height="80" fill="#fff"/></svg>',
  );
  const grafData = encodeDecorationImageDataUri(svgBytes, 'image/svg+xml', grafUrl)!;

  assert.ok(floorData.startsWith('data:image/png;base64,'));
  assert.ok(wallData.startsWith('data:image/webp;base64,'));
  assert.ok(grafData.startsWith('data:image/svg+xml;base64,'));

  const cleanSvg = normalizeDecorationSvgXml(
    '<svg viewBox="0 0 120 80" onclick="x()"><script>bad()</script><path d="M0 0"/></svg>',
  );
  assert.ok(cleanSvg);
  assert.equal(cleanSvg.includes('<script'), false);
  assert.equal(cleanSvg.includes('onclick='), false);
  assert.match(cleanSvg, /width="120"/);
  assert.match(cleanSvg, /height="80"/);

  const uriMap = new Map<string, string>([
    [floorUrl, floorData],
    [wallUrl, wallData],
    [grafUrl, grafData],
  ]);

  const rewritten = rewriteDecorationTextureUrls(normalized, uriMap);
  assert.equal(rewritten.length, 3);

  // Combined landscape degraded cleanly to floorLandscape because foregroundUrl failed
  assert.equal(rewritten[0].decoration.type, 'floorLandscape');
  assert.equal(rewritten[0].decoration.floorForegroundUrl, floorData);
  assert.equal(rewritten[0].decoration.foregroundUrl, undefined);

  assert.equal(rewritten[1].decoration.type, 'wallGraffiti');
  assert.equal(rewritten[1].decoration.graphics?.[0].url, grafData);

  assert.equal(rewritten[2].decoration.type, 'wallLandscape');
  assert.equal(rewritten[2].decoration.foregroundUrl, wallData);

  // Original normalized items were not mutated
  assert.equal(normalized[0].decoration.type, 'landscape');
  assert.equal(normalized[0].decoration.floorForegroundUrl, floorUrl);
  assert.equal(normalized[1].decoration.graphics?.[0].url, grafUrl);
});

test('DecorationTextureCacheStore deduplicates concurrent fetches, enforces size limits, negative caches failures, rejects non-https URLs, and persists LRU eviction', async () => {
  let clock = 10_000;
  const mem = createMemoryStorage();
  const fetchCounts = new Map<string, number>();

  const urlA = 'https://s3.amazonaws.com/static.screeps.com/decorations/a.png';
  const urlB = 'https://s3.amazonaws.com/static.screeps.com/decorations/b.jpg';
  const urlC = 'https://s3.amazonaws.com/static.screeps.com/decorations/c.webp';
  const urlHuge = 'https://s3.amazonaws.com/static.screeps.com/decorations/huge.png';
  const urlFail = 'https://s3.amazonaws.com/static.screeps.com/decorations/fail.png';

  const store = new DecorationTextureCacheStore({
    storage: mem.storage,
    now: () => clock,
    maxBytesPerAsset: 2048,
    maxEntries: 2,
    maxTotalBytes: 64 * 1024,
    negativeTtlMs: 60_000,
    persistDebounceMs: 0,
    fetcher: async url => {
      fetchCounts.set(url, (fetchCounts.get(url) ?? 0) + 1);
      await Promise.resolve();
      if (url === urlA) return {bytes: PNG_HEADER, contentType: 'image/png'};
      if (url === urlB) return {bytes: JPEG_HEADER, contentType: 'image/jpeg'};
      if (url === urlC) return {bytes: WEBP_HEADER, contentType: 'image/webp'};
      if (url === urlHuge) {
        const big = new Uint8Array(3000);
        big.set(PNG_HEADER, 0);
        return {bytes: big, contentType: 'image/png'};
      }
      return null;
    },
  });

  // 1. Illegal protocol never hits fetcher
  assert.equal(await store.ensureTexture('http://s3.amazonaws.com/a.png'), null);
  assert.equal(fetchCounts.size, 0);

  // 2. Concurrent fetches deduplicate into 1 network request
  const [a1, a2] = await Promise.all([store.ensureTexture(urlA), store.ensureTexture(urlA)]);
  assert.ok(a1 && a1.startsWith('data:image/png;base64,'));
  assert.equal(a1, a2);
  assert.equal(fetchCounts.get(urlA), 1);

  // 3. Oversized asset rejected & negative cached
  assert.equal(await store.ensureTexture(urlHuge), null);
  assert.equal(await store.ensureTexture(urlHuge), null);
  assert.equal(fetchCounts.get(urlHuge), 1);

  // 4. Failed fetch negative cached until TTL expires
  assert.equal(await store.ensureTexture(urlFail), null);
  assert.equal(await store.ensureTexture(urlFail), null);
  assert.equal(fetchCounts.get(urlFail), 1);
  clock += 61_000;
  assert.equal(await store.ensureTexture(urlFail), null);
  assert.equal(fetchCounts.get(urlFail), 2);

  // 5. LRU eviction keeps the 2 most recently accessed entries (urlA touched, then urlC added -> urlB evicted)
  clock += 100;
  const bUri = await store.ensureTexture(urlB);
  assert.ok(bUri && bUri.startsWith('data:image/jpeg;base64,'));
  clock += 100;
  assert.equal(store.getCachedDataUri(urlA), a1); // touch urlA so urlB becomes oldest
  clock += 100;
  const cUri = await store.ensureTexture(urlC);
  assert.ok(cUri && cUri.startsWith('data:image/webp;base64,'));

  assert.equal(store.getCachedDataUri(urlB), null);
  assert.equal(store.getCachedDataUri(urlA), a1);
  assert.equal(store.getCachedDataUri(urlC), cUri);

  // 6. Persistence + hydration into cold store
  await store.flushPersistence();
  assert.ok(mem.getRaw());

  const coldStore = new DecorationTextureCacheStore({
    storage: mem.storage,
    now: () => clock,
    maxBytesPerAsset: 2048,
    maxEntries: 2,
    fetcher: async () => {
      throw new Error('should not fetch hydrated entries');
    },
  });
  await coldStore.hydrate();
  assert.equal(coldStore.getCachedDataUri(urlA), a1);
  assert.equal(coldStore.getCachedDataUri(urlC), cUri);
  assert.equal(coldStore.getCachedDataUri(urlB), null);
});

test('RoomDecorationMetadataCache TTL & RoomDecorationRequestGuard discard stale room responses and respect showDecorations toggle', async () => {
  let clock = 1_000;
  const cache = new RoomDecorationMetadataCache({
    ttlMs: 30_000,
    maxEntries: 2,
    now: () => clock,
  });

  let calls = 0;
  const raw: RawRoomDecorationItem[] = [
    {
      _id: 'o1',
      user: 'u1',
      active: {width: 100, height: 100},
      decoration: {
        type: 'object',
        objectType: 'spawn',
        graphics: [{url: 'https://s3.amazonaws.com/static.screeps.com/decorations/spawn.svg'}],
      },
    },
  ];

  const first = await cache.getOrFetch(
    {serverUrl: 'https://screeps.com/', shard: 'shard3', roomName: 'w1n1'},
    async () => {
      calls += 1;
      return raw;
    },
  );
  assert.equal(first.length, 1);
  assert.equal(calls, 1);

  // Within TTL -> cache hit
  const second = await cache.getOrFetch(
    {serverUrl: 'https://screeps.com', shard: 'shard3', roomName: 'W1N1'},
    async () => {
      calls += 1;
      return [];
    },
  );
  assert.equal(second.length, 1);
  assert.equal(calls, 1);

  // After TTL expires -> refetches
  clock += 31_000;
  const third = await cache.getOrFetch(
    {serverUrl: 'https://screeps.com', shard: 'shard3', roomName: 'W1N1'},
    async () => {
      calls += 1;
      return [];
    },
  );
  assert.equal(third.length, 0);
  assert.equal(calls, 2);

  // Race guard: switching from W1N1 to W2N2 invalidates W1N1's in-flight token
  const guard = new RoomDecorationRequestGuard();
  const tokA = guard.begin('shard3:W1N1');
  assert.equal(guard.isCurrent(tokA, 'shard3:W1N1'), true);
  const tokB = guard.begin('shard3:W2N2');
  assert.equal(guard.isCurrent(tokA, 'shard3:W1N1'), false);
  assert.equal(guard.isCurrent(tokB, 'shard3:W2N2'), true);
  guard.invalidate();
  assert.equal(guard.isCurrent(tokB, 'shard3:W2N2'), false);

  // Fetch plan skips when showDecorations is false or in demo mode
  assert.equal(
    resolveRoomDecorationFetchPlan({
      authMode: 'live',
      showDecorations: false,
      serverUrl: 'https://screeps.com',
      roomName: 'W1N1',
      shard: 'shard3',
    }).shouldFetch,
    false,
  );
  assert.equal(
    resolveRoomDecorationFetchPlan({
      authMode: 'demo',
      showDecorations: true,
      serverUrl: 'https://screeps.com',
      roomName: 'W1N1',
      shard: 'shard3',
    }).shouldFetch,
    false,
  );
  assert.equal(
    resolveRoomDecorationFetchPlan({
      authMode: 'live',
      showDecorations: true,
      serverUrl: 'https://screeps.com',
      roomName: 'W1N1',
      shard: 'shard3',
    }).shouldFetch,
    true,
  );
});

test('bytesToBase64 round-trips arbitrary and multi-chunk binary payloads byte-for-byte without chunk boundary corruption', () => {
  const sizes = [
    0,
    1,
    2,
    3,
    4,
    5,
    24_575,
    24_576,
    24_577,
    32_767,
    32_768,
    32_769,
    65_535,
    65_536,
    65_537,
    158_318, // shardSeason W19N26 floor.png size
    300_000,
    1_396_114, // shardSeason W19N26 wall.png size
  ];

  for (const size of sizes) {
    const input = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      // Deterministic non-repeating byte pattern to catch any duplicated/dropped/shifted bytes
      input[i] = (i * 131 + (i >> 8) * 17 + 0x5a) & 0xff;
    }

    const encoded = bytesToBase64(input);
    const expectedBase64 = Buffer.from(input).toString('base64');
    assert.equal(encoded.length, expectedBase64.length, `encoded length mismatch for size=${size}`);
    assert.equal(encoded, expectedBase64, `base64 output mismatch for size=${size}`);

    const decoded = Buffer.from(encoded, 'base64');
    assert.equal(decoded.length, input.length, `decoded byte length mismatch for size=${size}`);
    assert.equal(
      Buffer.compare(decoded, Buffer.from(input)),
      0,
      `decoded bytes mismatch for size=${size}`,
    );
  }
});

test('deserializeDecorationTextureCachePayload discards schema v1 payloads and accepts schema v2 payloads', async () => {
  assert.equal(DECORATION_TEXTURE_CACHE_SCHEMA_VERSION, 2);

  const floorUrl = 'https://s3.amazonaws.com/static.screeps.com/decorations/floor.png';
  const validDataUri = encodeDecorationImageDataUri(PNG_HEADER, 'image/png', floorUrl)!;
  const entry = {
    dataUri: validDataUri,
    byteSize: validDataUri.length,
    fetchedAt: 100_000,
    accessedAt: 100_000,
  };

  // Legacy v1 payload must be treated as corrupted and discarded
  const v1Raw = JSON.stringify({
    version: 1,
    entries: {[floorUrl]: entry},
  });
  const v1Result = deserializeDecorationTextureCachePayload(v1Raw, {nowMs: 100_500});
  assert.deepEqual(v1Result.entries, []);
  assert.equal(v1Result.corrupted, true);

  // Current v2 payload must hydrate cleanly
  const v2Raw = JSON.stringify({
    version: 2,
    entries: {[floorUrl]: entry},
  });
  const v2Result = deserializeDecorationTextureCachePayload(v2Raw, {nowMs: 100_500});
  assert.equal(v2Result.corrupted, false);
  assert.equal(v2Result.entries.length, 1);
  assert.equal(v2Result.entries[0][0], floorUrl);
  assert.equal(v2Result.entries[0][1].dataUri, validDataUri);

  // End-to-end store hydration discards v1 cache, rewrites storage as v2, and refetches texture
  const mem = createMemoryStorage(v1Raw);
  let fetches = 0;
  const store = new DecorationTextureCacheStore({
    storage: mem.storage,
    now: () => 100_500,
    persistDebounceMs: 0,
    fetcher: async () => {
      fetches += 1;
      return {bytes: PNG_HEADER, contentType: 'image/png'};
    },
  });

  await store.hydrate();
  assert.equal(store.getCachedDataUri(floorUrl), null);
  await store.flushPersistence();

  const overwritten = JSON.parse(mem.getRaw()!);
  assert.equal(overwritten.version, 2);
  assert.deepEqual(overwritten.entries, {});

  const refetched = await store.ensureTexture(floorUrl);
  assert.equal(refetched, validDataUri);
  assert.equal(fetches, 1);
});

test('createDemoRoomDecorations aligns offline Pixi items with world-map skins without remote fetches', () => {
  for (const roomName of ['W14N23', 'W15N22']) {
    const items = createDemoRoomDecorations('shard0', roomName);
    const skin = getDemoWorldMapRoomSkin('shard0', roomName);
    assert.ok(skin, `${roomName} should expose a world-map skin`);
    assert.ok(items.length >= 3, `${roomName} should produce floorLandscape, wallLandscape, and wallGraffiti`);

    const floorItem = items.find(item => item.decoration.type === 'floorLandscape');
    const wallItem = items.find(item => item.decoration.type === 'wallLandscape');
    const graffitiItem = items.find(item => item.decoration.type === 'wallGraffiti');

    assert.ok(floorItem && floorItem.decoration.floorForegroundUrl);
    assert.ok(wallItem && wallItem.decoration.foregroundUrl);
    assert.ok(graffitiItem && graffitiItem.decoration.graphics && graffitiItem.decoration.graphics.length > 0);

    // Every embedded texture must be an offline SVG data URI with explicit width/height for Pixi loader
    const uris = [
      floorItem.decoration.floorForegroundUrl!,
      wallItem.decoration.foregroundUrl!,
      ...graffitiItem.decoration.graphics!.map(g => g.url),
    ];
    for (const uri of uris) {
      assert.equal(uri.startsWith('data:image/svg+xml;base64,'), true);
      const xml = Buffer.from(uri.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8');
      assert.match(xml, /<svg[^>]*\bwidth="\d+"/);
      assert.match(xml, /<svg[^>]*\bheight="\d+"/);
    }

    // Color/graffiti alignment between live-room decoration items and world-map skin
    assert.equal(floorItem.floorBackgroundColor, skin.floor.floorBackgroundColor);
    assert.equal(floorItem.floorForegroundColor, skin.floor.floorForegroundColor);
    assert.equal(floorItem.roadsColor, skin.floor.roadsColor);
    assert.equal(floorItem.decoration.floorForegroundUrl, skin.floor.floorForegroundUrl);

    assert.equal(wallItem.backgroundColor, skin.wall.backgroundColor);
    assert.equal(wallItem.foregroundColor, skin.wall.foregroundColor);
    assert.equal(wallItem.strokeColor, skin.wall.strokeColor);
    assert.equal(wallItem.decoration.foregroundUrl, skin.wall.foregroundUrl);

    const firstGraffiti = skin.graffiti[0];
    assert.equal(graffitiItem.decoration.graphics![0].color, 'color');
    assert.equal(graffitiItem.decoration.graphics![0].url, firstGraffiti.url);
    assert.equal(graffitiItem.color, firstGraffiti.color);
    assert.equal(graffitiItem.x, firstGraffiti.x);
    assert.equal(graffitiItem.y, firstGraffiti.y);
  }

  // Non-skinned room returns empty decorations and demo mode still avoids network fetch plan
  assert.deepEqual(createDemoRoomDecorations('shard0', 'W15N23'), []);
  assert.equal(getDemoWorldMapRoomSkin('shard0', 'W15N23'), null);
  assert.equal(
    resolveRoomDecorationFetchPlan({
      authMode: 'demo',
      serverUrl: 'https://screeps.com',
      shard: 'shard0',
      roomName: 'W14N23',
      showDecorations: true,
    }).shouldFetch,
    false,
  );
});
