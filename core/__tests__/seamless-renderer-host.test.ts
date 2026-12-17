import assert from 'node:assert/strict';
import test from 'node:test';

import type {RoomMap2Data} from '../room-map2.ts';
import {getWorldBoundsFromSize} from '../world-coords.ts';
import {
  mergePendingSeamlessFrame,
  type RoomFramePayload,
  type TerrainTileObject,
} from '../../renderer-web/seamless-pending-frame.ts';
import {
  buildRoomSkinCacheKey,
  canScheduleTileEntry,
  computeDynamicCacheLimit,
  evaluateTileFailureTransition,
  hasLandscapeSkin,
  isRoomMap2CacheEntryValid,
  planTileLoadQueue,
  pruneLruCache,
  resolveOfficialClaimableMaskFill,
  resolveOwnerModeCellTint,
  resolveRoomSkinPalette,
  resolveRoomZoneKind,
  resolveSafeModeFrameGeometry,
  resolveWorldMapDpr,
  resolveWorldMapLod,
  resolveWorldZoneOverlayFill,
  WORLD_CACHE_VISIBLE_HEADROOM,
  WORLD_GRAFFITI_MIN_CELL_PX,
  WORLD_GRID_LINE_COLOR,
  WORLD_GRID_LINE_MIN_CELL_PX,
  WORLD_MAP_MAX_DPR,
  WORLD_OVERVIEW_MAX_VISIBLE_ROOMS,
  WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX,
  WORLD_PNG_TILE_MAX_VISIBLE_ROOMS,
  WORLD_ROOM_LABEL_MIN_CELL_PX,
  WORLD_ROOM_MAP2_CANVAS_CACHE_BASE_MAX,
  WORLD_ROOM_RCL_MIN_CELL_PX,
  WORLD_TERRAIN_CANVAS_CACHE_BASE_MAX,
  WORLD_TERRAIN_CANVAS_MAX_VISIBLE_ROOMS,
  WORLD_TILE_CACHE_BASE_MAX,
  WORLD_TILE_FAILURE_COOLDOWN_MS,
  WORLD_TILE_MAX_CONCURRENT_LOADS,
  WORLD_TILE_MAX_RETRIES,
  WORLD_TILE_RETRY_DELAYS_MS,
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
    translate: noop,
    rotate: noop,
    scale: noop,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    rect: noop,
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
    measureText: () => ({width: 24, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2}),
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

test('resolveWorldMapLod keeps PNG tiles and terrain canvases consistent without half-terrain splits', () => {
  assert.equal(WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX, 18);
  assert.equal(WORLD_OVERVIEW_MAX_VISIBLE_ROOMS, 450);

  const belowThreshold = resolveWorldMapLod(WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX - 1, 50);
  assert.equal(belowThreshold.isOverview, true);
  assert.equal(belowThreshold.allowRemotePngTiles, false);
  assert.equal(belowThreshold.allowTerrainCanvas, false);

  // Mid-far zoom (e.g. 180~450 rooms) must allow BOTH PNG tiles and fallback terrain canvases
  const midFarDetail = resolveWorldMapLod(24, 200);
  assert.equal(midFarDetail.isOverview, false);
  assert.equal(midFarDetail.allowRemotePngTiles, true);
  assert.equal(midFarDetail.allowTerrainCanvas, true);

  const atMaxRooms = resolveWorldMapLod(
    WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX,
    WORLD_OVERVIEW_MAX_VISIBLE_ROOMS,
  );
  assert.equal(atMaxRooms.isOverview, false);
  assert.equal(atMaxRooms.allowRemotePngTiles, true);
  assert.equal(atMaxRooms.allowTerrainCanvas, true);

  // Over max visible rooms enters unified macro overview (both disabled together)
  const extremeViewport = resolveWorldMapLod(
    WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX + 20,
    WORLD_OVERVIEW_MAX_VISIBLE_ROOMS + 1,
  );
  assert.equal(extremeViewport.isOverview, true);
  assert.equal(extremeViewport.allowRemotePngTiles, false);
  assert.equal(extremeViewport.allowTerrainCanvas, false);
});

test('WorldMapRenderer queues PNG tiles by viewport center with concurrency cap and never evicts visible tiles', t => {
  const {createdImages} = installFakeDom(t);

  let assetLoadedCount = 0;
  const renderer = new WorldMapRenderer({
    canvas: createFakeCanvas(),
    onAssetLoaded: () => {
      assetLoadedCount += 1;
    },
    tileCacheBaseMax: 12,
    pngTileMaxVisibleRooms: 80,
    tileMaxConcurrentLoads: WORLD_TILE_MAX_CONCURRENT_LOADS,
  });
  t.after(() => renderer.destroy());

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

  // 500x400 viewport at cellPx=80 -> 7x6 = 42 on-screen rooms (> tileMaxConcurrentLoads=14, > tileCacheBaseMax=12)
  const viewport = {width: 500, height: 400};
  const cameraA = {offsetX: 0, offsetY: 0, cellPx: 80};
  renderer.render({
    viewport,
    dpr: 1,
    camera: cameraA,
    focusedRoom: null,
    liveStageVisible: false,
  });

  // Concurrency cap limits simultaneous in-flight PNG requests on first frame
  assert.equal(createdImages.length, WORLD_TILE_MAX_CONCURRENT_LOADS);
  assert.equal(renderer.getTileLoaderStats().inFlight, WORLD_TILE_MAX_CONCURRENT_LOADS);
  assert.ok(renderer.getTileLoaderStats().queued > 0);
  // First requested tile must be near viewport center (250, 200) -> E3S2
  assert.ok(
    createdImages[0].src.endsWith('/E3S2.png'),
    `expected viewport center tile E3S2 first, got ${createdImages[0].src}`,
  );

  // Drain all queued images as each onload finishes; queue auto-pumps until all 42 visible rooms load
  let processed = 0;
  while (processed < createdImages.length) {
    const img = createdImages[processed];
    processed += 1;
    img.onload?.();
    renderer.render({
      viewport,
      dpr: 1,
      camera: cameraA,
      focusedRoom: null,
      liveStageVisible: false,
    });
  }

  const totalVisibleTiles = processed;
  assert.ok(totalVisibleTiles > WORLD_TILE_MAX_CONCURRENT_LOADS, `expected > 14 total visible tiles, got ${totalVisibleTiles}`);
  assert.equal(assetLoadedCount, totalVisibleTiles);
  assert.equal(renderer.getTileLoaderStats().inFlight, 0);
  assert.equal(renderer.getTileLoaderStats().queued, 0);
  assert.equal(renderer.getCacheSizes().tiles, totalVisibleTiles);

  // Additional render on same camera must NOT re-request any visible tile
  renderer.render({
    viewport,
    dpr: 1,
    camera: cameraA,
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(createdImages.length, totalVisibleTiles);

  // Pan far away repeatedly and drain to push old off-screen tiles beyond visibleCount + headroom
  for (const offsetX of [-1600, -3200, -4800]) {
    const cam = {offsetX, offsetY: 0, cellPx: 80};
    renderer.render({
      viewport,
      dpr: 1,
      camera: cam,
      focusedRoom: null,
      liveStageVisible: false,
    });
    while (processed < createdImages.length) {
      const img = createdImages[processed];
      processed += 1;
      img.onload?.();
    }
    renderer.render({
      viewport,
      dpr: 1,
      camera: cam,
      focusedRoom: null,
      liveStageVisible: false,
    });
  }

  const expectedMaxAfterPrune = computeDynamicCacheLimit(12, totalVisibleTiles);
  assert.ok(
    renderer.getCacheSizes().tiles <= expectedMaxAfterPrune,
    `off-screen tiles should prune down to dynamic cap ${expectedMaxAfterPrune}, got ${renderer.getCacheSizes().tiles}`,
  );
  const countBeforeRepeatC = createdImages.length;
  renderer.render({
    viewport,
    dpr: 1,
    camera: {offsetX: -4800, offsetY: 0, cellPx: 80},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(
    createdImages.length,
    countBeforeRepeatC,
    'currently visible tiles in final camera must survive post-render pruning',
  );
});

test('WorldMapRenderer supports 280-room viewports with throttled PNGs + terrain canvases and cleanly enters macro overview on huge viewports', t => {
  const {createdImages, getCreatedTerrainCanvases} = installFakeDom(t);

  const renderer = new WorldMapRenderer({
    canvas: createFakeCanvas(),
    onAssetLoaded: () => {},
  });
  t.after(() => renderer.destroy());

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

  // 1000x700 at cellPx=50 -> 20x14 = 280 visible rooms (<=450 max, still terrain-visible LOD!)
  const viewport = {width: 1000, height: 700};
  const camera = {offsetX: 0, offsetY: 0, cellPx: 50};
  const encodedTerrain = '0'.repeat(2500);

  const win = renderer.render({
    viewport,
    dpr: 1,
    camera,
    focusedRoom: null,
    liveStageVisible: false,
  });

  // PNG fetches ARE allowed at 280 rooms (no half-terrain cutoff at 160), bounded by concurrency limit
  assert.equal(createdImages.length, WORLD_TILE_MAX_CONCURRENT_LOADS);

  // Supplying fallback terrains lets unloaded rooms immediately draw 50x50 terrain canvases while PNGs stream in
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

  const builtOnFirstTerrainFrame = getCreatedTerrainCanvases();
  assert.ok(builtOnFirstTerrainFrame >= 280, `expected >= 280 terrain canvases, got ${builtOnFirstTerrainFrame}`);
  assert.equal(renderer.getCacheSizes().terrains, builtOnFirstTerrainFrame);

  // Rendering the same frame again hits 100% cache with zero rebuilds
  renderer.render({
    viewport,
    dpr: 1,
    camera,
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(getCreatedTerrainCanvases(), builtOnFirstTerrainFrame);

  // Below overview threshold (< 18px) or > 450 rooms: unified macro overview (zero new PNGs or terrain canvases)
  renderer.clearShardData();
  renderer.applyWorldData({terrains});
  const countBeforeOverview = createdImages.length;
  const beforeOverviewCanvases = getCreatedTerrainCanvases();
  renderer.render({
    viewport: {width: 390, height: 844},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX - 1},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(createdImages.length, countBeforeOverview);
  assert.equal(getCreatedTerrainCanvases(), beforeOverviewCanvases);
  assert.equal(renderer.getTileLoaderStats().queued, 0);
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
    layerOptions: {showMySpawnNames: false},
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
  assert.deepEqual(pending2.payload.layerOptions, {visuals: true, grid: true, showMySpawnNames: false});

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

test('resolveWorldMapDpr and WorldMapRenderer.render scale 2D world canvas up to 3x per maxDpr and disable tile smoothing at >=150 physical px', t => {
  const {createdImages} = installFakeDom(t);

  assert.equal(WORLD_MAP_MAX_DPR, 3);
  assert.equal(resolveWorldMapDpr(0), 1);
  assert.equal(resolveWorldMapDpr(-2), 1);
  assert.equal(resolveWorldMapDpr(Number.NaN), 1);
  assert.equal(resolveWorldMapDpr(1), 1);
  assert.equal(resolveWorldMapDpr(1.5), 1.5);
  assert.equal(resolveWorldMapDpr(2), 2);
  assert.equal(resolveWorldMapDpr(3), 3);
  assert.equal(resolveWorldMapDpr(4), 3);
  assert.equal(resolveWorldMapDpr(3, 2), 2);
  assert.equal(resolveWorldMapDpr(3, 1), 1);

  let lastTransform: number[] | null = null;
  const tileSmoothingStates: boolean[] = [];
  const mainCanvas = createFakeCanvas();
  const mainCtx = mainCanvas.getContext('2d')!;
  mainCtx.setTransform = ((...args: number[]) => {
    lastTransform = args;
  }) as unknown as CanvasRenderingContext2D['setTransform'];
  mainCtx.drawImage = (() => {
    tileSmoothingStates.push(mainCtx.imageSmoothingEnabled);
  }) as unknown as CanvasRenderingContext2D['drawImage'];

  const renderer = new WorldMapRenderer({
    canvas: mainCanvas,
    onAssetLoaded: () => {},
  });
  renderer.initWorld({
    shard: 'shard0',
    bounds: getWorldBoundsFromSize(20),
    currentUserId: null,
    displayMode: 'owner0',
    tileBaseUrl: 'https://tiles.example.test/map/{shard}/{room}.png',
  });

  // 1) maxDpr 3 on 3x screen renders backing canvas at 3x
  renderer.render({
    viewport: {width: 390, height: 844},
    dpr: 3,
    camera: {offsetX: 0, offsetY: 0, cellPx: 88},
    focusedRoom: null,
    liveStageVisible: false,
    maxDpr: 3,
  });

  assert.equal(mainCanvas.width, 390 * 3);
  assert.equal(mainCanvas.height, 844 * 3);
  assert.equal(mainCanvas.style.width, '390px');
  assert.equal(mainCanvas.style.height, '844px');
  assert.deepEqual(lastTransform, [3, 0, 0, 3, 0, 0]);

  // Mark tiles loaded and re-render at cellPx=88:
  // - At 3x (88*3 = 264 >= 150 physical px), tile smoothing is OFF for sharp pixel edges
  // - At 1x (88*1 = 88 < 150 physical px), tile smoothing is ON for downscale anti-aliasing
  for (const img of createdImages) {
    img.onload?.();
  }
  tileSmoothingStates.length = 0;
  renderer.render({
    viewport: {width: 200, height: 200},
    dpr: 3,
    camera: {offsetX: 0, offsetY: 0, cellPx: 88},
    focusedRoom: null,
    liveStageVisible: false,
    maxDpr: 3,
  });
  assert.ok(tileSmoothingStates.length > 0);
  assert.ok(tileSmoothingStates.every(s => s === false));

  // maxDpr 2 caps at 2x
  renderer.render({
    viewport: {width: 200, height: 200},
    dpr: 3,
    camera: {offsetX: 0, offsetY: 0, cellPx: 88},
    focusedRoom: null,
    liveStageVisible: false,
    maxDpr: 2,
  });
  assert.equal(mainCanvas.width, 200 * 2);
  assert.deepEqual(lastTransform, [2, 0, 0, 2, 0, 0]);

  // maxDpr 1 caps at 1x -> 88*1 < 150 -> smoothing enabled
  tileSmoothingStates.length = 0;
  renderer.render({
    viewport: {width: 200, height: 200},
    dpr: 3,
    camera: {offsetX: 0, offsetY: 0, cellPx: 88},
    focusedRoom: null,
    liveStageVisible: false,
    maxDpr: 1,
  });
  assert.equal(mainCanvas.width, 200);
  assert.deepEqual(lastTransform, [1, 0, 0, 1, 0, 0]);
  assert.ok(tileSmoothingStates.length > 0);
  assert.ok(tileSmoothingStates.every(s => s === true));
});

test('WorldMapRenderer caches 50x50 roomMap2 offscreen canvases, invalidates on data/user change, and applies dynamic LRU', t => {
  const {getCreatedTerrainCanvases: getCreatedOffscreenCanvases} = installFakeDom(t);

  const drawImageCalls: Array<{
    image: unknown;
    dx: number;
    dy: number;
    dw: number;
    dh: number;
    smoothing: boolean;
  }> = [];
  const mainCanvas = createFakeCanvas();
  const mainCtx = mainCanvas.getContext('2d')!;
  mainCtx.drawImage = ((image: unknown, dx: number, dy: number, dw: number, dh: number) => {
    drawImageCalls.push({image, dx, dy, dw, dh, smoothing: mainCtx.imageSmoothingEnabled});
  }) as unknown as CanvasRenderingContext2D['drawImage'];

  const renderer = new WorldMapRenderer({
    canvas: mainCanvas,
    onAssetLoaded: () => {},
    roomMap2CanvasCacheBaseMax: 10,
  });
  const bounds = getWorldBoundsFromSize(122);
  renderer.initWorld({
    shard: 'shard0',
    bounds,
    currentUserId: 'u1',
    displayMode: 'owner0',
    tileBaseUrl: null,
  });

  const makeMap2 = (x: number): RoomMap2Data => ({
    r: [[x, 10], [x + 1, 10]],
    w: [[20, 20]],
    s: [[12, 14]],
    m: [],
    k: [],
    p: [],
    pb: [],
    c: [[25, 25]],
    users: {u1: [[30, 30]], u2: [[31, 31]]},
  });

  // Pure cache entry validity checks
  const sampleDataA = makeMap2(5);
  const sampleDataB = makeMap2(6);
  assert.equal(
    isRoomMap2CacheEntryValid({data: sampleDataA, currentUserId: 'u1'}, sampleDataA, 'u1'),
    true,
  );
  assert.equal(
    isRoomMap2CacheEntryValid({data: sampleDataA, currentUserId: 'u1'}, sampleDataB, 'u1'),
    false,
  );
  assert.equal(
    isRoomMap2CacheEntryValid({data: sampleDataA, currentUserId: 'u1'}, sampleDataA, 'u2'),
    false,
  );
  assert.equal(isRoomMap2CacheEntryValid(undefined, sampleDataA, 'u1'), false);

  const viewport = {width: 400, height: 300};
  const cameraA = {offsetX: 0, offsetY: 0, cellPx: 100};
  const winA = renderer.render({
    viewport,
    dpr: 1,
    camera: cameraA,
    focusedRoom: null,
    liveStageVisible: false,
  });

  const roomMap2Batch: Record<string, RoomMap2Data> = {};
  for (const roomName of winA.rooms) {
    roomMap2Batch[roomName] = makeMap2(5);
  }
  renderer.applyWorldData({roomMap2: roomMap2Batch});

  // Frame 1: builds offscreen 50x50 canvases for visible rooms and draws via drawImage with smoothing=false
  const beforeBuild = getCreatedOffscreenCanvases();
  drawImageCalls.length = 0;
  renderer.render({
    viewport,
    dpr: 1,
    camera: cameraA,
    focusedRoom: null,
    liveStageVisible: false,
  });
  const builtCount = getCreatedOffscreenCanvases() - beforeBuild;
  assert.ok(builtCount > 0, 'expected roomMap2 offscreen canvases to be built');
  assert.equal(renderer.getCacheSizes().roomMap2, builtCount);
  assert.equal(drawImageCalls.length, builtCount);
  for (const call of drawImageCalls) {
    assert.equal(call.smoothing, false, 'roomMap2 drawImage must disable smoothing for crisp pixels');
    assert.equal((call.image as HTMLCanvasElement).width, 50);
    assert.equal((call.image as HTMLCanvasElement).height, 50);
  }

  // Frame 2 with identical data and user: 100% cache hit, zero new offscreen canvases
  const afterFirstFrame = getCreatedOffscreenCanvases();
  renderer.render({
    viewport,
    dpr: 1,
    camera: cameraA,
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(getCreatedOffscreenCanvases(), afterFirstFrame);

  // Updating 1 visible room with a new RoomMap2Data object rebuilds ONLY that 1 room
  const targetRoom = winA.rooms.find(r => r === 'E0S0') ?? winA.rooms[0];
  renderer.applyWorldData({roomMap2: {[targetRoom]: makeMap2(8)}});
  renderer.render({
    viewport,
    dpr: 1,
    camera: cameraA,
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(getCreatedOffscreenCanvases(), afterFirstFrame + 1);

  // Changing currentUserId invalidates cached roomMap2 canvases so own/other colors update
  const beforeUserChange = getCreatedOffscreenCanvases();
  renderer.applyWorldData({currentUserId: 'u2'});
  renderer.render({
    viewport,
    dpr: 1,
    camera: cameraA,
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(getCreatedOffscreenCanvases() - beforeUserChange, builtCount);

  // Dynamic LRU eviction when panning across many rooms (protects visible rooms, bounds off-screen)
  const manyViewport = {width: 400, height: 300};
  for (let shift = 1; shift <= 15; shift++) {
    const cam = {offsetX: -shift * 500, offsetY: 0, cellPx: 100};
    const w = renderer.render({
      viewport: manyViewport,
      dpr: 1,
      camera: cam,
      focusedRoom: null,
      liveStageVisible: false,
    });
    const batch: Record<string, RoomMap2Data> = {};
    for (const roomName of w.rooms) {
      batch[roomName] = makeMap2(shift % 20);
    }
    renderer.applyWorldData({roomMap2: batch});
    renderer.render({
      viewport: manyViewport,
      dpr: 1,
      camera: cam,
      focusedRoom: null,
      liveStageVisible: false,
    });
  }
  const expectedCap = computeDynamicCacheLimit(10, builtCount);
  assert.ok(
    renderer.getCacheSizes().roomMap2 <= expectedCap,
    `roomMap2 cache should prune to <= ${expectedCap}, got ${renderer.getCacheSizes().roomMap2}`,
  );
  assert.ok(WORLD_ROOM_MAP2_CANVAS_CACHE_BASE_MAX >= 240);

  // resetShardData / shard switch clears roomMap2CanvasCache completely
  renderer.applyWorldData({resetShardData: true});
  assert.equal(renderer.getCacheSizes().roomMap2, 0);
});

test('WorldMapRenderer clears tileCache on tileBaseUrl change and resolves shard-suffixed seasonal S3 URLs without duplicating shard', t => {
  installFakeDom(t);
  const mainCanvas = createFakeCanvas();
  const requestedSrcs: string[] = [];
  const prevImage = (globalThis as any).Image;
  (globalThis as any).Image = class {
    decoding = 'async';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(val: string) {
      requestedSrcs.push(val);
    }
  };
  t.after(() => {
    (globalThis as any).Image = prevImage;
  });

  let assetLoadedCalls = 0;
  const renderer = new WorldMapRenderer({
    canvas: mainCanvas,
    onAssetLoaded: () => {
      assetLoadedCalls += 1;
    },
  });
  const bounds = getWorldBoundsFromSize(122);
  renderer.initWorld({
    shard: 'shardSeason',
    bounds,
    serverUrl: 'https://screeps.com/season',
    authMode: 'live',
    currentUserId: null,
    displayMode: 'owner0',
    tileBaseUrl: null,
  });

  const viewport = {width: 240, height: 240};
  const camera = {offsetX: 0, offsetY: 0, cellPx: 120};

  // Before /api/version resolves, tileBaseUrl is null -> zero tile fetches (never hits stale CloudFront)
  renderer.render({viewport, dpr: 1, camera, focusedRoom: null, liveStageVisible: false});
  assert.equal(requestedSrcs.length, 0);
  assert.equal(renderer.getCacheSizes().tiles, 0);

  // /api/version resolves Season 12 dynamic base URL -> triggers onAssetLoaded and fetches S3 tiles cleanly
  renderer.applyWorldData({
    tileBaseUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/shardSeason',
  });
  assert.equal(assetLoadedCalls, 1);

  renderer.render({viewport, dpr: 1, camera, focusedRoom: null, liveStageVisible: false});
  assert.ok(requestedSrcs.length > 0, 'expected seasonal S3 tile image fetches');
  for (const url of requestedSrcs) {
    assert.ok(
      url.startsWith('https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/shardSeason/'),
      `unexpected tile URL: ${url}`,
    );
    assert.equal(
      url.includes('/shardSeason/shardSeason/'),
      false,
      `must not duplicate shard segment: ${url}`,
    );
  }
  assert.ok(renderer.getCacheSizes().tiles > 0);

  // Switching tileBaseUrl again (e.g. season rollover) clears stale tileCache immediately
  renderer.applyWorldData({
    tileBaseUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season13/map/shardSeason',
  });
  assert.equal(renderer.getCacheSizes().tiles, 0);
  assert.equal(assetLoadedCalls, 2);
});

test('planTileLoadQueue, evaluateTileFailureTransition, and canScheduleTileEntry enforce priority, backoff, fallback, and cooldown', () => {
  const planned = planTileLoadQueue(
    [
      {roomName: 'FAR', distanceSq: 500},
      {roomName: 'NEAR', distanceSq: 10},
      {roomName: 'MID', distanceSq: 100},
      {roomName: 'MID2', distanceSq: 150},
    ],
    2,
    4,
  );
  assert.deepEqual(
    planned.startNow.map(c => c.roomName),
    ['NEAR', 'MID'],
  );
  assert.deepEqual(
    planned.queued.map(c => c.roomName),
    ['MID2', 'FAR'],
  );

  // First failure -> retry_wait +1500ms, no fallback yet
  const t1 = evaluateTileFailureTransition(0, 10_000);
  assert.equal(t1.status, 'retry_wait');
  assert.equal(t1.retryCount, 1);
  assert.equal(t1.delayMs, WORLD_TILE_RETRY_DELAYS_MS[0]);
  assert.equal(t1.nextRetryAt, 10_000 + WORLD_TILE_RETRY_DELAYS_MS[0]);
  assert.equal(t1.shouldTriggerFallback, false);

  // Second failure -> retry_wait +4000ms, no fallback yet
  const t2 = evaluateTileFailureTransition(t1.retryCount, 12_000);
  assert.equal(t2.status, 'retry_wait');
  assert.equal(t2.retryCount, 2);
  assert.equal(t2.delayMs, WORLD_TILE_RETRY_DELAYS_MS[1]);
  assert.equal(t2.shouldTriggerFallback, false);

  // Third failure (exhausted WORLD_TILE_MAX_RETRIES=2 retries) -> failed + 60s cooldown + trigger fallback
  assert.equal(WORLD_TILE_MAX_RETRIES, 2);
  const t3 = evaluateTileFailureTransition(t2.retryCount, 16_000);
  assert.equal(t3.status, 'failed');
  assert.equal(t3.retryCount, 3);
  assert.equal(t3.delayMs, WORLD_TILE_FAILURE_COOLDOWN_MS);
  assert.equal(t3.nextRetryAt, 16_000 + WORLD_TILE_FAILURE_COOLDOWN_MS);
  assert.equal(t3.shouldTriggerFallback, true);

  // Scheduling eligibility checks
  assert.equal(canScheduleTileEntry(undefined, 10_000), true);
  assert.equal(canScheduleTileEntry({status: 'loading', nextRetryAt: 0}, 10_000), false);
  assert.equal(canScheduleTileEntry({status: 'ready', nextRetryAt: 0}, 10_000), false);
  assert.equal(canScheduleTileEntry({status: 'retry_wait', nextRetryAt: 11_500}, 11_499), false);
  assert.equal(canScheduleTileEntry({status: 'retry_wait', nextRetryAt: 11_500}, 11_500), true);
  assert.equal(canScheduleTileEntry({status: 'failed', nextRetryAt: 76_000}, 75_999), false);
  assert.equal(canScheduleTileEntry({status: 'failed', nextRetryAt: 76_000}, 76_000), true);
});

test('WorldMapRenderer retries failed tiles with backoff, notifies onTileImageError after exhaustion, drops scrolled-out queue items, and recovers after cooldown', t => {
  const {createdImages} = installFakeDom(t);

  let fakeNow = 100_000;
  const tileErrors: Array<{roomName: string; shard: string}> = [];
  const renderer = new WorldMapRenderer({
    canvas: createFakeCanvas(),
    onAssetLoaded: () => {},
    onTileImageError: (roomName, shard) => {
      tileErrors.push({roomName, shard});
    },
    tileMaxConcurrentLoads: 2,
    tileMaxRetries: 2,
    tileRetryDelaysMs: [1500, 4000],
    tileFailureCooldownMs: 60_000,
    now: () => fakeNow,
  });
  t.after(() => renderer.destroy());

  renderer.initWorld({
    shard: 'shard0',
    bounds: getWorldBoundsFromSize(122),
    serverUrl: 'https://screeps.com',
    authMode: 'live',
    currentUserId: null,
    displayMode: 'owner0',
    tileBaseUrl: 'https://tiles.example.test/map/{shard}/{room}.png',
  });

  // Strictly 1-room viewport focusing E0S0 (rx=-5..95 covers 90x90 viewport without touching neighbors)
  const singleVp = {width: 90, height: 90};
  const singleCam = {offsetX: -5, offsetY: -5, cellPx: 100};
  renderer.render({viewport: singleVp, dpr: 1, camera: singleCam, focusedRoom: null, liveStageVisible: false});
  assert.equal(createdImages.length, 1);

  // Attempt 1 fails -> retry_wait (+1500ms), must NOT trigger fallback yet
  createdImages[0].onerror?.();
  assert.equal(tileErrors.length, 0);

  // Before 1500ms backoff elapses, re-rendering does NOT re-request
  fakeNow += 1000;
  renderer.render({viewport: singleVp, dpr: 1, camera: singleCam, focusedRoom: null, liveStageVisible: false});
  assert.equal(createdImages.length, 1);

  // After 1500ms backoff elapses -> Retry #1 fires
  fakeNow += 600;
  renderer.render({viewport: singleVp, dpr: 1, camera: singleCam, focusedRoom: null, liveStageVisible: false});
  assert.equal(createdImages.length, 2);

  // Retry #1 fails -> retry_wait (+4000ms), still no fallback
  createdImages[1].onerror?.();
  assert.equal(tileErrors.length, 0);

  // After 4000ms backoff elapses -> Retry #2 fires
  fakeNow += 4000;
  renderer.render({viewport: singleVp, dpr: 1, camera: singleCam, focusedRoom: null, liveStageVisible: false});
  assert.equal(createdImages.length, 3);

  // Retry #2 fails -> retries exhausted -> triggers onTileImageError ONCE and enters 60s cooldown
  createdImages[2].onerror?.();
  assert.deepEqual(tileErrors, [{roomName: 'E0S0', shard: 'shard0'}]);

  // Inside 60s cooldown -> re-render does NOT hammer CDN
  fakeNow += 30_000;
  renderer.render({viewport: singleVp, dpr: 1, camera: singleCam, focusedRoom: null, liveStageVisible: false});
  assert.equal(createdImages.length, 3);

  // After 60s cooldown expires -> allows re-attempt and recovers cleanly on onload
  fakeNow += 30_000;
  renderer.render({viewport: singleVp, dpr: 1, camera: singleCam, focusedRoom: null, liveStageVisible: false});
  assert.equal(createdImages.length, 4);
  createdImages[3].onload?.();
  assert.equal(tileErrors.length, 1);

  // Verify scrolled-out queued items are dropped when viewport pans away
  const panVp = {width: 390, height: 90}; // Strictly 4 rooms visible (E10S0..E13S0), concurrency=2 -> 2 inFlight + 2 queued
  renderer.render({
    viewport: panVp,
    dpr: 1,
    camera: {offsetX: -1005, offsetY: -5, cellPx: 100}, // E10S0..E13S0
    focusedRoom: null,
    liveStageVisible: false,
  });
  const countAfterPanA = createdImages.length;
  assert.equal(renderer.getTileLoaderStats().inFlight, 2);
  assert.equal(renderer.getTileLoaderStats().queued, 2);

  // Immediately pan far away to E30S0..E33S0 before first 2 finish -> old 2 queued items dropped
  renderer.render({
    viewport: panVp,
    dpr: 1,
    camera: {offsetX: -3005, offsetY: -5, cellPx: 100},
    focusedRoom: null,
    liveStageVisible: false,
  });
  // Finish the 2 old in-flight loads -> queue should now pull E30S0..E33S0, NOT the dropped E10..E13 rooms
  createdImages[countAfterPanA - 2].onload?.();
  createdImages[countAfterPanA - 1].onload?.();
  const newlyStarted = createdImages.slice(countAfterPanA).map(img => img.src);
  assert.equal(newlyStarted.length, 2);
  for (const src of newlyStarted) {
    assert.ok(
      /\/E3[0-3]S0\.png$/.test(src),
      `expected newly pumped tile from new viewport E30..E33S0, got ${src}`,
    );
  }
});

test('resolveSafeModeFrameGeometry scales lineWidth smoothly in [1, 3] px and returns null for tiny or invalid cells', () => {
  // Tiny or non-finite cells cannot fit a 2*inset frame -> null
  for (const invalidCellPx of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -10, 0, 1, 2]) {
    assert.equal(resolveSafeModeFrameGeometry(invalidCellPx), null);
  }

  // Far zoom (cellPx <= 50): 1px stroke inset by 1px to avoid grid line overlap
  assert.deepEqual(resolveSafeModeFrameGeometry(20), {
    strokeStyle: 'rgba(255, 232, 0, 0.22)',
    lineWidth: 1,
    inset: 1,
  });
  assert.deepEqual(resolveSafeModeFrameGeometry(50), {
    strokeStyle: 'rgba(255, 232, 0, 0.22)',
    lineWidth: 1,
    inset: 1,
  });

  // Mid zoom (50 < cellPx < 150): continuous transition
  assert.deepEqual(resolveSafeModeFrameGeometry(100), {
    strokeStyle: 'rgba(255, 232, 0, 0.22)',
    lineWidth: 2,
    inset: 1,
  });
  assert.deepEqual(resolveSafeModeFrameGeometry(125), {
    strokeStyle: 'rgba(255, 232, 0, 0.22)',
    lineWidth: 2.5,
    inset: 1.25,
  });

  // Close zoom (cellPx >= 150): capped at 3px stroke inset by 1.5px (flush to room edges)
  assert.deepEqual(resolveSafeModeFrameGeometry(150), {
    strokeStyle: 'rgba(255, 232, 0, 0.22)',
    lineWidth: 3,
    inset: 1.5,
  });
  assert.deepEqual(resolveSafeModeFrameGeometry(300), {
    strokeStyle: 'rgba(255, 232, 0, 0.22)',
    lineWidth: 3,
    inset: 1.5,
  });
});

test('resolveRoomZoneKind and resolveWorldZoneOverlayFill resolve full-cell translucent zone fills', () => {
  const nowMs = 1_700_000_000_000;
  const future = nowMs + 86_400_000;
  const past = nowMs - 1000;

  assert.equal(resolveRoomZoneKind({noviceUntil: future}, nowMs), 'novice');
  assert.equal(resolveRoomZoneKind({respawnUntil: future}, nowMs), 'respawn');
  assert.equal(resolveRoomZoneKind({noviceUntil: past, respawnUntil: past}, nowMs), null);
  assert.equal(resolveRoomZoneKind(undefined, nowMs), null);

  assert.equal(resolveWorldZoneOverlayFill('novice'), 'rgba(87, 255, 89, 0.10)');
  assert.equal(resolveWorldZoneOverlayFill('respawn'), 'rgba(0, 110, 255, 0.15)');
  assert.equal(resolveWorldZoneOverlayFill(null), null);
});

test('resolveOwnerModeCellTint keeps terrain-visible owner0 clean and applies soft tint only in macro overview', () => {
  const claimedOwned = {ownerUserId: 'u1', ownerLevel: 5, isClaimed: true};
  // Terrain-visible (non-overview): ZERO muddy overlays on highway, center, sk, or player rooms
  assert.equal(resolveOwnerModeCellTint('highway', undefined, false, false), null);
  assert.equal(resolveOwnerModeCellTint('center', undefined, false, false), null);
  assert.equal(resolveOwnerModeCellTint('sk', undefined, false, false), null);
  assert.equal(resolveOwnerModeCellTint('normal', claimedOwned, false, true), null);
  assert.equal(resolveOwnerModeCellTint('normal', claimedOwned, false, false), null);

  // Macro overview: soft regional/owner fills distinguish macro territories
  assert.ok(resolveOwnerModeCellTint('highway', undefined, true, false));
  assert.ok(resolveOwnerModeCellTint('center', undefined, true, false));
  assert.ok(resolveOwnerModeCellTint('sk', undefined, true, false));
  assert.ok(resolveOwnerModeCellTint('normal', claimedOwned, true, true));
  assert.equal(resolveOwnerModeCellTint('normal', undefined, true, false), null);
});

test('WorldMapRenderer honors raised room label, RCL, and subtle grid line thresholds', t => {
  installFakeDom(t);
  assert.equal(WORLD_ROOM_LABEL_MIN_CELL_PX, 68);
  assert.equal(WORLD_ROOM_RCL_MIN_CELL_PX, 88);
  assert.equal(WORLD_GRID_LINE_MIN_CELL_PX, 28);
  assert.equal(WORLD_GRID_LINE_COLOR, 'rgba(255, 255, 255, 0.045)');

  const drawnTexts: string[] = [];
  const strokeStyles: string[] = [];
  const canvas = createFakeCanvas();
  const ctx = canvas.getContext('2d')!;
  ctx.fillText = ((text: string) => {
    drawnTexts.push(text);
  }) as unknown as CanvasRenderingContext2D['fillText'];
  ctx.stroke = (() => {
    strokeStyles.push(String(ctx.strokeStyle));
  }) as unknown as CanvasRenderingContext2D['stroke'];

  const renderer = new WorldMapRenderer({
    canvas,
    onAssetLoaded: () => {},
  });
  t.after(() => renderer.destroy());

  renderer.initWorld({
    shard: 'shard0',
    bounds: getWorldBoundsFromSize(20),
    currentUserId: 'u1',
    displayMode: 'owner0',
    tileBaseUrl: null,
  });
  renderer.applyWorldData({
    rooms: {
      E0S0: {roomName: 'E0S0', ownerUserId: 'u1', ownerLevel: 6, isClaimed: true},
    },
    users: {
      u1: {id: 'u1', username: 'Alice'},
    },
  });

  // cellPx = 24 (< 28 grid threshold, < 68 label threshold) -> no grid line, no room label
  drawnTexts.length = 0;
  strokeStyles.length = 0;
  renderer.render({
    viewport: {width: 120, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 24},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(strokeStyles.includes(WORLD_GRID_LINE_COLOR), false);
  assert.equal(drawnTexts.includes('E0S0'), false);

  // cellPx = 56 (>= 28 grid, < 68 label) -> subtle grid drawn, still no room name clutter
  drawnTexts.length = 0;
  strokeStyles.length = 0;
  renderer.render({
    viewport: {width: 120, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 56},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(strokeStyles.includes(WORLD_GRID_LINE_COLOR), true);
  assert.equal(drawnTexts.includes('E0S0'), false);
  assert.equal(drawnTexts.includes('RCL 6'), false);

  // cellPx = 72 (>= 68 label, < 88 RCL) -> room name shown, RCL hidden
  drawnTexts.length = 0;
  renderer.render({
    viewport: {width: 120, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 72},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(drawnTexts.includes('E0S0'), true);
  assert.equal(drawnTexts.includes('RCL 6'), false);

  // cellPx = 92 (>= 88 RCL) -> both room name and RCL shown
  drawnTexts.length = 0;
  renderer.render({
    viewport: {width: 120, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 92},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(drawnTexts.includes('E0S0'), true);
  assert.equal(drawnTexts.includes('RCL 6'), true);
});

test('WorldMapRenderer renders skinned terrain locally when showDecorations is ON and falls back to PNG tiles when OFF', t => {
  const {createdImages, getCreatedTerrainCanvases} = installFakeDom(t);
  const renderer = new WorldMapRenderer({
    canvas: createFakeCanvas(),
    onAssetLoaded: () => {},
  });
  t.after(() => renderer.destroy());

  const bounds = getWorldBoundsFromSize(22);
  renderer.initWorld({
    shard: 'shard3',
    bounds,
    serverUrl: 'https://screeps.com',
    authMode: 'live',
    currentUserId: 'u1',
    displayMode: 'owner0',
    tileBaseUrl: 'https://tiles.example.test/map/{shard}/{room}.png',
    showDecorations: true,
  });

  const sampleSkin = {
    floor: {
      floorBackgroundColor: '#8eff99',
      floorBackgroundBrightness: 1,
      floorForegroundColor: '#50a672',
      floorForegroundAlpha: 0.4,
      swampColor: '#cda418',
      swampStrokeColor: '#f3c300',
    },
    wall: {
      backgroundColor: '#158542',
      backgroundBrightness: 0.9,
      foregroundColor: '#5bbb87',
      foregroundAlpha: 0.7,
      strokeColor: '#318b64',
      strokeLighting: 0.3,
    },
    graffiti: [
      {
        url: 'https://static.screeps.com/decorations/g1.png',
        x: 10,
        y: 10,
        width: 8,
        height: 8,
        alpha: 0.9,
        brightness: 1,
        rotation: 0,
        flip: false,
      },
    ],
  };

  assert.equal(hasLandscapeSkin(sampleSkin), true);
  assert.ok(buildRoomSkinCacheKey(sampleSkin).length > 0);
  const palette = resolveRoomSkinPalette(sampleSkin);
  assert.notEqual(palette.plain, '#2B2B2B');
  assert.notEqual(palette.wall, '#000000');
  assert.ok(palette.wallStroke);

  const terrainEncoded = '1'.repeat(100) + '0'.repeat(2300) + '2'.repeat(100);
  renderer.applyWorldData({
    rooms: {
      E1S1: {roomName: 'E1S1', status: 'normal', skin: sampleSkin},
    },
    terrains: {
      E1S1: terrainEncoded,
    },
  });

  // Render zoomed out (cellPx=36 < 48 graffiti threshold) focused tightly on E1S1
  renderer.render({
    viewport: {width: 40, height: 40},
    dpr: 1,
    camera: {offsetX: -36, offsetY: -36, cellPx: 36},
    focusedRoom: null,
    liveStageVisible: false,
  });

  // E1S1 uses local skinned terrain canvas instead of fetching CloudFront PNG; graffiti NOT loaded below 48px
  assert.equal(getCreatedTerrainCanvases(), 1);
  assert.equal(
    createdImages.some(img => img.src.endsWith('/E1S1.png')),
    false,
    'skinned room with local terrain should bypass unskinned PNG tile',
  );
  assert.equal(
    createdImages.some(img => img.src.includes('/decorations/g1.png')),
    false,
    'graffiti must not trigger remote image fetch below WORLD_GRAFFITI_MIN_CELL_PX',
  );

  // Zoom in past WORLD_GRAFFITI_MIN_CELL_PX (60 >= 48) -> graffiti loads on demand
  renderer.render({
    viewport: {width: 64, height: 64},
    dpr: 1,
    camera: {offsetX: -60, offsetY: -60, cellPx: Math.max(60, WORLD_GRAFFITI_MIN_CELL_PX)},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(
    createdImages.some(img => img.src === 'https://static.screeps.com/decorations/g1.png'),
    true,
  );

  // Turn off showDecorations -> immediately reverts to standard PNG tile path
  renderer.applyWorldData({showDecorations: false});
  renderer.render({
    viewport: {width: 64, height: 64},
    dpr: 1,
    camera: {offsetX: -60, offsetY: -60, cellPx: 60},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(
    createdImages.some(img => img.src.endsWith('/E1S1.png')),
    true,
    'disabling showDecorations must restore standard PNG tile loading',
  );
});

test('resolveOfficialClaimableMaskFill applies claimable reverse-mask rules', () => {
  const now = 1_750_000_000_000;
  const normalUnowned = {
    status: 'normal',
    ownerUserId: null,
    ownerLevel: 0,
    isClaimed: false,
    isReserved: false,
    openTime: null,
    noviceUntil: null,
    respawnUntil: null,
  };

  // Unloaded room stat must stay unmasked
  assert.equal(resolveOfficialClaimableMaskFill('normal', undefined, now), null);
  assert.equal(resolveOfficialClaimableMaskFill('highway', null, now), null);

  // Normal unowned claimable room stays completely transparent (no mask, border, or ring)
  assert.equal(resolveOfficialClaimableMaskFill('normal', normalUnowned, now), null);

  // Closed, out-of-borders, non-normal without safeMode, or future openTime -> #4D0F0F @ 0.50
  assert.equal(
    resolveOfficialClaimableMaskFill('normal', {...normalUnowned, status: 'closed'}, now),
    'rgba(77, 15, 15, 0.50)',
  );
  assert.equal(
    resolveOfficialClaimableMaskFill('highway', {...normalUnowned, status: 'out of borders'}, now),
    'rgba(77, 15, 15, 0.50)',
  );
  assert.equal(
    resolveOfficialClaimableMaskFill('normal', {...normalUnowned, status: 'locked'}, now),
    'rgba(77, 15, 15, 0.50)',
  );
  assert.equal(
    resolveOfficialClaimableMaskFill('normal', {...normalUnowned, openTime: now + 60_000}, now),
    'rgba(77, 15, 15, 0.50)',
  );
  // Past openTime is already open -> claimable (null)
  assert.equal(
    resolveOfficialClaimableMaskFill('normal', {...normalUnowned, openTime: now - 1_000}, now),
    null,
  );

  // Claimed, reserved, highway, SK, and center rooms -> #FF3232 @ 0.20
  assert.equal(
    resolveOfficialClaimableMaskFill(
      'normal',
      {...normalUnowned, ownerUserId: 'u1', ownerLevel: 8, isClaimed: true},
      now,
    ),
    'rgba(255, 50, 50, 0.20)',
  );
  assert.equal(
    resolveOfficialClaimableMaskFill(
      'normal',
      {...normalUnowned, ownerUserId: 'u1', ownerLevel: 0, isReserved: true},
      now,
    ),
    'rgba(255, 50, 50, 0.20)',
  );
  assert.equal(
    resolveOfficialClaimableMaskFill('normal', {...normalUnowned, isReserved: true}, now),
    'rgba(255, 50, 50, 0.20)',
  );
  assert.equal(
    resolveOfficialClaimableMaskFill('highway', normalUnowned, now),
    'rgba(255, 50, 50, 0.20)',
  );
  assert.equal(
    resolveOfficialClaimableMaskFill('sk', normalUnowned, now),
    'rgba(255, 50, 50, 0.20)',
  );
  assert.equal(
    resolveOfficialClaimableMaskFill('center', normalUnowned, now),
    'rgba(255, 50, 50, 0.20)',
  );
  // Non-normal status with safeMode falls into unclaimable red mask
  assert.equal(
    resolveOfficialClaimableMaskFill(
      'normal',
      {...normalUnowned, status: 'restricted', safeMode: true},
      now,
    ),
    'rgba(255, 50, 50, 0.20)',
  );

  // Active Novice area claimable room -> #57FF59 @ 0.10
  assert.equal(
    resolveOfficialClaimableMaskFill('normal', {...normalUnowned, noviceUntil: now + 60_000}, now),
    'rgba(87, 255, 89, 0.10)',
  );
  // Owned or highway room inside Novice area still takes unclaimable red priority
  assert.equal(
    resolveOfficialClaimableMaskFill(
      'normal',
      {...normalUnowned, ownerUserId: 'u1', ownerLevel: 3, isClaimed: true, noviceUntil: now + 60_000},
      now,
    ),
    'rgba(255, 50, 50, 0.20)',
  );
  assert.equal(
    resolveOfficialClaimableMaskFill('highway', {...normalUnowned, noviceUntil: now + 60_000}, now),
    'rgba(255, 50, 50, 0.20)',
  );

  // Active Respawn area claimable room -> #006EFF @ 0.15
  assert.equal(
    resolveOfficialClaimableMaskFill('normal', {...normalUnowned, respawnUntil: now + 60_000}, now),
    'rgba(0, 110, 255, 0.15)',
  );

  // Expired Novice / Respawn timestamps revert to plain claimable (null)
  assert.equal(
    resolveOfficialClaimableMaskFill(
      'normal',
      {...normalUnowned, noviceUntil: now - 10_000, respawnUntil: now - 5_000},
      now,
    ),
    null,
  );
});

test('WorldMapRenderer honors showPlayerUnits, showMapVisuals, and highlightClaimableRooms preferences', t => {
  installFakeDom(t);

  const drawnTexts: string[] = [];
  const strokeColors: string[] = [];
  const fillColors: string[] = [];
  let arcCalls = 0;
  const ctx = {
    save: () => {},
    restore: () => {},
    setTransform: () => {},
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    fillRect: () => {
      fillColors.push(String(ctx.fillStyle));
    },
    strokeRect: () => {
      strokeColors.push(String(ctx.strokeStyle));
    },
    clearRect: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {
      arcCalls += 1;
    },
    fill: () => {
      fillColors.push(String(ctx.fillStyle));
    },
    stroke: () => {
      strokeColors.push(String(ctx.strokeStyle));
    },
    clip: () => {},
    drawImage: () => {},
    fillText: (text: string) => {
      drawnTexts.push(text);
    },
    strokeText: () => {},
    measureText: (text: string) => ({
      width: text.length * 7,
      actualBoundingBoxAscent: 8,
      actualBoundingBoxDescent: 2,
    }),
    setLineDash: () => {},
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    lineCap: 'butt',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    imageSmoothingEnabled: true,
  };

  const fakeCanvas = {
    width: 0,
    height: 0,
    style: {width: '', height: ''},
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;

  const renderer = new WorldMapRenderer({
    canvas: fakeCanvas,
    onAssetLoaded: () => {},
    now: () => 1_750_000_000_000,
  });
  t.after(() => renderer.destroy());

  const map2UsersOnly: RoomMap2Data = {
    w: [],
    r: [],
    pb: [],
    p: [],
    s: [],
    c: [],
    m: [],
    k: [],
    users: {u1: [[25, 25]]},
  };

  // Cache validity must respect showPlayerUnits flag
  const cacheStub = {data: map2UsersOnly, currentUserId: 'u1', showPlayerUnits: true};
  assert.equal(isRoomMap2CacheEntryValid(cacheStub, map2UsersOnly, 'u1', true), true);
  assert.equal(isRoomMap2CacheEntryValid(cacheStub, map2UsersOnly, 'u1', false), false);

  const visualSample = [
    JSON.stringify({
      t: 'l',
      x1: 10,
      y1: 25,
      n1: 'E1S1',
      x2: 40,
      y2: 25,
      n2: 'E2S1',
      s: {color: '#FF00AA', width: 2, opacity: 0.9},
    }),
    JSON.stringify({
      t: 't',
      text: 'TARGET_ALPHA',
      x: 25,
      y: 25,
      n: 'E1S1',
      s: {color: '#00FFCC', fontSize: 10, opacity: 1},
    }),
    // Off-screen visual far away at E40S40 must be viewport-culled
    JSON.stringify({
      t: 't',
      text: 'OFFSCREEN_LABEL',
      x: 25,
      y: 25,
      n: 'E40S40',
      s: {color: '#FFFFFF', fontSize: 10, opacity: 1},
    }),
  ].join('\n');

  renderer.initWorld({
    shard: 'shard0',
    bounds: getWorldBoundsFromSize(122),
    serverUrl: 'https://screeps.com',
    authMode: 'demo',
    currentUserId: 'u1',
    displayMode: 'none',
    showPlayerUnits: true,
    showMapVisuals: true,
    highlightClaimableRooms: true,
    mapVisual: visualSample,
  });

  renderer.applyWorldData({
    rooms: {
      // Unowned normal room -> claimable (stays transparent)
      E1S1: {roomName: 'E1S1', status: 'normal', ownerUserId: null, ownerLevel: 0},
      // Owned room -> unclaimable (#FF3232 @ 0.20)
      E2S1: {roomName: 'E2S1', status: 'normal', ownerUserId: 'u1', ownerLevel: 8, isClaimed: true},
      // Closed room -> closed/out-of-borders dark red (#4D0F0F @ 0.50)
      E3S1: {roomName: 'E3S1', status: 'closed', ownerUserId: null, ownerLevel: 0},
    },
    roomMap2: {
      E1S1: map2UsersOnly,
    },
  });

  assert.equal(renderer.getMapVisualCount(), 3);

  // Frame 1: all three preferences ON
  drawnTexts.length = 0;
  strokeColors.length = 0;
  fillColors.length = 0;
  arcCalls = 0;
  renderer.render({
    viewport: {width: 240, height: 140},
    dpr: 1,
    camera: {offsetX: -80, offsetY: -80, cellPx: 80},
    focusedRoom: null,
    liveStageVisible: false,
  });

  assert.equal(renderer.getCacheSizes().roomMap2, 1);
  assert.equal(drawnTexts.includes('TARGET_ALPHA'), true, 'visible MapVisual text should render');
  assert.equal(drawnTexts.includes('OFFSCREEN_LABEL'), false, 'offscreen MapVisual text should be culled');
  assert.equal(strokeColors.includes('#FF00AA'), true, 'cross-room MapVisual line should render');
  assert.equal(
    fillColors.includes('rgba(255, 50, 50, 0.20)'),
    true,
    'unclaimable owned room should receive official reverse red mask',
  );
  assert.equal(
    fillColors.includes('rgba(77, 15, 15, 0.50)'),
    true,
    'closed room should receive official dark red mask when highlightClaimableRooms is ON',
  );
  assert.equal(
    fillColors.some(c => c.includes('52, 211, 153')),
    false,
    'claimable room must not draw legacy green fill',
  );
  assert.equal(
    strokeColors.some(c => c.includes('52, 211, 153') || c.includes('110, 231, 183')),
    false,
    'claimable room must not draw legacy green border or corner ring',
  );
  assert.equal(arcCalls, 0, 'official reverse mask must not draw any corner circles');

  // Frame 2: turn OFF showPlayerUnits, showMapVisuals, and highlightClaimableRooms
  renderer.applyWorldData({
    showPlayerUnits: false,
    showMapVisuals: false,
    highlightClaimableRooms: false,
  });
  drawnTexts.length = 0;
  strokeColors.length = 0;
  fillColors.length = 0;
  arcCalls = 0;
  renderer.render({
    viewport: {width: 240, height: 140},
    dpr: 1,
    camera: {offsetX: -80, offsetY: -80, cellPx: 80},
    focusedRoom: null,
    liveStageVisible: false,
  });

  // Users-only roomMap2 canvas is evicted because showPlayerUnits is false
  assert.equal(renderer.getCacheSizes().roomMap2, 0);
  assert.equal(drawnTexts.includes('TARGET_ALPHA'), false);
  assert.equal(strokeColors.includes('#FF00AA'), false);
  assert.equal(fillColors.includes('rgba(255, 50, 50, 0.20)'), false);
  assert.equal(fillColors.includes('rgba(77, 15, 15, 0.50)'), false);

  // Frame 3: switch displayMode to claim0 with highlightClaimableRooms OFF -> uses same official reverse mask with zero circles
  renderer.applyWorldData({
    displayMode: 'claim0',
    highlightClaimableRooms: false,
  });
  fillColors.length = 0;
  strokeColors.length = 0;
  arcCalls = 0;
  renderer.render({
    viewport: {width: 240, height: 140},
    dpr: 1,
    camera: {offsetX: -80, offsetY: -80, cellPx: 80},
    focusedRoom: null,
    liveStageVisible: false,
  });

  assert.equal(fillColors.includes('rgba(255, 50, 50, 0.20)'), true);
  assert.equal(fillColors.includes('rgba(77, 15, 15, 0.50)'), true);
  assert.equal(arcCalls, 0, 'claim0 display mode must not draw center circles');
});

test('WorldMapRenderer managedTileCache uses RN-injected data URIs without remote S3 requests and clears on resetTileCache', t => {
  const {createdImages} = installFakeDom(t);
  let assetLoadedCount = 0;

  const renderer = new WorldMapRenderer({
    canvas: createFakeCanvas(),
    onAssetLoaded: () => {
      assetLoadedCount += 1;
    },
  });
  t.after(() => renderer.destroy());

  renderer.initWorld({
    shard: 'shardSeason',
    bounds: getWorldBoundsFromSize(122),
    serverUrl: 'https://screeps.com/season',
    authMode: 'live',
    currentUserId: null,
    displayMode: 'owner0',
    tileBaseUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map',
    managedTileCache: true,
  });

  // Render E0S0 when no tileDataUri has been injected yet -> must NOT open remote S3 Image()
  const vp = {width: 90, height: 90};
  const cam = {offsetX: -5, offsetY: -5, cellPx: 100};
  renderer.render({viewport: vp, dpr: 1, camera: cam, focusedRoom: null, liveStageVisible: false});
  assert.equal(createdImages.length, 0);

  // Inject RN cached data URI -> render decodes the local data URI directly via Image
  const tileUri = 'data:image/png;base64,iVBORw0KGgo=';
  renderer.applyWorldData({
    tileDataUris: {E0S0: tileUri},
  });
  renderer.render({viewport: vp, dpr: 1, camera: cam, focusedRoom: null, liveStageVisible: false});
  assert.equal(createdImages.length, 1);
  assert.equal(createdImages[0].src, tileUri);
  createdImages[0].onload?.();
  assert.equal(renderer.getCacheSizes().tiles, 1);

  // resetTileCache wipes injected URIs & tileImageCache and avoids remote requests again
  const prevLoaded = assetLoadedCount;
  renderer.applyWorldData({resetTileCache: true});
  assert.equal(renderer.getCacheSizes().tiles, 0);
  assert.ok(assetLoadedCount > prevLoaded);

  renderer.render({viewport: vp, dpr: 1, camera: cam, focusedRoom: null, liveStageVisible: false});
  assert.equal(createdImages.length, 1);
});
