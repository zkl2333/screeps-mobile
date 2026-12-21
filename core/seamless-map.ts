import type {RoomMap2Data} from './room-map2.ts';
import type {RoomDprCap} from './room-render-policy.ts';
import {
  classifyRoomSector,
  formatRoomName,
  isWithinWorldBounds,
  parseRoomName,
  resolveMapLod,
  type MapLodLevel,
  type VisibleRoomCell,
  type WorldBounds,
} from './world-coords.ts';
import type {
  MapRoomStat,
  MapRoomUser,
  WorldMapDisplayMode,
  WorldMapHighlightMode,
  WorldMapUnitsColorMode,
} from './world-map.ts';

export const SEAMLESS_MIN_CELL_PX = 16;
export const SEAMLESS_MAX_CELL_PX = 2500;
export const SEAMLESS_DEFAULT_CELL_PX = 88;
export const SEAMLESS_LIVE_ENTER_CELL_PX = 240;
export const SEAMLESS_LIVE_EXIT_CELL_PX = 200;
export const SEAMLESS_SWITCH_MARGIN_RATIO = 0.15;

export const WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX = 18;
export const WORLD_OVERVIEW_MAX_VISIBLE_ROOMS = 450;

export interface WorldMapLodDecision {
  isOverview: boolean;
  allowRemotePngTiles: boolean;
  allowTerrainCanvas: boolean;
}

/**
 * Resolves the world map terrain LOD consistently so PNG tiles and fallback terrain canvases
 * never split into half-terrain / half-solid-block states.
 */
export function resolveWorldMapLod(
  cellPx: number,
  visibleRoomCount: number,
  options?: {
    overviewThresholdPx?: number;
    pngTileMaxVisibleRooms?: number;
    terrainCanvasMaxVisibleRooms?: number;
    maxVisibleRooms?: number;
  },
): WorldMapLodDecision {
  const overviewThresholdPx = options?.overviewThresholdPx ?? WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX;
  const maxVisibleCandidates = [
    options?.maxVisibleRooms,
    options?.pngTileMaxVisibleRooms,
    options?.terrainCanvasMaxVisibleRooms,
  ].filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const maxVisibleRooms =
    maxVisibleCandidates.length > 0
      ? Math.min(...maxVisibleCandidates)
      : WORLD_OVERVIEW_MAX_VISIBLE_ROOMS;

  const isOverview = cellPx < overviewThresholdPx || visibleRoomCount > maxVisibleRooms;
  const allowTerrain = !isOverview;
  return {
    isOverview,
    allowRemotePngTiles: allowTerrain,
    allowTerrainCanvas: allowTerrain,
  };
}

export interface SeamlessCamera {
  /** Screen X (CSS px / pt) of continuous world origin wx = 0 */
  offsetX: number;
  /** Screen Y (CSS px / pt) of continuous world origin wy = 0 */
  offsetY: number;
  /** Rendered CSS px / pt size of 1 room cell */
  cellPx: number;
}

export interface SeamlessViewport {
  width: number;
  height: number;
}

export interface SeamlessPoint {
  x: number;
  y: number;
}

export interface SeamlessRoomScreenRect {
  wx: number;
  wy: number;
  roomName: string;
  x: number;
  y: number;
  width: number;
  height: number;
  tilePx: number;
}

export interface FitRoomCameraOptions {
  padding?: number;
  minCellPx?: number;
  maxCellPx?: number;
}

export interface ViewportCenterWorld {
  worldX: number;
  worldY: number;
  wx: number;
  wy: number;
  roomName: string;
}

export interface ResolveSeamlessZoomFocusParams {
  currentFocusRoom: string | null;
  camera: SeamlessCamera;
  viewport: SeamlessViewport;
  bounds: WorldBounds;
  enterThreshold?: number;
  exitThreshold?: number;
  switchMarginRatio?: number;
}

export interface WorldRoomHit {
  wx: number;
  wy: number;
  roomName: string;
}

export interface RoomTileHit {
  x: number;
  y: number;
}

export interface ClipPathInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
  isVisible: boolean;
  css: string;
}

export interface SeamlessVisibleWindow {
  startWx: number;
  endWx: number;
  startWy: number;
  endWy: number;
  cols: number;
  rows: number;
  rooms: string[];
  cells: VisibleRoomCell[];
  lod: MapLodLevel;
  cellPx: number;
  wantTerrainTiles?: boolean;
}

export type SeamlessDisplayMode = WorldMapDisplayMode
  | (string & {});

export interface SeamlessInitWorldPayload {
  shard: string;
  bounds: WorldBounds;
  serverUrl?: string;
  authMode?: 'live' | 'demo' | 'unauthenticated';
  currentUserId: string | null;
  displayMode: SeamlessDisplayMode;
  initialFocusRoom?: string;
  initialCellPx?: number;
  tileBaseUrl?: string | null;
  managedTileCache?: boolean;
  isDark?: boolean;
  showDecorations?: boolean;
  showPlayerUnits?: boolean;
  unitsColorMode?: WorldMapUnitsColorMode;
  showMapVisuals?: boolean;
  showZones?: boolean;
  highlightMode?: WorldMapHighlightMode;
  /** @deprecated Legacy flag preserved for bridge compatibility */
  highlightClaimableRooms?: boolean;
  mapVisual?: string | null;
  maxDpr?: RoomDprCap;
}

export interface SeamlessWorldRoomData extends Partial<Omit<MapRoomStat, 'metrics' | 'loadedModes'>> {
  roomName?: string;
  metrics?: Partial<Record<string, number>>;
  loadedModes?: Partial<Record<string, boolean>>;
  statValue?: number;
  claimable?: boolean;
}

export interface SeamlessWorldUserData {
  id?: string;
  _id?: string;
  username: string;
  color?: string | number | null;
  badge?: MapRoomUser['badge'];
  badgeDataUri?: string;
}

export interface SeamlessUpdateWorldDataPayload {
  serverUrl?: string;
  authMode?: 'live' | 'demo' | 'unauthenticated';
  shard?: string;
  bounds?: WorldBounds;
  displayMode?: SeamlessDisplayMode;
  shardClock?: import('./world-map-stats.ts').ShardClock | null;
  compactStyle?: import('./format.ts').CompactNumberStyle;
  statsMax?: number | Partial<Record<string, number>>;
  selectedRoomName?: string | null;
  rooms?: Record<string, MapRoomStat | SeamlessWorldRoomData>;
  users?: Record<string, MapRoomUser | SeamlessWorldUserData>;
  terrains?: Record<string, string>;
  roomMap2?: Record<string, RoomMap2Data>;
  badges?: Record<string, string>;
  tileDataUris?: Record<string, string>;
  resetServerData?: boolean;
  resetShardData?: boolean;
  resetTileCache?: boolean;
  managedTileCache?: boolean;
  currentUserId?: string | null;
  tileBaseUrl?: string | null;
  isDark?: boolean;
  showDecorations?: boolean;
  showPlayerUnits?: boolean;
  unitsColorMode?: WorldMapUnitsColorMode;
  showMapVisuals?: boolean;
  showZones?: boolean;
  highlightMode?: WorldMapHighlightMode;
  /** @deprecated Legacy flag preserved for bridge compatibility */
  highlightClaimableRooms?: boolean;
  mapVisual?: string | null;
  maxDpr?: RoomDprCap;
}

export type SeamlessWorldCameraCommand =
  | {action: 'focusRoom'; roomName: string; cellPx?: number; animate?: boolean}
  | {action: 'fitLiveRoom'; roomName: string; animate?: boolean}
  | {action: 'exitLiveToWorld'; targetCellPx?: number; animate?: boolean}
  | {action: 'zoomBy'; factor: number; animate?: boolean};

export interface SeamlessPauseLiveStagePayload {
  reason?: string;
}

export type SeamlessFocusChangeReason = 'zoom' | 'pan' | 'command' | 'shard';

export type SeamlessWorldInboundMessage =
  | {type: 'initWorld'; payload: SeamlessInitWorldPayload}
  | {type: 'updateWorldData'; payload: SeamlessUpdateWorldDataPayload}
  | {type: 'worldCameraCommand'; payload: SeamlessWorldCameraCommand}
  | {type: 'pauseLiveStage'; payload?: SeamlessPauseLiveStagePayload};

export type SeamlessWorldOutboundMessage =
  | {type: 'worldReady'}
  | {
      type: 'visibleWindowChanged';
      startWx: number;
      endWx: number;
      startWy: number;
      endWy: number;
      cols: number;
      rows: number;
      rooms: string[];
      lod: MapLodLevel;
      cellPx: number;
      wantTerrainTiles?: boolean;
    }
  | {
      type: 'seamlessFocusChanged';
      focusId?: number;
      focusedRoom: string | null;
      shard: string;
      cellPx: number;
      reason: SeamlessFocusChangeReason;
    }
  | {type: 'worldRoomTap'; roomName: string; wx: number; wy: number}
  | {type: 'worldRoomDoubleTap'; roomName: string; wx: number; wy: number}
  | {type: 'tileImageError'; roomName: string; shard?: string};

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function resolveRoomCoords(
  roomNameOrCoords: string | {wx: number; wy: number},
): {wx: number; wy: number; roomName: string} | null {
  if (typeof roomNameOrCoords === 'string') {
    const parsed = parseRoomName(roomNameOrCoords);
    if (!parsed) return null;
    return {wx: parsed.wx, wy: parsed.wy, roomName: parsed.roomName};
  }
  if (
    roomNameOrCoords &&
    Number.isFinite(roomNameOrCoords.wx) &&
    Number.isFinite(roomNameOrCoords.wy)
  ) {
    const wx = Math.trunc(roomNameOrCoords.wx);
    const wy = Math.trunc(roomNameOrCoords.wy);
    return {wx, wy, roomName: formatRoomName(wx, wy)};
  }
  return null;
}

/**
 * Clamps cellPx into [SEAMLESS_MIN_CELL_PX, SEAMLESS_MAX_CELL_PX] and bounds camera pan
 * so the world never slides off-screen while allowing unrestricted corner-to-corner
 * inspection of any 50x50 room even at SEAMLESS_MAX_CELL_PX.
 */
export function clampSeamlessCamera(
  camera: SeamlessCamera,
  viewport: SeamlessViewport,
  bounds: WorldBounds,
): SeamlessCamera {
  const safeCellPx = clampNumber(
    Number.isFinite(camera.cellPx) ? camera.cellPx : SEAMLESS_DEFAULT_CELL_PX,
    SEAMLESS_MIN_CELL_PX,
    SEAMLESS_MAX_CELL_PX,
  );
  const safeW = Math.max(1, Number.isFinite(viewport.width) ? viewport.width : 375);
  const safeH = Math.max(1, Number.isFinite(viewport.height) ? viewport.height : 667);

  const worldCols = Math.max(1, bounds.maxWx - bounds.minWx + 1);
  const worldRows = Math.max(1, bounds.maxWy - bounds.minWy + 1);
  const worldWidthPx = worldCols * safeCellPx;
  const worldHeightPx = worldRows * safeCellPx;

  let offsetX = Number.isFinite(camera.offsetX) ? camera.offsetX : 0;
  let offsetY = Number.isFinite(camera.offsetY) ? camera.offsetY : 0;

  if (worldWidthPx <= safeW) {
    offsetX = (safeW - worldWidthPx) / 2 - bounds.minWx * safeCellPx;
  } else {
    const marginX = Math.min(safeW * 0.35, safeCellPx);
    const maxOffsetX = -bounds.minWx * safeCellPx + marginX;
    const minOffsetX = safeW - (bounds.maxWx + 1) * safeCellPx - marginX;
    offsetX = clampNumber(offsetX, minOffsetX, maxOffsetX);
  }

  if (worldHeightPx <= safeH) {
    offsetY = (safeH - worldHeightPx) / 2 - bounds.minWy * safeCellPx;
  } else {
    const marginY = Math.min(safeH * 0.35, safeCellPx);
    const maxOffsetY = -bounds.minWy * safeCellPx + marginY;
    const minOffsetY = safeH - (bounds.maxWy + 1) * safeCellPx - marginY;
    offsetY = clampNumber(offsetY, minOffsetY, maxOffsetY);
  }

  return {
    offsetX,
    offsetY,
    cellPx: safeCellPx,
  };
}

/**
 * Computes a room's exact screen-space rectangle and tile size for the given seamless camera.
 */
export function computeRoomScreenRect(
  roomNameOrCoords: string | {wx: number; wy: number},
  camera: SeamlessCamera,
): SeamlessRoomScreenRect | null {
  if (!Number.isFinite(camera.cellPx) || camera.cellPx <= 0) return null;
  const coords = resolveRoomCoords(roomNameOrCoords);
  if (!coords) return null;

  const cellPx = camera.cellPx;
  return {
    wx: coords.wx,
    wy: coords.wy,
    roomName: coords.roomName,
    x: camera.offsetX + coords.wx * cellPx,
    y: camera.offsetY + coords.wy * cellPx,
    width: cellPx,
    height: cellPx,
    tilePx: cellPx / 50,
  };
}

/**
 * Computes a camera that centers the target room to fit inside the viewport
 * while guaranteeing cellPx >= SEAMLESS_LIVE_ENTER_CELL_PX (unless overridden).
 */
export function computeFitRoomCamera(
  roomNameOrCoords: string | {wx: number; wy: number},
  viewport: SeamlessViewport,
  options?: FitRoomCameraOptions,
): SeamlessCamera | null {
  const coords = resolveRoomCoords(roomNameOrCoords);
  if (!coords) return null;

  const safeW = Math.max(120, Number.isFinite(viewport.width) ? viewport.width : 375);
  const safeH = Math.max(120, Number.isFinite(viewport.height) ? viewport.height : 667);
  const padding =
    options?.padding !== undefined && Number.isFinite(options.padding)
      ? Math.max(0, options.padding)
      : 12;
  const minCellPx =
    options?.minCellPx !== undefined && Number.isFinite(options.minCellPx)
      ? clampNumber(options.minCellPx, SEAMLESS_MIN_CELL_PX, SEAMLESS_MAX_CELL_PX)
      : SEAMLESS_LIVE_ENTER_CELL_PX;
  const maxCellPx =
    options?.maxCellPx !== undefined && Number.isFinite(options.maxCellPx)
      ? clampNumber(options.maxCellPx, minCellPx, SEAMLESS_MAX_CELL_PX)
      : SEAMLESS_MAX_CELL_PX;

  const availW = Math.max(60, safeW - padding * 2);
  const availH = Math.max(60, safeH - padding * 2);
  const rawCellPx = Math.floor(Math.min(availW, availH));
  const cellPx = clampNumber(rawCellPx, minCellPx, maxCellPx);

  return {
    offsetX: safeW / 2 - (coords.wx + 0.5) * cellPx,
    offsetY: safeH / 2 - (coords.wy + 0.5) * cellPx,
    cellPx,
  };
}

/**
 * Computes the continuous world coordinate and room at the viewport center.
 * Returns null if camera/viewport is invalid or the center falls outside world bounds.
 */
export function computeViewportCenterWorld(
  camera: SeamlessCamera,
  viewport: SeamlessViewport,
  bounds?: WorldBounds,
): ViewportCenterWorld | null {
  if (!Number.isFinite(camera.cellPx) || camera.cellPx <= 0) return null;
  if (!Number.isFinite(viewport.width) || !Number.isFinite(viewport.height)) return null;
  if (viewport.width <= 0 || viewport.height <= 0) return null;

  const worldX = (viewport.width / 2 - camera.offsetX) / camera.cellPx;
  const worldY = (viewport.height / 2 - camera.offsetY) / camera.cellPx;
  const wx = Math.floor(worldX);
  const wy = Math.floor(worldY);

  if (bounds && !isWithinWorldBounds(wx, wy, bounds)) {
    return null;
  }

  return {
    worldX,
    worldY,
    wx,
    wy,
    roomName: formatRoomName(wx, wy),
  };
}

/**
 * Hysteresis-based focus resolver for seamless world <-> live room transitions:
 * - Unfocused + cellPx >= enterThreshold -> lock onto viewport center room (if in bounds)
 * - Focused + cellPx < exitThreshold -> null (exit live room)
 * - Focused + cellPx >= exitThreshold -> switch only when viewport center crosses
 *   current room boundary by >= switchMarginRatio and the new room is within bounds.
 */
export function resolveSeamlessZoomFocus(params: ResolveSeamlessZoomFocusParams): string | null {
  const {
    camera,
    viewport,
    bounds,
    enterThreshold = SEAMLESS_LIVE_ENTER_CELL_PX,
    exitThreshold = SEAMLESS_LIVE_EXIT_CELL_PX,
    switchMarginRatio = SEAMLESS_SWITCH_MARGIN_RATIO,
  } = params;

  if (!Number.isFinite(camera.cellPx) || camera.cellPx <= 0) {
    return null;
  }

  const normalizedCurrent =
    typeof params.currentFocusRoom === 'string' && params.currentFocusRoom.trim()
      ? params.currentFocusRoom.trim().toUpperCase()
      : null;

  if (!normalizedCurrent) {
    if (camera.cellPx < enterThreshold) {
      return null;
    }
    const center = computeViewportCenterWorld(camera, viewport, bounds);
    return center ? center.roomName : null;
  }

  if (camera.cellPx < exitThreshold) {
    return null;
  }

  const center = computeViewportCenterWorld(camera, viewport, bounds);
  if (!center) {
    return normalizedCurrent;
  }
  if (center.roomName === normalizedCurrent) {
    return normalizedCurrent;
  }

  const currentCoords = parseRoomName(normalizedCurrent);
  if (!currentCoords) {
    return center.roomName;
  }

  const dxOut =
    center.worldX < currentCoords.wx
      ? currentCoords.wx - center.worldX
      : center.worldX > currentCoords.wx + 1
        ? center.worldX - (currentCoords.wx + 1)
        : 0;
  const dyOut =
    center.worldY < currentCoords.wy
      ? currentCoords.wy - center.worldY
      : center.worldY > currentCoords.wy + 1
        ? center.worldY - (currentCoords.wy + 1)
        : 0;

  if (Math.max(dxOut, dyOut) >= switchMarginRatio) {
    return center.roomName;
  }

  return normalizedCurrent;
}

/**
 * Maps a screen tap/click point to a world room coordinate within optional bounds.
 */
export function screenPointToWorldRoom(
  screenX: number,
  screenY: number,
  camera: SeamlessCamera,
  bounds?: WorldBounds,
): WorldRoomHit | null {
  if (!Number.isFinite(camera.cellPx) || camera.cellPx <= 0) return null;
  if (!Number.isFinite(screenX) || !Number.isFinite(screenY)) return null;

  const wx = Math.floor((screenX - camera.offsetX) / camera.cellPx);
  const wy = Math.floor((screenY - camera.offsetY) / camera.cellPx);
  if (bounds && !isWithinWorldBounds(wx, wy, bounds)) {
    return null;
  }

  return {
    wx,
    wy,
    roomName: formatRoomName(wx, wy),
  };
}

/**
 * Maps a screen point to a 0..49 tile inside the focused room rectangle,
 * returning null if the point falls outside the focused room.
 */
export function screenPointToRoomTile(
  screenX: number,
  screenY: number,
  focusedRoomRect: SeamlessRoomScreenRect | null | undefined,
): RoomTileHit | null {
  if (
    !focusedRoomRect ||
    !Number.isFinite(focusedRoomRect.tilePx) ||
    focusedRoomRect.tilePx <= 0 ||
    !Number.isFinite(screenX) ||
    !Number.isFinite(screenY)
  ) {
    return null;
  }

  const relX = screenX - focusedRoomRect.x;
  const relY = screenY - focusedRoomRect.y;
  if (
    relX < 0 ||
    relY < 0 ||
    relX >= focusedRoomRect.width ||
    relY >= focusedRoomRect.height
  ) {
    return null;
  }

  const x = Math.floor(relX / focusedRoomRect.tilePx);
  const y = Math.floor(relY / focusedRoomRect.tilePx);
  if (x < 0 || x > 49 || y < 0 || y > 49) {
    return null;
  }

  return {x, y};
}

/**
 * Anchor-locked two-finger pinch zoom camera math.
 * Keeps the world point under startCenter locked to currentCenter across continuous scaling.
 */
export function computePinchCamera(
  startCamera: SeamlessCamera,
  startCenter: SeamlessPoint,
  currentCenter: SeamlessPoint,
  scaleFactor: number,
  viewport: SeamlessViewport,
  bounds: WorldBounds,
): SeamlessCamera {
  const safeStartCell = clampNumber(
    Number.isFinite(startCamera.cellPx) && startCamera.cellPx > 0
      ? startCamera.cellPx
      : SEAMLESS_DEFAULT_CELL_PX,
    SEAMLESS_MIN_CELL_PX,
    SEAMLESS_MAX_CELL_PX,
  );
  const safeFactor = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  const nextCellPx = clampNumber(
    safeStartCell * safeFactor,
    SEAMLESS_MIN_CELL_PX,
    SEAMLESS_MAX_CELL_PX,
  );

  const worldAnchorX = (startCenter.x - startCamera.offsetX) / safeStartCell;
  const worldAnchorY = (startCenter.y - startCamera.offsetY) / safeStartCell;

  const offsetX = currentCenter.x - worldAnchorX * nextCellPx;
  const offsetY = currentCenter.y - worldAnchorY * nextCellPx;

  return clampSeamlessCamera({offsetX, offsetY, cellPx: nextCellPx}, viewport, bounds);
}

/**
 * Computes CSS clip-path inset(top right bottom left) for clamping the WebGL live stage
 * tightly to the focused room rectangle inside the viewport.
 */
export function computeClipPathInsets(
  roomRect: SeamlessRoomScreenRect | null | undefined,
  viewport: SeamlessViewport,
): ClipPathInsets {
  const safeW = Number.isFinite(viewport.width) ? viewport.width : 0;
  const safeH = Number.isFinite(viewport.height) ? viewport.height : 0;

  if (
    !roomRect ||
    safeW <= 0 ||
    safeH <= 0 ||
    !Number.isFinite(roomRect.width) ||
    !Number.isFinite(roomRect.height) ||
    roomRect.width <= 0 ||
    roomRect.height <= 0
  ) {
    return {
      top: safeH / 2,
      right: safeW / 2,
      bottom: safeH / 2,
      left: safeW / 2,
      isVisible: false,
      css: 'inset(50%)',
    };
  }

  const left = Math.max(0, roomRect.x);
  const top = Math.max(0, roomRect.y);
  const right = Math.max(0, safeW - (roomRect.x + roomRect.width));
  const bottom = Math.max(0, safeH - (roomRect.y + roomRect.height));

  if (left + right >= safeW || top + bottom >= safeH) {
    return {
      top,
      right,
      bottom,
      left,
      isVisible: false,
      css: 'inset(50%)',
    };
  }

  return {
    top,
    right,
    bottom,
    left,
    isVisible: true,
    css: `inset(${top.toFixed(2)}px ${right.toFixed(2)}px ${bottom.toFixed(2)}px ${left.toFixed(2)}px)`,
  };
}

/**
 * Returns true when a room's projected screen rectangle completely covers the
 * entire viewport with an optional safety margin (in CSS px) on every edge so
 * sub-pixel rounding never exposes an unpainted seam when culling the world layer.
 */
export function isRoomRectCoveringViewport(
  rect: Pick<SeamlessRoomScreenRect, 'x' | 'y' | 'width' | 'height'> | null | undefined,
  viewport: SeamlessViewport | null | undefined,
  marginPx = 1,
): boolean {
  if (!rect || !viewport) return false;
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height)
  ) {
    return false;
  }
  if (rect.width <= 0 || rect.height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return false;
  }

  const safeMargin = Number.isFinite(marginPx) ? Math.max(0, marginPx) : 1;
  return (
    rect.x <= -safeMargin &&
    rect.y <= -safeMargin &&
    rect.x + rect.width >= viewport.width + safeMargin &&
    rect.y + rect.height >= viewport.height + safeMargin
  );
}

/**
 * Builds a deduplication signature for visibleWindowChanged notifications based
 * on room grid bounds, LOD level, and optional terrain-tile demand state (omitting
 * continuous cellPx so pinch-zooming inside the same window and LOD tiers does not flood RN).
 */
export function buildVisibleWindowSignature(
  window: Pick<
    SeamlessVisibleWindow,
    'startWx' | 'endWx' | 'startWy' | 'endWy' | 'lod' | 'wantTerrainTiles'
  >,
): string {
  const base = `${window.startWx}:${window.endWx}:${window.startWy}:${window.endWy}:${window.lod}`;
  if (typeof window.wantTerrainTiles === 'boolean') {
    return `${base}:${window.wantTerrainTiles ? 'tiles' : 'no-tiles'}`;
  }
  return base;
}

/**
 * Computes the visible room window across the full seamless zoom range [16..2500].
 */
export function computeSeamlessVisibleWindow(
  viewport: SeamlessViewport,
  camera: SeamlessCamera,
  bounds: WorldBounds,
  overscan = 1,
): SeamlessVisibleWindow {
  const safeCellPx = clampNumber(
    Number.isFinite(camera.cellPx) && camera.cellPx > 0
      ? camera.cellPx
      : SEAMLESS_DEFAULT_CELL_PX,
    SEAMLESS_MIN_CELL_PX,
    SEAMLESS_MAX_CELL_PX,
  );
  const safeOverscan = Math.max(0, Math.min(4, Math.floor(overscan)));
  const lod = resolveMapLod(safeCellPx);

  if (viewport.width <= 0 || viewport.height <= 0) {
    return {
      startWx: bounds.minWx,
      endWx: bounds.minWx - 1,
      startWy: bounds.minWy,
      endWy: bounds.minWy - 1,
      cols: 0,
      rows: 0,
      rooms: [],
      cells: [],
      lod,
      cellPx: safeCellPx,
      wantTerrainTiles: false,
    };
  }

  const rawStartWx = Math.floor(-camera.offsetX / safeCellPx) - safeOverscan;
  const rawEndWx = Math.floor((viewport.width - camera.offsetX) / safeCellPx) + safeOverscan;
  const rawStartWy = Math.floor(-camera.offsetY / safeCellPx) - safeOverscan;
  const rawEndWy = Math.floor((viewport.height - camera.offsetY) / safeCellPx) + safeOverscan;

  const startWx = Math.max(bounds.minWx, rawStartWx);
  const endWx = Math.min(bounds.maxWx, rawEndWx);
  const startWy = Math.max(bounds.minWy, rawStartWy);
  const endWy = Math.min(bounds.maxWy, rawEndWy);

  if (startWx > endWx || startWy > endWy) {
    return {
      startWx,
      endWx,
      startWy,
      endWy,
      cols: 0,
      rows: 0,
      rooms: [],
      cells: [],
      lod,
      cellPx: safeCellPx,
      wantTerrainTiles: false,
    };
  }

  const cols = endWx - startWx + 1;
  const rows = endWy - startWy + 1;
  const rooms: string[] = [];
  const cells: VisibleRoomCell[] = [];
  let onScreenCount = 0;

  for (let wy = startWy; wy <= endWy; wy++) {
    for (let wx = startWx; wx <= endWx; wx++) {
      const roomName = formatRoomName(wx, wy);
      rooms.push(roomName);
      cells.push({
        wx,
        wy,
        roomName,
        sectorKind: classifyRoomSector(wx, wy),
      });
      const rx = camera.offsetX + wx * safeCellPx;
      const ry = camera.offsetY + wy * safeCellPx;
      if (
        rx + safeCellPx >= -2 &&
        rx <= viewport.width + 2 &&
        ry + safeCellPx >= -2 &&
        ry <= viewport.height + 2
      ) {
        onScreenCount += 1;
      }
    }
  }

  const lodDecision = resolveWorldMapLod(safeCellPx, onScreenCount);
  const wantTerrainTiles = onScreenCount > 0 && !lodDecision.isOverview;

  return {
    startWx,
    endWx,
    startWy,
    endWy,
    cols,
    rows,
    rooms,
    cells,
    lod,
    cellPx: safeCellPx,
    wantTerrainTiles,
  };
}
