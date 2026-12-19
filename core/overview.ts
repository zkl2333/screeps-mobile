import {TERMINAL_DEFAULT_CAPACITY} from './market.ts';
import type {OfficialBadgeParams} from './badge.ts';
import type {ScreepsApiClient, ScreepsMeResponse, ScreepsRoomOverviewResponse} from './screeps-api.ts';
import type {MiniMapCoord, RoomMiniMapOverlay} from './terrain.ts';

export type {MiniMapCoord, RoomMiniMapOverlay};

const CONTROLLER_PROGRESS_TOTAL = [0, 200, 45_000, 135_000, 405_000, 1_215_000, 3_645_000, 10_935_000, 0];

export interface AccountSummary {
  resources: Record<string, number>;
  id: string;
  username: string;
  gcl: number;
  power: number;
  money: number;
  cpu: number;
  badge?: OfficialBadgeParams | null;
  cpuShard: Record<string, number>;
  cpuShardUpdatedTime?: number;
}

export interface RoomSpawnSummary {
  name: string;
  spawning: string | null;
  remainingTicks: number;
}

export interface RoomTerminalSummary {
  id: string;
  store: Record<string, number>;
  storeCapacity: number;
  usedCapacity: number;
  freeCapacity: number;
  cooldownTime: number | null;
  cooldownTicks: number;
}

export interface RoomSummary {
  terminal: RoomTerminalSummary | null;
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
  miniMap?: RoomMiniMapOverlay;
  partial?: boolean;
}

export type OverviewRoomSummary = RoomSummary;

export interface ShardInfoSummary {
  name: string;
  tickDurationMs?: number;
  users?: number;
  rooms?: number;
  cpuLimit?: number;
  /** @deprecated `shards/info` 中的 `tick` 实为平均每 tick 耗时（毫秒），请使用 `tickDurationMs` */
  tick?: number;
}

export interface OverviewSnapshot {
  account: AccountSummary;
  shards: string[];
  shardInfos: ShardInfoSummary[];
  gameTime: number;
  shardTimes: Record<string, number>;
  defaultShard: string;
  rooms: RoomSummary[];
  userOverviewTotals: Record<string, number>;
  collectedAt: string;
}

function getEnergy(object: Record<string, any>): number {
  return object.store?.energy ?? object.energy ?? 0;
}

function getEnergyCapacity(object: Record<string, any>): number {
  return object.storeCapacityResource?.energy ?? object.energyCapacity ?? 0;
}

function resourceAmounts(raw: unknown, includeZero: boolean): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([, n]) =>
    Number.isFinite(n) && (includeZero ? n >= 0 : n > 0)));
}

export function sanitizeAccount(account: ScreepsMeResponse): AccountSummary {
  return {
    id: account._id,
    resources: resourceAmounts(account.resources, true),
    username: account.username || 'Commander',
    gcl: Number(account.gcl) || 0,
    power: Number(account.power) || 0,
    money: Number(account.money) || 0,
    cpu: Number(account.cpu) || 0,
    badge: account.badge && typeof account.badge === 'object' ? (account.badge as OfficialBadgeParams) : null,
    cpuShard: account.cpuShard && typeof account.cpuShard === 'object' ? account.cpuShard : {},
    cpuShardUpdatedTime:
      typeof account.cpuShardUpdatedTime === 'number' && Number.isFinite(account.cpuShardUpdatedTime)
        ? account.cpuShardUpdatedTime
        : undefined,
  };
}

export function patchOverviewAccountFromMe(
  snapshot: OverviewSnapshot | null,
  me: ScreepsMeResponse | null | undefined,
): OverviewSnapshot | null {
  if (!snapshot || !me || typeof me !== 'object') {
    return snapshot;
  }

  const snapId = typeof snapshot.account.id === 'string' ? snapshot.account.id.trim() : '';
  const meId = typeof me._id === 'string' ? me._id.trim() : '';
  if (snapId && meId) {
    if (snapId !== meId) return snapshot;
  } else {
    const snapName =
      typeof snapshot.account.username === 'string'
        ? snapshot.account.username.trim().toLowerCase()
        : '';
    const meName = typeof me.username === 'string' ? me.username.trim().toLowerCase() : '';
    if (snapName && meName && snapName !== meName) return snapshot;
  }

  const normalized = sanitizeAccount(me);
  const nextMoney = Number.isFinite(normalized.money) ? normalized.money : 0;

  return {
    ...snapshot,
    account: {
      ...snapshot.account,
      id: snapId || meId || snapshot.account.id,
      money: nextMoney,
      resources: normalized.resources,
      ...(typeof me.gcl === 'number' && Number.isFinite(me.gcl) ? {gcl: me.gcl} : {}),
      ...(typeof me.power === 'number' && Number.isFinite(me.power) ? {power: me.power} : {}),
      ...(typeof me.cpu === 'number' && Number.isFinite(me.cpu) ? {cpu: me.cpu} : {}),
    },
  };
}

const MINIMAP_STRUCTURE_TYPES = new Set([
  'extension',
  'storage',
  'terminal',
  'tower',
  'lab',
  'factory',
  'link',
  'container',
  'extractor',
  'observer',
  'powerSpawn',
  'nuker',
  'spawn',
]);

export function extractRoomMiniMap(
  objects: Array<Record<string, any>>,
  myUserId?: string,
): RoomMiniMapOverlay {
  const overlay: RoomMiniMapOverlay = {
    roads: [],
    walls: [],
    ramparts: [],
    structures: [],
    spawns: [],
    sources: [],
    minerals: [],
    controllers: [],
    creeps: [],
    hostiles: [],
  };

  if (!Array.isArray(objects) || objects.length === 0) return overlay;

  const seen = {
    roads: new Set<string>(),
    walls: new Set<string>(),
    ramparts: new Set<string>(),
    structures: new Set<string>(),
    spawns: new Set<string>(),
    sources: new Set<string>(),
    minerals: new Set<string>(),
    controllers: new Set<string>(),
    creeps: new Set<string>(),
    hostiles: new Set<string>(),
  };

  const pushCoord = (layer: keyof RoomMiniMapOverlay, x: number, y: number) => {
    const key = `${x},${y}`;
    if (seen[layer].has(key)) return;
    seen[layer].add(key);
    overlay[layer].push([x, y]);
  };

  for (const obj of objects) {
    if (!obj || typeof obj !== 'object') continue;
    const x = obj.x;
    const y = obj.y;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 49 || y < 0 || y > 49) {
      continue;
    }

    const type = obj.type;
    const owner = typeof obj.user === 'string' && obj.user ? obj.user : null;
    const isMineOrNeutral = !myUserId || !owner || owner === myUserId;

    if (type === 'road') {
      pushCoord('roads', x, y);
    } else if (type === 'constructedWall') {
      pushCoord('walls', x, y);
    } else if (type === 'rampart') {
      if (isMineOrNeutral) pushCoord('ramparts', x, y);
    } else if (type === 'source') {
      pushCoord('sources', x, y);
    } else if (type === 'mineral') {
      pushCoord('minerals', x, y);
    } else if (type === 'controller') {
      pushCoord('controllers', x, y);
    } else if (type === 'invaderCore') {
      pushCoord('hostiles', x, y);
    } else if (type === 'creep' || type === 'powerCreep') {
      const isFriendly = myUserId ? owner === myUserId : owner !== '2' && owner !== '3';
      pushCoord(isFriendly ? 'creeps' : 'hostiles', x, y);
    } else if (typeof type === 'string' && MINIMAP_STRUCTURE_TYPES.has(type) && isMineOrNeutral) {
      pushCoord('structures', x, y);
      if (type === 'spawn') {
        pushCoord('spawns', x, y);
      }
    }
  }

  return overlay;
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
  let terminal: RoomTerminalSummary | null = null;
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
    if (object.type === 'terminal' && isOwn) {
      const store = resourceAmounts(object.store, false);
      const energy = getEnergy(object);
      if (object.store?.energy === undefined && Number.isFinite(energy) && energy > 0) store.energy = energy;
      const capacity = Number(object.storeCapacity);
      const storeCapacity = capacity > 0 ? capacity : TERMINAL_DEFAULT_CAPACITY;
      const usedCapacity = Object.values(store).reduce((sum, n) => sum + n, 0);
      const cooldown = Number(object.cooldownTime);
      const cooldownTime = Number.isFinite(cooldown) && cooldown > 0 ? cooldown : null;
      terminal = {
        id: String(object._id || ''), store, storeCapacity, usedCapacity,
        freeCapacity: Math.max(0, storeCapacity - usedCapacity),
        cooldownTime,
        cooldownTicks: cooldownTime !== null && gameTime > 0 ? Math.max(0, cooldownTime - gameTime) : 0,
      };
    }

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
    terminal,
    terminalEnergy: terminal?.store.energy ?? 0,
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
    miniMap: extractRoomMiniMap(objects, userId),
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
    terminal: null,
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
  >,
  defaultShard = 'shard0',
): Promise<OverviewSnapshot> {
  const [accountPayload, shardsPayload, userOverviewPayload] = await Promise.all([
    api.getMe(),
    api.getShardsInfo().catch(() => null),
    api.getUserOverview(8, 'energyHarvested').catch(() => null),
  ]);

  const account = sanitizeAccount(accountPayload);
  const roomPayload = await api.getUserRooms(account.id);

  const rawShards = Array.isArray(shardsPayload?.shards) ? shardsPayload.shards : [];
  const shardInfos: ShardInfoSummary[] = rawShards
    .filter((s): s is NonNullable<typeof s> => Boolean(s?.name))
    .map(s => {
      const tickMs = Number(s.tick);
      const users = Number(s.users);
      const rooms = Number((s as Record<string, unknown>).rooms);
      const cpuLimit = Number((s as Record<string, unknown>).cpuLimit);
      return {
        name: String(s.name),
        ...(Number.isFinite(tickMs) && tickMs > 0 ? {tickDurationMs: tickMs, tick: tickMs} : {}),
        ...(Number.isFinite(users) && users >= 0 ? {users} : {}),
        ...(Number.isFinite(rooms) && rooms >= 0 ? {rooms} : {}),
        ...(Number.isFinite(cpuLimit) && cpuLimit >= 0 ? {cpuLimit} : {}),
      };
    });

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

  // Note: `/api/game/shards/info` returns `tick` as average tick duration in milliseconds
  // (e.g. 4329.19ms), NOT gameTime. Always query `/api/game/time?shard=<sh>` for real ticks.
  const shardsToQuery = [...new Set([...shards, defaultShard, ...roomRefs.map(r => r.shard)])].filter(
    Boolean,
  );
  const shardTimes: Record<string, number> = {};

  await mapWithConcurrency(shardsToQuery, 4, async shard => {
    const timePayload = await api.getGameTime(shard).catch(() => null);
    const parsedTime = Number(timePayload?.time);
    if (timePayload?.time !== undefined && Number.isFinite(parsedTime) && parsedTime >= 0) {
      shardTimes[shard] = Math.floor(parsedTime);
    }
  });

  const primaryTick = shardTimes[defaultShard] ?? Object.values(shardTimes)[0] ?? 0;

  const rooms = await mapWithConcurrency(roomRefs, 4, ref =>
    collectRoomDetail(api, ref.name, ref.shard, account.id, shardTimes[ref.shard] ?? primaryTick),
  );

  return {
    account,
    shards,
    shardInfos,
    gameTime: primaryTick,
    shardTimes,
    defaultShard,
    rooms,
    userOverviewTotals: (userOverviewPayload?.totals as Record<string, number>) || {},
    collectedAt: new Date().toISOString(),
  };
}

export function extractRoomOverviewStats(payload: ScreepsRoomOverviewResponse | null | undefined): Record<string, number> {
  if (!payload?.totals || typeof payload.totals !== 'object') return {};
  return payload.totals;
}
