import assert from 'node:assert/strict';
import test from 'node:test';

import {resolveUnitPixelColor, type RoomMap2Data} from '../room-map2.ts';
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
  computeOfficialBadgeRadius,
  computeRoomMap2UserColorSignature,
  computeSafeModeBorderRect,
  computeStatsBadgeRadius,
  evaluateTileFailureTransition,
  hasLandscapeSkin,
  isRoomMap2CacheEntryValid,
  MAP_VISUAL_DASH_BASE,
  MAP_VISUAL_DASH_GAP_BASE,
  MAP_VISUAL_DOT_BASE,
  MAP_VISUAL_DOT_GAP_BASE,
  planTileLoadQueue,
  pruneLruCache,
  resolveAvailableMaskFill,
  resolveMapVisualStrokeSpec,
  resolveMineralIconScale,
  resolveOfficialClaimableMaskFill,
  resolveOwnerModeCellTint,
  resolvePowerHighlightFill,
  resolveRoomSkinPalette,
  resolveRoomZoneKind,
  resolveSafeModeOverlayFill,
  resolveTerminalRingSpec,
  resolveWorldMapDpr,
  resolveWorldMapLod,
  resolveZoneBorderEdges,
  shouldRenderMapVisualText,
  TERMINAL_ACTIVE_COLOR,
  TERMINAL_HITS_BUCKETS,
  TERMINAL_INACTIVE_COLOR,
  TERMINAL_LINK_COLOR,
  TERMINAL_RING_TRACK_COLOR,
  WORLD_CACHE_VISIBLE_HEADROOM,
  WORLD_ZONE_BORDER_RGB,
  WORLD_GRAFFITI_MIN_CELL_PX,
  WORLD_MAP_MAX_DPR,
  WORLD_OVERVIEW_MAX_VISIBLE_ROOMS,
  WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX,
  WORLD_PNG_TILE_MAX_VISIBLE_ROOMS,
  WORLD_ROOM_MAP2_CANVAS_CACHE_BASE_MAX,
  WORLD_SAFE_MODE_FILL_COLOR,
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
    closePath: noop,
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
    lineCap: 'butt',
    lineJoin: 'miter',
    globalCompositeOperation: 'source-over',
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

test('resolveSafeModeOverlayFill returns translucent yellow fill only for active safe-mode rooms', () => {
  const nowMs = 1_700_000_000_000;
  assert.equal(resolveSafeModeOverlayFill(undefined, nowMs), null);
  assert.equal(resolveSafeModeOverlayFill({safeMode: false, safeModeUntil: nowMs + 60_000}, nowMs), null);
  assert.equal(resolveSafeModeOverlayFill({safeMode: true, safeModeUntil: nowMs - 10}, nowMs), null);
  assert.equal(
    resolveSafeModeOverlayFill({safeMode: true, safeModeUntil: nowMs + 60_000}, nowMs),
    WORLD_SAFE_MODE_FILL_COLOR,
  );
  assert.equal(resolveSafeModeOverlayFill({safeMode: true}, nowMs), WORLD_SAFE_MODE_FILL_COLOR);
});

test('resolveRoomZoneKind and resolveZoneBorderEdges omit internal seams between matching zone neighbors', () => {
  const nowMs = 1_700_000_000_000;
  const future = nowMs + 86_400_000;
  const past = nowMs - 1000;

  assert.equal(resolveRoomZoneKind({noviceUntil: future}, nowMs), 'novice');
  assert.equal(resolveRoomZoneKind({respawnUntil: future}, nowMs), 'respawn');
  assert.equal(resolveRoomZoneKind({noviceUntil: past, respawnUntil: past}, nowMs), null);
  assert.equal(resolveRoomZoneKind(undefined, nowMs), null);

  assert.deepEqual(WORLD_ZONE_BORDER_RGB.novice, [87, 255, 89]);
  assert.deepEqual(WORLD_ZONE_BORDER_RGB.respawn, [0, 110, 255]);

  const rooms = new Map<string, {noviceUntil?: number; respawnUntil?: number}>([
    ['E1S1', {noviceUntil: future}],
    ['E2S1', {noviceUntil: future}],
    ['E1S2', {noviceUntil: future}],
    ['E2S2', {respawnUntil: future}],
  ]);
  const lookupZone = (name: string) => resolveRoomZoneKind(rooms.get(name), nowMs);
  // E1S1 (wx=1, wy=1) has novice neighbor on right (E2S1) and bottom (E1S2) -> only top & left outer borders drawn
  assert.deepEqual(
    resolveZoneBorderEdges(1, 1, 'novice', lookupZone),
    {top: true, right: false, bottom: false, left: true},
  );
  // E2S2 (wx=2, wy=2) is isolated respawn neighbor (neighbors are novice or empty) -> all 4 outer borders drawn
  assert.deepEqual(
    resolveZoneBorderEdges(2, 2, 'respawn', lookupZone),
    {top: true, right: true, bottom: true, left: true},
  );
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

  // Badge mode: user.color wins over badge.color1, dark colors lift to >= 0.4 lightness, NPC=#FF9600, missing=#EB5547
  const reservedOwned = {ownerUserId: 'u1', ownerLevel: 0, isClaimed: false};
  const expectedCustom = resolveUnitPixelColor('u1', {
    mode: 'badge',
    currentUserId: 'u1',
    user: {color: '#38BDF8', badge: {color1: '#FF0000'}},
  });
  assert.equal(
    resolveOwnerModeCellTint('normal', claimedOwned, true, true, {
      unitsColorMode: 'badge',
      currentUserId: 'u1',
      user: {username: 'Alice', color: '#38BDF8', badge: {color1: '#FF0000'}},
    }),
    `${expectedCustom}78`,
  );
  assert.equal(
    resolveOwnerModeCellTint('normal', reservedOwned, true, false, {
      unitsColorMode: 'badge',
      currentUserId: 'other',
      user: {username: 'Alice', color: '#38BDF8', badge: {color1: '#FF0000'}},
    }),
    `${expectedCustom}36`,
  );

  const darkBadgeExpected = resolveUnitPixelColor('u2', {
    mode: 'badge',
    currentUserId: 'u1',
    user: {badge: {color1: '#050520'}},
  });
  assert.equal(
    resolveOwnerModeCellTint('normal', {ownerUserId: 'u2', ownerLevel: 4, isClaimed: true}, true, false, {
      unitsColorMode: 'badge',
      currentUserId: 'u1',
      user: {username: 'Bob', badge: {color1: '#050520'}},
    }),
    `${darkBadgeExpected}64`,
  );
  assert.equal(
    resolveOwnerModeCellTint('normal', {ownerUserId: '2', ownerLevel: 4, isClaimed: true}, true, false, {
      unitsColorMode: 'badge',
      currentUserId: 'u1',
    }),
    '#FF960064',
  );
  assert.equal(
    resolveOwnerModeCellTint('normal', {ownerUserId: 'uNoBadge', ownerLevel: 4, isClaimed: true}, true, false, {
      unitsColorMode: 'badge',
      currentUserId: 'u1',
      user: {username: 'NoBadge'},
    }),
    '#EB554764',
  );

  // Classic mode: own user is #00FF00, others follow deterministic classic red palette
  assert.equal(
    resolveOwnerModeCellTint('normal', claimedOwned, true, true, {
      unitsColorMode: 'classic',
      currentUserId: 'u1',
      user: {username: 'Alice', color: '#38BDF8'},
    }),
    '#00FF0078',
  );
  const classicOther = resolveUnitPixelColor('u2', {mode: 'classic', currentUserId: 'u1'});
  assert.equal(
    resolveOwnerModeCellTint('normal', {ownerUserId: 'u2', ownerLevel: 4, isClaimed: true}, true, false, {
      unitsColorMode: 'classic',
      currentUserId: 'u1',
      user: {username: 'Bob', color: '#38BDF8'},
    }),
    `${classicOther}64`,
  );
});

test('WorldMapRenderer returns authoritative wantTerrainTiles and unifies player fallback badge and tint colors', t => {
  installFakeDom(t);

  const fillCalls: string[] = [];
  const canvas = createFakeCanvas();
  const ctx = canvas.getContext('2d')!;
  ctx.fillRect = (() => {
    fillCalls.push(String(ctx.fillStyle));
  }) as unknown as CanvasRenderingContext2D['fillRect'];
  ctx.fill = (() => {
    fillCalls.push(String(ctx.fillStyle));
  }) as unknown as CanvasRenderingContext2D['fill'];

  const renderer = new WorldMapRenderer({
    canvas,
    pngTileMaxVisibleRooms: 4,
    onAssetLoaded: () => {},
  });
  t.after(() => renderer.destroy());

  const smallBounds = getWorldBoundsFromSize(10, 10);
  renderer.initWorld({
    shard: 'shard0',
    bounds: smallBounds,
    currentUserId: 'uMe',
    displayMode: 'owner0',
    tileBaseUrl: null,
    unitsColorMode: 'badge',
  });
  const meUser = {id: 'uMe', username: 'Alice', color: '#22C55E', badge: {color1: '#112233'}};
  const otherUser = {id: 'uOther', username: 'Bob', badge: {color1: '#101040'}};
  renderer.applyWorldData({
    rooms: {
      E1S1: {
        roomName: 'E1S1',
        ownerUserId: 'uMe',
        ownerLevel: 6,
        isClaimed: true,
        metrics: {energyHarvested8: 1000},
      },
      E2S1: {
        roomName: 'E2S1',
        ownerUserId: 'uOther',
        ownerLevel: 5,
        isClaimed: true,
        metrics: {energyHarvested8: 900},
      },
    },
    users: {
      uMe: meUser,
      uOther: otherUser,
    },
    statsMax: {energyHarvested8: 1000},
  });

  // 1) Authoritative wantTerrainTiles honors instance pngTileMaxVisibleRooms=4
  const manyVisible = renderer.render({
    viewport: {width: 200, height: 200},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 25},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(manyVisible.wantTerrainTiles, false);

  const fewVisible = renderer.render({
    viewport: {width: 100, height: 100},
    dpr: 1,
    camera: {offsetX: -10, offsetY: -10, cellPx: 60},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(fewVisible.wantTerrainTiles, true);

  // 2) badge mode: overview tint + missing-badge fallback disc in owner0 & stats layer match resolveUnitPixelColor
  const meBadgeHex = resolveUnitPixelColor('uMe', {mode: 'badge', currentUserId: 'uMe', user: meUser});
  const otherBadgeHex = resolveUnitPixelColor('uOther', {mode: 'badge', currentUserId: 'uMe', user: otherUser});

  fillCalls.length = 0;
  renderer.render({
    viewport: {width: 200, height: 200},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 16},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.ok(fillCalls.includes(`${meBadgeHex}78`), `expected me overview tint ${meBadgeHex}78`);
  assert.ok(fillCalls.includes(`${otherBadgeHex}64`), `expected other overview tint ${otherBadgeHex}64`);
  assert.ok(fillCalls.includes(meBadgeHex), `expected me fallback badge fill ${meBadgeHex}`);
  assert.ok(fillCalls.includes(otherBadgeHex), `expected other fallback badge fill ${otherBadgeHex}`);

  renderer.applyWorldData({displayMode: 'energyHarvested8'});
  fillCalls.length = 0;
  renderer.render({
    viewport: {width: 200, height: 200},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 40},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.ok(fillCalls.includes(meBadgeHex), `expected stats fallback badge fill ${meBadgeHex}`);
  assert.ok(fillCalls.includes(otherBadgeHex), `expected stats fallback badge fill ${otherBadgeHex}`);

  // 3) classic mode: switches both overview tint and fallback badge discs
  const otherClassicHex = resolveUnitPixelColor('uOther', {mode: 'classic', currentUserId: 'uMe'});
  renderer.applyWorldData({displayMode: 'owner0', unitsColorMode: 'classic'});
  fillCalls.length = 0;
  renderer.render({
    viewport: {width: 200, height: 200},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 16},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.ok(fillCalls.includes('#00FF0078'));
  assert.ok(fillCalls.includes(`${otherClassicHex}64`));
  assert.ok(fillCalls.includes('#00FF00'));
  assert.ok(fillCalls.includes(otherClassicHex));

  renderer.applyWorldData({displayMode: 'energyHarvested8'});
  fillCalls.length = 0;
  renderer.render({
    viewport: {width: 200, height: 200},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 40},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.ok(fillCalls.includes('#00FF00'));
  assert.ok(fillCalls.includes(otherClassicHex));
});

test('WorldMapRenderer omits cross-wall grid lines and always-on room/RCL text across zoom levels', t => {
  installFakeDom(t);

  const drawnTexts: string[] = [];
  const strokeStyles: string[] = [];
  const fillCalls: Array<{style: string; x: number; y: number; w: number; h: number}> = [];
  const strokeRectCalls: Array<{style: string; lineWidth: number; x: number; y: number; w: number; h: number}> = [];
  const canvas = createFakeCanvas();
  const ctx = canvas.getContext('2d')!;
  ctx.fillText = ((text: string) => {
    drawnTexts.push(text);
  }) as unknown as CanvasRenderingContext2D['fillText'];
  ctx.stroke = (() => {
    strokeStyles.push(String(ctx.strokeStyle));
  }) as unknown as CanvasRenderingContext2D['stroke'];
  ctx.fillRect = ((x: number, y: number, w: number, h: number) => {
    fillCalls.push({style: String(ctx.fillStyle), x, y, w, h});
  }) as unknown as CanvasRenderingContext2D['fillRect'];
  ctx.strokeRect = ((x: number, y: number, w: number, h: number) => {
    strokeRectCalls.push({
      style: String(ctx.strokeStyle),
      lineWidth: ctx.lineWidth,
      x,
      y,
      w,
      h,
    });
  }) as unknown as CanvasRenderingContext2D['strokeRect'];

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
      E0S0: {roomName: 'E0S0', ownerUserId: 'u1', ownerLevel: 6, isClaimed: true, safeMode: true},
    },
    users: {
      u1: {id: 'u1', username: 'Alice'},
    },
  });

  for (const cellPx of [24, 56, 92]) {
    drawnTexts.length = 0;
    strokeStyles.length = 0;
    fillCalls.length = 0;
    strokeRectCalls.length = 0;
    renderer.render({
      viewport: {width: 120, height: 120},
      dpr: 1,
      camera: {offsetX: 0, offsetY: 0, cellPx},
      focusedRoom: null,
      liveStageVisible: false,
    });
    assert.equal(drawnTexts.includes('E0S0'), false);
    assert.equal(drawnTexts.includes('RCL 6'), false);
    assert.equal(strokeStyles.includes('rgba(255, 255, 255, 0.045)'), false);
    assert.equal(
      fillCalls.some(call => call.style === WORLD_SAFE_MODE_FILL_COLOR && call.w === cellPx && call.h === cellPx),
      false,
    );
    const expectedBorder = computeSafeModeBorderRect(0, 0, cellPx);
    assert.ok(expectedBorder);
    assert.equal(
      strokeRectCalls.some(
        call =>
          call.style === WORLD_SAFE_MODE_FILL_COLOR &&
          Math.abs(call.lineWidth - expectedBorder.lineWidth) < 1e-6 &&
          Math.abs(call.x - expectedBorder.x) < 1e-6 &&
          Math.abs(call.y - expectedBorder.y) < 1e-6 &&
          Math.abs(call.w - expectedBorder.width) < 1e-6 &&
          Math.abs(call.h - expectedBorder.height) < 1e-6,
      ),
      true,
    );
  }

  assert.deepEqual(computeSafeModeBorderRect(10, 20, 100), {
    x: 11,
    y: 21,
    width: 98,
    height: 98,
    lineWidth: 2,
  });
  assert.deepEqual(computeSafeModeBorderRect(0, 0, 24), {
    x: 0.5,
    y: 0.5,
    width: 23,
    height: 23,
    lineWidth: 1,
  });
  assert.equal(computeSafeModeBorderRect(0, 0, 1), null);
  assert.equal(computeSafeModeBorderRect(0, 0, 0), null);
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
  // HSL softening removes wallStroke/swampStroke and mutes bright backgrounds without foreground flood
  assert.equal(palette.wallStroke, null);
  assert.equal(palette.swampStroke, null);
  const parseHexAvg = (hex: string) => {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    assert.ok(m, `Expected #rrggbb color, got ${hex}`);
    return (parseInt(m[1], 16) + parseInt(m[2], 16) + parseInt(m[3], 16)) / 3;
  };
  const plainAvg = parseHexAvg(palette.plain);
  assert.ok(plainAvg < 130, `Softened plain color should stay darker than raw lime #77ee88 (avg=${plainAvg})`);

  // Missing foregroundColor does not inject pure white and 7:3 swamp stays soft
  const darkWallPalette = resolveRoomSkinPalette({
    floor: {floorBackgroundColor: '#8eff99', floorBackgroundBrightness: 1, swampColor: '#cda418'},
    wall: {backgroundColor: '#322932', backgroundBrightness: 0.7},
  });
  const wallAvg = parseHexAvg(darkWallPalette.wall);
  assert.ok(wallAvg < 45, `Softened dark purple wall should stay dark (avg=${wallAvg})`);
  assert.equal(darkWallPalette.wallStroke, null);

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

test('resolveOfficialClaimableMaskFill, resolvePowerHighlightFill, resolveAvailableMaskFill, and resolveMineralIconScale work cleanly', () => {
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

  // Unloaded room stat stays unmasked across all highlight layers
  assert.equal(resolveOfficialClaimableMaskFill('normal', undefined, now), null);
  assert.equal(resolveOfficialClaimableMaskFill('highway', null, now), null);
  assert.equal(resolvePowerHighlightFill(undefined), null);
  assert.equal(resolveAvailableMaskFill(undefined, now), null);

  // Normal unowned claimable room stays completely transparent (even inside Novice/Respawn)
  assert.equal(resolveOfficialClaimableMaskFill('normal', normalUnowned, now), null);
  assert.equal(
    resolveOfficialClaimableMaskFill('normal', {...normalUnowned, noviceUntil: now + 60_000}, now),
    null,
  );
  assert.equal(
    resolveOfficialClaimableMaskFill('normal', {...normalUnowned, respawnUntil: now + 60_000}, now),
    null,
  );

  // AvailableLayer: (!isNormal && !hasSafeMode) || isPendingOpen -> openTime takes priority over safeMode
  assert.equal(resolveAvailableMaskFill({...normalUnowned, status: 'closed'}, now), 'rgba(0, 0, 0, 0.50)');
  assert.equal(resolveAvailableMaskFill({...normalUnowned, status: 'out of borders'}, now), 'rgba(0, 0, 0, 0.50)');
  assert.equal(resolveAvailableMaskFill({...normalUnowned, openTime: now + 60_000}, now), 'rgba(0, 0, 0, 0.50)');
  assert.equal(resolveAvailableMaskFill({...normalUnowned, openTime: now - 1_000}, now), null);
  assert.equal(resolveAvailableMaskFill({...normalUnowned, status: 'restricted', safeMode: true}, now), null);
  assert.equal(
    resolveAvailableMaskFill({...normalUnowned, openTime: now + 60_000, safeMode: true}, now),
    'rgba(0, 0, 0, 0.50)',
  );
  assert.equal(
    resolveAvailableMaskFill({...normalUnowned, status: 'restricted', openTime: now + 60_000, safeMode: true}, now),
    'rgba(0, 0, 0, 0.50)',
  );

  // ClaimableLayer marks all non-claimable rooms red @ 0.20
  assert.equal(
    resolveOfficialClaimableMaskFill('normal', {...normalUnowned, ownerUserId: 'u1', ownerLevel: 8, isClaimed: true}, now),
    'rgba(255, 50, 50, 0.20)',
  );
  assert.equal(
    resolveOfficialClaimableMaskFill('normal', {...normalUnowned, isReserved: true}, now),
    'rgba(255, 50, 50, 0.20)',
  );
  assert.equal(resolveOfficialClaimableMaskFill('highway', normalUnowned, now), 'rgba(255, 50, 50, 0.20)');
  assert.equal(resolveOfficialClaimableMaskFill('sk', normalUnowned, now), 'rgba(255, 50, 50, 0.20)');
  assert.equal(resolveOfficialClaimableMaskFill('center', normalUnowned, now), 'rgba(255, 50, 50, 0.20)');
  assert.equal(resolveOfficialClaimableMaskFill('normal', {...normalUnowned, status: 'closed'}, now), 'rgba(255, 50, 50, 0.20)');

  // PowerLayer marks enabled red @ 50/255 and disabled loaded normal rooms blue @ 40/255
  assert.equal(
    resolvePowerHighlightFill({status: 'normal', isPowerEnabled: true}),
    `rgba(255, 50, 50, ${50 / 255})`,
  );
  assert.equal(
    resolvePowerHighlightFill({status: 'normal', isPowerEnabled: false}),
    `rgba(0, 110, 255, ${40 / 255})`,
  );
  assert.equal(resolvePowerHighlightFill({status: 'closed', isPowerEnabled: false}), null);
  assert.equal(resolvePowerHighlightFill({status: 'normal', isPowerEnabled: undefined}), null);

  // Mineral density scale (1..4)
  assert.ok(Math.abs(resolveMineralIconScale(1) - 0.4) < 1e-9);
  assert.ok(Math.abs(resolveMineralIconScale(2) - 0.6) < 1e-9);
  assert.ok(Math.abs(resolveMineralIconScale(3) - 0.8) < 1e-9);
  assert.equal(resolveMineralIconScale(4), 1);
  assert.equal(resolveMineralIconScale(9), 1);
});

test('WorldMapRenderer honors showPlayerUnits, unitsColorMode, showMapVisuals, showZones, and highlightMode preferences', t => {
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
    createLinearGradient: () => ({addColorStop: () => {}}),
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

  // Cache validity must respect showPlayerUnits, unitsColorMode, and userColorSignature
  const usersMap = new Map([['u1', {id: 'u1', username: 'Me', badge: {type: 1, color1: '#22aa44'}}]]);
  const sigBadge = computeRoomMap2UserColorSignature(map2UsersOnly, usersMap, 'u1', 'badge', true);
  const sigClassic = computeRoomMap2UserColorSignature(map2UsersOnly, usersMap, 'u1', 'classic', true);
  const cacheStub = {
    data: map2UsersOnly,
    currentUserId: 'u1',
    showPlayerUnits: true,
    unitsColorMode: 'badge' as const,
    userColorSignature: sigBadge,
  };
  assert.equal(isRoomMap2CacheEntryValid(cacheStub, map2UsersOnly, 'u1', true, 'badge', sigBadge), true);
  assert.equal(isRoomMap2CacheEntryValid(cacheStub, map2UsersOnly, 'u1', false, 'badge', sigBadge), false);
  assert.equal(isRoomMap2CacheEntryValid(cacheStub, map2UsersOnly, 'u1', true, 'classic', sigClassic), false);
  assert.equal(isRoomMap2CacheEntryValid(cacheStub, map2UsersOnly, 'u1', true, 'badge', 'u1:#ff0000'), false);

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
    unitsColorMode: 'badge',
    showMapVisuals: true,
    showZones: true,
    highlightMode: 'claimable',
    mapVisual: visualSample,
  });

  renderer.applyWorldData({
    rooms: {
      // Unowned normal room -> claimable (stays transparent)
      E1S1: {roomName: 'E1S1', status: 'normal', ownerUserId: null, ownerLevel: 0, isPowerEnabled: false},
      // Owned room with power -> unclaimable (#FF3232 @ 0.20)
      E2S1: {roomName: 'E2S1', status: 'normal', ownerUserId: 'u1', ownerLevel: 8, isClaimed: true, isPowerEnabled: true},
      // Closed room -> independent AvailableLayer (#000000 @ 0.50) + claimable mask
      E3S1: {roomName: 'E3S1', status: 'closed', ownerUserId: null, ownerLevel: 0},
    },
    roomMap2: {
      E1S1: map2UsersOnly,
    },
  });

  assert.equal(renderer.getMapVisualCount(), 3);

  // Frame 1: preferences ON with highlightMode='claimable'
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
    'unclaimable owned room should receive red mask when highlightMode=claimable',
  );
  assert.equal(
    fillColors.includes('rgba(0, 0, 0, 0.50)'),
    true,
    'closed room should receive independent AvailableLayer black mask',
  );
  assert.equal(fillColors.includes('rgba(0, 110, 255, 0.16)'), false);
  assert.equal(arcCalls, 0);

  // Frame 2: turn OFF showPlayerUnits, showMapVisuals, and highlightMode='none'
  renderer.applyWorldData({
    showPlayerUnits: false,
    showMapVisuals: false,
    highlightMode: 'none',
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
  // AvailableLayer stays independent of highlightMode
  assert.equal(fillColors.includes('rgba(0, 0, 0, 0.50)'), true);

  // Frame 3: switch highlightMode to 'power' -> PowerLayer draws red (enabled) and blue (disabled)
  renderer.applyWorldData({
    highlightMode: 'power',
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

  assert.equal(fillColors.includes(`rgba(255, 50, 50, ${50 / 255})`), true);
  assert.equal(fillColors.includes(`rgba(0, 110, 255, ${40 / 255})`), true);
  assert.equal(arcCalls, 0);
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

test('computeOfficialBadgeRadius and computeStatsBadgeRadius follow scaled diameter proportions and stay legible at small zoom', () => {
  // Reserved / unowned controller: diameter 0.20 * cellPx -> radius 0.10 * cellPx at standard zoom
  assert.ok(Math.abs(computeOfficialBadgeRadius(100, 0, true) - 10) < 1e-6);
  assert.ok(Math.abs(computeOfficialBadgeRadius(100, 5, true) - 10) < 1e-6);
  // Small zoom keeps readable minimum radius floor
  assert.equal(computeOfficialBadgeRadius(10, 0, true), 2);
  assert.equal(computeOfficialBadgeRadius(0, 3, false), 0);

  // Claimed controller RCL 1..8: diameter (0.05 * level + 0.2) * cellPx
  assert.ok(Math.abs(computeOfficialBadgeRadius(100, 1, false) - 12.5) < 1e-6);
  assert.ok(Math.abs(computeOfficialBadgeRadius(100, 8, false) - 30) < 1e-6);
  assert.ok(computeOfficialBadgeRadius(10, 1, false) >= 2.5);

  // Stats badge formula: linear ratio clamped [0.01, 1] without 0.15 floor
  const rMax = computeStatsBadgeRadius(150, 1);
  const rMid = computeStatsBadgeRadius(150, 0.15);
  const rTiny = computeStatsBadgeRadius(150, 0.01);
  assert.ok(Math.abs(rMax - (Math.sqrt(4071 / Math.PI) + 4)) < 1e-6);
  assert.ok(Math.abs(rMid - (Math.sqrt((0.15 * 4071) / Math.PI) + 4)) < 1e-6);
  assert.ok(Math.abs(rTiny - (Math.sqrt((0.01 * 4071) / Math.PI) + 4)) < 1e-6);
  assert.ok(rMax > rMid && rMid > rTiny);
  // Negative / zero ratio clamps to 0.01 floor
  assert.equal(computeStatsBadgeRadius(150, 0), rTiny);
});

test('buildRoomSkinCacheKey sensitivity, foreground textures, tiled graffiti rotation, mineral crystals, terminal track, and stats cleanliness render properly', t => {
  const {createdImages} = installFakeDom(t);
  let assetLoadedCount = 0;

  const skinA = {
    floor: {
      floorBackgroundColor: '#445566',
      floorBackgroundBrightness: 1,
      floorForegroundUrl: 'https://cdn.example.test/floor-a.png',
      floorForegroundColor: '#ffffff',
      floorForegroundBrightness: 1,
      floorForegroundAlpha: 0.8,
      swampColor: '#4a501e',
    },
    wall: {
      backgroundColor: '#111111',
      backgroundBrightness: 1,
      foregroundUrl: 'https://cdn.example.test/wall-a.png',
      foregroundColor: '#ffaa00',
      foregroundBrightness: 0.9,
      foregroundAlpha: 0.6,
    },
  };
  const skinB = {
    ...skinA,
    floor: {...skinA.floor, floorForegroundUrl: 'https://cdn.example.test/floor-b.png'},
  };
  assert.notEqual(buildRoomSkinCacheKey(skinA), buildRoomSkinCacheKey(skinB));

  const drawnTexts: string[] = [];
  const rotations: number[] = [];
  const filledRects: Array<{fill: string; x: number; y: number; w: number; h: number}> = [];
  const canvas = createFakeCanvas();
  const ctx = canvas.getContext('2d')!;
  ctx.fillText = ((text: string) => {
    drawnTexts.push(text);
  }) as unknown as CanvasRenderingContext2D['fillText'];
  ctx.rotate = ((rad: number) => {
    rotations.push(rad);
  }) as unknown as CanvasRenderingContext2D['rotate'];
  ctx.fillRect = ((x: number, y: number, w: number, h: number) => {
    filledRects.push({fill: String(ctx.fillStyle), x, y, w, h});
  }) as unknown as CanvasRenderingContext2D['fillRect'];

  const renderer = new WorldMapRenderer({
    canvas,
    onAssetLoaded: () => {
      assetLoadedCount += 1;
    },
  });
  t.after(() => renderer.destroy());

  const offscreenOps: Array<{
    fillRects: Array<{fill: string; x: number; y: number; w: number; h: number}>;
    rotations: number[];
    drawImages: number;
    compositeOps: string[];
  }> = [];
  const fakeDoc = (globalThis as unknown as {document: {createElement: (tag: string) => HTMLCanvasElement}}).document;
  const origDocCreate = fakeDoc.createElement;
  fakeDoc.createElement = (tag: string) => {
    const el = origDocCreate(tag);
    if (tag === 'canvas') {
      const oCtx = el.getContext('2d')!;
      const log = {
        fillRects: [] as Array<{fill: string; x: number; y: number; w: number; h: number}>,
        rotations: [] as number[],
        drawImages: 0,
        compositeOps: [] as string[],
      };
      offscreenOps.push(log);
      oCtx.fillRect = ((x: number, y: number, w: number, h: number) => {
        log.fillRects.push({fill: String(oCtx.fillStyle), x, y, w, h});
      }) as unknown as CanvasRenderingContext2D['fillRect'];
      oCtx.rotate = ((rad: number) => {
        log.rotations.push(rad);
      }) as unknown as CanvasRenderingContext2D['rotate'];
      oCtx.drawImage = (() => {
        log.compositeOps.push(String(oCtx.globalCompositeOperation));
        log.drawImages += 1;
      }) as unknown as CanvasRenderingContext2D['drawImage'];
    }
    return el;
  };

  // Unskinned perimeter pixel check + swamp pixel + skinned foreground + tiled graffiti
  const plainPerimeterTerrain =
    '1'.repeat(10) +
    '0'.repeat(40) +
    '0'.repeat(50) +
    '2'.repeat(10) +
    '0'.repeat(2390);
  renderer.initWorld({
    shard: 'shard0',
    bounds: getWorldBoundsFromSize(20),
    currentUserId: null,
    displayMode: 'owner0',
    tileBaseUrl: null,
    showDecorations: true,
  });
  renderer.applyWorldData({
    rooms: {
      E0S0: {
        roomName: 'E0S0',
        status: 'normal',
        skin: {
          ...skinA,
          graffiti: [
            {
              url: 'https://cdn.example.test/graf.png',
              x: 5,
              y: 5,
              width: 20,
              height: 20,
              alpha: 0.9,
              brightness: 1,
              rotation: 0.75,
              flip: false,
              tiling: true,
              tileScale: 50,
            },
          ],
        },
        mineral: {type: 'X', density: 4},
        terminalNode: {active: true, hits: 50000, hitsMax: 100000},
      },
      E1S0: {
        roomName: 'E1S0',
        status: 'normal',
        statValue: 25000,
        metrics: {energyHarvested8: 25000},
        ownerUserId: 'u1',
        terminalNode: {active: false, hits: 100000, hitsMax: 100000},
      },
    },
    users: {
      u1: {id: 'u1', username: 'Alice'},
    },
    terrains: {
      E0S0: plainPerimeterTerrain,
      E1S0: plainPerimeterTerrain,
    },
  });

  // Note: mock createElement returns shared context; verify texture loads trigger cleanly
  renderer.render({
    viewport: {width: 200, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 80},
    focusedRoom: null,
    liveStageVisible: false,
  });

  assert.equal(createdImages.some(i => i.src.endsWith('/floor-a.png')), true);
  assert.equal(createdImages.some(i => i.src.endsWith('/wall-a.png')), true);
  assert.equal(createdImages.some(i => i.src.endsWith('/graf.png')), true);
  for (const img of createdImages) {
    (img as unknown as {width: number; naturalWidth: number; height: number; naturalHeight: number}).width = 64;
    (img as unknown as {width: number; naturalWidth: number; height: number; naturalHeight: number}).naturalWidth = 64;
    (img as unknown as {width: number; naturalWidth: number; height: number; naturalHeight: number}).height = 64;
    (img as unknown as {width: number; naturalWidth: number; height: number; naturalHeight: number}).naturalHeight = 64;
    img.onload?.();
  }
  assert.ok(assetLoadedCount >= 3);

  // Unskinned E1S0 canvas should write #323232 on perimeter plain (x=10,y=0) and #232513 on swamp, but NOT wall (0,0)
  const unskinnedEdgeCalls = offscreenOps.flatMap(o => o.fillRects.filter(r => r.fill === '#323232'));
  assert.equal(unskinnedEdgeCalls.some(r => r.x === 10 && r.y === 0 && r.w === 1 && r.h === 1), true);
  assert.equal(unskinnedEdgeCalls.some(r => r.x === 0 && r.y === 0), false);
  assert.equal(offscreenOps.some(o => o.fillRects.some(r => r.fill === '#232513')), true);

  // Re-render after foreground + graffiti assets loaded -> verify baked skin & tiled rotated graffiti draw
  offscreenOps.length = 0;
  renderer.render({
    viewport: {width: 200, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 80},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(offscreenOps.some(o => o.rotations.includes(0.75)), true);
  assert.equal(offscreenOps.some(o => o.compositeOps.includes('destination-in')), true);
  assert.equal(offscreenOps.some(o => o.drawImages > 4), true);

  // Switch to minerals0 and verify polygonal mineral crystal letter renders
  renderer.applyWorldData({displayMode: 'minerals0'});
  drawnTexts.length = 0;
  renderer.render({
    viewport: {width: 200, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 80},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(drawnTexts.includes('X'), true);

  // Switch to terminal0 and verify no errors and non-empty draws
  renderer.applyWorldData({displayMode: 'terminal0'});
  renderer.render({
    viewport: {width: 200, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 80},
    focusedRoom: null,
    liveStageVisible: false,
  });

  // Switch to stats mode and verify NO compact number text is rendered below the badge
  renderer.applyWorldData({displayMode: 'energyHarvested8'});
  drawnTexts.length = 0;
  renderer.render({
    viewport: {width: 200, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 80},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(drawnTexts.some(txt => /\d+/.test(txt)), false);
});

test('WorldMapRenderer renders terminal SVG icons, damaged-only health arcs, perimeter-stopped links, multi-layer minerals, 1px zone borders, linear stats badges, and selective terrain smoothing', t => {
  const {createdImages} = installFakeDom(t);
  let assetLoadedCount = 0;

  const arcCalls: Array<{
    cx: number;
    cy: number;
    r: number;
    startAngle: number;
    endAngle: number;
    strokeStyle: string;
    lineWidth: number;
  }> = [];
  const moveTos: Array<{x: number; y: number}> = [];
  const lineTos: Array<{x: number; y: number}> = [];
  const strokeCalls: Array<{strokeStyle: string; lineWidth: number}> = [];
  const fillCalls: Array<{fillStyle: string}> = [];
  const drawImageCalls: Array<{
    smoothing: boolean;
    x: number;
    y: number;
    w: number;
    h: number;
    src?: string;
    canvasW?: number;
  }> = [];
  const fillTextCalls: string[] = [];
  const strokeTextCalls: string[] = [];

  const mainCanvas = createFakeCanvas();
  const ctx = mainCanvas.getContext('2d')!;
  const stateStack: Array<{smoothing: boolean}> = [];
  ctx.save = (() => {
    stateStack.push({smoothing: ctx.imageSmoothingEnabled});
  }) as unknown as CanvasRenderingContext2D['save'];
  ctx.restore = (() => {
    const prev = stateStack.pop();
    if (prev) ctx.imageSmoothingEnabled = prev.smoothing;
  }) as unknown as CanvasRenderingContext2D['restore'];
  ctx.arc = ((cx: number, cy: number, r: number, startAngle: number, endAngle: number) => {
    arcCalls.push({
      cx,
      cy,
      r,
      startAngle,
      endAngle,
      strokeStyle: String(ctx.strokeStyle),
      lineWidth: ctx.lineWidth,
    });
  }) as unknown as CanvasRenderingContext2D['arc'];
  ctx.moveTo = ((x: number, y: number) => {
    moveTos.push({x, y});
  }) as unknown as CanvasRenderingContext2D['moveTo'];
  ctx.lineTo = ((x: number, y: number) => {
    lineTos.push({x, y});
  }) as unknown as CanvasRenderingContext2D['lineTo'];
  ctx.stroke = (() => {
    strokeCalls.push({strokeStyle: String(ctx.strokeStyle), lineWidth: ctx.lineWidth});
  }) as unknown as CanvasRenderingContext2D['stroke'];
  ctx.fill = (() => {
    fillCalls.push({fillStyle: String(ctx.fillStyle)});
  }) as unknown as CanvasRenderingContext2D['fill'];
  ctx.drawImage = ((img: unknown, x: number, y: number, w: number, h: number) => {
    const imgObj = img as {src?: string; width?: number};
    drawImageCalls.push({
      smoothing: ctx.imageSmoothingEnabled,
      x,
      y,
      w,
      h,
      src: imgObj?.src,
      canvasW: imgObj?.width,
    });
  }) as unknown as CanvasRenderingContext2D['drawImage'];
  ctx.fillText = ((text: string) => {
    fillTextCalls.push(text);
  }) as unknown as CanvasRenderingContext2D['fillText'];
  ctx.strokeText = ((text: string) => {
    strokeTextCalls.push(text);
  }) as unknown as CanvasRenderingContext2D['strokeText'];

  const fakeDoc = (globalThis as unknown as {document: {createElement: (tag: string) => HTMLCanvasElement}}).document;
  const origCreateElement = fakeDoc.createElement;
  const offscreenCanvases: Array<{
    el: HTMLCanvasElement;
    drawImages: Array<{smoothing: boolean; targetW: number}>;
  }> = [];
  fakeDoc.createElement = (tag: string) => {
    const el = origCreateElement(tag);
    if (tag === 'canvas') {
      const oCtx = el.getContext('2d')!;
      const log = {el, drawImages: [] as Array<{smoothing: boolean; targetW: number}>};
      offscreenCanvases.push(log);
      oCtx.drawImage = ((_img: unknown, _x: number, _y: number, w: number) => {
        log.drawImages.push({smoothing: oCtx.imageSmoothingEnabled, targetW: w});
      }) as unknown as CanvasRenderingContext2D['drawImage'];
    }
    return el;
  };

  const terminalActiveUri = 'data:image/svg+xml;base64,ACTIVE_SVG';
  const terminalInactiveUri = 'data:image/svg+xml;base64,INACTIVE_SVG';
  const renderer = new WorldMapRenderer({
    canvas: mainCanvas,
    resourceMap: {
      'terminalNode-active': terminalActiveUri,
      terminalNode: terminalInactiveUri,
    },
    onAssetLoaded: () => {
      assetLoadedCount += 1;
    },
    now: () => 1_750_000_000_000,
  });
  t.after(() => renderer.destroy());

  const terrain2500 = '1'.repeat(100) + '0'.repeat(2400);
  renderer.initWorld({
    shard: 'shardSeason',
    bounds: getWorldBoundsFromSize(20),
    currentUserId: 'u1',
    displayMode: 'terminal0',
    tileBaseUrl: null,
    showDecorations: true,
    showZones: true,
  });
  renderer.applyWorldData({
    rooms: {
      E0S0: {
        roomName: 'E0S0',
        status: 'normal',
        terminalNode: {active: true, hits: 2_000_000, hitsMax: 2_000_000},
        noviceUntil: 1_750_086_400_000,
        mineral: {type: 'X', density: 4},
        skin: {
          floor: {
            floorBackgroundColor: '#445566',
            floorBackgroundBrightness: 1,
            floorForegroundUrl: 'https://cdn.example.test/skin-floor.png',
            swampColor: '#334422',
          },
        },
        metrics: {energyHarvested8: 100},
      },
      E1S0: {
        roomName: 'E1S0',
        status: 'normal',
        terminalNode: {active: true, hits: 1_100_000, hitsMax: 2_000_000},
        noviceUntil: 1_750_086_400_000,
        mineral: {type: 'H', density: 1},
        metrics: {energyHarvested8: 10000},
      },
      E2S0: {
        roomName: 'E2S0',
        status: 'normal',
        terminalNode: {active: false, hits: 2_000_000, hitsMax: 2_000_000},
      },
    },
    terrains: {
      E0S0: terrain2500,
      E1S0: terrain2500,
    },
    roomMap2: {
      E1S0: {w: [[25, 25]], r: [], pb: [], p: [], s: [], c: [], m: [], k: [], users: {}},
    },
  });

  // 1) Initial terminal0 render triggers inline SVG decode + renders fallback cleanly without full-health arcs
  renderer.render({
    viewport: {width: 320, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 100},
    focusedRoom: null,
    liveStageVisible: false,
  });

  const activeSvgImg = createdImages.find(img => img.src === terminalActiveUri);
  const inactiveSvgImg = createdImages.find(img => img.src === terminalInactiveUri);
  assert.ok(activeSvgImg && inactiveSvgImg, 'should lazily load both terminal SVG data URIs');
  // Also triggers skin foreground download for E0S0
  const floorImg = createdImages.find(img => img.src.endsWith('/skin-floor.png'));
  assert.ok(floorImg);

  for (const img of createdImages) {
    (img as unknown as {width: number; naturalWidth: number; height: number; naturalHeight: number}).width = 200;
    (img as unknown as {width: number; naturalWidth: number; height: number; naturalHeight: number}).naturalWidth = 200;
    (img as unknown as {width: number; naturalWidth: number; height: number; naturalHeight: number}).height = 200;
    (img as unknown as {width: number; naturalWidth: number; height: number; naturalHeight: number}).naturalHeight = 200;
    img.onload?.();
  }
  assert.ok(assetLoadedCount >= 3);

  // 2) Re-render terminal0 after SVGs & skin load
  arcCalls.length = 0;
  moveTos.length = 0;
  lineTos.length = 0;
  strokeCalls.length = 0;
  drawImageCalls.length = 0;
  offscreenCanvases.length = 0;

  renderer.render({
    viewport: {width: 320, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 100},
    focusedRoom: null,
    liveStageVisible: false,
  });

  // Terminal SVG icons drawn at iconSize = 100 * (24 / 64) = 37.5 with smoothing ON
  const terminalDraws = drawImageCalls.filter(
    d => d.src === terminalActiveUri || d.src === terminalInactiveUri,
  );
  assert.equal(terminalDraws.length, 3);
  assert.ok(terminalDraws.every(d => d.smoothing === true && Math.abs(d.w - 37.5) < 1e-6));

  // Only damaged E1S0 (55%) gets progress ring (track @ 0.2 white + #4FD8FF arc from -PI/2); full-health E0S0 & E2S0 get none
  assert.equal(arcCalls.length, 2);
  assert.ok(Math.abs(arcCalls[0].cx - 150) < 1e-6 && Math.abs(arcCalls[0].cy - 50) < 1e-6);
  assert.ok(Math.abs(arcCalls[0].r - (15 / 64) * 100) < 1e-6);
  assert.equal(arcCalls[0].strokeStyle, TERMINAL_RING_TRACK_COLOR);
  assert.ok(Math.abs(arcCalls[0].lineWidth - (2.5 / 64) * 100) < 1e-6);
  assert.equal(arcCalls[1].strokeStyle, TERMINAL_ACTIVE_COLOR);
  assert.ok(Math.abs(arcCalls[1].startAngle - -Math.PI / 2) < 1e-6);
  const expectedRatio = Math.floor((1_100_000 / 2_000_000) * TERMINAL_HITS_BUCKETS) / TERMINAL_HITS_BUCKETS;
  assert.ok(Math.abs(arcCalls[1].endAngle - (-Math.PI / 2 + Math.PI * 2 * expectedRatio)) < 1e-6);

  // Pure Terminal ring bucket & color resolution (including bucket=0 track-only and inactive gray)
  assert.equal(resolveTerminalRingSpec(2_000_000, 2_000_000, true), null);
  assert.equal(resolveTerminalRingSpec(0, 0, true), null);
  const zeroBucket = resolveTerminalRingSpec(10_000, 2_000_000, true);
  assert.ok(zeroBucket);
  assert.equal(zeroBucket.bucket, 0);
  assert.equal(zeroBucket.drawForegroundArc, false);
  assert.equal(zeroBucket.trackColor, TERMINAL_RING_TRACK_COLOR);
  const inactiveBucket = resolveTerminalRingSpec(1_000_000, 2_000_000, false);
  assert.ok(inactiveBucket);
  assert.equal(inactiveBucket.drawForegroundArc, true);
  assert.equal(inactiveBucket.arcColor, TERMINAL_INACTIVE_COLOR);

  // Relay link between E0S0 (cx=50) and E1S0 (cx=150) uses #4FD8FF @ 0.7 and width 3/64 * cellPx
  const linkStroke = strokeCalls.find(s => s.strokeStyle === TERMINAL_LINK_COLOR);
  assert.ok(linkStroke);
  assert.ok(Math.abs(linkStroke.lineWidth - (3 / 64) * 100) < 1e-6);
  const expectedGap = (37.5 * 0.5) * 1.02;
  assert.ok(
    moveTos.some(p => Math.abs(p.x - (50 + expectedGap)) < 1e-6 && Math.abs(p.y - 50) < 1e-6),
    'relay link from E0S0 should start at perimeter gap, not center',
  );
  assert.ok(
    lineTos.some(p => Math.abs(p.x - 100) < 1e-6 && Math.abs(p.y - 50) < 1e-6),
    'relay link from E0S0 should meet midpoint edge at x=100',
  );
  assert.ok(
    !moveTos.some(p => Math.abs(p.x - 50) < 1e-6 && Math.abs(p.y - 50) < 1e-6),
    'relay link must not start inside icon center',
  );

  // Baked skin canvas upgraded to 512x512 with smoothing enabled for terrain & masks
  const bakedCanvasEntry = offscreenCanvases.find(c => c.el.width === 512 && c.el.height === 512);
  assert.ok(bakedCanvasEntry, 'skinned room should bake onto 512x512 offscreen canvas');
  assert.ok(
    bakedCanvasEntry.drawImages.every(d => d.smoothing === true),
    'baked skin base terrain & foreground layers should enable smoothing',
  );
  // Mask destination-in compositing on scratch canvas also enables smoothing
  assert.ok(
    offscreenCanvases.some(c => c.drawImages.some(d => d.smoothing === true && d.targetW === 512)),
  );

  // Unskinned 50x50 terrain (E1S0) draws with smoothing ON, while roomMap2 units stay crisp (smoothing OFF)
  const terrainFallbackDraw = drawImageCalls.find(d => d.x === 100 && d.y === 0 && d.w === 100 && !d.src && d.canvasW === 50);
  assert.ok(terrainFallbackDraw, 'E1S0 fallback terrain should be drawn');
  // In render loop, terrainCanvas is drawn with smoothing=true and roomMap2 canvas with smoothing=false
  const smoothingValuesFor50pxCanvases = drawImageCalls
    .filter(d => d.x === 100 && d.y === 0 && d.w === 100 && !d.src)
    .map(d => d.smoothing);
  assert.ok(smoothingValuesFor50pxCanvases.includes(true), '50x50 terrain fallback should use smoothing=true');
  assert.ok(smoothingValuesFor50pxCanvases.includes(false), '50x50 roomMap2 units must keep smoothing=false');

  // Zone boundaries keep inward gradient fade with zero 1px solid outline
  assert.equal(strokeCalls.some(s => s.strokeStyle === 'rgba(87, 255, 89, 0.50)' && s.lineWidth === 1), false);
  assert.equal(strokeCalls.some(s => s.strokeStyle === '#57FF59'), false);
  assert.equal(fillCalls.some(f => f.fillStyle === `rgba(87, 255, 89, ${25 / 255})`), false);

  // 3) Minerals mode: multi-layer polygons + no strokeText
  renderer.applyWorldData({displayMode: 'minerals0'});
  fillCalls.length = 0;
  fillTextCalls.length = 0;
  strokeTextCalls.length = 0;
  renderer.render({
    viewport: {width: 320, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 100},
    focusedRoom: null,
    liveStageVisible: false,
  });
  assert.equal(strokeTextCalls.length, 0, 'minerals must not use heavy strokeText outline');
  assert.equal(fillTextCalls.includes('X'), true);
  assert.equal(fillTextCalls.includes('H'), true);
  assert.equal(
    fillCalls.some(f => f.fillStyle === 'rgba(10, 14, 20, 0.45)'),
    false,
    'minerals must not draw dark backing fill',
  );

  // 4) Stats mode: linear scaling distinguishes 1% vs 100% with #444444 disc and 0.02 * cellPx black border
  renderer.applyWorldData({displayMode: 'energyHarvested8'});
  arcCalls.length = 0;
  fillCalls.length = 0;
  renderer.render({
    viewport: {width: 320, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 100},
    focusedRoom: null,
    liveStageVisible: false,
  });
  const e0BadgeArc = arcCalls.find(a => Math.abs(a.cx - 50) < 1e-6);
  const e1BadgeArc = arcCalls
    .filter(a => Math.abs(a.cx - 150) < 1e-6 && a.strokeStyle === '#000000')
    .at(-1);
  assert.ok(e0BadgeArc && e1BadgeArc);
  const expectedBorder = 0.02 * 100;
  assert.ok(Math.abs(e0BadgeArc.r - computeStatsBadgeRadius(100, 0.01)) < 1e-6);
  assert.ok(Math.abs(e1BadgeArc.r - (computeStatsBadgeRadius(100, 1) - expectedBorder * 0.5)) < 1e-6);
  assert.ok(e1BadgeArc.r > e0BadgeArc.r * 3, 'linear scaling should separate 1% and 100% clearly');
  assert.ok(Math.abs(e1BadgeArc.lineWidth - expectedBorder) < 1e-6);
  assert.equal(fillCalls.some(f => f.fillStyle === '#444444'), true);
  assert.equal(fillCalls.some(f => f.fillStyle === '#252932'), false);
});

test('MapVisual stroke dash/dot metrics and small-text threshold match standard ratios', () => {
  const dashed = resolveMapVisualStrokeSpec(2, 'dashed', 2);
  assert.equal(dashed.lineWidth, 4);
  assert.equal(dashed.lineCap, 'butt');
  assert.equal(dashed.lineJoin, 'round');
  assert.ok(Math.abs(dashed.lineDash[0] - MAP_VISUAL_DASH_BASE * 4) < 1e-6);
  assert.ok(Math.abs(dashed.lineDash[1] - MAP_VISUAL_DASH_GAP_BASE * 4) < 1e-6);

  const dotted = resolveMapVisualStrokeSpec(1, 'dotted', 2);
  assert.equal(dotted.lineWidth, 2);
  assert.equal(dotted.lineCap, 'butt');
  assert.equal(dotted.lineJoin, 'round');
  assert.ok(Math.abs(dotted.lineDash[0] - MAP_VISUAL_DOT_BASE * 2) < 1e-6);
  assert.ok(Math.abs(dotted.lineDash[1] - MAP_VISUAL_DOT_GAP_BASE * 2) < 1e-6);

  const solid = resolveMapVisualStrokeSpec(1, undefined, 2);
  assert.deepEqual(solid.lineDash, []);
  assert.equal(solid.lineCap, 'butt');
  assert.equal(solid.lineJoin, 'round');

  assert.equal(shouldRenderMapVisualText(0.5, 6), false);
  assert.equal(shouldRenderMapVisualText(0.5, 8), true);
});

test('UsersLayer badges draw 5% inset pure-black stroke for both claimed and reserved rooms without shadows', t => {
  installFakeDom(t);
  const canvas = createFakeCanvas();
  const ctx = canvas.getContext('2d')!;
  const stateStack: Array<{globalAlpha: number; shadowBlur: number}> = [];
  const strokedArcs: Array<{cx: number; cy: number; r: number; strokeStyle: string; lineWidth: number; alpha: number}> = [];
  let maxShadowBlur = 0;

  ctx.save = (() => {
    stateStack.push({globalAlpha: ctx.globalAlpha, shadowBlur: ctx.shadowBlur});
  }) as unknown as CanvasRenderingContext2D['save'];
  ctx.restore = (() => {
    const prev = stateStack.pop();
    if (prev) {
      ctx.globalAlpha = prev.globalAlpha;
      ctx.shadowBlur = prev.shadowBlur;
    }
  }) as unknown as CanvasRenderingContext2D['restore'];

  let lastArc: {cx: number; cy: number; r: number} | null = null;
  ctx.arc = ((cx: number, cy: number, r: number) => {
    lastArc = {cx, cy, r};
    if (ctx.shadowBlur > maxShadowBlur) maxShadowBlur = ctx.shadowBlur;
  }) as unknown as CanvasRenderingContext2D['arc'];
  ctx.stroke = (() => {
    if (lastArc) {
      strokedArcs.push({
        ...lastArc,
        strokeStyle: String(ctx.strokeStyle),
        lineWidth: ctx.lineWidth,
        alpha: ctx.globalAlpha,
      });
    }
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
      E0S0: {roomName: 'E0S0', ownerUserId: 'u1', ownerLevel: 4, isClaimed: true},
      E1S0: {roomName: 'E1S0', ownerUserId: 'u2', ownerLevel: 0, isReserved: true},
    },
    users: {
      u1: {id: 'u1', username: 'Alice'},
      u2: {id: 'u2', username: 'Bob'},
    },
  });

  renderer.render({
    viewport: {width: 240, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 100},
    focusedRoom: null,
    liveStageVisible: false,
  });

  assert.equal(maxShadowBlur, 0);
  const claimedR = computeOfficialBadgeRadius(100, 4, false); // 20
  const reservedR = computeOfficialBadgeRadius(100, 0, true); // 10
  const claimedBorder = strokedArcs.find(a => Math.abs(a.cx - 50) < 1e-6 && a.strokeStyle === '#000000');
  const reservedBorder = strokedArcs.find(a => Math.abs(a.cx - 150) < 1e-6 && a.strokeStyle === '#000000');
  assert.ok(claimedBorder && reservedBorder);
  assert.equal(claimedBorder.alpha, 1);
  assert.ok(Math.abs(claimedBorder.lineWidth - claimedR * 0.1) < 1e-6);
  assert.ok(Math.abs(claimedBorder.r - (claimedR - claimedBorder.lineWidth / 2)) < 1e-6);
  assert.equal(reservedBorder.alpha, 0.5);
  assert.ok(Math.abs(reservedBorder.lineWidth - reservedR * 0.1) < 1e-6);
  assert.ok(Math.abs(reservedBorder.r - (reservedR - reservedBorder.lineWidth / 2)) < 1e-6);
});

test('WorldMapRenderer colors split terminal island links distinctly without extra node halo rings', t => {
  const prevCreate = (globalThis as {document?: unknown}).document;
  const strokedArcs: Array<{cx: number; cy: number; r: number; strokeStyle: string}> = [];
  const linkStrokes: string[] = [];

  const mainCtx: Record<string, unknown> = {
    save() {},
    restore() {},
    setTransform() {},
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    rect() {},
    clip() {},
    setLineDash() {},
    translate() {},
    scale() {},
    rotate() {},
    fillText() {},
    fill() {},
    drawImage() {},
    measureText: () => ({width: 24}),
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    arc(cx: number, cy: number, r: number) {
      this._pendingArc = {cx, cy, r};
    },
    stroke() {
      const arc = this._pendingArc as {cx: number; cy: number; r: number} | undefined;
      if (arc) {
        strokedArcs.push({...arc, strokeStyle: String(this.strokeStyle)});
        this._pendingArc = undefined;
      } else {
        linkStrokes.push(String(this.strokeStyle));
      }
    },
  };

  const makeCanvas = (ctx: Record<string, unknown>) => ({
    width: 0,
    height: 0,
    style: {},
    getContext: () => ctx,
  });

  (globalThis as {document?: unknown}).document = {
    createElement: () => makeCanvas({
      save() {}, restore() {}, fillRect() {}, clearRect() {}, beginPath() {}, arc() {}, fill() {},
      stroke() {}, drawImage() {}, fillStyle: '#000', strokeStyle: '#000',
    }),
  };
  t.after(() => {
    (globalThis as {document?: unknown}).document = prevCreate;
  });

  const renderer = new WorldMapRenderer({
    canvas: makeCanvas(mainCtx) as unknown as HTMLCanvasElement,
    onAssetLoaded: () => {},
  });
  t.after(() => renderer.destroy());

  renderer.initWorld({
    shard: 'shard0',
    bounds: getWorldBoundsFromSize(20),
    currentUserId: null,
    displayMode: 'terminal0',
    tileBaseUrl: null,
  });
  // Main network: E1S0 - E2S0 - E3S0 (3 nodes)
  // Split island: E5S0 (damaged) - E6S0 (2 nodes)
  // Isolated singleton: E8S0 (1 node)
  renderer.applyWorldData({
    rooms: {
      E1S0: {roomName: 'E1S0', status: 'normal', terminalNode: {active: true, hits: 2_000_000, hitsMax: 2_000_000}},
      E2S0: {roomName: 'E2S0', status: 'normal', terminalNode: {active: true, hits: 2_000_000, hitsMax: 2_000_000}},
      E3S0: {roomName: 'E3S0', status: 'normal', terminalNode: {active: true, hits: 2_000_000, hitsMax: 2_000_000}},
      E4S0: {roomName: 'E4S0', status: 'normal', terminalNode: {active: false, hits: 2_000_000, hitsMax: 2_000_000}},
      E5S0: {roomName: 'E5S0', status: 'normal', terminalNode: {active: true, hits: 1_000_000, hitsMax: 2_000_000}},
      E6S0: {roomName: 'E6S0', status: 'normal', terminalNode: {active: true, hits: 2_000_000, hitsMax: 2_000_000}},
      E8S0: {roomName: 'E8S0', status: 'normal', terminalNode: {active: true, hits: 2_000_000, hitsMax: 2_000_000}},
    },
  });

  renderer.render({
    viewport: {width: 960, height: 120},
    dpr: 1,
    camera: {offsetX: 0, offsetY: 0, cellPx: 100},
    focusedRoom: null,
    liveStageVisible: false,
  });

  // Main network & split island produce distinct link stroke colors
  const uniqueLinkColors = new Set(linkStrokes);
  assert.ok(uniqueLinkColors.size >= 2, 'main network and split island links must use distinct stroke colors');
  assert.ok(uniqueLinkColors.has(TERMINAL_LINK_COLOR));

  // Main network node E1S0 (cx=150), full-health island node E6S0 (cx=650), and isolated E8S0 (cx=850) draw zero outer rings
  const e1Arcs = strokedArcs.filter(a => Math.abs(a.cx - 150) < 1e-6);
  const e6Arcs = strokedArcs.filter(a => Math.abs(a.cx - 650) < 1e-6);
  const e8Arcs = strokedArcs.filter(a => Math.abs(a.cx - 850) < 1e-6);
  assert.equal(e1Arcs.length, 0);
  assert.equal(e6Arcs.length, 0);
  assert.equal(e8Arcs.length, 0);

  // Damaged split-island node E5S0 (cx=550) draws only its 2 damaged-hits arcs (track + foreground), no island halo
  const e5Arcs = strokedArcs.filter(a => Math.abs(a.cx - 550) < 1e-6);
  assert.equal(e5Arcs.length, 2);
});
