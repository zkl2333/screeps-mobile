import {t, type SupportedLocale} from './i18n/index.ts';
import type {ScreepsMeResponse, ScreepsShardsInfoResponse} from './screeps-api.ts';

export const CPU_SHARD_COOLDOWN_MS = 12 * 60 * 60 * 1000;

export interface ShardCpuEntry {
  shard: string;
  currentLimit: number;
  tickMs: number | null;
  users: number | null;
}

export interface ShardCpuAllocationSnapshot {
  entries: ShardCpuEntry[];
  currentMap: Record<string, number>;
  totalCpu: number;
  allocatedCpu: number;
  unallocatedCpu: number;
  updatedTime: number | null;
  cooldownRemainingMs: number;
  isMultiShard: boolean;
}

export interface ShardCpuMeInput {
  cpu?: number;
  cpuShard?: Record<string, number>;
  cpuShardUpdatedTime?: number;
}

export interface ShardCpuDraftValidation {
  ok: boolean;
  reason?: string;
  allocated: number;
  remaining: number;
  overBy: number;
  hasChanges: boolean;
}

export interface ShardCpuDiffItem {
  shard: string;
  before: number;
  after: number;
  delta: number;
}

function parseTickDurationMs(value: unknown): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 60_000) {
    return null;
  }
  return Math.round(n);
}

function compareShardNames(a: string, b: string): number {
  const ma = /^shard(\d+)$/i.exec(a);
  const mb = /^shard(\d+)$/i.exec(b);
  if (ma && mb) {
    return Number(ma[1]) - Number(mb[1]);
  }
  if (ma) return -1;
  if (mb) return 1;
  return a.localeCompare(b);
}

export interface ShardCpuInfoInput {
  shards?: Array<{
    name: string;
    tick?: number;
    tickDurationMs?: number;
    users?: number;
  }>;
}

export function normalizeShardCpuAllocation(
  me: Pick<ScreepsMeResponse, 'cpu' | 'cpuShard' | 'cpuShardUpdatedTime'> | ShardCpuMeInput | null | undefined,
  shardsInfo: ScreepsShardsInfoResponse | ShardCpuInfoInput | null | undefined,
  nowMs = Date.now(),
): ShardCpuAllocationSnapshot {
  const totalCpu = Math.max(0, Math.floor(Number(me?.cpu) || 0));
  const rawCpuShard = me?.cpuShard && typeof me.cpuShard === 'object' ? me.cpuShard : {};

  const infoMap = new Map<string, {tickMs: number | null; users: number | null}>();
  const shardSet = new Set<string>();

  if (Array.isArray(shardsInfo?.shards)) {
    for (const item of shardsInfo.shards) {
      if (!item?.name) continue;
      const name = String(item.name).trim();
      if (!name) continue;
      shardSet.add(name);
      const usersNum = Number(item.users);
      infoMap.set(name, {
        tickMs: parseTickDurationMs(
          (item as {tickDurationMs?: unknown; tick?: unknown}).tickDurationMs ?? item.tick,
        ),
        users: Number.isFinite(usersNum) && usersNum >= 0 ? Math.floor(usersNum) : null,
      });
    }
  }

  for (const key of Object.keys(rawCpuShard)) {
    const clean = key.trim();
    if (clean) shardSet.add(clean);
  }

  const orderedShards = [...shardSet].sort(compareShardNames);
  const hasExplicitShardLimits = Object.keys(rawCpuShard).length > 0;

  const entries: ShardCpuEntry[] = orderedShards.map(shard => {
    const info = infoMap.get(shard);
    const rawLimit = rawCpuShard[shard];
    const parsedLimit =
      rawLimit !== undefined && Number.isFinite(Number(rawLimit))
        ? Math.max(0, Math.floor(Number(rawLimit)))
        : !hasExplicitShardLimits && orderedShards.length === 1
          ? totalCpu
          : 0;

    return {
      shard,
      currentLimit: parsedLimit,
      tickMs: info?.tickMs ?? null,
      users: info?.users ?? null,
    };
  });

  const currentMap: Record<string, number> = {};
  let allocatedCpu = 0;
  for (const entry of entries) {
    currentMap[entry.shard] = entry.currentLimit;
    allocatedCpu += entry.currentLimit;
  }

  const updatedTime =
    typeof me?.cpuShardUpdatedTime === 'number' &&
    Number.isFinite(me.cpuShardUpdatedTime) &&
    me.cpuShardUpdatedTime > 0
      ? Math.floor(me.cpuShardUpdatedTime)
      : null;

  const cooldownRemainingMs =
    updatedTime !== null ? Math.max(0, updatedTime + CPU_SHARD_COOLDOWN_MS - nowMs) : 0;

  return {
    entries,
    currentMap,
    totalCpu,
    allocatedCpu,
    unallocatedCpu: Math.max(0, totalCpu - allocatedCpu),
    updatedTime,
    cooldownRemainingMs,
    isMultiShard: entries.length > 1,
  };
}

export function validateShardCpuDraft(
  draft: Record<string, number>,
  totalCpu: number,
  shardNames: ReadonlyArray<string>,
  current?: Record<string, number>,
  locale?: SupportedLocale,
): ShardCpuDraftValidation {
  const opts = locale ? {lng: locale} : undefined;
  const safeTotal = Math.max(0, Math.floor(Number(totalCpu) || 0));
  let allocated = 0;

  for (const shard of shardNames) {
    const val = draft[shard];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return {
        ok: false,
        reason: t('tools.cpuShards.invalidValue', {shard, ...opts}),
        allocated,
        remaining: Math.max(0, safeTotal - allocated),
        overBy: 0,
        hasChanges: false,
      };
    }
    if (val < 0) {
      return {
        ok: false,
        reason: t('tools.cpuShards.negativeValue', {shard, ...opts}),
        allocated,
        remaining: Math.max(0, safeTotal - allocated),
        overBy: 0,
        hasChanges: false,
      };
    }
    if (!Number.isInteger(val)) {
      return {
        ok: false,
        reason: t('tools.cpuShards.nonIntegerValue', {shard, ...opts}),
        allocated,
        remaining: Math.max(0, safeTotal - allocated),
        overBy: 0,
        hasChanges: false,
      };
    }
    allocated += val;
  }

  const hasChanges = current
    ? shardNames.some(shard => (draft[shard] ?? 0) !== (current[shard] ?? 0))
    : true;

  if (allocated > safeTotal) {
    const overBy = allocated - safeTotal;
    return {
      ok: false,
      reason: t('tools.cpuShards.exceedsTotal', {
        overBy,
        allocated,
        total: safeTotal,
        ...opts,
      }),
      allocated,
      remaining: safeTotal - allocated,
      overBy,
      hasChanges,
    };
  }

  if (!hasChanges) {
    return {
      ok: false,
      reason: t('tools.cpuShards.noChanges', opts),
      allocated,
      remaining: safeTotal - allocated,
      overBy: 0,
      hasChanges: false,
    };
  }

  return {
    ok: true,
    allocated,
    remaining: safeTotal - allocated,
    overBy: 0,
    hasChanges,
  };
}

export function distributeCpuEvenly(
  totalCpu: number,
  shardNames: ReadonlyArray<string>,
): Record<string, number> {
  const safeTotal = Math.max(0, Math.floor(Number(totalCpu) || 0));
  const result: Record<string, number> = {};
  if (shardNames.length === 0) return result;

  const base = Math.floor(safeTotal / shardNames.length);
  const remainder = safeTotal % shardNames.length;

  shardNames.forEach((shard, index) => {
    result[shard] = base + (index < remainder ? 1 : 0);
  });
  return result;
}

export function diffShardCpuAllocation(
  current: Record<string, number>,
  draft: Record<string, number>,
): ShardCpuDiffItem[] {
  const keys = new Set<string>([...Object.keys(current), ...Object.keys(draft)]);
  const ordered = [...keys].sort(compareShardNames);
  const diffs: ShardCpuDiffItem[] = [];

  for (const shard of ordered) {
    const before = Math.max(0, Math.floor(Number(current[shard]) || 0));
    const after = Math.max(0, Math.floor(Number(draft[shard]) || 0));
    if (before !== after) {
      diffs.push({
        shard,
        before,
        after,
        delta: after - before,
      });
    }
  }
  return diffs;
}

export function formatCpuCooldown(ms: number, locale?: SupportedLocale): string {
  const opts = locale ? {lng: locale} : undefined;
  const safeMs = Number(ms);
  if (!Number.isFinite(safeMs) || safeMs <= 0) {
    return t('tools.cpuShards.readyNow', opts);
  }
  const totalMinutes = Math.ceil(safeMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) {
    return t('tools.cpuShards.cooldownHoursMinutes', {hours, minutes, ...opts});
  }
  if (hours > 0) {
    return t('tools.cpuShards.cooldownHours', {hours, ...opts});
  }
  return t('tools.cpuShards.cooldownMinutes', {minutes: Math.max(1, minutes), ...opts});
}

export function formatShardTickDuration(tickMs: number | null): string {
  if (tickMs === null || !Number.isFinite(tickMs) || tickMs <= 0) {
    return '—';
  }
  return `${(tickMs / 1000).toFixed(1)}s/tick`;
}

export function createDemoShardsInfo(): ScreepsShardsInfoResponse {
  return {
    shards: [
      {name: 'shard0', tick: 3200, users: 612},
      {name: 'shard1', tick: 2900, users: 428},
      {name: 'shard2', tick: 3400, users: 389},
      {name: 'shard3', tick: 2800, users: 305},
    ],
  };
}
