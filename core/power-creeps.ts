import type {ScreepsPowerCreepRaw} from './screeps-api.ts';

export type PowerSkillCategory = 'economy' | 'defense' | 'offense' | 'logistics';

export interface PowerCategoryMeta {
  id: PowerSkillCategory;
  label: string;
}

export const POWER_CATEGORY_META: ReadonlyArray<PowerCategoryMeta> = [
  {id: 'economy', label: '经济生产'},
  {id: 'defense', label: '防御护盾'},
  {id: 'offense', label: '进攻干扰'},
  {id: 'logistics', label: '视野与物流'},
];

export interface OperatorPowerMeta {
  id: number;
  code: string;
  nameZh: string;
  category: PowerSkillCategory;
  levels: readonly [number, number, number, number, number];
  cooldown: number;
  ops: number;
  duration: number | readonly [number, number, number, number, number] | null;
  effects: readonly [string, string, string, string, string];
  summary: string;
}

export const OPERATOR_POWERS: ReadonlyArray<OperatorPowerMeta> = [
  {
    id: 1,
    code: 'PWR_GENERATE_OPS',
    nameZh: '生成 ops',
    category: 'economy',
    levels: [0, 2, 7, 14, 22],
    cooldown: 50,
    ops: 0,
    duration: null,
    effects: ['+1 ops', '+2 ops', '+4 ops', '+6 ops', '+8 ops'],
    summary: '直接生成指定数量的 ops 资源',
  },
  {
    id: 2,
    code: 'PWR_OPERATE_SPAWN',
    nameZh: '强化母巢',
    category: 'economy',
    levels: [0, 2, 7, 14, 22],
    cooldown: 300,
    ops: 100,
    duration: 1000,
    effects: ['0.9x 孵化耗时', '0.7x 孵化耗时', '0.5x 孵化耗时', '0.35x 孵化耗时', '0.2x 孵化耗时'],
    summary: '缩短母巢孵化 creep 所需时间',
  },
  {
    id: 3,
    code: 'PWR_OPERATE_TOWER',
    nameZh: '强化塔',
    category: 'defense',
    levels: [0, 2, 7, 14, 22],
    cooldown: 10,
    ops: 10,
    duration: 100,
    effects: [
      '1.1x 伤害/治疗/维修',
      '1.2x 伤害/治疗/维修',
      '1.3x 伤害/治疗/维修',
      '1.4x 伤害/治疗/维修',
      '1.5x 伤害/治疗/维修',
    ],
    summary: '提升塔的伤害、治疗与维修倍率',
  },
  {
    id: 4,
    code: 'PWR_OPERATE_STORAGE',
    nameZh: '扩容仓库',
    category: 'logistics',
    levels: [0, 2, 7, 14, 22],
    cooldown: 800,
    ops: 100,
    duration: 1000,
    effects: ['+500K 容量', '+1M 容量', '+2M 容量', '+4M 容量', '+7M 容量'],
    summary: '临时大幅提升仓库容量上限',
  },
  {
    id: 5,
    code: 'PWR_OPERATE_LAB',
    nameZh: '加速实验室',
    category: 'economy',
    levels: [0, 2, 7, 14, 22],
    cooldown: 50,
    ops: 10,
    duration: 1000,
    effects: ['+2 反应量', '+4 反应量', '+6 反应量', '+8 反应量', '+10 反应量'],
    summary: '提升实验室每次化合物反应的产出量',
  },
  {
    id: 6,
    code: 'PWR_OPERATE_EXTENSION',
    nameZh: '充能扩展',
    category: 'logistics',
    levels: [0, 2, 7, 14, 22],
    cooldown: 50,
    ops: 2,
    duration: null,
    effects: ['瞬间充满 20% 扩展', '瞬间充满 40% 扩展', '瞬间充满 60% 扩展', '瞬间充满 80% 扩展', '瞬间充满 100% 扩展'],
    summary: '使用仓库或终端能量瞬间为扩展充能',
  },
  {
    id: 7,
    code: 'PWR_OPERATE_OBSERVER',
    nameZh: '强化观察者',
    category: 'logistics',
    levels: [0, 2, 7, 14, 22],
    cooldown: 400,
    ops: 10,
    duration: [200, 400, 600, 800, 1000],
    effects: [
      '取消距离限制 200 tick',
      '取消距离限制 400 tick',
      '取消距离限制 600 tick',
      '取消距离限制 800 tick',
      '取消距离限制 1000 tick',
    ],
    summary: '令观察者在持续时间内无视距离限制侦察任意房间',
  },
  {
    id: 8,
    code: 'PWR_OPERATE_TERMINAL',
    nameZh: '强化终端',
    category: 'logistics',
    levels: [0, 2, 7, 14, 22],
    cooldown: 500,
    ops: 100,
    duration: 1000,
    effects: ['0.9x 传输耗能', '0.8x 传输耗能', '0.7x 传输耗能', '0.6x 传输耗能', '0.5x 传输耗能'],
    summary: '降低终端跨房传输资源的能量消耗倍率',
  },
  {
    id: 9,
    code: 'PWR_DISRUPT_SPAWN',
    nameZh: '干扰敌方母巢',
    category: 'offense',
    levels: [0, 2, 7, 14, 22],
    cooldown: 5,
    ops: 10,
    duration: [1, 2, 3, 4, 5],
    effects: ['暂停孵化 1 tick', '暂停孵化 2 tick', '暂停孵化 3 tick', '暂停孵化 4 tick', '暂停孵化 5 tick'],
    summary: '中断目标敌方母巢的孵化进度',
  },
  {
    id: 10,
    code: 'PWR_DISRUPT_TOWER',
    nameZh: '干扰敌方塔',
    category: 'offense',
    levels: [0, 2, 7, 14, 22],
    cooldown: 0,
    ops: 10,
    duration: 5,
    effects: ['0.9x 敌方塔效能', '0.8x 敌方塔效能', '0.7x 敌方塔效能', '0.6x 敌方塔效能', '0.5x 敌方塔效能'],
    summary: '降低敌方塔的伤害、治疗与维修效能',
  },
  {
    id: 11,
    code: 'PWR_DISRUPT_SOURCE',
    nameZh: '冻结能量源',
    category: 'offense',
    levels: [0, 2, 7, 14, 22],
    cooldown: 100,
    ops: 100,
    duration: [100, 200, 300, 400, 500],
    effects: ['暂停再生 100 tick', '暂停再生 200 tick', '暂停再生 300 tick', '暂停再生 400 tick', '暂停再生 500 tick'],
    summary: '冻结目标能量源的再生倒计时',
  },
  {
    id: 12,
    code: 'PWR_SHIELD',
    nameZh: '能量护盾',
    category: 'defense',
    levels: [0, 2, 7, 14, 22],
    cooldown: 20,
    ops: 100,
    duration: 50,
    effects: ['5K 临时城墙', '10K 临时城墙', '15K 临时城墙', '20K 临时城墙', '25K 临时城墙'],
    summary: '在脚下展开可阻挡攻击的临时城墙',
  },
  {
    id: 13,
    code: 'PWR_REGEN_SOURCE',
    nameZh: '能量源再生',
    category: 'economy',
    levels: [10, 11, 12, 14, 22],
    cooldown: 100,
    ops: 0,
    duration: 300,
    effects: [
      '每 15 tick +50 能量',
      '每 15 tick +100 能量',
      '每 15 tick +150 能量',
      '每 15 tick +200 能量',
      '每 15 tick +250 能量',
    ],
    summary: '周期性为能量源补充额外能量储量',
  },
  {
    id: 14,
    code: 'PWR_REGEN_MINERAL',
    nameZh: '矿物再生',
    category: 'economy',
    levels: [10, 11, 12, 14, 22],
    cooldown: 100,
    ops: 0,
    duration: 100,
    effects: [
      '每 10 tick +2 矿物',
      '每 10 tick +4 矿物',
      '每 10 tick +6 矿物',
      '每 10 tick +8 矿物',
      '每 10 tick +10 矿物',
    ],
    summary: '周期性恢复房间矿物的储量',
  },
  {
    id: 15,
    code: 'PWR_DISRUPT_TERMINAL',
    nameZh: '封锁敌方终端',
    category: 'offense',
    levels: [20, 21, 22, 23, 24],
    cooldown: 8,
    ops: 50,
    duration: 10,
    effects: ['封锁提取 10 tick', '封锁提取 10 tick', '封锁提取 10 tick', '封锁提取 10 tick', '封锁提取 10 tick'],
    summary: '封锁敌方终端，阻止其发送或提取资源',
  },
  {
    id: 16,
    code: 'PWR_OPERATE_POWER',
    nameZh: '强化超能母巢',
    category: 'economy',
    levels: [10, 11, 12, 14, 22],
    cooldown: 800,
    ops: 200,
    duration: 1000,
    effects: ['+1 power/tick', '+2 power/tick', '+3 power/tick', '+4 power/tick', '+5 power/tick'],
    summary: '提高超能母巢每 tick 处理的 power 数量',
  },
  {
    id: 17,
    code: 'PWR_FORTIFY',
    nameZh: '绝对加固',
    category: 'defense',
    levels: [0, 2, 7, 14, 22],
    cooldown: 5,
    ops: 5,
    duration: [1, 2, 3, 4, 5],
    effects: [
      '无敌护壁 1 tick',
      '无敌护壁 2 tick',
      '无敌护壁 3 tick',
      '无敌护壁 4 tick',
      '无敌护壁 5 tick',
    ],
    summary: '使指定城墙或建筑墙壁免疫一切伤害与技能',
  },
  {
    id: 18,
    code: 'PWR_OPERATE_CONTROLLER',
    nameZh: '强化控制器',
    category: 'economy',
    levels: [20, 21, 22, 23, 24],
    cooldown: 800,
    ops: 200,
    duration: 1000,
    effects: ['+10 升级上限', '+20 升级上限', '+30 升级上限', '+40 升级上限', '+50 升级上限'],
    summary: '提高 8 级控制器每 tick 的升级能量上限',
  },
  {
    id: 19,
    code: 'PWR_OPERATE_FACTORY',
    nameZh: '赋能工厂',
    category: 'economy',
    levels: [0, 2, 7, 14, 22],
    cooldown: 800,
    ops: 100,
    duration: 1000,
    effects: ['赋能工厂 Lv.1', '赋能工厂 Lv.2', '赋能工厂 Lv.3', '赋能工厂 Lv.4', '赋能工厂 Lv.5'],
    summary: '为工厂赋予对应等级以生产高级商品',
  },
];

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
): PowerUpgradeCheck {
  const meta = OPERATOR_POWER_BY_ID[powerId];
  if (!meta) {
    return {ok: false, reason: '未知技能编号', nextLevel: 1};
  }

  const currentSkillLevel = creep.powers[String(powerId)]?.level ?? 0;
  if (currentSkillLevel >= POWER_SKILL_MAX_LEVEL) {
    return {ok: false, reason: '该技能已达最高等级 (Lv.5)', nextLevel: POWER_SKILL_MAX_LEVEL};
  }

  const nextLevel = currentSkillLevel + 1;

  if (creep.level >= POWER_CREEP_MAX_LEVEL) {
    return {ok: false, reason: '超能 creep 已达最高等级 (Lv.25)', nextLevel};
  }

  if (freePowerLevels < 1) {
    return {ok: false, reason: '暂无可分配的 GPL 点数', nextLevel};
  }

  const requiredCreepLevel = meta.levels[nextLevel - 1];
  if (creep.level < requiredCreepLevel) {
    return {
      ok: false,
      reason: `需要超能 creep 达到 Lv.${requiredCreepLevel}`,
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
): PowerCreepNameValidation {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) {
    return {ok: false, error: '请输入超能 creep 名称'};
  }
  if (trimmed.length > 50) {
    return {ok: false, error: '名称长度不能超过 50 个字符'};
  }
  const lower = trimmed.toLowerCase();
  const conflict = existingCreeps.some(
    creep => creep.id !== ignoreId && creep.name.trim().toLowerCase() === lower,
  );
  if (conflict) {
    return {ok: false, error: `已存在同名超能 creep「${trimmed}」`};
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

export function formatPowerCountdown(targetMs: number | null, nowMs = Date.now()): string {
  if (!targetMs || targetMs <= nowMs) return '即将就绪';
  const totalMinutes = Math.ceil((targetMs - nowMs) / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours} 小时 ${minutes} 分钟`;
  if (hours > 0) return `${hours} 小时`;
  return `${Math.max(1, minutes)} 分钟`;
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
