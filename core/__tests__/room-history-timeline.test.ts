import assert from 'node:assert/strict';
import test from 'node:test';

import type {LiveRoomObject} from '../live-room-state.ts';
import {
  buildChunkFrameCache,
  createDemoHistorySession,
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
    spawns: 0,
    builds: 0,
    rclChanges: 0,
    tombstones: 0,
    eventCount: 0,
  });

  // Tick 102: 48 tanked heal => score = 24
  assert.deepEqual(summary.byTick[102], {
    damage: 0,
    structureDamage: 0,
    heal: 48,
    deaths: 0,
    score: 24,
    spawns: 0,
    builds: 0,
    rclChanges: 0,
    tombstones: 0,
    eventCount: 0,
  });

  assert.equal(summary.totalDamage, 200);
  assert.equal(summary.totalDeaths, 1);
  assert.equal(summary.totalHeal, 48);
  assert.equal(summary.totalStructureDamage, 0);
  assert.equal(summary.totalEvents, 0);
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
        10: {
          damage: 400,
          structureDamage: 0,
          heal: 0,
          deaths: 1,
          score: 1000,
          spawns: 0,
          builds: 0,
          rclChanges: 0,
          tombstones: 0,
          eventCount: 0,
        },
      },
      maxScore: 1000,
      totalDamage: 400,
      totalStructureDamage: 0,
      totalHeal: 0,
      totalDeaths: 1,
      totalSpawns: 0,
      totalBuilds: 0,
      totalRclChanges: 0,
      totalTombstones: 0,
      totalEvents: 0,
      activeTickCount: 1,
    },
    100: {
      base: 100,
      byTick: {
        // Heal-only tick in chunk 100: score 150
        120: {
          damage: 0,
          structureDamage: 0,
          heal: 300,
          deaths: 0,
          score: 150,
          spawns: 0,
          builds: 0,
          rclChanges: 0,
          tombstones: 0,
          eventCount: 0,
        },
      },
      maxScore: 150,
      totalDamage: 0,
      totalStructureDamage: 0,
      totalHeal: 300,
      totalDeaths: 0,
      totalSpawns: 0,
      totalBuilds: 0,
      totalRclChanges: 0,
      totalTombstones: 0,
      totalEvents: 0,
      activeTickCount: 1,
    },
    200: {
      base: 200,
      byTick: {
        // Heavy structure/rampart hit (4000 * 0.25 = 1000) — must NOT drown out creep fight
        220: {
          damage: 0,
          structureDamage: 4000,
          heal: 0,
          deaths: 0,
          score: 1000,
          spawns: 0,
          builds: 0,
          rclChanges: 0,
          tombstones: 0,
          eventCount: 0,
        },
      },
      maxScore: 1000,
      totalDamage: 0,
      totalStructureDamage: 4000,
      totalHeal: 0,
      totalDeaths: 0,
      totalSpawns: 0,
      totalBuilds: 0,
      totalRclChanges: 0,
      totalTombstones: 0,
      totalEvents: 0,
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
  assert.ok(healBucket.intensity >= 0.22 && healBucket.intensity < combatBucket.intensity);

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
        1005: {
          damage: 300,
          structureDamage: 0,
          heal: 120,
          deaths: 1,
          score: 1020,
          spawns: 1,
          builds: 0,
          rclChanges: 0,
          tombstones: 0,
          eventCount: 1,
        },
        1009: {
          damage: 200,
          structureDamage: 50,
          heal: 0,
          deaths: 0,
          score: 212.5,
          spawns: 0,
          builds: 1,
          rclChanges: 1,
          tombstones: 1,
          eventCount: 3,
        },
      },
      maxScore: 1020,
      totalDamage: 500,
      totalStructureDamage: 50,
      totalHeal: 120,
      totalDeaths: 1,
      totalSpawns: 1,
      totalBuilds: 1,
      totalRclChanges: 1,
      totalTombstones: 1,
      totalEvents: 4,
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
  assert.equal(smallPreview.hasEvent, false);
  assert.equal(smallPreview.eventCount, 0);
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
  assert.equal(mediumPreview.hasEvent, true);
  assert.equal(mediumPreview.spawns, 1);
  assert.equal(mediumPreview.builds, 1);
  assert.equal(mediumPreview.rclChanges, 1);
  assert.equal(mediumPreview.tombstones, 1);
  assert.equal(mediumPreview.eventCount, 4);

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
  assert.equal(unbufferedPreview.hasEvent, false);
  assert.equal(unbufferedPreview.estimatedTimestampMs, baseTs + 250 * ESTIMATED_HISTORY_TICK_MS);
});

test('computeChunkActivitySummary detects spawns and excludes exit-edge crossings', () => {
  const spawn = makeStructure({
    _id: 'spawn1',
    type: 'spawn',
    user: 'u1',
    x: 20,
    y: 20,
    spawning: {name: 'Worker_A', needTime: 9, remainingTime: 1},
  });

  const chunk = makeChunkCache(100, {
    100: {
      spawn1: spawn,
    },
    // Tick 101: new creep near spawn (counted) + new creep at exit edge x=0 (ignored) + stray mid-room creep (ignored)
    101: {
      spawn1: {...spawn, spawning: null},
      c_near: makeCreep({_id: 'c_near', name: 'Other', x: 21, y: 20}),
      c_edge: makeCreep({_id: 'c_edge', name: 'Visitor', x: 0, y: 25}),
      c_edge_y: makeCreep({_id: 'c_edge_y', name: 'VisitorY', x: 25, y: 49}),
      c_stray: makeCreep({_id: 'c_stray', name: 'Stray', x: 35, y: 35}),
    },
    // Tick 102: new creep matching prev spawning name (even if >1 tile away) -> counted
    102: {
      spawn1: {...spawn, spawning: {name: 'NamedCreep', needTime: 9, remainingTime: 1}},
      c_near: makeCreep({_id: 'c_near', name: 'Other', x: 21, y: 20}),
    },
    103: {
      spawn1: {...spawn, spawning: null},
      c_near: makeCreep({_id: 'c_near', name: 'Other', x: 21, y: 20}),
      c_named: makeCreep({_id: 'c_named', name: 'NamedCreep', x: 25, y: 25}),
    },
  });

  const summary = computeChunkActivitySummary(chunk);
  assert.equal(summary.byTick[101]?.spawns, 1);
  assert.equal(summary.byTick[101]?.eventCount, 1);
  assert.equal(summary.byTick[102], undefined);
  assert.equal(summary.byTick[103]?.spawns, 1);
  assert.equal(summary.totalSpawns, 2);
  assert.equal(summary.totalEvents, 2);
  assert.equal(summary.activeTickCount, 2);
});

test('computeChunkActivitySummary detects completed builds and ignores cancelled or stomped sites', () => {
  const chunk = makeChunkCache(200, {
    200: {
      site_ok: {_id: 'site_ok', type: 'constructionSite', structureType: 'extension', x: 10, y: 10},
      site_cancel: {_id: 'site_cancel', type: 'constructionSite', structureType: 'road', x: 15, y: 15},
      site_stomp: {_id: 'site_stomp', type: 'constructionSite', structureType: 'extension', x: 20, y: 20},
    },
    201: {
      ext_new: makeStructure({_id: 'ext_new', type: 'extension', x: 10, y: 10, hits: 1000, hitsMax: 1000}),
      // site_cancel vanished with nothing at (15, 15) -> ignored
      // site_stomp vanished with only a creep at (20, 20) -> ignored
      stomper: makeCreep({_id: 'stomper', user: 'u2', x: 20, y: 20}),
    },
  });

  const summary = computeChunkActivitySummary(chunk);
  assert.equal(summary.byTick[201]?.builds, 1);
  assert.equal(summary.byTick[201]?.eventCount, 1);
  assert.equal(summary.totalBuilds, 1);
  assert.equal(summary.activeTickCount, 1);
});

test('computeChunkActivitySummary detects controller RCL level changes', () => {
  const chunk = makeChunkCache(300, {
    300: {
      ctrl: {_id: 'ctrl', type: 'controller', x: 14, y: 37, level: 3, progress: 134_900},
    },
    301: {
      ctrl: {_id: 'ctrl', type: 'controller', x: 14, y: 37, level: 3, progress: 134_999},
    },
    302: {
      ctrl: {_id: 'ctrl', type: 'controller', x: 14, y: 37, level: 4, progress: 0},
    },
    303: {
      ctrl: {_id: 'ctrl', type: 'controller', x: 14, y: 37, level: 3, progress: 100},
    },
  });

  const summary = computeChunkActivitySummary(chunk);
  assert.equal(summary.byTick[301], undefined);
  assert.equal(summary.byTick[302]?.rclChanges, 1);
  assert.equal(summary.byTick[303]?.rclChanges, 1);
  assert.equal(summary.totalRclChanges, 2);
  assert.equal(summary.activeTickCount, 2);
});

test('computeChunkActivitySummary records non-combat tombstones and skips combat kill tombstones', () => {
  const chunk = makeChunkCache(400, {
    400: {
      old_creep: makeCreep({_id: 'old_creep', user: 'u1', x: 12, y: 12, hits: 1000, ageTime: 400}),
      victim: makeCreep({_id: 'victim', user: 'u2', x: 30, y: 30, hits: 200}),
      tower: makeStructure({_id: 'tower', type: 'tower', user: 'u1', x: 30, y: 32}),
    },
    // Tick 401: old_creep expires peacefully -> tombstone counted (no combat deaths)
    401: {
      tomb_old: {_id: 'tomb_old', type: 'tombstone', x: 12, y: 12, deathTime: 401},
      victim: makeCreep({_id: 'victim', user: 'u2', x: 30, y: 30, hits: 200}),
      tower: makeStructure({_id: 'tower', type: 'tower', user: 'u1', x: 30, y: 32}),
    },
    // Tick 402: victim killed by tower + tombstone spawns -> deaths=1, tombstones=0
    402: {
      tomb_old: {_id: 'tomb_old', type: 'tombstone', x: 12, y: 12, deathTime: 401},
      tomb_victim: {_id: 'tomb_victim', type: 'tombstone', x: 30, y: 30, deathTime: 402},
      tower: makeStructure({
        _id: 'tower',
        type: 'tower',
        user: 'u1',
        x: 30,
        y: 32,
        actionLog: {attack: {x: 30, y: 30}},
      }),
    },
  });

  const summary = computeChunkActivitySummary(chunk);
  assert.equal(summary.byTick[401]?.deaths, 0);
  assert.equal(summary.byTick[401]?.tombstones, 1);
  assert.equal(summary.byTick[401]?.eventCount, 1);

  assert.equal(summary.byTick[402]?.deaths, 1);
  assert.equal(summary.byTick[402]?.tombstones, 0);
  assert.equal(summary.byTick[402]?.eventCount, 0);
});

test('buildTimelineWaveformBuckets separates combat and event height layers and prioritizes combat', () => {
  const summariesByBase = {
    0: {
      base: 0,
      byTick: {
        // Combat + event in the same bucket: must classify as 'combat' and not cap at 0.42
        10: {
          damage: 800,
          structureDamage: 0,
          heal: 0,
          deaths: 1,
          score: 1400,
          spawns: 1,
          builds: 1,
          rclChanges: 1,
          tombstones: 0,
          eventCount: 3,
        },
        // Single spawn event-only bucket
        50: {
          damage: 0,
          structureDamage: 0,
          heal: 0,
          deaths: 0,
          score: 0,
          spawns: 1,
          builds: 0,
          rclChanges: 0,
          tombstones: 0,
          eventCount: 1,
        },
        // Build event-only bucket
        80: {
          damage: 0,
          structureDamage: 0,
          heal: 0,
          deaths: 0,
          score: 0,
          spawns: 0,
          builds: 1,
          rclChanges: 0,
          tombstones: 0,
          eventCount: 1,
        },
      },
      maxScore: 1400,
      totalDamage: 800,
      totalStructureDamage: 0,
      totalHeal: 0,
      totalDeaths: 1,
      totalSpawns: 2,
      totalBuilds: 2,
      totalRclChanges: 1,
      totalTombstones: 0,
      totalEvents: 5,
      activeTickCount: 3,
    },
    100: {
      base: 100,
      byTick: {
        // RCL change event-only bucket
        120: {
          damage: 0,
          structureDamage: 0,
          heal: 0,
          deaths: 0,
          score: 0,
          spawns: 0,
          builds: 0,
          rclChanges: 1,
          tombstones: 0,
          eventCount: 1,
        },
      },
      maxScore: 0,
      totalDamage: 0,
      totalStructureDamage: 0,
      totalHeal: 0,
      totalDeaths: 0,
      totalSpawns: 0,
      totalBuilds: 0,
      totalRclChanges: 1,
      totalTombstones: 0,
      totalEvents: 1,
      activeTickCount: 1,
    },
  };

  const buckets = buildTimelineWaveformBuckets({
    windowStart: 0,
    windowEnd: 199,
    bucketCount: 20,
    chunkSize: 100,
    bufferedChunkBases: [0, 100],
    summariesByBase,
  });

  const combatAndEvent = buckets.find(b => b.startTick <= 10 && b.endTick >= 10)!;
  const spawnBucket = buckets.find(b => b.startTick <= 50 && b.endTick >= 50)!;
  const buildBucket = buckets.find(b => b.startTick <= 80 && b.endTick >= 80)!;
  const rclBucket = buckets.find(b => b.startTick <= 120 && b.endTick >= 120)!;
  const calmBufferedBucket = buckets.find(b => b.startTick <= 160 && b.endTick >= 160)!;

  assert.equal(combatAndEvent.kind, 'combat');
  assert.equal(combatAndEvent.intensity, 1);
  assert.equal(combatAndEvent.eventCount, 3);

  assert.equal(spawnBucket.kind, 'event');
  assert.ok(spawnBucket.intensity >= 0.18 && spawnBucket.intensity <= 0.42);

  assert.equal(buildBucket.kind, 'event');
  assert.ok(buildBucket.intensity > spawnBucket.intensity && buildBucket.intensity <= 0.42);

  assert.equal(rclBucket.kind, 'event');
  assert.ok(rclBucket.intensity >= buildBucket.intensity && rclBucket.intensity <= 0.42);

  assert.equal(calmBufferedBucket.kind, 'none');
  assert.equal(calmBufferedBucket.buffered, true);
  assert.equal(calmBufferedBucket.intensity, 0);
});

test('demo 3-chunk replay surfaces construction completion event and keeps 10120..10184 combat buckets', () => {
  const session = createDemoHistorySession();
  const bases = [10_000, 10_100, 10_200];
  const summariesByBase: Record<number, ReturnType<typeof computeChunkActivitySummary>> = {};
  let prevTailFrame: Record<string, LiveRoomObject> | null = null;
  let prevTailTick: number | null = null;

  for (const base of bases) {
    const cache = buildChunkFrameCache(session.chunks[base]);
    summariesByBase[base] = computeChunkActivitySummary(cache, prevTailFrame, prevTailTick);
    const lastTick = cache.recordedTicks[cache.recordedTicks.length - 1];
    prevTailFrame = cache.frames[lastTick] ?? null;
    prevTailTick = lastTick ?? null;
  }

  // Note: siteProgress = 1200 + (120 + (tick - 10185)) * 10 reaches 3000 at tick 10245
  assert.equal(summariesByBase[10_200].byTick[10_245]?.builds, 1);
  assert.equal(summariesByBase[10_200].byTick[10_245]?.eventCount, 1);

  const buckets = buildTimelineWaveformBuckets({
    windowStart: session.firstTick,
    windowEnd: session.latestTick,
    bucketCount: 64,
    chunkSize: session.chunkSize,
    bufferedChunkBases: bases,
    summariesByBase,
  });

  const buildBucket = buckets.find(b => b.startTick <= 10_245 && b.endTick >= 10_245)!;
  assert.equal(buildBucket.kind, 'event');
  assert.equal(buildBucket.builds, 1);
  assert.ok(buildBucket.intensity >= 0.18 && buildBucket.intensity <= 0.42);

  const raidBuckets = buckets.filter(b => b.endTick >= 10_120 && b.startTick <= 10_184);
  assert.ok(raidBuckets.some(b => b.kind === 'combat' || b.kind === 'structure'));

  // Bucket containing tick 10185 has both combat damage and invader tombstone -> stays combat
  const deathBucket = buckets.find(b => b.startTick <= 10_185 && b.endTick >= 10_185)!;
  assert.equal(deathBucket.kind, 'combat');
});
