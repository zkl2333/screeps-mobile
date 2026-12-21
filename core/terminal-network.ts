import {
  formatRoomName,
  isHighwayRoom,
  parseRoomName,
  worldCoordToAxisNumber,
} from './world-coords.ts';

export const TERMINAL_MAIN_NETWORK_COLOR = '#4FD8FF';
export const TERMINAL_MAIN_NETWORK_LINK_COLOR = 'rgba(79, 216, 255, 0.7)';
export const TERMINAL_ISOLATED_NODE_COLOR = '#7A8B9E';
export const TERMINAL_ISOLATED_LINK_COLOR = 'rgba(122, 139, 158, 0.65)';

/**
 * High-contrast palette for split Terminal network islands.
 * Avoids main-network cyan (#4FD8FF), offline alert red (#E5484D), and muted inactive gray.
 */
export const TERMINAL_ISLAND_PALETTE = [
  '#F59E0B', // amber
  '#E879F9', // fuchsia
  '#84CC16', // lime
  '#A78BFA', // violet
  '#34D399', // mint
  '#FACC15', // gold
  '#F472B6', // rose
  '#60A5FA', // sky blue
] as const;

export interface TerminalNetworkRoomInput {
  roomName?: string;
  wx?: number;
  wy?: number;
  status?: string | null;
  terminalNode?: {active?: boolean | null} | null;
}

export interface TerminalComponentNodeInfo {
  componentId: number;
  color: string;
  linkColor: string;
  isMainNetwork: boolean;
  isIsolated: boolean;
  nodeCount: number;
  sectorCount: number;
}

export interface TerminalNetworkSummary {
  activeNodeCount: number;
  componentCount: number;
  islandCount: number;
  isolatedNodeCount: number;
  mainNetworkNodes: number;
}

export interface TerminalNetworkAnalysis {
  nodesByRoom: Map<string, TerminalComponentNodeInfo>;
  summary: TerminalNetworkSummary;
}

const ORTHOGONAL_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Returns the 10x10 sector identifier for a non-highway room (e.g. "W1N1" -> "W0N0"),
 * or null for highway rooms where xNum % 10 === 0 or yNum % 10 === 0.
 */
export function getRoomSectorKey(wx: number, wy: number): string | null {
  if (!Number.isSafeInteger(wx) || !Number.isSafeInteger(wy)) return null;
  if (isHighwayRoom(wx, wy)) return null;
  const sx = `${wx < 0 ? 'W' : 'E'}${Math.floor(worldCoordToAxisNumber(wx) / 10)}`;
  const sy = `${wy < 0 ? 'N' : 'S'}${Math.floor(worldCoordToAxisNumber(wy) / 10)}`;
  return `${sx}${sy}`;
}

interface ActiveNodeRecord {
  roomName: string;
  wx: number;
  wy: number;
}

interface RawComponent {
  rooms: string[];
  sectorCount: number;
  nodeCount: number;
  minRoomName: string;
}

function compareRoomNamesLex(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Partitions currently loaded active Terminal nodes into 4-connected components
 * and assigns deterministic colors (cyan main network, distinct island hues, muted slate for singletons).
 */
export function analyzeTerminalNetwork(
  rooms: Iterable<TerminalNetworkRoomInput>,
): TerminalNetworkAnalysis {
  const activeByCoord = new Map<string, ActiveNodeRecord>();
  const coordKey = (wx: number, wy: number) => `${wx},${wy}`;

  for (const room of rooms) {
    if (!room) continue;
    if (room.status === 'closed' || room.status === 'out of borders') continue;
    if (!room.terminalNode?.active) continue;

    let wx: number;
    let wy: number;
    let roomName: string;
    if (
      typeof room.wx === 'number' &&
      typeof room.wy === 'number' &&
      Number.isSafeInteger(room.wx) &&
      Number.isSafeInteger(room.wy)
    ) {
      wx = room.wx;
      wy = room.wy;
      roomName = typeof room.roomName === 'string' && room.roomName.trim()
        ? room.roomName.trim().toUpperCase()
        : formatRoomName(wx, wy);
    } else {
      if (!room.roomName) continue;
      const parsed = parseRoomName(room.roomName);
      if (!parsed) continue;
      wx = parsed.wx;
      wy = parsed.wy;
      roomName = parsed.roomName;
    }

    activeByCoord.set(coordKey(wx, wy), {roomName, wx, wy});
  }

  const nodesByRoom = new Map<string, TerminalComponentNodeInfo>();
  if (activeByCoord.size === 0) {
    return {
      nodesByRoom,
      summary: {
        activeNodeCount: 0,
        componentCount: 0,
        islandCount: 0,
        isolatedNodeCount: 0,
        mainNetworkNodes: 0,
      },
    };
  }

  const visited = new Set<string>();
  const components: RawComponent[] = [];

  for (const [startKey, startNode] of activeByCoord.entries()) {
    if (visited.has(startKey)) continue;
    visited.add(startKey);

    const queue: ActiveNodeRecord[] = [startNode];
    let head = 0;
    const roomNames: string[] = [];
    const sectors = new Set<string>();
    let minRoomName = startNode.roomName;

    while (head < queue.length) {
      const current = queue[head++];
      roomNames.push(current.roomName);
      if (compareRoomNamesLex(current.roomName, minRoomName) < 0) {
        minRoomName = current.roomName;
      }
      const sectorKey = getRoomSectorKey(current.wx, current.wy);
      if (sectorKey !== null) {
        sectors.add(sectorKey);
      }

      for (let i = 0; i < ORTHOGONAL_DIRS.length; i++) {
        const [dx, dy] = ORTHOGONAL_DIRS[i];
        const nextKey = coordKey(current.wx + dx, current.wy + dy);
        if (visited.has(nextKey)) continue;
        const neighbor = activeByCoord.get(nextKey);
        if (!neighbor) continue;
        visited.add(nextKey);
        queue.push(neighbor);
      }
    }

    components.push({
      rooms: roomNames,
      sectorCount: sectors.size,
      nodeCount: roomNames.length,
      minRoomName,
    });
  }

  // Sort deterministically: sectors desc -> nodes desc -> min room name asc
  components.sort((a, b) => {
    if (b.sectorCount !== a.sectorCount) return b.sectorCount - a.sectorCount;
    if (b.nodeCount !== a.nodeCount) return b.nodeCount - a.nodeCount;
    return compareRoomNamesLex(a.minRoomName, b.minRoomName);
  });

  let islandCount = 0;
  let isolatedNodeCount = 0;
  let mainNetworkNodes = 0;

  for (let i = 0; i < components.length; i++) {
    const comp = components[i];
    const isMainNetwork = i === 0 && (comp.nodeCount >= 2 || comp.sectorCount >= 1);

    let color: string;
    let linkColor: string;
    let isIsolated = false;

    if (isMainNetwork) {
      color = TERMINAL_MAIN_NETWORK_COLOR;
      linkColor = TERMINAL_MAIN_NETWORK_LINK_COLOR;
      mainNetworkNodes = comp.nodeCount;
    } else if (comp.nodeCount <= 1) {
      color = TERMINAL_ISOLATED_NODE_COLOR;
      linkColor = TERMINAL_ISOLATED_LINK_COLOR;
      isIsolated = true;
      isolatedNodeCount += 1;
    } else {
      color = TERMINAL_ISLAND_PALETTE[islandCount % TERMINAL_ISLAND_PALETTE.length];
      linkColor = hexToRgba(color, 0.78);
      islandCount += 1;
    }

    const info: TerminalComponentNodeInfo = {
      componentId: i,
      color,
      linkColor,
      isMainNetwork,
      isIsolated,
      nodeCount: comp.nodeCount,
      sectorCount: comp.sectorCount,
    };

    for (let j = 0; j < comp.rooms.length; j++) {
      nodesByRoom.set(comp.rooms[j], info);
    }
  }

  return {
    nodesByRoom,
    summary: {
      activeNodeCount: activeByCoord.size,
      componentCount: components.length,
      islandCount,
      isolatedNodeCount,
      mainNetworkNodes,
    },
  };
}
