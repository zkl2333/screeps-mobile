import type {RoomMap2Data} from './room-map2.ts';
import type {RoomMiniMapOverlay} from './terrain.ts';
import {parseRoomName} from './world-coords.ts';

export const PROFILE_ROOM_MAP2_DELAY_MS = 500;
export const PROFILE_ROOM_MAP2_MAX_CONCURRENT = 24;
export const PROFILE_ROOM_MAP2_FLUSH_INTERVAL_MS = 120;

export const OVERVIEW_ROOM_MAP2_DELAY_MS = PROFILE_ROOM_MAP2_DELAY_MS;
export const OVERVIEW_ROOM_MAP2_MAX_CONCURRENT = PROFILE_ROOM_MAP2_MAX_CONCURRENT;
export const OVERVIEW_ROOM_MAP2_FLUSH_INTERVAL_MS = PROFILE_ROOM_MAP2_FLUSH_INTERVAL_MS;
export const MAX_CACHED_OVERVIEW_ROOM_MAP2 = 240;

export interface ProfileRoomRef {
  shard: string;
  roomName: string;
  key: string;
}

export interface PlanProfileRoomMap2BatchParams {
  rooms: readonly ProfileRoomRef[];
  loadedKeys: ReadonlySet<string> | readonly string[];
  activeKeys: ReadonlySet<string> | readonly string[];
  maxConcurrent?: number;
}

export interface ProfileRoomMap2BatchPlan {
  toSubscribe: ProfileRoomRef[];
  toUnsubscribeKeys: string[];
  isComplete: boolean;
}

export interface OverviewRoomMiniMapSource {
  miniMap?: RoomMiniMapOverlay | null;
}

export interface OverviewRoomPreviewInput {
  shard: string;
  name: string;
}

export interface ResolveOverviewRoomPreviewOverlayParams {
  shard: string;
  roomName: string;
  overviewMap2ByKey?: Readonly<Record<string, RoomMap2Data | null | undefined>> | null;
  worldMap2ByKey?: Readonly<Record<string, RoomMap2Data | null | undefined>> | null;
  miniMap?: RoomMiniMapOverlay | null;
}

export interface OverviewRoomPreviewOverlay {
  key: string;
  roomMap2: RoomMap2Data | null;
  miniMap: RoomMiniMapOverlay | null;
  source: 'overviewMap2' | 'worldMap2' | 'overviewMiniMap' | 'none';
}

export function normalizeRoomPreviewKey(shard: string, roomName: string): string {
  return `${shard.trim()}:${roomName.trim().toUpperCase()}`;
}

export function trimRoomMap2Cache<T>(
  record: Record<string, T>,
  maxSize: number,
): Record<string, T> {
  const limit = Math.max(0, Math.floor(maxSize));
  const keys = Object.keys(record);
  if (keys.length <= limit) return record;
  const trimmed: Record<string, T> = {};
  const keepKeys = limit === 0 ? [] : keys.slice(keys.length - limit);
  for (const key of keepKeys) {
    trimmed[key] = record[key];
  }
  return trimmed;
}

/**
 * Normalize Overview owned rooms into deduplicated `ProfileRoomRef` items,
 * prioritizing `preferredShard` (when set to a concrete shard instead of `'all'`)
 * so visible filtered rooms are subscribed first in large-territory batches.
 */
export function collectOverviewRoomRefs(
  rooms: readonly OverviewRoomPreviewInput[] | null | undefined,
  preferredShard?: string | null,
): ProfileRoomRef[] {
  if (!Array.isArray(rooms) || rooms.length === 0) {
    return [];
  }

  const targetShard = typeof preferredShard === 'string' ? preferredShard.trim() : '';
  const prioritizeShard = Boolean(targetShard && targetShard !== 'all');
  const seenKeys = new Set<string>();
  const preferred: ProfileRoomRef[] = [];
  const rest: ProfileRoomRef[] = [];

  for (const raw of rooms) {
    const shard = typeof raw?.shard === 'string' ? raw.shard.trim() : '';
    if (!shard) continue;
    const parsed = parseRoomName(raw.name);
    if (!parsed) continue;
    const roomName = parsed.roomName;
    const key = normalizeRoomPreviewKey(shard, roomName);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const ref: ProfileRoomRef = {shard, roomName, key};
    if (prioritizeShard && shard === targetShard) {
      preferred.push(ref);
    } else {
      rest.push(ref);
    }
  }

  return prioritizeShard ? [...preferred, ...rest] : rest;
}

/**
 * Resolve thumbnail overlay data source for a room in Overview.
 * Priority: `overviewMap2ByKey` > `worldMap2ByKey` > `miniMap`.
 */
export function resolveOverviewRoomPreviewOverlay(
  params: ResolveOverviewRoomPreviewOverlayParams,
): OverviewRoomPreviewOverlay {
  const key = normalizeRoomPreviewKey(params.shard, params.roomName);

  const overviewMap2 = params.overviewMap2ByKey?.[key] ?? null;
  if (overviewMap2) {
    return {
      key,
      roomMap2: overviewMap2,
      miniMap: null,
      source: 'overviewMap2',
    };
  }

  const worldMap2 = params.worldMap2ByKey?.[key] ?? null;
  if (worldMap2) {
    return {
      key,
      roomMap2: worldMap2,
      miniMap: null,
      source: 'worldMap2',
    };
  }

  const miniMap = params.miniMap ?? null;
  if (miniMap) {
    return {
      key,
      roomMap2: null,
      miniMap,
      source: 'overviewMiniMap',
    };
  }

  return {
    key,
    roomMap2: null,
    miniMap: null,
    source: 'none',
  };
}

export interface ResolveProfileRoomPreviewOverlayParams {
  key: string;
  profileMap2ByKey?: Readonly<Record<string, RoomMap2Data | null | undefined>> | null;
  worldMap2ByKey?: Readonly<Record<string, RoomMap2Data | null | undefined>> | null;
  overviewRoomsByKey?: Readonly<Record<string, OverviewRoomMiniMapSource | null | undefined>> | null;
}

export type ProfileRoomMap2OwnershipAction = 'claim' | 'release' | 'ignore';

export interface ResolveProfileRoomMap2OwnershipActionParams {
  activeOwnerId: string | null | undefined;
  callerOwnerId: string | null | undefined;
  visible: boolean;
}

export interface ProfileRoomPreviewOverlay {
  roomMap2: RoomMap2Data | null;
  miniMap: RoomMiniMapOverlay | null;
  source: 'profileMap2' | 'worldMap2' | 'overviewMiniMap' | 'none';
}

/**
 * Decide whether a PlayerProfileSheet instance should claim, release, or ignore
 * the shared `roomMap2` subscription session so hidden background mounts never
 * tear down another mounted sheet's active subscription.
 */
export function resolveProfileRoomMap2OwnershipAction(
  params: ResolveProfileRoomMap2OwnershipActionParams,
): ProfileRoomMap2OwnershipAction {
  const activeOwner = typeof params.activeOwnerId === 'string' ? params.activeOwnerId.trim() : '';
  const callerOwner = typeof params.callerOwnerId === 'string' ? params.callerOwnerId.trim() : '';

  if (params.visible) {
    return callerOwner ? 'claim' : 'ignore';
  }

  if (activeOwner && callerOwner && activeOwner === callerOwner) {
    return 'release';
  }

  return 'ignore';
}

function toKeySet(keys: ReadonlySet<string> | readonly string[]): Set<string> {
  return keys instanceof Set ? new Set(keys) : new Set(keys);
}

/**
 * Normalize multi-shard profile room map into a deduplicated, shard-sorted list of valid room refs.
 */
export function collectProfileRooms(
  roomsByShard: Record<string, string[]> | null | undefined,
): ProfileRoomRef[] {
  if (!roomsByShard || typeof roomsByShard !== 'object') {
    return [];
  }

  const groupedByShard = new Map<string, string[]>();
  for (const [rawShard, rawList] of Object.entries(roomsByShard)) {
    const shard = rawShard.trim();
    if (!shard || !Array.isArray(rawList)) continue;
    const bucket = groupedByShard.get(shard);
    if (bucket) {
      bucket.push(...rawList);
    } else {
      groupedByShard.set(shard, [...rawList]);
    }
  }

  const sortedShards = Array.from(groupedByShard.keys()).sort((a, b) => a.localeCompare(b));
  const seenKeys = new Set<string>();
  const out: ProfileRoomRef[] = [];

  for (const shard of sortedShards) {
    const rawList = groupedByShard.get(shard) ?? [];
    for (const rawRoom of rawList) {
      const parsed = parseRoomName(rawRoom);
      if (!parsed) continue;
      const roomName = parsed.roomName;
      const key = `${shard}:${roomName}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      out.push({shard, roomName, key});
    }
  }

  return out;
}

/**
 * Plan multi-shard `roomMap2` subscription changes for player profile territory previews.
 *
 * - Small territories (`rooms.length <= maxConcurrent`): keep all rooms subscribed for live updates.
 * - Large territories (`rooms.length > maxConcurrent`): maintain a sliding window of up to
 *   `maxConcurrent` unloaded rooms, releasing each room once its first frame arrives (or if cached).
 */
export function planProfileRoomMap2Batch(
  params: PlanProfileRoomMap2BatchParams,
): ProfileRoomMap2BatchPlan {
  const limit = Math.max(
    1,
    Math.floor(
      typeof params.maxConcurrent === 'number' && Number.isFinite(params.maxConcurrent)
        ? params.maxConcurrent
        : PROFILE_ROOM_MAP2_MAX_CONCURRENT,
    ),
  );

  const uniqueRooms: ProfileRoomRef[] = [];
  const roomKeySet = new Set<string>();
  for (const room of params.rooms) {
    if (!room?.key || roomKeySet.has(room.key)) continue;
    roomKeySet.add(room.key);
    uniqueRooms.push(room);
  }

  const loadedSet = toKeySet(params.loadedKeys);
  const activeSet = toKeySet(params.activeKeys);
  const isComplete = uniqueRooms.every(room => loadedSet.has(room.key));

  const toUnsubscribeKeys: string[] = [];
  const retainedActiveKeys = new Set<string>();

  if (uniqueRooms.length <= limit) {
    for (const key of activeSet) {
      if (!roomKeySet.has(key)) {
        toUnsubscribeKeys.push(key);
      } else {
        retainedActiveKeys.add(key);
      }
    }

    const toSubscribe = uniqueRooms.filter(room => !retainedActiveKeys.has(room.key));
    return {
      toSubscribe,
      toUnsubscribeKeys,
      isComplete,
    };
  }

  // Large territory sliding window: release stale or already-loaded active rooms
  for (const key of activeSet) {
    if (!roomKeySet.has(key) || loadedSet.has(key)) {
      toUnsubscribeKeys.push(key);
    } else if (retainedActiveKeys.size < limit) {
      retainedActiveKeys.add(key);
    } else {
      toUnsubscribeKeys.push(key);
    }
  }

  const availableSlots = Math.max(0, limit - retainedActiveKeys.size);
  const toSubscribe: ProfileRoomRef[] = [];

  if (availableSlots > 0) {
    for (const room of uniqueRooms) {
      if (toSubscribe.length >= availableSlots) break;
      if (loadedSet.has(room.key) || retainedActiveKeys.has(room.key)) continue;
      toSubscribe.push(room);
    }
  }

  return {
    toSubscribe,
    toUnsubscribeKeys,
    isComplete,
  };
}

/**
 * Resolve thumbnail overlay data source for a room in PlayerProfileSheet.
 * Priority: `profileMap2ByKey` > `worldMap2ByKey` > `overviewRoomsByKey.miniMap`.
 */
export function resolveProfileRoomPreviewOverlay(
  params: ResolveProfileRoomPreviewOverlayParams,
): ProfileRoomPreviewOverlay {
  const profileMap2 = params.profileMap2ByKey?.[params.key] ?? null;
  if (profileMap2) {
    return {
      roomMap2: profileMap2,
      miniMap: null,
      source: 'profileMap2',
    };
  }

  const worldMap2 = params.worldMap2ByKey?.[params.key] ?? null;
  if (worldMap2) {
    return {
      roomMap2: worldMap2,
      miniMap: null,
      source: 'worldMap2',
    };
  }

  const overviewMiniMap = params.overviewRoomsByKey?.[params.key]?.miniMap ?? null;
  if (overviewMiniMap) {
    return {
      roomMap2: null,
      miniMap: overviewMiniMap,
      source: 'overviewMiniMap',
    };
  }

  return {
    roomMap2: null,
    miniMap: null,
    source: 'none',
  };
}
