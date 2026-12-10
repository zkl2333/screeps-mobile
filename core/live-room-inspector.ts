import type {OfficialBadgeParams} from './badge.ts';
import {formatNumber, formatPercent, formatTicks} from './format.ts';
import type {LiveRoomObject, LiveRoomUser} from './live-room-state.ts';

export const CREEP_BODY_PART_COLORS: Record<string, string> = {
  work: '#FFE56D',
  carry: '#777777',
  move: '#A9B7C6',
  attack: '#F93842',
  ranged_attack: '#5D80B2',
  heal: '#65FD62',
  claim: '#B99CFB',
  tough: '#FFFFFF',
};

export const CREEP_BODY_PART_LABELS: Record<string, string> = {
  work: 'WORK',
  carry: 'CARRY',
  move: 'MOVE',
  attack: 'ATTACK',
  ranged_attack: 'RANGED',
  heal: 'HEAL',
  claim: 'CLAIM',
  tough: 'TOUGH',
};

export const CREEP_BODY_PART_ORDER: readonly string[] = [
  'tough',
  'work',
  'carry',
  'attack',
  'ranged_attack',
  'heal',
  'claim',
  'move',
];

export const OBJECT_TYPE_LABELS: Record<string, string> = {
  spawn: '母巢',
  extension: '扩展',
  road: '道路',
  container: '容器',
  storage: '仓库',
  tower: '塔',
  rampart: '城墙',
  constructedWall: '建筑墙壁',
  link: 'Link',
  extractor: '矿机',
  lab: '实验室',
  terminal: '终端',
  observer: '观察者',
  factory: '工厂',
  powerSpawn: '超能母巢',
  nuker: '核弹发射井',
  nuke: '核弹',
  constructionSite: '建筑工地',
  controller: '控制器',
  source: '能量源',
  mineral: '矿物',
  deposit: '沉积物',
  keeperLair: '守卫巢穴',
  invaderCore: '入侵核心',
  powerBank: '超能宝库',
  tombstone: '墓碑',
  ruin: '废墟',
  flag: '旗帜',
  portal: '传送门',
  creep: 'creep',
  powerCreep: 'power creep',
  energy: '掉落能量',
  resource: '掉落资源',
};

export interface ObjectStoreResourceEntry {
  type: string;
  amount: number;
}

export interface ObjectStoreSummary {
  used: number;
  capacity: number | null;
  resources: ObjectStoreResourceEntry[];
}

export interface CreepBodyPartSummary {
  type: string;
  label: string;
  color: string;
  total: number;
  active: number;
  hits: number;
  maxHits: number;
  boosted: number;
  boostType: string | null;
}

export type CreepBodyPartSlotStatus = 'intact' | 'damaged' | 'destroyed';

export interface CreepBodyPartSlot {
  index: number;
  type: string;
  label: string;
  color: string;
  hits: number;
  maxHits: number;
  healthPercent: number;
  boost: string | null;
  status: CreepBodyPartSlotStatus;
}

export interface CreepBodySummary {
  totalParts: number;
  activeParts: number;
  damagedParts: number;
  woundedParts: number;
  destroyedParts: number;
  boostedParts: number;
  totalHits: number;
  maxHits: number;
  parts: CreepBodyPartSummary[];
  orderedParts: CreepBodyPartSlot[];
}

export type InspectTone = 'default' | 'accent' | 'success' | 'warning' | 'danger';

export interface InspectMetricRow {
  label: string;
  value: string;
  tone?: InspectTone;
}

export interface ObjectInspectHits {
  label: '血量' | '耐久';
  current: number;
  max: number | null;
  percent: number | null;
  tone: InspectTone;
}

export interface InspectSection {
  id: string;
  title: string;
  rows: InspectMetricRow[];
}

export interface ObjectInspectOwner {
  userId: string;
  username: string;
  isNpc: boolean;
  isMe: boolean;
  badge: OfficialBadgeParams | null;
}

export interface ObjectInspectSpawning {
  name: string;
  remainingTicks: number | null;
  needTime: number | null;
  progressPercent: number | null;
}

export interface ObjectInspectReport {
  id: string;
  type: string;
  typeLabel: string;
  title: string;
  x: number;
  y: number;
  hits: ObjectInspectHits | null;
  fatigue: number | null;
  owner: ObjectInspectOwner | null;
  spawning: ObjectInspectSpawning | null;
  store: ObjectStoreSummary;
  body: CreepBodySummary | null;
  ttl: number | null;
  say: string | null;
  sections: InspectSection[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function getObjectTypeLabel(type: string | null | undefined): string {
  if (!type) return '未知对象';
  return OBJECT_TYPE_LABELS[type] ?? type;
}

function findPrimaryLabMineral(obj: LiveRoomObject): string | null {
  if (typeof obj.mineralType === 'string' && obj.mineralType) {
    return obj.mineralType;
  }
  if (isPlainObject(obj.store)) {
    for (const [res, amt] of Object.entries(obj.store)) {
      if (res !== 'energy' && Number(amt) > 0) {
        return res;
      }
    }
  }
  return null;
}

export function getObjectDisplayTitle(obj: LiveRoomObject): string {
  const typeLabel = getObjectTypeLabel(obj.type);

  if (obj.name && typeof obj.name === 'string') {
    return `${typeLabel} · ${obj.name}`;
  }
  if (obj.type === 'controller') {
    const level = finiteNumber(obj.level);
    return level !== null ? `${typeLabel} · RCL ${level}` : typeLabel;
  }
  if (obj.type === 'lab') {
    const mineral = findPrimaryLabMineral(obj);
    return mineral ? `${typeLabel} · ${mineral}` : typeLabel;
  }
  if (obj.type === 'mineral' && typeof obj.mineralType === 'string' && obj.mineralType) {
    return `${typeLabel} · ${obj.mineralType}`;
  }
  if (obj.type === 'deposit' && typeof obj.depositType === 'string' && obj.depositType) {
    return `${typeLabel} · ${obj.depositType}`;
  }
  if (obj.type === 'constructionSite' && typeof obj.structureType === 'string' && obj.structureType) {
    return `${typeLabel} · ${getObjectTypeLabel(obj.structureType)}`;
  }
  if ((obj.type === 'energy' || obj.type === 'resource') && typeof obj.resourceType === 'string') {
    return `${typeLabel} · ${obj.resourceType}`;
  }
  if (obj.type === 'tombstone' && obj.creep?.name) {
    return `${typeLabel} · ${obj.creep.name}`;
  }
  if (obj.type === 'ruin' && obj.structure?.type) {
    return `${typeLabel} · ${getObjectTypeLabel(obj.structure.type)}`;
  }
  if (obj.type === 'factory' && finiteNumber(obj.level) !== null) {
    return `${typeLabel} · Lv.${finiteNumber(obj.level)}`;
  }
  if (obj.type === 'invaderCore' && finiteNumber(obj.level) !== null) {
    return `${typeLabel} · Lv.${finiteNumber(obj.level)}`;
  }

  return typeLabel;
}

export function summarizeObjectStore(obj: LiveRoomObject): ObjectStoreSummary {
  const map = new Map<string, number>();

  if (isPlainObject(obj.store)) {
    for (const [res, rawAmt] of Object.entries(obj.store)) {
      const amt = finiteNumber(rawAmt);
      if (amt !== null && amt > 0) {
        map.set(res, amt);
      }
    }
  } else {
    const legacyEnergy = finiteNumber(obj.energy);
    if (legacyEnergy !== null && legacyEnergy > 0) {
      map.set('energy', legacyEnergy);
    }
    const legacyMineralAmt = finiteNumber(obj.mineralAmount);
    if (
      legacyMineralAmt !== null &&
      legacyMineralAmt > 0 &&
      typeof obj.mineralType === 'string' &&
      obj.mineralType
    ) {
      map.set(obj.mineralType, legacyMineralAmt);
    }
    const legacyGhodium = finiteNumber(obj.ghodium);
    if (legacyGhodium !== null && legacyGhodium > 0) {
      map.set('G', legacyGhodium);
    }
    const legacyPower = finiteNumber(obj.power);
    if (legacyPower !== null && legacyPower > 0) {
      map.set('power', legacyPower);
    }
    const droppedAmt = finiteNumber(obj.amount);
    if (droppedAmt !== null && droppedAmt > 0) {
      const resType =
        typeof obj.resourceType === 'string' && obj.resourceType ? obj.resourceType : 'energy';
      map.set(resType, droppedAmt);
    }
  }

  const resources: ObjectStoreResourceEntry[] = [...map.entries()]
    .map(([type, amount]) => ({type, amount}))
    .sort((a, b) => {
      if (a.type === 'energy' && b.type !== 'energy') return -1;
      if (b.type === 'energy' && a.type !== 'energy') return 1;
      if (b.amount !== a.amount) return b.amount - a.amount;
      return a.type.localeCompare(b.type);
    });

  const used = resources.reduce((sum, item) => sum + item.amount, 0);

  let capacity: number | null = finiteNumber(obj.storeCapacity);
  if (capacity === null && isPlainObject(obj.storeCapacityResource)) {
    let total = 0;
    let found = false;
    for (const val of Object.values(obj.storeCapacityResource)) {
      const n = finiteNumber(val);
      if (n !== null && n > 0) {
        total += n;
        found = true;
      }
    }
    if (found) capacity = total;
  }
  if (capacity === null) {
    const energyCap = finiteNumber(obj.energyCapacity);
    const ghodiumCap = finiteNumber(obj.ghodiumCapacity);
    const powerCap = finiteNumber(obj.powerCapacity);
    if (energyCap !== null || ghodiumCap !== null || powerCap !== null) {
      capacity = (energyCap ?? 0) + (ghodiumCap ?? 0) + (powerCap ?? 0);
    }
  }

  return {used, capacity, resources};
}

export function summarizeCreepBody(body: unknown): CreepBodySummary | null {
  if (!Array.isArray(body) || body.length === 0) return null;

  const grouped = new Map<
    string,
    {
      total: number;
      active: number;
      hits: number;
      maxHits: number;
      boosted: number;
      boostTypes: Map<string, number>;
    }
  >();

  const orderedParts: CreepBodyPartSlot[] = [];
  let totalParts = 0;
  let activeParts = 0;
  let damagedParts = 0;
  let woundedParts = 0;
  let destroyedParts = 0;
  let boostedParts = 0;
  let totalHits = 0;
  let maxHits = 0;

  for (const part of body) {
    if (!isPlainObject(part) || typeof part.type !== 'string' || !part.type) continue;
    const partType = part.type;
    const rawHits = finiteNumber(part.hits);
    const partHits = Math.max(0, Math.min(100, rawHits !== null ? Math.round(rawHits) : 100));
    const partMaxHits = 100;
    const isActive = partHits > 0;
    const boost = typeof part.boost === 'string' && part.boost.trim() ? part.boost.trim() : null;
    const status: CreepBodyPartSlotStatus =
      partHits <= 0 ? 'destroyed' : partHits < partMaxHits ? 'damaged' : 'intact';

    orderedParts.push({
      index: totalParts,
      type: partType,
      label: CREEP_BODY_PART_LABELS[partType] ?? partType.toUpperCase(),
      color: CREEP_BODY_PART_COLORS[partType] ?? '#94A3B8',
      hits: partHits,
      maxHits: partMaxHits,
      healthPercent: Math.max(0, Math.min(100, (partHits / partMaxHits) * 100)),
      boost,
      status,
    });

    totalParts += 1;
    totalHits += partHits;
    maxHits += partMaxHits;
    if (isActive) activeParts += 1;
    if (partHits < partMaxHits) damagedParts += 1;
    if (status === 'damaged') woundedParts += 1;
    if (status === 'destroyed') destroyedParts += 1;
    if (boost) boostedParts += 1;

    let entry = grouped.get(partType);
    if (!entry) {
      entry = {total: 0, active: 0, hits: 0, maxHits: 0, boosted: 0, boostTypes: new Map()};
      grouped.set(partType, entry);
    }
    entry.total += 1;
    entry.hits += partHits;
    entry.maxHits += partMaxHits;
    if (isActive) entry.active += 1;
    if (boost) {
      entry.boosted += 1;
      entry.boostTypes.set(boost, (entry.boostTypes.get(boost) ?? 0) + 1);
    }
  }

  if (totalParts === 0) return null;

  const parts: CreepBodyPartSummary[] = [...grouped.entries()]
    .map(([type, info]) => {
      let dominantBoost: string | null = null;
      let maxBoostCount = 0;
      for (const [bType, count] of info.boostTypes.entries()) {
        if (count > maxBoostCount) {
          maxBoostCount = count;
          dominantBoost = bType;
        }
      }
      return {
        type,
        label: CREEP_BODY_PART_LABELS[type] ?? type.toUpperCase(),
        color: CREEP_BODY_PART_COLORS[type] ?? '#94A3B8',
        total: info.total,
        active: info.active,
        hits: info.hits,
        maxHits: info.maxHits,
        boosted: info.boosted,
        boostType: dominantBoost,
      };
    })
    .sort((a, b) => {
      const ia = CREEP_BODY_PART_ORDER.indexOf(a.type);
      const ib = CREEP_BODY_PART_ORDER.indexOf(b.type);
      const oa = ia === -1 ? 99 : ia;
      const ob = ib === -1 ? 99 : ib;
      if (oa !== ob) return oa - ob;
      return a.type.localeCompare(b.type);
    });

  return {
    totalParts,
    activeParts,
    damagedParts,
    woundedParts,
    destroyedParts,
    boostedParts,
    totalHits,
    maxHits,
    parts,
    orderedParts,
  };
}

function resolveOwner(
  obj: LiveRoomObject,
  users: Record<string, LiveRoomUser> | undefined,
  currentUserId: string | null | undefined,
): ObjectInspectOwner | null {
  const uid =
    (typeof obj.user === 'string' && obj.user ? obj.user : null) ??
    (typeof obj.reservation?.user === 'string' && obj.reservation.user ? obj.reservation.user : null) ??
    (typeof obj.creep?.user === 'string' && obj.creep.user ? obj.creep.user : null);

  if (!uid) return null;

  if (uid === '2') {
    return {
      userId: '2',
      username: 'Invader',
      isNpc: true,
      isMe: false,
      badge: null,
    };
  }
  if (uid === '3') {
    return {
      userId: '3',
      username: 'Source Keeper',
      isNpc: true,
      isMe: false,
      badge: null,
    };
  }

  const meta = isPlainObject(users) ? users[uid] : undefined;
  const username =
    (typeof meta?.username === 'string' && meta.username.trim()) ||
    (typeof obj.reservation?.username === 'string' && obj.reservation.username.trim()) ||
    uid;

  return {
    userId: uid,
    username,
    isNpc: false,
    isMe: Boolean(currentUserId && uid === currentUserId),
    badge: (meta?.badge && typeof meta.badge === 'object' ? meta.badge : null) as OfficialBadgeParams | null,
  };
}

function resolveTickDelta(targetTick: unknown, gameTime: number | null): number | null {
  const target = finiteNumber(targetTick);
  if (target === null || gameTime === null) return null;
  return Math.max(0, Math.round(target - gameTime));
}

export function buildObjectInspectSections(
  obj: LiveRoomObject,
  users: Record<string, LiveRoomUser> = {},
  gameTime: number | null = null,
  currentUserId: string | null = null,
): ObjectInspectReport {
  const nowTick = finiteNumber(gameTime);
  const typeLabel = getObjectTypeLabel(obj.type);
  const title = getObjectDisplayTitle(obj);
  const owner = resolveOwner(obj, users, currentUserId);
  const store = summarizeObjectStore(obj);
  const body = summarizeCreepBody(obj.body);

  const hitsCurrent = finiteNumber(obj.hits);
  const hitsMax = finiteNumber(obj.hitsMax);
  const hitsPercent =
    hitsCurrent !== null && hitsMax !== null && hitsMax > 0
      ? Math.max(0, Math.min(100, (hitsCurrent / hitsMax) * 100))
      : null;

  const resolveHitsTone = (): InspectTone => {
    if (hitsCurrent === null) return 'default';
    if (obj.type === 'rampart' || obj.type === 'constructedWall') {
      if (hitsCurrent < 50_000) return 'danger';
      if (hitsCurrent < 500_000) return 'warning';
      return 'success';
    }
    if (hitsPercent !== null) {
      if (hitsPercent < 35) return 'danger';
      if (hitsPercent < 75) return 'warning';
      return 'success';
    }
    return 'accent';
  };

  const hitsLabel: '血量' | '耐久' =
    obj.type === 'creep' || obj.type === 'powerCreep' ? '血量' : '耐久';

  const hits: ObjectInspectHits | null =
    hitsCurrent !== null
      ? {
          label: hitsLabel,
          current: hitsCurrent,
          max: hitsMax,
          percent: hitsPercent,
          tone: resolveHitsTone(),
        }
      : null;

  const fatigue =
    obj.type === 'creep' ? Math.max(0, Math.round(finiteNumber(obj.fatigue) ?? 0)) : null;

  const ttl = resolveTickDelta(obj.ageTime, nowTick);

  let spawning: ObjectInspectSpawning | null = null;
  if (isPlainObject(obj.spawning)) {
    const needTime = finiteNumber(obj.spawning.needTime);
    const remainingFromTick = resolveTickDelta(obj.spawning.spawnTime, nowTick);
    const remainingTicks =
      remainingFromTick !== null ? remainingFromTick : finiteNumber(obj.spawning.remainingTime);
    const progressPercent =
      needTime !== null && needTime > 0 && remainingTicks !== null
        ? Math.max(0, Math.min(100, ((needTime - remainingTicks) / needTime) * 100))
        : null;
    spawning = {
      name: typeof obj.spawning.name === 'string' && obj.spawning.name ? obj.spawning.name : 'creep',
      remainingTicks,
      needTime,
      progressPercent,
    };
  }

  const say =
    isPlainObject(obj.say) && typeof obj.say.message === 'string' && obj.say.message.trim()
      ? obj.say.message.trim()
      : null;

  const sections: InspectSection[] = [];

  // 1. Base status section (only non-duplicated extra fields; omit card entirely when empty)
  const baseRows: InspectMetricRow[] = [];

  if (obj.type === 'rampart') {
    baseRows.push({
      label: '通行权限',
      value: obj.isPublic ? '公开通行' : '仅己方通行',
      tone: obj.isPublic ? 'accent' : 'default',
    });
  }

  const decayRemain = resolveTickDelta(obj.decayTime, nowTick);
  if (decayRemain !== null) {
    baseRows.push({label: '衰减倒计时', value: formatTicks(decayRemain)});
  }

  const regenRemain = resolveTickDelta(obj.nextRegenerationTime, nowTick);
  if (regenRemain !== null) {
    baseRows.push({label: '再生倒计时', value: formatTicks(regenRemain)});
  }

  const cooldownDirect = finiteNumber(obj.cooldown);
  const cooldownRemain = resolveTickDelta(obj.cooldownTime, nowTick);
  if (cooldownDirect !== null && cooldownDirect > 0) {
    baseRows.push({label: '冷却剩余', value: formatTicks(cooldownDirect), tone: 'warning'});
  } else if (cooldownRemain !== null && cooldownRemain > 0) {
    baseRows.push({label: '冷却剩余', value: formatTicks(cooldownRemain), tone: 'warning'});
  }

  if (obj.type === 'constructionSite') {
    const progress = finiteNumber(obj.progress) ?? 0;
    const total = finiteNumber(obj.progressTotal) ?? 0;
    const pct = total > 0 ? (progress / total) * 100 : 0;
    baseRows.push({
      label: '目标建筑',
      value: getObjectTypeLabel(typeof obj.structureType === 'string' ? obj.structureType : ''),
    });
    baseRows.push({
      label: '建造进度',
      value: `${formatNumber(progress, 'full')} / ${formatNumber(total, 'full')} (${formatPercent(pct)})`,
      tone: 'accent',
    });
  }

  if (baseRows.length > 0) {
    sections.push({id: 'base', title: '基础状态', rows: baseRows});
  }

  // 2. Spawning queue section (Spawn)
  if (obj.type === 'spawn') {
    const spawnRows: InspectMetricRow[] = spawning
      ? [
          {label: '正在孵化', value: spawning.name, tone: 'accent'},
          {
            label: '剩余时间',
            value:
              spawning.remainingTicks !== null ? formatTicks(spawning.remainingTicks) : '进行中',
          },
          ...(spawning.needTime !== null
            ? [
                {
                  label: '总孵化耗时',
                  value: `${formatTicks(spawning.needTime)}${
                    spawning.progressPercent !== null
                      ? ` · ${formatPercent(spawning.progressPercent)}`
                      : ''
                  }`,
                },
              ]
            : []),
        ]
      : [{label: '孵化队列', value: '空闲待命', tone: 'success'}];
    sections.push({id: 'spawning', title: '孵化状态', rows: spawnRows});
  }

  // 3. Controller section
  if (obj.type === 'controller') {
    const ctrlRows: InspectMetricRow[] = [];
    const level = finiteNumber(obj.level) ?? 0;
    ctrlRows.push({label: 'RCL 等级', value: `RCL ${level}`, tone: level >= 8 ? 'success' : 'accent'});

    const progress = finiteNumber(obj.progress) ?? 0;
    const progressTotal = finiteNumber(obj.progressTotal) ?? 0;
    if (level >= 8) {
      ctrlRows.push({label: '升级进度', value: '已满级 (RCL 8)', tone: 'success'});
    } else if (progressTotal > 0) {
      const pct = (progress / progressTotal) * 100;
      ctrlRows.push({
        label: '升级进度',
        value: `${formatNumber(progress)} / ${formatNumber(progressTotal)} (${formatPercent(pct)})`,
      });
    }

    const downgradeRemain = resolveTickDelta(obj.downgradeTime, nowTick);
    if (downgradeRemain !== null) {
      ctrlRows.push({
        label: '降级倒计时',
        value: formatTicks(downgradeRemain),
        tone: downgradeRemain < 10_000 ? 'danger' : 'default',
      });
    }

    const safeModeRemain = resolveTickDelta(obj.safeMode, nowTick);
    if (safeModeRemain !== null && safeModeRemain > 0) {
      ctrlRows.push({label: '安全模式激活中', value: formatTicks(safeModeRemain), tone: 'success'});
    }
    const safeModeAvail = finiteNumber(obj.safeModeAvailable);
    if (safeModeAvail !== null) {
      ctrlRows.push({label: '可用安全模式', value: `${safeModeAvail} 次`});
    }
    const safeModeCd = resolveTickDelta(obj.safeModeCooldown, nowTick);
    if (safeModeCd !== null && safeModeCd > 0) {
      ctrlRows.push({label: '安全模式冷却', value: formatTicks(safeModeCd), tone: 'warning'});
    }

    if (obj.reservation) {
      const resUser =
        obj.reservation.username ||
        (obj.reservation.user && users[obj.reservation.user]?.username) ||
        obj.reservation.user ||
        '未知玩家';
      const resRemain =
        resolveTickDelta(obj.reservation.endTime, nowTick) ??
        finiteNumber(obj.reservation.ticksToEnd);
      ctrlRows.push({
        label: '预订状态',
        value: `${resUser}${resRemain !== null ? ` · ${formatTicks(resRemain)}` : ''}`,
        tone: 'warning',
      });
    }

    if (obj.sign?.text) {
      const signer =
        obj.sign.username ||
        (obj.sign.user && users[obj.sign.user]?.username) ||
        '';
      ctrlRows.push({
        label: '控制器签名',
        value: signer ? `${obj.sign.text} — ${signer}` : obj.sign.text,
      });
    }

    sections.push({id: 'controller', title: '控制器详情', rows: ctrlRows});
  }

  // 4. Specialized structure / object sections
  if (obj.type === 'tower') {
    const energy = store.resources.find(r => r.type === 'energy')?.amount ?? 0;
    const cap = store.capacity ?? 1000;
    sections.push({
      id: 'tower',
      title: '塔状态',
      rows: [
        {
          label: '当前能量',
          value: `${formatNumber(energy, 'full')} / ${formatNumber(cap, 'full')}`,
          tone: energy < 200 ? 'danger' : energy < 500 ? 'warning' : 'success',
        },
        {label: '最佳效能射程', value: '5 格内满额（最远 20 格线性衰减）'},
      ],
    });
  } else if (obj.type === 'lab') {
    const mineral = findPrimaryLabMineral(obj);
    const mineralAmt = mineral
      ? store.resources.find(r => r.type === mineral)?.amount ?? finiteNumber(obj.mineralAmount) ?? 0
      : 0;
    const energyAmt = store.resources.find(r => r.type === 'energy')?.amount ?? 0;
    sections.push({
      id: 'lab',
      title: '实验室状态',
      rows: [
        {label: '当前化合物', value: mineral ? `${mineral} · ${formatNumber(mineralAmt, 'full')}` : '空槽'},
        {label: '强化能量', value: `${formatNumber(energyAmt, 'full')} / 2,000`},
      ],
    });
  } else if (obj.type === 'factory') {
    const level = finiteNumber(obj.level);
    sections.push({
      id: 'factory',
      title: '工厂状态',
      rows: [
        {label: '工厂等级', value: level !== null ? `Lv.${level}` : 'Lv.0（未强化）', tone: level ? 'accent' : 'default'},
        {label: '已存资源种数', value: `${store.resources.length} 种`},
      ],
    });
  } else if (obj.type === 'nuker') {
    const energy = store.resources.find(r => r.type === 'energy')?.amount ?? 0;
    const ghodium = store.resources.find(r => r.type === 'G')?.amount ?? 0;
    const ready = energy >= 300_000 && ghodium >= 5_000 && (cooldownRemain ?? 0) <= 0;
    sections.push({
      id: 'nuker',
      title: '核弹发射井状态',
      rows: [
        {label: '发射就绪', value: ready ? '已就绪' : '充能/冷却中', tone: ready ? 'success' : 'warning'},
        {label: '能量装填', value: `${formatNumber(energy, 'full')} / 300,000`},
        {label: 'Ghodium (G)', value: `${formatNumber(ghodium, 'full')} / 5,000`},
      ],
    });
  } else if (obj.type === 'powerSpawn') {
    const power = store.resources.find(r => r.type === 'power')?.amount ?? 0;
    const energy = store.resources.find(r => r.type === 'energy')?.amount ?? 0;
    sections.push({
      id: 'powerSpawn',
      title: '超能母巢状态',
      rows: [
        {label: 'Power 储量', value: `${formatNumber(power, 'full')} / 100`},
        {label: '能量储量', value: `${formatNumber(energy, 'full')} / 5,000`},
      ],
    });
  } else if (obj.type === 'nuke') {
    const landRemain = resolveTickDelta(obj.landTime, nowTick);
    sections.push({
      id: 'nuke',
      title: '核弹落点',
      rows: [
        {label: '来源房间', value: typeof obj.launchRoomName === 'string' ? obj.launchRoomName : '未知'},
        {
          label: '预计着陆',
          value: landRemain !== null ? formatTicks(landRemain) : '未知',
          tone: 'danger',
        },
      ],
    });
  } else if (obj.type === 'mineral') {
    sections.push({
      id: 'mineral',
      title: '矿物储量',
      rows: [
        {label: '元素类型', value: typeof obj.mineralType === 'string' ? obj.mineralType : '未知'},
        {
          label: '剩余储量',
          value: formatNumber(finiteNumber(obj.mineralAmount) ?? 0, 'full'),
        },
      ],
    });
  } else if (obj.type === 'portal' && obj.destination) {
    const destText = obj.destination.shard
      ? `${obj.destination.shard} / ${obj.destination.room ?? ''}`
      : obj.destination.room ?? '未知目的地';
    sections.push({
      id: 'portal',
      title: '传送门目的地',
      rows: [{label: '目标位置', value: destText, tone: 'accent'}],
    });
  } else if (obj.type === 'tombstone' && obj.creep?.name) {
    sections.push({
      id: 'tombstone',
      title: '墓碑信息',
      rows: [{label: '原 creep', value: obj.creep.name}],
    });
  } else if (obj.type === 'ruin' && obj.structure?.type) {
    sections.push({
      id: 'ruin',
      title: '废墟信息',
      rows: [{label: '原建筑类型', value: getObjectTypeLabel(obj.structure.type)}],
    });
  }

  return {
    id: obj._id,
    type: obj.type,
    typeLabel,
    title,
    x: obj.x,
    y: obj.y,
    hits,
    fatigue,
    owner,
    spawning,
    store,
    body,
    ttl,
    say,
    sections,
  };
}
