import {TERRAIN_STRING_LENGTH, isValidTerrainString} from './screeps-routing.ts';

export type MiniMapCoord = [number, number];

export interface RoomMiniMapOverlay {
  roads: MiniMapCoord[];
  walls: MiniMapCoord[];
  ramparts: MiniMapCoord[];
  structures: MiniMapCoord[];
  spawns: MiniMapCoord[];
  sources: MiniMapCoord[];
  minerals: MiniMapCoord[];
  controllers: MiniMapCoord[];
  creeps: MiniMapCoord[];
  hostiles: MiniMapCoord[];
}

export function buildMiniMapPointPath(coords: ReadonlyArray<MiniMapCoord>): string {
  if (!coords || coords.length === 0) return '';
  const parts: string[] = [];
  for (let i = 0; i < coords.length; i++) {
    const pt = coords[i];
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const x = pt[0];
    const y = pt[1];
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= GRID_SIZE || y < 0 || y >= GRID_SIZE) {
      continue;
    }
    parts.push(`M${x} ${y}h1v1h-1z`);
  }
  return parts.join('');
}

export interface DecodedTerrain {
  valid: boolean;
  wallPath: string;
  swampPath: string;
  wallCells: number;
  swampCells: number;
  plainCells: number;
}

const GRID_SIZE = 50;

export function decodeTerrainRuns(encoded: string): DecodedTerrain {
  if (!isValidTerrainString(encoded)) {
    return {
      valid: false,
      wallPath: '',
      swampPath: '',
      wallCells: 0,
      swampCells: 0,
      plainCells: 0,
    };
  }

  const wallSegments: string[] = [];
  const swampSegments: string[] = [];
  let wallCells = 0;
  let swampCells = 0;
  let plainCells = 0;

  for (let y = 0; y < GRID_SIZE; y++) {
    const rowOffset = y * GRID_SIZE;
    let x = 0;
    while (x < GRID_SIZE) {
      const ch = encoded[rowOffset + x];
      const isWall = ch === '1' || ch === '3';
      const isSwamp = ch === '2';

      if (!isWall && !isSwamp) {
        plainCells++;
        x++;
        continue;
      }

      const startX = x;
      while (x < GRID_SIZE) {
        const nextCh = encoded[rowOffset + x];
        const sameKind = isWall ? nextCh === '1' || nextCh === '3' : nextCh === '2';
        if (!sameKind) break;
        x++;
      }

      const runLen = x - startX;
      const segment = `M${startX} ${y}h${runLen}v1h-${runLen}z`;
      if (isWall) {
        wallCells += runLen;
        wallSegments.push(segment);
      } else {
        swampCells += runLen;
        swampSegments.push(segment);
      }
    }
  }

  return {
    valid: true,
    wallPath: wallSegments.join(''),
    swampPath: swampSegments.join(''),
    wallCells,
    swampCells,
    plainCells,
  };
}

function hashSeed(roomName: string): number {
  let h = 2166136261;
  for (let i = 0; i < roomName.length; i++) {
    h ^= roomName.charCodeAt(i);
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

const DEMO_LIVE_LAYOUT_ROOMS = new Set<string>([
  'W14N23',
  'W15N22',
  'W15N23',
  'E23S11',
  'E24S12',
  'W8S4',
]);

export function isDemoLiveLayoutRoom(roomName: string): boolean {
  return DEMO_LIVE_LAYOUT_ROOMS.has((roomName || '').trim().toUpperCase());
}

/**
 * Generates deterministic 2500-char room terrain aligned with Demo live-room
 * layouts (clear central bunker, sources, mineral, controller, skirmish paths,
 * corner rock pockets, swamps, and wide border exits).
 */
export function buildDemoLiveTerrainEncoded(rawRoomName = 'W14N23'): string {
  const roomName = (rawRoomName || 'W14N23').trim().toUpperCase();
  const isPrimaryShowcase = roomName === 'W14N23';
  const seed = isPrimaryShowcase ? 0 : hashSeed(`demo-live-terrain:${roomName}`);
  const rand = createPrng(seed || 1);

  const exitSpan = isPrimaryShowcase ? 0 : Math.floor(rand() * 5) - 2;
  const topMin = 21 + exitSpan;
  const topMax = 28 + exitSpan;
  const botMin = 20 - exitSpan;
  const botMax = 27 - exitSpan;
  const leftMin = 20 + exitSpan;
  const leftMax = 27 + exitSpan;
  const rightMin = 21 - exitSpan;
  const rightMax = 28 - exitSpan;

  const rockShift = (limit: number) => (isPrimaryShowcase ? 0 : (rand() - 0.5) * limit);
  const nwX = 5 + rockShift(1.4);
  const nwY = 5 + rockShift(1.4);
  const neX = 44 + rockShift(1.2);
  const neY = 6 + rockShift(1.4);
  const swX = 6 + rockShift(1.4);
  const swY = 43 + rockShift(1.2);
  const seX = 44 + rockShift(1.2);
  const seY = 43 + rockShift(1.2);
  const nX = 14 + rockShift(4.0);
  const nY = 6 + rockShift(1.0);
  const sX = 32 + rockShift(4.0);
  const sY = 44 + rockShift(1.0);

  const swWX = 7 + rockShift(1.2);
  const swWY = 30 + rockShift(3.0);
  const swEX = 41 + rockShift(1.2);
  const swEY = 29 + rockShift(3.0);
  const swNX = 34 + rockShift(3.0);
  const swNY = 7 + rockShift(1.0);
  const swSX = 18 + rockShift(3.0);
  const swSY = 43 + rockShift(1.0);

  const chars = new Array<string>(TERRAIN_STRING_LENGTH).fill('0');

  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const idx = y * GRID_SIZE + x;
      if (y === 0) {
        chars[idx] = x >= topMin && x <= topMax ? '0' : '1';
        continue;
      }
      if (y === GRID_SIZE - 1) {
        chars[idx] = x >= botMin && x <= botMax ? '0' : '1';
        continue;
      }
      if (x === 0) {
        chars[idx] = y >= leftMin && y <= leftMax ? '0' : '1';
        continue;
      }
      if (x === GRID_SIZE - 1) {
        chars[idx] = y >= rightMin && y <= rightMax ? '0' : '1';
        continue;
      }

      // Keep core demo colony coordinates, routes, and skirmish zone clear of natural rock walls.
      const inProtectedColonyZone = x >= 10 && x <= 40 && y >= 10 && y <= 38;
      if (!inProtectedColonyZone) {
        const inNwRock = Math.hypot((x - nwX) / 3.8, (y - nwY) / 3.6) < 1;
        const inNeRock = Math.hypot((x - neX) / 3.5, (y - neY) / 3.4) < 1;
        const inSwRock = Math.hypot((x - swX) / 3.6, (y - swY) / 3.5) < 1;
        const inSeRock = Math.hypot((x - seX) / 3.6, (y - seY) / 3.4) < 1;
        const inNorthRock = Math.hypot((x - nX) / 2.6, (y - nY) / 2.4) < 1;
        const inSouthRock = Math.hypot((x - sX) / 3.2, (y - sY) / 2.6) < 1;

        if (inNwRock || inNeRock || inSwRock || inSeRock || inNorthRock || inSouthRock) {
          chars[idx] = '1';
          continue;
        }
      }

      // Organic swamp patches outside central bunker structures
      const inSwampW = Math.hypot((x - swWX) / 3.2, (y - swWY) / 3.8) < 1;
      const inSwampE = Math.hypot((x - swEX) / 3.5, (y - swEY) / 3.2) < 1;
      const inSwampN = Math.hypot((x - swNX) / 3.0, (y - swNY) / 2.4) < 1;
      const inSwampS = Math.hypot((x - swSX) / 3.4, (y - swSY) / 2.6) < 1;

      if (inSwampW || inSwampE || inSwampN || inSwampS) {
        chars[idx] = '2';
      }
    }
  }

  return chars.join('');
}

export function generateMockTerrainEncoded(roomName: string): string {
  const normalizedRoomName = (roomName || 'W0N0').trim().toUpperCase();
  if (isDemoLiveLayoutRoom(normalizedRoomName)) {
    return buildDemoLiveTerrainEncoded(normalizedRoomName);
  }
  const seed = hashSeed(normalizedRoomName);
  const rand = createPrng(seed);

  // Create organic wall blobs and swamp patches
  const wallBlobs = Array.from({length: 5}, () => ({
    cx: 8 + rand() * 34,
    cy: 8 + rand() * 34,
    rx: 3.2 + rand() * 4.8,
    ry: 3.2 + rand() * 4.8,
  }));

  const swampBlobs = Array.from({length: 4}, () => ({
    cx: 6 + rand() * 38,
    cy: 6 + rand() * 38,
    r: 3.5 + rand() * 5.0,
  }));

  // Deterministic exit intervals on each border
  const topExitStart = 14 + Math.floor(rand() * 14);
  const topExitEnd = topExitStart + 6 + Math.floor(rand() * 5);
  const bottomExitStart = 12 + Math.floor(rand() * 16);
  const bottomExitEnd = bottomExitStart + 6 + Math.floor(rand() * 5);
  const leftExitStart = 14 + Math.floor(rand() * 14);
  const leftExitEnd = leftExitStart + 6 + Math.floor(rand() * 5);
  const rightExitStart = 12 + Math.floor(rand() * 16);
  const rightExitEnd = rightExitStart + 6 + Math.floor(rand() * 5);

  const chars = new Array<string>(TERRAIN_STRING_LENGTH);

  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const idx = y * GRID_SIZE + x;

      // Room border walls with exits
      if (y === 0) {
        chars[idx] = x >= topExitStart && x <= topExitEnd ? '0' : '1';
        continue;
      }
      if (y === GRID_SIZE - 1) {
        chars[idx] = x >= bottomExitStart && x <= bottomExitEnd ? '0' : '1';
        continue;
      }
      if (x === 0) {
        chars[idx] = y >= leftExitStart && y <= leftExitEnd ? '0' : '1';
        continue;
      }
      if (x === GRID_SIZE - 1) {
        chars[idx] = y >= rightExitStart && y <= rightExitEnd ? '0' : '1';
        continue;
      }

      // Keep border buffer mostly passable near exits
      if (x <= 2 || x >= 47 || y <= 2 || y >= 47) {
        chars[idx] = '0';
        continue;
      }

      // Keep central hub clear for controller/spawn feel
      const distCenter = Math.hypot(x - 25, y - 25);
      if (distCenter < 6) {
        chars[idx] = '0';
        continue;
      }

      const jitter = Math.sin(x * 0.45 + seed) * Math.cos(y * 0.45 + seed) * 0.25;
      let isWall = false;
      for (const blob of wallBlobs) {
        const dx = (x - blob.cx) / blob.rx;
        const dy = (y - blob.cy) / blob.ry;
        if (dx * dx + dy * dy + jitter < 1) {
          isWall = true;
          break;
        }
      }

      if (isWall) {
        chars[idx] = '1';
        continue;
      }

      let isSwamp = false;
      for (const blob of swampBlobs) {
        const dist = Math.hypot(x - blob.cx, y - blob.cy) / blob.r;
        if (dist + jitter * 0.6 < 1) {
          isSwamp = true;
          break;
        }
      }

      chars[idx] = isSwamp ? '2' : '0';
    }
  }

  return chars.join('');
}
