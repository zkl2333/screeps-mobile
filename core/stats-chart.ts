import type {ScreepsUserOverviewResponse, ScreepsUserOverviewShardData} from './screeps-api.ts';
import {compareShardName} from './shard-palette.ts';

export const OFFICIAL_STAT_KEYS = [
  'energyHarvested',
  'energyControl',
  'energyConstruction',
  'energyCreeps',
  'creepsProduced',
  'creepsLost',
  'powerProcessed',
] as const;

export type OfficialStatKey = (typeof OFFICIAL_STAT_KEYS)[number];
export type OverviewInterval = 8 | 180 | 1440;

export interface ChartPoint {
  endTime: number;
  value: number;
  partial?: boolean;
  byShard?: Record<string, number>;
  allShardsValue?: number;
}

export interface NormalizedStatSeries {
  statName: OfficialStatKey;
  interval: OverviewInterval;
  points: ChartPoint[];
  hasPartialTail: boolean;
  total: number;
  average: number;
  peak: number;
  min: number;
  latest: number;
  shards: string[];
  allShardsTotal: number;
}

export interface ChartPaths {
  linePath: string;
  partialLinePath?: string;
  areaPath: string;
  coords: Array<{x: number; y: number; value: number; endTime: number}>;
  minVal: number;
  maxVal: number;
  isFlatZero: boolean;
}

const MIN_VALID_EPOCH_MS = 1_420_070_400_000; // 2015-01-01T00:00:00.000Z
const MAX_VALID_EPOCH_MS = 4_102_444_800_000; // 2100-01-01T00:00:00.000Z

interface ShardBucketPoint {
  endTime: number;
  value: number;
}

interface MergedShardBucket {
  endTime: number;
  byShard: Record<string, number>;
  total: number;
}

function isValidEpochMs(value: number): boolean {
  return Number.isFinite(value) && value >= MIN_VALID_EPOCH_MS && value <= MAX_VALID_EPOCH_MS;
}

function isValidIntervalBucketIndex(value: number, interval: OverviewInterval): boolean {
  if (!Number.isFinite(value) || value <= 0 || value >= MIN_VALID_EPOCH_MS) return false;
  const bucketMs = value * interval * 60_000;
  return bucketMs >= MIN_VALID_EPOCH_MS && bucketMs <= MAX_VALID_EPOCH_MS;
}

export function resolveBucketEndEpochMs(endTime: number, interval: OverviewInterval): number | null {
  if (isValidEpochMs(endTime)) return endTime;
  return isValidIntervalBucketIndex(endTime, interval) ? endTime * interval * 60_000 : null;
}

function accumulatePointsFromArray(
  arr: unknown[],
  bucketTotals: Map<number, number>,
  gametimes: number[],
): number {
  let count = 0;
  arr.forEach((item, idx) => {
    if (typeof item === 'number') {
      const val = Number.isFinite(item) ? Math.max(0, item) : 0;
      const rawEnd = Number(gametimes[idx] ?? idx);
      const endTime = Number.isFinite(rawEnd) ? rawEnd : idx;
      bucketTotals.set(endTime, (bucketTotals.get(endTime) ?? 0) + val);
      count += 1;
      return;
    }
    if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const rawVal = Number(obj.value ?? 0);
      const val = Number.isFinite(rawVal) ? Math.max(0, rawVal) : 0;
      const rawEnd = Number(obj.endTime ?? gametimes[idx] ?? idx);
      const endTime = Number.isFinite(rawEnd) ? rawEnd : idx;
      bucketTotals.set(endTime, (bucketTotals.get(endTime) ?? 0) + val);
      count += 1;
    }
  });
  return count;
}

function collectShardStatsPoints(
  shardData: ScreepsUserOverviewShardData | undefined,
  bucketTotals: Map<number, number>,
  fallbackGametimes: number[],
): number {
  if (!shardData || typeof shardData !== 'object') return 0;
  const shardGametimes = Array.isArray(shardData.gametimes)
    ? shardData.gametimes
    : fallbackGametimes;
  const stats = shardData.stats;
  if (!stats || typeof stats !== 'object') return 0;
  if (Array.isArray(stats)) {
    return accumulatePointsFromArray(stats, bucketTotals, shardGametimes);
  }
  let count = 0;
  for (const roomSeries of Object.values(stats as Record<string, unknown>)) {
    if (Array.isArray(roomSeries)) {
      count += accumulatePointsFromArray(roomSeries, bucketTotals, shardGametimes);
    }
  }
  return count;
}

function computeMinimumPositiveStep(sequences: readonly ShardBucketPoint[][]): number | null {
  let minStep: number | null = null;
  for (const seq of sequences) {
    for (let i = 1; i < seq.length; i++) {
      const delta = seq[i].endTime - seq[i - 1].endTime;
      if (delta > 0 && (minStep === null || delta < minStep)) {
        minStep = delta;
      }
    }
  }
  return minStep;
}

function defaultBucketToleranceMs(interval: OverviewInterval): number {
  // Tolerance stays strictly under half of the nominal bucket width for each overview interval
  return Math.floor(interval * 60_000 * 0.45);
}

function mergeByToleranceClusters(
  entries: Array<{shard: string; points: ShardBucketPoint[]}>,
  tolerance: number,
): MergedShardBucket[] {
  const flat: Array<{shard: string; endTime: number; value: number}> = [];
  for (const entry of entries) {
    for (const pt of entry.points) {
      flat.push({shard: entry.shard, endTime: pt.endTime, value: pt.value});
    }
  }
  flat.sort((a, b) => a.endTime - b.endTime || compareShardName(a.shard, b.shard));

  const clusters: Array<{
    minEndTime: number;
    maxEndTime: number;
    byShard: Record<string, number>;
    usedShards: Set<string>;
    total: number;
  }> = [];

  for (const item of flat) {
    const last = clusters[clusters.length - 1];
    if (
      last &&
      !last.usedShards.has(item.shard) &&
      item.endTime - last.minEndTime <= tolerance
    ) {
      last.usedShards.add(item.shard);
      last.byShard[item.shard] = (last.byShard[item.shard] ?? 0) + item.value;
      last.total += item.value;
      if (item.endTime > last.maxEndTime) {
        last.maxEndTime = item.endTime;
      }
    } else {
      clusters.push({
        minEndTime: item.endTime,
        maxEndTime: item.endTime,
        byShard: {[item.shard]: item.value},
        usedShards: new Set([item.shard]),
        total: item.value,
      });
    }
  }

  return clusters.map(cluster => ({
    endTime: cluster.maxEndTime,
    byShard: cluster.byShard,
    total: cluster.total,
  }));
}

function mergeByExactEndTime(
  entries: Array<{shard: string; points: ShardBucketPoint[]}>,
): MergedShardBucket[] {
  const map = new Map<number, MergedShardBucket>();
  for (const entry of entries) {
    for (const pt of entry.points) {
      let bucket = map.get(pt.endTime);
      if (!bucket) {
        bucket = {endTime: pt.endTime, byShard: {}, total: 0};
        map.set(pt.endTime, bucket);
      }
      bucket.byShard[entry.shard] = (bucket.byShard[entry.shard] ?? 0) + pt.value;
      bucket.total += pt.value;
    }
  }
  return Array.from(map.values()).sort((a, b) => a.endTime - b.endTime);
}

function mergeByTailAlignment(
  entries: Array<{shard: string; points: ShardBucketPoint[]}>,
): MergedShardBucket[] {
  const maxLen = entries.reduce((max, entry) => Math.max(max, entry.points.length), 0);
  if (maxLen === 0) return [];

  // Choose the shard with the most buckets (tie-broken by shard name) as representative timeline
  const sortedForRep = [...entries].sort(
    (a, b) => b.points.length - a.points.length || compareShardName(a.shard, b.shard),
  );

  const buckets: MergedShardBucket[] = Array.from({length: maxLen}, () => ({
    endTime: 0,
    byShard: {},
    total: 0,
  }));

  for (const entry of sortedForRep) {
    const offset = maxLen - entry.points.length;
    for (let i = 0; i < entry.points.length; i++) {
      const target = buckets[offset + i];
      const pt = entry.points[i];
      if (target.endTime === 0 && pt.endTime > 0) {
        target.endTime = pt.endTime;
      }
      target.byShard[entry.shard] = (target.byShard[entry.shard] ?? 0) + pt.value;
      target.total += pt.value;
    }
  }

  return buckets;
}

function mergeMultiShardSeries(
  entries: Array<{shard: string; points: ShardBucketPoint[]}>,
  interval: OverviewInterval,
): MergedShardBucket[] {
  if (entries.length === 0) return [];
  if (entries.length === 1) {
    const only = entries[0];
    return only.points.map(pt => ({
      endTime: pt.endTime,
      byShard: {[only.shard]: pt.value},
      total: pt.value,
    }));
  }

  const allPoints = entries.flatMap(e => e.points);
  const allEpochMs = allPoints.length > 0 && allPoints.every(pt => isValidEpochMs(pt.endTime));
  if (allEpochMs) {
    const minStep = computeMinimumPositiveStep(entries.map(e => e.points));
    const nominalTolerance = defaultBucketToleranceMs(interval);
    const tolerance =
      minStep !== null
        ? Math.min(Math.floor(minStep * 0.49), nominalTolerance)
        : nominalTolerance;
    return mergeByToleranceClusters(entries, Math.max(0, tolerance));
  }

  const allBucketIndices =
    allPoints.length > 0 && allPoints.every(pt => isValidIntervalBucketIndex(pt.endTime, interval));
  if (allBucketIndices) {
    // Check if shards share at least one exact bucket index (standard aligned UTC buckets)
    const seen = new Set<number>();
    let hasCrossShardOverlap = false;
    for (const entry of entries) {
      for (const pt of entry.points) {
        if (seen.has(pt.endTime)) {
          hasCrossShardOverlap = true;
          break;
        }
      }
      if (hasCrossShardOverlap) break;
      for (const pt of entry.points) {
        seen.add(pt.endTime);
      }
    }

    if (hasCrossShardOverlap) {
      return mergeByExactEndTime(entries);
    }

    // Interleaved offset bucket indices (zero overlap with internal stride >= 2): align by half-stride tolerance
    const minStep = computeMinimumPositiveStep(entries.map(e => e.points));
    if (minStep !== null && minStep >= 2) {
      return mergeByToleranceClusters(entries, Math.floor(minStep * 0.5));
    }

    return mergeByExactEndTime(entries);
  }

  // Non-epoch timestamps (e.g. per-shard gameTime or synthetic array indices): align tails (latest-to-latest)
  return mergeByTailAlignment(entries);
}

export function normalizeOverviewSeries(
  payload: ScreepsUserOverviewResponse | null | undefined,
  statName: OfficialStatKey,
  interval: OverviewInterval,
  shardFilter?: string,
  {nowMs = Date.now()}: {nowMs?: number} = {},
): NormalizedStatSeries {
  const payloadGametimes = Array.isArray(payload?.gametimes) ? payload.gametimes : [];
  const normalizedShardFilter =
    typeof shardFilter === 'string' && shardFilter.trim() ? shardFilter.trim() : 'all';
  const isSingleShardFiltered = normalizedShardFilter !== 'all';

  let usedShardStructure = false;
  const shardsContainer =
    payload?.shards && typeof payload.shards === 'object' && !Array.isArray(payload.shards)
      ? (payload.shards as Record<string, ScreepsUserOverviewShardData>)
      : null;

  let sortedPoints: ChartPoint[] = [];
  let participatingShards: string[] = [];
  let allShardsSum = 0;

  if (shardsContainer) {
    const perShardEntries: Array<{shard: string; points: ShardBucketPoint[]; total: number}> = [];
    let totalShardPoints = 0;

    for (const [shardName, shardData] of Object.entries(shardsContainer)) {
      const shardMap = new Map<number, number>();
      const collected = collectShardStatsPoints(shardData, shardMap, payloadGametimes);
      totalShardPoints += collected;
      if (shardMap.size > 0) {
        const points = Array.from(shardMap.entries())
          .map(([endTime, value]) => ({endTime, value}))
          .sort((a, b) => a.endTime - b.endTime);
        const total = points.reduce((acc, p) => acc + p.value, 0);
        perShardEntries.push({shard: shardName, points, total});
      }
    }

    if (totalShardPoints > 0) {
      usedShardStructure = true;
      participatingShards = [...perShardEntries]
        .sort((a, b) => b.total - a.total || compareShardName(a.shard, b.shard))
        .map(e => e.shard);

      const merged = mergeMultiShardSeries(
        perShardEntries.map(e => ({shard: e.shard, points: e.points})),
        interval,
      );
      allShardsSum = merged.reduce((acc, b) => acc + b.total, 0);

      if (isSingleShardFiltered) {
        const targetEntry = perShardEntries.find(e => e.shard === normalizedShardFilter);
        if (targetEntry) {
          // Preserve each aligned bucket's full-account total so single-shard inspector can compute bucket share
          const singlePoints: ChartPoint[] = [];
          for (const bucket of merged) {
            if (Object.prototype.hasOwnProperty.call(bucket.byShard, normalizedShardFilter)) {
              const shardVal = bucket.byShard[normalizedShardFilter];
              singlePoints.push({
                endTime: bucket.endTime,
                value: shardVal,
                byShard: {[normalizedShardFilter]: shardVal},
                allShardsValue: bucket.total,
              });
            }
          }
          sortedPoints = singlePoints;
        } else {
          sortedPoints = [];
        }
      } else {
        sortedPoints = merged.map(bucket => ({
          endTime: bucket.endTime,
          value: bucket.total,
          byShard: {...bucket.byShard},
          allShardsValue: bucket.total,
        }));
      }
    }
  }

  if (!usedShardStructure) {
    const bucketTotals = new Map<number, number>();
    const statsContainer = payload?.stats;
    if (Array.isArray(statsContainer)) {
      accumulatePointsFromArray(statsContainer, bucketTotals, payloadGametimes);
    } else if (statsContainer && typeof statsContainer === 'object') {
      const statObj = statsContainer as Record<string, unknown>;
      if (Array.isArray(statObj[statName])) {
        accumulatePointsFromArray(statObj[statName], bucketTotals, payloadGametimes);
      } else {
        // Single-shard / private server room-keyed map: aggregate all rooms by endTime
        for (const value of Object.values(statObj)) {
          if (Array.isArray(value)) {
            accumulatePointsFromArray(value, bucketTotals, payloadGametimes);
          }
        }
      }
    }

    sortedPoints = Array.from(bucketTotals.entries())
      .map(([endTime, value]) => ({endTime, value}))
      .sort((a, b) => a.endTime - b.endTime);
    allShardsSum = sortedPoints.reduce((acc, p) => acc + p.value, 0);
  }

  for (const point of sortedPoints) {
    const endMs = resolveBucketEndEpochMs(point.endTime, interval);
    if (endMs !== null && endMs > nowMs) point.partial = true;
  }
  const completedPoints = sortedPoints.filter(p => !p.partial);
  const statsBasis = completedPoints.length ? completedPoints : sortedPoints;
  const values = sortedPoints.map(p => p.value);
  const sum = values.reduce((acc, v) => acc + v, 0);
  const rawExplicitTotal = Number(payload?.totals?.[statName]);
  const hasValidExplicitTotal = Number.isFinite(rawExplicitTotal) && rawExplicitTotal >= 0;

  const allShardsTotal =
    allShardsSum > 0
      ? allShardsSum
      : hasValidExplicitTotal
        ? rawExplicitTotal
        : 0;

  const total = isSingleShardFiltered
    ? sum
    : sortedPoints.length > 0
      ? sum > 0
        ? sum
        : hasValidExplicitTotal
          ? rawExplicitTotal
          : 0
      : hasValidExplicitTotal
        ? rawExplicitTotal
        : 0;

  const average = statsBasis.length
    ? statsBasis.reduce((acc, p) => acc + p.value, 0) / statsBasis.length
    : 0;
  const peak = values.length > 0 ? Math.max(...values) : 0;
  const min = statsBasis.length ? Math.min(...statsBasis.map(p => p.value)) : 0;
  const latest = statsBasis[statsBasis.length - 1]?.value ?? 0;

  return {
    statName,
    interval,
    points: sortedPoints,
    hasPartialTail: sortedPoints[sortedPoints.length - 1]?.partial === true,
    total,
    average,
    peak,
    min,
    latest,
    shards: participatingShards,
    allShardsTotal,
  };
}

export function buildChartPaths(
  points: ChartPoint[],
  width: number,
  height: number,
  padding = {top: 10, right: 8, bottom: 10, left: 8},
): ChartPaths {
  const safeW = Math.max(10, width);
  const safeH = Math.max(10, height);
  const plotW = Math.max(1, safeW - padding.left - padding.right);
  const plotH = Math.max(1, safeH - padding.top - padding.bottom);
  const baseY = padding.top + plotH;

  if (!points.length) {
    return {
      linePath: '',
      areaPath: '',
      coords: [],
      minVal: 0,
      maxVal: 0,
      isFlatZero: true,
    };
  }

  const values = points.map(p => (Number.isFinite(p.value) ? Math.max(0, p.value) : 0));
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const isFlatZero = maxVal === 0;

  const span = maxVal - minVal;
  const coords = points.map((pt, idx) => {
    const x =
      points.length === 1
        ? padding.left + plotW / 2
        : padding.left + (idx / (points.length - 1)) * plotW;

    let y: number;
    if (isFlatZero) {
      y = baseY;
    } else if (span === 0) {
      y = padding.top + plotH * 0.45;
    } else {
      const ratio = (pt.value - minVal) / span;
      y = padding.top + (1 - ratio) * plotH;
    }

    return {
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      value: pt.value,
      endTime: pt.endTime,
    };
  });

  if (coords.length === 1) {
    const only = coords[0];
    const x0 = padding.left;
    const x1 = padding.left + plotW;
    const linePath = `M${x0} ${only.y} L${x1} ${only.y}`;
    const areaPath = `${linePath} L${x1} ${baseY} L${x0} ${baseY} Z`;
    return {linePath, areaPath, coords, minVal, maxVal, isFlatZero};
  }

  const lineParts = coords.map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x} ${pt.y}`);
  const linePath = lineParts.join(' ');
  const first = coords[0];
  const last = coords[coords.length - 1];
  const areaPath = `${linePath} L${last.x} ${baseY} L${first.x} ${baseY} Z`;

  return {
    linePath,
    areaPath,
    coords,
    minVal,
    maxVal,
    isFlatZero,
  };
}

export function buildSmoothChartPaths(
  points: ChartPoint[],
  width: number,
  height: number,
  padding = {top: 14, right: 8, bottom: 22, left: 42},
  forcedMaxY?: number,
): ChartPaths {
  const safeW = Math.max(10, width);
  const safeH = Math.max(10, height);
  const plotW = Math.max(1, safeW - padding.left - padding.right);
  const plotH = Math.max(1, safeH - padding.top - padding.bottom);
  const baseY = padding.top + plotH;

  if (!points.length) {
    return {
      linePath: '',
      areaPath: '',
      coords: [],
      minVal: 0,
      maxVal: 0,
      isFlatZero: true,
    };
  }

  const values = points.map(p => (Number.isFinite(p.value) ? Math.max(0, p.value) : 0));
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const isFlatZero = maxVal === 0;
  const maxY = forcedMaxY && forcedMaxY > 0 ? forcedMaxY : Math.max(maxVal * 1.16, 1);

  const coords = points.map((pt, idx) => {
    const val = Number.isFinite(pt.value) ? Math.max(0, pt.value) : 0;
    const x =
      points.length === 1
        ? padding.left + plotW / 2
        : padding.left + (idx / (points.length - 1)) * plotW;
    const y = isFlatZero ? baseY : baseY - (val / maxY) * plotH;
    return {
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      value: val,
      endTime: pt.endTime,
    };
  });

  if (coords.length === 1) {
    const only = coords[0];
    const x0 = padding.left;
    const x1 = padding.left + plotW;
    const linePath = `M${x0} ${only.y} L${x1} ${only.y}`;
    const areaPath = `${linePath} L${x1} ${baseY} L${x0} ${baseY} Z`;
    return {linePath, areaPath, coords, minVal, maxVal, isFlatZero};
  }

  let partialLinePath: string | undefined;
  let linePath = `M${coords[0].x} ${coords[0].y}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    const midX = Math.round(((p0.x + p1.x) / 2) * 100) / 100;
    const segment = ` C${midX} ${p0.y}, ${midX} ${p1.y}, ${p1.x} ${p1.y}`;
    if (i === coords.length - 2 && points[i + 1].partial) {
      partialLinePath = `M${p0.x} ${p0.y}${segment}`;
    } else {
      linePath += segment;
    }
  }
  const first = coords[0];
  const last = coords[coords.length - (partialLinePath ? 2 : 1)];
  const areaPath = first === last ? '' : `${linePath} L${last.x} ${baseY} L${first.x} ${baseY} Z`;

  return {
    linePath,
    partialLinePath,
    areaPath,
    coords,
    minVal,
    maxVal,
    isFlatZero,
  };
}

function formatLocalTimeLabel(epochMs: number, interval: OverviewInterval): string {
  const d = new Date(epochMs);
  if (interval === 1440) {
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${mm}/${dd}`;
  }
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${min}`;
}

export function formatChartTickLabel(endTime: number, interval: OverviewInterval): string {
  if (!Number.isFinite(endTime) || endTime <= 0) return '—';
  // Screeps overview endTime can be epoch ms, interval-bucket index, or game tick
  if (endTime > 1_000_000_000_000) {
    return formatLocalTimeLabel(endTime, interval);
  }
  const bucketMs = endTime * interval * 60_000;
  if (bucketMs >= MIN_VALID_EPOCH_MS && bucketMs <= MAX_VALID_EPOCH_MS) {
    return formatLocalTimeLabel(bucketMs, interval);
  }
  return `#${Math.round(endTime)}`;
}
