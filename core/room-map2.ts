import {resolveOfficialBadgeColorHex} from './badge.ts';
import {isDemoLiveLayoutRoom} from './terrain.ts';
import {classifyRoomSector, parseRoomName} from './world-coords.ts';
import type {MapRoomStat, WorldMapUnitsColorMode} from './world-map.ts';

export type RoomMap2Coord = readonly [number, number];

export interface RoomMap2Data {
  /** 道路 (road) */
  r: RoomMap2Coord[];
  /** 建筑墙壁 (constructedWall) */
  w: RoomMap2Coord[];
  /** 能量源 (source) */
  s: RoomMap2Coord[];
  /** 矿物 (mineral) */
  m: RoomMap2Coord[];
  /** 守卫巢穴 (keeperLair) */
  k: RoomMap2Coord[];
  /** 传送门 (portal) */
  p: RoomMap2Coord[];
  /** Power Bank (powerBank) */
  pb: RoomMap2Coord[];
  /** 控制器 (controller) */
  c: RoomMap2Coord[];
  /** 玩家与 NPC 建筑/creep 坐标映射 (userId -> [x, y][]) */
  users: Record<string, RoomMap2Coord[]>;
}

export interface RoomMap2SvgPaths {
  roadPath: string;
  wallPath: string;
  sourcePath: string;
  mineralPath: string;
  keeperLairPath: string;
  portalPath: string;
  powerBankPath: string;
  controllerPath: string;
  ownPath: string;
  npcPath: string;
  otherPath: string;
  hasAny: boolean;
}

export const ROOM_MAP2_COLORS = {
  road: '#3C3C3C',
  wall: '#000000',
  source: '#FFF246',
  mineral: '#AAAAAA',
  keeperLair: '#640000',
  portal: '#00C8FF',
  powerBank: '#FFFFFF',
  controller: '#505050',
  own: '#00FF00',
  npc: '#FF9600',
  other: '#EB5547',
} as const;

const CLASSIC_RED_HUE_OFFSETS = [-15, -10, -5, 0, 5, 10, 15] as const;
const CLASSIC_RED_SATURATIONS = [0.8, 0.9, 1] as const;
const CLASSIC_RED_LIGHTNESSES = [0.4, 0.5, 0.6] as const;

function hslFloatToHex(h: number, s: number, l: number): string {
  const hue = ((h % 1) + 1) % 1;
  const sat = Math.max(0, Math.min(1, s));
  const light = Math.max(0, Math.min(1, l));
  const a = sat * Math.min(light, 1 - light);
  const channels = [0, 8, 4].map(offset => {
    const k = (offset + hue * 12) % 12;
    const channel = light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(Math.max(0, Math.min(1, channel)) * 255)
      .toString(16)
      .padStart(2, '0');
  });
  return `#${channels.join('')}`.toUpperCase();
}

function hexToHslFloat(hex: string): [number, number, number] | null {
  const clean = hex.trim();
  if (!/^#[\da-f]{6}$/i.test(clean)) return null;
  const r = parseInt(clean.slice(1, 3), 16) / 255;
  const g = parseInt(clean.slice(3, 5), 16) / 255;
  const b = parseInt(clean.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) {
    return [0, 0, l];
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) {
    h = (g - b) / d + (g < b ? 6 : 0);
  } else if (max === g) {
    h = (b - r) / d + 2;
  } else {
    h = (r - g) / d + 4;
  }
  return [h / 6, s, l];
}

const CLASSIC_OTHER_PLAYER_RED_PALETTE: readonly string[] = (() => {
  const table: string[] = [];
  for (const hDeg of CLASSIC_RED_HUE_OFFSETS) {
    for (const s of CLASSIC_RED_SATURATIONS) {
      for (const l of CLASSIC_RED_LIGHTNESSES) {
        table.push(hslFloatToHex(hDeg / 360, s, l));
      }
    }
  }
  return table;
})();

export interface UnitPixelColorUserInfo {
  color?: string | number | null;
  badge?: {
    color1?: string | number | null;
  } | null;
}

export interface ResolveUnitPixelColorOptions {
  mode?: WorldMapUnitsColorMode;
  currentUserId?: string | null;
  user?: UnitPixelColorUserInfo | null;
}

/**
 * Resolve the pixel hex color used to render a player's structures and creeps on the world map.
 * - NPCs (`'2'`, `'3'`) always use `#FF9600`.
 * - `badge`: resolves `user.color` or `user.badge.color1` with minimum lightness 0.4, fallback `#EB5547`.
 * - `classic`: own user uses `#00FF00`; others map deterministically into the 63-color red table.
 */
export function resolveUnitPixelColor(
  uid: string,
  options: ResolveUnitPixelColorOptions = {},
): string {
  if (NPC_USER_IDS.has(uid)) {
    return ROOM_MAP2_COLORS.npc;
  }
  const mode = options.mode === 'classic' ? 'classic' : 'badge';
  if (mode === 'classic') {
    if (options.currentUserId && uid === options.currentUserId) {
      return ROOM_MAP2_COLORS.own;
    }
    const idx = hashSeed(uid) % CLASSIC_OTHER_PLAYER_RED_PALETTE.length;
    return CLASSIC_OTHER_PLAYER_RED_PALETTE[idx];
  }
  const rawColor = options.user?.color ?? options.user?.badge?.color1;
  const resolvedHex = resolveOfficialBadgeColorHex(rawColor);
  if (!resolvedHex) {
    return ROOM_MAP2_COLORS.other;
  }
  const hsl = hexToHslFloat(resolvedHex);
  if (!hsl) {
    return ROOM_MAP2_COLORS.other;
  }
  return hslFloatToHex(hsl[0], hsl[1], Math.max(hsl[2], 0.4));
}

export function getClassicOtherPlayerRedPalette(): readonly string[] {
  return CLASSIC_OTHER_PLAYER_RED_PALETTE;
}

const RESERVED_MAP2_KEYS = new Set(['r', 'w', 's', 'm', 'k', 'p', 'pb', 'c', 'users']);
const NPC_USER_IDS = new Set(['2', '3']);

/**
 * Format official Screeps WebSocket roomMap2 channel name.
 * Multi-shard servers use `roomMap2:<shard>/<room>`; single-shard / shardless private servers use `roomMap2:<room>`.
 */
export function formatRoomMap2Channel(roomName: string, shard?: string | null): string {
  const cleanRoom = String(roomName ?? '').trim().toUpperCase();
  const cleanShard = typeof shard === 'string' ? shard.trim() : '';
  return cleanShard ? `roomMap2:${cleanShard}/${cleanRoom}` : `roomMap2:${cleanRoom}`;
}

function sanitizeCoordList(raw: unknown): RoomMap2Coord[] {
  if (!Array.isArray(raw)) return [];
  const out: RoomMap2Coord[] = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const x = Number(entry[0]);
    const y = Number(entry[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const ix = Math.trunc(x);
    const iy = Math.trunc(y);
    if (ix < 0 || ix > 49 || iy < 0 || iy > 49) continue;
    out.push([ix, iy]);
  }
  return out;
}

/**
 * Normalize official WebSocket `roomMap2` payload into a strongly typed RoomMap2Data object.
 * Supports both flat official payloads (`{w, r, s, m, k, p, pb, c, "<userId>": [...]}`)
 * and pre-grouped `{..., users: {"<userId>": [...]}}` payloads.
 */
export function normalizeRoomMap2Payload(raw: unknown): RoomMap2Data {
  const empty: RoomMap2Data = {
    r: [],
    w: [],
    s: [],
    m: [],
    k: [],
    p: [],
    pb: [],
    c: [],
    users: {},
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return empty;
  }

  const rec = raw as Record<string, unknown>;
  const users: Record<string, RoomMap2Coord[]> = {};

  if (rec.users && typeof rec.users === 'object' && !Array.isArray(rec.users)) {
    for (const [uid, coordsRaw] of Object.entries(rec.users as Record<string, unknown>)) {
      const cleanUid = String(uid ?? '').trim();
      if (!cleanUid) continue;
      const coords = sanitizeCoordList(coordsRaw);
      if (coords.length > 0) {
        users[cleanUid] = coords;
      }
    }
  }

  for (const [key, value] of Object.entries(rec)) {
    if (RESERVED_MAP2_KEYS.has(key)) continue;
    const cleanUid = key.trim();
    if (!cleanUid) continue;
    const coords = sanitizeCoordList(value);
    if (coords.length > 0) {
      if (users[cleanUid]) {
        users[cleanUid] = [...users[cleanUid], ...coords];
      } else {
        users[cleanUid] = coords;
      }
    }
  }

  return {
    r: sanitizeCoordList(rec.r),
    w: sanitizeCoordList(rec.w),
    s: sanitizeCoordList(rec.s),
    m: sanitizeCoordList(rec.m),
    k: sanitizeCoordList(rec.k),
    p: sanitizeCoordList(rec.p),
    pb: sanitizeCoordList(rec.pb),
    c: sanitizeCoordList(rec.c),
    users,
  };
}

function coordsToRectPath(coords: readonly RoomMap2Coord[], pad = 0): string {
  if (coords.length === 0) return '';
  const size = 1 + pad * 2;
  const parts: string[] = new Array(coords.length);
  for (let i = 0; i < coords.length; i++) {
    const [x, y] = coords[i];
    if (pad === 0) {
      parts[i] = `M${x} ${y}h1v1h-1z`;
    } else {
      const rx = Math.max(0, x - pad);
      const ry = Math.max(0, y - pad);
      const w = Math.min(50 - rx, size);
      const h = Math.min(50 - ry, size);
      parts[i] = `M${rx} ${ry}h${w}v${h}h-${w}z`;
    }
  }
  return parts.join('');
}

/**
 * Compile normalized RoomMap2Data into compact 50x50 SVG Path `d` strings grouped by official palette.
 */
export function buildRoomMap2SvgPaths(
  data: RoomMap2Data | null | undefined,
  currentUserId: string | null,
): RoomMap2SvgPaths {
  if (!data) {
    return {
      roadPath: '',
      wallPath: '',
      sourcePath: '',
      mineralPath: '',
      keeperLairPath: '',
      portalPath: '',
      powerBankPath: '',
      controllerPath: '',
      ownPath: '',
      npcPath: '',
      otherPath: '',
      hasAny: false,
    };
  }

  const ownCoords: RoomMap2Coord[] = [];
  const npcCoords: RoomMap2Coord[] = [];
  const otherCoords: RoomMap2Coord[] = [];

  for (const [uid, coords] of Object.entries(data.users)) {
    if (!coords || coords.length === 0) continue;
    if (currentUserId && uid === currentUserId) {
      for (const c of coords) ownCoords.push(c);
    } else if (NPC_USER_IDS.has(uid)) {
      for (const c of coords) npcCoords.push(c);
    } else {
      for (const c of coords) otherCoords.push(c);
    }
  }

  const roadPath = coordsToRectPath(data.r, 0);
  const wallPath = coordsToRectPath(data.w, 0);
  const sourcePath = coordsToRectPath(data.s, 0.35);
  const mineralPath = coordsToRectPath(data.m, 0.25);
  const keeperLairPath = coordsToRectPath(data.k, 0.35);
  const portalPath = coordsToRectPath(data.p, 0.45);
  const powerBankPath = coordsToRectPath(data.pb, 0.45);
  const controllerPath = coordsToRectPath(data.c, 0.45);
  const ownPath = coordsToRectPath(ownCoords, 0);
  const npcPath = coordsToRectPath(npcCoords, 0);
  const otherPath = coordsToRectPath(otherCoords, 0);

  const hasAny = Boolean(
    roadPath ||
      wallPath ||
      sourcePath ||
      mineralPath ||
      keeperLairPath ||
      portalPath ||
      powerBankPath ||
      controllerPath ||
      ownPath ||
      npcPath ||
      otherPath,
  );

  return {
    roadPath,
    wallPath,
    sourcePath,
    mineralPath,
    keeperLairPath,
    portalPath,
    powerBankPath,
    controllerPath,
    ownPath,
    npcPath,
    otherPath,
    hasAny,
  };
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createPrng(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function isWalkableTerrain(encodedTerrain: string | null | undefined, x: number, y: number): boolean {
  if (!encodedTerrain || encodedTerrain.length !== 2500) return true;
  const ch = encodedTerrain[y * 50 + x];
  return ch !== '1' && ch !== '3';
}

function findNearestPassable(
  encodedTerrain: string | null | undefined,
  targetX: number,
  targetY: number,
): RoomMap2Coord {
  const cx = Math.max(3, Math.min(46, Math.round(targetX)));
  const cy = Math.max(3, Math.min(46, Math.round(targetY)));
  if (isWalkableTerrain(encodedTerrain, cx, cy)) return [cx, cy];

  for (let radius = 1; radius <= 12; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.abs(dx) !== radius && Math.abs(dy) !== radius) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 3 || nx > 46 || ny < 3 || ny > 46) continue;
        if (isWalkableTerrain(encodedTerrain, nx, ny)) {
          return [nx, ny];
        }
      }
    }
  }
  return [cx, cy];
}

function pushRoadLine(
  target: RoomMap2Coord[],
  seen: Set<number>,
  from: RoomMap2Coord,
  to: RoomMap2Coord,
  encodedTerrain?: string | null,
): void {
  let [x, y] = from;
  const [tx, ty] = to;
  let guard = 0;
  while ((x !== tx || y !== ty) && guard < 120) {
    guard++;
    if (x < tx) x++;
    else if (x > tx) x--;
    if (y < ty) y++;
    else if (y > ty) y--;
    if (x < 1 || x > 48 || y < 1 || y > 48) continue;
    if (!isWalkableTerrain(encodedTerrain, x, y)) continue;
    const key = y * 50 + x;
    if (!seen.has(key)) {
      seen.add(key);
      target.push([x, y]);
    }
  }
}

function findExitAnchor(
  encodedTerrain: string | null | undefined,
  edge: 'top' | 'bottom' | 'left' | 'right',
): RoomMap2Coord | null {
  if (!encodedTerrain || encodedTerrain.length !== 2500) return null;
  const openOffsets: number[] = [];
  for (let i = 2; i <= 47; i++) {
    const x = edge === 'top' || edge === 'bottom' ? i : edge === 'left' ? 0 : 49;
    const y = edge === 'left' || edge === 'right' ? i : edge === 'top' ? 0 : 49;
    if (isWalkableTerrain(encodedTerrain, x, y)) {
      openOffsets.push(i);
    }
  }
  if (openOffsets.length === 0) return null;
  const mid = openOffsets[Math.floor(openOffsets.length / 2)];
  if (edge === 'top') return [mid, 2];
  if (edge === 'bottom') return [mid, 47];
  if (edge === 'left') return [2, mid];
  return [47, mid];
}

function pushOwnerCoord(
  ownerPoints: RoomMap2Coord[],
  ownerSeen: Set<number>,
  encodedTerrain: string | null | undefined,
  x: number,
  y: number,
): void {
  const rx = Math.max(0, Math.min(49, Math.round(x)));
  const ry = Math.max(0, Math.min(49, Math.round(y)));
  if (!isWalkableTerrain(encodedTerrain, rx, ry)) return;
  const key = ry * 50 + rx;
  if (ownerSeen.has(key)) return;
  ownerSeen.add(key);
  ownerPoints.push([rx, ry]);
}

function pushWallCoord(
  walls: RoomMap2Coord[],
  wallSeen: Set<number>,
  ownerSeen: Set<number>,
  encodedTerrain: string | null | undefined,
  x: number,
  y: number,
): void {
  const rx = Math.max(1, Math.min(48, Math.round(x)));
  const ry = Math.max(1, Math.min(48, Math.round(y)));
  if (!isWalkableTerrain(encodedTerrain, rx, ry)) return;
  const key = ry * 50 + rx;
  if (wallSeen.has(key) || ownerSeen.has(key)) return;
  wallSeen.add(key);
  walls.push([rx, ry]);
}

/**
 * Deterministic official-lookalike demo roomMap2 generator for offline / demo mode.
 */
export function createDemoRoomMap2(
  roomName: string,
  stat?: MapRoomStat | null,
  encodedTerrain?: string | null,
): RoomMap2Data {
  const normalizedRoom = roomName.trim().toUpperCase();
  const parsed = parseRoomName(normalizedRoom);
  const sectorKind = parsed ? classifyRoomSector(parsed.wx, parsed.wy) : 'normal';
  const seed = hashSeed(`map2:${stat?.shard ?? 'shard0'}:${normalizedRoom}`);
  const rand = createPrng(seed);

  const r: RoomMap2Coord[] = [];
  const w: RoomMap2Coord[] = [];
  const s: RoomMap2Coord[] = [];
  const m: RoomMap2Coord[] = [];
  const k: RoomMap2Coord[] = [];
  const p: RoomMap2Coord[] = [];
  const pb: RoomMap2Coord[] = [];
  const c: RoomMap2Coord[] = [];
  const users: Record<string, RoomMap2Coord[]> = {};

  if (stat?.status === 'closed') {
    return {r, w, s, m, k, p, pb, c, users};
  }

  // Highway rooms: occasional powerBank + NPC patrols
  if (sectorKind === 'highway') {
    if (seed % 4 === 0 || stat?.isPowerEnabled) {
      const pbPos = findNearestPassable(encodedTerrain, 16 + rand() * 18, 16 + rand() * 18);
      pb.push(pbPos);
      users['2'] = [
        [Math.max(2, pbPos[0] - 2), pbPos[1]],
        [Math.min(47, pbPos[0] + 2), pbPos[1]],
      ];
    }
    return {r, w, s, m, k, p, pb, c, users};
  }

  // Center sector room: portals at center + rich minerals
  if (sectorKind === 'center') {
    const cx = 24;
    const cy = 24;
    for (let dy = 0; dy < 3; dy++) {
      for (let dx = 0; dx < 3; dx++) {
        p.push([cx + dx, cy + dy]);
      }
    }
    m.push(findNearestPassable(encodedTerrain, 14, 15));
    return {r, w, s, m, k, p, pb, c, users};
  }

  // Source Keeper room: 3 sources, 3 keeper lairs, 1 mineral, NPC keeper creeps
  if (sectorKind === 'sk') {
    const anchors: RoomMap2Coord[] = [
      findNearestPassable(encodedTerrain, 12 + rand() * 6, 12 + rand() * 6),
      findNearestPassable(encodedTerrain, 33 + rand() * 6, 14 + rand() * 6),
      findNearestPassable(encodedTerrain, 20 + rand() * 10, 34 + rand() * 6),
    ];
    const npcUnits: RoomMap2Coord[] = [];
    for (const pos of anchors) {
      s.push(pos);
      const lair = findNearestPassable(encodedTerrain, pos[0] + 3, pos[1] - 2);
      k.push(lair);
      npcUnits.push([Math.max(2, lair[0] - 1), Math.min(47, lair[1] + 1)]);
    }
    m.push(findNearestPassable(encodedTerrain, 36, 35));
    users['3'] = npcUnits;
    return {r, w, s, m, k, p, pb, c, users};
  }

  // Normal controller room: showcase rooms align anchors with the live-room colony layout
  const isShowcaseColony = isDemoLiveLayoutRoom(normalizedRoom);
  const src1 = isShowcaseColony
    ? findNearestPassable(encodedTerrain, 10, 14)
    : findNearestPassable(encodedTerrain, 10 + rand() * 8, 12 + rand() * 10);
  const src2 = isShowcaseColony
    ? findNearestPassable(encodedTerrain, 38, 36)
    : findNearestPassable(encodedTerrain, 32 + rand() * 8, 28 + rand() * 10);
  s.push(src1);
  if (isShowcaseColony || seed % 5 !== 0) {
    s.push(src2);
  }

  const ctrl = isShowcaseColony
    ? findNearestPassable(encodedTerrain, 14, 37)
    : findNearestPassable(encodedTerrain, 12 + rand() * 24, 34 + rand() * 8);
  c.push(ctrl);

  const minPos = isShowcaseColony
    ? findNearestPassable(encodedTerrain, 39, 13)
    : findNearestPassable(encodedTerrain, 35 + rand() * 7, 10 + rand() * 8);
  m.push(minPos);

  const ownerUid = stat?.ownerUserId;
  if (!ownerUid) {
    return {r, w, s, m, k, p, pb, c, users};
  }

  const ownerPoints: RoomMap2Coord[] = [];
  const ownerSeen = new Set<number>();
  const wallSeen = new Set<number>();
  const roadSeen = new Set<number>();
  const hub = isShowcaseColony
    ? findNearestPassable(encodedTerrain, 25, 24)
    : findNearestPassable(encodedTerrain, 25, 24);

  if (stat?.isClaimed) {
    const level = Math.max(1, Math.min(8, stat.ownerLevel || 1));
    const bunkerRadius = level >= 7 ? 5 : level >= 4 ? 4 : 3;

    // Rich bunker matrix: tight central core (spawns/storage/terminal/labs/powerSpawn) + extension wings + grid roads
    for (let dy = -bunkerRadius; dy <= bunkerRadius; dy++) {
      for (let dx = -bunkerRadius; dx <= bunkerRadius; dx++) {
        const bx = hub[0] + dx;
        const by = hub[1] + dy;
        if (bx < 4 || bx > 45 || by < 4 || by > 45) continue;
        if (!isWalkableTerrain(encodedTerrain, bx, by)) continue;
        const chebyshev = Math.max(Math.abs(dx), Math.abs(dy));
        const manhattan = Math.abs(dx) + Math.abs(dy);
        const isInnerCore = chebyshev <= (level >= 7 ? 2 : 1) && !(dx === 0 && Math.abs(dy) === 2) && !(dy === 0 && Math.abs(dx) === 2);
        const isExtensionCluster = manhattan <= bunkerRadius + 2 && (dx + dy) % 2 === 0;
        if (manhattan === 0 || isInnerCore || isExtensionCluster) {
          pushOwnerCoord(ownerPoints, ownerSeen, encodedTerrain, bx, by);
        } else if (
          manhattan <= bunkerRadius + 3 &&
          (Math.abs(dx) === Math.abs(dy) || dx === 0 || dy === 0 || chebyshev === bunkerRadius)
        ) {
          const key = by * 50 + bx;
          if (!roadSeen.has(key)) {
            roadSeen.add(key);
            r.push([bx, by]);
          }
        }
      }
    }

    // Lab/extension annex near south-west of hub at high RCL
    if (level >= 7) {
      const annexOffsets: RoomMap2Coord[] = [
        [-4, 5], [-3, 6], [-2, 6], [4, -5], [5, -4], [5, -3],
      ];
      for (const [ax, ay] of annexOffsets) {
        pushOwnerCoord(ownerPoints, ownerSeen, encodedTerrain, hub[0] + ax, hub[1] + ay);
      }
    }

    // Perimeter rampart/constructedWall fortifications + choke shields for mid/high RCL rooms
    if (level >= 5) {
      const ring = bunkerRadius + 3;
      const pushRingTile = (wx: number, wy: number, denseRampart: boolean) => {
        if (wx < 3 || wx > 46 || wy < 3 || wy > 46) return;
        if (!isWalkableTerrain(encodedTerrain, wx, wy)) return;
        const isCardinalGate = wx === hub[0] || wy === hub[1];
        if (isCardinalGate || (denseRampart ? (wx + wy) % 2 === 0 : (wx + wy) % 3 === 0)) {
          pushOwnerCoord(ownerPoints, ownerSeen, encodedTerrain, wx, wy);
        } else {
          pushWallCoord(w, wallSeen, ownerSeen, encodedTerrain, wx, wy);
        }
      };

      for (let i = -ring; i <= ring; i++) {
        pushRingTile(hub[0] + i, hub[1] - ring, level >= 7);
        pushRingTile(hub[0] + i, hub[1] + ring, level >= 7);
        pushRingTile(hub[0] - ring, hub[1] + i, level >= 7);
        pushRingTile(hub[0] + ring, hub[1] + i, level >= 7);
      }

      // Secondary corner bastions & skirmish rampart shield at RCL 7-8
      if (level >= 7) {
        const outer = ring + 2;
        for (let i = -3; i <= 3; i++) {
          pushWallCoord(w, wallSeen, ownerSeen, encodedTerrain, hub[0] + outer, hub[1] + i);
          pushOwnerCoord(ownerPoints, ownerSeen, encodedTerrain, hub[0] + outer - 1, hub[1] + i);
        }
      }
    }

    // Source containers / links & controller link/upgrader pad
    pushOwnerCoord(ownerPoints, ownerSeen, encodedTerrain, src1[0] + 1, src1[1]);
    if (s.length > 1) pushOwnerCoord(ownerPoints, ownerSeen, encodedTerrain, src2[0] - 1, src2[1] - 1);
    pushOwnerCoord(ownerPoints, ownerSeen, encodedTerrain, ctrl[0] + 1, ctrl[1] - 1);
    if (level >= 6) {
      pushOwnerCoord(ownerPoints, ownerSeen, encodedTerrain, minPos[0], minPos[1]);
    }

    // Road arteries connecting hub to sources, controller, mineral, and border exits
    pushRoadLine(r, roadSeen, hub, src1, encodedTerrain);
    if (s.length > 1) pushRoadLine(r, roadSeen, hub, src2, encodedTerrain);
    pushRoadLine(r, roadSeen, hub, ctrl, encodedTerrain);
    if (level >= 6) {
      pushRoadLine(r, roadSeen, hub, minPos, encodedTerrain);
      const exitEdges: ReadonlyArray<'top' | 'bottom' | 'left' | 'right'> =
        level >= 7 ? ['top', 'bottom', 'left', 'right'] : ['top', 'right'];
      for (const edge of exitEdges) {
        const exitAnchor = findExitAnchor(encodedTerrain, edge);
        if (exitAnchor) {
          pushRoadLine(r, roadSeen, hub, exitAnchor, encodedTerrain);
        }
      }
    }

    // Active worker/hauler/upgrader/mineral creeps along work sites & routes
    const creepSpots: RoomMap2Coord[] = [
      [Math.max(2, src1[0] - 1), src1[1]],
      [Math.min(47, ctrl[0] + 1), ctrl[1]],
      [Math.round((hub[0] + src1[0]) / 2), Math.round((hub[1] + src1[1]) / 2)],
      [Math.round((hub[0] + ctrl[0]) / 2), Math.round((hub[1] + ctrl[1]) / 2)],
    ];
    if (s.length > 1) {
      creepSpots.push([Math.max(2, src2[0] - 1), src2[1]]);
      creepSpots.push([Math.round((hub[0] + src2[0]) / 2), Math.round((hub[1] + src2[1]) / 2)]);
    }
    if (level >= 6) {
      creepSpots.push([Math.max(2, minPos[0] - 1), Math.min(47, minPos[1] + 1)]);
    }
    for (const [cx, cy] of creepSpots) {
      pushOwnerCoord(ownerPoints, ownerSeen, encodedTerrain, cx, cy);
    }
  } else if (stat?.isReserved) {
    // Remote mining room: roads to sources & controller + a few remote miners/reservers
    pushRoadLine(r, roadSeen, hub, src1, encodedTerrain);
    if (s.length > 1) pushRoadLine(r, roadSeen, hub, src2, encodedTerrain);
    pushRoadLine(r, roadSeen, hub, ctrl, encodedTerrain);
    pushOwnerCoord(ownerPoints, ownerSeen, encodedTerrain, src1[0] - 1, src1[1]);
    pushOwnerCoord(ownerPoints, ownerSeen, encodedTerrain, ctrl[0] + 1, ctrl[1]);
    pushOwnerCoord(ownerPoints, ownerSeen, encodedTerrain, hub[0], hub[1]);
  }

  if (ownerPoints.length > 0) {
    users[ownerUid] = ownerPoints;
  }

  return {r, w, s, m, k, p, pb, c, users};
}
