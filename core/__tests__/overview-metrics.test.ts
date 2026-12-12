import assert from 'node:assert/strict';
import test from 'node:test';

import {createPlaceholderRoomSummary, type RoomSummary} from '../overview.ts';
import {
  formatCompactTick,
  isRoomLowTower,
  sortRoomsByAlertPriority,
  summarizeEmpireRooms,
} from '../overview-metrics.ts';
import {
  buildShardColorMap,
  compareShardName,
  getShardColor,
  getShardSoftColor,
} from '../shard-palette.ts';

function makeRoom(name: string, shard: string, patch: Partial<RoomSummary> = {}): RoomSummary {
  return {
    ...createPlaceholderRoomSummary(name, shard),
    ...patch,
  };
}

test('summarizeEmpireRooms aggregates stored energy, creeps, shards, and defense alerts accurately', () => {
  const empty = summarizeEmpireRooms([]);
  assert.equal(empty.roomCount, 0);
  assert.equal(empty.shardCount, 0);
  assert.equal(empty.totalStoredEnergy, 0);
  assert.equal(empty.alertRoomCount, 0);
  assert.equal(empty.hasCriticalAlert, false);
  assert.equal(empty.hasWarningAlert, false);

  const healthyRooms = [
    makeRoom('E1N1', 'shard2', {storedEnergy: 500_000, creeps: 12, towerCount: 6, towerMinEnergy: 950}),
    makeRoom('W2S2', 'shardX', {storedEnergy: 320_000, creeps: 15, towerCount: 0, towerMinEnergy: null}),
  ];
  const healthy = summarizeEmpireRooms(healthyRooms);
  assert.equal(healthy.roomCount, 2);
  assert.equal(healthy.shardCount, 2);
  assert.equal(healthy.totalCreeps, 27);
  assert.equal(healthy.totalStoredEnergy, 820_000);
  assert.equal(healthy.lowTowerRoomCount, 0);
  assert.equal(healthy.alertRoomCount, 0);
  assert.equal(healthy.hasCriticalAlert, false);
  assert.equal(healthy.hasWarningAlert, false);

  // Only low-tower triggers warning state (not critical)
  const lowTowerOnly = summarizeEmpireRooms([
    ...healthyRooms,
    makeRoom('W9N9', 'shard3', {storedEnergy: 100_000, creeps: 8, towerCount: 2, towerMinEnergy: 180}),
  ]);
  assert.equal(lowTowerOnly.lowTowerRoomCount, 1);
  assert.equal(lowTowerOnly.alertRoomCount, 1);
  assert.equal(lowTowerOnly.hasCriticalAlert, false);
  assert.equal(lowTowerOnly.hasWarningAlert, true);

  // Room with multiple simultaneous alerts counts once in alertRoomCount while incrementing each alert type
  const mixed = summarizeEmpireRooms([
    makeRoom('E1N1', 'shard2', {storedEnergy: 200_000, creeps: 10, towerCount: 4, towerMinEnergy: 800}),
    makeRoom('W12S23', 'shardX', {
      storedEnergy: 400_000,
      creeps: 14,
      hostileCreeps: 3,
      towerCount: 3,
      towerMinEnergy: 120,
      incomingNukes: {count: 1, minLandingTicks: 12_000},
    }),
  ]);
  assert.equal(mixed.hostileRoomCount, 1);
  assert.equal(mixed.nukeRoomCount, 1);
  assert.equal(mixed.lowTowerRoomCount, 1);
  assert.equal(mixed.alertRoomCount, 1);
  assert.equal(mixed.hasCriticalAlert, true);
  assert.equal(mixed.hasWarningAlert, false);
});

test('isRoomLowTower distinguishes zero-tower rooms from depleted towers', () => {
  assert.equal(isRoomLowTower({towerCount: 0, towerMinEnergy: null}), false);
  assert.equal(isRoomLowTower({towerCount: 0, towerMinEnergy: 0}), false);
  assert.equal(isRoomLowTower({towerCount: 2, towerMinEnergy: 299}), true);
  assert.equal(isRoomLowTower({towerCount: 2, towerMinEnergy: 300}), false);
  assert.equal(isRoomLowTower({towerCount: 2, towerMinEnergy: null}), false);
});

test('sortRoomsByAlertPriority places nukes, hostiles, and low towers first without mutating input', () => {
  const normalA = makeRoom('E1N1', 'shard2', {towerCount: 2, towerMinEnergy: 800});
  const lowTower = makeRoom('W9N9', 'shard3', {towerCount: 2, towerMinEnergy: 150});
  const hostile = makeRoom('W12S23', 'shardX', {hostileCreeps: 2, towerCount: 2, towerMinEnergy: 900});
  const nuke = makeRoom('W8S4', 'shard2', {incomingNukes: {count: 1, minLandingTicks: 5000}});
  const normalB = makeRoom('E2N2', 'shard2', {towerCount: 2, towerMinEnergy: 700});

  const input = [normalA, lowTower, normalB, hostile, nuke];
  const sorted = sortRoomsByAlertPriority(input);

  assert.deepEqual(
    sorted.map(r => r.name),
    ['W8S4', 'W12S23', 'W9N9', 'E1N1', 'E2N2'],
  );
  // Original array remains unchanged
  assert.deepEqual(
    input.map(r => r.name),
    ['E1N1', 'W9N9', 'E2N2', 'W12S23', 'W8S4'],
  );
});

test('formatCompactTick formats million, thousand, small, and invalid ticks cleanly', () => {
  assert.equal(formatCompactTick(78_722_040), '#78.7M');
  assert.equal(formatCompactTick(9_182_140), '#9.2M');
  assert.equal(formatCompactTick(45_600), '#45.6k');
  assert.equal(formatCompactTick(1_234), '#1,234');
  assert.equal(formatCompactTick(0), '#0');
  assert.equal(formatCompactTick(null), '—');
  assert.equal(formatCompactTick(-1), '—');
});

test('shard palette produces stable, distinct, theme-aware colors across active shards', () => {
  const primarySet = ['shard2', 'shardX', 'shard3'];
  const darkPrimary = buildShardColorMap(primarySet, 'dark');
  const lightPrimary = buildShardColorMap(primarySet, 'light');

  // Distinct across active shards in both themes
  assert.equal(new Set(Object.values(darkPrimary)).size, primarySet.length);
  assert.equal(new Set(Object.values(lightPrimary)).size, primarySet.length);
  // Dark and light appearances adapt their hex colors
  for (const sh of primarySet) {
    assert.notEqual(darkPrimary[sh], lightPrimary[sh]);
    assert.equal(getShardColor(sh, 'dark', darkPrimary), darkPrimary[sh]);
    assert.ok(getShardSoftColor(sh, 'dark', primarySet).startsWith('rgba('));
  }

  // Case-insensitive stability
  assert.equal(getShardColor('shardX', 'dark'), getShardColor('shardx', 'dark'));

  // Classic 5-shard combination stays collision-free
  const fiveShards = ['shard0', 'shard1', 'shard2', 'shard3', 'shardX'];
  const fiveMap = buildShardColorMap(fiveShards, 'dark');
  assert.equal(new Set(Object.values(fiveMap)).size, 5);

  // Custom private/seasonal shard gets an unused slot when possible
  const withCustom = buildShardColorMap(['shard2', 'shardX', 'shard3', 'season'], 'dark');
  assert.equal(new Set(Object.values(withCustom)).size, 4);

  // Standard shard ordering places numbered shards in ascending numeric order
  assert.deepEqual(['shard10', 'shard2', 'shardX', 'shard0'].sort(compareShardName), [
    'shard0',
    'shard2',
    'shard10',
    'shardX',
  ]);
});
