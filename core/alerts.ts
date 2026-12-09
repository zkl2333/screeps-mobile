import type {RoomSummary} from './overview.ts';

export type AlertSeverity = 'critical' | 'warning' | 'info';
export type AlertCategory = 'nuke' | 'pvp' | 'hostile' | 'lowTower' | 'safeMode';

export interface EmpireAlert {
  id: string;
  severity: AlertSeverity;
  category: AlertCategory;
  shard: string;
  roomName: string;
  title: string;
  detail: string;
  remainingTicks?: number | null;
  estimatedTimeText?: string;
  lastTick?: number;
}

export interface ExperimentalNukeEntry {
  _id?: string;
  room?: string;
  x?: number;
  y?: number;
  landTime?: number;
  launchRoomName?: string;
}

export interface ExperimentalPvpRoomEntry {
  _id?: string;
  room?: string;
  lastPvpTime?: number;
}

export interface BuildEmpireAlertsInput {
  rooms: RoomSummary[];
  shardTimes?: Record<string, number>;
  nukes?: Record<string, ExperimentalNukeEntry[]> | ExperimentalNukeEntry[] | null;
  pvp?: Record<string, {rooms?: ExperimentalPvpRoomEntry[]}> | {rooms?: ExperimentalPvpRoomEntry[]} | null;
  lowTowerThreshold?: number;
}

const SEVERITY_RANK: Record<AlertSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

export function estimateTickDurationText(ticks: number, secondsPerTick = 3): string {
  const safeTicks = Math.max(0, Math.round(ticks));
  const totalMinutes = Math.round((safeTicks * secondsPerTick) / 60);
  if (totalMinutes < 1) return '不足 1 分钟';
  if (totalMinutes < 60) return `约 ${totalMinutes} 分钟`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `约 ${hours} 小时 ${mins} 分钟` : `约 ${hours} 小时`;
}

export function compareEmpireAlerts(a: EmpireAlert, b: EmpireAlert): number {
  const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
  if (sevDiff !== 0) return sevDiff;

  const aTicks = a.remainingTicks ?? Number.POSITIVE_INFINITY;
  const bTicks = b.remainingTicks ?? Number.POSITIVE_INFINITY;
  if (aTicks !== bTicks) {
    return aTicks - bTicks;
  }

  const roomCmp = a.roomName.localeCompare(b.roomName);
  if (roomCmp !== 0) return roomCmp;
  return a.id.localeCompare(b.id);
}

export function buildEmpireAlerts({
  rooms,
  shardTimes = {},
  nukes,
  pvp,
  lowTowerThreshold = 300,
}: BuildEmpireAlertsInput): EmpireAlert[] {
  if (!rooms.length) return [];

  const roomMap = new Map<string, RoomSummary>();
  for (const room of rooms) {
    roomMap.set(`${room.shard}:${room.name}`, room);
  }

  const alerts: EmpireAlert[] = [];
  const seenKeys = new Set<string>();

  const pushAlert = (alert: EmpireAlert) => {
    const key = `${alert.category}:${alert.shard}:${alert.roomName}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    alerts.push(alert);
  };

  // 1. Experimental Nukes matched against owned rooms
  if (nukes && typeof nukes === 'object') {
    const entriesByShard: Array<{shard: string; list: ExperimentalNukeEntry[]}> = Array.isArray(nukes)
      ? [{shard: '', list: nukes}]
      : Object.entries(nukes).map(([shard, list]) => ({
          shard,
          list: Array.isArray(list) ? list : [],
        }));

    for (const {shard, list} of entriesByShard) {
      for (const nuke of list) {
        const roomName = nuke.room;
        if (!roomName) continue;
        const matchedRoom = shard
          ? roomMap.get(`${shard}:${roomName}`)
          : rooms.find(r => r.name === roomName);
        if (!matchedRoom) continue;

        const currentTick = shardTimes[matchedRoom.shard] ?? 0;
        const remainingTicks =
          typeof nuke.landTime === 'number' && Number.isFinite(nuke.landTime)
            ? currentTick > 0
              ? Math.max(0, nuke.landTime - currentTick)
              : Math.max(0, nuke.landTime)
            : matchedRoom.incomingNukes.minLandingTicks;

        const etaText =
          remainingTicks !== null && remainingTicks !== undefined
            ? estimateTickDurationText(remainingTicks)
            : '倒计时未知';

        pushAlert({
          id: `nuke:${matchedRoom.shard}:${matchedRoom.name}`,
          severity: 'critical',
          category: 'nuke',
          shard: matchedRoom.shard,
          roomName: matchedRoom.name,
          title: `${matchedRoom.shard} · ${matchedRoom.name} 核弹预警`,
          detail:
            remainingTicks !== null && remainingTicks !== undefined
              ? `预计 ${remainingTicks.toLocaleString('zh-CN')} tick 后落地（${etaText}）${nuke.launchRoomName ? ` · 来源 ${nuke.launchRoomName}` : ''}`
              : `检测到来袭核弹${nuke.launchRoomName ? ` · 来源 ${nuke.launchRoomName}` : ''}`,
          remainingTicks: remainingTicks ?? null,
          estimatedTimeText: etaText,
        });
      }
    }
  }

  // Also check room-level incomingNukes from room-objects
  for (const room of rooms) {
    if (room.incomingNukes.count > 0) {
      const remaining = room.incomingNukes.minLandingTicks;
      const etaText = remaining !== null ? estimateTickDurationText(remaining) : undefined;
      pushAlert({
        id: `nuke:${room.shard}:${room.name}`,
        severity: 'critical',
        category: 'nuke',
        shard: room.shard,
        roomName: room.name,
        title: `${room.shard} · ${room.name} 核弹预警`,
        detail:
          remaining !== null
            ? `${room.incomingNukes.count} 枚核弹来袭 · 剩余 ${remaining.toLocaleString('zh-CN')} tick（${etaText}）`
            : `${room.incomingNukes.count} 枚核弹来袭`,
        remainingTicks: remaining,
        estimatedTimeText: etaText,
      });
    }
  }

  // 2. Experimental PVP matched against owned rooms
  if (pvp && typeof pvp === 'object') {
    const shardBuckets: Array<{shard: string; entries: ExperimentalPvpRoomEntry[]}> = Array.isArray(
      (pvp as {rooms?: unknown}).rooms,
    )
      ? [{shard: '', entries: (pvp as {rooms: ExperimentalPvpRoomEntry[]}).rooms}]
      : Object.entries(pvp as Record<string, {rooms?: ExperimentalPvpRoomEntry[]}>).map(
          ([shard, bucket]) => ({
            shard,
            entries: Array.isArray(bucket?.rooms) ? bucket.rooms : [],
          }),
        );

    for (const {shard, entries} of shardBuckets) {
      for (const entry of entries) {
        const roomName = entry._id ?? entry.room;
        if (!roomName) continue;
        const matchedRoom = shard
          ? roomMap.get(`${shard}:${roomName}`)
          : rooms.find(r => r.name === roomName);
        if (!matchedRoom) continue;

        const lastTick = Number(entry.lastPvpTime);
        const hasValidTick = Number.isFinite(lastTick) && lastTick > 0;
        const isCritical = matchedRoom.hostileCreeps > 0;

        pushAlert({
          id: `pvp:${matchedRoom.shard}:${matchedRoom.name}`,
          severity: isCritical ? 'critical' : 'warning',
          category: 'pvp',
          shard: matchedRoom.shard,
          roomName: matchedRoom.name,
          title: `${matchedRoom.shard} · ${matchedRoom.name} PVP 交火`,
          detail: hasValidTick
            ? `最近交火 Tick #${lastTick.toLocaleString('zh-CN')}${matchedRoom.hostileCreeps > 0 ? ` · 当前敌对 creep ×${matchedRoom.hostileCreeps}` : ''}`
            : `近期发生交火事件`,
          lastTick: hasValidTick ? lastTick : undefined,
        });
      }
    }
  }

  // 3. Room-level hostile creeps, active safe mode, and low tower energy
  for (const room of rooms) {
    if (room.hostileCreeps > 0) {
      pushAlert({
        id: `hostile:${room.shard}:${room.name}`,
        severity: 'critical',
        category: 'hostile',
        shard: room.shard,
        roomName: room.name,
        title: `${room.shard} · ${room.name} 敌对入侵`,
        detail: `检测到 ${room.hostileCreeps} 个敌对 creep，当前塔能量最低 ${room.towerMinEnergy ?? '—'}`,
      });
    }

    if (room.safeMode > 0) {
      pushAlert({
        id: `safeMode:${room.shard}:${room.name}`,
        severity: 'warning',
        category: 'safeMode',
        shard: room.shard,
        roomName: room.name,
        title: `${room.shard} · ${room.name} 安全模式已激活`,
        detail: `剩余 ${room.safeMode.toLocaleString('zh-CN')} tick（${estimateTickDurationText(room.safeMode)}）`,
        remainingTicks: room.safeMode,
        estimatedTimeText: estimateTickDurationText(room.safeMode),
      });
    }

    if (room.towerCount > 0 && room.towerMinEnergy !== null && room.towerMinEnergy < lowTowerThreshold) {
      pushAlert({
        id: `lowTower:${room.shard}:${room.name}`,
        severity: 'warning',
        category: 'lowTower',
        shard: room.shard,
        roomName: room.name,
        title: `${room.shard} · ${room.name} 塔能量偏低`,
        detail: `最低塔能量仅 ${room.towerMinEnergy}（阈值 ${lowTowerThreshold}），共 ${room.towerCount} 座塔`,
      });
    }
  }

  alerts.sort(compareEmpireAlerts);

  return alerts;
}
