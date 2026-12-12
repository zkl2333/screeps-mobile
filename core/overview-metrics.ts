import type {RoomSummary} from './overview.ts';

export const LOW_TOWER_ENERGY_THRESHOLD = 300;

export interface EmpireRoomMetrics {
  roomCount: number;
  shardCount: number;
  totalCreeps: number;
  totalStoredEnergy: number;
  hostileRoomCount: number;
  nukeRoomCount: number;
  lowTowerRoomCount: number;
  alertRoomCount: number;
  hasCriticalAlert: boolean;
  hasWarningAlert: boolean;
}

export function isRoomLowTower(room: Pick<RoomSummary, 'towerCount' | 'towerMinEnergy'>): boolean {
  return room.towerCount > 0 && (room.towerMinEnergy ?? 999) < LOW_TOWER_ENERGY_THRESHOLD;
}

export function getRoomAlertPriority(
  room: Pick<RoomSummary, 'hostileCreeps' | 'incomingNukes' | 'towerCount' | 'towerMinEnergy'>,
): number {
  let score = 0;
  if ((room.incomingNukes?.count ?? 0) > 0) score += 4;
  if (room.hostileCreeps > 0) score += 2;
  if (isRoomLowTower(room)) score += 1;
  return score;
}

export function summarizeEmpireRooms(rooms: readonly RoomSummary[]): EmpireRoomMetrics {
  const shardSet = new Set<string>();
  let totalCreeps = 0;
  let totalStoredEnergy = 0;
  let hostileRoomCount = 0;
  let nukeRoomCount = 0;
  let lowTowerRoomCount = 0;
  let alertRoomCount = 0;

  for (const room of rooms) {
    if (room.shard) shardSet.add(room.shard);
    totalCreeps += Math.max(0, Number(room.creeps) || 0);
    totalStoredEnergy += Math.max(0, Number(room.storedEnergy) || 0);

    const hasHostile = room.hostileCreeps > 0;
    const hasNuke = (room.incomingNukes?.count ?? 0) > 0;
    const hasLowTower = isRoomLowTower(room);

    if (hasHostile) hostileRoomCount += 1;
    if (hasNuke) nukeRoomCount += 1;
    if (hasLowTower) lowTowerRoomCount += 1;
    if (hasHostile || hasNuke || hasLowTower) alertRoomCount += 1;
  }

  const hasCriticalAlert = hostileRoomCount > 0 || nukeRoomCount > 0;
  const hasWarningAlert = !hasCriticalAlert && lowTowerRoomCount > 0;

  return {
    roomCount: rooms.length,
    shardCount: shardSet.size,
    totalCreeps,
    totalStoredEnergy,
    hostileRoomCount,
    nukeRoomCount,
    lowTowerRoomCount,
    alertRoomCount,
    hasCriticalAlert,
    hasWarningAlert,
  };
}

export function sortRoomsByAlertPriority<T extends RoomSummary>(rooms: readonly T[]): T[] {
  return [...rooms].sort((a, b) => getRoomAlertPriority(b) - getRoomAlertPriority(a));
}

export function formatCompactTick(tick: number | null | undefined): string {
  if (tick === null || tick === undefined || !Number.isFinite(tick) || tick < 0) return '—';
  if (tick >= 1_000_000) {
    return `#${(tick / 1_000_000).toFixed(1)}M`;
  }
  if (tick >= 10_000) {
    return `#${(tick / 1_000).toFixed(1)}k`;
  }
  return `#${Math.round(tick).toLocaleString('en-US')}`;
}
