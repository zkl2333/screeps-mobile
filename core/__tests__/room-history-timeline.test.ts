import assert from 'node:assert/strict';
import test from 'node:test';

import type {LiveRoomObject} from '../live-room-state.ts';
import {
  ESTIMATED_HISTORY_TICK_MS,
  type HistoryChunkFrameCache,
} from '../room-history.ts';
import {
  buildTimelineWaveformBuckets,
  computeChunkActivitySummary,
  formatHistoryWindowSpan,
  listWindowChunkBases,
  mergeBufferedRanges,
  resolveHistoryTimelineWindow,
  resolveScrubPreviewSummary,
} from '../room-history-timeline.ts';

function makeCreep(
  overrides: Partial<LiveRoomObject> & {_id: string; x: number; y: number},
): LiveRoomObject {
  return {
    type: 'creep',
    user: 'u1',
    hits: 1000,
    hitsMax: 1000,
    body: [{type: 'move', hits: 100}],
    ...overrides,
  };
}

function makeStructure(
  overrides: Partial<LiveRoomObject> & {_id: string; type: string; x: number; y: number},
): LiveRoomObject {
  return {
    hits: 10_000,
    hitsMax: 10_000,
    ...overrides,
  };
}

function makeChunkCache(
  base: number,
  frames: Record<number, Record<string, LiveRoomObject>>,
  timestamp: number | null = null,
): HistoryChunkFrameCache {
  const recordedTicks = Object.keys(frames)
    .map(Number)
    .sort((a, b) => a - b);
  return {
    room: 'W1N1',
    base,
    timestamp,
    firstTick: recordedTicks[0] ?? null,
    lastTick: recordedTicks[recordedTicks.length - 1] ?? null,
    recordedTicks,
    frames,
    userIds: [],
  };
}

test('resolveHistoryTimelineWindow locks Demo range and scales dynamically with chunkSize', () => {
  const demoWin = resolveHistoryTimelineWindow({
    currentTick: 10_145,
    latestTick: 10_299,
    minTick: 10_000,
    chunkSize: 100,
    windowChunks: 5,
    currentWindowStart: 10_100,
    isDemo: true,
  });
  assert.deepEqual(demoWin, {
    start: 10_000,
    end: 10_299,
    span: 300,
    chunkSize: 100,
    isFullDemoRange: true,
  });

  // Official server: 5 * 100 = 500 ticks, right-aligned near latestTick
  const liveRight = resolveHistoryTimelineWindow({
    currentTick: 50_450,
    latestTick: 50_499,
    minTick: 0,
    chunkSize: 100,
    windowChunks: 5,
    currentWindowStart: null,
    isDemo: false,
  });
  assert.equal(liveRight.start, 50_000);
  assert.equal(liveRight.end, 50_499);
  assert.equal(liveRight.span, 500);

  // Private server with chunkSize=20: 5 * 20 = 100 ticks
  const privateWin = resolveHistoryTimelineWindow({
    currentTick: 1_960,
    latestTick: 1_999,
    minTick: 0,
    chunkSize: 20,
    windowChunks: 5,
    currentWindowStart: null,
    isDemo: false,
  });
  assert.equal(privateWin.start, 1_900);
  assert.equal(privateWin.end, 1_999);
  assert.equal(privateWin.span, 100);
});

test('resolveHistoryTimelineWindow anchors steadily inside window and repositions when out of range', () => {
  // Still inside [50000, 50499] across chunk boundary 50099 -> 50100: must not shift window
  const anchored = resolveHistoryTimelineWindow({
    currentTick: 50_100,
    latestTick: 55_000,
    minTick: 0,
    chunkSize: 100,
    windowChunks: 5,
    currentWindowStart: 50_000,
    isDemo: false,
  });
  assert.equal(anchored.start, 50_000);
  assert.equal(anchored.end, 50_499);

  // Walks past right edge (50500 > 50499): repositions around 50500, aligned to chunkSize
  const shifted = resolveHistoryTimelineWindow({
    currentTick: 50_500,
    latestTick: 55_000,
    minTick: 0,
    chunkSize: 100,
    windowChunks: 5,
    currentWindowStart: 50_000,
    isDemo: false,
  });
  assert.ok(shifted.start <= 50_500 && shifted.end >= 50_500);
  assert.equal(shifted.start % 100, 0);
  assert.equal(shifted.span, 500);

  // Clamps to minTick when available history is shorter than window
  const shortWin = resolveHistoryTimelineWindow({
    currentTick: 120,
    latestTick: 299,
    minTick: 0,
    chunkSize: 100,
    windowChunks: 5,
    currentWindowStart: null,
    isDemo: false,
  });
  assert.equal(shortWin.start, 0);
  assert.equal(shortWin.end, 299);
  assert.equal(shortWin.span, 300);

  // Still anchored when latestTick advances slightly and currentTick remains inside [50000, 50499]
  const stayAnchored = resolveHistoryTimelineWindow({
    currentTick: 50_490,
    latestTick: 50_599,
    minTick: 0,
    chunkSize: 100,
    windowChunks: 5,
    currentWindowStart: 50_000,
    isDemo: false,
  });
  assert.equal(stayAnchored.start, 50_000);
  assert.equal(stayAnchored.end, 50_499);

  // Right-aligns when anchored past maxEnd - span + 1
  const tailClamped = resolveHistoryTimelineWindow({
    currentTick: 50_490,
    latestTick: 50_599,
    minTick: 0,
    chunkSize: 100,
    windowChunks: 5,
    currentWindowStart: 50_200,
    isDemo: false,
  });
  assert.equal(tailClamped.start, 50_100);
  assert.equal(tailClamped.end, 50_599);
});

test('formatHistoryWindowSpan formats sub-1k, integer k, and fractional k spans', () => {
  assert.equal(formatHistoryWindowSpan(500), '500t');
  assert.equal(formatHistoryWindowSpan(300), '300t');
  assert.equal(formatHistoryWindowSpan(1500), '1.5k');
  assert.equal(formatHistoryWindowSpan(2000), '2k');
  assert.equal(formatHistoryWindowSpan(10000), '10k');
  assert.equal(formatHistoryWindowSpan(30000), '30k');
  assert.equal(formatHistoryWindowSpan(0), '0t');
});

test('listWindowChunkBases and mergeBufferedRanges handle boundaries and clipping', () => {
  assert.deepEqual(listWindowChunkBases(10_050, 10_299, 100), [10_000, 10_100, 10_200]);
  assert.deepEqual(listWindowChunkBases(40, 95, 20), [40, 60, 80]);
  assert.deepEqual(listWindowChunkBases(200, 100, 100), []);

  const ranges = mergeBufferedRanges({
    bufferedChunkBases: [10_000, 10_100, 10_300, 10_500, 9_900],
    chunkSize: 100,
    windowStart: 10_000,
    windowEnd: 10_499,
  });
  assert.equal(ranges.length, 2);
  assert.ok(Math.abs(ranges[0].startRatio - 0) < 1e-6);
  assert.ok(Math.abs(ranges[0].endRatio - 0.4) < 1e-6);
  assert.ok(Math.abs(ranges[1].startRatio - 0.6) < 1e-6);
  assert.ok(Math.abs(ranges[1].endRatio - 0.8) < 1e-6);

  // Partial chunk clipped accurately to window boundaries
  const clipped = mergeBufferedRanges({
    bufferedChunkBases: [10_000],
    chunkSize: 100,
    windowStart: 10_050,
    windowEnd: 10_149,
  });
  assert.equal(clipped.length, 1);
  assert.equal(clipped[0].startRatio, 0);
  assert.equal(clipped[0].endRatio, 0.5);
});

test('computeChunkActivitySummary tracks creep combat, tanked heal, kills, boundary tick, and ignores decay', () => {
  const prevTailFrame: Record<string, LiveRoomObject> = {
    c1: makeCreep({_id: 'c1', user: 'u2', x: 10, y: 10, hits: 200}),
    tower: makeStructure({_id: 'tower', type: 'tower', user: 'u1', x: 10, y: 12}),
  };

  const chunk = makeChunkCache(100, {
    // Tick 100: c1 killed by tower relative to prevTailFrame (tick 99)
    100: {
      tower: {...prevTailFrame.tower, actionLog: {attack: {x: 10, y: 10}}},
    },
    // Tick 101: peaceful farming + road natural decay (must produce NO activity entry)
    101: {
      tower: {...prevTailFrame.tower},
      road: makeStructure({_id: 'road', type: 'road', x: 5, y: 5, hits: 5000}),
      defender: makeCreep({
        _id: 'defender',
        user: 'u1',
        x: 15,
        y: 15,
        hits: 1000,
        body: [{type: 'heal', hits: 100, boost: 'XLHO2'}], // 48 melee heal
      }),
      attacker: makeCreep({_id: 'attacker', user: 'u2', x: 16, y: 15, hits: 1000}),
    },
    // Tick 102: road decays (ignored) + defender tanks heal while attacked at full HP
    102: {
      tower: {...prevTailFrame.tower},
      road: makeStructure({_id: 'road', type: 'road', x: 5, y: 5, hits: 4900}),
      defender: makeCreep({
        _id: 'defender',
        user: 'u1',
        x: 15,
        y: 15,
        hits: 1000,
        body: [{type: 'heal', hits: 100, boost: 'XLHO2'}],
        actionLog: {heal: {x: 15, y: 15}},
      }),
      attacker: makeCreep({
        _id: 'attacker',
        user: 'u2',
        x: 16,
        y: 15,
        hits: 1000,
        actionLog: {attack: {x: 15, y: 15}},
      }),
    },
  });

  const summary = computeChunkActivitySummary(chunk, prevTailFrame, 99);
  assert.equal(summary.base, 100);
  assert.equal(summary.activeTickCount, 2);
  assert.equal(summary.byTick[101], undefined);

  // Tick 100: 200 damage + 1 death => score = 200 + 600 = 800
  assert.deepEqual(summary.byTick[100], {
    damage: 200,
    structureDamage: 0,
    heal: 0,
    deaths: 1,
    score: 800,
  });

  // Tick 102: 48 tanked heal => score = 24
  assert.deepEqual(summary.byTick[102], {
    damage: 0,
    structureDamage: 0,
    heal: 48,
    deaths: 0,
    score: 24,
  });

  assert.equal(summary.totalDamage, 200);
  assert.equal(summary.totalDeaths, 1);
  assert.equal(summary.totalHeal, 48);
  assert.equal(summary.totalStructureDamage, 0);
  assert.equal(summary.maxScore, 800);

  // Without prevTailFrame, chunk boundary tick 100 has no prior tick so only tick 102 is recorded
  const withoutBoundary = computeChunkActivitySummary(chunk, null, null);
  assert.equal(withoutBoundary.activeTickCount, 1);
  assert.equal(withoutBoundary.totalDeaths, 0);
  assert.equal(withoutBoundary.totalHeal, 48);
});

test('buildTimelineWaveformBuckets applies log compression and classifies kinds', () => {
  const summariesByBase = {
    0: {
      base: 0,
      byTick: {
        // Creep skirmish: damage 400 + 1 kill = score 1000
        10: {damage: 400, structureDamage: 0, heal: 0, deaths: 1, score: 1000},
      },
      maxScore: 1000,
      totalDamage: 400,
      totalStructureDamage: 0,
      totalHeal: 0,
      totalDeaths: 1,
      activeTickCount: 1,
    },
    100: {
      base: 100,
      byTick: {
        // Heal-only tick in chunk 100: score 150
        120: {damage: 0, structureDamage: 0, heal: 300, deaths: 0, score: 150},
      },
      maxScore: 150,
      totalDamage: 0,
      totalStructureDamage: 0,
      totalHeal: 300,
      totalDeaths: 0,
      activeTickCount: 1,
    },
    200: {
      base: 200,
      byTick: {
        // Heavy structure/rampart hit (4000 * 0.25 = 1000) — must NOT drown out creep fight
        220: {damage: 0, structureDamage: 4000, heal: 0, deaths: 0, score: 1000},
      },
      maxScore: 1000,
      totalDamage: 0,
      totalStructureDamage: 4000,
      totalHeal: 0,
      totalDeaths: 0,
      activeTickCount: 1,
    },
  };

  const buckets = buildTimelineWaveformBuckets({
    windowStart: 0,
    windowEnd: 399,
    bucketCount: 40,
    chunkSize: 100,
    bufferedChunkBases: [0, 100, 200],
    summariesByBase,
  });

  assert.equal(buckets.length, 40);

  const combatBucket = buckets.find(b => b.startTick <= 10 && b.endTick >= 10)!;
  const healBucket = buckets.find(b => b.startTick <= 120 && b.endTick >= 120)!;
  const structureBucket = buckets.find(b => b.startTick <= 220 && b.endTick >= 220)!;
  const silentUnbufferedBucket = buckets.find(b => b.startTick <= 350 && b.endTick >= 350)!;

  assert.equal(combatBucket.kind, 'combat');
  assert.equal(combatBucket.buffered, true);
  assert.equal(combatBucket.intensity, 1);

  assert.equal(healBucket.kind, 'heal');
  assert.ok(healBucket.intensity >= 0.15 && healBucket.intensity < combatBucket.intensity);

  assert.equal(structureBucket.kind, 'structure');
  assert.equal(structureBucket.intensity, 1);

  assert.equal(silentUnbufferedBucket.kind, 'none');
  assert.equal(silentUnbufferedBucket.buffered, false);
  assert.equal(silentUnbufferedBucket.intensity, 0);
});

test('resolveScrubPreviewSummary aggregates scaled neighborhood and extrapolates timestamps', () => {
  const baseTs = 1_700_000_000_000;
  const summariesByBase = {
    1000: {
      base: 1000,
      byTick: {
        1005: {damage: 300, structureDamage: 0, heal: 120, deaths: 1, score: 1020},
        1009: {damage: 200, structureDamage: 50, heal: 0, deaths: 0, score: 212.5},
      },
      maxScore: 1020,
      totalDamage: 500,
      totalStructureDamage: 50,
      totalHeal: 120,
      totalDeaths: 1,
      activeTickCount: 2,
    },
  };

  // Small window (500t <= 600 -> radius ±1): tick 1007 sees neither 1005 nor 1009
  const smallPreview = resolveScrubPreviewSummary({
    tick: 1007,
    windowStart: 1000,
    windowEnd: 1499,
    chunkSize: 100,
    bufferedChunkBases: [1000],
    summariesByBase,
    chunkTimestampsByBase: {1000: baseTs},
  });
  assert.equal(smallPreview.isBuffered, true);
  assert.equal(smallPreview.hasCombat, false);
  assert.equal(smallPreview.estimatedTimestampMs, baseTs + 7 * ESTIMATED_HISTORY_TICK_MS);

  // Medium window (2000t <= 2500 -> radius ±3): tick 1007 captures both 1005 and 1009
  const mediumPreview = resolveScrubPreviewSummary({
    tick: 1007,
    windowStart: 0,
    windowEnd: 1999,
    chunkSize: 100,
    bufferedChunkBases: [1000],
    summariesByBase,
    chunkTimestampsByBase: {1000: baseTs},
  });
  assert.equal(mediumPreview.isBuffered, true);
  assert.equal(mediumPreview.hasCombat, true);
  assert.equal(mediumPreview.damage, 500);
  assert.equal(mediumPreview.structureDamage, 50);
  assert.equal(mediumPreview.heal, 120);
  assert.equal(mediumPreview.deaths, 1);

  // Unbuffered tick: reports isBuffered=false and extrapolates time from nearest known chunk (1000)
  const unbufferedPreview = resolveScrubPreviewSummary({
    tick: 1250,
    windowStart: 0,
    windowEnd: 1999,
    chunkSize: 100,
    bufferedChunkBases: [1000],
    summariesByBase,
    chunkTimestampsByBase: {1000: baseTs},
  });
  assert.equal(unbufferedPreview.isBuffered, false);
  assert.equal(unbufferedPreview.hasCombat, false);
  assert.equal(unbufferedPreview.estimatedTimestampMs, baseTs + 250 * ESTIMATED_HISTORY_TICK_MS);
});
