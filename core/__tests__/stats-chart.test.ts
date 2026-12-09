import test from 'node:test';
import assert from 'node:assert/strict';

import {createDemoOverviewStatsSeries} from '../mock-data.ts';
import {
  buildChartPaths,
  formatChartTickLabel,
  normalizeOverviewSeries,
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
  assert.equal(emptySeries.peak, 0);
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

test('createDemoOverviewStatsSeries varies across stats and intervals', () => {
  const harvest1h = createDemoOverviewStatsSeries('energyHarvested', 8, 1_700_000_000_000);
  const harvest7d = createDemoOverviewStatsSeries('energyHarvested', 1440, 1_700_000_000_000);
  const creeps1h = createDemoOverviewStatsSeries('creepsProduced', 8, 1_700_000_000_000);

  assert.ok(harvest1h.points.length > 0);
  assert.ok(harvest7d.total > harvest1h.total);
  assert.ok(harvest1h.total > creeps1h.total);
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

  const allShards = normalizeOverviewSeries(officialPayload, 'energyHarvested', 8);
  assert.deepEqual(allShards.points, [
    {endTime: 3743370, value: 5620},
    {endTime: 3743377, value: 7320},
  ]);
  assert.equal(allShards.total, 12_940);
  assert.equal(allShards.peak, 7320);
  assert.equal(allShards.average, 6470);
  assert.equal(allShards.latest, 7320);

  const shard2Only = normalizeOverviewSeries(officialPayload, 'energyHarvested', 8, 'shard2');
  assert.deepEqual(shard2Only.points, [
    {endTime: 3743370, value: 5620},
    {endTime: 3743377, value: 2320},
  ]);
  // Single shard filter must NOT borrow global totals
  assert.equal(shard2Only.total, 7940);

  const emptyShard0 = normalizeOverviewSeries(officialPayload, 'energyHarvested', 8, 'shard0');
  assert.equal(emptyShard0.points.length, 0);
  assert.equal(emptyShard0.total, 0);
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
