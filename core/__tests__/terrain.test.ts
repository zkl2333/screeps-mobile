import test from 'node:test';
import assert from 'node:assert/strict';

import {extractRoomMiniMap} from '../overview.ts';
import {isValidTerrainString} from '../screeps-routing.ts';
import {
  buildDemoLiveTerrainEncoded,
  buildMiniMapPointPath,
  decodeTerrainRuns,
  generateMockTerrainEncoded,
} from '../terrain.ts';
import {createDemoLiveRoomSession} from '../live-room-demo.ts';
import {createDemoHistorySession} from '../room-history.ts';
import {createDemoWorldMapState} from '../world-map.ts';

test('decodeTerrainRuns merges contiguous row runs into compact SVG paths', () => {
  // Construct 50x50 grid: row 0 has 3 walls at x=0..2 and 2 swamps at x=5..6; row 1 has 1 wall+swamp ('3') at x=10
  const cells = new Array<string>(2500).fill('0');
  cells[0] = '1';
  cells[1] = '1';
  cells[2] = '3';
  cells[5] = '2';
  cells[6] = '2';
  cells[50 + 10] = '3';

  const decoded = decodeTerrainRuns(cells.join(''));
  assert.equal(decoded.valid, true);
  assert.equal(decoded.wallCells, 4);
  assert.equal(decoded.swampCells, 2);
  assert.equal(decoded.plainCells, 2500 - 6);
  assert.equal(decoded.wallPath, 'M0 0h3v1h-3zM10 1h1v1h-1z');
  assert.equal(decoded.swampPath, 'M5 0h2v1h-2z');

  const invalid = decodeTerrainRuns('0123');
  assert.equal(invalid.valid, false);
  assert.equal(invalid.wallPath, '');
  assert.equal(invalid.swampPath, '');
});

test('generateMockTerrainEncoded produces valid deterministic 2500-char terrain per room', () => {
  const t1 = generateMockTerrainEncoded('W14N23');
  const t2 = generateMockTerrainEncoded('W14N23');
  const t3 = generateMockTerrainEncoded('E23S11');

  assert.equal(t1.length, 2500);
  assert.equal(isValidTerrainString(t1), true);
  assert.equal(t1, t2);
  assert.notEqual(t1, t3);

  const decoded = decodeTerrainRuns(t1);
  assert.equal(decoded.valid, true);
  assert.ok(decoded.wallCells > 100);
  assert.ok(decoded.plainCells > 500);
  // Check that border row 0 has at least one exit opening ('0')
  const topRow = t1.slice(0, 50);
  assert.ok(topRow.includes('0'));
  assert.ok(topRow.includes('1'));
});

test('extractRoomMiniMap classifies real objects, filters out-of-bounds, and builds compact SVG paths', () => {
  const empty = extractRoomMiniMap([]);
  assert.deepEqual(empty.roads, []);
  assert.deepEqual(empty.spawns, []);
  assert.equal(buildMiniMapPointPath(empty.roads), '');

  const objects = [
    {type: 'road', x: 10, y: 12},
    {type: 'road', x: 10, y: 12}, // duplicate tile in same layer -> deduped
    {type: 'road', x: -1, y: 5}, // out of bounds -> filtered
    {type: 'road', x: 50, y: 5}, // out of bounds -> filtered
    {type: 'constructedWall', x: 15, y: 20},
    {type: 'rampart', x: 22, y: 24, user: 'u1'},
    {type: 'rampart', x: 30, y: 30, user: 'enemy'}, // enemy rampart excluded when myUserId given
    {type: 'spawn', x: 25, y: 25, user: 'u1'},
    {type: 'extension', x: 26, y: 25, user: 'u1'},
    {type: 'container', x: 12, y: 12}, // neutral container belongs to structures
    {type: 'source', x: 8, y: 40},
    {type: 'mineral', x: 42, y: 9},
    {type: 'controller', x: 14, y: 37, user: 'u1'},
    {type: 'creep', x: 24, y: 24, user: 'u1'},
    {type: 'powerCreep', x: 25, y: 26, user: 'u1'},
    {type: 'creep', x: 4, y: 4, user: 'enemy'},
    {type: 'invaderCore', x: 45, y: 45},
  ];

  const mini = extractRoomMiniMap(objects, 'u1');
  assert.deepEqual(mini.roads, [[10, 12]]);
  assert.deepEqual(mini.walls, [[15, 20]]);
  assert.deepEqual(mini.ramparts, [[22, 24]]);
  assert.deepEqual(mini.spawns, [[25, 25]]);
  assert.deepEqual(mini.structures, [
    [25, 25],
    [26, 25],
    [12, 12],
  ]);
  assert.deepEqual(mini.sources, [[8, 40]]);
  assert.deepEqual(mini.minerals, [[42, 9]]);
  assert.deepEqual(mini.controllers, [[14, 37]]);
  assert.deepEqual(mini.creeps, [
    [24, 24],
    [25, 26],
  ]);
  assert.deepEqual(mini.hostiles, [
    [4, 4],
    [45, 45],
  ]);

  assert.equal(buildMiniMapPointPath(mini.creeps), 'M24 24h1v1h-1zM25 26h1v1h-1z');
  // Out-of-bounds manual coords filtered by buildMiniMapPointPath as well
  assert.equal(buildMiniMapPointPath([[-1, 0], [10, 10], [50, 50]]), 'M10 10h1v1h-1z');

  // Two rooms with distinct object layouts yield distinct miniMaps
  const roomB = extractRoomMiniMap([{type: 'source', x: 33, y: 11}], 'u1');
  assert.notDeepEqual(mini.sources, roomB.sources);
});

test('Demo terrain stays identical across world map, live room, and history sessions', () => {
  const showcaseRooms = ['W14N23', 'W15N22', 'W15N23', 'E23S11', 'W8S4'];
  const demoWorld = createDemoWorldMapState('shard0', showcaseRooms, 1_700_000_000_000);

  for (const roomName of showcaseRooms) {
    const canonical = buildDemoLiveTerrainEncoded(roomName);
    assert.equal(isValidTerrainString(canonical), true, `${roomName} canonical terrain should be valid`);
    assert.equal(generateMockTerrainEncoded(roomName), canonical, `${roomName} generateMockTerrainEncoded mismatch`);
    assert.equal(demoWorld.terrains[roomName], canonical, `${roomName} world map terrain mismatch`);

    const liveSession = createDemoLiveRoomSession(roomName, 'shard0');
    assert.equal(liveSession.terrainEncoded, canonical, `${roomName} live room terrain mismatch`);

    const historySession = createDemoHistorySession(roomName, 'shard0');
    assert.equal(historySession.terrainEncoded, canonical, `${roomName} history terrain mismatch`);
  }
});
