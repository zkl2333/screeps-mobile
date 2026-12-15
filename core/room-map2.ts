import {classifyRoomSector, parseRoomName} from './world-coords.ts';
import type {MapRoomStat} from './world-map.ts';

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
  road: 'rgba(118, 120, 124, 0.72)',
  wall: '#080808',
  source: '#FFEB3B',
  mineral: '#D4D4D8',
  keeperLair: '#991B1B',
  portal: '#38BDF8',
  powerBank: '#F97316',
  controller: '#E2E8F0',
  own: '#22FF44',
  npc: '#F59E0B',
  other: '#FF3B3B',
} as const;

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

/**
 * Deterministic official-lookalike demo roomMap2 generator for offline / demo mode.
 */
export function createDemoRoomMap2(
  roomName: string,
  stat?: MapRoomStat | null,
  encodedTerrain?: string | null,
): RoomMap2Data {
  const parsed = parseRoomName(roomName);
  const sectorKind = parsed ? classifyRoomSector(parsed.wx, parsed.wy) : 'normal';
  const seed = hashSeed(`map2:${stat?.shard ?? 'shard0'}:${roomName.trim().toUpperCase()}`);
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
    if (seed % 4 === 0 || (stat?.metrics.power0 ?? 0) > 100) {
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

  // Normal controller room: 1-2 sources, 1 controller, 1 mineral
  const src1 = findNearestPassable(encodedTerrain, 10 + rand() * 8, 12 + rand() * 10);
  const src2 = findNearestPassable(encodedTerrain, 32 + rand() * 8, 28 + rand() * 10);
  s.push(src1);
  if (seed % 5 !== 0) {
    s.push(src2);
  }

  const ctrl = findNearestPassable(encodedTerrain, 12 + rand() * 24, 34 + rand() * 8);
  c.push(ctrl);

  const minPos = findNearestPassable(encodedTerrain, 35 + rand() * 7, 10 + rand() * 8);
  m.push(minPos);

  const ownerUid = stat?.ownerUserId;
  if (!ownerUid) {
    return {r, w, s, m, k, p, pb, c, users};
  }

  const ownerPoints: RoomMap2Coord[] = [];
  const roadSeen = new Set<number>();
  const hub = findNearestPassable(encodedTerrain, 25, 24);

  if (stat?.isClaimed) {
    const level = Math.max(1, Math.min(8, stat.ownerLevel || 1));
    const bunkerRadius = level >= 7 ? 5 : level >= 4 ? 4 : 3;

    // Dense base structures around hub (spawn / extension / storage / terminal / tower feel)
    for (let dy = -bunkerRadius; dy <= bunkerRadius; dy++) {
      for (let dx = -bunkerRadius; dx <= bunkerRadius; dx++) {
        const bx = hub[0] + dx;
        const by = hub[1] + dy;
        if (bx < 4 || bx > 45 || by < 4 || by > 45) continue;
        if (!isWalkableTerrain(encodedTerrain, bx, by)) continue;
        const manhattan = Math.abs(dx) + Math.abs(dy);
        if (manhattan === 0 || (manhattan <= bunkerRadius + 1 && (dx + dy) % 2 === 0)) {
          ownerPoints.push([bx, by]);
        } else if (manhattan <= bunkerRadius + 2 && (Math.abs(dx) === Math.abs(dy) || dx === 0 || dy === 0)) {
          const key = by * 50 + bx;
          if (!roadSeen.has(key)) {
            roadSeen.add(key);
            r.push([bx, by]);
          }
        }
      }
    }

    // Perimeter constructedWall / rampart defense ring for higher RCL
    if (level >= 5) {
      const ring = bunkerRadius + 3;
      for (let i = -ring; i <= ring; i++) {
        const ringCoords: RoomMap2Coord[] = [
          [hub[0] + i, hub[1] - ring],
          [hub[0] + i, hub[1] + ring],
          [hub[0] - ring, hub[1] + i],
          [hub[0] + ring, hub[1] + i],
        ];
        for (const [wx, wy] of ringCoords) {
          if (wx < 3 || wx > 46 || wy < 3 || wy > 46) continue;
          if (!isWalkableTerrain(encodedTerrain, wx, wy)) continue;
          if ((wx + wy) % 3 === 0) {
            ownerPoints.push([wx, wy]); // rampart
          } else {
            w.push([wx, wy]); // constructedWall
          }
        }
      }
    }

    // Road arteries connecting hub to sources, controller, mineral, and exits
    pushRoadLine(r, roadSeen, hub, src1, encodedTerrain);
    if (s.length > 1) pushRoadLine(r, roadSeen, hub, src2, encodedTerrain);
    pushRoadLine(r, roadSeen, hub, ctrl, encodedTerrain);
    if (level >= 6) {
      pushRoadLine(r, roadSeen, hub, minPos, encodedTerrain);
    }

    // Active worker/hauler/upgrader creeps along work sites
    const creepSpots: RoomMap2Coord[] = [
      [Math.max(2, src1[0] - 1), src1[1]],
      [Math.min(47, ctrl[0] + 1), ctrl[1]],
      [Math.round((hub[0] + src1[0]) / 2), Math.round((hub[1] + src1[1]) / 2)],
      [Math.round((hub[0] + ctrl[0]) / 2), Math.round((hub[1] + ctrl[1]) / 2)],
    ];
    if (s.length > 1) {
      creepSpots.push([Math.max(2, src2[0] - 1), src2[1]]);
    }
    for (const spot of creepSpots) {
      ownerPoints.push(spot);
    }
  } else if (stat?.isReserved) {
    // Remote mining room: roads to sources & controller + a few remote miners/reservers
    pushRoadLine(r, roadSeen, hub, src1, encodedTerrain);
    if (s.length > 1) pushRoadLine(r, roadSeen, hub, src2, encodedTerrain);
    pushRoadLine(r, roadSeen, hub, ctrl, encodedTerrain);
    ownerPoints.push([Math.max(2, src1[0] - 1), src1[1]]);
    ownerPoints.push([Math.min(47, ctrl[0] + 1), ctrl[1]]);
    ownerPoints.push(hub);
  }

  if (ownerPoints.length > 0) {
    users[ownerUid] = ownerPoints;
  }

  return {r, w, s, m, k, p, pb, c, users};
}
