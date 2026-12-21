import {heatMetrics, parseHeatMode, showClaimMask, showPowerMask, isSafeModeActive, resolveOwnerBadgeAlpha, type ShardClock} from '../core/world-map-stats.ts';
import {resolveRendererBadgeScope} from '../core/renderer-badge-registry.ts';
import {RendererBadgeRegistry} from './badge-registry.ts';
import {
  clampRoomDpr,
  DEFAULT_ROOM_DPR_CAP,
  shouldSmoothWorldRoomTile,
  type RoomDprCap,
} from '../core/room-render-policy.ts';
import {
  parseMapVisualData,
  type MapVisualLineStyle,
  type MapVisualPrimitive,
} from '../core/map-visual.ts';
import {ROOM_MAP2_COLORS, resolveUnitPixelColor, type RoomMap2Data} from '../core/room-map2.ts';
import {
  computeRoomScreenRect,
  computeSeamlessVisibleWindow,
  resolveWorldMapLod,
  WORLD_OVERVIEW_MAX_VISIBLE_ROOMS,
  WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX,
  type SeamlessCamera,
  type SeamlessDisplayMode,
  type SeamlessInitWorldPayload,
  type SeamlessUpdateWorldDataPayload,
  type SeamlessViewport,
  type SeamlessVisibleWindow,
  type SeamlessWorldRoomData,
  type SeamlessWorldUserData,
  type WorldMapLodDecision,
} from '../core/seamless-map.ts';
import {
  analyzeTerminalNetwork,
  type TerminalNetworkAnalysis,
} from '../core/terminal-network.ts';
import {
  formatRoomName,
  getWorldBoundsFromSize,
  type RoomSectorKind,
  type WorldBounds,
} from '../core/world-coords.ts';
import {
  buildOfficialMapTileUrl,
  getWorldMapMineralColors,
  isZoneActive,
  normalizeWorldMapDisplayMode,
  type MapRoomSkin,
  type MapRoomWallGraffiti,
  type WorldMapHighlightMode,
  type WorldMapUnitsColorMode,
} from '../core/world-map.ts';

export {
  resolveWorldMapLod,
  WORLD_OVERVIEW_MAX_VISIBLE_ROOMS,
  WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX,
  type WorldMapLodDecision,
};

export const WORLD_TILE_CACHE_BASE_MAX = 320;
export const WORLD_TERRAIN_CANVAS_CACHE_BASE_MAX = 320;
export const WORLD_ROOM_MAP2_CANVAS_CACHE_BASE_MAX = 240;
export const WORLD_BADGE_CACHE_BASE_MAX = 240;
export const WORLD_CACHE_VISIBLE_HEADROOM = 96;
export const WORLD_PNG_TILE_MAX_VISIBLE_ROOMS = WORLD_OVERVIEW_MAX_VISIBLE_ROOMS;
export const WORLD_TERRAIN_CANVAS_MAX_VISIBLE_ROOMS = WORLD_OVERVIEW_MAX_VISIBLE_ROOMS;
export const WORLD_MAP_MAX_DPR = 3;

export const WORLD_TILE_MAX_CONCURRENT_LOADS = 14;
export const WORLD_TILE_MAX_RETRIES = 2;
export const WORLD_TILE_RETRY_DELAYS_MS = [1500, 4000] as const;
export const WORLD_TILE_FAILURE_COOLDOWN_MS = 60_000;

export const WORLD_GRAFFITI_MIN_CELL_PX = 48;
export const WORLD_GRAFFITI_CACHE_MAX = 96;
export const WORLD_GRAFFITI_MAX_CONCURRENT_LOADS = 6;
export const WORLD_SKIN_BAKED_SIZE = 512;

const ROOM_MAP2_MIN_CELL_PX = 28;
const FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", Roboto, Arial, sans-serif';
const FONT_MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

const TERRAIN_PLAIN_COLOR = '#2B2B2B';
const TERRAIN_EDGE_PLAIN_COLOR = '#323232';
const TERRAIN_SWAMP_COLOR = '#232513';
const TERRAIN_WALL_COLOR = '#000000';

export type TileLoadStatus = 'loading' | 'ready' | 'retry_wait' | 'failed';

export interface CachedTileEntry {
  key: string;
  shard: string;
  roomName: string;
  url: string;
  status: TileLoadStatus;
  img: HTMLImageElement | null;
  retryCount: number;
  nextRetryAt: number;
  fallbackNotified: boolean;
  generation: number;
}

export interface PendingTileRequest {
  key: string;
  shard: string;
  roomName: string;
  url: string;
  distanceSq: number;
}

export interface TileFailureTransition {
  status: 'retry_wait' | 'failed';
  retryCount: number;
  delayMs: number;
  nextRetryAt: number;
  shouldTriggerFallback: boolean;
}

export type RoomZoneKind = 'novice' | 'respawn' | null;

export const WORLD_SAFE_MODE_FILL_COLOR = 'rgba(255, 232, 0, 0.3137254901960784)';

interface CachedBadgeEntry {
  status: 'loading' | 'ready' | 'error';
  uri: string;
  img: HTMLImageElement | null;
}

interface CachedGraffitiEntry {
  status: 'loading' | 'ready' | 'error';
  url: string;
  img: HTMLImageElement | null;
}

interface CachedInlineResourceEntry {
  status: 'loading' | 'ready' | 'error';
  uri: string;
  img: HTMLImageElement | null;
}

export interface SkinnedTerrainPalette {
  plain: string;
  swamp: string;
  swampStroke: string | null;
  wall: string;
  wallStroke: string | null;
  overviewTint: string;
}

export interface CachedRoomMap2CanvasEntry {
  data: RoomMap2Data;
  currentUserId: string | null;
  showPlayerUnits: boolean;
  unitsColorMode?: WorldMapUnitsColorMode;
  userColorSignature?: string;
  canvas: HTMLCanvasElement;
}

export function resolveWorldMapDpr(
  rawDpr?: number,
  maxDpr: RoomDprCap = DEFAULT_ROOM_DPR_CAP,
): number {
  const candidate =
    rawDpr !== undefined
      ? rawDpr
      : typeof window !== 'undefined'
        ? Number(window.devicePixelRatio || 1)
        : 1;
  return Math.min(clampRoomDpr(candidate, maxDpr), WORLD_MAP_MAX_DPR);
}

export function computeRoomMap2UserColorSignature(
  data: RoomMap2Data,
  users: ReadonlyMap<string, SeamlessWorldUserData> | Record<string, SeamlessWorldUserData> | undefined,
  currentUserId: string | null,
  unitsColorMode: WorldMapUnitsColorMode = 'badge',
  showPlayerUnits = true,
): string {
  if (!showPlayerUnits || !data.users || typeof data.users !== 'object') {
    return '';
  }
  const uids = Object.keys(data.users).sort();
  if (uids.length === 0) return '';
  const parts: string[] = [];
  for (let i = 0; i < uids.length; i++) {
    const uid = uids[i];
    const pts = data.users[uid];
    if (!pts || pts.length === 0) continue;
    const user = users
      ? users instanceof Map
        ? users.get(uid)
        : (users as Record<string, SeamlessWorldUserData | undefined>)[uid]
      : undefined;
    const hex = resolveUnitPixelColor(uid, {
      mode: unitsColorMode,
      currentUserId,
      user,
    });
    parts.push(`${uid}:${hex}`);
  }
  return parts.join('|');
}

export function isRoomMap2CacheEntryValid(
  entry:
    | (Pick<CachedRoomMap2CanvasEntry, 'data' | 'currentUserId'> & {
        showPlayerUnits?: boolean;
        unitsColorMode?: WorldMapUnitsColorMode;
        userColorSignature?: string;
      })
    | undefined,
  data: RoomMap2Data,
  currentUserId: string | null,
  showPlayerUnits = true,
  unitsColorMode: WorldMapUnitsColorMode = 'badge',
  userColorSignature?: string,
): boolean {
  if (!entry) return false;
  if (entry.data !== data) return false;
  if (entry.currentUserId !== currentUserId) return false;
  if ((entry.showPlayerUnits ?? true) !== showPlayerUnits) return false;
  if ((entry.unitsColorMode ?? 'badge') !== unitsColorMode) return false;
  if (userColorSignature !== undefined && entry.userColorSignature !== userColorSignature) {
    return false;
  }
  return true;
}

function lruTouch<K, V>(map: Map<K, V>, key: K): V | undefined {
  const value = map.get(key);
  if (value !== undefined) {
    map.delete(key);
    map.set(key, value);
  }
  return value;
}

function lruPutNoEvict<K, V>(map: Map<K, V>, key: K, value: V): void {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
}

export function computeDynamicCacheLimit(
  baseMax: number,
  visibleCount: number,
  headroom = WORLD_CACHE_VISIBLE_HEADROOM,
): number {
  const safeBase = Math.max(1, Math.floor(baseMax));
  const safeVisible = Math.max(0, Math.floor(visibleCount));
  const safeHeadroom = Math.max(0, Math.floor(headroom));
  return Math.max(safeBase, safeVisible + safeHeadroom);
}

export function pruneLruCache<K, V>(
  map: Map<K, V>,
  maxEntries: number,
  protectedKeys?: ReadonlySet<K>,
): number {
  const limit = Math.max(0, Math.floor(maxEntries));
  if (map.size <= limit) return 0;
  let removed = 0;
  for (const key of map.keys()) {
    if (map.size <= limit) break;
    if (protectedKeys?.has(key)) continue;
    map.delete(key);
    removed += 1;
  }
  return removed;
}

export function evaluateTileFailureTransition(
  currentRetryCount: number,
  nowMs: number,
  options?: {
    maxRetries?: number;
    retryDelaysMs?: readonly number[];
    cooldownMs?: number;
  },
): TileFailureTransition {
  const maxRetries = Math.max(0, Math.floor(options?.maxRetries ?? WORLD_TILE_MAX_RETRIES));
  const retryDelaysMs =
    options?.retryDelaysMs && options.retryDelaysMs.length > 0
      ? options.retryDelaysMs
      : WORLD_TILE_RETRY_DELAYS_MS;
  const cooldownMs = Math.max(0, Math.floor(options?.cooldownMs ?? WORLD_TILE_FAILURE_COOLDOWN_MS));

  const nextRetryCount = Math.max(0, Math.floor(currentRetryCount)) + 1;
  if (nextRetryCount <= maxRetries) {
    const delayMs = Math.max(
      0,
      Math.floor(retryDelaysMs[Math.min(nextRetryCount - 1, retryDelaysMs.length - 1)] ?? 1500),
    );
    return {
      status: 'retry_wait',
      retryCount: nextRetryCount,
      delayMs,
      nextRetryAt: nowMs + delayMs,
      shouldTriggerFallback: false,
    };
  }

  return {
    status: 'failed',
    retryCount: nextRetryCount,
    delayMs: cooldownMs,
    nextRetryAt: nowMs + cooldownMs,
    shouldTriggerFallback: true,
  };
}

export function canScheduleTileEntry(
  entry: Pick<CachedTileEntry, 'status' | 'nextRetryAt'> | undefined,
  nowMs: number,
): boolean {
  if (!entry) return true;
  if (entry.status === 'ready' || entry.status === 'loading') return false;
  return nowMs >= entry.nextRetryAt;
}

export function planTileLoadQueue<T extends {distanceSq: number}>(
  candidates: readonly T[],
  inFlightCount: number,
  maxConcurrent = WORLD_TILE_MAX_CONCURRENT_LOADS,
): {startNow: T[]; queued: T[]} {
  if (candidates.length === 0) {
    return {startNow: [], queued: []};
  }
  const safeMax = Math.max(1, Math.floor(maxConcurrent));
  const safeInFlight = Math.max(0, Math.floor(inFlightCount));
  const sorted = [...candidates].sort((a, b) => a.distanceSq - b.distanceSq);
  const availableSlots = Math.max(0, safeMax - safeInFlight);
  return {
    startNow: sorted.slice(0, availableSlots),
    queued: sorted.slice(availableSlots),
  };
}

export function resolveRoomZoneKind(
  stat: Pick<SeamlessWorldRoomData, 'noviceUntil' | 'respawnUntil'> | undefined,
  nowMs: number,
): RoomZoneKind {
  if (isZoneActive(stat?.noviceUntil, nowMs)) return 'novice';
  if (isZoneActive(stat?.respawnUntil, nowMs)) return 'respawn';
  return null;
}

export interface SafeModeBorderRect {
  x: number;
  y: number;
  width: number;
  height: number;
  lineWidth: number;
}

/**
 * Computes the inset stroke rectangle (1/50 room width) for an active safe-mode room
 * so the border sits flush inside the room boundary while keeping the interior transparent.
 */
export function computeSafeModeBorderRect(
  rx: number,
  ry: number,
  cellPx: number,
): SafeModeBorderRect | null {
  if (!Number.isFinite(cellPx) || cellPx <= 0) return null;
  const lineWidth = Math.min(cellPx, Math.max(1, cellPx / 50));
  const half = lineWidth * 0.5;
  const span = cellPx - lineWidth;
  if (span <= 0) return null;
  return {
    x: rx + half,
    y: ry + half,
    width: span,
    height: span,
    lineWidth,
  };
}

/**
 * Resolves the yellow border stroke color for active safe-mode rooms.
 */
export function resolveSafeModeOverlayFill(
  stat: Pick<SeamlessWorldRoomData, 'safeMode' | 'safeModeUntil'> | undefined,
  nowMs: number,
  shardClock?: ShardClock | null,
): string | null {
  if (!stat || !isSafeModeActive(stat, nowMs, shardClock)) {
    return null;
  }
  return WORLD_SAFE_MODE_FILL_COLOR;
}

export const WORLD_ZONE_BORDER_RGB: Record<Exclude<RoomZoneKind, null>, RgbTuple> = {
  novice: [87, 255, 89],
  respawn: [0, 110, 255],
};

export interface ZoneBorderEdges {
  top: boolean;
  right: boolean;
  bottom: boolean;
  left: boolean;
}

/**
 * Determine which orthogonal edges of a Novice/Respawn room face outside the zone.
 * Shared edges between two adjacent active rooms of the same zone are omitted.
 */
export function resolveZoneBorderEdges(
  wx: number,
  wy: number,
  zoneKind: Exclude<RoomZoneKind, null>,
  lookupRoomZone: (roomName: string) => RoomZoneKind,
): ZoneBorderEdges {
  return {
    top: lookupRoomZone(formatRoomName(wx, wy - 1)) !== zoneKind,
    right: lookupRoomZone(formatRoomName(wx + 1, wy)) !== zoneKind,
    bottom: lookupRoomZone(formatRoomName(wx, wy + 1)) !== zoneKind,
    left: lookupRoomZone(formatRoomName(wx - 1, wy)) !== zoneKind,
  };
}

/**
 * Resolve fill tint for Power highlight mode:
 * - `isPowerEnabled === true` (active normal room): `rgba(255, 50, 50, 50/255)`
 * - `isPowerEnabled === false` (loaded normal/non-closed room): `rgba(0, 110, 255, 40/255)`
 * - Closed / out-of-borders / unknown: `null`
 */
export function resolvePowerHighlightFill(
  stat: Pick<SeamlessWorldRoomData, 'status' | 'isPowerEnabled'> | null | undefined,
): string | null {
  if (!stat) return null;
  const status = typeof stat.status === 'string' && stat.status ? stat.status : 'normal';
  if (status === 'closed' || status === 'out of borders' || status !== 'normal') {
    return null;
  }
  if (stat.isPowerEnabled === true) {
    return `rgba(255, 50, 50, ${50 / 255})`;
  }
  if (stat.isPowerEnabled === false) {
    return `rgba(0, 110, 255, ${40 / 255})`;
  }
  return null;
}

/**
 * Resolve overlay mask for the independent AvailableLayer:
 * `(!isNormal && !hasSafeMode) || isPendingOpen` -> `rgba(0, 0, 0, 0.50)`.
 * Future `openTime` takes precedence over `safeMode`.
 */
export function resolveAvailableMaskFill(
  stat: Pick<SeamlessWorldRoomData, 'status' | 'openTime' | 'safeMode'> | null | undefined,
  nowMs = Date.now(),
): string | null {
  if (!stat) return null;
  const status = typeof stat.status === 'string' && stat.status ? stat.status : 'normal';
  const isNormal = status === 'normal';
  const hasSafeMode = Boolean(stat.safeMode);
  const isPendingOpen =
    typeof stat.openTime === 'number' && Number.isFinite(stat.openTime) && stat.openTime > nowMs;
  if ((!isNormal && !hasSafeMode) || isPendingOpen) {
    return 'rgba(0, 0, 0, 0.50)';
  }
  return null;
}

export const MAP_VISUAL_SCALE_ALPHA = 50 / 64;
export const MAP_VISUAL_DASH_BASE = 3 / MAP_VISUAL_SCALE_ALPHA;
export const MAP_VISUAL_DASH_GAP_BASE = 2.5 / MAP_VISUAL_SCALE_ALPHA;
export const MAP_VISUAL_DOT_BASE = 1 / MAP_VISUAL_SCALE_ALPHA;
export const MAP_VISUAL_DOT_GAP_BASE = 2 / MAP_VISUAL_SCALE_ALPHA;
export const MAP_VISUAL_MIN_FONT_PX = 4;

export interface MapVisualStrokeSpec {
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  lineDash: number[];
}

export function resolveMapVisualStrokeSpec(
  widthTiles: number,
  lineStyle: MapVisualLineStyle,
  tilePx: number,
): MapVisualStrokeSpec {
  const lineWidth = Math.max(1, Math.min(24, widthTiles * tilePx));
  let lineDash: number[] = [];
  if (lineStyle === 'dashed') {
    lineDash = [MAP_VISUAL_DASH_BASE * lineWidth, MAP_VISUAL_DASH_GAP_BASE * lineWidth];
  } else if (lineStyle === 'dotted') {
    lineDash = [MAP_VISUAL_DOT_BASE * lineWidth, MAP_VISUAL_DOT_GAP_BASE * lineWidth];
  }
  return {
    lineWidth,
    lineCap: 'butt',
    lineJoin: 'round',
    lineDash,
  };
}

export function shouldRenderMapVisualText(fontSizeTiles: number, tilePx: number): boolean {
  return fontSizeTiles * tilePx >= MAP_VISUAL_MIN_FONT_PX;
}

export type ClaimableMaskStatInput = Partial<
  Pick<
    SeamlessWorldRoomData,
    | 'status'
    | 'openTime'
    | 'ownerUserId'
    | 'ownerLevel'
    | 'isClaimed'
    | 'isReserved'
    | 'noviceUntil'
    | 'respawnUntil'
  >
> & {
  safeMode?: boolean | number | null;
};

/**
 * Resolve overlay fill for ClaimableLayer (`highlightMode === 'claimable'`):
 * - Non-claimable rooms (owned / reserved / highway / center / SK / closed / out of borders / pending openTime) -> `rgba(255, 50, 50, 0.20)`
 * - Claimable rooms (including unowned Novice/Respawn rooms) -> `null` (clean terrain; Novice/Respawn borders render in Layers 12-13)
 */
export function resolveOfficialClaimableMaskFill(
  sectorKind: RoomSectorKind,
  stat: ClaimableMaskStatInput | null | undefined,
  nowMs = Date.now(),
): string | null {
  if (!stat) {
    return null;
  }

  const status = typeof stat.status === 'string' && stat.status ? stat.status : 'normal';
  const hasSafeMode = Boolean(stat.safeMode);
  const isPendingOpen =
    typeof stat.openTime === 'number' && Number.isFinite(stat.openTime) && stat.openTime > nowMs;

  const isOwnedOrReserved = Boolean(
    stat.ownerUserId ||
      stat.isClaimed ||
      stat.isReserved ||
      (typeof stat.ownerLevel === 'number' &&
        Number.isFinite(stat.ownerLevel) &&
        stat.ownerLevel > 0),
  );

  if (
    isOwnedOrReserved ||
    sectorKind === 'highway' ||
    sectorKind === 'center' ||
    sectorKind === 'sk' ||
    status === 'closed' ||
    status === 'out of borders' ||
    (status !== 'normal' && !hasSafeMode) ||
    isPendingOpen
  ) {
    return 'rgba(255, 50, 50, 0.20)';
  }

  return null;
}

/**
 * Compute scale factor for mineral icons from mineral density (clamped 1..4).
 */
export function resolveMineralIconScale(density: number | null | undefined): number {
  const safe = typeof density === 'number' && Number.isFinite(density) ? density : 2;
  const clamped = Math.max(1, Math.min(4, Math.round(safe)));
  return 1 - 0.2 * (4 - clamped);
}

export interface OwnerModeColorContext {
  unitsColorMode?: WorldMapUnitsColorMode;
  currentUserId?: string | null;
  user?: SeamlessWorldUserData | null;
}

/**
 * Resolves the per-cell background tint for `owner0` mode:
 * - In terrain-visible LOD (`!isOverview`), returns `null` so native terrain stays crisp & clean.
 * - In zoomed-out macro overview (`isOverview`), returns a soft regional/owner fill color
 *   derived from `resolveUnitPixelColor` so territory tints match unit/badge colors.
 */
export function resolveOwnerModeCellTint(
  sectorKind: RoomSectorKind,
  stat: Pick<SeamlessWorldRoomData, 'ownerUserId' | 'ownerLevel' | 'isClaimed'> | undefined,
  isOverview: boolean,
  isMe: boolean,
  colorContext?: OwnerModeColorContext,
): string | null {
  if (!isOverview) {
    return null;
  }
  if (sectorKind === 'highway') {
    return 'rgba(38, 42, 50, 0.55)';
  }
  if (sectorKind === 'center') {
    return 'rgba(147, 51, 234, 0.34)';
  }
  if (sectorKind === 'sk') {
    return 'rgba(217, 119, 6, 0.28)';
  }
  if (stat?.ownerUserId) {
    const isClaimed = Boolean(stat.isClaimed || (stat.ownerLevel ?? 0) > 0);
    const effectiveCurrentUserId =
      colorContext?.currentUserId !== undefined
        ? colorContext.currentUserId
        : isMe
          ? stat.ownerUserId
          : null;
    const base = resolveUnitPixelColor(stat.ownerUserId, {
      mode: colorContext?.unitsColorMode ?? 'badge',
      currentUserId: effectiveCurrentUserId,
      user: colorContext?.user,
    });
    const alpha = isClaimed ? (isMe ? '78' : '64') : '36';
    return `${base}${alpha}`;
  }
  return null;
}

interface MineralCrystalLayer {
  pts: ReadonlyArray<readonly [number, number]>;
  alpha: number;
  stroke: number;
}

const MINERAL_CRYSTAL_LAYERS: Record<string, ReadonlyArray<MineralCrystalLayer>> = {
  H: [
    {pts: [[0, -0.96], [0.84, -0.2], [0.56, 0.84], [-0.56, 0.84], [-0.84, -0.2]], alpha: 0.3, stroke: 0.72},
    {pts: [[0, -0.74], [0.62, 0.12], [0.18, 0.92], [-0.68, 0.28], [-0.42, -0.56]], alpha: 0.28, stroke: 0.55},
  ],
  O: [
    {pts: [[-0.42, -0.92], [0.42, -0.92], [0.92, -0.42], [0.92, 0.42], [0.42, 0.92], [-0.42, 0.92], [-0.92, 0.42], [-0.92, -0.42]], alpha: 0.26, stroke: 0.72},
    {pts: [[0, -0.88], [0.76, -0.44], [0.76, 0.44], [0, 0.88], [-0.76, 0.44], [-0.76, -0.44]], alpha: 0.26, stroke: 0.52},
  ],
  U: [
    {pts: [[0, -1], [0.74, -0.46], [0.74, 0.46], [0, 1], [-0.74, 0.46], [-0.74, -0.46]], alpha: 0.3, stroke: 0.76},
    {pts: [[-0.14, -0.84], [0.82, -0.18], [0.44, 0.78], [-0.58, 0.62], [-0.82, -0.22]], alpha: 0.25, stroke: 0.5},
  ],
  L: [
    {pts: [[0.18, -0.98], [0.88, -0.12], [0.44, 0.92], [-0.26, 0.96], [-0.86, 0.16], [-0.46, -0.78]], alpha: 0.3, stroke: 0.76},
    {pts: [[-0.24, -0.92], [0.68, -0.48], [0.76, 0.46], [-0.08, 0.84], [-0.78, 0.32]], alpha: 0.24, stroke: 0.48},
  ],
  K: [
    {pts: [[-0.48, -0.92], [0.48, -0.92], [0.96, 0.02], [0.48, 0.92], [-0.48, 0.92], [-0.96, 0.02]], alpha: 0.3, stroke: 0.76},
    {pts: [[0, -0.94], [0.78, -0.22], [0.52, 0.82], [-0.52, 0.82], [-0.78, -0.22]], alpha: 0.26, stroke: 0.52},
  ],
  Z: [
    {pts: [[0, -0.98], [0.94, -0.12], [0.56, 0.9], [-0.56, 0.9], [-0.94, -0.12]], alpha: 0.3, stroke: 0.76},
    {pts: [[0.34, -0.86], [0.86, 0.34], [-0.12, 0.96], [-0.88, 0.22], [-0.46, -0.72]], alpha: 0.25, stroke: 0.5},
  ],
  X: [
    {pts: [[0, -1], [0.38, -0.38], [1, 0], [0.38, 0.38], [0, 1], [-0.38, 0.38], [-1, 0], [-0.38, -0.38]], alpha: 0.32, stroke: 0.8},
    {pts: [[-0.64, -0.64], [0.64, -0.64], [0.64, 0.64], [-0.64, 0.64]], alpha: 0.24, stroke: 0.52},
  ],
};

function traceNormalizedPolygon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  points: ReadonlyArray<readonly [number, number]>,
): void {
  ctx.beginPath();
  for (let i = 0; i < points.length; i++) {
    const px = cx + points[i][0] * radius;
    const py = cy + points[i][1] * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

export function computeOfficialBadgeRadius(
  cellPx: number,
  level: number,
  isReserved: boolean,
): number {
  if (!Number.isFinite(cellPx) || cellPx <= 0) return 0;
  if (isReserved || level <= 0) {
    const diameter = Math.max(4, cellPx * 0.2);
    return Math.min(cellPx * 0.45, diameter / 2);
  }
  const clampedLevel = Math.max(1, Math.min(8, Math.round(level)));
  const diameter = Math.max(5, (0.05 * clampedLevel + 0.2) * cellPx);
  return Math.min(cellPx * 0.45, diameter / 2);
}

export const TERMINAL_HITS_BUCKETS = 20;
export const TERMINAL_NODE_SIZE_RATIO = 24 / 64;
export const TERMINAL_RING_RADIUS_RATIO = 15 / 64;
export const TERMINAL_RING_WIDTH_RATIO = 2.5 / 64;
export const TERMINAL_LINK_WIDTH_RATIO = 3 / 64;
export const TERMINAL_LINK_COLOR = 'rgba(79, 216, 255, 0.7)';
export const TERMINAL_RING_TRACK_COLOR = 'rgba(255, 255, 255, 0.2)';
export const TERMINAL_ACTIVE_COLOR = '#4FD8FF';
export const TERMINAL_INACTIVE_COLOR = '#9A9A9A';

export interface TerminalRingSpec {
  bucket: number;
  drawForegroundArc: boolean;
  trackColor: string;
  arcColor: string;
  startAngle: number;
  endAngle: number;
}

/**
 * Resolves the damaged progress ring geometry and colors for a Terminal relay node.
 * Returns null when hitsMax is non-positive or hits are full (bucket >= TERMINAL_HITS_BUCKETS).
 * At bucket 0, only the background track is drawn (no foreground arc).
 */
export function resolveTerminalRingSpec(
  hits: number | null | undefined,
  hitsMax: number | null | undefined,
  active: boolean,
): TerminalRingSpec | null {
  const safeHits = typeof hits === 'number' && Number.isFinite(hits) ? Math.max(0, hits) : null;
  const safeHitsMax = typeof hitsMax === 'number' && Number.isFinite(hitsMax) ? hitsMax : 0;
  if (safeHitsMax <= 0) return null;
  const bucket =
    safeHits !== null
      ? Math.max(
          0,
          Math.min(
            TERMINAL_HITS_BUCKETS,
            Math.floor((safeHits / safeHitsMax) * TERMINAL_HITS_BUCKETS),
          ),
        )
      : TERMINAL_HITS_BUCKETS;
  if (bucket >= TERMINAL_HITS_BUCKETS) return null;
  const startAngle = -Math.PI / 2;
  const endAngle = startAngle + (Math.PI * 2 * bucket) / TERMINAL_HITS_BUCKETS;
  return {
    bucket,
    drawForegroundArc: bucket > 0,
    trackColor: TERMINAL_RING_TRACK_COLOR,
    arcColor: active ? TERMINAL_ACTIVE_COLOR : TERMINAL_INACTIVE_COLOR,
    startAngle,
    endAngle,
  };
}

export function computeStatsBadgeRadius(cellPx: number, ratio: number): number {
  if (!Number.isFinite(cellPx) || cellPx <= 0) return 0;
  const clampedRatio = Math.max(0.01, Math.min(1, Number.isFinite(ratio) ? ratio : 0.01));
  const diameter = (Math.sqrt((clampedRatio * 4071) / Math.PI) * 2 + 8) * (cellPx / 150);
  return Math.min(cellPx * 0.46, Math.max(1.5, diameter / 2));
}

type RgbTuple = [number, number, number];

function parseHexRgb(hex: string | undefined, fallback: RgbTuple): RgbTuple {
  if (typeof hex !== 'string') return fallback;
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  return fallback;
}

function clampChannel(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function scaleRgb(rgb: RgbTuple, factor: number): RgbTuple {
  const safe = Number.isFinite(factor) ? Math.max(0, factor) : 1;
  return [
    clampChannel(rgb[0] * safe),
    clampChannel(rgb[1] * safe),
    clampChannel(rgb[2] * safe),
  ];
}

function mixRgb(a: RgbTuple, b: RgbTuple, weightB: number): RgbTuple {
  const t = Math.max(0, Math.min(1, Number.isFinite(weightB) ? weightB : 0));
  const inv = 1 - t;
  return [
    clampChannel(a[0] * inv + b[0] * t),
    clampChannel(a[1] * inv + b[1] * t),
    clampChannel(a[2] * inv + b[2] * t),
  ];
}

function rgbToHex(rgb: RgbTuple): string {
  const h = (n: number) => clampChannel(n).toString(16).padStart(2, '0');
  return `#${h(rgb[0])}${h(rgb[1])}${h(rgb[2])}`;
}

function clampUnit(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export function rgbToHsl(rgb: RgbTuple): [number, number, number] {
  const r = clampChannel(rgb[0]) / 255;
  const g = clampChannel(rgb[1]) / 255;
  const b = clampChannel(rgb[2]) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) {
    return [0, 0, l];
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) {
    h = (g - b) / d + (g < b ? 6 : 0);
  } else if (max === g) {
    h = (b - r) / d + 2;
  } else {
    h = (r - g) / d + 4;
  }
  return [clampUnit(h / 6), clampUnit(s), clampUnit(l)];
}

export function hslToRgb(hsl: [number, number, number]): RgbTuple {
  const h = Number.isFinite(hsl[0]) ? ((hsl[0] % 1) + 1) % 1 : 0;
  const s = clampUnit(hsl[1]);
  const l = clampUnit(hsl[2]);
  if (s === 0) {
    const v = clampChannel(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hueToChannel = (tInput: number) => {
    let t = tInput;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [
    clampChannel(hueToChannel(h + 1 / 3) * 255),
    clampChannel(hueToChannel(h) * 255),
    clampChannel(hueToChannel(h - 1 / 3) * 255),
  ];
}

/**
 * Pure HSL tint transformation: scales saturation and lightness cleanly with clamping.
 */
export function calcDecorationTint(
  rgb: RgbTuple,
  saturationScale: number,
  brightnessScale: number,
): RgbTuple {
  const [h, s, l] = rgbToHsl(rgb);
  const safeSatScale = Number.isFinite(saturationScale) ? Math.max(0, saturationScale) : 1;
  const safeBrightScale = Number.isFinite(brightnessScale) ? Math.max(0, brightnessScale) : 1;
  return hslToRgb([h, clampUnit(s * safeSatScale), clampUnit(l * safeBrightScale)]);
}

export interface GraffitiTintStyle {
  multiplyHex: string | null;
  effectiveAlpha: number;
}

export function resolveGraffitiTintStyle(g: MapRoomWallGraffiti): GraffitiTintStyle {
  const baseAlpha = clampUnit(g.alpha ?? 1);
  const brightness = Math.max(0, Math.min(2, Number.isFinite(g.brightness) ? g.brightness : 1));
  const lighting = Boolean(g.lighting);

  if (g.color) {
    const colorRgb = parseHexRgb(g.color, [255, 255, 255]);
    const [h, s, l] = rgbToHsl(colorRgb);
    const tintedRgb = lighting
      ? hslToRgb([h, clampUnit(s * 1), clampUnit(l * brightness)])
      : hslToRgb([h, clampUnit(s * 0.25), clampUnit(l * 0.50)]);
    return {
      multiplyHex: rgbToHex(tintedRgb),
      effectiveAlpha: baseAlpha,
    };
  }

  if (!lighting) {
    const dimRgb = scaleRgb([136, 136, 136], Math.max(0.5, Math.min(1.2, brightness)));
    return {
      multiplyHex: rgbToHex(dimRgb),
      effectiveAlpha: clampUnit(baseAlpha * 0.72),
    };
  }

  return {
    multiplyHex: brightness < 0.99 ? rgbToHex(scaleRgb([255, 255, 255], Math.min(1, brightness))) : null,
    effectiveAlpha: baseAlpha,
  };
}

export function hasLandscapeSkin(skin: MapRoomSkin | null | undefined): boolean {
  return Boolean(skin && (skin.floor || skin.wall));
}

export function buildRoomSkinCacheKey(skin: MapRoomSkin | null | undefined): string {
  if (!skin || (!skin.floor && !skin.wall)) return '';
  const f = skin.floor;
  const w = skin.wall;
  return [
    f
      ? `f:${f.floorBackgroundColor}:${f.floorBackgroundBrightness}:${f.swampColor}:${f.floorForegroundUrl ?? ''}:${f.floorForegroundColor ?? ''}:${f.floorForegroundBrightness ?? ''}:${f.floorForegroundAlpha ?? ''}`
      : 'f:0',
    w
      ? `w:${w.backgroundColor}:${w.backgroundBrightness}:${w.foregroundUrl ?? ''}:${w.foregroundColor ?? ''}:${w.foregroundBrightness ?? ''}:${w.foregroundAlpha ?? ''}`
      : 'w:0',
  ].join('|');
}

/**
 * Derives HSL-softened 50x50 terrain palette colors from room skin parameters
 * without foreground solid washouts or glowing wall strokes.
 */
export function resolveRoomSkinPalette(skin: MapRoomSkin): SkinnedTerrainPalette {
  let plainRgb: RgbTuple = [43, 43, 43];
  let swampRgb: RgbTuple = [35, 37, 19];

  if (skin.floor) {
    const f = skin.floor;
    const floorBgRgb = parseHexRgb(f.floorBackgroundColor, [85, 85, 85]);
    const floorBrightness = Math.max(0, Math.min(2, f.floorBackgroundBrightness ?? 1));
    plainRgb = calcDecorationTint(floorBgRgb, 0.50, 0.55 * floorBrightness);

    const rawSwampRgb = parseHexRgb(f.swampColor, [74, 80, 30]);
    swampRgb = mixRgb(plainRgb, rawSwampRgb, 0.30);
  }

  let wallRgb: RgbTuple = [0, 0, 0];
  if (skin.wall) {
    const w = skin.wall;
    const wallBgRgb = parseHexRgb(w.backgroundColor, [17, 17, 17]);
    const wallBrightness = Math.max(0, Math.min(2, w.backgroundBrightness ?? 1));
    wallRgb = calcDecorationTint(wallBgRgb, 0.48, wallBrightness);
  }

  const overviewSeed =
    skin.floor && skin.wall
      ? mixRgb(plainRgb, wallRgb, 0.45)
      : skin.wall
        ? wallRgb
        : plainRgb;

  return {
    plain: rgbToHex(plainRgb),
    swamp: rgbToHex(swampRgb),
    swampStroke: null,
    wall: rgbToHex(wallRgb),
    wallStroke: null,
    overviewTint: `rgba(${overviewSeed[0]}, ${overviewSeed[1]}, ${overviewSeed[2]}, 0.28)`,
  };
}

function buildTerrainCanvas(
  encoded: string,
  skin?: MapRoomSkin | null,
): HTMLCanvasElement | null {
  if (typeof encoded !== 'string' || encoded.length !== 2500) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 50;
  canvas.height = 50;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const palette = skin && hasLandscapeSkin(skin) ? resolveRoomSkinPalette(skin) : null;
  const plainColor = palette ? palette.plain : TERRAIN_PLAIN_COLOR;
  const swampColor = palette ? palette.swamp : TERRAIN_SWAMP_COLOR;
  const wallColor = palette ? palette.wall : TERRAIN_WALL_COLOR;
  const wallStrokeColor = palette?.wallStroke ?? null;
  const swampStrokeColor = palette?.swampStroke ?? null;

  ctx.fillStyle = plainColor;
  ctx.fillRect(0, 0, 50, 50);

  const isWallAt = (x: number, y: number): boolean => {
    if (x < 0 || x >= 50 || y < 0 || y >= 50) return true;
    const c = encoded[y * 50 + x];
    return c === '1' || c === '3';
  };
  const isSwampAt = (x: number, y: number): boolean => {
    if (x < 0 || x >= 50 || y < 0 || y >= 50) return false;
    return encoded[y * 50 + x] === '2';
  };

  if (!wallStrokeColor && !swampStrokeColor) {
    // Fast run-length rasterization for unskinned / stroke-free terrain
    for (let y = 0; y < 50; y++) {
      const rowOff = y * 50;
      let x = 0;
      while (x < 50) {
        const ch = encoded[rowOff + x];
        const isWall = ch === '1' || ch === '3';
        const isSwamp = ch === '2';
        if (!isWall && !isSwamp) {
          x++;
          continue;
        }
        const startX = x;
        while (x < 50) {
          const nextCh = encoded[rowOff + x];
          const same = isWall ? nextCh === '1' || nextCh === '3' : nextCh === '2';
          if (!same) break;
          x++;
        }
        ctx.fillStyle = isWall ? wallColor : swampColor;
        ctx.fillRect(startX, y, x - startX, 1);
      }
    }
    if (!palette) {
      ctx.fillStyle = TERRAIN_EDGE_PLAIN_COLOR;
      for (let x = 0; x < 50; x++) {
        if (encoded[x] === '0') ctx.fillRect(x, 0, 1, 1);
        if (encoded[49 * 50 + x] === '0') ctx.fillRect(x, 49, 1, 1);
      }
      for (let y = 1; y < 49; y++) {
        const rowOff = y * 50;
        if (encoded[rowOff] === '0') ctx.fillRect(0, y, 1, 1);
        if (encoded[rowOff + 49] === '0') ctx.fillRect(49, y, 1, 1);
      }
    }
    return canvas;
  }

  // Skinned terrain with distinct wall & swamp edge contour strokes
  for (let y = 0; y < 50; y++) {
    const rowOff = y * 50;
    for (let x = 0; x < 50; x++) {
      const ch = encoded[rowOff + x];
      if (ch === '1' || ch === '3') {
        const isWallEdge =
          Boolean(wallStrokeColor) &&
          (!isWallAt(x - 1, y) ||
            !isWallAt(x + 1, y) ||
            !isWallAt(x, y - 1) ||
            !isWallAt(x, y + 1));
        ctx.fillStyle = isWallEdge ? wallStrokeColor! : wallColor;
        ctx.fillRect(x, y, 1, 1);
      } else if (ch === '2') {
        const isSwampEdge =
          Boolean(swampStrokeColor) &&
          (!isSwampAt(x - 1, y) ||
            !isSwampAt(x + 1, y) ||
            !isSwampAt(x, y - 1) ||
            !isSwampAt(x, y + 1));
        ctx.fillStyle = isSwampEdge ? swampStrokeColor! : swampColor;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }
  return canvas;
}

function hasRoomMap2Content(map2: RoomMap2Data, showPlayerUnits = true): boolean {
  if (
    (map2.r && map2.r.length > 0) ||
    (map2.w && map2.w.length > 0) ||
    (map2.s && map2.s.length > 0) ||
    (map2.m && map2.m.length > 0) ||
    (map2.k && map2.k.length > 0) ||
    (map2.p && map2.p.length > 0) ||
    (map2.pb && map2.pb.length > 0) ||
    (map2.c && map2.c.length > 0)
  ) {
    return true;
  }
  if (showPlayerUnits && map2.users && typeof map2.users === 'object') {
    for (const points of Object.values(map2.users)) {
      if (points && points.length > 0) return true;
    }
  }
  return false;
}

function buildTerrainMaskCanvas(encoded: string, matchWalls: boolean): HTMLCanvasElement | null {
  if (typeof encoded !== 'string' || encoded.length !== 2500) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 50;
  canvas.height = 50;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 50, 50);
  ctx.fillStyle = '#FFFFFF';
  const matches = (ch: string) =>
    matchWalls ? ch === '1' || ch === '3' : ch !== '1' && ch !== '3';
  for (let y = 0; y < 50; y++) {
    const rowOff = y * 50;
    let x = 0;
    while (x < 50) {
      if (!matches(encoded[rowOff + x])) {
        x++;
        continue;
      }
      const startX = x;
      while (x < 50 && matches(encoded[rowOff + x])) {
        x++;
      }
      ctx.fillRect(startX, y, x - startX, 1);
    }
  }
  return canvas;
}

function buildRoomMap2Canvas(
  map2: RoomMap2Data,
  currentUserId: string | null,
  showPlayerUnits = true,
  unitsColorMode: WorldMapUnitsColorMode = 'badge',
  users?: ReadonlyMap<string, SeamlessWorldUserData> | Record<string, SeamlessWorldUserData>,
): HTMLCanvasElement | null {
  if (!hasRoomMap2Content(map2, showPlayerUnits)) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 50;
  canvas.height = 50;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const drawPixels = (
    points: ReadonlyArray<readonly [number, number]> | undefined,
    color: string,
  ) => {
    if (!points || points.length === 0) return;
    ctx.fillStyle = color;
    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      ctx.fillRect(pt[0], pt[1], 1, 1);
    }
  };

  drawPixels(map2.r, ROOM_MAP2_COLORS.road);
  drawPixels(map2.w, ROOM_MAP2_COLORS.wall);
  drawPixels(map2.s, ROOM_MAP2_COLORS.source);
  drawPixels(map2.m, ROOM_MAP2_COLORS.mineral);
  drawPixels(map2.k, ROOM_MAP2_COLORS.keeperLair);
  drawPixels(map2.p, ROOM_MAP2_COLORS.portal);
  drawPixels(map2.pb, ROOM_MAP2_COLORS.powerBank);
  drawPixels(map2.c, ROOM_MAP2_COLORS.controller);

  if (showPlayerUnits && map2.users && typeof map2.users === 'object') {
    for (const [uid, points] of Object.entries(map2.users)) {
      if (!points || points.length === 0) continue;
      const user = users
        ? users instanceof Map
          ? users.get(uid)
          : (users as Record<string, SeamlessWorldUserData | undefined>)[uid]
        : undefined;
      const color = resolveUnitPixelColor(uid, {
        mode: unitsColorMode,
        currentUserId,
        user,
      });
      drawPixels(points, color);
    }
  }

  return canvas;
}

export interface WorldMapRendererOptions {
  canvas: HTMLCanvasElement;
  onAssetLoaded: () => void;
  onTileImageError?: (roomName: string, shard: string) => void;
  resourceMap?: Record<string, string>;
  badgeRegistry?: RendererBadgeRegistry;
  tileCacheBaseMax?: number;
  terrainCanvasCacheBaseMax?: number;
  roomMap2CanvasCacheBaseMax?: number;
  badgeCacheBaseMax?: number;
  pngTileMaxVisibleRooms?: number;
  terrainCanvasMaxVisibleRooms?: number;
  tileMaxConcurrentLoads?: number;
  tileMaxRetries?: number;
  tileRetryDelaysMs?: readonly number[];
  tileFailureCooldownMs?: number;
  now?: () => number;
}

export interface WorldMapRenderParams {
  viewport: SeamlessViewport;
  dpr: number;
  camera: SeamlessCamera;
  focusedRoom: string | null;
  liveStageVisible: boolean;
  maxDpr?: RoomDprCap;
}

export class WorldMapRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private onAssetLoaded: () => void;
  private onTileImageError?: (roomName: string, shard: string) => void;
  private resourceMap?: Record<string, string>;
  private now: () => number;

  public shard = 'shard0';
  public bounds: WorldBounds = getWorldBoundsFromSize();
  public serverUrl = '';
  public authMode: 'live' | 'demo' | 'unauthenticated' = 'demo';
  public currentUserId: string | null = null;
  public displayMode: SeamlessDisplayMode = 'owner0';
  public tileBaseUrl: string | null | undefined = undefined;
  public managedTileCache = false;
  public isDark = true;
  public selectedRoomName: string | null = null;
  public showDecorations = true;
  public showPlayerUnits = true;
  public unitsColorMode: WorldMapUnitsColorMode = 'badge';
  public showMapVisuals = true;
  public showZones = true;
  public highlightMode: WorldMapHighlightMode = 'none';
  private shardClock?: SeamlessUpdateWorldDataPayload['shardClock'];
  private compactStyle?: import('../core/format.ts').CompactNumberStyle;

  private rooms = new Map<string, SeamlessWorldRoomData>();
  private terminalNetworkDirty = true;
  private cachedTerminalNetwork: TerminalNetworkAnalysis | null = null;
  private users = new Map<string, SeamlessWorldUserData>();
  private terrains = new Map<string, string>();
  private roomMap2 = new Map<string, RoomMap2Data>();
  private readonly badgeRegistry: RendererBadgeRegistry;
  private injectedTileUris = new Map<string, string>();
  private statsMaxByMode = new Map<string, number>();
  private fallbackStatsMax = 0;
  private rawMapVisual: string | null = null;
  private parsedMapVisual: MapVisualPrimitive[] = [];

  private tileImageCache = new Map<string, CachedTileEntry>();
  private terrainCanvasCache = new Map<
    string,
    {encoded: string; skinKey: string; canvas: HTMLCanvasElement}
  >();
  private skinBakedCanvasCache = new Map<
    string,
    {
      encoded: string;
      skinKey: string;
      floorTexUrl: string;
      wallTexUrl: string;
      canvas: HTMLCanvasElement;
    }
  >();
  private wallMaskCanvasCache = new Map<string, {encoded: string; canvas: HTMLCanvasElement}>();
  private floorMaskCanvasCache = new Map<string, {encoded: string; canvas: HTMLCanvasElement}>();
  private roomMap2CanvasCache = new Map<string, CachedRoomMap2CanvasEntry>();
  private graffitiImageCache = new Map<string, CachedGraffitiEntry>();
  private inlineResourceImageCache = new Map<string, CachedInlineResourceEntry>();
  private inFlightGraffitiUrls = new Set<string>();
  private graffitiScratchCanvas: HTMLCanvasElement | null = null;
  private graffitiTintCanvas: HTMLCanvasElement | null = null;
  private skinScratchCanvas: HTMLCanvasElement | null = null;

  private tileCacheBaseMax: number;
  private terrainCanvasCacheBaseMax: number;
  private roomMap2CanvasCacheBaseMax: number;
  private badgeCacheBaseMax: number;
  private pngTileMaxVisibleRooms: number;
  private terrainCanvasMaxVisibleRooms: number;
  private roomFocused = false;
  private get tileLimit() { return this.roomFocused ? Math.min(4, this.tileMaxConcurrentLoads) : this.tileMaxConcurrentLoads; }
  private tileMaxConcurrentLoads: number;
  private tileMaxRetries: number;
  private tileRetryDelaysMs: readonly number[];
  private tileFailureCooldownMs: number;

  private tileGeneration = 0;
  private inFlightTileKeys = new Set<string>();
  private pendingTileQueue: PendingTileRequest[] = [];
  private visibleTileCandidates = new Map<string, PendingTileRequest>();
  private tileRetryTimerId: ReturnType<typeof setTimeout> | null = null;
  private tileRetryTimerDueAt = 0;

  private activeTileKeys: Set<string> | null = null;
  private activeTerrainKeys: Set<string> | null = null;
  private activeBakedSkinKeys: Set<string> | null = null;
  private activeWallMaskKeys: Set<string> | null = null;
  private activeFloorMaskKeys: Set<string> | null = null;
  private activeRoomMap2Keys: Set<string> | null = null;
  private activeBadgeKeys: Set<string> | null = null;
  private activeGraffitiKeys: Set<string> | null = null;
  public lastRenderedCamera: SeamlessCamera | null = null;

  constructor(options: WorldMapRendererOptions) {
    this.canvas = options.canvas;
    this.ctx = options.canvas.getContext('2d');
    this.onAssetLoaded = options.onAssetLoaded;
    this.onTileImageError = options.onTileImageError;
    this.resourceMap = options.resourceMap;
    this.badgeRegistry = options.badgeRegistry ?? new RendererBadgeRegistry();
    this.now = options.now ?? (() => Date.now());
    this.tileCacheBaseMax = options.tileCacheBaseMax ?? WORLD_TILE_CACHE_BASE_MAX;
    this.terrainCanvasCacheBaseMax =
      options.terrainCanvasCacheBaseMax ?? WORLD_TERRAIN_CANVAS_CACHE_BASE_MAX;
    this.roomMap2CanvasCacheBaseMax =
      options.roomMap2CanvasCacheBaseMax ?? WORLD_ROOM_MAP2_CANVAS_CACHE_BASE_MAX;
    this.badgeCacheBaseMax = options.badgeCacheBaseMax ?? WORLD_BADGE_CACHE_BASE_MAX;
    this.pngTileMaxVisibleRooms =
      options.pngTileMaxVisibleRooms ?? WORLD_PNG_TILE_MAX_VISIBLE_ROOMS;
    this.terrainCanvasMaxVisibleRooms =
      options.terrainCanvasMaxVisibleRooms ?? WORLD_TERRAIN_CANVAS_MAX_VISIBLE_ROOMS;
    this.tileMaxConcurrentLoads = Math.max(
      1,
      Math.floor(options.tileMaxConcurrentLoads ?? WORLD_TILE_MAX_CONCURRENT_LOADS),
    );
    this.tileMaxRetries = Math.max(
      0,
      Math.floor(options.tileMaxRetries ?? WORLD_TILE_MAX_RETRIES),
    );
    this.tileRetryDelaysMs =
      options.tileRetryDelaysMs && options.tileRetryDelaysMs.length > 0
        ? options.tileRetryDelaysMs
        : WORLD_TILE_RETRY_DELAYS_MS;
    this.tileFailureCooldownMs = Math.max(
      0,
      Math.floor(options.tileFailureCooldownMs ?? WORLD_TILE_FAILURE_COOLDOWN_MS),
    );
  }

  public getCacheSizes(): {tiles: number; terrains: number; roomMap2: number; badges: number} {
    return {
      tiles: this.tileImageCache.size,
      terrains: this.terrainCanvasCache.size,
      roomMap2: this.roomMap2CanvasCache.size,
      badges: this.badgeRegistry.get2dCacheSize(),
    };
  }

  public getTileLoaderStats(): {inFlight: number; queued: number; cached: number} {
    return {
      inFlight: this.inFlightTileKeys.size,
      queued: this.pendingTileQueue.length,
      cached: this.tileImageCache.size,
    };
  }

  public destroy(): void {
    this.resetTileLoaderState();
  }

  private clearTileRetryTimer(): void {
    if (this.tileRetryTimerId !== null) {
      clearTimeout(this.tileRetryTimerId);
      this.tileRetryTimerId = null;
      this.tileRetryTimerDueAt = 0;
    }
  }

  private resetTileLoaderState(): void {
    this.tileGeneration += 1;
    this.inFlightTileKeys.clear();
    this.pendingTileQueue = [];
    this.visibleTileCandidates.clear();
    this.clearTileRetryTimer();
  }

  public getMapVisualCount(): number {
    return this.parsedMapVisual.length;
  }

  public initWorld(payload: SeamlessInitWorldPayload): void {
    const nextServerUrl = payload.serverUrl !== undefined ? payload.serverUrl : this.serverUrl;
    const nextAuthMode = payload.authMode !== undefined ? payload.authMode : this.authMode;
    const prevScope = resolveRendererBadgeScope(this.serverUrl, this.authMode);
    const nextScope = resolveRendererBadgeScope(nextServerUrl, nextAuthMode);
    const serverChanged =
      prevScope !== nextScope ||
      (payload.serverUrl !== undefined && payload.serverUrl !== this.serverUrl) ||
      (payload.authMode !== undefined && payload.authMode !== this.authMode);
    this.serverUrl = nextServerUrl;
    this.authMode = nextAuthMode;
    const nextShard = String(payload.shard || 'shard0').trim() || 'shard0';
    if (serverChanged) {
      this.clearServerData();
    } else {
      if (nextShard !== this.shard) {
        this.clearShardData();
      }
      this.badgeRegistry.setScope(this.serverUrl, this.authMode);
    }
    this.shard = nextShard;
    if (payload.bounds) {
      this.bounds = {...payload.bounds};
    }
    this.currentUserId = payload.currentUserId ?? null;
    this.displayMode = normalizeWorldMapDisplayMode(payload.displayMode);
    if (payload.tileBaseUrl !== undefined && payload.tileBaseUrl !== this.tileBaseUrl) {
      this.tileBaseUrl = payload.tileBaseUrl;
      this.injectedTileUris.clear();
      this.tileImageCache.clear();
      this.resetTileLoaderState();
    }
    if (payload.managedTileCache !== undefined) {
      this.managedTileCache = Boolean(payload.managedTileCache);
    }
    if (payload.isDark !== undefined) {
      this.isDark = Boolean(payload.isDark);
    }
    if (payload.showDecorations !== undefined) {
      this.showDecorations = Boolean(payload.showDecorations);
    }
    if (payload.showPlayerUnits !== undefined) {
      this.showPlayerUnits = Boolean(payload.showPlayerUnits);
    }
    if (payload.unitsColorMode === 'badge' || payload.unitsColorMode === 'classic') {
      this.unitsColorMode = payload.unitsColorMode;
    }
    if (payload.showMapVisuals !== undefined) {
      this.showMapVisuals = Boolean(payload.showMapVisuals);
    }
    if (payload.showZones !== undefined) {
      this.showZones = Boolean(payload.showZones);
    }
    if (
      payload.highlightMode === 'none' ||
      payload.highlightMode === 'claimable' ||
      payload.highlightMode === 'power'
    ) {
      this.highlightMode = payload.highlightMode;
    } else if (payload.highlightClaimableRooms !== undefined) {
      this.highlightMode = payload.highlightClaimableRooms ? 'claimable' : 'none';
    }
    if (payload.mapVisual !== undefined) {
      this.updateMapVisualRaw(payload.mapVisual);
    }
    this.lastRenderedCamera = null;
  }

  public clearShardData(): void {
    this.rooms.clear();
    this.terminalNetworkDirty = true;
    this.cachedTerminalNetwork = null;
    this.terrains.clear();
    this.roomMap2.clear();
    this.statsMaxByMode.clear();
    this.fallbackStatsMax = 0;
    this.rawMapVisual = null;
    this.parsedMapVisual = [];
    this.terrainCanvasCache.clear();
    this.skinBakedCanvasCache.clear();
    this.wallMaskCanvasCache.clear();
    this.floorMaskCanvasCache.clear();
    this.roomMap2CanvasCache.clear();
    this.injectedTileUris.clear();
    this.tileImageCache.clear();
    this.graffitiImageCache.clear();
    this.inFlightGraffitiUrls.clear();
    this.resetTileLoaderState();
  }

  private updateMapVisualRaw(raw: string | null | undefined): void {
    const normalized = typeof raw === 'string' && raw.length > 0 ? raw : null;
    if (normalized === this.rawMapVisual) return;
    this.rawMapVisual = normalized;
    this.parsedMapVisual = normalized ? parseMapVisualData(normalized) : [];
  }

  public clearServerData(): void {
    this.clearShardData();
    this.users.clear();
    this.badgeRegistry.setScope(this.serverUrl, this.authMode);
  }

  public applyWorldData(payload: SeamlessUpdateWorldDataPayload): void {
    if (!payload || typeof payload !== 'object') return;

    const nextServerUrl = payload.serverUrl !== undefined ? payload.serverUrl : this.serverUrl;
    const nextAuthMode = payload.authMode !== undefined ? payload.authMode : this.authMode;
    const prevScope = resolveRendererBadgeScope(this.serverUrl, this.authMode);
    const nextScope = resolveRendererBadgeScope(nextServerUrl, nextAuthMode);
    const serverChanged =
      prevScope !== nextScope ||
      (payload.serverUrl !== undefined && payload.serverUrl !== this.serverUrl) ||
      (payload.authMode !== undefined && payload.authMode !== this.authMode);
    this.serverUrl = nextServerUrl;
    this.authMode = nextAuthMode;

    const shardChanged =
      typeof payload.shard === 'string' &&
      payload.shard.trim().length > 0 &&
      payload.shard.trim() !== this.shard;

    if (payload.resetServerData || serverChanged) {
      this.clearServerData();
    } else if (payload.resetShardData || shardChanged) {
      this.clearShardData();
    }

    if (typeof payload.shard === 'string' && payload.shard.trim()) {
      this.shard = payload.shard.trim();
    }
    if (payload.bounds) {
      this.bounds = {...payload.bounds};
    }
    if (payload.shardClock !== undefined) this.shardClock = payload.shardClock;
    if (payload.compactStyle) this.compactStyle = payload.compactStyle;
    if (payload.displayMode !== undefined) {
      this.displayMode = normalizeWorldMapDisplayMode(payload.displayMode);
    }
    if (payload.currentUserId !== undefined) {
      this.currentUserId = payload.currentUserId;
    }
    let tileBaseUrlChanged = false;
    if (payload.resetTileCache) {
      this.injectedTileUris.clear();
      this.tileImageCache.clear();
      this.resetTileLoaderState();
      tileBaseUrlChanged = true;
    }
    if (payload.tileBaseUrl !== undefined && payload.tileBaseUrl !== this.tileBaseUrl) {
      this.tileBaseUrl = payload.tileBaseUrl;
      this.injectedTileUris.clear();
      this.tileImageCache.clear();
      this.resetTileLoaderState();
      tileBaseUrlChanged = true;
    }
    if (
      payload.managedTileCache !== undefined &&
      Boolean(payload.managedTileCache) !== this.managedTileCache
    ) {
      this.managedTileCache = Boolean(payload.managedTileCache);
      this.resetTileLoaderState();
      tileBaseUrlChanged = true;
    }
    if (payload.isDark !== undefined) {
      this.isDark = Boolean(payload.isDark);
    }
    if (payload.showDecorations !== undefined) {
      this.showDecorations = Boolean(payload.showDecorations);
    }
    if (payload.showPlayerUnits !== undefined) {
      this.showPlayerUnits = Boolean(payload.showPlayerUnits);
    }
    if (payload.unitsColorMode === 'badge' || payload.unitsColorMode === 'classic') {
      this.unitsColorMode = payload.unitsColorMode;
    }
    if (payload.showMapVisuals !== undefined) {
      this.showMapVisuals = Boolean(payload.showMapVisuals);
    }
    if (payload.showZones !== undefined) {
      this.showZones = Boolean(payload.showZones);
    }
    if (
      payload.highlightMode === 'none' ||
      payload.highlightMode === 'claimable' ||
      payload.highlightMode === 'power'
    ) {
      this.highlightMode = payload.highlightMode;
    } else if (payload.highlightClaimableRooms !== undefined) {
      this.highlightMode = payload.highlightClaimableRooms ? 'claimable' : 'none';
    }
    if (payload.mapVisual !== undefined) {
      this.updateMapVisualRaw(payload.mapVisual);
    }
    if (payload.selectedRoomName !== undefined) {
      this.selectedRoomName = payload.selectedRoomName
        ? String(payload.selectedRoomName).trim().toUpperCase()
        : null;
    }

    if (typeof payload.statsMax === 'number' && Number.isFinite(payload.statsMax)) {
      this.fallbackStatsMax = Math.max(0, payload.statsMax);
      this.statsMaxByMode.set(this.displayMode, Math.max(0, payload.statsMax));
    } else if (payload.statsMax && typeof payload.statsMax === 'object') {
      for (const [modeKey, rawVal] of Object.entries(payload.statsMax)) {
        const num = Number(rawVal);
        if (Number.isFinite(num) && num >= 0) {
          this.statsMaxByMode.set(modeKey, num);
        }
      }
    }

    if (payload.users && typeof payload.users === 'object') {
      for (const [uid, rawUser] of Object.entries(payload.users)) {
        if (!rawUser || typeof rawUser !== 'object') continue;
        const userId = String(rawUser.id ?? (rawUser as SeamlessWorldUserData)._id ?? uid).trim();
        if (!userId) continue;
        const prev = this.users.get(userId);
        const merged: SeamlessWorldUserData = {
          ...(prev ?? {}),
          ...rawUser,
          id: userId,
          username: rawUser.username || prev?.username || userId,
        };
        this.users.set(userId, merged);
        if (uid !== userId) {
          this.users.set(uid, merged);
        }
        if (typeof merged.badgeDataUri === 'string' && merged.badgeDataUri.startsWith('data:image/')) {
          this.registerBadgeUri(merged.username, merged.badgeDataUri);
          this.registerBadgeUri(userId, merged.badgeDataUri);
        }
      }
    }

    if (payload.badges && typeof payload.badges === 'object') {
      for (const [key, uri] of Object.entries(payload.badges)) {
        if (typeof uri === 'string' && uri.startsWith('data:image/')) {
          this.registerBadgeUri(key, uri);
        }
      }
    }

    if (payload.rooms && typeof payload.rooms === 'object') {
      for (const [rawRoom, stat] of Object.entries(payload.rooms)) {
        if (!stat || typeof stat !== 'object') continue;
        const roomName = String(stat.roomName || rawRoom).trim().toUpperCase();
        if (!roomName) continue;
        const prev = this.rooms.get(roomName);
        const merged: SeamlessWorldRoomData = {
          ...(prev ?? {}),
          ...stat,
          roomName,
          ...(stat.terminalNode !== undefined
            ? {terminalNode: stat.terminalNode}
            : prev?.terminalNode !== undefined
              ? {terminalNode: prev.terminalNode}
              : {}),
          metrics: {
            ...(prev?.metrics ?? {}),
            ...(stat.metrics ?? {}),
          },
          loadedModes: {
            ...(prev?.loadedModes ?? {}),
            ...(stat.loadedModes ?? {}),
          },
        };
        const prevBlocked = prev?.status === 'closed' || prev?.status === 'out of borders';
        const nextBlocked = merged.status === 'closed' || merged.status === 'out of borders';
        const prevActive = Boolean(prev?.terminalNode?.active);
        const nextActive = Boolean(merged.terminalNode?.active);
        if (prevActive !== nextActive || prevBlocked !== nextBlocked) {
          this.terminalNetworkDirty = true;
        }
        this.rooms.set(roomName, merged);
      }
    }

    if (payload.terrains && typeof payload.terrains === 'object') {
      for (const [rawRoom, encoded] of Object.entries(payload.terrains)) {
        const roomName = rawRoom.trim().toUpperCase();
        if (!roomName || typeof encoded !== 'string' || encoded.length !== 2500) continue;
        this.terrains.set(roomName, encoded);
      }
    }

    if (payload.roomMap2 && typeof payload.roomMap2 === 'object') {
      for (const [rawRoom, data] of Object.entries(payload.roomMap2)) {
        const roomName = rawRoom.trim().toUpperCase();
        if (!roomName || !data || typeof data !== 'object') continue;
        this.roomMap2.set(roomName, data);
      }
    }

    if (payload.tileDataUris && typeof payload.tileDataUris === 'object') {
      for (const [rawRoom, uri] of Object.entries(payload.tileDataUris)) {
        const roomName = rawRoom.trim().toUpperCase();
        if (!roomName || typeof uri !== 'string' || !uri.startsWith('data:image/')) continue;
        const prevUri = this.injectedTileUris.get(roomName);
        if (prevUri !== uri) {
          this.injectedTileUris.set(roomName, uri);
          this.tileImageCache.delete(`managed:${this.shard}:${roomName}`);
          tileBaseUrlChanged = true;
        }
      }
    }

    if (tileBaseUrlChanged) {
      this.onAssetLoaded();
    }
  }

  public getRoomStat(roomName: string): SeamlessWorldRoomData | undefined {
    return this.rooms.get(roomName.trim().toUpperCase());
  }

  private registerBadgeUri(key: string, uri: string): void {
    this.badgeRegistry.setBadge(key, uri);
  }

  private resolveTileUrl(roomName: string): string | null {
    if (this.tileBaseUrl === null) return null;
    if (typeof this.tileBaseUrl === 'string' && this.tileBaseUrl.trim()) {
      const base = this.tileBaseUrl.trim();
      const encodedShard = encodeURIComponent(this.shard);
      const encodedRoom = encodeURIComponent(roomName);
      if (base.includes('{shard}') || base.includes('{room}')) {
        return base
          .replace(/\{shard\}/g, encodedShard)
          .replace(/\{room\}/g, encodedRoom);
      }
      const trimmed = base.replace(/\/+$/, '');
      if (trimmed.endsWith(`/${encodedShard}`)) {
        return `${trimmed}/${encodedRoom}.png`;
      }
      return `${trimmed}/${encodedShard}/${encodedRoom}.png`;
    }
    if (this.authMode === 'demo') return null;
    return buildOfficialMapTileUrl(this.serverUrl, this.shard, roomName);
  }

  private lookupOrCollectTileImage(
    roomName: string,
    allowNetworkFetch: boolean,
    distanceSq: number,
    nowMs: number,
    nextVisibleCandidates: Map<string, PendingTileRequest>,
    desiredCandidates: PendingTileRequest[],
  ): HTMLImageElement | null {
    if (this.managedTileCache) {
      if (this.tileBaseUrl === null) return null;
      const injectedUri = this.injectedTileUris.get(roomName);
      if (!injectedUri) {
        return null;
      }

      const cacheKey = `managed:${this.shard}:${roomName}`;
      const cached = lruTouch(this.tileImageCache, cacheKey);
      if (cached) {
        this.activeTileKeys?.add(cacheKey);
        if (cached.status === 'ready' && cached.img) {
          return cached.img;
        }
      }

      if (!allowNetworkFetch) {
        return null;
      }

      const req: PendingTileRequest = {
        key: cacheKey,
        shard: this.shard,
        roomName,
        url: injectedUri,
        distanceSq,
      };
      nextVisibleCandidates.set(cacheKey, req);
      if (canScheduleTileEntry(cached, nowMs)) {
        desiredCandidates.push(req);
      }
      return null;
    }

    const url = this.resolveTileUrl(roomName);
    if (!url) return null;

    const cacheKey = `${this.shard}:${roomName}:${url}`;
    const cached = lruTouch(this.tileImageCache, cacheKey);
    if (cached) {
      this.activeTileKeys?.add(cacheKey);
      if (cached.status === 'ready' && cached.img) {
        return cached.img;
      }
    }

    if (!allowNetworkFetch) {
      return null;
    }

    const req: PendingTileRequest = {
      key: cacheKey,
      shard: this.shard,
      roomName,
      url,
      distanceSq,
    };
    nextVisibleCandidates.set(cacheKey, req);
    if (canScheduleTileEntry(cached, nowMs)) {
      desiredCandidates.push(req);
    }
    return null;
  }

  private syncTileLoadQueue(candidates: readonly PendingTileRequest[], nowMs: number): void {
    const planned = planTileLoadQueue(
      candidates,
      this.inFlightTileKeys.size,
      this.tileLimit,
    );
    this.pendingTileQueue = planned.queued;
    for (let i = 0; i < planned.startNow.length; i++) {
      this.startTileLoad(planned.startNow[i], nowMs);
    }
  }

  private pumpTileQueue(): void {
    const nowMs = this.now();
    while (
      this.pendingTileQueue.length > 0 &&
      this.inFlightTileKeys.size < this.tileLimit
    ) {
      const next = this.pendingTileQueue.shift()!;
      if (!this.visibleTileCandidates.has(next.key)) continue;
      const existing = this.tileImageCache.get(next.key);
      if (!canScheduleTileEntry(existing, nowMs)) continue;
      this.startTileLoad(next, nowMs);
    }
  }

  private startTileLoad(req: PendingTileRequest, _nowMs: number): void {
    if (this.inFlightTileKeys.has(req.key)) return;
    const generation = this.tileGeneration;
    let entry = this.tileImageCache.get(req.key);
    if (entry) {
      if (entry.status === 'failed') {
        // Cooldown expired: start a fresh retry cycle
        entry.retryCount = 0;
        entry.fallbackNotified = false;
      }
      entry.status = 'loading';
      entry.img = null;
      entry.nextRetryAt = 0;
      entry.generation = generation;
    } else {
      entry = {
        key: req.key,
        shard: req.shard,
        roomName: req.roomName,
        url: req.url,
        status: 'loading',
        img: null,
        retryCount: 0,
        nextRetryAt: 0,
        fallbackNotified: false,
        generation,
      };
    }

    lruPutNoEvict(this.tileImageCache, req.key, entry);
    this.activeTileKeys?.add(req.key);
    this.inFlightTileKeys.add(req.key);

    const img = new Image();
    // Do NOT set crossOrigin so WKWebView loads CloudFront PNGs without CORS rejection
    img.decoding = 'async';
    img.onload = () => {
      if (entry!.generation !== this.tileGeneration) return;
      this.inFlightTileKeys.delete(req.key);
      if (this.tileImageCache.get(req.key) !== entry) {
        this.pumpTileQueue();
        return;
      }
      entry!.status = 'ready';
      entry!.img = img;
      entry!.retryCount = 0;
      entry!.nextRetryAt = 0;
      this.pumpTileQueue();
      this.onAssetLoaded();
    };
    img.onerror = () => {
      if (entry!.generation !== this.tileGeneration) return;
      this.inFlightTileKeys.delete(req.key);
      if (this.tileImageCache.get(req.key) !== entry) {
        this.pumpTileQueue();
        return;
      }
      const failNow = this.now();
      const transition = evaluateTileFailureTransition(entry!.retryCount, failNow, {
        maxRetries: this.tileMaxRetries,
        retryDelaysMs: this.tileRetryDelaysMs,
        cooldownMs: this.tileFailureCooldownMs,
      });
      entry!.status = transition.status;
      entry!.retryCount = transition.retryCount;
      entry!.nextRetryAt = transition.nextRetryAt;
      entry!.img = null;

      if (transition.shouldTriggerFallback && !entry!.fallbackNotified) {
        entry!.fallbackNotified = true;
        this.onTileImageError?.(entry!.roomName, entry!.shard);
      }

      this.pumpTileQueue();
      this.scheduleNextTileRetryTimer(failNow);
    };
    img.src = req.url;
  }

  private scheduleNextTileRetryTimer(nowMs: number): void {
    let earliestDueAt = Number.POSITIVE_INFINITY;
    for (const key of this.visibleTileCandidates.keys()) {
      const entry = this.tileImageCache.get(key);
      if (entry && entry.status === 'retry_wait' && entry.nextRetryAt > 0) {
        if (entry.nextRetryAt < earliestDueAt) {
          earliestDueAt = entry.nextRetryAt;
        }
      }
    }

    if (!Number.isFinite(earliestDueAt)) {
      this.clearTileRetryTimer();
      return;
    }

    if (this.tileRetryTimerId !== null && this.tileRetryTimerDueAt <= earliestDueAt) {
      return;
    }

    this.clearTileRetryTimer();
    this.tileRetryTimerDueAt = earliestDueAt;
    const delayMs = Math.max(16, earliestDueAt - nowMs);
    const generation = this.tileGeneration;
    this.tileRetryTimerId = setTimeout(() => {
      this.tileRetryTimerId = null;
      this.tileRetryTimerDueAt = 0;
      if (generation !== this.tileGeneration) return;
      const fireNow = this.now();
      const dueRequests: PendingTileRequest[] = [];
      for (const req of this.visibleTileCandidates.values()) {
        const entry = this.tileImageCache.get(req.key);
        if (canScheduleTileEntry(entry, fireNow)) {
          dueRequests.push(req);
        }
      }
      if (dueRequests.length > 0) {
        this.syncTileLoadQueue(dueRequests, fireNow);
      }
      this.scheduleNextTileRetryTimer(fireNow);
    }, delayMs);
  }

  private getOrBuildTerrainCanvas(
    roomName: string,
    skin?: MapRoomSkin | null,
  ): HTMLCanvasElement | null {
    const encoded = this.terrains.get(roomName);
    if (!encoded) return null;
    const activeSkin = this.showDecorations && hasLandscapeSkin(skin) ? skin! : null;
    const skinKey = activeSkin ? buildRoomSkinCacheKey(activeSkin) : '';
    const cached = lruTouch(this.terrainCanvasCache, roomName);
    if (cached && cached.encoded === encoded && cached.skinKey === skinKey) {
      this.activeTerrainKeys?.add(roomName);
      return cached.canvas;
    }
    const built = buildTerrainCanvas(encoded, activeSkin);
    if (!built) return null;
    lruPutNoEvict(this.terrainCanvasCache, roomName, {encoded, skinKey, canvas: built});
    this.activeTerrainKeys?.add(roomName);
    return built;
  }

  private ensureScratchCanvas(
    slot: 'graffitiScratchCanvas' | 'graffitiTintCanvas' | 'skinScratchCanvas',
    width: number,
    height: number,
  ): HTMLCanvasElement | null {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return null;
    }
    const targetW = Math.max(1, Math.round(width));
    const targetH = Math.max(1, Math.round(height));
    let canvas = this[slot];
    if (!canvas) {
      canvas = document.createElement('canvas');
      if (!canvas || typeof canvas.getContext !== 'function') return null;
      this[slot] = canvas;
    }
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    return canvas;
  }

  private getOrBuildTerrainMaskCanvas(
    roomName: string,
    matchWalls: boolean,
  ): HTMLCanvasElement | null {
    const encoded = this.terrains.get(roomName);
    if (!encoded) return null;
    const cache = matchWalls ? this.wallMaskCanvasCache : this.floorMaskCanvasCache;
    const activeSet = matchWalls ? this.activeWallMaskKeys : this.activeFloorMaskKeys;
    const cached = lruTouch(cache, roomName);
    if (cached && cached.encoded === encoded) {
      activeSet?.add(roomName);
      return cached.canvas;
    }
    const built = buildTerrainMaskCanvas(encoded, matchWalls);
    if (!built) return null;
    lruPutNoEvict(cache, roomName, {encoded, canvas: built});
    activeSet?.add(roomName);
    return built;
  }

  private getOrBuildWallMaskCanvas(roomName: string): HTMLCanvasElement | null {
    return this.getOrBuildTerrainMaskCanvas(roomName, true);
  }

  private getOrBuildFloorMaskCanvas(roomName: string): HTMLCanvasElement | null {
    return this.getOrBuildTerrainMaskCanvas(roomName, false);
  }

  private compositeForegroundLayer(
    bakedCtx: CanvasRenderingContext2D,
    size: number,
    img: HTMLImageElement,
    maskCanvas: HTMLCanvasElement | null,
    colorHex: string | undefined,
    fallbackRgb: RgbTuple,
    satScale: number,
    brightness: number | undefined,
    alpha: number | undefined,
  ): void {
    const effectiveAlpha = clampUnit(alpha ?? 1);
    if (effectiveAlpha <= 0) return;

    const scratch = this.ensureScratchCanvas('skinScratchCanvas', size, size);
    const scratchCtx = scratch?.getContext('2d');
    if (!scratch || !scratchCtx) return;

    const bright = Math.max(0, Math.min(2, Number.isFinite(brightness) ? (brightness ?? 1) : 1));
    const tintRgb = calcDecorationTint(
      parseHexRgb(colorHex, fallbackRgb),
      satScale,
      0.5 * bright,
    );

    scratchCtx.save();
    scratchCtx.globalCompositeOperation = 'source-over';
    scratchCtx.globalAlpha = 1;
    scratchCtx.clearRect(0, 0, size, size);
    scratchCtx.imageSmoothingEnabled = true;
    scratchCtx.drawImage(img, 0, 0, size, size);
    scratchCtx.globalCompositeOperation = 'multiply';
    scratchCtx.fillStyle = rgbToHex(tintRgb);
    scratchCtx.fillRect(0, 0, size, size);
    scratchCtx.globalCompositeOperation = 'destination-in';
    scratchCtx.drawImage(img, 0, 0, size, size);
    if (maskCanvas) {
      scratchCtx.imageSmoothingEnabled = true;
      scratchCtx.imageSmoothingQuality = 'high';
      scratchCtx.drawImage(maskCanvas, 0, 0, size, size);
    }
    scratchCtx.restore();

    bakedCtx.save();
    bakedCtx.globalCompositeOperation = 'source-over';
    bakedCtx.globalAlpha = effectiveAlpha;
    bakedCtx.imageSmoothingEnabled = true;
    bakedCtx.imageSmoothingQuality = 'high';
    bakedCtx.drawImage(scratch, 0, 0, size, size);
    bakedCtx.restore();
  }

  private getOrBuildBakedSkinCanvas(
    roomName: string,
    skin: MapRoomSkin,
    baseTerrainCanvas: HTMLCanvasElement,
    floorImg: HTMLImageElement | null,
    wallImg: HTMLImageElement | null,
  ): HTMLCanvasElement {
    if (!floorImg && !wallImg) {
      return baseTerrainCanvas;
    }
    const encoded = this.terrains.get(roomName) ?? '';
    const skinKey = buildRoomSkinCacheKey(skin);
    const floorTexUrl = floorImg && skin.floor?.floorForegroundUrl ? skin.floor.floorForegroundUrl : '';
    const wallTexUrl = wallImg && skin.wall?.foregroundUrl ? skin.wall.foregroundUrl : '';

    const cached = lruTouch(this.skinBakedCanvasCache, roomName);
    if (
      cached &&
      cached.encoded === encoded &&
      cached.skinKey === skinKey &&
      cached.floorTexUrl === floorTexUrl &&
      cached.wallTexUrl === wallTexUrl
    ) {
      this.activeBakedSkinKeys?.add(roomName);
      return cached.canvas;
    }

    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return baseTerrainCanvas;
    }
    const baked = document.createElement('canvas');
    baked.width = WORLD_SKIN_BAKED_SIZE;
    baked.height = WORLD_SKIN_BAKED_SIZE;
    const bakedCtx = baked.getContext('2d');
    if (!bakedCtx) {
      return baseTerrainCanvas;
    }

    bakedCtx.imageSmoothingEnabled = true;
    bakedCtx.imageSmoothingQuality = 'high';
    bakedCtx.drawImage(baseTerrainCanvas, 0, 0, WORLD_SKIN_BAKED_SIZE, WORLD_SKIN_BAKED_SIZE);

    if (floorImg && skin.floor?.floorForegroundUrl) {
      const floorMask = this.getOrBuildFloorMaskCanvas(roomName);
      this.compositeForegroundLayer(
        bakedCtx,
        WORLD_SKIN_BAKED_SIZE,
        floorImg,
        floorMask,
        skin.floor.floorForegroundColor,
        [255, 255, 255],
        0.35,
        skin.floor.floorForegroundBrightness,
        skin.floor.floorForegroundAlpha,
      );
    }

    if (wallImg && skin.wall?.foregroundUrl) {
      const wallMask = this.getOrBuildWallMaskCanvas(roomName);
      this.compositeForegroundLayer(
        bakedCtx,
        WORLD_SKIN_BAKED_SIZE,
        wallImg,
        wallMask,
        skin.wall.foregroundColor,
        [255, 255, 255],
        0.75,
        skin.wall.foregroundBrightness,
        skin.wall.foregroundAlpha,
      );
    }

    lruPutNoEvict(this.skinBakedCanvasCache, roomName, {
      encoded,
      skinKey,
      floorTexUrl,
      wallTexUrl,
      canvas: baked,
    });
    this.activeBakedSkinKeys?.add(roomName);
    return baked;
  }

  private getOrLoadGraffitiImage(url: string): HTMLImageElement | null {
    const cleanUrl = url.trim();
    if (!cleanUrl || (!cleanUrl.startsWith('https://') && !cleanUrl.startsWith('data:image/'))) {
      return null;
    }

    const cached = lruTouch(this.graffitiImageCache, cleanUrl);
    if (cached) {
      this.activeGraffitiKeys?.add(cleanUrl);
      return cached.status === 'ready' ? cached.img : null;
    }

    if (this.inFlightGraffitiUrls.size >= WORLD_GRAFFITI_MAX_CONCURRENT_LOADS) {
      return null;
    }

    const entry: CachedGraffitiEntry = {status: 'loading', url: cleanUrl, img: null};
    lruPutNoEvict(this.graffitiImageCache, cleanUrl, entry);
    this.activeGraffitiKeys?.add(cleanUrl);
    this.inFlightGraffitiUrls.add(cleanUrl);

    const img = new Image();
    // Do NOT set crossOrigin so S3 graffiti assets load cleanly on WKWebView/Canvas without CORS failures
    img.decoding = 'async';
    img.onload = () => {
      this.inFlightGraffitiUrls.delete(cleanUrl);
      entry.status = 'ready';
      entry.img = img;
      if (this.graffitiImageCache.get(cleanUrl) === entry) {
        this.onAssetLoaded();
      }
    };
    img.onerror = () => {
      this.inFlightGraffitiUrls.delete(cleanUrl);
      entry.status = 'error';
      entry.img = null;
    };
    img.src = cleanUrl;
    return null;
  }

  private getOrBuildRoomMap2Canvas(roomName: string, map2: RoomMap2Data): HTMLCanvasElement | null {
    const userColorSig = computeRoomMap2UserColorSignature(
      map2,
      this.users,
      this.currentUserId,
      this.unitsColorMode,
      this.showPlayerUnits,
    );
    const cached = lruTouch(this.roomMap2CanvasCache, roomName);
    if (
      isRoomMap2CacheEntryValid(
        cached,
        map2,
        this.currentUserId,
        this.showPlayerUnits,
        this.unitsColorMode,
        userColorSig,
      )
    ) {
      this.activeRoomMap2Keys?.add(roomName);
      return cached!.canvas;
    }
    const built = buildRoomMap2Canvas(
      map2,
      this.currentUserId,
      this.showPlayerUnits,
      this.unitsColorMode,
      this.users,
    );
    if (!built) {
      this.roomMap2CanvasCache.delete(roomName);
      return null;
    }
    lruPutNoEvict(this.roomMap2CanvasCache, roomName, {
      data: map2,
      currentUserId: this.currentUserId,
      showPlayerUnits: this.showPlayerUnits,
      unitsColorMode: this.unitsColorMode,
      userColorSignature: userColorSig,
      canvas: built,
    });
    this.activeRoomMap2Keys?.add(roomName);
    return built;
  }

  private getOrLoadBadgeImage(key: string): HTMLImageElement | null {
    return this.badgeRegistry.getOrLoad2dImage(
      key,
      this.onAssetLoaded,
      this.activeBadgeKeys ?? undefined,
    );
  }

  private resolveStatsMax(mode: string): number {
    const explicit = this.statsMaxByMode.get(mode);
    if (explicit !== undefined && explicit > 0) return explicit;
    if (this.fallbackStatsMax > 0) return this.fallbackStatsMax;

    let maxVal = 0;
    for (const room of this.rooms.values()) {
      const val = this.resolveRoomMetricValue(room, mode);
      if (val > maxVal) maxVal = val;
    }
    return maxVal > 0 ? maxVal : 1;
  }

  private resolveRoomMetricValue(room: SeamlessWorldRoomData | undefined, mode: string): number {
    if (!room) return 0;
    const fromMetrics = room.metrics?.[mode];
    if (typeof fromMetrics === 'number' && Number.isFinite(fromMetrics)) {
      return fromMetrics;
    }
    if (typeof room.statValue === 'number' && Number.isFinite(room.statValue)) {
      return room.statValue;
    }
    return 0;
  }

  public render(params: WorldMapRenderParams): SeamlessVisibleWindow {
    const {viewport, camera, focusedRoom, maxDpr} = params;
    this.roomFocused = !!focusedRoom;
    const effectiveDpr = resolveWorldMapDpr(params.dpr, maxDpr);
    const width = Math.max(1, Math.round(viewport.width));
    const height = Math.max(1, Math.round(viewport.height));

    const targetW = Math.round(width * effectiveDpr);
    const targetH = Math.round(height * effectiveDpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.canvas.style.width = `${width}px`;
      this.canvas.style.height = `${height}px`;
    }

    const visibleWindow = computeSeamlessVisibleWindow(viewport, camera, this.bounds, 1);
    const ctx = this.ctx;
    if (!ctx) return visibleWindow;

    this.lastRenderedCamera = {...camera};

    ctx.save();
    ctx.setTransform(effectiveDpr, 0, 0, effectiveDpr, 0, 0);

    // 1. Background fill & world boundary backdrop
    ctx.fillStyle = this.isDark ? '#0B0E14' : '#161A22';
    ctx.fillRect(0, 0, width, height);

    const cellPx = camera.cellPx;
    const worldX0 = camera.offsetX + this.bounds.minWx * cellPx;
    const worldY0 = camera.offsetY + this.bounds.minWy * cellPx;
    const worldW = (this.bounds.maxWx - this.bounds.minWx + 1) * cellPx;
    const worldH = (this.bounds.maxWy - this.bounds.minWy + 1) * cellPx;

    ctx.fillStyle = '#1B1F27';
    ctx.fillRect(
      Math.max(0, worldX0),
      Math.max(0, worldY0),
      Math.min(width, worldX0 + worldW) - Math.max(0, worldX0),
      Math.min(height, worldY0 + worldH) - Math.max(0, worldY0),
    );

    const nowMs = this.now();
    const vpCx = width / 2;
    const vpCy = height / 2;
    const visibleCells: Array<{
      cell: SeamlessVisibleWindow['cells'][number];
      rx: number;
      ry: number;
      distanceSq: number;
    }> = [];
    for (let i = 0; i < visibleWindow.cells.length; i++) {
      const cell = visibleWindow.cells[i];
      const rx = camera.offsetX + cell.wx * cellPx;
      const ry = camera.offsetY + cell.wy * cellPx;
      if (rx + cellPx < -2 || rx > width + 2 || ry + cellPx < -2 || ry > height + 2) {
        continue;
      }
      const dx = rx + cellPx / 2 - vpCx;
      const dy = ry + cellPx / 2 - vpCy;
      visibleCells.push({cell, rx, ry, distanceSq: dx * dx + dy * dy});
    }

    const visibleCount = visibleCells.length;
    const lodDecision = resolveWorldMapLod(cellPx, visibleCount, {
      pngTileMaxVisibleRooms: this.pngTileMaxVisibleRooms,
      terrainCanvasMaxVisibleRooms: this.terrainCanvasMaxVisibleRooms,
    });
    const isOverview = lodDecision.isOverview;
    visibleWindow.wantTerrainTiles = visibleCount > 0 && !isOverview;
    const showRoomMap2 =
      !isOverview &&
      cellPx >= ROOM_MAP2_MIN_CELL_PX &&
      visibleCount <= this.terrainCanvasMaxVisibleRooms;
    const heat = parseHeatMode(this.displayMode);
    const statConfig = heat ? heatMetrics[heat.metric] : null;
    const statsMax = statConfig ? this.resolveStatsMax(this.displayMode) : 0;

    const activeTileKeys = new Set<string>();
    const activeTerrainKeys = new Set<string>();
    const activeBakedSkinKeys = new Set<string>();
    const activeWallMaskKeys = new Set<string>();
    const activeFloorMaskKeys = new Set<string>();
    const activeRoomMap2Keys = new Set<string>();
    const activeBadgeKeys = new Set<string>();
    const activeGraffitiKeys = new Set<string>();
    const nextVisibleTileCandidates = new Map<string, PendingTileRequest>();
    const desiredTileCandidates: PendingTileRequest[] = [];

    this.activeTileKeys = activeTileKeys;
    this.activeTerrainKeys = activeTerrainKeys;
    this.activeBakedSkinKeys = activeBakedSkinKeys;
    this.activeWallMaskKeys = activeWallMaskKeys;
    this.activeFloorMaskKeys = activeFloorMaskKeys;
    this.activeRoomMap2Keys = activeRoomMap2Keys;
    this.activeBadgeKeys = activeBadgeKeys;
    this.activeGraffitiKeys = activeGraffitiKeys;

    try {
      // Layer 1: RoomsLayer (base terrain tiles / sector base fills)
      for (let i = 0; i < visibleCells.length; i++) {
        const {cell, rx, ry, distanceSq} = visibleCells[i];
        const stat = this.rooms.get(cell.roomName);
        this.drawRoomTerrain(
          ctx,
          cell.roomName,
          cell.sectorKind,
          stat,
          rx,
          ry,
          cellPx,
          effectiveDpr,
          lodDecision,
          distanceSq,
          nowMs,
          nextVisibleTileCandidates,
          desiredTileCandidates,
        );
      }

      // Layer 2: DecorationsLayer (HSL-softened room skins + wall-masked graffiti)
      if (this.showDecorations) {
        for (let i = 0; i < visibleCells.length; i++) {
          const {cell, rx, ry} = visibleCells[i];
          const stat = this.rooms.get(cell.roomName);
          this.drawRoomDecorations(
            ctx,
            cell.roomName,
            stat,
            rx,
            ry,
            cellPx,
            lodDecision,
          );
        }
      }

      // Layer 3: UnitsLayer (RoomMap2 structure + player unit pixels)
      if (showRoomMap2) {
        for (let i = 0; i < visibleCells.length; i++) {
          const {cell, rx, ry} = visibleCells[i];
          const map2 = this.roomMap2.get(cell.roomName);
          if (map2) {
            const map2Canvas = this.getOrBuildRoomMap2Canvas(cell.roomName, map2);
            if (map2Canvas) {
              ctx.imageSmoothingEnabled = false;
              ctx.drawImage(map2Canvas, rx, ry, cellPx, cellPx);
            }
          }
        }
      }

      // Layer 4: PowerLayer (highlightMode === 'power')
      if (showPowerMask(this.highlightMode)) {
        for (let i = 0; i < visibleCells.length; i++) {
          const {cell, rx, ry} = visibleCells[i];
          const stat = this.rooms.get(cell.roomName);
          const powerFill = resolvePowerHighlightFill(stat);
          if (powerFill) {
            ctx.fillStyle = powerFill;
            ctx.fillRect(rx, ry, cellPx, cellPx);
          }
        }
      }

      // Layer 5: ClaimableLayer (highlightMode === 'claimable')
      if (showClaimMask(this.highlightMode)) {
        for (let i = 0; i < visibleCells.length; i++) {
          const {cell, rx, ry} = visibleCells[i];
          const stat = this.rooms.get(cell.roomName);
          const claimableFill = resolveOfficialClaimableMaskFill(
            cell.sectorKind,
            stat,
            nowMs,
          );
          if (claimableFill) {
            ctx.fillStyle = claimableFill;
            ctx.fillRect(rx, ry, cellPx, cellPx);
          }
        }
      }

      // Layer 6: AvailableLayer (closed / out of borders / future openTime && !safeMode)
      for (let i = 0; i < visibleCells.length; i++) {
        const {cell, rx, ry} = visibleCells[i];
        const stat = this.rooms.get(cell.roomName);
        const unavailableFill = resolveAvailableMaskFill(stat, nowMs);
        if (unavailableFill) {
          ctx.fillStyle = unavailableFill;
          ctx.fillRect(rx, ry, cellPx, cellPx);
        }
      }

      // Layer 7: UsersLayer (owner0 player badges & overview tint)
      if (this.displayMode === 'owner0') {
        for (let i = 0; i < visibleCells.length; i++) {
          const {cell, rx, ry} = visibleCells[i];
          const stat = this.rooms.get(cell.roomName);
          this.drawUsersLayerCell(ctx, cell.sectorKind, stat, rx, ry, cellPx, isOverview);
        }
      }

      // Layer 8: StatsLayer (8 heat stat modes, scaled circular badges without full-cell fill)
      if (statConfig) {
        for (let i = 0; i < visibleCells.length; i++) {
          const {cell, rx, ry} = visibleCells[i];
          const stat = this.rooms.get(cell.roomName);
          this.drawStatsLayerCell(ctx, stat, rx, ry, cellPx, statConfig, statsMax);
        }
      }

      // Layer 9: MineralsLayer (minerals0 density-scaled centered badges without full-cell fill)
      if (this.displayMode === 'minerals0') {
        for (let i = 0; i < visibleCells.length; i++) {
          const {cell, rx, ry} = visibleCells[i];
          const stat = this.rooms.get(cell.roomName);
          this.drawMineralsLayerCell(ctx, stat, rx, ry, cellPx);
        }
      }

      // Layer 10: TerminalLayer (terminal0 hexagon nodes, 20-seg rings, and links)
      if (this.displayMode === 'terminal0') {
        this.drawTerminalNodesLayer(ctx, visibleWindow, camera);
      }

      // Layer 11: VisualLayer (Game.map.visual continuous cross-room vector overlay)
      if (this.showMapVisuals && this.parsedMapVisual.length > 0) {
        this.drawMapVisualLayer(ctx, camera, width, height);
      }

      // Layer 12 & 13: NoviceLayer & RespawnLayer (outer-edge inward gradient borders)
      if (this.showZones) {
        this.drawZoneLayer(ctx, visibleCells, cellPx, 'novice', nowMs);
        this.drawZoneLayer(ctx, visibleCells, cellPx, 'respawn', nowMs);
      }

      // Layer 14: SafeModeLayer (1/50 room-width inset yellow border, transparent interior)
      ctx.save();
      for (let i = 0; i < visibleCells.length; i++) {
        const {cell, rx, ry} = visibleCells[i];
        const stat = this.rooms.get(cell.roomName);
        const isClosedRoom = stat?.status === 'closed' || stat?.status === 'out of borders';
        const safeModeStroke = !isClosedRoom
          ? resolveSafeModeOverlayFill(stat, nowMs, this.shardClock)
          : null;
        if (safeModeStroke) {
          const rect = computeSafeModeBorderRect(rx, ry, cellPx);
          if (rect) {
            ctx.strokeStyle = safeModeStroke;
            ctx.lineWidth = rect.lineWidth;
            ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
          }
        }
      }
      ctx.restore();

      if (lodDecision.isOverview || !lodDecision.allowRemotePngTiles) {
        this.pendingTileQueue = [];
        this.visibleTileCandidates.clear();
        this.clearTileRetryTimer();
      } else {
        this.visibleTileCandidates = nextVisibleTileCandidates;
        this.syncTileLoadQueue(desiredTileCandidates, nowMs);
        this.scheduleNextTileRetryTimer(nowMs);
      }

      for (const inFlightKey of this.inFlightTileKeys) {
        activeTileKeys.add(inFlightKey);
      }
    } finally {
      this.activeTileKeys = null;
      this.activeTerrainKeys = null;
      this.activeBakedSkinKeys = null;
      this.activeWallMaskKeys = null;
      this.activeFloorMaskKeys = null;
      this.activeRoomMap2Keys = null;
      this.activeBadgeKeys = null;
      this.activeGraffitiKeys = null;
      pruneLruCache(
        this.tileImageCache,
        computeDynamicCacheLimit(this.tileCacheBaseMax, visibleCount),
        activeTileKeys,
      );
      pruneLruCache(
        this.terrainCanvasCache,
        computeDynamicCacheLimit(this.terrainCanvasCacheBaseMax, visibleCount),
        activeTerrainKeys,
      );
      pruneLruCache(
        this.skinBakedCanvasCache,
        computeDynamicCacheLimit(this.terrainCanvasCacheBaseMax, visibleCount),
        activeBakedSkinKeys,
      );
      pruneLruCache(
        this.wallMaskCanvasCache,
        computeDynamicCacheLimit(this.terrainCanvasCacheBaseMax, visibleCount),
        activeWallMaskKeys,
      );
      pruneLruCache(
        this.floorMaskCanvasCache,
        computeDynamicCacheLimit(this.terrainCanvasCacheBaseMax, visibleCount),
        activeFloorMaskKeys,
      );
      pruneLruCache(
        this.roomMap2CanvasCache,
        computeDynamicCacheLimit(this.roomMap2CanvasCacheBaseMax, visibleCount),
        activeRoomMap2Keys,
      );
      this.badgeRegistry.prune2dCache(
        computeDynamicCacheLimit(this.badgeCacheBaseMax, visibleCount),
        activeBadgeKeys,
      );
      pruneLruCache(
        this.graffitiImageCache,
        WORLD_GRAFFITI_CACHE_MAX,
        activeGraffitiKeys,
      );
    }

    // Top HUD overlays: world border and selection/focus frames
    // World outer border
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(worldX0, worldY0, worldW, worldH);

    // Selected room highlight & live focus frame on top
    if (this.selectedRoomName) {
      this.drawSpecialRoomFrame(ctx, this.selectedRoomName, camera, '#38BDF8', 2.4, false);
    }
    if (focusedRoom) {
      this.drawSpecialRoomFrame(
        ctx,
        focusedRoom,
        camera,
        'rgba(96, 165, 250, 0.72)',
        1.8,
        true,
      );
    }

    ctx.restore();
    return visibleWindow;
  }

  private drawRoomTerrain(
    ctx: CanvasRenderingContext2D,
    roomName: string,
    sectorKind: RoomSectorKind,
    stat: SeamlessWorldRoomData | undefined,
    rx: number,
    ry: number,
    cellPx: number,
    effectiveDpr: number,
    lod: WorldMapLodDecision,
    distanceSq: number,
    nowMs: number,
    nextVisibleCandidates: Map<string, PendingTileRequest>,
    desiredCandidates: PendingTileRequest[],
  ): void {
    if (stat?.status === 'closed' || stat?.status === 'out of borders') {
      ctx.fillStyle = '#0D1016';
      ctx.fillRect(rx, ry, cellPx, cellPx);
      return;
    }

    const skin = stat?.skin ?? null;
    const willDrawSkinnedCanvasInDecoLayer =
      this.showDecorations &&
      hasLandscapeSkin(skin) &&
      !lod.isOverview &&
      lod.allowTerrainCanvas &&
      this.terrains.has(roomName);

    // Base fallback color by sector kind so there is never an unstyled black hole
    if (sectorKind === 'highway') {
      ctx.fillStyle = '#22262E';
    } else if (sectorKind === 'center') {
      ctx.fillStyle = '#2C2436';
    } else if (sectorKind === 'sk') {
      ctx.fillStyle = '#2E2921';
    } else {
      ctx.fillStyle = TERRAIN_PLAIN_COLOR;
    }
    ctx.fillRect(rx, ry, cellPx, cellPx);

    if (lod.isOverview || willDrawSkinnedCanvasInDecoLayer) {
      return;
    }

    // Priority 1: Static PNG tile (queued & concurrency-limited by viewport center proximity)
    const tileImg = this.lookupOrCollectTileImage(
      roomName,
      lod.allowRemotePngTiles,
      distanceSq,
      nowMs,
      nextVisibleCandidates,
      desiredCandidates,
    );
    if (tileImg) {
      ctx.imageSmoothingEnabled = shouldSmoothWorldRoomTile(cellPx, effectiveDpr);
      ctx.drawImage(tileImg, rx, ry, cellPx, cellPx);
      return;
    }

    // Priority 2: Cached 50x50 offscreen terrain canvas from 2500-char terrainEncoded
    if (lod.allowTerrainCanvas) {
      const terrainCanvas = this.getOrBuildTerrainCanvas(roomName, null);
      if (terrainCanvas) {
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(terrainCanvas, rx, ry, cellPx, cellPx);
        ctx.restore();
      }
    }
  }

  private drawRoomDecorations(
    ctx: CanvasRenderingContext2D,
    roomName: string,
    stat: SeamlessWorldRoomData | undefined,
    rx: number,
    ry: number,
    cellPx: number,
    lod: WorldMapLodDecision,
  ): void {
    if (stat?.status === 'closed' || stat?.status === 'out of borders') {
      return;
    }
    const skin = stat?.skin ?? null;
    if (!skin) return;

    if (hasLandscapeSkin(skin)) {
      const palette = resolveRoomSkinPalette(skin);
      if (lod.isOverview) {
        ctx.fillStyle = palette.overviewTint;
        ctx.fillRect(rx, ry, cellPx, cellPx);
      } else {
        const floorImg = skin.floor?.floorForegroundUrl
          ? this.getOrLoadGraffitiImage(skin.floor.floorForegroundUrl)
          : null;
        const wallImg = skin.wall?.foregroundUrl
          ? this.getOrLoadGraffitiImage(skin.wall.foregroundUrl)
          : null;
        const skinnedCanvas = lod.allowTerrainCanvas
          ? this.getOrBuildTerrainCanvas(roomName, skin)
          : null;
        if (skinnedCanvas) {
          const composited =
            floorImg || wallImg
              ? this.getOrBuildBakedSkinCanvas(roomName, skin, skinnedCanvas, floorImg, wallImg)
              : skinnedCanvas;
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(composited, rx, ry, cellPx, cellPx);
          ctx.restore();
        } else {
          ctx.fillStyle = palette.overviewTint;
          ctx.fillRect(rx, ry, cellPx, cellPx);
        }
      }
    }

    if (!lod.isOverview && skin.graffiti && skin.graffiti.length > 0) {
      this.drawRoomGraffiti(ctx, roomName, skin.graffiti, rx, ry, cellPx);
    }
  }

  private prepareTintedGraffitiSource(
    img: HTMLImageElement,
    g: MapRoomWallGraffiti,
  ): HTMLCanvasElement | HTMLImageElement {
    const style = resolveGraffitiTintStyle(g);
    if (!style.multiplyHex) {
      return img;
    }
    const w = Math.max(1, Math.min(256, Math.round(Number(img.naturalWidth || img.width) || 64)));
    const h = Math.max(1, Math.min(256, Math.round(Number(img.naturalHeight || img.height) || 64)));
    const tintCanvas = this.ensureScratchCanvas('graffitiTintCanvas', w, h);
    const tintCtx = tintCanvas?.getContext('2d');
    if (!tintCanvas || !tintCtx) {
      return img;
    }
    tintCtx.save();
    tintCtx.globalCompositeOperation = 'source-over';
    tintCtx.globalAlpha = 1;
    tintCtx.clearRect(0, 0, w, h);
    tintCtx.drawImage(img, 0, 0, w, h);
    tintCtx.globalCompositeOperation = 'multiply';
    tintCtx.fillStyle = style.multiplyHex;
    tintCtx.fillRect(0, 0, w, h);
    tintCtx.globalCompositeOperation = 'destination-in';
    tintCtx.drawImage(img, 0, 0, w, h);
    tintCtx.restore();
    return tintCanvas;
  }

  private drawSingleGraffiti(
    targetCtx: CanvasRenderingContext2D,
    g: MapRoomWallGraffiti,
    img: HTMLImageElement,
    originX: number,
    originY: number,
    tilePx: number,
  ): void {
    const gx = originX + g.x * tilePx;
    const gy = originY + g.y * tilePx;
    const gw = g.width * tilePx;
    const gh = g.height * tilePx;
    if (gw <= 0 || gh <= 0) return;

    const tintStyle = resolveGraffitiTintStyle(g);
    const source = this.prepareTintedGraffitiSource(img, g);

    targetCtx.save();
    targetCtx.globalCompositeOperation = 'source-over';
    targetCtx.globalAlpha = tintStyle.effectiveAlpha;
    targetCtx.translate(gx + gw / 2, gy + gh / 2);
    if (g.rotation) {
      targetCtx.rotate(g.rotation);
    }
    if (g.flip) {
      targetCtx.scale(-1, 1);
    }
    targetCtx.imageSmoothingEnabled = true;

    if (g.tiling) {
      targetCtx.beginPath();
      targetCtx.rect(-gw / 2, -gh / 2, gw, gh);
      targetCtx.clip();

      const natW = Math.max(1, Number(img.naturalWidth || img.width) || 64);
      const natH = Math.max(1, Number(img.naturalHeight || img.height) || 64);
      const scaleFactor = Math.max(0.05, (g.tileScale ?? 100) / 100);
      const stepX = Math.max(2, (natW / 100) * tilePx * scaleFactor, gw / 40);
      const stepY = Math.max(2, (natH / 100) * tilePx * scaleFactor, gh / 40);

      for (let ty = -gh / 2; ty < gh / 2; ty += stepY) {
        for (let tx = -gw / 2; tx < gw / 2; tx += stepX) {
          targetCtx.drawImage(source, tx, ty, stepX, stepY);
        }
      }
    } else {
      targetCtx.drawImage(source, -gw / 2, -gh / 2, gw, gh);
    }

    targetCtx.restore();
  }

  private drawRoomGraffiti(
    ctx: CanvasRenderingContext2D,
    roomName: string,
    graffitiList: readonly MapRoomWallGraffiti[] | undefined,
    rx: number,
    ry: number,
    cellPx: number,
  ): void {
    if (!graffitiList || graffitiList.length === 0 || cellPx < WORLD_GRAFFITI_MIN_CELL_PX) {
      return;
    }

    const readyEntries: Array<{item: MapRoomWallGraffiti; img: HTMLImageElement}> = [];
    for (let i = 0; i < graffitiList.length; i++) {
      const g = graffitiList[i];
      const img = this.getOrLoadGraffitiImage(g.url);
      if (img) {
        readyEntries.push({item: g, img});
      }
    }
    if (readyEntries.length === 0) return;

    const wallMask = this.getOrBuildWallMaskCanvas(roomName);
    const scratchSize = Math.max(50, Math.min(256, Math.round(cellPx)));
    const scratchCanvas = wallMask
      ? this.ensureScratchCanvas('graffitiScratchCanvas', scratchSize, scratchSize)
      : null;
    const scratchCtx = scratchCanvas?.getContext('2d');

    if (scratchCanvas && scratchCtx && wallMask) {
      const tilePx = scratchSize / 50;
      scratchCtx.save();
      scratchCtx.clearRect(0, 0, scratchSize, scratchSize);
      for (let i = 0; i < readyEntries.length; i++) {
        this.drawSingleGraffiti(scratchCtx, readyEntries[i].item, readyEntries[i].img, 0, 0, tilePx);
      }
      scratchCtx.globalCompositeOperation = 'destination-in';
      scratchCtx.globalAlpha = 1;
      scratchCtx.imageSmoothingEnabled = false;
      scratchCtx.drawImage(wallMask, 0, 0, scratchSize, scratchSize);
      scratchCtx.restore();

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(scratchCanvas, rx, ry, cellPx, cellPx);
      ctx.restore();
      return;
    }

    // Fallback when terrain encoding is absent (unmasked cell clip)
    const tilePx = cellPx / 50;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rx, ry, cellPx, cellPx);
    ctx.clip();

    for (let i = 0; i < readyEntries.length; i++) {
      this.drawSingleGraffiti(ctx, readyEntries[i].item, readyEntries[i].img, rx, ry, tilePx);
    }

    ctx.restore();
  }

  private applyMapVisualStroke(
    ctx: CanvasRenderingContext2D,
    color: string,
    widthTiles: number,
    lineStyle: MapVisualLineStyle,
    tilePx: number,
  ): void {
    const spec = resolveMapVisualStrokeSpec(widthTiles, lineStyle, tilePx);
    ctx.strokeStyle = color;
    ctx.lineWidth = spec.lineWidth;
    ctx.lineCap = spec.lineCap;
    ctx.lineJoin = spec.lineJoin;
    ctx.setLineDash(spec.lineDash);
  }

  private drawMapVisualLayer(
    ctx: CanvasRenderingContext2D,
    camera: SeamlessCamera,
    viewportWidth: number,
    viewportHeight: number,
  ): void {
    const cellPx = camera.cellPx;
    if (!Number.isFinite(cellPx) || cellPx <= 0) return;

    const tilePx = cellPx / 50;
    const padRooms = 0.5;
    const vpMinX = -camera.offsetX / cellPx - padRooms;
    const vpMaxX = (viewportWidth - camera.offsetX) / cellPx + padRooms;
    const vpMinY = -camera.offsetY / cellPx - padRooms;
    const vpMaxY = (viewportHeight - camera.offsetY) / cellPx + padRooms;

    ctx.save();
    for (let i = 0; i < this.parsedMapVisual.length; i++) {
      const item = this.parsedMapVisual[i];
      const b = item.bounds;
      if (b.maxX < vpMinX || b.minX > vpMaxX || b.maxY < vpMinY || b.minY > vpMaxY) {
        continue;
      }

      ctx.save();
      ctx.globalAlpha = item.style.opacity;

      if (item.type === 'l') {
        this.applyMapVisualStroke(ctx, item.style.color, item.style.width, item.style.lineStyle, tilePx);
        ctx.beginPath();
        ctx.moveTo(camera.offsetX + item.p1.x * cellPx, camera.offsetY + item.p1.y * cellPx);
        ctx.lineTo(camera.offsetX + item.p2.x * cellPx, camera.offsetY + item.p2.y * cellPx);
        ctx.stroke();
      } else if (item.type === 'c') {
        const cx = camera.offsetX + item.center.x * cellPx;
        const cy = camera.offsetY + item.center.y * cellPx;
        const r = Math.max(1.5, item.radius * tilePx);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        if (item.style.fill) {
          ctx.fillStyle = item.style.fill;
          ctx.fill();
        }
        if (item.style.stroke && item.style.strokeWidth > 0) {
          this.applyMapVisualStroke(
            ctx,
            item.style.stroke,
            item.style.strokeWidth,
            item.style.lineStyle,
            tilePx,
          );
          ctx.stroke();
        }
      } else if (item.type === 'r') {
        const rx = camera.offsetX + item.x * cellPx;
        const ry = camera.offsetY + item.y * cellPx;
        const rw = item.width * cellPx;
        const rh = item.height * cellPx;
        if (rw > 0 && rh > 0) {
          if (item.style.fill) {
            ctx.fillStyle = item.style.fill;
            ctx.fillRect(rx, ry, rw, rh);
          }
          if (item.style.stroke && item.style.strokeWidth > 0) {
            this.applyMapVisualStroke(
              ctx,
              item.style.stroke,
              item.style.strokeWidth,
              item.style.lineStyle,
              tilePx,
            );
            ctx.strokeRect(rx, ry, rw, rh);
          }
        }
      } else if (item.type === 'p') {
        if (item.points.length >= 2) {
          ctx.beginPath();
          ctx.moveTo(
            camera.offsetX + item.points[0].x * cellPx,
            camera.offsetY + item.points[0].y * cellPx,
          );
          for (let j = 1; j < item.points.length; j++) {
            ctx.lineTo(
              camera.offsetX + item.points[j].x * cellPx,
              camera.offsetY + item.points[j].y * cellPx,
            );
          }
          if (item.style.fill) {
            ctx.fillStyle = item.style.fill;
            ctx.fill();
          }
          if (item.style.stroke && item.style.strokeWidth > 0) {
            this.applyMapVisualStroke(
              ctx,
              item.style.stroke,
              item.style.strokeWidth,
              item.style.lineStyle,
              tilePx,
            );
            ctx.stroke();
          }
        }
      } else if (item.type === 't') {
        const rawFontPx = item.style.fontSize * tilePx;
        if (shouldRenderMapVisualText(item.style.fontSize, tilePx)) {
          const fontPx = Math.min(120, rawFontPx);
          const fontParts: string[] = [];
          if (item.style.fontStyle && item.style.fontStyle !== 'normal') {
            fontParts.push(item.style.fontStyle);
          }
          if (item.style.fontVariant && item.style.fontVariant !== 'normal') {
            fontParts.push(item.style.fontVariant);
          }
          fontParts.push(`${fontPx.toFixed(1)}px`);
          fontParts.push(item.style.fontFamily || FONT_SANS);

          const tx = camera.offsetX + item.pos.x * cellPx;
          const ty = camera.offsetY + item.pos.y * cellPx;
          ctx.font = fontParts.join(' ');
          ctx.textAlign = item.style.align;
          ctx.textBaseline = 'middle';

          if (item.style.backgroundColor) {
            const metrics = ctx.measureText ? ctx.measureText(item.text) : null;
            const tw = metrics && Number.isFinite(metrics.width) ? metrics.width : item.text.length * fontPx * 0.6;
            const pad = Math.max(1.5, item.style.backgroundPadding * tilePx);
            const ascent =
              metrics && Number.isFinite(metrics.actualBoundingBoxAscent)
                ? metrics.actualBoundingBoxAscent
                : fontPx * 0.55;
            const descent =
              metrics && Number.isFinite(metrics.actualBoundingBoxDescent)
                ? metrics.actualBoundingBoxDescent
                : fontPx * 0.35;
            const bx =
              item.style.align === 'center'
                ? tx - tw / 2 - pad
                : item.style.align === 'right'
                  ? tx - tw - pad
                  : tx - pad;
            const by = ty - ascent - pad;
            ctx.fillStyle = item.style.backgroundColor;
            ctx.fillRect(bx, by, tw + pad * 2, ascent + descent + pad * 2);
          }

          if (item.style.stroke && item.style.strokeWidth > 0) {
            ctx.strokeStyle = item.style.stroke;
            ctx.lineJoin = 'round';
            ctx.lineWidth = Math.max(0.75, item.style.strokeWidth * tilePx);
            ctx.strokeText(item.text, tx, ty);
          }
          ctx.fillStyle = item.style.color;
          ctx.fillText(item.text, tx, ty);
        }
      }

      ctx.restore();
    }
    ctx.restore();
  }

  private drawUsersLayerCell(
    ctx: CanvasRenderingContext2D,
    sectorKind: RoomSectorKind,
    stat: SeamlessWorldRoomData | undefined,
    rx: number,
    ry: number,
    cellPx: number,
    isOverview: boolean,
  ): void {
    if (stat?.status === 'closed' || stat?.status === 'out of borders') {
      return;
    }
    const isMe = Boolean(
      stat?.ownerUserId && this.currentUserId && stat.ownerUserId === this.currentUserId,
    );
    const isClaimed = Boolean(stat?.isClaimed || (stat?.ownerUserId && (stat.ownerLevel ?? 0) > 0));
    const isReserved = Boolean(stat?.isReserved || (stat?.ownerUserId && !isClaimed));
    const ownerUser = stat?.ownerUserId ? this.users.get(stat.ownerUserId) : undefined;
    const ownerUsername = ownerUser?.username ?? stat?.ownerUserId ?? null;

    const overviewTint = resolveOwnerModeCellTint(sectorKind, stat, isOverview, isMe, {
      unitsColorMode: this.unitsColorMode,
      currentUserId: this.currentUserId,
      user: ownerUser,
    });
    if (overviewTint) {
      ctx.fillStyle = overviewTint;
      ctx.fillRect(rx, ry, cellPx, cellPx);
    }

    if (ownerUsername && (isClaimed || isReserved)) {
      const cx = rx + cellPx / 2;
      const cy = ry + cellPx / 2;
      const radius = computeOfficialBadgeRadius(cellPx, stat?.ownerLevel ?? 0, isReserved);
      this.drawPlayerBadge(
        ctx,
        cx,
        cy,
        radius,
        ownerUsername,
        stat?.ownerUserId ?? ownerUsername,
        resolveOwnerBadgeAlpha(isReserved),
        null,
      );
    }
  }

  private drawStatsLayerCell(
    ctx: CanvasRenderingContext2D,
    stat: SeamlessWorldRoomData | undefined,
    rx: number,
    ry: number,
    cellPx: number,
    statConfig: string,
    statsMax: number,
  ): void {
    if (stat?.status === 'closed' || stat?.status === 'out of borders') {
      return;
    }
    const val = this.resolveRoomMetricValue(stat, this.displayMode);
    if (val <= 0) {
      return;
    }

    const denom = Math.max(1, statsMax);
    const ratio = Math.max(0.01, Math.min(1, val / denom));

    const cx = rx + cellPx / 2;
    const cy = ry + cellPx / 2;
    const radius = computeStatsBadgeRadius(cellPx, ratio);

    const ownerUser = stat?.ownerUserId ? this.users.get(stat.ownerUserId) : undefined;
    const ownerUsername = ownerUser?.username ?? stat?.ownerUserId ?? null;

    const borderWidth = Math.min(radius * 0.5, 0.02 * cellPx);
    const innerRadius = Math.max(0.5, radius - borderWidth);
    const borderStrokeRadius = Math.max(0.5, radius - borderWidth * 0.5);

    // Circular badge with #000000 outer border and #444444 disc (no shadow, no bottom label)
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#444444';
    ctx.fill();

    if (ownerUsername) {
      const badgeImg =
        this.getOrLoadBadgeImage(ownerUsername) ??
        this.getOrLoadBadgeImage(stat?.ownerUserId ?? ownerUsername);
      if (badgeImg) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, innerRadius, 0, Math.PI * 2);
        ctx.clip();
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(
          badgeImg,
          cx - innerRadius,
          cy - innerRadius,
          innerRadius * 2,
          innerRadius * 2,
        );
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(0.5, innerRadius * 0.72), 0, Math.PI * 2);
        ctx.fillStyle = resolveUnitPixelColor(stat?.ownerUserId ?? ownerUsername, {
          mode: this.unitsColorMode,
          currentUserId: this.currentUserId,
          user: ownerUser,
        });
        ctx.fill();
        if (innerRadius >= 6) {
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `700 ${Math.max(8, Math.round(innerRadius * 0.95))}px ${FONT_SANS}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ownerUsername.slice(0, 1).toUpperCase(), cx, cy + 0.5);
        }
      }
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(0.5, innerRadius * 0.68), 0, Math.PI * 2);
      ctx.fillStyle = statConfig;
      ctx.fill();
    }

    if (borderWidth > 0) {
      ctx.lineWidth = borderWidth;
      ctx.strokeStyle = '#000000';
      ctx.beginPath();
      ctx.arc(cx, cy, borderStrokeRadius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawMineralsLayerCell(
    ctx: CanvasRenderingContext2D,
    stat: SeamlessWorldRoomData | undefined,
    rx: number,
    ry: number,
    cellPx: number,
  ): void {
    if (stat?.status === 'closed' || stat?.status === 'out of borders') {
      return;
    }
    const mineralType = stat?.mineral?.type;
    if (!mineralType) return;

    const {primary, dark} = getWorldMapMineralColors(mineralType);
    const [mr, mg, mb] = parseHexRgb(primary, [117, 213, 245]);
    const [dr, dg, db] = parseHexRgb(dark, [38, 96, 126]);
    const densityScale = resolveMineralIconScale(stat?.mineral?.density);
    const radius = Math.min(cellPx * 0.36, Math.max(4, cellPx * 0.29 * densityScale));
    const cx = rx + cellPx / 2;
    const cy = ry + cellPx / 2;
    const layers = MINERAL_CRYSTAL_LAYERS[mineralType] ?? MINERAL_CRYSTAL_LAYERS.U;
    const br = Math.min(255, mr + 55);
    const bg = Math.min(255, mg + 55);
    const bb = Math.min(255, mb + 55);

    ctx.save();
    ctx.lineJoin = 'round';

    // Two overlapping translucent facet polyhedra with dark contour and highlight strokes
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      traceNormalizedPolygon(ctx, cx, cy, radius, layer.pts);
      ctx.fillStyle = `rgba(${mr}, ${mg}, ${mb}, ${layer.alpha})`;
      ctx.fill();
      ctx.lineWidth = Math.max(0.8, radius * (i === 0 ? 0.048 : 0.032));
      ctx.strokeStyle =
        i === 0
          ? `rgba(${dr}, ${dg}, ${db}, ${layer.stroke})`
          : `rgba(${br}, ${bg}, ${bb}, ${layer.stroke})`;
      ctx.stroke();
    }

    // Subtle internal crystal facet crease
    if (layers[0]?.pts.length >= 3) {
      const p0 = layers[0].pts[0];
      const p2 = layers[0].pts[Math.floor(layers[0].pts.length / 2)];
      ctx.beginPath();
      ctx.moveTo(cx + p0[0] * radius * 0.82, cy + p0[1] * radius * 0.82);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + p2[0] * radius * 0.82, cy + p2[1] * radius * 0.82);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = Math.max(0.6, radius * 0.028);
      ctx.stroke();
    }

    if (cellPx >= 16) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
      ctx.shadowBlur = Math.max(2, radius * 0.18);
      ctx.shadowOffsetY = 1;
      ctx.font = `700 ${Math.max(9, Math.round(radius * 0.88))}px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.fillText(mineralType, cx, cy + 0.5);
    }

    ctx.restore();
  }

  private drawZoneLayer(
    ctx: CanvasRenderingContext2D,
    visibleCells: ReadonlyArray<{
      cell: SeamlessVisibleWindow['cells'][number];
      rx: number;
      ry: number;
    }>,
    cellPx: number,
    zoneKind: Exclude<RoomZoneKind, null>,
    nowMs: number,
  ): void {
    const [r, g, b] = WORLD_ZONE_BORDER_RGB[zoneKind];
    const edgeDepth = Math.min(cellPx * 0.46, Math.max(2, cellPx * 0.26));
    const lookupZone = (name: string): RoomZoneKind => {
      const neighbor = this.rooms.get(name);
      if (!neighbor || neighbor.status === 'closed' || neighbor.status === 'out of borders') {
        return null;
      }
      return resolveRoomZoneKind(neighbor, nowMs);
    };

    const zoneCells: Array<{
      wx: number;
      wy: number;
      rx: number;
      ry: number;
      edges: ZoneBorderEdges;
    }> = [];
    for (let i = 0; i < visibleCells.length; i++) {
      const {cell, rx, ry} = visibleCells[i];
      const stat = this.rooms.get(cell.roomName);
      if (
        !stat ||
        stat.status === 'closed' ||
        stat.status === 'out of borders' ||
        resolveRoomZoneKind(stat, nowMs) !== zoneKind
      ) {
        continue;
      }
      zoneCells.push({
        wx: cell.wx,
        wy: cell.wy,
        rx,
        ry,
        edges: resolveZoneBorderEdges(cell.wx, cell.wy, zoneKind, lookupZone),
      });
    }
    if (zoneCells.length === 0) return;

    const fillMiterStrip = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      pts: ReadonlyArray<readonly [number, number]>,
    ) => {
      if (typeof ctx.createLinearGradient === 'function') {
        const grad = ctx.createLinearGradient(x0, y0, x1, y1);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.54)`);
        grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.15)`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.24)`;
      }
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i][0], pts[i][1]);
      }
      ctx.closePath();
      ctx.fill();
    };

    const fillConcaveCornerGlow = (vx: number, vy: number, qx: number, qy: number) => {
      if (typeof ctx.createRadialGradient === 'function') {
        const grad = ctx.createRadialGradient(vx, vy, 0, vx, vy, edgeDepth);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.54)`);
        grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, 0.15)`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.20)`;
      }
      ctx.fillRect(qx, qy, edgeDepth, edgeDepth);
    };

    ctx.save();

    // Mitered inward-fading boundary gradient strips (transparent interior, zero solid 1px outline)
    for (let i = 0; i < zoneCells.length; i++) {
      const {wx, wy, rx, ry, edges} = zoneCells[i];

      if (edges.top) {
        fillMiterStrip(rx, ry, rx, ry + edgeDepth, [
          [rx, ry],
          [rx + cellPx, ry],
          [edges.right ? rx + cellPx - edgeDepth : rx + cellPx, ry + edgeDepth],
          [edges.left ? rx + edgeDepth : rx, ry + edgeDepth],
        ]);
      }
      if (edges.bottom) {
        fillMiterStrip(rx, ry + cellPx, rx, ry + cellPx - edgeDepth, [
          [rx, ry + cellPx],
          [rx + cellPx, ry + cellPx],
          [edges.right ? rx + cellPx - edgeDepth : rx + cellPx, ry + cellPx - edgeDepth],
          [edges.left ? rx + edgeDepth : rx, ry + cellPx - edgeDepth],
        ]);
      }
      if (edges.left) {
        fillMiterStrip(rx, ry, rx + edgeDepth, ry, [
          [rx, ry],
          [rx, ry + cellPx],
          [rx + edgeDepth, edges.bottom ? ry + cellPx - edgeDepth : ry + cellPx],
          [rx + edgeDepth, edges.top ? ry + edgeDepth : ry],
        ]);
      }
      if (edges.right) {
        fillMiterStrip(rx + cellPx, ry, rx + cellPx - edgeDepth, ry, [
          [rx + cellPx, ry],
          [rx + cellPx, ry + cellPx],
          [rx + cellPx - edgeDepth, edges.bottom ? ry + cellPx - edgeDepth : ry + cellPx],
          [rx + cellPx - edgeDepth, edges.top ? ry + edgeDepth : ry],
        ]);
      }

      // Concave inner corner radial transitions when diagonal neighbor is outside the zone
      if (!edges.top && !edges.left && lookupZone(formatRoomName(wx - 1, wy - 1)) !== zoneKind) {
        fillConcaveCornerGlow(rx, ry, rx, ry);
      }
      if (!edges.top && !edges.right && lookupZone(formatRoomName(wx + 1, wy - 1)) !== zoneKind) {
        fillConcaveCornerGlow(rx + cellPx, ry, rx + cellPx - edgeDepth, ry);
      }
      if (!edges.bottom && !edges.right && lookupZone(formatRoomName(wx + 1, wy + 1)) !== zoneKind) {
        fillConcaveCornerGlow(rx + cellPx, ry + cellPx, rx + cellPx - edgeDepth, ry + cellPx - edgeDepth);
      }
      if (!edges.bottom && !edges.left && lookupZone(formatRoomName(wx - 1, wy + 1)) !== zoneKind) {
        fillConcaveCornerGlow(rx, ry + cellPx, rx, ry + cellPx - edgeDepth);
      }
    }

    ctx.restore();
  }

  private drawPlayerBadge(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    username: string,
    userId: string,
    alpha: number,
    haloColor: string | null,
  ): void {
    if (!Number.isFinite(radius) || radius <= 1) return;

    const badgeImg =
      this.getOrLoadBadgeImage(username) ?? this.getOrLoadBadgeImage(userId);

    ctx.save();
    ctx.globalAlpha = alpha;

    if (badgeImg) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(badgeImg, cx - radius, cy - radius, radius * 2, radius * 2);
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = resolveUnitPixelColor(userId, {
        mode: this.unitsColorMode,
        currentUserId: this.currentUserId,
        user: this.users.get(userId),
      });
      ctx.fill();
      if (radius >= 6) {
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `700 ${Math.max(8, Math.round(radius * 1.05))}px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(username.slice(0, 1).toUpperCase(), cx, cy + 0.5);
      }
    }

    // Standard inset pure-black stroke (5% of badge diameter) aligned flush inside the perimeter
    const borderWidth = radius * 0.1;
    const borderRadius = radius - borderWidth * 0.5;
    if (borderWidth > 0 && borderRadius > 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, borderRadius, 0, Math.PI * 2);
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = borderWidth;
      ctx.stroke();
    }

    if (haloColor) {
      const haloWidth = Math.max(1, Math.min(2.2, radius * 0.1));
      ctx.beginPath();
      ctx.arc(cx, cy, radius + haloWidth * 0.5, 0, Math.PI * 2);
      ctx.strokeStyle = haloColor;
      ctx.lineWidth = haloWidth;
      ctx.stroke();
    }

    ctx.restore();
  }

  private traceRegularPolygon(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    sides: number,
    rotationRad: number,
  ): void {
    ctx.beginPath();
    const step = (Math.PI * 2) / sides;
    for (let i = 0; i < sides; i++) {
      const angle = step * i + rotationRad;
      const px = cx + Math.cos(angle) * radius;
      const py = cy + Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  private getOrLoadInlineResourceImage(key: string): HTMLImageElement | null {
    const fallbackResources = (
      globalThis as {__SCREEPS_INLINE_RESOURCES__?: Record<string, string>}
    ).__SCREEPS_INLINE_RESOURCES__;
    const uri = this.resourceMap?.[key] ?? fallbackResources?.[key];
    if (typeof uri !== 'string' || !uri || typeof Image === 'undefined') {
      return null;
    }

    const cached = this.inlineResourceImageCache.get(key);
    if (cached && cached.uri === uri) {
      return cached.status === 'ready' ? cached.img : null;
    }

    const entry: CachedInlineResourceEntry = {status: 'loading', uri, img: null};
    this.inlineResourceImageCache.set(key, entry);

    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      entry.status = 'ready';
      entry.img = img;
      if (this.inlineResourceImageCache.get(key) === entry) {
        this.onAssetLoaded();
      }
    };
    img.onerror = () => {
      entry.status = 'error';
      entry.img = null;
    };
    img.src = uri;
    return entry.status === 'ready' ? entry.img : null;
  }

  private getTerminalNetwork(): TerminalNetworkAnalysis {
    if (this.terminalNetworkDirty || !this.cachedTerminalNetwork) {
      this.cachedTerminalNetwork = analyzeTerminalNetwork(this.rooms.values());
      this.terminalNetworkDirty = false;
    }
    return this.cachedTerminalNetwork;
  }

  private drawTerminalNodesLayer(
    ctx: CanvasRenderingContext2D,
    visibleWindow: SeamlessVisibleWindow,
    camera: SeamlessCamera,
  ): void {
    const cellPx = visibleWindow.cellPx;
    if (cellPx <= 0 || visibleWindow.cells.length === 0) return;

    const network = this.getTerminalNetwork();
    const orthogonalDirs: ReadonlyArray<readonly [number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    const iconSize = cellPx * TERMINAL_NODE_SIZE_RATIO;
    const iconRadius = iconSize * 0.5;
    const arcRadius = cellPx * TERMINAL_RING_RADIUS_RATIO;
    const linkGap = iconRadius * 1.02;
    const halfCell = cellPx * 0.5;

    ctx.save();

    // Pass 1: orthogonal active-to-active relay links grouped by component color
    if (linkGap < halfCell) {
      const linkSegmentsByColor = new Map<string, number[]>();
      for (const cell of visibleWindow.cells) {
        const stat = this.rooms.get(cell.roomName);
        if (
          !stat ||
          stat.status === 'closed' ||
          stat.status === 'out of borders' ||
          !stat.terminalNode?.active
        ) {
          continue;
        }
        const info = network.nodesByRoom.get(cell.roomName);
        const linkColor = info?.linkColor ?? TERMINAL_LINK_COLOR;
        const cx = camera.offsetX + (cell.wx + 0.5) * cellPx;
        const cy = camera.offsetY + (cell.wy + 0.5) * cellPx;
        for (const [dx, dy] of orthogonalDirs) {
          const neighborName = formatRoomName(cell.wx + dx, cell.wy + dy);
          const neighbor = this.rooms.get(neighborName);
          if (
            !neighbor ||
            neighbor.status === 'closed' ||
            neighbor.status === 'out of borders' ||
            !neighbor.terminalNode?.active
          ) {
            continue;
          }
          const neighborInfo = network.nodesByRoom.get(neighborName);
          if (info && neighborInfo && neighborInfo.componentId !== info.componentId) {
            continue;
          }
          let segments = linkSegmentsByColor.get(linkColor);
          if (!segments) {
            segments = [];
            linkSegmentsByColor.set(linkColor, segments);
          }
          segments.push(
            cx + dx * linkGap,
            cy + dy * linkGap,
            cx + dx * halfCell,
            cy + dy * halfCell,
          );
        }
      }
      ctx.lineWidth = cellPx * TERMINAL_LINK_WIDTH_RATIO;
      ctx.lineCap = 'round';
      for (const [strokeColor, segments] of linkSegmentsByColor.entries()) {
        ctx.strokeStyle = strokeColor;
        ctx.beginPath();
        for (let i = 0; i < segments.length; i += 4) {
          ctx.moveTo(segments[i], segments[i + 1]);
          ctx.lineTo(segments[i + 2], segments[i + 3]);
        }
        ctx.stroke();
      }
    }

    // Pass 2: damaged-only outer progress arcs + terminal SVG icons
    const activeImg = this.getOrLoadInlineResourceImage('terminalNode-active');
    const inactiveImg = this.getOrLoadInlineResourceImage('terminalNode');
    const ringLineWidth = cellPx * TERMINAL_RING_WIDTH_RATIO;

    for (const cell of visibleWindow.cells) {
      const stat = this.rooms.get(cell.roomName);
      const node = stat?.terminalNode;
      if (
        !stat ||
        !node ||
        stat.status === 'closed' ||
        stat.status === 'out of borders'
      ) {
        continue;
      }

      const cx = camera.offsetX + (cell.wx + 0.5) * cellPx;
      const cy = camera.offsetY + (cell.wy + 0.5) * cellPx;

      const ringSpec = resolveTerminalRingSpec(node.hits, node.hitsMax, Boolean(node.active));
      if (ringSpec) {
        ctx.strokeStyle = ringSpec.trackColor;
        ctx.lineWidth = ringLineWidth;
        ctx.beginPath();
        ctx.arc(cx, cy, arcRadius, 0, Math.PI * 2);
        ctx.stroke();

        if (ringSpec.drawForegroundArc) {
          ctx.strokeStyle = ringSpec.arcColor;
          ctx.lineWidth = ringLineWidth;
          ctx.lineCap = 'butt';
          ctx.beginPath();
          ctx.arc(cx, cy, arcRadius, ringSpec.startAngle, ringSpec.endAngle);
          ctx.stroke();
        }
      }

      const svgImg = node.active ? activeImg : inactiveImg;
      if (svgImg) {
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(svgImg, cx - iconRadius, cy - iconRadius, iconSize, iconSize);
        ctx.restore();
      } else {
        // Lightweight vector fallback when inline SVG resources are unavailable or still decoding
        const bodyRadius = Math.max(2, iconRadius);
        this.traceRegularPolygon(ctx, cx, cy, bodyRadius, 8, Math.PI / 8);
        ctx.fillStyle = node.active ? '#171E28' : '#181A1F';
        ctx.fill();
        ctx.lineWidth = Math.max(1, iconSize * 0.06);
        ctx.strokeStyle = node.active ? 'rgba(79, 216, 255, 0.45)' : 'rgba(255, 255, 255, 0.18)';
        ctx.stroke();

        const coreRadius = Math.max(1.2, bodyRadius * 0.34);
        this.traceRegularPolygon(ctx, cx, cy, coreRadius, 8, Math.PI / 8);
        ctx.fillStyle = node.active ? '#FFFFFF' : 'rgba(255, 255, 255, 0.28)';
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawSpecialRoomFrame(
    ctx: CanvasRenderingContext2D,
    roomName: string,
    camera: SeamlessCamera,
    strokeStyle: string,
    lineWidth: number,
    dashed: boolean,
  ): void {
    const rect = computeRoomScreenRect(roomName, camera);
    if (!rect) return;

    ctx.save();
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    if (dashed) {
      ctx.setLineDash([6, 4]);
    }
    ctx.strokeRect(
      rect.x + lineWidth / 2,
      rect.y + lineWidth / 2,
      Math.max(1, rect.width - lineWidth),
      Math.max(1, rect.height - lineWidth),
    );
    ctx.restore();
  }
}
