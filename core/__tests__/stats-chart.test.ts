import test from 'node:test';
import assert from 'node:assert/strict';

import {createDemoOverviewStatsSeries} from '../mock-data.ts';
import {
  buildChartPaths,
  buildSmoothChartPaths,
  formatChartTickLabel,
  normalizeOverviewSeries,
  resolveBucketEndEpochMs,
} from '../stats-chart.ts';

test('normalizeOverviewSeries handles object arrays, numeric arrays, and empty payloads', () => {
  const objSeries = normalizeOverviewSeries(
    {
      stats: {
        energyHarvested: [
          {endTime: 200, value: 300},
          {endTime: 100, value: 100},
          {endTime: 300, value: 500},
        ],
      },
      totals: {energyHarvested: 900},
    },
    'energyHarvested',
    8,
  );

  assert.deepEqual(
    objSeries.points.map(p => p.endTime),
    [100, 200, 300],
  );
  assert.equal(objSeries.total, 900);
  assert.equal(objSeries.allShardsTotal, 900);
  assert.equal(objSeries.average, 300);
  assert.equal(objSeries.peak, 500);
  assert.equal(objSeries.min, 100);
  assert.equal(objSeries.latest, 500);

  const numSeries = normalizeOverviewSeries(
    {
      gametimes: [10, 20, 30],
      stats: {creepsProduced: [4, 8, 6]},
    },
    'creepsProduced',
    180,
  );
  assert.equal(numSeries.total, 18);
  assert.equal(numSeries.peak, 8);
  assert.equal(numSeries.points[1].endTime, 20);

  const emptySeries = normalizeOverviewSeries(null, 'powerProcessed', 1440);
  assert.equal(emptySeries.points.length, 0);
  assert.equal(emptySeries.total, 0);
  assert.equal(emptySeries.allShardsTotal, 0);
  assert.equal(emptySeries.peak, 0);
  assert.deepEqual(emptySeries.shards, []);
});

test('buildChartPaths handles multi-point, single-point, flat-zero, and empty series', () => {
  const multi = buildChartPaths(
    [
      {endTime: 1, value: 10},
      {endTime: 2, value: 50},
      {endTime: 3, value: 30},
    ],
    200,
    100,
  );
  assert.equal(multi.coords.length, 3);
  assert.equal(multi.isFlatZero, false);
  assert.ok(multi.linePath.startsWith('M'));
  assert.ok(multi.areaPath.endsWith('Z'));

  const single = buildChartPaths([{endTime: 1, value: 42}], 200, 100);
  assert.equal(single.coords.length, 1);
  assert.ok(single.linePath.includes('L'));
  assert.ok(single.areaPath.endsWith('Z'));

  const flatZero = buildChartPaths(
    [
      {endTime: 1, value: 0},
      {endTime: 2, value: 0},
    ],
    200,
    100,
  );
  assert.equal(flatZero.isFlatZero, true);
  assert.equal(flatZero.coords[0].y, flatZero.coords[1].y);

  const empty = buildChartPaths([], 200, 100);
  assert.equal(empty.linePath, '');
  assert.equal(empty.coords.length, 0);
});

test('buildSmoothChartPaths generates cubic curves and handles single/zero/empty edge cases', () => {
  const multi = buildSmoothChartPaths(
    [
      {endTime: 1, value: 100},
      {endTime: 2, value: 300},
      {endTime: 3, value: 220},
    ],
    320,
    166,
  );
  assert.equal(multi.coords.length, 3);
  assert.ok(multi.linePath.includes('C'));
  assert.ok(multi.areaPath.endsWith('Z'));
  assert.ok(multi.coords[1].y < multi.coords[0].y);

  const single = buildSmoothChartPaths([{endTime: 1, value: 50}], 320, 166);
  assert.equal(single.coords.length, 1);
  assert.ok(single.linePath.includes('L'));

  const flatZero = buildSmoothChartPaths(
    [
      {endTime: 1, value: 0},
      {endTime: 2, value: 0},
    ],
    320,
    166,
  );
  assert.equal(flatZero.isFlatZero, true);
  assert.equal(flatZero.coords[0].y, flatZero.coords[1].y);

  const empty = buildSmoothChartPaths([], 320, 166);
  assert.equal(empty.linePath, '');
  assert.equal(empty.coords.length, 0);
});

test('createDemoOverviewStatsSeries supports multi-shard breakdown and shardFilter', () => {
  const nowMs = 1_700_000_000_000;
  const harvest1h = createDemoOverviewStatsSeries('energyHarvested', 8, nowMs);
  const harvest7d = createDemoOverviewStatsSeries('energyHarvested', 1440, nowMs);
  const creeps1h = createDemoOverviewStatsSeries('creepsProduced', 8, nowMs);

  assert.ok(harvest1h.points.length > 0);
  assert.ok(harvest7d.total > harvest1h.total);
  assert.ok(harvest1h.total > creeps1h.total);
  assert.ok(harvest1h.shards.length >= 2);
  assert.ok(harvest1h.points.every(pt => pt.byShard && Object.keys(pt.byShard).length > 0));

  const shardSum = harvest1h.shards.reduce((acc, sh) => {
    const sub = createDemoOverviewStatsSeries('energyHarvested', 8, nowMs, sh);
    assert.equal(sub.allShardsTotal, harvest1h.total);
    assert.ok(sub.total > 0 && sub.total < harvest1h.total);
    return acc + sub.total;
  }, 0);
  assert.equal(shardSum, harvest1h.total);
});

test('normalizeOverviewSeries parses official multi-shard nested room stats and respects shardFilter', () => {
  const officialPayload = {
    ok: 1,
    statsMax: 70497,
    totals: {energyHarvested: 12_940},
    shards: {
      shard0: {rooms: [], stats: {}},
      shard2: {
        rooms: ['E43N29', 'E43N28'],
        stats: {
          E43N29: [
            {value: 3520, endTime: 3743370},
            {value: 820, endTime: 3743377},
          ],
          E43N28: [
            {value: 2100, endTime: 3743370},
            {value: 1500, endTime: 3743377},
          ],
        },
      },
      shard3: {
        rooms: ['W1N1'],
        stats: {
          W1N1: [{value: 5000, endTime: 3743377}],
        },
      },
    },
  };

  const clock = {nowMs: 3743377 * 8 * 60_000};
  const allShards = normalizeOverviewSeries(officialPayload, 'energyHarvested', 8, 'all', clock);
  assert.deepEqual(allShards.points, [
    {endTime: 3743370, value: 5620, byShard: {shard2: 5620}, allShardsValue: 5620},
    {endTime: 3743377, value: 7320, byShard: {shard2: 2320, shard3: 5000}, allShardsValue: 7320},
  ]);
  assert.equal(allShards.total, 12_940);
  assert.equal(allShards.allShardsTotal, 12_940);
  assert.deepEqual(allShards.shards, ['shard2', 'shard3']);
  assert.equal(allShards.peak, 7320);
  assert.equal(allShards.average, 6470);
  assert.equal(allShards.latest, 7320);

  const shard2Only = normalizeOverviewSeries(officialPayload, 'energyHarvested', 8, 'shard2', clock);
  assert.deepEqual(shard2Only.points, [
    {endTime: 3743370, value: 5620, byShard: {shard2: 5620}, allShardsValue: 5620},
    {endTime: 3743377, value: 2320, byShard: {shard2: 2320}, allShardsValue: 7320},
  ]);
  // Single shard filter computes its own total while preserving allShardsTotal for share calculation
  assert.equal(shard2Only.total, 7940);
  assert.equal(shard2Only.allShardsTotal, 12_940);

  const emptyShard0 = normalizeOverviewSeries(officialPayload, 'energyHarvested', 8, 'shard0', clock);
  assert.equal(emptyShard0.points.length, 0);
  assert.equal(emptyShard0.total, 0);
  assert.equal(emptyShard0.allShardsTotal, 12_940);
});

test('normalizeOverviewSeries aligns slightly offset epoch-ms buckets across shards without sawtooth', () => {
  const baseMs = 1_730_000_000_000;
  const stepMs = 8 * 60_000;
  const payload = {
    ok: 1,
    shards: {
      shard2: {
        rooms: ['E1N1'],
        stats: {
          E1N1: [
            {endTime: baseMs, value: 18_000},
            {endTime: baseMs + stepMs, value: 19_000},
            {endTime: baseMs + stepMs * 2, value: 17_500},
          ],
        },
      },
      shardX: {
        rooms: ['W2S2'],
        stats: {
          // Offset by +95 seconds relative to shard2
          W2S2: [
            {endTime: baseMs + 95_000, value: 16_000},
            {endTime: baseMs + stepMs + 95_000, value: 17_000},
            {endTime: baseMs + stepMs * 2 + 95_000, value: 16_500},
          ],
        },
      },
      shard3: {
        rooms: ['W8N8'],
        stats: {
          // Offset by +40 seconds relative to shard2
          W8N8: [
            {endTime: baseMs + 40_000, value: 6_000},
            {endTime: baseMs + stepMs + 40_000, value: 5_500},
            {endTime: baseMs + stepMs * 2 + 40_000, value: 6_200},
          ],
        },
      },
    },
  };

  const clock = {nowMs: baseMs + stepMs * 4};
  const merged = normalizeOverviewSeries(payload, 'energyHarvested', 8, 'all', clock);
  // Must collapse into 3 aligned buckets rather than 9 interleaved sawtooth points
  assert.equal(merged.points.length, 3);
  assert.deepEqual(
    merged.points.map(p => p.value),
    [40_000, 41_500, 40_200],
  );
  assert.deepEqual(merged.points[0].byShard, {shard2: 18_000, shard3: 6_000, shardX: 16_000});
  assert.equal(merged.total, 121_700);
  assert.equal(merged.allShardsTotal, 121_700);

  const shardXOnly = normalizeOverviewSeries(payload, 'energyHarvested', 8, 'shardX', clock);
  assert.equal(shardXOnly.points.length, 3);
  assert.equal(shardXOnly.total, 49_500);
  assert.equal(shardXOnly.allShardsTotal, 121_700);
  assert.equal(shardXOnly.points[0].allShardsValue, 40_000);
});

test('normalizeOverviewSeries tail-aligns per-shard independent gameTime sequences', () => {
  const payload = {
    ok: 1,
    shards: {
      shard2: {
        rooms: ['E1N1'],
        stats: {
          E1N1: [
            {endTime: 78_720_000, value: 10_000},
            {endTime: 78_720_200, value: 12_000},
            {endTime: 78_720_400, value: 11_000},
          ],
        },
      },
      shardX: {
        rooms: ['W1S1'],
        stats: {
          // Different gameTime magnitude and shorter history (latest 2 buckets)
          W1S1: [
            {endTime: 9_180_100, value: 8_000},
            {endTime: 9_180_300, value: 9_000},
          ],
        },
      },
    },
  };

  const merged = normalizeOverviewSeries(payload, 'energyHarvested', 8);
  assert.equal(merged.points.length, 3);
  assert.deepEqual(
    merged.points.map(p => p.value),
    [10_000, 20_000, 20_000],
  );
  assert.deepEqual(merged.points[0].byShard, {shard2: 10_000});
  assert.deepEqual(merged.points[1].byShard, {shard2: 12_000, shardX: 8_000});
  assert.deepEqual(merged.points[2].byShard, {shard2: 11_000, shardX: 9_000});
  assert.equal(merged.total, 50_000);

  const shardXOnly = normalizeOverviewSeries(payload, 'energyHarvested', 8, 'shardX');
  assert.equal(shardXOnly.points.length, 2);
  assert.equal(shardXOnly.total, 17_000);
  assert.equal(shardXOnly.allShardsTotal, 50_000);
  assert.equal(shardXOnly.points[1].allShardsValue, 20_000);
});

test('normalizeOverviewSeries aggregates single-shard / private server room-keyed stats', () => {
  const privatePayload = {
    stats: {
      W1N1: [
        {endTime: 100, value: 300},
        {endTime: 101, value: 500},
      ],
      W2N2: [
        {endTime: 100, value: 200},
        {endTime: 101, value: 400},
      ],
    },
  };
  const series = normalizeOverviewSeries(privatePayload, 'energyHarvested', 8);
  assert.deepEqual(series.points, [
    {endTime: 100, value: 500},
    {endTime: 101, value: 900},
  ]);
  assert.equal(series.total, 1400);
  assert.equal(series.allShardsTotal, 1400);
});

test('formatChartTickLabel converts official interval bucket indices, epoch ms, and ticks', () => {
  const bucket8 = 3743377;
  const d8 = new Date(bucket8 * 8 * 60_000);
  const expected8 = `${String(d8.getHours()).padStart(2, '0')}:${String(d8.getMinutes()).padStart(2, '0')}`;
  assert.equal(formatChartTickLabel(bucket8, 8), expected8);

  const bucket180 = 166373;
  const d180 = new Date(bucket180 * 180 * 60_000);
  const expected180 = `${String(d180.getHours()).padStart(2, '0')}:${String(d180.getMinutes()).padStart(2, '0')}`;
  assert.equal(formatChartTickLabel(bucket180, 180), expected180);

  const bucket1440 = 20797;
  const d1440 = new Date(bucket1440 * 1440 * 60_000);
  const expected1440 = `${String(d1440.getMonth() + 1).padStart(2, '0')}/${String(d1440.getDate()).padStart(2, '0')}`;
  assert.equal(formatChartTickLabel(bucket1440, 1440), expected1440);

  // Large raw game tick falls back to #tick
  assert.equal(formatChartTickLabel(68_421_904, 8), '#68421904');
  // Small synthetic index falls back to #index
  assert.equal(formatChartTickLabel(100, 8), '#100');
  // Invalid values
  assert.equal(formatChartTickLabel(0, 8), '—');
});

test('completed buckets determine average, minimum and latest while totals and peak include progress', () => {
  const step = 8 * 60_000;
  const index = 3_600_000;
  const nowMs = index * step;
  assert.equal(resolveBucketEndEpochMs(index, 8), nowMs);
  assert.equal(resolveBucketEndEpochMs(nowMs, 8), nowMs);
  assert.equal(resolveBucketEndEpochMs(42, 8), null);
  for (const scale of [1, step]) {
    for (const tail of [2, 90]) {
      const stats = [20, 40, tail].map((value, i) => ({value, endTime: (index + i - 1) * scale}));
      const series = normalizeOverviewSeries({stats}, 'energyControl', 8, 'all', {nowMs});
      assert.deepEqual(series.points.map(p => !!p.partial), [false, false, true]);
      assert.equal(series.hasPartialTail, true);
      assert.deepEqual([series.average, series.min, series.latest], [30, 20, 40]);
      assert.equal(series.peak, Math.max(40, tail));
      assert.equal(series.total, 60 + tail);
      assert.equal(series.allShardsTotal, series.total);
      const only = normalizeOverviewSeries({stats: stats.slice(-1)}, 'energyControl', 8, 'all', {nowMs});
      assert.deepEqual([only.average, only.min, only.latest], [tail, tail, tail]);
      const closed = normalizeOverviewSeries({stats}, 'energyControl', 8, 'all', {nowMs: nowMs + step});
      assert.equal(closed.hasPartialTail, false);
      assert.equal(closed.latest, tail);
    }
  }
});

test('smooth paths end the filled area at the last completed point', () => {
  const points = [{value: 2, endTime: 1}, {value: 4, endTime: 2}, {value: 1, endTime: 3, partial: true}];
  const padding = {top: 0, bottom: 0, left: 0, right: 0};
  const paths = buildSmoothChartPaths(points, 100, 100, padding, 10);
  assert.equal(paths.linePath, 'M0 80 C25 80, 25 60, 50 60');
  assert.equal(paths.areaPath, paths.linePath + ' L50 100 L0 100 Z');
  assert.equal(paths.partialLinePath, 'M50 60 C75 60, 75 90, 100 90');
  const pair = buildSmoothChartPaths(points.slice(1), 100, 100, padding, 10);
  assert.equal(pair.linePath, 'M0 60');
  assert.equal(pair.areaPath, '');
  assert.equal(pair.partialLinePath, 'M0 60 C50 60, 50 90, 100 90');
  assert.equal(buildSmoothChartPaths(points.slice(0, 2), 100, 100).partialLinePath, undefined);
});

test('demo intervals use the supplied clock and a single open bucket', () => {
  const nowMs = Date.UTC(2030, 0, 1);
  for (const interval of [8, 180, 1440] as const) {
    const {points} = createDemoOverviewStatsSeries('energyHarvested', interval, nowMs);
    assert.equal(points.length, interval === 1440 ? 7 : 8);
    assert.deepEqual(points.filter(p => p.partial).map(p => p.endTime), [nowMs + interval * 60_000]);
    assert.equal(points[points.length - 2].endTime, nowMs);
  }
});
