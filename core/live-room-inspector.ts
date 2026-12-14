import type {OfficialBadgeParams} from './badge.ts';
import {formatNumber, formatPercent, formatTicks} from './format.ts';
import {
  en,
  getActiveLocale,
  t,
  tDynamic,
  type SupportedLocale,
} from './i18n/index.ts';
import {
  findSpawningCreepForSpawn,
  type LiveRoomObject,
  type LiveRoomUser,
} from './live-room-state.ts';
import {getOperatorPowerById} from './power-creeps.ts';

export const CONTROLLER_LEVEL_PROGRESS_TOTAL: Readonly<Record<number, number>> = {
  1: 200,
  2: 45_000,
  3: 135_000,
  4: 405_000,
  5: 1_215_000,
  6: 3_645_000,
  7: 10_935_000,
};

const NON_STORE_RESOURCE_TYPES = new Set(['source', 'mineral', 'powerBank']);

const DISRUPTION_EFFECT_IDS = new Set([9, 10, 11, 15, 1002]);

function getMineralDensityDisplay(density: number, locale?: SupportedLocale): string {
  const opts = locale ? {lng: locale} : undefined;
  if (density >= 1 && density <= 4) {
    return tDynamic(`inspector.mineralDensity.d${density}`, opts);
  }
  return t('inspector.mineralDensity.fallback', {density, ...opts});
}

export const SCREEPS_DIRECTION_ARROWS: Readonly<Record<number, string>> = {
  1: '↑',
  2: '↗',
  3: '→',
  4: '↘',
  5: '↓',
  6: '↙',
  7: '←',
  8: '↖',
};

export function normalizeSpawnDirections(rawDirections: unknown): number[] {
  if (!Array.isArray(rawDirections)) return [];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const item of rawDirections) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 1 || item > 8) {
      continue;
    }
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

export function formatSpawnDirectionArrows(rawDirections: unknown): string[] {
  return normalizeSpawnDirections(rawDirections).map(dir => SCREEPS_DIRECTION_ARROWS[dir]);
}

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

const OBJECT_TYPE_KEYS = Object.keys(en.inspector.objectTypes).filter(k => k !== 'unknown');
const OBJECT_TYPE_KEY_SET = new Set<string>(OBJECT_TYPE_KEYS);

export const OBJECT_TYPE_LABELS: Record<string, string> = new Proxy<Record<string, string>>(
  {},
  {
    get(_target, prop) {
      if (typeof prop === 'string' && OBJECT_TYPE_KEY_SET.has(prop)) {
        return tDynamic(`inspector.objectTypes.${prop}`);
      }
      return undefined;
    },
    has(_target, prop) {
      return typeof prop === 'string' && OBJECT_TYPE_KEY_SET.has(prop);
    },
    ownKeys() {
      return [...OBJECT_TYPE_KEYS];
    },
    getOwnPropertyDescriptor(_target, prop) {
      if (typeof prop === 'string' && OBJECT_TYPE_KEY_SET.has(prop)) {
        return {
          configurable: true,
          enumerable: true,
          value: tDynamic(`inspector.objectTypes.${prop}`),
        };
      }
      return undefined;
    },
  },
);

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

export interface CreepBodyCategoryBoost {
  boost: string;
  count: number;
}

export interface CreepBodyCategorySummary {
  type: string;
  label: string;
  color: string;
  totalCount: number;
  activeCount: number;
  woundedCount: number;
  destroyedCount: number;
  hits: number;
  hitsMax: number;
  boosts: CreepBodyCategoryBoost[];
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
  categories: CreepBodyCategorySummary[];
  orderedParts: CreepBodyPartSlot[];
}

export type InspectTone = 'default' | 'accent' | 'success' | 'warning' | 'danger';

export interface InspectMetricRow {
  label: string;
  value: string;
  tone?: InspectTone;
}

export interface ObjectInspectHits {
  label: string;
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
  directions: number[];
  directionArrows: string[];
  body: CreepBodySummary | null;
}

export interface BuildObjectInspectContext {
  tileObjects?: readonly LiveRoomObject[];
}

export interface ObjectInspectProgress {
  label: string;
  current: number;
  total: number;
  percent: number;
  tone: InspectTone;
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
  progress?: ObjectInspectProgress;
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

function formatFallbackTypeLabel(rawType: string, locale?: SupportedLocale): string {
  const spaced = rawType
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  if (!spaced) return t('inspector.objectTypes.unknown', locale ? {lng: locale} : undefined);
  return spaced
    .split(/\s+/)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function getObjectTypeLabel(
  type: string | null | undefined,
  locale?: SupportedLocale,
): string {
  const opts = locale ? {lng: locale} : undefined;
  if (!type) return t('inspector.objectTypes.unknown', opts);
  if (OBJECT_TYPE_KEY_SET.has(type)) {
    return tDynamic(`inspector.objectTypes.${type}`, opts);
  }
  return formatFallbackTypeLabel(type, locale);
}

function formatPowerCodeEnglish(code: string): string {
  return code
    .replace(/^PWR_/, '')
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function resolveEffectDisplayName(effectId: number, locale?: SupportedLocale): string {
  const activeLocale = locale ?? getActiveLocale();
  const opts = {lng: activeLocale};
  if (effectId === 1001) {
    return t('inspector.specialEffects.invulnerability', opts);
  }
  if (effectId === 1002) {
    return t('inspector.specialEffects.collapseTimer', opts);
  }
  const powerMeta = getOperatorPowerById(effectId, activeLocale);
  if (powerMeta) {
    const englishName = formatPowerCodeEnglish(powerMeta.code);
    if (activeLocale === 'zh-Hans') {
      return `${powerMeta.name} (${englishName})`;
    }
    return powerMeta.name;
  }
  return t('inspector.specialEffects.unknownEffect', {id: effectId, ...opts});
}

function formatRemainingDurationMs(ms: number, locale?: SupportedLocale): string {
  const opts = locale ? {lng: locale} : undefined;
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) return t('inspector.duration.underOneMinute', opts);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0
      ? t('inspector.duration.daysHours', {days, hours, ...opts})
      : t('inspector.duration.days', {days, ...opts});
  }
  if (hours > 0) {
    return minutes > 0
      ? t('inspector.duration.hoursMinutes', {hours, minutes, ...opts})
      : t('inspector.duration.hours', {hours, ...opts});
  }
  return t('inspector.duration.minutes', {minutes, ...opts});
}

function summarizeTombstoneCreepBody(body: unknown, locale?: SupportedLocale): string | null {
  if (!Array.isArray(body) || body.length === 0) return null;
  const counts = new Map<string, number>();
  let total = 0;
  for (const item of body) {
    let partType: string | null = null;
    if (typeof item === 'string' && item.trim()) {
      partType = item.trim().toLowerCase();
    } else if (isPlainObject(item) && typeof item.type === 'string' && item.type.trim()) {
      partType = item.type.trim().toLowerCase();
    }
    if (!partType) continue;
    total += 1;
    counts.set(partType, (counts.get(partType) ?? 0) + 1);
  }
  if (total === 0) return null;
  const partsText = [...counts.entries()]
    .sort((a, b) => {
      const ia = CREEP_BODY_PART_ORDER.indexOf(a[0]);
      const ib = CREEP_BODY_PART_ORDER.indexOf(b[0]);
      const oa = ia === -1 ? 99 : ia;
      const ob = ib === -1 ? 99 : ib;
      if (oa !== ob) return oa - ob;
      return a[0].localeCompare(b[0]);
    })
    .map(([type, count]) => `${CREEP_BODY_PART_LABELS[type] ?? type.toUpperCase()}×${count}`)
    .join(' ');
  return t('inspector.bodyPartsSummary', {
    total,
    parts: partsText,
    ...(locale ? {lng: locale} : {}),
  });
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

export function getObjectDisplayTitle(obj: LiveRoomObject, locale?: SupportedLocale): string {
  const typeLabel = getObjectTypeLabel(obj.type, locale);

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
    return `${typeLabel} · ${getObjectTypeLabel(obj.structureType, locale)}`;
  }
  if ((obj.type === 'energy' || obj.type === 'resource') && typeof obj.resourceType === 'string') {
    return `${typeLabel} · ${obj.resourceType}`;
  }
  if (obj.type === 'tombstone') {
    const tombCreepName =
      (typeof obj.creepName === 'string' && obj.creepName.trim()) ||
      (typeof obj.creep?.name === 'string' && obj.creep.name.trim()) ||
      null;
    if (tombCreepName) {
      return `${typeLabel} · ${tombCreepName}`;
    }
  }
  if (obj.type === 'ruin') {
    const ruinStructType =
      (typeof obj.structure?.type === 'string' && obj.structure.type) ||
      (typeof obj.structureType === 'string' && obj.structureType) ||
      null;
    if (ruinStructType) {
      return `${typeLabel} · ${getObjectTypeLabel(ruinStructType, locale)}`;
    }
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
  // Natural sources, minerals, and powerBanks use dedicated status cards rather than
  // generic backpack inventory tables.
  if (NON_STORE_RESOURCE_TYPES.has(obj.type)) {
    return {used: 0, capacity: null, resources: []};
  }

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

const CREEP_BODY_BOOST_SPECS: Readonly<
  Record<string, {effectKey: string; value: string}>
> = {
  UH: {effectKey: 'attack', value: '+100%'},
  UH2O: {effectKey: 'attack', value: '+200%'},
  XUH2O: {effectKey: 'attack', value: '+300%'},
  UO: {effectKey: 'harvest', value: '+200%'},
  UHO2: {effectKey: 'harvest', value: '+400%'},
  XUHO2: {effectKey: 'harvest', value: '+600%'},
  KH: {effectKey: 'carry', value: '+100%'},
  KH2O: {effectKey: 'carry', value: '+200%'},
  XKH2O: {effectKey: 'carry', value: '+300%'},
  KO: {effectKey: 'ranged', value: '+100%'},
  KHO2: {effectKey: 'ranged', value: '+200%'},
  XKHO2: {effectKey: 'ranged', value: '+300%'},
  LH: {effectKey: 'buildRepair', value: '+50%'},
  LH2O: {effectKey: 'buildRepair', value: '+80%'},
  XLH2O: {effectKey: 'buildRepair', value: '+100%'},
  LO: {effectKey: 'heal', value: '+100%'},
  LHO2: {effectKey: 'heal', value: '+200%'},
  XLHO2: {effectKey: 'heal', value: '+300%'},
  ZH: {effectKey: 'dismantle', value: '+100%'},
  ZH2O: {effectKey: 'dismantle', value: '+200%'},
  XZH2O: {effectKey: 'dismantle', value: '+300%'},
  ZO: {effectKey: 'move', value: '+100%'},
  ZHO2: {effectKey: 'move', value: '+200%'},
  XZHO2: {effectKey: 'move', value: '+300%'},
  GH: {effectKey: 'upgrade', value: '+50%'},
  GH2O: {effectKey: 'upgrade', value: '+80%'},
  XGH2O: {effectKey: 'upgrade', value: '+100%'},
  GO: {effectKey: 'tough', value: '-30%'},
  GHO2: {effectKey: 'tough', value: '-50%'},
  XGHO2: {effectKey: 'tough', value: '-70%'},
};

/**
 * Return a concise localized effect hint for an official Screeps boost compound
 * (e.g. "+300% fatigue reduction" for XZHO2), or null for unknown boosts.
 */
export function getCreepBodyBoostHint(
  boost: string | null | undefined,
  locale?: SupportedLocale,
): string | null {
  if (!boost) return null;
  const spec = CREEP_BODY_BOOST_SPECS[boost.trim()];
  if (!spec) return null;
  const opts = locale ? {lng: locale} : undefined;
  return tDynamic(`components.inspectorSheet.bodyBoostEffects.${spec.effectKey}`, {
    value: spec.value,
    ...opts,
  });
}

/**
 * Group ordered creep body slots by part type strictly in the order each type
 * first appears from front to back (matching the left-to-right damage matrix).
 */
export function groupCreepBodyPartsInOrder(
  orderedParts: readonly CreepBodyPartSlot[],
): CreepBodyCategorySummary[] {
  if (!Array.isArray(orderedParts) || orderedParts.length === 0) return [];

  const grouped = new Map<
    string,
    {
      type: string;
      label: string;
      color: string;
      totalCount: number;
      activeCount: number;
      woundedCount: number;
      destroyedCount: number;
      hits: number;
      hitsMax: number;
      boostCounts: Map<string, number>;
    }
  >();

  for (const slot of orderedParts) {
    if (!slot || typeof slot.type !== 'string' || !slot.type) continue;
    let entry = grouped.get(slot.type);
    if (!entry) {
      entry = {
        type: slot.type,
        label: slot.label || CREEP_BODY_PART_LABELS[slot.type] || slot.type.toUpperCase(),
        color: slot.color || CREEP_BODY_PART_COLORS[slot.type] || '#94A3B8',
        totalCount: 0,
        activeCount: 0,
        woundedCount: 0,
        destroyedCount: 0,
        hits: 0,
        hitsMax: 0,
        boostCounts: new Map<string, number>(),
      };
      grouped.set(slot.type, entry);
    }

    const maxHits =
      typeof slot.maxHits === 'number' && Number.isFinite(slot.maxHits) && slot.maxHits > 0
        ? slot.maxHits
        : 100;
    const hits =
      typeof slot.hits === 'number' && Number.isFinite(slot.hits)
        ? Math.max(0, Math.min(maxHits, Math.round(slot.hits)))
        : maxHits;

    entry.totalCount += 1;
    entry.hits += hits;
    entry.hitsMax += maxHits;
    if (hits > 0) {
      entry.activeCount += 1;
      if (hits < maxHits) {
        entry.woundedCount += 1;
      }
    } else {
      entry.destroyedCount += 1;
    }

    const boostCode = typeof slot.boost === 'string' && slot.boost.trim() ? slot.boost.trim() : null;
    if (boostCode) {
      entry.boostCounts.set(boostCode, (entry.boostCounts.get(boostCode) ?? 0) + 1);
    }
  }

  return [...grouped.values()].map(entry => ({
    type: entry.type,
    label: entry.label,
    color: entry.color,
    totalCount: entry.totalCount,
    activeCount: entry.activeCount,
    woundedCount: entry.woundedCount,
    destroyedCount: entry.destroyedCount,
    hits: entry.hits,
    hitsMax: entry.hitsMax,
    boosts: [...entry.boostCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([boost, count]) => ({boost, count})),
  }));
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

  const categories = groupCreepBodyPartsInOrder(orderedParts);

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
    categories,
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
  nowMs: number = Date.now(),
  locale?: SupportedLocale,
  context?: BuildObjectInspectContext,
): ObjectInspectReport {
  const activeLocale = locale ?? getActiveLocale();
  const opts = {lng: activeLocale};
  const nowTick = finiteNumber(gameTime);
  const typeLabel = getObjectTypeLabel(obj.type, activeLocale);
  const title = getObjectDisplayTitle(obj, activeLocale);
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

  const hitsLabel =
    obj.type === 'creep' || obj.type === 'powerCreep'
      ? t('inspector.hits.hp', opts)
      : t('inspector.hits.integrity', opts);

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
    const directions = normalizeSpawnDirections(obj.spawning.directions);
    const directionArrows = formatSpawnDirectionArrows(directions);
    const spawningCreep =
      obj.type === 'spawn' ? findSpawningCreepForSpawn(obj, context?.tileObjects) : null;
    const spawningBody = spawningCreep ? summarizeCreepBody(spawningCreep.body) : null;
    spawning = {
      name: typeof obj.spawning.name === 'string' && obj.spawning.name ? obj.spawning.name : 'creep',
      remainingTicks,
      needTime,
      progressPercent,
      directions,
      directionArrows,
      body: spawningBody,
    };
  }

  const say =
    isPlainObject(obj.say) && typeof obj.say.message === 'string' && obj.say.message.trim()
      ? obj.say.message.trim()
      : null;

  const sections: InspectSection[] = [];
  let progress: ObjectInspectProgress | undefined;

  // 1. Base status section (only non-duplicated extra fields; omit card entirely when empty)
  const baseRows: InspectMetricRow[] = [];

  if (obj.type === 'rampart') {
    baseRows.push({
      label: t('inspector.fields.access', opts),
      value: obj.isPublic
        ? t('inspector.fields.publicAccess', opts)
        : t('inspector.fields.privateAccess', opts),
      tone: obj.isPublic ? 'accent' : 'default',
    });
  }

  const decayRemain = resolveTickDelta(obj.decayTime ?? obj.nextDecayTime, nowTick);
  if (decayRemain !== null && obj.type !== 'portal') {
    baseRows.push({
      label: t('inspector.fields.decayTimer', opts),
      value: formatTicks(decayRemain, activeLocale),
    });
  }

  const regenRemain =
    resolveTickDelta(obj.nextRegenerationTime, nowTick) ?? finiteNumber(obj.ticksToRegeneration);
  if (regenRemain !== null && obj.type !== 'source') {
    baseRows.push({
      label: t('inspector.fields.regenTimer', opts),
      value: formatTicks(regenRemain, activeLocale),
    });
  }

  const cooldownDirect = finiteNumber(obj.cooldown);
  const cooldownRemain = resolveTickDelta(obj.cooldownTime, nowTick);
  if (cooldownDirect !== null && cooldownDirect > 0) {
    baseRows.push({
      label: t('inspector.fields.cooldownLeft', opts),
      value: formatTicks(cooldownDirect, activeLocale),
      tone: 'warning',
    });
  } else if (cooldownRemain !== null && cooldownRemain > 0) {
    baseRows.push({
      label: t('inspector.fields.cooldownLeft', opts),
      value: formatTicks(cooldownRemain, activeLocale),
      tone: 'warning',
    });
  }

  if (obj.type === 'constructionSite') {
    const buildProgress = finiteNumber(obj.progress) ?? 0;
    const total = finiteNumber(obj.progressTotal) ?? 0;
    const pct = total > 0 ? (buildProgress / total) * 100 : 0;
    if (total > 0) {
      progress = {
        label: t('inspector.fields.buildProgress', opts),
        current: buildProgress,
        total,
        percent: Math.max(0, Math.min(100, pct)),
        tone: 'accent',
      };
    }
    baseRows.push({
      label: t('inspector.fields.targetStructure', opts),
      value: getObjectTypeLabel(
        typeof obj.structureType === 'string' ? obj.structureType : '',
        activeLocale,
      ),
    });
    baseRows.push({
      label: t('inspector.fields.buildProgress', opts),
      value: `${formatNumber(buildProgress, 'full', activeLocale)} / ${formatNumber(total, 'full', activeLocale)} (${formatPercent(pct)})`,
      tone: 'accent',
    });
  }

  if (baseRows.length > 0) {
    sections.push({id: 'base', title: t('inspector.sections.base', opts), rows: baseRows});
  }

  // 2. Spawning queue section (Spawn)
  // Active spawning is rendered via the dedicated embedded `report.spawning` panel to avoid duplicate cards.
  if (obj.type === 'spawn' && !spawning) {
    sections.push({
      id: 'spawning',
      title: t('inspector.sections.spawning', opts),
      rows: [
        {
          label: t('inspector.fields.spawnQueue', opts),
          value: t('inspector.fields.spawnIdle', opts),
          tone: 'success',
        },
      ],
    });
  }

  // 3. Controller section
  if (obj.type === 'controller') {
    const ctrlRows: InspectMetricRow[] = [];
    const level = finiteNumber(obj.level) ?? 0;
    ctrlRows.push({
      label: t('inspector.fields.rclLevel', opts),
      value: `RCL ${level}`,
      tone: level >= 8 ? 'success' : 'accent',
    });

    const ctrlProgress = finiteNumber(obj.progress) ?? 0;
    const progressTotal =
      finiteNumber(obj.progressTotal) ??
      (level >= 1 && level <= 7 ? CONTROLLER_LEVEL_PROGRESS_TOTAL[level] : 0) ??
      0;
    if (level >= 8) {
      ctrlRows.push({
        label: t('inspector.fields.upgradeProgress', opts),
        value: t('inspector.fields.maxRcl', opts),
        tone: 'success',
      });
    } else if (level >= 1 && progressTotal > 0) {
      const pct = (ctrlProgress / progressTotal) * 100;
      progress = {
        label: t('inspector.fields.upgradeProgress', opts),
        current: ctrlProgress,
        total: progressTotal,
        percent: Math.max(0, Math.min(100, pct)),
        tone: 'accent',
      };
      ctrlRows.push({
        label: t('inspector.fields.upgradeProgress', opts),
        value: `${formatNumber(ctrlProgress, 'full', activeLocale)} / ${formatNumber(progressTotal, 'full', activeLocale)} (${formatPercent(pct)})`,
        tone: 'accent',
      });
    }

    if (level > 0 || (typeof obj.user === 'string' && obj.user)) {
      ctrlRows.push({
        label: t('inspector.fields.powerStatus', opts),
        value: obj.isPowerEnabled
          ? t('inspector.fields.enabled', opts)
          : t('inspector.fields.disabled', opts),
        tone: obj.isPowerEnabled ? 'success' : 'default',
      });
    }

    const upgradeBlockedRemain = resolveTickDelta(obj.upgradeBlocked, nowTick);
    if (upgradeBlockedRemain !== null && upgradeBlockedRemain > 0) {
      ctrlRows.push({
        label: t('inspector.fields.upgradeBlocked', opts),
        value: formatTicks(upgradeBlockedRemain, activeLocale),
        tone: 'danger',
      });
    }

    const downgradeRemain = resolveTickDelta(obj.downgradeTime, nowTick);
    if (downgradeRemain !== null) {
      ctrlRows.push({
        label: t('inspector.fields.downgradeTimer', opts),
        value: formatTicks(downgradeRemain, activeLocale),
        tone: downgradeRemain < 10_000 ? 'danger' : 'default',
      });
    }

    const safeModeRemain = resolveTickDelta(obj.safeMode, nowTick);
    if (safeModeRemain !== null && safeModeRemain > 0) {
      ctrlRows.push({
        label: t('inspector.fields.safeModeActive', opts),
        value: formatTicks(safeModeRemain, activeLocale),
        tone: 'success',
      });
    }
    const safeModeAvail = finiteNumber(obj.safeModeAvailable);
    if (safeModeAvail !== null) {
      ctrlRows.push({
        label: t('inspector.fields.safeModeAvailable', opts),
        value: t('inspector.fields.safeModeCount', {count: safeModeAvail, ...opts}),
      });
    }
    const safeModeCd = resolveTickDelta(obj.safeModeCooldown, nowTick);
    if (safeModeCd !== null && safeModeCd > 0) {
      ctrlRows.push({
        label: t('inspector.fields.safeModeCooldown', opts),
        value: formatTicks(safeModeCd, activeLocale),
        tone: 'warning',
      });
    }

    if (obj.reservation) {
      const resUser =
        obj.reservation.username ||
        (obj.reservation.user && users[obj.reservation.user]?.username) ||
        obj.reservation.user ||
        t('inspector.fields.unknownPlayer', opts);
      const resRemain =
        resolveTickDelta(obj.reservation.endTime, nowTick) ??
        finiteNumber(obj.reservation.ticksToEnd);
      ctrlRows.push({
        label: t('inspector.fields.reservation', opts),
        value: `${resUser}${resRemain !== null ? ` · ${formatTicks(resRemain, activeLocale)}` : ''}`,
        tone: 'warning',
      });
    }

    if (obj.sign?.text) {
      const signer =
        obj.sign.username ||
        (obj.sign.user && users[obj.sign.user]?.username) ||
        '';
      ctrlRows.push({
        label: t('inspector.fields.controllerSign', opts),
        value: signer ? `${obj.sign.text} — ${signer}` : obj.sign.text,
      });
    }

    sections.push({
      id: 'controller',
      title: t('inspector.sections.controller', opts),
      rows: ctrlRows,
    });
  }

  // 4. Specialized structure / object sections
  if (obj.type === 'tower') {
    const energy = store.resources.find(r => r.type === 'energy')?.amount ?? 0;
    const cap = store.capacity ?? 1000;
    sections.push({
      id: 'tower',
      title: t('inspector.sections.tower', opts),
      rows: [
        {
          label: t('inspector.fields.currentEnergy', opts),
          value: `${formatNumber(energy, 'full', activeLocale)} / ${formatNumber(cap, 'full', activeLocale)}`,
          tone: energy < 200 ? 'danger' : energy < 500 ? 'warning' : 'success',
        },
        {
          label: t('inspector.fields.towerRange', opts),
          value: t('inspector.fields.towerRangeValue', opts),
        },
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
      title: t('inspector.sections.lab', opts),
      rows: [
        {
          label: t('inspector.fields.currentCompound', opts),
          value: mineral
            ? `${mineral} · ${formatNumber(mineralAmt, 'full', activeLocale)}`
            : t('inspector.fields.emptySlot', opts),
        },
        {
          label: t('inspector.fields.boostEnergy', opts),
          value: `${formatNumber(energyAmt, 'full', activeLocale)} / 2,000`,
        },
      ],
    });
  } else if (obj.type === 'factory') {
    const level = finiteNumber(obj.level);
    sections.push({
      id: 'factory',
      title: t('inspector.sections.factory', opts),
      rows: [
        {
          label: t('inspector.fields.factoryLevel', opts),
          value: level !== null ? `Lv.${level}` : t('inspector.fields.factoryUnpowered', opts),
          tone: level ? 'accent' : 'default',
        },
        {
          label: t('inspector.fields.storedResourceTypes', opts),
          value: t('inspector.fields.resourceTypeCount', {count: store.resources.length, ...opts}),
        },
      ],
    });
  } else if (obj.type === 'nuker') {
    const energy = store.resources.find(r => r.type === 'energy')?.amount ?? 0;
    const ghodium = store.resources.find(r => r.type === 'G')?.amount ?? 0;
    const ready = energy >= 300_000 && ghodium >= 5_000 && (cooldownRemain ?? 0) <= 0;
    sections.push({
      id: 'nuker',
      title: t('inspector.sections.nuker', opts),
      rows: [
        {
          label: t('inspector.fields.launchReady', opts),
          value: ready
            ? t('inspector.fields.ready', opts)
            : t('inspector.fields.chargingOrCooldown', opts),
          tone: ready ? 'success' : 'warning',
        },
        {
          label: t('inspector.fields.energyLoaded', opts),
          value: `${formatNumber(energy, 'full', activeLocale)} / 300,000`,
        },
        {
          label: 'Ghodium (G)',
          value: `${formatNumber(ghodium, 'full', activeLocale)} / 5,000`,
        },
      ],
    });
  } else if (obj.type === 'powerSpawn') {
    const power = store.resources.find(r => r.type === 'power')?.amount ?? 0;
    const energy = store.resources.find(r => r.type === 'energy')?.amount ?? 0;
    sections.push({
      id: 'powerSpawn',
      title: t('inspector.sections.powerSpawn', opts),
      rows: [
        {
          label: t('inspector.fields.powerStore', opts),
          value: `${formatNumber(power, 'full', activeLocale)} / 100`,
        },
        {
          label: t('inspector.fields.energyStore', opts),
          value: `${formatNumber(energy, 'full', activeLocale)} / 5,000`,
        },
      ],
    });
  } else if (obj.type === 'nuke') {
    const landRemain = resolveTickDelta(obj.landTime, nowTick);
    sections.push({
      id: 'nuke',
      title: t('inspector.sections.nuke', opts),
      rows: [
        {
          label: t('inspector.fields.launchRoom', opts),
          value:
            typeof obj.launchRoomName === 'string'
              ? obj.launchRoomName
              : t('inspector.fields.unknown', opts),
        },
        {
          label: t('inspector.fields.estimatedImpact', opts),
          value:
            landRemain !== null
              ? formatTicks(landRemain, activeLocale)
              : t('inspector.fields.unknown', opts),
          tone: 'danger',
        },
      ],
    });
  } else if (obj.type === 'source') {
    const srcEnergy = finiteNumber(obj.energy) ?? 0;
    const rawCap = finiteNumber(obj.energyCapacity);
    const srcCap = rawCap !== null && rawCap > 0 ? rawCap : 3000;
    const sourceRows: InspectMetricRow[] = [
      {
        label: t('inspector.fields.currentEnergy', opts),
        value: `${formatNumber(srcEnergy, 'full', activeLocale)} / ${formatNumber(srcCap, 'full', activeLocale)}`,
        tone: srcEnergy <= 0 ? 'warning' : 'success',
      },
    ];
    if (regenRemain !== null) {
      sourceRows.push({
        label: t('inspector.fields.regenTimer', opts),
        value: formatTicks(regenRemain, activeLocale),
      });
    }
    sections.push({
      id: 'source',
      title: t('inspector.sections.source', opts),
      rows: sourceRows,
    });
  } else if (obj.type === 'mineral') {
    const mineralRows: InspectMetricRow[] = [
      {
        label: t('inspector.fields.mineralType', opts),
        value:
          typeof obj.mineralType === 'string'
            ? obj.mineralType
            : t('inspector.fields.unknown', opts),
      },
      {
        label: t('inspector.fields.remainingAmount', opts),
        value: formatNumber(finiteNumber(obj.mineralAmount) ?? 0, 'full', activeLocale),
      },
    ];
    const density = finiteNumber(obj.density);
    if (density !== null && density > 0) {
      mineralRows.push({
        label: t('inspector.fields.mineralDensity', opts),
        value: getMineralDensityDisplay(density, activeLocale),
      });
    }
    sections.push({
      id: 'mineral',
      title: t('inspector.sections.mineral', opts),
      rows: mineralRows,
    });
  } else if (obj.type === 'deposit') {
    const depositRows: InspectMetricRow[] = [
      {
        label: t('inspector.fields.depositType', opts),
        value:
          typeof obj.depositType === 'string' && obj.depositType
            ? obj.depositType
            : t('inspector.fields.unknown', opts),
        tone: 'accent',
      },
    ];
    const harvested = finiteNumber(obj.harvested);
    if (harvested !== null) {
      depositRows.push({
        label: t('inspector.fields.totalHarvested', opts),
        value: formatNumber(harvested, 'full', activeLocale),
      });
    }
    const lastCooldown = finiteNumber(obj.lastCooldown);
    if (lastCooldown !== null) {
      depositRows.push({
        label: t('inspector.fields.lastCooldown', opts),
        value: formatTicks(lastCooldown, activeLocale),
        tone: lastCooldown >= 100 ? 'warning' : 'default',
      });
    }
    sections.push({
      id: 'deposit',
      title: t('inspector.sections.deposit', opts),
      rows: depositRows,
    });
  } else if (obj.type === 'keeperLair') {
    const nextSpawn =
      resolveTickDelta(obj.nextSpawnTime, nowTick) ?? finiteNumber(obj.ticksToSpawn);
    sections.push({
      id: 'keeperLair',
      title: t('inspector.sections.keeperLair', opts),
      rows: [
        {
          label: t('inspector.fields.nextSpawn', opts),
          value:
            nextSpawn !== null
              ? formatTicks(nextSpawn, activeLocale)
              : t('inspector.fields.spawnedOrIdle', opts),
          tone: nextSpawn !== null && nextSpawn <= 30 ? 'warning' : 'default',
        },
      ],
    });
  } else if (obj.type === 'invaderCore') {
    const coreLevel = finiteNumber(obj.level) ?? 0;
    const coreRows: InspectMetricRow[] = [
      {
        label: t('inspector.fields.coreType', opts),
        value:
          coreLevel === 0
            ? t('inspector.fields.claimCore', opts)
            : t('inspector.fields.strongholdCore', {level: coreLevel, ...opts}),
        tone: coreLevel > 0 ? 'danger' : 'warning',
      },
    ];
    const deployRemain = resolveTickDelta(obj.deployTime, nowTick);
    if (deployRemain !== null && deployRemain > 0) {
      coreRows.push({
        label: t('inspector.fields.deployShield', opts),
        value: formatTicks(deployRemain, activeLocale),
        tone: 'warning',
      });
    }
    if (spawning) {
      coreRows.push({
        label: t('inspector.fields.spawningNow', opts),
        value: `${spawning.name}${spawning.remainingTicks !== null ? ` · ${formatTicks(spawning.remainingTicks, activeLocale)}` : ''}`,
        tone: 'accent',
      });
    }
    sections.push({
      id: 'invaderCore',
      title: t('inspector.sections.invaderCore', opts),
      rows: coreRows,
    });
  } else if (obj.type === 'powerBank') {
    const powerAmt =
      finiteNumber(obj.power) ??
      (isPlainObject(obj.store) ? finiteNumber(obj.store.power) : null) ??
      0;
    sections.push({
      id: 'powerBank',
      title: t('inspector.sections.powerBank', opts),
      rows: [
        {
          label: t('inspector.fields.powerReserve', opts),
          value: `${formatNumber(powerAmt, 'full', activeLocale)} Power`,
          tone: 'accent',
        },
      ],
    });
  } else if (obj.type === 'portal') {
    const portalRows: InspectMetricRow[] = [];
    if (obj.destination) {
      const destX = finiteNumber(obj.destination.x);
      const destY = finiteNumber(obj.destination.y);
      const coordSuffix = destX !== null && destY !== null ? ` (${destX}, ${destY})` : '';
      const destText = obj.destination.shard
        ? `${obj.destination.shard} / ${obj.destination.room ?? ''}${coordSuffix}`.trim()
        : `${obj.destination.room ?? t('inspector.fields.unknownDestination', opts)}${coordSuffix}`;
      portalRows.push({
        label: t('inspector.fields.destination', opts),
        value: destText,
        tone: 'accent',
      });
    }
    const unstableTs = finiteNumber(obj.unstableDate);
    if (unstableTs !== null && unstableTs > nowMs) {
      portalRows.push({
        label: t('inspector.fields.unstableTimer', opts),
        value: t('inspector.fields.collapseApprox', {
          duration: formatRemainingDurationMs(unstableTs - nowMs, activeLocale),
          ...opts,
        }),
        tone: 'warning',
      });
    }
    if (decayRemain !== null) {
      portalRows.push({
        label: t('inspector.fields.collapseLeft', opts),
        value: formatTicks(decayRemain, activeLocale),
        tone: 'danger',
      });
    }
    if (portalRows.length > 0) {
      sections.push({
        id: 'portal',
        title: t('inspector.sections.portal', opts),
        rows: portalRows,
      });
    }
  } else if (obj.type === 'tombstone') {
    const tombRows: InspectMetricRow[] = [];
    const tombCreepName =
      (typeof obj.creepName === 'string' && obj.creepName.trim()) ||
      (typeof obj.creep?.name === 'string' && obj.creep.name.trim()) ||
      null;
    if (tombCreepName) {
      tombRows.push({label: t('inspector.fields.originalCreep', opts), value: tombCreepName});
    }
    const creepTtl = finiteNumber(obj.creepTicksToLive);
    if (creepTtl !== null) {
      tombRows.push({
        label: t('inspector.fields.ttlBeforeDeath', opts),
        value: formatTicks(creepTtl, activeLocale),
      });
    }
    const bodySpec = summarizeTombstoneCreepBody(obj.creepBody, activeLocale);
    if (bodySpec) {
      tombRows.push({label: t('inspector.fields.bodySpec', opts), value: bodySpec});
    }
    const saying = typeof obj.creepSaying === 'string' ? obj.creepSaying.trim() : '';
    if (saying) {
      tombRows.push({
        label: t('inspector.fields.lastWords', opts),
        value: t('inspector.fields.lastWordsQuoted', {text: saying, ...opts}),
        tone: 'accent',
      });
    }
    if (tombRows.length > 0) {
      sections.push({
        id: 'tombstone',
        title: t('inspector.sections.tombstone', opts),
        rows: tombRows,
      });
    }
  } else if (obj.type === 'ruin') {
    const ruinRows: InspectMetricRow[] = [];
    const ruinStructType =
      (typeof obj.structure?.type === 'string' && obj.structure.type) ||
      (typeof obj.structureType === 'string' && obj.structureType) ||
      null;
    if (ruinStructType) {
      ruinRows.push({
        label: t('inspector.fields.originalStructure', opts),
        value: getObjectTypeLabel(ruinStructType, activeLocale),
      });
    }
    const destroyTime = finiteNumber(obj.destroyTime);
    if (destroyTime !== null && nowTick !== null) {
      const elapsed = Math.max(0, Math.round(nowTick - destroyTime));
      ruinRows.push({
        label: t('inspector.fields.destroyedElapsed', opts),
        value: formatTicks(elapsed, activeLocale),
      });
    }
    if (ruinRows.length > 0) {
      sections.push({
        id: 'ruin',
        title: t('inspector.sections.ruin', opts),
        rows: ruinRows,
      });
    }
  } else if (obj.type === 'powerCreep') {
    const rawClass = typeof obj.className === 'string' && obj.className.trim() ? obj.className.trim() : 'operator';
    const classLabel = rawClass.charAt(0).toUpperCase() + rawClass.slice(1);
    const pcLevel = finiteNumber(obj.level) ?? 0;
    const pcRows: InspectMetricRow[] = [
      {
        label: t('inspector.fields.classAndLevel', opts),
        value: `${classLabel} · Lv.${pcLevel}`,
        tone: 'accent',
      },
    ];
    if (isPlainObject(obj.powers)) {
      const powerEntries = Object.entries(obj.powers)
        .map(([rawId, entry]) => {
          const id = Number(rawId);
          const skillLevel =
            typeof entry === 'number'
              ? finiteNumber(entry)
              : isPlainObject(entry)
                ? finiteNumber(entry.level)
                : null;
          const cdRemain = isPlainObject(entry)
            ? (resolveTickDelta(entry.cooldownTime, nowTick) ?? finiteNumber(entry.cooldown))
            : null;
          return {id, skillLevel, cdRemain};
        })
        .filter(item => Number.isFinite(item.id) && item.skillLevel !== null && item.skillLevel > 0)
        .sort((a, b) => a.id - b.id);

      for (const skill of powerEntries) {
        const meta = getOperatorPowerById(skill.id, activeLocale);
        const skillName = meta
          ? meta.name
          : t('inspector.fields.skillFallback', {id: skill.id, ...opts});
        const hasCd = skill.cdRemain !== null && skill.cdRemain > 0;
        pcRows.push({
          label: skillName,
          value: hasCd
            ? t('inspector.fields.skillCooldown', {
                level: skill.skillLevel,
                ticks: formatTicks(skill.cdRemain, activeLocale),
                ...opts,
              })
            : t('inspector.fields.skillReady', {level: skill.skillLevel, ...opts}),
          tone: hasCd ? 'warning' : 'success',
        });
      }
    }
    sections.push({
      id: 'powerCreep',
      title: t('inspector.sections.powerCreep', opts),
      rows: pcRows,
    });
  } else if (obj.type === 'terminalNode') {
    sections.push({
      id: 'terminalNode',
      title: t('inspector.sections.terminalNode', opts),
      rows: [
        {
          label: t('inspector.fields.nodeStatus', opts),
          value: obj.active
            ? t('inspector.fields.active', opts)
            : t('inspector.fields.inactive', opts),
          tone: obj.active ? 'success' : 'default',
        },
      ],
    });
  } else if (!(obj.type in OBJECT_TYPE_LABELS)) {
    const extraRows: InspectMetricRow[] = [];
    if (typeof obj.active === 'boolean') {
      extraRows.push({
        label: t('inspector.fields.status', opts),
        value: obj.active
          ? t('inspector.fields.active', opts)
          : t('inspector.fields.inactive', opts),
        tone: obj.active ? 'success' : 'default',
      });
    }
    const extraLevel = finiteNumber(obj.level);
    if (extraLevel !== null) {
      extraRows.push({label: t('inspector.fields.level', opts), value: `Lv.${extraLevel}`, tone: 'accent'});
    }
    const extraScore = finiteNumber(obj.score);
    if (extraScore !== null) {
      extraRows.push({
        label: t('inspector.fields.score', opts),
        value: formatNumber(extraScore, 'full', activeLocale),
        tone: 'accent',
      });
    }
    if (typeof obj.resourceType === 'string' && obj.resourceType) {
      extraRows.push({label: t('inspector.fields.resourceType', opts), value: obj.resourceType});
    }
    const extraProgress = finiteNumber(obj.progress);
    const extraTotal = finiteNumber(obj.progressTotal);
    if (extraProgress !== null && extraTotal !== null && extraTotal > 0) {
      extraRows.push({
        label: t('inspector.fields.progress', opts),
        value: `${formatNumber(extraProgress, 'full', activeLocale)} / ${formatNumber(extraTotal, 'full', activeLocale)}`,
      });
    }
    if (extraRows.length > 0) {
      sections.push({
        id: 'extra',
        title: t('inspector.sections.extra', opts),
        rows: extraRows,
      });
    }
  }

  // 5. Active power/room effects (applies to any structure, source, mineral, controller, etc.)
  const rawEffectsList: Array<{
    effect?: unknown;
    power?: unknown;
    level?: unknown;
    endTime?: unknown;
    ticksRemaining?: unknown;
  }> = Array.isArray(obj.effects)
    ? obj.effects
    : isPlainObject(obj.effects)
      ? Object.entries(obj.effects).map(([key, val]) =>
          isPlainObject(val)
            ? {effect: val.effect ?? val.power ?? Number(key), ...val}
            : {effect: Number(key)},
        )
      : [];

  if (rawEffectsList.length > 0) {
    const effectRows: InspectMetricRow[] = [];
    for (const item of rawEffectsList) {
      if (!isPlainObject(item)) continue;
      const effectId = finiteNumber(item.power ?? item.effect);
      if (effectId === null) continue;
      const endTime = finiteNumber(item.endTime);
      const ticksRemDirect = finiteNumber(item.ticksRemaining);

      let remainTicks: number | null = null;
      if (endTime !== null && nowTick !== null) {
        if (endTime <= nowTick) continue;
        remainTicks = Math.round(endTime - nowTick);
      } else if (ticksRemDirect !== null) {
        if (ticksRemDirect <= 0) continue;
        remainTicks = Math.round(ticksRemDirect);
      }

      const effLevel = finiteNumber(item.level);
      const effLabel = `${resolveEffectDisplayName(effectId, activeLocale)}${
        effLevel !== null && effLevel > 0 ? ` Lv.${effLevel}` : ''
      }`;
      effectRows.push({
        label: effLabel,
        value:
          remainTicks !== null
            ? formatTicks(remainTicks, activeLocale)
            : t('inspector.fields.effectActive', opts),
        tone: DISRUPTION_EFFECT_IDS.has(effectId) ? 'warning' : 'accent',
      });
    }

    if (effectRows.length > 0) {
      sections.push({
        id: 'effects',
        title: t('inspector.sections.effects', opts),
        rows: effectRows,
      });
    }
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
    ...(progress ? {progress} : {}),
    store,
    body,
    ttl,
    say,
    sections,
  };
}
