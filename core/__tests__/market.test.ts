import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildMarketOrderBook,
  buildMarketPricePaths,
  classifyMarketResource,
  formatCompactCredits,
  formatCreditPrice,
  formatCreditsDelta,
  getResourceVisualBadge,
  normalizeMarketOrdersIndex,
  normalizeMarketStats,
  normalizeMoneyHistory,
  normalizeMyMarketOrders,
} from '../market.ts';

test('classifyMarketResource categorizes base, compound, commodity, and account resources', () => {
  assert.equal(classifyMarketResource('energy'), 'base');
  assert.equal(classifyMarketResource('H'), 'base');
  assert.equal(classifyMarketResource('XLH2O'), 'compound');
  assert.equal(classifyMarketResource('OH'), 'compound');
  assert.equal(classifyMarketResource('utrium_bar'), 'commodity');
  assert.equal(classifyMarketResource('wire'), 'commodity');
  assert.equal(classifyMarketResource('pixel'), 'account');
  assert.equal(classifyMarketResource('cpuUnlock'), 'account');
});

test('normalizeMarketOrdersIndex merges counts and prioritizes common resources', () => {
  const result = normalizeMarketOrdersIndex(
    {
      ok: 1,
      list: [
        {_id: 'wire', count: 12},
        {_id: 'energy', count: 180},
        {_id: 'pixel', count: 95},
        {_id: 'wire', count: 8},
      ],
    },
    'shard0',
  );

  assert.equal(result[0].code, 'energy');
  assert.equal(result[0].orderCount, 180);
  assert.equal(result[1].code, 'pixel');
  assert.equal(result[2].code, 'wire');
  assert.equal(result[2].orderCount, 20);
  assert.equal(result[2].shard, 'shard0');
});

test('buildMarketOrderBook sorts sell ascending, buy descending, and computes spread & totals', () => {
  const book = buildMarketOrderBook(
    {
      ok: 1,
      list: [
        {_id: 's1', type: 'sell', resourceType: 'energy', price: 15.0, amount: 1000, remainingAmount: 1000},
        {_id: 's2', type: 'sell', resourceType: 'energy', price: 12.5, amount: 2500, remainingAmount: 2500},
        {_id: 'b1', type: 'buy', resourceType: 'energy', price: 10.0, amount: 3000, remainingAmount: 3000},
        {_id: 'b2', type: 'buy', resourceType: 'energy', price: 11.5, amount: 1500, remainingAmount: 1500},
        {_id: 'zero', type: 'sell', resourceType: 'energy', price: 9.0, amount: 0, remainingAmount: 0},
        {_id: 'other', type: 'sell', resourceType: 'H', price: 2.0, amount: 500, remainingAmount: 500},
      ],
    },
    'energy',
    'shard1',
  );

  assert.deepEqual(
    book.sellOrders.map(o => o.id),
    ['s2', 's1'],
  );
  assert.deepEqual(
    book.buyOrders.map(o => o.id),
    ['b2', 'b1'],
  );
  assert.equal(book.bestSell, 12.5);
  assert.equal(book.bestBuy, 11.5);
  assert.equal(book.spread, 1);
  assert.equal(book.spreadPercent, 8);
  assert.equal(book.totalSellVolume, 3500);
  assert.equal(book.totalBuyVolume, 4500);
});

test('buildMarketOrderBook parses official orders that omit resourceType and active fields', () => {
  const book = buildMarketOrderBook(
    {
      ok: 1,
      list: [
        {_id: '6af25a9fa8525f001399e369', type: 'buy', amount: 50000, remainingAmount: 50000, price: 0.1, roomName: 'W57N33'},
        {_id: '6af25a9fa8525f001399e36a', type: 'buy', amount: 25000, remainingAmount: 25000, price: 0.12, roomName: 'E12S4'},
        {_id: '6af25a9fa8525f001399e36b', type: 'sell', amount: 10000, remainingAmount: 10000, price: 0.15, roomName: 'W10N10'},
      ],
    },
    'energy',
    'shard0',
  );

  assert.equal(book.buyOrders.length, 2);
  assert.equal(book.sellOrders.length, 1);
  assert.equal(book.buyOrders[0].resourceType, 'energy');
  assert.equal(book.buyOrders[0].active, true);
  assert.equal(book.bestBuy, 0.12);
  assert.equal(book.bestSell, 0.15);
  assert.equal(book.spread, 0.03);
  assert.equal(book.totalBuyVolume, 75000);
  assert.equal(book.totalSellVolume, 10000);
});

test('normalizeMyMarketOrders groups multi-shard and list payloads cleanly', () => {
  const fromShards = normalizeMyMarketOrders({
    ok: 1,
    shards: {
      shard1: [
        {_id: 'o2', type: 'buy', resourceType: 'H', price: 1.5, amount: 100, remainingAmount: 100, active: false},
        {_id: 'o1', type: 'sell', resourceType: 'X', price: 6.2, amount: 500, remainingAmount: 500, active: true},
      ],
      shard0: [
        {_id: 'o0', type: 'sell', resourceType: 'pixel', price: 18000, amount: 10, remainingAmount: 10, active: true},
      ],
    },
  });

  assert.deepEqual(
    fromShards.groups.map(g => g.shard),
    ['shard0', 'shard1'],
  );
  assert.deepEqual(
    fromShards.groups[1].orders.map(o => o.id),
    ['o1', 'o2'],
  );
  assert.equal(fromShards.allOrders.length, 3);
});

test('normalizeMarketStats slices last 14 days and buildMarketPricePaths produces valid SVG paths', () => {
  const stats = Array.from({length: 16}, (_, i) => ({
    date: `2026-11-${String(i + 1).padStart(2, '0')}`,
    avgPrice: 10 + i,
    volume: 1000 + i * 100,
    transactions: 5,
  }));

  const history = normalizeMarketStats({ok: 1, stats}, 'XLH2O', 'shard0');
  assert.equal(history.points.length, 14);
  assert.equal(history.points[0].date, '2026-11-03');
  assert.equal(history.latestPrice, 25);
  assert.equal(history.prevPrice, 24);
  assert.equal(history.lowPrice, 12);
  assert.equal(history.highPrice, 25);
  assert.equal(history.periodChangePercent, 108.33);

  const paths = buildMarketPricePaths(history.points, 300, 120);
  assert.ok(paths.linePath.startsWith('M'));
  assert.ok(paths.areaPath.endsWith('Z'));
  assert.equal(paths.coords.length, 14);
});

test('normalizeMoneyHistory sorts descending and formats deltas & details', () => {
  const entries = normalizeMoneyHistory({
    ok: 1,
    list: [
      {
        _id: 'm1',
        date: '2026-12-08T10:00:00.000Z',
        tick: 100,
        type: 'market.buy',
        change: -1250.5,
        balance: 8749.5,
        market: {resourceType: 'energy', amount: 100, price: 12.505, roomName: 'W1N1', targetRoomName: 'W2N2'},
      },
      {
        _id: 'm2',
        date: '2026-12-09T10:00:00.000Z',
        tick: 200,
        type: 'market.sell',
        change: 3000,
        balance: 11749.5,
      },
    ],
  });

  assert.deepEqual(
    entries.map(e => e.id),
    ['m2', 'm1'],
  );
  assert.equal(entries[0].direction, 'in');
  assert.equal(entries[0].typeLabel, '市场卖出');
  assert.equal(entries[1].direction, 'out');
  assert.ok(entries[1].detail?.includes('energy'));
  assert.equal(formatCreditPrice(12.5), '12.5');
  assert.equal(formatCreditsDelta(45.2), '+45.2');
  assert.equal(formatCreditsDelta(-12.5), '-12.5');
});

test('getResourceVisualBadge maps Screeps official element colors and compact 1-4 char symbols', () => {
  const energy = getResourceVisualBadge('energy');
  assert.equal(energy.symbol, 'E');
  assert.equal(energy.tint, '#F59E0B');
  assert.ok(energy.softBg.startsWith('rgba('));
  assert.equal(energy.tierLabel, '基础');

  assert.equal(getResourceVisualBadge('power').tint, '#EF4444');
  assert.equal(getResourceVisualBadge('power').symbol, 'P');
  assert.equal(getResourceVisualBadge('ops').tint, '#06B6D4');
  assert.equal(getResourceVisualBadge('ops').symbol, 'OPS');
  assert.equal(getResourceVisualBadge('H').tint, '#94A3B8');
  assert.equal(getResourceVisualBadge('OH').tint, '#94A3B8');
  assert.equal(getResourceVisualBadge('U').tint, '#3B82F6');
  assert.equal(getResourceVisualBadge('UH2O').tint, '#3B82F6');
  assert.equal(getResourceVisualBadge('L').tint, '#10B981');
  assert.equal(getResourceVisualBadge('LH2O').tint, '#10B981');
  assert.equal(getResourceVisualBadge('K').tint, '#A855F7');
  assert.equal(getResourceVisualBadge('KHO2').tint, '#A855F7');
  assert.equal(getResourceVisualBadge('Z').tint, '#EAB308');
  assert.equal(getResourceVisualBadge('ZHO2').tint, '#EAB308');
  assert.equal(getResourceVisualBadge('G').tint, '#D4D4D8');
  assert.equal(getResourceVisualBadge('G', 'light').tint, '#B45309');
  assert.equal(getResourceVisualBadge('X').tint, '#F43F5E');

  const xlh2o = getResourceVisualBadge('XLH2O');
  assert.equal(xlh2o.tint, '#F43F5E');
  assert.equal(xlh2o.tierLabel, 'T3');
  assert.equal(xlh2o.symbol, 'XLH2O');

  // All 5-char Screeps T3 compounds keep full canonical chemical symbols
  for (const t3 of ['XGH2O', 'XUH2O', 'XUHO2', 'XZH2O', 'XZHO2', 'XGHO2', 'XKH2O', 'XKHO2']) {
    assert.equal(getResourceVisualBadge(t3).symbol, t3);
  }
  assert.equal(getResourceVisualBadge('UH2O').symbol, 'UH2O');
  assert.equal(getResourceVisualBadge('oxidant').symbol, 'OX');
  assert.equal(getResourceVisualBadge('purifier').symbol, 'PUR');
  assert.equal(getResourceVisualBadge('utrium_bar').symbol, 'UB');

  const pixel = getResourceVisualBadge('pixel');
  assert.equal(pixel.tint, '#6366F1');
  assert.equal(pixel.symbol, 'PX');
  assert.equal(pixel.tierLabel, '账号');

  const commoditySamples = ['battery', 'utrium_bar', 'alloy', 'composite', 'compressed_custom_bar'];
  for (const code of commoditySamples) {
    const badge = getResourceVisualBadge(code);
    assert.equal(badge.tint, '#EA580C');
    assert.ok(
      badge.symbol.length >= 1 && badge.symbol.length <= 4,
      `expected 1-4 char symbol for ${code}, got ${badge.symbol}`,
    );
  }

  assert.equal(formatCompactCredits(4_852_100), '4.85M');
  assert.equal(formatCompactCredits(125_400), '125.4K');
  assert.equal(formatCompactCredits(8_500), '8,500');
});
