import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPlayerProfileSummary,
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
