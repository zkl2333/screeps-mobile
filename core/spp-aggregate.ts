/**
 * Screeps Panel Protocol (SPP) v1 — zero-dependency cross-Shard aggregator &
 * rate-limit-aware batch scheduler.
 *
 * Pure TypeScript core with no React Native / DOM dependencies so Node tests
 * can verify all aggregation and concurrency rules directly.
 */

import type {CompactNumberStylePreference} from './format.ts';
import {compareShardName} from './shard-palette.ts';
import {
  computeSppStaleness,
  formatSppValue,
  planSppStatGrid,
  type SppAgg,
  type SppAlert,
  type SppBarBlock,
  type SppBlock,
  type SppCard,
  type SppListBlock,
  type SppListItem,
  type SppParseResult,
  type SppParseStatus,
  type SppPayload,
  type SppScope,
  type SppStaleness,
  type SppStatBlock,
  type SppStatGridPlan,
  type SppStatItem,
  type SppTableBlock,
  type SppTableCell,
  type SppTextBlock,
  type SppTone,
  type SppValueFormat,
} from './spp-panel.ts';

export interface AvailableSppShardsInput {
  overview?: {
    shards?: readonly string[] | null;
    shardInfos?: readonly {name: string}[] | null;
    account?: {cpuShard?: Record<string, number> | null} | null;
    shardTimes?: Record<string, number> | null;
  } | null;
  shardLiveStates?: readonly {shard: string}[] | null;
  defaultShard?: string | null;
  extraShards?: readonly (string | null | undefined)[];
}

/** Collects, deduplicates, and sorts discovered Shard names consistently across views. */
export function collectAvailableSppShards(input: AvailableSppShardsInput): string[] {
  const names = new Set<string>();
  const add = (raw: string | null | undefined) => {
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (trimmed) names.add(trimmed);
  };
  for (const shard of input.overview?.shards ?? []) add(shard);
  for (const info of input.overview?.shardInfos ?? []) add(info?.name);
  for (const shard of Object.keys(input.overview?.account?.cpuShard ?? {})) add(shard);
  for (const shard of Object.keys(input.overview?.shardTimes ?? {})) add(shard);
  for (const live of input.shardLiveStates ?? []) add(live?.shard);
  add(input.defaultShard);
  for (const extra of input.extraShards ?? []) add(extra);
  return [...names].sort(compareShardName);
}

/**
 * Formats a concise Shard badge label:
 * - Standard `shard0` -> `S0`, `shardX` -> `SX`, `shard12` -> `S12`
 * - Multi-word or non-matching names such as `shardSeason` remain unchanged.
 */
export function formatSppShardTag(shard: string): string {
  const trimmed = typeof shard === 'string' ? shard.trim() : '';
  if (!trimmed) return '';
  const match = /^shard([a-z0-9]{1,2})$/i.exec(trimmed);
  if (match) return `S${match[1].toUpperCase()}`;
  return trimmed;
}

export function normalizeSppMatchKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface SppShardSnapshotInput {
  shard: string;
  parse: SppParseResult | null;
  fetchedAt: number | null;
  error?: string | null;
  errorStatus?: number | null;
  errorAt?: number | null;
}

export interface SppAggregateOptions {
  shardTicks?: Record<string, number | null | undefined>;
  locale?: 'zh-Hans' | 'en';
  compactStyle?: CompactNumberStylePreference;
  stalenessThresholdTicks?: number;
}

export interface SppInactiveShardInfo {
  shard: string;
  status: SppParseStatus | 'pending';
}

export interface SppShardErrorInfo {
  shard: string;
  error: string;
  errorStatus: number | null;
}

export interface SppAggregatedSys {
  cpu?: number;
  limit?: number;
  cpuShards: Array<{shard: string; cpu?: number; limit?: number}>;
  buckets: Array<{shard: string; bucket: number}>;
  minBucket?: number;
  gcl?: {value: number; shard: string; t: number};
  gpl?: {value: number; shard: string; t: number};
}

export interface SppAggregatedAlert extends SppAlert {
  shard: string;
}

export interface SppAggregatedStatEntry {
  shard: string;
  value: string | number;
  formattedValue: string;
  delta?: string;
  tone?: SppTone;
  room?: string;
}

export type SppAggregatedStatItem =
  | {
      mode: 'account';
      label: string;
      shard: string;
      value: string | number;
      formattedValue: string;
      delta?: string;
      tone?: SppTone;
      room?: string;
      scope: 'account';
    }
  | {
      mode: 'aggregated';
      label: string;
      agg: SppAgg;
      fmt: SppValueFormat;
      value: number;
      formattedValue: string;
      tone?: SppTone;
      entries: SppAggregatedStatEntry[];
    }
  | {
      mode: 'identical';
      label: string;
      shards: string[];
      shard: string;
      value: string | number;
      formattedValue: string;
      delta?: string;
      tone?: SppTone;
      room?: string;
      entries: SppAggregatedStatEntry[];
    }
  | {
      mode: 'per-shard';
      label: string;
      entries: SppAggregatedStatEntry[];
    };

export interface SppAggregatedStatBlock {
  type: 'stat';
  items: SppAggregatedStatItem[];
}

export interface SppAggregatedListEntry {
  shard: string;
  value: string | number;
  formattedValue: string;
  tone?: SppTone;
  room?: string;
}

export type SppAggregatedListItem =
  | {
      mode: 'account';
      label: string;
      shard: string;
      value: string | number;
      formattedValue: string;
      tone?: SppTone;
      room?: string;
      scope: 'account';
    }
  | {
      mode: 'aggregated';
      label: string;
      agg: SppAgg;
      fmt: SppValueFormat;
      value: number;
      formattedValue: string;
      tone?: SppTone;
      entries: SppAggregatedListEntry[];
    }
  | {
      mode: 'identical';
      label: string;
      shards: string[];
      shard: string;
      value: string | number;
      formattedValue: string;
      tone?: SppTone;
      room?: string;
      entries: SppAggregatedListEntry[];
    }
  | {
      mode: 'per-shard';
      label: string;
      entries: SppAggregatedListEntry[];
    };

/**
 * Plans a uniform stat grid for cross-Shard All view:
 * - Returns `{columns: 1, rows: []}` when empty.
 * - Delegates to `planSppStatGrid(items.length)` (1-3 columns) when all items
 *   display a single value (`account`, `identical`, or single-entry `per-shard`).
 * - Caps columns at 2 when any item renders multi-Shard breakdown entries,
 *   padding an odd final row with `null` so cell widths stay uniform.
 */
export function planSppAllStatGrid(
  items: readonly SppAggregatedStatItem[],
): SppStatGridPlan {
  if (items.length === 0) return {columns: 1, rows: []};
  const hasMultiShardDetail = items.some(
    item => (item.mode === 'per-shard' || item.mode === 'aggregated') && item.entries.length > 1,
  );
  if (!hasMultiShardDetail) {
    return planSppStatGrid(items.length);
  }
  const columns = items.length === 1 ? 1 : 2;
  const rows: Array<Array<number | null>> = [];
  for (let start = 0; start < items.length; start += columns) {
    const row: Array<number | null> = [];
    for (let col = 0; col < columns; col += 1) {
      const index = start + col;
      row.push(index < items.length ? index : null);
    }
    rows.push(row);
  }
  return {columns, rows};
}

export interface SppAggregatedListBlock {
  type: 'list';
  items: SppAggregatedListItem[];
}

export interface SppAggregatedTableRow {
  shard: string;
  cells: SppTableCell[];
  roomCol?: number;
}

export interface SppAggregatedTableBlock {
  type: 'table';
  cols: string[];
  rows: SppAggregatedTableRow[];
  roomCol?: number;
  sourceShards: string[];
}

export interface SppAggregatedBarBlock extends SppBarBlock {
  shard: string;
}

export interface SppAggregatedTextBlock extends SppTextBlock {
  shard: string;
}

export type SppAggregatedBlock =
  | SppAggregatedStatBlock
  | SppAggregatedListBlock
  | SppAggregatedTableBlock
  | SppAggregatedBarBlock
  | SppAggregatedTextBlock;

export interface SppAggregatedCard {
  key: string;
  id?: string;
  title: string;
  badge?: string;
  tone?: SppTone;
  scope: SppScope;
  sourceShards: string[];
  primaryShard: string;
  blocks: SppAggregatedBlock[];
}

export interface SppAggregatedResult {
  activeShards: string[];
  inactiveShards: SppInactiveShardInfo[];
  failedShards: SppShardErrorInfo[];
  cachedShards: SppShardErrorInfo[];
  latestTick: number | null;
  latestTickShard: string | null;
  staleness: SppStaleness | null;
  sys: SppAggregatedSys | null;
  alerts: SppAggregatedAlert[];
  cards: SppAggregatedCard[];
}

interface ActiveSnapshot {
  shard: string;
  payload: SppPayload;
  fetchedAt: number | null;
  error: string | null;
  errorStatus: number | null;
}

const TONE_SEVERITY_RANK: Record<SppTone, number> = {
  err: 0,
  warn: 1,
  info: 2,
  ok: 3,
};

function highestTone(tones: readonly (SppTone | undefined)[]): SppTone | undefined {
  let best: SppTone | undefined;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const tone of tones) {
    if (!tone) continue;
    const rank = TONE_SEVERITY_RANK[tone];
    if (rank < bestRank) {
      bestRank = rank;
      best = tone;
    }
  }
  return best;
}

function isNewerSnapshot(
  candidate: {t: number; fetchedAt: number | null; shard: string},
  current: {t: number; fetchedAt: number | null; shard: string} | null,
): boolean {
  if (!current) return true;
  if (candidate.t !== current.t) return candidate.t > current.t;
  const candFetched = candidate.fetchedAt ?? -1;
  const currFetched = current.fetchedAt ?? -1;
  if (candFetched !== currFetched) return candFetched > currFetched;
  return compareShardName(candidate.shard, current.shard) < 0;
}

function isFiniteNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function cleanFloatNoise(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value === 0) return 0;
  return Number(value.toPrecision(12));
}

function computeArithmeticAgg(values: readonly number[], agg: SppAgg): number {
  if (values.length === 0) return 0;
  switch (agg) {
    case 'sum':
      return cleanFloatNoise(values.reduce((acc, v) => acc + v, 0));
    case 'avg':
      return cleanFloatNoise(values.reduce((acc, v) => acc + v, 0) / values.length);
    case 'min':
      return Math.min(...values);
    case 'max':
      return Math.max(...values);
  }
}

function aggregateSys(active: readonly ActiveSnapshot[]): SppAggregatedSys | null {
  let cpuSum = 0;
  let hasCpu = false;
  let limitSum = 0;
  let hasLimit = false;
  const cpuShards: Array<{shard: string; cpu?: number; limit?: number}> = [];
  const buckets: Array<{shard: string; bucket: number}> = [];

  let bestGcl: {value: number; shard: string; t: number; fetchedAt: number | null} | null = null;
  let bestGpl: {value: number; shard: string; t: number; fetchedAt: number | null} | null = null;

  for (const snap of active) {
    const sys = snap.payload.sys;
    if (!sys) continue;

    const entryCpu = isFiniteNum(sys.cpu) ? sys.cpu : undefined;
    const entryLimit = isFiniteNum(sys.limit) ? sys.limit : undefined;
    if (entryCpu !== undefined) {
      cpuSum += entryCpu;
      hasCpu = true;
    }
    if (entryLimit !== undefined) {
      limitSum += entryLimit;
      hasLimit = true;
    }
    if (entryCpu !== undefined || entryLimit !== undefined) {
      cpuShards.push({
        shard: snap.shard,
        ...(entryCpu !== undefined ? {cpu: entryCpu} : {}),
        ...(entryLimit !== undefined ? {limit: entryLimit} : {}),
      });
    }

    if (isFiniteNum(sys.bucket)) {
      buckets.push({shard: snap.shard, bucket: sys.bucket});
    }

    if (isFiniteNum(sys.gcl)) {
      const cand = {value: sys.gcl, shard: snap.shard, t: snap.payload.t, fetchedAt: snap.fetchedAt};
      if (isNewerSnapshot(cand, bestGcl)) bestGcl = cand;
    }
    if (isFiniteNum(sys.gpl)) {
      const cand = {value: sys.gpl, shard: snap.shard, t: snap.payload.t, fetchedAt: snap.fetchedAt};
      if (isNewerSnapshot(cand, bestGpl)) bestGpl = cand;
    }
  }

  if (!hasCpu && !hasLimit && buckets.length === 0 && !bestGcl && !bestGpl) {
    return null;
  }

  const minBucket = buckets.length > 0 ? Math.min(...buckets.map(b => b.bucket)) : undefined;
  return {
    ...(hasCpu ? {cpu: cleanFloatNoise(cpuSum)} : {}),
    ...(hasLimit ? {limit: cleanFloatNoise(limitSum)} : {}),
    cpuShards,
    buckets,
    ...(minBucket !== undefined ? {minBucket} : {}),
    ...(bestGcl ? {gcl: {value: bestGcl.value, shard: bestGcl.shard, t: bestGcl.t}} : {}),
    ...(bestGpl ? {gpl: {value: bestGpl.value, shard: bestGpl.shard, t: bestGpl.t}} : {}),
  };
}

function mergeAlerts(active: readonly ActiveSnapshot[]): SppAggregatedAlert[] {
  const merged: SppAggregatedAlert[] = [];
  for (const snap of active) {
    for (const alert of snap.payload.alerts ?? []) {
      merged.push({...alert, shard: snap.shard});
    }
  }
  merged.sort((a, b) => TONE_SEVERITY_RANK[a.tone] - TONE_SEVERITY_RANK[b.tone]);
  return merged;
}

interface CardOccurrence {
  shard: string;
  t: number;
  fetchedAt: number | null;
  card: SppCard;
}

function resolveCardMatchKey(card: SppCard): string {
  if (typeof card.id === 'string' && card.id.trim().length > 0) {
    return `id:${card.id}`;
  }
  return `title:${normalizeSppMatchKey(card.title)}`;
}

function convertSingleCardBlock(
  block: SppBlock,
  shard: string,
  locale: 'zh-Hans' | 'en',
  compactStyle?: CompactNumberStylePreference,
  cardScope: SppScope = 'shard',
): SppAggregatedBlock {
  switch (block.type) {
    case 'stat':
      return {
        type: 'stat',
        items: block.items.map(item => {
          const formattedValue = formatSppValue(item.value, item.fmt, locale, compactStyle);
          if (item.scope === 'account' || cardScope === 'account') {
            return {
              mode: 'account',
              label: item.label,
              shard,
              value: item.value,
              formattedValue,
              ...(item.delta !== undefined ? {delta: item.delta} : {}),
              ...(item.tone !== undefined ? {tone: item.tone} : {}),
              ...(item.room !== undefined ? {room: item.room} : {}),
              scope: 'account',
            };
          }
          return {
            mode: 'per-shard',
            label: item.label,
            entries: [
              {
                shard,
                value: item.value,
                formattedValue,
                ...(item.delta !== undefined ? {delta: item.delta} : {}),
                ...(item.tone !== undefined ? {tone: item.tone} : {}),
                ...(item.room !== undefined ? {room: item.room} : {}),
              },
            ],
          };
        }),
      };
    case 'list':
      return {
        type: 'list',
        items: block.items.map(item => {
          const formattedValue = formatSppValue(item.value, item.fmt, locale, compactStyle);
          if (item.scope === 'account' || cardScope === 'account') {
            return {
              mode: 'account',
              label: item.label,
              shard,
              value: item.value,
              formattedValue,
              ...(item.tone !== undefined ? {tone: item.tone} : {}),
              ...(item.room !== undefined ? {room: item.room} : {}),
              scope: 'account',
            };
          }
          return {
            mode: 'per-shard',
            label: item.label,
            entries: [
              {
                shard,
                value: item.value,
                formattedValue,
                ...(item.tone !== undefined ? {tone: item.tone} : {}),
                ...(item.room !== undefined ? {room: item.room} : {}),
              },
            ],
          };
        }),
      };
    case 'table':
      return {
        type: 'table',
        cols: [...block.cols],
        rows: block.rows.map(row => ({
          shard,
          cells: [...row],
          ...(block.roomCol !== undefined ? {roomCol: block.roomCol} : {}),
        })),
        ...(block.roomCol !== undefined ? {roomCol: block.roomCol} : {}),
        sourceShards: [shard],
      };
    case 'bar':
      return {...block, shard};
    case 'text':
      return {...block, shard};
  }
}

interface StatItemOccurrence {
  shard: string;
  t: number;
  fetchedAt: number | null;
  item: SppStatItem;
}

function mergeStatBlocks(
  slotEntries: Array<{shard: string; t: number; fetchedAt: number | null; block: SppStatBlock}>,
  locale: 'zh-Hans' | 'en',
  compactStyle?: CompactNumberStylePreference,
): SppAggregatedStatBlock {
  const itemGroups = new Map<string, StatItemOccurrence[]>();
  const groupOrder: string[] = [];

  for (const entry of slotEntries) {
    const labelCount = new Map<string, number>();
    for (const item of entry.block.items) {
      const baseKey = normalizeSppMatchKey(item.label);
      const occ = labelCount.get(baseKey) ?? 0;
      labelCount.set(baseKey, occ + 1);
      const key = `${baseKey}#${occ}`;
      let list = itemGroups.get(key);
      if (!list) {
        list = [];
        itemGroups.set(key, list);
        groupOrder.push(key);
      }
      list.push({shard: entry.shard, t: entry.t, fetchedAt: entry.fetchedAt, item});
    }
  }

  const items: SppAggregatedStatItem[] = [];
  for (const key of groupOrder) {
    const group = itemGroups.get(key)!;
    const accountEntries = group.filter(g => g.item.scope === 'account');
    if (accountEntries.length > 0) {
      let chosen = accountEntries[0];
      for (let i = 1; i < accountEntries.length; i += 1) {
        if (isNewerSnapshot(accountEntries[i], chosen)) chosen = accountEntries[i];
      }
      items.push({
        mode: 'account',
        label: chosen.item.label,
        shard: chosen.shard,
        value: chosen.item.value,
        formattedValue: formatSppValue(chosen.item.value, chosen.item.fmt, locale, compactStyle),
        ...(chosen.item.delta !== undefined ? {delta: chosen.item.delta} : {}),
        ...(chosen.item.tone !== undefined ? {tone: chosen.item.tone} : {}),
        ...(chosen.item.room !== undefined ? {room: chosen.item.room} : {}),
        scope: 'account',
      });
      continue;
    }

    const entries: SppAggregatedStatEntry[] = group.map(g => ({
      shard: g.shard,
      value: g.item.value,
      formattedValue: formatSppValue(g.item.value, g.item.fmt, locale, compactStyle),
      ...(g.item.delta !== undefined ? {delta: g.item.delta} : {}),
      ...(g.item.tone !== undefined ? {tone: g.item.tone} : {}),
      ...(g.item.room !== undefined ? {room: g.item.room} : {}),
    }));

    const declaredAggs = new Set<SppAgg>();
    const declaredFmts = new Set<SppValueFormat>();
    let allFiniteNumbers = true;
    for (const g of group) {
      if (g.item.agg !== undefined) declaredAggs.add(g.item.agg);
      if (g.item.fmt !== undefined) declaredFmts.add(g.item.fmt);
      if (!isFiniteNum(g.item.value)) allFiniteNumbers = false;
    }

    if (group.length >= 2 && declaredAggs.size === 1 && allFiniteNumbers) {
      const agg = [...declaredAggs][0];
      const fmt: SppValueFormat =
        declaredFmts.size === 1 ? [...declaredFmts][0] : (group.find(g => g.item.fmt)?.item.fmt ?? 'number');
      const aggValue = computeArithmeticAgg(
        group.map(g => g.item.value as number),
        agg,
      );
      items.push({
        mode: 'aggregated',
        label: group[0].item.label,
        agg,
        fmt,
        value: aggValue,
        formattedValue: formatSppValue(aggValue, fmt, locale, compactStyle),
        ...(highestTone(group.map(g => g.item.tone))
          ? {tone: highestTone(group.map(g => g.item.tone))}
          : {}),
        entries,
      });
      continue;
    }

    if (group.length >= 2) {
      const first = group[0].item;
      const strictlyIdentical = group.every(
        g =>
          Object.is(g.item.value, first.value) &&
          g.item.delta === first.delta &&
          g.item.room === first.room &&
          g.item.tone === first.tone &&
          g.item.fmt === first.fmt,
      );
      if (strictlyIdentical) {
        items.push({
          mode: 'identical',
          label: first.label,
          shards: group.map(g => g.shard),
          shard: group[0].shard,
          value: first.value,
          formattedValue: formatSppValue(first.value, first.fmt, locale, compactStyle),
          ...(first.delta !== undefined ? {delta: first.delta} : {}),
          ...(first.tone !== undefined ? {tone: first.tone} : {}),
          ...(first.room !== undefined ? {room: first.room} : {}),
          entries,
        });
        continue;
      }
    }

    items.push({
      mode: 'per-shard',
      label: group[0].item.label,
      entries,
    });
  }

  return {type: 'stat', items};
}

interface ListItemOccurrence {
  shard: string;
  t: number;
  fetchedAt: number | null;
  item: SppListItem;
}

function mergeListBlocks(
  slotEntries: Array<{shard: string; t: number; fetchedAt: number | null; block: SppListBlock}>,
  locale: 'zh-Hans' | 'en',
  compactStyle?: CompactNumberStylePreference,
): SppAggregatedListBlock {
  const itemGroups = new Map<string, ListItemOccurrence[]>();
  const groupOrder: string[] = [];

  for (const entry of slotEntries) {
    const labelCount = new Map<string, number>();
    for (const item of entry.block.items) {
      const baseKey = normalizeSppMatchKey(item.label);
      const occ = labelCount.get(baseKey) ?? 0;
      labelCount.set(baseKey, occ + 1);
      const key = `${baseKey}#${occ}`;
      let list = itemGroups.get(key);
      if (!list) {
        list = [];
        itemGroups.set(key, list);
        groupOrder.push(key);
      }
      list.push({shard: entry.shard, t: entry.t, fetchedAt: entry.fetchedAt, item});
    }
  }

  const items: SppAggregatedListItem[] = [];
  for (const key of groupOrder) {
    const group = itemGroups.get(key)!;
    const accountEntries = group.filter(g => g.item.scope === 'account');
    if (accountEntries.length > 0) {
      let chosen = accountEntries[0];
      for (let i = 1; i < accountEntries.length; i += 1) {
        if (isNewerSnapshot(accountEntries[i], chosen)) chosen = accountEntries[i];
      }
      items.push({
        mode: 'account',
        label: chosen.item.label,
        shard: chosen.shard,
        value: chosen.item.value,
        formattedValue: formatSppValue(chosen.item.value, chosen.item.fmt, locale, compactStyle),
        ...(chosen.item.tone !== undefined ? {tone: chosen.item.tone} : {}),
        ...(chosen.item.room !== undefined ? {room: chosen.item.room} : {}),
        scope: 'account',
      });
      continue;
    }

    const entries: SppAggregatedListEntry[] = group.map(g => ({
      shard: g.shard,
      value: g.item.value,
      formattedValue: formatSppValue(g.item.value, g.item.fmt, locale, compactStyle),
      ...(g.item.tone !== undefined ? {tone: g.item.tone} : {}),
      ...(g.item.room !== undefined ? {room: g.item.room} : {}),
    }));

    const declaredAggs = new Set<SppAgg>();
    const declaredFmts = new Set<SppValueFormat>();
    let allFiniteNumbers = true;
    for (const g of group) {
      if (g.item.agg !== undefined) declaredAggs.add(g.item.agg);
      if (g.item.fmt !== undefined) declaredFmts.add(g.item.fmt);
      if (!isFiniteNum(g.item.value)) allFiniteNumbers = false;
    }

    if (group.length >= 2 && declaredAggs.size === 1 && allFiniteNumbers) {
      const agg = [...declaredAggs][0];
      const fmt: SppValueFormat =
        declaredFmts.size === 1 ? [...declaredFmts][0] : (group.find(g => g.item.fmt)?.item.fmt ?? 'number');
      const aggValue = computeArithmeticAgg(
        group.map(g => g.item.value as number),
        agg,
      );
      items.push({
        mode: 'aggregated',
        label: group[0].item.label,
        agg,
        fmt,
        value: aggValue,
        formattedValue: formatSppValue(aggValue, fmt, locale, compactStyle),
        ...(highestTone(group.map(g => g.item.tone))
          ? {tone: highestTone(group.map(g => g.item.tone))}
          : {}),
        entries,
      });
      continue;
    }

    if (group.length >= 2) {
      const first = group[0].item;
      const strictlyIdentical = group.every(
        g =>
          Object.is(g.item.value, first.value) &&
          g.item.room === first.room &&
          g.item.tone === first.tone &&
          g.item.fmt === first.fmt,
      );
      if (strictlyIdentical) {
        items.push({
          mode: 'identical',
          label: first.label,
          shards: group.map(g => g.shard),
          shard: group[0].shard,
          value: first.value,
          formattedValue: formatSppValue(first.value, first.fmt, locale, compactStyle),
          ...(first.tone !== undefined ? {tone: first.tone} : {}),
          ...(first.room !== undefined ? {room: first.room} : {}),
          entries,
        });
        continue;
      }
    }

    items.push({
      mode: 'per-shard',
      label: group[0].item.label,
      entries,
    });
  }

  return {type: 'list', items};
}

function mergeTableBlocks(
  slotEntries: Array<{shard: string; block: SppTableBlock}>,
): SppAggregatedTableBlock[] {
  const groups = new Map<
    string,
    {
      cols: string[];
      rows: SppAggregatedTableRow[];
      roomCols: Set<number | undefined>;
      sourceShards: string[];
    }
  >();
  const groupOrder: string[] = [];

  for (const entry of slotEntries) {
    const signature = JSON.stringify(entry.block.cols);
    let group = groups.get(signature);
    if (!group) {
      group = {
        cols: [...entry.block.cols],
        rows: [],
        roomCols: new Set(),
        sourceShards: [],
      };
      groups.set(signature, group);
      groupOrder.push(signature);
    }
    if (!group.sourceShards.includes(entry.shard)) {
      group.sourceShards.push(entry.shard);
    }
    group.roomCols.add(entry.block.roomCol);
    for (const row of entry.block.rows) {
      group.rows.push({
        shard: entry.shard,
        cells: [...row],
        ...(entry.block.roomCol !== undefined ? {roomCol: entry.block.roomCol} : {}),
      });
    }
  }

  return groupOrder.map(signature => {
    const group = groups.get(signature)!;
    const definedRoomCols = [...group.roomCols].filter(
      (col): col is number => typeof col === 'number',
    );
    const unanimousRoomCol =
      definedRoomCols.length === 1 && group.roomCols.size === 1 ? definedRoomCols[0] : undefined;
    return {
      type: 'table',
      cols: group.cols,
      rows: group.rows,
      ...(unanimousRoomCol !== undefined ? {roomCol: unanimousRoomCol} : {}),
      sourceShards: group.sourceShards,
    };
  });
}

function mergeCards(
  active: readonly ActiveSnapshot[],
  locale: 'zh-Hans' | 'en',
  compactStyle?: CompactNumberStylePreference,
): SppAggregatedCard[] {
  const cardGroups = new Map<string, CardOccurrence[]>();
  const groupOrder: string[] = [];

  for (const snap of active) {
    for (const card of snap.payload.cards ?? []) {
      const key = resolveCardMatchKey(card);
      let list = cardGroups.get(key);
      if (!list) {
        list = [];
        cardGroups.set(key, list);
        groupOrder.push(key);
      }
      list.push({shard: snap.shard, t: snap.payload.t, fetchedAt: snap.fetchedAt, card});
    }
  }

  const result: SppAggregatedCard[] = [];
  for (const key of groupOrder) {
    const group = cardGroups.get(key)!;
    const sourceShards = group.map(g => g.shard);

    if (group.some(g => g.card.scope === 'account')) {
      const accountCandidates = group.filter(g => g.card.scope === 'account');
      const pool = accountCandidates.length > 0 ? accountCandidates : group;
      let chosen = pool[0];
      for (let i = 1; i < pool.length; i += 1) {
        if (isNewerSnapshot(pool[i], chosen)) chosen = pool[i];
      }
      result.push({
        key,
        ...(chosen.card.id !== undefined ? {id: chosen.card.id} : {}),
        title: chosen.card.title,
        ...(chosen.card.badge !== undefined ? {badge: chosen.card.badge} : {}),
        ...(chosen.card.tone !== undefined ? {tone: chosen.card.tone} : {}),
        scope: 'account',
        sourceShards,
        primaryShard: chosen.shard,
        blocks: chosen.card.blocks.map(block =>
          convertSingleCardBlock(block, chosen.shard, locale, compactStyle, 'account'),
        ),
      });
      continue;
    }

    if (group.length === 1) {
      const only = group[0];
      result.push({
        key,
        ...(only.card.id !== undefined ? {id: only.card.id} : {}),
        title: only.card.title,
        ...(only.card.badge !== undefined ? {badge: only.card.badge} : {}),
        ...(only.card.tone !== undefined ? {tone: only.card.tone} : {}),
        scope: 'shard',
        sourceShards: [only.shard],
        primaryShard: only.shard,
        blocks: only.card.blocks.map(block =>
          convertSingleCardBlock(block, only.shard, locale, compactStyle),
        ),
      });
      continue;
    }

    // Multi-Shard card merge: align blocks by (block.type, occurrenceIndexWithinCard).
    interface BlockSlot {
      slotKey: string;
      type: SppBlock['type'];
      entries: Array<{shard: string; t: number; fetchedAt: number | null; block: SppBlock}>;
    }
    const slots = new Map<string, BlockSlot>();
    const slotOrder: string[] = [];

    for (const occ of group) {
      const typeCounts = new Map<SppBlock['type'], number>();
      for (const block of occ.card.blocks) {
        const idx = typeCounts.get(block.type) ?? 0;
        typeCounts.set(block.type, idx + 1);
        const slotKey = `${block.type}#${idx}`;
        let slot = slots.get(slotKey);
        if (!slot) {
          slot = {slotKey, type: block.type, entries: []};
          slots.set(slotKey, slot);
          slotOrder.push(slotKey);
        }
        slot.entries.push({
          shard: occ.shard,
          t: occ.t,
          fetchedAt: occ.fetchedAt,
          block,
        });
      }
    }

    const mergedBlocks: SppAggregatedBlock[] = [];
    for (const slotKey of slotOrder) {
      const slot = slots.get(slotKey)!;
      switch (slot.type) {
        case 'stat':
          mergedBlocks.push(
            mergeStatBlocks(
              slot.entries as Array<{
                shard: string;
                t: number;
                fetchedAt: number | null;
                block: SppStatBlock;
              }>,
              locale,
              compactStyle,
            ),
          );
          break;
        case 'list':
          mergedBlocks.push(
            mergeListBlocks(
              slot.entries as Array<{
                shard: string;
                t: number;
                fetchedAt: number | null;
                block: SppListBlock;
              }>,
              locale,
              compactStyle,
            ),
          );
          break;
        case 'table':
          mergedBlocks.push(
            ...mergeTableBlocks(
              slot.entries as Array<{shard: string; block: SppTableBlock}>,
            ),
          );
          break;
        case 'bar':
          for (const e of slot.entries) {
            mergedBlocks.push({...(e.block as SppBarBlock), shard: e.shard});
          }
          break;
        case 'text':
          for (const e of slot.entries) {
            mergedBlocks.push({...(e.block as SppTextBlock), shard: e.shard});
          }
          break;
      }
    }

    const firstId = group.find(g => g.card.id !== undefined)?.card.id;
    const badges = new Set(group.map(g => g.card.badge));
    const unanimousBadge = badges.size === 1 ? group[0].card.badge : undefined;
    const cardTone = highestTone(group.map(g => g.card.tone));

    result.push({
      key,
      ...(firstId !== undefined ? {id: firstId} : {}),
      title: group[0].card.title,
      ...(unanimousBadge !== undefined ? {badge: unanimousBadge} : {}),
      ...(cardTone !== undefined ? {tone: cardTone} : {}),
      scope: 'shard',
      sourceShards,
      primaryShard: sourceShards[0],
      blocks: mergedBlocks,
    });
  }

  return result;
}

/**
 * Pure cross-Shard aggregator strictly following SPP v1 Section 9:
 * - Admits Shards solely by valid SPP v1 payload (`parse.status === 'ok' && parse.payload !== null`).
 * - Never depends on CPU quotas, server registries, or bot-specific identifiers/copy.
 * - Never guesses numbers from strings or sums unannotated numeric metrics.
 */
export function aggregateSppShards(
  snapshots: readonly SppShardSnapshotInput[],
  options: SppAggregateOptions = {},
): SppAggregatedResult {
  const locale = options.locale ?? 'en';
  const compactStyle = options.compactStyle;

  const deduped = new Map<string, SppShardSnapshotInput>();
  for (const snap of snapshots) {
    const cleanShard = typeof snap?.shard === 'string' ? snap.shard.trim() : '';
    if (!cleanShard) continue;
    deduped.set(cleanShard, {...snap, shard: cleanShard});
  }

  const ordered = [...deduped.values()].sort((a, b) => compareShardName(a.shard, b.shard));
  const active: ActiveSnapshot[] = [];
  const inactiveShards: SppInactiveShardInfo[] = [];
  const failedShards: SppShardErrorInfo[] = [];
  const cachedShards: SppShardErrorInfo[] = [];

  for (const entry of ordered) {
    if (entry.parse?.status === 'ok' && entry.parse.payload !== null) {
      active.push({
        shard: entry.shard,
        payload: entry.parse.payload,
        fetchedAt: entry.fetchedAt ?? null,
        error: entry.error ?? null,
        errorStatus: entry.errorStatus ?? null,
      });
      if (entry.error) {
        cachedShards.push({
          shard: entry.shard,
          error: entry.error,
          errorStatus: entry.errorStatus ?? null,
        });
      }
      continue;
    }

    if (!entry.parse && entry.error) {
      failedShards.push({
        shard: entry.shard,
        error: entry.error,
        errorStatus: entry.errorStatus ?? null,
      });
    } else {
      inactiveShards.push({
        shard: entry.shard,
        status: entry.parse ? entry.parse.status : 'pending',
      });
    }
  }

  let latestSnap: ActiveSnapshot | null = null;
  for (const snap of active) {
    if (
      isNewerSnapshot(
        {t: snap.payload.t, fetchedAt: snap.fetchedAt, shard: snap.shard},
        latestSnap
          ? {t: latestSnap.payload.t, fetchedAt: latestSnap.fetchedAt, shard: latestSnap.shard}
          : null,
      )
    ) {
      latestSnap = snap;
    }
  }

  const latestTick = latestSnap ? latestSnap.payload.t : null;
  const latestTickShard = latestSnap ? latestSnap.shard : null;

  let staleness: SppStaleness | null = null;
  if (latestSnap && options.shardTicks) {
    const knownCurrent = options.shardTicks[latestSnap.shard];
    staleness = computeSppStaleness(latestSnap.payload.t, knownCurrent, {
      thresholdTicks: options.stalenessThresholdTicks,
    });
    if (!staleness) {
      for (const snap of active) {
        const candidate = computeSppStaleness(snap.payload.t, options.shardTicks[snap.shard], {
          thresholdTicks: options.stalenessThresholdTicks,
        });
        if (candidate) {
          staleness = candidate;
          break;
        }
      }
    }
  }

  return {
    activeShards: active.map(s => s.shard),
    inactiveShards,
    failedShards,
    cachedShards,
    latestTick,
    latestTickShard,
    staleness,
    sys: active.length > 0 ? aggregateSys(active) : null,
    alerts: mergeAlerts(active),
    cards: mergeCards(active, locale, compactStyle),
  };
}

export interface SppBatchFetchItemResult<T = unknown> {
  shard: string;
  status: 'fulfilled' | 'rate_limited' | 'error' | 'skipped';
  value?: T;
  error?: unknown;
  httpStatus?: number | null;
  skippedByRateLimit?: boolean;
}

export interface SppBatchFetchOptions<T = unknown> {
  shards: readonly string[];
  concurrency?: number;
  fetchOne: (shard: string) => Promise<T>;
  isRateLimitedResult?: (value: T) => boolean;
  isRateLimitedError?: (error: unknown) => boolean;
}

export interface SppBatchFetchResult<T = unknown> {
  results: SppBatchFetchItemResult<T>[];
  rateLimited: boolean;
  abortedAtShard?: string;
}

function defaultExtractHttpStatus(obj: unknown): number | null {
  if (!obj || typeof obj !== 'object') return null;
  const record = obj as Record<string, unknown>;
  if (typeof record.status === 'number') return record.status;
  if (typeof record.errorStatus === 'number') return record.errorStatus;
  return null;
}

/**
 * Runs a bounded-concurrency Shard fetch queue (default `concurrency = 2`) with an
 * immediate HTTP 429 circuit breaker: once any Shard returns or throws `429`, no
 * unstarted Shards are dispatched and remaining items are marked `skippedByRateLimit`.
 */
export async function runSppShardBatchFetch<T>(
  options: SppBatchFetchOptions<T>,
): Promise<SppBatchFetchResult<T>> {
  const shards = options.shards;
  if (shards.length === 0) {
    return {results: [], rateLimited: false};
  }

  const concurrency = Math.max(
    1,
    Math.min(shards.length, Math.floor(options.concurrency ?? 2)),
  );
  const results = new Array<SppBatchFetchItemResult<T> | undefined>(shards.length).fill(
    undefined,
  );
  let nextIndex = 0;
  let rateLimited = false;
  let abortedAtShard: string | undefined;

  const isRateLimitedValue = (val: T): boolean => {
    if (options.isRateLimitedResult) return options.isRateLimitedResult(val);
    return defaultExtractHttpStatus(val) === 429;
  };

  const isRateLimitedErr = (err: unknown): boolean => {
    if (options.isRateLimitedError) return options.isRateLimitedError(err);
    return defaultExtractHttpStatus(err) === 429;
  };

  async function worker(): Promise<void> {
    while (true) {
      if (rateLimited) return;
      const idx = nextIndex;
      if (idx >= shards.length) return;
      nextIndex += 1;
      const shard = shards[idx];

      try {
        const value = await options.fetchOne(shard);
        if (isRateLimitedValue(value)) {
          if (!rateLimited) {
            rateLimited = true;
            abortedAtShard = shard;
          }
          results[idx] = {
            shard,
            status: 'rate_limited',
            value,
            httpStatus: 429,
          };
          return;
        }
        results[idx] = {
          shard,
          status: 'fulfilled',
          value,
        };
      } catch (error) {
        if (isRateLimitedErr(error)) {
          if (!rateLimited) {
            rateLimited = true;
            abortedAtShard = shard;
          }
          results[idx] = {
            shard,
            status: 'rate_limited',
            error,
            httpStatus: 429,
          };
          return;
        }
        results[idx] = {
          shard,
          status: 'error',
          error,
          httpStatus: defaultExtractHttpStatus(error),
        };
      }
    }
  }

  const workers = Array.from({length: concurrency}, () => worker());
  await Promise.all(workers);

  const finalResults: SppBatchFetchItemResult<T>[] = results.map((item, idx) => {
    if (item) return item;
    return {
      shard: shards[idx],
      status: 'skipped',
      skippedByRateLimit: true,
    };
  });

  return {
    results: finalResults,
    rateLimited,
    ...(abortedAtShard !== undefined ? {abortedAtShard} : {}),
  };
}
