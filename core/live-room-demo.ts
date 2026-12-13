import {t, type TranslationKey} from './i18n/index.ts';
import {
  applyRoomDelta,
  isSpawnSpawningState,
  type LiveRoomCreepBodyPart,
  type LiveRoomObject,
  type LiveRoomState,
} from './live-room-state.ts';

export const DEMO_USER_ID = 'demo_user_001';
export const DEMO_USERNAME = 'DemoCommander';
export const DEMO_INVADER_ID = '2';

export interface DemoLiveRoomSession {
  roomName: string;
  shard: string;
  terrainEncoded: string;
  state: LiveRoomState;
}

interface CreepRouteSpec {
  id: string;
  path: Array<[number, number]>;
  sayCycle?: Array<TranslationKey | string>;
  actionKind?:
    | 'harvest'
    | 'upgradeController'
    | 'build'
    | 'repair'
    | 'transferEnergy'
    | 'rangedAttack'
    | 'heal';
  actionTarget?: [number, number];
}

function resolveSayToken(token: TranslationKey | string): string {
  if (!token) return '';
  if (token.startsWith('demo.roomDemo.')) {
    return t(token as TranslationKey);
  }
  return token;
}

interface DemoSpawnQueueTemplate {
  name: string;
  needTime: number;
  directions: number[];
  bodySpec: Array<[string, number, string?]>;
  storeCapacity: number;
}

const SPAWN_QUEUE_TEMPLATES: readonly DemoSpawnQueueTemplate[] = [
  {
    name: 'upgrader_09',
    needTime: 48,
    directions: [6, 5, 4],
    bodySpec: [
      ['work', 10, 'XGH2O'],
      ['carry', 4],
      ['move', 7],
    ],
    storeCapacity: 200,
  },
  {
    name: 'hauler_06',
    needTime: 36,
    directions: [3, 4, 5],
    bodySpec: [
      ['carry', 12],
      ['move', 6],
    ],
    storeCapacity: 600,
  },
  {
    name: 'harvester_03',
    needTime: 33,
    directions: [7, 8, 1],
    bodySpec: [
      ['work', 6],
      ['carry', 2],
      ['move', 3],
    ],
    storeCapacity: 100,
  },
  {
    name: 'defender_02',
    needTime: 45,
    directions: [2, 3, 4],
    bodySpec: [
      ['tough', 4, 'XGHO2'],
      ['attack', 6, 'XUH2O'],
      ['ranged_attack', 4],
      ['move', 7],
    ],
    storeCapacity: 0,
  },
  {
    name: 'healer_02',
    needTime: 42,
    directions: [5, 6, 7],
    bodySpec: [
      ['tough', 2],
      ['heal', 8, 'XLHO2'],
      ['move', 5],
    ],
    storeCapacity: 0,
  },
];

const CREEP_ROUTES: CreepRouteSpec[] = [
  {
    id: 'demo_creep_harv_1',
    path: [[11, 14]],
    sayCycle: ['demo.roomDemo.sayHarvest', '', '', 'demo.roomDemo.sayEnergyPlus10', '', ''],
    actionKind: 'harvest',
    actionTarget: [10, 14],
  },
  {
    id: 'demo_creep_harv_2',
    path: [[37, 35]],
    sayCycle: ['', 'demo.roomDemo.sayHarvest', '', '', 'demo.roomDemo.sayEnergyPlus10', ''],
    actionKind: 'harvest',
    actionTarget: [38, 36],
  },
  {
    id: 'demo_creep_haul_1',
    path: [
      [12, 15],
      [13, 16],
      [14, 17],
      [15, 18],
      [16, 19],
      [17, 20],
      [18, 21],
      [19, 22],
      [20, 23],
      [21, 24],
      [22, 24],
      [23, 25],
      [22, 24],
      [21, 24],
      [20, 23],
      [19, 22],
      [18, 21],
      [17, 20],
      [16, 19],
      [15, 18],
      [14, 17],
      [13, 16],
    ],
    sayCycle: ['demo.roomDemo.sayHaul', '', '', '', 'demo.roomDemo.sayRefill', '', '', ''],
    actionKind: 'transferEnergy',
    actionTarget: [24, 25],
  },
  {
    id: 'demo_creep_haul_2',
    path: [
      [36, 34],
      [35, 33],
      [34, 32],
      [33, 31],
      [32, 30],
      [31, 29],
      [30, 28],
      [29, 27],
      [28, 26],
      [27, 25],
      [28, 26],
      [29, 27],
      [30, 28],
      [31, 29],
      [32, 30],
      [33, 31],
      [34, 32],
      [35, 33],
    ],
    sayCycle: ['', '', 'demo.roomDemo.sayTransfer', '', '', 'demo.roomDemo.sayCharge', '', ''],
    actionKind: 'transferEnergy',
    actionTarget: [26, 25],
  },
  {
    id: 'demo_creep_haul_3',
    path: [
      [23, 24],
      [23, 23],
      [23, 22],
      [24, 22],
      [25, 22],
      [25, 23],
      [25, 24],
      [24, 24],
    ],
    sayCycle: ['demo.roomDemo.sayRefillTower', '', '', '', 'demo.roomDemo.sayFullPower', '', '', ''],
    actionKind: 'transferEnergy',
    actionTarget: [26, 22],
  },
  {
    id: 'demo_creep_upg_1',
    path: [
      [15, 36],
      [15, 37],
      [15, 36],
    ],
    sayCycle: ['demo.roomDemo.sayUpgrade', '', 'RCL 8', '', '', ''],
    actionKind: 'upgradeController',
    actionTarget: [14, 37],
  },
  {
    id: 'demo_creep_upg_2',
    path: [
      [14, 35],
      [13, 36],
      [14, 35],
    ],
    sayCycle: ['', '', 'demo.roomDemo.sayEnergyPlus15', '', 'demo.roomDemo.saySteady', ''],
    actionKind: 'upgradeController',
    actionTarget: [14, 37],
  },
  {
    id: 'demo_creep_builder_1',
    path: [
      [27, 27],
      [28, 27],
      [27, 27],
    ],
    sayCycle: ['demo.roomDemo.sayBuild', '', '', '68%', '', ''],
    actionKind: 'build',
    actionTarget: [28, 26],
  },
  {
    id: 'demo_creep_repair_1',
    path: [
      [30, 20],
      [30, 21],
      [30, 22],
      [30, 23],
      [30, 22],
      [30, 21],
    ],
    sayCycle: ['demo.roomDemo.sayRepairWall', '', '', '', '🔧 +800', ''],
    actionKind: 'repair',
    actionTarget: [31, 21],
  },
  {
    id: 'demo_creep_miner_1',
    path: [[38, 14]],
    sayCycle: ['demo.roomDemo.sayMineX', '', '', '', 'demo.roomDemo.sayHaulMineral', ''],
    actionKind: 'harvest',
    actionTarget: [39, 13],
  },
  {
    id: 'demo_creep_def_1',
    path: [
      [32, 21],
      [32, 22],
      [33, 22],
      [32, 22],
      [32, 21],
      [32, 20],
    ],
    sayCycle: ['demo.roomDemo.sayIntercept', '', 'demo.roomDemo.sayLock', '', '', ''],
    actionKind: 'rangedAttack',
  },
  {
    id: 'demo_creep_heal_1',
    path: [
      [31, 21],
      [31, 22],
      [31, 22],
      [31, 21],
      [31, 21],
      [31, 20],
    ],
    sayCycle: ['demo.roomDemo.sayHeal', '', '', '+480', '', ''],
    actionKind: 'heal',
  },
];

const INVADER_PATH: Array<[number, number]> = [
  [35, 21],
  [36, 21],
  [36, 22],
  [35, 22],
  [34, 22],
  [34, 21],
];

function makeBody(spec: Array<[string, number, string?]>): LiveRoomCreepBodyPart[] {
  const out: LiveRoomCreepBodyPart[] = [];
  for (const [type, count, boost] of spec) {
    for (let i = 0; i < count; i++) {
      out.push(boost ? {type, hits: 100, boost} : {type, hits: 100});
    }
  }
  return out;
}

export function buildDemoLiveTerrainEncoded(): string {
  const chars = new Array<string>(2500).fill('0');

  for (let y = 0; y < 50; y++) {
    for (let x = 0; x < 50; x++) {
      const idx = y * 50 + x;
      if (y === 0) {
        chars[idx] = x >= 21 && x <= 28 ? '0' : '1';
        continue;
      }
      if (y === 49) {
        chars[idx] = x >= 20 && x <= 27 ? '0' : '1';
        continue;
      }
      if (x === 0) {
        chars[idx] = y >= 20 && y <= 27 ? '0' : '1';
        continue;
      }
      if (x === 49) {
        chars[idx] = y >= 21 && y <= 28 ? '0' : '1';
        continue;
      }

      // Natural rock wall pockets around corners (strictly clear of bunker, sources, mineral, controller, skirmish zone)
      const inNwRock = Math.hypot((x - 5) / 3.8, (y - 5) / 3.6) < 1;
      const inNeRock = Math.hypot((x - 44) / 3.5, (y - 6) / 3.4) < 1;
      const inSwRock = Math.hypot((x - 6) / 3.6, (y - 43) / 3.5) < 1;
      const inSeRock = Math.hypot((x - 44) / 3.6, (y - 43) / 3.4) < 1;
      const inNorthRock = Math.hypot((x - 14) / 2.6, (y - 6) / 2.4) < 1;
      const inSouthRock = Math.hypot((x - 32) / 3.2, (y - 44) / 2.6) < 1;

      if (inNwRock || inNeRock || inSwRock || inSeRock || inNorthRock || inSouthRock) {
        chars[idx] = '1';
        continue;
      }

      // Organic swamp patches
      const inSwampW = Math.hypot((x - 7) / 3.2, (y - 30) / 3.8) < 1;
      const inSwampE = Math.hypot((x - 41) / 3.5, (y - 29) / 3.2) < 1;
      const inSwampN = Math.hypot((x - 34) / 3.0, (y - 7) / 2.4) < 1;
      const inSwampS = Math.hypot((x - 18) / 3.4, (y - 43) / 2.6) < 1;

      if (inSwampW || inSwampE || inSwampN || inSwampS) {
        chars[idx] = '2';
      }
    }
  }

  return chars.join('');
}

function buildDemoVisualString(
  roomName: string,
  tick: number,
  invaderPos: [number, number] | null,
  spawn1Remaining: number,
): string {
  const lines = [
    JSON.stringify({
      t: 't',
      x: 24,
      y: 15.2,
      text: t('demo.roomDemo.coreLabel', {roomName}),
      s: {color: '#60A5FA', font: 0.65, align: 'center', opacity: 0.9},
    }),
    spawn1Remaining && JSON.stringify({
      t: 't',
      x: 23,
      y: 20.1,
      text: t('demo.roomDemo.spawningLabel', {remaining: spawn1Remaining}),
      s: {color: '#FBBF24', font: 0.52, align: 'center', opacity: 0.92},
    }),
    invaderPos && JSON.stringify({
      t: 'c',
      x: invaderPos[0],
      y: invaderPos[1],
      s: {
        radius: 0.72,
        fill: 'transparent',
        stroke: '#FF453A',
        strokeWidth: 0.1,
        opacity: 0.85,
        lineStyle: 'dashed',
      },
    }),
    invaderPos && JSON.stringify({
      t: 't',
      x: invaderPos[0],
      y: invaderPos[1] - 0.95,
      text: t('demo.roomDemo.towerLock', {num: tick % 100}),
      s: {color: '#FF6961', font: 0.48, align: 'center', opacity: 0.9},
    }),
    JSON.stringify({
      t: 'r',
      x: 21.5,
      y: 20.5,
      w: 5,
      h: 6,
      s: {
        fill: 'transparent',
        stroke: '#38BDF8',
        strokeWidth: 0.08,
        opacity: 0.35,
        lineStyle: 'dashed',
      },
    }),
    // Controller upgrade range dashed box (intentionally duplicated to exercise same-frame dedup)
    JSON.stringify({
      t: 'r',
      x: 10.5,
      y: 33.5,
      w: 7,
      h: 7,
      s: {
        fill: 'transparent',
        stroke: '#94A3B8',
        strokeWidth: 0.2,
        opacity: 0.5,
        lineStyle: 'dashed',
      },
    }),
    JSON.stringify({
      t: 'r',
      x: 10.5,
      y: 33.5,
      w: 7,
      h: 7,
      s: {
        fill: 'transparent',
        stroke: '#94A3B8',
        strokeWidth: 0.2,
        opacity: 0.5,
        lineStyle: 'dashed',
      },
    }),
  ];
  return lines.filter(Boolean).join('\n');
}

export function createDemoLiveRoomSession(
  rawRoomName = 'W14N23',
  rawShard = 'shard0',
): DemoLiveRoomSession {
  const roomName = (rawRoomName || 'W14N23').trim().toUpperCase();
  const shard = (rawShard || 'shard0').trim() || 'shard0';
  const baseTick = 68_421_912;

  const objects: Record<string, LiveRoomObject> = {};
  const put = (obj: LiveRoomObject) => {
    objects[obj._id] = {room: roomName, ...obj};
  };

  // 1. Controller
  put({
    _id: 'demo_controller',
    type: 'controller',
    x: 14,
    y: 37,
    user: DEMO_USER_ID,
    level: 8,
    progress: 0,
    progressTotal: 0,
    downgradeTime: baseTick + 198_400,
    ...(shard === 'shard0' && roomName === 'W14N23' ? {safeMode: baseTick + 18_200} : {}),
    safeModeAvailable: 4,
    safeModeCooldown: baseTick - 10,
    sign: {
      user: DEMO_USER_ID,
      username: DEMO_USERNAME,
      text: t('demo.roomDemo.signText'),
      time: baseTick - 42_000,
    },
  });

  // 2. Energy Sources & Mineral & Extractor & Containers
  put({
    _id: 'demo_source_1',
    type: 'source',
    x: 10,
    y: 14,
    energy: 2_640,
    energyCapacity: 3_000,
    nextRegenerationTime: baseTick + 184,
  });
  put({
    _id: 'demo_source_2',
    type: 'source',
    x: 38,
    y: 36,
    energy: 2_190,
    energyCapacity: 3_000,
    nextRegenerationTime: baseTick + 142,
  });
  put({
    _id: 'demo_mineral_1',
    type: 'mineral',
    x: 39,
    y: 13,
    mineralType: 'X',
    mineralAmount: 48_200,
    density: 3,
  });
  put({
    _id: 'demo_extractor_1',
    type: 'extractor',
    x: 39,
    y: 13,
    user: DEMO_USER_ID,
    hits: 500,
    hitsMax: 500,
    cooldown: 3,
  });
  put({
    _id: 'demo_container_1',
    type: 'container',
    x: 11,
    y: 14,
    hits: 245_000,
    hitsMax: 250_000,
    store: {energy: 1_650},
    storeCapacity: 2_000,
    decayTime: baseTick + 3_200,
  });
  put({
    _id: 'demo_container_2',
    type: 'container',
    x: 37,
    y: 35,
    hits: 238_000,
    hitsMax: 250_000,
    store: {energy: 1_420},
    storeCapacity: 2_000,
    decayTime: baseTick + 2_900,
  });
  put({
    _id: 'demo_container_3',
    type: 'container',
    x: 38,
    y: 14,
    hits: 250_000,
    hitsMax: 250_000,
    store: {X: 1_180},
    storeCapacity: 2_000,
    decayTime: baseTick + 4_100,
  });

  // 3. 2 Spawns (with matching same-tile spawning creeps for Spawn1 & Spawn2)
  const spawn1Tpl = SPAWN_QUEUE_TEMPLATES[0];
  const spawn1Body = makeBody(spawn1Tpl.bodySpec);
  put({
    _id: 'demo_spawn_1',
    type: 'spawn',
    name: 'Spawn1',
    x: 23,
    y: 21,
    user: DEMO_USER_ID,
    hits: 5_000,
    hitsMax: 5_000,
    store: {energy: 300},
    storeCapacityResource: {energy: 300},
    spawning: {
      name: spawn1Tpl.name,
      needTime: spawn1Tpl.needTime,
      spawnTime: baseTick + 16,
      directions: [...spawn1Tpl.directions],
    },
  });
  put({
    _id: 'demo_spawning_creep_1',
    type: 'creep',
    name: spawn1Tpl.name,
    x: 23,
    y: 21,
    user: DEMO_USER_ID,
    spawning: true,
    hits: spawn1Body.length * 100,
    hitsMax: spawn1Body.length * 100,
    body: spawn1Body,
    store: {},
    storeCapacity: spawn1Tpl.storeCapacity,
  });

  const spawn2Tpl = SPAWN_QUEUE_TEMPLATES[1];
  const spawn2Body = makeBody(spawn2Tpl.bodySpec);
  put({
    _id: 'demo_spawn_2',
    type: 'spawn',
    name: 'Spawn2',
    x: 25,
    y: 21,
    user: DEMO_USER_ID,
    hits: 5_000,
    hitsMax: 5_000,
    store: {energy: 300},
    storeCapacityResource: {energy: 300},
    spawning: {
      name: spawn2Tpl.name,
      needTime: spawn2Tpl.needTime,
      spawnTime: baseTick + 9,
      directions: [...spawn2Tpl.directions],
    },
  });
  put({
    _id: 'demo_spawning_creep_2',
    type: 'creep',
    name: spawn2Tpl.name,
    x: 25,
    y: 21,
    user: DEMO_USER_ID,
    spawning: true,
    hits: spawn2Body.length * 100,
    hitsMax: spawn2Body.length * 100,
    body: spawn2Body,
    store: {},
    storeCapacity: spawn2Tpl.storeCapacity,
  });

  // 4. Storage, Terminal, Factory, Observer, PowerSpawn, Nuker
  put({
    _id: 'demo_storage',
    type: 'storage',
    x: 24,
    y: 25,
    user: DEMO_USER_ID,
    hits: 10_000,
    hitsMax: 10_000,
    store: {
      energy: 580_000,
      X: 28_500,
      G: 12_800,
      XGH2O: 4_853,
      XUH2O: 3_065,
      XUHO2: 2_100,
      XZH2O: 3_018,
      XLH2O: 6_400,
      XGHO2: 4_800,
      UH2O: 2_865,
      ZH2O: 2_765,
      KH2O: 2_119,
      oxidant: 4_699,
      purifier: 3_798,
      U: 3_879,
      utrium_bar: 3_200,
      ops: 5_400,
    },
    storeCapacity: 1_000_000,
  });
  put({
    _id: 'demo_terminal',
    type: 'terminal',
    x: 26,
    y: 25,
    user: DEMO_USER_ID,
    hits: 3_000,
    hitsMax: 3_000,
    store: {
      energy: 162_000,
      X: 6_000,
      XUH2O: 4_200,
      battery: 1_800,
    },
    storeCapacity: 300_000,
    cooldownTime: baseTick,
  });
  put({
    _id: 'demo_factory',
    type: 'factory',
    x: 22,
    y: 25,
    user: DEMO_USER_ID,
    hits: 1_000,
    hitsMax: 1_000,
    level: 3,
    cooldown: 0,
    store: {
      energy: 12_000,
      battery: 2_400,
      utrium_bar: 1_500,
      alloy: 640,
    },
    storeCapacity: 50_000,
  });
  put({
    _id: 'demo_power_spawn',
    type: 'powerSpawn',
    x: 25,
    y: 23,
    user: DEMO_USER_ID,
    hits: 5_000,
    hitsMax: 5_000,
    store: {energy: 4_600, power: 82},
    storeCapacityResource: {energy: 5_000, power: 100},
  });
  put({
    _id: 'demo_nuker',
    type: 'nuker',
    x: 22,
    y: 23,
    user: DEMO_USER_ID,
    hits: 1_000,
    hitsMax: 1_000,
    store: {energy: 300_000, G: 5_000},
    storeCapacityResource: {energy: 300_000, G: 5_000},
    cooldownTime: baseTick - 100,
  });
  put({
    _id: 'demo_observer',
    type: 'observer',
    x: 26,
    y: 23,
    user: DEMO_USER_ID,
    hits: 500,
    hitsMax: 500,
  });

  // 5. 3 Links
  const links: Array<[string, number, number, number]> = [
    ['demo_link_storage', 24, 26, 800],
    ['demo_link_ctrl', 15, 36, 720],
    ['demo_link_src1', 12, 15, 400],
  ];
  for (const [id, x, y, energy] of links) {
    put({
      _id: id,
      type: 'link',
      x,
      y,
      user: DEMO_USER_ID,
      hits: 1_000,
      hitsMax: 1_000,
      store: {energy},
      storeCapacityResource: {energy: 800},
      cooldown: 0,
    });
  }

  // 6. 6 Towers
  const towers: Array<[string, number, number, number, LiveRoomObject['actionLog']?]> = [
    ['demo_tower_1', 22, 22, 980],
    ['demo_tower_2', 26, 22, 960, {attack: {x: 35, y: 21}}],
    ['demo_tower_3', 22, 24, 990],
    ['demo_tower_4', 26, 24, 940, {attack: {x: 35, y: 21}}],
    ['demo_tower_5', 23, 26, 970],
    ['demo_tower_6', 25, 26, 950, {repair: {x: 31, y: 22}}],
  ];
  for (const [id, x, y, energy, actionLog] of towers) {
    put({
      _id: id,
      type: 'tower',
      x,
      y,
      user: DEMO_USER_ID,
      hits: 3_000,
      hitsMax: 3_000,
      store: {energy},
      storeCapacityResource: {energy: 1_000},
      ...(actionLog ? {actionLog} : {}),
    });
  }

  // 7. 6 Labs with official compounds
  const labs: Array<[string, number, number, string, number]> = [
    ['demo_lab_1', 20, 26, 'XLH2O', 2_800],
    ['demo_lab_2', 20, 27, 'XGHO2', 2_650],
    ['demo_lab_3', 21, 27, 'XUH2O', 2_400],
    ['demo_lab_4', 20, 28, 'G', 2_100],
    ['demo_lab_5', 21, 28, 'X', 2_900],
    ['demo_lab_6', 22, 28, 'XLHO2', 2_500],
  ];
  for (const [id, x, y, mineralType, mineralAmount] of labs) {
    put({
      _id: id,
      type: 'lab',
      x,
      y,
      user: DEMO_USER_ID,
      hits: 500,
      hitsMax: 500,
      mineralType,
      store: {energy: 2_000, [mineralType]: mineralAmount},
      storeCapacityResource: {energy: 2_000, [mineralType]: 3_000},
      cooldown: 0,
    });
  }

  // 8. 32 Extensions around bunker
  const extensionCoords: Array<[number, number]> = [
    // North wings
    [20, 17], [21, 17], [22, 17], [23, 17], [25, 17], [26, 17], [27, 17], [28, 17],
    [20, 18], [21, 18], [22, 18], [23, 18], [25, 18], [26, 18], [27, 18], [28, 18],
    // West wing
    [18, 20], [18, 21], [18, 22], [18, 23], [19, 20], [19, 21], [19, 22], [19, 23],
    // East wing
    [28, 20], [28, 21], [28, 22], [28, 23], [29, 20], [29, 21], [29, 22], [29, 23],
  ];
  extensionCoords.forEach(([x, y], idx) => {
    put({
      _id: `demo_ext_${idx + 1}`,
      type: 'extension',
      x,
      y,
      user: DEMO_USER_ID,
      hits: 1_000,
      hitsMax: 1_000,
      store: {energy: idx % 7 === 0 ? 150 : 200},
      storeCapacityResource: {energy: 200},
    });
  });

  // 9. Construction Site
  put({
    _id: 'demo_site_1',
    type: 'constructionSite',
    structureType: 'extension',
    x: 28,
    y: 26,
    user: DEMO_USER_ID,
    progress: 2_040,
    progressTotal: 3_000,
  });

  // 10. Roads network
  const roadSet = new Set<string>();
  const addRoadLine = (x1: number, y1: number, x2: number, y2: number) => {
    let cx = x1;
    let cy = y1;
    roadSet.add(`${cx},${cy}`);
    while (cx !== x2 || cy !== y2) {
      if (cx < x2) cx++;
      else if (cx > x2) cx--;
      if (cy < y2) cy++;
      else if (cy > y2) cy--;
      roadSet.add(`${cx},${cy}`);
    }
  };
  // Bunker inner perimeter
  addRoadLine(21, 19, 27, 19);
  addRoadLine(27, 19, 27, 27);
  addRoadLine(27, 27, 21, 27);
  addRoadLine(21, 27, 21, 19);
  // Central cross
  addRoadLine(24, 19, 24, 22);
  addRoadLine(22, 21, 26, 21);
  // Spokes to sources, controller, mineral, east defense
  addRoadLine(21, 20, 12, 15);
  addRoadLine(27, 25, 37, 35);
  addRoadLine(21, 27, 15, 36);
  addRoadLine(27, 19, 38, 14);
  addRoadLine(27, 22, 32, 22);

  let roadIdx = 0;
  for (const key of roadSet) {
    const [rx, ry] = key.split(',').map(Number);
    put({
      _id: `demo_road_${++roadIdx}`,
      type: 'road',
      x: rx,
      y: ry,
      hits: 5_000,
      hitsMax: 5_000,
      decayTime: baseTick + 680,
    });
  }

  // 11. Ramparts & Constructed Walls
  const rampartCoords: Array<[number, number, number]> = [
    // East defense line
    [31, 18, 13_400_000],
    [31, 19, 13_100_000],
    [31, 20, 12_800_000],
    [31, 21, 12_400_000],
    [31, 22, 12_500_000],
    [31, 23, 12_900_000],
    [31, 24, 13_200_000],
    [31, 25, 13_600_000],
    // Core structure shields
    [23, 21, 16_000_000],
    [25, 21, 16_000_000],
    [24, 23, 16_000_000],
    [24, 25, 18_500_000],
    [26, 25, 17_200_000],
    [26, 22, 15_400_000],
    [26, 24, 15_400_000],
  ];
  rampartCoords.forEach(([x, y, hits], idx) => {
    put({
      _id: `demo_rampart_${idx + 1}`,
      type: 'rampart',
      x,
      y,
      user: DEMO_USER_ID,
      hits,
      hitsMax: 300_000_000,
      isPublic: false,
      decayTime: baseTick + 85,
    });
  });

  const wallCoords: Array<[number, number]> = [
    [31, 16],
    [31, 17],
    [31, 26],
    [31, 27],
  ];
  wallCoords.forEach(([x, y], idx) => {
    put({
      _id: `demo_wall_${idx + 1}`,
      type: 'constructedWall',
      x,
      y,
      hits: 15_000_000,
      hitsMax: 300_000_000,
    });
  });

  // 12. Tombstone & Dropped Energy near skirmish
  put({
    _id: 'demo_tombstone_1',
    type: 'tombstone',
    x: 35,
    y: 23,
    decayTime: baseTick + 64,
    deathTime: baseTick - 36,
    creep: {id: 'dead_invader_0', name: 'invader_scout', user: DEMO_INVADER_ID},
    store: {energy: 180, XGH2O: 45},
  });
  put({
    _id: 'demo_dropped_energy_1',
    type: 'energy',
    x: 34,
    y: 24,
    resourceType: 'energy',
    amount: 420,
  });

  // 13. 12 Friendly Creeps
  const friendlyCreeps: LiveRoomObject[] = [
    {
      _id: 'demo_creep_harv_1',
      type: 'creep',
      name: 'harvester_1',
      x: 11,
      y: 14,
      user: DEMO_USER_ID,
      hits: 1_000,
      hitsMax: 1_000,
      ageTime: baseTick + 1_180,
      store: {energy: 50},
      storeCapacity: 100,
      body: makeBody([['work', 6], ['carry', 2], ['move', 3]]),
      actionLog: {harvest: {x: 10, y: 14}},
      say: {message: t('demo.roomDemo.sayHarvest'), isPublic: true},
    },
    {
      _id: 'demo_creep_harv_2',
      type: 'creep',
      name: 'harvester_2',
      x: 37,
      y: 35,
      user: DEMO_USER_ID,
      hits: 1_000,
      hitsMax: 1_000,
      ageTime: baseTick + 940,
      store: {energy: 80},
      storeCapacity: 100,
      body: makeBody([['work', 6], ['carry', 2], ['move', 3]]),
      actionLog: {harvest: {x: 38, y: 36}},
    },
    {
      _id: 'demo_creep_haul_1',
      type: 'creep',
      name: 'hauler_1',
      x: 16,
      y: 19,
      user: DEMO_USER_ID,
      hits: 1_600,
      hitsMax: 1_600,
      ageTime: baseTick + 1_020,
      store: {energy: 800},
      storeCapacity: 800,
      body: makeBody([['carry', 16], ['move', 8]]),
      say: {message: t('demo.roomDemo.sayHaul'), isPublic: true},
    },
    {
      _id: 'demo_creep_haul_2',
      type: 'creep',
      name: 'hauler_2',
      x: 31,
      y: 29,
      user: DEMO_USER_ID,
      hits: 1_600,
      hitsMax: 1_600,
      ageTime: baseTick + 870,
      store: {energy: 650},
      storeCapacity: 800,
      body: makeBody([['carry', 16], ['move', 8]]),
    },
    {
      _id: 'demo_creep_haul_3',
      type: 'creep',
      name: 'filler_1',
      x: 24,
      y: 22,
      user: DEMO_USER_ID,
      hits: 1_200,
      hitsMax: 1_200,
      ageTime: baseTick + 1_310,
      store: {energy: 400},
      storeCapacity: 600,
      body: makeBody([['carry', 12], ['move', 6]]),
      actionLog: {transferEnergy: {x: 26, y: 22}},
      say: {message: t('demo.roomDemo.sayRefillTower'), isPublic: true},
    },
    {
      _id: 'demo_creep_upg_1',
      type: 'creep',
      name: 'upgrader_1',
      x: 15,
      y: 36,
      user: DEMO_USER_ID,
      hits: 2_300,
      hitsMax: 2_300,
      ageTime: baseTick + 760,
      store: {energy: 150},
      storeCapacity: 200,
      body: makeBody([['work', 15, 'XGH2O'], ['carry', 4], ['move', 4]]),
      actionLog: {upgradeController: {x: 14, y: 37}},
      say: {message: t('demo.roomDemo.sayUpgrade'), isPublic: true},
    },
    {
      _id: 'demo_creep_upg_2',
      type: 'creep',
      name: 'upgrader_2',
      x: 14,
      y: 35,
      user: DEMO_USER_ID,
      hits: 1_800,
      hitsMax: 1_800,
      ageTime: baseTick + 1_110,
      store: {energy: 120},
      storeCapacity: 200,
      body: makeBody([['work', 10], ['carry', 4], ['move', 4]]),
      actionLog: {upgradeController: {x: 14, y: 37}},
    },
    {
      _id: 'demo_creep_builder_1',
      type: 'creep',
      name: 'builder_1',
      x: 27,
      y: 27,
      user: DEMO_USER_ID,
      hits: 1_800,
      hitsMax: 1_800,
      ageTime: baseTick + 890,
      store: {energy: 300},
      storeCapacity: 400,
      body: makeBody([['work', 8, 'XLH2O'], ['carry', 8], ['move', 8]]),
      actionLog: {build: {x: 28, y: 26}},
      say: {message: t('demo.roomDemo.sayBuild'), isPublic: true},
    },
    {
      _id: 'demo_creep_repair_1',
      type: 'creep',
      name: 'repairer_1',
      x: 30,
      y: 21,
      user: DEMO_USER_ID,
      hits: 2_000,
      hitsMax: 2_000,
      ageTime: baseTick + 980,
      store: {energy: 350},
      storeCapacity: 400,
      body: makeBody([['work', 10, 'XLH2O'], ['carry', 8], ['move', 6]]),
      actionLog: {repair: {x: 31, y: 21}},
      say: {message: t('demo.roomDemo.sayRepairWall'), isPublic: true},
    },
    {
      _id: 'demo_creep_miner_1',
      type: 'creep',
      name: 'mineral_1',
      x: 38,
      y: 14,
      user: DEMO_USER_ID,
      hits: 1_400,
      hitsMax: 1_400,
      ageTime: baseTick + 670,
      store: {X: 120},
      storeCapacity: 200,
      body: makeBody([['work', 10], ['carry', 4], ['move', 5]]),
      actionLog: {harvest: {x: 39, y: 13}},
    },
    {
      _id: 'demo_creep_def_1',
      type: 'creep',
      name: 'defender_1',
      x: 32,
      y: 21,
      user: DEMO_USER_ID,
      hits: 3_045,
      hitsMax: 3_200,
      ageTime: baseTick + 1_240,
      body: [
        {type: 'tough', hits: 0, boost: 'XGHO2'},
        {type: 'tough', hits: 45, boost: 'XGHO2'},
        ...makeBody([
          ['tough', 4, 'XGHO2'],
          ['attack', 10, 'XUH2O'],
          ['ranged_attack', 8, 'XKHO2'],
          ['move', 8, 'XZHO2'],
        ]),
      ],
      actionLog: {rangedAttack: {x: 35, y: 21}},
      say: {message: t('demo.roomDemo.sayIntercept'), isPublic: true},
    },
    {
      _id: 'demo_creep_heal_1',
      type: 'creep',
      name: 'healer_1',
      x: 31,
      y: 21,
      user: DEMO_USER_ID,
      hits: 2_400,
      hitsMax: 2_400,
      ageTime: baseTick + 1_210,
      body: makeBody([
        ['tough', 4, 'XGHO2'],
        ['heal', 12, 'XLHO2'],
        ['move', 8, 'XZHO2'],
      ]),
      actionLog: {heal: {x: 32, y: 21}},
      say: {message: t('demo.roomDemo.sayHeal'), isPublic: true},
    },
  ];
  for (const creep of friendlyCreeps) {
    put(creep);
  }

  put({
    _id: 'demo_operator', type: 'powerCreep', name: 'Operator', user: DEMO_USER_ID,
    x: 20, y: 23, hits: 1000, hitsMax: 1000, level: 0, store: {}, storeCapacity: 100,
  });

  // 14. 1 Hostile Invader
  put({
    _id: 'demo_invader_1',
    type: 'creep',
    name: 'invader_ranger_42',
    x: 35,
    y: 21,
    user: DEMO_INVADER_ID,
    hits: 2_560,
    hitsMax: 2_800,
    ageTime: baseTick + 920,
    body: [
      {type: 'tough', hits: 0},
      {type: 'tough', hits: 0},
      {type: 'tough', hits: 60},
      ...makeBody([
        ['tough', 1],
        ['ranged_attack', 10],
        ['heal', 4],
        ['move', 10],
      ]),
    ],
    actionLog: {rangedAttack: {x: 32, y: 21}},
  });

  const initialState: LiveRoomState = {
    gameTime: baseTick,
    objects,
    users: {
      [DEMO_USER_ID]: {
        _id: DEMO_USER_ID,
        username: DEMO_USERNAME,
        badge: {
          type: 14,
          color1: '#0A84FF',
          color2: '#30D158',
          color3: '#FFD60A',
          param: 36,
          flip: false,
        },
      },
      [DEMO_INVADER_ID]: {
        _id: DEMO_INVADER_ID,
        username: 'Invader',
        badge: null,
      },
    },
    flags: 'Rally1~4~10~34~22|Defense~1~6~32~20',
    visual: buildDemoVisualString(roomName, baseTick, [35, 21], 16),
    info: {mode: 'demo', roomName, shard, step: 0},
  };

  return {
    roomName,
    shard,
    terrainEncoded: buildDemoLiveTerrainEncoded(),
    state: initialState,
  };
}

export function stepDemoLiveRoomState(prevState: LiveRoomState): LiveRoomState {
  const prevTick = typeof prevState.gameTime === 'number' ? prevState.gameTime : 68_421_912;
  const nextTick = prevTick + 1;
  const step = Number(prevState.info?.step ?? 0) + 1;
  const roomName = typeof prevState.info?.roomName === 'string' ? prevState.info.roomName : 'W14N23';

  const objectPatches: Record<string, Record<string, unknown> | null> = {};

  // 1. Move hostile Invader & update its HP
  const invaderPos = INVADER_PATH[step % INVADER_PATH.length];
  const prevInvader = prevState.objects.demo_invader_1;
  const prevInvHits = typeof prevInvader?.hits === 'number' ? prevInvader.hits : 2_400;
  const nextInvHits = prevInvHits - 210;
  const fighting = !!prevInvader && nextInvHits > 0;

  // 2. Move friendly creeps along routes & compute beams
  let defenderPos: [number, number] = [32, 21];
  for (const spec of CREEP_ROUTES) {
    const pos = spec.path[step % spec.path.length];
    if (spec.id === 'demo_creep_def_1') {
      defenderPos = pos;
    }
  }

  for (const spec of CREEP_ROUTES) {
    const prevCreep = prevState.objects[spec.id];
    if (!prevCreep) continue;
    const pos = spec.path[step % spec.path.length];
    const patch: Record<string, unknown> = {
      x: pos[0],
      y: pos[1],
    };

    if (spec.sayCycle && spec.sayCycle.length > 0) {
      const msg = resolveSayToken(spec.sayCycle[step % spec.sayCycle.length]);
      patch.say = msg ? {message: msg, isPublic: true} : null;
    }

    if (spec.id === 'demo_creep_def_1') {
      // Simulate realistic front-row damage & healing via Screeps indexed body delta patch
      const part0Hits = step % 4 === 0 ? 0 : step % 4 === 1 ? 0 : step % 4 === 2 ? 25 : 0;
      const part1Hits = step % 4 === 0 ? 45 : step % 4 === 1 ? 28 : step % 4 === 2 ? 100 : 62;
      const nextHits = 3_000 + part0Hits + part1Hits;
      patch.hits = nextHits;
      patch.body = {
        '0': {hits: part0Hits},
        '1': {hits: part1Hits},
      };
      patch.actionLog = !fighting ? null : {
        rangedAttack: {x: invaderPos[0], y: invaderPos[1]},
      };
    } else if (spec.id === 'demo_creep_heal_1') {
      patch.actionLog = {
        heal: {x: defenderPos[0], y: defenderPos[1]},
      };
    } else if (spec.actionKind && spec.actionTarget) {
      if (spec.actionKind === 'transferEnergy') {
        const dist = Math.max(
          Math.abs(pos[0] - spec.actionTarget[0]),
          Math.abs(pos[1] - spec.actionTarget[1]),
        );
        patch.actionLog =
          dist <= 2 ? {[spec.actionKind]: {x: spec.actionTarget[0], y: spec.actionTarget[1]}} : null;
      } else {
        patch.actionLog = {
          [spec.actionKind]: {x: spec.actionTarget[0], y: spec.actionTarget[1]},
        };
      }
    }

    // Smoothly vary carried energy on working creeps so central energy yellow circle tweens visibly
    if (spec.id === 'demo_creep_haul_1') {
      const cap = 800;
      const phase = step % spec.path.length;
      const energy = phase < spec.path.length / 2 ? cap : Math.max(0, cap - (phase - 10) * 160);
      patch.store = {energy};
    } else if (spec.id === 'demo_creep_haul_2') {
      const cap = 800;
      const energy = [800, 640, 480, 320, 160, 0, 200, 450, 700][step % 9];
      patch.store = {energy: Math.min(cap, energy)};
    } else if (spec.id === 'demo_creep_haul_3') {
      const energy = [600, 420, 240, 80, 0, 260, 480, 600][step % 8];
      patch.store = {energy};
    } else if (spec.id === 'demo_creep_harv_1') {
      patch.store = {energy: [20, 50, 80, 100, 40, 70][step % 6]};
    } else if (spec.id === 'demo_creep_upg_1') {
      patch.store = {energy: [200, 155, 110, 65, 20, 180][step % 6]};
    }

    objectPatches[spec.id] = patch;
  }

  // Invader patch
  objectPatches.demo_invader_1 = !fighting ? null : {
    x: invaderPos[0],
    y: invaderPos[1],
    hits: nextInvHits,
    actionLog: {
      rangedAttack: {x: defenderPos[0], y: defenderPos[1]},
    },
  };

  // 3. Towers fire alternating orange-red attack beams & golden repair beam
  const t2Energy = Math.max(520, 960 - ((step * 10) % 240));
  const t4Energy = Math.max(540, 940 - ((step * 10) % 200));
  objectPatches.demo_tower_2 = {
    store: {energy: t2Energy},
    actionLog: !fighting ? null : {attack: {x: invaderPos[0], y: invaderPos[1]}},
  };
  objectPatches.demo_tower_4 = {
    store: {energy: t4Energy},
    actionLog: fighting && step % 2 === 0 ? {attack: {x: invaderPos[0], y: invaderPos[1]}} : null,
  };
  objectPatches.demo_tower_6 = {
    store: {energy: Math.max(600, 950 - ((step * 10) % 180))},
    actionLog: step % 2 === 1 ? {repair: {x: 31, y: 21 + (step % 3)}} : null,
  };

  // 4. Spawn1 & Spawn2 hatching countdown progression (looping smoothly with synced spawning creeps)
  const prevSpawn1 = prevState.objects.demo_spawn_1;
  const s1SpawnTime =
    isSpawnSpawningState(prevSpawn1?.spawning) && typeof prevSpawn1.spawning.spawnTime === 'number'
      ? prevSpawn1.spawning.spawnTime
      : nextTick + 16;
  let s1Remaining = s1SpawnTime - nextTick;
  if (s1Remaining <= 0) {
    const nextTpl = SPAWN_QUEUE_TEMPLATES[step % SPAWN_QUEUE_TEMPLATES.length];
    const nextBody = makeBody(nextTpl.bodySpec);
    s1Remaining = nextTpl.needTime;
    objectPatches.demo_spawn_1 = {
      spawning: {
        name: nextTpl.name,
        needTime: nextTpl.needTime,
        spawnTime: nextTick + nextTpl.needTime,
        directions: [...nextTpl.directions],
      },
    };
    objectPatches.demo_spawning_creep_1 = {
      type: 'creep',
      name: nextTpl.name,
      x: 23,
      y: 21,
      user: DEMO_USER_ID,
      spawning: true,
      hits: nextBody.length * 100,
      hitsMax: nextBody.length * 100,
      body: nextBody,
      storeCapacity: nextTpl.storeCapacity,
    };
  }

  const prevSpawn2 = prevState.objects.demo_spawn_2;
  const s2SpawnTime =
    isSpawnSpawningState(prevSpawn2?.spawning) && typeof prevSpawn2.spawning.spawnTime === 'number'
      ? prevSpawn2.spawning.spawnTime
      : nextTick + 9;
  if (s2SpawnTime - nextTick <= 0) {
    const nextTpl = SPAWN_QUEUE_TEMPLATES[(step + 2) % SPAWN_QUEUE_TEMPLATES.length];
    const nextBody = makeBody(nextTpl.bodySpec);
    objectPatches.demo_spawn_2 = {
      spawning: {
        name: nextTpl.name,
        needTime: nextTpl.needTime,
        spawnTime: nextTick + nextTpl.needTime,
        directions: [...nextTpl.directions],
      },
    };
    objectPatches.demo_spawning_creep_2 = {
      type: 'creep',
      name: nextTpl.name,
      x: 25,
      y: 21,
      user: DEMO_USER_ID,
      spawning: true,
      hits: nextBody.length * 100,
      hitsMax: nextBody.length * 100,
      body: nextBody,
      storeCapacity: nextTpl.storeCapacity,
    };
  }

  // 5. Energy source depletion & site progress & storage drift
  const prevSrc1 = prevState.objects.demo_source_1;
  const nextSrc1Energy =
    typeof prevSrc1?.energy === 'number' && prevSrc1.energy > 60 ? prevSrc1.energy - 12 : 3_000;
  objectPatches.demo_source_1 = {energy: nextSrc1Energy};

  const prevSite = prevState.objects.demo_site_1;
  const prevSiteProg = typeof prevSite?.progress === 'number' ? prevSite.progress : 2_040;
  const nextSiteProg = prevSiteProg >= 2_920 ? 1_200 : prevSiteProg + 40;
  if (prevSite) objectPatches.demo_site_1 = {progress: nextSiteProg};

  const prevStorageEnergy = Number(prevState.objects.demo_storage?.store?.energy ?? 580_000);
  objectPatches.demo_storage = {
    store: {
      energy: prevStorageEnergy + (step % 2 === 0 ? 180 : -120),
    },
  };

  // Fluctuate 1 extension energy so user sees live energy fill
  const activeExtIdx = (step % 8) + 1;
  objectPatches[`demo_ext_${activeExtIdx}`] = {
    store: {energy: step % 3 === 0 ? 140 : 200},
  };

  const visual = buildDemoVisualString(roomName, nextTick, fighting ? invaderPos : null, prevSpawn1 ? Math.max(1, s1Remaining) : 0);

  return applyRoomDelta(prevState, {
    gameTime: nextTick,
    objects: Object.fromEntries(Object.entries(objectPatches).filter(([id]) => prevState.objects[id])),
    visual,
    info: {step},
  });
}
