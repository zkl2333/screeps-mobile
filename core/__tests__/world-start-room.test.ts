import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseWorldStartRoomEntry,
  resolveWorldStartRoomTarget,
  shouldApplyWorldStartRoom,
} from '../world-start-room.ts';

test('parseWorldStartRoomEntry parses official shard/room, season, shardless, and trims/uppercases room names', () => {
  assert.deepEqual(parseWorldStartRoomEntry('shard2/E47N27'), {
    shard: 'shard2',
    roomName: 'E47N27',
  });
  assert.deepEqual(parseWorldStartRoomEntry(' shardSeason / w19n25 '), {
    shard: 'shardSeason',
    roomName: 'W19N25',
  });
  assert.deepEqual(parseWorldStartRoomEntry('E43N31', 'shard3'), {
    shard: 'shard3',
    roomName: 'E43N31',
  });
  assert.deepEqual(parseWorldStartRoomEntry(' w1n1 '), {
    shard: 'shard0',
    roomName: 'W1N1',
  });
  assert.deepEqual(parseWorldStartRoomEntry('E5S9', '   '), {
    shard: 'shard0',
    roomName: 'E5S9',
  });
});

test('parseWorldStartRoomEntry rejects non-strings, malformed shard/room segments, and invalid room coordinates', () => {
  assert.equal(parseWorldStartRoomEntry(null), null);
  assert.equal(parseWorldStartRoomEntry(undefined), null);
  assert.equal(parseWorldStartRoomEntry(123), null);
  assert.equal(parseWorldStartRoomEntry(''), null);
  assert.equal(parseWorldStartRoomEntry('   '), null);
  assert.equal(parseWorldStartRoomEntry('/W1N1'), null);
  assert.equal(parseWorldStartRoomEntry('shard0/'), null);
  assert.equal(parseWorldStartRoomEntry('shard0/NOT_A_ROOM'), null);
  assert.equal(parseWorldStartRoomEntry('shard0/E1N1/extra'), null);
  assert.equal(parseWorldStartRoomEntry('X1Y2'), null);
});

test('resolveWorldStartRoomTarget resolves official shard/room, season, private server string, and novice candidate lists', () => {
  assert.deepEqual(
    resolveWorldStartRoomTarget({
      apiRooms: ['shard2/E47N27'],
      defaultShard: 'shard0',
      ownedRooms: [{shard: 'shard1', name: 'W5N5'}],
    }),
    {shard: 'shard2', roomName: 'E47N27', source: 'api'},
  );

  assert.deepEqual(
    resolveWorldStartRoomTarget({
      apiRooms: ['shardSeason/W19N25'],
      defaultShard: 'shardSeason',
      ownedRooms: [],
    }),
    {shard: 'shardSeason', roomName: 'W19N25', source: 'api'},
  );

  // Private server returning single shardless string
  assert.deepEqual(
    resolveWorldStartRoomTarget({
      apiRooms: 'w1n1',
      defaultShard: 'shardCustom',
      ownedRooms: [],
    }),
    {shard: 'shardCustom', roomName: 'W1N1', source: 'api'},
  );

  // Novice/respawn candidate list with invalid entries skipped
  assert.deepEqual(
    resolveWorldStartRoomTarget({
      apiRooms: ['', 'invalid', 'shard3/bad', 'shard3/e12s34', 'shard3/E13S34'],
      defaultShard: 'shard0',
      ownedRooms: [],
    }),
    {shard: 'shard3', roomName: 'E12S34', source: 'api'},
  );
});

test('resolveWorldStartRoomTarget enforces preferredShard on shard switches and skips mismatched shard prefixes', () => {
  // Shardless response from GET /api/user/world-start-room?shard=shard3
  assert.deepEqual(
    resolveWorldStartRoomTarget({
      apiRooms: ['E43N31'],
      defaultShard: 'shard0',
      ownedRooms: [{shard: 'shard2', name: 'E47N27'}],
      preferredShard: 'shard3',
    }),
    {shard: 'shard3', roomName: 'E43N31', source: 'api'},
  );

  // Mixed shard prefixes: skip non-matching shard and pick preferredShard entry
  assert.deepEqual(
    resolveWorldStartRoomTarget({
      apiRooms: ['shard2/E47N27', 'shard3/e43n31'],
      defaultShard: 'shard0',
      ownedRooms: [],
      preferredShard: 'shard3',
    }),
    {shard: 'shard3', roomName: 'E43N31', source: 'api'},
  );

  // Only mismatched shard entries returned -> fall back to owned room on preferredShard or W0N0
  assert.deepEqual(
    resolveWorldStartRoomTarget({
      apiRooms: ['shard2/E47N27'],
      defaultShard: 'shard0',
      ownedRooms: [
        {shard: 'shard2', name: 'E47N27'},
        {shard: 'shard3', name: 'w7s8'},
      ],
      preferredShard: 'shard3',
    }),
    {shard: 'shard3', roomName: 'W7S8', source: 'owned'},
  );

  assert.deepEqual(
    resolveWorldStartRoomTarget({
      apiRooms: ['shard2/E47N27'],
      defaultShard: 'shard0',
      ownedRooms: [{shard: 'shard2', name: 'E47N27'}],
      preferredShard: 'shard3',
    }),
    {shard: 'shard3', roomName: 'W0N0', source: 'fallback'},
  );
});

test('resolveWorldStartRoomTarget degrades gracefully to ownedRooms or W0N0 when API fails or returns empty', () => {
  // Cold boot: fallback to first valid owned room
  assert.deepEqual(
    resolveWorldStartRoomTarget({
      apiRooms: null,
      defaultShard: 'shard0',
      ownedRooms: [
        {shard: 'shard1', name: 'INVALID'},
        {shard: 'shard2', name: 'e47n27'},
      ],
    }),
    {shard: 'shard2', roomName: 'E47N27', source: 'owned'},
  );

  // Cold boot: no owned rooms -> fallback to defaultShard / W0N0
  assert.deepEqual(
    resolveWorldStartRoomTarget({
      apiRooms: [],
      defaultShard: 'shardSeason',
      ownedRooms: [],
    }),
    {shard: 'shardSeason', roomName: 'W0N0', source: 'fallback'},
  );

  // Cold boot: empty defaultShard -> fallback to shard0 / W0N0
  assert.deepEqual(
    resolveWorldStartRoomTarget({
      apiRooms: undefined,
      defaultShard: '',
      ownedRooms: [],
    }),
    {shard: 'shard0', roomName: 'W0N0', source: 'fallback'},
  );

  // Shard switch with API failure and no owned room on preferredShard
  assert.deepEqual(
    resolveWorldStartRoomTarget({
      apiRooms: null,
      defaultShard: 'shard0',
      ownedRooms: [{shard: 'shard0', name: 'W1N1'}],
      preferredShard: 'shard1',
    }),
    {shard: 'shard1', roomName: 'W0N0', source: 'fallback'},
  );
});

test('shouldApplyWorldStartRoom blocks stale requests, explicit navigation, user interaction, and shard mismatches', () => {
  // Clean cold boot -> allowed
  assert.equal(
    shouldApplyWorldStartRoom({
      isStaleRequest: false,
      hasPendingNavigation: false,
      hasPendingFocusRoom: false,
      hasUserInteracted: false,
    }),
    true,
  );

  // Stale request (account switch / logout / superseded request)
  assert.equal(shouldApplyWorldStartRoom({isStaleRequest: true}), false);

  // Explicit navigation or pending focus room takes priority
  assert.equal(shouldApplyWorldStartRoom({hasPendingNavigation: true}), false);
  assert.equal(shouldApplyWorldStartRoom({hasPendingFocusRoom: true}), false);

  // User already interacted (pan/zoom/tap/search/shard switch)
  assert.equal(shouldApplyWorldStartRoom({hasUserInteracted: true}), false);

  // Shard switch matching vs mismatched currentShard
  assert.equal(
    shouldApplyWorldStartRoom({
      currentShard: 'shard3',
      expectedShard: 'shard3',
    }),
    true,
  );
  assert.equal(
    shouldApplyWorldStartRoom({
      currentShard: 'shard2',
      expectedShard: 'shard3',
    }),
    false,
  );
  assert.equal(
    shouldApplyWorldStartRoom({
      currentShard: null,
      expectedShard: 'shard3',
    }),
    false,
  );
});
