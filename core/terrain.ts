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

export function generateMockTerrainEncoded(roomName: string): string {
  const seed = hashSeed(roomName || 'W0N0');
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
