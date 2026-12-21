import {getDemoWorldRooms} from './world-map.ts';
import type {OfficialBadgeParams} from './badge.ts';
import type {ConsoleLogEntry} from './console-buffer.ts';
import {t} from './i18n/index.ts';
import {
  TERMINAL_DEFAULT_CAPACITY,
  buildMarketOrderBook,
  getMarketResourceInfo,
  isSeasonShard,
  normalizeMarketOrdersIndex,
  normalizeMarketStats,
  normalizeMoneyHistory,
  normalizeMyMarketOrders,
  type MarketOrderBookSummary,
  type MarketResourceIndexItem,
  type MoneyHistoryEntry,
  type MyMarketOrderGroup,
  type NormalizedMarketHistory,
} from './market.ts';
import {
  buildPlayerProfileSummary,
  normalizeLeaderboardEntries,
  normalizeLeaderboardSeasons,
  type LeaderboardEntry,
  type LeaderboardSeason,
  type LeaderboardTabMode,
  type PlayerProfileSummary,
} from './leaderboard.ts';
import {
  normalizeConversationMessages,
  normalizeMessageIndex,
  type ChatMessageItem,
  type MessageThreadSummary,
} from './messages.ts';
import type {OverviewSnapshot, RoomSummary, RoomTerminalSummary} from './overview.ts';
import type {
  ScreepsMarketOrderRaw,
  ScreepsMoneyHistoryItemRaw,
  ScreepsUserOverviewResponse,
} from './screeps-api.ts';
import {
  normalizeOverviewSeries,
  type NormalizedStatSeries,
  type OfficialStatKey,
  type OverviewInterval,
} from './stats-chart.ts';
import {generateMockTerrainEncoded, type MiniMapCoord, type RoomMiniMapOverlay} from './terrain.ts';

function buildDemoMiniMap(
  roomName: string,
  options: {
    sources: number;
    spawnsCount: number;
    creepsCount: number;
    hostileCount: number;
    structureCount: number;
  },
): RoomMiniMapOverlay {
  const terrain = generateMockTerrainEncoded(roomName);
  let seed = 2166136261;
  for (let i = 0; i < roomName.length; i++) {
    seed ^= roomName.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const isWalkable = (x: number, y: number) => {
    if (x < 2 || x > 47 || y < 2 || y > 47) return false;
    const ch = terrain[y * 50 + x];
    return ch === '0' || ch === '2';
  };

  const pickWalkable = (cx: number, cy: number, radius: number): MiniMapCoord => {
    for (let attempt = 0; attempt < 40; attempt++) {
      const dx = Math.round((nextRand() * 2 - 1) * radius);
      const dy = Math.round((nextRand() * 2 - 1) * radius);
      const x = Math.max(3, Math.min(46, cx + dx));
      const y = Math.max(3, Math.min(46, cy + dy));
      if (isWalkable(x, y)) return [x, y];
    }
    return [25, 25];
  };

  const hubX = 22 + Math.floor(nextRand() * 7);
  const hubY = 22 + Math.floor(nextRand() * 7);

  const spawns: MiniMapCoord[] = [];
  const structures: MiniMapCoord[] = [];
  const roads: MiniMapCoord[] = [];
  const ramparts: MiniMapCoord[] = [];
  const walls: MiniMapCoord[] = [];
  const sources: MiniMapCoord[] = [];
  const minerals: MiniMapCoord[] = [pickWalkable(hubX + (nextRand() > 0.5 ? 11 : -11), hubY + (nextRand() > 0.5 ? 10 : -10), 4)];
  const controllers: MiniMapCoord[] = [pickWalkable(hubX + (nextRand() > 0.5 ? -10 : 10), hubY + (nextRand() > 0.5 ? 9 : -9), 4)];
  const creeps: MiniMapCoord[] = [];
  const hostiles: MiniMapCoord[] = [];

  for (let i = 0; i < options.spawnsCount; i++) {
    const sp = pickWalkable(hubX + i * 2, hubY - (i % 2) * 2, 2);
    spawns.push(sp);
    structures.push(sp);
  }

  const structTarget = Math.min(28, Math.max(8, options.structureCount));
  for (let i = 0; i < structTarget; i++) {
    const angle = (i / structTarget) * Math.PI * 2;
    const dist = 2 + (i % 4);
    const sx = Math.round(hubX + Math.cos(angle) * dist);
    const sy = Math.round(hubY + Math.sin(angle) * dist);
    if (isWalkable(sx, sy)) {
      structures.push([sx, sy]);
      if (i % 3 === 0) ramparts.push([sx, sy]);
    }
  }

  for (let i = 0; i < options.sources; i++) {
    const anchorX = i === 0 ? hubX - 11 : hubX + 11;
    const anchorY = i === 0 ? hubY - 9 : hubY + 9;
    const src = pickWalkable(anchorX, anchorY, 4);
    sources.push(src);
    // Connect hub to source with a deterministic road line
    const steps = Math.max(Math.abs(src[0] - hubX), Math.abs(src[1] - hubY));
    for (let s = 1; s < steps; s++) {
      const rx = Math.round(hubX + ((src[0] - hubX) * s) / steps);
      const ry = Math.round(hubY + ((src[1] - hubY) * s) / steps);
      if (isWalkable(rx, ry)) roads.push([rx, ry]);
    }
  }

  // Connect hub to controller
  const ctrl = controllers[0];
  const ctrlSteps = Math.max(Math.abs(ctrl[0] - hubX), Math.abs(ctrl[1] - hubY));
  for (let s = 1; s < ctrlSteps; s++) {
    const rx = Math.round(hubX + ((ctrl[0] - hubX) * s) / ctrlSteps);
    const ry = Math.round(hubY + ((ctrl[1] - hubY) * s) / ctrlSteps);
    if (isWalkable(rx, ry)) roads.push([rx, ry]);
  }

  for (let i = 0; i < 4; i++) {
    const wx = Math.max(4, Math.min(45, hubX + (i - 1.5) * 3));
    const wy = hubY - 7;
    if (isWalkable(Math.round(wx), wy)) walls.push([Math.round(wx), wy]);
  }

  for (let i = 0; i < Math.min(10, options.creepsCount); i++) {
    creeps.push(pickWalkable(hubX, hubY, 8));
  }
  for (let i = 0; i < options.hostileCount; i++) {
    hostiles.push(pickWalkable(hubX + 12, hubY - 12, 4));
  }

  return {
    roads,
    walls,
    ramparts,
    structures,
    spawns,
    sources,
    minerals,
    controllers,
    creeps,
    hostiles,
  };
}

function demoTerminal(name: string, resources: Record<string, number>, energy: number): RoomTerminalSummary {
  const store = {...resources, energy};
  const usedCapacity = Object.values(store).reduce((sum, value) => sum + value, 0);
  return {
    id: `demo_terminal_${name}`, store, usedCapacity, storeCapacity: TERMINAL_DEFAULT_CAPACITY,
    freeCapacity: TERMINAL_DEFAULT_CAPACITY - usedCapacity, cooldownTime: null, cooldownTicks: 0,
  };
}

export function createDemoShardTimes(): Record<string, number> {
  return {
    shard0: 68_421_904,
    shard1: 54_118_320,
    shard2: 49_803_110,
  };
}

export function createDemoOverviewSnapshot(nowIso = new Date().toISOString()): OverviewSnapshot {
  const shardTimes = createDemoShardTimes();

  const rooms: OverviewSnapshot['rooms'] = ([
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
  ] as Omit<RoomSummary, 'terminal'>[]).map(room => ({
    terminal: room.structures.terminal ? demoTerminal(room.name, room.resources, room.terminalEnergy) : null,
    ...room,
    miniMap: buildDemoMiniMap(room.name, {
      sources: room.sources,
      spawnsCount: room.spawns.length,
      creepsCount: room.creeps,
      hostileCount: room.hostileCreeps,
      structureCount: Object.values(room.structures).reduce((a, b) => a + b, 0),
    }),
  }));

  return {
    account: {
      id: 'demo_user_001',
      resources: {pixel: 200, cpuUnlock: 4, accessKey: 2},
      username: 'DemoCommander',
      gcl: 148_250_000,
      power: 1_325_000,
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
      {name: 'shard0', tickDurationMs: 3240, tick: 3240, users: 612},
      {name: 'shard1', tickDurationMs: 2890, tick: 2890, users: 428},
      {name: 'shard2', tickDurationMs: 4120, tick: 4120, users: 389},
      {name: 'shard3', tickDurationMs: 1950, tick: 1950, users: 305},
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
  };
}

export interface DemoAccountTelemetryFrame {
  shard: null;
  cpu: number;
  cpuLimit: null;
  bucket: null;
  memory: number;
  memoryLimit: number;
  receivedAt: string;
}

/**
 * Generates account-level Demo CPU/Memory telemetry matching official multi-shard
 * `user:<id>/cpu` WebSocket payloads (no per-shard split or bucket).
 */
export function createDemoAccountTelemetry(
  nowIso = new Date().toISOString(),
): DemoAccountTelemetryFrame {
  return {
    shard: null,
    cpu: 109.4,
    cpuLimit: null,
    bucket: null,
    memory: 836_400,
    memoryLimit: 2_097_152,
    receivedAt: nowIso,
  };
}

export function createDemoInitialLogs(nowMs = Date.now()): Array<Omit<ConsoleLogEntry, 'id'>> {
  const ts = (offsetSec: number) => new Date(nowMs - offsetSec * 1000).toISOString();
  return [
    {
      shard: 'shard0',
      gameTick: 68_421_896,
      isError: false,
      channel: 'console',
      message: t('demo.console.log0'),
      createdAt: ts(58),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_896,
      isError: false,
      channel: 'console',
      message: t('demo.console.log1'),
      createdAt: ts(56),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_896,
      isError: false,
      channel: 'console',
      message: t('demo.console.log2'),
      createdAt: ts(55),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_898,
      isError: false,
      channel: 'console',
      message: t('demo.console.log3'),
      createdAt: ts(48),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_898,
      isError: false,
      channel: 'console',
      message: t('demo.console.log4'),
      createdAt: ts(47),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_899,
      isError: false,
      channel: 'console',
      message: t('demo.console.log5'),
      createdAt: ts(42),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_899,
      isError: false,
      channel: 'console',
      message: t('demo.console.log6'),
      createdAt: ts(41),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_900,
      isError: false,
      channel: 'console',
      message: t('demo.console.log7'),
      createdAt: ts(35),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_900,
      isError: false,
      channel: 'console',
      message: t('demo.console.log8'),
      createdAt: ts(34),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_901,
      isError: false,
      channel: 'console',
      message: t('demo.console.log9'),
      createdAt: ts(28),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_901,
      isError: false,
      channel: 'console',
      message: t('demo.console.log10'),
      createdAt: ts(27),
    },
    {
      shard: 'shard1',
      gameTick: 54_118_318,
      isError: false,
      channel: 'console',
      message: t('demo.console.log11'),
      createdAt: ts(22),
    },
    {
      shard: 'shard1',
      gameTick: 54_118_318,
      isError: false,
      channel: 'console',
      message: t('demo.console.log12'),
      createdAt: ts(21),
    },
    {
      shard: 'shard1',
      gameTick: 54_118_319,
      isError: true,
      channel: 'error',
      message: 'TypeError: Cannot read properties of undefined (reading \'pos\')\n    at role.scout.run (main:412:18)',
      createdAt: ts(16),
    },
    {
      shard: 'shard2',
      gameTick: 49_803_109,
      isError: false,
      channel: 'console',
      message: t('demo.console.log13'),
      createdAt: ts(12),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_903,
      isError: false,
      channel: 'console',
      message: t('demo.console.log14'),
      createdAt: ts(9),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_903,
      isError: false,
      channel: 'console',
      message: t('demo.console.log15'),
      createdAt: ts(8),
    },
    {
      shard: 'shard0',
      gameTick: 68_421_904,
      isError: false,
      channel: 'command',
      message: 'Game.cpu.getUsed().toFixed(1)',
      createdAt: ts(4),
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
    return {error: t('demo.console.evalError')};
  }
  return {result: t('demo.console.evalResult', {shard, expr})};
}

const DEMO_STAT_BASE: Record<OfficialStatKey, {base: number; amp: number; phase: number}> = {
  energyHarvested: {base: 43_000, amp: 5_200, phase: 0.4},
  energyControl: {base: 23_200, amp: 3_400, phase: 1.1},
  energyConstruction: {base: 7_800, amp: 2_600, phase: 2.2},
  energyCreeps: {base: 15_400, amp: 2_200, phase: 0.9},
  creepsProduced: {base: 39, amp: 8, phase: 1.7},
  creepsLost: {base: 4, amp: 3, phase: 2.8},
  powerProcessed: {base: 820, amp: 220, phase: 0.2},
};

const DEMO_SHARD_STATS_SHARES: ReadonlyArray<{
  shard: string;
  rooms: string[];
  weight: number;
  phaseOffset: number;
}> = [
  {shard: 'shard0', rooms: ['W14N23', 'W15N22'], weight: 0.48, phaseOffset: 0},
  {shard: 'shard1', rooms: ['E23S11', 'E24S12'], weight: 0.34, phaseOffset: 1.35},
  {shard: 'shard2', rooms: ['W8S4'], weight: 0.18, phaseOffset: 2.7},
];

export function createDemoOverviewStatsRawPayload(
  statName: OfficialStatKey,
  interval: OverviewInterval,
  nowMs = Date.now(),
): ScreepsUserOverviewResponse {
  const cfg = DEMO_STAT_BASE[statName];
  const pointCount = interval === 1440 ? 7 : 8;
  const stepMs = interval * 60_000;
  const bucketStart = Math.floor(nowMs / stepMs) * stepMs;
  const progress = Math.max(0.25, Math.min(0.85, (nowMs - bucketStart) / stepMs));
  const intervalScale = interval === 8 ? 1 : interval === 180 ? 18 : 168;

  const shards: Record<string, {rooms: string[]; stats: Record<string, Array<{endTime: number; value: number}>>}> = {};
  let grandTotal = 0;

  for (const shardCfg of DEMO_SHARD_STATS_SHARES) {
    const roomStats: Record<string, Array<{endTime: number; value: number}>> = {};
    for (const roomName of shardCfg.rooms) {
      roomStats[roomName] = [];
    }
    const roomCount = shardCfg.rooms.length;

    for (let idx = 0; idx < pointCount; idx++) {
      const endTime = bucketStart + stepMs - (pointCount - 1 - idx) * stepMs;
      const wave =
        Math.sin(idx * 0.72 + cfg.phase + shardCfg.phaseOffset) * 0.65 +
        Math.cos(idx * 0.38 + cfg.phase * 1.4 + shardCfg.phaseOffset) * 0.35;
      const fraction = idx === pointCount - 1 ? progress : 1;
      const shardVal = Math.max(
        0,
        Math.round((cfg.base + wave * cfg.amp) * shardCfg.weight * intervalScale * fraction),
      );
      grandTotal += shardVal;

      // Distribute across the shard's rooms deterministically so multi-room aggregation is exercised
      let remaining = shardVal;
      shardCfg.rooms.forEach((roomName, rIdx) => {
        const share =
          rIdx === roomCount - 1
            ? remaining
            : Math.round(shardVal * (0.58 - rIdx * 0.16));
        remaining = Math.max(0, remaining - share);
        roomStats[roomName].push({endTime, value: share});
      });
    }

    shards[shardCfg.shard] = {
      rooms: [...shardCfg.rooms],
      stats: roomStats,
    };
  }

  return {
    ok: 1,
    shards,
    totals: {[statName]: grandTotal},
  };
}

export function createDemoOverviewStatsSeries(
  statName: OfficialStatKey,
  interval: OverviewInterval,
  nowMs = Date.now(),
  shardFilter = 'all',
): NormalizedStatSeries {
  const payload = createDemoOverviewStatsRawPayload(statName, interval, nowMs);
  return normalizeOverviewSeries(payload, statName, interval, shardFilter, {nowMs});
}

const DEMO_MARKET_BASE: Array<{code: string; count: number; basePrice: number; dailyVolume: number}> = [
  {code: 'energy', count: 286, basePrice: 12.45, dailyVolume: 8_420_000},
  {code: 'pixel', count: 164, basePrice: 18_600, dailyVolume: 3_420},
  {code: 'cpuUnlock', count: 34, basePrice: 465_000, dailyVolume: 48},
  {code: 'accessKey', count: 18, basePrice: 1_240_000, dailyVolume: 12},
  {code: 'power', count: 52, basePrice: 112.5, dailyVolume: 64_000},
  {code: 'ops', count: 47, basePrice: 24.8, dailyVolume: 185_000},
  {code: 'H', count: 84, basePrice: 1.85, dailyVolume: 420_000},
  {code: 'O', count: 91, basePrice: 1.92, dailyVolume: 460_000},
  {code: 'U', count: 72, basePrice: 2.15, dailyVolume: 310_000},
  {code: 'L', count: 76, basePrice: 2.08, dailyVolume: 330_000},
  {code: 'K', count: 68, basePrice: 2.24, dailyVolume: 295_000},
  {code: 'Z', count: 79, basePrice: 1.98, dailyVolume: 350_000},
  {code: 'X', count: 112, basePrice: 6.45, dailyVolume: 510_000},
  {code: 'G', count: 64, basePrice: 8.9, dailyVolume: 190_000},
  {code: 'XUH2O', count: 43, basePrice: 24.6, dailyVolume: 96_000},
  {code: 'XUHO2', count: 38, basePrice: 19.2, dailyVolume: 88_000},
  {code: 'XLH2O', count: 54, basePrice: 18.4, dailyVolume: 124_000},
  {code: 'XLHO2', count: 46, basePrice: 26.8, dailyVolume: 82_000},
  {code: 'XGH2O', count: 59, basePrice: 22.9, dailyVolume: 145_000},
  {code: 'XGHO2', count: 49, basePrice: 29.4, dailyVolume: 74_000},
  {code: 'battery', count: 63, basePrice: 96.5, dailyVolume: 110_000},
  {code: 'utrium_bar', count: 29, basePrice: 18.2, dailyVolume: 64_000},
  {code: 'purifier', count: 31, basePrice: 38.7, dailyVolume: 48_000},
  {code: 'wire', count: 24, basePrice: 184.0, dailyVolume: 22_000},
];

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function getDemoMarketReferencePrice(resourceType: string, shard = 'shard0'): number {
  const found = DEMO_MARKET_BASE.find(item => item.code === resourceType);
  const shardFactor = shard === 'shard1' ? 1.04 : shard === 'shard2' ? 0.96 : shard === 'shard3' ? 1.09 : 1;
  if (found) return Math.round(found.basePrice * shardFactor * 1000) / 1000;
  const seed = hashSeed(resourceType) % 400;
  return Math.round((4 + seed * 0.15) * shardFactor * 100) / 100;
}

export function createDemoMarketOrdersIndex(shard = 'shard0'): MarketResourceIndexItem[] {
  if (isSeasonShard(shard)) {
    return normalizeMarketOrdersIndex({ok: 1, list: []}, shard);
  }
  const shardShift = shard === 'shard1' ? 0.88 : shard === 'shard2' ? 0.74 : shard === 'shard3' ? 0.65 : 1;
  return normalizeMarketOrdersIndex(
    DEMO_MARKET_BASE.map(item => {
      const isAccount = getMarketResourceInfo(item.code).isAccountItem;
      const avgPrice = getDemoMarketReferencePrice(item.code, shard);
      const stddevPrice = Math.round(avgPrice * 0.035 * 1000) / 1000;
      const volume14d = Math.max(10, Math.round(item.dailyVolume * 14 * (isAccount ? 1 : shardShift)));
      return {
        _id: item.code,
        count: volume14d,
        avgPrice,
        stddevPrice,
      };
    }),
    shard,
  );
}

const DEMO_ROOMS_BY_SHARD: Record<string, string[]> = {
  shard0: ['W14N23', 'W15N22', 'E4S11', 'W29N8', 'E18N21', 'W2S31'],
  shard1: ['E23S11', 'W11N19', 'E7N28', 'W19S14', 'E32S4'],
  shard2: ['W8S4', 'E14N12', 'W22S19', 'E9S25'],
  shard3: ['W4N17', 'E16S9', 'W13N3', 'E21N14'],
};

const DEMO_NPC_ROOMS = ['W10N20', 'E20S10', 'W0S10', 'E10N30'];

export function createDemoMarketOrderBook(resourceType: string, shard = 'shard0'): MarketOrderBookSummary {
  const refPrice = getDemoMarketReferencePrice(resourceType, shard);
  const info = getMarketResourceInfo(resourceType);
  const rooms = DEMO_ROOMS_BY_SHARD[shard] ?? DEMO_ROOMS_BY_SHARD.shard0;
  const seed = hashSeed(`${shard}:${resourceType}`);
  const orders: ScreepsMarketOrderRaw[] = [];
  const baseQty = info.isAccountItem ? (resourceType === 'pixel' ? 120 : 4) : resourceType === 'energy' ? 120_000 : 18_000;
  const seasonOnlyNpc = isSeasonShard(shard) && !info.isAccountItem;

  for (let i = 0; i < 8; i++) {
    if (!seasonOnlyNpc) {
      const sellStep = 1 + (0.008 + i * 0.011) + ((seed + i) % 5) * 0.002;
      const sellPrice = Math.round(refPrice * sellStep * 1000) / 1000;
      const qty = Math.max(1, Math.round(baseQty * (0.4 + ((seed + i * 17) % 10) * 0.14)));
      orders.push({
        _id: `demo_sell_${shard}_${resourceType}_${i}`,
        type: 'sell',
        resourceType,
        price: sellPrice,
        amount: qty,
        remainingAmount: qty,
        totalAmount: Math.round(qty * 1.25),
        roomName: info.isAccountItem ? undefined : rooms[(seed + i) % rooms.length],
        shard,
        active: true,
      });
    }

    const buyStep = 1 - (0.012 + i * 0.013) - ((seed + i) % 4) * 0.002;
    const buyPrice = Math.max(0.001, Math.round(refPrice * buyStep * 1000) / 1000);
    const buyQty = Math.max(1, Math.round(baseQty * (0.35 + ((seed + i * 23) % 10) * 0.15)));
    const isNpcRow = !info.isAccountItem && (seasonOnlyNpc || i === 0);
    orders.push({
      _id: `demo_buy_${shard}_${resourceType}_${i}`,
      type: 'buy',
      resourceType,
      price: buyPrice,
      amount: buyQty,
      remainingAmount: buyQty,
      totalAmount: Math.round(buyQty * 1.4),
      roomName: info.isAccountItem
        ? undefined
        : isNpcRow
          ? DEMO_NPC_ROOMS[(seed + i) % DEMO_NPC_ROOMS.length]
          : rooms[(seed + i + 2) % rooms.length],
      shard,
      active: true,
    });
  }

  return buildMarketOrderBook(orders, resourceType, shard);
}

export function createDemoMarketStats(
  resourceType: string,
  shard = 'shard0',
  nowMs = Date.now(),
): NormalizedMarketHistory {
  const refPrice = getDemoMarketReferencePrice(resourceType, shard);
  const found = DEMO_MARKET_BASE.find(item => item.code === resourceType);
  const baseVolume = found?.dailyVolume ?? 45_000;
  const seed = hashSeed(`${shard}:${resourceType}`);
  const dayMs = 86_400_000;

  const stats = Array.from({length: 14}, (_, idx) => {
    const d = new Date(nowMs - (13 - idx) * dayMs);
    const date = d.toISOString().slice(0, 10);
    const trend = (idx - 6) * 0.004;
    const wave = Math.sin(idx * 0.65 + (seed % 7)) * 0.045;
    const avgPrice = Math.max(0.001, Math.round(refPrice * (1 + trend + wave) * 1000) / 1000);
    const stddevPrice = Math.round(avgPrice * 0.035 * 1000) / 1000;
    const volume = Math.max(1, Math.round(baseVolume * (0.75 + ((seed + idx * 13) % 9) * 0.07)));
    return {
      resourceType,
      date,
      avgPrice,
      stddevPrice,
      volume,
      transactions: Math.max(2, 12 + ((seed + idx * 5) % 28)),
    };
  });

  return normalizeMarketStats({ok: 1, stats}, resourceType, shard);
}

export function createDemoMyMarketOrders(): {
  groups: MyMarketOrderGroup[];
  allOrders: ReturnType<typeof normalizeMyMarketOrders>['allOrders'];
} {
  return normalizeMyMarketOrders({
    ok: 1,
    shards: {
      shard0: [
        {
          _id: 'demo_my_order_01',
          type: 'sell',
          resourceType: 'XUH2O',
          price: 24.8,
          amount: 12_000,
          remainingAmount: 12_000,
          totalAmount: 20_000,
          roomName: 'W14N23',
          active: true,
          created: 68_410_200,
        },
        {
          _id: 'demo_my_order_02',
          type: 'buy',
          resourceType: 'energy',
          price: 12.15,
          amount: 185_000,
          remainingAmount: 185_000,
          totalAmount: 300_000,
          roomName: 'W15N22',
          active: true,
          created: 68_419_100,
        },
      ],
      intershard: [
        {
          _id: 'demo_my_order_03',
          type: 'sell',
          resourceType: 'pixel',
          price: 18_950,
          amount: 25,
          remainingAmount: 25,
          totalAmount: 50,
          active: true,
          created: 68_405_000,
        },
      ],
      shard1: [
        {
          _id: 'demo_my_order_04',
          type: 'sell',
          resourceType: 'U',
          price: 2.22,
          amount: 28_500,
          remainingAmount: 28_500,
          totalAmount: 50_000,
          roomName: 'E23S11',
          active: true,
          created: 54_112_800,
        },
        {
          _id: 'demo_my_order_05',
          type: 'buy',
          resourceType: 'XLH2O',
          price: 17.6,
          amount: 0,
          remainingAmount: 4_000,
          totalAmount: 10_000,
          roomName: 'E23S11',
          active: false,
          created: 54_080_400,
        },
      ],
    },
  });
}

export function createDemoMoneyHistory(page = 0, nowMs = Date.now()): {
  entries: MoneyHistoryEntry[];
  hasMore: boolean;
} {
  const hourMs = 3_600_000;
  const page0: ScreepsMoneyHistoryItemRaw[] = [
    {
      _id: 'demo_mh_01',
      date: new Date(nowMs - 0.5 * hourMs).toISOString(),
      tick: 68_421_880,
      shard: 'shard0',
      type: 'market.sell',
      change: 198_400,
      balance: 4_852_100,
      market: {
        resourceType: 'XUH2O',
        amount: 8_000,
        price: 24.8,
        roomName: 'W14N23',
        targetRoomName: 'E8N19',
        orderId: 'demo_ord_sell_xuh2o_01',
        owner: 'demo_user_001',
        dealer: 'demo_p_09',
      },
    },
    {
      _id: 'demo_mh_02',
      date: new Date(nowMs - 2.4 * hourMs).toISOString(),
      tick: 68_419_920,
      shard: 'shard0',
      type: 'market.buy',
      change: -607_500,
      balance: 4_653_700,
      market: {
        resourceType: 'energy',
        amount: 50_000,
        price: 12.15,
        roomName: 'W15N22',
        targetRoomName: 'W21N4',
        orderId: 'demo_ord_buy_energy_02',
        owner: 'demo_p_04',
        dealer: 'demo_user_001',
      },
    },
    {
      _id: 'demo_mh_03',
      date: new Date(nowMs - 5.2 * hourMs).toISOString(),
      tick: 68_416_300,
      type: 'market.sell',
      change: 473_750,
      balance: 5_261_200,
      market: {
        resourceType: 'pixel',
        amount: 25,
        price: 18_950,
        orderId: 'demo_ord_sell_pixel_03',
        owner: 'demo_user_001',
        dealer: 'demo_p_02',
      },
    },
    {
      _id: 'demo_mh_03b',
      date: new Date(nowMs - 7.1 * hourMs).toISOString(),
      tick: 68_413_850,
      shard: 'shard0',
      type: 'market.buy',
      change: -45_600,
      balance: 4_787_450,
      market: {
        resourceType: 'O',
        amount: 20_000,
        price: 2.28,
        roomName: 'W10N20',
        targetRoomName: 'W14N23',
        npc: true,
        orderId: 'demo_ord_npc_o_03b',
      },
    },
    {
      _id: 'demo_mh_04',
      date: new Date(nowMs - 9.0 * hourMs).toISOString(),
      tick: 68_411_400,
      shard: 'shard0',
      type: 'market.fee',
      change: -24_800,
      balance: 4_787_450,
      market: {resourceType: 'XUH2O', amount: 20_000, price: 24.8, roomName: 'W14N23'},
    },
    {
      _id: 'demo_mh_04r',
      date: new Date(nowMs - 10.1 * hourMs).toISOString(),
      tick: 68_410_120,
      shard: 'shard1',
      type: 'market.fee',
      change: 6_600,
      balance: 4_812_250,
      market: {
        order: {
          orderId: 'demo_ord_refund_04r',
          type: 'buy',
          resourceType: 'XLH2O',
          price: 17.6,
          remainingAmount: 7_500,
          roomName: 'E23S11',
        },
      },
    },
    {
      _id: 'demo_mh_04b',
      date: new Date(nowMs - 11.2 * hourMs).toISOString(),
      tick: 68_408_900,
      shard: 'shard3',
      type: 'market.fee',
      change: -15_500,
      balance: 4_805_650,
      market: {
        order: {
          orderId: 'demo_ord_create_04b',
          type: 'sell',
          resourceType: 'XKH2O',
          price: 31.0,
          totalAmount: 10_000,
          roomName: 'E43N29',
        },
      },
    },
    {
      _id: 'demo_mh_04c',
      date: new Date(nowMs - 13.8 * hourMs).toISOString(),
      tick: 68_405_200,
      shard: 'shard1',
      type: 'market.fee',
      change: -2_150,
      balance: 4_827_750,
      market: {
        changeOrderPrice: {
          orderId: '66f8a1b2c3d4e5f6',
          oldPrice: 28.4,
          newPrice: 31.0,
        },
      },
    },
    {
      _id: 'demo_mh_05',
      date: new Date(nowMs - 16.5 * hourMs).toISOString(),
      tick: 68_402_110,
      shard: 'shard1',
      type: 'market.sell',
      change: 47_730,
      balance: 4_829_900,
      market: {resourceType: 'U', amount: 21_500, price: 2.22, roomName: 'E23S11', targetRoomName: 'E14S19'},
    },
  ];

  const page1: ScreepsMoneyHistoryItemRaw[] = [
    {
      _id: 'demo_mh_06',
      date: new Date(nowMs - 28 * hourMs).toISOString(),
      tick: 68_389_000,
      shard: 'shard1',
      type: 'market.buy',
      change: -105_600,
      balance: 4_764_520,
      market: {resourceType: 'XLH2O', amount: 6_000, price: 17.6, roomName: 'E23S11', targetRoomName: 'W11N19'},
    },
    {
      _id: 'demo_mh_07',
      date: new Date(nowMs - 41 * hourMs).toISOString(),
      tick: 68_372_500,
      shard: 'shard0',
      type: 'market.sell',
      change: 320_000,
      balance: 4_870_120,
      market: {resourceType: 'G', amount: 35_000, price: 9.14, roomName: 'W14N23', targetRoomName: 'W3N12'},
    },
    {
      _id: 'demo_mh_08',
      date: new Date(nowMs - 56 * hourMs).toISOString(),
      tick: 68_355_800,
      shard: 'shard1',
      type: 'market.fee',
      change: -5_280,
      balance: 4_550_120,
      market: {resourceType: 'XLH2O', amount: 10_000, price: 17.6, roomName: 'E23S11'},
    },
  ];

  if (page === 0) {
    return {entries: normalizeMoneyHistory(page0), hasMore: true};
  }
  if (page === 1) {
    return {entries: normalizeMoneyHistory(page1), hasMore: false};
  }
  return {entries: [], hasMore: false};
}

interface DemoPlayerSeed {
  userId: string;
  username: string;
  gcl: number;
  power: number;
  worldScore: number;
  powerScore: number;
  seasonScore: number;
  badge: OfficialBadgeParams;
  rooms: Record<string, string[]>;
}

const DEMO_PLAYERS: DemoPlayerSeed[] = [
  {
    userId: 'demo_p_01',
    username: 'AegisCore',
    gcl: 2_840_000_000,
    power: 19_420_000,
    worldScore: 48_920_000,
    powerScore: 1_842_000,
    seasonScore: 6_420_000,
    badge: {type: 12, color1: '#0A84FF', color2: '#1C1C1E', color3: '#FFD60A', param: 18, flip: false},
    rooms: {shard0: ['W11N12', 'W12N12', 'W11N13', 'W13N11', 'W14N12', 'W10N14'], shard1: ['E4N9', 'E5N9', 'E4N10']},
  },
  {
    userId: 'demo_p_02',
    username: 'HeliosGrid',
    gcl: 2_510_000_000,
    power: 16_850_000,
    worldScore: 44_310_000,
    powerScore: 1_620_000,
    seasonScore: 5_980_000,
    badge: {type: 7, color1: '#30D158', color2: '#102A18', color3: '#FFFFFF', param: 12, flip: false},
    rooms: {shard0: ['E19S21', 'E20S21', 'E19S22', 'E21S20'], shard2: ['W24N18', 'W25N18']},
  },
  {
    userId: 'demo_p_03',
    username: 'PolarisLab',
    gcl: 2_190_000_000,
    power: 14_200_000,
    worldScore: 39_650_000,
    powerScore: 1_410_000,
    seasonScore: 5_340_000,
    badge: {type: 15, color1: '#FF453A', color2: '#2C1215', color3: '#FF9F0A', param: 22, flip: true},
    rooms: {shard1: ['W18S11', 'W19S11', 'W18S12', 'W17S10'], shard3: ['E9N14', 'E10N14']},
  },
  {
    userId: 'demo_p_04',
    username: 'OrionPulse',
    gcl: 1_890_000_000,
    power: 12_980_000,
    worldScore: 36_120_000,
    powerScore: 1_290_000,
    seasonScore: 4_870_000,
    badge: {type: 4, color1: '#5E5CE6', color2: '#18183A', color3: '#64D2FF', param: 9, flip: false},
    rooms: {shard0: ['W31S6', 'W32S6', 'W31S7'], shard1: ['E12S17', 'E13S17']},
  },
  {
    userId: 'demo_p_05',
    username: 'CobaltForge',
    gcl: 1_620_000_000,
    power: 10_400_000,
    worldScore: 31_400_000,
    powerScore: 1_055_000,
    seasonScore: 4_290_000,
    badge: {type: 9, color1: '#FF9F0A', color2: '#2A1D08', color3: '#FFF3D1', param: 14, flip: false},
    rooms: {shard0: ['E28N33', 'E29N33', 'E28N34'], shard2: ['E6S14', 'E7S14']},
  },
  {
    userId: 'demo_p_06',
    username: 'VegaArray',
    gcl: 1_380_000_000,
    power: 8_940_000,
    worldScore: 28_700_000,
    powerScore: 920_000,
    seasonScore: 3_860_000,
    badge: {type: 19, color1: '#64D2FF', color2: '#0F2537', color3: '#FFFFFF', param: 6, flip: false},
    rooms: {shard1: ['W7N24', 'W8N24', 'W7N25'], shard3: ['W15S22', 'W16S22']},
  },
  {
    userId: 'demo_p_07',
    username: 'AstraNode',
    gcl: 1_140_000_000,
    power: 7_310_000,
    worldScore: 25_180_000,
    powerScore: 785_000,
    seasonScore: 3_410_000,
    badge: {type: 2, color1: '#BF5AF2', color2: '#261433', color3: '#FFD60A', param: 11, flip: false},
    rooms: {shard0: ['W21N4', 'W22N4', 'W21N5']},
  },
  {
    userId: 'demo_p_08',
    username: 'LumenMesh',
    gcl: 940_000_000,
    power: 6_180_000,
    worldScore: 21_950_000,
    powerScore: 672_000,
    seasonScore: 2_980_000,
    badge: {type: 6, color1: '#32D74B', color2: '#13281A', color3: '#A8FFBC', param: 15, flip: true},
    rooms: {shard2: ['E18S8', 'E19S8', 'E18S9']},
  },
  {
    userId: 'demo_p_09',
    username: 'NovaRelay',
    gcl: 810_000_000,
    power: 5_420_000,
    worldScore: 19_440_000,
    powerScore: 590_000,
    seasonScore: 2_610_000,
    badge: {type: 11, color1: '#0A84FF', color2: '#122238', color3: '#30D158', param: 7, flip: false},
    rooms: {shard0: ['E8N19', 'E9N19'], shard1: ['E14S19']},
  },
  {
    userId: 'demo_p_10',
    username: 'KestrelOps',
    gcl: 690_000_000,
    power: 4_550_000,
    worldScore: 16_820_000,
    powerScore: 498_000,
    seasonScore: 2_240_000,
    badge: {type: 14, color1: '#FF375F', color2: '#2C0E18', color3: '#FFD60A', param: 19, flip: false},
    rooms: {shard1: ['W27S16', 'W28S16'], shard3: ['E2N21']},
  },
  {
    userId: 'demo_p_11',
    username: 'VertexSpan',
    gcl: 540_000_000,
    power: 3_620_000,
    worldScore: 13_410_000,
    powerScore: 412_000,
    seasonScore: 1_890_000,
    badge: {type: 8, color1: '#FFD60A', color2: '#2C2406', color3: '#FFFFFF', param: 5, flip: false},
    rooms: {shard0: ['W3N12', 'W4N12']},
  },
  {
    userId: 'demo_user_001',
    username: 'DemoCommander',
    gcl: 148_250_000,
    power: 162_400,
    worldScore: 9_840_000,
    powerScore: 184_500,
    seasonScore: 1_420_000,
    badge: {type: 3, color1: '#1C2541', color2: '#3A86FF', color3: '#4CC9F0', param: 4, flip: false},
    rooms: {shard0: ['W14N23', 'W15N22'], shard1: ['E23S11', 'E24S12'], shard2: ['W8S4']},
  },
  {
    userId: 'demo_p_13',
    username: 'CygnusBay',
    gcl: 112_000_000,
    power: 98_500,
    worldScore: 7_950_000,
    powerScore: 128_000,
    seasonScore: 1_120_000,
    badge: {type: 5, color1: '#5AC8FA', color2: '#102430', color3: '#FFFFFF', param: 16, flip: false},
    rooms: {shard0: ['E11N24', 'E12N24'], shard1: ['W9S15']},
  },
  {
    userId: 'demo_p_14',
    username: 'StratosRim',
    gcl: 88_400_000,
    power: 64_200,
    worldScore: 6_320_000,
    powerScore: 94_000,
    seasonScore: 890_000,
    badge: {type: 17, color1: '#FF9F0A', color2: '#23190B', color3: '#FF453A', param: 10, flip: true},
    rooms: {shard2: ['W19N14', 'W20N14']},
  },
  {
    userId: 'demo_p_15',
    username: 'PrismVault',
    gcl: 62_500_000,
    power: 41_000,
    worldScore: 4_810_000,
    powerScore: 62_000,
    seasonScore: 640_000,
    badge: {type: 10, color1: '#30D158', color2: '#0F2616', color3: '#64D2FF', param: 8, flip: false},
    rooms: {shard3: ['E21N14', 'E22N14']},
  },
];

export function createDemoLeaderboardSeasons(now = new Date()): LeaderboardSeason[] {
  const seasons: Array<{_id: string; name: string; date: string}> = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    seasons.push({
      _id: `${y}-${m}`,
      name: `${y}-${m}`,
      date: d.toISOString(),
    });
  }
  return normalizeLeaderboardSeasons({ok: 1, seasons});
}

export function createDemoLeaderboardData(
  mode: LeaderboardTabMode,
  season: string,
  offset = 0,
  limit = 10,
): {
  entries: LeaderboardEntry[];
  totalCount: number;
  myRank: {rank: number; score: number; season: string | null};
} {
  const seasonIdx = Math.max(0, createDemoLeaderboardSeasons().findIndex(s => s.id === season));
  const seasonScale = 1 - seasonIdx * 0.04;

  const sorted = [...DEMO_PLAYERS].sort((a, b) => {
    if (mode === 'power') return b.powerScore - a.powerScore;
    if (mode === 'scoreboard') return b.seasonScore - a.seasonScore;
    return b.worldScore - a.worldScore;
  });

  const users: Record<string, {
    _id: string;
    username: string;
    badge: OfficialBadgeParams;
    gcl: number;
    power: number;
  }> = {};

  for (const p of sorted) {
    users[p.userId] = {
      _id: p.userId,
      username: p.username,
      badge: p.badge,
      gcl: p.gcl,
      power: p.power,
    };
  }

  const allEntries = sorted.map((p, idx) => {
    const rawScore =
      mode === 'power' ? p.powerScore : mode === 'scoreboard' ? p.seasonScore : p.worldScore;
    return {
      _id: `demo_lb_${mode}_${season}_${p.userId}`,
      season,
      user: p.userId,
      score: Math.round(rawScore * seasonScale),
      rank: idx,
    };
  });

  const myIndex = sorted.findIndex(p => p.userId === 'demo_user_001');
  const myItem = myIndex >= 0 ? allEntries[myIndex] : null;
  const pageSlice = allEntries.slice(offset, offset + limit);

  const {entries, totalCount} = normalizeLeaderboardEntries(
    {
      ok: 1,
      list: pageSlice,
      count: allEntries.length,
      users,
    },
    offset,
  );

  return {
    entries,
    totalCount,
    myRank: {
      rank: myItem ? myItem.rank + 1 : 12,
      score: myItem ? myItem.score : 0,
      season,
    },
  };
}

export interface DemoUserDirectoryEntry {
  _id: string;
  username: string;
  badge: OfficialBadgeParams | null;
}

let demoPlayerDirectoryMap: Map<string, DemoUserDirectoryEntry> | null = null;

/** Exact lookup for demo player directory entries (including the demo self account). */
export function lookupDemoPlayerDirectoryEntry(
  userId: string | null | undefined,
): DemoUserDirectoryEntry | null {
  const cleanId = userId?.trim();
  if (!cleanId) return null;
  if (!demoPlayerDirectoryMap) {
    demoPlayerDirectoryMap = new Map(
      DEMO_PLAYERS.map(player => [
        player.userId,
        {
          _id: player.userId,
          username: player.username,
          badge: player.badge ?? null,
        },
      ]),
    );
  }
  return demoPlayerDirectoryMap.get(cleanId) ?? null;
}

export function createDemoPlayerProfile(query: string, season?: string | null): PlayerProfileSummary | null {
  const cleaned = query.trim().toLowerCase();
  if (!cleaned) return null;

  const matched =
    DEMO_PLAYERS.find(
      p => p.username.toLowerCase() === cleaned || p.userId.toLowerCase() === cleaned,
    ) ??
    DEMO_PLAYERS.find(p => p.username.toLowerCase().includes(cleaned));

  const target: DemoPlayerSeed = matched ?? {
    userId: `demo_lookup_${hashSeed(cleaned)}`,
    username: query.trim(),
    gcl: 48_000_000 + (hashSeed(cleaned) % 300_000_000),
    power: 120_000 + (hashSeed(cleaned) % 900_000),
    worldScore: 4_200_000 + (hashSeed(cleaned) % 9_000_000),
    powerScore: 85_000 + (hashSeed(cleaned) % 180_000),
    seasonScore: 520_000,
    badge: {
      type: (hashSeed(cleaned) % 20) + 1,
      color1: '#0A84FF',
      color2: '#1C1C1E',
      color3: '#64D2FF',
      param: (hashSeed(cleaned) % 18) + 2,
      flip: false,
    },
    rooms: {
      shard0: [`W${(hashSeed(cleaned) % 25) + 2}N${(hashSeed(cleaned + 'y') % 25) + 2}`],
      shard1: [`E${(hashSeed(cleaned + 'x') % 25) + 2}S${(hashSeed(cleaned) % 25) + 2}`],
    },
  };

  const activeSeason = season ?? createDemoLeaderboardSeasons()[0]?.id ?? null;
  const worldIdx = [...DEMO_PLAYERS]
    .sort((a, b) => b.worldScore - a.worldScore)
    .findIndex(p => p.userId === target.userId);
  const powerIdx = [...DEMO_PLAYERS]
    .sort((a, b) => b.powerScore - a.powerScore)
    .findIndex(p => p.userId === target.userId);

  return buildPlayerProfileSummary({
    user: {
      _id: target.userId,
      username: target.username,
      badge: target.badge,
      gcl: target.gcl,
      power: target.power,
    },
    worldFind: {
      rank: worldIdx >= 0 ? worldIdx + 1 : (hashSeed(target.username) % 240) + 25,
      score: target.worldScore,
      season: activeSeason,
    },
    powerFind: {
      rank: powerIdx >= 0 ? powerIdx + 1 : (hashSeed(target.username) % 180) + 30,
      score: target.powerScore,
      season: activeSeason,
    },
    roomsPayload: {shards: getDemoWorldRooms(target.userId) ?? target.rooms},
    season: activeSeason,
  });
}

export function createDemoMessageThreads(nowMs = Date.now()): {
  threads: MessageThreadSummary[];
  totalUnread: number;
} {
  const minMs = 60_000;
  const hourMs = 3_600_000;
  return normalizeMessageIndex(
    {
      ok: 1,
      messages: [
        {
          _id: 'demo_p_09',
          message: {
            _id: 'dm_01',
            respondent: 'demo_p_09',
            date: new Date(nowMs - 4 * minMs).toISOString(),
            type: 'in',
            text: t('demo.messages.thread1Last'),
            unread: true,
          },
        },
        {
          _id: 'demo_p_04',
          message: {
            _id: 'dm_02',
            respondent: 'demo_p_04',
            date: new Date(nowMs - 38 * minMs).toISOString(),
            type: 'in',
            text: t('demo.messages.thread2Last'),
            unread: true,
          },
        },
        {
          _id: 'demo_p_02',
          message: {
            _id: 'dm_03',
            respondent: 'demo_p_02',
            date: new Date(nowMs - 3 * hourMs).toISOString(),
            type: 'out',
            text: t('demo.messages.thread3Last'),
            unread: false,
          },
        },
        {
          _id: 'demo_p_06',
          message: {
            _id: 'dm_04',
            respondent: 'demo_p_06',
            date: new Date(nowMs - 26 * hourMs).toISOString(),
            type: 'in',
            text: t('demo.messages.thread4Last'),
            unread: false,
          },
        },
      ],
      users: {
        demo_p_09: {
          _id: 'demo_p_09',
          username: 'NovaRelay',
          badge: DEMO_PLAYERS.find(p => p.userId === 'demo_p_09')?.badge ?? null,
        },
        demo_p_04: {
          _id: 'demo_p_04',
          username: 'OrionPulse',
          badge: DEMO_PLAYERS.find(p => p.userId === 'demo_p_04')?.badge ?? null,
        },
        demo_p_02: {
          _id: 'demo_p_02',
          username: 'HeliosGrid',
          badge: DEMO_PLAYERS.find(p => p.userId === 'demo_p_02')?.badge ?? null,
        },
        demo_p_06: {
          _id: 'demo_p_06',
          username: 'VegaArray',
          badge: DEMO_PLAYERS.find(p => p.userId === 'demo_p_06')?.badge ?? null,
        },
      },
    },
    'demo_user_001',
  );
}

export function createDemoConversation(respondentId: string, nowMs = Date.now()): ChatMessageItem[] {
  const minMs = 60_000;
  const hourMs = 3_600_000;

  if (respondentId === 'demo_p_09') {
    return normalizeConversationMessages(
      [
        {
          _id: 'dm_c1_1',
          date: new Date(nowMs - 4 * hourMs).toISOString(),
          type: 'out',
          text: t('demo.messages.conv1m1'),
          unread: false,
        },
        {
          _id: 'dm_c1_2',
          date: new Date(nowMs - 3.6 * hourMs).toISOString(),
          type: 'in',
          text: t('demo.messages.conv1m2'),
          unread: false,
        },
        {
          _id: 'dm_c1_3',
          date: new Date(nowMs - 6 * minMs).toISOString(),
          type: 'out',
          text: t('demo.messages.conv1m3'),
          unread: false,
        },
        {
          _id: 'dm_c1_4',
          date: new Date(nowMs - 4 * minMs).toISOString(),
          type: 'in',
          text: t('demo.messages.thread1Last'),
          unread: true,
        },
      ],
      'demo_user_001',
    );
  }

  if (respondentId === 'demo_p_04') {
    return normalizeConversationMessages(
      [
        {
          _id: 'dm_c2_1',
          date: new Date(nowMs - 2 * hourMs).toISOString(),
          type: 'in',
          text: t('demo.messages.conv2m1'),
          unread: false,
        },
        {
          _id: 'dm_c2_2',
          date: new Date(nowMs - 1.5 * hourMs).toISOString(),
          type: 'out',
          text: t('demo.messages.conv2m2'),
          unread: false,
        },
        {
          _id: 'dm_c2_3',
          date: new Date(nowMs - 38 * minMs).toISOString(),
          type: 'in',
          text: t('demo.messages.thread2Last'),
          unread: true,
        },
      ],
      'demo_user_001',
    );
  }

  return normalizeConversationMessages(
    [
      {
        _id: `dm_gen_${respondentId}_1`,
        date: new Date(nowMs - 3.2 * hourMs).toISOString(),
        type: 'in',
        text: t('demo.messages.conv3m1'),
        unread: false,
      },
      {
        _id: `dm_gen_${respondentId}_2`,
        date: new Date(nowMs - 3 * hourMs).toISOString(),
        type: 'out',
        text: t('demo.messages.thread3Last'),
        unread: false,
      },
    ],
    'demo_user_001',
  );
}

/**
 * Generates multi-shard demo PvP report payloads compatible with `/api/experimental/pvp`.
 * Includes owned/bookmarked rooms and mixed `< 120t` vs `>= 120t` ages for UI testing.
 */
export function createDemoPvpResponse(interval = 1000) {
  const safeInterval = Number.isFinite(interval) && interval > 0 ? Math.floor(interval) : 1000;
  const times = {
    shard0: 68_421_904,
    shard1: 54_190_240,
    shard2: 49_811_520,
    shard3: 41_220_880,
  };

  const makeRooms = (baseTime: number, items: ReadonlyArray<readonly [string, number]>) =>
    items
      .filter(([, ago]) => ago <= safeInterval)
      .map(([id, ago]) => ({_id: id, lastPvpTime: baseTime - ago}));

  return {
    ok: 1,
    pvp: {
      shard0: {
        time: times.shard0,
        rooms: makeRooms(times.shard0, [
          ['W14N23', 42], // Owned demo room (< 120t -> live)
          ['W10N20', 84], // Bookmarked demo room (< 120t -> live)
          ['E12N14', 165],
          ['W14N22', 218], // Bookmarked demo room (>= 120t -> replay)
          ['W19S8', 390],
          ['E28N3', 720],
          ['W5N31', 1420],
          ['E41S22', 3180],
        ]),
      },
      shard1: {
        time: times.shard1,
        rooms: makeRooms(times.shard1, [
          ['E23S11', 64], // Owned demo room
          ['W21N11', 280],
          ['E8S19', 640],
          ['W33S14', 1860],
          ['E14N44', 4210],
        ]),
      },
      shard2: {
        time: times.shard2,
        rooms: makeRooms(times.shard2, [
          ['E24S12', 195], // Owned demo room
          ['W9N17', 52],
          ['E31N21', 520],
          ['W42N5', 2250],
        ]),
      },
      // Intentionally ascending order to mirror official shard3 quirks
      shard3: {
        time: times.shard3,
        rooms: makeRooms(times.shard3, [
          ['W27S31', 3850],
          ['E11N9', 910],
          ['W14S2', 340],
          ['E5N18', 110],
          ['W8S4', 28], // Owned demo room
        ]),
      },
    },
  };
}
