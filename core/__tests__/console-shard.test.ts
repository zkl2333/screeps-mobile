import assert from 'node:assert/strict';
import test from 'node:test';

import {resolveConsoleTargetShard} from '../console-shard.ts';

test('keeps explicit user-selected shard while still available, falls back when removed', () => {
  assert.equal(
    resolveConsoleTargetShard({
      currentTargetShard: 'shard3',
      userSelectedShard: true,
      availableShards: ['shard0', 'shard1', 'shard2', 'shard3'],
      globalActiveShard: 'shard2',
      overview: {
        shards: ['shard0', 'shard1', 'shard2', 'shard3'],
        rooms: [{shard: 'shard2', owned: true}],
        account: {cpuShard: {shard2: 20}},
      },
      defaultShard: 'shard0',
    }),
    'shard3',
  );

  // If user's old shard is no longer available on the switched server, fall back cleanly.
  assert.equal(
    resolveConsoleTargetShard({
      currentTargetShard: 'shard3',
      userSelectedShard: true,
      availableShards: ['shard0', 'shard2'],
      globalActiveShard: 'shard2',
      defaultShard: 'shard0',
    }),
    'shard2',
  );
});

test('prefers global active shard over overview inference when user has not manually chosen', () => {
  assert.equal(
    resolveConsoleTargetShard({
      currentTargetShard: 'shard0',
      userSelectedShard: false,
      availableShards: ['shard0', 'shard1', 'shard2', 'shard3', 'shardX'],
      globalActiveShard: 'shardX',
      overview: {
        shards: ['shard0', 'shard1', 'shard2', 'shard3', 'shardX'],
        rooms: [{shard: 'shard2', owned: true}],
      },
      defaultShard: 'shard0',
    }),
    'shardX',
  );
});

test('ignores unavailable globalActiveShard and falls through to overview rooms/CPU/live', () => {
  assert.equal(
    resolveConsoleTargetShard({
      currentTargetShard: 'shard0',
      userSelectedShard: false,
      availableShards: ['shard0', 'shard1', 'shard2', 'shard3'],
      globalActiveShard: 'shardSeason',
      overview: {
        shards: ['shard0', 'shard1', 'shard2', 'shard3'],
        rooms: [
          {shard: 'shard0', owned: false},
          {shard: 'shard2', owned: true},
        ],
        account: {cpuShard: {shard0: 0, shard3: 30}},
      },
      defaultShard: 'shard0',
    }),
    'shard2',
  );
});

test('falls back from rooms to positive CPU quota, then live non-zero CPU, then defaultShard, then first available', () => {
  // No rooms -> positive CPU quota wins over defaultShard=shard0
  assert.equal(
    resolveConsoleTargetShard({
      availableShards: ['shard0', 'shard1', 'shard2'],
      overview: {
        rooms: [],
        account: {cpuShard: {shard0: 0, shard1: 0, shard2: 40}},
      },
      defaultShard: 'shard0',
    }),
    'shard2',
  );

  // No rooms and no quota -> live non-zero CPU wins
  assert.equal(
    resolveConsoleTargetShard({
      availableShards: ['shard0', 'shard1', 'shard2'],
      overview: {rooms: [], account: {cpuShard: {}}},
      shardLiveStates: [
        {shard: 'shard0', cpu: 0, cpuLimit: 0},
        {shard: 'shard1', cpu: 5.2, cpuLimit: 20},
      ],
      defaultShard: 'shard0',
    }),
    'shard1',
  );

  // Only defaultShard is valid
  assert.equal(
    resolveConsoleTargetShard({
      availableShards: ['shard0', 'shard1'],
      overview: {rooms: [], account: {cpuShard: {}}},
      defaultShard: 'shard1',
    }),
    'shard1',
  );

  // defaultShard not in available -> first available shard
  assert.equal(
    resolveConsoleTargetShard({
      availableShards: ['shard2', 'shard3'],
      defaultShard: 'shard0',
    }),
    'shard2',
  );

  // Empty everything -> shard0 fallback
  assert.equal(resolveConsoleTargetShard({}), 'shard0');
});

test('derives candidates from overview when availableShards is omitted', () => {
  assert.equal(
    resolveConsoleTargetShard({
      globalActiveShard: 'shard2',
      overview: {
        shards: ['shard1', 'shard2'],
      },
      defaultShard: 'shard0',
    }),
    'shard2',
  );

  assert.equal(
    resolveConsoleTargetShard({
      overview: {
        account: {cpuShard: {shard0: 0, shard3: 25}},
      },
      defaultShard: 'shard0',
    }),
    'shard3',
  );
});
