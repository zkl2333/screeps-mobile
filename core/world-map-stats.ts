export const heatMetrics = {
  pvpDamage: '#EC4899',
  energyControl: '#38BDF8',
  energyHarvested: '#F59E0B',
  energyConstruction: '#4ADE80',
  energyCreeps: '#FB923C',
  creepsProduced: '#A78BFA',
  creepsLost: '#F43F5E',
  powerProcessed: '#EF4444',
} as const;
export const heatPeriods = [8, 180, 1440] as const;
export type HeatPeriod = typeof heatPeriods[number];
export type HeatMetric = keyof typeof heatMetrics;
export type HeatMode = `${HeatMetric}${HeatPeriod}`;
export const composeHeatMode = (metric: HeatMetric, period: HeatPeriod): HeatMode =>
  `${metric}${period}`;

export const heatModes = (Object.keys(heatMetrics) as HeatMetric[]).flatMap(metric =>
  heatPeriods.map(period => ({metric, period, id: composeHeatMode(metric, period)})),
);

export function parseHeatMode(mode: string) {
  return heatModes.find(item => item.id === mode);
}

export function heatFill(accent: string, ratio: number, overview = false) {
  const rgb = parseInt(accent.slice(1), 16);
  const alpha = (overview ? 0.26 : 0.18) + ratio * (overview ? 0.56 : 0.44);
  return `rgba(${rgb >> 16}, ${(rgb >> 8) & 255}, ${rgb & 255}, ${alpha.toFixed(2)})`;
}

export function showClaimMask(highlightMode: string): boolean {
  return highlightMode === 'claimable';
}

export function showPowerMask(highlightMode: string): boolean {
  return highlightMode === 'power';
}

export interface ShardClock {
  tick: number;
  tickMs: number;
  sampledAt: number;
}

export function safeModeDeadline(until?: number | null, clock?: ShardClock | null) {
  if (!until || !Number.isFinite(until)) return null;
  if (until >= 1e12) return until;
  // Tick lengths are shard-specific and can change between samples.
  if (!clock || !(clock.tickMs > 0) || !Number.isFinite(clock.sampledAt)) return null;
  return clock.sampledAt + (until - clock.tick) * clock.tickMs;
}

export function isSafeModeActive(
  room: {safeMode?: boolean; safeModeUntil?: number | null},
  now: number,
  clock?: ShardClock | null,
) {
  const deadline = safeModeDeadline(room.safeModeUntil, clock);
  return !!room.safeMode && (deadline === null || deadline > now);
}

export function resolveOwnerBadgeAlpha(isReserved: boolean): number {
  return isReserved ? 0.5 : 1;
}

export function shouldDrawBadgeBackdrop(alpha: number, hasImage: boolean): boolean {
  return !hasImage || alpha >= 1;
}
