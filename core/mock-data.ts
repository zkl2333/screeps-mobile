import {buildEmpireAlerts} from './alerts.ts';
import type {ConsoleLogEntry, ShardLiveState} from './console-buffer.ts';
import type {OverviewSnapshot} from './overview.ts';
import {
  normalizeOverviewSeries,
  type NormalizedStatSeries,
  type OfficialStatKey,
  type OverviewInterval,
} from './stats-chart.ts';

export function createDemoOverviewSnapshot(nowIso = new Date().toISOString()): OverviewSnapshot {
  const shardTimes = {
    shard0: 68_421_904,
    shard1: 54_118_320,
    shard2: 49_803_110,
  };

  const rooms: OverviewSnapshot['rooms'] = [
      {
        name: 'W14N23',
        shard: 'shard0',
        owned: true,
        rcl: 8,
        progress: 0,
        progressTotal: 0,
        progressPercent: 100,
        ticksToDowngrade: 198_400,
        safeMode: 0,
        safeModeAvailable: 4,
        energyAvailable: 12_900,
        energyCapacity: 12_900,
        storedEnergy: 742_000,
        storageEnergy: 580_000,
        terminalEnergy: 162_000,
        creeps: 18,
        hostileCreeps: 0,
        sources: 2,
        constructionSites: 0,
        towerCount: 6,
        towerMinEnergy: 950,
        towerTotalEnergy: 5_900,
        rampartCount: 38,
        minRampartHits: 12_400_000,
        constructedWallCount: 16,
        minWallHits: 15_000_000,
        mineral: {type: 'X', amount: 48_200},
        spawns: [
          {name: 'Spawn1', spawning: 'upgrader_01', remainingTicks: 14},
          {name: 'Spawn2', spawning: null, remainingTicks: 0},
          {name: 'Spawn3', spawning: 'hauler_04', remainingTicks: 7},
        ],
        structures: {
          spawn: 3,
          extension: 60,
          tower: 6,
          storage: 1,
          terminal: 1,
          link: 5,
          lab: 10,
          factory: 1,
          powerSpawn: 1,
          nuker: 1,
        },
        resources: {
          energy: 742_000,
          X: 34_500,
          G: 12_800,
          XUH2O: 6_400,
        },
        officialStats: {
          energyHarvested: 580_000,
          energyControl: 120_000,
          energyConstruction: 42_000,
          energyCreeps: 145_000,
          creepsProduced: 86,
          powerProcessed: 2_400,
        },
        incomingNukes: {count: 0, minLandingTicks: null},
      },
      {
        name: 'W15N22',
        shard: 'shard0',
        owned: true,
        rcl: 7,
        progress: 7_240_000,
        progressTotal: 10_935_000,
        progressPercent: 66.21,
        ticksToDowngrade: 146_800,
        safeMode: 0,
        safeModeAvailable: 2,
        energyAvailable: 5_100,
        energyCapacity: 5_600,
        storedEnergy: 384_500,
        storageEnergy: 295_000,
        terminalEnergy: 89_500,
        creeps: 14,
        hostileCreeps: 0,
        sources: 2,
        constructionSites: 3,
        towerCount: 3,
        towerMinEnergy: 840,
        towerTotalEnergy: 2_760,
        rampartCount: 24,
        minRampartHits: 4_850_000,
        constructedWallCount: 12,
        minWallHits: 5_200_000,
        mineral: {type: 'L', amount: 81_400},
        spawns: [
          {name: 'Spawn4', spawning: 'worker_02', remainingTicks: 22},
          {name: 'Spawn5', spawning: null, remainingTicks: 0},
        ],
        structures: {
          spawn: 2,
          extension: 50,
          tower: 3,
          storage: 1,
          terminal: 1,
          link: 4,
          lab: 6,
        },
        resources: {
          energy: 384_500,
          L: 42_100,
          OH: 8_200,
        },
        officialStats: {
          energyHarvested: 492_000,
          energyControl: 290_000,
          energyConstruction: 68_000,
          energyCreeps: 98_000,
          creepsProduced: 71,
        },
        incomingNukes: {count: 0, minLandingTicks: null},
      },
      {
        name: 'E23S11',
        shard: 'shard1',
        owned: true,
        rcl: 6,
        progress: 2_185_000,
        progressTotal: 3_645_000,
        progressPercent: 59.95,
        ticksToDowngrade: 98_100,
        safeMode: 0,
        safeModeAvailable: 1,
        energyAvailable: 2_250,
        energyCapacity: 2_300,
        storedEnergy: 196_000,
        storageEnergy: 152_000,
        terminalEnergy: 44_000,
        creeps: 12,
        hostileCreeps: 1,
        sources: 2,
        constructionSites: 2,
        towerCount: 2,
        towerMinEnergy: 760,
        towerTotalEnergy: 1_620,
        rampartCount: 18,
        minRampartHits: 1_920_000,
        constructedWallCount: 8,
        minWallHits: 2_400_000,
        mineral: {type: 'U', amount: 64_000},
        spawns: [{name: 'Spawn_E23S11', spawning: 'defender_01', remainingTicks: 5}],
        structures: {
          spawn: 1,
          extension: 40,
          tower: 2,
          storage: 1,
          terminal: 1,
          link: 3,
          lab: 3,
        },
        resources: {
          energy: 196_000,
          U: 19_400,
        },
        officialStats: {
          energyHarvested: 410_000,
          energyControl: 185_000,
          energyConstruction: 74_000,
          energyCreeps: 84_000,
          creepsProduced: 68,
        },
        incomingNukes: {count: 0, minLandingTicks: null},
      },
      {
        name: 'E24S12',
        shard: 'shard1',
        owned: true,
        rcl: 4,
        progress: 274_500,
        progressTotal: 405_000,
        progressPercent: 67.78,
        ticksToDowngrade: 38_900,
        safeMode: 0,
        safeModeAvailable: 1,
        energyAvailable: 1_150,
        energyCapacity: 1_300,
        storedEnergy: 48_200,
        storageEnergy: 42_000,
        terminalEnergy: 0,
        creeps: 9,
        hostileCreeps: 0,
        sources: 1,
        constructionSites: 6,
        towerCount: 1,
        towerMinEnergy: 620,
        towerTotalEnergy: 620,
        rampartCount: 10,
        minRampartHits: 420_000,
        constructedWallCount: 4,
        minWallHits: 500_000,
        mineral: {type: 'H', amount: 91_200},
        spawns: [{name: 'Spawn_E24S12', spawning: null, remainingTicks: 0}],
        structures: {
          spawn: 1,
          extension: 20,
          tower: 1,
          storage: 1,
          container: 3,
        },
        resources: {
          energy: 48_200,
        },
        officialStats: {
          energyHarvested: 218_000,
          energyControl: 86_000,
          energyConstruction: 52_000,
          energyCreeps: 44_000,
          creepsProduced: 49,
        },
        incomingNukes: {count: 0, minLandingTicks: null},
      },
      {
        name: 'W8S4',
        shard: 'shard2',
        owned: true,
        rcl: 5,
        progress: 760_000,
        progressTotal: 1_215_000,
        progressPercent: 62.55,
        ticksToDowngrade: 72_400,
        safeMode: 0,
        safeModeAvailable: 2,
        energyAvailable: 1_800,
        energyCapacity: 1_800,
        storedEnergy: 124_000,
        storageEnergy: 124_000,
        terminalEnergy: 0,
        creeps: 10,
        hostileCreeps: 0,
        sources: 2,
        constructionSites: 1,
        towerCount: 2,
        towerMinEnergy: 910,
        towerTotalEnergy: 1_850,
        rampartCount: 14,
        minRampartHits: 1_150_000,
        constructedWallCount: 6,
        minWallHits: 1_200_000,
        mineral: {type: 'K', amount: 52_900},
        spawns: [{name: 'Spawn_W8S4', spawning: 'miner_02', remainingTicks: 11}],
        structures: {
          spawn: 1,
          extension: 30,
          tower: 2,
          storage: 1,
          link: 2,
        },
        resources: {
          energy: 124_000,
        },
        officialStats: {
          energyHarvested: 140_000,
          energyControl: 39_000,
          energyConstruction: 29_000,
          energyCreeps: 36_000,
          creepsProduced: 38,
        },
        incomingNukes: {count: 1, minLandingTicks: 24_600},
      },
  ];

  const alerts = buildEmpireAlerts({
    rooms,
    shardTimes,
    nukes: {
      shard2: [
        {
          _id: 'demo_nuke_01',
          room: 'W8S4',
          x: 24,
          y: 26,
          landTime: shardTimes.shard2 + 24_600,
          launchRoomName: 'W12S9',
        },
      ],
    },
    pvp: {
      shard1: {
        rooms: [{_id: 'E23S11', lastPvpTime: shardTimes.shard1 - 12}],
      },
    },
  });

  return {
    account: {
      id: 'demo_user_001',
      username: 'Commander_CN',
      gcl: 148_250_000,
      power: 162_400,
      money: 4_852_100,
      cpu: 180,
      badge: {
        type: 3,
        color1: '#1C2541',
        color2: '#3A86FF',
        color3: '#4CC9F0',
        param: 4,
        flip: false,
      },
      cpuShard: {
        shard0: 90,
        shard1: 60,
        shard2: 30,
      },
    },
    shards: ['shard0', 'shard1', 'shard2', 'shard3'],
    shardInfos: [
      {name: 'shard0', tick: 68_421_904, users: 612},
      {name: 'shard1', tick: 54_118_320, users: 428},
      {name: 'shard2', tick: 49_803_110, users: 389},
      {name: 'shard3', tick: 44_219_008, users: 305},
    ],
    gameTime: 68_421_904,
    shardTimes,
    defaultShard: 'shard0',
    userOverviewTotals: {
      energyHarvested: 1_840_000,
      energyControl: 720_000,
      energyConstruction: 265_000,
      energyCreeps: 407_000,
      creepsProduced: 312,
      creepsLost: 19,
      powerProcessed: 2_400,
    },
    collectedAt: nowIso,
    rooms,
    alerts,
  };
}

export function createDemoShardLiveStates(nowIso = new Date().toISOString()): ShardLiveState[] {
  return [
    {
      shard: 'shard0',
      cpu: 58.4,
      cpuLimit: 90,
      bucket: 9_842,
      memory: 428_120,
      memoryLimit: 2_097_152,
      gameTick: 68_421_904,
      lastWsAt: nowIso,
      updatedAt: nowIso,
    },
    {
      shard: 'shard1',
      cpu: 36.2,
      cpuLimit: 60,
      bucket: 9_610,
      memory: 295_400,
      memoryLimit: 2_097_152,
      gameTick: 54_118_320,
      lastWsAt: nowIso,
      updatedAt: nowIso,
    },
    {
      shard: 'shard2',
      cpu: 14.8,
      cpuLimit: 30,
      bucket: 10_000,
      memory: 112_880,
      memoryLimit: 2_097_152,
      gameTick: 49_803_110,
      lastWsAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}

export function createDemoInitialLogs(nowMs = Date.now()): Array<Omit<ConsoleLogEntry, 'id'>> {
  const ts = (offsetSec: number) => new Date(nowMs - offsetSec * 1000).toISOString();
  return [
    {
      shard: 'shard0',
      gameTick: 68_421_900,
      isError: false,
      channel: 'console',
      message: '<font color="#38bdf8">[主循环]</font> W14N23 RCL8 能量盈余 +14.2k/100t · Bucket 9,842',
      createdAt: ts(22),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_901,
      isError: false,
      channel: 'console',
      message: '<font color="#34d399">[经济]</font> W15N22 仓库能量 295k · 终端准备接收 20k L 矿物',
      createdAt: ts(18),
    },
    {
      shard: 'shard1',
      gameTick: 54_118_318,
      isError: false,
      channel: 'console',
      message: '<font color="#fbbf24">[防御]</font> E23S11 检测到 1 名 Invader，2 座塔已自动拦截',
      createdAt: ts(14),
    },
    {
      shard: 'shard1',
      gameTick: 54_118_319,
      isError: true,
      channel: 'error',
      message: 'TypeError: Cannot read properties of undefined (reading \'pos\')\n    at role.scout.run (main:412:18)',
      createdAt: ts(10),
    },
    {
      shard: 'shard2',
      gameTick: 49_803_109,
      isError: false,
      channel: 'console',
      message: '<font color="#a78bfa">[孵化]</font> W8S4 Spawn_W8S4 开始孵化 miner_02 (剩余 11 tick)',
      createdAt: ts(6),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_904,
      isError: false,
      channel: 'result',
      message: 'shard0 CPU: 58.4 / 90 | Bucket: 9842 | Rooms: W14N23, W15N22',
      createdAt: ts(2),
    },
  ];
}

export function evaluateDemoCommand(expression: string, shard: string, tick: number): {
  result?: string;
  error?: string;
} {
  const expr = expression.trim();
  if (!expr) return {result: 'undefined'};
  if (expr === 'Game.time') return {result: String(tick)};
  if (expr === 'Game.cpu.bucket') return {result: shard === 'shard2' ? '10000' : shard === 'shard1' ? '9610' : '9842'};
  if (expr === 'Object.keys(Game.rooms)') {
    if (shard === 'shard1') return {result: '["E23S11","E24S12"]'};
    if (shard === 'shard2') return {result: '["W8S4"]'};
    return {result: '["W14N23","W15N22"]'};
  }
  if (expr.includes('throw')) {
    return {error: 'Error: 演示模式模拟异常 — 请检查指令表达式'};
  }
  return {result: `[演示模式 @ ${shard}] 已执行: ${expr}`};
}

const DEMO_STAT_BASE: Record<OfficialStatKey, {base: number; amp: number; phase: number}> = {
  energyHarvested: {base: 148_000, amp: 24_000, phase: 0.4},
  energyControl: {base: 62_000, amp: 14_000, phase: 1.1},
  energyConstruction: {base: 22_000, amp: 15_000, phase: 2.2},
  energyCreeps: {base: 34_000, amp: 7_500, phase: 0.9},
  creepsProduced: {base: 26, amp: 9, phase: 1.7},
  creepsLost: {base: 2, amp: 3, phase: 2.8},
  powerProcessed: {base: 220, amp: 110, phase: 0.2},
};

export function createDemoOverviewStatsSeries(
  statName: OfficialStatKey,
  interval: OverviewInterval,
  nowMs = Date.now(),
): NormalizedStatSeries {
  const cfg = DEMO_STAT_BASE[statName];
  const pointCount = interval === 8 ? 12 : interval === 180 ? 24 : 28;
  const stepMs = interval === 8 ? 5 * 60_000 : interval === 180 ? 60 * 60_000 : 6 * 60 * 60_000;
  const intervalScale = interval === 8 ? 1 : interval === 180 ? 12 : 72;

  const series = Array.from({length: pointCount}, (_, idx) => {
    const wave =
      Math.sin(idx * 0.55 + cfg.phase) * 0.65 + Math.cos(idx * 0.27 + cfg.phase * 1.4) * 0.35;
    const rawVal = Math.max(0, Math.round((cfg.base + wave * cfg.amp) * intervalScale));
    return {
      endTime: nowMs - (pointCount - 1 - idx) * stepMs,
      value: rawVal,
    };
  });

  return normalizeOverviewSeries(
    {
      stats: {[statName]: series},
      totals: {[statName]: series.reduce((acc, item) => acc + item.value, 0)},
    },
    statName,
    interval,
  );
}
