import type {ScreepsUserOverviewResponse, ScreepsUserOverviewShardData} from './screeps-api.ts';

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
}

export interface NormalizedStatSeries {
  statName: OfficialStatKey;
  interval: OverviewInterval;
  points: ChartPoint[];
  total: number;
  average: number;
  peak: number;
  min: number;
  latest: number;
}

export interface ChartPaths {
  linePath: string;
  areaPath: string;
  coords: Array<{x: number; y: number; value: number; endTime: number}>;
  minVal: number;
  maxVal: number;
  isFlatZero: boolean;
}

const MIN_VALID_EPOCH_MS = 1_420_070_400_000; // 2015-01-01T00:00:00.000Z
const MAX_VALID_EPOCH_MS = 4_102_444_800_000; // 2100-01-01T00:00:00.000Z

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

export function normalizeOverviewSeries(
  payload: ScreepsUserOverviewResponse | null | undefined,
  statName: OfficialStatKey,
  interval: OverviewInterval,
  shardFilter?: string,
): NormalizedStatSeries {
  const bucketTotals = new Map<number, number>();
  const payloadGametimes = Array.isArray(payload?.gametimes) ? payload.gametimes : [];
  const normalizedShardFilter =
    typeof shardFilter === 'string' && shardFilter.trim() ? shardFilter.trim() : 'all';
  const isSingleShardFiltered = normalizedShardFilter !== 'all';

  let usedShardStructure = false;
  const shardsContainer =
    payload?.shards && typeof payload.shards === 'object' && !Array.isArray(payload.shards)
      ? (payload.shards as Record<string, ScreepsUserOverviewShardData>)
      : null;

  if (shardsContainer) {
    // Check whether the official multi-shard nested structure contains any data across shards
    const probeTotals = new Map<number, number>();
    let totalShardPoints = 0;
    for (const shardData of Object.values(shardsContainer)) {
      totalShardPoints += collectShardStatsPoints(shardData, probeTotals, payloadGametimes);
    }

    if (totalShardPoints > 0) {
      usedShardStructure = true;
      if (isSingleShardFiltered) {
        collectShardStatsPoints(
          shardsContainer[normalizedShardFilter],
          bucketTotals,
          payloadGametimes,
        );
      } else {
        for (const [endTime, value] of probeTotals.entries()) {
          bucketTotals.set(endTime, value);
        }
      }
    }
  }

  if (!usedShardStructure) {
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
  }

  const sortedPoints: ChartPoint[] = Array.from(bucketTotals.entries())
    .map(([endTime, value]) => ({endTime, value}))
    .sort((a, b) => a.endTime - b.endTime);

  const values = sortedPoints.map(p => p.value);
  const sum = values.reduce((acc, v) => acc + v, 0);
  const explicitTotal = !isSingleShardFiltered ? Number(payload?.totals?.[statName]) : Number.NaN;
  const hasValidExplicitTotal = Number.isFinite(explicitTotal) && explicitTotal >= 0;
  const total =
    sortedPoints.length > 0
      ? sum > 0
        ? sum
        : hasValidExplicitTotal
          ? explicitTotal
          : 0
      : hasValidExplicitTotal
        ? explicitTotal
        : 0;
  const average = values.length > 0 ? sum / values.length : 0;
  const peak = values.length > 0 ? Math.max(...values) : 0;
  const min = values.length > 0 ? Math.min(...values) : 0;
  const latest = values.length > 0 ? values[values.length - 1] : 0;

  return {
    statName,
    interval,
    points: sortedPoints,
    total,
    average,
    peak,
    min,
    latest,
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
