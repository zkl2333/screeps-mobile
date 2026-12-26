import {
  DEFAULT_ROOM_DPR_CAP,
  DEFAULT_ROOM_TARGET_FPS,
  isRoomDprCap,
  isRoomTargetFps,
  type RoomDprCap,
  type RoomMetrics,
  type RoomTargetFps,
} from './room-render-policy.ts';
import type {FrameRevision} from './room-transition.ts';
import {
  buildFallbackBadgeSvg,
  isInvaderUser,
  isSourceKeeperUser,
  sanitizeSvgXml,
} from './badge.ts';
import {t} from './i18n/index.ts';
import {
  parseRoomFlags,
  type LiveRoomFlag,
  type LiveRoomState,
} from './live-room-state.ts';
import type {NormalizedRoomDecorationItem} from './room-decorations.ts';
import type {RoomCombatNumber} from './room-combat-numbers.ts';
import type {
  SeamlessFocusChangeReason,
  SeamlessInitWorldPayload,
  SeamlessPauseLiveStagePayload,
  SeamlessUpdateWorldDataPayload,
  SeamlessWorldCameraCommand,
  SeamlessWorldInboundMessage,
  SeamlessWorldOutboundMessage,
} from './seamless-map.ts';
import {isValidRoomName} from './screeps-routing.ts';
import type {MapLodLevel} from './world-coords.ts';

export type {
  SeamlessFocusChangeReason,
  SeamlessInitWorldPayload,
  SeamlessPauseLiveStagePayload,
  SeamlessUpdateWorldDataPayload,
  SeamlessWorldCameraCommand,
  SeamlessWorldInboundMessage,
  SeamlessWorldOutboundMessage,
} from './seamless-map.ts';

export type {RoomDprCap, RoomTargetFps} from './room-render-policy.ts';
export type RoomLightingMode = 'normal' | 'low' | 'disabled';
export type RoomSwampTextureMode = 'animated' | 'static' | 'disabled';

export interface OfficialRendererLayerOptions {
  showMySpawnNames: boolean;
  showMyCreepNames: boolean;
  showHostileSpawnNames: boolean;
  showHostileCreepNames: boolean;
  showFlags: boolean;
  showFlagNames: boolean;
  showCreepSpeech: boolean;
  showDecorations: boolean;
  visuals: boolean;
  effects: boolean;
  showCombatNumbers: boolean;
  grid: boolean;
  maxDpr: RoomDprCap;
  maxFps: RoomTargetFps;
  showMetrics: boolean;
  lighting: RoomLightingMode;
  swampTexture: RoomSwampTextureMode;
}

export const DEFAULT_OFFICIAL_RENDERER_LAYERS: OfficialRendererLayerOptions = {
  showMySpawnNames: true,
  showMyCreepNames: false,
  showHostileSpawnNames: true,
  showHostileCreepNames: false,
  showFlags: true,
  showFlagNames: true,
  showCreepSpeech: true,
  showDecorations: true,
  visuals: true,
  effects: true,
  showCombatNumbers: true,
  grid: false,
  maxDpr: DEFAULT_ROOM_DPR_CAP,
  maxFps: DEFAULT_ROOM_TARGET_FPS,
  showMetrics: false,
  lighting: 'normal',
  swampTexture: 'animated',
};

const LEGACY_RENDER_QUALITY_PRESETS: Record<string, {maxDpr: RoomDprCap; maxFps: RoomTargetFps}> = {
  low: {maxDpr: 1, maxFps: 20},
  balanced: {maxDpr: 2, maxFps: 30},
  high: {maxDpr: 3, maxFps: 60},
};

export function normalizeOfficialRendererLayerOptions(
  raw: unknown,
  base: OfficialRendererLayerOptions = DEFAULT_OFFICIAL_RENDERER_LAYERS,
): OfficialRendererLayerOptions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {...base};
  }
  const obj = raw as Record<string, unknown>;
  const legacyLabels = typeof obj.labels === 'boolean' ? obj.labels : undefined;

  const legacyMyNames = typeof obj.showMyNames === 'boolean' ? obj.showMyNames : legacyLabels;
  const legacyHostileNames =
    typeof obj.showHostileNames === 'boolean' ? obj.showHostileNames : undefined;

  const legacyQuality =
    typeof obj.renderQuality === 'string' &&
    Object.prototype.hasOwnProperty.call(LEGACY_RENDER_QUALITY_PRESETS, obj.renderQuality)
      ? LEGACY_RENDER_QUALITY_PRESETS[obj.renderQuality]
      : undefined;

  const lighting: RoomLightingMode =
    obj.lighting === 'normal' || obj.lighting === 'low' || obj.lighting === 'disabled'
      ? obj.lighting
      : base.lighting;

  const swampTexture: RoomSwampTextureMode =
    obj.swampTexture === 'animated' ||
    obj.swampTexture === 'static' ||
    obj.swampTexture === 'disabled'
      ? obj.swampTexture
      : base.swampTexture;

  return {
    showMySpawnNames:
      typeof obj.showMySpawnNames === 'boolean'
        ? obj.showMySpawnNames
        : legacyMyNames ?? base.showMySpawnNames,
    showMyCreepNames:
      typeof obj.showMyCreepNames === 'boolean'
        ? obj.showMyCreepNames
        : legacyMyNames ?? base.showMyCreepNames,
    showHostileSpawnNames:
      typeof obj.showHostileSpawnNames === 'boolean'
        ? obj.showHostileSpawnNames
        : legacyHostileNames ?? base.showHostileSpawnNames,
    showHostileCreepNames:
      typeof obj.showHostileCreepNames === 'boolean'
        ? obj.showHostileCreepNames
        : legacyHostileNames ?? base.showHostileCreepNames,
    showFlags: typeof obj.showFlags === 'boolean' ? obj.showFlags : base.showFlags,
    showFlagNames:
      typeof obj.showFlagNames === 'boolean'
        ? obj.showFlagNames
        : legacyLabels !== undefined
          ? legacyLabels
          : base.showFlagNames,
    showCreepSpeech:
      typeof obj.showCreepSpeech === 'boolean'
        ? obj.showCreepSpeech
        : legacyLabels !== undefined
          ? legacyLabels
          : base.showCreepSpeech,
    showDecorations:
      typeof obj.showDecorations === 'boolean' ? obj.showDecorations : base.showDecorations,
    visuals: typeof obj.visuals === 'boolean' ? obj.visuals : base.visuals,
    effects: typeof obj.effects === 'boolean' ? obj.effects : base.effects,
    showCombatNumbers:
      typeof obj.showCombatNumbers === 'boolean'
        ? obj.showCombatNumbers
        : base.showCombatNumbers,
    grid: typeof obj.grid === 'boolean' ? obj.grid : base.grid,
    maxDpr: isRoomDprCap(obj.maxDpr) ? obj.maxDpr : (legacyQuality?.maxDpr ?? base.maxDpr),
    maxFps: isRoomTargetFps(obj.maxFps) ? obj.maxFps : (legacyQuality?.maxFps ?? base.maxFps),
    showMetrics: typeof obj.showMetrics === 'boolean' ? obj.showMetrics : base.showMetrics,
    lighting,
    swampTexture,
  };
}

export interface OfficialRendererTileCoord {
  x: number;
  y: number;
}

export interface OfficialTerrainObject {
  type: 'wall' | 'swamp';
  x: number;
  y: number;
  room: string;
}

export interface OfficialRendererUser {
  _id: string;
  username: string;
  color: string;
  badgeDataUri?: string;
  [key: string]: unknown;
}

export interface OfficialRendererFramePayload {
  roomName: string;
  shard: string;
  serverUrl?: string;
  authMode?: 'live' | 'demo' | 'unauthenticated';
  terrainEncoded: string | null;
  revision?: FrameRevision;
  seq?: number;
  focusId?: number;
  confirmedEmpty?: boolean;
  objects: Array<Record<string, unknown>>;
  users: Record<string, OfficialRendererUser>;
  flags: LiveRoomFlag[];
  visual: string;
  gameTime: number;
  tickDuration: number;
  currentUserId: string | null;
  layerOptions?: OfficialRendererLayerOptions;
  selectedTile?: OfficialRendererTileCoord | null;
  decorations?: NormalizedRoomDecorationItem[];
  combatNumbers?: RoomCombatNumber[];
  isReset?: boolean;
}

export interface OfficialRendererSetDecorationsPayload {
  roomName: string;
  shard?: string;
  decorations: NormalizedRoomDecorationItem[];
}

export type OfficialRendererInboundMessage =
  | {type: 'roomClock'; payload: {revision: FrameRevision; seq: number; focusId: number; visual: string;
      gameTime: number | null; tickDuration: number}}
  | {type: 'foreground'; payload: boolean; paused?: boolean}
  | {type: 'init'; payload: OfficialRendererFramePayload}
  | {type: 'setRoom'; payload: OfficialRendererFramePayload}
  | {type: 'updateFrame'; payload: OfficialRendererFramePayload}
  | {type: 'updateBadges'; payload: Record<string, string>}
  | {type: 'setDecorations'; payload: OfficialRendererSetDecorationsPayload}
  | {type: 'setSelection'; payload: OfficialRendererTileCoord | null}
  | {type: 'setLayers'; payload: Partial<OfficialRendererLayerOptions>}
  | {
      type: 'cameraCommand';
      payload:
        | {action: 'zoomBy'; factor: number}
        | {action: 'reset'; animate?: boolean}
        | {action: 'focusTile'; x: number; y: number; zoomMultiplier?: number};
    }
  | SeamlessWorldInboundMessage;

export type OfficialRendererOutboundMessage =
  | {type: 'roomMetrics'; metrics: RoomMetrics}
  | {type: 'frameReceived'; seq: number; viewId: number}
  | {type: 'firstFrameDrawn'; viewId: number; enterId: number; roomKey: string; focusId: number}
  | {type: 'ready'; protocol?: number}
  | {type: 'tileTap'; x: number; y: number; roomName?: string}
  | {
      type: 'cameraChanged';
      tilePx: number;
      offsetX: number;
      offsetY: number;
      zoomPercent: number;
    }
  | {type: 'rendererError'; message: string}
  | SeamlessWorldOutboundMessage;

export interface PrepareOfficialRendererPayloadParams {
  roomName: string;
  shard?: string;
  serverUrl?: string;
  authMode?: 'live' | 'demo' | 'unauthenticated';
  roomState: LiveRoomState;
  encodedTerrain: string | null;
  currentUserId: string | null;
  ownerBadgeMap?: Record<string, string>;
  allowFallbackBadges?: boolean;
  tickDuration?: number;
  layerOptions?: OfficialRendererLayerOptions;
  selectedTile?: OfficialRendererTileCoord | null;
  isReset?: boolean;
}

const DEFAULT_USER_COLORS = [
  '#8fbb93',
  '#f87171',
  '#38bdf8',
  '#facc15',
  '#c084fc',
  '#fb923c',
  '#2dd4bf',
] as const;

const VALID_MINERALS = new Set(['H', 'O', 'U', 'L', 'K', 'Z', 'X']);
const VALID_DEPOSITS = new Set(['biomass', 'metal', 'mist', 'silicon']);
const VALID_POWER_CLASSES = new Set(['operator', 'commander', 'executor']);
const VALID_BODY_PARTS = new Set([
  'move',
  'work',
  'carry',
  'attack',
  'ranged_attack',
  'tough',
  'heal',
  'claim',
]);
const ACTION_LOG_TYPES = new Set(['creep', 'powerCreep', 'tower', 'lab', 'spawn']);

interface StoreDefaults {
  storeCapacity: number;
  storeCapacityResource?: Record<string, number>;
  requireEnergyKey?: boolean;
  requirePowerKey?: boolean;
}

const STORE_DEFAULTS_BY_TYPE: Record<string, StoreDefaults> = {
  extension: {storeCapacity: 50, storeCapacityResource: {energy: 50}},
  link: {storeCapacity: 800, storeCapacityResource: {energy: 800}},
  spawn: {storeCapacity: 300, storeCapacityResource: {energy: 300}},
  storage: {storeCapacity: 1_000_000, requireEnergyKey: true},
  tower: {storeCapacity: 1000, storeCapacityResource: {energy: 1000}, requireEnergyKey: true},
  lab: {storeCapacity: 5000, storeCapacityResource: {energy: 2000}},
  nuker: {storeCapacity: 305_000, storeCapacityResource: {energy: 300_000, G: 5000}},
  powerSpawn: {storeCapacity: 5100, storeCapacityResource: {energy: 5000, power: 100}},
  powerBank: {storeCapacity: 5000, requirePowerKey: true},
  container: {storeCapacity: 2000},
  terminal: {storeCapacity: 300_000},
  factory: {storeCapacity: 50_000},
  tombstone: {storeCapacity: 1000},
  ruin: {storeCapacity: 1000},
  creep: {storeCapacity: 50},
  powerCreep: {storeCapacity: 100},
};

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteOr<T extends number | null>(value: unknown, fallback: T): number | T {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function positiveFiniteOr<T extends number | null>(value: unknown, fallback: T): number | T {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function fallbackUserColor(uid: string): string {
  let hash = 0;
  for (let i = 0; i < uid.length; i++) {
    hash = ((hash << 5) - hash + uid.charCodeAt(i)) | 0;
  }
  return DEFAULT_USER_COLORS[Math.abs(hash) % DEFAULT_USER_COLORS.length];
}

export function utf8ToBase64(input: string): string {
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

  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;

    out += BASE64_ALPHABET[b0 >> 2];
    out += BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += hasB1 ? BASE64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)] : '=';
    out += hasB2 ? BASE64_ALPHABET[b2 & 0x3f] : '=';
  }
  return out;
}

export function encodeSvgToDataUri(rawSvg: string): string {
  const sanitized = sanitizeSvgXml(rawSvg);
  if (!sanitized) return '';
  let withDims = sanitized;
  const openMatch = withDims.match(/^<svg\b([^>]*)>/i);
  if (openMatch) {
    const attrs = openMatch[1] ?? '';
    const adds: string[] = [];
    if (!/\bwidth\s*=/i.test(attrs)) adds.push('width="128"');
    if (!/\bheight\s*=/i.test(attrs)) adds.push('height="128"');
    if (adds.length > 0) {
      withDims = withDims.replace(/^<svg\b/i, `<svg ${adds.join(' ')}`);
    }
  }
  return `data:image/svg+xml;base64,${utf8ToBase64(withDims)}`;
}

export function buildOfficialTerrainObjects(
  encodedTerrain: string | null | undefined,
  roomName = '',
): OfficialTerrainObject[] {
  if (typeof encodedTerrain !== 'string' || encodedTerrain.length !== 2500) {
    return [];
  }
  const cleanRoom = String(roomName ?? '').trim().toUpperCase();
  const list: OfficialTerrainObject[] = [];
  for (let y = 0; y < 50; y++) {
    const rowOff = y * 50;
    for (let x = 0; x < 50; x++) {
      const code = encodedTerrain.charCodeAt(rowOff + x) - 48;
      if (code & 1) {
        list.push({type: 'wall', x, y, room: cleanRoom});
      } else if (code & 2) {
        list.push({type: 'swamp', x, y, room: cleanRoom});
      }
    }
  }
  return list;
}

function normalizeStoreObject(
  raw: Record<string, any>,
  defaults: StoreDefaults,
): Record<string, number> {
  const store: Record<string, number> = {};
  if (isPlainObject(raw.store)) {
    for (const [k, v] of Object.entries(raw.store)) {
      const n = finiteOr(v, null);
      if (n !== null && n >= 0) {
        store[k] = n;
      }
    }
  } else if (raw.store === undefined) {
    // A modern store is authoritative even when empty or explicitly cleared.
    for (const [key, value] of [
      ['energy', raw.energy],
      ['power', raw.power],
      ['G', raw.ghodium],
      [raw.mineralType, raw.mineralAmount],
    ] as const) {
      if (typeof key !== 'string' || !key || store[key] !== undefined) continue;
      const amount = finiteOr(value, null);
      if (amount !== null && amount >= 0) store[key] = amount;
    }
  }

  if (defaults.requireEnergyKey && store.energy === undefined) {
    store.energy = 0;
  }
  if (defaults.requirePowerKey && store.power === undefined) {
    store.power = 0;
  }
  return store;
}

function normalizeStoreCapacityResource(
  raw: Record<string, any>,
  defaults: StoreDefaults,
  store: Record<string, number>,
): Record<string, number> {
  const capRes: Record<string, number> = {};
  if (isPlainObject(raw.storeCapacityResource)) {
    for (const [k, v] of Object.entries(raw.storeCapacityResource)) {
      const n = positiveFiniteOr(v, null);
      if (n !== null) capRes[k] = n;
    }
  }

  for (const [k, defVal] of Object.entries(defaults.storeCapacityResource ?? {})) {
    if (capRes[k] === undefined) {
      if (k === 'energy') {
        capRes.energy = positiveFiniteOr(
          raw.energyCapacity,
          positiveFiniteOr(raw.storeCapacity, defVal),
        );
      } else if (k === 'power') {
        capRes.power = positiveFiniteOr(raw.powerCapacity, defVal);
      } else {
        capRes[k] = defVal;
      }
    }
  }

  if (raw.type === 'lab') {
    for (const key of Object.keys(store)) {
      if (key !== 'energy' && store[key] > 0 && capRes[key] === undefined) {
        capRes[key] = positiveFiniteOr(raw.mineralCapacity, 3000);
      }
    }
  }
  return capRes;
}

const CARRY_BOOST_MULTIPLIER: Record<string, number> = {
  KH: 2,
  KH2O: 3,
  XKH2O: 4,
};

export function inferCreepStoreCapacityFromBody(body: Array<Record<string, unknown>>): number {
  let capacity = 0;
  for (const part of body) {
    if (!part || part.type !== 'carry') continue;
    const hits = finiteOr(part.hits, 100);
    if (hits <= 0) continue;
    const boost = typeof part.boost === 'string' ? part.boost : '';
    const mult = CARRY_BOOST_MULTIPLIER[boost] ?? 1;
    capacity += 50 * mult;
  }
  return capacity;
}

function normalizeCreepBody(rawBody: unknown): Array<Record<string, unknown>> {
  let parts: unknown[] = [];
  if (Array.isArray(rawBody)) {
    parts = rawBody;
  } else if (isPlainObject(rawBody)) {
    parts = Object.keys(rawBody)
      .sort((a, b) => Number(a) - Number(b))
      .map(k => rawBody[k]);
  }
  const normalized: Array<Record<string, unknown>> = [];
  for (const part of parts) {
    if (!isPlainObject(part)) continue;
    const type =
      typeof part.type === 'string' && VALID_BODY_PARTS.has(part.type) ? part.type : 'move';
    const hits = Math.max(0, finiteOr(part.hits, 100));
    normalized.push({...part, type, hits});
  }
  return normalized;
}

function normalizeEffects(rawEffects: unknown): Array<Record<string, unknown>> | undefined {
  if (!rawEffects || typeof rawEffects !== 'object') return undefined;
  const list = Array.isArray(rawEffects) ? rawEffects : Object.values(rawEffects);
  const clean: Array<Record<string, unknown>> = [];
  for (const eff of list) {
    if (!isPlainObject(eff)) continue;
    const power = finiteOr(eff.power, null);
    const endTime = finiteOr(eff.endTime, null);
    if (power !== null && endTime !== null) {
      clean.push({...eff, power, endTime});
    }
  }
  return clean.length > 0 ? clean : undefined;
}

export function resolveUserBadgeDataUri(
  uid: string,
  username: string,
  badgeParams: any,
  ownerBadgeMap?: Record<string, string>,
  allowFallback = true,
): string | undefined {
  if (isSourceKeeperUser(uid, username)) return undefined;

  if (isInvaderUser(uid, username)) {
    const invaderCustomRaw =
      ownerBadgeMap?.Invader ??
      ownerBadgeMap?.['2'] ??
      (ownerBadgeMap && username ? ownerBadgeMap[username] : undefined);

    if (typeof invaderCustomRaw === 'string' && invaderCustomRaw.trim()) {
      const trimmed = invaderCustomRaw.trim();
      if (trimmed.startsWith('data:image/')) {
        return trimmed;
      }
      const encoded = encodeSvgToDataUri(trimmed);
      if (encoded) return encoded;
    }

    if (!allowFallback) return undefined;
    return encodeSvgToDataUri(buildFallbackBadgeSvg(badgeParams ?? null, 'Invader')) || undefined;
  }

  const customRaw =
    (ownerBadgeMap && username ? ownerBadgeMap[username] : undefined) ??
    (ownerBadgeMap ? ownerBadgeMap[uid] : undefined);

  if (typeof customRaw === 'string' && customRaw.trim()) {
    const trimmed = customRaw.trim();
    if (trimmed.startsWith('data:image/')) {
      return trimmed;
    }
    const encoded = encodeSvgToDataUri(trimmed);
    if (encoded) return encoded;
  }

  if (!allowFallback) return undefined;
  const fallbackSvg = buildFallbackBadgeSvg(badgeParams ?? null, username || uid);
  return encodeSvgToDataUri(fallbackSvg) || undefined;
}

export function prepareOfficialRendererPayload(
  params: PrepareOfficialRendererPayloadParams,
): OfficialRendererFramePayload {
  const cleanRoom = String(params.roomName ?? '').trim().toUpperCase();
  const cleanShard = String(params.shard ?? '').trim();
  const roomState = params.roomState;
  const currentUserId = params.currentUserId ?? null;
  const allowFallbackBadges = params.allowFallbackBadges ?? true;
  const safeGameTime = finiteOr(roomState?.gameTime, 0);

  const safeUsers: Record<string, OfficialRendererUser> = {};
  if (isPlainObject(roomState?.users)) {
    for (const [uid, rawUser] of Object.entries(roomState.users)) {
      if (!isPlainObject(rawUser)) continue;
      const username =
        typeof rawUser.username === 'string' && rawUser.username.trim()
          ? rawUser.username.trim()
          : uid === '2'
            ? 'Invader'
            : uid === '3'
              ? 'Source Keeper'
              : String(uid);
      const explicitColor =
        typeof rawUser.color === 'string' && rawUser.color.startsWith('#')
          ? rawUser.color
          : uid === currentUserId
            ? '#8fbb93'
            : fallbackUserColor(uid);
      const badgeDataUri = resolveUserBadgeDataUri(
        uid,
        username,
        rawUser.badge,
        params.ownerBadgeMap,
        allowFallbackBadges,
      );
      safeUsers[uid] = {
        ...rawUser,
        _id: typeof rawUser._id === 'string' && rawUser._id ? rawUser._id : uid,
        username,
        color: explicitColor,
        ...(badgeDataUri ? {badgeDataUri} : {}),
      };
    }
  }

  if (!safeUsers['2']) {
    const invaderBadgeDataUri = resolveUserBadgeDataUri(
      '2',
      'Invader',
      null,
      params.ownerBadgeMap,
      allowFallbackBadges,
    );
    safeUsers['2'] = {
      _id: '2',
      username: 'Invader',
      color: '#f87171',
      ...(invaderBadgeDataUri ? {badgeDataUri: invaderBadgeDataUri} : {}),
    };
  }
  if (!safeUsers['3']) {
    safeUsers['3'] = {_id: '3', username: 'Source Keeper', color: '#fb923c'};
  }

  const objectsArray: Array<Record<string, unknown>> = [];
  const seenFlagIds = new Set<string>();

  if (isPlainObject(roomState?.objects)) {
    for (const [id, raw] of Object.entries(roomState.objects)) {
      if (!isPlainObject(raw) || typeof raw.type !== 'string' || !raw.type.trim()) continue;
      const x = finiteOr(raw.x, null);
      const y = finiteOr(raw.y, null);
      if (x === null || y === null) continue;

      const item: Record<string, any> = {...raw, x, y};
      if (!item._id) item._id = id;
      if (!item.room && cleanRoom) item.room = cleanRoom;

      if (item.user === null || item.user === '') {
        delete item.user;
      }
      if ((item.type === 'creep' || item.type === 'powerCreep') && !item.user) {
        item.user = '2';
      }
      if (typeof item.user === 'string' && !safeUsers[item.user]) {
        const uid = item.user;
        const badgeDataUri = resolveUserBadgeDataUri(
          uid,
          uid,
          null,
          params.ownerBadgeMap,
          allowFallbackBadges,
        );
        safeUsers[uid] = {
          _id: uid,
          username: uid,
          color: uid === currentUserId ? '#8fbb93' : fallbackUserColor(uid),
          ...(badgeDataUri ? {badgeDataUri} : {}),
        };
      }

      if (item.effects !== undefined) {
        const cleanEffects = normalizeEffects(item.effects);
        if (cleanEffects) {
          item.effects = cleanEffects;
        } else {
          delete item.effects;
        }
      }

      if (item.hits !== undefined) {
        item.hits = Math.max(0, finiteOr(item.hits, 0));
      }
      if (item.hitsMax !== undefined) {
        item.hitsMax = positiveFiniteOr(item.hitsMax, Math.max(1, finiteOr(item.hits, 1)));
      }

      // Dropped resource alias normalization (`resource` -> `energy` with `resourceType`)
      if (item.type === 'resource') {
        item.type = 'energy';
      }

      if (item.type === 'creep') {
        item.body = normalizeCreepBody(item.body);
      }

      const storeDefaults = STORE_DEFAULTS_BY_TYPE[item.type];
      if (storeDefaults) {
        item.store = normalizeStoreObject(item, storeDefaults);
        const resourcesTotal = Object.values(item.store as Record<string, number>).reduce(
          (sum, val) => sum + (Number(val) || 0),
          0,
        );
        if (item.type === 'creep') {
          const explicitCap = finiteOr(raw.storeCapacity, null);
          if (explicitCap !== null && explicitCap >= 0) {
            item.storeCapacity =
              explicitCap === 0 && resourcesTotal === 0
                ? 0
                : Math.max(explicitCap, resourcesTotal);
          } else {
            const inferredCap = inferCreepStoreCapacityFromBody(
              Array.isArray(item.body) ? item.body : [],
            );
            item.storeCapacity = Math.max(inferredCap, resourcesTotal);
          }
        } else {
          if (finiteOr(raw.storeCapacity, null) === 0) {
            item.storeCapacity =
              resourcesTotal > 0 ? resourcesTotal : storeDefaults.storeCapacity;
          } else {
            const capFromLegacy = positiveFiniteOr(
              item.storeCapacity,
              positiveFiniteOr(item.energyCapacity, positiveFiniteOr(item.powerCapacity, null)),
            );
            item.storeCapacity = Math.max(
              capFromLegacy ?? storeDefaults.storeCapacity,
              resourcesTotal,
            );
          }
        }
        if (storeDefaults.storeCapacityResource) {
          item.storeCapacityResource = normalizeStoreCapacityResource(
            item,
            storeDefaults,
            item.store,
          );
        }
      }

      if (ACTION_LOG_TYPES.has(item.type)) {
        item.actionLog = isPlainObject(item.actionLog) ? {...item.actionLog} : {};
        if (
          isPlainObject(item.say) &&
          typeof item.say.message === 'string' &&
          item.say.message.trim() &&
          !item.actionLog.say
        ) {
          item.actionLog.say = {
            message: item.say.message,
            isPublic: Boolean(item.say.isPublic),
          };
        }
      } else if (item.actionLog !== undefined && !isPlainObject(item.actionLog)) {
        item.actionLog = {};
      }

      if (item.type === 'creep') {
        item.name = typeof item.name === 'string' && item.name ? item.name : String(item._id);
        if (!Array.isArray(item.body)) {
          item.body = normalizeCreepBody(item.body);
        }
        item.spawning = Boolean(item.spawning);
      } else if (item.type === 'powerCreep') {
        item.name = typeof item.name === 'string' && item.name ? item.name : String(item._id);
        item.className = VALID_POWER_CLASSES.has(item.className) ? item.className : 'operator';
        item.level = Math.max(0, finiteOr(item.level, 0));
        if (item.powers !== undefined && !isPlainObject(item.powers)) {
          delete item.powers;
        }
      } else if (item.type === 'mineral') {
        item.mineralType = VALID_MINERALS.has(item.mineralType) ? item.mineralType : 'H';
        item.mineralAmount = Math.max(0, finiteOr(item.mineralAmount, 0));
      } else if (item.type === 'deposit') {
        item.depositType = VALID_DEPOSITS.has(item.depositType) ? item.depositType : 'biomass';
        item.harvested = Math.max(0, finiteOr(item.harvested, 0));
      } else if (item.type === 'source') {
        item.energy = Math.max(0, finiteOr(item.energy, 0));
        item.energyCapacity = positiveFiniteOr(item.energyCapacity, 3000);
      } else if (item.type === 'constructionSite') {
        item.progress = Math.max(0, finiteOr(item.progress, 0));
        item.progressTotal = positiveFiniteOr(item.progressTotal, 1);
        item.structureType =
          typeof item.structureType === 'string' && item.structureType
            ? item.structureType
            : 'road';
      } else if (item.type === 'controller') {
        item.level = Math.max(0, finiteOr(item.level, 0));
        item.progress = Math.max(0, finiteOr(item.progress, 0));
        item.isPowerEnabled = Boolean(item.isPowerEnabled);
        if (
          item.reservation !== undefined &&
          (!isPlainObject(item.reservation) || !item.reservation.user)
        ) {
          delete item.reservation;
        }
      } else if (item.type === 'factory') {
        item.level = Math.min(5, Math.max(0, Math.floor(finiteOr(item.level, 0))));
      } else if (item.type === 'flag') {
        item.name = typeof item.name === 'string' && item.name ? item.name : String(item._id);
        const color = Math.floor(finiteOr(item.color, 10));
        item.color = color >= 1 && color <= 10 ? color : 10;
        const sec = Math.floor(finiteOr(item.secondaryColor, item.color));
        item.secondaryColor = sec >= 1 && sec <= 10 ? sec : item.color;
        seenFlagIds.add(String(item._id));
      } else if (item.type === 'spawn') {
        item.name = typeof item.name === 'string' && item.name ? item.name : String(item._id);
        if (isPlainObject(item.spawning)) {
          item.spawning = {
            ...item.spawning,
            spawnTime: finiteOr(item.spawning.spawnTime, safeGameTime + 1),
            needTime: positiveFiniteOr(item.spawning.needTime, 3),
          };
        } else {
          delete item.spawning;
        }
      } else if (item.type === 'tombstone') {
        const deathTime = finiteOr(item.deathTime, 0);
        const decayTime = finiteOr(item.decayTime, deathTime + 100);
        item.deathTime = deathTime;
        item.decayTime = decayTime > deathTime ? decayTime : deathTime + 100;
      } else if (item.type === 'ruin') {
        const destroyTime = finiteOr(item.destroyTime, 0);
        const decayTime = finiteOr(item.decayTime, destroyTime + 500);
        item.destroyTime = destroyTime;
        item.decayTime = decayTime > destroyTime ? decayTime : destroyTime + 500;
      } else if (item.type === 'invaderCore') {
        const rawDecayTime = finiteOr(raw.decayTime, null);
        if (rawDecayTime !== null && rawDecayTime > 0) {
          item.decayTime = rawDecayTime;
        } else {
          delete item.decayTime;
        }
        if (isPlainObject(item.spawning)) {
          item.spawning = {
            ...item.spawning,
            spawnTime: finiteOr(item.spawning.spawnTime, safeGameTime + 1),
            needTime: positiveFiniteOr(item.spawning.needTime, 6),
          };
        } else {
          delete item.spawning;
        }
      } else if (item.type === 'nuke') {
        item.landTime = finiteOr(item.landTime, safeGameTime + 50_000);
      } else if (item.type === 'energy') {
        const rt =
          typeof item.resourceType === 'string' && item.resourceType ? item.resourceType : 'energy';
        item.resourceType = rt;
        const amt = finiteOr(item[rt], finiteOr(item.amount, finiteOr(item.store?.[rt], 0)));
        item[rt] = Math.max(0, amt);
      } else if (item.type === 'rampart') {
        item.isPublic = Boolean(item.isPublic);
      } else if (item.type === 'extractor') {
        item.cooldown = Math.max(0, finiteOr(item.cooldown, 0));
      }

      objectsArray.push(item);
    }
  }

  const parsedFlags = parseRoomFlags(roomState?.flags, cleanRoom);
  for (const flag of parsedFlags) {
    if (seenFlagIds.has(flag.id)) continue;
    seenFlagIds.add(flag.id);
    objectsArray.push({
      _id: flag.id,
      type: 'flag',
      name: flag.name,
      color: flag.color >= 1 && flag.color <= 10 ? flag.color : 10,
      secondaryColor:
        flag.secondaryColor >= 1 && flag.secondaryColor <= 10 ? flag.secondaryColor : flag.color,
      x: flag.x,
      y: flag.y,
      room: flag.room || cleanRoom,
    });
  }

  const validTerrain =
    typeof params.encodedTerrain === 'string' && params.encodedTerrain.length === 2500
      ? params.encodedTerrain
      : null;

  const cleanServerUrl = typeof params.serverUrl === 'string' ? params.serverUrl.trim() : undefined;

  return {
    roomName: cleanRoom,
    shard: cleanShard,
    ...(cleanServerUrl !== undefined ? {serverUrl: cleanServerUrl} : {}),
    ...(params.authMode !== undefined ? {authMode: params.authMode} : {}),
    terrainEncoded: validTerrain,
    objects: objectsArray,
    confirmedEmpty: objectsArray.length === 0 &&
      (!!roomState.localRevision || (roomState.version?.confirmedEmpty ?? !Object.keys(roomState.objects).length)),
    users: safeUsers,
    flags: parsedFlags,
    visual: typeof roomState?.visual === 'string' ? roomState.visual : '',
    gameTime: safeGameTime,
    tickDuration: Math.max(0, finiteOr(params.tickDuration, 0)),
    currentUserId,
    ...(params.layerOptions ? {layerOptions: {...params.layerOptions}} : {}),
    ...(params.selectedTile !== undefined ? {selectedTile: params.selectedTile} : {}),
    ...(params.isReset !== undefined ? {isReset: params.isReset} : {}),
  };
}

export function parseOfficialRendererMessage(
  raw: string,
  viewId?: number,
): OfficialRendererOutboundMessage | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isPlainObject(parsed) || typeof parsed.type !== 'string') {
    return null;
  }

  if (viewId !== undefined && parsed.hostViewId !== undefined && parsed.hostViewId !== viewId) return null;
  switch (parsed.type) {
    case 'roomMetrics': {
      const m = parsed.metrics;
      if (!isPlainObject(m)) return null;
      const {fps, frameMs, dpr, objects} = m;
      if (typeof fps !== 'number' || typeof frameMs !== 'number' ||
          typeof dpr !== 'number' || typeof objects !== 'number' ||
          ![fps, frameMs, dpr, objects].every(n => Number.isFinite(n) && n >= 0)) return null;
      return {type: 'roomMetrics', metrics: {fps, frameMs, dpr, objects}};
    }
    case 'frameReceived':
      if (typeof parsed.seq !== 'number' || typeof parsed.viewId !== 'number') return null;
      return {type: 'frameReceived', seq: parsed.seq, viewId: parsed.viewId};
    case 'firstFrameDrawn':
      if (typeof parsed.roomKey !== 'string' || typeof parsed.enterId !== 'number' ||
        typeof parsed.viewId !== 'number' || typeof parsed.focusId !== 'number') return null;
      return {type: 'firstFrameDrawn', roomKey: parsed.roomKey, enterId: parsed.enterId,
        viewId: parsed.viewId, focusId: parsed.focusId};
    case 'ready':
      return typeof parsed.protocol === 'number' ? {type: 'ready', protocol: parsed.protocol} : {type: 'ready'};

    case 'tileTap': {
      const x = parsed.x;
      const y = parsed.y;
      if (
        typeof x !== 'number' ||
        typeof y !== 'number' ||
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        x < 0 ||
        x > 49 ||
        y < 0 ||
        y > 49
      ) {
        return null;
      }
      if (typeof parsed.roomName === 'string' && parsed.roomName.trim()) {
        const cleanRoom = parsed.roomName.trim().toUpperCase();
        if (isValidRoomName(cleanRoom)) {
          return {type: 'tileTap', x, y, roomName: cleanRoom};
        }
      }
      return {type: 'tileTap', x, y};
    }

    case 'worldReady':
      return {type: 'worldReady'};

    case 'visibleWindowChanged': {
      const startWx = Number(parsed.startWx);
      const endWx = Number(parsed.endWx);
      const startWy = Number(parsed.startWy);
      const endWy = Number(parsed.endWy);
      const cols = Number(parsed.cols);
      const rows = Number(parsed.rows);
      const cellPx = Number(parsed.cellPx);
      const lod = parsed.lod;
      if (
        !Number.isInteger(startWx) ||
        !Number.isInteger(endWx) ||
        !Number.isInteger(startWy) ||
        !Number.isInteger(endWy) ||
        !Number.isInteger(cols) ||
        cols < 0 ||
        !Number.isInteger(rows) ||
        rows < 0 ||
        !Number.isFinite(cellPx) ||
        cellPx <= 0 ||
        (lod !== 'detail' && lod !== 'standard' && lod !== 'overview') ||
        !Array.isArray(parsed.rooms)
      ) {
        return null;
      }
      const rooms: string[] = [];
      for (const rawRoom of parsed.rooms) {
        if (typeof rawRoom !== 'string') return null;
        const cleanRoom = rawRoom.trim().toUpperCase();
        if (!isValidRoomName(cleanRoom)) return null;
        rooms.push(cleanRoom);
      }
      return {
        type: 'visibleWindowChanged',
        startWx,
        endWx,
        startWy,
        endWy,
        cols,
        rows,
        rooms,
        lod: lod as MapLodLevel,
        cellPx,
        ...(typeof parsed.wantTerrainTiles === 'boolean'
          ? {wantTerrainTiles: parsed.wantTerrainTiles}
          : {}),
      };
    }

    case 'seamlessFocusChanged': {
      const rawFocused = parsed.focusedRoom;
      let focusedRoom: string | null = null;
      if (rawFocused !== null && rawFocused !== undefined) {
        if (typeof rawFocused !== 'string') return null;
        const cleanRoom = rawFocused.trim().toUpperCase();
        if (!isValidRoomName(cleanRoom)) return null;
        focusedRoom = cleanRoom;
      }
      const shard = typeof parsed.shard === 'string' ? parsed.shard.trim() : '';
      const cellPx = Number(parsed.cellPx);
      const reason = parsed.reason;
      if (
        !Number.isFinite(cellPx) ||
        cellPx <= 0 ||
        (reason !== 'zoom' && reason !== 'pan' && reason !== 'command' && reason !== 'shard')
      ) {
        return null;
      }
      return {
        type: 'seamlessFocusChanged',
        ...(typeof parsed.focusId === 'number' ? {focusId: parsed.focusId} : {}),
        focusedRoom,
        shard,
        cellPx,
        reason: reason as SeamlessFocusChangeReason,
      };
    }

    case 'worldRoomTap':
    case 'worldRoomDoubleTap': {
      const wx = parsed.wx;
      const wy = parsed.wy;
      const rawRoom = parsed.roomName;
      if (
        typeof rawRoom !== 'string' ||
        typeof wx !== 'number' ||
        typeof wy !== 'number' ||
        !Number.isInteger(wx) ||
        !Number.isInteger(wy)
      ) {
        return null;
      }
      const roomName = rawRoom.trim().toUpperCase();
      if (!isValidRoomName(roomName)) return null;
      return {type: parsed.type, roomName, wx, wy};
    }

    case 'tileImageError': {
      const rawRoom = parsed.roomName;
      if (typeof rawRoom !== 'string') return null;
      const roomName = rawRoom.trim().toUpperCase();
      if (!isValidRoomName(roomName)) return null;
      const shard =
        typeof parsed.shard === 'string' && parsed.shard.trim().length > 0
          ? parsed.shard.trim()
          : undefined;
      return shard
        ? {type: 'tileImageError', roomName, shard}
        : {type: 'tileImageError', roomName};
    }

    case 'cameraChanged': {
      const tilePx = Number(parsed.tilePx);
      const offsetX = Number(parsed.offsetX);
      const offsetY = Number(parsed.offsetY);
      const zoomPercent = Number(parsed.zoomPercent);
      if (
        !Number.isFinite(tilePx) ||
        tilePx <= 0 ||
        !Number.isFinite(offsetX) ||
        !Number.isFinite(offsetY) ||
        !Number.isFinite(zoomPercent)
      ) {
        return null;
      }
      return {type: 'cameraChanged', tilePx, offsetX, offsetY, zoomPercent};
    }

    case 'rendererError': {
      const message =
        typeof parsed.message === 'string' && parsed.message.trim()
          ? parsed.message.trim()
          : t('room.renderer.webglError');
      return {type: 'rendererError', message};
    }

    default:
      return null;
  }
}

export function buildInjectBridgeScript(message: OfficialRendererInboundMessage): string {
  const serialized = JSON.stringify(message)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(/<\/script/gi, '<\\/script');

  return `(function(){try{if(typeof window.__SCREEPS_RECEIVE__==='function'){window.__SCREEPS_RECEIVE__(${serialized});}}catch(e){if(window.ReactNativeWebView){window.ReactNativeWebView.postMessage(JSON.stringify({type:'rendererError',message:String(e&&e.message||e)}));}}})();true;`;
}
