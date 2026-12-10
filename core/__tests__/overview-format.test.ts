import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STRUCTURE_LABELS,
  computeGclProgress,
  computeGplProgress,
  formatHits,
  formatStructureLabel,
} from '../format.ts';
import {
  createDemoInitialLogs,
  createDemoOverviewSnapshot,
  createDemoShardLiveStates,
  evaluateDemoCommand,
} from '../mock-data.ts';
import {collectOfficialOverview, summarizeRoom} from '../overview.ts';

test('Official Chinese terminology and progress helpers work accurately', () => {
  assert.equal(STRUCTURE_LABELS.rampart, '城墙');
  assert.equal(STRUCTURE_LABELS.constructedWall, '建筑墙壁');
  assert.equal(STRUCTURE_LABELS.spawn, '母巢');
  assert.equal(STRUCTURE_LABELS.extension, '扩展');
  assert.equal(STRUCTURE_LABELS.storage, '仓库');
  assert.equal(STRUCTURE_LABELS.terminal, '终端');
  assert.equal(STRUCTURE_LABELS.tower, '塔');
  assert.equal(formatStructureLabel('link'), 'Link');
  assert.equal(formatHits(1_500), '1,500');
  assert.equal(formatHits(5_000), '5,000');
  assert.equal(formatHits(99_999), '99,999');
  assert.equal(formatHits(450_000), '450k');
  assert.equal(formatHits(125_500), '125.5k');
  assert.equal(formatHits(3_500_000), '3.5M');
  assert.equal(formatHits(12_400_000), '12.4M');
  assert.equal(formatHits(300_000_000), '300M');

  const gcl = computeGclProgress(1_000_000);
  assert.equal(gcl.level, 2);
  const gpl = computeGplProgress(4_000);
  assert.equal(gpl.level, 2);
});

test('summarizeRoom computes controller, storage, tower, and rampart metrics', () => {
  const summary = summarizeRoom(
    'W1N1',
    'shard0',
    [
      {type: 'controller', user: 'u1', level: 5, progress: 600_000, progressTotal: 1_215_000, downgradeTime: 50_000},
      {type: 'spawn', user: 'u1', name: 'Spawn1', store: {energy: 300}, storeCapacityResource: {energy: 300}},
      {type: 'extension', user: 'u1', store: {energy: 50}, storeCapacityResource: {energy: 50}},
      {type: 'storage', user: 'u1', store: {energy: 250_000, X: 5_000}},
      {type: 'tower', user: 'u1', store: {energy: 900}},
      {type: 'rampart', user: 'u1', hits: 1_200_000},
      {type: 'constructedWall', hits: 3_000_000},
      {type: 'creep', user: 'u1'},
      {type: 'creep', user: 'enemy'},
    ],
    'u1',
    10_000,
    {energyHarvested: 120_000},
  );

  assert.equal(summary.rcl, 5);
  assert.equal(summary.energyAvailable, 350);
  assert.equal(summary.energyCapacity, 350);
  assert.equal(summary.storageEnergy, 250_000);
  assert.equal(summary.towerCount, 1);
  assert.equal(summary.minRampartHits, 1_200_000);
  assert.equal(summary.minWallHits, 3_000_000);
  assert.equal(summary.creeps, 1);
  assert.equal(summary.hostileCreeps, 1);
});

test('collectOfficialOverview aggregates multi-shard rooms cleanly', async () => {
  const fakeApi = {
    getMe: async () => ({_id: 'u1', username: 'TestCmd', gcl: 10_000_000, power: 1000, money: 5000, cpu: 100}),
    getShardsInfo: async () => ({shards: [{name: 'shard0', tick: 1000}, {name: 'shard1', tick: 2000}]}),
    getUserRooms: async () => ({shards: {shard0: ['W1N1'], shard1: ['E2S2']}}),
    getUserOverview: async () => ({totals: {energyHarvested: 88_000}}),
    getGameTime: async (shard?: string) => ({time: shard === 'shard1' ? 2000 : 1000}),
    getRoomObjects: async (room: string) => ({
      objects: [{type: 'controller', user: 'u1', level: room === 'W1N1' ? 8 : 4, progress: 100}],
    }),
    getRoomOverview: async () => ({totals: {energyHarvested: 44_000}}),
  };

  const overview = await collectOfficialOverview(fakeApi, 'shard0');
  assert.equal(overview.account.username, 'TestCmd');
  assert.equal(overview.rooms.length, 2);
  assert.equal(overview.rooms[0].rcl, 8);
  assert.equal(overview.rooms[1].shard, 'shard1');
  assert.equal(overview.userOverviewTotals.energyHarvested, 88_000);
});

test('collectOfficialOverview never mistakes shards/info.tick (ms duration) for gameTime', async () => {
  const requestedTimeShards: string[] = [];
  const fakeApi = {
    getMe: async () => ({
      _id: 'u1',
      username: 'ProdUser',
      gcl: 10_000_000,
      power: 0,
      money: 1000,
      cpu: 130,
      cpuShard: {shard2: 51, shard3: 20},
    }),
    getShardsInfo: async () => ({
      shards: [
        {name: 'shard0', tick: 2100.5, users: 400, rooms: 12000},
        {name: 'shard2', tick: 4329.19, users: 313, rooms: 10512},
        {name: 'shard3', tick: 1850.4, users: 290, rooms: 9800},
      ],
    }),
    getUserRooms: async () => ({shards: {shard2: ['E45N33']}}),
    getUserOverview: async () => ({totals: {}}),
    getGameTime: async (shard?: string) => {
      if (shard) requestedTimeShards.push(shard);
      const times: Record<string, number> = {
        shard0: 90_123_456,
        shard2: 78_668_403,
        shard3: 84_763_710,
      };
      return {time: times[shard || 'shard0'] ?? 0};
    },
    getRoomObjects: async () => ({
      objects: [
        {
          type: 'controller',
          user: 'u1',
          level: 8,
          downgradeTime: 78_668_403 + 195_000,
        },
        {
          type: 'spawn',
          user: 'u1',
          name: 'Spawn1',
          spawning: {name: 'upgrader', spawnTime: 78_668_403 + 12},
        },
      ],
    }),
    getRoomOverview: async () => ({totals: {}}),
  };

  const overview = await collectOfficialOverview(fakeApi, 'shard3');
  assert.deepEqual(requestedTimeShards.sort(), ['shard0', 'shard2', 'shard3']);
  assert.equal(overview.shardTimes.shard0, 90_123_456);
  assert.equal(overview.shardTimes.shard2, 78_668_403);
  assert.equal(overview.shardTimes.shard3, 84_763_710);
  assert.equal(overview.gameTime, 84_763_710);

  const shard2Info = overview.shardInfos.find(s => s.name === 'shard2');
  assert.equal(shard2Info?.tickDurationMs, 4329.19);
  assert.equal(shard2Info?.users, 313);

  assert.equal(overview.rooms[0].ticksToDowngrade, 195_000);
  assert.equal(overview.rooms[0].spawns[0].remainingTicks, 12);
});

test('demo mock data provides coherent multi-shard snapshot, logs, and command eval', () => {
  const snap = createDemoOverviewSnapshot();
  assert.ok(snap.rooms.length >= 4);
  assert.ok(createDemoShardLiveStates().length >= 3);
  assert.ok(createDemoInitialLogs().length >= 5);
  assert.equal(evaluateDemoCommand('Game.time', 'shard0', 12345).result, '12345');
});
