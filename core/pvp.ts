import {compareShardName} from './shard-palette.ts';
import {parseRoomName} from './world-coords.ts';

export const PVP_INTERVAL_OPTIONS = [100, 1000, 5000] as const;
export type PvpInterval = (typeof PVP_INTERVAL_OPTIONS)[number];

export const PVP_LIVE_THRESHOLD_TICKS = 120;
export const PVP_REPLAY_LEAD_IN_TICKS = 15;

export type PvpActionKind = 'live' | 'replay';

export interface PvpRoomEntry {
  roomName: string;
  lastPvpTime: number;
  ticksAgo: number;
  actionKind: PvpActionKind;
  replayTick: number;
}

export interface PvpShardSnapshot {
  shard: string;
  time: number;
  rooms: PvpRoomEntry[];
}

export interface NormalizedPvpSnapshot {
  interval: number;
  shards: Record<string, PvpShardSnapshot>;
  order: string[];
}

export interface PvpOwnedRoomRef {
  shard: string;
  name: string;
}

export interface PvpBookmarkRef {
  shard: string;
  roomName: string;
  note?: string;
}

export type PvpRelationTag =
  | {kind: 'owned'}
  | {kind: 'bookmark'; note?: string};

export interface AnnotatedPvpRoomEntry extends PvpRoomEntry {
  relation: PvpRelationTag | null;
}

export interface GroupedPvpRooms {
  related: AnnotatedPvpRoomEntry[];
  others: AnnotatedPvpRoomEntry[];
}

export function resolvePvpRoomAction(
  ticksAgo: number,
  lastPvpTime: number,
): {actionKind: PvpActionKind; replayTick: number} {
  const safeLastPvp = Number.isFinite(lastPvpTime) ? Math.max(0, Math.floor(lastPvpTime)) : 0;
  const safeTicksAgo = Number.isFinite(ticksAgo) ? Math.max(0, Math.floor(ticksAgo)) : 0;
  const replayTick = Math.max(0, safeLastPvp - PVP_REPLAY_LEAD_IN_TICKS);
  return {
    actionKind: safeTicksAgo < PVP_LIVE_THRESHOLD_TICKS ? 'live' : 'replay',
    replayTick,
  };
}

function normalizeShardRooms(rawShard: unknown): PvpShardSnapshot | null {
  if (!rawShard || typeof rawShard !== 'object' || Array.isArray(rawShard)) return null;
  const rec = rawShard as Record<string, unknown>;
  const rawRooms = rec.rooms;
  if (!Array.isArray(rawRooms)) return null;

  const rawTime = Number(rec.time);
  let maxLastPvp = 0;
  const deduped = new Map<string, number>();

  for (const item of rawRooms) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const roomRec = item as Record<string, unknown>;
    const rawName = typeof roomRec._id === 'string' ? roomRec._id : typeof roomRec.room === 'string' ? roomRec.room : '';
    const parsed = parseRoomName(rawName);
    if (!parsed) continue;

    const rawLastPvp = Number(roomRec.lastPvpTime);
    if (!Number.isFinite(rawLastPvp) || rawLastPvp < 0) continue;
    const lastPvpTime = Math.floor(rawLastPvp);
    if (lastPvpTime > maxLastPvp) maxLastPvp = lastPvpTime;

    const existing = deduped.get(parsed.roomName);
    if (existing === undefined || lastPvpTime > existing) {
      deduped.set(parsed.roomName, lastPvpTime);
    }
  }

  const shardTime = Number.isFinite(rawTime) && rawTime >= 0 ? Math.floor(rawTime) : maxLastPvp;
  const rooms: PvpRoomEntry[] = [];
  for (const [roomName, lastPvpTime] of deduped.entries()) {
    const ticksAgo = Math.max(0, shardTime - lastPvpTime);
    const {actionKind, replayTick} = resolvePvpRoomAction(ticksAgo, lastPvpTime);
    rooms.push({roomName, lastPvpTime, ticksAgo, actionKind, replayTick});
  }

  // Always normalize to descending order by recency; official shards can return ascending arrays.
  rooms.sort((a, b) => {
    if (b.lastPvpTime !== a.lastPvpTime) return b.lastPvpTime - a.lastPvpTime;
    return a.roomName.localeCompare(b.roomName);
  });

  return {shard: '', time: shardTime, rooms};
}

/**
 * Normalizes both official multi-shard responses (`{ ok: 1, pvp: { shard0: { time, rooms } } }`)
 * and single-shard / private-server responses (`{ ok: 1, time, rooms }`).
 * Returns `null` when the payload does not match either supported shape.
 */
export function normalizePvpResponse(
  raw: unknown,
  options: {defaultShard?: string; interval?: number} = {},
): NormalizedPvpSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const interval =
    typeof options.interval === 'number' && Number.isFinite(options.interval) && options.interval > 0
      ? Math.floor(options.interval)
      : 1000;

  if (rec.ok !== undefined && rec.ok !== 1 && rec.ok !== true) {
    return null;
  }

  const shards: Record<string, PvpShardSnapshot> = {};

  if (rec.pvp && typeof rec.pvp === 'object' && !Array.isArray(rec.pvp)) {
    const pvpMap = rec.pvp as Record<string, unknown>;
    let validShardCount = 0;
    for (const [shardKey, rawShard] of Object.entries(pvpMap)) {
      const cleanShard = shardKey.trim();
      if (!cleanShard) continue;
      const normalized = normalizeShardRooms(rawShard);
      if (!normalized) continue;
      shards[cleanShard] = {...normalized, shard: cleanShard};
      validShardCount += 1;
    }
    if (validShardCount === 0 && Object.keys(pvpMap).length > 0) {
      return null;
    }
  } else if (Array.isArray(rec.rooms)) {
    const fallbackShard = options.defaultShard?.trim() || 'shard0';
    const normalized = normalizeShardRooms(rec);
    if (!normalized) return null;
    shards[fallbackShard] = {...normalized, shard: fallbackShard};
  } else {
    return null;
  }

  const order = Object.keys(shards).sort(compareShardName);
  return {interval, shards, order};
}

export function resolveInitialPvpShard(
  order: readonly string[],
  shards: Readonly<Record<string, PvpShardSnapshot>>,
  preferredShard?: string | null,
): string | null {
  if (order.length === 0) return null;
  const preferred = preferredShard?.trim();
  if (preferred && order.includes(preferred)) {
    return preferred;
  }
  const firstNonEmpty = order.find(sh => (shards[sh]?.rooms.length ?? 0) > 0);
  return firstNonEmpty ?? order[0] ?? null;
}

export function filterPvpRooms(
  rooms: readonly PvpRoomEntry[],
  query: string,
): PvpRoomEntry[] {
  const clean = query.trim().toUpperCase();
  if (!clean) return [...rooms];
  return rooms.filter(room => room.roomName.includes(clean));
}

export function groupPvpRoomsByRelation(
  rooms: readonly PvpRoomEntry[],
  options: {
    shard: string;
    ownedRooms?: readonly PvpOwnedRoomRef[] | null;
    bookmarks?: readonly PvpBookmarkRef[] | null;
  },
): GroupedPvpRooms {
  const targetShard = options.shard.trim();
  const ownedSet = new Set<string>();
  for (const room of options.ownedRooms ?? []) {
    if (room.shard.trim() !== targetShard) continue;
    const parsed = parseRoomName(room.name);
    if (parsed) ownedSet.add(parsed.roomName);
  }

  const bookmarkMap = new Map<string, string | undefined>();
  for (const bm of options.bookmarks ?? []) {
    if (bm.shard.trim() !== targetShard) continue;
    const parsed = parseRoomName(bm.roomName);
    if (parsed) {
      const cleanNote = typeof bm.note === 'string' && bm.note.trim() ? bm.note.trim() : undefined;
      bookmarkMap.set(parsed.roomName, cleanNote);
    }
  }

  const related: AnnotatedPvpRoomEntry[] = [];
  const others: AnnotatedPvpRoomEntry[] = [];

  for (const room of rooms) {
    if (ownedSet.has(room.roomName)) {
      related.push({...room, relation: {kind: 'owned'}});
    } else if (bookmarkMap.has(room.roomName)) {
      related.push({...room, relation: {kind: 'bookmark', note: bookmarkMap.get(room.roomName)}});
    } else {
      others.push({...room, relation: null});
    }
  }

  return {related, others};
}
