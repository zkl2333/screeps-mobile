import type {ScreepsUserOverviewResponse} from './screeps-api.ts';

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

export function normalizeOverviewSeries(
  payload: ScreepsUserOverviewResponse | null | undefined,
  statName: OfficialStatKey,
  interval: OverviewInterval,
): NormalizedStatSeries {
  const rawPoints: ChartPoint[] = [];

  const statsContainer = payload?.stats;
  let candidate: unknown = null;

  if (Array.isArray(statsContainer)) {
    candidate = statsContainer;
  } else if (statsContainer && typeof statsContainer === 'object') {
    const statObj = statsContainer as Record<string, unknown>;
    if (Array.isArray(statObj[statName])) {
      candidate = statObj[statName];
    } else {
      // Fallback: if stats contains a single array entry under another key or nested rooms
      for (const value of Object.values(statObj)) {
        if (Array.isArray(value)) {
          candidate = value;
          break;
        }
      }
    }
  }

  const gametimes = Array.isArray(payload?.gametimes) ? payload.gametimes : [];

  if (Array.isArray(candidate)) {
    candidate.forEach((item, idx) => {
      if (typeof item === 'number') {
        const val = Number.isFinite(item) ? Math.max(0, item) : 0;
        const endTime = Number(gametimes[idx] ?? idx);
        rawPoints.push({endTime: Number.isFinite(endTime) ? endTime : idx, value: val});
        return;
      }
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const val = Number(obj.value ?? 0);
        const endTime = Number(obj.endTime ?? gametimes[idx] ?? idx);
        rawPoints.push({
          endTime: Number.isFinite(endTime) ? endTime : idx,
          value: Number.isFinite(val) ? Math.max(0, val) : 0,
        });
      }
    });
  }

  const sortedPoints = [...rawPoints].sort((a, b) => a.endTime - b.endTime);

  const values = sortedPoints.map(p => p.value);
  const sum = values.reduce((acc, v) => acc + v, 0);
  const explicitTotal = Number(payload?.totals?.[statName]);
  const total = Number.isFinite(explicitTotal) && explicitTotal >= 0 && sortedPoints.length === 0
    ? explicitTotal
    : sortedPoints.length > 0
      ? (Number.isFinite(explicitTotal) && explicitTotal > sum ? explicitTotal : sum)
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

export function formatChartTickLabel(endTime: number, interval: OverviewInterval): string {
  if (!Number.isFinite(endTime) || endTime <= 0) return '—';
  // Screeps overview endTime can be epoch ms/s or tick; handle epoch ms cleanly if large
  if (endTime > 1_000_000_000_000) {
    const d = new Date(endTime);
    if (interval === 1440) {
      return `${d.getMonth() + 1}/${d.getDate()}`;
    }
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return `#${Math.round(endTime)}`;
}
