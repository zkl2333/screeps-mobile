import {sameRoom, type FrameRevision} from '../core/room-transition.ts';
import type {
  OfficialRendererLayerOptions,
  OfficialRendererTileCoord,
} from '../core/official-renderer-bridge.ts';
import type {NormalizedRoomDecorationItem} from '../core/room-decorations.ts';
import type {RoomCombatNumber} from '../core/room-combat-numbers.ts';
import type {OverlayUser} from './overlay-renderer.ts';

export interface TerrainTileObject {
  type: 'wall' | 'swamp';
  x: number;
  y: number;
  room: string;
}

export interface RendererUserRecord extends OverlayUser {
  _id: string;
  username: string;
  color: string;
  badgeDataUri?: string;
}

export interface RoomFramePayload {
  revision?: FrameRevision;
  confirmedEmpty?: boolean;
  focusId?: number;
  roomName?: string;
  shard?: string;
  serverUrl?: string;
  authMode?: 'live' | 'demo' | 'unauthenticated';
  terrainEncoded?: string | null;
  terrainObjects?: TerrainTileObject[];
  objects?: Array<Record<string, any>>;
  users?: Record<string, RendererUserRecord>;
  flags?: Array<Record<string, any>>;
  visual?: string;
  gameTime?: number | null;
  tickDuration?: number;
  currentUserId?: string | null;
  layerOptions?: Partial<OfficialRendererLayerOptions>;
  selectedTile?: OfficialRendererTileCoord | null;
  decorations?: NormalizedRoomDecorationItem[];
  combatNumbers?: RoomCombatNumber[];
  isReset?: boolean;
}

export interface PendingSeamlessFrame {
  payload: RoomFramePayload;
  forceRoomReset: boolean;
}

export interface MergePendingFrameContext {
  defaultShard?: string | null;
  defaultRoomName?: string | null;
}

function normalizeShard(value: string | null | undefined, fallback?: string | null): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (raw) return raw;
  return typeof fallback === 'string' ? fallback.trim() : '';
}

function normalizeRoomName(value: string | null | undefined, fallback?: string | null): string {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (raw) return raw;
  return typeof fallback === 'string' ? fallback.trim().toUpperCase() : '';
}

function hasValidTerrainEncoded(value: unknown): value is string {
  return typeof value === 'string' && value.length === 2500;
}

function hasValidTerrainObjects(value: unknown): value is TerrainTileObject[] {
  return Array.isArray(value) && value.length > 0;
}

/**
 * Coalesces a new seamless live-room frame onto an already queued cold-start frame
 * when both target the same normalized (shard, roomName), preserving reset flags
 * and initial terrain fields while updating live state to the newest frame.
 */
export function mergePendingSeamlessFrame(
  prev: PendingSeamlessFrame | null,
  nextPayload: RoomFramePayload,
  nextForceRoomReset: boolean,
  context?: MergePendingFrameContext,
): PendingSeamlessFrame {
  const nextNormalized: PendingSeamlessFrame = {
    payload: {...nextPayload},
    forceRoomReset: Boolean(nextForceRoomReset),
  };
  if (!prev) {
    return nextNormalized;
  }

  const prevShard = normalizeShard(prev.payload.shard, context?.defaultShard);
  const nextShard = normalizeShard(nextPayload.shard, context?.defaultShard);
  const prevRoom = normalizeRoomName(prev.payload.roomName, context?.defaultRoomName);
  const nextRoom = normalizeRoomName(nextPayload.roomName, context?.defaultRoomName);

  const isSameRoom =
    prev.payload.focusId === nextPayload.focusId &&
    (prev.payload.serverUrl ?? undefined) === (nextPayload.serverUrl ?? undefined) &&
    (prev.payload.authMode ?? undefined) === (nextPayload.authMode ?? undefined) &&
    (!prev.payload.revision || !nextPayload.revision || sameRoom(prev.payload.revision, nextPayload.revision)) &&
    prevRoom.length > 0 &&
    nextRoom.length > 0 &&
    prevRoom === nextRoom &&
    prevShard === nextShard;

  if (!isSameRoom) {
    return nextNormalized;
  }

  const mergedPayload: RoomFramePayload = {
    ...prev.payload,
    ...nextPayload,
    roomName: nextPayload.roomName || prev.payload.roomName,
    shard: nextPayload.shard !== undefined ? nextPayload.shard : prev.payload.shard,
    serverUrl: nextPayload.serverUrl !== undefined ? nextPayload.serverUrl : prev.payload.serverUrl,
    authMode: nextPayload.authMode !== undefined ? nextPayload.authMode : prev.payload.authMode,
    isReset: Boolean(nextPayload.isReset || prev.payload.isReset),
  };

  const terrainChanged = (hasValidTerrainEncoded(nextPayload.terrainEncoded) &&
    nextPayload.terrainEncoded !== prev.payload.terrainEncoded) ||
    prev.payload.revision?.terrainRev !== nextPayload.revision?.terrainRev;
  if (terrainChanged && !hasValidTerrainEncoded(nextPayload.terrainEncoded)) {
    delete mergedPayload.terrainEncoded;
  }
  if (terrainChanged && !hasValidTerrainObjects(nextPayload.terrainObjects)) {
    delete mergedPayload.terrainObjects;
  }
  if (
    !terrainChanged && !hasValidTerrainEncoded(nextPayload.terrainEncoded) &&
    hasValidTerrainEncoded(prev.payload.terrainEncoded)
  ) {
    mergedPayload.terrainEncoded = prev.payload.terrainEncoded;
  }
  if (
    !terrainChanged && !hasValidTerrainObjects(nextPayload.terrainObjects) &&
    hasValidTerrainObjects(prev.payload.terrainObjects)
  ) {
    mergedPayload.terrainObjects = prev.payload.terrainObjects;
  }
  if (nextPayload.users === undefined && prev.payload.users !== undefined) {
    mergedPayload.users = prev.payload.users;
  }
  if (nextPayload.objects === undefined && prev.payload.objects !== undefined) {
    mergedPayload.objects = prev.payload.objects;
  }
  if (nextPayload.visual === undefined && prev.payload.visual !== undefined) {
    mergedPayload.visual = prev.payload.visual;
  }
  if (nextPayload.currentUserId === undefined && prev.payload.currentUserId !== undefined) {
    mergedPayload.currentUserId = prev.payload.currentUserId;
  }
  if (nextPayload.selectedTile === undefined && prev.payload.selectedTile !== undefined) {
    mergedPayload.selectedTile = prev.payload.selectedTile;
  }
  if (nextPayload.gameTime === undefined && prev.payload.gameTime !== undefined) {
    mergedPayload.gameTime = prev.payload.gameTime;
  }
  if (nextPayload.decorations === undefined && prev.payload.decorations !== undefined) {
    mergedPayload.decorations = prev.payload.decorations;
  }
  if (prev.payload.layerOptions || nextPayload.layerOptions) {
    mergedPayload.layerOptions = {
      ...(prev.payload.layerOptions ?? {}),
      ...(nextPayload.layerOptions ?? {}),
    };
  }

  return {
    payload: mergedPayload,
    forceRoomReset: Boolean(prev.forceRoomReset || nextForceRoomReset),
  };
}
