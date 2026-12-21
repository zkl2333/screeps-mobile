import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ROOM_BOOKMARKS_LIMIT,
  ROOM_BOOKMARK_NOTE_MAX_LENGTH,
  buildDemoRoomBookmarks,
  buildOverviewSubscriptionTargets,
  filterRoomBookmarksByShard,
  findRoomBookmark,
  isRoomBookmarked,
  moveRoomBookmark,
  normalizeRoomBookmarkTarget,
  parseRoomBookmarksPayload,
  pinRoomBookmarkToTop,
  removeRoomBookmark,
  sanitizeRoomBookmarkNote,
  serializeRoomBookmarksPayload,
  toggleRoomBookmark,
  upsertRoomBookmarkNote,
  type RoomBookmark,
} from '../room-bookmarks.ts';

test('normalizeRoomBookmarkTarget trims shard, uppercases roomName, and rejects invalid inputs', () => {
  assert.deepEqual(normalizeRoomBookmarkTarget(' shard0 ', ' w14n23 '), {
    shard: 'shard0',
    roomName: 'W14N23',
    key: 'shard0:W14N23',
  });
  assert.equal(normalizeRoomBookmarkTarget('   ', 'W14N23'), null);
  assert.equal(normalizeRoomBookmarkTarget('shard0', 'BAD_ROOM'), null);
  assert.equal(normalizeRoomBookmarkTarget('shard0', 'E0S'), null);
  assert.equal(normalizeRoomBookmarkTarget(null, 'W1N1'), null);
  assert.equal(normalizeRoomBookmarkTarget('shard0', undefined), null);
});

test('sanitizeRoomBookmarkNote collapses line breaks/whitespace, truncates safely, and clears empty notes', () => {
  assert.equal(sanitizeRoomBookmarkNote('  remote\r\n  mine\t#1  '), 'remote mine #1');
  assert.equal(sanitizeRoomBookmarkNote('   \n\t  '), undefined);
  assert.equal(sanitizeRoomBookmarkNote(''), undefined);
  assert.equal(sanitizeRoomBookmarkNote(null), undefined);

  const overlong = 'a'.repeat(ROOM_BOOKMARK_NOTE_MAX_LENGTH + 15);
  assert.equal(sanitizeRoomBookmarkNote(overlong)?.length, ROOM_BOOKMARK_NOTE_MAX_LENGTH);

  const emojiNote = '🔥'.repeat(ROOM_BOOKMARK_NOTE_MAX_LENGTH + 5);
  const sanitizedEmoji = sanitizeRoomBookmarkNote(emojiNote);
  assert.ok(sanitizedEmoji);
  assert.equal(Array.from(sanitizedEmoji).length, ROOM_BOOKMARK_NOTE_MAX_LENGTH);
});

test('toggleRoomBookmark prepends new entries, removes existing ones, and ignores invalid targets', () => {
  let list: RoomBookmark[] = [];
  list = toggleRoomBookmark(list, {shard: ' shard0 ', roomName: 'w14n23'}, 100);
  list = toggleRoomBookmark(list, {shard: 'shard1', roomName: 'E2S3'}, 200);
  assert.deepEqual(
    list.map(item => `${item.shard}:${item.roomName}`),
    ['shard1:E2S3', 'shard0:W14N23'],
  );
  assert.equal(isRoomBookmarked(list, 'shard0', 'w14n23'), true);
  assert.equal(isRoomBookmarked(list, 'shard2', 'W14N23'), false);

  // Invalid target is a no-op
  const afterInvalid = toggleRoomBookmark(list, {shard: 'shard0', roomName: 'invalid'}, 300);
  assert.equal(afterInvalid.length, 2);

  // Toggle existing removes it
  list = toggleRoomBookmark(list, {shard: 'shard0', roomName: 'W14N23'}, 400);
  assert.deepEqual(
    list.map(item => `${item.shard}:${item.roomName}`),
    ['shard1:E2S3'],
  );
  assert.equal(isRoomBookmarked(list, 'shard0', 'W14N23'), false);
});

test('toggleRoomBookmark enforces per-account cap', () => {
  let list: RoomBookmark[] = [];
  for (let i = 0; i < ROOM_BOOKMARKS_LIMIT + 10; i++) {
    list = toggleRoomBookmark(list, {shard: 'shard0', roomName: `W${i}N1`}, i);
  }
  assert.equal(list.length, ROOM_BOOKMARKS_LIMIT);
  assert.equal(list[0].roomName, `W${ROOM_BOOKMARKS_LIMIT + 9}N1`);
});

test('upsertRoomBookmarkNote sets, updates, clears notes, and leaves missing entries untouched', () => {
  let list = toggleRoomBookmark([], {shard: 'shard0', roomName: 'W1N1'}, 100);
  list = upsertRoomBookmarkNote(list, {shard: ' shard0 ', roomName: 'w1n1'}, '  SK\nFarm  ', 200);
  assert.equal(findRoomBookmark(list, 'shard0', 'W1N1')?.note, 'SK Farm');
  assert.equal(findRoomBookmark(list, 'shard0', 'W1N1')?.createdAt, 100);
  assert.equal(findRoomBookmark(list, 'shard0', 'W1N1')?.updatedAt, 200);

  // Empty note clears property
  list = upsertRoomBookmarkNote(list, {shard: 'shard0', roomName: 'W1N1'}, '   ', 300);
  const cleared = findRoomBookmark(list, 'shard0', 'W1N1');
  assert.equal(cleared?.note, undefined);
  assert.equal('note' in (cleared ?? {}), false);
  assert.equal(cleared?.updatedAt, 300);

  // Missing entry does not get created
  const unchanged = upsertRoomBookmarkNote(list, {shard: 'shard0', roomName: 'E9S9'}, 'Enemy', 400);
  assert.equal(unchanged.length, 1);
  assert.equal(isRoomBookmarked(unchanged, 'shard0', 'E9S9'), false);
});

test('moveRoomBookmark, pinRoomBookmarkToTop, and removeRoomBookmark preserve ordering invariants', () => {
  const base: RoomBookmark[] = [
    {shard: 'shard0', roomName: 'W1N1', createdAt: 1, updatedAt: 1},
    {shard: 'shard0', roomName: 'W2N1', createdAt: 2, updatedAt: 2},
    {shard: 'shard1', roomName: 'E3S3', createdAt: 3, updatedAt: 3},
  ];

  // Edge moves are no-ops
  assert.deepEqual(
    moveRoomBookmark(base, {shard: 'shard0', roomName: 'W1N1'}, 'up').map(x => x.roomName),
    ['W1N1', 'W2N1', 'E3S3'],
  );
  assert.deepEqual(
    moveRoomBookmark(base, {shard: 'shard1', roomName: 'E3S3'}, 'down').map(x => x.roomName),
    ['W1N1', 'W2N1', 'E3S3'],
  );

  const movedUp = moveRoomBookmark(base, {shard: 'shard0', roomName: 'W2N1'}, 'up');
  assert.deepEqual(
    movedUp.map(x => x.roomName),
    ['W2N1', 'W1N1', 'E3S3'],
  );

  const movedDown = moveRoomBookmark(base, {shard: 'shard0', roomName: 'W2N1'}, 'down');
  assert.deepEqual(
    movedDown.map(x => x.roomName),
    ['W1N1', 'E3S3', 'W2N1'],
  );

  const pinned = pinRoomBookmarkToTop(base, {shard: 'shard1', roomName: 'e3s3'});
  assert.deepEqual(
    pinned.map(x => x.roomName),
    ['E3S3', 'W1N1', 'W2N1'],
  );

  const removed = removeRoomBookmark(pinned, {shard: 'shard0', roomName: 'W2N1'});
  assert.deepEqual(
    removed.map(x => x.roomName),
    ['E3S3', 'W1N1'],
  );
});

test('filterRoomBookmarksByShard supports all and exact shard filtering', () => {
  const list: RoomBookmark[] = [
    {shard: 'shard0', roomName: 'W1N1', createdAt: 1, updatedAt: 1},
    {shard: 'shard1', roomName: 'E2S2', createdAt: 2, updatedAt: 2},
    {shard: 'shard0', roomName: 'W3N3', createdAt: 3, updatedAt: 3},
  ];
  assert.equal(filterRoomBookmarksByShard(list, 'all').length, 3);
  assert.equal(filterRoomBookmarksByShard(list, '').length, 3);
  assert.deepEqual(
    filterRoomBookmarksByShard(list, ' shard0 ').map(x => x.roomName),
    ['W1N1', 'W3N3'],
  );
  assert.deepEqual(filterRoomBookmarksByShard(list, 'shard9'), []);
});

test('parseRoomBookmarksPayload and serializeRoomBookmarksPayload handle isolation, dedupe, corruption, and empty buckets', () => {
  assert.deepEqual(parseRoomBookmarksPayload('not-json'), {});
  assert.deepEqual(parseRoomBookmarksPayload('[]'), {});
  assert.deepEqual(parseRoomBookmarksPayload(null), {});

  const serialized = serializeRoomBookmarksPayload({
    ' profile_a ': [
      {shard: ' shard0 ', roomName: 'w14n22', note: 'Remote\nmine', createdAt: 10, updatedAt: 20},
      {shard: 'shard0', roomName: 'W14N22', note: 'Duplicate', createdAt: 30, updatedAt: 40},
      {shard: 'shard0', roomName: 'BAD_NAME', createdAt: 50, updatedAt: 50},
    ],
    demo: [],
  });

  const parsed = parseRoomBookmarksPayload(serialized);
  assert.deepEqual(Object.keys(parsed).sort(), ['demo', 'profile_a']);
  assert.deepEqual(parsed.demo, []);
  assert.deepEqual(parsed.profile_a, [
    {shard: 'shard0', roomName: 'W14N22', note: 'Remote mine', createdAt: 10, updatedAt: 20},
  ]);

  // Direct payload with mixed valid/invalid buckets and over-limit list
  const oversized = Array.from({length: ROOM_BOOKMARKS_LIMIT + 5}, (_, i) => ({
    shard: 'shard0',
    roomName: `E${i}S1`,
    createdAt: -1,
    updatedAt: Number.NaN,
  }));
  const parsedOversized = parseRoomBookmarksPayload({
    version: 1,
    buckets: {
      '': [{shard: 'shard0', roomName: 'W1N1', createdAt: 1, updatedAt: 1}],
      badBucket: 'oops',
      p1: oversized,
    },
  });
  assert.deepEqual(Object.keys(parsedOversized), ['p1']);
  assert.equal(parsedOversized.p1.length, ROOM_BOOKMARKS_LIMIT);
  assert.equal(parsedOversized.p1[0].createdAt, 0);
  assert.equal(parsedOversized.p1[0].updatedAt, 0);
});

test('buildDemoRoomBookmarks returns valid distinct demo rooms and respects custom note labels', () => {
  const demo = buildDemoRoomBookmarks(1_000_000, {
    remote: '外矿',
    highway: '过道',
    neighbor: '邻居',
  });
  assert.equal(demo.length, 3);
  const keys = new Set(demo.map(item => `${item.shard}:${item.roomName}`));
  assert.equal(keys.size, 3);
  for (const item of demo) {
    assert.ok(normalizeRoomBookmarkTarget(item.shard, item.roomName));
  }
  assert.deepEqual(
    demo.map(item => item.note),
    ['外矿', '过道', '邻居'],
  );
});

test('buildOverviewSubscriptionTargets isolates owned vs bookmarked room subscriptions', () => {
  const owned = [
    {shard: 'shard0', name: 'W14N23'},
    {shard: 'shard1', name: 'E23S11'},
  ];
  const bookmarks: RoomBookmark[] = [
    {shard: 'shard0', roomName: 'W10N20', createdAt: 1, updatedAt: 1},
  ];

  assert.deepEqual(
    buildOverviewSubscriptionTargets({section: 'owned', ownedRooms: owned, bookmarks}),
    owned,
  );
  assert.deepEqual(
    buildOverviewSubscriptionTargets({section: 'bookmarks', ownedRooms: owned, bookmarks}),
    [{shard: 'shard0', name: 'W10N20'}],
  );
  assert.deepEqual(
    buildOverviewSubscriptionTargets({section: 'assets', ownedRooms: owned, bookmarks}),
    [],
  );
});
