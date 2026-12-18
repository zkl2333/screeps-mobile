import test from 'node:test';
import assert from 'node:assert/strict';

import {getActiveLocale, setActiveLocale} from '../i18n/index.ts';

import {
  SERVER_PRESETS,
  formatServerDisplayHost,
  getPresetDefaultShard,
  inferServerPreset,
  isSeasonServerConfig,
  isValidRoomName,
  isValidShard,
  normalizeServerUrl,
  resolveApiRoot,
  resolveServerDefaultShard,
  resolveServerPreset,
  resolveWsUrl,
} from '../screeps-routing.ts';

test('SERVER_PRESETS contains official, season, and ptr servers', () => {
  assert.deepEqual(
    SERVER_PRESETS.map(s => s.id),
    ['official', 'season', 'ptr'],
  );
  assert.equal(SERVER_PRESETS[0].serverUrl, 'https://screeps.com');
  assert.equal(SERVER_PRESETS[1].serverUrl, 'https://screeps.com/season');
  assert.equal(SERVER_PRESETS[2].serverUrl, 'https://screeps.com/ptr');
});

test('resolveApiRoot appends /api cleanly across official, season, ptr, and custom URLs', () => {
  assert.equal(resolveApiRoot(), 'https://screeps.com/api');
  assert.equal(resolveApiRoot('https://screeps.com'), 'https://screeps.com/api');
  assert.equal(resolveApiRoot('https://screeps.com/api'), 'https://screeps.com/api');
  assert.equal(resolveApiRoot('https://screeps.com/season'), 'https://screeps.com/season/api');
  assert.equal(resolveApiRoot('https://screeps.com/season/api'), 'https://screeps.com/season/api');
  assert.equal(resolveApiRoot('https://screeps.com/ptr'), 'https://screeps.com/ptr/api');
  assert.equal(resolveApiRoot('https://screeps.com/ptr/api'), 'https://screeps.com/ptr/api');
  assert.equal(resolveApiRoot('http://localhost:21025/'), 'http://localhost:21025/api');
  assert.equal(resolveApiRoot('http://localhost:21025/api/'), 'http://localhost:21025/api');
});

test('resolveWsUrl handles wss/ws conversion and strips trailing /api', () => {
  assert.equal(resolveWsUrl('https://screeps.com'), 'wss://screeps.com/socket/websocket');
  assert.equal(resolveWsUrl('https://screeps.com/season'), 'wss://screeps.com/season/socket/websocket');
  assert.equal(resolveWsUrl('https://screeps.com/season/api'), 'wss://screeps.com/season/socket/websocket');
  assert.equal(resolveWsUrl('https://screeps.com/ptr'), 'wss://screeps.com/ptr/socket/websocket');
  assert.equal(resolveWsUrl('http://127.0.0.1:21025'), 'ws://127.0.0.1:21025/socket/websocket');
});

test('normalizeServerUrl normalizes protocols, LAN private hosts, and trailing slashes', () => {
  assert.equal(normalizeServerUrl('screeps.com/'), 'https://screeps.com');
  assert.equal(normalizeServerUrl('https://screeps.com/ptr///'), 'https://screeps.com/ptr');
  assert.equal(normalizeServerUrl('192.168.1.25:21025/'), 'http://192.168.1.25:21025');
  assert.equal(normalizeServerUrl('localhost:21025'), 'http://localhost:21025');
  assert.equal(normalizeServerUrl('https://my-private.example.com:21025/'), 'https://my-private.example.com:21025');
  assert.equal(formatServerDisplayHost('http://192.168.1.25:21025/'), '192.168.1.25:21025');
  assert.equal(formatServerDisplayHost('https://screeps.com/season'), 'screeps.com/season');
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    assert.throws(() => normalizeServerUrl(''), /请输入服务器地址/);
    assert.throws(() => normalizeServerUrl('ftp://screeps.com'), /仅支持/);
    setActiveLocale('en');
    assert.throws(() => normalizeServerUrl(''), /server URL/i);
    assert.throws(() => normalizeServerUrl('ftp://screeps.com'), /only http/i);
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('preset inference and shard/room validation work accurately', () => {
  assert.equal(inferServerPreset('https://screeps.com'), 'official');
  assert.equal(inferServerPreset('https://screeps.com/season'), 'season');
  assert.equal(inferServerPreset('https://screeps.com/ptr/'), 'ptr');
  assert.equal(inferServerPreset('https://private.screeps.local'), 'custom');

  assert.equal(getPresetDefaultShard('season'), 'shardSeason');
  assert.equal(getPresetDefaultShard('official'), 'shard0');
  assert.equal(isSeasonServerConfig({serverUrl: 'https://screeps.com/season'}), true);
  assert.equal(isValidShard('shard0'), true);
  assert.equal(isValidShard('shardSeason'), true);
  assert.equal(isValidShard('shard99'), false);
  assert.equal(isValidRoomName('W14N23'), true);
  assert.equal(isValidRoomName('invalid'), false);
});

test('resolveServerPreset and resolveServerDefaultShard normalize legacy season and non-season profiles', () => {
  // Legacy seasonal profiles with stale shard0 / empty defaultShard or mismatched preset
  assert.equal(
    resolveServerPreset({serverPreset: 'custom', serverUrl: 'https://screeps.com/season'}),
    'season',
  );
  assert.equal(
    resolveServerPreset({serverPreset: 'official', serverUrl: 'https://screeps.com/season/api'}),
    'season',
  );
  assert.equal(
    resolveServerDefaultShard({
      serverPreset: 'season',
      serverUrl: 'https://screeps.com/season',
      defaultShard: 'shard0',
    }),
    'shardSeason',
  );
  assert.equal(
    resolveServerDefaultShard({
      serverPreset: 'season',
      serverUrl: 'https://screeps.com/season',
      defaultShard: '',
    }),
    'shardSeason',
  );
  assert.equal(
    resolveServerDefaultShard({
      serverPreset: 'custom',
      serverUrl: 'https://screeps.com/season',
      defaultShard: undefined,
    }),
    'shardSeason',
  );

  // Non-seasonal servers never retain stale shardSeason
  assert.equal(
    resolveServerDefaultShard({
      serverPreset: 'official',
      serverUrl: 'https://screeps.com',
      defaultShard: 'shardSeason',
    }),
    'shard0',
  );
  assert.equal(
    resolveServerDefaultShard({
      serverPreset: 'ptr',
      serverUrl: 'https://screeps.com/ptr',
      defaultShard: 'shardSeason',
    }),
    'shard0',
  );
  assert.equal(
    resolveServerDefaultShard({
      serverPreset: 'custom',
      serverUrl: 'http://localhost:21025',
      defaultShard: 'shardSeason',
    }),
    'shard0',
  );

  // Valid non-seasonal shards are preserved
  assert.equal(
    resolveServerDefaultShard({
      serverPreset: 'official',
      serverUrl: 'https://screeps.com',
      defaultShard: 'shard2',
    }),
    'shard2',
  );
  assert.equal(
    resolveServerDefaultShard({
      serverPreset: 'custom',
      serverUrl: 'http://localhost:21025',
      defaultShard: 'shardCustom',
    }),
    'shardCustom',
  );
  assert.equal(
    resolveServerDefaultShard({
      serverPreset: 'custom',
      serverUrl: 'http://localhost:21025',
      defaultShard: '   ',
    }),
    'shard0',
  );
});
