import {t, type SupportedLocale} from './i18n/index.ts';
import {DEMO_USER_ID, DEMO_USERNAME} from './live-room-demo.ts';
import {generateMockTerrainEncoded} from './terrain.ts';
import type {
  LiveRoomCreepBodyPart,
  LiveRoomObject,
  LiveRoomState,
  LiveRoomUser,
} from './live-room-state.ts';
import {inferServerPreset, resolveApiRoot} from './screeps-routing.ts';

export const HISTORY_CHUNK_SIZE = 100;
export const HISTORY_RETENTION_TICKS = 300_000;
export const ESTIMATED_HISTORY_TICK_MS = 3_000;

export const SPECIAL_HISTORY_USERS: Readonly<Record<string, {username: string}>> = Object.freeze({
  '2': Object.freeze({username: 'Invader'}),
  '3': Object.freeze({username: 'Source Keeper'}),
});

export type ScreepsHistoryObjectDiff = Record<string, any>;
export type ScreepsHistoryTickDiff = Record<string, ScreepsHistoryObjectDiff | null>;

export interface ScreepsHistoryChunk {
  timestamp?: number;
  room: string;
  base: number;
  ticks: Record<string, ScreepsHistoryTickDiff | null>;
}

export interface HistoryChunkBounds {
  base: number;
  firstTick: number | null;
  lastTick: number | null;
  recordedTicks: number[];
}

export interface HistoryReplayedFrame {
  tick: number;
  objects: Record<string, LiveRoomObject>;
  timestampMs: number | null;
}

export interface HistoryChunkFrameCache {
  room: string;
  base: number;
  timestamp: number | null;
  firstTick: number | null;
  lastTick: number | null;
  recordedTicks: number[];
  frames: Record<number, Record<string, LiveRoomObject>>;
  userIds: string[];
}

export type HistoryTickResolveDirection = 'nearest' | 'forward' | 'backward';
export type HistorySeekOutcome = 'applied' | 'superseded' | 'failed';
export type HistoryPlaybackContinuation = 'schedule' | 'stop_and_pause' | 'noop';

export interface DemoHistorySession {
  roomName: string;
  shard: string;
  terrainEncoded: string;
  firstTick: number;
  latestTick: number;
  chunkSize: number;
  chunks: Record<number, ScreepsHistoryChunk>;
  users: Record<string, LiveRoomUser>;
}

const NUMERIC_INDEX_RE = /^(?:0|[1-9]\d*)$/;

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function deepClone<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function isNumericIndexPatch(patch: Record<string, any>): boolean {
  const keys = Object.keys(patch);
  return keys.length > 0 && keys.every(k => NUMERIC_INDEX_RE.test(k));
}

function normalizeChunkSize(chunkSize?: number): number {
  const parsed = Number(chunkSize);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return HISTORY_CHUNK_SIZE;
  }
  return Math.floor(parsed);
}

export function getHistoryChunkBase(tick: number, chunkSize = HISTORY_CHUNK_SIZE): number {
  const size = normalizeChunkSize(chunkSize);
  const safeTick = Number.isFinite(tick) ? Math.floor(tick) : 0;
  return Math.floor(safeTick / size) * size;
}

export function getLatestCompleteHistoryTick(
  currentGameTime: number,
  chunkSize = HISTORY_CHUNK_SIZE,
): number {
  return getHistoryChunkBase(currentGameTime, chunkSize) - 1;
}

/**
 * Resolves the initial history target tick safely within archived chunks so jumping
 * to a recent fight never triggers a 404 request against an unarchived chunk.
 */
export function resolveInitialHistoryTargetTick(
  initialTick: number | null | undefined,
  latestComplete: number | null,
): number {
  const hasLatest =
    latestComplete !== null && Number.isFinite(latestComplete) && latestComplete >= 0;
  const maxTick = hasLatest ? Math.floor(latestComplete) : null;

  if (initialTick !== null && initialTick !== undefined && Number.isFinite(initialTick)) {
    const requested = Math.max(0, Math.floor(initialTick));
    return maxTick !== null ? Math.min(requested, maxTick) : requested;
  }

  return maxTick !== null ? Math.max(0, maxTick - 50) : 0;
}

export function buildRoomHistoryUrl(
  serverUrl: string,
  room: string,
  baseTick: number,
  shard?: string,
): string {
  const cleanRoom = String(room ?? '').trim();
  const safeBase = Math.floor(Number(baseTick) || 0);
  const preset = inferServerPreset(serverUrl);
  const resolvedShard =
    typeof shard === 'string' && shard.trim()
      ? shard.trim()
      : preset === 'season'
        ? 'shardSeason'
        : 'shard0';

  const apiRoot = resolveApiRoot(serverUrl);
  const serverBase = apiRoot.replace(/\/api\/?$/, '');

  if (preset !== 'custom') {
    // Seasonal server serves history chunks from the root /room-history path.
    const historyBase = preset === 'season' ? serverBase.replace(/\/season$/i, '') : serverBase;
    return `${historyBase}/room-history/${encodeURIComponent(resolvedShard)}/${encodeURIComponent(cleanRoom)}/${safeBase}.json`;
  }

  return `${serverBase}/room-history?room=${encodeURIComponent(cleanRoom)}&time=${safeBase}`;
}

export function getHistoryChunkBounds(chunk: ScreepsHistoryChunk): HistoryChunkBounds {
  const base = Number.isFinite(Number(chunk?.base)) ? Math.floor(Number(chunk.base)) : 0;
  const recordedTicks: number[] = [];

  if (chunk && isPlainObject(chunk.ticks)) {
    for (const [rawTick, frame] of Object.entries(chunk.ticks)) {
      if (!isPlainObject(frame)) continue;
      if (!NUMERIC_INDEX_RE.test(rawTick)) continue;
      const tickNum = Number(rawTick);
      if (Number.isSafeInteger(tickNum)) {
        recordedTicks.push(tickNum);
      }
    }
  }

  recordedTicks.sort((a, b) => a - b);

  return {
    base,
    firstTick: recordedTicks.length > 0 ? recordedTicks[0] : null,
    lastTick: recordedTicks.length > 0 ? recordedTicks[recordedTicks.length - 1] : null,
    recordedTicks,
  };
}

function mergeHistoryValue(prev: unknown, patch: unknown): any {
  if (patch === null) return null;
  if (patch === undefined) return prev;

  if (Array.isArray(prev) && isPlainObject(patch) && isNumericIndexPatch(patch)) {
    const nextArr = prev.slice();
    let hasDeletion = false;
    for (const [idxKey, itemPatch] of Object.entries(patch)) {
      const idx = Number(idxKey);
      if (itemPatch === null) {
        nextArr[idx] = undefined;
        hasDeletion = true;
      } else if (itemPatch !== undefined) {
        nextArr[idx] = mergeHistoryValue(nextArr[idx], itemPatch);
      }
    }
    return hasDeletion ? nextArr.filter(item => item !== undefined) : nextArr;
  }

  if (isPlainObject(prev) && isPlainObject(patch)) {
    const nextObj: Record<string, any> = {...prev};
    for (const [key, val] of Object.entries(patch)) {
      if (val === null) {
        delete nextObj[key];
      } else if (val !== undefined) {
        nextObj[key] = mergeHistoryValue(nextObj[key], val);
      }
    }
    return nextObj;
  }

  return deepClone(patch);
}

function createObjectFromFramePatch(id: string, patch: Record<string, any>): LiveRoomObject {
  const cloned = deepClone(patch);
  if (!cloned._id) {
    cloned._id = id;
  }
  return cloned as LiveRoomObject;
}

export function applyHistoryFrameDiff(
  state: Record<string, LiveRoomObject>,
  diff: ScreepsHistoryTickDiff | null | undefined,
): Record<string, LiveRoomObject> {
  const nextState: Record<string, LiveRoomObject> = isPlainObject(state) ? {...state} : {};
  if (!isPlainObject(diff)) {
    return nextState;
  }

  for (const [id, change] of Object.entries(diff)) {
    if (change === null) {
      delete nextState[id];
      continue;
    }
    if (!isPlainObject(change)) {
      continue;
    }
    if (!(id in nextState)) {
      nextState[id] = createObjectFromFramePatch(id, change);
    } else {
      const merged = mergeHistoryValue(nextState[id], change) as LiveRoomObject;
      if (!merged._id) {
        merged._id = id;
      }
      nextState[id] = merged;
    }
  }

  return nextState;
}

export function estimateHistoryFrameTimestamp(
  chunkTimestamp: number | null | undefined,
  chunkBase: number,
  tick: number,
): number | null {
  if (
    chunkTimestamp === null ||
    chunkTimestamp === undefined ||
    !Number.isFinite(Number(chunkTimestamp)) ||
    Number(chunkTimestamp) <= 0
  ) {
    return null;
  }
  return Math.round(Number(chunkTimestamp) + (tick - chunkBase) * ESTIMATED_HISTORY_TICK_MS);
}

export function replayChunkToTick(
  chunk: ScreepsHistoryChunk,
  targetTick: number,
  locale?: SupportedLocale,
): HistoryReplayedFrame {
  const opts = locale ? {lng: locale} : undefined;
  if (!chunk || !isPlainObject(chunk.ticks)) {
    throw new Error(t('room.historyErrors.invalidChunk', opts));
  }

  const bounds = getHistoryChunkBounds(chunk);
  const base = bounds.base;
  const safeTarget = Math.floor(Number(targetTick));

  if (!Number.isSafeInteger(safeTarget)) {
    throw new Error(t('room.historyErrors.invalidTargetTick', opts));
  }

  if (bounds.firstTick === null || bounds.lastTick === null) {
    throw new Error(t('room.historyErrors.emptyChunk', {base, ...opts}));
  }

  if (bounds.firstTick !== base || !isPlainObject(chunk.ticks[String(base)])) {
    throw new Error(
      t('room.historyErrors.missingBaseFrame', {
        base,
        firstTick: bounds.firstTick,
        ...opts,
      }),
    );
  }

  if (safeTarget < base || safeTarget > bounds.lastTick) {
    throw new Error(
      t('room.historyErrors.outOfRange', {
        target: safeTarget,
        base,
        firstTick: bounds.firstTick,
        lastTick: bounds.lastTick,
        ...opts,
      }),
    );
  }

  let objects: Record<string, LiveRoomObject> = {};
  for (let tickIdx = base; tickIdx <= safeTarget; tickIdx += 1) {
    const diff = chunk.ticks[String(tickIdx)];
    if (!isPlainObject(diff)) {
      throw new Error(
        t('room.historyErrors.missingFrame', {
          base,
          tick: tickIdx,
          target: safeTarget,
          ...opts,
        }),
      );
    }
    objects = applyHistoryFrameDiff(objects, diff);
  }

  return {
    tick: safeTarget,
    objects,
    timestampMs: estimateHistoryFrameTimestamp(chunk.timestamp, base, safeTarget),
  };
}

function collectUserId(set: Set<string>, rawUserId: unknown): void {
  if (typeof rawUserId !== 'string') return;
  const trimmed = rawUserId.trim();
  if (!trimmed) return;
  if (trimmed in SPECIAL_HISTORY_USERS) return;
  set.add(trimmed);
}

function collectUserIdsFromObject(set: Set<string>, obj: Record<string, any> | null | undefined): void {
  if (!isPlainObject(obj)) return;
  collectUserId(set, obj.user);
  if (isPlainObject(obj.creep)) collectUserId(set, obj.creep.user);
  if (isPlainObject(obj.structure)) collectUserId(set, obj.structure.user);
  if (isPlainObject(obj.reservation)) collectUserId(set, obj.reservation.user);
  if (isPlainObject(obj.sign)) collectUserId(set, obj.sign.user);
}

export function buildChunkFrameCache(chunk: ScreepsHistoryChunk): HistoryChunkFrameCache {
  const bounds = getHistoryChunkBounds(chunk);
  const frames: Record<number, Record<string, LiveRoomObject>> = {};
  const userIdsSet = new Set<string>();
  const timestamp =
    typeof chunk?.timestamp === 'number' && Number.isFinite(chunk.timestamp) && chunk.timestamp > 0
      ? chunk.timestamp
      : null;

  let currentObjects: Record<string, LiveRoomObject> = {};

  for (const tick of bounds.recordedTicks) {
    const diff = chunk.ticks[String(tick)];
    if (!isPlainObject(diff)) continue;

    for (const change of Object.values(diff)) {
      if (isPlainObject(change)) {
        collectUserIdsFromObject(userIdsSet, change);
      }
    }

    currentObjects = applyHistoryFrameDiff(currentObjects, diff);
    frames[tick] = currentObjects;
  }

  return {
    room: String(chunk?.room ?? '').trim(),
    base: bounds.base,
    timestamp,
    firstTick: bounds.firstTick,
    lastTick: bounds.lastTick,
    recordedTicks: bounds.recordedTicks,
    frames,
    userIds: [...userIdsSet],
  };
}

export function findTargetTickInChunk(
  recordedTicks: readonly number[],
  targetTick: number,
  direction: HistoryTickResolveDirection = 'nearest',
): number | null {
  if (!Array.isArray(recordedTicks) || recordedTicks.length === 0) {
    return null;
  }
  const safeTarget = Number.isFinite(Number(targetTick)) ? Math.floor(Number(targetTick)) : null;
  if (safeTarget === null) {
    return null;
  }

  if (direction === 'forward') {
    let best: number | null = null;
    for (const tick of recordedTicks) {
      if (!Number.isFinite(tick)) continue;
      if (tick >= safeTarget && (best === null || tick < best)) {
        best = tick;
      }
    }
    return best;
  }

  if (direction === 'backward') {
    let best: number | null = null;
    for (const tick of recordedTicks) {
      if (!Number.isFinite(tick)) continue;
      if (tick <= safeTarget && (best === null || tick > best)) {
        best = tick;
      }
    }
    return best;
  }

  let nearest: number | null = null;
  let bestDist = Infinity;
  for (const tick of recordedTicks) {
    if (!Number.isFinite(tick)) continue;
    const dist = Math.abs(tick - safeTarget);
    if (dist < bestDist || (dist === bestDist && nearest !== null && tick < nearest)) {
      bestDist = dist;
      nearest = tick;
    }
  }
  return nearest;
}

export function resolveNextPlaybackTick(
  recordedTicks: readonly number[],
  currentTick: number,
  chunkBase: number,
  chunkSize = HISTORY_CHUNK_SIZE,
  latestTick: number | null = null,
): number | null {
  const size = normalizeChunkSize(chunkSize);
  const safeCurrent = Number.isFinite(Number(currentTick)) ? Math.floor(Number(currentTick)) : 0;
  const safeBase = Number.isFinite(Number(chunkBase))
    ? Math.floor(Number(chunkBase))
    : getHistoryChunkBase(safeCurrent, size);
  const maxTick =
    latestTick !== null && latestTick !== undefined && Number.isFinite(Number(latestTick))
      ? Math.floor(Number(latestTick))
      : null;

  if (maxTick !== null && safeCurrent >= maxTick) {
    return null;
  }

  const nextInChunk = findTargetTickInChunk(recordedTicks, safeCurrent + 1, 'forward');
  if (nextInChunk !== null) {
    if (maxTick !== null && nextInChunk > maxTick) {
      return null;
    }
    return nextInChunk;
  }

  const nextChunkStart = safeBase + size;
  if (maxTick !== null && nextChunkStart > maxTick) {
    return null;
  }
  return nextChunkStart;
}

export function resolvePreviousPlaybackTick(
  recordedTicks: readonly number[],
  currentTick: number,
  chunkBase: number,
  minTick = 0,
): number | null {
  const safeCurrent = Number.isFinite(Number(currentTick)) ? Math.floor(Number(currentTick)) : 0;
  const safeBase = Number.isFinite(Number(chunkBase))
    ? Math.floor(Number(chunkBase))
    : getHistoryChunkBase(safeCurrent);
  const safeMin = Math.max(0, Number.isFinite(Number(minTick)) ? Math.floor(Number(minTick)) : 0);

  if (safeCurrent <= safeMin) {
    return null;
  }

  const prevInChunk = findTargetTickInChunk(recordedTicks, safeCurrent - 1, 'backward');
  if (prevInChunk !== null) {
    if (prevInChunk < safeMin) {
      return null;
    }
    return prevInChunk;
  }

  const prevChunkEnd = safeBase - 1;
  if (prevChunkEnd < safeMin) {
    return null;
  }
  return prevChunkEnd;
}

export function resolvePlaybackAfterSeek(
  outcome: HistorySeekOutcome,
  context: {
    active: boolean;
    playing: boolean;
    sameSession: boolean;
    samePlayback: boolean;
  },
): HistoryPlaybackContinuation {
  if (!context.sameSession || !context.samePlayback || !context.active) {
    return 'noop';
  }
  if (outcome === 'failed') {
    return 'stop_and_pause';
  }
  if (context.playing) {
    return 'schedule';
  }
  return 'noop';
}

export function historyFrameToLiveRoomState(
  frameObjects: Record<string, LiveRoomObject>,
  users: Record<string, LiveRoomUser> = {},
  tick: number | null = null,
): LiveRoomState {
  const mergedUsers: Record<string, LiveRoomUser> = {};
  for (const [specialId, meta] of Object.entries(SPECIAL_HISTORY_USERS)) {
    mergedUsers[specialId] = {_id: specialId, username: meta.username};
  }
  if (isPlainObject(users)) {
    for (const [uid, meta] of Object.entries(users)) {
      if (!isPlainObject(meta)) continue;
      mergedUsers[uid] = {
        ...mergedUsers[uid],
        ...meta,
        _id: meta._id ?? uid,
      };
    }
  }

  return {
    gameTime: tick,
    objects: isPlainObject(frameObjects) ? frameObjects : {},
    users: mergedUsers,
    flags: '',
    visual: '',
    info: {},
  };
}

export function explainHistory404(
  room: string,
  baseTick: number,
  targetTick: number,
  currentGameTime?: number | null,
  chunkSize = HISTORY_CHUNK_SIZE,
  locale?: SupportedLocale,
): string {
  const opts = locale ? {lng: locale} : undefined;
  const cleanRoom =
    String(room ?? '').trim().toUpperCase() || t('room.historyErrors.unknownRoom', opts);
  const safeBase = Math.floor(Number(baseTick) || 0);
  const safeTarget = Math.floor(Number(targetTick) || 0);

  if (
    currentGameTime !== undefined &&
    currentGameTime !== null &&
    Number.isFinite(Number(currentGameTime))
  ) {
    const nowTick = Math.floor(Number(currentGameTime));
    const currentChunkBase = getHistoryChunkBase(nowTick, chunkSize);
    const latestComplete = Math.max(0, getLatestCompleteHistoryTick(nowTick, chunkSize));

    if (safeTarget > nowTick) {
      return t('room.historyErrors.futureTick', {
        target: safeTarget,
        nowTick,
        latestComplete,
        ...opts,
      });
    }

    if (safeBase >= currentChunkBase || safeTarget > latestComplete) {
      return t('room.historyErrors.writingChunk', {
        base: safeBase,
        latestComplete,
        ...opts,
      });
    }

    if (nowTick - safeTarget > HISTORY_RETENTION_TICKS) {
      return t('room.historyErrors.expiredRetention', {
        room: cleanRoom,
        target: safeTarget,
        retention: HISTORY_RETENTION_TICKS.toLocaleString('en-US'),
        ...opts,
      });
    }
  }

  return t('room.historyErrors.notFound', {
    room: cleanRoom,
    base: safeBase,
    ...opts,
  });
}

// ---------------------------------------------------------------------------
// Deterministic Offline Demo Room History Generator (3 chunks: 10000 ~ 10299)
// ---------------------------------------------------------------------------

const DEMO_HISTORY_START_TICK = 10_000;
const DEMO_HISTORY_TOTAL_TICKS = 300;
const DEMO_HISTORY_BASE_TIMESTAMP_MS = Date.UTC(2026, 11, 9, 10, 0, 0);

const DEMO_INVADER_START_TICK = 10_120;
const DEMO_INVADER_DEATH_TICK = 10_185;
const DEMO_TOMBSTONE_DECAY_TICK = DEMO_INVADER_DEATH_TICK + 100;

const DEMO_HARVESTER_PATH: Array<[number, number]> = [
  [11, 14],
  [11, 14],
  [11, 14],
  [12, 14],
  [11, 14],
];

const DEMO_HAULER_PATH: Array<[number, number]> = [
  [12, 15],
  [13, 16],
  [14, 17],
  [15, 18],
  [16, 19],
  [17, 20],
  [18, 21],
  [19, 22],
  [20, 22],
  [21, 22],
  [22, 22],
  [23, 22],
  [24, 22],
  [25, 22],
  [24, 23],
  [24, 24],
  [23, 23],
  [22, 22],
  [21, 21],
  [20, 21],
  [19, 20],
  [18, 20],
  [17, 19],
  [16, 18],
  [15, 17],
  [14, 16],
  [13, 15],
];

const DEMO_INVADER_APPROACH: Array<[number, number]> = [
  [46, 22],
  [45, 22],
  [44, 22],
  [43, 22],
  [42, 22],
  [41, 22],
  [40, 22],
  [39, 22],
  [38, 22],
  [37, 22],
  [36, 22],
  [35, 22],
  [34, 22],
  [33, 22],
  [32, 22],
  [32, 21],
  [33, 21],
  [33, 22],
  [32, 23],
  [33, 23],
];

function makeBodyParts(spec: Array<[string, number, string?]>): LiveRoomCreepBodyPart[] {
  const parts: LiveRoomCreepBodyPart[] = [];
  for (const [type, count, boost] of spec) {
    for (let i = 0; i < count; i += 1) {
      parts.push(boost ? {type, hits: 100, boost} : {type, hits: 100});
    }
  }
  return parts;
}

function applyDamageToBody(parts: LiveRoomCreepBodyPart[], damage: number): LiveRoomCreepBodyPart[] {
  let remaining = Math.max(0, Math.floor(damage));
  return parts.map(part => {
    if (remaining <= 0) return {...part};
    const taken = Math.min(part.hits, remaining);
    remaining -= taken;
    return {...part, hits: part.hits - taken};
  });
}

function computeValueDiff(prev: any, next: any): any {
  if (prev === next) return undefined;

  if (Array.isArray(prev) && Array.isArray(next) && prev.length === next.length) {
    const arrPatch: Record<string, any> = {};
    let changed = false;
    for (let i = 0; i < next.length; i += 1) {
      const subDiff = computeValueDiff(prev[i], next[i]);
      if (subDiff !== undefined) {
        arrPatch[String(i)] = subDiff;
        changed = true;
      }
    }
    return changed ? arrPatch : undefined;
  }

  if (isPlainObject(prev) && isPlainObject(next)) {
    const objPatch: Record<string, any> = {};
    let changed = false;
    for (const key of Object.keys(prev)) {
      if (!(key in next)) {
        objPatch[key] = null;
        changed = true;
      }
    }
    for (const key of Object.keys(next)) {
      const subDiff = computeValueDiff(prev[key], next[key]);
      if (subDiff !== undefined) {
        objPatch[key] = subDiff;
        changed = true;
      }
    }
    return changed ? objPatch : undefined;
  }

  return deepClone(next);
}

function computeFrameDiff(
  prevObjects: Record<string, LiveRoomObject>,
  nextObjects: Record<string, LiveRoomObject>,
): ScreepsHistoryTickDiff {
  const diff: ScreepsHistoryTickDiff = {};

  for (const id of Object.keys(prevObjects)) {
    if (!(id in nextObjects)) {
      diff[id] = null;
    }
  }

  for (const [id, nextObj] of Object.entries(nextObjects)) {
    const prevObj = prevObjects[id];
    if (!prevObj) {
      diff[id] = deepClone(nextObj);
      continue;
    }
    const objPatch = computeValueDiff(prevObj, nextObj);
    if (objPatch !== undefined) {
      diff[id] = objPatch;
    }
  }

  return diff;
}

function buildDemoHistoryFrameObjects(roomName: string, tick: number): Record<string, LiveRoomObject> {
  const step = tick - DEMO_HISTORY_START_TICK;
  const objects: Record<string, LiveRoomObject> = {};
  const put = (obj: LiveRoomObject) => {
    objects[obj._id] = {room: roomName, ...obj};
  };

  const invaderActive = tick >= DEMO_INVADER_START_TICK && tick < DEMO_INVADER_DEATH_TICK;
  const invaderElapsed = Math.max(0, tick - DEMO_INVADER_START_TICK);
  const invaderPos: [number, number] = invaderActive
    ? invaderElapsed < 15
      ? DEMO_INVADER_APPROACH[invaderElapsed]
      : DEMO_INVADER_APPROACH[14 + ((invaderElapsed - 14) % 6)]
    : [33, 22];
  const invaderDeathPos: [number, number] =
    DEMO_INVADER_APPROACH[14 + ((DEMO_INVADER_DEATH_TICK - 1 - DEMO_INVADER_START_TICK - 14) % 6)];

  // 1. Controller (RCL 7 steadily upgrading)
  const controllerProgress = 3_210_000 + step * 15;
  put({
    _id: 'hist_controller',
    type: 'controller',
    x: 14,
    y: 37,
    user: DEMO_USER_ID,
    level: 7,
    progress: controllerProgress,
    progressTotal: 5_400_000,
    downgradeTime: tick + 148_500,
    safeModeAvailable: 3,
    sign: {
      user: DEMO_USER_ID,
      username: DEMO_USERNAME,
      text: t('demo.roomDemo.historySign', {roomName}),
      time: 9_400,
    },
  });

  // 2. Energy Sources & Containers
  const source1Energy = Math.max(0, 3_000 - ((step * 10) % 3_000));
  const source2Energy = Math.max(0, 2_400 - ((step * 8) % 2_400));
  put({
    _id: 'hist_source_1',
    type: 'source',
    x: 10,
    y: 14,
    energy: source1Energy,
    energyCapacity: 3_000,
    nextRegenerationTime: DEMO_HISTORY_START_TICK + 300 - (step % 300),
  });
  put({
    _id: 'hist_source_2',
    type: 'source',
    x: 38,
    y: 36,
    energy: source2Energy,
    energyCapacity: 3_000,
    nextRegenerationTime: DEMO_HISTORY_START_TICK + 260 - (step % 260),
  });
  put({
    _id: 'hist_mineral_1',
    type: 'mineral',
    x: 39,
    y: 13,
    mineralType: 'X',
    mineralAmount: 42_000,
    density: 3,
  });

  const container1Energy = 1_100 + ((step * 15) % 850);
  put({
    _id: 'hist_container_1',
    type: 'container',
    x: 11,
    y: 14,
    hits: 242_000,
    hitsMax: 250_000,
    store: {energy: container1Energy},
    storeCapacity: 2_000,
    decayTime: tick + 2_600,
  });
  put({
    _id: 'hist_container_2',
    type: 'container',
    x: 37,
    y: 35,
    hits: 246_000,
    hitsMax: 250_000,
    store: {energy: 1_350},
    storeCapacity: 2_000,
    decayTime: tick + 3_100,
  });

  // 3. Spawn with rotating孵化 queue progress
  const spawnCycleLen = 45;
  const spawnCycleIdx = Math.floor(step / spawnCycleLen);
  const spawnOffset = step % spawnCycleLen;
  const spawnNames = ['Hauler_14', 'Upgrader_09', 'Builder_04', 'Harvester_03'];
  const spawningActive = spawnOffset < 36;
  const spawnRemaining = 36 - spawnOffset;
  const spawnEnergy = spawningActive ? 260 + (spawnOffset % 5) * 10 : 300;
  put({
    _id: 'hist_spawn_1',
    type: 'spawn',
    name: 'Spawn1',
    x: 23,
    y: 21,
    user: DEMO_USER_ID,
    hits: 5_000,
    hitsMax: 5_000,
    store: {energy: Math.min(300, spawnEnergy)},
    storeCapacityResource: {energy: 300},
    ...(spawningActive
      ? {
          spawning: {
            name: spawnNames[spawnCycleIdx % spawnNames.length],
            needTime: 36,
            spawnTime: tick + spawnRemaining,
          },
        }
      : {}),
  });

  // 4. Storage, Terminal & Extensions
  put({
    _id: 'hist_storage',
    type: 'storage',
    x: 24,
    y: 25,
    user: DEMO_USER_ID,
    hits: 10_000,
    hitsMax: 10_000,
    store: {
      energy: 420_000 + step * 12,
      X: 18_400,
      G: 6_200,
    },
    storeCapacity: 1_000_000,
  });

  put({
    _id: 'hist_terminal',
    type: 'terminal',
    x: 26,
    y: 25,
    user: DEMO_USER_ID,
    hits: 3_000,
    hitsMax: 3_000,
    store: {
      energy: 96_000,
      X: 4_500,
    },
    storeCapacity: 300_000,
  });

  const extensionCoords: Array<[number, number]> = [
    [21, 18],
    [22, 18],
    [23, 18],
    [25, 18],
    [26, 18],
    [27, 18],
    [20, 20],
    [20, 21],
    [20, 22],
    [28, 20],
    [28, 21],
    [28, 22],
  ];
  extensionCoords.forEach(([x, y], idx) => {
    put({
      _id: `hist_ext_${idx + 1}`,
      type: 'extension',
      x,
      y,
      user: DEMO_USER_ID,
      hits: 1_000,
      hitsMax: 1_000,
      store: {energy: idx === 0 && spawningActive ? 150 : 200},
      storeCapacityResource: {energy: 200},
    });
  });

  // 5. Two Defense Towers (fire beams during invasion 10120..10184)
  const towerShotsFired = invaderActive
    ? invaderElapsed
    : tick >= DEMO_INVADER_DEATH_TICK
      ? DEMO_INVADER_DEATH_TICK - DEMO_INVADER_START_TICK
      : 0;
  const tower1Energy = Math.max(
    300,
    Math.min(1_000, 960 - towerShotsFired * 8 + (tick >= DEMO_INVADER_DEATH_TICK ? (tick - DEMO_INVADER_DEATH_TICK) * 5 : 0)),
  );
  const tower2Energy = Math.max(
    300,
    Math.min(1_000, 940 - towerShotsFired * 8 + (tick >= DEMO_INVADER_DEATH_TICK ? (tick - DEMO_INVADER_DEATH_TICK) * 5 : 0)),
  );
  put({
    _id: 'hist_tower_1',
    type: 'tower',
    x: 26,
    y: 22,
    user: DEMO_USER_ID,
    hits: 3_000,
    hitsMax: 3_000,
    store: {energy: tower1Energy},
    storeCapacityResource: {energy: 1_000},
    ...(invaderActive
      ? {actionLog: {attack: {x: invaderPos[0], y: invaderPos[1]}}}
      : step % 12 === 0
        ? {actionLog: {repair: {x: 31, y: 22}}}
        : {}),
  });
  put({
    _id: 'hist_tower_2',
    type: 'tower',
    x: 26,
    y: 24,
    user: DEMO_USER_ID,
    hits: 3_000,
    hitsMax: 3_000,
    store: {energy: tower2Energy},
    storeCapacityResource: {energy: 1_000},
    ...(invaderActive
      ? {actionLog: {attack: {x: invaderPos[0], y: invaderPos[1]}}}
      : {}),
  });

  // 6. East Rampart Defense Line
  for (let y = 19; y <= 24; y += 1) {
    const damaged = y === 22 && tick >= DEMO_INVADER_START_TICK + 14;
    const repairRecovered = tick >= DEMO_INVADER_DEATH_TICK ? (tick - DEMO_INVADER_DEATH_TICK) * 1_200 : 0;
    const hits = damaged
      ? Math.min(12_000_000, 12_000_000 - 180_000 + repairRecovered)
      : 12_000_000;
    put({
      _id: `hist_rampart_${y}`,
      type: 'rampart',
      x: 31,
      y,
      user: DEMO_USER_ID,
      hits,
      hitsMax: 100_000_000,
      decayTime: tick + 40,
    });
  }

  // 7. Roads
  const roadCoords: Array<[number, number]> = [
    [12, 15], [13, 16], [14, 17], [15, 18], [16, 19], [17, 20], [18, 21],
    [19, 22], [20, 22], [21, 22], [22, 22], [23, 22], [24, 22], [25, 22],
    [24, 23], [24, 24], [22, 23], [21, 24], [20, 26], [19, 28], [18, 30],
    [17, 32], [16, 34], [15, 36],
  ];
  roadCoords.forEach(([rx, ry], idx) => {
    put({
      _id: `hist_road_${idx + 1}`,
      type: 'road',
      x: rx,
      y: ry,
      hits: 5_000,
      hitsMax: 5_000,
      decayTime: tick + 500,
    });
  });

  // 8. Construction site -> completes at tick 10250 into built extension
  const peacefulBuildTicks =
    tick < DEMO_INVADER_START_TICK
      ? step
      : tick < DEMO_INVADER_DEATH_TICK
        ? DEMO_INVADER_START_TICK - DEMO_HISTORY_START_TICK
        : DEMO_INVADER_START_TICK - DEMO_HISTORY_START_TICK + (tick - DEMO_INVADER_DEATH_TICK);
  const siteProgress = 1_200 + peacefulBuildTicks * 10;
  const siteBuilt = siteProgress >= 3_000;
  if (!siteBuilt) {
    put({
      _id: 'hist_site_ext',
      type: 'constructionSite',
      structureType: 'extension',
      x: 28,
      y: 26,
      user: DEMO_USER_ID,
      progress: siteProgress,
      progressTotal: 3_000,
    });
  } else {
    put({
      _id: 'hist_ext_built',
      type: 'extension',
      x: 28,
      y: 26,
      user: DEMO_USER_ID,
      hits: 1_000,
      hitsMax: 1_000,
      store: {energy: 200},
      storeCapacityResource: {energy: 200},
    });
  }

  // 9. Friendly Creeps
  const harvPos = DEMO_HARVESTER_PATH[step % DEMO_HARVESTER_PATH.length];
  const harvEnergy = (step * 10) % 50;
  put({
    _id: 'hist_creep_harv',
    type: 'creep',
    name: 'Harvester_01',
    x: harvPos[0],
    y: harvPos[1],
    user: DEMO_USER_ID,
    hits: 900,
    hitsMax: 900,
    ageTime: tick + 1_120 - step,
    store: {energy: harvEnergy},
    storeCapacity: 50,
    body: makeBodyParts([['work', 5], ['carry', 1], ['move', 3]]),
    actionLog: {harvest: {x: 10, y: 14}},
  });

  const haulIdx = step % DEMO_HAULER_PATH.length;
  const haulPos = DEMO_HAULER_PATH[haulIdx];
  const haulerReturning = haulIdx >= 14;
  put({
    _id: 'hist_creep_haul',
    type: 'creep',
    name: 'Hauler_02',
    x: haulPos[0],
    y: haulPos[1],
    user: DEMO_USER_ID,
    hits: 1_200,
    hitsMax: 1_200,
    ageTime: tick + 1_280 - step,
    store: {energy: haulerReturning ? 150 : 600},
    storeCapacity: 600,
    body: makeBodyParts([['carry', 12], ['move', 6]]),
    ...(haulIdx === 13
      ? {actionLog: {transferEnergy: {x: 26, y: 22}}}
      : haulIdx === 15
        ? {actionLog: {transferEnergy: {x: 24, y: 25}}}
        : {}),
  });

  put({
    _id: 'hist_creep_upg',
    type: 'creep',
    name: 'Upgrader_01',
    x: 15,
    y: 36,
    user: DEMO_USER_ID,
    hits: 1_400,
    hitsMax: 1_400,
    ageTime: tick + 1_050 - step,
    store: {energy: 150 - ((step * 15) % 120)},
    storeCapacity: 200,
    body: makeBodyParts([['work', 8], ['carry', 4], ['move', 4]]),
    actionLog: {upgradeController: {x: 14, y: 37}},
  });

  const builderWorking = !invaderActive && !siteBuilt;
  put({
    _id: 'hist_creep_build',
    type: 'creep',
    name: 'Builder_01',
    x: invaderActive ? 25 : 27,
    y: invaderActive ? 26 : 26,
    user: DEMO_USER_ID,
    hits: 1_000,
    hitsMax: 1_000,
    ageTime: tick + 980 - step,
    store: {energy: 250 - ((step * 10) % 200)},
    storeCapacity: 300,
    body: makeBodyParts([['work', 4], ['carry', 6], ['move', 5]]),
    ...(builderWorking ? {actionLog: {build: {x: 28, y: 26}}} : {}),
    ...(invaderActive ? {say: {message: t('demo.roomDemo.sayRetreat'), isPublic: true}} : {}),
  });

  // 10. Invader Assault (10120..10184) -> Tombstone (10185..10284)
  if (invaderActive) {
    const invaderBaseBody = makeBodyParts([
      ['tough', 3, 'XGHO2'],
      ['attack', 4],
      ['ranged_attack', 3],
      ['heal', 2],
      ['move', 4],
    ]);
    const totalHitsMax = invaderBaseBody.length * 100; // 1600
    const damageTaken = Math.min(totalHitsMax - 20, Math.floor((invaderElapsed / 65) * totalHitsMax));
    const damagedBody = applyDamageToBody(invaderBaseBody, damageTaken);
    const currentHits = damagedBody.reduce((sum, p) => sum + p.hits, 0);

    put({
      _id: 'hist_invader_1',
      type: 'creep',
      name: 'Invader_10120',
      x: invaderPos[0],
      y: invaderPos[1],
      user: '2',
      hits: currentHits,
      hitsMax: totalHitsMax,
      ageTime: DEMO_INVADER_START_TICK + 1_500,
      store: {energy: 220, XGH2O: 45},
      storeCapacity: 300,
      body: damagedBody,
      ...(invaderElapsed >= 14
        ? {actionLog: {rangedAttack: {x: 31, y: 22}, heal: {x: invaderPos[0], y: invaderPos[1]}}}
        : {}),
      ...(invaderElapsed % 8 === 0 ? {say: {message: t('demo.roomDemo.sayInvade'), isPublic: true}} : {}),
    });
  } else if (tick >= DEMO_INVADER_DEATH_TICK && tick < DEMO_TOMBSTONE_DECAY_TICK) {
    put({
      _id: 'hist_tombstone_invader',
      type: 'tombstone',
      x: invaderDeathPos[0],
      y: invaderDeathPos[1],
      deathTime: DEMO_INVADER_DEATH_TICK,
      decayTime: DEMO_TOMBSTONE_DECAY_TICK,
      store: {energy: 220, XGH2O: 45},
      creep: {
        id: 'hist_invader_1',
        name: 'Invader_10120',
        user: '2',
      },
    });
  }

  return objects;
}

export function createDemoHistorySession(
  rawRoomName = 'W14N23',
  rawShard = 'shard0',
): DemoHistorySession {
  const roomName = String(rawRoomName || 'W14N23').trim().toUpperCase();
  const shard = String(rawShard || 'shard0').trim() || 'shard0';
  const chunks: Record<number, ScreepsHistoryChunk> = {};

  for (let chunkIdx = 0; chunkIdx < 3; chunkIdx += 1) {
    const base = DEMO_HISTORY_START_TICK + chunkIdx * HISTORY_CHUNK_SIZE;
    const ticks: Record<string, ScreepsHistoryTickDiff | null> = {};
    let prevObjects: Record<string, LiveRoomObject> | null = null;

    for (let offset = 0; offset < HISTORY_CHUNK_SIZE; offset += 1) {
      const tick = base + offset;
      const frameObjects = buildDemoHistoryFrameObjects(roomName, tick);
      if (offset === 0 || !prevObjects) {
        ticks[String(tick)] = deepClone(frameObjects);
      } else {
        ticks[String(tick)] = computeFrameDiff(prevObjects, frameObjects);
      }
      prevObjects = frameObjects;
    }

    chunks[base] = {
      timestamp: DEMO_HISTORY_BASE_TIMESTAMP_MS + chunkIdx * HISTORY_CHUNK_SIZE * ESTIMATED_HISTORY_TICK_MS,
      room: roomName,
      base,
      ticks,
    };
  }

  return {
    roomName,
    shard,
    terrainEncoded: generateMockTerrainEncoded(roomName),
    firstTick: DEMO_HISTORY_START_TICK,
    latestTick: DEMO_HISTORY_START_TICK + DEMO_HISTORY_TOTAL_TICKS - 1,
    chunkSize: HISTORY_CHUNK_SIZE,
    chunks,
    users: {
      [DEMO_USER_ID]: {
        _id: DEMO_USER_ID,
        username: DEMO_USERNAME,
        badge: {
          type: 14,
          color1: '#0A84FF',
          color2: '#30D158',
          color3: '#FFFFFF',
          param: 28,
          flip: false,
        },
      },
      '2': {_id: '2', username: 'Invader'},
      '3': {_id: '3', username: 'Source Keeper'},
    },
  };
}
