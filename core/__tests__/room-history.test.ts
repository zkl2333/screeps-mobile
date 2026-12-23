import assert from 'node:assert/strict';
import test from 'node:test';

import {getActiveLocale, setActiveLocale} from '../i18n/index.ts';

import {
  applyHistoryFrameDiff,
  buildChunkFrameCache,
  buildRoomHistoryUrl,
  createDemoHistorySession,
  explainHistory404,
  findTargetTickInChunk,
  getHistoryChunkBase,
  getHistoryChunkBounds,
  getLatestCompleteHistoryTick,
  HISTORY_CHUNK_SIZE,
  HISTORY_RETENTION_TICKS,
  historyFrameToLiveRoomState,
  replayChunkToTick,
  resolveNextPlaybackTick,
  resolvePlaybackAfterSeek,
  resolvePreviousPlaybackTick,
  SPECIAL_HISTORY_USERS,
  type ScreepsHistoryChunk,
} from '../room-history.ts';
import {ScreepsApiClient, ScreepsApiError} from '../screeps-api.ts';

test('getHistoryChunkBase and getLatestCompleteHistoryTick compute chunk alignment accurately', () => {
  assert.equal(HISTORY_CHUNK_SIZE, 100);
  assert.equal(HISTORY_RETENTION_TICKS, 300_000);
  assert.equal(SPECIAL_HISTORY_USERS['2'].username, 'Invader');
  assert.equal(SPECIAL_HISTORY_USERS['3'].username, 'Source Keeper');

  assert.equal(getHistoryChunkBase(0), 0);
  assert.equal(getHistoryChunkBase(99), 0);
  assert.equal(getHistoryChunkBase(100), 100);
  assert.equal(getHistoryChunkBase(12345), 12300);
  assert.equal(getHistoryChunkBase(12345, 50), 12300);
  assert.equal(getHistoryChunkBase(12375, 50), 12350);

  assert.equal(getLatestCompleteHistoryTick(12345), 12299);
  assert.equal(getLatestCompleteHistoryTick(12300), 12299);
  assert.equal(getLatestCompleteHistoryTick(12399), 12299);
  assert.equal(getLatestCompleteHistoryTick(12400), 12399);
  assert.equal(getLatestCompleteHistoryTick(12375, 50), 12349);
});

test('buildRoomHistoryUrl builds official, season, PTR, and private server URLs correctly', () => {
  assert.equal(
    buildRoomHistoryUrl('https://screeps.com', 'W14N23', 5012300, 'shard2'),
    'https://screeps.com/room-history/shard2/W14N23/5012300.json',
  );
  assert.equal(
    buildRoomHistoryUrl('https://screeps.com/api', 'W14N23', 10000),
    'https://screeps.com/room-history/shard0/W14N23/10000.json',
  );
  assert.equal(
    buildRoomHistoryUrl('https://screeps.com/season', 'E1S1', 2000),
    'https://screeps.com/room-history/shardSeason/E1S1/2000.json',
  );
  assert.equal(
    buildRoomHistoryUrl('https://screeps.com/season/api', 'E11N7', 497900, 'shardSeason'),
    'https://screeps.com/room-history/shardSeason/E11N7/497900.json',
  );
  assert.equal(
    buildRoomHistoryUrl('https://screeps.com/ptr', 'W0N0', 400, 'shard0'),
    'https://screeps.com/ptr/room-history/shard0/W0N0/400.json',
  );
  assert.equal(
    buildRoomHistoryUrl('http://192.168.1.50:21025', 'W3N5', 800, 'shard0'),
    'http://192.168.1.50:21025/room-history?room=W3N5&time=800',
  );
  assert.equal(
    buildRoomHistoryUrl('https://private.screeps.example/api', 'W3N5', 800),
    'https://private.screeps.example/room-history?room=W3N5&time=800',
  );
});

test('applyHistoryFrameDiff and replayChunkToTick handle add, delete, nested store, array index patch, and preserve immutability', () => {
  const chunk: ScreepsHistoryChunk = {
    timestamp: 1_700_000_000_000,
    room: 'W1N1',
    base: 5000,
    ticks: {
      '5000': {
        c1: {
          _id: 'c1',
          type: 'creep',
          name: 'defender_1',
          x: 20,
          y: 20,
          user: 'u_alice',
          hits: 300,
          hitsMax: 300,
          store: {energy: 100, X: 25},
          body: [
            {type: 'tough', hits: 100},
            {type: 'attack', hits: 100},
            {type: 'move', hits: 100},
          ],
          actionLog: {attack: {x: 21, y: 20}},
        },
        s1: {
          _id: 's1',
          type: 'spawn',
          name: 'Spawn1',
          x: 15,
          y: 15,
          user: 'u_alice',
          store: {energy: 300},
        },
      },
      '5001': {
        c1: {
          x: 21,
          hits: 250,
          store: {energy: 140, X: null},
          body: {'0': {hits: 50}},
          actionLog: {attack: null},
        },
        t1: {
          _id: 't1',
          type: 'tombstone',
          x: 22,
          y: 20,
          store: {energy: 50},
          creep: {id: 'inv1', name: 'Invader', user: '2'},
        },
      },
      '5002': {
        c1: {
          body: {'0': {hits: 0}, '1': {hits: 80}},
          hits: 180,
        },
        s1: null,
      },
    },
  };

  const originalChunkSnapshot = JSON.stringify(chunk);

  const frame5000 = replayChunkToTick(chunk, 5000);
  assert.equal(frame5000.tick, 5000);
  assert.equal(frame5000.timestampMs, 1_700_000_000_000);
  assert.equal(frame5000.objects.c1.body?.[0].hits, 100);
  assert.equal(frame5000.objects.c1.store?.X, 25);

  const frame5001 = replayChunkToTick(chunk, 5001);
  assert.equal(frame5001.tick, 5001);
  assert.equal(frame5001.timestampMs, 1_700_000_003_000);
  assert.equal(frame5001.objects.c1.x, 21);
  assert.equal(frame5001.objects.c1.y, 20);
  assert.equal(frame5001.objects.c1.store?.energy, 140);
  assert.equal('X' in (frame5001.objects.c1.store ?? {}), false);
  assert.equal(frame5001.objects.c1.body?.length, 3);
  assert.equal(frame5001.objects.c1.body?.[0].type, 'tough');
  assert.equal(frame5001.objects.c1.body?.[0].hits, 50);
  assert.equal(frame5001.objects.c1.body?.[1].hits, 100);
  assert.equal('attack' in (frame5001.objects.c1.actionLog ?? {}), false);
  assert.equal(frame5001.objects.t1.type, 'tombstone');

  const frame5002 = replayChunkToTick(chunk, 5002);
  assert.equal(frame5002.objects.c1.body?.[0].hits, 0);
  assert.equal(frame5002.objects.c1.body?.[1].hits, 80);
  assert.equal(frame5002.objects.c1.body?.[2].hits, 100);
  assert.equal(frame5002.objects.s1, undefined);

  // Verify immutability of input chunk and earlier replayed frame
  assert.equal(JSON.stringify(chunk), originalChunkSnapshot);
  assert.equal(frame5000.objects.c1.body?.[0].hits, 100);
  assert.equal(frame5001.objects.c1.body?.[0].hits, 50);

  // Direct applyHistoryFrameDiff must not mutate previous state
  const mutated = applyHistoryFrameDiff(frame5000.objects, {
    c1: {store: {energy: 999}, body: {'2': {hits: 10}}},
  });
  assert.equal(mutated.c1.store?.energy, 999);
  assert.equal(mutated.c1.body?.[2].hits, 10);
  assert.equal(frame5000.objects.c1.store?.energy, 100);
  assert.equal(frame5000.objects.c1.body?.[2].hits, 100);
});

test('replayChunkToTick throws descriptive Chinese errors for missing base frame or mid-chunk gap', () => {
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    const missingBaseChunk: ScreepsHistoryChunk = {
      room: 'W1N1',
      base: 6000,
      ticks: {
        '6001': {c1: {_id: 'c1', type: 'creep', x: 5, y: 5}},
      },
    };
    assert.throws(
      () => replayChunkToTick(missingBaseChunk, 6001),
      err => err instanceof Error && /基准起始帧/.test(err.message),
    );

    const gapChunk: ScreepsHistoryChunk = {
      room: 'W1N1',
      base: 6000,
      ticks: {
        '6000': {c1: {_id: 'c1', type: 'creep', x: 5, y: 5}},
        '6001': null,
        '6002': {c1: {x: 6}},
      },
    };
    assert.throws(
      () => replayChunkToTick(gapChunk, 6002),
      err => err instanceof Error && /缺帧/.test(err.message) && /6001/.test(err.message),
    );

    setActiveLocale('en');
    assert.throws(
      () => replayChunkToTick(missingBaseChunk, 6001),
      err => err instanceof Error && /base frame/i.test(err.message),
    );
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('buildChunkFrameCache skips null placeholder frames, filters special users 2/3, and converts to LiveRoomState', () => {
  const chunk: ScreepsHistoryChunk = {
    timestamp: 1_710_000_000_000,
    room: 'E5S5',
    base: 8000,
    ticks: {
      '8000': {
        c_alice: {_id: 'c_alice', type: 'creep', x: 10, y: 10, user: 'user_alice', hits: 100, hitsMax: 100},
        c_inv: {_id: 'c_inv', type: 'creep', x: 30, y: 30, user: '2', hits: 100, hitsMax: 100},
        c_sk: {_id: 'c_sk', type: 'creep', x: 35, y: 35, user: '3', hits: 100, hitsMax: 100},
      },
      '8001': null,
      '8002': {
        c_alice: {x: 11},
        c_bob: {_id: 'c_bob', type: 'creep', x: 12, y: 12, user: 'user_bob', hits: 100, hitsMax: 100},
      },
      '8003': null,
    },
  };

  const bounds = getHistoryChunkBounds(chunk);
  assert.equal(bounds.base, 8000);
  assert.equal(bounds.firstTick, 8000);
  assert.equal(bounds.lastTick, 8002);
  assert.deepEqual(bounds.recordedTicks, [8000, 8002]);

  const cache = buildChunkFrameCache(chunk);
  assert.equal(cache.firstTick, 8000);
  assert.equal(cache.lastTick, 8002);
  assert.deepEqual(cache.recordedTicks, [8000, 8002]);
  assert.equal(cache.frames[8000].c_alice.x, 10);
  assert.equal(cache.frames[8001], undefined);
  assert.equal(cache.frames[8002].c_alice.x, 11);
  assert.equal(cache.frames[8002].c_bob.user, 'user_bob');

  // Special users '2' and '3' must be filtered out from lookup userIds
  assert.deepEqual(cache.userIds.sort(), ['user_alice', 'user_bob']);

  const liveState = historyFrameToLiveRoomState(
    cache.frames[8002],
    {user_alice: {_id: 'user_alice', username: 'Alice'}},
    8002,
  );
  assert.equal(liveState.gameTime, 8002);
  assert.equal(liveState.users['2']?.username, 'Invader');
  assert.equal(liveState.users['3']?.username, 'Source Keeper');
  assert.equal(liveState.users.user_alice?.username, 'Alice');
  assert.equal(liveState.objects.c_alice.x, 11);
  assert.equal(liveState.flags, '');
  assert.equal(liveState.visual, '');
});

test('explainHistory404 produces distinct helpful Chinese hints for 4 scenarios', () => {
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    const futureMsg = explainHistory404('W14N23', 50100, 50120, 50050);
    assert.match(futureMsg, /尚未到达/);
    assert.match(futureMsg, /49999/);

    const currentChunkMsg = explainHistory404('W14N23', 50000, 50020, 50050);
    assert.match(currentChunkMsg, /尚未落盘/);
    assert.match(currentChunkMsg, /49999/);

    const expiredMsg = explainHistory404('W14N23', 10000, 10050, 450000);
    assert.match(expiredMsg, /保留期/);
    assert.match(expiredMsg, /19/);

    const inactiveMsg = explainHistory404('W14N23', 40000, 40050, 50050);
    assert.match(inactiveMsg, /不活跃|缺失/);
    assert.match(inactiveMsg, /±100/);

    setActiveLocale('en');
    assert.match(explainHistory404('W14N23', 50100, 50120, 50050), /has not reached|49999/i);
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('createDemoHistorySession generates 3 contiguous chunks (300 ticks) with invader attack and tombstone lifecycle', () => {
  const session = createDemoHistorySession('W14N23', 'shard0');
  assert.equal(session.roomName, 'W14N23');
  assert.equal(session.shard, 'shard0');
  assert.equal(session.firstTick, 10000);
  assert.equal(session.latestTick, 10299);
  assert.equal(session.terrainEncoded.length, 2500);
  assert.deepEqual(Object.keys(session.chunks).map(Number), [10000, 10100, 10200]);

  // All 3 chunks must replay cleanly without error
  const cache0 = buildChunkFrameCache(session.chunks[10000]);
  const cache1 = buildChunkFrameCache(session.chunks[10100]);
  const cache2 = buildChunkFrameCache(session.chunks[10200]);

  assert.equal(cache0.recordedTicks.length, 100);
  assert.equal(cache1.recordedTicks.length, 100);
  assert.equal(cache2.recordedTicks.length, 100);

  // Peaceful phase at tick 10050: no invader, no tombstone, controller upgrading
  const peaceful = replayChunkToTick(session.chunks[10000], 10050);
  assert.equal(peaceful.objects.hist_invader_1, undefined);
  assert.equal(peaceful.objects.hist_tombstone_invader, undefined);
  assert.ok((peaceful.objects.hist_controller.progress ?? 0) > 3_210_000);

  // Invasion phase at tick 10145: invader present, damaged body parts, both towers firing
  const battle = replayChunkToTick(session.chunks[10100], 10145);
  assert.ok(battle.objects.hist_invader_1);
  assert.equal(battle.objects.hist_invader_1.user, '2');
  assert.ok((battle.objects.hist_invader_1.hits ?? 0) < (battle.objects.hist_invader_1.hitsMax ?? 0));
  assert.ok(battle.objects.hist_tower_1.actionLog?.attack);
  assert.ok(battle.objects.hist_tower_2.actionLog?.attack);

  // Invader defeated at tick 10185: invader gone, tombstone spawned with loot
  const afterDeath = replayChunkToTick(session.chunks[10100], 10185);
  assert.equal(afterDeath.objects.hist_invader_1, undefined);
  assert.ok(afterDeath.objects.hist_tombstone_invader);
  assert.equal(afterDeath.objects.hist_tombstone_invader.type, 'tombstone');
  assert.equal(afterDeath.objects.hist_tombstone_invader.creep?.user, '2');
  assert.equal(afterDeath.objects.hist_tombstone_invader.store?.energy, 220);

  // Chunk 2 peaceful recovery at tick 10290: tombstone decayed, extension completed
  const late = replayChunkToTick(session.chunks[10200], 10290);
  assert.equal(late.objects.hist_tombstone_invader, undefined);
  assert.ok(late.objects.hist_ext_built);
  assert.equal(late.objects.hist_ext_built.type, 'extension');
});

test('ScreepsApiClient.getRoomHistoryChunk supports official URLs, 404 errors, and private /api fallback', async () => {
  const officialCalls: string[] = [];
  const officialClient = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'tok-abc',
    fetch: async input => {
      const url = String(input);
      officialCalls.push(url);
      if (url.endsWith('/50000.json')) {
        return new Response(
          JSON.stringify({
            timestamp: 1_700_000_000_000,
            room: 'W14N23',
            base: 50000,
            ticks: {'50000': {c1: {_id: 'c1', type: 'creep', x: 10, y: 10}}},
          }),
          {status: 200, headers: {'Content-Type': 'application/json'}},
        );
      }
      return new Response(JSON.stringify({error: 'not found'}), {
        status: 404,
        headers: {'Content-Type': 'application/json'},
      });
    },
  });

  const chunk = await officialClient.getRoomHistoryChunk('W14N23', 50000, 'shard2');
  assert.equal(chunk.base, 50000);
  assert.equal(officialCalls[0], 'https://screeps.com/room-history/shard2/W14N23/50000.json');

  await assert.rejects(
    () => officialClient.getRoomHistoryChunk('W14N23', 50100, 'shard2'),
    err => err instanceof ScreepsApiError && err.status === 404,
  );
  // Official server should NOT retry /api/room-history on 404
  assert.equal(officialCalls.length, 2);

  const seasonCalls: string[] = [];
  const seasonClient = new ScreepsApiClient({
    serverUrl: 'https://screeps.com/season',
    token: 'season-tok',
    fetch: async input => {
      seasonCalls.push(String(input));
      return new Response(JSON.stringify({error: 'not found'}), {
        status: 404,
        headers: {'Content-Type': 'application/json'},
      });
    },
  });
  await assert.rejects(
    () => seasonClient.getRoomHistoryChunk('E11N7', 497900, 'shardSeason'),
    err => err instanceof ScreepsApiError && err.status === 404,
  );
  // Season server should request the root path directly without any 404 fallback
  assert.deepEqual(seasonCalls, [
    'https://screeps.com/room-history/shardSeason/E11N7/497900.json',
  ]);

  const privateCalls: string[] = [];
  const privateClient = new ScreepsApiClient({
    serverUrl: 'http://192.168.1.50:21025',
    token: 'priv-tok',
    fetch: async input => {
      const url = String(input);
      privateCalls.push(url);
      if (url.includes('/api/room-history')) {
        return new Response(
          JSON.stringify({
            room: 'W3N5',
            base: 800,
            ticks: {'800': {}},
          }),
          {status: 200, headers: {'Content-Type': 'application/json'}},
        );
      }
      return new Response('Not Found', {status: 404});
    },
  });

  const privChunk = await privateClient.getRoomHistoryChunk('W3N5', 800);
  assert.equal(privChunk.base, 800);
  assert.deepEqual(privateCalls, [
    'http://192.168.1.50:21025/room-history?room=W3N5&time=800',
    'http://192.168.1.50:21025/api/room-history?room=W3N5&time=800',
  ]);
});

test('findTargetTickInChunk supports nearest, forward, and backward semantics on sparse chunks', () => {
  const sparse = [8000, 8002, 8008, 8090];

  // Nearest semantics (manual scrub / jump)
  assert.equal(findTargetTickInChunk(sparse, 8000, 'nearest'), 8000);
  assert.equal(findTargetTickInChunk(sparse, 8001, 'nearest'), 8000); // tie prefers smaller tick
  assert.equal(findTargetTickInChunk(sparse, 8004, 'nearest'), 8002);
  assert.equal(findTargetTickInChunk(sparse, 8006, 'nearest'), 8008);
  assert.equal(findTargetTickInChunk(sparse, 8099, 'nearest'), 8090);

  // Forward semantics (playback & +1 step)
  assert.equal(findTargetTickInChunk(sparse, 8000, 'forward'), 8000);
  assert.equal(findTargetTickInChunk(sparse, 8001, 'forward'), 8002);
  assert.equal(findTargetTickInChunk(sparse, 8003, 'forward'), 8008);
  assert.equal(findTargetTickInChunk(sparse, 8090, 'forward'), 8090);
  assert.equal(findTargetTickInChunk(sparse, 8091, 'forward'), null);

  // Leading nulls in a freshly loaded chunk
  assert.equal(findTargetTickInChunk([8104, 8110], 8100, 'forward'), 8104);

  // Backward semantics (-1 step)
  assert.equal(findTargetTickInChunk(sparse, 8090, 'backward'), 8090);
  assert.equal(findTargetTickInChunk(sparse, 8089, 'backward'), 8008);
  assert.equal(findTargetTickInChunk(sparse, 8007, 'backward'), 8002);
  assert.equal(findTargetTickInChunk(sparse, 8001, 'backward'), 8000);
  assert.equal(findTargetTickInChunk(sparse, 7999, 'backward'), null);

  // Trailing nulls in previous chunk when stepping backward across chunk boundary
  assert.equal(findTargetTickInChunk([7900, 7950], 7999, 'backward'), 7950);

  // Empty chunk
  assert.equal(findTargetTickInChunk([], 8000, 'nearest'), null);
  assert.equal(findTargetTickInChunk([], 8000, 'forward'), null);
  assert.equal(findTargetTickInChunk([], 8000, 'backward'), null);
});

test('resolveNextPlaybackTick and resolvePreviousPlaybackTick traverse sparse chunks and chunk boundaries without looping', () => {
  const sparseChunkTicks = [8000, 8002, 8008];

  // Forward stepping skips 1-tick gap (8001) and multi-tick gap (8003..8007)
  assert.equal(resolveNextPlaybackTick(sparseChunkTicks, 8000, 8000, 100, 8299), 8002);
  assert.equal(resolveNextPlaybackTick(sparseChunkTicks, 8002, 8000, 100, 8299), 8008);
  // No larger valid tick in chunk 8000 -> crosses into chunk 8100 start
  assert.equal(resolveNextPlaybackTick(sparseChunkTicks, 8008, 8000, 100, 8299), 8100);
  // Custom chunkSize support
  assert.equal(resolveNextPlaybackTick([8000, 8010], 8010, 8000, 50, 8299), 8050);

  // Respects latestTick bound both within chunk and across chunk boundary
  assert.equal(resolveNextPlaybackTick(sparseChunkTicks, 8002, 8000, 100, 8005), null);
  assert.equal(resolveNextPlaybackTick(sparseChunkTicks, 8008, 8000, 100, 8099), null);
  assert.equal(resolveNextPlaybackTick(sparseChunkTicks, 8008, 8000, 100, 8008), null);

  // Backward stepping skips gaps and crosses to previous chunk end (chunkBase - 1)
  assert.equal(resolvePreviousPlaybackTick(sparseChunkTicks, 8008, 8000, 0), 8002);
  assert.equal(resolvePreviousPlaybackTick(sparseChunkTicks, 8002, 8000, 0), 8000);
  assert.equal(resolvePreviousPlaybackTick(sparseChunkTicks, 8000, 8000, 0), 7999);
  // Sparse chunk with leading nulls still crosses to chunkBase - 1
  assert.equal(resolvePreviousPlaybackTick([8004, 8010], 8004, 8000, 0), 7999);

  // Respects lower bound (minTick)
  assert.equal(resolvePreviousPlaybackTick([0, 3], 0, 0, 0), null);
  assert.equal(resolvePreviousPlaybackTick([3, 5], 3, 0, 0), null);
  assert.equal(resolvePreviousPlaybackTick([10000, 10005], 10000, 10000, 10000), null);

  // End-to-end simulation across two sparse chunks: strictly increasing, no infinite loop
  const chunk8000 = buildChunkFrameCache({
    room: 'W1N1',
    base: 8000,
    ticks: {
      '8000': {c1: {_id: 'c1', type: 'creep', x: 10, y: 10}},
      '8001': null,
      '8002': {c1: {x: 11}},
      '8003': null,
      '8004': null,
      '8005': {c1: {x: 12}},
    },
  });
  const chunk8100 = buildChunkFrameCache({
    room: 'W1N1',
    base: 8100,
    ticks: {
      '8100': null,
      '8103': {c1: {_id: 'c1', type: 'creep', x: 20, y: 20}},
      '8104': null,
      '8107': {c1: {x: 21}},
    },
  });
  const chunksByBase: Record<number, typeof chunk8000> = {8000: chunk8000, 8100: chunk8100};

  const visited: number[] = [8000];
  let cur = 8000;
  for (let guard = 0; guard < 20; guard += 1) {
    const base = getHistoryChunkBase(cur, 100);
    const next = resolveNextPlaybackTick(chunksByBase[base].recordedTicks, cur, base, 100, 8199);
    if (next === null) break;
    const nextBase = getHistoryChunkBase(next, 100);
    const resolved = findTargetTickInChunk(chunksByBase[nextBase].recordedTicks, next, 'forward');
    assert.ok(resolved !== null && resolved > cur);
    visited.push(resolved);
    cur = resolved;
  }
  assert.deepEqual(visited, [8000, 8002, 8005, 8103, 8107]);
});

test('resolvePlaybackAfterSeek distinguishes applied, superseded, failed, and stale playback epochs', () => {
  // Normal applied frame while playing -> schedule next step
  assert.equal(
    resolvePlaybackAfterSeek('applied', {
      active: true,
      playing: true,
      sameSession: true,
      samePlayback: true,
    }),
    'schedule',
  );

  // Superseded by a manual seek while still playing in the same playback epoch -> reschedule instead of stalling
  assert.equal(
    resolvePlaybackAfterSeek('superseded', {
      active: true,
      playing: true,
      sameSession: true,
      samePlayback: true,
    }),
    'schedule',
  );

  // Superseded after manual seek or pause already rotated playbackEpoch -> noop (avoid duplicate timers)
  assert.equal(
    resolvePlaybackAfterSeek('superseded', {
      active: true,
      playing: true,
      sameSession: true,
      samePlayback: false,
    }),
    'noop',
  );

  // Superseded and playing became false (e.g. superseding seek failed) -> noop
  assert.equal(
    resolvePlaybackAfterSeek('superseded', {
      active: true,
      playing: false,
      sameSession: true,
      samePlayback: true,
    }),
    'noop',
  );

  // Real load failure -> stop timer and pause playback
  assert.equal(
    resolvePlaybackAfterSeek('failed', {
      active: true,
      playing: true,
      sameSession: true,
      samePlayback: true,
    }),
    'stop_and_pause',
  );

  // Stale session or exited history -> always noop
  assert.equal(
    resolvePlaybackAfterSeek('failed', {
      active: true,
      playing: true,
      sameSession: false,
      samePlayback: true,
    }),
    'noop',
  );
  assert.equal(
    resolvePlaybackAfterSeek('applied', {
      active: false,
      playing: true,
      sameSession: true,
      samePlayback: true,
    }),
    'noop',
  );
});
