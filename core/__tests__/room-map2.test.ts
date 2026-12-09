import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildRoomMap2SvgPaths,
  createDemoRoomMap2,
  formatRoomMap2Channel,
  normalizeRoomMap2Payload,
} from '../room-map2.ts';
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

  // Highway room with active power metric -> powerBank + NPC
  const highwayStat = {
    ...demo.rooms.W10N20,
    metrics: {...demo.rooms.W10N20.metrics, power0: 8500},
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
