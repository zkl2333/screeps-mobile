import type {OfficialBadgeParams} from './badge.ts';
import {formatPercent, formatTicks} from './format.ts';
import {t, tDynamic, type SupportedLocale} from './i18n/index.ts';
import {inferServerPreset, isValidRoomName, isValidShard} from './screeps-routing.ts';
import {generateMockTerrainEncoded} from './terrain.ts';
import {heatFill, heatMetrics, heatModes, parseHeatMode, type HeatMode} from './world-map-stats.ts';
import {formatRoomName, getWorldBoundsFromSize, isWithinWorldBounds, classifyRoomSector, parseRoomName} from './world-coords.ts';

export type WorldMapDisplayMode =
  | 'none'
  | 'owner0'
  | 'minerals0'
  | 'terminal0'
  | HeatMode;

/**
 * Normalize legacy or persisted world map display mode identifiers into the
 * current 12-mode set (4 base modes + 8 heat metrics across 3 periods).
 */
export function normalizeWorldMapDisplayMode(raw: unknown): WorldMapDisplayMode {
  if (typeof raw !== 'string') return 'owner0';
  const trimmed = raw.trim();
  if (!trimmed) return 'owner0';
  if (trimmed === 'none0') return 'none';
  if (trimmed === 'claim0' || trimmed === 'power0') return 'owner0';
  if (
    trimmed === 'none' ||
    trimmed === 'owner0' ||
    trimmed === 'minerals0' ||
    trimmed === 'terminal0' ||
    Boolean(parseHeatMode(trimmed))
  ) {
    return trimmed as WorldMapDisplayMode;
  }
  return 'owner0';
}

export function parseWorldSearch(input: string) {
  const query = input.trim();
  if (!query) return null;
  return isValidRoomName(query.toUpperCase())
    ? {kind: 'room' as const, query: query.toUpperCase()}
    : {kind: 'player' as const, query};
}

export function pickRandomWorldRoom(
  rooms: Record<string, MapRoomStat>,
  worldSize: {width: number; height: number},
  exclude?: string | null,
  random = Math.random,
  now = Date.now(),
): string {
  const bounds = getWorldBoundsFromSize(worldSize.width, worldSize.height);
  const blocked = new Set([exclude]);
  const candidates: string[] = [];
  for (const room of Object.values(rooms)) {
    const pos = parseRoomName(room.roomName);
    if (!pos || !isWithinWorldBounds(pos.wx, pos.wy, bounds) || room.roomName === exclude) continue;
    if (room.status === 'closed' || room.status === 'out of borders' || isZoneActive(room.openTime, now)) {
      blocked.add(room.roomName);
    } else {
      candidates.push(room.roomName);
    }
  }
  if (candidates.length) return candidates[Math.floor(random() * candidates.length)];
  const count = bounds.width * bounds.height;
  const start = Math.floor(random() * count);
  let fallback = '';
  for (let i = 0; i < count; i++) {
    const index = (start + i) % count;
    const name = formatRoomName(bounds.minWx + index % bounds.width, bounds.minWy + Math.floor(index / bounds.width));
    if (!blocked.has(name)) return name;
    if (name !== exclude) fallback = name;
  }
  return fallback;
}

export function formatZoneRemainingDuration(until: number | null | undefined, now: number, locale: SupportedLocale) {
  if (!until || !Number.isFinite(until) || until <= now) return '';
  const minutes = Math.floor((until - now) / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  const opts = {lng: locale};
  const parts = [];
  if (days) parts.push(t('world.duration.days', {...opts, value: days}));
  if (hours) parts.push(t('world.duration.hours', {...opts, value: hours}));
  if (!parts.length) parts.push(t('world.duration.minutes', {...opts, value: Math.max(1, minutes)}));
  return t('world.duration.remaining', {...opts, value: parts.join(' ')});
}

export type MapStatName = Exclude<WorldMapDisplayMode, 'none'>;

export interface MapLegendItem {
  label: string;
  color: string;
}

export interface WorldMapDisplayModeMeta {
  id: WorldMapDisplayMode;
  label: string;
  shortLabel: string;
  description: string;
  statName: MapStatName;
  legend: readonly MapLegendItem[];
}

export const OFFICIAL_MAP_TILE_CDN_BASE = 'https://d3os7yery2usni.cloudfront.net/map';

export const MINERAL_COLORS: Record<string, string> = {
  H: '#9E9E9E',
  O: '#B8C2CC',
  U: '#4FC3F7',
  L: '#66BB6A',
  K: '#BA68C8',
  Z: '#FFD54F',
  X: '#EF5350',
};

const MINERAL_KEYS = ['H', 'O', 'U', 'L', 'K', 'Z', 'X'] as const;
const MINERAL_KEY_SET = new Set<string>(MINERAL_KEYS);

export function getMineralLabel(mineralType: string, locale?: SupportedLocale): string {
  const key = String(mineralType ?? '').trim().toUpperCase();
  if (MINERAL_KEY_SET.has(key)) {
    return tDynamic(`world.minerals.${key}`, locale ? {lng: locale} : undefined);
  }
  return mineralType;
}

export const MINERAL_LABELS: Record<string, string> = new Proxy<Record<string, string>>(
  {},
  {
    get(_target, prop) {
      if (typeof prop === 'string' && MINERAL_KEY_SET.has(prop)) {
        return tDynamic(`world.minerals.${prop}`);
      }
      return undefined;
    },
    has(_target, prop) {
      return typeof prop === 'string' && MINERAL_KEY_SET.has(prop);
    },
    ownKeys() {
      return [...MINERAL_KEYS];
    },
    getOwnPropertyDescriptor(_target, prop) {
      if (typeof prop === 'string' && MINERAL_KEY_SET.has(prop)) {
        return {
          configurable: true,
          enumerable: true,
          value: tDynamic(`world.minerals.${prop}`),
        };
      }
      return undefined;
    },
  },
);

interface WorldMapDisplayModeSpec {
  id: WorldMapDisplayMode;
  statName: MapStatName;
  legendColors: readonly string[];
}

const WORLD_MAP_DISPLAY_MODE_SPECS: readonly WorldMapDisplayModeSpec[] = [
  {
    id: 'none',
    statName: 'owner0',
    legendColors: ['#22FF44', '#FF3B3B', '#FFEB3B', '#76787C'],
  },
  {
    id: 'owner0',
    statName: 'owner0',
    legendColors: ['#30D158', '#5AC8FA', '#57FF59', '#006EFF', '#FFE800'],
  },
  {
    id: 'minerals0',
    statName: 'minerals0',
    legendColors: [
      MINERAL_COLORS.H,
      MINERAL_COLORS.O,
      MINERAL_COLORS.U,
      MINERAL_COLORS.L,
      MINERAL_COLORS.K,
      MINERAL_COLORS.Z,
      MINERAL_COLORS.X,
    ],
  },
  {
    id: 'terminal0',
    statName: 'terminal0',
    legendColors: ['#4FD8FF', '#9A9A9A', 'rgba(79, 216, 255, 0.7)'],
  },
  ...heatModes.map(({id}) => ({
    id,
    statName: id,
    legendColors: [],
  })),
];

function buildDisplayModeMeta(spec: WorldMapDisplayModeSpec, locale?: SupportedLocale, overview = false): WorldMapDisplayModeMeta {
  const opts = locale ? {lng: locale} : undefined;
  const heat = parseHeatMode(spec.id);
  const colors = heat
    ? [0.15, 0.43, 0.72, 1].map(ratio => heatFill(heatMetrics[heat.metric], ratio, overview))
    : spec.legendColors;
  const key = heat ? 'world.heat.' + heat.metric : 'world.modes.' + spec.id;
  const suffix = heat ? ' · ' + tDynamic('world.shortPeriods.p' + heat.period, opts) : '';
  return {
    id: spec.id,
    label: tDynamic(key + '.label', opts) + suffix,
    shortLabel: tDynamic(key + '.shortLabel', opts) + suffix,
    description: tDynamic(heat ? 'world.heat.description' : key + '.description', opts),
    statName: spec.statName,
    legend: colors.map((color, idx) => ({
      label: tDynamic((heat ? 'world.heat' : key) + '.legend' + idx, opts),
      color,
    })),
  };
}

export function partitionWorldMapDisplayModes(modes: readonly WorldMapDisplayModeMeta[]) {
  const base: WorldMapDisplayModeMeta[] = [];
  const heat: WorldMapDisplayModeMeta[] = [];
  for (const mode of modes) {
    if (parseHeatMode(mode.id)) heat.push(mode);
    else base.push(mode);
  }
  return {base, heat};
}

export function getWorldMapDisplayModes(locale?: SupportedLocale, overview = false): WorldMapDisplayModeMeta[] {
  return WORLD_MAP_DISPLAY_MODE_SPECS.map(spec => buildDisplayModeMeta(spec, locale, overview));
}

export const WORLD_MAP_DISPLAY_MODES: readonly WorldMapDisplayModeMeta[] =
  WORLD_MAP_DISPLAY_MODE_SPECS.map(spec => ({
    id: spec.id,
    statName: spec.statName,
    get label() { return buildDisplayModeMeta(spec).label; },
    get shortLabel() { return buildDisplayModeMeta(spec).shortLabel; },
    get description() { return buildDisplayModeMeta(spec).description; },
    get legend() { return buildDisplayModeMeta(spec).legend; },
  }));

export function getDisplayModeMeta(
  mode: WorldMapDisplayMode,
  locale?: SupportedLocale,
): WorldMapDisplayModeMeta {
  const spec =
    WORLD_MAP_DISPLAY_MODE_SPECS.find(m => m.id === mode) ??
    WORLD_MAP_DISPLAY_MODE_SPECS.find(m => m.id === 'owner0') ??
    WORLD_MAP_DISPLAY_MODE_SPECS[0];
  return buildDisplayModeMeta(spec, locale);
}

export interface MapRoomUser {
  id: string;
  username: string;
  badge: OfficialBadgeParams | null;
}

export interface MapRoomMineral {
  type: string;
  density: number;
}

export interface MapRoomTerminalNode {
  active: boolean;
  hits: number;
  hitsMax: number;
}

export interface MapRoomSign {
  user: string | null;
  text: string;
  time: number | null;
}

export interface MapRoomFloorSkin {
  floorBackgroundColor: string;
  floorBackgroundBrightness: number;
  floorForegroundUrl?: string;
  floorForegroundColor?: string;
  floorForegroundBrightness?: number;
  floorForegroundAlpha?: number;
  swampColor: string;
  swampStrokeColor?: string;
  roadsColor?: string;
  roadsBrightness?: number;
}

export interface MapRoomWallSkin {
  backgroundColor: string;
  backgroundBrightness: number;
  foregroundUrl?: string;
  foregroundColor?: string;
  foregroundBrightness?: number;
  foregroundAlpha?: number;
  strokeColor?: string;
  strokeBrightness?: number;
  strokeWidth?: number;
  strokeLighting?: number;
}

export interface MapRoomWallGraffiti {
  id?: string;
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
  alpha: number;
  brightness: number;
  rotation: number;
  flip: boolean;
  tiling?: boolean;
  tileScale?: number;
  lighting?: boolean;
  color?: string;
}

export interface MapRoomSkin {
  floor?: MapRoomFloorSkin;
  wall?: MapRoomWallSkin;
  graffiti?: MapRoomWallGraffiti[];
}

export type WorldMapUnitsColorMode = 'badge' | 'classic';
export type WorldMapHighlightMode = 'none' | 'claimable' | 'power';

export interface WorldMapPreferences {
  showPlayerUnits: boolean;
  unitsColorMode: WorldMapUnitsColorMode;
  showMapVisuals: boolean;
  showZones: boolean;
  highlightMode: WorldMapHighlightMode;
}

export type WorldMapPreferenceKey = keyof WorldMapPreferences;

export const DEFAULT_WORLD_MAP_PREFERENCES: WorldMapPreferences = {
  showPlayerUnits: true,
  unitsColorMode: 'badge',
  showMapVisuals: true,
  showZones: true,
  highlightMode: 'none',
};

export function normalizeWorldMapPreferences(
  raw: unknown,
  base: WorldMapPreferences = DEFAULT_WORLD_MAP_PREFERENCES,
): WorldMapPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {...base};
  }
  const obj = raw as Record<string, unknown>;
  let highlightMode: WorldMapHighlightMode = base.highlightMode;
  if (
    obj.highlightMode === 'none' ||
    obj.highlightMode === 'claimable' ||
    obj.highlightMode === 'power'
  ) {
    highlightMode = obj.highlightMode;
  } else if (obj.highlightMode === undefined && obj.highlightClaimableRooms === true) {
    highlightMode = 'claimable';
  }
  return {
    showPlayerUnits:
      typeof obj.showPlayerUnits === 'boolean' ? obj.showPlayerUnits : base.showPlayerUnits,
    unitsColorMode:
      obj.unitsColorMode === 'badge' || obj.unitsColorMode === 'classic'
        ? obj.unitsColorMode
        : base.unitsColorMode,
    showMapVisuals:
      typeof obj.showMapVisuals === 'boolean' ? obj.showMapVisuals : base.showMapVisuals,
    showZones:
      typeof obj.showZones === 'boolean' ? obj.showZones : base.showZones,
    highlightMode,
  };
}

export interface MapRoomStat {
  roomName: string;
  shard: string;
  status: 'normal' | 'closed' | 'out of borders' | string;
  noviceUntil: number | null;
  respawnUntil: number | null;
  safeMode?: boolean;
  safeModeUntil?: number | null;
  isPowerEnabled?: boolean;
  openTime: number | null;
  ownerUserId: string | null;
  ownerLevel: number;
  isClaimed: boolean;
  isReserved: boolean;
  sign: MapRoomSign | null;
  mineral: MapRoomMineral | null;
  terminalNode?: MapRoomTerminalNode | null;
  skin?: MapRoomSkin | null;
  metrics: Partial<Record<WorldMapDisplayMode, number>>;
  loadedModes: Partial<Record<WorldMapDisplayMode, boolean>>;
}

export interface NormalizedMapStatsResult {
  shard: string;
  rooms: Record<string, MapRoomStat>;
  users: Record<string, MapRoomUser>;
  statsMax: number;
}

const OTHER_PLAYER_COLORS = [
  '#38BDF8',
  '#F97316',
  '#A78BFA',
  '#F43F5E',
  '#FACC15',
  '#2DD4BF',
  '#FB7185',
  '#60A5FA',
  '#C084FC',
  '#FBBF24',
  '#34D399',
  '#818CF8',
  '#FB923C',
  '#E879F9',
  '#22D3EE',
  '#F87171',
] as const;

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getPlayerColor(userId: string | null | undefined, isMe = false): string {
  if (isMe) return '#30D158';
  const clean = String(userId ?? '').trim();
  if (!clean) return '#64748B';
  return OTHER_PLAYER_COLORS[hashString(clean) % OTHER_PLAYER_COLORS.length];
}

export function getMineralColor(mineralType: string | null | undefined): string {
  const key = String(mineralType ?? '').trim().toUpperCase();
  return MINERAL_COLORS[key] ?? '#8E8E93';
}

export function getMineralDensityLabel(
  density: number | null | undefined,
  locale?: SupportedLocale,
): string {
  const opts = locale ? {lng: locale} : undefined;
  switch (Number(density)) {
    case 1:
      return t('world.density.low', opts);
    case 2:
      return t('world.density.moderate', opts);
    case 3:
      return t('world.density.high', opts);
    case 4:
      return t('world.density.ultra', opts);
    default:
      return t('world.density.unknown', opts);
  }
}

const SAFE_CUSTOM_SHARD_RE = /^[a-zA-Z0-9_-]+$/;

/**
 * Validates and normalizes a custom map tile base URL (e.g. from `/api/version`
 * `map-url-replace` feature). Strips trailing slashes; returns `null` if invalid.
 */
export function normalizeMapTileBaseUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const clean = trimmed.replace(/\/+$/, '');
    return clean || null;
  } catch {
    return null;
  }
}

/**
 * Returns PNG map tile URL for official main server shards (`shard0..shard3`, `shardX`)
 * or any server providing a dynamic `customMapTileBaseUrl` (such as seasonal server's
 * `/api/version` `map-url-replace` S3 URL or custom/private servers).
 *
 * CRITICAL: Seasonal server (`preset === 'season'` or `shard === 'shardSeason'`) MUST
 * return `null` when `customMapTileBaseUrl` has not yet been resolved, so it never falls
 * back to the stale 2023 CloudFront `shardSeason` map tiles.
 */
export function buildOfficialMapTileUrl(
  serverUrl: string | null | undefined,
  shard: string,
  roomName: string,
  customMapTileBaseUrl?: string | null,
): string | null {
  const cleanRoom = String(roomName ?? '').trim().toUpperCase();
  if (!isValidRoomName(cleanRoom)) return null;
  const cleanShard = String(shard ?? '').trim();
  if (!cleanShard) return null;

  const preset = inferServerPreset(serverUrl ?? '');
  const cleanCustomBase = normalizeMapTileBaseUrl(customMapTileBaseUrl);

  if (cleanCustomBase) {
    if (!SAFE_CUSTOM_SHARD_RE.test(cleanShard)) return null;
    if (preset === 'season' && cleanShard !== 'shardSeason') return null;
    const encodedShard = encodeURIComponent(cleanShard);
    const encodedRoom = encodeURIComponent(cleanRoom);
    if (cleanCustomBase.endsWith(`/${encodedShard}`)) {
      return `${cleanCustomBase}/${encodedRoom}.png`;
    }
    return `${cleanCustomBase}/${encodedShard}/${encodedRoom}.png`;
  }

  if (!isValidShard(cleanShard)) return null;
  if (preset === 'season' || cleanShard === 'shardSeason') return null;
  if (preset !== 'official') return null;
  return `${OFFICIAL_MAP_TILE_CDN_BASE}/${encodeURIComponent(cleanShard)}/${encodeURIComponent(cleanRoom)}.png`;
}

function extractNumericStat(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === 'boolean') {
    return raw ? 1 : 0;
  }
  if (Array.isArray(raw)) {
    let sum = 0;
    let found = false;
    for (const item of raw) {
      if (typeof item === 'number' && Number.isFinite(item)) {
        sum += item;
        found = true;
      } else if (item && typeof item === 'object') {
        const val = Number((item as Record<string, unknown>).value);
        if (Number.isFinite(val)) {
          sum += val;
          found = true;
        }
      }
    }
    return found ? sum : 0;
  }
  if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    if (rec.value !== undefined) {
      const val = Number(rec.value);
      return Number.isFinite(val) ? val : null;
    }
  }
  return null;
}

function parseTimestamp(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function isZoneActive(untilTimestamp: number | null | undefined, nowMs = Date.now()): boolean {
  return typeof untilTimestamp === 'number' && Number.isFinite(untilTimestamp) && untilTimestamp > nowMs;
}

export type ClaimableRoomStatInput = Pick<
  MapRoomStat,
  'status' | 'ownerUserId' | 'ownerLevel' | 'isClaimed' | 'isReserved' | 'openTime' | 'noviceUntil' | 'respawnUntil'
>;

/**
 * Evaluates whether a room is currently claimable according to official Screeps rules:
 * - Valid normal controller room (excludes highways, center portal rooms, and Source Keeper rooms)
 * - Loaded room stat with `status === 'normal'`
 * - No active owner/reservation (`own` absent)
 * - Not locked by a future `openTime`
 * - Not inside an active (unexpired) Novice or Respawn zone
 */
export function isRoomClaimable(
  roomName: string,
  stat: Partial<ClaimableRoomStatInput> | null | undefined,
  nowMs = Date.now(),
): boolean {
  const parsed = parseRoomName(roomName);
  if (!parsed) return false;
  if (classifyRoomSector(parsed.wx, parsed.wy) !== 'normal') return false;
  if (!stat) return false;

  const status = typeof stat.status === 'string' && stat.status ? stat.status : 'normal';
  if (status !== 'normal') return false;

  if (
    Boolean(stat.ownerUserId) ||
    Boolean(stat.isClaimed) ||
    Boolean(stat.isReserved) ||
    (typeof stat.ownerLevel === 'number' && Number.isFinite(stat.ownerLevel) && stat.ownerLevel > 0)
  ) {
    return false;
  }

  if (typeof stat.openTime === 'number' && Number.isFinite(stat.openTime) && stat.openTime > nowMs) {
    return false;
  }

  if (isZoneActive(stat.noviceUntil, nowMs) || isZoneActive(stat.respawnUntil, nowMs)) {
    return false;
  }

  return true;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function coerceSkinNumber(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return fallback;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function coerceSkinUnit(value: unknown, fallback: number): number {
  const num = coerceSkinNumber(value, fallback);
  if (num < 0) return 0;
  if (num > 1) return 1;
  return num;
}

function coerceSkinBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value !== 0 : fallback;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') return true;
    if (lower === 'false' || lower === '0' || lower === 'no' || lower === '') return false;
  }
  return fallback;
}

function parseSkinHexColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toLowerCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return `#${raw.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{8}$/.test(raw)) {
    return `#${raw.slice(0, 6).toLowerCase()}`;
  }
  return undefined;
}

function normalizeSkinHexColor(value: unknown, fallback: string): string {
  return parseSkinHexColor(value) ?? fallback;
}

function isSafeHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function mergeSkinProps(
  rawProps: unknown,
  rawActive: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  if (isPlainRecord(rawProps)) {
    for (const [key, desc] of Object.entries(rawProps)) {
      if (isPlainRecord(desc) && desc.default !== undefined) {
        merged[key] = desc.default;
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

function extractRoomSkinFromMapStats(
  rawRoomDecorations: unknown,
  topLevelTemplates: Record<string, Record<string, unknown>>,
): MapRoomSkin | null {
  if (!Array.isArray(rawRoomDecorations) || rawRoomDecorations.length === 0) {
    return null;
  }

  let floor: MapRoomFloorSkin | undefined;
  let wall: MapRoomWallSkin | undefined;
  const graffiti: MapRoomWallGraffiti[] = [];

  for (const rawEntry of rawRoomDecorations) {
    if (!isPlainRecord(rawEntry)) continue;
    const active = isPlainRecord(rawEntry.active) ? rawEntry.active : null;
    if (!active) continue;

    let template: Record<string, unknown> | null = null;
    if (typeof rawEntry.decoration === 'string' && rawEntry.decoration.trim()) {
      template = topLevelTemplates[rawEntry.decoration.trim()] ?? null;
    } else if (isPlainRecord(rawEntry.decoration)) {
      template = rawEntry.decoration;
    }
    if (!template) continue;

    const merged = mergeSkinProps(template.props, active);
    if (!coerceSkinBoolean(merged.world, false)) {
      continue;
    }

    const decoType = typeof template.type === 'string' ? template.type.trim() : '';
    if (decoType === 'floorLandscape' || decoType === 'landscape') {
      const floorForegroundUrl = isSafeHttpsUrl(template.floorForegroundUrl)
        ? template.floorForegroundUrl.trim()
        : undefined;
      const floorForegroundColor = parseSkinHexColor(merged.floorForegroundColor);
      const hasFloorForeground = Boolean(floorForegroundUrl || floorForegroundColor);
      floor = {
        floorBackgroundColor: normalizeSkinHexColor(merged.floorBackgroundColor, '#555555'),
        floorBackgroundBrightness: Math.max(0, coerceSkinNumber(merged.floorBackgroundBrightness, 1)),
        ...(floorForegroundUrl ? {floorForegroundUrl} : {}),
        ...(hasFloorForeground
          ? {
              floorForegroundColor: floorForegroundColor ?? '#ffffff',
              floorForegroundBrightness: Math.max(0, coerceSkinNumber(merged.floorForegroundBrightness, 1)),
              floorForegroundAlpha: Math.max(0, Math.min(2, coerceSkinNumber(merged.floorForegroundAlpha, 1))),
            }
          : {}),
        swampColor: normalizeSkinHexColor(merged.swampColor, '#4a501e'),
        swampStrokeColor: normalizeSkinHexColor(merged.swampStrokeColor, '#4a501e'),
        roadsColor: normalizeSkinHexColor(merged.roadsColor, '#aaaaaa'),
        roadsBrightness: Math.max(0, coerceSkinNumber(merged.roadsBrightness, 1)),
      };
    }

    if (decoType === 'wallLandscape' || decoType === 'landscape') {
      const foregroundUrl = isSafeHttpsUrl(template.foregroundUrl)
        ? template.foregroundUrl.trim()
        : undefined;
      const foregroundColor = parseSkinHexColor(merged.foregroundColor);
      const hasWallForeground = Boolean(foregroundUrl || foregroundColor);
      wall = {
        backgroundColor: normalizeSkinHexColor(merged.backgroundColor, '#111111'),
        backgroundBrightness: Math.max(0, coerceSkinNumber(merged.backgroundBrightness, 1)),
        ...(foregroundUrl ? {foregroundUrl} : {}),
        ...(hasWallForeground
          ? {
              foregroundColor: foregroundColor ?? '#ffffff',
              foregroundBrightness: Math.max(0, coerceSkinNumber(merged.foregroundBrightness, 1)),
              foregroundAlpha: Math.max(0, Math.min(2, coerceSkinNumber(merged.foregroundAlpha, 1))),
            }
          : {}),
        strokeColor: normalizeSkinHexColor(merged.strokeColor, '#000000'),
        strokeBrightness: Math.max(0, coerceSkinNumber(merged.strokeBrightness, 1)),
        strokeWidth: Math.max(0, coerceSkinNumber(merged.strokeWidth, 10)),
        strokeLighting: Math.max(0, Math.min(2, coerceSkinNumber(merged.strokeLighting, 0))),
      };
    }

    if (decoType === 'wallGraffiti') {
      const graphics = Array.isArray(template.graphics) ? template.graphics : [];
      const baseId = typeof rawEntry._id === 'string' && rawEntry._id.trim() ? rawEntry._id.trim() : undefined;
      const tiling = coerceSkinBoolean(
        merged.tiling !== undefined ? merged.tiling : template.tiling,
        false,
      );
      const tileScale = Math.max(
        0.01,
        coerceSkinNumber(
          merged.tileScale !== undefined ? merged.tileScale : template.tileScale,
          100,
        ),
      );
      for (let gi = 0; gi < graphics.length; gi++) {
        const g = graphics[gi];
        if (!isPlainRecord(g) || !isSafeHttpsUrl(g.url)) continue;
        if (typeof g.visible === 'string' && g.visible.trim()) {
          if (!coerceSkinBoolean(merged[g.visible.trim()], true)) continue;
        }
        const alphaProp = typeof g.alpha === 'string' && g.alpha.trim() ? g.alpha.trim() : 'alpha';
        const colorProp = typeof g.color === 'string' && g.color.trim() ? g.color.trim() : '';
        const width = coerceSkinNumber(merged.width, 5);
        const height = coerceSkinNumber(merged.height, 5);
        if (width <= 0 || height <= 0) continue;
        const alpha = coerceSkinUnit(merged[alphaProp] ?? merged.alpha, 1);
        if (alpha <= 0) continue;

        const color = colorProp ? parseSkinHexColor(merged[colorProp]) : undefined;
        graffiti.push({
          ...(baseId ? {id: graphics.length > 1 ? `${baseId}:${gi}` : baseId} : {}),
          url: g.url.trim(),
          x: coerceSkinNumber(merged.x, 0),
          y: coerceSkinNumber(merged.y, 0),
          width,
          height,
          alpha,
          brightness: Math.max(0, coerceSkinNumber(merged.brightness, 1)),
          rotation: coerceSkinNumber(merged.rotation, 0),
          flip: coerceSkinBoolean(merged.flip, false),
          tiling,
          tileScale,
          lighting: coerceSkinBoolean(merged.lighting, false),
          ...(color ? {color} : {}),
        });
      }
    }
  }

  if (!floor && !wall && graffiti.length === 0) {
    return null;
  }

  return {
    ...(floor ? {floor} : {}),
    ...(wall ? {wall} : {}),
    ...(graffiti.length > 0 ? {graffiti} : {}),
  };
}

const metricKeys: WorldMapDisplayMode[] = heatModes.map(item => item.id);

const DEFAULT_TERMINAL_NODE_HITS_MAX = 2_000_000;
const TERMINAL_NODE_REPAIR_PER_TICK = 400;

export interface WorldRoomTerminalNodeSummary {
  summary: string;
  tone: 'active' | 'warning' | 'muted';
}

/**
 * Formats terminal node status and repair/activation countdown for world room details.
 */
export function formatWorldRoomTerminalNodeStatus(
  stat: Pick<MapRoomStat, 'terminalNode' | 'loadedModes'> | undefined,
  displayMode: WorldMapDisplayMode,
  locale?: SupportedLocale,
): WorldRoomTerminalNodeSummary | null {
  if (displayMode !== 'terminal0' && stat?.terminalNode === undefined) {
    return null;
  }
  const opts = locale ? {lng: locale} : undefined;
  const node = stat?.terminalNode;
  if (node === undefined) {
    return {
      summary: stat?.loadedModes?.terminal0
        ? t('components.worldRoomSheet.terminalNone', opts)
        : t('components.worldRoomSheet.terminalLoading', opts),
      tone: 'muted',
    };
  }
  if (node === null) {
    return {
      summary: t('components.worldRoomSheet.terminalNone', opts),
      tone: 'muted',
    };
  }
  const hitsMax = node.hitsMax > 0 ? node.hitsMax : DEFAULT_TERMINAL_NODE_HITS_MAX;
  const hits = Math.max(0, node.hits);
  const isDamaged = hits < hitsMax;
  if (node.active && !isDamaged) {
    return {
      summary: t('components.worldRoomSheet.terminalActive', opts),
      tone: 'active',
    };
  }
  const remainTicks = isDamaged
    ? Math.max(1, Math.ceil((hitsMax - hits) / TERMINAL_NODE_REPAIR_PER_TICK))
    : 0;
  if (node.active) {
    return {
      summary: t('components.worldRoomSheet.terminalActiveDamaged', {
        percent: formatPercent((hits / hitsMax) * 100),
        ticks: formatTicks(remainTicks, locale),
        ...opts,
      }),
      tone: 'warning',
    };
  }
  if (isDamaged) {
    return {
      summary: t('components.worldRoomSheet.terminalRegrowing', {
        ticks: formatTicks(remainTicks, locale),
        ...opts,
      }),
      tone: 'warning',
    };
  }
  return {
    summary: t('components.worldRoomSheet.terminalInactive', opts),
    tone: 'warning',
  };
}

function extractStatsMax(
  rawStatsMax: unknown,
  requestedMode?: WorldMapDisplayMode,
): number {
  if (typeof rawStatsMax === 'number' || typeof rawStatsMax === 'string') {
    const parsed = Number(rawStatsMax);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  if (isPlainRecord(rawStatsMax)) {
    const statKey = requestedMode ? getDisplayModeMeta(requestedMode).statName : null;
    if (statKey) {
      const direct = Number(rawStatsMax[statKey]);
      if (Number.isFinite(direct) && direct > 0) {
        return direct;
      }
    }
    let fallbackMax = 0;
    for (const val of Object.values(rawStatsMax)) {
      const parsed = Number(val);
      if (Number.isFinite(parsed) && parsed > fallbackMax) {
        fallbackMax = parsed;
      }
    }
    return fallbackMax;
  }
  return 0;
}

export function normalizeMapStatsResponse(
  payload: unknown,
  shard: string,
  requestedMode?: WorldMapDisplayMode,
): NormalizedMapStatsResult {
  const rec = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const rawUsers = rec.users && typeof rec.users === 'object' ? (rec.users as Record<string, unknown>) : {};
  const rawStats = rec.stats && typeof rec.stats === 'object' ? (rec.stats as Record<string, unknown>) : {};
  const rawDecorations =
    rec.decorations && typeof rec.decorations === 'object' && !Array.isArray(rec.decorations)
      ? (rec.decorations as Record<string, unknown>)
      : {};
  let statsMax = extractStatsMax(rec.statsMax, requestedMode);

  const decorationTemplates: Record<string, Record<string, unknown>> = {};
  for (const [decoId, rawSpec] of Object.entries(rawDecorations)) {
    if (!isPlainRecord(rawSpec)) continue;
    decorationTemplates[decoId] = rawSpec;
    if (typeof rawSpec._id === 'string' && rawSpec._id.trim() && rawSpec._id !== decoId) {
      decorationTemplates[rawSpec._id.trim()] = rawSpec;
    }
  }

  const users: Record<string, MapRoomUser> = {};
  for (const [uid, info] of Object.entries(rawUsers)) {
    if (!info || typeof info !== 'object') continue;
    const u = info as Record<string, unknown>;
    const id = typeof u._id === 'string' && u._id ? u._id : uid;
    const username = typeof u.username === 'string' && u.username ? u.username : id;
    const badge = u.badge && typeof u.badge === 'object' ? (u.badge as OfficialBadgeParams) : null;
    users[id] = {id, username, badge};
    if (uid !== id) {
      users[uid] = {id, username, badge};
    }
  }

  const rooms: Record<string, MapRoomStat> = {};
  for (const [rawRoomName, rawRoom] of Object.entries(rawStats)) {
    const roomName = rawRoomName.trim().toUpperCase();
    if (!isValidRoomName(roomName) || !rawRoom || typeof rawRoom !== 'object') continue;
    const r = rawRoom as Record<string, unknown>;

    const status = typeof r.status === 'string' && r.status ? r.status : 'normal';
    const noviceUntil = parseTimestamp(r.novice);
    const respawnUntil = parseTimestamp(r.respawnArea ?? r.respawn);
    const openTime = parseTimestamp(r.openTime);

    const ownObj = r.own && typeof r.own === 'object' ? (r.own as Record<string, unknown>) : null;
    const ownerUserId = ownObj && typeof ownObj.user === 'string' && ownObj.user ? ownObj.user : null;
    const rawLevel = ownObj ? Number(ownObj.level) : 0;
    const ownerLevel = Number.isFinite(rawLevel) && rawLevel > 0 ? Math.min(8, Math.round(rawLevel)) : 0;

    const signObj = r.sign && typeof r.sign === 'object' ? (r.sign as Record<string, unknown>) : null;
    const sign: MapRoomSign | null = signObj && typeof signObj.text === 'string'
      ? {
          user: typeof signObj.user === 'string' ? signObj.user : null,
          text: signObj.text,
          time: parseTimestamp(signObj.time),
        }
      : null;

    const mineralObj =
      r.minerals0 && typeof r.minerals0 === 'object'
        ? (r.minerals0 as Record<string, unknown>)
        : null;
    const mineralType =
      mineralObj && typeof (mineralObj.type ?? mineralObj.mineralType) === 'string'
        ? String(mineralObj.type ?? mineralObj.mineralType).toUpperCase()
        : null;
    const mineralDensityRaw = mineralObj ? Number(mineralObj.density) : 0;
    const mineral: MapRoomMineral | null = mineralType
      ? {
          type: mineralType,
          density: Number.isFinite(mineralDensityRaw) && mineralDensityRaw > 0 ? mineralDensityRaw : 2,
        }
      : null;

    const metrics: Partial<Record<WorldMapDisplayMode, number>> = {};
    for (const key of metricKeys) {
      if (r[key] !== undefined) {
        const val = extractNumericStat(r[key]);
        if (val !== null) {
          metrics[key] = val;
        }
      }
    }

    const loadedModes: Partial<Record<WorldMapDisplayMode, boolean>> = {};
    if (requestedMode) {
      loadedModes[requestedMode] = true;
      if (requestedMode === 'owner0' || requestedMode === 'none') {
        loadedModes.none = true;
        loadedModes.owner0 = true;
      }
    }
    if (mineral) {
      loadedModes.minerals0 = true;
    }

    let terminalNode: MapRoomTerminalNode | null | undefined;
    if (requestedMode === 'terminal0' || 'terminalNode' in r) {
      const rawTn = r.terminalNode;
      if (rawTn && typeof rawTn === 'object') {
        const tn = rawTn as Record<string, unknown>;
        const rawHits = Number(tn.hits);
        const rawHitsMax = Number(tn.hitsMax);
        terminalNode = {
          active: Boolean(tn.active),
          hits: Number.isFinite(rawHits) ? Math.max(0, rawHits) : 0,
          hitsMax:
            Number.isFinite(rawHitsMax) && rawHitsMax > 0
              ? rawHitsMax
              : DEFAULT_TERMINAL_NODE_HITS_MAX,
        };
      } else {
        terminalNode = null;
      }
      loadedModes.terminal0 = true;
    }

    for (const key of metricKeys) {
      if (metrics[key] !== undefined) loadedModes[key] = true;
    }
    if (requestedMode) statsMax = Math.max(statsMax, metrics[requestedMode] ?? 0);
    const safeModeUntil = typeof r.safeMode === 'number' ? parseTimestamp(r.safeMode) : null;
    const power = r.isPowerEnabled ?? r.powerEnabled;
    const skin = extractRoomSkinFromMapStats(r.decorations, decorationTemplates);

    rooms[roomName] = {
      roomName,
      shard,
      status,
      noviceUntil,
      respawnUntil,
      safeMode: r.safeMode === undefined ? undefined : r.safeMode === true || !!safeModeUntil,
      safeModeUntil,
      isPowerEnabled: typeof power === 'boolean' ? power : undefined,
      openTime,
      ownerUserId,
      ownerLevel,
      isClaimed: Boolean(ownerUserId && ownerLevel > 0),
      isReserved: Boolean(ownerUserId && ownerLevel === 0),
      sign,
      mineral,
      ...(terminalNode !== undefined ? {terminalNode} : {}),
      skin,
      metrics,
      loadedModes,
    };
  }

  return {
    shard,
    rooms,
    users,
    statsMax,
  };
}

export function mergeMapRoomStat(
  existing: MapRoomStat | undefined,
  incoming: MapRoomStat,
): MapRoomStat {
  if (!existing) return incoming;

  const hasOwnershipSnapshot = Boolean(
    incoming.loadedModes.owner0 || incoming.loadedModes.none,
  );
  const hasMineralSnapshot = Boolean(incoming.loadedModes.minerals0);
  const hasTerminalNodeSnapshot = Boolean(
    incoming.loadedModes.terminal0 || incoming.terminalNode !== undefined,
  );

  const ownerUserId = hasOwnershipSnapshot
    ? incoming.ownerUserId
    : (incoming.ownerUserId ?? existing.ownerUserId);
  const useIncomingOwnership = hasOwnershipSnapshot || incoming.ownerUserId !== null;

  const nextMetrics: Partial<Record<WorldMapDisplayMode, number>> = {
    ...existing.metrics,
    ...incoming.metrics,
  };
  for (const metricMode of metricKeys) {
    if (incoming.loadedModes[metricMode] && incoming.metrics[metricMode] === undefined) {
      delete nextMetrics[metricMode];
    }
  }

  return {
    ...existing,
    ...incoming,
    safeMode: incoming.safeMode ?? existing.safeMode,
    safeModeUntil: incoming.safeMode === undefined ? existing.safeModeUntil : incoming.safeModeUntil,
    isPowerEnabled: incoming.isPowerEnabled ?? existing.isPowerEnabled,
    status: !hasOwnershipSnapshot && incoming.status === 'normal' ? existing.status : incoming.status,
    ownerUserId,
    ownerLevel: useIncomingOwnership ? incoming.ownerLevel : existing.ownerLevel,
    isClaimed: useIncomingOwnership ? incoming.isClaimed : existing.isClaimed,
    isReserved: useIncomingOwnership ? incoming.isReserved : existing.isReserved,
    sign: hasOwnershipSnapshot ? incoming.sign : (incoming.sign ?? existing.sign),
    mineral: hasMineralSnapshot ? incoming.mineral : (incoming.mineral ?? existing.mineral),
    ...(hasTerminalNodeSnapshot
      ? {terminalNode: incoming.terminalNode}
      : existing.terminalNode !== undefined
        ? {terminalNode: existing.terminalNode}
        : {}),
    skin:
      incoming.skin != null
        ? incoming.skin
        : hasOwnershipSnapshot && incoming.skin === null
          ? null
          : (existing.skin ?? null),
    noviceUntil: hasOwnershipSnapshot
      ? incoming.noviceUntil
      : (incoming.noviceUntil ?? existing.noviceUntil),
    respawnUntil: hasOwnershipSnapshot
      ? incoming.respawnUntil
      : (incoming.respawnUntil ?? existing.respawnUntil),
    openTime: hasOwnershipSnapshot ? incoming.openTime : (incoming.openTime ?? existing.openTime),
    metrics: nextMetrics,
    loadedModes: {
      ...existing.loadedModes,
      ...incoming.loadedModes,
    },
  };
}

interface DemoFactionSeed {
  id: string;
  username: string;
  badge: OfficialBadgeParams;
  rooms: Record<string, Array<{name: string; level: number; mineral?: string}>>;
}

const DEMO_WORLD_FACTIONS: readonly DemoFactionSeed[] = [
  {
    id: 'demo_user_001',
    username: 'DemoCommander',
    badge: {type: 3, color1: '#1C2541', color2: '#3A86FF', color3: '#4CC9F0', param: 4, flip: false},
    rooms: {
      shard0: [
        {name: 'W14N23', level: 8, mineral: 'X'},
        {name: 'W15N22', level: 7, mineral: 'L'},
        {name: 'W14N22', level: 0, mineral: 'O'},
        {name: 'W13N23', level: 0, mineral: 'H'},
      ],
      shard1: [
        {name: 'E23S11', level: 6, mineral: 'U'},
        {name: 'E24S12', level: 4, mineral: 'H'},
        {name: 'E23S12', level: 0, mineral: 'K'},
      ],
      shard2: [
        {name: 'W8S4', level: 5, mineral: 'K'},
        {name: 'W8S5', level: 0, mineral: 'Z'},
      ],
    },
  },
  {
    id: 'demo_p_11',
    username: 'VertexSpan',
    badge: {type: 8, color1: '#FFD60A', color2: '#2C2406', color3: '#FFFFFF', param: 5, flip: false},
    rooms: {
      shard0: [
        {name: 'W12N24', level: 8, mineral: 'Z'},
        {name: 'W12N23', level: 6, mineral: 'U'},
        {name: 'W11N24', level: 0, mineral: 'O'},
        {name: 'W3N12', level: 8, mineral: 'X'},
        {name: 'W4N12', level: 7, mineral: 'K'},
      ],
      shard1: [
        {name: 'E21S12', level: 7, mineral: 'L'},
        {name: 'E21S13', level: 0, mineral: 'H'},
      ],
      shard2: [{name: 'W6S3', level: 7, mineral: 'U'}],
    },
  },
  {
    id: 'demo_p_13',
    username: 'CygnusBay',
    badge: {type: 5, color1: '#5AC8FA', color2: '#102430', color3: '#FFFFFF', param: 16, flip: false},
    rooms: {
      shard0: [
        {name: 'W17N23', level: 8, mineral: 'K'},
        {name: 'W17N22', level: 7, mineral: 'H'},
        {name: 'W16N22', level: 0, mineral: 'Z'},
        {name: 'E11N24', level: 8, mineral: 'L'},
      ],
      shard1: [
        {name: 'E26S11', level: 8, mineral: 'X'},
        {name: 'E26S12', level: 6, mineral: 'O'},
      ],
      shard2: [{name: 'W11S4', level: 6, mineral: 'L'}],
    },
  },
  {
    id: 'demo_p_10',
    username: 'KestrelOps',
    badge: {type: 14, color1: '#FF375F', color2: '#2C0E18', color3: '#FFD60A', param: 19, flip: false},
    rooms: {
      shard0: [
        {name: 'W14N27', level: 8, mineral: 'U'},
        {name: 'W13N27', level: 7, mineral: 'X'},
        {name: 'W13N28', level: 0, mineral: 'L'},
      ],
      shard1: [
        {name: 'E24S8', level: 8, mineral: 'Z'},
        {name: 'E23S8', level: 5, mineral: 'H'},
      ],
      shard2: [{name: 'W7S7', level: 8, mineral: 'X'}],
    },
  },
  {
    id: 'demo_p_14',
    username: 'StratosRim',
    badge: {type: 17, color1: '#FF9F0A', color2: '#23190B', color3: '#FF453A', param: 10, flip: true},
    rooms: {
      shard0: [
        {name: 'W16N19', level: 6, mineral: 'O'},
        {name: 'W15N19', level: 5, mineral: 'Z'},
      ],
      shard1: [{name: 'E22S14', level: 7, mineral: 'K'}],
      shard2: [
        {name: 'W9S2', level: 7, mineral: 'O'},
        {name: 'W8S2', level: 0, mineral: 'H'},
      ],
    },
  },
  {
    id: 'demo_p_15',
    username: 'PrismVault',
    badge: {type: 10, color1: '#30D158', color2: '#0F2616', color3: '#64D2FF', param: 8, flip: false},
    rooms: {
      shard0: [
        {name: 'W12N19', level: 5, mineral: 'L'},
        {name: 'W11N19', level: 4, mineral: 'H'},
      ],
      shard1: [{name: 'E27S14', level: 6, mineral: 'U'}],
      shard2: [{name: 'W4S6', level: 6, mineral: 'Z'}],
    },
  },
];

export function getDemoWorldRooms(userId: string): Record<string, string[]> | undefined {
  const faction = DEMO_WORLD_FACTIONS.find(item => item.id === userId);
  if (!faction) return undefined;
  return Object.fromEntries(Object.entries(faction.rooms).map(([shard, rooms]) => [
    shard, rooms.filter(room => room.level > 0).map(room => room.name),
  ]));
}

const ALL_MINERAL_TYPES = ['H', 'O', 'U', 'L', 'K', 'Z', 'X'] as const;

export interface DemoWorldMapResult {
  shard: string;
  rooms: Record<string, MapRoomStat>;
  users: Record<string, MapRoomUser>;
  terrains: Record<string, string>;
  statsMax: Record<WorldMapDisplayMode, number>;
}

/**
 * Generates deterministic, rich official-format world map stats for Demo mode.
 */
export function createDemoWorldMapState(
  shard: string,
  rooms: readonly string[],
  nowMs = Date.now(),
): DemoWorldMapResult {
  const users: Record<string, MapRoomUser> = {};
  const explicitByRoom = new Map<
    string,
    {userId: string; level: number; mineral?: string}
  >();

  for (const faction of DEMO_WORLD_FACTIONS) {
    users[faction.id] = {
      id: faction.id,
      username: faction.username,
      badge: faction.badge,
    };
    const shardRooms = faction.rooms[shard] ?? [];
    for (const item of shardRooms) {
      explicitByRoom.set(item.name, {
        userId: faction.id,
        level: item.level,
        mineral: item.mineral,
      });
    }
  }

  const outRooms: Record<string, MapRoomStat> = {};
  const terrains: Record<string, string> = {};
  const noviceExpire = nowMs + 1000 * 60 * 60 * 24 * 6;
  const respawnExpire = nowMs + 1000 * 60 * 60 * 24 * 4;

  const nonMeFactions = DEMO_WORLD_FACTIONS.slice(1);
  const statsMax = Object.fromEntries(WORLD_MAP_DISPLAY_MODE_SPECS.map(({id}) => [id, 0])) as Record<WorldMapDisplayMode, number>;
  Object.assign(statsMax, {owner0: 8, minerals0: 4, terminal0: DEFAULT_TERMINAL_NODE_HITS_MAX});

  for (const rawName of rooms) {
    const parsed = parseRoomName(rawName);
    if (!parsed) continue;
    const {roomName, wx, wy} = parsed;
    const sectorKind = classifyRoomSector(wx, wy);
    const seed = hashString(`${shard}:${roomName}`);
    const explicit = explicitByRoom.get(roomName);

    // Deterministic showcase Novice & Respawn pockets near W18N27..W19N28 and W11N27..W12N28
    const isDemoNovice =
      shard === 'shard0' &&
      sectorKind === 'normal' &&
      !explicit &&
      wx >= -20 &&
      wx <= -18 &&
      wy >= -29 &&
      wy <= -27;
    const isDemoRespawn =
      shard === 'shard0' &&
      sectorKind === 'normal' &&
      !explicit &&
      wx >= -13 &&
      wx <= -11 &&
      wy >= -29 &&
      wy <= -28;

    let ownerUserId: string | null = explicit?.userId ?? null;
    let ownerLevel = explicit?.level ?? 0;

    // Populate scattered distant territories deterministically so scrolling far stays interesting
    if (!explicit && sectorKind === 'normal' && !isDemoNovice && !isDemoRespawn) {
      const roll = seed % 100;
      if (roll < 16) {
        const picked = nonMeFactions[seed % nonMeFactions.length];
        ownerUserId = picked.id;
        ownerLevel = roll < 5 ? 0 : ((seed >> 3) % 7) + 2;
      }
    }

    const mineral: MapRoomMineral | null =
      sectorKind === 'highway' || sectorKind === 'center'
        ? null
        : {
            type: explicit?.mineral ?? ALL_MINERAL_TYPES[seed % ALL_MINERAL_TYPES.length],
            density: ((seed >> 5) % 4) + 1,
          };

    const harvested =
      sectorKind === 'highway'
        ? 0
        : ownerLevel > 0
          ? 120_000 + ownerLevel * 52_000 + (seed % 75_000)
          : ownerUserId
            ? 80_000 + (seed % 60_000)
            : sectorKind === 'sk'
              ? 40_000 + (seed % 90_000)
              : 0;

    const controlled =
      ownerLevel > 0
        ? ownerLevel === 8
          ? 54_000 + (seed % 90_000)
          : 110_000 + ownerLevel * 38_000 + (seed % 80_000)
        : 0;

    const powerMetric =
      sectorKind === 'highway'
        ? seed % 5 === 0
          ? 6_000 + (seed % 4_000)
          : 1
        : sectorKind === 'center'
          ? 5_000
          : ownerLevel === 8
            ? 1_200 + (seed % 2_000)
            : 0;

    const hourly = {
      energyHarvested: harvested,
      energyControl: controlled,
      energyConstruction: harvested * 0.12,
      energyCreeps: harvested * 0.32,
      creepsProduced: harvested / 250,
      creepsLost: harvested / 310,
      powerProcessed: ownerLevel === 8 ? powerMetric : 0,
      pvpDamage:
        sectorKind === 'highway'
          ? 0
          : ownerLevel > 0
            ? roomName === 'W15N22'
              ? 45_000
              : seed % 4 === 0
                ? 12_000 + (seed % 38_000)
                : 1_200 + (seed % 3_500)
            : sectorKind === 'sk' && seed % 3 === 0
              ? 8_000 + (seed % 14_000)
              : 0,
    };
    const demoTerminalNode: MapRoomTerminalNode | null =
      sectorKind !== 'normal'
        ? null
        : roomName === 'W14N24' || (roomName !== 'W14N23' && seed % 13 === 0)
          ? null
          : roomName === 'W15N23' || (roomName !== 'W14N23' && seed % 17 === 0)
            ? {active: false, hits: 1_240_000, hitsMax: DEFAULT_TERMINAL_NODE_HITS_MAX}
            : roomName === 'W14N22' || (roomName !== 'W14N23' && seed % 11 === 0)
              ? {active: true, hits: 1_450_000, hitsMax: DEFAULT_TERMINAL_NODE_HITS_MAX}
              : {active: true, hits: DEFAULT_TERMINAL_NODE_HITS_MAX, hitsMax: DEFAULT_TERMINAL_NODE_HITS_MAX};
    const metrics: MapRoomStat['metrics'] = {};
    const loadedModes: MapRoomStat['loadedModes'] = {
      none: true,
      owner0: true,
      minerals0: true,
      terminal0: true,
    };
    for (const {metric, period, id} of heatModes) {
      const value = Math.round(hourly[metric] * (period === 8 ? 1 : period === 180 ? 24 : 168));
      metrics[id] = value;
      loadedModes[id] = true;
      statsMax[id] = Math.max(statsMax[id], value);
    }

    const demoGraffitiDiamondUri =
      'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><polygon points="32,4 60,32 32,60 4,32" fill="white"/></svg>',
      );

    outRooms[roomName] = {
      roomName,
      shard,
      status: 'normal',
      noviceUntil: isDemoNovice ? noviceExpire : null,
      respawnUntil: isDemoRespawn ? respawnExpire : null,
      openTime: null,
      ownerUserId,
      ownerLevel,
      isClaimed: Boolean(ownerUserId && ownerLevel > 0),
      isReserved: Boolean(ownerUserId && ownerLevel === 0),
      sign:
        ownerUserId === 'demo_user_001' && ownerLevel >= 7
          ? {
              user: 'demo_user_001',
              text: t('demo.roomDemo.worldSign', {roomName}),
              time: 68_410_000,
            }
          : null,
      mineral,
      terminalNode: demoTerminalNode,
      skin:
        shard === 'shard0' && roomName === 'W14N23'
          ? {
              floor: {
                floorBackgroundColor: '#362747',
                floorBackgroundBrightness: 1,
                floorForegroundColor: '#6B4E9B',
                floorForegroundBrightness: 1,
                floorForegroundAlpha: 0.45,
                swampColor: '#2E5957',
                swampStrokeColor: '#48A999',
                roadsColor: '#9E8CC2',
                roadsBrightness: 1,
              },
              wall: {
                backgroundColor: '#1E142B',
                backgroundBrightness: 1,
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
                  url: demoGraffitiDiamondUri,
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
            }
          : shard === 'shard0' && roomName === 'W15N22'
            ? {
                floor: {
                  floorBackgroundColor: '#5B232B',
                  floorBackgroundBrightness: 0.9,
                  floorForegroundColor: '#9D3B46',
                  floorForegroundBrightness: 1,
                  floorForegroundAlpha: 0.4,
                  swampColor: '#69411E',
                  swampStrokeColor: '#B5742E',
                  roadsColor: '#C48A8A',
                  roadsBrightness: 1,
                },
                wall: {
                  backgroundColor: '#260E14',
                  backgroundBrightness: 1,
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
                    url: demoGraffitiDiamondUri,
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
              }
            : null,
      safeMode: ownerUserId === 'demo_user_001' && ownerLevel === 8,
      isPowerEnabled: ownerLevel === 8 || (sectorKind === 'normal' && !ownerUserId && seed % 9 === 0),
      metrics,
      loadedModes,
    };

    terrains[roomName] = generateMockTerrainEncoded(roomName);
  }

  return {
    shard,
    rooms: outRooms,
    users,
    terrains,
    statsMax,
  };
}
