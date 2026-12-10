import {ROOM_MAP2_COLORS} from './room-map2.ts';
import {buildOfficialMapTileUrl} from './world-map.ts';

export type RoomThumbAuthMode = 'live' | 'demo' | 'unauthenticated';

/**
 * Shared terrain base colors aligned 1:1 with `renderer-web/world-map-renderer.ts`.
 */
export const ROOM_THUMB_TERRAIN_COLORS = {
  plain: '#2B2B2B',
  swamp: '#232917',
  wall: '#000000',
} as const;

/**
 * Shared 50x50 room thumbnail overlay palette reusing `ROOM_MAP2_COLORS`
 * so overview thumbnails and the world map share identical visual language.
 */
export const ROOM_THUMB_OVERLAY_COLORS = {
  road: ROOM_MAP2_COLORS.road,
  wall: ROOM_MAP2_COLORS.wall,
  rampart: 'rgba(34, 255, 68, 0.28)',
  structure: ROOM_MAP2_COLORS.own,
  source: ROOM_MAP2_COLORS.source,
  mineral: ROOM_MAP2_COLORS.mineral,
  controller: ROOM_MAP2_COLORS.controller,
  creep: ROOM_MAP2_COLORS.own,
  hostile: ROOM_MAP2_COLORS.other,
  spawnOuter: ROOM_MAP2_COLORS.own,
  spawnInner: '#0C2D12',
} as const;

export interface ResolveRoomThumbTileUrlParams {
  serverUrl?: string | null;
  mode?: RoomThumbAuthMode;
  shard?: string | null;
  roomName?: string | null;
  customMapTileBaseUrl?: string | null;
}

/**
 * Resolves the PNG room map tile URL for `RoomTerrainThumb`.
 * Returns `null` unless `mode === 'live'` and the server/shard/room combination is
 * supported by `buildOfficialMapTileUrl` (official main server shards, or seasonal/custom
 * servers once `customMapTileBaseUrl` from `/api/version` is resolved).
 */
export function resolveRoomThumbTileUrl(
  params: ResolveRoomThumbTileUrlParams,
): string | null {
  if (params.mode !== 'live') {
    return null;
  }
  const cleanShard = typeof params.shard === 'string' ? params.shard.trim() : '';
  const cleanRoom = typeof params.roomName === 'string' ? params.roomName.trim() : '';
  if (!cleanShard || !cleanRoom) {
    return null;
  }
  return buildOfficialMapTileUrl(
    params.serverUrl,
    cleanShard,
    cleanRoom,
    params.customMapTileBaseUrl,
  );
}
