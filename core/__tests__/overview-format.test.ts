import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STRUCTURE_LABELS,
  computeGclProgress,
  computeGplProgress,
  formatHits,
  formatNumber,
  formatStructureLabel,
} from '../format.ts';
import {ConsoleStreamBuffer} from '../console-buffer.ts';
import {getActiveLocale, setActiveLocale} from '../i18n/index.ts';
import {
  createDemoAccountTelemetry,
  createDemoInitialLogs,
  createDemoOverviewSnapshot,
  createDemoShardTimes,
  evaluateDemoCommand,
} from '../mock-data.ts';
import {collectOfficialOverview, summarizeRoom} from '../overview.ts';

test('Official Chinese terminology and progress helpers work accurately', () => {
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    assert.equal(STRUCTURE_LABELS.rampart, '城墙');
    assert.equal(STRUCTURE_LABELS.constructedWall, '建筑墙壁');
    assert.equal(STRUCTURE_LABELS.spawn, '母巢');
    assert.equal(STRUCTURE_LABELS.extension, '扩展');
    assert.equal(STRUCTURE_LABELS.storage, '仓库');
    assert.equal(STRUCTURE_LABELS.terminal, '终端');
    assert.equal(STRUCTURE_LABELS.tower, '塔');
    assert.equal(formatStructureLabel('link'), 'Link');

    setActiveLocale('en');
    assert.equal(STRUCTURE_LABELS.rampart, 'Rampart');
    assert.equal(STRUCTURE_LABELS.constructedWall, 'Constructed Wall');
    assert.equal(STRUCTURE_LABELS.spawn, 'Spawn');
    assert.equal(STRUCTURE_LABELS.storage, 'Storage');
    assert.equal(formatStructureLabel('powerSpawn'), 'Power Spawn');
  } finally {
    setActiveLocale(prevLocale);
  }
  assert.equal(formatHits(1_500, 'en', 'en'), '1,500');
  assert.equal(formatHits(5_000, 'en', 'en'), '5,000');
  assert.equal(formatHits(99_999, 'en', 'en'), '99,999');
  assert.equal(formatHits(450_000, 'en', 'en'), '450k');
  assert.equal(formatHits(125_500, 'en', 'en'), '125.5k');
  assert.equal(formatHits(3_500_000, 'en', 'en'), '3.5M');
  assert.equal(formatHits(12_400_000, 'en', 'en'), '12.4M');
  assert.equal(formatHits(300_000_000, 'en', 'en'), '300M');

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
  const shardTimes = createDemoShardTimes();
  const telemetry = createDemoAccountTelemetry('2026-04-01T00:00:00.000Z');
  assert.ok(snap.rooms.length >= 4);
  assert.deepEqual(Object.keys(shardTimes), ['shard0', 'shard1', 'shard2']);
  assert.equal(telemetry.shard, null);
  assert.equal(telemetry.cpuLimit, null);
  assert.equal(telemetry.bucket, null);
  assert.equal(telemetry.cpu, 109.4);
  assert.equal(telemetry.memory, 836_400);
  assert.equal(telemetry.memoryLimit, 2_097_152);
  assert.ok(createDemoInitialLogs().length >= 5);
  assert.equal(evaluateDemoCommand('Game.time', 'shard0', 12345).result, '12345');
});

test('demo telemetry lands in ConsoleStreamBuffer accountTelemetry while keeping per-shard support', () => {
  const nowIso = '2026-04-01T00:00:00.000Z';
  const demoBuffer = new ConsoleStreamBuffer({defaultShard: 'shard0', maxLogs: 50});
  demoBuffer.recordShardTimes(createDemoShardTimes(), nowIso);
  demoBuffer.ingestCpuFrame(createDemoAccountTelemetry(nowIso));

  const demoSnap = demoBuffer.getLiveStatus();
  assert.equal(demoSnap.accountTelemetry.cpu, 109.4);
  assert.equal(demoSnap.accountTelemetry.cpuLimit, null);
  assert.equal(demoSnap.accountTelemetry.bucket, null);
  assert.equal(demoSnap.accountTelemetry.memory, 836_400);
  assert.equal(demoSnap.accountTelemetry.memoryLimit, 2_097_152);
  assert.equal(demoSnap.shards.length, 3);
  for (const shard of demoSnap.shards) {
    assert.equal(shard.cpu, null);
    assert.equal(shard.cpuLimit, null);
    assert.equal(shard.bucket, null);
    assert.equal(shard.memory, null);
    assert.equal(typeof shard.gameTick, 'number');
  }

  const privateBuffer = new ConsoleStreamBuffer({defaultShard: 'shard0', maxLogs: 50});
  privateBuffer.ingestCpuFrame({
    shard: 'shard0',
    cpu: 42.5,
    cpuLimit: 100,
    bucket: 9500,
    memory: 512_000,
    memoryLimit: 2_097_152,
    gameTick: 1001,
    receivedAt: nowIso,
  });
  const privateSnap = privateBuffer.getLiveStatus();
  assert.equal(privateSnap.shards.length, 1);
  assert.equal(privateSnap.shards[0].shard, 'shard0');
  assert.equal(privateSnap.shards[0].cpu, 42.5);
  assert.equal(privateSnap.shards[0].cpuLimit, 100);
  assert.equal(privateSnap.shards[0].bucket, 9500);
  assert.equal(privateSnap.shards[0].gameTick, 1001);
});

test('formatNumber formats compact Chinese units deterministically without Intl compact notation', () => {
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    // Billion-scale Credits (reproduces 13-digit wrapping on Hermes)
    assert.equal(formatNumber(4_584_743_630.3), '45.8亿');
    assert.equal(formatNumber(4_584_743_630.3, 'compact'), '45.8亿');
    assert.equal(formatNumber(4_584_743_630.3, 'full'), '4,584,743,630.3');
    assert.equal(formatNumber(100_000_000), '1亿');
    assert.equal(formatNumber(125_000_000), '1.3亿');

    // Wan/Yi rounding boundaries (never outputs 10000万 or 10,000 in compact mode)
    assert.equal(formatNumber(9_999), '9,999');
    assert.equal(formatNumber(9_999.94), '9,999.9');
    assert.equal(formatNumber(9_999.95), '1万');
    assert.equal(formatNumber(10_000), '1万');
    assert.equal(formatNumber(12_500), '1.3万');
    assert.equal(formatNumber(250_000), '25万');
    assert.equal(formatNumber(99_995_000), '9999.5万');
    assert.equal(formatNumber(99_999_499), '9999.9万');
    assert.equal(formatNumber(99_999_500), '1亿');

    // Sub-10,000 integers and decimals
    assert.equal(formatNumber(0), '0');
    assert.equal(formatNumber(-0), '0');
    assert.equal(formatNumber(350), '350');
    assert.equal(formatNumber(9_850), '9,850');
    assert.equal(formatNumber(1_234.56), '1,234.6');
    assert.equal(formatNumber(1_234.04), '1,234');
    assert.equal(formatNumber(12.5), '12.5');
    assert.equal(formatNumber(0.04), '0');

    // Negative values
    assert.equal(formatNumber(-0.04), '0');
    assert.equal(formatNumber(-1_234.56), '-1,234.6');
    assert.equal(formatNumber(-9_999.95), '-1万');
    assert.equal(formatNumber(-250_000), '-25万');
    assert.equal(formatNumber(-99_999_500), '-1亿');
    assert.equal(formatNumber(-4_584_743_630.3), '-45.8亿');
    assert.equal(formatNumber(-4_584_743_630.3, 'full'), '-4,584,743,630.3');

    // Invalid / non-finite / string inputs
    assert.equal(formatNumber(NaN), '0');
    assert.equal(formatNumber(Infinity), '0');
    assert.equal(formatNumber(-Infinity), '0');
    assert.equal(formatNumber(undefined), '0');
    assert.equal(formatNumber(null), '0');
    assert.equal(formatNumber('not-a-number'), '0');
    assert.equal(formatNumber('4584743630.3'), '45.8亿');
    assert.equal(formatNumber(NaN, 'full'), '0');

    // English compact units
    setActiveLocale('en');
    assert.equal(formatNumber(12_500), '12.5k');
    assert.equal(formatNumber(2_500_000), '2.5M');
    assert.equal(formatNumber(4_584_743_630.3), '4.6B');
  } finally {
    setActiveLocale(prevLocale);
  }
});
