import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inferPrimaryActiveShard, resolveActiveShardAccountKey, resolvePreferredActiveShard, sortMarketShards,
} from '../active-shard.ts';

const room = (shard: string) => ({shard, owned: true});
const rooms = [room('a'), room('a'), room('a'), {...room('b'), structures: {terminal: 1}},
  {...room('b'), terminalEnergy: 1}, {...room('c'), terminalEnergy: 5}];
const account = {cpuShard: {a: 5, c: 80}};
const availableShards = ['a', 'b', 'c'];
const options = {availableShards, overview: {rooms, account}};

test('remembered selection wins, including before discovery', () => {
  assert.equal(resolvePreferredActiveShard({...options, rememberedShard: ' c '}), 'c');
  assert.equal(resolvePreferredActiveShard({rememberedShard: 'shard3'}), 'shard3');
  assert.equal(resolvePreferredActiveShard({
    rememberedShard: 'shard3', availableShards: ['shard0'],
  }), 'shard3');
});

test('season transitions and unavailable custom Shards invalidate old choices', () => {
  assert.equal(resolvePreferredActiveShard({...options, rememberedShard: 'shardSeason'}), 'b');
  assert.equal(resolvePreferredActiveShard({...options, serverPreset: 'season', rememberedShard: 'a'}), 'shardSeason');
  assert.equal(resolvePreferredActiveShard({...options, serverPreset: 'custom', rememberedShard: 'old'}), 'b');
  assert.equal(resolvePreferredActiveShard({
    ...options, serverUrl: 'https://private.example.org', rememberedShard: 'shard0',
  }), 'b');
});

test('owned Terminal rooms outrank room count, then CPU, then server fallback', () => {
  assert.equal(inferPrimaryActiveShard(options), 'b');
  const plain = rooms.map(r => room(r.shard));
  plain.push({shard: 'c', owned: false}, {shard: 'c', owned: false}, {shard: 'c', owned: false});
  assert.equal(inferPrimaryActiveShard({overview: {rooms: plain, account}}), 'a');
  assert.equal(inferPrimaryActiveShard({overview: {rooms: [], account}}), 'c');
  assert.equal(inferPrimaryActiveShard({availableShards, defaultShard: 'b'}), 'b');
  assert.equal(inferPrimaryActiveShard({availableShards, defaultShard: 'gone'}), 'a');
});

test('both empty Terminals and energy-only summaries count, foreign rooms do not', () => {
  for (const terminal of [{structures: {terminal: 1}}, {terminalEnergy: 10}]) {
    const rooms = [room('a'), room('a'), {...room('b'), ...terminal},
      {...room('a'), ...terminal, owned: false}];
    assert.equal(inferPrimaryActiveShard({availableShards, overview: {rooms}}), 'b');
  }
});

test('account preferences stay separate across profiles, demo and logout', () => {
  const byKey: Record<string, string> = {a: 'one', b: 'two', demo: 'three'};
  const keys = [resolveActiveShardAccountKey('live', ' a '), resolveActiveShardAccountKey('live', 'b'),
    resolveActiveShardAccountKey('demo', 'a')];
  assert.deepEqual(keys.map(key => byKey[key!]), ['one', 'two', 'three']);
  assert.equal(resolveActiveShardAccountKey('unauthenticated', 'a'), null);
  assert.equal(resolveActiveShardAccountKey('live', '  '), null);
});

test('market lists owned rooms first, deduplicates and preserves ties', () => {
  assert.deepEqual(sortMarketShards(['x', 'b', 'y', 'a', 'b'], [...rooms, {shard: 'y', owned: false}]), [
    {shard: 'a', roomCount: 3}, {shard: 'b', roomCount: 2},
    {shard: 'x', roomCount: 0}, {shard: 'y', roomCount: 0},
  ]);
});
