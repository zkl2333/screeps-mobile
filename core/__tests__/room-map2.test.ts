import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildRoomMap2SvgPaths,
  createDemoRoomMap2,
  formatRoomMap2Channel,
  getClassicOtherPlayerRedPalette,
  normalizeRoomMap2Payload,
  resolveUnitPixelColor,
  ROOM_MAP2_COLORS,
} from '../room-map2.ts';
import {createDemoLiveRoomSession} from '../live-room-demo.ts';
import {createDemoWorldMapState} from '../world-map.ts';

test('formatRoomMap2Channel formats multi-shard and shardless private server channels', () => {
  assert.equal(formatRoomMap2Channel('W14N23', 'shard0'), 'roomMap2:shard0/W14N23');
  assert.equal(formatRoomMap2Channel(' w19n28 ', 'shardSeason'), 'roomMap2:shardSeason/W19N28');
  assert.equal(formatRoomMap2Channel('E5S3'), 'roomMap2:E5S3');
  assert.equal(formatRoomMap2Channel('e5s3', ''), 'roomMap2:E5S3');
  assert.equal(formatRoomMap2Channel('E5S3', null), 'roomMap2:E5S3');
});

test('normalizeRoomMap2Payload parses flat official payloads, groups users, and filters invalid coords', () => {
  const raw = {
    r: [
      [10, 12],
      [50, 10], // out of bounds
      [-1, 5], // out of bounds
    ],
    w: [[15, 15]],
    s: [[8, 9], [40, 38]],
    m: [[42, 11]],
    k: [[22, 33]],
    p: [[25, 25]],
    pb: [[18, 29]],
    c: [[14, 36]],
    user_me: [
      [25, 24],
      [26, 24],
      ['bad', 10],
    ],
    '2': [[18, 28]],
    '3': [[23, 33]],
    user_enemy: [[30, 12]],
    empty_non_array: 'ignore-me',
  };

  const normalized = normalizeRoomMap2Payload(raw);
  assert.deepEqual(normalized.r, [[10, 12]]);
  assert.deepEqual(normalized.w, [[15, 15]]);
  assert.deepEqual(normalized.s, [[8, 9], [40, 38]]);
  assert.deepEqual(normalized.m, [[42, 11]]);
  assert.deepEqual(normalized.k, [[22, 33]]);
  assert.deepEqual(normalized.p, [[25, 25]]);
  assert.deepEqual(normalized.pb, [[18, 29]]);
  assert.deepEqual(normalized.c, [[14, 36]]);
  assert.deepEqual(normalized.users.user_me, [[25, 24], [26, 24]]);
  assert.deepEqual(normalized.users['2'], [[18, 28]]);
  assert.deepEqual(normalized.users['3'], [[23, 33]]);
  assert.deepEqual(normalized.users.user_enemy, [[30, 12]]);
  assert.equal(normalized.users.empty_non_array, undefined);

  // Handles null / malformed input safely
  const empty = normalizeRoomMap2Payload(null);
  assert.equal(empty.r.length, 0);
  assert.deepEqual(empty.users, {});
});

test('buildRoomMap2SvgPaths groups own, NPC, other players, and terrain feature paths cleanly', () => {
  const data = normalizeRoomMap2Payload({
    r: [[10, 12], [11, 12]],
    w: [[15, 15]],
    s: [[8, 9]],
    m: [[42, 11]],
    k: [[22, 33]],
    p: [[25, 25]],
    pb: [[18, 29]],
    c: [[14, 36]],
    me_id: [[25, 24]],
    '2': [[18, 28]],
    '3': [[23, 33]],
    rival_id: [[30, 12]],
  });

  const paths = buildRoomMap2SvgPaths(data, 'me_id');
  assert.equal(paths.hasAny, true);
  assert.equal(paths.roadPath, 'M10 12h1v1h-1zM11 12h1v1h-1z');
  assert.equal(paths.wallPath, 'M15 15h1v1h-1z');
  assert.ok(paths.sourcePath.length > 0);
  assert.ok(paths.mineralPath.length > 0);
  assert.ok(paths.keeperLairPath.length > 0);
  assert.ok(paths.portalPath.length > 0);
  assert.ok(paths.powerBankPath.length > 0);
  assert.ok(paths.controllerPath.length > 0);
  assert.equal(paths.ownPath, 'M25 24h1v1h-1z');
  assert.equal(paths.npcPath, 'M18 28h1v1h-1zM23 33h1v1h-1z');
  assert.equal(paths.otherPath, 'M30 12h1v1h-1z');

  const emptyPaths = buildRoomMap2SvgPaths(null, 'me_id');
  assert.equal(emptyPaths.hasAny, false);
  assert.equal(emptyPaths.ownPath, '');
});

test('createDemoRoomMap2 deterministically generates realistic claimed, highway, center, and SK rooms', () => {
  const demo = createDemoWorldMapState(
    'shard0',
    ['W14N23', 'W14N22', 'W10N20', 'W15N25', 'W14N24', 'W16N24'],
    1_700_000_000_000,
  );

  // Claimed RCL 8 room (W14N23): base structures, roads, walls, sources, controller, mineral
  const claimedA = createDemoRoomMap2('W14N23', demo.rooms.W14N23, demo.terrains.W14N23);
  const claimedB = createDemoRoomMap2('W14N23', demo.rooms.W14N23, demo.terrains.W14N23);
  assert.deepEqual(claimedA, claimedB);
  assert.ok(claimedA.s.length >= 1, 'claimed room should have sources');
  assert.equal(claimedA.c.length, 1, 'claimed room should have controller');
  assert.equal(claimedA.m.length, 1, 'claimed room should have mineral');
  assert.ok(claimedA.r.length > 10, 'claimed room should have road network');
  assert.ok(claimedA.w.length > 0, 'RCL 8 claimed room should have perimeter walls');
  assert.ok((claimedA.users.demo_user_001?.length ?? 0) > 10, 'claimed room should have owner structures & creeps');

  // Center room (W15N25): portal cluster
  const center = createDemoRoomMap2('W15N25', demo.rooms.W15N25, demo.terrains.W15N25);
  assert.equal(center.p.length, 9, 'center room should have 3x3 portal cluster');
  assert.equal(center.c.length, 0);

  // Source Keeper room (W16N24): 3 sources, 3 keeper lairs, NPC user '3'
  const sk = createDemoRoomMap2('W16N24', demo.rooms.W16N24, demo.terrains.W16N24);
  assert.equal(sk.s.length, 3);
  assert.equal(sk.k.length, 3);
  assert.ok((sk.users['3']?.length ?? 0) > 0);

  // Highway room with Power enabled -> powerBank + NPC
  const highwayStat = {
    ...demo.rooms.W10N20,
    isPowerEnabled: true,
  };
  const highway = createDemoRoomMap2('W10N20', highwayStat, demo.terrains.W10N20);
  assert.equal(highway.pb.length, 1);
  assert.ok((highway.users['2']?.length ?? 0) > 0);

  // Closed room returns empty layers
  const closed = createDemoRoomMap2('W14N24', {...demo.rooms.W14N24, status: 'closed'});
  assert.equal(closed.s.length, 0);
  assert.equal(closed.c.length, 0);
  assert.deepEqual(closed.users, {});
});

test('resolveUnitPixelColor handles badge lightness floor, classic 63-red hashing, and fixed NPC color', () => {
  // NPC fixed across both modes
  assert.equal(resolveUnitPixelColor('2', {mode: 'badge', currentUserId: 'me'}), ROOM_MAP2_COLORS.npc);
  assert.equal(resolveUnitPixelColor('3', {mode: 'classic', currentUserId: 'me'}), ROOM_MAP2_COLORS.npc);

  // Badge mode: palette index, minimum lightness 0.4 enforcement, and fallback
  const darkBadgeResolved = resolveUnitPixelColor('u_dark', {
    mode: 'badge',
    currentUserId: 'me',
    user: {badge: {color1: '#050510'}},
  });
  assert.notEqual(darkBadgeResolved.toUpperCase(), '#050510');
  const paletteResolved = resolveUnitPixelColor('u_pal', {
    mode: 'badge',
    currentUserId: 'me',
    user: {badge: {color1: 0}},
  });
  assert.match(paletteResolved, /^#[0-9a-fA-F]{6}$/);
  assert.equal(
    resolveUnitPixelColor('u_missing', {mode: 'badge', currentUserId: 'me'}),
    ROOM_MAP2_COLORS.other,
  );

  // Classic mode: own is green, other deterministically hashes into 63-red palette
  assert.equal(
    resolveUnitPixelColor('me', {mode: 'classic', currentUserId: 'me', user: {color: '#112233'}}),
    ROOM_MAP2_COLORS.own,
  );
  const redPalette = new Set(getClassicOtherPlayerRedPalette());
  assert.equal(redPalette.size, 63);
  const hostileColorA = resolveUnitPixelColor('enemy_alpha', {mode: 'classic', currentUserId: 'me'});
  const hostileColorB = resolveUnitPixelColor('enemy_alpha', {mode: 'classic', currentUserId: 'me'});
  assert.equal(hostileColorA, hostileColorB);
  assert.equal(redPalette.has(hostileColorA), true);
});

test('createDemoRoomMap2 anchors live-layout coords on walkable terrain and scales density with RCL', () => {
  const demo = createDemoWorldMapState('shard0', ['W14N23', 'W15N23'], 1_700_000_000_000);
  const w14Terrain = demo.terrains.W14N23;
  const rcl8Map2 = createDemoRoomMap2('W14N23', demo.rooms.W14N23, w14Terrain);
  const rcl6Map2 = createDemoRoomMap2('W15N23', demo.rooms.W15N23, demo.terrains.W15N23);
  const rcl4Map2 = createDemoRoomMap2(
    'W14N23',
    {...demo.rooms.W14N23, ownerLevel: 4},
    w14Terrain,
  );

  const assertWalkablePoints = (points: ReadonlyArray<readonly [number, number]>, label: string) => {
    for (const [x, y] of points) {
      const ch = w14Terrain[y * 50 + x];
      assert.ok(ch !== '1' && ch !== '3', `${label} (${x},${y}) placed on wall tile '${ch}'`);
    }
  };

  assertWalkablePoints(rcl8Map2.r, 'road');
  assertWalkablePoints(rcl8Map2.w, 'wall');
  assertWalkablePoints(rcl8Map2.users.demo_user_001 ?? [], 'owner');
  assertWalkablePoints(rcl8Map2.c, 'controller');

  // RCL 8 flagship colonies get richer roads, ramparts/core clusters than RCL 6, and perimeter walls over RCL 4
  assert.ok(rcl8Map2.r.length > rcl6Map2.r.length);
  assert.ok(rcl8Map2.w.length > rcl4Map2.w.length);
  assert.ok((rcl8Map2.users.demo_user_001?.length ?? 0) > (rcl6Map2.users.demo_user_001?.length ?? 0));

  // Controller, sources, and mineral align with live-room showcase coordinates
  const liveSession = createDemoLiveRoomSession('W14N23', 'shard0');
  const controllerObj = Object.values(liveSession.state.objects).find(obj => obj.type === 'controller');
  const mineralObj = Object.values(liveSession.state.objects).find(obj => obj.type === 'mineral');
  const sourceCoords = Object.values(liveSession.state.objects)
    .filter(obj => obj.type === 'source')
    .map(obj => `${obj.x},${obj.y}`)
    .sort();

  assert.deepEqual(rcl8Map2.c[0], [controllerObj!.x, controllerObj!.y]);
  assert.deepEqual(rcl8Map2.m[0], [mineralObj!.x, mineralObj!.y]);
  assert.deepEqual(
    rcl8Map2.s.map(([x, y]) => `${x},${y}`).sort(),
    sourceCoords,
  );
});
