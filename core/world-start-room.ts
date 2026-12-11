import {
  isSeasonServerConfig,
  resolveServerDefaultShard,
  type ServerPresetId,
} from './screeps-routing.ts';
import {parseRoomName} from './world-coords.ts';

export interface ParsedWorldStartRoom {
  shard: string;
  roomName: string;
}

export type WorldStartRoomSource = 'api' | 'owned' | 'fallback';

export interface WorldStartRoomTarget {
  shard: string;
  roomName: string;
  source: WorldStartRoomSource;
}

export interface OwnedRoomLike {
  shard: string;
  name: string;
}

export interface ResolveWorldStartRoomTargetParams {
  apiRooms?: readonly unknown[] | string | null;
  defaultShard?: string | null;
  ownedRooms?: readonly OwnedRoomLike[] | null;
  preferredShard?: string | null;
}

export interface ShouldApplyWorldStartRoomParams {
  isStaleRequest?: boolean;
  hasPendingNavigation?: boolean;
  hasPendingFocusRoom?: boolean;
  hasUserInteracted?: boolean;
  currentShard?: string | null;
  expectedShard?: string | null;
}

export interface ResolveWorldMapAvailableShardsParams {
  overviewShards?: readonly string[] | null;
  serverPreset?: ServerPresetId | string | null;
  serverUrl?: string | null;
  defaultShard?: string | null;
  resolvedStartShard?: string | null;
}

export interface ResolveSessionInitialShardParams {
  availableShards?: readonly string[] | null;
  serverPreset?: ServerPresetId | string | null;
  serverUrl?: string | null;
  defaultShard?: string | null;
}

export interface ServerShardCompatibilityParams {
  serverPreset?: ServerPresetId | string | null;
  serverUrl?: string | null;
  defaultShard?: string | null;
  availableShards?: readonly string[] | null;
}

const DEFAULT_FALLBACK_SHARD = 'shard0';
const DEFAULT_FALLBACK_ROOM = 'W0N0';
const SEASON_SHARD = 'shardSeason';
const NON_SEASON_FALLBACK_SHARDS = ['shard1', 'shard2', 'shard3', 'shardX'] as const;
const SHARD_ROOM_RE = /^([^/]+)\/([^/]+)$/;

function normalizeShard(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function isSeasonServer(params: {
  serverPreset?: ServerPresetId | string | null;
  serverUrl?: string | null;
  defaultShard?: string | null;
}): boolean {
  const effectiveDefaultShard = resolveServerDefaultShard(params);
  return (
    params.serverPreset === 'season' ||
    isSeasonServerConfig({
      serverUrl: typeof params.serverUrl === 'string' ? params.serverUrl : undefined,
      defaultShard: effectiveDefaultShard,
    })
  );
}

/**
 * Checks whether a candidate shard name belongs to the target server family
 * (seasonal server vs. non-seasonal official/PTR/custom servers).
 */
export function isShardCompatibleWithServer(
  shard: unknown,
  params: ServerShardCompatibilityParams = {},
): boolean {
  const cleanShard = normalizeShard(shard);
  if (!cleanShard) return false;

  const season = isSeasonServer(params);
  if (season) {
    if (cleanShard === SEASON_SHARD) return true;
    if (Array.isArray(params.availableShards) && params.availableShards.includes(cleanShard)) {
      return cleanShard.toLowerCase().includes('season');
    }
    return false;
  }

  return cleanShard !== SEASON_SHARD;
}

/**
 * Computes the deduplicated available shard list for WorldScreen, ensuring seasonal servers
 * never fall back to official `shard0..shard3` and non-seasonal servers never leak `shardSeason`.
 */
export function resolveWorldMapAvailableShards(
  params: ResolveWorldMapAvailableShardsParams = {},
): string[] {
  const effectiveDefaultShard = resolveServerDefaultShard({
    serverPreset: params.serverPreset,
    serverUrl: params.serverUrl,
    defaultShard: params.defaultShard,
  });
  const season = isSeasonServer({
    serverPreset: params.serverPreset,
    serverUrl: params.serverUrl,
    defaultShard: effectiveDefaultShard,
  });

  const compatibleOverviewShards = Array.isArray(params.overviewShards)
    ? params.overviewShards
        .map(normalizeShard)
        .filter(
          (item): item is string =>
            item !== null &&
            (season ? item === SEASON_SHARD || item.toLowerCase().includes('season') : item !== SEASON_SHARD),
        )
    : [];

  const baseShards =
    compatibleOverviewShards.length > 0
      ? compatibleOverviewShards
      : season
        ? [SEASON_SHARD]
        : [effectiveDefaultShard, ...NON_SEASON_FALLBACK_SHARDS];

  const resolvedStartShard = normalizeShard(params.resolvedStartShard);
  const merged =
    resolvedStartShard &&
    isShardCompatibleWithServer(resolvedStartShard, {
      serverPreset: params.serverPreset,
      serverUrl: params.serverUrl,
      defaultShard: effectiveDefaultShard,
      availableShards: baseShards,
    })
      ? [...baseShards, resolvedStartShard]
      : baseShards;

  return [...new Set(merged)];
}

/**
 * Resolves the initial shard to activate immediately when booting or switching server sessions.
 */
export function resolveSessionInitialShard(
  params: ResolveSessionInitialShardParams = {},
): string {
  const effectiveDefaultShard = resolveServerDefaultShard({
    serverPreset: params.serverPreset,
    serverUrl: params.serverUrl,
    defaultShard: params.defaultShard,
  });
  const availableShards =
    Array.isArray(params.availableShards) && params.availableShards.length > 0
      ? params.availableShards
          .map(normalizeShard)
          .filter(
            (item): item is string =>
              Boolean(item) &&
              isShardCompatibleWithServer(item, {
                serverPreset: params.serverPreset,
                serverUrl: params.serverUrl,
                defaultShard: effectiveDefaultShard,
              }),
          )
      : resolveWorldMapAvailableShards({
          serverPreset: params.serverPreset,
          serverUrl: params.serverUrl,
          defaultShard: effectiveDefaultShard,
        });

  if (availableShards.includes(effectiveDefaultShard)) {
    return effectiveDefaultShard;
  }
  return availableShards[0] ?? effectiveDefaultShard;
}

/**
 * Parses a single `/api/user/world-start-room` entry such as `"shard2/E47N27"`,
 * `"shardSeason/W19N25"`, or a shardless `"E43N31"` / `"W1N1"`.
 * Returns `null` if the room coordinate is invalid.
 */
export function parseWorldStartRoomEntry(
  entry: unknown,
  fallbackShard = DEFAULT_FALLBACK_SHARD,
): ParsedWorldStartRoom | null {
  if (typeof entry !== 'string') return null;
  const trimmed = entry.trim();
  if (!trimmed) return null;

  const safeFallbackShard = normalizeShard(fallbackShard) ?? DEFAULT_FALLBACK_SHARD;
  const match = SHARD_ROOM_RE.exec(trimmed);
  if (match) {
    const shard = normalizeShard(match[1]);
    const parsedRoom = parseRoomName(match[2]);
    if (!shard || !parsedRoom) return null;
    return {
      shard,
      roomName: parsedRoom.roomName,
    };
  }

  const parsedRoom = parseRoomName(trimmed);
  if (!parsedRoom) return null;
  return {
    shard: safeFallbackShard,
    roomName: parsedRoom.roomName,
  };
}

/**
 * Resolves the target `{shard, roomName, source}` for world map start positioning.
 *
 * Priority:
 * 1. First valid room returned by `/api/user/world-start-room` (matching `preferredShard` when provided)
 * 2. First valid owned room (matching `preferredShard` when provided)
 * 3. Fallback `{shard: preferredShard || defaultShard || 'shard0', roomName: 'W0N0'}`
 */
export function resolveWorldStartRoomTarget(
  params: ResolveWorldStartRoomTargetParams,
): WorldStartRoomTarget {
  const normalizedDefaultShard = normalizeShard(params.defaultShard) ?? DEFAULT_FALLBACK_SHARD;
  const normalizedPreferredShard = normalizeShard(params.preferredShard);
  const fallbackShard = normalizedPreferredShard ?? normalizedDefaultShard;

  const entries: readonly unknown[] = Array.isArray(params.apiRooms)
    ? params.apiRooms
    : typeof params.apiRooms === 'string'
      ? [params.apiRooms]
      : [];

  for (const entry of entries) {
    const parsed = parseWorldStartRoomEntry(entry, fallbackShard);
    if (!parsed) continue;
    if (normalizedPreferredShard && parsed.shard !== normalizedPreferredShard) {
      continue;
    }
    return {
      shard: normalizedPreferredShard ?? parsed.shard,
      roomName: parsed.roomName,
      source: 'api',
    };
  }

  const ownedRooms = Array.isArray(params.ownedRooms) ? params.ownedRooms : [];
  for (const room of ownedRooms) {
    const ownedShard = normalizeShard(room?.shard);
    const parsedRoom = typeof room?.name === 'string' ? parseRoomName(room.name) : null;
    if (!ownedShard || !parsedRoom) continue;
    if (normalizedPreferredShard && ownedShard !== normalizedPreferredShard) {
      continue;
    }
    return {
      shard: ownedShard,
      roomName: parsedRoom.roomName,
      source: 'owned',
    };
  }

  return {
    shard: fallbackShard,
    roomName: DEFAULT_FALLBACK_ROOM,
    source: 'fallback',
  };
}

/**
 * Guards against applying a late or superseded `/api/user/world-start-room` response
 * over an explicit navigation, pending focus, user interaction, or shard/session switch.
 */
export function shouldApplyWorldStartRoom(
  params: ShouldApplyWorldStartRoomParams,
): boolean {
  if (params.isStaleRequest) return false;
  if (params.hasPendingNavigation) return false;
  if (params.hasPendingFocusRoom) return false;
  if (params.hasUserInteracted) return false;

  const expectedShard = normalizeShard(params.expectedShard);
  if (expectedShard) {
    const currentShard = normalizeShard(params.currentShard);
    if (currentShard !== expectedShard) {
      return false;
    }
  }

  return true;
}
