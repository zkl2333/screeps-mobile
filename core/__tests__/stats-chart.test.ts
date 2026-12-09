import test from 'node:test';
import assert from 'node:assert/strict';

import {createDemoOverviewStatsSeries} from '../mock-data.ts';
import {buildChartPaths, normalizeOverviewSeries} from '../stats-chart.ts';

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
