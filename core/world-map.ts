import type {OfficialBadgeParams} from './badge.ts';
import {t, tDynamic, type SupportedLocale} from './i18n/index.ts';
import {inferServerPreset, isValidRoomName, isValidShard} from './screeps-routing.ts';
import {generateMockTerrainEncoded} from './terrain.ts';
import {classifyRoomSector, parseRoomName} from './world-coords.ts';

export type WorldMapDisplayMode =
  | 'none'
  | 'owner0'
  | 'claim0'
  | 'minerals0'
  | 'power0'
  | 'energyHarvested8'
  | 'energyControl8';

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
    legendColors: ['#30D158', '#5AC8FA', '#34C759', '#FFD60A'],
  },
  {
    id: 'claim0',
    statName: 'claim0',
    legendColors: ['#30D158', '#FF6B6B', '#FF9F0A', '#38BDF8'],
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
    id: 'power0',
    statName: 'power0',
    legendColors: ['#FF453A', '#BF5AF2', '#FF9F0A', '#FF375F'],
  },
  {
    id: 'energyHarvested8',
    statName: 'energyHarvested8',
    legendColors: ['#453214', '#D97706', '#F59E0B', '#FDE047'],
  },
  {
    id: 'energyControl8',
    statName: 'energyControl8',
    legendColors: ['#172554', '#2563EB', '#38BDF8', '#A5F3FC'],
  },
] as const;

function buildDisplayModeMeta(
  spec: WorldMapDisplayModeSpec,
  locale?: SupportedLocale,
): WorldMapDisplayModeMeta {
  const opts = locale ? {lng: locale} : undefined;
  return {
    id: spec.id,
    label: tDynamic(`world.modes.${spec.id}.label`, opts),
    shortLabel: tDynamic(`world.modes.${spec.id}.shortLabel`, opts),
    description: tDynamic(`world.modes.${spec.id}.description`, opts),
    statName: spec.statName,
    legend: spec.legendColors.map((color, idx) => ({
      label: tDynamic(`world.modes.${spec.id}.legend${idx}`, opts),
      color,
    })),
  };
}

export function getWorldMapDisplayModes(locale?: SupportedLocale): WorldMapDisplayModeMeta[] {
  return WORLD_MAP_DISPLAY_MODE_SPECS.map(spec => buildDisplayModeMeta(spec, locale));
}

export const WORLD_MAP_DISPLAY_MODES: readonly WorldMapDisplayModeMeta[] =
  WORLD_MAP_DISPLAY_MODE_SPECS.map(spec => ({
    id: spec.id,
    statName: spec.statName,
    get label() {
      return tDynamic(`world.modes.${spec.id}.label`);
    },
    get shortLabel() {
      return tDynamic(`world.modes.${spec.id}.shortLabel`);
    },
    get description() {
      return tDynamic(`world.modes.${spec.id}.description`);
    },
    get legend(): readonly MapLegendItem[] {
      return spec.legendColors.map((color, idx) => ({
        label: tDynamic(`world.modes.${spec.id}.legend${idx}`),
        color,
      }));
    },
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

export interface MapRoomSign {
  user: string | null;
  text: string;
  time: number | null;
}

export interface MapRoomStat {
  roomName: string;
  shard: string;
  status: 'normal' | 'closed' | 'out of borders' | string;
  noviceUntil: number | null;
  respawnUntil: number | null;
  openTime: number | null;
  ownerUserId: string | null;
  ownerLevel: number;
  isClaimed: boolean;
  isReserved: boolean;
  sign: MapRoomSign | null;
  mineral: MapRoomMineral | null;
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

export function getHeatColor(
  value: number,
  maxValue: number,
  mode: 'energyHarvested8' | 'energyControl8',
): string | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const denom = Math.max(1, maxValue);
  const ratio = Math.max(0, Math.min(1, Math.log10(value + 1) / Math.log10(denom + 1)));
  if (mode === 'energyHarvested8') {
    if (ratio < 0.28) return 'rgba(180, 83, 9, 0.45)';
    if (ratio < 0.56) return 'rgba(217, 119, 6, 0.62)';
    if (ratio < 0.82) return 'rgba(245, 158, 11, 0.78)';
    return 'rgba(253, 224, 71, 0.88)';
  }
  if (ratio < 0.28) return 'rgba(29, 78, 216, 0.45)';
  if (ratio < 0.56) return 'rgba(37, 99, 235, 0.62)';
  if (ratio < 0.82) return 'rgba(56, 189, 248, 0.78)';
  return 'rgba(165, 243, 252, 0.88)';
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

export function normalizeMapStatsResponse(
  payload: unknown,
  shard: string,
  requestedMode?: WorldMapDisplayMode,
): NormalizedMapStatsResult {
  const rec = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const rawUsers = rec.users && typeof rec.users === 'object' ? (rec.users as Record<string, unknown>) : {};
  const rawStats = rec.stats && typeof rec.stats === 'object' ? (rec.stats as Record<string, unknown>) : {};
  const statsMax = Number.isFinite(Number(rec.statsMax)) ? Number(rec.statsMax) : 0;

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
    const metricKeys: WorldMapDisplayMode[] = [
      'power0',
      'energyHarvested8',
      'energyControl8',
    ];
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
      if (requestedMode === 'owner0' || requestedMode === 'claim0' || requestedMode === 'none') {
        loadedModes.none = true;
        loadedModes.owner0 = true;
        loadedModes.claim0 = true;
      }
    }
    if (mineral) {
      loadedModes.minerals0 = true;
    }
    if (metrics.energyHarvested8 !== undefined) {
      loadedModes.energyHarvested8 = true;
    }
    if (metrics.energyControl8 !== undefined) {
      loadedModes.energyControl8 = true;
    }
    if (metrics.power0 !== undefined) {
      loadedModes.power0 = true;
    }

    rooms[roomName] = {
      roomName,
      shard,
      status,
      noviceUntil,
      respawnUntil,
      openTime,
      ownerUserId,
      ownerLevel,
      isClaimed: Boolean(ownerUserId && ownerLevel > 0),
      isReserved: Boolean(ownerUserId && ownerLevel === 0),
      sign,
      mineral,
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
    incoming.loadedModes.owner0 || incoming.loadedModes.claim0 || incoming.loadedModes.none,
  );
  const hasMineralSnapshot = Boolean(incoming.loadedModes.minerals0);

  const ownerUserId = hasOwnershipSnapshot
    ? incoming.ownerUserId
    : (incoming.ownerUserId ?? existing.ownerUserId);
  const useIncomingOwnership = hasOwnershipSnapshot || incoming.ownerUserId !== null;

  const nextMetrics: Partial<Record<WorldMapDisplayMode, number>> = {
    ...existing.metrics,
    ...incoming.metrics,
  };
  for (const metricMode of ['power0', 'energyHarvested8', 'energyControl8'] as const) {
    if (incoming.loadedModes[metricMode] && incoming.metrics[metricMode] === undefined) {
      delete nextMetrics[metricMode];
    }
  }

  return {
    ...existing,
    ...incoming,
    ownerUserId,
    ownerLevel: useIncomingOwnership ? incoming.ownerLevel : existing.ownerLevel,
    isClaimed: useIncomingOwnership ? incoming.isClaimed : existing.isClaimed,
    isReserved: useIncomingOwnership ? incoming.isReserved : existing.isReserved,
    sign: hasOwnershipSnapshot ? incoming.sign : (incoming.sign ?? existing.sign),
    mineral: hasMineralSnapshot ? incoming.mineral : (incoming.mineral ?? existing.mineral),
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
    username: 'Commander_CN',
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
    username: 'HoPGoldy',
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
    username: 'Kageyama',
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
    username: 'QzarSTB',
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
    username: 'Scorpion',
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
    username: 'NebulaWorks',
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
  let maxHarvest = 100_000;
  let maxControl = 100_000;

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

    if (harvested > maxHarvest) maxHarvest = harvested;
    if (controlled > maxControl) maxControl = controlled;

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
      metrics: {
        power0: powerMetric,
        energyHarvested8: harvested,
        energyControl8: controlled,
      },
      loadedModes: {
        none: true,
        owner0: true,
        claim0: true,
        minerals0: true,
        power0: true,
        energyHarvested8: true,
        energyControl8: true,
      },
    };

    terrains[roomName] = generateMockTerrainEncoded(roomName);
  }

  return {
    shard,
    rooms: outRooms,
    users,
    terrains,
    statsMax: {
      none: 0,
      owner0: 8,
      claim0: 8,
      minerals0: 4,
      power0: 10_000,
      energyHarvested8: maxHarvest,
      energyControl8: maxControl,
    },
  };
}
