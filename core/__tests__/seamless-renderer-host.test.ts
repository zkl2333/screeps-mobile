import assert from 'node:assert/strict';
import test from 'node:test';

import {getWorldBoundsFromSize} from '../world-coords.ts';
import {
  mergePendingSeamlessFrame,
  type RoomFramePayload,
  type TerrainTileObject,
} from '../../renderer-web/seamless-pending-frame.ts';
import {
  computeDynamicCacheLimit,
  pruneLruCache,
  resolveWorldMapLod,
  WORLD_CACHE_VISIBLE_HEADROOM,
  WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX,
  WORLD_PNG_TILE_MAX_VISIBLE_ROOMS,
  WORLD_TERRAIN_CANVAS_CACHE_BASE_MAX,
  WORLD_TERRAIN_CANVAS_MAX_VISIBLE_ROOMS,
  WORLD_TILE_CACHE_BASE_MAX,
  WorldMapRenderer,
} from '../../renderer-web/world-map-renderer.ts';

interface FakeImageInstance {
  decoding: string;
  src: string;
  onload: (() => void) | null;
  onerror: (() => void) | null;
}

function createNoopCanvas2DContext(): CanvasRenderingContext2D {
  const noop = () => {};
  return {
    save: noop,
    restore: noop,
    setTransform: noop,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    drawImage: noop,
    fillText: noop,
    strokeText: noop,
    setLineDash: noop,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    imageSmoothingEnabled: true,
  } as unknown as CanvasRenderingContext2D;
}

function createFakeCanvas(onCreate?: () => void): HTMLCanvasElement {
  const ctx = createNoopCanvas2DContext();
  onCreate?.();
  return {
    width: 0,
    height: 0,
    style: {width: '', height: ''},
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
}

function installFakeDom(t: test.TestContext): {
  createdImages: FakeImageInstance[];
  getCreatedTerrainCanvases: () => number;
} {
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevImage = (globalThis as Record<string, unknown>).Image;

  const createdImages: FakeImageInstance[] = [];
  let createdTerrainCanvases = 0;

  class MockImage implements FakeImageInstance {
    decoding = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private _src = '';

    constructor() {
      createdImages.push(this);
    }

    get src(): string {
      return this._src;
    }

    set src(value: string) {
      this._src = value;
    }
  }

  (globalThis as Record<string, unknown>).document = {
    createElement(tag: string) {
      if (tag === 'canvas') {
        return createFakeCanvas(() => {
          createdTerrainCanvases += 1;
        });
      }
      return {};
    },
  };
  (globalThis as Record<string, unknown>).Image = MockImage;

  t.after(() => {
    if (prevDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = prevDocument;
    }
    if (prevImage === undefined) {
      delete (globalThis as Record<string, unknown>).Image;
    } else {
      (globalThis as Record<string, unknown>).Image = prevImage;
    }
  });

  return {
    createdImages,
    getCreatedTerrainCanvases: () => createdTerrainCanvases,
  };
}

test('computeDynamicCacheLimit and pruneLruCache protect visible keys and keep visible headroom', () => {
  assert.equal(
    computeDynamicCacheLimit(WORLD_TILE_CACHE_BASE_MAX, 40),
    WORLD_TILE_CACHE_BASE_MAX,
  );
  assert.equal(
    computeDynamicCacheLimit(WORLD_TILE_CACHE_BASE_MAX, WORLD_TILE_CACHE_BASE_MAX + 30),
    WORLD_TILE_CACHE_BASE_MAX + 30 + WORLD_CACHE_VISIBLE_HEADROOM,
  );

  const cache = new Map<string, number>();
  for (let i = 0; i < 10; i++) {
    cache.set(`k${i}`, i);
  }
  // Protect the oldest 4 keys and prune down to limit 5
  const protectedKeys = new Set(['k0', 'k1', 'k2', 'k3']);
  const removed = pruneLruCache(cache, 5, protectedKeys);
  assert.equal(removed, 5);
  assert.equal(cache.size, 5);
  for (const key of protectedKeys) {
    assert.ok(cache.has(key), `protected key ${key} must not be evicted`);
  }
  assert.ok(cache.has('k9'), 'newest non-protected key should be retained');
  assert.ok(!cache.has('k4'), 'oldest non-protected key should be evicted first');

  // Even when protected set itself exceeds limit, protected keys are never evicted
  const allProtected = new Set(['k0', 'k1', 'k2', 'k3', 'k9']);
  assert.equal(pruneLruCache(cache, 2, allProtected), 0);
  assert.equal(cache.size, 5);
});

test('resolveWorldMapLod degrades PNG fetches and terrain canvases on small cellPx or huge viewports', () => {
  const belowThreshold = resolveWorldMapLod(WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX - 1, 50);
  assert.equal(belowThreshold.isOverview, true);
  assert.equal(belowThreshold.allowRemotePngTiles, false);
  assert.equal(belowThreshold.allowTerrainCanvas, false);

  const normalDetail = resolveWorldMapLod(
    WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX,
    WORLD_PNG_TILE_MAX_VISIBLE_ROOMS,
  );
  assert.equal(normalDetail.isOverview, false);
  assert.equal(normalDetail.allowRemotePngTiles, true);
  assert.equal(normalDetail.allowTerrainCanvas, true);

  const manyRoomsNoPng = resolveWorldMapLod(
    WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX + 10,
    WORLD_PNG_TILE_MAX_VISIBLE_ROOMS + 1,
  );
  assert.equal(manyRoomsNoPng.isOverview, false);
  assert.equal(manyRoomsNoPng.allowRemotePngTiles, false);
  assert.equal(manyRoomsNoPng.allowTerrainCanvas, true);

  const extremeViewport = resolveWorldMapLod(
    WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX + 20,
    WORLD_TERRAIN_CANVAS_MAX_VISIBLE_ROOMS + 1,
  );
  assert.equal(extremeViewport.isOverview, true);
  assert.equal(extremeViewport.allowRemotePngTiles, false);
  assert.equal(extremeViewport.allowTerrainCanvas, false);
});

test('WorldMapRenderer never evicts visible PNG tiles or enters onload redraw thrashing when visible rooms exceed base cache max', t => {
  const {createdImages} = installFakeDom(t);

  let assetLoadedCount = 0;
  const renderer = new WorldMapRenderer({
    canvas: createFakeCanvas(),
    onAssetLoaded: () => {
      assetLoadedCount += 1;
    },
    tileCacheBaseMax: 12,
    pngTileMaxVisibleRooms: 80,
  });

  const bounds = getWorldBoundsFromSize(122);
  renderer.initWorld({
    shard: 'shard0',
    bounds,
    serverUrl: 'https://screeps.com',
    authMode: 'live',
    currentUserId: null,
    displayMode: 'owner0',
    tileBaseUrl: 'https://tiles.example.test/map/{shard}/{room}.png',
  });

  // 500x400 viewport at cellPx=80 -> 7x6 = 42 on-screen rooms (well above tileCacheBaseMax=12)
  const viewport = {width: 500, height: 400};
  const cameraA = {offsetX: 0, offsetY: 0, cellPx: 80};
  renderer.render({
    viewport,
    dpr: 1,
    camera: cameraA,
    focusedRoom: null,
    liveStageVisible: false,
  });

  const firstFrameImageCount = createdImages.length;
  assert.ok(firstFrameImageCount > 12, `expected > 12 visible tiles, got ${firstFrameImageCount}`);
  assert.equal(renderer.getCacheSizes().tiles, firstFrameImageCount);

  // Simulate every tile finishing load and triggering a re-render (the exact loop that previously thrashed)
  for (const img of [...createdImages]) {
    img.onload?.();
    renderer.render({
      viewport,
      dpr: 1,
      camera: cameraA,
      focusedRoom: null,
      liveStageVisible: false,
    });
  }

  assert.equal(assetLoadedCount, firstFrameImageCount);
  assert.equal(
    createdImages.length,
    firstFrameImageCount,
    're-rendering after onload must NOT re-request any visible tile',
  );
  assert.equal(renderer.getCacheSizes().tiles, firstFrameImageCount);

  // Pan far away twice to push old off-screen tiles beyond visibleCount + headroom
  const cameraB = {offsetX: -1600, offsetY: 0, cellPx: 80};
  renderer.render({
    viewport,
    dpr: 1,
    camera: cameraB,
    focusedRoom: null,
    liveStageVisible: false,
  });
  const cameraC = {offsetX: -3200, offsetY: 0, cellPx: 80};
  renderer.render({
    viewport,
    dpr: 1,
    camera: cameraC,
    focusedRoom: null,
    liveStageVisible: false,
  });

  const expectedMaxAfterPrune = computeDynamicCacheLimit(12, firstFrameImageCount);
  assert.ok(
    renderer.getCacheSizes().tiles <= expectedMaxAfterPrune,
    `off-screen tiles should prune down to dynamic cap ${expectedMaxAfterPrune}, got ${renderer.getCacheSizes().tiles}`,
  );
  const countBeforeRepeatC = createdImages.length;
  renderer.render({
    viewport,
    dpr: 1,
    camera: cameraC,
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(
    createdImages.length,
    countBeforeRepeatC,
    'currently visible tiles in cameraC must survive post-render pruning',
  );
});

test('WorldMapRenderer degrades PNG fetches on large viewports and dynamically protects >240 terrain canvases', t => {
  const {createdImages, getCreatedTerrainCanvases} = installFakeDom(t);

  const renderer = new WorldMapRenderer({
    canvas: createFakeCanvas(),
    onAssetLoaded: () => {},
  });

  const bounds = getWorldBoundsFromSize(122);
  renderer.initWorld({
    shard: 'shard0',
    bounds,
    serverUrl: 'https://screeps.com',
    authMode: 'live',
    currentUserId: null,
    displayMode: 'owner0',
    tileBaseUrl: 'https://tiles.example.test/map/{shard}/{room}.png',
  });

  // 1000x700 at cellPx=50 -> 20x14 = 280 visible rooms (>240 terrain base max, >160 PNG cap, <=360 terrain cap)
  const viewport = {width: 1000, height: 700};
  const camera = {offsetX: 0, offsetY: 0, cellPx: 50};
  const encodedTerrain = '0'.repeat(2500);

  // First render gives us the visible room list to populate terrain data
  const win = renderer.render({
    viewport,
    dpr: 1,
    camera,
    focusedRoom: null,
    liveStageVisible: false,
  });
  const terrains: Record<string, string> = {};
  for (const roomName of win.rooms) {
    terrains[roomName] = encodedTerrain;
  }
  renderer.applyWorldData({terrains});

  renderer.render({
    viewport,
    dpr: 1,
    camera,
    focusedRoom: null,
    liveStageVisible: false,
  });

  // Must NOT initiate hundreds of concurrent PNG requests when visible rooms > WORLD_PNG_TILE_MAX_VISIBLE_ROOMS
  assert.equal(createdImages.length, 0);

  const builtOnFirstTerrainFrame = getCreatedTerrainCanvases();
  assert.ok(
    builtOnFirstTerrainFrame > WORLD_TERRAIN_CANVAS_CACHE_BASE_MAX,
    `expected > ${WORLD_TERRAIN_CANVAS_CACHE_BASE_MAX} visible terrain canvases, got ${builtOnFirstTerrainFrame}`,
  );
  assert.equal(renderer.getCacheSizes().terrains, builtOnFirstTerrainFrame);

  // Rendering the same frame again must hit 100% cache with zero rebuilds
  renderer.render({
    viewport,
    dpr: 1,
    camera,
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(getCreatedTerrainCanvases(), builtOnFirstTerrainFrame);

  // Below overview threshold (< 44px), neither PNGs nor new terrain canvases should be created
  renderer.clearShardData();
  renderer.applyWorldData({terrains});
  const beforeOverviewCanvases = getCreatedTerrainCanvases();
  renderer.render({
    viewport: {width: 390, height: 844},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX - 2},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(createdImages.length, 0);
  assert.equal(getCreatedTerrainCanvases(), beforeOverviewCanvases);
});

test('mergePendingSeamlessFrame preserves forceRoomReset, isReset, and initial terrain across cold-start same-room updates', () => {
  const terrainEncoded = '1'.repeat(50) + '0'.repeat(2450);
  const terrainObjects: TerrainTileObject[] = [{type: 'wall', x: 0, y: 0, room: 'W14N23'}];
  const initialUsers = {
    u1: {_id: 'u1', username: 'Alice', color: '#38BDF8'},
  };

  const firstFrame: RoomFramePayload = {
    roomName: 'W14N23',
    shard: 'shard0',
    terrainEncoded,
    terrainObjects,
    users: initialUsers,
    objects: [{_id: 'c1', type: 'creep', x: 10, y: 10}],
    gameTime: 5000,
    isReset: true,
    layerOptions: {visuals: true, grid: true},
  };

  const pending1 = mergePendingSeamlessFrame(null, firstFrame, true, {
    defaultShard: 'shard0',
    defaultRoomName: 'W14N23',
  });
  assert.equal(pending1.forceRoomReset, true);
  assert.equal(pending1.payload.isReset, true);
  assert.equal(pending1.payload.terrainEncoded, terrainEncoded);

  // Subsequent delta updateFrame arrives during WebGL cold start with different casing,
  // omitted shard/users, null terrainEncoded, empty terrainObjects, and forceRoomReset=false
  const deltaUpdate: RoomFramePayload = {
    roomName: ' w14n23 ',
    terrainEncoded: null,
    terrainObjects: [],
    objects: [{_id: 'c1', type: 'creep', x: 11, y: 10}],
    gameTime: 5001,
    isReset: false,
    layerOptions: {labels: false},
  };

  const pending2 = mergePendingSeamlessFrame(pending1, deltaUpdate, false, {
    defaultShard: 'shard0',
    defaultRoomName: 'W14N23',
  });

  assert.equal(pending2.forceRoomReset, true);
  assert.equal(pending2.payload.isReset, true);
  assert.equal(pending2.payload.terrainEncoded, terrainEncoded);
  assert.deepEqual(pending2.payload.terrainObjects, terrainObjects);
  assert.deepEqual(pending2.payload.users, initialUsers);
  assert.deepEqual(pending2.payload.objects, [{_id: 'c1', type: 'creep', x: 11, y: 10}]);
  assert.equal(pending2.payload.gameTime, 5001);
  assert.deepEqual(pending2.payload.layerOptions, {visuals: true, grid: true, labels: false});

  // Third frame still retains reset & terrain while updating live objects
  const pending3 = mergePendingSeamlessFrame(
    pending2,
    {
      roomName: 'W14N23',
      shard: ' shard0 ',
      objects: [{_id: 'c1', type: 'creep', x: 12, y: 10}],
      gameTime: 5002,
    },
    false,
    {defaultShard: 'shard0', defaultRoomName: 'W14N23'},
  );
  assert.equal(pending3.forceRoomReset, true);
  assert.equal(pending3.payload.isReset, true);
  assert.equal(pending3.payload.terrainEncoded, terrainEncoded);
  assert.deepEqual(pending3.payload.terrainObjects, terrainObjects);
  assert.equal(pending3.payload.gameTime, 5002);
});

test('mergePendingSeamlessFrame does not leak reset flags or terrain across different rooms or shards', () => {
  const terrainA = '1'.repeat(2500);
  const terrainB = '2'.repeat(2500);

  const pendingA = mergePendingSeamlessFrame(
    null,
    {
      roomName: 'W14N23',
      shard: 'shard0',
      terrainEncoded: terrainA,
      isReset: true,
    },
    true,
    {defaultShard: 'shard0', defaultRoomName: 'W14N23'},
  );

  // Different room on same shard -> must replace cleanly
  const differentRoom = mergePendingSeamlessFrame(
    pendingA,
    {
      roomName: 'W13N23',
      shard: 'shard0',
      objects: [{_id: 'b1', type: 'creep', x: 5, y: 5}],
      isReset: false,
    },
    false,
    {defaultShard: 'shard0', defaultRoomName: 'W13N23'},
  );
  assert.equal(differentRoom.forceRoomReset, false);
  assert.equal(differentRoom.payload.isReset, false);
  assert.equal(differentRoom.payload.terrainEncoded, undefined);

  // Different shard with same roomName -> must replace cleanly
  const differentShard = mergePendingSeamlessFrame(
    pendingA,
    {
      roomName: 'W14N23',
      shard: 'shard1',
      objects: [{_id: 's1', type: 'creep', x: 8, y: 8}],
    },
    false,
    {defaultShard: 'shard1', defaultRoomName: 'W14N23'},
  );
  assert.equal(differentShard.forceRoomReset, false);
  assert.equal(differentShard.payload.terrainEncoded, undefined);

  // Same room with a newer valid terrain replaces old terrain while preserving forceRoomReset
  const updatedTerrain = mergePendingSeamlessFrame(
    pendingA,
    {
      roomName: 'W14N23',
      shard: 'shard0',
      terrainEncoded: terrainB,
    },
    false,
    {defaultShard: 'shard0', defaultRoomName: 'W14N23'},
  );
  assert.equal(updatedTerrain.forceRoomReset, true);
  assert.equal(updatedTerrain.payload.isReset, true);
  assert.equal(updatedTerrain.payload.terrainEncoded, terrainB);
});
