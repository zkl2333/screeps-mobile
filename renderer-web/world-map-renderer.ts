import {heatFill, heatMetrics, parseHeatMode, showClaimMask, isSafeModeActive, resolveOwnerBadgeAlpha, shouldDrawBadgeBackdrop} from '../core/world-map-stats.ts';
import {
  clampRoomDpr,
  DEFAULT_ROOM_RENDER_QUALITY,
  shouldSmoothWorldRoomTile,
  type RoomRenderQuality,
} from '../core/room-render-policy.ts';
import {formatNumber} from '../core/format.ts';
import {
  parseMapVisualData,
  type MapVisualLineStyle,
  type MapVisualPrimitive,
} from '../core/map-visual.ts';
import {ROOM_MAP2_COLORS, type RoomMap2Data} from '../core/room-map2.ts';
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
  formatRoomName,
  getWorldBoundsFromSize,
  isWithinWorldBounds,
  type RoomSectorKind,
  type WorldBounds,
} from '../core/world-coords.ts';
import {
  buildOfficialMapTileUrl,
  getMineralColor,
  getPlayerColor,
  isZoneActive,
  type MapRoomSkin,
  type MapRoomWallGraffiti,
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

export const WORLD_ROOM_LABEL_MIN_CELL_PX = 68;
export const WORLD_ROOM_RCL_MIN_CELL_PX = 88;
export const WORLD_GRID_LINE_MIN_CELL_PX = 28;
export const WORLD_GRID_LINE_COLOR = 'rgba(255, 255, 255, 0.045)';
export const WORLD_GRAFFITI_MIN_CELL_PX = 48;
export const WORLD_GRAFFITI_CACHE_MAX = 64;
export const WORLD_GRAFFITI_MAX_CONCURRENT_LOADS = 6;

const ROOM_MAP2_MIN_CELL_PX = 28;
const FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", Roboto, Arial, sans-serif';
const FONT_MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

const TERRAIN_PLAIN_COLOR = '#2B2B2B';
const TERRAIN_SWAMP_COLOR = '#232917';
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

export interface ZoneOuterEdges {
  top: boolean;
  right: boolean;
  bottom: boolean;
  left: boolean;
}

interface LineSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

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
  canvas: HTMLCanvasElement;
}

export function resolveWorldMapDpr(
  rawDpr?: number,
  quality: RoomRenderQuality = DEFAULT_ROOM_RENDER_QUALITY,
): number {
  const candidate =
    rawDpr !== undefined
      ? rawDpr
      : typeof window !== 'undefined'
        ? Number(window.devicePixelRatio || 1)
        : 1;
  return Math.min(clampRoomDpr(candidate, quality), WORLD_MAP_MAX_DPR);
}

export function isRoomMap2CacheEntryValid(
  entry:
    | (Pick<CachedRoomMap2CanvasEntry, 'data' | 'currentUserId'> & {showPlayerUnits?: boolean})
    | undefined,
  data: RoomMap2Data,
  currentUserId: string | null,
  showPlayerUnits = true,
): boolean {
  return Boolean(
    entry &&
      entry.data === data &&
      entry.currentUserId === currentUserId &&
      (entry.showPlayerUnits ?? true) === showPlayerUnits,
  );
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

export function computeZoneOuterEdges(
  wx: number,
  wy: number,
  zoneKind: Exclude<RoomZoneKind, null>,
  getNeighborZone: (neighborRoomName: string, neighborWx: number, neighborWy: number) => RoomZoneKind,
): ZoneOuterEdges {
  const topName = formatRoomName(wx, wy - 1);
  const rightName = formatRoomName(wx + 1, wy);
  const bottomName = formatRoomName(wx, wy + 1);
  const leftName = formatRoomName(wx - 1, wy);

  return {
    top: getNeighborZone(topName, wx, wy - 1) !== zoneKind,
    right: getNeighborZone(rightName, wx + 1, wy) !== zoneKind,
    bottom: getNeighborZone(bottomName, wx, wy + 1) !== zoneKind,
    left: getNeighborZone(leftName, wx - 1, wy) !== zoneKind,
  };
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
 * Resolves the reverse-mask fill color for
 * "Highlight claimable areas" (and `claim0` display mode):
 * 1. Closed / out-of-borders / pending `openTime` -> `#4D0F0F` @ 0.50
 * 2. Unclaimable (owned / reserved / highway / center / SK / non-normal) -> `#FF3232` @ 0.20
 * 3. Claimable inside active Novice area -> `#57FF59` @ 0.10
 * 4. Claimable inside active Respawn area -> `#006EFF` @ 0.15
 * 5. Normal unowned claimable room (or unloaded `stat`) -> `null` (clean terrain)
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

  if (
    status === 'closed' ||
    status === 'out of borders' ||
    (status !== 'normal' && !hasSafeMode) ||
    isPendingOpen
  ) {
    return 'rgba(77, 15, 15, 0.50)';
  }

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
    status !== 'normal'
  ) {
    return 'rgba(255, 50, 50, 0.20)';
  }

  if (isZoneActive(stat.noviceUntil, nowMs)) {
    return 'rgba(87, 255, 89, 0.10)';
  }

  if (isZoneActive(stat.respawnUntil, nowMs)) {
    return 'rgba(0, 110, 255, 0.15)';
  }

  return null;
}

/**
 * Resolves the per-cell background tint for `owner0` mode:
 * - In terrain-visible LOD (`!isOverview`), returns `null` so native terrain stays crisp & clean.
 * - In zoomed-out macro overview (`isOverview`), returns a soft regional/owner fill color.
 */
export function resolveOwnerModeCellTint(
  sectorKind: RoomSectorKind,
  stat: Pick<SeamlessWorldRoomData, 'ownerUserId' | 'ownerLevel' | 'isClaimed'> | undefined,
  isOverview: boolean,
  isMe: boolean,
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
    const base = getPlayerColor(stat.ownerUserId, isMe);
    const alpha = isClaimed ? (isMe ? '78' : '64') : '36';
    return `${base}${alpha}`;
  }
  return null;
}

function drawOutlinedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fillColor: string,
  strokeWidth = 3,
  maxWidth?: number,
  strokeColor = 'rgba(8, 11, 17, 0.85)',
): void {
  ctx.lineJoin = 'round';
  ctx.lineWidth = strokeWidth;
  ctx.strokeStyle = strokeColor;
  if (maxWidth !== undefined) {
    ctx.strokeText(text, x, y, maxWidth);
    ctx.fillStyle = fillColor;
    ctx.fillText(text, x, y, maxWidth);
  } else {
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fillColor;
    ctx.fillText(text, x, y);
  }
}

function computeOfficialBadgeRadius(cellPx: number, level: number, isReserved: boolean): number {
  if (!Number.isFinite(cellPx) || cellPx <= 0) return 0;
  const smallScale = cellPx < 24 ? 0.86 : 1;
  if (isReserved || level <= 0) {
    const diameter = Math.max(4.5, cellPx * 0.18 * smallScale);
    return Math.min(cellPx * 0.16, diameter / 2);
  }
  const clampedLevel = Math.max(1, Math.min(8, Math.round(level)));
  const diameterRatio = 0.28 + ((clampedLevel - 1) / 7) * 0.18;
  const diameter = Math.max(6, cellPx * diameterRatio * smallScale);
  return Math.min(cellPx * 0.29, diameter / 2);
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

function rgbLuminance(rgb: RgbTuple): number {
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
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
      ? `f:${f.floorBackgroundColor}:${f.floorBackgroundBrightness}:${f.floorForegroundColor ?? ''}:${f.floorForegroundBrightness ?? ''}:${f.floorForegroundAlpha ?? ''}:${f.swampColor}:${f.swampStrokeColor ?? ''}`
      : 'f:0',
    w
      ? `w:${w.backgroundColor}:${w.backgroundBrightness}:${w.foregroundColor ?? ''}:${w.foregroundBrightness ?? ''}:${w.foregroundAlpha ?? ''}:${w.strokeColor ?? ''}:${w.strokeBrightness ?? ''}:${w.strokeLighting ?? ''}`
      : 'w:0',
  ].join('|');
}

/**
 * Derives balanced 50x50 offscreen terrain colors from official Screeps room skin parameters
 * (`floorLandscape` / `wallLandscape` / `landscape`) while preserving high readability for
 * roads, resources, controllers, and player units.
 */
export function resolveRoomSkinPalette(skin: MapRoomSkin): SkinnedTerrainPalette {
  let plainRgb: RgbTuple = [43, 43, 43];
  let swampRgb: RgbTuple = [35, 41, 23];
  let swampStrokeHex: string | null = null;

  if (skin.floor) {
    const f = skin.floor;
    let floorBase = scaleRgb(
      parseHexRgb(f.floorBackgroundColor, [85, 85, 85]),
      Math.max(0.25, Math.min(1.6, f.floorBackgroundBrightness)),
    );
    if (f.floorForegroundColor) {
      const floorFg = scaleRgb(
        parseHexRgb(f.floorForegroundColor, floorBase),
        Math.max(0.25, Math.min(1.6, f.floorForegroundBrightness ?? 1)),
      );
      const fgAlpha = Math.max(0, Math.min(1, f.floorForegroundAlpha ?? 0.5)) * 0.48;
      floorBase = mixRgb(floorBase, floorFg, fgAlpha);
    }
    // Keep very bright official floor colors (e.g. #8EFF99) rich without washing out overlays
    const lum = rgbLuminance(floorBase);
    const dimFactor = lum > 0.55 ? 0.56 : lum > 0.35 ? 0.68 : 0.84;
    plainRgb = mixRgb([24, 27, 34], scaleRgb(floorBase, dimFactor), 0.88);

    const rawSwamp = parseHexRgb(f.swampColor, [74, 80, 30]);
    const swampLum = rgbLuminance(rawSwamp);
    swampRgb = scaleRgb(rawSwamp, swampLum > 0.5 ? 0.64 : 0.78);
    if (f.swampStrokeColor && f.swampStrokeColor.toLowerCase() !== f.swampColor.toLowerCase()) {
      swampStrokeHex = rgbToHex(scaleRgb(parseHexRgb(f.swampStrokeColor, rawSwamp), 0.82));
    }
  }

  let wallRgb: RgbTuple = [0, 0, 0];
  let wallStrokeHex: string | null = null;
  if (skin.wall) {
    const w = skin.wall;
    let wallBase = scaleRgb(
      parseHexRgb(w.backgroundColor, [17, 17, 17]),
      Math.max(0.2, Math.min(1.5, w.backgroundBrightness)),
    );
    if (w.foregroundColor) {
      const wallFg = scaleRgb(
        parseHexRgb(w.foregroundColor, wallBase),
        Math.max(0.2, Math.min(1.6, w.foregroundBrightness ?? 1)),
      );
      const fgWeight = Math.max(0, Math.min(1, w.foregroundAlpha ?? 0.4)) * 0.42;
      wallBase = mixRgb(wallBase, wallFg, fgWeight);
    }
    const wallLum = rgbLuminance(wallBase);
    wallRgb = scaleRgb(wallBase, wallLum > 0.42 ? 0.58 : 0.82);

    if (w.strokeColor) {
      const rawStroke = parseHexRgb(w.strokeColor, wallBase);
      const brightnessFactor = Math.max(0.45, Math.min(1.5, w.strokeBrightness ?? 1));
      const lightBoost = 1 + Math.max(0, Math.min(1.5, w.strokeLighting ?? 0)) * 0.35;
      const strokeScaled = scaleRgb(rawStroke, brightnessFactor * lightBoost * 0.85);
      wallStrokeHex = rgbToHex(mixRgb(wallRgb, strokeScaled, 0.8));
    }
  }

  const overviewSeed = skin.wall
    ? mixRgb(wallRgb, parseHexRgb(skin.wall.strokeColor ?? skin.wall.foregroundColor, wallRgb), 0.45)
    : plainRgb;

  return {
    plain: rgbToHex(plainRgb),
    swamp: rgbToHex(swampRgb),
    swampStroke: swampStrokeHex,
    wall: rgbToHex(wallRgb),
    wallStroke: wallStrokeHex,
    overviewTint: `rgba(${overviewSeed[0]}, ${overviewSeed[1]}, ${overviewSeed[2]}, 0.42)`,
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

function buildRoomMap2Canvas(
  map2: RoomMap2Data,
  currentUserId: string | null,
  showPlayerUnits = true,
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
      const isSelf = Boolean(currentUserId && uid === currentUserId);
      const isNpc = uid === '2' || uid === '3';
      const color = isSelf
        ? ROOM_MAP2_COLORS.own
        : isNpc
          ? ROOM_MAP2_COLORS.npc
          : ROOM_MAP2_COLORS.other;
      drawPixels(points, color);
    }
  }

  return canvas;
}

export interface WorldMapRendererOptions {
  canvas: HTMLCanvasElement;
  onAssetLoaded: () => void;
  onTileImageError?: (roomName: string, shard: string) => void;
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
  renderQuality?: RoomRenderQuality;
}

export class WorldMapRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private onAssetLoaded: () => void;
  private onTileImageError?: (roomName: string, shard: string) => void;
  private now: () => number;

  public shard = 'shard0';
  public bounds: WorldBounds = getWorldBoundsFromSize();
  public serverUrl = '';
  public authMode: 'live' | 'demo' | 'unauthenticated' = 'demo';
  public currentUserId: string | null = null;
  public displayMode: SeamlessDisplayMode = 'owner0';
  public tileBaseUrl: string | null | undefined = undefined;
  public isDark = true;
  public selectedRoomName: string | null = null;
  public showDecorations = true;
  public showPlayerUnits = true;
  public showMapVisuals = true;
  public highlightClaimableRooms = false;
  private shardClock?: SeamlessUpdateWorldDataPayload['shardClock'];
  private compactStyle?: import('../core/format.ts').CompactNumberStyle;

  private rooms = new Map<string, SeamlessWorldRoomData>();
  private users = new Map<string, SeamlessWorldUserData>();
  private terrains = new Map<string, string>();
  private roomMap2 = new Map<string, RoomMap2Data>();
  private badgeUris = new Map<string, string>();
  private statsMaxByMode = new Map<string, number>();
  private fallbackStatsMax = 0;
  private rawMapVisual: string | null = null;
  private parsedMapVisual: MapVisualPrimitive[] = [];

  private tileImageCache = new Map<string, CachedTileEntry>();
  private terrainCanvasCache = new Map<
    string,
    {encoded: string; skinKey: string; canvas: HTMLCanvasElement}
  >();
  private roomMap2CanvasCache = new Map<string, CachedRoomMap2CanvasEntry>();
  private badgeImageCache = new Map<string, CachedBadgeEntry>();
  private graffitiImageCache = new Map<string, CachedGraffitiEntry>();
  private inFlightGraffitiUrls = new Set<string>();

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
  private activeRoomMap2Keys: Set<string> | null = null;
  private activeBadgeKeys: Set<string> | null = null;
  private activeGraffitiKeys: Set<string> | null = null;
  public lastRenderedCamera: SeamlessCamera | null = null;

  constructor(options: WorldMapRendererOptions) {
    this.canvas = options.canvas;
    this.ctx = options.canvas.getContext('2d');
    this.onAssetLoaded = options.onAssetLoaded;
    this.onTileImageError = options.onTileImageError;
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
      badges: this.badgeImageCache.size,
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
    const nextShard = String(payload.shard || 'shard0').trim() || 'shard0';
    if (nextShard !== this.shard) {
      this.clearShardData();
    }
    this.shard = nextShard;
    if (payload.bounds) {
      this.bounds = {...payload.bounds};
    }
    if (payload.serverUrl !== undefined) {
      this.serverUrl = payload.serverUrl;
    }
    if (payload.authMode !== undefined) {
      this.authMode = payload.authMode;
    }
    this.currentUserId = payload.currentUserId ?? null;
    this.displayMode = payload.displayMode || 'owner0';
    if (payload.tileBaseUrl !== undefined && payload.tileBaseUrl !== this.tileBaseUrl) {
      this.tileBaseUrl = payload.tileBaseUrl;
      this.tileImageCache.clear();
      this.resetTileLoaderState();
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
    if (payload.showMapVisuals !== undefined) {
      this.showMapVisuals = Boolean(payload.showMapVisuals);
    }
    if (payload.highlightClaimableRooms !== undefined) {
      this.highlightClaimableRooms = Boolean(payload.highlightClaimableRooms);
    }
    if (payload.mapVisual !== undefined) {
      this.updateMapVisualRaw(payload.mapVisual);
    }
    this.lastRenderedCamera = null;
  }

  public clearShardData(): void {
    this.rooms.clear();
    this.terrains.clear();
    this.roomMap2.clear();
    this.statsMaxByMode.clear();
    this.fallbackStatsMax = 0;
    this.rawMapVisual = null;
    this.parsedMapVisual = [];
    this.terrainCanvasCache.clear();
    this.roomMap2CanvasCache.clear();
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

  public applyWorldData(payload: SeamlessUpdateWorldDataPayload): void {
    if (!payload || typeof payload !== 'object') return;

    const shardChanged =
      typeof payload.shard === 'string' &&
      payload.shard.trim().length > 0 &&
      payload.shard.trim() !== this.shard;

    if (payload.resetShardData || shardChanged) {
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
      this.displayMode = payload.displayMode;
    }
    if (payload.currentUserId !== undefined) {
      this.currentUserId = payload.currentUserId;
    }
    let tileBaseUrlChanged = false;
    if (payload.tileBaseUrl !== undefined && payload.tileBaseUrl !== this.tileBaseUrl) {
      this.tileBaseUrl = payload.tileBaseUrl;
      this.tileImageCache.clear();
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
    if (payload.showMapVisuals !== undefined) {
      this.showMapVisuals = Boolean(payload.showMapVisuals);
    }
    if (payload.highlightClaimableRooms !== undefined) {
      this.highlightClaimableRooms = Boolean(payload.highlightClaimableRooms);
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
        this.rooms.set(roomName, {
          ...(prev ?? {}),
          ...stat,
          roomName,
          metrics: {
            ...(prev?.metrics ?? {}),
            ...(stat.metrics ?? {}),
          },
          loadedModes: {
            ...(prev?.loadedModes ?? {}),
            ...(stat.loadedModes ?? {}),
          },
        });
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

    if (tileBaseUrlChanged) {
      this.onAssetLoaded();
    }
  }

  public getRoomStat(roomName: string): SeamlessWorldRoomData | undefined {
    return this.rooms.get(roomName.trim().toUpperCase());
  }

  private registerBadgeUri(key: string, uri: string): void {
    const cleanKey = key.trim();
    if (!cleanKey) return;
    const prevUri = this.badgeUris.get(cleanKey);
    this.badgeUris.set(cleanKey, uri);
    if (prevUri !== uri) {
      this.badgeImageCache.delete(cleanKey);
    }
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

  private getOrLoadGraffitiImage(url: string): HTMLImageElement | null {
    const cleanUrl = url.trim();
    if (!cleanUrl || !cleanUrl.startsWith('https://')) return null;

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
    const cached = lruTouch(this.roomMap2CanvasCache, roomName);
    if (isRoomMap2CacheEntryValid(cached, map2, this.currentUserId, this.showPlayerUnits)) {
      this.activeRoomMap2Keys?.add(roomName);
      return cached!.canvas;
    }
    const built = buildRoomMap2Canvas(map2, this.currentUserId, this.showPlayerUnits);
    if (!built) {
      this.roomMap2CanvasCache.delete(roomName);
      return null;
    }
    lruPutNoEvict(this.roomMap2CanvasCache, roomName, {
      data: map2,
      currentUserId: this.currentUserId,
      showPlayerUnits: this.showPlayerUnits,
      canvas: built,
    });
    this.activeRoomMap2Keys?.add(roomName);
    return built;
  }

  private getOrLoadBadgeImage(key: string): HTMLImageElement | null {
    const cleanKey = key.trim();
    if (!cleanKey) return null;
    const uri = this.badgeUris.get(cleanKey);
    if (!uri) return null;

    const cached = lruTouch(this.badgeImageCache, cleanKey);
    if (cached && cached.uri === uri) {
      this.activeBadgeKeys?.add(cleanKey);
      return cached.status === 'ready' ? cached.img : null;
    }

    const entry: CachedBadgeEntry = {status: 'loading', uri, img: null};
    lruPutNoEvict(this.badgeImageCache, cleanKey, entry);
    this.activeBadgeKeys?.add(cleanKey);

    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      entry.status = 'ready';
      entry.img = img;
      if (this.badgeImageCache.get(cleanKey) === entry) {
        this.onAssetLoaded();
      }
    };
    img.onerror = () => {
      entry.status = 'error';
      entry.img = null;
    };
    img.src = uri;
    return null;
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
    const {viewport, camera, focusedRoom, renderQuality} = params;
    this.roomFocused = !!focusedRoom;
    const effectiveDpr = resolveWorldMapDpr(params.dpr, renderQuality);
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
    const showRoomMap2 =
      !isOverview &&
      cellPx >= ROOM_MAP2_MIN_CELL_PX &&
      visibleCount <= this.terrainCanvasMaxVisibleRooms;
    const heat = parseHeatMode(this.displayMode);
    const statConfig = heat ? heatMetrics[heat.metric] : null;
    const statsMax = statConfig ? this.resolveStatsMax(this.displayMode) : 0;

    const activeTileKeys = new Set<string>();
    const activeTerrainKeys = new Set<string>();
    const activeRoomMap2Keys = new Set<string>();
    const activeBadgeKeys = new Set<string>();
    const activeGraffitiKeys = new Set<string>();
    const nextVisibleTileCandidates = new Map<string, PendingTileRequest>();
    const desiredTileCandidates: PendingTileRequest[] = [];
    const noviceOuterSegments: LineSegment[] = [];
    const safeRooms: Array<{rx: number; ry: number}> = [];
    const respawnOuterSegments: LineSegment[] = [];
    const zoneLineWidth = cellPx >= 64 ? 2.4 : cellPx >= 28 ? 1.8 : 1.3;
    const zoneInset = Math.min(cellPx * 0.25, Math.max(0.75, zoneLineWidth * 0.5));
    const getNeighborZone = (
      neighborRoomName: string,
      neighborWx: number,
      neighborWy: number,
    ): RoomZoneKind => {
      if (!isWithinWorldBounds(neighborWx, neighborWy, this.bounds)) {
        return null;
      }
      return resolveRoomZoneKind(this.rooms.get(neighborRoomName), nowMs);
    };

    this.activeTileKeys = activeTileKeys;
    this.activeTerrainKeys = activeTerrainKeys;
    this.activeRoomMap2Keys = activeRoomMap2Keys;
    this.activeBadgeKeys = activeBadgeKeys;
    this.activeGraffitiKeys = activeGraffitiKeys;

    try {
      // 2. Render each visible room cell (no mid-frame LRU eviction)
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

        const isClosedRoom = stat?.status === 'closed' || stat?.status === 'out of borders';
        if (!isClosedRoom) {
          if (stat && isSafeModeActive(stat, nowMs, this.shardClock)) safeRooms.push({rx, ry});
          const zoneKind = resolveRoomZoneKind(stat, nowMs);
          if (zoneKind) {
            ctx.fillStyle =
              zoneKind === 'novice' ? 'rgba(52, 199, 89, 0.045)' : 'rgba(59, 130, 246, 0.06)';
            ctx.fillRect(rx, ry, cellPx, cellPx);

            const edges = computeZoneOuterEdges(cell.wx, cell.wy, zoneKind, getNeighborZone);
            const targetSegments =
              zoneKind === 'novice' ? noviceOuterSegments : respawnOuterSegments;
            const leftX = rx + (edges.left ? zoneInset : 0);
            const rightX = rx + cellPx - (edges.right ? zoneInset : 0);
            const topY = ry + (edges.top ? zoneInset : 0);
            const bottomY = ry + cellPx - (edges.bottom ? zoneInset : 0);
            if (edges.top) {
              targetSegments.push({x1: leftX, y1: ry + zoneInset, x2: rightX, y2: ry + zoneInset});
            }
            if (edges.bottom) {
              targetSegments.push({
                x1: leftX,
                y1: ry + cellPx - zoneInset,
                x2: rightX,
                y2: ry + cellPx - zoneInset,
              });
            }
            if (edges.left) {
              targetSegments.push({x1: rx + zoneInset, y1: topY, x2: rx + zoneInset, y2: bottomY});
            }
            if (edges.right) {
              targetSegments.push({
                x1: rx + cellPx - zoneInset,
                y1: topY,
                x2: rx + cellPx - zoneInset,
                y2: bottomY,
              });
            }
          }
        }

        if (showRoomMap2) {
          const map2 = this.roomMap2.get(cell.roomName);
          if (map2) {
            const map2Canvas = this.getOrBuildRoomMap2Canvas(cell.roomName, map2);
            if (map2Canvas) {
              ctx.imageSmoothingEnabled = false;
              ctx.drawImage(map2Canvas, rx, ry, cellPx, cellPx);
            }
          }
        }

        if (showClaimMask(this.displayMode, this.highlightClaimableRooms)) {
          const claimableMaskFill = resolveOfficialClaimableMaskFill(
            cell.sectorKind,
            stat,
            nowMs,
          );
          if (claimableMaskFill) {
            ctx.fillStyle = claimableMaskFill;
            ctx.fillRect(rx, ry, cellPx, cellPx);
          }
        }

        this.drawDisplayModeOverlay(
          ctx,
          cell.sectorKind,
          stat,
          rx,
          ry,
          cellPx,
          isOverview,
          statConfig,
          statsMax,
        );

        this.drawRoomLabel(
          ctx,
          cell.roomName,
          stat,
          rx,
          ry,
          cellPx,
          focusedRoom,
        );
      }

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
        this.roomMap2CanvasCache,
        computeDynamicCacheLimit(this.roomMap2CanvasCacheBaseMax, visibleCount),
        activeRoomMap2Keys,
      );
      pruneLruCache(
        this.badgeImageCache,
        computeDynamicCacheLimit(this.badgeCacheBaseMax, visibleCount),
        activeBadgeKeys,
      );
      pruneLruCache(
        this.graffitiImageCache,
        WORLD_GRAFFITI_CACHE_MAX,
        activeGraffitiKeys,
      );
    }

    // 3. Subtle grid lines and world border frame
    if (cellPx >= WORLD_GRID_LINE_MIN_CELL_PX) {
      ctx.strokeStyle = WORLD_GRID_LINE_COLOR;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let wx = visibleWindow.startWx; wx <= visibleWindow.endWx + 1; wx++) {
        const x = Math.round(camera.offsetX + wx * cellPx) + 0.5;
        ctx.moveTo(x, Math.max(0, worldY0));
        ctx.lineTo(x, Math.min(height, worldY0 + worldH));
      }
      for (let wy = visibleWindow.startWy; wy <= visibleWindow.endWy + 1; wy++) {
        const y = Math.round(camera.offsetY + wy * cellPx) + 0.5;
        ctx.moveTo(Math.max(0, worldX0), y);
        ctx.lineTo(Math.min(width, worldX0 + worldW), y);
      }
      ctx.stroke();
    }

    // 3.5 Novice (green) & Respawn (blue) outer zone perimeters
    if (noviceOuterSegments.length > 0) {
      this.drawZoneOuterSegments(
        ctx,
        noviceOuterSegments,
        '#34C759',
        'rgba(52, 199, 89, 0.24)',
        zoneLineWidth,
      );
    }
    if (respawnOuterSegments.length > 0) {
      this.drawZoneOuterSegments(
        ctx,
        respawnOuterSegments,
        '#3B82F6',
        'rgba(59, 130, 246, 0.24)',
        zoneLineWidth,
      );
    }

    // World outer border
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(worldX0, worldY0, worldW, worldH);

    // 3.8 Game.map.visual continuous cross-room vector overlay
    if (this.showMapVisuals && this.parsedMapVisual.length > 0) {
      this.drawMapVisualLayer(ctx, camera, width, height);
    }

    if (safeRooms.length) {
      ctx.save();
      ctx.strokeStyle = '#FFD60A';
      ctx.lineWidth = Math.min(4, Math.max(1, cellPx * 0.045));
      ctx.shadowColor = 'rgba(255, 214, 10, 0.22)';
      ctx.shadowBlur = ctx.lineWidth * 2;
      const inset = Math.min(cellPx * 0.22, 3 + ctx.lineWidth / 2);
      for (const {rx, ry} of safeRooms) {
        ctx.strokeRect(rx + inset, ry + inset, cellPx - 2 * inset, cellPx - 2 * inset);
      }
      ctx.restore();
    }

    // 4. Selected room highlight & live focus frame on top so borders never get clipped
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

  private drawZoneOuterSegments(
    ctx: CanvasRenderingContext2D,
    segments: readonly LineSegment[],
    strokeColor: string,
    glowColor: string,
    lineWidth: number,
  ): void {
    if (segments.length === 0) return;
    ctx.save();
    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';

    // Soft outer glow stroke
    ctx.beginPath();
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
    }
    ctx.strokeStyle = glowColor;
    ctx.lineWidth = lineWidth * 2.4;
    ctx.stroke();

    // Crisp outer perimeter stroke
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
    ctx.restore();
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
    const useSkin = this.showDecorations && hasLandscapeSkin(skin);
    const skinPalette = useSkin && skin ? resolveRoomSkinPalette(skin) : null;

    // Base fallback color by sector kind so there is never an unstyled black hole
    if (skinPalette) {
      ctx.fillStyle = skinPalette.plain;
    } else if (sectorKind === 'highway') {
      ctx.fillStyle = '#22262E';
    } else if (sectorKind === 'center') {
      ctx.fillStyle = '#2C2436';
    } else if (sectorKind === 'sk') {
      ctx.fillStyle = '#2E2921';
    } else {
      ctx.fillStyle = TERRAIN_PLAIN_COLOR;
    }
    ctx.fillRect(rx, ry, cellPx, cellPx);

    if (lod.isOverview) {
      if (skinPalette) {
        ctx.fillStyle = skinPalette.overviewTint;
        ctx.fillRect(rx, ry, cellPx, cellPx);
      }
      return;
    }

    // When room skin is active & enabled, prioritize local terrain + skin offscreen coloring
    // because official CloudFront static PNG tiles do not include player room skins.
    if (useSkin && lod.allowTerrainCanvas) {
      const skinnedCanvas = this.getOrBuildTerrainCanvas(roomName, skin);
      if (skinnedCanvas) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(skinnedCanvas, rx, ry, cellPx, cellPx);
        this.drawRoomGraffiti(ctx, skin?.graffiti, rx, ry, cellPx);
        return;
      }
    }

    // Priority 1: Official static PNG tile (queued & concurrency-limited by viewport center proximity)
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
      if (skinPalette) {
        // Subtle transitional theme tint while local skinned terrain finishes loading
        ctx.fillStyle = skinPalette.overviewTint;
        ctx.fillRect(rx, ry, cellPx, cellPx);
      }
      if (this.showDecorations) {
        this.drawRoomGraffiti(ctx, skin?.graffiti, rx, ry, cellPx);
      }
      return;
    }

    // Priority 2: Cached 50x50 offscreen terrain canvas from 2500-char terrainEncoded
    if (lod.allowTerrainCanvas) {
      const terrainCanvas = this.getOrBuildTerrainCanvas(roomName, useSkin ? skin : null);
      if (terrainCanvas) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(terrainCanvas, rx, ry, cellPx, cellPx);
      }
    }

    if (this.showDecorations) {
      this.drawRoomGraffiti(ctx, skin?.graffiti, rx, ry, cellPx);
    }
  }

  private drawRoomGraffiti(
    ctx: CanvasRenderingContext2D,
    graffitiList: readonly MapRoomWallGraffiti[] | undefined,
    rx: number,
    ry: number,
    cellPx: number,
  ): void {
    if (!graffitiList || graffitiList.length === 0 || cellPx < WORLD_GRAFFITI_MIN_CELL_PX) {
      return;
    }
    const tilePx = cellPx / 50;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rx, ry, cellPx, cellPx);
    ctx.clip();

    for (let i = 0; i < graffitiList.length; i++) {
      const g = graffitiList[i];
      const img = this.getOrLoadGraffitiImage(g.url);
      if (!img) continue;
      const gx = rx + g.x * tilePx;
      const gy = ry + g.y * tilePx;
      const gw = g.width * tilePx;
      const gh = g.height * tilePx;
      if (gw <= 0 || gh <= 0) continue;

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, g.alpha));
      ctx.translate(gx + gw / 2, gy + gh / 2);
      if (g.rotation) {
        ctx.rotate((g.rotation * Math.PI) / 180);
      }
      if (g.flip) {
        ctx.scale(-1, 1);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(img, -gw / 2, -gh / 2, gw, gh);
      ctx.restore();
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
    const lineWidth = Math.max(1, Math.min(24, widthTiles * tilePx));
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    if (lineStyle === 'dashed') {
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'miter';
      ctx.setLineDash([Math.max(5, lineWidth * 3), Math.max(4, lineWidth * 2)]);
    } else if (lineStyle === 'dotted') {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.setLineDash([Math.max(1, lineWidth * 0.35), Math.max(3.5, lineWidth * 2.2)]);
    } else {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.setLineDash([]);
    }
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
        if (rawFontPx >= 4) {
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

  private drawDisplayModeOverlay(
    ctx: CanvasRenderingContext2D,
    sectorKind: RoomSectorKind,
    stat: SeamlessWorldRoomData | undefined,
    rx: number,
    ry: number,
    cellPx: number,
    isOverview: boolean,
    statConfig: string | null,
    statsMax: number,
  ): void {
    const mode = this.displayMode;
    if (mode === 'none' || mode === 'claim0') return;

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
    const cx = rx + cellPx / 2;
    const cy = ry + cellPx / 2;

    if (mode === 'owner0') {
      const overviewTint = resolveOwnerModeCellTint(sectorKind, stat, isOverview, isMe);
      if (overviewTint) {
        ctx.fillStyle = overviewTint;
        ctx.fillRect(rx, ry, cellPx, cellPx);
      }

      if (ownerUsername && (isClaimed || isReserved)) {
        const radius = computeOfficialBadgeRadius(cellPx, stat?.ownerLevel ?? 0, isReserved);
        this.drawPlayerBadge(
          ctx,
          cx,
          cy,
          radius,
          ownerUsername,
          stat?.ownerUserId ?? ownerUsername,
          isMe,
          resolveOwnerBadgeAlpha(isReserved),
          null,
        );
      }
      return;
    }

    if (mode === 'minerals0') {
      if (sectorKind === 'highway') {
        ctx.fillStyle = 'rgba(20, 24, 30, 0.34)';
        ctx.fillRect(rx, ry, cellPx, cellPx);
        return;
      }
      const mineralType = stat?.mineral?.type;
      if (!mineralType) return;
      const mColor = getMineralColor(mineralType);
      ctx.fillStyle = `${mColor}${isOverview ? '59' : '2A'}`;
      ctx.fillRect(rx, ry, cellPx, cellPx);

      const radius = Math.max(5, Math.min(18, cellPx * 0.2));
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(13, 16, 23, 0.88)';
      ctx.fill();
      ctx.lineWidth = Math.max(1.2, radius * 0.18);
      ctx.strokeStyle = mColor;
      ctx.stroke();
      if (cellPx >= 18) {
        ctx.fillStyle = mColor;
        ctx.font = `700 ${Math.max(8, Math.round(radius * 1.15))}px ${FONT_MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(mineralType, cx, cy + 0.5);
      }
      return;
    }

    if (mode === 'power0') {
      const powerVal = this.resolveRoomMetricValue(stat, 'power0');
      const isPowerEnabled = Boolean(stat?.isPowerEnabled || powerVal > 0);
      if (sectorKind === 'highway') {
        ctx.fillStyle = powerVal > 10 ? 'rgba(255, 55, 95, 0.32)' : 'rgba(255, 69, 58, 0.16)';
        ctx.fillRect(rx, ry, cellPx, cellPx);
      } else if (sectorKind === 'center') {
        ctx.fillStyle = 'rgba(191, 90, 242, 0.24)';
        ctx.fillRect(rx, ry, cellPx, cellPx);
      } else if (sectorKind === 'sk') {
        ctx.fillStyle = 'rgba(255, 159, 10, 0.16)';
        ctx.fillRect(rx, ry, cellPx, cellPx);
      }

      if (isPowerEnabled && cellPx >= 22) {
        const radius = Math.max(5, Math.min(16, cellPx * 0.2));
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(127, 29, 29, 0.9)';
        ctx.fill();
        ctx.lineWidth = Math.max(1.4, radius * 0.2);
        ctx.strokeStyle = '#FF375F';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, radius * 0.42, 0, Math.PI * 2);
        ctx.fillStyle = '#FCA5A5';
        ctx.fill();
      }
      return;
    }

    // Stat heatmap modes (energyControl*, energyHarvested*, energyConstruction*, energyCreeps*, creepsProduced*, creepsLost*, powerProcessed*)
    if (statConfig) {
      const val = this.resolveRoomMetricValue(stat, mode);
      if (val <= 0) {
        if (sectorKind === 'highway') {
          ctx.fillStyle = 'rgba(20, 24, 30, 0.28)';
          ctx.fillRect(rx, ry, cellPx, cellPx);
        }
        return;
      }

      const denom = Math.max(1, statsMax);
      const ratio = Math.max(
        0.15,
        Math.min(1, Math.log10(val + 1) / Math.log10(denom + 1)),
      );
      ctx.fillStyle = heatFill(statConfig, ratio, isOverview);
      ctx.fillRect(rx, ry, cellPx, cellPx);

      if (ownerUsername && cellPx >= 28) {
        const radius = Math.max(5, Math.min(cellPx * 0.22, cellPx * (0.1 + 0.11 * ratio)));
        this.drawPlayerBadge(
          ctx,
          cx,
          cy - (cellPx >= 46 ? 5 : 0),
          radius,
          ownerUsername,
          stat?.ownerUserId ?? ownerUsername,
          isMe,
          0.95,
          statConfig,
        );
      }

      if (cellPx >= 36) {
        ctx.font = `700 ${Math.max(8, Math.min(12, Math.round(cellPx * 0.16)))}px ${FONT_MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const labelY = Math.min(ry + cellPx - 8, cy + Math.min(cellPx * 0.26, 22));
        drawOutlinedText(ctx, formatNumber(val, 'compact', undefined, this.compactStyle), cx, labelY, statConfig, 2.8, cellPx - 6);
      }
    }
  }

  private drawPlayerBadge(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    username: string,
    userId: string,
    isMe: boolean,
    alpha: number,
    haloColor: string | null,
  ): void {
    if (!Number.isFinite(radius) || radius <= 1) return;

    const badgeImg =
      this.getOrLoadBadgeImage(username) ?? this.getOrLoadBadgeImage(userId);

    ctx.save();
    ctx.globalAlpha = alpha;

    const ringWidth = Math.max(1.4, Math.min(3, radius * 0.16));
    const drawBackdrop = shouldDrawBadgeBackdrop(alpha, Boolean(badgeImg));
    if (drawBackdrop) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius + ringWidth * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = haloColor || 'rgba(0, 0, 0, 0.88)';
      ctx.fill();
    }

    if (badgeImg) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();
      if (drawBackdrop) {
        ctx.fillStyle = '#09090B';
        ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(badgeImg, cx - radius, cy - radius, radius * 2, radius * 2);
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = getPlayerColor(userId, isMe);
      ctx.fill();
      if (radius >= 6) {
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `700 ${Math.max(8, Math.round(radius * 1.05))}px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(username.slice(0, 1).toUpperCase(), cx, cy + 0.5);
      }
    }

    if (haloColor) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius + ringWidth * 0.35, 0, Math.PI * 2);
      ctx.strokeStyle = haloColor;
      ctx.lineWidth = Math.max(1.4, ringWidth * 0.85);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawRoomLabel(
    ctx: CanvasRenderingContext2D,
    roomName: string,
    stat: SeamlessWorldRoomData | undefined,
    rx: number,
    ry: number,
    cellPx: number,
    focusedRoom: string | null,
  ): void {
    // Room name label (avoid cluttering mid/far zoom cells or the active live room)
    if (cellPx >= WORLD_ROOM_LABEL_MIN_CELL_PX && roomName !== focusedRoom) {
      const fontSize = Math.max(9, Math.min(12, Math.round(cellPx * 0.125)));
      ctx.font = `600 ${fontSize}px ${FONT_MONO}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const pad = Math.max(3.5, Math.min(6, cellPx * 0.05));
      drawOutlinedText(
        ctx,
        roomName,
        rx + pad,
        ry + pad,
        'rgba(241, 245, 249, 0.86)',
        1.8,
        undefined,
        'rgba(8, 11, 17, 0.62)',
      );

      if (
        this.displayMode === 'owner0' &&
        stat?.ownerLevel &&
        stat.ownerLevel > 0 &&
        cellPx >= WORLD_ROOM_RCL_MIN_CELL_PX
      ) {
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        drawOutlinedText(
          ctx,
          `RCL ${stat.ownerLevel}`,
          rx + cellPx - pad,
          ry + cellPx - pad,
          'rgba(226, 232, 240, 0.80)',
          1.8,
          undefined,
          'rgba(8, 11, 17, 0.62)',
        );
      }
    }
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
