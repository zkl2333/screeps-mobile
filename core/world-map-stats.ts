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

export function parseSignDatetime(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const asNum = Number(trimmed);
    if (Number.isFinite(asNum)) {
      return asNum > 0 ? asNum : null;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function resolveSignTimestampMs(
  sign: {datetime?: number | string | null; time?: number | null} | null | undefined,
  clock?: ShardClock | null,
): number | null {
  if (!sign) return null;
  const direct = parseSignDatetime(sign.datetime);
  if (direct !== null) return direct;

  const signTick =
    typeof sign.time === 'number' && Number.isFinite(sign.time) && sign.time > 0
      ? sign.time
      : null;
  if (signTick === null) return null;
  if (signTick >= 1e12) return signTick;
  if (
    !clock ||
    !Number.isFinite(clock.tick) ||
    clock.tick <= 0 ||
    !(clock.tickMs > 0) ||
    !Number.isFinite(clock.sampledAt) ||
    clock.sampledAt <= 0
  ) {
    return null;
  }
  return clock.sampledAt + (signTick - clock.tick) * clock.tickMs;
}

export function resolveOwnerBadgeAlpha(isReserved: boolean): number {
  return isReserved ? 0.5 : 1;
}
