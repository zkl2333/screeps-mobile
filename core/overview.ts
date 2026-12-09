import {buildEmpireAlerts, type EmpireAlert} from './alerts.ts';
import type {OfficialBadgeParams} from './badge.ts';
import type {ScreepsApiClient, ScreepsMeResponse, ScreepsRoomOverviewResponse} from './screeps-api.ts';

const CONTROLLER_PROGRESS_TOTAL = [0, 200, 45_000, 135_000, 405_000, 1_215_000, 3_645_000, 10_935_000, 0];

export interface AccountSummary {
  id: string;
  username: string;
  gcl: number;
  power: number;
  money: number;
  cpu: number;
  badge?: OfficialBadgeParams | null;
  cpuShard: Record<string, number>;
}

export interface RoomSpawnSummary {
  name: string;
  spawning: string | null;
  remainingTicks: number;
}

export interface RoomSummary {
  name: string;
  shard: string;
  owned: boolean;
  rcl: number;
  progress: number;
  progressTotal: number;
  progressPercent: number;
  ticksToDowngrade: number | null;
  safeMode: number;
  safeModeAvailable: number;
  energyAvailable: number;
  energyCapacity: number;
  storedEnergy: number;
  storageEnergy: number;
  terminalEnergy: number;
  creeps: number;
  hostileCreeps: number;
  sources: number;
  constructionSites: number;
  towerCount: number;
  towerMinEnergy: number | null;
  towerTotalEnergy: number;
  rampartCount: number;
  minRampartHits: number | null;
  constructedWallCount: number;
  minWallHits: number | null;
  mineral: {type: string | null; amount: number} | null;
  spawns: RoomSpawnSummary[];
  structures: Record<string, number>;
  resources: Record<string, number>;
  officialStats: Record<string, number>;
  incomingNukes: {count: number; minLandingTicks: number | null};
  partial?: boolean;
}

export interface OverviewSnapshot {
  account: AccountSummary;
  shards: string[];
  shardInfos: Array<{name: string; tick?: number; users?: number}>;
  gameTime: number;
  shardTimes: Record<string, number>;
  defaultShard: string;
  rooms: RoomSummary[];
  alerts: EmpireAlert[];
  userOverviewTotals: Record<string, number>;
  collectedAt: string;
}

function getEnergy(object: Record<string, any>): number {
  return object.store?.energy ?? object.energy ?? 0;
}

function getEnergyCapacity(object: Record<string, any>): number {
  return object.storeCapacityResource?.energy ?? object.energyCapacity ?? 0;
}

export function sanitizeAccount(account: ScreepsMeResponse): AccountSummary {
  return {
    id: account._id,
    username: account.username || 'Commander',
    gcl: Number(account.gcl) || 0,
    power: Number(account.power) || 0,
    money: Number(account.money) || 0,
    cpu: Number(account.cpu) || 0,
    badge: account.badge && typeof account.badge === 'object' ? (account.badge as OfficialBadgeParams) : null,
    cpuShard: account.cpuShard && typeof account.cpuShard === 'object' ? account.cpuShard : {},
  };
}

export function summarizeRoom(
  name: string,
  shard: string,
  objects: Array<Record<string, any>>,
  userId: string,
  gameTime: number,
  officialStats: Record<string, number> = {},
): RoomSummary {
  const controller = objects.find(object => object.type === 'controller');
  const owned = controller?.user === userId;
  const structures: Record<string, number> = {};
  const resources: Record<string, number> = {};
  const spawns: RoomSpawnSummary[] = [];

  let energyAvailable = 0;
  let energyCapacity = 0;
  let storedEnergy = 0;
  let storageEnergy = 0;
  let terminalEnergy = 0;
  let creeps = 0;
  let hostileCreeps = 0;
  let sources = 0;
  let constructionSites = 0;
  let towerCount = 0;
  let towerMinEnergy: number | null = null;
  let towerTotalEnergy = 0;
  let rampartCount = 0;
  let minRampartHits: number | null = null;
  let constructedWallCount = 0;
  let minWallHits: number | null = null;
  let mineral: {type: string | null; amount: number} | null = null;
  let nukeCount = 0;
  let nukeMinLandingTicks: number | null = null;

  for (const object of objects) {
    const isOwn = object.user === userId;

    if ((object.type === 'spawn' || object.type === 'extension') && isOwn) {
      energyAvailable += getEnergy(object);
      energyCapacity += getEnergyCapacity(object);
    }

    if (
      [
        'spawn',
        'extension',
        'storage',
        'terminal',
        'container',
        'tower',
        'link',
        'factory',
        'lab',
        'observer',
        'powerSpawn',
        'nuker',
      ].includes(object.type)
    ) {
      structures[object.type] = (structures[object.type] || 0) + 1;
    }

    if (object.type === 'storage' || object.type === 'terminal') {
      for (const [resource, amount] of Object.entries(object.store || {})) {
        resources[resource] = (resources[resource] || 0) + Number(amount || 0);
      }
    }
    if (['storage', 'terminal', 'container'].includes(object.type)) {
      storedEnergy += getEnergy(object);
    }
    if (object.type === 'storage' && isOwn) storageEnergy += getEnergy(object);
    if (object.type === 'terminal' && isOwn) terminalEnergy += getEnergy(object);

    if (object.type === 'spawn' && isOwn) {
      spawns.push({
        name: object.name || 'Spawn',
        spawning: object.spawning?.name || null,
        remainingTicks: object.spawning ? Math.max(0, Number(object.spawning.spawnTime || 0) - gameTime) : 0,
      });
    }

    if (object.type === 'tower' && isOwn) {
      const energy = getEnergy(object);
      towerCount++;
      towerTotalEnergy += energy;
      towerMinEnergy = towerMinEnergy === null ? energy : Math.min(towerMinEnergy, energy);
    }

    if (object.type === 'rampart' && isOwn) {
      rampartCount++;
      const hits = Number(object.hits ?? 0);
      minRampartHits = minRampartHits === null ? hits : Math.min(minRampartHits, hits);
    }

    if (object.type === 'constructedWall') {
      constructedWallCount++;
      const hits = Number(object.hits ?? 0);
      minWallHits = minWallHits === null ? hits : Math.min(minWallHits, hits);
    }

    if (object.type === 'mineral' && !mineral) {
      mineral = {type: object.mineralType || null, amount: Number(object.mineralAmount ?? 0)};
    }

    if (object.type === 'nuke') {
      nukeCount++;
      if (Number.isFinite(Number(object.landTime))) {
        const landing = Math.max(0, Number(object.landTime) - gameTime);
        nukeMinLandingTicks = nukeMinLandingTicks === null ? landing : Math.min(nukeMinLandingTicks, landing);
      }
    }

    if (object.type === 'creep') {
      if (isOwn) creeps++;
      else hostileCreeps++;
    }
    if (object.type === 'source') sources++;
    if (object.type === 'constructionSite' && isOwn) constructionSites++;
  }

  const rcl = Number(controller?.level || 0);
  const progress = Number(controller?.progress || 0);
  const progressTotal = Number(controller?.progressTotal || CONTROLLER_PROGRESS_TOTAL[rcl] || 0);

  return {
    name,
    shard,
    owned,
    rcl,
    progress,
    progressTotal,
    progressPercent: progressTotal ? Math.round((progress / progressTotal) * 10_000) / 100 : 0,
    ticksToDowngrade: controller?.downgradeTime ? Math.max(0, Number(controller.downgradeTime) - gameTime) : null,
    safeMode: controller?.safeMode && controller.safeMode > gameTime ? controller.safeMode - gameTime : 0,
    safeModeAvailable: Number(controller?.safeModeAvailable || 0),
    energyAvailable,
    energyCapacity,
    storedEnergy,
    storageEnergy,
    terminalEnergy,
    creeps,
    hostileCreeps,
    sources,
    constructionSites,
    towerCount,
    towerMinEnergy,
    towerTotalEnergy,
    rampartCount,
    minRampartHits,
    constructedWallCount,
    minWallHits,
    mineral,
    spawns,
    structures,
    resources,
    officialStats,
    incomingNukes: {count: nukeCount, minLandingTicks: nukeMinLandingTicks},
  };
}

export function createPlaceholderRoomSummary(name: string, shard: string): RoomSummary {
  return {
    name,
    shard,
    owned: true,
    rcl: 0,
    progress: 0,
    progressTotal: 0,
    progressPercent: 0,
    ticksToDowngrade: null,
    safeMode: 0,
    safeModeAvailable: 0,
    energyAvailable: 0,
    energyCapacity: 0,
    storedEnergy: 0,
    storageEnergy: 0,
    terminalEnergy: 0,
    creeps: 0,
    hostileCreeps: 0,
    sources: 0,
    constructionSites: 0,
    towerCount: 0,
    towerMinEnergy: null,
    towerTotalEnergy: 0,
    rampartCount: 0,
    minRampartHits: null,
    constructedWallCount: 0,
    minWallHits: null,
    mineral: null,
    spawns: [],
    structures: {},
    resources: {},
    officialStats: {},
    incomingNukes: {count: 0, minLandingTicks: null},
    partial: true,
  };
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;

  async function runWorker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  }

  const workers = Array.from({length: Math.min(limit, Math.max(1, items.length))}, () => runWorker());
  await Promise.all(workers);
  return results;
}

export async function collectRoomDetail(
  api: Pick<ScreepsApiClient, 'getRoomObjects' | 'getRoomOverview'>,
  name: string,
  shard: string,
  userId: string,
  gameTime: number,
): Promise<RoomSummary> {
  const [objectPayload, overviewPayload] = await Promise.all([
    api.getRoomObjects(name, shard).catch(() => null),
    api.getRoomOverview(name, shard, 8).catch(() => null),
  ]);

  if (!objectPayload?.objects) {
    const base = createPlaceholderRoomSummary(name, shard);
    if (overviewPayload?.totals) {
      base.officialStats = overviewPayload.totals;
    }
    return base;
  }

  return summarizeRoom(
    name,
    shard,
    objectPayload.objects,
    userId,
    gameTime,
    overviewPayload?.totals || {},
  );
}

export async function collectOfficialOverview(
  api: Pick<
    ScreepsApiClient,
    'getMe' | 'getShardsInfo' | 'getUserRooms' | 'getUserOverview' | 'getGameTime' | 'getRoomObjects' | 'getRoomOverview'
  > &
    Partial<Pick<ScreepsApiClient, 'getExperimentalNukes' | 'getExperimentalPvp'>>,
  defaultShard = 'shard0',
): Promise<OverviewSnapshot> {
  const [accountPayload, shardsPayload, userOverviewPayload, nukesPayload, pvpPayload] = await Promise.all([
    api.getMe(),
    api.getShardsInfo().catch(() => null),
    api.getUserOverview(8, 'energyHarvested').catch(() => null),
    api.getExperimentalNukes?.().catch(() => null) ?? Promise.resolve(null),
    api.getExperimentalPvp?.(100).catch(() => null) ?? Promise.resolve(null),
  ]);

  const account = sanitizeAccount(accountPayload);
  const roomPayload = await api.getUserRooms(account.id);

  const shardInfos = Array.isArray(shardsPayload?.shards)
    ? shardsPayload.shards.filter((s): s is {name: string; tick?: number; users?: number} => Boolean(s?.name))
    : [];

  const shardSet = new Set<string>(shardInfos.map(s => s.name));
  const roomRefs: Array<{name: string; shard: string}> = [];

  if (roomPayload?.shards && typeof roomPayload.shards === 'object') {
    for (const [shard, roomNames] of Object.entries(roomPayload.shards)) {
      shardSet.add(shard);
      for (const name of roomNames || []) {
        roomRefs.push({name, shard});
      }
    }
  } else if (Array.isArray(roomPayload?.rooms)) {
    shardSet.add(defaultShard);
    for (const name of roomPayload.rooms) {
      roomRefs.push({name, shard: defaultShard});
    }
  }

  if (!shardSet.size && defaultShard) {
    shardSet.add(defaultShard);
  }
  const shards = [...shardSet];

  const activeShards = [...new Set([defaultShard, ...roomRefs.map(r => r.shard)])].filter(Boolean);
  const shardTimes: Record<string, number> = {};
  for (const info of shardInfos) {
    if (Number.isFinite(Number(info.tick))) {
      shardTimes[info.name] = Number(info.tick);
    }
  }

  await Promise.all(
    activeShards.map(async shard => {
      if (shardTimes[shard] !== undefined) return;
      const timePayload = await api.getGameTime(shard).catch(() => null);
      if (timePayload?.time !== undefined) {
        shardTimes[shard] = Number(timePayload.time);
      }
    }),
  );

  const primaryTick = shardTimes[defaultShard] ?? Object.values(shardTimes)[0] ?? 0;

  const rooms = await mapWithConcurrency(roomRefs, 4, ref =>
    collectRoomDetail(api, ref.name, ref.shard, account.id, shardTimes[ref.shard] ?? primaryTick),
  );

  const alerts = buildEmpireAlerts({
    rooms,
    shardTimes,
    nukes: nukesPayload?.nukes ?? null,
    pvp: pvpPayload?.pvp ?? null,
  });

  return {
    account,
    shards,
    shardInfos,
    gameTime: primaryTick,
    shardTimes,
    defaultShard,
    rooms,
    alerts,
    userOverviewTotals: (userOverviewPayload?.totals as Record<string, number>) || {},
    collectedAt: new Date().toISOString(),
  };
}

export function extractRoomOverviewStats(payload: ScreepsRoomOverviewResponse | null | undefined): Record<string, number> {
  if (!payload?.totals || typeof payload.totals !== 'object') return {};
  return payload.totals;
}
