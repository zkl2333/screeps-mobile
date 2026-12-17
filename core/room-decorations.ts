import {estimateUtf8ByteLength, type PersistentCacheStorage} from './persistent-cache.ts';
import {isValidRoomName} from './screeps-routing.ts';

export const DECORATION_TEXTURE_CACHE_SCHEMA_VERSION = 2;
export const DECORATION_TEXTURE_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB per texture
export const DECORATION_TEXTURE_CACHE_MAX_ENTRIES = 80;
export const DECORATION_TEXTURE_CACHE_MAX_TOTAL_BYTES = 16 * 1024 * 1024; // 16 MiB total cache budget
export const DECORATION_TEXTURE_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
export const DECORATION_TEXTURE_NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const DECORATION_TEXTURE_DEFAULT_CONCURRENCY = 4;
export const DECORATION_TEXTURE_PERSIST_DEBOUNCE_MS = 500;

export const ROOM_DECORATIONS_METADATA_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const ROOM_DECORATIONS_METADATA_MAX_ENTRIES = 128;

export type RoomDecorationType =
  | 'landscape'
  | 'floorLandscape'
  | 'wallLandscape'
  | 'wallGraffiti'
  | 'creep'
  | 'object';

export type RoomDecorationAnimation = 'slow' | 'fast' | 'blink' | 'neon' | 'flash';

export type DecorationImageMime =
  | 'image/svg+xml'
  | 'image/png'
  | 'image/jpeg'
  | 'image/webp';

export interface RoomDecorationGraphic {
  url: string;
  color?: string;
  alpha?: string;
  visible?: string;
}

export interface RawRoomDecorationSpec {
  _id?: string;
  type?: string;
  graphics?: Array<Record<string, unknown>>;
  foregroundUrl?: string;
  floorForegroundUrl?: string;
  tileScale?: number | string;
  tiling?: boolean | string | number;
  objectType?: string;
  props?: Record<string, {default?: unknown; [key: string]: unknown}>;
  [key: string]: unknown;
}

export interface RawRoomDecorationItem {
  _id?: string;
  user?: string | number | null;
  active?: Record<string, unknown> | null;
  decoration?: RawRoomDecorationSpec | null;
  [key: string]: unknown;
}

export interface NormalizedRoomDecorationSpec {
  _id?: string;
  type: RoomDecorationType;
  graphics?: RoomDecorationGraphic[];
  foregroundUrl?: string;
  floorForegroundUrl?: string;
  tileScale?: number;
  tiling?: boolean;
  objectType?: string;
}

export interface NormalizedRoomDecorationItem {
  _id?: string;
  user?: string;
  decoration: NormalizedRoomDecorationSpec;
  // Floor / road / swamp landscape properties
  roadsColor?: string;
  roadsBrightness?: number;
  swampColor?: string;
  swampStrokeColor?: string;
  swampStrokeWidth?: number;
  floorBackgroundColor?: string;
  floorBackgroundBrightness?: number;
  floorForegroundColor?: string;
  floorForegroundBrightness?: number;
  floorForegroundAlpha?: number;
  // Wall landscape properties
  backgroundColor?: string;
  backgroundBrightness?: number;
  strokeColor?: string;
  strokeBrightness?: number;
  strokeWidth?: number;
  strokeLighting?: number;
  foregroundColor?: string;
  foregroundBrightness?: number;
  foregroundAlpha?: number;
  // Wall graffiti / creep / object properties
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  tileScale?: number;
  alpha?: number;
  brightness?: number;
  flip?: boolean;
  rotation?: number;
  lighting?: boolean;
  animation?: RoomDecorationAnimation;
  // Creep specific
  nameFilter?: string;
  exclude?: boolean;
  syncRotate?: boolean;
  position?: string;
  // Dynamic graphic color/alpha/visible references from props/active
  [key: string]: unknown;
}

const VALID_DECORATION_TYPES = new Set<RoomDecorationType>([
  'landscape',
  'floorLandscape',
  'wallLandscape',
  'wallGraffiti',
  'creep',
  'object',
]);

const VALID_ANIMATIONS = new Set<RoomDecorationAnimation>([
  'slow',
  'fast',
  'blink',
  'neon',
  'flash',
]);

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const SVG_OPEN_TAG_RE = /<svg\b([^>]*)>/i;
const WIDTH_ATTR_RE = /(?:^|\s)width\s*=/i;
const HEIGHT_ATTR_RE = /(?:^|\s)height\s*=/i;
const VIEWBOX_ATTR_RE = /\bviewBox\s*=\s*(['"])\s*([^'"]+)\s*\1/i;

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function coerceFiniteNumber(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return fallback;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function coerceNonNegativeNumber(value: unknown, fallback: number): number {
  const num = coerceFiniteNumber(value, fallback);
  return num >= 0 ? num : fallback;
}

function coercePositiveNumber(value: unknown, fallback: number): number {
  const num = coerceFiniteNumber(value, fallback);
  return num > 0 ? num : fallback;
}

function coerceOptionalPositiveNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return undefined;
  }
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

function coerceUnitInterval(value: unknown, fallback: number): number {
  const num = coerceFiniteNumber(value, fallback);
  if (num < 0) return 0;
  if (num > 1) return 1;
  return num;
}

function coerceBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return fallback;
    return value !== 0;
  }
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') return true;
    if (lower === 'false' || lower === '0' || lower === 'no' || lower === '') return false;
  }
  return fallback;
}

export function normalizeDecorationHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    const expanded = raw
      .split('')
      .map(ch => ch + ch)
      .join('')
      .toLowerCase();
    return `#${expanded}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return `#${raw.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{8}$/.test(raw)) {
    return `#${raw.slice(0, 6).toLowerCase()}`;
  }
  return fallback;
}

function normalizeAnimation(value: unknown): RoomDecorationAnimation | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim() as RoomDecorationAnimation;
  return VALID_ANIMATIONS.has(trimmed) ? trimmed : undefined;
}

function normalizeUserId(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function normalizeTextureUrlString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeGraphicsArray(rawGraphics: unknown): RoomDecorationGraphic[] {
  if (!Array.isArray(rawGraphics)) return [];
  const out: RoomDecorationGraphic[] = [];
  for (const raw of rawGraphics) {
    if (!isPlainObject(raw)) continue;
    const url = normalizeTextureUrlString(raw.url);
    if (!url) continue;
    const graphic: RoomDecorationGraphic = {url};
    if (typeof raw.color === 'string' && raw.color.trim()) {
      graphic.color = raw.color.trim();
    }
    if (typeof raw.alpha === 'string' && raw.alpha.trim()) {
      graphic.alpha = raw.alpha.trim();
    }
    if (typeof raw.visible === 'string' && raw.visible.trim()) {
      graphic.visible = raw.visible.trim();
    }
    out.push(graphic);
  }
  return out;
}

function extractMergedDecorationProps(
  rawProps: unknown,
  rawActive: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};

  if (isPlainObject(rawProps)) {
    for (const [key, descriptor] of Object.entries(rawProps)) {
      if (isPlainObject(descriptor) && descriptor.default !== undefined) {
        merged[key] = descriptor.default;
      }
    }
  }

  for (const [key, value] of Object.entries(rawActive)) {
    if (value !== undefined && value !== null) {
      merged[key] = value;
    }
  }

  return merged;
}

/**
 * Normalizes and flattens a single raw item from `GET /api/game/room-decorations`
 * into the shape expected by `@screeps/renderer`'s `setDecorations()`.
 * Returns `null` for invalid/inactive/corrupted entries.
 */
export function normalizeRoomDecorationItem(
  raw: unknown,
): NormalizedRoomDecorationItem | null {
  if (!isPlainObject(raw)) return null;
  if (!isPlainObject(raw.active)) return null;
  if (!isPlainObject(raw.decoration)) return null;

  const rawType = typeof raw.decoration.type === 'string' ? raw.decoration.type.trim() : '';
  if (!VALID_DECORATION_TYPES.has(rawType as RoomDecorationType)) {
    return null;
  }
  const type = rawType as RoomDecorationType;

  const merged = extractMergedDecorationProps(raw.decoration.props, raw.active);
  const id = typeof raw._id === 'string' && raw._id.trim() ? raw._id.trim() : undefined;
  const decoId =
    typeof raw.decoration._id === 'string' && raw.decoration._id.trim()
      ? raw.decoration._id.trim()
      : undefined;
  const user = normalizeUserId(raw.user);

  if (type === 'floorLandscape' || type === 'wallLandscape' || type === 'landscape') {
    const needsFloor = type === 'floorLandscape' || type === 'landscape';
    const needsWall = type === 'wallLandscape' || type === 'landscape';

    const floorForegroundUrl = needsFloor
      ? normalizeTextureUrlString(raw.decoration.floorForegroundUrl)
      : null;
    const foregroundUrl = needsWall
      ? normalizeTextureUrlString(raw.decoration.foregroundUrl)
      : null;

    if (needsFloor && !floorForegroundUrl) return null;
    if (needsWall && !foregroundUrl) return null;

    const spec: NormalizedRoomDecorationSpec = {
      ...(decoId ? {_id: decoId} : {}),
      type,
    };
    const item: NormalizedRoomDecorationItem = {
      ...(id ? {_id: id} : {}),
      ...(user ? {user} : {}),
      decoration: spec,
    };

    if (needsFloor && floorForegroundUrl) {
      spec.floorForegroundUrl = floorForegroundUrl;
      const decoTileScale = coerceOptionalPositiveNumber(raw.decoration.tileScale);
      if (decoTileScale !== undefined) {
        spec.tileScale = decoTileScale;
      }
      item.roadsColor = normalizeDecorationHexColor(merged.roadsColor, '#aaaaaa');
      item.roadsBrightness = coerceNonNegativeNumber(merged.roadsBrightness, 1);
      item.swampColor = normalizeDecorationHexColor(merged.swampColor, '#4a501e');
      item.swampStrokeColor = normalizeDecorationHexColor(merged.swampStrokeColor, '#4a501e');
      item.swampStrokeWidth = coerceNonNegativeNumber(merged.swampStrokeWidth, 50);
      item.floorBackgroundColor = normalizeDecorationHexColor(
        merged.floorBackgroundColor,
        '#555555',
      );
      item.floorBackgroundBrightness = coerceNonNegativeNumber(merged.floorBackgroundBrightness, 1);
      item.floorForegroundColor = normalizeDecorationHexColor(
        merged.floorForegroundColor,
        '#ffffff',
      );
      item.floorForegroundBrightness = coerceNonNegativeNumber(merged.floorForegroundBrightness, 1);
      item.floorForegroundAlpha = coerceUnitInterval(merged.floorForegroundAlpha, 1);
    }

    if (needsWall && foregroundUrl) {
      spec.foregroundUrl = foregroundUrl;
      item.backgroundColor = normalizeDecorationHexColor(merged.backgroundColor, '#111111');
      item.backgroundBrightness = coerceNonNegativeNumber(merged.backgroundBrightness, 1);
      item.strokeColor = normalizeDecorationHexColor(merged.strokeColor, '#000000');
      item.strokeBrightness = coerceNonNegativeNumber(merged.strokeBrightness, 1);
      item.strokeWidth = coerceNonNegativeNumber(merged.strokeWidth, 10);
      item.strokeLighting = coerceUnitInterval(merged.strokeLighting, 0);
      item.foregroundColor = normalizeDecorationHexColor(merged.foregroundColor, '#ffffff');
      item.foregroundBrightness = coerceNonNegativeNumber(merged.foregroundBrightness, 1);
      item.foregroundAlpha = coerceUnitInterval(merged.foregroundAlpha, 1);
    }

    return item;
  }

  const graphics = normalizeGraphicsArray(raw.decoration.graphics);
  if (graphics.length === 0) {
    return null;
  }

  if (type === 'wallGraffiti') {
    const tiling = coerceBoolean(raw.decoration.tiling, false);
    const animation = normalizeAnimation(merged.animation);
    const item: NormalizedRoomDecorationItem = {
      ...(id ? {_id: id} : {}),
      ...(user ? {user} : {}),
      decoration: {
        ...(decoId ? {_id: decoId} : {}),
        type: 'wallGraffiti',
        tiling,
        graphics,
      },
      x: coerceFiniteNumber(merged.x, 0),
      y: coerceFiniteNumber(merged.y, 0),
      width: coercePositiveNumber(merged.width, 1),
      height: coercePositiveNumber(merged.height, 1),
      tileScale: coercePositiveNumber(merged.tileScale, 1),
      alpha: coerceUnitInterval(merged.alpha, 1),
      brightness: coerceNonNegativeNumber(merged.brightness, 1),
      flip: coerceBoolean(merged.flip, false),
      rotation: coerceFiniteNumber(merged.rotation, 0),
      lighting: coerceBoolean(merged.lighting, false),
      ...(animation ? {animation} : {}),
    };

    for (const graphic of graphics) {
      if (graphic.color) {
        item[graphic.color] = normalizeDecorationHexColor(merged[graphic.color], '#ffffff');
      }
      if (graphic.visible) {
        item[graphic.visible] = coerceBoolean(merged[graphic.visible], true);
      }
    }

    return item;
  }

  if (type === 'creep') {
    if (!user) return null;
    const animation = normalizeAnimation(merged.animation);
    const rawNameFilter = merged.nameFilter;
    const nameFilter = typeof rawNameFilter === 'string' ? rawNameFilter : '';
    const position =
      typeof merged.position === 'string' && merged.position.trim()
        ? merged.position.trim()
        : 'above';

    const item: NormalizedRoomDecorationItem = {
      ...(id ? {_id: id} : {}),
      user,
      decoration: {
        ...(decoId ? {_id: decoId} : {}),
        type: 'creep',
        graphics,
      },
      nameFilter,
      exclude: coerceBoolean(merged.exclude, false),
      syncRotate: coerceBoolean(merged.syncRotate, false),
      position,
      width: coercePositiveNumber(merged.width, 100),
      height: coercePositiveNumber(merged.height, 100),
      brightness: coerceNonNegativeNumber(merged.brightness, 1),
      flip: coerceBoolean(merged.flip, false),
      lighting: coerceBoolean(merged.lighting, false),
      ...(animation ? {animation} : {}),
    };

    for (const graphic of graphics) {
      if (graphic.color && merged[graphic.color] !== undefined) {
        item[graphic.color] = normalizeDecorationHexColor(merged[graphic.color], '#ffffff');
      }
      if (graphic.alpha && merged[graphic.alpha] !== undefined) {
        item[graphic.alpha] = coerceUnitInterval(merged[graphic.alpha], 1);
      }
    }

    return item;
  }

  // type === 'object'
  const objectType =
    typeof raw.decoration.objectType === 'string' ? raw.decoration.objectType.trim() : '';
  if (!objectType) {
    return null;
  }
  const animation = normalizeAnimation(merged.animation);
  const item: NormalizedRoomDecorationItem = {
    ...(id ? {_id: id} : {}),
    ...(user ? {user} : {}),
    decoration: {
      ...(decoId ? {_id: decoId} : {}),
      type: 'object',
      objectType,
      graphics,
    },
    width: coercePositiveNumber(merged.width, 100),
    height: coercePositiveNumber(merged.height, 100),
    brightness: coerceNonNegativeNumber(merged.brightness, 1),
    lighting: coerceBoolean(merged.lighting, false),
    ...(animation ? {animation} : {}),
  };

  for (const graphic of graphics) {
    if (graphic.color && merged[graphic.color] !== undefined) {
      item[graphic.color] = normalizeDecorationHexColor(merged[graphic.color], '#ffffff');
    }
    if (graphic.alpha && merged[graphic.alpha] !== undefined) {
      item[graphic.alpha] = coerceUnitInterval(merged[graphic.alpha], 1);
    }
  }

  return item;
}

export function normalizeRoomDecorations(rawList: unknown): NormalizedRoomDecorationItem[] {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const out: NormalizedRoomDecorationItem[] = [];
  for (const raw of rawList) {
    const normalized = normalizeRoomDecorationItem(raw);
    if (normalized) {
      out.push(normalized);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Texture URL validation, extraction & data URI rewriting
// ---------------------------------------------------------------------------

/**
 * Only allows valid `https:` URLs for remote decoration texture fetching.
 * Rejects `http:`, `file:`, `javascript:`, `data:`, and malformed URLs.
 */
export function isAllowedDecorationTextureUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isImageDataUri(url: unknown): url is string {
  return (
    typeof url === 'string' &&
    /^data:image\/(?:svg\+xml|png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(url)
  );
}

/**
 * Extracts all unique valid `https:` texture URLs referenced by normalized decoration items.
 */
export function extractDecorationTextureUrls(
  items: readonly NormalizedRoomDecorationItem[],
): string[] {
  const seen = new Set<string>();
  const addIfAllowed = (candidate: unknown) => {
    if (isAllowedDecorationTextureUrl(candidate)) {
      seen.add(candidate.trim());
    }
  };

  for (const item of items) {
    const deco = item?.decoration;
    if (!deco) continue;
    addIfAllowed(deco.foregroundUrl);
    addIfAllowed(deco.floorForegroundUrl);
    if (Array.isArray(deco.graphics)) {
      for (const graphic of deco.graphics) {
        addIfAllowed(graphic?.url);
      }
    }
  }

  return Array.from(seen);
}

function lookupDataUri(
  url: string | undefined,
  dataUriByUrl: ReadonlyMap<string, string> | Record<string, string>,
): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (isImageDataUri(trimmed)) return trimmed;
  const candidate =
    dataUriByUrl instanceof Map
      ? dataUriByUrl.get(trimmed)
      : Object.prototype.hasOwnProperty.call(dataUriByUrl, trimmed)
        ? dataUriByUrl[trimmed]
        : undefined;
  return isImageDataUri(candidate) ? candidate : null;
}

/**
 * Rewrites every texture URL in a copy of `items` to a local `data:image/...;base64,...` URI.
 * Never allows any remote `http:`/`https:` URL to pass through into WebGL:
 * - If a decoration item's required texture failed/was rejected, that item is skipped.
 * - For combined `landscape` items, if only one of wall/floor succeeded, degrades cleanly to
 *   `wallLandscape` or `floorLandscape`.
 */
export function rewriteDecorationTextureUrls(
  items: readonly NormalizedRoomDecorationItem[],
  dataUriByUrl: ReadonlyMap<string, string> | Record<string, string>,
): NormalizedRoomDecorationItem[] {
  const rewritten: NormalizedRoomDecorationItem[] = [];

  for (const item of items) {
    const deco = item?.decoration;
    if (!deco) continue;

    if (deco.type === 'floorLandscape') {
      const floorUri = lookupDataUri(deco.floorForegroundUrl, dataUriByUrl);
      if (!floorUri) continue;
      rewritten.push({
        ...item,
        decoration: {
          ...deco,
          floorForegroundUrl: floorUri,
        },
      });
      continue;
    }

    if (deco.type === 'wallLandscape') {
      const wallUri = lookupDataUri(deco.foregroundUrl, dataUriByUrl);
      if (!wallUri) continue;
      rewritten.push({
        ...item,
        decoration: {
          ...deco,
          foregroundUrl: wallUri,
        },
      });
      continue;
    }

    if (deco.type === 'landscape') {
      const wallUri = lookupDataUri(deco.foregroundUrl, dataUriByUrl);
      const floorUri = lookupDataUri(deco.floorForegroundUrl, dataUriByUrl);
      if (wallUri && floorUri) {
        rewritten.push({
          ...item,
          decoration: {
            ...deco,
            foregroundUrl: wallUri,
            floorForegroundUrl: floorUri,
          },
        });
      } else if (floorUri) {
        const nextDeco: NormalizedRoomDecorationSpec = {
          ...(deco._id ? {_id: deco._id} : {}),
          type: 'floorLandscape',
          floorForegroundUrl: floorUri,
          ...(deco.tileScale !== undefined ? {tileScale: deco.tileScale} : {}),
        };
        rewritten.push({...item, decoration: nextDeco});
      } else if (wallUri) {
        const nextDeco: NormalizedRoomDecorationSpec = {
          ...(deco._id ? {_id: deco._id} : {}),
          type: 'wallLandscape',
          foregroundUrl: wallUri,
        };
        rewritten.push({...item, decoration: nextDeco});
      }
      continue;
    }

    // wallGraffiti / creep / object
    if (!Array.isArray(deco.graphics) || deco.graphics.length === 0) continue;
    const nextGraphics: RoomDecorationGraphic[] = [];
    let allResolved = true;
    for (const graphic of deco.graphics) {
      const dataUri = lookupDataUri(graphic.url, dataUriByUrl);
      if (!dataUri) {
        allResolved = false;
        break;
      }
      nextGraphics.push({...graphic, url: dataUri});
    }
    if (!allResolved || nextGraphics.length === 0) continue;

    rewritten.push({
      ...item,
      decoration: {
        ...deco,
        graphics: nextGraphics,
      },
    });
  }

  return rewritten;
}

// ---------------------------------------------------------------------------
// Binary / SVG encoding helpers (pure JS, runtime-agnostic)
// ---------------------------------------------------------------------------

export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const chunks: string[] = [];
  // Must be a multiple of 3 so non-final chunks align cleanly on 3-byte Base64 triplets
  // and never overlap or emit mid-stream padding.
  const chunkSize = 0x6000; // 24,576 bytes (8,192 triplets -> 32,768 Base64 chars)
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, bytes.length);
    let out = '';
    for (let i = offset; i < end; i += 3) {
      const b0 = bytes[i];
      const hasB1 = i + 1 < end;
      const hasB2 = i + 2 < end;
      const b1 = hasB1 ? bytes[i + 1] : 0;
      const b2 = hasB2 ? bytes[i + 2] : 0;
      out += BASE64_ALPHABET[b0 >> 2];
      out += BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
      out += hasB1 ? BASE64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)] : '=';
      out += hasB2 ? BASE64_ALPHABET[b2 & 0x3f] : '=';
    }
    chunks.push(out);
  }
  return chunks.join('');
}

function utf8BytesToString(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8').decode(bytes);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function stringToUtf8Bytes(input: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(input);
  }
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let codePoint = input.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = ((codePoint - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function parseViewBoxDims(attrs: string): {width: string; height: string} | null {
  const match = VIEWBOX_ATTR_RE.exec(attrs);
  if (!match) return null;
  const parts = match[2]
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4) return null;
  const [, , w, h] = parts;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  return {width: String(w), height: String(h)};
}

/**
 * Strips executable elements from an SVG decoration and guarantees explicit `width`/`height`
 * attributes on `<svg>` so PixiJS `SVGResource` never throws in WKWebView.
 */
export function normalizeDecorationSvgXml(rawXml: string): string | null {
  if (typeof rawXml !== 'string') return null;
  let xml = rawXml.trim();
  if (!xml) return null;

  const svgStart = xml.search(/<svg[\s>]/i);
  const svgEnd = xml.toLowerCase().lastIndexOf('</svg>');
  if (svgStart === -1 || svgEnd === -1 || svgEnd <= svgStart) {
    return null;
  }
  xml = xml.slice(svgStart, svgEnd + 6);

  xml = xml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<script[^>]*\/>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(?:xlink:)?href\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '')
    .replace(/javascript:/gi, '');

  const match = SVG_OPEN_TAG_RE.exec(xml);
  if (!match) return null;

  const fullTag = match[0];
  const attrs = match[1] ?? '';
  const hasWidth = WIDTH_ATTR_RE.test(attrs);
  const hasHeight = HEIGHT_ATTR_RE.test(attrs);
  if (!hasWidth || !hasHeight) {
    const viewBoxDims = parseViewBoxDims(attrs);
    const widthVal = viewBoxDims?.width ?? '256';
    const heightVal = viewBoxDims?.height ?? '256';
    const additions: string[] = [];
    if (!hasWidth) additions.push(`width="${widthVal}"`);
    if (!hasHeight) additions.push(`height="${heightVal}"`);
    const selfClosing = fullTag.endsWith('/>');
    const trimmedAttrs = selfClosing ? attrs.replace(/\/\s*$/, '').trimEnd() : attrs;
    const suffix = selfClosing ? '/>' : '>';
    const nextTag = `<svg${trimmedAttrs} ${additions.join(' ')}${suffix}`;
    xml = `${xml.slice(0, match.index)}${nextTag}${xml.slice(match.index + fullTag.length)}`;
  }

  return xml.trim();
}

export function detectDecorationImageMime(
  bytes: Uint8Array,
  contentType?: string | null,
  url?: string | null,
): DecorationImageMime | null {
  if (bytes.length === 0) return null;

  // 1. Magic byte sniffing for raster formats
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  // 2. Content-Type header
  const ct = typeof contentType === 'string' ? contentType.split(';')[0].trim().toLowerCase() : '';
  if (ct === 'image/svg+xml') return 'image/svg+xml';
  if (ct === 'image/png') return 'image/png';
  if (ct === 'image/jpeg' || ct === 'image/jpg') return 'image/jpeg';
  if (ct === 'image/webp') return 'image/webp';

  // 3. Text prefix sniffing for SVG
  const headSlice = utf8BytesToString(bytes.subarray(0, Math.min(bytes.length, 512))).trimStart();
  if (/^(?:<\?xml\b|<!DOCTYPE\s+svg\b|<svg[\s>])/i.test(headSlice)) {
    return 'image/svg+xml';
  }

  // 4. URL extension fallback
  if (typeof url === 'string') {
    const cleanPath = url.split('?')[0].split('#')[0].toLowerCase();
    if (cleanPath.endsWith('.svg')) return 'image/svg+xml';
    if (cleanPath.endsWith('.png')) return 'image/png';
    if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) return 'image/jpeg';
    if (cleanPath.endsWith('.webp')) return 'image/webp';
  }

  return null;
}

export function encodeDecorationImageDataUri(
  bytes: Uint8Array,
  contentType?: string | null,
  url?: string | null,
  maxBytes = DECORATION_TEXTURE_MAX_BYTES,
): string | null {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
    return null;
  }
  const mime = detectDecorationImageMime(bytes, contentType, url);
  if (!mime) return null;

  if (mime === 'image/svg+xml') {
    const rawSvg = utf8BytesToString(bytes);
    const cleanSvg = normalizeDecorationSvgXml(rawSvg);
    if (!cleanSvg) return null;
    const cleanBytes = stringToUtf8Bytes(cleanSvg);
    if (cleanBytes.byteLength > maxBytes) return null;
    return `data:image/svg+xml;base64,${bytesToBase64(cleanBytes)}`;
  }

  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

// ---------------------------------------------------------------------------
// Decoration Texture LRU Cache Store (memory + persistent storage)
// ---------------------------------------------------------------------------

export interface DecorationTextureFetchResult {
  bytes: Uint8Array;
  contentType?: string | null;
}

export type DecorationTextureFetcher = (
  url: string,
) => Promise<DecorationTextureFetchResult | null>;

export interface DecorationTextureCacheEntry {
  dataUri: string;
  byteSize: number;
  fetchedAt: number;
  accessedAt: number;
}

export interface PersistedDecorationTextureCachePayload {
  version: number;
  entries: Record<string, DecorationTextureCacheEntry>;
}

export interface DecorationTextureCacheStats {
  entryCount: number;
  bytes: number;
}

export interface DecorationTextureCacheStoreOptions {
  storage?: PersistentCacheStorage | null;
  fetcher: DecorationTextureFetcher;
  now?: () => number;
  maxBytesPerAsset?: number;
  maxEntries?: number;
  maxTotalBytes?: number;
  ttlMs?: number;
  negativeTtlMs?: number;
  maxConcurrency?: number;
  persistDebounceMs?: number;
}

export interface PrefetchDecorationTexturesParams {
  urls: Iterable<string>;
  isCancelled?: () => boolean;
}

interface QueuedTextureTask {
  url: string;
  isStillNeededChecks: Array<() => boolean>;
  resolve: (dataUri: string | null) => void;
  promise: Promise<string | null>;
}

export function serializeDecorationTextureCacheEntries(
  entries: Map<string, DecorationTextureCacheEntry>,
  maxEntries = DECORATION_TEXTURE_CACHE_MAX_ENTRIES,
  maxTotalBytes = DECORATION_TEXTURE_CACHE_MAX_TOTAL_BYTES,
): string {
  const safeLimit = Math.max(1, Math.floor(maxEntries));
  const sorted = Array.from(entries.entries()).sort((a, b) => a[1].accessedAt - b[1].accessedAt);
  const sliced = sorted.length > safeLimit ? sorted.slice(sorted.length - safeLimit) : sorted;

  const keptReversed: Array<[string, DecorationTextureCacheEntry]> = [];
  let accBytes = 0;
  for (let i = sliced.length - 1; i >= 0; i--) {
    const [url, entry] = sliced[i];
    if (keptReversed.length > 0 && accBytes + entry.byteSize > maxTotalBytes) {
      break;
    }
    keptReversed.push([url, entry]);
    accBytes += entry.byteSize;
  }
  keptReversed.reverse();

  const outEntries: Record<string, DecorationTextureCacheEntry> = {};
  for (const [url, entry] of keptReversed) {
    outEntries[url] = {
      dataUri: entry.dataUri,
      byteSize: entry.byteSize,
      fetchedAt: entry.fetchedAt,
      accessedAt: entry.accessedAt,
    };
  }

  const payload: PersistedDecorationTextureCachePayload = {
    version: DECORATION_TEXTURE_CACHE_SCHEMA_VERSION,
    entries: outEntries,
  };
  return JSON.stringify(payload);
}

export interface DeserializeDecorationTextureCacheResult {
  entries: Array<[string, DecorationTextureCacheEntry]>;
  corrupted: boolean;
}

export function deserializeDecorationTextureCachePayload(
  rawJson: string,
  options?: {
    maxEntries?: number;
    maxTotalBytes?: number;
    maxBytesPerAsset?: number;
    nowMs?: number;
  },
): DeserializeDecorationTextureCacheResult {
  const maxEntries = Math.max(1, Math.floor(options?.maxEntries ?? DECORATION_TEXTURE_CACHE_MAX_ENTRIES));
  const maxTotalBytes = Math.max(
    1024,
    Math.floor(options?.maxTotalBytes ?? DECORATION_TEXTURE_CACHE_MAX_TOTAL_BYTES),
  );
  const maxDataUriChars =
    Math.ceil(((options?.maxBytesPerAsset ?? DECORATION_TEXTURE_MAX_BYTES) * 4) / 3) + 128;
  const fallbackNow = options?.nowMs ?? Date.now();

  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return {entries: [], corrupted: true};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {entries: [], corrupted: true};
  }

  if (!isPlainObject(parsed) || parsed.version !== DECORATION_TEXTURE_CACHE_SCHEMA_VERSION) {
    return {entries: [], corrupted: true};
  }
  if (!isPlainObject(parsed.entries)) {
    return {entries: [], corrupted: true};
  }

  let corrupted = false;
  const normalized: Array<[string, DecorationTextureCacheEntry]> = [];

  for (const [rawUrl, rawVal] of Object.entries(parsed.entries)) {
    if (!isAllowedDecorationTextureUrl(rawUrl) || !isPlainObject(rawVal)) {
      corrupted = true;
      continue;
    }
    const dataUri = rawVal.dataUri;
    if (!isImageDataUri(dataUri) || dataUri.length > maxDataUriChars) {
      corrupted = true;
      continue;
    }
    const byteSize = estimateUtf8ByteLength(dataUri);
    const fetchedAt =
      typeof rawVal.fetchedAt === 'number' && Number.isFinite(rawVal.fetchedAt) && rawVal.fetchedAt > 0
        ? rawVal.fetchedAt
        : fallbackNow;
    const accessedAt =
      typeof rawVal.accessedAt === 'number' && Number.isFinite(rawVal.accessedAt) && rawVal.accessedAt > 0
        ? rawVal.accessedAt
        : fetchedAt;
    if (fetchedAt !== rawVal.fetchedAt || accessedAt !== rawVal.accessedAt) {
      corrupted = true;
    }
    normalized.push([
      rawUrl.trim(),
      {
        dataUri,
        byteSize,
        fetchedAt,
        accessedAt,
      },
    ]);
  }

  normalized.sort((a, b) => a[1].accessedAt - b[1].accessedAt);
  const cappedByCount =
    normalized.length > maxEntries ? normalized.slice(normalized.length - maxEntries) : normalized;
  const keptReversed: Array<[string, DecorationTextureCacheEntry]> = [];
  let accBytes = 0;
  for (let i = cappedByCount.length - 1; i >= 0; i--) {
    const [url, entry] = cappedByCount[i];
    if (keptReversed.length > 0 && accBytes + entry.byteSize > maxTotalBytes) {
      break;
    }
    keptReversed.push([url, entry]);
    accBytes += entry.byteSize;
  }
  keptReversed.reverse();
  if (keptReversed.length !== normalized.length) {
    corrupted = true;
  }

  return {entries: keptReversed, corrupted};
}

export class DecorationTextureCacheStore {
  private readonly storage: PersistentCacheStorage | null;
  private readonly fetcher: DecorationTextureFetcher;
  private readonly now: () => number;
  private readonly maxBytesPerAsset: number;
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly ttlMs: number;
  private readonly negativeTtlMs: number;
  private readonly maxConcurrency: number;
  private readonly persistDebounceMs: number;

  private readonly entries = new Map<string, DecorationTextureCacheEntry>();
  private totalBytes = 0;
  private readonly failureUntil = new Map<string, number>();
  private readonly inFlight = new Map<string, Promise<string | null>>();
  private readonly queuedByUrl = new Map<string, QueuedTextureTask>();
  private readonly queue: QueuedTextureTask[] = [];
  private activeWorkers = 0;

  private hydrationState: 'idle' | 'hydrating' | 'hydrated' = 'idle';
  private hydrationPromise: Promise<void> | null = null;
  private clearEpoch = 0;

  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private persistDirty = false;
  private persistInFlight: Promise<void> | null = null;

  constructor(options: DecorationTextureCacheStoreOptions) {
    this.storage = options.storage ?? null;
    this.fetcher = options.fetcher;
    this.now = options.now ?? (() => Date.now());
    this.maxBytesPerAsset = Math.max(
      1024,
      Math.floor(options.maxBytesPerAsset ?? DECORATION_TEXTURE_MAX_BYTES),
    );
    this.maxEntries = Math.max(
      1,
      Math.floor(options.maxEntries ?? DECORATION_TEXTURE_CACHE_MAX_ENTRIES),
    );
    this.maxTotalBytes = Math.max(
      this.maxBytesPerAsset,
      Math.floor(options.maxTotalBytes ?? DECORATION_TEXTURE_CACHE_MAX_TOTAL_BYTES),
    );
    this.ttlMs = Math.max(1_000, options.ttlMs ?? DECORATION_TEXTURE_CACHE_TTL_MS);
    this.negativeTtlMs = Math.max(
      1_000,
      options.negativeTtlMs ?? DECORATION_TEXTURE_NEGATIVE_CACHE_TTL_MS,
    );
    this.maxConcurrency = Math.max(
      1,
      Math.floor(options.maxConcurrency ?? DECORATION_TEXTURE_DEFAULT_CONCURRENCY),
    );
    this.persistDebounceMs = Math.max(
      0,
      options.persistDebounceMs ?? DECORATION_TEXTURE_PERSIST_DEBOUNCE_MS,
    );
  }

  public isHydrated(): boolean {
    return this.hydrationState === 'hydrated';
  }

  public hydrate(): Promise<void> {
    if (this.hydrationState === 'hydrated') return Promise.resolve();
    if (this.hydrationPromise) return this.hydrationPromise;
    if (!this.storage) {
      this.hydrationState = 'hydrated';
      return Promise.resolve();
    }

    const startEpoch = this.clearEpoch;
    this.hydrationState = 'hydrating';
    const task = (async () => {
      try {
        const raw = await this.storage!.read();
        if (this.clearEpoch !== startEpoch) return;
        if (raw !== null && raw.trim() !== '') {
          const {entries, corrupted} = deserializeDecorationTextureCachePayload(raw, {
            maxEntries: this.maxEntries,
            maxTotalBytes: this.maxTotalBytes,
            maxBytesPerAsset: this.maxBytesPerAsset,
            nowMs: this.now(),
          });
          for (const [url, loaded] of entries) {
            const existing = this.entries.get(url);
            if (!existing || loaded.fetchedAt > existing.fetchedAt) {
              if (existing) {
                this.totalBytes -= existing.byteSize;
                this.entries.delete(url);
              }
              this.entries.set(url, loaded);
              this.totalBytes += loaded.byteSize;
              this.failureUntil.delete(url);
            }
          }
          this.evictLruIfNeeded();
          if (corrupted) {
            this.schedulePersist();
          }
        }
      } catch {
        // Degrade gracefully to in-memory cache
      } finally {
        this.hydrationState = 'hydrated';
        this.hydrationPromise = null;
      }
    })();

    this.hydrationPromise = task;
    return task;
  }

  private touchEntry(url: string, entry: DecorationTextureCacheEntry): void {
    entry.accessedAt = this.now();
    this.entries.delete(url);
    this.entries.set(url, entry);
  }

  private evictLruIfNeeded(): void {
    while (
      this.entries.size > this.maxEntries ||
      (this.entries.size > 1 && this.totalBytes > this.maxTotalBytes)
    ) {
      const oldest = this.entries.entries().next().value as
        | [string, DecorationTextureCacheEntry]
        | undefined;
      if (!oldest) break;
      const [oldestUrl, oldestEntry] = oldest;
      this.entries.delete(oldestUrl);
      this.totalBytes = Math.max(0, this.totalBytes - oldestEntry.byteSize);
    }
  }

  public getCachedDataUri(url: string): string | null {
    if (!isAllowedDecorationTextureUrl(url)) return null;
    const key = url.trim();
    const entry = this.entries.get(key);
    if (!entry) return null;
    const nowMs = this.now();
    if (nowMs - entry.fetchedAt > this.ttlMs) {
      return null;
    }
    this.touchEntry(key, entry);
    return entry.dataUri;
  }

  public getStats(): DecorationTextureCacheStats {
    return {
      entryCount: this.entries.size,
      bytes: this.totalBytes,
    };
  }

  public ensureTexture(
    url: string,
    options?: {isCancelled?: () => boolean},
  ): Promise<string | null> {
    if (!isAllowedDecorationTextureUrl(url)) {
      return Promise.resolve(null);
    }
    const cleanUrl = url.trim();
    const nowMs = this.now();

    const cached = this.entries.get(cleanUrl);
    if (cached && nowMs - cached.fetchedAt <= this.ttlMs) {
      this.touchEntry(cleanUrl, cached);
      return Promise.resolve(cached.dataUri);
    }

    const failUntil = this.failureUntil.get(cleanUrl) ?? 0;
    if (failUntil > nowMs) {
      return Promise.resolve(null);
    }
    if (failUntil > 0) {
      this.failureUntil.delete(cleanUrl);
    }

    const existingInFlight = this.inFlight.get(cleanUrl);
    if (existingInFlight) {
      return existingInFlight;
    }

    const existingQueued = this.queuedByUrl.get(cleanUrl);
    if (existingQueued) {
      existingQueued.isStillNeededChecks.push(() => !options?.isCancelled?.());
      return existingQueued.promise;
    }

    let resolveTask!: (value: string | null) => void;
    const promise = new Promise<string | null>(resolve => {
      resolveTask = resolve;
    });
    const task: QueuedTextureTask = {
      url: cleanUrl,
      isStillNeededChecks: [() => !options?.isCancelled?.()],
      resolve: resolveTask,
      promise,
    };
    this.queuedByUrl.set(cleanUrl, task);
    this.queue.push(task);
    this.pumpQueue();
    return promise;
  }

  public async prefetchTextures(
    params: PrefetchDecorationTexturesParams,
  ): Promise<Map<string, string>> {
    const uniqueUrls: string[] = [];
    const seen = new Set<string>();
    for (const rawUrl of params.urls) {
      if (!isAllowedDecorationTextureUrl(rawUrl)) continue;
      const clean = rawUrl.trim();
      if (seen.has(clean)) continue;
      seen.add(clean);
      uniqueUrls.push(clean);
    }

    const resolved = new Map<string, string>();
    if (uniqueUrls.length === 0) return resolved;

    await Promise.all(
      uniqueUrls.map(async url => {
        const uri = await this.ensureTexture(url, {isCancelled: params.isCancelled});
        if (uri) {
          resolved.set(url, uri);
        }
      }),
    );

    return resolved;
  }

  private pumpQueue(): void {
    while (this.activeWorkers < this.maxConcurrency && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.queuedByUrl.delete(task.url);

      const stillNeeded = task.isStillNeededChecks.some(fn => {
        try {
          return fn();
        } catch {
          return false;
        }
      });
      if (!stillNeeded) {
        task.resolve(null);
        continue;
      }

      const fetchEpoch = this.clearEpoch;
      this.activeWorkers += 1;
      const runPromise = this.executeFetch(task.url, fetchEpoch);
      this.inFlight.set(task.url, runPromise);

      void runPromise.then(result => {
        if (this.inFlight.get(task.url) === runPromise) {
          this.inFlight.delete(task.url);
        }
        this.activeWorkers = Math.max(0, this.activeWorkers - 1);
        task.resolve(result);
        this.pumpQueue();
      });
    }
  }

  private async executeFetch(url: string, fetchEpoch: number): Promise<string | null> {
    try {
      const result = await this.fetcher(url);
      if (this.clearEpoch !== fetchEpoch) {
        return null;
      }
      if (
        !result ||
        !(result.bytes instanceof Uint8Array) ||
        result.bytes.byteLength === 0 ||
        result.bytes.byteLength > this.maxBytesPerAsset
      ) {
        this.failureUntil.set(url, this.now() + this.negativeTtlMs);
        return null;
      }

      const dataUri = encodeDecorationImageDataUri(
        result.bytes,
        result.contentType,
        url,
        this.maxBytesPerAsset,
      );
      if (!dataUri) {
        this.failureUntil.set(url, this.now() + this.negativeTtlMs);
        return null;
      }

      const nowMs = this.now();
      const byteSize = estimateUtf8ByteLength(dataUri);
      const prev = this.entries.get(url);
      if (prev) {
        this.totalBytes = Math.max(0, this.totalBytes - prev.byteSize);
        this.entries.delete(url);
      }
      this.entries.set(url, {
        dataUri,
        byteSize,
        fetchedAt: nowMs,
        accessedAt: nowMs,
      });
      this.totalBytes += byteSize;
      this.failureUntil.delete(url);
      this.evictLruIfNeeded();
      this.schedulePersist();
      return dataUri;
    } catch {
      if (this.clearEpoch === fetchEpoch) {
        this.failureUntil.set(url, this.now() + this.negativeTtlMs);
      }
      return null;
    }
  }

  private schedulePersist(): void {
    if (!this.storage) return;
    this.persistDirty = true;
    if (this.persistTimer !== null) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.flushPersistence();
    }, this.persistDebounceMs);
  }

  public async flushPersistence(): Promise<void> {
    if (!this.storage) return;
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (!this.persistDirty && !this.persistInFlight) return;
    if (this.persistInFlight) {
      await this.persistInFlight;
      if (!this.persistDirty) return;
    }

    this.persistDirty = false;
    const serialized = serializeDecorationTextureCacheEntries(
      this.entries,
      this.maxEntries,
      this.maxTotalBytes,
    );
    const task = this.storage.write(serialized).catch(() => {
      // Non-fatal storage write failure
    });
    this.persistInFlight = task;
    try {
      await task;
    } finally {
      if (this.persistInFlight === task) {
        this.persistInFlight = null;
      }
    }
  }

  public async clear(): Promise<void> {
    const epochAtClear = ++this.clearEpoch;
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.persistDirty = false;
    this.entries.clear();
    this.totalBytes = 0;
    this.failureUntil.clear();

    if (this.persistInFlight) {
      try {
        await this.persistInFlight;
      } catch {
        // ignore
      }
    }

    if (this.storage && this.clearEpoch === epochAtClear && this.entries.size === 0) {
      try {
        if (this.storage.remove) {
          await this.storage.remove();
        } else {
          await this.storage.write(
            serializeDecorationTextureCacheEntries(new Map(), this.maxEntries, this.maxTotalBytes),
          );
        }
      } catch {
        // Non-fatal storage clear failure
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Room Decoration Metadata TTL Cache & Race-Safe Coordinator
// ---------------------------------------------------------------------------

export function buildRoomDecorationsCacheKey(
  serverUrl: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
): string | null {
  const cleanServer =
    typeof serverUrl === 'string' ? serverUrl.trim().replace(/\/+$/, '') : '';
  const cleanRoom = typeof roomName === 'string' ? roomName.trim().toUpperCase() : '';
  if (!cleanServer || !isValidRoomName(cleanRoom)) return null;
  const cleanShard = typeof shard === 'string' ? shard.trim() : '';
  return `${cleanServer}|${cleanShard}|${cleanRoom}`;
}

export interface RoomDecorationMetadataCacheEntry {
  items: NormalizedRoomDecorationItem[];
  fetchedAt: number;
  accessedAt: number;
}

export interface RoomDecorationMetadataCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

export class RoomDecorationMetadataCache {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, RoomDecorationMetadataCacheEntry>();
  private readonly inFlight = new Map<string, Promise<NormalizedRoomDecorationItem[]>>();
  private clearEpoch = 0;

  constructor(options: RoomDecorationMetadataCacheOptions = {}) {
    this.ttlMs = Math.max(1_000, options.ttlMs ?? ROOM_DECORATIONS_METADATA_TTL_MS);
    this.maxEntries = Math.max(
      1,
      Math.floor(options.maxEntries ?? ROOM_DECORATIONS_METADATA_MAX_ENTRIES),
    );
    this.now = options.now ?? (() => Date.now());
  }

  public get(
    serverUrl: string | null | undefined,
    shard: string | null | undefined,
    roomName: string | null | undefined,
  ): NormalizedRoomDecorationItem[] | null {
    const key = buildRoomDecorationsCacheKey(serverUrl, shard, roomName);
    if (!key) return null;
    const entry = this.entries.get(key);
    if (!entry) return null;
    const nowMs = this.now();
    if (nowMs - entry.fetchedAt > this.ttlMs) {
      this.entries.delete(key);
      return null;
    }
    entry.accessedAt = nowMs;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.items;
  }

  public async getOrFetch(
    params: {
      serverUrl: string;
      shard?: string | null;
      roomName: string;
    },
    fetcher: () => Promise<RawRoomDecorationItem[]>,
  ): Promise<NormalizedRoomDecorationItem[]> {
    const key = buildRoomDecorationsCacheKey(params.serverUrl, params.shard, params.roomName);
    if (!key) return [];

    const cached = this.get(params.serverUrl, params.shard, params.roomName);
    if (cached !== null) {
      return cached;
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      return existing;
    }

    const fetchEpoch = this.clearEpoch;
    let task: Promise<NormalizedRoomDecorationItem[]> | null = null;
    task = (async () => {
      try {
        const raw = await fetcher();
        const normalized = normalizeRoomDecorations(raw);
        if (this.clearEpoch === fetchEpoch) {
          const nowMs = this.now();
          this.entries.delete(key);
          this.entries.set(key, {
            items: normalized,
            fetchedAt: nowMs,
            accessedAt: nowMs,
          });
          while (this.entries.size > this.maxEntries) {
            const oldestKey = this.entries.keys().next().value;
            if (oldestKey === undefined) break;
            this.entries.delete(oldestKey);
          }
        }
        return normalized;
      } catch {
        return [];
      } finally {
        if (task && this.inFlight.get(key) === task) {
          this.inFlight.delete(key);
        }
      }
    })();

    this.inFlight.set(key, task);
    return task;
  }

  public clear(): void {
    this.clearEpoch += 1;
    this.entries.clear();
    this.inFlight.clear();
  }
}

export interface ResolveRoomDecorationFetchPlanParams {
  authMode: 'live' | 'demo' | 'unauthenticated';
  showDecorations: boolean;
  serverUrl?: string | null;
  roomName?: string | null;
  shard?: string | null;
}

export interface RoomDecorationFetchPlan {
  shouldFetch: boolean;
  roomName: string;
  shard: string;
  roomKey: string | null;
}

export function resolveRoomDecorationFetchPlan(
  params: ResolveRoomDecorationFetchPlanParams,
): RoomDecorationFetchPlan {
  const roomName = typeof params.roomName === 'string' ? params.roomName.trim().toUpperCase() : '';
  const shard = typeof params.shard === 'string' ? params.shard.trim() : '';
  const validRoom = isValidRoomName(roomName);
  const roomKey = validRoom ? `${shard}:${roomName}` : null;
  const cleanServer = typeof params.serverUrl === 'string' ? params.serverUrl.trim() : '';

  const shouldFetch = Boolean(
    params.showDecorations &&
      params.authMode === 'live' &&
      cleanServer &&
      validRoom,
  );

  return {
    shouldFetch,
    roomName,
    shard,
    roomKey,
  };
}

function encodeDemoSvgDataUri(rawSvg: string): string {
  const normalized = normalizeDecorationSvgXml(rawSvg) ?? rawSvg;
  const encoded = encodeDecorationImageDataUri(stringToUtf8Bytes(normalized), 'image/svg+xml');
  if (!encoded) {
    throw new Error('Failed to encode demo SVG decoration data URI');
  }
  return encoded;
}

export const DEMO_FLOOR_TEXTURE_DATA_URI = encodeDemoSvgDataUri(
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">' +
    '<defs><pattern id="demoGrid" width="32" height="32" patternUnits="userSpaceOnUse">' +
    '<path d="M32 0H0v32" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="1"/>' +
    '<circle cx="16" cy="16" r="1.4" fill="rgba(255,255,255,0.34)"/>' +
    '</pattern></defs>' +
    '<rect width="256" height="256" fill="url(#demoGrid)"/>' +
    '<path d="M0 128H256M128 0V256" stroke="rgba(255,255,255,0.18)" stroke-width="1.5"/>' +
    '</svg>',
);

export const DEMO_WALL_TEXTURE_DATA_URI = encodeDemoSvgDataUri(
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">' +
    '<defs><pattern id="demoFacet" width="64" height="64" patternUnits="userSpaceOnUse">' +
    '<polygon points="32,4 60,20 60,44 32,60 4,44 4,20" fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.42)" stroke-width="1.5"/>' +
    '<path d="M32 4V60M4 20L60 44M60 20L4 44" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>' +
    '</pattern></defs>' +
    '<rect width="256" height="256" fill="url(#demoFacet)"/>' +
    '</svg>',
);

export const DEMO_GRAFFITI_DIAMOND_DATA_URI = encodeDemoSvgDataUri(
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">' +
    '<polygon points="32,4 60,32 32,60 4,32" fill="white"/>' +
    '</svg>',
);

interface DemoRoomSkinSpec {
  idSuffix: string;
  floor: {
    floorBackgroundColor: string;
    floorBackgroundBrightness: number;
    floorForegroundUrl: string;
    floorForegroundColor: string;
    floorForegroundBrightness: number;
    floorForegroundAlpha: number;
    swampColor: string;
    swampStrokeColor: string;
    swampStrokeWidth: number;
    roadsColor: string;
    roadsBrightness: number;
  };
  wall: {
    backgroundColor: string;
    backgroundBrightness: number;
    foregroundUrl: string;
    foregroundColor: string;
    foregroundBrightness: number;
    foregroundAlpha: number;
    strokeColor: string;
    strokeBrightness: number;
    strokeWidth: number;
    strokeLighting: number;
  };
  graffiti: Array<{
    id: string;
    url: string;
    x: number;
    y: number;
    width: number;
    height: number;
    alpha: number;
    brightness: number;
    rotation: number;
    flip: boolean;
    lighting: boolean;
    color: string;
  }>;
}

const DEMO_ROOM_SKIN_PRESETS: Record<string, DemoRoomSkinSpec> = {
  'shard0:W14N23': {
    idSuffix: 'w14n23',
    floor: {
      floorBackgroundColor: '#362747',
      floorBackgroundBrightness: 1,
      floorForegroundUrl: DEMO_FLOOR_TEXTURE_DATA_URI,
      floorForegroundColor: '#6B4E9B',
      floorForegroundBrightness: 1,
      floorForegroundAlpha: 0.45,
      swampColor: '#2E5957',
      swampStrokeColor: '#48A999',
      swampStrokeWidth: 42,
      roadsColor: '#9E8CC2',
      roadsBrightness: 1,
    },
    wall: {
      backgroundColor: '#1E142B',
      backgroundBrightness: 1,
      foregroundUrl: DEMO_WALL_TEXTURE_DATA_URI,
      foregroundColor: '#8B5CF6',
      foregroundBrightness: 1,
      foregroundAlpha: 0.55,
      strokeColor: '#C084FC',
      strokeBrightness: 1,
      strokeWidth: 24,
      strokeLighting: 0.35,
    },
    graffiti: [
      {
        id: 'demo-graffiti-w14n23',
        url: DEMO_GRAFFITI_DIAMOND_DATA_URI,
        x: 2,
        y: 2,
        width: 14,
        height: 14,
        alpha: 0.85,
        brightness: 1,
        rotation: 0,
        flip: false,
        lighting: false,
        color: '#a855f7',
      },
    ],
  },
  'shard0:W15N22': {
    idSuffix: 'w15n22',
    floor: {
      floorBackgroundColor: '#5B232B',
      floorBackgroundBrightness: 0.9,
      floorForegroundUrl: DEMO_FLOOR_TEXTURE_DATA_URI,
      floorForegroundColor: '#9D3B46',
      floorForegroundBrightness: 1,
      floorForegroundAlpha: 0.4,
      swampColor: '#69411E',
      swampStrokeColor: '#B5742E',
      swampStrokeWidth: 40,
      roadsColor: '#C48A8A',
      roadsBrightness: 1,
    },
    wall: {
      backgroundColor: '#260E14',
      backgroundBrightness: 1,
      foregroundUrl: DEMO_WALL_TEXTURE_DATA_URI,
      foregroundColor: '#D94862',
      foregroundBrightness: 1,
      foregroundAlpha: 0.45,
      strokeColor: '#F472B6',
      strokeBrightness: 0.9,
      strokeWidth: 20,
      strokeLighting: 0.25,
    },
    graffiti: [
      {
        id: 'demo-graffiti-w15n22',
        url: DEMO_GRAFFITI_DIAMOND_DATA_URI,
        x: 4,
        y: 4,
        width: 12,
        height: 12,
        alpha: 0.9,
        brightness: 1,
        rotation: 0,
        flip: false,
        lighting: true,
        color: '#f43f5e',
      },
    ],
  },
};

function resolveDemoRoomSkinPreset(shard: string, roomName: string): DemoRoomSkinSpec | null {
  const cleanShard = typeof shard === 'string' ? shard.trim() : '';
  const cleanRoom = typeof roomName === 'string' ? roomName.trim().toUpperCase() : '';
  if (!cleanShard || !isValidRoomName(cleanRoom)) return null;
  return DEMO_ROOM_SKIN_PRESETS[`${cleanShard}:${cleanRoom}`] ?? null;
}

/**
 * Shared offline world-map skin preset for Demo mode rooms. Keeps world-map
 * colors, foreground textures, and graffiti aligned with live-room decorations.
 */
export function getDemoWorldMapRoomSkin(shard: string, roomName: string): {
  floor: {
    floorBackgroundColor: string;
    floorBackgroundBrightness: number;
    floorForegroundUrl: string;
    floorForegroundColor: string;
    floorForegroundBrightness: number;
    floorForegroundAlpha: number;
    swampColor: string;
    swampStrokeColor: string;
    roadsColor: string;
    roadsBrightness: number;
  };
  wall: {
    backgroundColor: string;
    backgroundBrightness: number;
    foregroundUrl: string;
    foregroundColor: string;
    foregroundBrightness: number;
    foregroundAlpha: number;
    strokeColor: string;
    strokeBrightness: number;
    strokeWidth: number;
    strokeLighting: number;
  };
  graffiti: Array<{
    id: string;
    url: string;
    x: number;
    y: number;
    width: number;
    height: number;
    alpha: number;
    brightness: number;
    rotation: number;
    flip: boolean;
    lighting: boolean;
    color: string;
  }>;
} | null {
  const preset = resolveDemoRoomSkinPreset(shard, roomName);
  if (!preset) return null;
  return {
    floor: {
      floorBackgroundColor: preset.floor.floorBackgroundColor,
      floorBackgroundBrightness: preset.floor.floorBackgroundBrightness,
      floorForegroundUrl: preset.floor.floorForegroundUrl,
      floorForegroundColor: preset.floor.floorForegroundColor,
      floorForegroundBrightness: preset.floor.floorForegroundBrightness,
      floorForegroundAlpha: preset.floor.floorForegroundAlpha,
      swampColor: preset.floor.swampColor,
      swampStrokeColor: preset.floor.swampStrokeColor,
      roadsColor: preset.floor.roadsColor,
      roadsBrightness: preset.floor.roadsBrightness,
    },
    wall: {
      backgroundColor: preset.wall.backgroundColor,
      backgroundBrightness: preset.wall.backgroundBrightness,
      foregroundUrl: preset.wall.foregroundUrl,
      foregroundColor: preset.wall.foregroundColor,
      foregroundBrightness: preset.wall.foregroundBrightness,
      foregroundAlpha: preset.wall.foregroundAlpha,
      strokeColor: preset.wall.strokeColor,
      strokeBrightness: preset.wall.strokeBrightness,
      strokeWidth: preset.wall.strokeWidth,
      strokeLighting: preset.wall.strokeLighting,
    },
    graffiti: preset.graffiti.map(item => ({...item})),
  };
}

/**
 * Generates normalized offline room decorations for Demo mode rooms using the
 * shared skin preset so live rooms match their World Map appearance without network I/O.
 */
export function createDemoRoomDecorations(
  shard: string,
  roomName: string,
): NormalizedRoomDecorationItem[] {
  const preset = resolveDemoRoomSkinPreset(shard, roomName);
  if (!preset) return [];

  const items: NormalizedRoomDecorationItem[] = [
    {
      _id: `demo-deco-floor-${preset.idSuffix}`,
      decoration: {
        _id: `demo-spec-floor-${preset.idSuffix}`,
        type: 'floorLandscape',
        floorForegroundUrl: preset.floor.floorForegroundUrl,
        tileScale: 1,
      },
      roadsColor: preset.floor.roadsColor,
      roadsBrightness: preset.floor.roadsBrightness,
      swampColor: preset.floor.swampColor,
      swampStrokeColor: preset.floor.swampStrokeColor,
      swampStrokeWidth: preset.floor.swampStrokeWidth,
      floorBackgroundColor: preset.floor.floorBackgroundColor,
      floorBackgroundBrightness: preset.floor.floorBackgroundBrightness,
      floorForegroundColor: preset.floor.floorForegroundColor,
      floorForegroundBrightness: preset.floor.floorForegroundBrightness,
      floorForegroundAlpha: preset.floor.floorForegroundAlpha,
    },
    {
      _id: `demo-deco-wall-${preset.idSuffix}`,
      decoration: {
        _id: `demo-spec-wall-${preset.idSuffix}`,
        type: 'wallLandscape',
        foregroundUrl: preset.wall.foregroundUrl,
      },
      backgroundColor: preset.wall.backgroundColor,
      backgroundBrightness: preset.wall.backgroundBrightness,
      strokeColor: preset.wall.strokeColor,
      strokeBrightness: preset.wall.strokeBrightness,
      strokeWidth: preset.wall.strokeWidth,
      strokeLighting: preset.wall.strokeLighting,
      foregroundColor: preset.wall.foregroundColor,
      foregroundBrightness: preset.wall.foregroundBrightness,
      foregroundAlpha: preset.wall.foregroundAlpha,
    },
  ];

  preset.graffiti.forEach((entry, index) => {
    items.push({
      _id: entry.id || `demo-deco-graffiti-${preset.idSuffix}-${index}`,
      decoration: {
        _id: `demo-spec-graffiti-${preset.idSuffix}-${index}`,
        type: 'wallGraffiti',
        tiling: false,
        graphics: [
          {
            url: entry.url,
            color: 'color',
          },
        ],
      },
      x: entry.x,
      y: entry.y,
      width: entry.width,
      height: entry.height,
      tileScale: 1,
      alpha: entry.alpha,
      brightness: entry.brightness,
      flip: entry.flip,
      rotation: entry.rotation,
      lighting: entry.lighting,
      color: entry.color,
    });
  });

  return items;
}

/**
 * Race-safe coordinator for room decoration loads: switching rooms or turning off decorations
 * immediately invalidates any in-flight async response so stale rooms never overwrite the active room.
 */
export class RoomDecorationRequestGuard {
  private seq = 0;
  private activeRoomKey: string | null = null;

  public begin(roomKey: string | null): number {
    this.seq += 1;
    this.activeRoomKey = roomKey;
    return this.seq;
  }

  public invalidate(): void {
    this.seq += 1;
    this.activeRoomKey = null;
  }

  public isCurrent(token: number, roomKey: string | null): boolean {
    return token === this.seq && roomKey !== null && roomKey === this.activeRoomKey;
  }
}
