import {formatNumber} from '../core/format.ts';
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
export const WORLD_MAP_MAX_DPR = 2;

export const WORLD_TILE_MAX_CONCURRENT_LOADS = 14;
export const WORLD_TILE_MAX_RETRIES = 2;
export const WORLD_TILE_RETRY_DELAYS_MS = [1500, 4000] as const;
export const WORLD_TILE_FAILURE_COOLDOWN_MS = 60_000;

export const WORLD_ROOM_LABEL_MIN_CELL_PX = 68;
export const WORLD_ROOM_RCL_MIN_CELL_PX = 88;
export const WORLD_GRID_LINE_MIN_CELL_PX = 28;
export const WORLD_GRID_LINE_COLOR = 'rgba(255, 255, 255, 0.045)';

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

export interface CachedRoomMap2CanvasEntry {
  data: RoomMap2Data;
  currentUserId: string | null;
  canvas: HTMLCanvasElement;
}

export function resolveWorldMapDpr(rawDpr?: number): number {
  const candidate =
    rawDpr !== undefined
      ? rawDpr
      : typeof window !== 'undefined'
        ? Number(window.devicePixelRatio || 1)
        : 1;
  if (!Number.isFinite(candidate) || candidate <= 1) return 1;
  return Math.min(candidate, WORLD_MAP_MAX_DPR);
}

export function isRoomMap2CacheEntryValid(
  entry: Pick<CachedRoomMap2CanvasEntry, 'data' | 'currentUserId'> | undefined,
  data: RoomMap2Data,
  currentUserId: string | null,
): boolean {
  return Boolean(entry && entry.data === data && entry.currentUserId === currentUserId);
}

interface StatModeVisualConfig {
  accent: string;
  rgb: [number, number, number];
}

function resolveStatModeConfig(mode: string): StatModeVisualConfig | null {
  if (mode.startsWith('energyHarvested')) {
    return {accent: '#F59E0B', rgb: [245, 158, 11]};
  }
  if (mode.startsWith('energyControl')) {
    return {accent: '#38BDF8', rgb: [56, 189, 248]};
  }
  if (mode.startsWith('energyConstruction')) {
    return {accent: '#4ADE80', rgb: [74, 222, 128]};
  }
  if (mode.startsWith('energyCreeps')) {
    return {accent: '#FB923C', rgb: [251, 146, 60]};
  }
  if (mode.startsWith('creepsProduced')) {
    return {accent: '#A78BFA', rgb: [167, 139, 250]};
  }
  if (mode.startsWith('creepsLost')) {
    return {accent: '#F43F5E', rgb: [244, 63, 94]};
  }
  if (mode.startsWith('powerProcessed')) {
    return {accent: '#EF4444', rgb: [239, 68, 68]};
  }
  return null;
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

function buildTerrainCanvas(encoded: string): HTMLCanvasElement | null {
  if (typeof encoded !== 'string' || encoded.length !== 2500) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 50;
  canvas.height = 50;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = TERRAIN_PLAIN_COLOR;
  ctx.fillRect(0, 0, 50, 50);

  // Batch contiguous runs per row for fast rasterization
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
      ctx.fillStyle = isWall ? TERRAIN_WALL_COLOR : TERRAIN_SWAMP_COLOR;
      ctx.fillRect(startX, y, x - startX, 1);
    }
  }
  return canvas;
}

function hasRoomMap2Content(map2: RoomMap2Data): boolean {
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
  if (map2.users && typeof map2.users === 'object') {
    for (const points of Object.values(map2.users)) {
      if (points && points.length > 0) return true;
    }
  }
  return false;
}

function buildRoomMap2Canvas(
  map2: RoomMap2Data,
  currentUserId: string | null,
): HTMLCanvasElement | null {
  if (!hasRoomMap2Content(map2)) return null;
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

  if (map2.users && typeof map2.users === 'object') {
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

  private rooms = new Map<string, SeamlessWorldRoomData>();
  private users = new Map<string, SeamlessWorldUserData>();
  private terrains = new Map<string, string>();
  private roomMap2 = new Map<string, RoomMap2Data>();
  private badgeUris = new Map<string, string>();
  private statsMaxByMode = new Map<string, number>();
  private fallbackStatsMax = 0;

  private tileImageCache = new Map<string, CachedTileEntry>();
  private terrainCanvasCache = new Map<string, {encoded: string; canvas: HTMLCanvasElement}>();
  private roomMap2CanvasCache = new Map<string, CachedRoomMap2CanvasEntry>();
  private badgeImageCache = new Map<string, CachedBadgeEntry>();

  private tileCacheBaseMax: number;
  private terrainCanvasCacheBaseMax: number;
  private roomMap2CanvasCacheBaseMax: number;
  private badgeCacheBaseMax: number;
  private pngTileMaxVisibleRooms: number;
  private terrainCanvasMaxVisibleRooms: number;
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
    this.lastRenderedCamera = null;
  }

  public clearShardData(): void {
    this.rooms.clear();
    this.terrains.clear();
    this.roomMap2.clear();
    this.statsMaxByMode.clear();
    this.fallbackStatsMax = 0;
    this.terrainCanvasCache.clear();
    this.roomMap2CanvasCache.clear();
    this.tileImageCache.clear();
    this.resetTileLoaderState();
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
      this.tileMaxConcurrentLoads,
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
      this.inFlightTileKeys.size < this.tileMaxConcurrentLoads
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

  private getOrBuildTerrainCanvas(roomName: string): HTMLCanvasElement | null {
    const encoded = this.terrains.get(roomName);
    if (!encoded) return null;
    const cached = lruTouch(this.terrainCanvasCache, roomName);
    if (cached && cached.encoded === encoded) {
      this.activeTerrainKeys?.add(roomName);
      return cached.canvas;
    }
    const built = buildTerrainCanvas(encoded);
    if (!built) return null;
    lruPutNoEvict(this.terrainCanvasCache, roomName, {encoded, canvas: built});
    this.activeTerrainKeys?.add(roomName);
    return built;
  }

  private getOrBuildRoomMap2Canvas(roomName: string, map2: RoomMap2Data): HTMLCanvasElement | null {
    const cached = lruTouch(this.roomMap2CanvasCache, roomName);
    if (isRoomMap2CacheEntryValid(cached, map2, this.currentUserId)) {
      this.activeRoomMap2Keys?.add(roomName);
      return cached!.canvas;
    }
    const built = buildRoomMap2Canvas(map2, this.currentUserId);
    if (!built) {
      this.roomMap2CanvasCache.delete(roomName);
      return null;
    }
    lruPutNoEvict(this.roomMap2CanvasCache, roomName, {
      data: map2,
      currentUserId: this.currentUserId,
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
    const {viewport, camera, focusedRoom} = params;
    const effectiveDpr = resolveWorldMapDpr(params.dpr);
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
    const statConfig = resolveStatModeConfig(this.displayMode);
    const statsMax = statConfig ? this.resolveStatsMax(this.displayMode) : 0;

    const activeTileKeys = new Set<string>();
    const activeTerrainKeys = new Set<string>();
    const activeRoomMap2Keys = new Set<string>();
    const activeBadgeKeys = new Set<string>();
    const nextVisibleTileCandidates = new Map<string, PendingTileRequest>();
    const desiredTileCandidates: PendingTileRequest[] = [];
    const noviceOuterSegments: LineSegment[] = [];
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
          lodDecision,
          distanceSq,
          nowMs,
          nextVisibleTileCandidates,
          desiredTileCandidates,
        );

        const isClosedRoom = stat?.status === 'closed' || stat?.status === 'out of borders';
        if (!isClosedRoom) {
          const zoneKind = resolveRoomZoneKind(stat, nowMs);
          if (zoneKind) {
            ctx.fillStyle =
              zoneKind === 'novice' ? 'rgba(52, 199, 89, 0.045)' : 'rgba(255, 214, 10, 0.045)';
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

        this.drawDisplayModeOverlay(
          ctx,
          cell.roomName,
          cell.sectorKind,
          stat,
          rx,
          ry,
          cellPx,
          isOverview,
          nowMs,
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

    // 3.5 Novice (green) & Respawn (yellow) outer zone perimeters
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
        '#FFD60A',
        'rgba(255, 214, 10, 0.24)',
        zoneLineWidth,
      );
    }

    // World outer border
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(worldX0, worldY0, worldW, worldH);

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

    if (lod.isOverview) {
      return;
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
      ctx.imageSmoothingEnabled = cellPx < 100;
      ctx.drawImage(tileImg, rx, ry, cellPx, cellPx);
      return;
    }

    // Priority 2: Cached 50x50 offscreen terrain canvas from 2500-char terrainEncoded
    if (lod.allowTerrainCanvas) {
      const terrainCanvas = this.getOrBuildTerrainCanvas(roomName);
      if (terrainCanvas) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(terrainCanvas, rx, ry, cellPx, cellPx);
      }
    }
  }

  private drawDisplayModeOverlay(
    ctx: CanvasRenderingContext2D,
    _roomName: string,
    sectorKind: RoomSectorKind,
    stat: SeamlessWorldRoomData | undefined,
    rx: number,
    ry: number,
    cellPx: number,
    isOverview: boolean,
    nowMs: number,
    statConfig: StatModeVisualConfig | null,
    statsMax: number,
  ): void {
    if (stat?.status === 'closed' || stat?.status === 'out of borders') {
      return;
    }

    const mode = this.displayMode;
    const isMe = Boolean(
      stat?.ownerUserId && this.currentUserId && stat.ownerUserId === this.currentUserId,
    );
    const isClaimed = Boolean(stat?.isClaimed || (stat?.ownerUserId && (stat.ownerLevel ?? 0) > 0));
    const isReserved = Boolean(stat?.isReserved || (stat?.ownerUserId && !isClaimed));
    const ownerUser = stat?.ownerUserId ? this.users.get(stat.ownerUserId) : undefined;
    const ownerUsername = ownerUser?.username ?? stat?.ownerUserId ?? null;
    const cx = rx + cellPx / 2;
    const cy = ry + cellPx / 2;

    if (mode === 'none') {
      return;
    }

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
          isReserved ? 0.84 : 1,
          null,
        );
      }
      return;
    }

    if (mode === 'claim0') {
      const isNovice = isZoneActive(stat?.noviceUntil, nowMs);
      const isRespawn = isZoneActive(stat?.respawnUntil, nowMs);
      if (sectorKind === 'highway') {
        ctx.fillStyle = 'rgba(20, 24, 30, 0.35)';
        ctx.fillRect(rx, ry, cellPx, cellPx);
      } else if (sectorKind === 'center' || sectorKind === 'sk') {
        ctx.fillStyle = 'rgba(120, 53, 15, 0.24)';
        ctx.fillRect(rx, ry, cellPx, cellPx);
      } else if (isClaimed) {
        ctx.fillStyle = isMe ? 'rgba(48, 209, 88, 0.26)' : 'rgba(255, 69, 58, 0.22)';
        ctx.fillRect(rx, ry, cellPx, cellPx);
      } else if (isReserved) {
        ctx.fillStyle = 'rgba(255, 159, 10, 0.22)';
        ctx.fillRect(rx, ry, cellPx, cellPx);
      } else {
        const claimable = stat?.claimable ?? true;
        if (claimable) {
          ctx.fillStyle = isNovice
            ? 'rgba(52, 199, 89, 0.20)'
            : isRespawn
              ? 'rgba(255, 214, 10, 0.20)'
              : 'rgba(56, 189, 248, 0.18)';
          ctx.fillRect(rx, ry, cellPx, cellPx);
          if (cellPx >= 26) {
            const r = Math.max(3.5, Math.min(9, cellPx * 0.13));
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }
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
      const [r, g, b] = statConfig.rgb;
      const alpha = (isOverview ? 0.26 : 0.18) + ratio * (isOverview ? 0.56 : 0.44);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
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
          statConfig.accent,
        );
      }

      if (cellPx >= 36) {
        ctx.font = `700 ${Math.max(8, Math.min(12, Math.round(cellPx * 0.16)))}px ${FONT_MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const labelY = Math.min(ry + cellPx - 8, cy + Math.min(cellPx * 0.26, 22));
        drawOutlinedText(ctx, formatNumber(val), cx, labelY, statConfig.accent, 2.8, cellPx - 6);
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
    ctx.beginPath();
    ctx.arc(cx, cy, radius + ringWidth * 0.5, 0, Math.PI * 2);
    ctx.fillStyle = haloColor || (isMe ? '#30D158' : 'rgba(0, 0, 0, 0.88)');
    ctx.fill();

    if (badgeImg) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#09090B';
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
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
