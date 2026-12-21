import assert from 'node:assert/strict';
import test from 'node:test';

import {
  filterPvpRooms,
  groupPvpRoomsByRelation,
  normalizePvpResponse,
  resolveInitialPvpShard,
  resolvePvpRoomAction,
} from '../pvp.ts';
import {resolveInitialHistoryTargetTick} from '../room-history.ts';

test('normalizePvpResponse parses multi-shard payload and sorts descending', () => {
  const raw = {
    ok: 1,
    pvp: {
      shard3: {
        time: 5000,
        rooms: [
          {_id: 'e1n4', lastPvpTime: 4100},
          {_id: 'W2S2', lastPvpTime: 4950},
          {_id: 'BAD_NAME', lastPvpTime: 4990},
          {_id: 'W3S3', lastPvpTime: Number.NaN},
          {_id: 'W2S2', lastPvpTime: 4960}, // duplicate keeps newest timestamp
        ],
      },
      shard0: {
        time: 1000,
        rooms: [{_id: 'W14N23', lastPvpTime: 960}],
      },
    },
  };

  const normalized = normalizePvpResponse(raw, {interval: 1000});
  assert.ok(normalized);
  assert.deepEqual(normalized.order, ['shard0', 'shard3']);

  const s3 = normalized.shards.shard3.rooms;
  assert.equal(s3.length, 2);
  assert.equal(s3[0].roomName, 'W2S2');
  assert.equal(s3[0].lastPvpTime, 4960);
  assert.equal(s3[0].ticksAgo, 40);
  assert.equal(s3[0].actionKind, 'live');
  assert.equal(s3[0].replayTick, 4945);

  assert.equal(s3[1].roomName, 'E1N4');
  assert.equal(s3[1].ticksAgo, 900);
  assert.equal(s3[1].actionKind, 'replay');
  assert.equal(s3[1].replayTick, 4085);
});

test('normalizePvpResponse supports single-shard private server payload and rejects invalid shapes', () => {
  const single = normalizePvpResponse(
    {
      ok: 1,
      time: 2000,
      rooms: [
        {_id: 'W1N1', lastPvpTime: 1800},
        {_id: 'E2S2', lastPvpTime: 1950},
      ],
    },
    {defaultShard: 'myPrivate', interval: 500},
  );
  assert.ok(single);
  assert.deepEqual(single.order, ['myPrivate']);
  assert.deepEqual(
    single.shards.myPrivate.rooms.map(r => r.roomName),
    ['E2S2', 'W1N1'],
  );

  assert.equal(normalizePvpResponse(null), null);
  assert.equal(normalizePvpResponse({ok: 0, pvp: {}}), null);
  assert.equal(normalizePvpResponse({ok: 1, unrelated: true}), null);
  assert.equal(normalizePvpResponse({ok: 1, pvp: {shard0: {rooms: 'not-an-array'}}}), null);
});

test('resolvePvpRoomAction uses 120-tick live threshold and 15-tick replay lead-in', () => {
  assert.deepEqual(resolvePvpRoomAction(119, 1000), {actionKind: 'live', replayTick: 985});
  assert.deepEqual(resolvePvpRoomAction(120, 1000), {actionKind: 'replay', replayTick: 985});
  assert.deepEqual(resolvePvpRoomAction(200, 10), {actionKind: 'replay', replayTick: 0});
});

test('groupPvpRoomsByRelation pins owned and bookmarked rooms in descending order', () => {
  const normalized = normalizePvpResponse({
    ok: 1,
    pvp: {
      shard0: {
        time: 1000,
        rooms: [
          {_id: 'W1N1', lastPvpTime: 990}, // random
          {_id: 'W14N23', lastPvpTime: 960}, // owned + also bookmarked -> owned wins
          {_id: 'W14N22', lastPvpTime: 920}, // bookmarked with note
          {_id: 'E5S5', lastPvpTime: 850}, // random
        ],
      },
    },
  });
  assert.ok(normalized);

  const grouped = groupPvpRoomsByRelation(normalized.shards.shard0.rooms, {
    shard: 'shard0',
    ownedRooms: [
      {shard: 'shard0', name: 'w14n23'},
      {shard: 'shard1', name: 'W1N1'}, // different shard should not match
    ],
    bookmarks: [
      {shard: 'shard0', roomName: 'W14N23', note: 'Dup'},
      {shard: 'shard0', roomName: 'W14N22', note: 'Remote'},
    ],
  });

  assert.deepEqual(
    grouped.related.map(r => [r.roomName, r.relation?.kind, r.relation?.kind === 'bookmark' ? r.relation.note : undefined]),
    [
      ['W14N23', 'owned', undefined],
      ['W14N22', 'bookmark', 'Remote'],
    ],
  );
  assert.deepEqual(
    grouped.others.map(r => r.roomName),
    ['W1N1', 'E5S5'],
  );
});

test('filterPvpRooms and resolveInitialPvpShard handle case-insensitive queries and fallback shards', () => {
  const normalized = normalizePvpResponse({
    ok: 1,
    pvp: {
      shard0: {time: 1000, rooms: []},
      shard1: {time: 1000, rooms: [{_id: 'E12N4', lastPvpTime: 900}, {_id: 'W1S1', lastPvpTime: 800}]},
    },
  });
  assert.ok(normalized);

  assert.deepEqual(
    filterPvpRooms(normalized.shards.shard1.rooms, ' e12 ').map(r => r.roomName),
    ['E12N4'],
  );
  assert.equal(resolveInitialPvpShard(normalized.order, normalized.shards, 'shard1'), 'shard1');
  assert.equal(resolveInitialPvpShard(normalized.order, normalized.shards, 'shard9'), 'shard1');
});

test('resolveInitialHistoryTargetTick clamps unarchived initialTick to latestComplete', () => {
  // Unarchived fight tick beyond latestComplete gets clamped safely
  assert.equal(resolveInitialHistoryTargetTick(79878785, 79878699), 79878699);
  // Archived tick within range is preserved
  assert.equal(resolveInitialHistoryTargetTick(79878500, 79878699), 79878500);
  // Negative tick floors at 0
  assert.equal(resolveInitialHistoryTargetTick(-20, 79878699), 0);
  // No explicit tick defaults 50 ticks before latestComplete
  assert.equal(resolveInitialHistoryTargetTick(undefined, 79878699), 79878649);
  // Unknown latestComplete preserves requested tick or 0
  assert.equal(resolveInitialHistoryTargetTick(1234, null), 1234);
  assert.equal(resolveInitialHistoryTargetTick(null, null), 0);
});
