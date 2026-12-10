import assert from 'node:assert/strict';
import test from 'node:test';

import {resolveRoomThumbTileUrl} from '../room-thumb.ts';
import {OFFICIAL_MAP_TILE_CDN_BASE} from '../world-map.ts';

test('resolveRoomThumbTileUrl returns CloudFront PNG URL for official live server shards', () => {
  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'https://screeps.com',
      mode: 'live',
      shard: 'shard0',
      roomName: 'W14N23',
    }),
    `${OFFICIAL_MAP_TILE_CDN_BASE}/shard0/W14N23.png`,
  );

  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'https://screeps.com/',
      mode: 'live',
      shard: ' shard3 ',
      roomName: ' e23s11 ',
    }),
    `${OFFICIAL_MAP_TILE_CDN_BASE}/shard3/E23S11.png`,
  );

  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'https://screeps.com',
      mode: 'live',
      shard: 'shardX',
      roomName: 'E47N32',
    }),
    `${OFFICIAL_MAP_TILE_CDN_BASE}/shardX/E47N32.png`,
  );

  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'https://screeps.com/',
      mode: 'live',
      shard: ' shardX ',
      roomName: ' e47n32 ',
    }),
    `${OFFICIAL_MAP_TILE_CDN_BASE}/shardX/E47N32.png`,
  );
});

test('resolveRoomThumbTileUrl blocks stale seasonal CloudFront and uses dynamic season mapUrl when resolved', () => {
  const season12MapUrl = 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/';
  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'https://screeps.com/season',
      mode: 'live',
      shard: 'shardSeason',
      roomName: 'w19n24',
    }),
    null,
  );

  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'https://screeps.com/season',
      mode: 'live',
      shard: 'shardSeason',
      roomName: 'w19n24',
      customMapTileBaseUrl: season12MapUrl,
    }),
    'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/shardSeason/W19N24.png',
  );

  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'https://screeps.com/season',
      mode: 'live',
      shard: 'shard0',
      roomName: 'W1N1',
      customMapTileBaseUrl: season12MapUrl,
    }),
    null,
  );

  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'https://screeps.com/season',
      mode: 'live',
      shard: 'shardX',
      roomName: 'E47N32',
    }),
    null,
  );
});

test('resolveRoomThumbTileUrl returns null for non-live auth modes', () => {
  for (const mode of ['demo', 'unauthenticated', undefined] as const) {
    assert.equal(
      resolveRoomThumbTileUrl({
        serverUrl: 'https://screeps.com',
        mode,
        shard: 'shard0',
        roomName: 'W14N23',
      }),
      null,
    );
    assert.equal(
      resolveRoomThumbTileUrl({
        serverUrl: 'https://screeps.com',
        mode,
        shard: 'shardX',
        roomName: 'E47N32',
      }),
      null,
    );
  }
});

test('resolveRoomThumbTileUrl returns null for PTR, private servers, and invalid params', () => {
  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'https://screeps.com/ptr',
      mode: 'live',
      shard: 'shard0',
      roomName: 'W14N23',
    }),
    null,
  );

  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'http://127.0.0.1:21025',
      mode: 'live',
      shard: 'shard0',
      roomName: 'W14N23',
    }),
    null,
  );

  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'https://screeps.com',
      mode: 'live',
      shard: 'shard99',
      roomName: 'W14N23',
    }),
    null,
  );

  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'https://screeps.com',
      mode: 'live',
      shard: 'shard0',
      roomName: 'INVALID',
    }),
    null,
  );

  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: 'https://screeps.com',
      mode: 'live',
      shard: '',
      roomName: 'W14N23',
    }),
    null,
  );

  assert.equal(
    resolveRoomThumbTileUrl({
      serverUrl: null,
      mode: 'live',
      shard: 'shard0',
      roomName: null,
    }),
    null,
  );
});
