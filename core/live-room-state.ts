import type {OfficialBadgeParams} from './badge.ts';
import {formatRoomName, parseRoomName} from './world-coords.ts';

export interface LiveRoomActionTarget {
  x: number;
  y: number;
}

export interface LiveRoomCreepBodyPart {
  type: string;
  hits: number;
  boost?: string;
}

export interface LiveRoomSpawnSpawning {
  name?: string;
  needTime?: number;
  spawnTime?: number;
  remainingTime?: number;
  directions?: number[];
}

export interface LiveRoomObject {
  _id: string;
  type: string;
  x: number;
  y: number;
  room?: string;
  user?: string;
  name?: string;
  hits?: number;
  hitsMax?: number;
  store?: Record<string, number>;
  storeCapacity?: number;
  storeCapacityResource?: Record<string, number>;
  energy?: number;
  energyCapacity?: number;
  mineralAmount?: number;
  mineralType?: string;
  depositType?: string;
  resourceType?: string;
  amount?: number;
  ghodium?: number;
  ghodiumCapacity?: number;
  power?: number;
  powerCapacity?: number;
  body?: LiveRoomCreepBodyPart[];
  spawning?: LiveRoomSpawnSpawning | boolean | null;
  actionLog?: Record<string, LiveRoomActionTarget | null | undefined>;
  say?: {
    message?: string;
    isPublic?: boolean;
  } | null;
  level?: number;
  progress?: number;
  progressTotal?: number;
  downgradeTime?: number;
  safeMode?: number;
  safeModeAvailable?: number;
  safeModeCooldown?: number;
  isPowerEnabled?: boolean;
  upgradeBlocked?: number;
  reservation?: {
    user?: string;
    username?: string;
    endTime?: number;
    ticksToEnd?: number;
  } | null;
  sign?: {
    user?: string;
    username?: string;
    text?: string;
    time?: number;
    datetime?: number | string | null;
  } | null;
  ageTime?: number;
  decayTime?: number | Record<string, unknown>;
  nextDecayTime?: number;
  nextRegenerationTime?: number;
  ticksToRegeneration?: number;
  density?: number;
  harvested?: number;
  lastCooldown?: number;
  nextSpawnTime?: number;
  ticksToSpawn?: number;
  deployTime?: number;
  unstableDate?: number;
  cooldown?: number;
  cooldownTime?: number;
  landTime?: number;
  launchRoomName?: string;
  structureType?: string;
  isPublic?: boolean;
  fatigue?: number;
  deathTime?: number;
  destroyTime?: number;
  creepName?: string;
  creepTicksToLive?: number;
  creepBody?: Array<string | LiveRoomCreepBodyPart>;
  creepSaying?: string;
  creep?: {
    id?: string;
    name?: string;
    user?: string;
  };
  structure?: {
    id?: string;
    type?: string;
    hits?: number;
    hitsMax?: number;
    user?: string;
  };
  destination?: {
    room?: string;
    shard?: string;
    x?: number;
    y?: number;
  };
  className?: string;
  powers?: Record<string, number | {level?: number; cooldown?: number; cooldownTime?: number}>;
  effects?:
    | Array<{
        effect?: number;
        power?: number;
        level?: number;
        endTime?: number;
        ticksRemaining?: number;
      }>
    | Record<
        string,
        {
          effect?: number;
          power?: number;
          level?: number;
          endTime?: number;
          ticksRemaining?: number;
        }
      >;
  active?: boolean;
  color?: number;
  secondaryColor?: number;
  [key: string]: unknown;
}

export interface LiveRoomUser {
  _id?: string;
  username?: string;
  badge?: OfficialBadgeParams | null;
  [key: string]: unknown;
}

export interface LiveRoomFlag {
  id: string;
  name: string;
  color: number;
  secondaryColor: number;
  x: number;
  y: number;
  room?: string;
}

export interface LiveRoomState {
  /** Present only on a projected display frame. */
  localRevision?: string;
  version?: import('./room-frame-policy.ts').RoomVersion;
  gameTime: number | null;
  objects: Record<string, LiveRoomObject>;
  users: Record<string, LiveRoomUser>;
  flags: string | LiveRoomFlag[];
  visual: string;
  info: Record<string, unknown>;
}

export type LiveRoomVisualItem =
  | {
      t: 'c';
      x: number;
      y: number;
      radius: number;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      opacity: number;
      lineStyle?: string;
    }
  | {
      t: 'r';
      x: number;
      y: number;
      w: number;
      h: number;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      opacity: number;
      lineStyle?: string;
    }
  | {
      t: 'l';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
      width: number;
      opacity: number;
      lineStyle?: string;
    }
  | {
      t: 'p';
      points: Array<[number, number]>;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
      opacity: number;
      lineStyle?: string;
    }
  | {
      t: 't';
      x: number;
      y: number;
      text: string;
      color: string;
      fontSize: number;
      align: 'left' | 'center' | 'right';
      opacity: number;
      backgroundColor?: string;
      backgroundPadding?: number;
    };

export type LiveRoomActionKind =
  | 'attack'
  | 'rangedAttack'
  | 'rangedMassAttack'
  | 'heal'
  | 'rangedHeal'
  | 'repair'
  | 'build'
  | 'harvest'
  | 'upgradeController'
  | 'transferEnergy'
  | 'reserveController'
  | 'attackController';

export interface LiveRoomActionBeam {
  id: string;
  sourceId: string;
  kind: LiveRoomActionKind;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

export type LiveRoomRenderLayer = 'base' | 'structure' | 'dynamic' | 'overlay';

export interface LiveRoomSummaryStats {
  myCreeps: number;
  hostileCreeps: number;
  otherCreeps: number;
  totalCreeps: number;
  energyAvailable: number;
  energyCapacity: number;
  sourceCount: number;
  sourceEnergyAvailable: number;
  sourceEnergyCapacity: number;
  towerCount: number;
  spawningCount: number;
  rcl: number | null;
  controllerOwnerId: string | null;
}

export interface NormalizedLiveRoom {
  allObjects: LiveRoomObject[];
  byLayer: {
    base: LiveRoomObject[];
    structure: LiveRoomObject[];
    dynamic: LiveRoomObject[];
    overlay: LiveRoomObject[];
  };
  byTile: Map<string, LiveRoomObject[]>;
  roadCoords: Set<string>;
  flags: LiveRoomFlag[];
  visuals: LiveRoomVisualItem[];
  actionBeams: LiveRoomActionBeam[];
  summary: LiveRoomSummaryStats;
}

export const FLAG_COLOR_HEX: Record<number, string> = {
  1: '#F44336', // RED
  2: '#9C27B0', // PURPLE
  3: '#2196F3', // BLUE
  4: '#00BCD4', // CYAN
  5: '#4CAF50', // GREEN
  6: '#FFEB3B', // YELLOW
  7: '#FF9800', // ORANGE
  8: '#795548', // BROWN
  9: '#9E9E9E', // GREY
  10: '#FFFFFF', // WHITE
};

export function getFlagColorHex(colorCode: number): string {
  return FLAG_COLOR_HEX[colorCode] ?? '#FFFFFF';
}

const RENDER_LAYER_BY_TYPE: Record<string, LiveRoomRenderLayer> = {
  road: 'base',
  container: 'base',
  ruin: 'base',
  tombstone: 'base',
  source: 'structure',
  mineral: 'structure',
  deposit: 'structure',
  controller: 'structure',
  spawn: 'structure',
  extension: 'structure',
  storage: 'structure',
  terminal: 'structure',
  terminalNode: 'structure',
  tower: 'structure',
  link: 'structure',
  extractor: 'structure',
  lab: 'structure',
  observer: 'structure',
  factory: 'structure',
  powerSpawn: 'structure',
  nuker: 'structure',
  keeperLair: 'structure',
  invaderCore: 'structure',
  powerBank: 'structure',
  portal: 'structure',
  constructedWall: 'structure',
  constructionSite: 'structure',
  creep: 'dynamic',
  powerCreep: 'dynamic',
  energy: 'dynamic',
  resource: 'dynamic',
  rampart: 'overlay',
  flag: 'overlay',
  nuke: 'overlay',
};

const RENDER_ORDER_WITHIN_LAYER: Record<string, number> = {
  road: 1,
  ruin: 2,
  container: 3,
  tombstone: 4,
  constructedWall: 10,
  source: 12,
  mineral: 13,
  deposit: 14,
  portal: 15,
  keeperLair: 16,
  invaderCore: 17,
  powerBank: 18,
  controller: 20,
  extension: 21,
  link: 22,
  extractor: 23,
  lab: 24,
  observer: 25,
  factory: 26,
  powerSpawn: 27,
  nuker: 28,
  storage: 29,
  terminal: 30,
  terminalNode: 30,
  tower: 31,
  spawn: 32,
  constructionSite: 35,
  energy: 40,
  resource: 41,
  creep: 45,
  powerCreep: 46,
  rampart: 50,
  flag: 55,
  nuke: 60,
};

const TILE_SELECT_PRIORITY: Record<string, number> = {
  creep: 0,
  powerCreep: 1,
  spawn: 10,
  tower: 11,
  storage: 12,
  terminal: 13,
  terminalNode: 13,
  controller: 14,
  lab: 15,
  nuker: 16,
  powerSpawn: 17,
  factory: 18,
  observer: 19,
  link: 20,
  extension: 21,
  extractor: 22,
  container: 23,
  keeperLair: 24,
  invaderCore: 25,
  powerBank: 26,
  portal: 27,
  source: 28,
  mineral: 29,
  deposit: 30,
  nuke: 31,
  constructionSite: 32,
  rampart: 38,
  constructedWall: 39,
  tombstone: 42,
  ruin: 43,
  resource: 44,
  energy: 44,
  flag: 46,
  road: 60,
};

const ACTION_KINDS: readonly LiveRoomActionKind[] = [
  'attack',
  'rangedAttack',
  'rangedMassAttack',
  'heal',
  'rangedHeal',
  'repair',
  'build',
  'harvest',
  'upgradeController',
  'transferEnergy',
  'reserveController',
  'attackController',
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function cloneValue<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function sanitizeNewValue(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (Array.isArray(value)) return cloneValue(value);
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const sanitized = sanitizeNewValue(v);
      if (sanitized !== undefined) {
        out[k] = sanitized;
      }
    }
    return out;
  }
  return value;
}

export function createEmptyLiveRoomState(): LiveRoomState {
  return {
    gameTime: null,
    objects: {},
    users: {},
    flags: '',
    visual: '',
    info: {},
  };
}

export function formatRoomChannel(shard: string | null | undefined, room: string): string {
  const cleanRoom = String(room ?? '').trim().toUpperCase();
  const cleanShard = typeof shard === 'string' ? shard.trim() : '';
  return cleanShard ? `room:${cleanShard}/${cleanRoom}` : `room:${cleanRoom}`;
}

const ARRAY_INDEX_KEY_RE = /^\d+$/;

function isArrayIndexPatch(patch: Record<string, unknown>): boolean {
  const keys = Object.keys(patch);
  if (keys.length === 0) return false;
  for (let i = 0; i < keys.length; i++) {
    if (!ARRAY_INDEX_KEY_RE.test(keys[i])) {
      return false;
    }
  }
  return true;
}

export function mergeObjectPatch(prev: unknown, patch: unknown): any {
  if (patch === null) return null;
  if (!isPlainObject(patch)) {
    return Array.isArray(patch) ? cloneValue(patch) : patch;
  }

  // Screeps room delta protocol sends indexed object patches for array fields such as `creep.body`:
  // e.g. `{ "0": { "hits": 0 }, "1": { "hits": 42 } }` — merge into cloned array without dropping untouched parts.
  if (Array.isArray(prev) && isArrayIndexPatch(patch)) {
    const nextArr = cloneValue(prev) as unknown[];
    for (const [idxStr, subPatch] of Object.entries(patch)) {
      if (subPatch === undefined) continue;
      const idx = Number(idxStr);
      if (subPatch === null) {
        if (idx < nextArr.length) {
          nextArr[idx] = undefined;
        }
        continue;
      }
      if (isPlainObject(subPatch)) {
        const existing = nextArr[idx];
        nextArr[idx] =
          isPlainObject(existing) || Array.isArray(existing)
            ? mergeObjectPatch(existing, subPatch)
            : ((sanitizeNewValue(subPatch) as Record<string, unknown>) || {});
      } else if (Array.isArray(subPatch)) {
        nextArr[idx] = cloneValue(subPatch);
      } else {
        nextArr[idx] = subPatch;
      }
    }
    while (nextArr.length > 0 && nextArr[nextArr.length - 1] === undefined) {
      nextArr.pop();
    }
    return nextArr;
  }

  const next: Record<string, unknown> = isPlainObject(prev) ? {...prev} : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      // Keep the modern store marker so a clear cannot reactivate legacy amounts.
      if (key === 'store') next.store = {};
      else delete next[key];
      continue;
    }
    if (value === undefined) continue;
    if (isPlainObject(value)) {
      next[key] =
        isPlainObject(next[key]) || Array.isArray(next[key])
          ? mergeObjectPatch(next[key], value)
          : ((sanitizeNewValue(value) as Record<string, unknown>) || {});
    } else if (Array.isArray(value)) {
      next[key] = cloneValue(value);
    } else {
      next[key] = value;
    }
  }
  return next;
}

export function applyRoomDelta(
  prevState: Partial<LiveRoomState> | null | undefined,
  delta: Record<string, unknown> | null | undefined,
): LiveRoomState {
  const prev = isPlainObject(prevState) ? prevState : {};
  const nextObjects: Record<string, LiveRoomObject> = isPlainObject(prev.objects)
    ? {...(prev.objects as Record<string, LiveRoomObject>)}
    : {};
  const nextUsers: Record<string, LiveRoomUser> = isPlainObject(prev.users)
    ? {...(prev.users as Record<string, LiveRoomUser>)}
    : {};
  const nextInfo: Record<string, unknown> = isPlainObject(prev.info)
    ? {...(prev.info as Record<string, unknown>)}
    : {};

  let nextGameTime: number | null =
    prev.gameTime !== undefined && prev.gameTime !== null && Number.isFinite(Number(prev.gameTime))
      ? Number(prev.gameTime)
      : null;
  let gameTimeAdvanced = false;

  if (isPlainObject(delta)) {
    if (
      delta.gameTime !== undefined &&
      delta.gameTime !== null &&
      Number.isFinite(Number(delta.gameTime))
    ) {
      const parsedTime = Number(delta.gameTime);
      gameTimeAdvanced = nextGameTime === null || parsedTime > nextGameTime;
      nextGameTime = parsedTime;
    }

    if (isPlainObject(delta.objects)) {
      for (const [id, patch] of Object.entries(delta.objects)) {
        if (patch === null) {
          delete nextObjects[id];
        } else if (patch !== undefined) {
          const merged = mergeObjectPatch(nextObjects[id], patch);
          if (merged && typeof merged === 'object') {
            if (!merged._id) merged._id = id;
            nextObjects[id] = merged as LiveRoomObject;
          }
        }
      }
    }

    if (isPlainObject(delta.users)) {
      for (const [userId, userPatch] of Object.entries(delta.users)) {
        if (userPatch === null) {
          delete nextUsers[userId];
        } else if (isPlainObject(userPatch)) {
          const mergedUser = mergeObjectPatch(nextUsers[userId], userPatch);
          if (mergedUser && typeof mergedUser === 'object') {
            if (!mergedUser._id) mergedUser._id = userId;
            nextUsers[userId] = mergedUser as LiveRoomUser;
          }
        }
      }
    }

    if (isPlainObject(delta.info)) {
      Object.assign(nextInfo, delta.info);
    }
  }

  let nextFlags: string | LiveRoomFlag[] =
    prev.flags !== undefined ? (Array.isArray(prev.flags) ? cloneValue(prev.flags) : String(prev.flags)) : '';
  if (isPlainObject(delta) && delta.flags !== undefined) {
    if (Array.isArray(delta.flags)) {
      nextFlags = cloneValue(delta.flags) as LiveRoomFlag[];
    } else if (delta.flags === null) {
      nextFlags = '';
    } else {
      nextFlags = String(delta.flags);
    }
  }

  let nextVisual = typeof prev.visual === 'string' ? prev.visual : '';
  if (isPlainObject(delta) && typeof delta.visual === 'string') {
    nextVisual = delta.visual;
  } else if (gameTimeAdvanced) {
    nextVisual = '';
  }

  return {
    gameTime: nextGameTime,
    objects: nextObjects,
    users: nextUsers,
    flags: nextFlags,
    visual: nextVisual,
    info: nextInfo,
  };
}

export function bootstrapRoomStateFromObjects(
  objectsList: Array<Record<string, any>> | undefined,
  usersMap?: Record<string, LiveRoomUser>,
  gameTime: number | null = null,
): LiveRoomState {
  const objects: Record<string, LiveRoomObject> = {};
  if (Array.isArray(objectsList)) {
    for (let i = 0; i < objectsList.length; i++) {
      const raw = objectsList[i];
      if (!isPlainObject(raw)) continue;
      const id =
        typeof raw._id === 'string' && raw._id
          ? raw._id
          : `${String(raw.type || 'obj')}:${raw.x ?? 0}:${raw.y ?? 0}:${i}`;
      const sanitized = mergeObjectPatch(undefined, raw) as Record<string, unknown>;
      sanitized._id = id;
      objects[id] = sanitized as LiveRoomObject;
    }
  }

  const users: Record<string, LiveRoomUser> = {};
  if (isPlainObject(usersMap)) {
    for (const [uid, meta] of Object.entries(usersMap)) {
      if (isPlainObject(meta)) {
        users[uid] = {_id: uid, ...cloneValue(meta)};
      }
    }
  }

  return {
    gameTime,
    objects,
    users,
    flags: '',
    visual: '',
    info: {},
  };
}

export function parseRoomFlags(rawFlags: unknown, roomName = ''): LiveRoomFlag[] {
  if (!rawFlags) return [];
  const list: LiveRoomFlag[] = [];

  if (Array.isArray(rawFlags)) {
    for (const f of rawFlags) {
      if (!isPlainObject(f)) continue;
      const x = Number(f.x);
      const y = Number(f.y);
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 49 || y < 0 || y > 49) {
        continue;
      }
      const color = Number(f.color) || 10;
      const secondaryColor = Number(f.secondaryColor) || color;
      const name = typeof f.name === 'string' && f.name.trim() ? f.name.trim() : 'Flag';
      list.push({
        id:
          typeof f.id === 'string' && f.id
            ? f.id
            : typeof f._id === 'string' && f._id
              ? f._id
              : `flag:${name}:${x}:${y}`,
        name,
        color,
        secondaryColor,
        x,
        y,
        room: typeof f.room === 'string' ? f.room : roomName || undefined,
      });
    }
    return list;
  }

  if (typeof rawFlags !== 'string' || !rawFlags.trim()) return [];
  for (const raw of rawFlags.split('|')) {
    const entry = raw.trim();
    if (!entry) continue;
    const parts = entry.split('~');
    if (parts.length < 5) continue;
    const name = (parts[0] || 'Flag').replaceAll('$VLINE$', '|').replaceAll('$TILDE$', '~');
    const color = Number(parts[1]) || 10;
    const secondaryColor = Number(parts[2]) || color;
    const hasRoom = parts.length >= 6 && /^[EW]\d+[NS]\d+$/i.test(parts[3]);
    const flagRoom = hasRoom ? parts[3].toUpperCase() : roomName || undefined;
    const x = Number(hasRoom ? parts[4] : parts[3]);
    const y = Number(hasRoom ? parts[5] : parts[4]);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 49 || y < 0 || y > 49) {
      continue;
    }
    list.push({
      id: `flag:${name}:${x}:${y}`,
      name,
      color,
      secondaryColor,
      x,
      y,
      room: flagRoom,
    });
  }
  return list;
}

function clampOpacity(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

function parseVisualFontSize(font: unknown): number {
  if (typeof font === 'number' && Number.isFinite(font)) {
    return Math.max(0.25, Math.min(2.5, font));
  }
  if (typeof font === 'string') {
    const match = font.match(/(\d+(?:\.\d+)?)/);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.max(0.25, Math.min(2.5, parsed > 4 ? parsed / 20 : parsed));
      }
    }
  }
  return 0.55;
}

function resolveVisualFill(fill: unknown): string {
  if (fill === undefined) return '#ffffff';
  if (fill === null || fill === '' || fill === 'transparent') return 'transparent';
  return typeof fill === 'string' ? fill : '#ffffff';
}

export function parseRoomVisuals(rawVisual: unknown, maxItems = 2000): LiveRoomVisualItem[] {
  if (typeof rawVisual !== 'string' || !rawVisual.trim()) return [];
  const cap = Math.max(1, Math.floor(maxItems) || 2000);
  const items: LiveRoomVisualItem[] = [];

  for (const line of rawVisual.split('\n')) {
    if (items.length >= cap) break;
    const trimmed = line.trim();
    if (!trimmed) continue;

    let parsed: any;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isPlainObject(parsed) || typeof parsed.t !== 'string') continue;

    const style = isPlainObject(parsed.s) ? (parsed.s as Record<string, any>) : {};

    if (parsed.t === 'c') {
      const x = Number(parsed.x);
      const y = Number(parsed.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      let radius = 0.15;
      if (style.radius !== undefined && style.radius !== null) {
        const rawRadius = Number(style.radius);
        if (!Number.isFinite(rawRadius) || rawRadius <= 0) continue;
        radius = Math.max(0.05, rawRadius);
      }
      const rawStrokeWidth =
        style.strokeWidth !== undefined && style.strokeWidth !== null
          ? Number(style.strokeWidth)
          : 0.1;
      items.push({
        t: 'c',
        x,
        y,
        radius,
        fill: resolveVisualFill(style.fill),
        stroke: typeof style.stroke === 'string' ? style.stroke : undefined,
        strokeWidth: Number.isFinite(rawStrokeWidth) ? Math.max(0, rawStrokeWidth) : 0.1,
        opacity: clampOpacity(style.opacity, 0.5),
        lineStyle: typeof style.lineStyle === 'string' ? style.lineStyle : undefined,
      });
    } else if (parsed.t === 'r') {
      const rawX = Number(parsed.x);
      const rawY = Number(parsed.y);
      const rawW = Number(parsed.w);
      const rawH = Number(parsed.h);
      if (
        !Number.isFinite(rawX) ||
        !Number.isFinite(rawY) ||
        !Number.isFinite(rawW) ||
        !Number.isFinite(rawH) ||
        rawW === 0 ||
        rawH === 0
      ) {
        continue;
      }
      const x = rawW < 0 ? rawX + rawW : rawX;
      const y = rawH < 0 ? rawY + rawH : rawY;
      const w = Math.abs(rawW);
      const h = Math.abs(rawH);
      if (!(w > 0) || !(h > 0)) continue;
      const rawStrokeWidth =
        style.strokeWidth !== undefined && style.strokeWidth !== null
          ? Number(style.strokeWidth)
          : 0.1;
      items.push({
        t: 'r',
        x,
        y,
        w,
        h,
        fill: resolveVisualFill(style.fill),
        stroke: typeof style.stroke === 'string' ? style.stroke : undefined,
        strokeWidth: Number.isFinite(rawStrokeWidth) ? Math.max(0, rawStrokeWidth) : 0.1,
        opacity: clampOpacity(style.opacity, 0.5),
        lineStyle: typeof style.lineStyle === 'string' ? style.lineStyle : undefined,
      });
    } else if (parsed.t === 'l') {
      const x1 = Number(parsed.x1);
      const y1 = Number(parsed.y1);
      const x2 = Number(parsed.x2);
      const y2 = Number(parsed.y2);
      if (
        !Number.isFinite(x1) ||
        !Number.isFinite(y1) ||
        !Number.isFinite(x2) ||
        !Number.isFinite(y2)
      ) {
        continue;
      }
      items.push({
        t: 'l',
        x1,
        y1,
        x2,
        y2,
        color: typeof style.color === 'string' ? style.color : '#ffffff',
        width: Number.isFinite(Number(style.width)) ? Math.max(0.03, Number(style.width)) : 0.1,
        opacity: clampOpacity(style.opacity, 0.5),
        lineStyle: typeof style.lineStyle === 'string' ? style.lineStyle : undefined,
      });
    } else if (parsed.t === 'p') {
      if (!Array.isArray(parsed.points) || parsed.points.length < 2) continue;
      const points: Array<[number, number]> = [];
      for (const pt of parsed.points) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const px = Number(pt[0]);
        const py = Number(pt[1]);
        if (Number.isFinite(px) && Number.isFinite(py)) {
          points.push([px, py]);
        }
      }
      if (points.length < 2) continue;
      items.push({
        t: 'p',
        points,
        fill: typeof style.fill === 'string' ? style.fill : undefined,
        stroke: typeof style.stroke === 'string' ? style.stroke : '#ffffff',
        strokeWidth: Number.isFinite(Number(style.strokeWidth))
          ? Math.max(0, Number(style.strokeWidth))
          : 0.1,
        opacity: clampOpacity(style.opacity, 0.5),
        lineStyle: typeof style.lineStyle === 'string' ? style.lineStyle : undefined,
      });
    } else if (parsed.t === 't') {
      const x = Number(parsed.x);
      const y = Number(parsed.y);
      const text = typeof parsed.text === 'string' ? parsed.text : String(parsed.text ?? '');
      if (!Number.isFinite(x) || !Number.isFinite(y) || !text) continue;
      const rawAlign = typeof style.align === 'string' ? style.align : 'center';
      const align = rawAlign === 'left' || rawAlign === 'right' ? rawAlign : 'center';
      items.push({
        t: 't',
        x,
        y,
        text: text.slice(0, 80),
        color: typeof style.color === 'string' ? style.color : '#ffffff',
        fontSize: parseVisualFontSize(style.font),
        align,
        opacity: clampOpacity(style.opacity, 0.9),
        backgroundColor:
          typeof style.backgroundColor === 'string' ? style.backgroundColor : undefined,
        backgroundPadding: Number.isFinite(Number(style.backgroundPadding))
          ? Math.max(0, Number(style.backgroundPadding))
          : undefined,
      });
    }
  }

  return items;
}

export function isSpawnSpawningState(value: unknown): value is LiveRoomSpawnSpawning {
  return isPlainObject(value);
}

export function isSpawningCreep(obj: LiveRoomObject | null | undefined): boolean {
  return Boolean(obj && obj.type === 'creep' && obj.spawning === true);
}

export function isActiveSpawningSpawn(obj: LiveRoomObject | null | undefined): boolean {
  return Boolean(obj && obj.type === 'spawn' && isPlainObject(obj.spawning));
}

export function findSpawningCreepForSpawn(
  spawnObj: LiveRoomObject | null | undefined,
  tileObjects: readonly LiveRoomObject[] | null | undefined,
): LiveRoomObject | null {
  if (!spawnObj || !isActiveSpawningSpawn(spawnObj) || !Array.isArray(tileObjects) || tileObjects.length === 0) {
    return null;
  }

  const sameTileSpawningCreeps = tileObjects.filter(
    obj =>
      obj._id !== spawnObj._id &&
      obj.x === spawnObj.x &&
      obj.y === spawnObj.y &&
      isSpawningCreep(obj),
  );
  if (sameTileSpawningCreeps.length === 0) {
    return null;
  }

  const targetName =
    isPlainObject(spawnObj.spawning) && typeof spawnObj.spawning.name === 'string'
      ? spawnObj.spawning.name.trim()
      : '';
  if (targetName) {
    const exactMatch = sameTileSpawningCreeps.find(
      creep => typeof creep.name === 'string' && creep.name.trim() === targetName,
    );
    if (exactMatch) {
      return exactMatch;
    }
  }

  return sameTileSpawningCreeps.length === 1 ? sameTileSpawningCreeps[0] : null;
}

export function mergeSpawningCreepsIntoSpawnsForInspect(
  tileObjects: readonly LiveRoomObject[] | null | undefined,
): LiveRoomObject[] {
  if (!Array.isArray(tileObjects) || tileObjects.length === 0) {
    return [];
  }

  const spawningSpawns = tileObjects.filter(isActiveSpawningSpawn);
  if (spawningSpawns.length === 0) {
    return [...tileObjects];
  }

  const mergedCreepIds = new Set<string>();
  for (const spawnObj of spawningSpawns) {
    const matchedCreep = findSpawningCreepForSpawn(spawnObj, tileObjects);
    if (matchedCreep) {
      mergedCreepIds.add(matchedCreep._id);
    }
  }

  if (mergedCreepIds.size === 0) {
    return [...tileObjects];
  }

  return tileObjects.filter(obj => !mergedCreepIds.has(obj._id));
}

export function getObjectSelectPriority(obj: LiveRoomObject | null | undefined): number {
  if (!obj || typeof obj !== 'object') return 999;
  const p = TILE_SELECT_PRIORITY[obj.type];
  return p !== undefined ? p : 35;
}

export function getObjectsAtTile(
  objects: Record<string, LiveRoomObject> | LiveRoomObject[] | Map<string, LiveRoomObject>,
  x: number,
  y: number,
  flags: LiveRoomFlag[] = [],
): LiveRoomObject[] {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 49 || y < 0 || y > 49) {
    return [];
  }

  let list: LiveRoomObject[] = [];
  if (Array.isArray(objects)) {
    list = objects;
  } else if (objects instanceof Map) {
    list = [...objects.values()];
  } else if (isPlainObject(objects)) {
    list = Object.entries(objects).map(([id, item]) =>
      item && typeof item === 'object' && !item._id ? {...item, _id: id} : item,
    );
  }

  const matched = list.filter(obj => obj && obj.x === x && obj.y === y);

  for (const flag of flags) {
    if (flag.x === x && flag.y === y) {
      matched.push({
        _id: flag.id,
        type: 'flag',
        name: flag.name,
        color: flag.color,
        secondaryColor: flag.secondaryColor,
        x: flag.x,
        y: flag.y,
        room: flag.room,
      });
    }
  }

  matched.sort((a, b) => {
    const diff = getObjectSelectPriority(a) - getObjectSelectPriority(b);
    if (diff !== 0) return diff;
    return String(a._id || a.name || a.type).localeCompare(String(b._id || b.name || b.type));
  });

  return matched;
}

function getRenderLayer(type: string): LiveRoomRenderLayer {
  return RENDER_LAYER_BY_TYPE[type] ?? 'structure';
}

function getRenderOrder(type: string): number {
  return RENDER_ORDER_WITHIN_LAYER[type] ?? 30;
}

function getEnergyValue(obj: LiveRoomObject): {current: number; capacity: number} {
  const energy = obj.store === undefined ? obj.energy : obj.store?.energy;
  const current = Number.isFinite(Number(energy)) ? Number(energy) : 0;

  const capacity =
    isPlainObject(obj.storeCapacityResource) &&
    Number.isFinite(Number(obj.storeCapacityResource.energy))
      ? Number(obj.storeCapacityResource.energy)
      : Number.isFinite(Number(obj.energyCapacity))
        ? Number(obj.energyCapacity)
        : 0;

  return {current, capacity};
}

export function normalizeRoomObjects(
  state: LiveRoomState,
  currentUserId: string | null = null,
  roomName = '',
): NormalizedLiveRoom {
  const byLayer: NormalizedLiveRoom['byLayer'] = {
    base: [],
    structure: [],
    dynamic: [],
    overlay: [],
  };
  const byTile = new Map<string, LiveRoomObject[]>();
  const roadCoords = new Set<string>();
  const actionBeams: LiveRoomActionBeam[] = [];

  const summary: LiveRoomSummaryStats = {
    myCreeps: 0,
    hostileCreeps: 0,
    otherCreeps: 0,
    totalCreeps: 0,
    energyAvailable: 0,
    energyCapacity: 0,
    sourceCount: 0,
    sourceEnergyAvailable: 0,
    sourceEnergyCapacity: 0,
    towerCount: 0,
    spawningCount: 0,
    rcl: null,
    controllerOwnerId: null,
  };

  const rawObjects = isPlainObject(state.objects) ? Object.entries(state.objects) : [];
  const validObjects: LiveRoomObject[] = [];

  for (const [id, raw] of rawObjects) {
    if (!isPlainObject(raw) || typeof raw.type !== 'string') continue;
    const x = Number(raw.x);
    const y = Number(raw.y);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 49 || y < 0 || y > 49) {
      continue;
    }

    const obj: LiveRoomObject = raw._id ? raw : {...raw, _id: id};
    validObjects.push(obj);

    const layer = getRenderLayer(obj.type);
    byLayer[layer].push(obj);

    const tileKey = `${x},${y}`;
    let tileBucket = byTile.get(tileKey);
    if (!tileBucket) {
      tileBucket = [];
      byTile.set(tileKey, tileBucket);
    }
    tileBucket.push(obj);

    if (obj.type === 'road') {
      roadCoords.add(tileKey);
    } else if (obj.type === 'spawn') {
      const e = getEnergyValue(obj);
      summary.energyAvailable += e.current;
      summary.energyCapacity += e.capacity || 300;
      if (isPlainObject(obj.spawning)) summary.spawningCount += 1;
    } else if (obj.type === 'extension') {
      const e = getEnergyValue(obj);
      summary.energyAvailable += e.current;
      summary.energyCapacity += e.capacity;
    } else if (obj.type === 'source') {
      summary.sourceCount += 1;
      const srcEnergy = Number.isFinite(Number(obj.energy)) ? Math.max(0, Number(obj.energy)) : 0;
      const rawSrcCap = Number(obj.energyCapacity);
      const srcCap = Number.isFinite(rawSrcCap) && rawSrcCap > 0 ? rawSrcCap : 3000;
      summary.sourceEnergyAvailable += srcEnergy;
      summary.sourceEnergyCapacity += srcCap;
    } else if (obj.type === 'tower') {
      summary.towerCount += 1;
    } else if (obj.type === 'controller') {
      summary.rcl = Number.isFinite(Number(obj.level)) ? Number(obj.level) : 0;
      summary.controllerOwnerId = typeof obj.user === 'string' && obj.user ? obj.user : null;
    } else if (obj.type === 'creep' || obj.type === 'powerCreep') {
      summary.totalCreeps += 1;
      if (currentUserId && obj.user === currentUserId) {
        summary.myCreeps += 1;
      } else if (obj.user === '2' || obj.user === '3' || (currentUserId && obj.user && obj.user !== currentUserId)) {
        summary.hostileCreeps += 1;
      } else {
        summary.otherCreeps += 1;
      }
    }

    if (isPlainObject(obj.actionLog)) {
      for (const kind of ACTION_KINDS) {
        const target = obj.actionLog[kind];
        if (isPlainObject(target)) {
          const tx = Number(target.x);
          const ty = Number(target.y);
          if (Number.isFinite(tx) && Number.isFinite(ty)) {
            actionBeams.push({
              id: `${obj._id}:${kind}:${tx}:${ty}`,
              sourceId: obj._id,
              kind,
              fromX: x,
              fromY: y,
              toX: tx,
              toY: ty,
            });
          }
        }
      }
    }
  }

  const flags = parseRoomFlags(state.flags, roomName);
  for (const flag of flags) {
    const flagObj: LiveRoomObject = {
      _id: flag.id,
      type: 'flag',
      name: flag.name,
      color: flag.color,
      secondaryColor: flag.secondaryColor,
      x: flag.x,
      y: flag.y,
      room: flag.room,
    };
    byLayer.overlay.push(flagObj);
    const tileKey = `${flag.x},${flag.y}`;
    let tileBucket = byTile.get(tileKey);
    if (!tileBucket) {
      tileBucket = [];
      byTile.set(tileKey, tileBucket);
    }
    tileBucket.push(flagObj);
  }

  const sortByRender = (a: LiveRoomObject, b: LiveRoomObject) => {
    const diff = getRenderOrder(a.type) - getRenderOrder(b.type);
    if (diff !== 0) return diff;
    return String(a._id).localeCompare(String(b._id));
  };

  byLayer.base.sort(sortByRender);
  byLayer.structure.sort(sortByRender);
  byLayer.dynamic.sort(sortByRender);
  byLayer.overlay.sort(sortByRender);

  for (const bucket of byTile.values()) {
    bucket.sort((a, b) => {
      const diff = getObjectSelectPriority(a) - getObjectSelectPriority(b);
      if (diff !== 0) return diff;
      return String(a._id).localeCompare(String(b._id));
    });
  }

  const allObjects = [
    ...byLayer.base,
    ...byLayer.structure,
    ...byLayer.dynamic,
    ...byLayer.overlay,
  ];

  const visuals = parseRoomVisuals(state.visual);

  return {
    allObjects,
    byLayer,
    byTile,
    roadCoords,
    flags,
    visuals,
    actionBeams,
    summary,
  };
}

export function computeNeighborRooms(roomName: string): {
  north: string | null;
  south: string | null;
  west: string | null;
  east: string | null;
} {
  const parsed = parseRoomName(roomName);
  if (!parsed) {
    return {north: null, south: null, west: null, east: null};
  }
  return {
    north: formatRoomName(parsed.wx, parsed.wy - 1),
    south: formatRoomName(parsed.wx, parsed.wy + 1),
    west: formatRoomName(parsed.wx - 1, parsed.wy),
    east: formatRoomName(parsed.wx + 1, parsed.wy),
  };
}

export type LiveRoomConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'live'
  | 'demo'
  | 'reconnecting'
  | 'error';

export interface LiveRoomWsStatusSnapshot {
  connected: boolean;
  authenticated: boolean;
  paused?: boolean;
  reconnectAttempts: number;
  lastError: string | null;
}

export interface LiveRoomSessionUiState {
  status: LiveRoomConnectionStatus;
  loading: boolean;
  error: string | null;
}

export function resolveLiveRoomWsStateChange(
  prev: LiveRoomSessionUiState,
  wsStatus: LiveRoomWsStatusSnapshot,
  context: {
    channelError: string | null;
    hasReceivedWsFrame: boolean;
    restSnapshotSettled: boolean;
    restSnapshotError: string | null;
  },
): LiveRoomSessionUiState {
  if (context.channelError) {
    return {
      status: 'error',
      loading: false,
      error: context.channelError,
    };
  }

  if (wsStatus.authenticated) {
    return {
      status: 'live',
      loading: context.restSnapshotSettled || context.hasReceivedWsFrame ? false : prev.loading,
      error: prev.error && wsStatus.lastError === null ? null : prev.error,
    };
  }

  if (wsStatus.paused) {
    return {
      status: prev.status === 'live' || prev.status === 'error' ? 'reconnecting' : prev.status,
      loading: false,
      error: null,
    };
  }

  if (wsStatus.lastError) {
    return {
      status: wsStatus.reconnectAttempts > 0 ? 'reconnecting' : 'error',
      error: wsStatus.lastError || context.restSnapshotError,
      loading: prev.loading && !context.hasReceivedWsFrame ? false : prev.loading,
    };
  }

  if (!wsStatus.connected && wsStatus.reconnectAttempts > 0) {
    return {
      status: 'reconnecting',
      loading: context.restSnapshotSettled ? false : prev.loading,
      error: prev.error ?? context.restSnapshotError,
    };
  }

  return prev;
}

export function resolveRestSnapshotFinally(
  prev: LiveRoomSessionUiState,
  context: {
    channelError: string | null;
    hasReceivedWsFrame: boolean;
    wsAuthenticated: boolean;
    restSnapshotError: string | null;
  },
): LiveRoomSessionUiState {
  if (context.channelError) {
    return {
      status: 'error',
      loading: false,
      error: context.channelError,
    };
  }

  if (context.hasReceivedWsFrame) {
    return prev.loading ? {...prev, loading: false} : prev;
  }

  if (context.restSnapshotError && !context.wsAuthenticated) {
    return {
      status: prev.status,
      loading: false,
      error:
        prev.error ??
        (prev.status === 'error' || prev.status === 'reconnecting'
          ? context.restSnapshotError
          : null),
    };
  }

  return {
    ...prev,
    loading: false,
  };
}

export interface RoomStoreMatchParams {
  activeRoomName: string | null | undefined;
  activeShard: string | null | undefined;
  storeRoomName: string | null | undefined;
  storeShard: string | null | undefined;
}

/**
 * Strictly verify that a store's loaded room/shard matches the currently active room/shard.
 * Prevents React child effects from forwarding the previous room's terrain/objects under
 * the newly selected room name during the render before the parent effect runs `openRoom`.
 */
export function isRoomStoreMatchingActive(params: RoomStoreMatchParams): boolean {
  const activeRoom = String(params.activeRoomName ?? '').trim().toUpperCase();
  const storeRoom = String(params.storeRoomName ?? '').trim().toUpperCase();
  if (!activeRoom || !storeRoom || activeRoom !== storeRoom) {
    return false;
  }
  const activeShard = String(params.activeShard ?? '').trim();
  const storeShard = String(params.storeShard ?? '').trim();
  return activeShard === storeShard;
}

export interface SelectActiveRoomFrameInput {
  activeRoomName: string | null | undefined;
  activeShard: string | null | undefined;
  liveStoreRoomName: string | null | undefined;
  liveStoreShard: string | null | undefined;
  liveTerrainEncoded: string | null;
  liveRoomState: LiveRoomState;
  historyActive: boolean;
  historyStoreRoomName: string | null | undefined;
  historyStoreShard: string | null | undefined;
  historyRoomState: LiveRoomState | null;
  emptyState: LiveRoomState;
}

export interface SelectedActiveRoomFrame {
  isLiveStoreMatched: boolean;
  isHistoryStoreMatched: boolean;
  terrainEncoded: string | null;
  roomState: LiveRoomState;
}

/**
 * Select terrain and room state belonging strictly to the active room/shard.
 * Returns null terrain and emptyState whenever the backing store still holds another room.
 */
export function selectActiveRoomFrameData(
  input: SelectActiveRoomFrameInput,
): SelectedActiveRoomFrame {
  const isLiveStoreMatched = isRoomStoreMatchingActive({
    activeRoomName: input.activeRoomName,
    activeShard: input.activeShard,
    storeRoomName: input.liveStoreRoomName,
    storeShard: input.liveStoreShard,
  });

  const isHistoryStoreMatched =
    input.historyActive &&
    isRoomStoreMatchingActive({
      activeRoomName: input.activeRoomName,
      activeShard: input.activeShard,
      storeRoomName: input.historyStoreRoomName,
      storeShard: input.historyStoreShard,
    });

  const terrainEncoded = isLiveStoreMatched ? input.liveTerrainEncoded : null;
  const roomState = input.historyActive
    ? isHistoryStoreMatched
      ? (input.historyRoomState ?? input.emptyState)
      : input.emptyState
    : isLiveStoreMatched
      ? input.liveRoomState
      : input.emptyState;

  return {
    isLiveStoreMatched,
    isHistoryStoreMatched,
    terrainEncoded,
    roomState,
  };
}

export interface SelectHistoryRoomFrameInput {
  activeRoomName: string;
  activeShard: string;
  historyActive: boolean;
  historyStoreRoomName: string | null;
  historyStoreShard: string | null;
  historyTerrainEncoded: string | null;
  historyRoomState: LiveRoomState | null;
  emptyState: LiveRoomState;
}

export interface SelectedHistoryRoomFrame {
  isHistoryStoreMatched: boolean;
  terrainEncoded: string | null;
  roomState: LiveRoomState;
}

/**
 * Select terrain and frame state strictly for the standalone history replay page.
 * Returns null terrain and emptyState whenever the history store still holds another room/shard.
 */
export function selectHistoryRoomFrameData(
  input: SelectHistoryRoomFrameInput,
): SelectedHistoryRoomFrame {
  const isHistoryStoreMatched =
    input.historyActive &&
    isRoomStoreMatchingActive({
      activeRoomName: input.activeRoomName,
      activeShard: input.activeShard,
      storeRoomName: input.historyStoreRoomName,
      storeShard: input.historyStoreShard,
    });

  return {
    isHistoryStoreMatched,
    terrainEncoded: isHistoryStoreMatched ? input.historyTerrainEncoded : null,
    roomState: isHistoryStoreMatched ? (input.historyRoomState ?? input.emptyState) : input.emptyState,
  };
}
