import {parseRoomName} from './world-coords.ts';

export const MAP_VISUAL_MAX_BYTES = 512 * 1024;
export const MAP_VISUAL_MAX_LINE_LENGTH = 32 * 1024;
export const MAP_VISUAL_MAX_ITEMS = 2000;

export type MapVisualLineStyle = 'dashed' | 'dotted' | undefined;
export type MapVisualTextAlign = 'left' | 'center' | 'right';

export interface MapVisualWorldPoint {
  /** Continuous world X coordinate: wx + x / 50 */
  x: number;
  /** Continuous world Y coordinate: wy + y / 50 */
  y: number;
}

export interface MapVisualWorldBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface MapVisualLineStyleOptions {
  width: number;
  color: string;
  opacity: number;
  lineStyle: MapVisualLineStyle;
}

export interface MapVisualCircleStyleOptions {
  radius: number;
  fill: string | null;
  opacity: number;
  stroke: string | null;
  strokeWidth: number;
  lineStyle: MapVisualLineStyle;
}

export interface MapVisualRectStyleOptions {
  fill: string | null;
  opacity: number;
  stroke: string | null;
  strokeWidth: number;
  lineStyle: MapVisualLineStyle;
}

export interface MapVisualPolyStyleOptions {
  fill: string | null;
  opacity: number;
  stroke: string | null;
  strokeWidth: number;
  lineStyle: MapVisualLineStyle;
}

export interface MapVisualTextStyleOptions {
  color: string;
  fontFamily: string;
  fontSize: number;
  fontStyle: string;
  fontVariant: string;
  stroke: string | null;
  strokeWidth: number;
  backgroundColor: string | null;
  backgroundPadding: number;
  align: MapVisualTextAlign;
  opacity: number;
}

export interface MapVisualLinePrimitive {
  type: 'l';
  p1: MapVisualWorldPoint;
  p2: MapVisualWorldPoint;
  style: MapVisualLineStyleOptions;
  bounds: MapVisualWorldBounds;
}

export interface MapVisualCirclePrimitive {
  type: 'c';
  center: MapVisualWorldPoint;
  /** Radius in Screeps room tiles (1 room = 50 tiles) */
  radius: number;
  style: MapVisualCircleStyleOptions;
  bounds: MapVisualWorldBounds;
}

export interface MapVisualRectPrimitive {
  type: 'r';
  /** Top-left world coordinate after normalizing negative width/height */
  x: number;
  y: number;
  /** Width in continuous world room units (w / 50) */
  width: number;
  /** Height in continuous world room units (h / 50) */
  height: number;
  style: MapVisualRectStyleOptions;
  bounds: MapVisualWorldBounds;
}

export interface MapVisualPolyPrimitive {
  type: 'p';
  points: MapVisualWorldPoint[];
  style: MapVisualPolyStyleOptions;
  bounds: MapVisualWorldBounds;
}

export interface MapVisualTextPrimitive {
  type: 't';
  text: string;
  pos: MapVisualWorldPoint;
  style: MapVisualTextStyleOptions;
  bounds: MapVisualWorldBounds;
}

export type MapVisualPrimitive =
  | MapVisualLinePrimitive
  | MapVisualCirclePrimitive
  | MapVisualRectPrimitive
  | MapVisualPolyPrimitive
  | MapVisualTextPrimitive;

export interface ParseMapVisualOptions {
  maxBytes?: number;
  maxLineLength?: number;
  maxItems?: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumberOr(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return fallback;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function positiveNumberOr(value: unknown, fallback: number): number {
  const num = finiteNumberOr(value, fallback);
  return num > 0 ? num : fallback;
}

function clampOpacity(value: unknown, fallback = 0.5): number {
  const num = finiteNumberOr(value, fallback);
  if (num < 0) return 0;
  if (num > 1) return 1;
  return num;
}

function parseLineStyle(value: unknown): MapVisualLineStyle {
  if (value === 'dashed' || value === 'dotted') {
    return value;
  }
  return undefined;
}

function parseTextAlign(value: unknown): MapVisualTextAlign {
  if (value === 'left' || value === 'right' || value === 'center') {
    return value;
  }
  return 'center';
}

function parseOptionalColor(value: unknown, defaultColor: string | null): string | null {
  if (value === undefined) return defaultColor;
  if (value === null) return null;
  if (typeof value !== 'string') return defaultColor;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === 'transparent' || trimmed.toLowerCase() === 'none') {
    return null;
  }
  return trimmed;
}

function parseFontToken(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed || fallback;
}

/**
 * Formats the official Screeps WebSocket channel for `Game.map.visual`.
 * Uses `mapVisual:<userId>/<shard>` on multi-shard servers, falling back to
 * `mapVisual:<userId>` when `shard` is empty (single-shard private servers).
 */
export function formatMapVisualChannel(userId: string, shard?: string | null): string {
  const cleanUser = String(userId ?? '').trim();
  if (!cleanUser) return '';
  const cleanShard = typeof shard === 'string' ? shard.trim() : '';
  return cleanShard ? `mapVisual:${cleanUser}/${cleanShard}` : `mapVisual:${cleanUser}`;
}

/**
 * Maps a Screeps room-local coordinate `(x, y, roomName)` (0..50 tile space)
 * into continuous world coordinates `(wx + x / 50, wy + y / 50)`.
 */
export function roomPosToWorldPoint(
  rawX: unknown,
  rawY: unknown,
  rawRoomName: unknown,
): MapVisualWorldPoint | null {
  if (typeof rawRoomName !== 'string') return null;
  const parsed = parseRoomName(rawRoomName);
  if (!parsed) return null;

  if (
    rawX === null ||
    rawX === undefined ||
    rawX === '' ||
    typeof rawX === 'boolean' ||
    rawY === null ||
    rawY === undefined ||
    rawY === '' ||
    typeof rawY === 'boolean'
  ) {
    return null;
  }

  const x = Number(rawX);
  const y = Number(rawY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  return {
    x: parsed.wx + x / 50,
    y: parsed.wy + y / 50,
  };
}

function parsePolyPoint(raw: unknown): MapVisualWorldPoint | null {
  if (!isPlainObject(raw)) return null;
  const roomName = typeof raw.n === 'string' ? raw.n : raw.roomName;
  return roomPosToWorldPoint(raw.x, raw.y, roomName);
}

/**
 * Parses an official Screeps `Game.map.visual.export()` NDJSON payload into
 * typed, world-projected primitives with precomputed AABB bounds for fast viewport culling.
 *
 * Gracefully handles `null`/empty frames, malformed JSON lines, invalid room names,
 * and oversized frames/lines without throwing.
 */
export function parseMapVisualData(
  raw: string | null | undefined,
  options?: ParseMapVisualOptions,
): MapVisualPrimitive[] {
  if (typeof raw !== 'string' || !raw.trim()) {
    return [];
  }

  const maxBytes = Math.max(1024, Math.floor(options?.maxBytes ?? MAP_VISUAL_MAX_BYTES));
  const maxLineLength = Math.max(256, Math.floor(options?.maxLineLength ?? MAP_VISUAL_MAX_LINE_LENGTH));
  const maxItems = Math.max(1, Math.floor(options?.maxItems ?? MAP_VISUAL_MAX_ITEMS));

  let source = raw;
  if (source.length > maxBytes) {
    const cutIdx = source.lastIndexOf('\n', maxBytes);
    source = cutIdx > 0 ? source.slice(0, cutIdx) : source.slice(0, maxBytes);
  }

  const lines = source.split('\n');
  const primitives: MapVisualPrimitive[] = [];

  for (let i = 0; i < lines.length && primitives.length < maxItems; i++) {
    const line = lines[i].trim();
    if (!line || line.length > maxLineLength) continue;

    let item: unknown;
    try {
      item = JSON.parse(line);
    } catch {
      continue;
    }

    if (!isPlainObject(item) || typeof item.t !== 'string') continue;
    const s = isPlainObject(item.s) ? item.s : {};

    switch (item.t) {
      case 'l': {
        const p1 = roomPosToWorldPoint(item.x1, item.y1, item.n1);
        const p2 = roomPosToWorldPoint(item.x2, item.y2, item.n2);
        if (!p1 || !p2) continue;

        const opacity = clampOpacity(s.opacity, 0.5);
        if (opacity <= 0) continue;

        const width = positiveNumberOr(s.width, 0.5);
        const color = parseOptionalColor(s.color, '#ffffff');
        if (!color) continue;

        const pad = width / 50;
        primitives.push({
          type: 'l',
          p1,
          p2,
          style: {
            width,
            color,
            opacity,
            lineStyle: parseLineStyle(s.lineStyle),
          },
          bounds: {
            minX: Math.min(p1.x, p2.x) - pad,
            minY: Math.min(p1.y, p2.y) - pad,
            maxX: Math.max(p1.x, p2.x) + pad,
            maxY: Math.max(p1.y, p2.y) + pad,
          },
        });
        break;
      }

      case 'c': {
        const center = roomPosToWorldPoint(item.x, item.y, item.n);
        if (!center) continue;

        const opacity = clampOpacity(s.opacity, 0.5);
        if (opacity <= 0) continue;

        const radius = positiveNumberOr(s.radius !== undefined ? s.radius : item.r, 10);
        const fill = parseOptionalColor(s.fill, '#ffffff');
        const stroke = parseOptionalColor(s.stroke, null);
        const strokeWidth = Math.max(0, finiteNumberOr(s.strokeWidth, 0.5));
        if (!fill && (!stroke || strokeWidth <= 0)) continue;

        const rWorld = (radius + strokeWidth) / 50;
        primitives.push({
          type: 'c',
          center,
          radius,
          style: {
            radius,
            fill,
            opacity,
            stroke,
            strokeWidth,
            lineStyle: parseLineStyle(s.lineStyle),
          },
          bounds: {
            minX: center.x - rWorld,
            minY: center.y - rWorld,
            maxX: center.x + rWorld,
            maxY: center.y + rWorld,
          },
        });
        break;
      }

      case 'r': {
        const origin = roomPosToWorldPoint(item.x, item.y, item.n);
        if (!origin) continue;

        const rawW = finiteNumberOr(item.w, Number.NaN);
        const rawH = finiteNumberOr(item.h, Number.NaN);
        if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW === 0 || rawH === 0) {
          continue;
        }

        const opacity = clampOpacity(s.opacity, 0.5);
        if (opacity <= 0) continue;

        const fill = parseOptionalColor(s.fill, '#ffffff');
        const stroke = parseOptionalColor(s.stroke, null);
        const strokeWidth = Math.max(0, finiteNumberOr(s.strokeWidth, 0.5));
        if (!fill && (!stroke || strokeWidth <= 0)) continue;

        const worldW = rawW / 50;
        const worldH = rawH / 50;
        const rx = worldW < 0 ? origin.x + worldW : origin.x;
        const ry = worldH < 0 ? origin.y + worldH : origin.y;
        const absW = Math.abs(worldW);
        const absH = Math.abs(worldH);
        const pad = strokeWidth / 50;

        primitives.push({
          type: 'r',
          x: rx,
          y: ry,
          width: absW,
          height: absH,
          style: {
            fill,
            opacity,
            stroke,
            strokeWidth,
            lineStyle: parseLineStyle(s.lineStyle),
          },
          bounds: {
            minX: rx - pad,
            minY: ry - pad,
            maxX: rx + absW + pad,
            maxY: ry + absH + pad,
          },
        });
        break;
      }

      case 'p': {
        if (!Array.isArray(item.points) || item.points.length < 2) continue;

        const opacity = clampOpacity(s.opacity, 0.5);
        if (opacity <= 0) continue;

        const points: MapVisualWorldPoint[] = [];
        let minX = Number.POSITIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;

        for (let j = 0; j < item.points.length; j++) {
          const pt = parsePolyPoint(item.points[j]);
          if (!pt) continue;
          points.push(pt);
          if (pt.x < minX) minX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y > maxY) maxY = pt.y;
        }
        if (points.length < 2) continue;

        const fill = parseOptionalColor(s.fill, null);
        const stroke = parseOptionalColor(s.stroke, '#ffffff');
        const strokeWidth = Math.max(0, finiteNumberOr(s.strokeWidth, 0.5));
        if (!fill && (!stroke || strokeWidth <= 0)) continue;

        const pad = strokeWidth / 50;
        primitives.push({
          type: 'p',
          points,
          style: {
            fill,
            opacity,
            stroke,
            strokeWidth,
            lineStyle: parseLineStyle(s.lineStyle),
          },
          bounds: {
            minX: minX - pad,
            minY: minY - pad,
            maxX: maxX + pad,
            maxY: maxY + pad,
          },
        });
        break;
      }

      case 't': {
        if (typeof item.text !== 'string' || !item.text) continue;
        const pos = roomPosToWorldPoint(item.x, item.y, item.n);
        if (!pos) continue;

        const opacity = clampOpacity(s.opacity, 0.5);
        if (opacity <= 0) continue;

        const color = parseOptionalColor(s.color, '#ffffff') ?? '#ffffff';
        const fontFamily = parseFontToken(s.fontFamily, 'sans-serif');
        const fontSize = positiveNumberOr(s.fontSize, 10);
        const fontStyle = parseFontToken(s.fontStyle, 'normal');
        const fontVariant = parseFontToken(s.fontVariant, 'normal');
        const stroke = parseOptionalColor(s.stroke, null);
        const strokeWidth = Math.max(0, finiteNumberOr(s.strokeWidth, 0.15));
        const backgroundColor = parseOptionalColor(s.backgroundColor, null);
        const backgroundPadding = Math.max(0, finiteNumberOr(s.backgroundPadding, 2));
        const align = parseTextAlign(s.align);

        // Conservative world-space bounds estimate for text viewport culling
        const estHalfH = (fontSize * 0.8 + backgroundPadding) / 50;
        const estW = (item.text.length * fontSize * 0.7 + backgroundPadding * 2) / 50;
        const minX = align === 'left' ? pos.x - backgroundPadding / 50 : align === 'right' ? pos.x - estW : pos.x - estW / 2;
        const maxX = align === 'right' ? pos.x + backgroundPadding / 50 : align === 'left' ? pos.x + estW : pos.x + estW / 2;

        primitives.push({
          type: 't',
          text: item.text,
          pos,
          style: {
            color,
            fontFamily,
            fontSize,
            fontStyle,
            fontVariant,
            stroke,
            strokeWidth,
            backgroundColor,
            backgroundPadding,
            align,
            opacity,
          },
          bounds: {
            minX,
            minY: pos.y - estHalfH,
            maxX,
            maxY: pos.y + estHalfH,
          },
        });
        break;
      }

      default:
        break;
    }
  }

  return primitives;
}
