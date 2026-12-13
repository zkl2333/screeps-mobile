import assert from 'node:assert/strict';
import test from 'node:test';

import {createPlaceholderRoomSummary, type RoomSummary} from '../overview.ts';
import {
  formatCompactTick,
  hasRoomIncomingNuke,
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

test('summarizeEmpireRooms aggregates stored energy, creeps, shards, and objective nuke alerts only', () => {
  const empty = summarizeEmpireRooms([]);
  assert.equal(empty.roomCount, 0);
  assert.equal(empty.shardCount, 0);
  assert.equal(empty.totalStoredEnergy, 0);
  assert.equal(empty.nukeRoomCount, 0);
  assert.equal(empty.hasNukeAlert, false);

  // Passing hostile scouts or low tower energy do not trigger empire alerts
  const nonNukeRooms = [
    makeRoom('E1N1', 'shard2', {
      storedEnergy: 500_000,
      creeps: 12,
      hostileCreeps: 2,
      towerCount: 6,
      towerMinEnergy: 950,
    }),
    makeRoom('W2S2', 'shardX', {
      storedEnergy: 320_000,
      creeps: 15,
      towerCount: 2,
      towerMinEnergy: 80,
    }),
  ];
  const nonNuke = summarizeEmpireRooms(nonNukeRooms);
  assert.equal(nonNuke.roomCount, 2);
  assert.equal(nonNuke.shardCount, 2);
  assert.equal(nonNuke.totalCreeps, 27);
  assert.equal(nonNuke.totalStoredEnergy, 820_000);
  assert.equal(nonNuke.nukeRoomCount, 0);
  assert.equal(nonNuke.hasNukeAlert, false);

  // Rooms with incoming nukes count once per affected room regardless of projectile count
  const withNukes = summarizeEmpireRooms([
    ...nonNukeRooms,
    makeRoom('W12S23', 'shardX', {
      storedEnergy: 400_000,
      creeps: 14,
      incomingNukes: {count: 2, minLandingTicks: 12_000},
    }),
  ]);
  assert.equal(withNukes.roomCount, 3);
  assert.equal(withNukes.totalCreeps, 41);
  assert.equal(withNukes.totalStoredEnergy, 1_220_000);
  assert.equal(withNukes.nukeRoomCount, 1);
  assert.equal(withNukes.hasNukeAlert, true);
});

test('hasRoomIncomingNuke checks incoming nuke count accurately', () => {
  assert.equal(hasRoomIncomingNuke({incomingNukes: {count: 0, minLandingTicks: null}}), false);
  assert.equal(hasRoomIncomingNuke({incomingNukes: {count: 1, minLandingTicks: 5000}}), true);
  assert.equal(hasRoomIncomingNuke({incomingNukes: {count: 3, minLandingTicks: 100}}), true);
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
