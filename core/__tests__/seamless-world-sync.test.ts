import assert from 'node:assert/strict';
import test from 'node:test';

import {WorldMapRenderer} from '../../renderer-web/world-map-renderer.ts';
import type {RoomMap2Data} from '../room-map2.ts';
import {
  advanceSeamlessBootStage,
  buildVisibleRoomWindowFromMessage,
  computeWorldDataDelta,
  FALLBACK_TERRAIN_BATCH_CONCURRENCY,
  FALLBACK_TERRAIN_RETRY_COOLDOWN_MS,
  resolveOfficialTileBaseUrl,
  resolveSeamlessWebViewBootState,
  resolveViewportTileLod,
  selectNextFallbackTerrainBatch,
  selectSkinnedRoomsNeedingTerrain,
  shouldFetchViewportFallbackTerrains,
  shouldFetchViewportMapTiles,
  shouldSyncLiveRoomSession,
  type SeamlessBootStage,
  type SeamlessWorldSyncState,
} from '../seamless-world-sync.ts';
import {getWorldBoundsFromSize} from '../world-coords.ts';
import {
  OFFICIAL_MAP_TILE_CDN_BASE,
  type MapRoomStat,
  type MapRoomUser,
} from '../world-map.ts';

function makeRoomStat(shard: string, roomName: string, ownerUserId: string | null = null): MapRoomStat {
  return {
    roomName,
    shard,
    status: 'normal',
    noviceUntil: null,
    respawnUntil: null,
    openTime: null,
    ownerUserId,
    ownerLevel: ownerUserId ? 8 : 0,
    isClaimed: Boolean(ownerUserId),
    isReserved: false,
    sign: null,
    mineral: {type: 'H', density: 2},
    metrics: {energyHarvested8: 12000},
    loadedModes: {owner0: true},
  };
}

function makeRoomMap2(count = 1): RoomMap2Data {
  const roads: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    roads.push([10 + i, 20]);
  }
  return {
    w: [],
    r: roads,
    pb: [],
    p: [],
    s: [[25, 25]],
    c: [[12, 12]],
    m: [],
    k: [],
    users: {},
  };
}

function makeUser(id: string, username: string): MapRoomUser {
  return {
    id,
    username,
    badge: null,
  };
}

const VALID_TERRAIN_A = '0'.repeat(2500);
const VALID_TERRAIN_B = '1'.repeat(2500);
const SAMPLE_BADGE_A = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
const SAMPLE_BADGE_B = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTI4Ij48L3N2Zz4=';

function makeBaseState(overrides: Partial<SeamlessWorldSyncState> = {}): SeamlessWorldSyncState {
  const statW14N23 = makeRoomStat('shard0', 'W14N23', 'u1');
  const statOtherShard = makeRoomStat('shard1', 'E23S11', 'u2');
  const user1 = makeUser('u1', 'Alice');
  const user2 = makeUser('u2', 'Bob');
  const map2W14N23 = makeRoomMap2(2);
  const map2OtherShard = makeRoomMap2(1);

  return {
    shard: 'shard0',
    bounds: getWorldBoundsFromSize(122, 122),
    displayMode: 'owner0',
    statsMax: {energyHarvested8: 50000},
    selectedRoomName: null,
    currentUserId: 'u1',
    tileBaseUrl: OFFICIAL_MAP_TILE_CDN_BASE,
    isDark: true,
    roomsByKey: {
      'shard0:W14N23': statW14N23,
      'shard1:E23S11': statOtherShard,
    },
    usersById: {
      u1: user1,
      u2: user2,
    },
    terrainsByKey: {
      'shard0:W14N23': VALID_TERRAIN_A,
      'shard1:E23S11': VALID_TERRAIN_B,
    },
    roomMap2ByKey: {
      'shard0:W14N23': map2W14N23,
      'shard1:E23S11': map2OtherShard,
    },
    badgesByUsername: {
      Alice: SAMPLE_BADGE_A,
    },
    ...overrides,
  };
}

test('resolveOfficialTileBaseUrl returns official CDN or dynamic custom base and blocks stale season fallback', () => {
  const season12MapUrl = 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/';
  assert.equal(
    resolveOfficialTileBaseUrl('https://screeps.com', 'live', 'shard0'),
    OFFICIAL_MAP_TILE_CDN_BASE,
  );
  assert.equal(
    resolveOfficialTileBaseUrl('https://screeps.com', 'live', 'shard3'),
    OFFICIAL_MAP_TILE_CDN_BASE,
  );
  assert.equal(
    resolveOfficialTileBaseUrl('https://screeps.com', 'live', 'shardX'),
    OFFICIAL_MAP_TILE_CDN_BASE,
  );
  assert.equal(
    resolveOfficialTileBaseUrl('https://screeps.com', 'live', ' shardX '),
    OFFICIAL_MAP_TILE_CDN_BASE,
  );
  // Season server without dynamic mapUrl returns null (never stale CloudFront)
  assert.equal(resolveOfficialTileBaseUrl('https://screeps.com/season', 'live', 'shardSeason'), null);
  assert.equal(resolveOfficialTileBaseUrl('https://screeps.com', 'live', 'shardSeason'), null);
  // Season server WITH dynamic mapUrl returns `${cleanBaseUrl}/${shard}`
  assert.equal(
    resolveOfficialTileBaseUrl('https://screeps.com/season', 'live', 'shardSeason', season12MapUrl),
    'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/shardSeason',
  );
  // Private server with custom mapUrl also works
  assert.equal(
    resolveOfficialTileBaseUrl(
      'http://192.168.1.5:21025',
      'live',
      'shard0',
      'http://192.168.1.5:21025/map/',
    ),
    'http://192.168.1.5:21025/map/shard0',
  );
  // Season server does not serve shard0 or shardX
  assert.equal(resolveOfficialTileBaseUrl('https://screeps.com/season', 'live', 'shard0'), null);
  assert.equal(resolveOfficialTileBaseUrl('https://screeps.com/season', 'live', 'shardX'), null);
  // PTR, private/custom servers without mapUrl, unsupported shards, demo & unauthenticated must return null
  assert.equal(resolveOfficialTileBaseUrl('https://screeps.com/ptr', 'live', 'shard0'), null);
  assert.equal(resolveOfficialTileBaseUrl('https://screeps.com/ptr', 'live', 'shardX'), null);
  assert.equal(resolveOfficialTileBaseUrl('http://192.168.1.5:21025', 'live', 'shard0'), null);
  assert.equal(resolveOfficialTileBaseUrl('http://192.168.1.5:21025', 'live', 'shardX'), null);
  assert.equal(resolveOfficialTileBaseUrl('https://screeps.com', 'live', 'shard9'), null);
  assert.equal(resolveOfficialTileBaseUrl('https://screeps.com', 'demo', 'shard0'), null);
  assert.equal(resolveOfficialTileBaseUrl('https://screeps.com', 'demo', 'shardX'), null);
  assert.equal(
    resolveOfficialTileBaseUrl('https://screeps.com/season', 'demo', 'shardSeason', season12MapUrl),
    null,
  );
  assert.equal(
    resolveOfficialTileBaseUrl('https://screeps.com', 'unauthenticated', 'shard0'),
    null,
  );
  assert.equal(resolveOfficialTileBaseUrl('https://screeps.com', 'live', ''), null);
});

test('computeWorldDataDelta initial snapshot filters current shard and normalizes keys to bare roomName', () => {
  const initial = makeBaseState({
    selectedRoomName: ' w14n23 ',
    terrainsByKey: {
      'shard0:w14n23': VALID_TERRAIN_A,
      'shard0:W15N22': 'invalid-short',
      'shard1:E23S11': VALID_TERRAIN_B,
    },
  });

  const delta = computeWorldDataDelta(null, initial);
  assert.ok(delta);
  assert.equal(delta.shard, 'shard0');
  assert.equal(delta.resetShardData, undefined);
  assert.equal(delta.displayMode, 'owner0');
  assert.equal(delta.selectedRoomName, 'W14N23');
  assert.equal(delta.currentUserId, 'u1');
  assert.equal(delta.tileBaseUrl, OFFICIAL_MAP_TILE_CDN_BASE);
  assert.equal(delta.isDark, true);
  assert.deepEqual(delta.statsMax, {energyHarvested8: 50000});

  // Rooms / terrains / roomMap2 must be keyed by uppercase roomName (NOT shard:roomName)
  // and must exclude other shards and invalid terrains
  assert.deepEqual(Object.keys(delta.rooms ?? {}), ['W14N23']);
  assert.deepEqual(Object.keys(delta.terrains ?? {}), ['W14N23']);
  assert.deepEqual(Object.keys(delta.roomMap2 ?? {}), ['W14N23']);
  assert.deepEqual(Object.keys(delta.users ?? {}).sort(), ['u1', 'u2']);
  assert.deepEqual(delta.badges, {Alice: SAMPLE_BADGE_A});
});

test('computeWorldDataDelta returns null when nothing materially changed', () => {
  const prev = makeBaseState();
  const next: SeamlessWorldSyncState = {
    ...prev,
    // New object references with identical values for bounds & statsMax
    bounds: {...prev.bounds},
    statsMax: {...prev.statsMax},
  };

  assert.equal(computeWorldDataDelta(prev, next), null);
});

test('computeWorldDataDelta emits only changed dictionary keys and ignores unchanged keys', () => {
  const prev = makeBaseState();
  const newRoom = makeRoomStat('shard0', 'W15N22', 'u2');
  const otherShardRoom = makeRoomStat('shard2', 'W1S1', 'u1');
  const next: SeamlessWorldSyncState = {
    ...prev,
    roomsByKey: {
      ...prev.roomsByKey,
      'shard0:W15N22': newRoom,
      'shard2:W1S1': otherShardRoom,
    },
    badgesByUsername: {
      ...prev.badgesByUsername,
      Bob: SAMPLE_BADGE_B,
      Invalid: 'https://example.com/not-data-uri.svg',
    },
  };

  const delta = computeWorldDataDelta(prev, next);
  assert.ok(delta);
  assert.equal(delta.shard, undefined);
  assert.equal(delta.resetShardData, undefined);
  assert.equal(delta.bounds, undefined);
  assert.equal(delta.displayMode, undefined);
  assert.equal(delta.terrains, undefined);
  assert.equal(delta.roomMap2, undefined);
  assert.equal(delta.users, undefined);
  assert.deepEqual(Object.keys(delta.rooms ?? {}), ['W15N22']);
  assert.equal(delta.rooms?.W15N22, newRoom);
  assert.deepEqual(delta.badges, {Bob: SAMPLE_BADGE_B});
});

test('computeWorldDataDelta sets resetShardData on shard change and emits only new shard data', () => {
  const prev = makeBaseState();
  const next: SeamlessWorldSyncState = {
    ...prev,
    shard: 'shard1',
    selectedRoomName: null,
  };

  const delta = computeWorldDataDelta(prev, next);
  assert.ok(delta);
  assert.equal(delta.shard, 'shard1');
  assert.equal(delta.resetShardData, true);
  assert.deepEqual(Object.keys(delta.rooms ?? {}), ['E23S11']);
  assert.deepEqual(Object.keys(delta.terrains ?? {}), ['E23S11']);
  assert.deepEqual(Object.keys(delta.roomMap2 ?? {}), ['E23S11']);
  // Global users & badges were unchanged so must NOT be resent
  assert.equal(delta.users, undefined);
  assert.equal(delta.badges, undefined);
  // statsMax is re-sent on shard reset so renderer does not lose active statsMax
  assert.deepEqual(delta.statsMax, {energyHarvested8: 50000});
});

test('computeWorldDataDelta resets shard data when serverUrl changes even if shard name stays identical', () => {
  const prev: SeamlessWorldSyncState = {
    ...makeBaseState(),
    serverUrl: 'https://screeps.com',
    shard: 'shard0',
  };
  const next: SeamlessWorldSyncState = {
    ...prev,
    serverUrl: 'https://screeps.com/ptr',
    shard: 'shard0',
    roomsByKey: {},
    terrainsByKey: {},
    roomMap2ByKey: {},
  };

  const delta = computeWorldDataDelta(prev, next);
  assert.ok(delta);
  assert.equal(delta.shard, 'shard0');
  assert.equal(delta.resetShardData, true);
});

test('computeWorldDataDelta tracks scalar transitions like displayMode, selectedRoomName, isDark, tileBaseUrl', () => {
  const prev = makeBaseState();
  const next: SeamlessWorldSyncState = {
    ...prev,
    displayMode: 'minerals0',
    selectedRoomName: 'e12s5',
    isDark: false,
    tileBaseUrl: null,
  };

  const delta = computeWorldDataDelta(prev, next);
  assert.ok(delta);
  assert.deepEqual(delta, {
    displayMode: 'minerals0',
    selectedRoomName: 'E12S5',
    isDark: false,
    tileBaseUrl: null,
  });
});

test('shouldSyncLiveRoomSession manages open/close lifecycle across tab focus, auth, and focus room', () => {
  assert.deepEqual(
    shouldSyncLiveRoomSession({
      isScreenFocused: true,
      focusedLiveRoom: ' e44n28 ',
      shard: 'shard2',
      authMode: 'live',
    }),
    {shouldOpen: true, roomName: 'E44N28', shard: 'shard2', reason: 'active'},
  );

  assert.deepEqual(
    shouldSyncLiveRoomSession({
      isScreenFocused: true,
      focusedLiveRoom: 'W14N23',
      shard: 'shard0',
      authMode: 'demo',
    }),
    {shouldOpen: true, roomName: 'W14N23', shard: 'shard0', reason: 'active'},
  );

  // Leaving the world tab must close the live WS even while focusedLiveRoom is preserved
  assert.deepEqual(
    shouldSyncLiveRoomSession({
      isScreenFocused: false,
      focusedLiveRoom: 'E44N28',
      shard: 'shard2',
      authMode: 'live',
    }),
    {shouldOpen: false, roomName: null, shard: 'shard2', reason: 'unfocused'},
  );

  assert.deepEqual(
    shouldSyncLiveRoomSession({
      isScreenFocused: true,
      focusedLiveRoom: null,
      shard: 'shard2',
      authMode: 'live',
    }),
    {shouldOpen: false, roomName: null, shard: 'shard2', reason: 'no_focused_room'},
  );

  assert.deepEqual(
    shouldSyncLiveRoomSession({
      isScreenFocused: true,
      focusedLiveRoom: 'E44N28',
      shard: 'shard2',
      authMode: 'unauthenticated',
    }),
    {shouldOpen: false, roomName: null, shard: 'shard2', reason: 'unauthenticated'},
  );

  assert.deepEqual(
    shouldSyncLiveRoomSession({
      isScreenFocused: true,
      focusedLiveRoom: 'INVALID_ROOM',
      shard: 'shard2',
      authMode: 'live',
    }),
    {shouldOpen: false, roomName: null, shard: 'shard2', reason: 'invalid_room'},
  );
});

test('buildVisibleRoomWindowFromMessage converts outbound visibleWindowChanged to VisibleRoomWindow', () => {
  const win = buildVisibleRoomWindowFromMessage({
    type: 'visibleWindowChanged',
    startWx: -1,
    endWx: 0,
    startWy: -1,
    endWy: 0,
    cols: 2,
    rows: 2,
    rooms: ['W0N0', 'E0N0', 'W0S0', 'E0S0'],
    lod: 'detail',
    cellPx: 96,
    wantTerrainTiles: true,
  });

  assert.equal(win.cols, 2);
  assert.equal(win.rows, 2);
  assert.equal(win.lod, 'detail');
  assert.equal(win.cellPx, 96);
  assert.equal(win.wantTerrainTiles, true);
  assert.deepEqual(win.rooms, ['W0N0', 'E0N0', 'W0S0', 'E0S0']);
  assert.equal(win.cells.length, 4);
  assert.deepEqual(win.cells[0], {wx: -1, wy: -1, roomName: 'W0N0', sectorKind: 'highway'});
  assert.deepEqual(win.cells[3], {wx: 0, wy: 0, roomName: 'E0S0', sectorKind: 'highway'});

  const legacyWin = buildVisibleRoomWindowFromMessage({
    type: 'visibleWindowChanged',
    startWx: -1,
    endWx: 0,
    startWy: -1,
    endWy: 0,
    cols: 2,
    rows: 2,
    rooms: ['W0N0', 'E0N0', 'W0S0', 'E0S0'],
    lod: 'overview',
    cellPx: 17,
  });
  assert.equal('wantTerrainTiles' in legacyWin, false);
});

test('computeWorldDataDelta payloads apply cleanly to WorldMapRenderer across initial load and shard switch', () => {
  const fakeCanvas = {
    width: 0,
    height: 0,
    style: {width: '', height: ''},
    getContext: () => null,
  } as unknown as HTMLCanvasElement;

  const renderer = new WorldMapRenderer({
    canvas: fakeCanvas,
    onAssetLoaded: () => {},
  });

  const s0 = makeBaseState();
  renderer.initWorld({
    shard: s0.shard,
    bounds: s0.bounds,
    currentUserId: s0.currentUserId,
    displayMode: s0.displayMode,
    tileBaseUrl: s0.tileBaseUrl,
    isDark: s0.isDark,
  });

  const initialDelta = computeWorldDataDelta(null, s0);
  assert.ok(initialDelta);
  renderer.applyWorldData(initialDelta);

  assert.equal(renderer.shard, 'shard0');
  assert.equal(renderer.getRoomStat('W14N23')?.ownerUserId, 'u1');
  assert.equal(renderer.getRoomStat('E23S11'), undefined);

  // Switch shard -> renderer must drop shard0 rooms and load shard1 rooms keyed by bare roomName
  const s1: SeamlessWorldSyncState = {
    ...s0,
    shard: 'shard1',
    selectedRoomName: 'E23S11',
  };
  const shardDelta = computeWorldDataDelta(s0, s1);
  assert.ok(shardDelta);
  assert.equal(shardDelta.resetServerData, undefined);
  renderer.applyWorldData(shardDelta);

  assert.equal(renderer.shard, 'shard1');
  assert.equal(renderer.selectedRoomName, 'E23S11');
  assert.equal(renderer.getRoomStat('W14N23'), undefined);
  assert.equal(renderer.getRoomStat('E23S11')?.ownerUserId, 'u2');
});

test('computeWorldDataDelta emits resetServerData and full users/badges on serverUrl or authMode switch while preserving same-server shard diff', () => {
  const prev: SeamlessWorldSyncState = {
    ...makeBaseState(),
    serverUrl: 'https://screeps.com',
    authMode: 'live',
    shard: 'shard0',
  };

  // Same-server shard change keeps resetServerData undefined and omits unchanged users/badges
  const shardOnlyDelta = computeWorldDataDelta(prev, {
    ...prev,
    shard: 'shard1',
  });
  assert.ok(shardOnlyDelta);
  assert.equal(shardOnlyDelta.resetShardData, true);
  assert.equal(shardOnlyDelta.resetServerData, undefined);
  assert.equal(shardOnlyDelta.users, undefined);
  assert.equal(shardOnlyDelta.badges, undefined);

  // Switching serverUrl even with identical shard name & user objects/URIs sets resetServerData and re-emits users/badges
  const serverDelta = computeWorldDataDelta(prev, {
    ...prev,
    serverUrl: 'http://192.168.31.32:21025',
  });
  assert.ok(serverDelta);
  assert.equal(serverDelta.resetServerData, true);
  assert.equal(serverDelta.resetShardData, true);
  assert.equal(serverDelta.serverUrl, 'http://192.168.31.32:21025');
  assert.equal(serverDelta.authMode, 'live');
  assert.deepEqual(serverDelta.users, prev.usersById);
  assert.deepEqual(serverDelta.badges, {Alice: SAMPLE_BADGE_A});

  // Switching authMode live -> demo on same URL triggers resetServerData and forces full users/badges emission
  const authDelta = computeWorldDataDelta(prev, {
    ...prev,
    authMode: 'demo',
  });
  assert.ok(authDelta);
  assert.equal(authDelta.resetServerData, true);
  assert.equal(authDelta.resetShardData, true);
  assert.equal(authDelta.authMode, 'demo');
  assert.deepEqual(authDelta.users, prev.usersById);
  assert.deepEqual(authDelta.badges, {Alice: SAMPLE_BADGE_A});
});

test('WorldMapRenderer clears users and isolates badge lookup across server switches', () => {
  const fakeCanvas = {
    width: 0,
    height: 0,
    style: {width: '', height: ''},
    getContext: () => null,
  } as unknown as HTMLCanvasElement;

  const renderer = new WorldMapRenderer({
    canvas: fakeCanvas,
    onAssetLoaded: () => {},
  });

  const officialState: SeamlessWorldSyncState = {
    ...makeBaseState(),
    serverUrl: 'https://screeps.com',
    authMode: 'live',
  };
  renderer.initWorld({
    serverUrl: officialState.serverUrl ?? undefined,
    authMode: officialState.authMode,
    shard: officialState.shard,
    bounds: officialState.bounds,
    currentUserId: officialState.currentUserId,
    displayMode: officialState.displayMode,
    tileBaseUrl: officialState.tileBaseUrl,
    isDark: officialState.isDark,
  });
  const officialDelta = computeWorldDataDelta(null, officialState);
  assert.ok(officialDelta);
  renderer.applyWorldData(officialDelta);

  const registry = (renderer as unknown as {badgeRegistry: {getBadgeUri: (k: string) => string | undefined}}).badgeRegistry;
  assert.equal(registry.getBadgeUri('Alice'), SAMPLE_BADGE_A);

  // Switch to private server without Alice's badge -> Alice must resolve to undefined, NOT official badge
  const privateState: SeamlessWorldSyncState = {
    ...officialState,
    serverUrl: 'http://192.168.31.32:21025',
    usersById: {},
    badgesByUsername: {},
    roomsByKey: {},
    terrainsByKey: {},
    roomMap2ByKey: {},
  };
  const switchDelta = computeWorldDataDelta(officialState, privateState);
  assert.ok(switchDelta);
  renderer.applyWorldData(switchDelta);
  assert.equal(registry.getBadgeUri('Alice'), undefined);
});

test('resolveSeamlessWebViewBootState defers mount and timeout until first focus, pauses timeout on blur, and keeps mounted once activated', () => {
  // 1. Cold boot unfocused on another tab: allow HTML preload, do not mount WebView or run timeout
  assert.deepEqual(
    resolveSeamlessWebViewBootState({
      isScreenFocused: false,
      hasBeenFocusedOnce: false,
      hasPreparedHtml: true,
      worldReady: false,
      hasEngineError: false,
    }),
    {
      shouldPreloadHtml: true,
      shouldMountWebView: false,
      shouldRenderWebView: false,
      shouldRunTimeoutGuard: false,
    },
  );

  // 2. First focus while HTML is still loading: activated, but wait for HTML before rendering/timing
  assert.deepEqual(
    resolveSeamlessWebViewBootState({
      isScreenFocused: true,
      hasBeenFocusedOnce: false,
      hasPreparedHtml: false,
      worldReady: false,
      hasEngineError: false,
    }),
    {
      shouldPreloadHtml: true,
      shouldMountWebView: true,
      shouldRenderWebView: false,
      shouldRunTimeoutGuard: false,
    },
  );

  // 3. First focus with HTML ready: mount WebView and start timeout guard
  assert.deepEqual(
    resolveSeamlessWebViewBootState({
      isScreenFocused: true,
      hasBeenFocusedOnce: false,
      hasPreparedHtml: true,
      worldReady: false,
      hasEngineError: false,
    }),
    {
      shouldPreloadHtml: true,
      shouldMountWebView: true,
      shouldRenderWebView: true,
      shouldRunTimeoutGuard: true,
    },
  );

  // 4. Switch away before worldReady: keep WebView mounted, pause timeout guard
  assert.deepEqual(
    resolveSeamlessWebViewBootState({
      isScreenFocused: false,
      hasBeenFocusedOnce: true,
      hasPreparedHtml: true,
      worldReady: false,
      hasEngineError: false,
    }),
    {
      shouldPreloadHtml: true,
      shouldMountWebView: true,
      shouldRenderWebView: true,
      shouldRunTimeoutGuard: false,
    },
  );

  // 5. Return to World tab while still not ready: resume timeout guard
  assert.deepEqual(
    resolveSeamlessWebViewBootState({
      isScreenFocused: true,
      hasBeenFocusedOnce: true,
      hasPreparedHtml: true,
      worldReady: false,
      hasEngineError: false,
    }),
    {
      shouldPreloadHtml: true,
      shouldMountWebView: true,
      shouldRenderWebView: true,
      shouldRunTimeoutGuard: true,
    },
  );

  // 6. Switch away after worldReady: stay permanently mounted with timeout disabled
  assert.deepEqual(
    resolveSeamlessWebViewBootState({
      isScreenFocused: false,
      hasBeenFocusedOnce: true,
      hasPreparedHtml: true,
      worldReady: true,
      hasEngineError: false,
    }),
    {
      shouldPreloadHtml: true,
      shouldMountWebView: true,
      shouldRenderWebView: true,
      shouldRunTimeoutGuard: false,
    },
  );

  // 7. Engine error stops rendering WebView and stops timeout guard
  assert.deepEqual(
    resolveSeamlessWebViewBootState({
      isScreenFocused: true,
      hasBeenFocusedOnce: true,
      hasPreparedHtml: true,
      worldReady: false,
      hasEngineError: true,
    }),
    {
      shouldPreloadHtml: true,
      shouldMountWebView: true,
      shouldRenderWebView: false,
      shouldRunTimeoutGuard: false,
    },
  );
});

test('advanceSeamlessBootStage progresses monotonically and ignores late onLoadStart/onLoadEnd after ready', () => {
  let stage: SeamlessBootStage = 'loading_html';
  stage = advanceSeamlessBootStage(stage, 'html_loaded_unfocused');
  assert.equal(stage, 'waiting_focus');

  stage = advanceSeamlessBootStage(stage, 'mount_webview');
  assert.equal(stage, 'mounting_webview');

  stage = advanceSeamlessBootStage(stage, 'load_start');
  assert.equal(stage, 'loading_document');

  stage = advanceSeamlessBootStage(stage, 'load_end');
  assert.equal(stage, 'waiting_ready');

  stage = advanceSeamlessBootStage(stage, 'bridge_ready');
  assert.equal(stage, 'waiting_world_ready');

  stage = advanceSeamlessBootStage(stage, 'world_ready');
  assert.equal(stage, 'ready');

  // Out-of-order: bridge `ready` arrives before native `onLoadEnd` -> late load events must not regress stage
  const afterEarlyReady = advanceSeamlessBootStage('loading_document', 'bridge_ready');
  assert.equal(afterEarlyReady, 'waiting_world_ready');
  assert.equal(advanceSeamlessBootStage(afterEarlyReady, 'load_start'), 'waiting_world_ready');
  assert.equal(advanceSeamlessBootStage(afterEarlyReady, 'load_end'), 'waiting_world_ready');

  // Late load events after `ready` must also be ignored
  assert.equal(advanceSeamlessBootStage('ready', 'load_start'), 'ready');
  assert.equal(advanceSeamlessBootStage('ready', 'load_end'), 'ready');
  assert.equal(advanceSeamlessBootStage('ready', 'bridge_ready'), 'ready');
});

test('shouldFetchViewportFallbackTerrains aligns with WorldMapRenderer LOD thresholds across mid-far zoom', () => {
  const rooms200 = Array.from({length: 200}, (_, idx) => `E${idx % 20}S${Math.floor(idx / 20)}`);

  // Mid-far zoom (cellPx = 30, 200 rooms): even though legacy MapLodLevel is 'overview',
  // WorldMapRenderer renders terrain so fallback terrains MUST be fetched.
  assert.equal(
    shouldFetchViewportFallbackTerrains({
      rooms: rooms200,
      cols: 20,
      rows: 10,
      lod: 'overview',
      cellPx: 30,
    }),
    true,
  );

  // Below 18px macro overview -> skip fallback terrain fetches
  assert.equal(
    shouldFetchViewportFallbackTerrains({
      rooms: rooms200,
      cols: 20,
      rows: 10,
      lod: 'overview',
      cellPx: 16,
    }),
    false,
  );

  // Huge viewport (> 450 on-screen rooms) -> skip fallback terrain fetches
  const rooms600 = Array.from({length: 600}, (_, idx) => `E${idx % 30}S${Math.floor(idx / 30)}`);
  assert.equal(
    shouldFetchViewportFallbackTerrains({
      rooms: rooms600,
      cols: 30,
      rows: 20,
      lod: 'overview',
      cellPx: 24,
    }),
    false,
  );
});

test('resolveViewportTileLod and shouldFetchViewportMapTiles handle mid-zoom, overscan, empty rooms, and missing cellPx', () => {
  const makeRooms = (cols: number, rows: number) =>
    Array.from({length: cols * rows}, (_, idx) => `E${idx % cols}S${Math.floor(idx / cols)}`);

  const rooms200 = makeRooms(20, 10);
  // Mid-zoom range (18pt <= cellPx < 56pt) with legacy overview lod must keep tiles active
  for (const cellPx of [18, 24, 40, 55]) {
    const win = {rooms: rooms200, cols: 20, rows: 10, lod: 'overview' as const, cellPx};
    assert.equal(resolveViewportTileLod(win), 'terrain');
    assert.equal(shouldFetchViewportMapTiles(win), true);
    assert.equal(shouldFetchViewportFallbackTerrains(win), true);
  }

  // True macro overview (cellPx < 18) must disable tiles
  const belowThresholdWin = {
    rooms: rooms200,
    cols: 20,
    rows: 10,
    lod: 'overview' as const,
    cellPx: 17.9,
  };
  assert.equal(resolveViewportTileLod(belowThresholdWin), 'overview');
  assert.equal(shouldFetchViewportMapTiles(belowThresholdWin), false);
  assert.equal(shouldFetchViewportFallbackTerrains(belowThresholdWin), false);

  // Overscan stripping: 24x22 = 528 raw rooms -> 22x20 = 440 approx on-screen rooms (<= 450)
  const overscanAllowed = {
    rooms: makeRooms(24, 22),
    cols: 24,
    rows: 22,
    lod: 'overview' as const,
    cellPx: 24,
  };
  assert.equal(resolveViewportTileLod(overscanAllowed), 'terrain');
  assert.equal(shouldFetchViewportMapTiles(overscanAllowed), true);
  assert.equal(shouldFetchViewportFallbackTerrains(overscanAllowed), true);

  // Overscan stripping: 25x23 = 575 raw rooms -> 23x21 = 483 approx on-screen rooms (> 450)
  const overscanExceeded = {
    rooms: makeRooms(25, 23),
    cols: 25,
    rows: 23,
    lod: 'overview' as const,
    cellPx: 24,
  };
  assert.equal(resolveViewportTileLod(overscanExceeded), 'overview');
  assert.equal(shouldFetchViewportMapTiles(overscanExceeded), false);
  assert.equal(shouldFetchViewportFallbackTerrains(overscanExceeded), false);

  // Empty room list always resolves to overview even at detail zoom
  const emptyWin = {rooms: [], cols: 0, rows: 0, lod: 'detail' as const, cellPx: 88};
  assert.equal(resolveViewportTileLod(emptyWin), 'overview');
  assert.equal(shouldFetchViewportMapTiles(emptyWin), false);
  assert.equal(shouldFetchViewportFallbackTerrains(emptyWin), false);

  // Missing or invalid cellPx falls back to legacy win.lod
  for (const badCellPx of [undefined, 0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
    const overviewFallback = {
      rooms: rooms200,
      cols: 20,
      rows: 10,
      lod: 'overview' as const,
      cellPx: badCellPx,
    };
    assert.equal(resolveViewportTileLod(overviewFallback), 'overview');
    assert.equal(shouldFetchViewportMapTiles(overviewFallback), false);

    const standardFallback = {
      rooms: rooms200,
      cols: 20,
      rows: 10,
      lod: 'standard' as const,
      cellPx: badCellPx,
    };
    assert.equal(resolveViewportTileLod(standardFallback), 'terrain');
    assert.equal(shouldFetchViewportMapTiles(standardFallback), true);
  }

  // Authoritative wantTerrainTiles overrides legacy overscan approximation in both directions
  const authTrueWin = {
    rooms: rooms200,
    cols: 20,
    rows: 10,
    lod: 'overview' as const,
    cellPx: 17.5,
    wantTerrainTiles: true,
  };
  assert.equal(resolveViewportTileLod(authTrueWin), 'terrain');
  assert.equal(shouldFetchViewportMapTiles(authTrueWin), true);
  assert.equal(shouldFetchViewportFallbackTerrains(authTrueWin), true);

  const authFalseWin = {
    rooms: rooms200,
    cols: 20,
    rows: 10,
    lod: 'detail' as const,
    cellPx: 88,
    wantTerrainTiles: false,
  };
  assert.equal(resolveViewportTileLod(authFalseWin), 'overview');
  assert.equal(shouldFetchViewportMapTiles(authFalseWin), false);
  assert.equal(shouldFetchViewportFallbackTerrains(authFalseWin), false);

  // Empty rooms remain overview even if wantTerrainTiles is true
  assert.equal(
    resolveViewportTileLod({rooms: [], cols: 0, rows: 0, lod: 'detail', cellPx: 88, wantTerrainTiles: true}),
    'overview',
  );
});

test('selectNextFallbackTerrainBatch prioritizes forced rooms, orders viewport center-out, and drains >24 rooms across batches', () => {
  const viewportRooms: string[] = [];
  for (let y = 0; y < 6; y++) {
    for (let x = 0; x < 10; x++) {
      viewportRooms.push(`E${x}S${y}`);
    }
  }
  // 60 rooms total: center is around (4.5, 2.5) -> E4S2 / E5S2 / E4S3 / E5S3
  const terrainsByKey: Record<string, string> = {
    'shardSeason:E4S2': '0'.repeat(2500),
  };
  const roomsByKey: Record<string, Pick<MapRoomStat, 'status'>> = {
    'shardSeason:E5S2': {status: 'closed'},
  };
  const inFlightKeys = new Set<string>(['shardSeason:E4S3']);
  const failedKeys = new Set<string>(['shardSeason:E0S0']);

  // Batch 1: forced room E9S5 must come first, followed by closest eligible center rooms
  const first = selectNextFallbackTerrainBatch({
    shard: 'shardSeason',
    forcedRooms: ['E9S5'],
    viewportRooms,
    roomsByKey,
    terrainsByKey,
    inFlightKeys,
    failedKeys,
    batchSize: FALLBACK_TERRAIN_BATCH_CONCURRENCY,
  });
  assert.equal(first.batch.length, FALLBACK_TERRAIN_BATCH_CONCURRENCY);
  assert.equal(first.batch[0], 'E9S5');
  assert.equal(first.batch[1], 'E5S3');
  assert.equal(first.batch.includes('E4S2'), false, 'already cached room must be skipped');
  assert.equal(first.batch.includes('E5S2'), false, 'closed room must be skipped');
  assert.equal(first.batch.includes('E4S3'), false, 'in-flight room must be skipped');
  assert.equal(first.batch.includes('E0S0'), false, 'failed room must be skipped');

  // Simulate draining ALL remaining rooms across multiple batches (must exceed old 24-room cap)
  let totalFetched = 0;
  let forced: string[] = ['E9S5'];
  inFlightKeys.clear();
  while (true) {
    const next = selectNextFallbackTerrainBatch({
      shard: 'shardSeason',
      forcedRooms: forced,
      viewportRooms,
      roomsByKey,
      terrainsByKey,
      inFlightKeys,
      failedKeys,
      batchSize: 5,
    });
    forced = [];
    if (next.batch.length === 0) break;
    for (const roomName of next.batch) {
      terrainsByKey[`shardSeason:${roomName}`] = '0'.repeat(2500);
      totalFetched += 1;
    }
  }

  // 60 rooms minus 1 pre-cached (E4S2), 1 closed (E5S2), 1 failed (E0S0) = 57 fetched across 12 batches
  assert.equal(totalFetched, 57);
});

test('computeWorldDataDelta tracks world map preferences, showDecorations, and mapVisual incrementally', () => {
  const visualA = JSON.stringify({t: 'c', x: 25, y: 25, n: 'W14N23', r: 8});
  const base = makeBaseState({
    showDecorations: true,
    showPlayerUnits: true,
    unitsColorMode: 'badge',
    showMapVisuals: true,
    showZones: true,
    highlightMode: 'claimable',
    mapVisual: visualA,
  });

  const initialDelta = computeWorldDataDelta(null, base);
  assert.ok(initialDelta);
  assert.equal(initialDelta.showDecorations, true);
  assert.equal(initialDelta.showPlayerUnits, true);
  assert.equal(initialDelta.unitsColorMode, 'badge');
  assert.equal(initialDelta.showMapVisuals, true);
  assert.equal(initialDelta.showZones, true);
  assert.equal(initialDelta.highlightMode, 'claimable');
  assert.equal(initialDelta.mapVisual, visualA);

  // Unchanged snapshot emits null
  assert.equal(computeWorldDataDelta(base, {...base}), null);

  // Toggling preferences and clearing mapVisual emits only changed fields
  const toggled: SeamlessWorldSyncState = {
    ...base,
    showDecorations: false,
    showPlayerUnits: false,
    unitsColorMode: 'classic',
    showMapVisuals: false,
    showZones: false,
    highlightMode: 'power',
    mapVisual: null,
  };
  const toggleDelta = computeWorldDataDelta(base, toggled);
  assert.deepEqual(toggleDelta, {
    showDecorations: false,
    showPlayerUnits: false,
    unitsColorMode: 'classic',
    showMapVisuals: false,
    showZones: false,
    highlightMode: 'power',
    mapVisual: null,
  });
});

test('selectSkinnedRoomsNeedingTerrain returns only visible rooms with floor/wall skins missing local terrain', () => {
  const roomsByKey: Record<string, Pick<MapRoomStat, 'status' | 'skin'>> = {
    'shard3:W11N32': {
      status: 'normal',
      skin: {
        floor: {floorBackgroundColor: '#8eff99', floorBackgroundBrightness: 1, swampColor: '#cda418'},
      },
    },
    'shard3:W12N29': {
      status: 'normal',
      skin: {
        wall: {backgroundColor: '#322932', backgroundBrightness: 1},
      },
    },
    'shard3:W14N29': {
      status: 'normal',
      skin: {
        graffiti: [
          {
            url: 'https://static.screeps.com/decorations/g.png',
            x: 10,
            y: 10,
            width: 5,
            height: 5,
            alpha: 1,
            brightness: 1,
            rotation: 0,
            flip: false,
          },
        ],
      },
    },
    'shard3:W13N33': {
      status: 'closed',
      skin: {
        wall: {backgroundColor: '#37170f', backgroundBrightness: 1},
      },
    },
  };
  const terrainsByKey: Record<string, string> = {
    'shard3:W11N32': '0'.repeat(2500),
  };

  assert.deepEqual(
    selectSkinnedRoomsNeedingTerrain({
      shard: 'shard3',
      rooms: ['W11N32', 'W12N29', 'W14N29', 'W13N33', 'W10N30'],
      roomsByKey,
      terrainsByKey,
      showDecorations: true,
    }),
    ['W12N29'],
  );

  // Disabled decorations switch requests no extra terrain
  assert.deepEqual(
    selectSkinnedRoomsNeedingTerrain({
      shard: 'shard3',
      rooms: ['W12N29'],
      roomsByKey,
      terrainsByKey: {},
      showDecorations: false,
    }),
    [],
  );
});

test('computeWorldDataDelta emits managedTileCache, tileDataUris incrementally, and resetTileCache on tile clear', () => {
  const tileA = 'data:image/png;base64,iVBORw0KGgo=';
  const tileB = 'data:image/png;base64,R0lGODlhAQAB';

  const base: SeamlessWorldSyncState = {
    ...makeBaseState(),
    managedTileCache: true,
    tileCacheResetRevision: 0,
    tileDataUrisByKey: {
      'shard0:W14N23': tileA,
      'shard1:E23S11': tileB,
    },
  };

  const initialDelta = computeWorldDataDelta(null, base);
  assert.ok(initialDelta);
  assert.equal(initialDelta.managedTileCache, true);
  assert.deepEqual(initialDelta.tileDataUris, {W14N23: tileA});

  // Unchanged tile map returns null
  assert.equal(computeWorldDataDelta(base, {...base}), null);

  // Adding one newly cached tile emits ONLY the added room
  const withAdded: SeamlessWorldSyncState = {
    ...base,
    tileDataUrisByKey: {
      ...base.tileDataUrisByKey,
      'shard0:W14N24': tileB,
    },
  };
  const addedDelta = computeWorldDataDelta(base, withAdded);
  assert.deepEqual(addedDelta, {tileDataUris: {W14N24: tileB}});

  // Explicit cache reset revision emits resetTileCache and clears stale injected URIs
  const afterClear: SeamlessWorldSyncState = {
    ...withAdded,
    tileCacheResetRevision: 1,
    tileDataUrisByKey: {},
  };
  const clearDelta = computeWorldDataDelta(withAdded, afterClear);
  assert.deepEqual(clearDelta, {resetTileCache: true});
});

test('selectNextFallbackTerrainBatch respects cooldowns, reports retry delay, and retries once expired', () => {
  const t0 = 1_000_000;
  const failedRetryAtByKey = new Map<string, number>([
    ['shard0:W1N1', t0 + FALLBACK_TERRAIN_RETRY_COOLDOWN_MS],
    ['shard0:W1N2', t0 + 4_000],
  ]);
  const roomsByKey: Record<string, Pick<MapRoomStat, 'status'>> = {
    'shard0:W2N2': {status: 'out of borders'},
  };

  // While cooling down and with all other rooms out of borders, batch is empty and earliest delay is reported
  const blocked = selectNextFallbackTerrainBatch({
    shard: 'shard0',
    forcedRooms: [],
    viewportRooms: ['W1N1', 'W1N2', 'W2N2'],
    roomsByKey,
    terrainsByKey: {},
    inFlightKeys: new Set(),
    failedRetryAtByKey,
    nowMs: t0,
  });
  assert.deepEqual(blocked.batch, []);
  assert.equal(blocked.nextRetryInMs, 4_000);

  // Once W1N2 cooldown expires, it is selected immediately while W1N1 keeps waiting
  const partialRetry = selectNextFallbackTerrainBatch({
    shard: 'shard0',
    forcedRooms: [],
    viewportRooms: ['W1N1', 'W1N2', 'W2N2'],
    roomsByKey,
    terrainsByKey: {},
    inFlightKeys: new Set(),
    failedRetryAtByKey,
    nowMs: t0 + 4_000,
  });
  assert.deepEqual(partialRetry.batch, ['W1N2']);
  assert.equal(partialRetry.nextRetryInMs, FALLBACK_TERRAIN_RETRY_COOLDOWN_MS - 4_000);

  // Once all cooldowns expire, every valid room is eligible and nextRetryInMs becomes null
  const allExpired = selectNextFallbackTerrainBatch({
    shard: 'shard0',
    forcedRooms: [],
    viewportRooms: ['W1N1', 'W1N2', 'W2N2'],
    roomsByKey,
    terrainsByKey: {},
    inFlightKeys: new Set(),
    failedRetryAtByKey,
    nowMs: t0 + FALLBACK_TERRAIN_RETRY_COOLDOWN_MS,
  });
  assert.deepEqual(allExpired.batch, ['W1N2', 'W1N1']);
  assert.equal(allExpired.nextRetryInMs, null);
});

test('selectNextFallbackTerrainBatch honors batchLimit parameter up to 25 without breaking default', () => {
  const rooms = Array.from({length: 30}, (_, idx) => `W${idx}N0`);
  const defaultSel = selectNextFallbackTerrainBatch({
    shard: 'shard0',
    forcedRooms: [],
    viewportRooms: rooms,
    roomsByKey: {},
    terrainsByKey: {},
    inFlightKeys: new Set(),
  });
  assert.equal(defaultSel.batch.length, FALLBACK_TERRAIN_BATCH_CONCURRENCY);

  const batchSel = selectNextFallbackTerrainBatch({
    shard: 'shard0',
    forcedRooms: [],
    viewportRooms: rooms,
    roomsByKey: {},
    terrainsByKey: {},
    inFlightKeys: new Set(),
    batchLimit: 25,
  });
  assert.equal(batchSel.batch.length, 25);
  assert.equal(batchSel.remainingCount, 5);
});
