import type {LiveRoomObject} from './live-room-state.ts';
import {computeRoomCombatNumbers} from './room-combat-numbers.ts';
import {
  estimateHistoryFrameTimestamp,
  getHistoryChunkBase,
  HISTORY_CHUNK_SIZE,
  type HistoryChunkFrameCache,
} from './room-history.ts';

export const HISTORY_WINDOW_CHUNK_MULTIPLIERS = [5, 20, 100, 300] as const;

export type HistoryWindowChunkMultiplier =
  (typeof HISTORY_WINDOW_CHUNK_MULTIPLIERS)[number];

export const DEFAULT_HISTORY_WINDOW_CHUNKS: HistoryWindowChunkMultiplier = 5;
export const DEFAULT_WAVEFORM_BUCKET_COUNT = 64;

export interface ResolveHistoryTimelineWindowParams {
  currentTick: number | null;
  latestTick: number | null;
  minTick?: number | null;
  chunkSize: number;
  windowChunks: number;
  currentWindowStart?: number | null;
  isDemo?: boolean;
}

export interface HistoryTimelineWindow {
  start: number;
  end: number;
  span: number;
  chunkSize: number;
  isFullDemoRange: boolean;
}

export interface MergeBufferedRangesParams {
  bufferedChunkBases: readonly number[];
  chunkSize: number;
  windowStart: number;
  windowEnd: number;
}

export interface HistoryBufferedRange {
  startRatio: number;
  endRatio: number;
}

export interface HistoryTickActivity {
  damage: number;
  structureDamage: number;
  heal: number;
  deaths: number;
  score: number;
  spawns: number;
  builds: number;
  rclChanges: number;
  tombstones: number;
  eventCount: number;
}

export interface HistoryChunkActivitySummary {
  base: number;
  byTick: Record<number, HistoryTickActivity>;
  maxScore: number;
  totalDamage: number;
  totalStructureDamage: number;
  totalHeal: number;
  totalDeaths: number;
  totalSpawns: number;
  totalBuilds: number;
  totalRclChanges: number;
  totalTombstones: number;
  totalEvents: number;
  activeTickCount: number;
}

export type HistoryWaveformKind = 'none' | 'combat' | 'heal' | 'structure' | 'event';

export interface HistoryWaveformBucket {
  index: number;
  startTick: number;
  endTick: number;
  buffered: boolean;
  intensity: number;
  kind: HistoryWaveformKind;
  damage: number;
  structureDamage: number;
  heal: number;
  deaths: number;
  spawns: number;
  builds: number;
  rclChanges: number;
  tombstones: number;
  eventCount: number;
}

export interface BuildTimelineWaveformBucketsParams {
  windowStart: number;
  windowEnd: number;
  bucketCount?: number;
  chunkSize: number;
  bufferedChunkBases: readonly number[];
  summariesByBase: Readonly<Record<number, HistoryChunkActivitySummary | undefined>>;
}

export interface ResolveScrubPreviewSummaryParams {
  tick: number;
  windowStart: number;
  windowEnd: number;
  chunkSize: number;
  bufferedChunkBases: readonly number[];
  summariesByBase: Readonly<Record<number, HistoryChunkActivitySummary | undefined>>;
  chunkTimestampsByBase: Readonly<Record<number, number | undefined>>;
  latestTick?: number | null;
}

export interface HistoryScrubPreviewSummary {
  tick: number;
  isBuffered: boolean;
  estimatedTimestampMs: number | null;
  damage: number;
  structureDamage: number;
  heal: number;
  deaths: number;
  hasCombat: boolean;
  spawns: number;
  builds: number;
  rclChanges: number;
  tombstones: number;
  eventCount: number;
  hasEvent: boolean;
}

const NON_STRUCTURE_OBJECT_TYPES = new Set<string>([
  'constructionSite',
  'creep',
  'powerCreep',
  'tombstone',
  'ruin',
  'resource',
  'nuke',
]);

function isFiniteCoord(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRoomExitTile(x: number, y: number): boolean {
  return x === 0 || x === 49 || y === 0 || y === 49;
}

function detectMilestoneEvents(
  prevObjects: Record<string, LiveRoomObject>,
  currObjects: Record<string, LiveRoomObject>,
  deaths: number,
): {
  spawns: number;
  builds: number;
  rclChanges: number;
  tombstones: number;
  eventCount: number;
} {
  let spawns = 0;
  let builds = 0;
  let rclChanges = 0;
  let tombstones = 0;

  const currSpawnPositions: Array<{x: number; y: number}> = [];
  const prevSpawningNames = new Set<string>();
  const newStructureTiles = new Set<string>();

  for (const [id, obj] of Object.entries(prevObjects)) {
    if (!obj) continue;
    if (obj.type === 'spawn' && obj.spawning && typeof obj.spawning === 'object') {
      const name = typeof obj.spawning.name === 'string' ? obj.spawning.name.trim() : '';
      if (name) prevSpawningNames.add(name);
    } else if (obj.type === 'controller') {
      const currObj = currObjects[id];
      if (
        currObj &&
        currObj.type === 'controller' &&
        typeof obj.level === 'number' &&
        Number.isFinite(obj.level) &&
        typeof currObj.level === 'number' &&
        Number.isFinite(currObj.level) &&
        currObj.level !== obj.level
      ) {
        rclChanges += 1;
      }
    }
  }

  for (const [id, obj] of Object.entries(currObjects)) {
    if (!obj) continue;
    if (obj.type === 'spawn' && isFiniteCoord(obj.x) && isFiniteCoord(obj.y)) {
      currSpawnPositions.push({x: obj.x, y: obj.y});
    }
    if (id in prevObjects) continue;
    if (
      typeof obj.type === 'string' &&
      !NON_STRUCTURE_OBJECT_TYPES.has(obj.type) &&
      isFiniteCoord(obj.x) &&
      isFiniteCoord(obj.y)
    ) {
      newStructureTiles.add(`${obj.x},${obj.y}`);
    }
  }

  for (const [id, obj] of Object.entries(currObjects)) {
    if (!obj || id in prevObjects) continue;

    if (obj.type === 'creep' || obj.type === 'powerCreep') {
      if (!isFiniteCoord(obj.x) || !isFiniteCoord(obj.y)) continue;
      if (isRoomExitTile(obj.x, obj.y)) continue;

      const nearSpawn = currSpawnPositions.some(
        pos => Math.max(Math.abs(obj.x - pos.x), Math.abs(obj.y - pos.y)) <= 1,
      );
      const unitName = typeof obj.name === 'string' ? obj.name.trim() : '';
      const matchedSpawning = unitName.length > 0 && prevSpawningNames.has(unitName);

      if (nearSpawn || matchedSpawning) {
        spawns += 1;
      }
    } else if (obj.type === 'tombstone' && deaths === 0) {
      tombstones += 1;
    }
  }

  if (newStructureTiles.size > 0) {
    for (const [id, obj] of Object.entries(prevObjects)) {
      if (!obj || obj.type !== 'constructionSite' || id in currObjects) continue;
      if (!isFiniteCoord(obj.x) || !isFiniteCoord(obj.y)) continue;
      if (newStructureTiles.has(`${obj.x},${obj.y}`)) {
        builds += 1;
      }
    }
  }

  return {
    spawns,
    builds,
    rclChanges,
    tombstones,
    eventCount: spawns + builds + rclChanges + tombstones,
  };
}

function normalizePositiveChunkSize(chunkSize?: number): number {
  const parsed = Number(chunkSize);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return HISTORY_CHUNK_SIZE;
  }
  return Math.floor(parsed);
}

function normalizeNonNegativeTick(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.floor(parsed);
}

/**
 * Computes a stable, continuous timeline window `[start, end]` that hides chunk boundaries.
 *
 * - Demo mode locks to the full `[minTick, latestTick]` span.
 * - Live mode anchors to `currentWindowStart` whenever `currentTick` remains inside
 *   the window, avoiding base-axis jitter during playback or scrubbing.
 */
export function resolveHistoryTimelineWindow(
  params: ResolveHistoryTimelineWindowParams,
): HistoryTimelineWindow {
  const safeChunkSize = normalizePositiveChunkSize(params.chunkSize);
  const safeMinTick = normalizeNonNegativeTick(params.minTick) ?? 0;
  const rawLatest = normalizeNonNegativeTick(params.latestTick);
  const safeLatest = rawLatest !== null ? Math.max(safeMinTick, rawLatest) : null;
  const rawCurrent = normalizeNonNegativeTick(params.currentTick);
  const safeCurrent =
    rawCurrent !== null ? Math.max(safeMinTick, rawCurrent) : (safeLatest ?? safeMinTick);

  if (params.isDemo) {
    const end = safeLatest !== null ? safeLatest : Math.max(safeMinTick, safeCurrent);
    return {
      start: safeMinTick,
      end,
      span: Math.max(1, end - safeMinTick + 1),
      chunkSize: safeChunkSize,
      isFullDemoRange: true,
    };
  }

  const rawMultiplier = Number(params.windowChunks);
  const safeWindowChunks =
    Number.isFinite(rawMultiplier) && rawMultiplier >= 1
      ? Math.floor(rawMultiplier)
      : DEFAULT_HISTORY_WINDOW_CHUNKS;
  const targetSpan = Math.max(safeChunkSize, safeWindowChunks * safeChunkSize);

  const maxEnd =
    safeLatest !== null
      ? safeLatest
      : Math.max(
          safeMinTick,
          getHistoryChunkBase(safeCurrent, safeChunkSize) + safeChunkSize - 1,
        );

  const availableSpan = Math.max(1, maxEnd - safeMinTick + 1);
  if (availableSpan <= targetSpan) {
    return {
      start: safeMinTick,
      end: maxEnd,
      span: availableSpan,
      chunkSize: safeChunkSize,
      isFullDemoRange: false,
    };
  }

  const anchoredStart = normalizeNonNegativeTick(params.currentWindowStart);
  if (anchoredStart !== null) {
    let candidateStart = Math.max(safeMinTick, anchoredStart);
    let candidateEnd = Math.min(maxEnd, candidateStart + targetSpan - 1);
    if (candidateEnd === maxEnd) {
      candidateStart = Math.max(safeMinTick, maxEnd - targetSpan + 1);
    }
    if (safeCurrent >= candidateStart && safeCurrent <= candidateEnd) {
      return {
        start: candidateStart,
        end: candidateEnd,
        span: Math.max(1, candidateEnd - candidateStart + 1),
        chunkSize: safeChunkSize,
        isFullDemoRange: false,
      };
    }
  }

  const rightAlignedStart = Math.max(safeMinTick, maxEnd - targetSpan + 1);
  if (safeCurrent >= rightAlignedStart) {
    return {
      start: rightAlignedStart,
      end: maxEnd,
      span: Math.max(1, maxEnd - rightAlignedStart + 1),
      chunkSize: safeChunkSize,
      isFullDemoRange: false,
    };
  }

  const rawStart =
    Math.floor((safeCurrent - Math.floor(targetSpan / 2)) / safeChunkSize) * safeChunkSize;
  let start = Math.max(safeMinTick, Math.min(rightAlignedStart, rawStart));
  let end = Math.min(maxEnd, start + targetSpan - 1);

  if (safeCurrent < start) {
    start = Math.max(safeMinTick, getHistoryChunkBase(safeCurrent, safeChunkSize));
    end = Math.min(maxEnd, start + targetSpan - 1);
  } else if (safeCurrent > end) {
    const alignedEnd =
      (Math.floor(safeCurrent / safeChunkSize) + 1) * safeChunkSize - 1;
    end = Math.min(maxEnd, alignedEnd);
    start = Math.max(safeMinTick, end - targetSpan + 1);
  }

  return {
    start,
    end,
    span: Math.max(1, end - start + 1),
    chunkSize: safeChunkSize,
    isFullDemoRange: false,
  };
}

/**
 * Formats a timeline window span concisely (e.g. `500` -> `"500t"`, `2000` -> `"2k"`, `1500` -> `"1.5k"`).
 */
export function formatHistoryWindowSpan(spanTicks: number): string {
  const parsed = Number(spanTicks);
  if (!Number.isFinite(parsed) || parsed <= 0) return '0t';
  const rounded = Math.round(parsed);
  if (rounded < 1000) return `${rounded}t`;
  const thousands = Math.round((rounded / 1000) * 10) / 10;
  return `${thousands}k`;
}

/**
 * Lists all chunk base ticks overlapping `[windowStart, windowEnd]` in ascending order.
 */
export function listWindowChunkBases(
  windowStart: number,
  windowEnd: number,
  chunkSize: number,
): number[] {
  const safeChunkSize = normalizePositiveChunkSize(chunkSize);
  const start = Math.max(0, Math.floor(Number(windowStart) || 0));
  const end = Math.floor(Number(windowEnd) || 0);
  if (end < start) return [];

  const firstBase = getHistoryChunkBase(start, safeChunkSize);
  const lastBase = getHistoryChunkBase(end, safeChunkSize);
  const bases: number[] = [];
  for (let base = firstBase; base <= lastBase; base += safeChunkSize) {
    bases.push(base);
  }
  return bases;
}

/**
 * Merges cached chunk bases overlapping `[windowStart, windowEnd]` into sorted,
 * non-overlapping normalized `[0..1]` segments for the scrubber track.
 */
export function mergeBufferedRanges(
  params: MergeBufferedRangesParams,
): HistoryBufferedRange[] {
  const safeChunkSize = normalizePositiveChunkSize(params.chunkSize);
  const winStart = Math.floor(Number(params.windowStart) || 0);
  const winEnd = Math.floor(Number(params.windowEnd) || 0);
  if (winEnd < winStart || !Array.isArray(params.bufferedChunkBases)) {
    return [];
  }

  const totalTicks = Math.max(1, winEnd - winStart + 1);
  const clipped: Array<{start: number; end: number}> = [];

  for (const rawBase of params.bufferedChunkBases) {
    if (!Number.isFinite(rawBase)) continue;
    const base = Math.floor(rawBase);
    const cStart = Math.max(winStart, base);
    const cEnd = Math.min(winEnd, base + safeChunkSize - 1);
    if (cEnd < cStart) continue;
    clipped.push({start: cStart, end: cEnd});
  }

  if (clipped.length === 0) return [];
  clipped.sort((a, b) => (a.start !== b.start ? a.start - b.start : a.end - b.end));

  const merged: Array<{start: number; end: number}> = [clipped[0]];
  for (let i = 1; i < clipped.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = clipped[i];
    if (curr.start <= prev.end + 1) {
      if (curr.end > prev.end) {
        prev.end = curr.end;
      }
    } else {
      merged.push({start: curr.start, end: curr.end});
    }
  }

  return merged.map(seg => ({
    startRatio: Math.max(0, Math.min(1, (seg.start - winStart) / totalTicks)),
    endRatio: Math.max(0, Math.min(1, (seg.end - winStart + 1) / totalTicks)),
  }));
}

/**
 * Scans a decoded history chunk sequentially and stores sparse per-tick combat/heal/kill
 * activity summaries for waveform aggregation and scrub previews.
 */
export function computeChunkActivitySummary(
  chunk: HistoryChunkFrameCache,
  prevTailFrame?: Record<string, LiveRoomObject> | null,
  prevTailTick?: number | null,
): HistoryChunkActivitySummary {
  const byTick: Record<number, HistoryTickActivity> = {};
  let maxScore = 0;
  let totalDamage = 0;
  let totalStructureDamage = 0;
  let totalHeal = 0;
  let totalDeaths = 0;
  let totalSpawns = 0;
  let totalBuilds = 0;
  let totalRclChanges = 0;
  let totalTombstones = 0;
  let totalEvents = 0;
  let activeTickCount = 0;

  let prevObjects: Record<string, LiveRoomObject> | null = prevTailFrame ?? null;
  let prevTick: number | null =
    typeof prevTailTick === 'number' && Number.isFinite(prevTailTick)
      ? Math.floor(prevTailTick)
      : null;

  const ticks = Array.isArray(chunk.recordedTicks) ? chunk.recordedTicks : [];
  for (let i = 0; i < ticks.length; i += 1) {
    const tick = ticks[i];
    if (!Number.isFinite(tick)) continue;
    const currObjects = chunk.frames[tick];
    if (!currObjects) continue;

    if (prevObjects && prevTick !== null && tick - prevTick === 1) {
      const numbers = computeRoomCombatNumbers({
        prevObjects,
        currObjects,
        prevTick,
        currTick: tick,
      });

      let damage = 0;
      let structureDamage = 0;
      let heal = 0;
      let deaths = 0;

      for (let j = 0; j < numbers.length; j += 1) {
        const item = numbers[j];
        const absAmount = Math.abs(item.amount);
        if (item.kind === 'damage') {
          damage += absAmount;
          if (item.isKill) deaths += 1;
        } else if (item.kind === 'structureDamage') {
          structureDamage += absAmount;
        } else if (item.kind === 'heal') {
          heal += absAmount;
        }
      }

      const score = damage + structureDamage * 0.25 + heal * 0.5 + deaths * 600;
      const events = detectMilestoneEvents(prevObjects, currObjects, deaths);

      if (score > 0 || events.eventCount > 0) {
        byTick[tick] = {
          damage,
          structureDamage,
          heal,
          deaths,
          score,
          spawns: events.spawns,
          builds: events.builds,
          rclChanges: events.rclChanges,
          tombstones: events.tombstones,
          eventCount: events.eventCount,
        };
        activeTickCount += 1;
        totalDamage += damage;
        totalStructureDamage += structureDamage;
        totalHeal += heal;
        totalDeaths += deaths;
        totalSpawns += events.spawns;
        totalBuilds += events.builds;
        totalRclChanges += events.rclChanges;
        totalTombstones += events.tombstones;
        totalEvents += events.eventCount;
        if (score > maxScore) {
          maxScore = score;
        }
      }
    }

    prevObjects = currObjects;
    prevTick = tick;
  }

  return {
    base: chunk.base,
    byTick,
    maxScore,
    totalDamage,
    totalStructureDamage,
    totalHeal,
    totalDeaths,
    totalSpawns,
    totalBuilds,
    totalRclChanges,
    totalTombstones,
    totalEvents,
    activeTickCount,
  };
}

function classifyWaveformKind(
  damage: number,
  structureDamage: number,
  heal: number,
  deaths: number,
  eventCount: number,
): HistoryWaveformKind {
  if (damage > 0 || deaths > 0) return 'combat';
  if (heal > 0) return 'heal';
  if (structureDamage > 0) return 'structure';
  if (eventCount > 0) return 'event';
  return 'none';
}

function computeEventIntensity(
  spawns: number,
  builds: number,
  rclChanges: number,
  tombstones: number,
  eventCount: number,
): number {
  if (eventCount <= 0) return 0;
  const weight = spawns + tombstones + builds * 2 + rclChanges * 4;
  if (weight <= 0) return 0.22;
  const normalized = Math.min(1, Math.log1p(weight - 1) / Math.log1p(3));
  return Math.max(0.18, Math.min(0.42, 0.22 + normalized * 0.2));
}

/**
 * Aggregates sparse chunk activity summaries into a fixed number of normalized waveform bars.
 *
 * Combat kinds (`combat` / `heal` / `structure`) use logarithmic compression (`Math.log1p`)
 * over combat scores only, mapped to `[0.22, 1.0]`. Non-combat milestone `event` bars are
 * normalized independently into `[0.18, 0.42]` so they never distort or overshadow combat peaks.
 */
export function buildTimelineWaveformBuckets(
  params: BuildTimelineWaveformBucketsParams,
): HistoryWaveformBucket[] {
  const safeChunkSize = normalizePositiveChunkSize(params.chunkSize);
  const winStart = Math.floor(Number(params.windowStart) || 0);
  const winEnd = Math.floor(Number(params.windowEnd) || 0);
  const safeBucketCount = Math.max(
    1,
    Math.floor(Number(params.bucketCount) || DEFAULT_WAVEFORM_BUCKET_COUNT),
  );
  const totalTicks = Math.max(1, winEnd - winStart + 1);
  const bufferedSet = new Set<number>(
    Array.isArray(params.bufferedChunkBases) ? params.bufferedChunkBases : [],
  );

  const rawBuckets: Array<{
    index: number;
    startTick: number;
    endTick: number;
    buffered: boolean;
    peakScore: number;
    damage: number;
    structureDamage: number;
    heal: number;
    deaths: number;
    spawns: number;
    builds: number;
    rclChanges: number;
    tombstones: number;
    eventCount: number;
  }> = [];

  let windowPeakScore = 0;

  for (let i = 0; i < safeBucketCount; i += 1) {
    const startTick = winStart + Math.floor((i * totalTicks) / safeBucketCount);
    const computedEnd =
      i === safeBucketCount - 1
        ? winEnd
        : winStart + Math.floor(((i + 1) * totalTicks) / safeBucketCount) - 1;
    const endTick = Math.max(startTick, Math.min(winEnd, computedEnd));

    const bases = listWindowChunkBases(startTick, endTick, safeChunkSize);
    let buffered = false;
    let peakScore = 0;
    let damage = 0;
    let structureDamage = 0;
    let heal = 0;
    let deaths = 0;
    let spawns = 0;
    let builds = 0;
    let rclChanges = 0;
    let tombstones = 0;
    let eventCount = 0;

    for (let b = 0; b < bases.length; b += 1) {
      const base = bases[b];
      if (bufferedSet.has(base)) {
        buffered = true;
      }
      const summary = params.summariesByBase[base];
      if (!summary || summary.activeTickCount === 0) continue;

      for (const [tickKey, act] of Object.entries(summary.byTick)) {
        const tickNum = Number(tickKey);
        if (!Number.isFinite(tickNum) || tickNum < startTick || tickNum > endTick) {
          continue;
        }
        damage += act.damage;
        structureDamage += act.structureDamage;
        heal += act.heal;
        deaths += act.deaths;
        spawns += act.spawns ?? 0;
        builds += act.builds ?? 0;
        rclChanges += act.rclChanges ?? 0;
        tombstones += act.tombstones ?? 0;
        eventCount += act.eventCount ?? 0;
        if (act.score > peakScore) {
          peakScore = act.score;
        }
      }
    }

    if (peakScore > windowPeakScore) {
      windowPeakScore = peakScore;
    }

    rawBuckets.push({
      index: i,
      startTick,
      endTick,
      buffered,
      peakScore,
      damage,
      structureDamage,
      heal,
      deaths,
      spawns,
      builds,
      rclChanges,
      tombstones,
      eventCount,
    });
  }

  const denom = Math.log1p(Math.max(windowPeakScore, 300));
  return rawBuckets.map(bucket => {
    const kind = classifyWaveformKind(
      bucket.damage,
      bucket.structureDamage,
      bucket.heal,
      bucket.deaths,
      bucket.eventCount,
    );
    const intensity =
      kind === 'combat' || kind === 'heal' || kind === 'structure'
        ? Math.max(0.22, Math.min(1, Math.log1p(bucket.peakScore) / denom))
        : kind === 'event'
          ? computeEventIntensity(
              bucket.spawns,
              bucket.builds,
              bucket.rclChanges,
              bucket.tombstones,
              bucket.eventCount,
            )
          : 0;
    return {
      index: bucket.index,
      startTick: bucket.startTick,
      endTick: bucket.endTick,
      buffered: bucket.buffered,
      intensity,
      kind,
      damage: bucket.damage,
      structureDamage: bucket.structureDamage,
      heal: bucket.heal,
      deaths: bucket.deaths,
      spawns: bucket.spawns,
      builds: bucket.builds,
      rclChanges: bucket.rclChanges,
      tombstones: bucket.tombstones,
      eventCount: bucket.eventCount,
    };
  });
}

function resolveNeighborhoodRadius(windowSpan: number): number {
  if (windowSpan <= 600) return 1;
  if (windowSpan <= 2500) return 3;
  if (windowSpan <= 12000) return 10;
  return 25;
}

function estimateTimestampFromKnownChunks(
  tick: number,
  targetBase: number,
  chunkTimestampsByBase: Readonly<Record<number, number | undefined>>,
): number | null {
  const direct = chunkTimestampsByBase[targetBase];
  if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) {
    return estimateHistoryFrameTimestamp(direct, targetBase, tick);
  }

  let nearestBase: number | null = null;
  let nearestTs: number | null = null;
  let bestDist = Infinity;

  for (const [rawBase, rawTs] of Object.entries(chunkTimestampsByBase)) {
    const baseNum = Number(rawBase);
    if (!Number.isFinite(baseNum)) continue;
    if (typeof rawTs !== 'number' || !Number.isFinite(rawTs) || rawTs <= 0) continue;
    const dist = Math.abs(baseNum - targetBase);
    if (dist < bestDist || (dist === bestDist && nearestBase !== null && baseNum < nearestBase)) {
      bestDist = dist;
      nearestBase = baseNum;
      nearestTs = rawTs;
    }
  }

  if (nearestBase === null || nearestTs === null) return null;
  return estimateHistoryFrameTimestamp(nearestTs, nearestBase, tick);
}

/**
 * Builds the scrub preview bubble summary for `tick`, aggregating combat activity across
 * a window-scaled neighborhood so large-window drags don't skip past brief engagements.
 */
export function resolveScrubPreviewSummary(
  params: ResolveScrubPreviewSummaryParams,
): HistoryScrubPreviewSummary {
  const safeChunkSize = normalizePositiveChunkSize(params.chunkSize);
  const safeTick = Math.max(0, Math.floor(Number(params.tick) || 0));
  const winStart = Math.floor(Number(params.windowStart) || 0);
  const winEnd = Math.floor(Number(params.windowEnd) || 0);
  const windowSpan = Math.max(1, winEnd - winStart + 1);
  const targetBase = getHistoryChunkBase(safeTick, safeChunkSize);

  const bufferedSet = new Set<number>(
    Array.isArray(params.bufferedChunkBases) ? params.bufferedChunkBases : [],
  );
  const isBuffered = bufferedSet.has(targetBase);

  let damage = 0;
  let structureDamage = 0;
  let heal = 0;
  let deaths = 0;
  let spawns = 0;
  let builds = 0;
  let rclChanges = 0;
  let tombstones = 0;
  let eventCount = 0;

  if (isBuffered) {
    const radius = resolveNeighborhoodRadius(windowSpan);
    const rangeStart = Math.max(0, safeTick - radius);
    const rangeEnd = safeTick + radius;
    const bases = listWindowChunkBases(rangeStart, rangeEnd, safeChunkSize);

    for (let i = 0; i < bases.length; i += 1) {
      const summary = params.summariesByBase[bases[i]];
      if (!summary || summary.activeTickCount === 0) continue;

      for (const [tickKey, act] of Object.entries(summary.byTick)) {
        const tickNum = Number(tickKey);
        if (!Number.isFinite(tickNum) || tickNum < rangeStart || tickNum > rangeEnd) {
          continue;
        }
        damage += act.damage;
        structureDamage += act.structureDamage;
        heal += act.heal;
        deaths += act.deaths;
        spawns += act.spawns ?? 0;
        builds += act.builds ?? 0;
        rclChanges += act.rclChanges ?? 0;
        tombstones += act.tombstones ?? 0;
        eventCount += act.eventCount ?? 0;
      }
    }
  }

  const estimatedTimestampMs = estimateTimestampFromKnownChunks(
    safeTick,
    targetBase,
    params.chunkTimestampsByBase,
  );

  return {
    tick: safeTick,
    isBuffered,
    estimatedTimestampMs,
    damage,
    structureDamage,
    heal,
    deaths,
    hasCombat: damage > 0 || structureDamage > 0 || heal > 0 || deaths > 0,
    spawns,
    builds,
    rclChanges,
    tombstones,
    eventCount,
    hasEvent: eventCount > 0,
  };
}
