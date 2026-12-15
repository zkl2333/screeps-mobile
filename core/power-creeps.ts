import type {OperatorPowerCode} from './i18n/glossary.ts';
import {t, tDynamic, type SupportedLocale} from './i18n/index.ts';
import type {ScreepsPowerCreepRaw} from './screeps-api.ts';

export type PowerSkillCategory = 'economy' | 'defense' | 'offense' | 'logistics';

export interface PowerCategoryMeta {
  id: PowerSkillCategory;
  label: string;
}

const POWER_CATEGORY_IDS: readonly PowerSkillCategory[] = [
  'economy',
  'defense',
  'offense',
  'logistics',
] as const;

export function getPowerCategoryMeta(locale?: SupportedLocale): PowerCategoryMeta[] {
  const opts = locale ? {lng: locale} : undefined;
  return POWER_CATEGORY_IDS.map(id => ({
    id,
    label: tDynamic(`powerCreeps.categories.${id}`, opts),
  }));
}

export const POWER_CATEGORY_META: ReadonlyArray<PowerCategoryMeta> = POWER_CATEGORY_IDS.map(id => ({
  id,
  get label() {
    return tDynamic(`powerCreeps.categories.${id}`);
  },
}));

const KNOWN_POWER_CREEP_CLASSES = new Set(['operator']);

/** Format a Power Creep class name for display in the requested locale. */
export function getPowerCreepClassLabel(
  className?: string | null,
  locale?: SupportedLocale,
): string {
  const raw = typeof className === 'string' && className.trim() ? className.trim() : 'operator';
  const normalized = raw.toLowerCase();
  if (KNOWN_POWER_CREEP_CLASSES.has(normalized)) {
    const opts = locale ? {lng: locale} : undefined;
    return tDynamic(`powerCreeps.classes.${normalized}`, opts);
  }
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export interface OperatorPowerMeta {
  id: number;
  code: OperatorPowerCode;
  name: string;
  nameZh: string;
  category: PowerSkillCategory;
  levels: readonly [number, number, number, number, number];
  cooldown: number;
  ops: number;
  duration: number | readonly [number, number, number, number, number] | null;
  effects: readonly [string, string, string, string, string];
  summary: string;
}

interface OperatorPowerSpec {
  id: number;
  code: OperatorPowerCode;
  category: PowerSkillCategory;
  levels: readonly [number, number, number, number, number];
  cooldown: number;
  ops: number;
  duration: number | readonly [number, number, number, number, number] | null;
}

const OPERATOR_POWER_SPECS: ReadonlyArray<OperatorPowerSpec> = [
  {id: 1, code: 'PWR_GENERATE_OPS', category: 'economy', levels: [0, 2, 7, 14, 22], cooldown: 50, ops: 0, duration: null},
  {id: 2, code: 'PWR_OPERATE_SPAWN', category: 'economy', levels: [0, 2, 7, 14, 22], cooldown: 300, ops: 100, duration: 1000},
  {id: 3, code: 'PWR_OPERATE_TOWER', category: 'defense', levels: [0, 2, 7, 14, 22], cooldown: 10, ops: 10, duration: 100},
  {id: 4, code: 'PWR_OPERATE_STORAGE', category: 'logistics', levels: [0, 2, 7, 14, 22], cooldown: 800, ops: 100, duration: 1000},
  {id: 5, code: 'PWR_OPERATE_LAB', category: 'economy', levels: [0, 2, 7, 14, 22], cooldown: 50, ops: 10, duration: 1000},
  {id: 6, code: 'PWR_OPERATE_EXTENSION', category: 'logistics', levels: [0, 2, 7, 14, 22], cooldown: 50, ops: 2, duration: null},
  {id: 7, code: 'PWR_OPERATE_OBSERVER', category: 'logistics', levels: [0, 2, 7, 14, 22], cooldown: 400, ops: 10, duration: [200, 400, 600, 800, 1000]},
  {id: 8, code: 'PWR_OPERATE_TERMINAL', category: 'logistics', levels: [0, 2, 7, 14, 22], cooldown: 500, ops: 100, duration: 1000},
  {id: 9, code: 'PWR_DISRUPT_SPAWN', category: 'offense', levels: [0, 2, 7, 14, 22], cooldown: 5, ops: 10, duration: [1, 2, 3, 4, 5]},
  {id: 10, code: 'PWR_DISRUPT_TOWER', category: 'offense', levels: [0, 2, 7, 14, 22], cooldown: 0, ops: 10, duration: 5},
  {id: 11, code: 'PWR_DISRUPT_SOURCE', category: 'offense', levels: [0, 2, 7, 14, 22], cooldown: 100, ops: 100, duration: [100, 200, 300, 400, 500]},
  {id: 12, code: 'PWR_SHIELD', category: 'defense', levels: [0, 2, 7, 14, 22], cooldown: 20, ops: 100, duration: 50},
  {id: 13, code: 'PWR_REGEN_SOURCE', category: 'economy', levels: [10, 11, 12, 14, 22], cooldown: 100, ops: 0, duration: 300},
  {id: 14, code: 'PWR_REGEN_MINERAL', category: 'economy', levels: [10, 11, 12, 14, 22], cooldown: 100, ops: 0, duration: 100},
  {id: 15, code: 'PWR_DISRUPT_TERMINAL', category: 'offense', levels: [20, 21, 22, 23, 24], cooldown: 8, ops: 50, duration: 10},
  {id: 16, code: 'PWR_OPERATE_POWER', category: 'economy', levels: [10, 11, 12, 14, 22], cooldown: 800, ops: 200, duration: 1000},
  {id: 17, code: 'PWR_FORTIFY', category: 'defense', levels: [0, 2, 7, 14, 22], cooldown: 5, ops: 5, duration: [1, 2, 3, 4, 5]},
  {id: 18, code: 'PWR_OPERATE_CONTROLLER', category: 'economy', levels: [20, 21, 22, 23, 24], cooldown: 800, ops: 200, duration: 1000},
  {id: 19, code: 'PWR_OPERATE_FACTORY', category: 'economy', levels: [0, 2, 7, 14, 22], cooldown: 800, ops: 100, duration: 1000},
];

function buildOperatorPowerMeta(
  spec: OperatorPowerSpec,
  locale?: SupportedLocale,
): OperatorPowerMeta {
  const opts = locale ? {lng: locale} : undefined;
  const keyBase = `powerCreeps.powers.p${spec.id}`;
  const localizedName = tDynamic(`${keyBase}.name`, opts);
  return {
    ...spec,
    name: localizedName,
    nameZh: localizedName,
    effects: [
      tDynamic(`${keyBase}.e1`, opts),
      tDynamic(`${keyBase}.e2`, opts),
      tDynamic(`${keyBase}.e3`, opts),
      tDynamic(`${keyBase}.e4`, opts),
      tDynamic(`${keyBase}.e5`, opts),
    ],
    summary: tDynamic(`${keyBase}.summary`, opts),
  };
}

export function getOperatorPowers(locale?: SupportedLocale): OperatorPowerMeta[] {
  return OPERATOR_POWER_SPECS.map(spec => buildOperatorPowerMeta(spec, locale));
}

export function getOperatorPowerById(
  id: number,
  locale?: SupportedLocale,
): OperatorPowerMeta | undefined {
  const spec = OPERATOR_POWER_SPECS.find(item => item.id === id);
  return spec ? buildOperatorPowerMeta(spec, locale) : undefined;
}

export const OPERATOR_POWERS: ReadonlyArray<OperatorPowerMeta> = OPERATOR_POWER_SPECS.map(spec => {
  const keyBase = `powerCreeps.powers.p${spec.id}`;
  return {
    id: spec.id,
    code: spec.code,
    category: spec.category,
    levels: spec.levels,
    cooldown: spec.cooldown,
    ops: spec.ops,
    duration: spec.duration,
    get name() {
      return tDynamic(`${keyBase}.name`);
    },
    get nameZh() {
      return tDynamic(`${keyBase}.name`);
    },
    get effects(): readonly [string, string, string, string, string] {
      return [
        tDynamic(`${keyBase}.e1`),
        tDynamic(`${keyBase}.e2`),
        tDynamic(`${keyBase}.e3`),
        tDynamic(`${keyBase}.e4`),
        tDynamic(`${keyBase}.e5`),
      ];
    },
    get summary() {
      return tDynamic(`${keyBase}.summary`);
    },
  };
});

export const OPERATOR_POWER_BY_ID: Readonly<Record<number, OperatorPowerMeta>> = Object.fromEntries(
  OPERATOR_POWERS.map(item => [item.id, item]),
);

export const POWER_CREEP_MAX_LEVEL = 25;
export const POWER_SKILL_MAX_LEVEL = 5;
export const POWER_CREEP_DELETE_DELAY_MS = 24 * 60 * 60 * 1000;

export type PowerCreepStatus = 'spawned' | 'cooldown' | 'deleting' | 'unspawned';

export interface PowerCreepSkillState {
  level: number;
  cooldown?: number;
}

export interface PowerCreepItem {
  id: string;
  name: string;
  className: string;
  level: number;
  hits: number;
  hitsMax: number;
  shard: string | null;
  room: string | null;
  x: number | null;
  y: number | null;
  ticksToLive: number | null;
  spawnCooldownTime: number | null;
  deleteTime: number | null;
  store: Record<string, number>;
  storeCapacity: number;
  ops: number;
  powers: Record<string, PowerCreepSkillState>;
  status: PowerCreepStatus;
}

export function calcUsedPowerLevels(creeps: ReadonlyArray<Pick<PowerCreepItem, 'level'>>): number {
  return creeps.reduce((sum, creep) => sum + 1 + Math.max(0, Math.floor(Number(creep.level) || 0)), 0);
}

export function calcFreePowerLevels(
  gplLevel: number,
  creeps: ReadonlyArray<Pick<PowerCreepItem, 'level'>>,
): number {
  const safeGpl = Math.max(0, Math.floor(Number(gplLevel) || 0));
  return Math.max(0, safeGpl - calcUsedPowerLevels(creeps));
}

function toOptionalEpochMs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.floor(value);
}

function toOptionalCoord(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return Math.floor(value);
}

export function normalizePowerCreep(
  raw: ScreepsPowerCreepRaw,
  nowMs = Date.now(),
): PowerCreepItem {
  const id = String(raw._id ?? '').trim() || `pc_${Math.random().toString(36).slice(2, 10)}`;
  const name = String(raw.name ?? 'Operator').trim() || 'Operator';
  const className = String(raw.className ?? 'operator').trim() || 'operator';

  const normalizedPowers: Record<string, PowerCreepSkillState> = {};
  let powerSum = 0;

  if (raw.powers && typeof raw.powers === 'object') {
    for (const [key, value] of Object.entries(raw.powers)) {
      if (typeof value === 'number') {
        const lvl = Math.max(0, Math.min(POWER_SKILL_MAX_LEVEL, Math.floor(value)));
        if (lvl > 0) {
          normalizedPowers[key] = {level: lvl};
          powerSum += lvl;
        }
      } else if (value && typeof value === 'object') {
        const lvl = Math.max(0, Math.min(POWER_SKILL_MAX_LEVEL, Math.floor(Number(value.level) || 0)));
        if (lvl > 0) {
          const cd =
            typeof value.cooldown === 'number' && Number.isFinite(value.cooldown)
              ? value.cooldown
              : typeof value.cooldownTime === 'number' && Number.isFinite(value.cooldownTime)
                ? value.cooldownTime
                : undefined;
          normalizedPowers[key] = cd !== undefined ? {level: lvl, cooldown: cd} : {level: lvl};
          powerSum += lvl;
        }
      }
    }
  }

  const rawLevel = typeof raw.level === 'number' && Number.isFinite(raw.level) ? Math.floor(raw.level) : powerSum;
  const level = Math.max(0, Math.min(POWER_CREEP_MAX_LEVEL, rawLevel));

  const hitsMax =
    typeof raw.hitsMax === 'number' && Number.isFinite(raw.hitsMax) && raw.hitsMax > 0
      ? Math.floor(raw.hitsMax)
      : (level + 1) * 1000;
  const hits =
    typeof raw.hits === 'number' && Number.isFinite(raw.hits) && raw.hits >= 0
      ? Math.min(hitsMax, Math.floor(raw.hits))
      : hitsMax;

  const store: Record<string, number> = {};
  if (raw.store && typeof raw.store === 'object') {
    for (const [res, amt] of Object.entries(raw.store)) {
      const n = Number(amt);
      if (Number.isFinite(n) && n > 0) {
        store[res] = Math.floor(n);
      }
    }
  }

  const storeCapacity =
    typeof raw.storeCapacity === 'number' && Number.isFinite(raw.storeCapacity) && raw.storeCapacity > 0
      ? Math.floor(raw.storeCapacity)
      : (level + 1) * 100;

  const shard = typeof raw.shard === 'string' && raw.shard.trim() ? raw.shard.trim() : null;
  const room = typeof raw.room === 'string' && raw.room.trim() ? raw.room.trim() : null;
  const x = toOptionalCoord(raw.x);
  const y = toOptionalCoord(raw.y);
  const ticksToLive =
    typeof raw.ticksToLive === 'number' && Number.isFinite(raw.ticksToLive) && raw.ticksToLive >= 0
      ? Math.floor(raw.ticksToLive)
      : null;

  const spawnCooldownTime = toOptionalEpochMs(raw.spawnCooldownTime);
  const deleteTime = toOptionalEpochMs(raw.deleteTime);

  let status: PowerCreepStatus = 'unspawned';
  if (shard) {
    status = 'spawned';
  } else if (deleteTime !== null && deleteTime > nowMs) {
    status = 'deleting';
  } else if (spawnCooldownTime !== null && spawnCooldownTime > nowMs) {
    status = 'cooldown';
  }

  return {
    id,
    name,
    className,
    level,
    hits,
    hitsMax,
    shard,
    room,
    x,
    y,
    ticksToLive,
    spawnCooldownTime,
    deleteTime,
    store,
    storeCapacity,
    ops: store.ops ?? 0,
    powers: normalizedPowers,
    status,
  };
}

const STATUS_SORT_ORDER: Record<PowerCreepStatus, number> = {
  spawned: 0,
  deleting: 1,
  cooldown: 2,
  unspawned: 3,
};

export function normalizePowerCreepsList(
  rawList: ReadonlyArray<ScreepsPowerCreepRaw> | null | undefined,
  nowMs = Date.now(),
): PowerCreepItem[] {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map(item => normalizePowerCreep(item, nowMs))
    .sort((a, b) => {
      const statusDiff = STATUS_SORT_ORDER[a.status] - STATUS_SORT_ORDER[b.status];
      if (statusDiff !== 0) return statusDiff;
      if (b.level !== a.level) return b.level - a.level;
      return a.name.localeCompare(b.name);
    });
}

export interface PowerUpgradeCheck {
  ok: boolean;
  reason?: string;
  nextLevel: number;
}

export function canUpgradePowerSkill(
  creep: Pick<PowerCreepItem, 'level' | 'powers'>,
  powerId: number,
  freePowerLevels: number,
  locale?: SupportedLocale,
): PowerUpgradeCheck {
  const opts = locale ? {lng: locale} : undefined;
  const meta = OPERATOR_POWER_BY_ID[powerId];
  if (!meta) {
    return {ok: false, reason: t('powerCreeps.validation.unknownSkill', opts), nextLevel: 1};
  }

  const currentSkillLevel = creep.powers[String(powerId)]?.level ?? 0;
  if (currentSkillLevel >= POWER_SKILL_MAX_LEVEL) {
    return {
      ok: false,
      reason: t('powerCreeps.validation.skillMaxLevel', opts),
      nextLevel: POWER_SKILL_MAX_LEVEL,
    };
  }

  const nextLevel = currentSkillLevel + 1;

  if (creep.level >= POWER_CREEP_MAX_LEVEL) {
    return {ok: false, reason: t('powerCreeps.validation.creepMaxLevel', opts), nextLevel};
  }

  if (freePowerLevels < 1) {
    return {ok: false, reason: t('powerCreeps.validation.noFreeGpl', opts), nextLevel};
  }

  const requiredCreepLevel = meta.levels[nextLevel - 1];
  if (creep.level < requiredCreepLevel) {
    return {
      ok: false,
      reason: t('powerCreeps.validation.requiresCreepLevel', {level: requiredCreepLevel, ...opts}),
      nextLevel,
    };
  }

  return {ok: true, nextLevel};
}

export function buildUpgradePowersPayload(
  creep: Pick<PowerCreepItem, 'powers'>,
  powerId: number,
): Record<string, number> {
  const payload: Record<string, number> = {};
  for (const [key, state] of Object.entries(creep.powers)) {
    const lvl = Math.max(0, Math.min(POWER_SKILL_MAX_LEVEL, Math.floor(Number(state?.level) || 0)));
    if (lvl > 0) {
      payload[key] = lvl;
    }
  }
  const key = String(powerId);
  const current = payload[key] ?? 0;
  payload[key] = Math.min(POWER_SKILL_MAX_LEVEL, current + 1);
  return payload;
}

export interface PowerCreepNameValidation {
  ok: boolean;
  error?: string;
  value?: string;
}

export function validatePowerCreepName(
  name: string,
  existingCreeps: ReadonlyArray<Pick<PowerCreepItem, 'id' | 'name'>>,
  ignoreId?: string,
  locale?: SupportedLocale,
): PowerCreepNameValidation {
  const opts = locale ? {lng: locale} : undefined;
  const trimmed = String(name ?? '').trim();
  if (!trimmed) {
    return {ok: false, error: t('powerCreeps.validation.emptyName', opts)};
  }
  if (trimmed.length > 50) {
    return {ok: false, error: t('powerCreeps.validation.nameTooLong', opts)};
  }
  const lower = trimmed.toLowerCase();
  const conflict = existingCreeps.some(
    creep => creep.id !== ignoreId && creep.name.trim().toLowerCase() === lower,
  );
  if (conflict) {
    return {ok: false, error: t('powerCreeps.validation.duplicateName', {name: trimmed, ...opts})};
  }
  return {ok: true, value: trimmed};
}

export function formatPowerSkillDuration(
  meta: OperatorPowerMeta,
  level: number,
): string | null {
  if (meta.duration === null) return null;
  if (typeof meta.duration === 'number') {
    return `${meta.duration} tick`;
  }
  const idx = Math.max(0, Math.min(meta.duration.length - 1, (level > 0 ? level : 1) - 1));
  return `${meta.duration[idx]} tick`;
}

export function formatPowerCountdown(
  targetMs: number | null,
  nowMs = Date.now(),
  locale?: SupportedLocale,
): string {
  const opts = locale ? {lng: locale} : undefined;
  if (!targetMs || targetMs <= nowMs) return t('powerCreeps.countdown.readySoon', opts);
  const totalMinutes = Math.ceil((targetMs - nowMs) / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) {
    return t('powerCreeps.countdown.hoursMinutes', {hours, minutes, ...opts});
  }
  if (hours > 0) {
    return t('powerCreeps.countdown.hours', {hours, ...opts});
  }
  return t('powerCreeps.countdown.minutes', {minutes: Math.max(1, minutes), ...opts});
}

export function createDemoPowerCreeps(nowMs = Date.now()): PowerCreepItem[] {
  const rawList: ScreepsPowerCreepRaw[] = [
    {
      _id: 'demo_pc_alpha',
      name: 'Op_Alpha',
      className: 'operator',
      level: 15,
      hits: 16_000,
      hitsMax: 16_000,
      shard: 'shard0',
      room: 'W1N1',
      x: 24,
      y: 26,
      ticksToLive: 4_320,
      spawnCooldownTime: null,
      deleteTime: null,
      store: {ops: 840},
      storeCapacity: 1_600,
      powers: {
        '1': {level: 4, cooldown: 12},
        '2': {level: 3, cooldown: 0},
        '4': {level: 2, cooldown: 0},
        '5': {level: 2, cooldown: 0},
        '6': {level: 2, cooldown: 0},
        '13': {level: 2, cooldown: 0},
      },
    },
    {
      _id: 'demo_pc_beta',
      name: 'Op_Beta',
      className: 'operator',
      level: 9,
      hits: 10_000,
      hitsMax: 10_000,
      shard: 'shard2',
      room: 'E2S2',
      x: 18,
      y: 31,
      ticksToLive: 3_180,
      spawnCooldownTime: null,
      deleteTime: null,
      store: {ops: 420},
      storeCapacity: 1_000,
      powers: {
        '1': {level: 3, cooldown: 0},
        '3': {level: 2, cooldown: 0},
        '6': {level: 2, cooldown: 0},
        '8': {level: 1, cooldown: 0},
        '19': {level: 1, cooldown: 0},
      },
    },
    {
      _id: 'demo_pc_reserve',
      name: 'Op_Reserve',
      className: 'operator',
      level: 4,
      hits: 5_000,
      hitsMax: 5_000,
      shard: null,
      room: null,
      x: null,
      y: null,
      ticksToLive: null,
      spawnCooldownTime: null,
      deleteTime: null,
      store: {},
      storeCapacity: 500,
      powers: {
        '1': {level: 2},
        '6': {level: 1},
        '12': {level: 1},
      },
    },
  ];
  return normalizePowerCreepsList(rawList, nowMs);
}
