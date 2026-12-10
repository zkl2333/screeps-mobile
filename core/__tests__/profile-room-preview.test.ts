import assert from 'node:assert/strict';
import test from 'node:test';

import {
  collectProfileRooms,
  planProfileRoomMap2Batch,
  resolveProfileRoomMap2OwnershipAction,
  resolveProfileRoomPreviewOverlay,
  type ProfileRoomRef,
} from '../profile-room-preview.ts';
import {normalizeRoomMap2Payload} from '../room-map2.ts';
import type {RoomMiniMapOverlay} from '../terrain.ts';

function makeRoomRefs(count: number, shard = 'shard0'): ProfileRoomRef[] {
  const out: ProfileRoomRef[] = [];
  for (let i = 1; i <= count; i++) {
    const roomName = `W${i}N1`;
    out.push({shard, roomName, key: `${shard}:${roomName}`});
  }
  return out;
}

test('collectProfileRooms sorts shards, uppercases room names, deduplicates, and filters invalid entries', () => {
  assert.deepEqual(collectProfileRooms(null), []);
  assert.deepEqual(collectProfileRooms(undefined), []);

  const rooms = collectProfileRooms({
    shard2: ['e5s3', 'E5S3', 'invalid_room', ' w1n0 '],
    '': ['W1N1'],
    '   ': ['W2N2'],
    shard0: ['w14n23', 'W14N23', 'BAD', 'E0S0'],
    ' shard0 ': ['E0S0', 'W9N8'],
  });

  assert.deepEqual(rooms, [
    {shard: 'shard0', roomName: 'W14N23', key: 'shard0:W14N23'},
    {shard: 'shard0', roomName: 'E0S0', key: 'shard0:E0S0'},
    {shard: 'shard0', roomName: 'W9N8', key: 'shard0:W9N8'},
    {shard: 'shard2', roomName: 'E5S3', key: 'shard2:E5S3'},
    {shard: 'shard2', roomName: 'W1N0', key: 'shard2:W1N0'},
  ]);
});

test('planProfileRoomMap2Batch keeps all rooms subscribed for small territories and unsubscribes stale keys', () => {
  const rooms = makeRoomRefs(3);
  const loadedKeys = new Set<string>();
  const activeKeys = new Set<string>(['shard1:E9S9']);

  const first = planProfileRoomMap2Batch({
    rooms,
    loadedKeys,
    activeKeys,
    maxConcurrent: 5,
  });

  assert.deepEqual(first.toUnsubscribeKeys, ['shard1:E9S9']);
  assert.deepEqual(
    first.toSubscribe.map(r => r.key),
    ['shard0:W1N1', 'shard0:W2N1', 'shard0:W3N1'],
  );
  assert.equal(first.isComplete, false);

  // Apply first plan
  for (const key of first.toUnsubscribeKeys) activeKeys.delete(key);
  for (const r of first.toSubscribe) activeKeys.add(r.key);

  // Receiving frames for all rooms should NOT unsubscribe them while total <= maxConcurrent
  for (const r of rooms) loadedKeys.add(r.key);
  const steady = planProfileRoomMap2Batch({
    rooms,
    loadedKeys,
    activeKeys,
    maxConcurrent: 5,
  });

  assert.deepEqual(steady.toSubscribe, []);
  assert.deepEqual(steady.toUnsubscribeKeys, []);
  assert.equal(steady.isComplete, true);
});

test('planProfileRoomMap2Batch slides window across batches for large territories until complete', () => {
  const rooms = makeRoomRefs(7);
  const loadedKeys = new Set<string>();
  const activeKeys = new Set<string>();
  const subscribedHistory: string[] = [];
  const maxConcurrent = 3;

  // Initial batch: should subscribe first 3 rooms
  let plan = planProfileRoomMap2Batch({rooms, loadedKeys, activeKeys, maxConcurrent});
  assert.deepEqual(
    plan.toSubscribe.map(r => r.key),
    ['shard0:W1N1', 'shard0:W2N1', 'shard0:W3N1'],
  );
  assert.deepEqual(plan.toUnsubscribeKeys, []);
  assert.equal(plan.isComplete, false);

  for (const r of plan.toSubscribe) {
    activeKeys.add(r.key);
    subscribedHistory.push(r.key);
  }
  assert.ok(activeKeys.size <= maxConcurrent);

  // Room 1 arrives -> release Room 1 and pull Room 4
  loadedKeys.add('shard0:W1N1');
  plan = planProfileRoomMap2Batch({rooms, loadedKeys, activeKeys, maxConcurrent});
  assert.deepEqual(plan.toUnsubscribeKeys, ['shard0:W1N1']);
  assert.deepEqual(
    plan.toSubscribe.map(r => r.key),
    ['shard0:W4N1'],
  );
  assert.equal(plan.isComplete, false);
  for (const key of plan.toUnsubscribeKeys) activeKeys.delete(key);
  for (const r of plan.toSubscribe) {
    activeKeys.add(r.key);
    subscribedHistory.push(r.key);
  }
  assert.equal(activeKeys.size, maxConcurrent);

  // Rooms 2, 3, 4 arrive -> release all 3 and pull Rooms 5, 6, 7
  loadedKeys.add('shard0:W2N1');
  loadedKeys.add('shard0:W3N1');
  loadedKeys.add('shard0:W4N1');
  plan = planProfileRoomMap2Batch({rooms, loadedKeys, activeKeys, maxConcurrent});
  assert.deepEqual(plan.toUnsubscribeKeys.sort(), ['shard0:W2N1', 'shard0:W3N1', 'shard0:W4N1']);
  assert.deepEqual(
    plan.toSubscribe.map(r => r.key),
    ['shard0:W5N1', 'shard0:W6N1', 'shard0:W7N1'],
  );
  assert.equal(plan.isComplete, false);
  for (const key of plan.toUnsubscribeKeys) activeKeys.delete(key);
  for (const r of plan.toSubscribe) {
    activeKeys.add(r.key);
    subscribedHistory.push(r.key);
  }
  assert.equal(activeKeys.size, maxConcurrent);

  // Final 3 rooms arrive -> release remaining active rooms and finish
  loadedKeys.add('shard0:W5N1');
  loadedKeys.add('shard0:W6N1');
  loadedKeys.add('shard0:W7N1');
  plan = planProfileRoomMap2Batch({rooms, loadedKeys, activeKeys, maxConcurrent});
  assert.deepEqual(plan.toUnsubscribeKeys.sort(), ['shard0:W5N1', 'shard0:W6N1', 'shard0:W7N1']);
  assert.deepEqual(plan.toSubscribe, []);
  assert.equal(plan.isComplete, true);
  for (const key of plan.toUnsubscribeKeys) activeKeys.delete(key);
  assert.equal(activeKeys.size, 0);

  // Every room was subscribed exactly once
  assert.deepEqual(subscribedHistory, rooms.map(r => r.key));
});

test('planProfileRoomMap2Batch skips pre-cached rooms and trims excess active subscriptions', () => {
  const rooms = makeRoomRefs(5);

  // Pre-cached rooms W1N1 and W2N1 should be skipped when scheduling large territory
  const partialCachePlan = planProfileRoomMap2Batch({
    rooms,
    loadedKeys: ['shard0:W1N1', 'shard0:W2N1'],
    activeKeys: [],
    maxConcurrent: 2,
  });
  assert.deepEqual(
    partialCachePlan.toSubscribe.map(r => r.key),
    ['shard0:W3N1', 'shard0:W4N1'],
  );
  assert.deepEqual(partialCachePlan.toUnsubscribeKeys, []);
  assert.equal(partialCachePlan.isComplete, false);

  // Fully cached territory requires zero subscriptions
  const fullCachePlan = planProfileRoomMap2Batch({
    rooms,
    loadedKeys: rooms.map(r => r.key),
    activeKeys: [],
    maxConcurrent: 2,
  });
  assert.deepEqual(fullCachePlan.toSubscribe, []);
  assert.deepEqual(fullCachePlan.toUnsubscribeKeys, []);
  assert.equal(fullCachePlan.isComplete, true);

  // Excess active keys beyond maxConcurrent get trimmed
  const trimPlan = planProfileRoomMap2Batch({
    rooms,
    loadedKeys: [],
    activeKeys: ['shard0:W1N1', 'shard0:W2N1', 'shard0:W3N1', 'shard0:W4N1'],
    maxConcurrent: 2,
  });
  assert.deepEqual(trimPlan.toSubscribe, []);
  assert.equal(trimPlan.toUnsubscribeKeys.length, 2);
});

test('resolveProfileRoomPreviewOverlay prioritizes profileMap2 over worldMap2 over overviewMiniMap', () => {
  const key = 'shard0:W14N23';
  const profileMap2 = normalizeRoomMap2Payload({s: [[10, 10]], user_a: [[20, 20]]});
  const worldMap2 = normalizeRoomMap2Payload({s: [[11, 11]], user_b: [[21, 21]]});
  const overviewMiniMap: RoomMiniMapOverlay = {
    roads: [[5, 5]],
    walls: [],
    structures: [[25, 25]],
    ramparts: [],
    spawns: [[25, 24]],
    sources: [[10, 10]],
    minerals: [],
    controllers: [[30, 30]],
    creeps: [],
    hostiles: [],
  };

  // 1. profileMap2 wins when all three are present
  const fromProfile = resolveProfileRoomPreviewOverlay({
    key,
    profileMap2ByKey: {[key]: profileMap2},
    worldMap2ByKey: {[key]: worldMap2},
    overviewRoomsByKey: {[key]: {miniMap: overviewMiniMap}},
  });
  assert.equal(fromProfile.source, 'profileMap2');
  assert.equal(fromProfile.roomMap2, profileMap2);
  assert.equal(fromProfile.miniMap, null);

  // 2. worldMap2 wins when profileMap2 is absent
  const fromWorld = resolveProfileRoomPreviewOverlay({
    key,
    profileMap2ByKey: {},
    worldMap2ByKey: {[key]: worldMap2},
    overviewRoomsByKey: {[key]: {miniMap: overviewMiniMap}},
  });
  assert.equal(fromWorld.source, 'worldMap2');
  assert.equal(fromWorld.roomMap2, worldMap2);
  assert.equal(fromWorld.miniMap, null);

  // 3. overviewMiniMap fallback when both roomMap2 maps are absent
  const fromOverview = resolveProfileRoomPreviewOverlay({
    key,
    profileMap2ByKey: {},
    worldMap2ByKey: {},
    overviewRoomsByKey: {[key]: {miniMap: overviewMiniMap}},
  });
  assert.equal(fromOverview.source, 'overviewMiniMap');
  assert.equal(fromOverview.roomMap2, null);
  assert.equal(fromOverview.miniMap, overviewMiniMap);

  // 4. none when nothing matches
  const empty = resolveProfileRoomPreviewOverlay({
    key: 'shard3:E9S9',
    profileMap2ByKey: {[key]: profileMap2},
    worldMap2ByKey: {[key]: worldMap2},
    overviewRoomsByKey: {[key]: {miniMap: overviewMiniMap}},
  });
  assert.deepEqual(empty, {roomMap2: null, miniMap: null, source: 'none'});
});

test('resolveProfileRoomMap2OwnershipAction isolates hidden background mounts from active sessions', () => {
  // Visible caller always claims ownership (from empty, self, or another mount)
  assert.equal(
    resolveProfileRoomMap2OwnershipAction({
      activeOwnerId: null,
      callerOwnerId: 'sheet-leaderboard',
      visible: true,
    }),
    'claim',
  );
  assert.equal(
    resolveProfileRoomMap2OwnershipAction({
      activeOwnerId: 'sheet-world',
      callerOwnerId: 'sheet-leaderboard',
      visible: true,
    }),
    'claim',
  );
  assert.equal(
    resolveProfileRoomMap2OwnershipAction({
      activeOwnerId: 'sheet-leaderboard',
      callerOwnerId: 'sheet-leaderboard',
      visible: true,
    }),
    'claim',
  );

  // Hidden non-owner mount (e.g. background world.tsx reacting to profile update) must be ignored
  assert.equal(
    resolveProfileRoomMap2OwnershipAction({
      activeOwnerId: 'sheet-leaderboard',
      callerOwnerId: 'sheet-world',
      visible: false,
    }),
    'ignore',
  );

  // Hidden caller when no active owner exists is also ignored
  assert.equal(
    resolveProfileRoomMap2OwnershipAction({
      activeOwnerId: null,
      callerOwnerId: 'sheet-world',
      visible: false,
    }),
    'ignore',
  );

  // Blank/missing caller ID cannot claim or release
  assert.equal(
    resolveProfileRoomMap2OwnershipAction({
      activeOwnerId: 'sheet-leaderboard',
      callerOwnerId: '   ',
      visible: true,
    }),
    'ignore',
  );
  assert.equal(
    resolveProfileRoomMap2OwnershipAction({
      activeOwnerId: 'sheet-leaderboard',
      callerOwnerId: null,
      visible: false,
    }),
    'ignore',
  );

  // Active owner becoming hidden or unmounting releases the session
  assert.equal(
    resolveProfileRoomMap2OwnershipAction({
      activeOwnerId: 'sheet-leaderboard',
      callerOwnerId: 'sheet-leaderboard',
      visible: false,
    }),
    'release',
  );
});
