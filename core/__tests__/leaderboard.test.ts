import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPlayerProfileSummary,
  findScoreboardMyRank,
  getLeaderboardTabModes,
  isSeasonLeaderboardAvailable,
  mergeScoreboardPage,
  resolveDefaultLeaderboardTab,
  resolveEffectiveLeaderboardTab,
  normalizeLeaderboardEntries,
  normalizeLeaderboardFindRank,
  normalizeLeaderboardSeasons,
  pickLatestSeasonId,
} from '../leaderboard.ts';

test('normalizeLeaderboardSeasons sorts newest first and picks latest season', () => {
  const seasons = normalizeLeaderboardSeasons({
    ok: 1,
    seasons: [
      {_id: '2026-09', name: 'September 2026'},
      {_id: '2026-12', name: 'December 2026'},
      {_id: '2026-11', name: 'November 2026'},
      {_id: '2026-12', name: 'Duplicate'},
    ],
  });

  assert.deepEqual(
    seasons.map(s => s.id),
    ['2026-12', '2026-11', '2026-09'],
  );
  assert.equal(pickLatestSeasonId(seasons), '2026-12');
});

test('normalizeLeaderboardEntries merges users map and converts 0-based rank to 1-based', () => {
  const result = normalizeLeaderboardEntries(
    {
      ok: 1,
      count: 150,
      list: [
        {_id: 'r2', user: 'u2', score: 8000, rank: 1},
        {_id: 'r1', user: 'u1', score: 12000, rank: 0},
      ],
      users: {
        u1: {_id: 'u1', username: 'AegisCore', gcl: 2_000_000_000},
        u2: {_id: 'u2', username: 'HeliosGrid', gcl: 1_500_000_000},
      },
    },
    0,
  );

  assert.equal(result.totalCount, 150);
  assert.deepEqual(
    result.entries.map(e => ({rank: e.rank, username: e.username, score: e.score})),
    [
      {rank: 1, username: 'AegisCore', score: 12000},
      {rank: 2, username: 'HeliosGrid', score: 8000},
    ],
  );
});

test('normalizeLeaderboardEntries falls back to offset + idx + 1 when rank is null, empty, or undefined', () => {
  const result = normalizeLeaderboardEntries(
    {
      ok: 1,
      total: 50,
      list: [
        {_id: 's1', user: 'u1', username: 'Alpha', score: 900, rank: null as unknown as number},
        {_id: 's2', user: 'u2', username: 'Beta', score: 800, rank: '' as unknown as number},
        {_id: 's3', user: 'u3', username: 'Gamma', score: 700},
      ],
    },
    20,
  );

  assert.deepEqual(
    result.entries.map(e => ({rank: e.rank, username: e.username})),
    [
      {rank: 21, username: 'Alpha'},
      {rank: 22, username: 'Beta'},
      {rank: 23, username: 'Gamma'},
    ],
  );
});

test('normalizeLeaderboardFindRank handles both single object and multi-season list', () => {
  const single = normalizeLeaderboardFindRank({
    ok: 1,
    season: '2026-12',
    rank: 0,
    score: 95000,
  });
  assert.deepEqual(single, {rank: 1, score: 95000, season: '2026-12'});
  assert.equal(normalizeLeaderboardFindRank({ok: 1, rank: null as unknown as number}), null);

  const listResult = normalizeLeaderboardFindRank(
    {
      ok: 1,
      list: [
        {season: '2026-10', user: 'u1', rank: 19, score: 42000},
        {season: '2026-11', user: 'u1', rank: 9, score: 65000},
      ],
    },
    '2026-10',
  );
  assert.deepEqual(listResult, {rank: 20, score: 42000, season: '2026-10'});
});

test('buildPlayerProfileSummary computes GCL/GPL levels and aggregates multi-shard rooms', () => {
  const profile = buildPlayerProfileSummary({
    user: {
      _id: 'u_abc',
      username: 'OrionPulse',
      gcl: 148_250_000,
      power: 162_400,
    },
    worldFind: {rank: 4, score: 36_120_000, season: '2026-12'},
    powerFind: {rank: 7, score: 1_290_000, season: '2026-12'},
    roomsPayload: {
      shards: {
        shard0: ['W31S6', 'W32S6'],
        shard1: ['E12S17'],
      },
    },
    season: '2026-12',
  });

  assert.ok(profile);
  assert.equal(profile.username, 'OrionPulse');
  assert.ok(profile.gclLevel >= 8);
  assert.ok(profile.gplLevel >= 12);
  assert.equal(profile.worldRank, 4);
  assert.equal(profile.powerRank, 7);
  assert.equal(profile.totalRooms, 3);
  assert.deepEqual(profile.roomsByShard.shard0, ['W31S6', 'W32S6']);
});

test('season users keep one-based ranks, inline badges, missing scores and meta length', () => {
  const badge = {type: 5, color1: '#ba0e09', param: -68, flip: false};
  const {entries, totalCount} = normalizeLeaderboardEntries({
    users: [
      {_id: 'a', user: 'other', username: 'Xerxes_2', badge, score: 53366, rank: 1, gcl: 8, power: 9},
      {_id: 'b', username: 'Ambroza', score: 7668, rank: 2},
      {_id: 'c', username: 'Kalgen', rank: 3},
    ],
    meta: {length: 84}, total: 50, count: 40,
  });
  assert.equal(totalCount, 84);
  assert.deepEqual(entries[0], {
    id: 'a', userId: 'a', username: 'Xerxes_2', badge, rank: 1, score: 53366, gcl: 8, power: 9,
  });
  assert.deepEqual(entries.map(e => [e.rank, e.score]), [[1, 53366], [2, 7668], [3, 0]]);
});

test('season fallback ranks use the page offset and invalid scores do not propagate', () => {
  const users = [{user: 'b', rank: 0, score: Infinity}, {rank: 1.5, score: NaN}, {}];
  const {entries, totalCount} = normalizeLeaderboardEntries({users, total: 42, count: 30}, 20);
  assert.equal(totalCount, 42);
  assert.deepEqual(entries.map(e => [e.rank, e.username, e.score, e.badge]), [
    [21, 'b', 0, null], [22, 'unknown_21', 0, null], [23, 'unknown_22', 0, null],
  ]);
  assert.equal(normalizeLeaderboardEntries({users, count: 30}).totalCount, 30);
  assert.equal(normalizeLeaderboardEntries({users}).totalCount, 3);
});

test('season rank prefers ID across all results and only accepts exact case-insensitive names', () => {
  const payload = {users: [
    {_id: 'other', username: 'Xerxes_2', rank: 1, score: 53366},
    {_id: 'me', username: 'Xerxes_3', rank: 17},
  ]};
  assert.deepEqual(findScoreboardMyRank(payload, {userId: 'me', username: 'Xerxes_2'}),
    {rank: 17, score: 0, season: null});
  assert.deepEqual(findScoreboardMyRank(payload, {userId: null, username: 'xerxes_2'}),
    {rank: 1, score: 53366, season: null});
  assert.equal(findScoreboardMyRank(payload, {userId: null, username: 'Xerxes'}), null);
});

test('short season pages continue until exhausted or no new users arrive', () => {
  const {entries: [a, b]} = normalizeLeaderboardEntries({users: [{_id: 'a'}, {_id: 'b'}]});
  assert.deepEqual(mergeScoreboardPage([], [a], 2), {entries: [a], hasMore: true});
  assert.deepEqual(mergeScoreboardPage([a], [a, b, b], 2), {entries: [a, b], hasMore: false});
  assert.equal(mergeScoreboardPage([a], [a], 2).hasMore, false);
  assert.equal(mergeScoreboardPage([a], [], 2).hasMore, false);
});

test('only season servers default to the scoreboard', () => {
  assert.equal(resolveDefaultLeaderboardTab('https://screeps.com/season/api/'), 'scoreboard');
  assert.equal(resolveDefaultLeaderboardTab('https://screeps.com'), 'world');
  assert.equal(resolveDefaultLeaderboardTab('https://example.org/season'), 'world');
  assert.equal(resolveDefaultLeaderboardTab('https://custom.screeps.local', 'shardSeason'), 'scoreboard');
});

test('non-season live servers hide scoreboard while season servers and demo mode keep it', () => {
  assert.equal(isSeasonLeaderboardAvailable({serverUrl: 'https://screeps.com', mode: 'live'}), false);
  assert.equal(isSeasonLeaderboardAvailable({serverUrl: 'https://screeps.com/ptr', mode: 'live'}), false);
  assert.equal(
    isSeasonLeaderboardAvailable({serverUrl: 'https://private.example.com', defaultShard: 'shard0', mode: 'live'}),
    false,
  );

  assert.equal(isSeasonLeaderboardAvailable({serverUrl: 'https://screeps.com/season', mode: 'live'}), true);
  assert.equal(
    isSeasonLeaderboardAvailable({serverUrl: 'https://private.example.com', defaultShard: 'shardSeason', mode: 'live'}),
    true,
  );
  assert.equal(isSeasonLeaderboardAvailable({serverUrl: 'https://screeps.com', mode: 'demo'}), true);

  assert.deepEqual(
    getLeaderboardTabModes({serverUrl: 'https://screeps.com', mode: 'live'}),
    ['world', 'power'],
  );
  assert.deepEqual(
    getLeaderboardTabModes({serverUrl: 'https://screeps.com/ptr', mode: 'live'}),
    ['world', 'power'],
  );
  assert.deepEqual(
    getLeaderboardTabModes({serverUrl: 'https://private.example.com', mode: 'live'}),
    ['world', 'power'],
  );
  assert.deepEqual(
    getLeaderboardTabModes({serverUrl: 'https://screeps.com/season', mode: 'live'}),
    ['world', 'power', 'scoreboard'],
  );
  assert.deepEqual(
    getLeaderboardTabModes({serverUrl: 'https://screeps.com', mode: 'demo'}),
    ['world', 'power', 'scoreboard'],
  );
});

test('resolveEffectiveLeaderboardTab falls back scoreboard to world on non-season live servers', () => {
  assert.equal(
    resolveEffectiveLeaderboardTab('scoreboard', {serverUrl: 'https://screeps.com', mode: 'live'}),
    'world',
  );
  assert.equal(
    resolveEffectiveLeaderboardTab('scoreboard', {serverUrl: 'https://screeps.com/ptr', mode: 'live'}),
    'world',
  );
  assert.equal(
    resolveEffectiveLeaderboardTab('scoreboard', {serverUrl: 'https://private.example.com', mode: 'live'}),
    'world',
  );
  assert.equal(
    resolveEffectiveLeaderboardTab('power', {serverUrl: 'https://screeps.com', mode: 'live'}),
    'power',
  );
  assert.equal(
    resolveEffectiveLeaderboardTab('scoreboard', {serverUrl: 'https://screeps.com/season', mode: 'live'}),
    'scoreboard',
  );
  assert.equal(
    resolveEffectiveLeaderboardTab('scoreboard', {serverUrl: 'https://screeps.com', mode: 'demo'}),
    'scoreboard',
  );
});
