import {isValidRoomName, VALID_ROOM_NAME_RE} from './screeps-routing.ts';

export interface ParsedRoomCoords {
  roomName: string;
  wx: number;
  wy: number;
  xDir: 'E' | 'W';
  xNum: number;
  yDir: 'N' | 'S';
  yNum: number;
}

export interface WorldBounds {
  width: number;
  height: number;
  minWx: number;
  maxWx: number;
  minWy: number;
  maxWy: number;
}

export type RoomSectorKind = 'highway' | 'center' | 'sk' | 'normal';

export type MapLodLevel = 'detail' | 'standard' | 'overview';

export interface MapViewport {
  width: number;
  height: number;
}

export interface MapCamera {
  /** Screen X (pt) of world origin wx = 0 */
  tx: number;
  /** Screen Y (pt) of world origin wy = 0 */
  ty: number;
  /** Rendered pixel size (pt) of 1 room tile */
  scale: number;
}

export interface VisibleRoomCell {
  wx: number;
  wy: number;
  roomName: string;
  sectorKind: RoomSectorKind;
}

export interface VisibleRoomWindow {
  startWx: number;
  endWx: number;
  startWy: number;
  endWy: number;
  cols: number;
  rows: number;
  rooms: string[];
  cells: VisibleRoomCell[];
  lod: MapLodLevel;
  cellPx?: number;
}

export const DEFAULT_WORLD_SIZE = 122;
export const BASE_TILE_PX = 100;
export const MIN_TILE_SCALE = 24;
export const MAX_TILE_SCALE = 180;
export const DEFAULT_TILE_SCALE = 88;
export const MAP_STATS_MAX_BATCH_SIZE = 250;

export interface FixedWorldTransform {
  worldCols: number;
  worldRows: number;
  fixedWorldW: number;
  fixedWorldH: number;
  ratio: number;
  translateX: number;
  translateY: number;
}

/**
 * Pure projection from a MapCamera (tx, ty, scale) into a fixed-size world container transform.
 *
 * The world container has constant dimensions (worldCols * baseTilePx, worldRows * baseTilePx)
 * where each room tile is placed at constant local coordinates:
 *   left = (wx - bounds.minWx) * baseTilePx
 *   top  = (wy - bounds.minWy) * baseTilePx
 *
 * Under React Native's center-pivoted transform [{translateX}, {translateY}, {scale: ratio}],
 * any room corner (wx, wy) projects to exact screen coordinates (tx + wx * scale, ty + wy * scale).
 */
export function computeFixedWorldTransform(
  camera: MapCamera,
  bounds: WorldBounds,
  baseTilePx = BASE_TILE_PX,
): FixedWorldTransform {
  const safeBase = Number.isFinite(baseTilePx) && baseTilePx > 0 ? baseTilePx : BASE_TILE_PX;
  const worldCols = Math.max(1, bounds.maxWx - bounds.minWx + 1);
  const worldRows = Math.max(1, bounds.maxWy - bounds.minWy + 1);
  const fixedWorldW = worldCols * safeBase;
  const fixedWorldH = worldRows * safeBase;
  const ratio = camera.scale / safeBase;
  const translateX =
    camera.tx + bounds.minWx * camera.scale - (fixedWorldW / 2) * (1 - ratio);
  const translateY =
    camera.ty + bounds.minWy * camera.scale - (fixedWorldH / 2) * (1 - ratio);

  return {
    worldCols,
    worldRows,
    fixedWorldW,
    fixedWorldH,
    ratio,
    translateX,
    translateY,
  };
}

/**
 * Parse a Screeps room name (e.g. "W0N0", "E14S23") into continuous integer grid coordinates.
 *
 * Continuous axis mapping (no gap or duplication across 0):
 * - W1 -> -2, W0 -> -1, E0 -> 0, E1 -> 1
 * - N1 -> -2, N0 -> -1, S0 -> 0, S1 -> 1
 */
export function parseRoomName(roomName: string): ParsedRoomCoords | null {
  if (typeof roomName !== 'string') return null;
  const trimmed = roomName.trim().toUpperCase();
  const match = VALID_ROOM_NAME_RE.exec(trimmed);
  if (!match) return null;

  const xDir = match[1] as 'E' | 'W';
  const xNum = Number(match[2]);
  const yDir = match[3] as 'N' | 'S';
  const yNum = Number(match[4]);

  if (!Number.isSafeInteger(xNum) || !Number.isSafeInteger(yNum) || xNum < 0 || yNum < 0) {
    return null;
  }

  const wx = xDir === 'W' ? -xNum - 1 : xNum;
  const wy = yDir === 'N' ? -yNum - 1 : yNum;

  return {
    roomName: `${xDir}${xNum}${yDir}${yNum}`,
    wx,
    wy,
    xDir,
    xNum,
    yDir,
    yNum,
  };
}

export function formatWorldX(wx: number): string {
  const ix = Math.trunc(wx);
  return ix < 0 ? `W${-ix - 1}` : `E${ix}`;
}

export function formatWorldY(wy: number): string {
  const iy = Math.trunc(wy);
  return iy < 0 ? `N${-iy - 1}` : `S${iy}`;
}

export function formatRoomName(wx: number, wy: number): string {
  return `${formatWorldX(wx)}${formatWorldY(wy)}`;
}

export function worldCoordToAxisNumber(coord: number): number {
  const iv = Math.trunc(coord);
  return iv < 0 ? -iv - 1 : iv;
}

export function getWorldBoundsFromSize(
  width = DEFAULT_WORLD_SIZE,
  height = DEFAULT_WORLD_SIZE,
): WorldBounds {
  const safeW = Number.isFinite(width) && width >= 2 ? Math.round(width) : DEFAULT_WORLD_SIZE;
  const safeH = Number.isFinite(height) && height >= 2 ? Math.round(height) : DEFAULT_WORLD_SIZE;
  const minWx = -Math.floor(safeW / 2);
  const maxWx = safeW - 1 + minWx;
  const minWy = -Math.floor(safeH / 2);
  const maxWy = safeH - 1 + minWy;

  return {
    width: safeW,
    height: safeH,
    minWx,
    maxWx,
    minWy,
    maxWy,
  };
}

export function isWithinWorldBounds(wx: number, wy: number, bounds: WorldBounds): boolean {
  return wx >= bounds.minWx && wx <= bounds.maxWx && wy >= bounds.minWy && wy <= bounds.maxWy;
}

export function isHighwayRoom(wx: number, wy: number): boolean {
  const xNum = worldCoordToAxisNumber(wx);
  const yNum = worldCoordToAxisNumber(wy);
  return xNum % 10 === 0 || yNum % 10 === 0;
}

export function isCenterRoom(wx: number, wy: number): boolean {
  const xNum = worldCoordToAxisNumber(wx);
  const yNum = worldCoordToAxisNumber(wy);
  return xNum % 10 === 5 && yNum % 10 === 5;
}

export function isSourceKeeperRoom(wx: number, wy: number): boolean {
  const xNum = worldCoordToAxisNumber(wx);
  const yNum = worldCoordToAxisNumber(wy);
  const mx = xNum % 10;
  const my = yNum % 10;
  if (mx === 5 && my === 5) return false;
  return mx >= 4 && mx <= 6 && my >= 4 && my <= 6;
}

export function isCenterNineRoom(wx: number, wy: number): boolean {
  return isCenterRoom(wx, wy) || isSourceKeeperRoom(wx, wy);
}

export function classifyRoomSector(wx: number, wy: number): RoomSectorKind {
  if (isHighwayRoom(wx, wy)) return 'highway';
  if (isCenterRoom(wx, wy)) return 'center';
  if (isSourceKeeperRoom(wx, wy)) return 'sk';
  return 'normal';
}

export function resolveMapLod(scale: number): MapLodLevel {
  if (scale >= 72) return 'detail';
  if (scale >= 56) return 'standard';
  return 'overview';
}

export function computeCameraToCenterRoom(
  roomNameOrCoords: string | {wx: number; wy: number},
  viewport: MapViewport,
  scale = DEFAULT_TILE_SCALE,
): MapCamera | null {
  const coords =
    typeof roomNameOrCoords === 'string' ? parseRoomName(roomNameOrCoords) : roomNameOrCoords;
  if (!coords) return null;
  const safeScale = Math.max(MIN_TILE_SCALE, Math.min(MAX_TILE_SCALE, scale));
  return {
    tx: viewport.width / 2 - (coords.wx + 0.5) * safeScale,
    ty: viewport.height / 2 - (coords.wy + 0.5) * safeScale,
    scale: safeScale,
  };
}

export function screenPointToRoomCoords(
  screenX: number,
  screenY: number,
  camera: MapCamera,
  bounds?: WorldBounds,
): {wx: number; wy: number; roomName: string} | null {
  if (!Number.isFinite(camera.scale) || camera.scale <= 0) return null;
  const wx = Math.floor((screenX - camera.tx) / camera.scale);
  const wy = Math.floor((screenY - camera.ty) / camera.scale);
  if (bounds && !isWithinWorldBounds(wx, wy, bounds)) {
    return null;
  }
  return {
    wx,
    wy,
    roomName: formatRoomName(wx, wy),
  };
}

export function clampCameraToBounds(
  camera: MapCamera,
  viewport: MapViewport,
  bounds: WorldBounds,
  marginRooms = 1,
): MapCamera {
  const scale = Math.max(MIN_TILE_SCALE, Math.min(MAX_TILE_SCALE, camera.scale));
  const worldWidthPx = bounds.width * scale;
  const worldHeightPx = bounds.height * scale;
  const marginPx = marginRooms * scale;

  let tx = camera.tx;
  let ty = camera.ty;

  if (worldWidthPx <= viewport.width) {
    tx = (viewport.width - worldWidthPx) / 2 - bounds.minWx * scale;
  } else {
    const maxTx = -bounds.minWx * scale + marginPx;
    const minTx = viewport.width - (bounds.maxWx + 1) * scale - marginPx;
    tx = Math.max(minTx, Math.min(maxTx, tx));
  }

  if (worldHeightPx <= viewport.height) {
    ty = (viewport.height - worldHeightPx) / 2 - bounds.minWy * scale;
  } else {
    const maxTy = -bounds.minWy * scale + marginPx;
    const minTy = viewport.height - (bounds.maxWy + 1) * scale - marginPx;
    ty = Math.max(minTy, Math.min(maxTy, ty));
  }

  return {tx, ty, scale};
}

export function computeVisibleRoomWindow(
  viewport: MapViewport,
  camera: MapCamera,
  bounds: WorldBounds,
  overscan = 1,
): VisibleRoomWindow {
  const safeScale = Math.max(MIN_TILE_SCALE, Math.min(MAX_TILE_SCALE, camera.scale || DEFAULT_TILE_SCALE));
  const safeOverscan = Math.max(0, Math.min(4, Math.floor(overscan)));
  const lod = resolveMapLod(safeScale);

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
    };
  }

  const rawStartWx = Math.floor(-camera.tx / safeScale) - safeOverscan;
  const rawEndWx = Math.floor((viewport.width - camera.tx) / safeScale) + safeOverscan;
  const rawStartWy = Math.floor(-camera.ty / safeScale) - safeOverscan;
  const rawEndWy = Math.floor((viewport.height - camera.ty) / safeScale) + safeOverscan;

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
    };
  }

  const cols = endWx - startWx + 1;
  const rows = endWy - startWy + 1;
  const rooms: string[] = [];
  const cells: VisibleRoomCell[] = [];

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
    }
  }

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
  };
}

export function chunkRoomNames(
  rooms: readonly string[],
  maxPerBatch = MAP_STATS_MAX_BATCH_SIZE,
): string[][] {
  const limit = Math.max(1, Math.floor(maxPerBatch) || MAP_STATS_MAX_BATCH_SIZE);
  const seen = new Set<string>();
  const validRooms: string[] = [];

  for (const raw of rooms) {
    const normalized = String(raw ?? '').trim().toUpperCase();
    if (!isValidRoomName(normalized) || seen.has(normalized)) continue;
    seen.add(normalized);
    validRooms.push(normalized);
  }

  const chunks: string[][] = [];
  for (let i = 0; i < validRooms.length; i += limit) {
    chunks.push(validRooms.slice(i, i + limit));
  }
  return chunks;
}
