import test from 'node:test';
import assert from 'node:assert/strict';
import {marketCacheKey} from '../cache-keys.ts';

import {
  getActiveCompactNumberStylePreference,
  setActiveCompactNumberStylePreference,
} from '../format.ts';
import {getActiveLocale, setActiveLocale} from '../i18n/index.ts';

import {
  OFFICIAL_ACCOUNT_CATALOG,
  OFFICIAL_BASE_CATALOG,
  OFFICIAL_COMMODITY_CATALOG,
  OFFICIAL_COMPOUND_CATALOG,
  buildMarketOrderBook,
  canApplyDemoOrderAction,
  isValidMarketOrdersPayload,
  isValidMarketStatsPayload,
  isValidMyMarketOrdersPayload,
  resolveGlobalMarketWriteShard,
  buildOrderBookRows, calcMarketRoomsDistance, calcMarketTransactionEnergyCost,
  resolveMarketTradeErrorKey,
  calcCreateOrderFee, calcChangeOrderPriceFee, calcExtendOrderFee, formatExactCreditPrice,
  evaluateMarketDeal, evaluateCreateMarketOrder, evaluateChangeOrderPrice, evaluateExtendOrder,
  normalizeCreditPrice, reconcileMarketDeals, reconcileMyMarketOrders, resolveMarketDetailShard, withoutDemoMarketCache,
  type MarketOrderEntry, type PendingMarketOrders,
  buildMarketPricePaths,
  classifyMarketResource,
  formatCompactCredits,
  formatCompactOrExactCreditPrice,
  formatCreditPrice,
  formatCreditsDelta,
  buildMoneyHistoryMoreInfoRows,
  formatMarketCatalogSubtitle,
  formatMarketOwnedLabel,
  formatMoneyHistoryDetailMeta,
  formatMoneyHistoryDetailResourceName,
  formatMoneyHistoryFullDateTime,
  formatMoneyHistoryRowUnitPrice,
  formatMoneyHistoryShortId,
  formatMoneyHistoryUnitPrice,
  formatOrdersCountLabel,
  getMarketResourceInfo,
  getResourceVisualBadge,
  groupMoneyHistoryByDate,
  isNpcMarketRoom,
  isSeasonShard,
  matchesMarketResourceSearch,
  normalizeMarketOrdersIndex,
  normalizeMarketStats,
  normalizeMoneyHistory,
  normalizeMyMarketOrders,
  parseMoneyHistoryDate,
  resolveAccountResourceOwnedCount,
  resolveDefaultOrderBookSide,
  resolveHeroPriceFontSize,
  resolveMoneyHistoryCounterparty,
  resolveMoneyHistoryDetailParties,
  resolveMoneyHistoryRoomShard,
  resolveResourceDetailHeldAmount,
  sanitizeMarketRoomName,
  shouldShowMarketCodeInline,
} from '../market.ts';
import {resources as glossaryResources} from 'screeps-glossary';
import {
  createDemoMarketOrderBook,
  createDemoMarketOrdersIndex,
  createDemoMoneyHistory,
  lookupDemoPlayerDirectoryEntry,
} from '../mock-data.ts';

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
  assert.equal(result[0].indexSource, 'count');
  assert.equal(result[1].code, 'pixel');
  assert.equal(result[1].indexSource, 'count');
  assert.equal(result[2].code, 'wire');
  assert.equal(result[2].orderCount, 20);
  assert.equal(result[2].indexSource, 'count');
  assert.equal(result[2].shard, 'shard0');
  assert.equal(
    result.length,
    OFFICIAL_BASE_CATALOG.length +
      OFFICIAL_ACCOUNT_CATALOG.length +
      OFFICIAL_COMPOUND_CATALOG.length +
      OFFICIAL_COMMODITY_CATALOG.length,
  );
  assert.equal(result[3].indexSource, 'none');
  assert.equal(result[3].orderCount, 0);
});

test('normalizeMarketOrdersIndex seeds full official catalog without account items on season shard when list is empty', () => {
  assert.equal(isSeasonShard('shardSeason'), true);
  assert.equal(isSeasonShard('shard0'), false);

  const seasonItems = normalizeMarketOrdersIndex({ok: 1, list: []}, 'shardSeason');
  const expectedSeasonCount =
    OFFICIAL_BASE_CATALOG.length +
    OFFICIAL_COMPOUND_CATALOG.length +
    OFFICIAL_COMMODITY_CATALOG.length;

  assert.equal(OFFICIAL_BASE_CATALOG.length, 11);
  assert.equal(OFFICIAL_COMPOUND_CATALOG.length, 33);
  assert.equal(OFFICIAL_COMMODITY_CATALOG.length, 40);
  assert.equal(OFFICIAL_ACCOUNT_CATALOG.length, 3);
  assert.equal(seasonItems.length, expectedSeasonCount);
  assert.equal(
    seasonItems.some(item => item.category === 'account'),
    false,
  );
  assert.equal(seasonItems[0].code, 'energy');
  assert.ok(
    seasonItems.every(
      item =>
        item.indexSource === 'none' &&
        item.orderCount === 0 &&
        item.volume14d === null &&
        item.avgPrice === null &&
        item.stddevPrice === null &&
        item.buyingCount === null &&
        item.sellingCount === null,
    ),
  );

  // If server explicitly returns an account item on season shard, preserve it
  const seasonWithPixel = normalizeMarketOrdersIndex(
    {ok: 1, list: [{_id: 'pixel', count: 12}]},
    'shardSeason',
  );
  const pixel = seasonWithPixel.find(item => item.code === 'pixel');
  assert.ok(pixel);
  assert.equal(pixel.category, 'account');
  assert.equal(pixel.indexSource, 'count');
  assert.equal(pixel.orderCount, 12);

  // Non-season shard seeds account items (cpuUnlock, pixel, accessKey)
  const normalItems = normalizeMarketOrdersIndex({ok: 1, list: []}, 'shard0');
  assert.equal(normalItems.length, expectedSeasonCount + OFFICIAL_ACCOUNT_CATALOG.length);
  for (const code of OFFICIAL_ACCOUNT_CATALOG) {
    assert.ok(normalItems.some(item => item.code === code));
  }
});

test('normalizeMarketOrdersIndex distinguishes MMO 14d stats, private server buying/selling, and unknown custom resources', () => {
  const mmoResult = normalizeMarketOrdersIndex(
    {
      ok: 1,
      list: [
        {_id: 'energy', count: 12_500_000, avgPrice: 14.32, stddevPrice: 0.85},
        {_id: 'XUH2O', count: 85_000, avgPrice: 28.4, stddevPrice: 1.9},
        {_id: 'custom_crystal', count: 420, avgPrice: 99.5, stddevPrice: 3.2},
      ],
    },
    'shard3',
  );

  const energy = mmoResult.find(i => i.code === 'energy');
  assert.ok(energy);
  assert.equal(energy.indexSource, 'mmo');
  assert.equal(energy.volume14d, 12_500_000);
  assert.equal(energy.orderCount, 12_500_000);
  assert.equal(energy.avgPrice, 14.32);
  assert.equal(energy.stddevPrice, 0.85);
  assert.equal(energy.buyingCount, null);
  assert.equal(energy.sellingCount, null);

  const custom = mmoResult.find(i => i.code === 'custom_crystal');
  assert.ok(custom);
  assert.equal(custom.indexSource, 'mmo');
  assert.equal(custom.volume14d, 420);
  assert.equal(custom.avgPrice, 99.5);
  assert.equal(mmoResult[0].code, 'energy');
  assert.equal(mmoResult[1].code, 'XUH2O');
  assert.equal(mmoResult[2].code, 'custom_crystal');
  assert.equal(mmoResult[3].indexSource, 'none');

  const pserverResult = normalizeMarketOrdersIndex(
    {
      ok: 1,
      list: [
        {_id: 'energy', count: 15, buying: 9, selling: 6},
        {_id: 'alien_alloy', count: 4, buying: 1, selling: 3},
        {_id: 'token', count: 2, buying: 0, selling: 2},
      ],
    },
    'main',
  );

  const psEnergy = pserverResult.find(i => i.code === 'energy');
  assert.ok(psEnergy);
  assert.equal(psEnergy.indexSource, 'pserver');
  assert.equal(psEnergy.orderCount, 15);
  assert.equal(psEnergy.buyingCount, 9);
  assert.equal(psEnergy.sellingCount, 6);
  assert.equal(psEnergy.volume14d, null);
  assert.equal(psEnergy.avgPrice, null);
  assert.equal(psEnergy.stddevPrice, null);

  const psCustom = pserverResult.find(i => i.code === 'alien_alloy');
  assert.ok(psCustom);
  assert.equal(psCustom.indexSource, 'pserver');
  assert.equal(psCustom.buyingCount, 1);
  assert.equal(psCustom.sellingCount, 3);

  const legacyToken = pserverResult.find(i => i.code === 'token');
  assert.ok(legacyToken);
  assert.equal(legacyToken.category, 'account');
  assert.equal(legacyToken.isAccountItem, true);
});

test('isNpcMarketRoom and buildMarketOrderBook accurately detect NPC highway intersection rooms', () => {
  for (const npcRoom of ['W0N0', 'W0S10', 'E0N30', 'E60N60', 'W20S30', ' e10s20 ', 'E100N200']) {
    assert.equal(isNpcMarketRoom(npcRoom), true, `expected ${npcRoom} to be NPC room`);
  }

  for (const nonNpcRoom of ['W11N1', 'E10N5', 'W00N10', 'E0N00', 'W010N10', '', '   ', null, undefined]) {
    assert.equal(isNpcMarketRoom(nonNpcRoom), false, `expected ${String(nonNpcRoom)} not to be NPC room`);
  }

  const book = buildMarketOrderBook(
    {
      ok: 1,
      list: [
        {_id: 'npc1', type: 'buy', resourceType: 'energy', price: 12.5, amount: 100_000, remainingAmount: 100_000, roomName: 'E60N60'},
        {_id: 'npc2', type: 'buy', resourceType: 'energy', price: 11.0, amount: 50_000, remainingAmount: 50_000, roomName: 'W0S10'},
        {_id: 'player1', type: 'buy', resourceType: 'energy', price: 10.5, amount: 25_000, remainingAmount: 25_000, roomName: 'W11N1'},
      ],
    },
    'energy',
    'shardSeason',
  );

  assert.equal(book.sellOrders.length, 0);
  assert.equal(book.buyOrders.length, 3);
  assert.equal(book.buyOrders[0].isNpc, true);
  assert.equal(book.buyOrders[1].isNpc, true);
  assert.equal(book.buyOrders[2].isNpc, false);
  assert.equal(resolveDefaultOrderBookSide(book), 'buy');

  const bookWithSell = buildMarketOrderBook(
    {
      ok: 1,
      list: [
        {_id: 's1', type: 'sell', resourceType: 'pixel', price: 18000, amount: 10, remainingAmount: 10},
        {_id: 'b1', type: 'buy', resourceType: 'pixel', price: 17500, amount: 10, remainingAmount: 10},
      ],
    },
    'pixel',
    'shard0',
  );
  assert.equal(bookWithSell.sellOrders[0].isNpc, false);
  assert.equal(resolveDefaultOrderBookSide(bookWithSell), 'sell');
  assert.equal(resolveDefaultOrderBookSide(null), 'sell');
});

test('normalizeMarketOrdersIndex overwrites duplicate MMO entries with later official record', () => {
  const items = normalizeMarketOrdersIndex(
    {
      ok: 1,
      list: [
        {_id: 'pixel', count: 167897, avgPrice: 107335.547, stddevPrice: 8019960.36},
        {_id: 'pixel', count: 416428, avgPrice: 68281.899, stddevPrice: 4796112.469},
      ],
    },
    'shard2',
  );
  const pixel = items.find(item => item.code === 'pixel');
  assert.ok(pixel);
  assert.equal(pixel.indexSource, 'mmo');
  assert.equal(pixel.volume14d, 416428);
  assert.equal(pixel.orderCount, 416428);
  assert.equal(pixel.avgPrice, 68281.899);
  assert.equal(pixel.stddevPrice, 4796112.469);
});

test('demo market helpers align with MMO index semantics and NPC order tagging', () => {
  const demoIndex = createDemoMarketOrdersIndex('shard0');
  assert.equal(demoIndex[0].code, 'energy');
  assert.equal(demoIndex[0].indexSource, 'mmo');
  assert.ok((demoIndex[0].volume14d ?? 0) > 0);
  assert.ok((demoIndex[0].avgPrice ?? 0) > 0);
  assert.ok(demoIndex.some(item => item.indexSource === 'none'));

  const demoBook = createDemoMarketOrderBook('energy', 'shard0');
  assert.ok(demoBook.buyOrders.some(order => order.isNpc));
  assert.ok(demoBook.buyOrders.some(order => !order.isNpc));

  const demoSeasonIndex = createDemoMarketOrdersIndex('shardSeason');
  assert.equal(demoSeasonIndex.some(item => item.category === 'account'), false);
  assert.ok(demoSeasonIndex.every(item => item.indexSource === 'none'));
  const demoSeasonBook = createDemoMarketOrderBook('energy', 'shardSeason');
  assert.equal(demoSeasonBook.sellOrders.length, 0);
  assert.ok(demoSeasonBook.buyOrders.length > 0);
  assert.ok(demoSeasonBook.buyOrders.every(order => order.isNpc));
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
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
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

    setActiveLocale('en');
    const enEntries = normalizeMoneyHistory({
      ok: 1,
      list: [{_id: 'm2', date: '2026-12-09T10:00:00.000Z', tick: 200, type: 'market.sell', change: 3000, balance: 11749.5}],
    });
    assert.equal(enEntries[0].typeLabel, 'Market Sell');
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('getResourceVisualBadge maps Screeps official element colors and compact 1-4 char symbols', () => {
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    const energy = getResourceVisualBadge('energy');
    assert.equal(energy.symbol, 'E');
    assert.equal(energy.tint, '#F59E0B');
    assert.ok(energy.softBg.startsWith('rgba('));
    assert.equal(energy.tierLabel, '基础');
    assert.equal(getResourceVisualBadge('energy', 'dark', 'en').tierLabel, 'Base');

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

  } finally {
    setActiveLocale(prevLocale);
  }
});

test('credits and prices carry to larger units while preserving small prices and high-precision balances', () => {
  assert.equal(formatCompactCredits(8_500, 'en'), '8,500');
  assert.equal(formatCompactCredits(8_500, 'zh-Hans'), '8,500');
  assert.equal(formatCompactCredits(125_400, 'en'), '125.4K');
  assert.equal(formatCompactCredits(125_400, 'zh-Hans'), '12.54万');
  assert.equal(formatCompactCredits(125_432, 'en'), '125.432K');
  assert.equal(formatCompactCredits(125_432, 'zh-Hans'), '12.543万');
  assert.equal(formatCompactCredits(4_852_100, 'en'), '4.852M');
  assert.equal(formatCompactCredits(4_852_100, 'zh-Hans'), '485.21万');
  assert.equal(formatCompactCredits(123_456_789, 'en'), '123.457M');
  assert.equal(formatCompactCredits(123_456_789, 'zh-Hans'), '1.2346亿');
  assert.equal(formatCompactCredits(1_234_567_890, 'en'), '1.2346B');
  assert.equal(formatCompactCredits(1_234_567_890, 'zh-Hans'), '12.3457亿');
  assert.equal(formatCompactCredits(2_600_000_000, 'en'), '2.6B');
  assert.equal(formatCompactCredits(2_600_000_000, 'zh-Hans'), '26亿');
  assert.equal(formatCompactCredits(999_999, 'en'), '999.999K');
  assert.equal(formatCompactCredits(999_999.5, 'en'), '1M');
  assert.equal(formatCompactCredits(99_999_999, 'en', 'zh'), '1亿');
  assert.equal(formatCompactCredits(-999_999_999_999, 'en', 'zh'), '-1万亿');
  assert.equal(formatCompactCredits(1.25e12, 'zh-Hans', 'en'), '1.25T');
  assert.equal(formatCompactCredits(1.25e12, 'en', 'zh'), '1.25万亿');

  // Compact prices retain their existing formatting behavior
  assert.equal(formatCreditPrice(1_234_500, 'en', 'zh'), '123.45万');
  assert.equal(formatCreditPrice(999_999.75, 'en', 'zh'), '999,999.75');
  assert.equal(formatCreditPrice(0.0123, 'en', 'zh'), '0.0123');
  assert.equal(formatCreditPrice(1e9, 'zh-Hans', 'en'), '1.00B');
  assert.equal(formatCreditPrice(1e8, 'en', 'zh'), '1.00亿');
});

test('cached history updates unit prices independently from exact deltas and balances', () => {
  const raw = [{
    _id: 'trade', date: '2026-12-08', type: 'market.buy', tick: 1,
    change: -5_640_000, balance: 2_600_000_000, market: {price: 5_640_000},
  }];
  const previous = getActiveCompactNumberStylePreference();
  try {
    const [cached] = normalizeMoneyHistory(raw, 'zh-Hans');
    for (const [pref, credits, price] of [
      ['en', '2.6B', '5.64M'],
      ['zh', '26亿', '564万'],
      ['auto', '26亿', '564万'],
    ] as const) {
      setActiveCompactNumberStylePreference(pref === 'en' ? 'zh' : 'en');
      assert.equal(formatCompactCredits(raw[0].balance, 'zh-Hans', pref), credits);
      assert.equal(formatCreditPrice(raw[0].market.price, 'zh-Hans', pref), price);
      const [entry] = normalizeMoneyHistory(raw, 'zh-Hans', pref);
      assert.equal(entry.detail, `${price} Cr/个`);
      setActiveCompactNumberStylePreference(pref);
      assert.equal(cached.detail, entry.detail);
      assert.equal(formatCompactCredits(raw[0].balance, 'zh-Hans'), credits);
      assert.equal(formatCreditsDelta(raw[0].change), '-5,640,000');
      assert.equal(cached.formattedChange, '-5,640,000');
      assert.equal(cached.formattedBalance, '2,600,000,000');
    }
  } finally {
    setActiveCompactNumberStylePreference(previous);
  }
});

test('exact credit prices preserve thousands and thousandths', () => {
  assert.equal(formatExactCreditPrice(1250000, 'en'), '1,250,000');
  assert.equal(formatExactCreditPrice(-12.3454, 'en'), '-12.345');
  assert.equal(formatExactCreditPrice(null), '—');
  assert.equal(formatExactCreditPrice(NaN), '—');
});

test('terminal shipping uses flat Chebyshev distance without world wraparound', () => {
  assert.equal(calcMarketRoomsDistance('W0N0', 'E0S0'), 1);
  assert.equal(calcMarketRoomsDistance('W0N0', 'E0N0'), 1);
  assert.equal(calcMarketRoomsDistance('W0N0', 'W0S0'), 1);
  assert.equal(calcMarketRoomsDistance('W4N3', 'E4S3'), 9);
  assert.equal(calcMarketRoomsDistance('W4N3', 'E4S3', 10), 9);
  assert.equal(calcMarketRoomsDistance('W4N3', 'E4S3', {width: 10, height: 8}), 9);
  assert.equal(calcMarketRoomsDistance('W55N10', 'E55N10'), 111);
  assert.equal(calcMarketRoomsDistance('W55N10', 'E55N10', 122), 111);
  assert.equal(calcMarketTransactionEnergyCost(1000, 'W55N10', 'E55N10'), 976);
  assert.equal(calcMarketTransactionEnergyCost(100, 'E0S0', 'E30S0'), 64);
  assert.equal(calcMarketTransactionEnergyCost(100, 'W4N3', 'E4S3', {width: 10, height: 8}), 26);
  assert.equal(calcMarketTransactionEnergyCost(100, 'E0S0', 'E0S0'), 0);
  assert.equal(calcMarketTransactionEnergyCost(0, 'bad', 'E0S0'), null);
});

test('resolveMarketTradeErrorKey maps terminal node chain broken errors cleanly', () => {
  assert.equal(resolveMarketTradeErrorKey(new Error('ERR_NO_PATH')), 'stores.market.terminalChainBroken');
  assert.equal(resolveMarketTradeErrorKey(new Error('-2')), 'stores.market.terminalChainBroken');
  assert.equal(resolveMarketTradeErrorKey({error: -2}), 'stores.market.terminalChainBroken');
  assert.equal(resolveMarketTradeErrorKey(new Error('HTTP 400: no path between terminals')), 'stores.market.terminalChainBroken');
  assert.equal(resolveMarketTradeErrorKey(new Error('Target room not connected')), 'stores.market.terminalChainBroken');
  assert.equal(resolveMarketTradeErrorKey(new Error('invalid args')), 'stores.market.invalidTrade');
  assert.equal(resolveMarketTradeErrorKey(new Error('HTTP 502 Bad Gateway')), 'stores.market.tradeFailed');
  assert.equal(resolveMarketTradeErrorKey(new Error('not enough energy')), 'stores.market.tradeFailed');
});

test('order fees round up once after multiplying integer milli-credits', () => {
  assert.equal(calcCreateOrderFee(1.001, 3), 0.151);
  assert.equal(calcChangeOrderPriceFee(1.001, 1.002, 21), 0.002);
  assert.equal(calcChangeOrderPriceFee(2, 1, 100), 0);
  assert.equal(calcExtendOrderFee(0.001, 1), 0.001);
  assert.equal(calcExtendOrderFee(2.1234, 20.5), 2.123);
  assert.equal(calcCreateOrderFee(Infinity, 100), 0);
});

test('top-level groups combine with nested and list orders, sorting account orders first', () => {
  const raw = {_id: 'p', type: 'buy' as const, price: 1, amount: 1, remainingAmount: 1, resourceType: 'pixel'};
  const {groups} = normalizeMyMarketOrders({
    intershard: [raw], shard2: [{...raw, _id: 'a'}], error: [raw],
    list: [{...raw, _id: 'b'}], shards: {alpha: [{...raw, _id: 'c'}]},
  });
  assert.deepEqual(groups.map(g => [g.shard, g.orders[0].id]), [
    ['intershard', 'p'], ['alpha', 'c'], ['shard0', 'b'], ['shard2', 'a'],
  ]);
});

function orderFixture(patch: Partial<MarketOrderEntry> = {}): MarketOrderEntry {
  return {
    id: 'far', type: 'sell', resourceType: 'H', price: 2, amount: 100, remainingAmount: 120,
    totalAmount: 150, roomName: 'E31S1', isNpc: false, shard: 'shard0', active: true,
    created: null, createdTimestamp: null, ...patch,
  };
}

test('full depth recalculates after filtering and uses shipping costs in both directions', () => {
  const orders = [
    orderFixture(), buildMarketOrderBook([
      {_id: 'Near', type: 'sell', price: 3, remainingAmount: 50, roomName: 'E1S1'},
    ], 'H', 'shard0').sellOrders[0],
    orderFixture({id: 'npc', price: 2, amount: 200, remainingAmount: 200, roomName: 'E10S10', isNpc: true}),
  ];
  const input = {orders, side: 'sell' as const, targetRoomName: 'E1S1', energyUnitPrice: 2,
    myOrderIds: new Set(['far']), myRoomNames: new Set(['E1S1', 'E10S10'])};
  const ids = (rows: ReturnType<typeof buildOrderBookRows>) => rows.map(r => r.order.id);
  const rows = buildOrderBookRows(input);
  assert.deepEqual(ids(rows), ['npc', 'far', 'Near']);
  assert.deepEqual(rows.map(r => r.isMine), [false, true, true]);
  assert.equal(rows[1].fullEnergyCost, 64);
  assert.equal(rows[1].effectivePrice, 2 + 2 * (1 - Math.exp(-1)));
  assert.deepEqual(ids(buildOrderBookRows({...input, sortMode: 'price_desc'})), ['Near', 'npc', 'far']);
  assert.deepEqual(ids(buildOrderBookRows({...input, sortMode: 'amount_desc'})), ['npc', 'far', 'Near']);
  assert.deepEqual(ids(buildOrderBookRows({...input, sortMode: 'distance_asc'})), ['Near', 'npc', 'far']);
  const filtered = buildOrderBookRows({...input, filterQuery: 's1', sortMode: 'effective_price',
    orders: orders.slice(0, 2)});
  assert.deepEqual(ids(filtered), ['Near', 'far']);
  assert.deepEqual(filtered.map(r => [r.cumulativeAmount, r.cumulativeRatio, r.singleRatio]),
    [[50, 1 / 3, 0.5], [150, 1, 1]]);
  assert.deepEqual(ids(buildOrderBookRows({...input, filterQuery: 'nEA'})), ['Near']);
  const buys = orders.slice(0, 2).map(o => ({...o, type: 'buy' as const, price: o.id === 'far' ? 4 : 3}));
  assert.deepEqual(ids(buildOrderBookRows({...input, orders: buys, side: 'buy'})), ['far', 'Near']);
  assert.deepEqual(ids(buildOrderBookRows({...input, orders: buys, side: 'buy', sortMode: 'effective_price'})),
    ['Near', 'far']);
  const [global] = buildOrderBookRows({...input, orders: [orderFixture({id: 'p', roomName: 'E1S1', resourceType: 'pixel'})]});
  assert.deepEqual([global.isMine, global.distance, global.fullEnergyCost], [false, null, null]);
});

test('energy sales reserve rounded shipping energy and enforce terminal availability', () => {
  const terminal = {roomName: 'E1S1', store: {energy: 100}, freeCapacity: 30, cooldownTicks: 0};
  const input = {order: orderFixture({type: 'buy', resourceType: 'energy'}), terminal,
    accountResources: {}, amount: 61, availableCredits: 0};
  const result = evaluateMarketDeal(input);
  assert.equal(result.energyCost, 39);
  assert.equal(result.maxFeasibleAmount, 61);
  assert.equal(result.canSubmit, true);
  assert.equal(evaluateMarketDeal({...input, amount: 62}).blockingReason, 'insufficient_energy');
  assert.equal(evaluateMarketDeal({...input, terminal: null}).blockingReason, 'missing_terminal');
  const cold = evaluateMarketDeal({...input, terminal: {...terminal, cooldownTicks: 1}});
  assert.equal(cold.blockingReason, 'terminal_cooldown');
  assert.equal(cold.maxFeasibleAmount, 0);
  assert.equal(evaluateMarketDeal({...input, order: orderFixture({type: 'buy'})}).blockingReason, 'insufficient_resource');
  const purchase = {...input, order: orderFixture(), availableCredits: 200};
  assert.equal(evaluateMarketDeal(purchase).blockingReason, 'insufficient_space');
  assert.equal(evaluateMarketDeal(purchase).maxFeasibleAmount, 30);
  assert.equal(evaluateMarketDeal({...purchase, amount: 30}).canSubmit, true);
  assert.equal(evaluateMarketDeal({...purchase, availableCredits: 25}).maxFeasibleAmount, 12);
  assert.equal(evaluateMarketDeal({...purchase, amount: 101}).blockingReason, 'exceeds_order');
});

test('account deals depend on balances without requiring a terminal', () => {
  const input = {order: orderFixture({resourceType: 'pixel', price: 0.1}), amount: 3,
    availableCredits: 0.3, accountResources: {pixel: 2}, terminal: null};
  const result = evaluateMarketDeal(input);
  assert.equal(result.maxFeasibleAmount, 3);
  assert.equal(result.energyCost, 0);
  assert.equal(result.canSubmit, true);
  assert.equal(evaluateMarketDeal({...input, amount: 4}).blockingReason, 'insufficient_credits');
  assert.equal(evaluateMarketDeal({...input, amount: 0}).blockingReason, 'invalid_amount');
  const sale = evaluateMarketDeal({...input, order: {...input.order, type: 'buy'}});
  assert.equal(sale.maxFeasibleAmount, 2);
  assert.equal(sale.blockingReason, 'insufficient_resource');
});

test('order validation checks owned rooms, limits and fee affordability', () => {
  const input = {type: 'buy' as const, resourceType: 'H', price: 1.0012, totalAmount: 3,
    roomName: 'W1N1', ownedTerminalRooms: ['W1N1'], availableCredits: 0.151, activeOrderCountForShard: 299};
  assert.equal(evaluateCreateMarketOrder(input).canSubmit, true);
  assert.equal(evaluateCreateMarketOrder({...input, price: 0.0001}).blockingReason, 'invalid_price');
  assert.equal(evaluateCreateMarketOrder({...input, totalAmount: 1.5}).blockingReason, 'invalid_amount');
  assert.equal(evaluateCreateMarketOrder({...input, ownedTerminalRooms: []}).blockingReason, 'missing_room');
  assert.equal(evaluateCreateMarketOrder({...input, roomName: null, resourceType: 'token'}).canSubmit, true);
  assert.equal(evaluateCreateMarketOrder({...input, activeOrderCountForShard: 300}).blockingReason, 'order_limit_reached');
  assert.equal(evaluateCreateMarketOrder({...input, availableCredits: 0.15}).blockingReason, 'insufficient_credits_for_fee');
  const change = {oldPrice: 1, newPrice: 2, remainingAmount: 2, availableCredits: 0};
  assert.equal(evaluateChangeOrderPrice(change).blockingReason, 'insufficient_credits_for_fee');
  assert.equal(evaluateChangeOrderPrice({...change, newPrice: 0.9}).canSubmit, true);
  assert.equal(evaluateExtendOrder({price: 1, addAmount: 0, availableCredits: 1}).blockingReason, 'invalid_amount');
  assert.equal(evaluateExtendOrder({price: 1, addAmount: 2, availableCredits: 0.1}).canSubmit, true);
});

test('explicit zero amounts, exhausted orders and inactive orders cannot be filled', () => {
  const orders = [
    orderFixture({amount: 0, remainingAmount: 4000, active: false}),
    orderFixture({amount: 0, remainingAmount: 4000}),
    orderFixture({amount: 80, active: false}),
    orderFixture({amount: 80, remainingAmount: 0, active: true}),
    orderFixture({amount: 80, remainingAmount: 3}),
  ];
  const rows = buildOrderBookRows({orders, side: 'sell'});
  assert.deepEqual(rows.map(row => row.tradableAmount), [3, 0, 0, 0, 0]);
  assert.equal(rows.at(-1)?.cumulativeAmount, 3);
  for (const order of orders.slice(0, 4)) {
    const result = evaluateMarketDeal({order, amount: 1, availableCredits: 1000, accountResources: {}, terminal: null});
    assert.equal(result.maxOrderAmount, 0);
    assert.equal(result.maxFeasibleAmount, 0);
    assert.equal(result.canSubmit, false);
    assert.equal(result.blockingReason, 'exceeds_order');
  }
});

test('decimal half milli-credits round consistently for prices, fees and affordability', () => {
  assert.equal(normalizeCreditPrice(4.0005), 4.001);
  assert.equal(normalizeCreditPrice(4.000499999999999), 4);
  assert.equal(normalizeCreditPrice(1e-7), 0);
  assert.equal(calcCreateOrderFee(4.0005, 1), 0.201);
  assert.equal(calcChangeOrderPriceFee(4, 4.0005, 20), 0.001);
  assert.equal(calcChangeOrderPriceFee(4.0005, 4.002, 20), 0.001);
  assert.equal(calcExtendOrderFee(4.0005, 20), 4.001);
  const input = {amount: 1, accountResources: {}, terminal: null};
  const order = orderFixture({resourceType: 'pixel', price: 4.0005});
  assert.equal(evaluateMarketDeal({...input, order, availableCredits: 4}).maxFeasibleAmount, 0);
  assert.equal(evaluateMarketDeal({...input, order: {...order, price: 4.001}, availableCredits: 4.0005}).canSubmit, true);
});

test('detail routing maps account groups and blanks to a real selected shard', () => {
  assert.equal(resolveMarketDetailShard(' InterShard ', ' shard2 ', 'shard1'), 'shard2');
  assert.equal(resolveMarketDetailShard(' ', 'shard2'), 'shard2');
  assert.equal(resolveMarketDetailShard(' shard3 ', 'shard2'), 'shard3');
  assert.equal(resolveMarketDetailShard('', 'intershard', ' shard1 '), 'shard1');
  assert.equal(resolveMarketDetailShard('', ''), 'shard0');
});

test('book refresh only acknowledges fills submitted for this book before the request', () => {
  const params = {serverUrl: 'https://example.test', mode: 'live'};
  const key = marketCacheKey(params, 'shard1', 'H');
  const snapshot = {
    filled: {key}, repeated: {key},
    other: {key: marketCacheKey(params, 'shard1', 'O')},
    elsewhere: {key: marketCacheKey(params, 'shard2', 'H')},
  };
  const state: PendingMarketOrders = {
    pendingOrderActions: {
      filled: 'deal', repeated: 'deal', other: 'deal', elsewhere: 'deal',
      a: 'changePrice', b: 'extend', c: 'cancel',
    },
    pendingDealBooks: {...snapshot, repeated: {key}},
  };
  const next = reconcileMarketDeals(state, snapshot, key);
  assert.deepEqual(next.pendingOrderActions, {
    repeated: 'deal', other: 'deal', elsewhere: 'deal', a: 'changePrice', b: 'extend', c: 'cancel',
  });
  assert.equal(next.pendingDealBooks.filled, undefined);
  assert.equal(state.pendingOrderActions.filled, 'deal');
});

test('demo cleanup removes resource and index entries while preserving live cache keys', () => {
  const demo = {serverUrl: '', mode: 'demo'};
  const live = marketCacheKey({serverUrl: 'https://demo.example', mode: 'live'}, 'shard0', 'pixel');
  const cache = {
    [marketCacheKey(demo, 'shard0')]: 1,
    [marketCacheKey(demo, 'shard2', 'pixel')]: 2,
    'demo:shard0:H': 3,
    [live]: 4,
  };
  assert.deepEqual(withoutDemoMarketCache(cache), {[live]: 4});
});

test('totals and fee affordability use integer milli-credits', () => {
  const order = orderFixture({resourceType: 'pixel', price: 4.0005, amount: 1000, remainingAmount: 1000});
  const deal = evaluateMarketDeal({order, amount: 1000, availableCredits: 4001, accountResources: {}, terminal: null});
  assert.equal(deal.creditsTotal, 4001);
  assert.equal(deal.canSubmit, true);
  const created = evaluateCreateMarketOrder({
    type: 'sell', resourceType: 'pixel', price: 1.001, totalAmount: 3,
    availableCredits: 1, ownedTerminalRooms: [], activeOrderCountForShard: 0,
  });
  assert.equal(created.orderTotal, 3.003);
  assert.equal(evaluateExtendOrder({price: 2, addAmount: 1, availableCredits: 0.3 - 0.2}).canSubmit, true);
});

test('my orders confirm only earlier own actions and preserve pending fills and later submissions', () => {
  const atRequest = {cancelled: 1, extended: 2, repriced: 3, repeated: 4};
  const state = {
    pendingOrderActions: {
      fill: 'deal', cancelled: 'cancel', extended: 'extend', repriced: 'changePrice',
      repeated: 'changePrice', newOrder: 'cancel',
    } as const,
    pendingDealBooks: {fill: {key: 'book'}},
    pendingOwnRevisions: {...atRequest, repeated: 5, newOrder: 6},
  };
  const next = reconcileMyMarketOrders(state, atRequest);
  assert.deepEqual(next.pendingOrderActions, {fill: 'deal', repeated: 'changePrice', newOrder: 'cancel'});
  assert.deepEqual(next.pendingOwnRevisions, {repeated: 5, newOrder: 6});
  assert.equal(next.pendingDealBooks, state.pendingDealBooks);
  assert.equal(state.pendingOrderActions.cancelled, 'cancel');
});

test('global writes skip seasonal routes while the detail key stays on the open book', () => {
  const opened = resolveMarketDetailShard('intershard', ' shard1 ', 'shard0', 'shard2');
  assert.equal(resolveMarketDetailShard('intershard', null, undefined, 'shard3'), 'shard3');
  assert.equal(resolveMarketDetailShard(), 'shard0');
  assert.equal(opened, 'shard1');
  assert.equal(resolveGlobalMarketWriteShard('intershard', opened, 'shard0'), 'shard1');
  assert.equal(resolveGlobalMarketWriteShard(' shard3 ', 'shard2'), 'shard3');
  assert.equal(resolveGlobalMarketWriteShard('intershard', 'shardSeason', ' shard1 '), 'shard1');
  assert.equal(resolveGlobalMarketWriteShard(' ', null, undefined, ' SHARDSEASON '), 'shard0');
  const detailShard = resolveMarketDetailShard('shardSeason', 'shard2');
  assert.equal(detailShard, 'shardSeason');
  assert.equal(resolveGlobalMarketWriteShard(detailShard, 'shard2'), 'shard2');
});

test('only valid market snapshots can acknowledge submitted actions', () => {
  for (const bad of [null, undefined, {}, {ok: 0}, {ok: 0, list: []}, {ok: 0, shards: {}}, {error: []}, '']) {
    assert.equal(isValidMarketOrdersPayload(bad), false);
    assert.equal(isValidMyMarketOrdersPayload(bad), false);
  }
  for (const valid of [[], {list: []}, {ok: 1, list: []}]) {
    assert.equal(isValidMarketOrdersPayload(valid), true);
    assert.equal(isValidMyMarketOrdersPayload(valid), true);
  }
  for (const own of [{ok: 1}, {ok: 1, shards: {}}, {shards: {}}, {intershard: []}, {shard0: []}]) {
    assert.equal(isValidMarketOrdersPayload(own), false);
    assert.equal(isValidMyMarketOrdersPayload(own), true);
  }
});

test('demo order management is restricted to own orders and deals to external orders', () => {
  const own = new Set(['mine']);
  for (const action of ['changePrice', 'extend', 'cancel'] as const) {
    assert.equal(canApplyDemoOrderAction(action, 'mine', own), true);
    assert.equal(canApplyDemoOrderAction(action, 'external', own), false);
  }
  assert.equal(canApplyDemoOrderAction('deal', 'mine', own), false);
  assert.equal(canApplyDemoOrderAction('deal', 'external', own), true);
});

test('stats cache accepts only successful array payloads and uses a valid list when stats is malformed', () => {
  for (const invalid of [null, undefined, {}, {ok: 0}, {ok: 0, stats: []}, {ok: 0, list: []},
    {stats: 'malformed'}, {stats: {}}, {ok: 1, list: false}]) {
    assert.equal(isValidMarketStatsPayload(invalid), false);
  }
  for (const valid of [[], {stats: []}, {ok: 1, list: []}]) {
    assert.equal(isValidMarketStatsPayload(valid), true);
  }
  const list = [{date: '2026-12-01', avgPrice: 7}];
  const mixed: {list: typeof list} = Object.assign({list}, {stats: {}});
  assert.equal(isValidMarketStatsPayload(mixed), true);
  assert.deepEqual(normalizeMarketStats(mixed, 'H', 'shard1'), normalizeMarketStats(list, 'H', 'shard1'));
});

test('my orders reject any malformed collection even alongside valid groups or success markers', () => {
  for (const malformed of [
    {list: 'malformed'}, {list: null}, {shards: null}, {shards: []}, {shards: 'shard0'},
    {shards: {shard0: null}}, {shards: {shard0: [], shard1: {}}},
    {list: [], intershard: false}, {shard0: [], shard1: 'malformed'},
  ]) {
    assert.equal(isValidMyMarketOrdersPayload({ok: 1, ...malformed}), false);
    assert.equal(isValidMyMarketOrdersPayload(malformed), false);
  }
  assert.equal(isValidMyMarketOrdersPayload({ok: 1, list: undefined, shards: undefined}), true);
  assert.equal(isValidMyMarketOrdersPayload({list: undefined, shards: undefined}), false);
  assert.equal(isValidMyMarketOrdersPayload({shards: {shard0: []}, list: [], intershard: []}), true);
});

test('sanitizeMarketRoomName normalizes valid rooms, rejects dirty values, and clears account items', () => {
  assert.equal(sanitizeMarketRoomName('W14S41', 'energy'), 'W14S41');
  assert.equal(sanitizeMarketRoomName(' w14s41 ', 'energy'), 'W14S41');
  assert.equal(sanitizeMarketRoomName('e0n0', null), 'E0N0');
  assert.equal(sanitizeMarketRoomName('E100S20'), 'E100S20');

  for (const dirty of [
    'undefined',
    'UNDEFINED',
    'null',
    ' NaN ',
    'No_ROOM',
    'W14',
    '',
    '   ',
    null,
    undefined,
    123,
    {},
  ]) {
    assert.equal(sanitizeMarketRoomName(dirty, 'energy'), null, `expected ${String(dirty)} to sanitize to null`);
  }

  for (const accountResource of ['pixel', 'cpuUnlock', 'accessKey', 'token', ' pixel ']) {
    for (const rawRoom of ['W14S41', 'W0N0', 'undefined', 'null', 'No_ROOM']) {
      assert.equal(
        sanitizeMarketRoomName(rawRoom, accountResource),
        null,
        `expected ${accountResource} with ${rawRoom} to sanitize to null`,
      );
    }
  }
});

test('buildMarketOrderBook strips dirty room names for account items and regular resources', () => {
  const pixelBook = buildMarketOrderBook(
    {
      ok: 1,
      list: [
        {_id: 'p1', type: 'sell', resourceType: 'pixel', price: 20000, amount: 10, remainingAmount: 10, roomName: 'undefined'},
        {_id: 'p2', type: 'sell', resourceType: 'pixel', price: 20100, amount: 10, remainingAmount: 10, roomName: 'null'},
        {_id: 'p3', type: 'buy', resourceType: 'pixel', price: 19900, amount: 10, remainingAmount: 10, roomName: 'No_ROOM'},
        {_id: 'p4', type: 'buy', resourceType: 'pixel', price: 19800, amount: 10, remainingAmount: 10, roomName: 'W14S41'},
        {_id: 'p5', type: 'buy', resourceType: 'pixel', price: 19700, amount: 10, remainingAmount: 10, roomName: 'W0N0'},
      ],
    },
    'pixel',
    'shard0',
  );

  for (const order of [...pixelBook.sellOrders, ...pixelBook.buyOrders]) {
    assert.equal(order.roomName, null);
    assert.equal(order.isNpc, false);
  }

  const energyBook = buildMarketOrderBook(
    {
      ok: 1,
      list: [
        {_id: 'e1', type: 'sell', resourceType: 'energy', price: 1.1, amount: 1000, remainingAmount: 1000, roomName: 'undefined'},
        {_id: 'e2', type: 'sell', resourceType: 'energy', price: 1.2, amount: 1000, remainingAmount: 1000, roomName: 'No_ROOM'},
        {_id: 'e3', type: 'sell', resourceType: 'energy', price: 1.3, amount: 1000, remainingAmount: 1000, roomName: ' w14s41 '},
        {_id: 'e4', type: 'buy', resourceType: 'energy', price: 1.0, amount: 1000, remainingAmount: 1000, roomName: 'e10n20'},
      ],
    },
    'energy',
    'shard0',
  );

  assert.deepEqual(
    energyBook.sellOrders.map(order => [order.id, order.roomName, order.isNpc]),
    [
      ['e1', null, false],
      ['e2', null, false],
      ['e3', 'W14S41', false],
    ],
  );
  assert.deepEqual(
    energyBook.buyOrders.map(order => [order.id, order.roomName, order.isNpc]),
    [['e4', 'E10N20', true]],
  );
});

test('normalizeMoneyHistory omits dirty or account-item room names from detail', () => {
  const entries = normalizeMoneyHistory(
    {
      ok: 1,
      list: [
        {
          _id: 'dirty-both',
          date: '2026-12-10T10:00:00.000Z',
          tick: 300,
          type: 'market.buy',
          change: -500,
          balance: 9500,
          market: {
            resourceType: 'energy',
            amount: 100,
            price: 5,
            roomName: 'undefined',
            targetRoomName: 'null',
          },
        },
        {
          _id: 'dirty-one',
          date: '2026-12-09T10:00:00.000Z',
          tick: 200,
          type: 'market.buy',
          change: -500,
          balance: 10000,
          market: {
            resourceType: 'energy',
            amount: 100,
            price: 5,
            roomName: 'undefined',
            targetRoomName: ' w2n2 ',
          },
        },
        {
          _id: 'account-item',
          date: '2026-12-08T10:00:00.000Z',
          tick: 100,
          type: 'market.sell',
          change: 20000,
          balance: 10500,
          market: {
            resourceType: 'pixel',
            amount: 1,
            price: 20000,
            roomName: 'W1N1',
            targetRoomName: 'W2N2',
          },
        },
      ],
    },
    'en',
  );

  assert.equal(entries[0].detail, 'energy × 100 · 5 Cr/u');
  assert.equal(entries[1].detail, 'energy × 100 · 5 Cr/u · W2N2');
  assert.equal(entries[2].detail, 'pixel × 1 · 20,000 Cr/u');
});

test('formatCompactOrExactCreditPrice preserves exact sub-million prices and switches to high-precision compact units at 1M+', () => {
  for (const invalid of [null, undefined, NaN, Infinity, -Infinity]) {
    assert.equal(formatCompactOrExactCreditPrice(invalid, 'en', 'en'), '—');
    assert.equal(formatCompactOrExactCreditPrice(invalid, 'zh-Hans', 'zh'), '—');
  }

  // Below 1,000,000: retain full exact precision (up to 3 decimals)
  assert.equal(formatCompactOrExactCreditPrice(0, 'en', 'en'), '0');
  assert.equal(formatCompactOrExactCreditPrice(0.125, 'en', 'en'), '0.125');
  assert.equal(formatCompactOrExactCreditPrice(15.234, 'en', 'en'), '15.234');
  assert.equal(formatCompactOrExactCreditPrice(999_999.999, 'en', 'en'), '999,999.999');
  assert.equal(formatCompactOrExactCreditPrice(999_999.999, 'zh-Hans', 'zh'), '999,999.999');

  // >= 1,000,000: high-precision compact format under K/M/B ('en') and 万/亿 ('zh') preferences
  assert.equal(formatCompactOrExactCreditPrice(1_000_000, 'zh-Hans', 'en'), '1M');
  assert.equal(formatCompactOrExactCreditPrice(1_000_000, 'en', 'zh'), '100万');
  assert.equal(formatCompactOrExactCreditPrice(11_265_322.994, 'zh-Hans', 'en'), '11.265M');
  assert.equal(formatCompactOrExactCreditPrice(11_265_322.994, 'en', 'zh'), '1126.532万');
  assert.equal(formatCompactOrExactCreditPrice(199_391_051, 'zh-Hans', 'en'), '199.391M');
  assert.equal(formatCompactOrExactCreditPrice(199_391_051, 'en', 'zh'), '1.9939亿');
  assert.equal(formatCompactOrExactCreditPrice(1_234_567_890, 'zh-Hans', 'en'), '1.2346B');
  assert.equal(formatCompactOrExactCreditPrice(1_234_567_890, 'en', 'zh'), '12.3457亿');

  // Auto preference follows locale
  assert.equal(formatCompactOrExactCreditPrice(199_391_051, 'en', 'auto'), '199.391M');
  assert.equal(formatCompactOrExactCreditPrice(199_391_051, 'zh-Hans', 'auto'), '1.9939亿');

  // Negative prices preserve sign across both exact and compact ranges
  assert.equal(formatCompactOrExactCreditPrice(-0.125, 'en', 'en'), '-0.125');
  assert.equal(formatCompactOrExactCreditPrice(-999_999.999, 'zh-Hans', 'zh'), '-999,999.999');
  assert.equal(formatCompactOrExactCreditPrice(-11_265_322.994, 'zh-Hans', 'en'), '-11.265M');
  assert.equal(formatCompactOrExactCreditPrice(-11_265_322.994, 'en', 'zh'), '-1126.532万');
  assert.equal(formatCompactOrExactCreditPrice(-199_391_051, 'en', 'zh'), '-1.9939亿');
  assert.equal(formatCompactOrExactCreditPrice(-1_234_567_890, 'en', 'en'), '-1.2346B');
});

test('resolveHeroPriceFontSize steps down cleanly across formatted price length thresholds', () => {
  assert.equal(resolveHeroPriceFontSize(''), 30);
  assert.equal(resolveHeroPriceFontSize('0'), 30);
  assert.equal(resolveHeroPriceFontSize('123,456.78'), 30); // length 10
  assert.equal(resolveHeroPriceFontSize('1,234,567.8'), 27); // length 11
  assert.equal(resolveHeroPriceFontSize('12,345,678.90'), 27); // length 13
  assert.equal(resolveHeroPriceFontSize('123,456,789.01'), 24); // length 14
  assert.equal(resolveHeroPriceFontSize('187,923,728.006'), 24); // length 15
  assert.equal(resolveHeroPriceFontSize('1,234,567,890.12'), 24); // length 16
  assert.equal(resolveHeroPriceFontSize('1,234,567,890.123'), 21); // length 17
  assert.equal(resolveHeroPriceFontSize('12,345,678,901.234'), 21); // length 18
});

test('normalizeMoneyHistory extracts nested order fee fields, preserves exact balances, and keeps top-level compatibility', () => {
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    const entries = normalizeMoneyHistory(
      {
        ok: 1,
        list: [
          {
            _id: 'fee-create',
            date: '2026-12-15T12:00:00.000Z',
            tick: 78_787_600,
            type: 'market.fee',
            change: -24_800,
            balance: 627_820_830.2,
            market: {
              order: {
                type: 'sell',
                resourceType: 'XUH2O',
                price: 24.8,
                totalAmount: 20_000,
                roomName: ' w14n23 ',
              },
            },
          },
          {
            _id: 'fee-extend',
            date: '2026-12-15T11:00:00.000Z',
            tick: 78_787_590,
            type: 'market.fee',
            change: -6_200,
            balance: 627_845_630.2,
            market: {
              extendOrder: {
                orderId: '65a1b2c3d4e5f6',
                addAmount: 5_000,
              },
            },
          },
          {
            _id: 'fee-reprice',
            date: '2026-12-15T10:00:00.000Z',
            tick: 78_787_580,
            type: 'market.fee',
            change: -4_300,
            balance: 627_851_830.2,
            market: {
              changeOrderPrice: {
                orderId: '65a1b2c3d4e5f6',
                oldPrice: 20.5,
                newPrice: 24.8,
              },
            },
          },
          {
            _id: 'legacy-top',
            date: '2026-12-15T09:00:00.000Z',
            tick: 78_787_570,
            type: 'market.buy',
            change: -218_136,
            balance: 627_856_130.2,
            market: {
              resourceType: 'H',
              amount: 600,
              price: 363.56,
              roomName: 'undefined',
              targetRoomName: 'e43n29',
              dealer: 'Alice',
            },
          },
        ],
      },
      'zh-Hans',
    );

    assert.equal(entries.length, 4);

    // 1. Nested create-order fee
    const createFee = entries[0];
    assert.equal(createFee.id, 'fee-create');
    assert.equal(createFee.feeKind, 'create');
    assert.equal(createFee.orderSide, 'sell');
    assert.equal(createFee.resourceType, 'XUH2O');
    assert.equal(createFee.amount, 20_000);
    assert.equal(createFee.price, 24.8);
    assert.equal(createFee.oldPrice, null);
    assert.equal(createFee.roomName, 'W14N23');
    assert.equal(createFee.targetRoomName, null);
    assert.equal(createFee.orderId, null);
    assert.equal(createFee.formattedBalance, '627,820,830.2');
    assert.equal(createFee.detail, 'XUH2O × 20,000 · 卖单 · 24.8 Cr/个 · W14N23');

    // 2. Nested extendOrder fee
    const extendFee = entries[1];
    assert.equal(extendFee.id, 'fee-extend');
    assert.equal(extendFee.feeKind, 'extend');
    assert.equal(extendFee.orderSide, null);
    assert.equal(extendFee.resourceType, null);
    assert.equal(extendFee.amount, 5_000);
    assert.equal(extendFee.price, null);
    assert.equal(extendFee.orderId, '65a1b2c3d4e5f6');
    assert.equal(extendFee.formattedBalance, '627,845,630.2');
    assert.equal(extendFee.detail, '追量 +5,000 · #d4e5f6');

    // 3. Nested changeOrderPrice fee
    const repriceFee = entries[2];
    assert.equal(repriceFee.id, 'fee-reprice');
    assert.equal(repriceFee.feeKind, 'change_price');
    assert.equal(repriceFee.resourceType, null);
    assert.equal(repriceFee.amount, null);
    assert.equal(repriceFee.oldPrice, 20.5);
    assert.equal(repriceFee.price, 24.8);
    assert.equal(repriceFee.orderId, '65a1b2c3d4e5f6');
    assert.equal(repriceFee.formattedBalance, '627,851,830.2');
    assert.equal(repriceFee.detail, '改价 · 20.5 → 24.8 Cr · #d4e5f6');

    // 4. Legacy top-level market entry + dirty roomName sanitization
    const legacy = entries[3];
    assert.equal(legacy.id, 'legacy-top');
    assert.equal(legacy.feeKind, null);
    assert.equal(legacy.orderSide, null);
    assert.equal(legacy.resourceType, 'H');
    assert.equal(legacy.amount, 600);
    assert.equal(legacy.price, 363.56);
    assert.equal(legacy.roomName, null);
    assert.equal(legacy.targetRoomName, 'E43N29');
    assert.equal(legacy.dealer, 'Alice');
    assert.equal(legacy.formattedBalance, '627,856,130.2');
    assert.equal(legacy.detail, 'H × 600 · 363.56 Cr/个 · E43N29 · 对手 Alice');

    // English locale check for nested fee details
    const enEntries = normalizeMoneyHistory(
      {
        ok: 1,
        list: [
          {
            _id: 'fee-create-en',
            date: '2026-12-15T12:00:00.000Z',
            type: 'market.fee',
            change: -500,
            balance: 627_820_830.2,
            market: {
              order: {
                type: 'buy',
                resourceType: 'pixel',
                price: 20_000,
                totalAmount: 1,
                roomName: 'W1N1',
              },
            },
          },
        ],
      },
      'en',
    );
    assert.equal(enEntries[0].roomName, null);
    assert.equal(enEntries[0].detail, 'pixel × 1 · Buy Order · 20,000 Cr/u');
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('matchesMarketResourceSearch matches resource codes, localized names, and English names across locales', () => {
  assert.equal(getMarketResourceInfo('power', 'zh-Hans').shortName, 'Power');
  assert.equal(getMarketResourceInfo('ops', 'zh-Hans').shortName, 'Ops');
  assert.equal(getMarketResourceInfo('token', 'zh-Hans').shortName, 'Token');
  assert.equal(getMarketResourceInfo('pixel', 'zh-Hans').shortName, 'Pixel');
  assert.equal(getMarketResourceInfo('accessKey', 'zh-Hans').shortName, 'Access Key');

  assert.equal(matchesMarketResourceSearch('power', '', 'zh-Hans'), true);
  assert.equal(matchesMarketResourceSearch('power', 'Power', 'zh-Hans'), true);
  assert.equal(matchesMarketResourceSearch('power', 'power', 'zh-Hans'), true);
  assert.equal(matchesMarketResourceSearch('ops', 'Ops', 'zh-Hans'), true);
  assert.equal(matchesMarketResourceSearch('token', 'Token', 'zh-Hans'), true);
  assert.equal(matchesMarketResourceSearch('token', 'subscription', 'zh-Hans'), true);
  assert.equal(matchesMarketResourceSearch('pixel', 'Pixel', 'zh-Hans'), true);
  assert.equal(matchesMarketResourceSearch('accessKey', 'Access Key', 'zh-Hans'), true);
  assert.equal(matchesMarketResourceSearch('accessKey', 'access key', 'zh-Hans'), true);
  assert.equal(matchesMarketResourceSearch('H', 'hydrogen', 'zh-Hans'), true);
  assert.equal(matchesMarketResourceSearch('H', '氢', 'zh-Hans'), true);
  assert.equal(matchesMarketResourceSearch('energy', '催化剂', 'zh-Hans'), false);
});

test('shouldShowMarketCodeInline suppresses redundant normalized codes and keeps distinct ones', () => {
  assert.equal(shouldShowMarketCodeInline('Access Key', 'accessKey'), false);
  assert.equal(shouldShowMarketCodeInline('Pixel', 'pixel'), false);
  assert.equal(shouldShowMarketCodeInline('Power', 'power'), false);
  assert.equal(shouldShowMarketCodeInline('Utrium Bar', 'utrium_bar'), false);
  assert.equal(shouldShowMarketCodeInline('CPU-Unlock', 'cpuUnlock'), false);

  assert.equal(shouldShowMarketCodeInline('CPU 解锁', 'cpuUnlock'), true);
  assert.equal(shouldShowMarketCodeInline('能量', 'energy'), true);
  assert.equal(shouldShowMarketCodeInline('氢', 'H'), true);
  assert.equal(shouldShowMarketCodeInline('Energy', ''), false);
});

test('normalizeMoneyHistory extracts shard across top-level, market, and order fallbacks and formats detail', () => {
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    const entries = normalizeMoneyHistory(
      {
        ok: 1,
        list: [
          {
            _id: 'top-shard-priority',
            date: '2026-12-16T06:00:00.000Z',
            type: 'market.sell',
            change: 170_900,
            balance: 5_000_000,
            shard: ' shard3 ',
            market: {
              shard: 'shard1',
              resourceType: 'energy',
              amount: 1_000,
              price: 170.9,
              roomName: 'E1N1',
              targetRoomName: 'E2N2',
              order: {
                shard: 'shard0',
              },
            },
          },
          {
            _id: 'market-shard',
            date: '2026-12-16T05:00:00.000Z',
            type: 'market.buy',
            change: -50_000,
            balance: 4_829_100,
            shard: '   ',
            market: {
              shard: 'shard1',
              resourceType: 'U',
              amount: 5_000,
              price: 10,
              roomName: 'E23S11',
              order: {
                shard: 'shard2',
              },
            },
          },
          {
            _id: 'order-shard',
            date: '2026-12-16T04:00:00.000Z',
            type: 'market.fee',
            change: -1_200,
            balance: 4_879_100,
            market: {
              order: {
                shard: 'shard2',
                type: 'buy',
                resourceType: 'H',
                price: 12,
                totalAmount: 2_000,
                roomName: 'W8S4',
              },
            },
          },
          {
            _id: 'top-shard-no-market',
            date: '2026-12-16T03:00:00.000Z',
            type: 'market.sell',
            change: 1_000,
            balance: 4_880_300,
            shard: 'shard0',
          },
          {
            _id: 'blank-shard-no-market',
            date: '2026-12-16T02:00:00.000Z',
            type: 'pixel.generate',
            change: 0,
            balance: 4_879_300,
            shard: '   ',
          },
        ],
      },
      'zh-Hans',
    );

    assert.equal(entries.length, 5);

    assert.equal(entries[0].id, 'top-shard-priority');
    assert.equal(entries[0].shard, 'shard3');
    assert.equal(entries[0].detail, 'shard3 · energy × 1,000 · 170.9 Cr/个 · E1N1 → E2N2');

    assert.equal(entries[1].id, 'market-shard');
    assert.equal(entries[1].shard, 'shard1');
    assert.equal(entries[1].detail, 'shard1 · U × 5,000 · 10 Cr/个 · E23S11');

    assert.equal(entries[2].id, 'order-shard');
    assert.equal(entries[2].shard, 'shard2');
    assert.equal(entries[2].detail, 'shard2 · H × 2,000 · 买单 · 12 Cr/个 · W8S4');

    assert.equal(entries[3].id, 'top-shard-no-market');
    assert.equal(entries[3].shard, 'shard0');
    assert.equal(entries[3].detail, 'shard0');

    assert.equal(entries[4].id, 'blank-shard-no-market');
    assert.equal(entries[4].shard, null);
    assert.equal(entries[4].detail, null);

    const feeSubEntries = normalizeMoneyHistory(
      {
        ok: 1,
        list: [
          {
            _id: 'extend-shard',
            date: '2026-12-16T01:30:00.000Z',
            type: 'market.fee',
            change: -500,
            balance: 4_878_800,
            market: {
              extendOrder: {
                shard: ' shard2 ',
                orderId: 'ord_extend_1',
                addAmount: 100,
              },
            },
          },
          {
            _id: 'change-price-shard',
            date: '2026-12-16T01:00:00.000Z',
            type: 'market.fee',
            change: -300,
            balance: 4_878_500,
            market: {
              changeOrderPrice: {
                shard: ' shard3 ',
                orderId: 'ord_price_1',
                oldPrice: 10,
                newPrice: 12,
              },
            },
          },
          {
            _id: 'extend-over-change-price',
            date: '2026-12-16T00:30:00.000Z',
            type: 'market.fee',
            change: -200,
            balance: 4_878_300,
            market: {
              order: {
                shard: '   ',
              },
              extendOrder: {
                shard: 'shard1',
              },
              changeOrderPrice: {
                shard: 'shard3',
              },
            },
          },
        ],
      },
      'zh-Hans',
    );
    assert.equal(feeSubEntries[0].id, 'extend-shard');
    assert.equal(feeSubEntries[0].shard, 'shard2');
    assert.equal(feeSubEntries[1].id, 'change-price-shard');
    assert.equal(feeSubEntries[1].shard, 'shard3');
    assert.equal(feeSubEntries[2].id, 'extend-over-change-price');
    assert.equal(feeSubEntries[2].shard, 'shard1');
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('resolveMoneyHistoryRoomShard avoids silent active-shard fallback on multi-shard servers', () => {
  assert.equal(
    resolveMoneyHistoryRoomShard(' shard3 ', {
      fallbackShard: 'shard0',
      hasMultipleShards: true,
    }),
    'shard3',
  );
  assert.equal(
    resolveMoneyHistoryRoomShard('shard2', {
      fallbackShard: 'shard0',
      hasMultipleShards: false,
    }),
    'shard2',
  );
  assert.equal(
    resolveMoneyHistoryRoomShard('   ', {
      fallbackShard: ' shard0 ',
      hasMultipleShards: false,
    }),
    'shard0',
  );
  assert.equal(
    resolveMoneyHistoryRoomShard(null, {
      fallbackShard: 'shard1',
      hasMultipleShards: false,
    }),
    'shard1',
  );
  assert.equal(
    resolveMoneyHistoryRoomShard(undefined, {
      fallbackShard: 'shard0',
      hasMultipleShards: true,
    }),
    null,
  );
  assert.equal(
    resolveMoneyHistoryRoomShard('   ', {
      fallbackShard: 'shard0',
      hasMultipleShards: true,
    }),
    null,
  );
  assert.equal(
    resolveMoneyHistoryRoomShard(null, {
      fallbackShard: '   ',
      hasMultipleShards: false,
    }),
    null,
  );
  assert.equal(
    resolveMoneyHistoryRoomShard(undefined, {
      hasMultipleShards: false,
    }),
    null,
  );
});

test('formatOrdersCountLabel handles English singular/plural and keeps Chinese count uniform', () => {
  assert.equal(formatOrdersCountLabel(0, 'en'), '0 orders');
  assert.equal(formatOrdersCountLabel(1, 'en'), '1 order');
  assert.equal(formatOrdersCountLabel(2, 'en'), '2 orders');
  assert.equal(formatOrdersCountLabel(12, 'en'), '12 orders');
  assert.equal(formatOrdersCountLabel(-1, 'en'), '0 orders');
  assert.equal(formatOrdersCountLabel(Number.NaN, 'en'), '0 orders');

  assert.equal(formatOrdersCountLabel(0, 'zh-Hans'), '0 笔挂单');
  assert.equal(formatOrdersCountLabel(1, 'zh-Hans'), '1 笔挂单');
  assert.equal(formatOrdersCountLabel(5, 'zh-Hans'), '5 笔挂单');
});

test('resolveAccountResourceOwnedCount handles positive, zero, unloaded, season, and non-account resources', () => {
  const resources = {pixel: 200, cpuUnlock: 0, accessKey: 2};

  assert.equal(
    resolveAccountResourceOwnedCount({resourceType: 'pixel', accountResources: resources}),
    200,
  );
  assert.equal(
    resolveAccountResourceOwnedCount({resourceType: ' pixel ', accountResources: resources}),
    200,
  );
  assert.equal(
    resolveAccountResourceOwnedCount({resourceType: 'cpuUnlock', accountResources: resources}),
    0,
  );
  assert.equal(
    resolveAccountResourceOwnedCount({resourceType: 'accessKey', accountResources: resources}),
    2,
  );
  // Loaded resources map omitting a key means the account holds 0 of it.
  assert.equal(
    resolveAccountResourceOwnedCount({resourceType: 'token', accountResources: resources}),
    0,
  );
  assert.equal(
    resolveAccountResourceOwnedCount({resourceType: 'pixel', accountResources: {}}),
    0,
  );
  // Invalid negative / non-finite values fall back safely to 0 when the map is loaded.
  assert.equal(
    resolveAccountResourceOwnedCount({
      resourceType: 'pixel',
      accountResources: {pixel: -3},
    }),
    0,
  );
  assert.equal(
    resolveAccountResourceOwnedCount({
      resourceType: 'pixel',
      accountResources: {pixel: Number.NaN},
    }),
    0,
  );
  // Unloaded overview resources must never produce a fake 0.
  assert.equal(
    resolveAccountResourceOwnedCount({resourceType: 'pixel', accountResources: undefined}),
    null,
  );
  assert.equal(
    resolveAccountResourceOwnedCount({resourceType: 'pixel', accountResources: null}),
    null,
  );
  // Season shards / servers hide account items.
  assert.equal(
    resolveAccountResourceOwnedCount({
      resourceType: 'pixel',
      accountResources: resources,
      isSeason: true,
    }),
    null,
  );
  // Non-account resources must never read from account.resources.
  assert.equal(
    resolveAccountResourceOwnedCount({
      resourceType: 'energy',
      accountResources: {...resources, energy: 999},
    }),
    null,
  );
  assert.equal(
    resolveAccountResourceOwnedCount({resourceType: 'XLH2O', accountResources: resources}),
    null,
  );
  assert.equal(
    resolveAccountResourceOwnedCount({resourceType: '', accountResources: resources}),
    null,
  );
});

test('resolveResourceDetailHeldAmount prefers route param and falls back to account resources', () => {
  const resources = {pixel: 12, cpuUnlock: 0};

  // Explicit route param always wins over accountResources.
  assert.equal(
    resolveResourceDetailHeldAmount({
      rawAmount: '15',
      resourceType: 'pixel',
      accountResources: resources,
    }),
    15,
  );
  assert.equal(
    resolveResourceDetailHeldAmount({
      rawAmount: '0',
      resourceType: 'pixel',
      accountResources: resources,
    }),
    0,
  );
  assert.equal(
    resolveResourceDetailHeldAmount({
      rawAmount: '5000',
      resourceType: 'energy',
      accountResources: resources,
    }),
    5000,
  );
  // Missing / blank / invalid route param falls back for non-season account items.
  assert.equal(
    resolveResourceDetailHeldAmount({
      rawAmount: undefined,
      resourceType: 'pixel',
      accountResources: resources,
    }),
    12,
  );
  assert.equal(
    resolveResourceDetailHeldAmount({
      rawAmount: '   ',
      resourceType: 'cpuUnlock',
      accountResources: resources,
    }),
    0,
  );
  assert.equal(
    resolveResourceDetailHeldAmount({
      rawAmount: 'invalid',
      resourceType: 'accessKey',
      accountResources: resources,
    }),
    0,
  );
  assert.equal(
    resolveResourceDetailHeldAmount({
      rawAmount: '-5',
      resourceType: 'pixel',
      accountResources: resources,
    }),
    12,
  );
  // No fallback when unloaded, season, or non-account resource.
  assert.equal(
    resolveResourceDetailHeldAmount({
      rawAmount: undefined,
      resourceType: 'pixel',
      accountResources: undefined,
    }),
    null,
  );
  assert.equal(
    resolveResourceDetailHeldAmount({
      rawAmount: undefined,
      resourceType: 'pixel',
      accountResources: resources,
      isSeason: true,
    }),
    null,
  );
  assert.equal(
    resolveResourceDetailHeldAmount({
      rawAmount: undefined,
      resourceType: 'energy',
      accountResources: {...resources, energy: 100},
    }),
    null,
  );
});

test('formatMarketOwnedLabel formats integer counts in both locales and scopes', () => {
  assert.equal(formatMarketOwnedLabel(0, 'en', 'market'), 'Owned 0');
  assert.equal(formatMarketOwnedLabel(12, 'en', 'market'), 'Owned 12');
  assert.equal(formatMarketOwnedLabel(1234, 'en', 'orderBook'), 'Owned 1,234');
  assert.equal(formatMarketOwnedLabel(12.9, 'en', 'market'), 'Owned 12');
  assert.equal(formatMarketOwnedLabel(-4, 'en', 'market'), 'Owned 0');
  assert.equal(formatMarketOwnedLabel(Number.NaN, 'en', 'orderBook'), 'Owned 0');

  assert.equal(formatMarketOwnedLabel(0, 'zh-Hans', 'market'), '持有 0');
  assert.equal(formatMarketOwnedLabel(12, 'zh-Hans', 'market'), '持有 12');
  assert.equal(formatMarketOwnedLabel(1234, 'zh-Hans', 'orderBook'), '持有 1,234');
});

test('formatMarketCatalogSubtitle integrates owned counts cleanly across sources and locales', () => {
  // Account resource with no recent trades omits "No recent trades" redundancy.
  assert.equal(
    formatMarketCatalogSubtitle({
      indexSource: 'none',
      categoryLabel: 'Account',
      showCategory: true,
      orderCount: 0,
      buyingCount: null,
      sellingCount: null,
      ownedCount: 12,
      locale: 'en',
    }),
    'Account · Owned 12',
  );
  assert.equal(
    formatMarketCatalogSubtitle({
      indexSource: 'none',
      categoryLabel: 'Account',
      showCategory: false,
      orderCount: 0,
      buyingCount: null,
      sellingCount: null,
      ownedCount: 0,
      locale: 'en',
    }),
    'Owned 0',
  );
  assert.equal(
    formatMarketCatalogSubtitle({
      indexSource: 'none',
      categoryLabel: '账号',
      showCategory: true,
      orderCount: 0,
      buyingCount: null,
      sellingCount: null,
      ownedCount: 12,
      locale: 'zh-Hans',
    }),
    '账号 · 持有 12',
  );

  // Account resource with order counts / MMO volume / private server split.
  assert.equal(
    formatMarketCatalogSubtitle({
      indexSource: 'count',
      categoryLabel: 'Account',
      showCategory: true,
      orderCount: 28,
      buyingCount: null,
      sellingCount: null,
      ownedCount: 12,
      locale: 'en',
    }),
    'Account · Owned 12 · 28 orders',
  );
  assert.equal(
    formatMarketCatalogSubtitle({
      indexSource: 'count',
      categoryLabel: '账号',
      showCategory: false,
      orderCount: 28,
      buyingCount: null,
      sellingCount: null,
      ownedCount: 12,
      locale: 'zh-Hans',
    }),
    '持有 12 · 28 笔挂单',
  );
  assert.equal(
    formatMarketCatalogSubtitle({
      indexSource: 'mmo',
      categoryLabel: 'Account',
      showCategory: false,
      volumeText: '4.2K',
      orderCount: 4200,
      buyingCount: null,
      sellingCount: null,
      ownedCount: 0,
      locale: 'en',
    }),
    'Owned 0 · 14d Vol 4.2K',
  );
  assert.equal(
    formatMarketCatalogSubtitle({
      indexSource: 'pserver',
      categoryLabel: 'Account',
      showCategory: true,
      orderCount: 10,
      buyingCount: 4,
      sellingCount: 6,
      ownedCount: 2,
      locale: 'en',
    }),
    'Account · Owned 2 · 10 orders (Buy 4 / Sell 6)',
  );

  // When ownedCount is null, existing subtitle wording is preserved unchanged.
  assert.equal(
    formatMarketCatalogSubtitle({
      indexSource: 'none',
      categoryLabel: 'Account',
      showCategory: true,
      orderCount: 0,
      buyingCount: null,
      sellingCount: null,
      ownedCount: null,
      locale: 'en',
    }),
    'Account · No recent trades',
  );
  assert.equal(
    formatMarketCatalogSubtitle({
      indexSource: 'mmo',
      categoryLabel: 'Base',
      showCategory: true,
      volumeText: '12.5M',
      orderCount: 12_500_000,
      buyingCount: null,
      sellingCount: null,
      ownedCount: null,
      locale: 'en',
    }),
    'Base · 14d Vol 12.5M',
  );
  assert.equal(
    formatMarketCatalogSubtitle({
      indexSource: 'pserver',
      categoryLabel: '基础',
      showCategory: false,
      orderCount: 20,
      buyingCount: 8,
      sellingCount: 12,
      ownedCount: null,
      locale: 'zh-Hans',
    }),
    '20 笔挂单（买 8 / 卖 12）',
  );
});

test('normalizeMoneyHistory extracts owner, npc, refund feeKind, and orderId fallback chain', () => {
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    const entries = normalizeMoneyHistory(
      {
        ok: 1,
        list: [
          {
            _id: 'refund-with-order-id',
            date: '2026-12-18T10:00:00.000Z',
            tick: 75_000_100,
            shard: 'shard2',
            type: 'market.fee',
            change: 12_400.5,
            balance: 2_299_552_368.44,
            market: {
              owner: ' 5de525aa1122334455667788 ',
              npc: false,
              order: {
                orderId: 'ord_from_nested_order',
                type: 'buy',
                resourceType: 'XLH2O',
                price: 18.25,
                remainingAmount: 4_000,
                roomName: 'w12n34',
              },
            },
          },
          {
            _id: 'create-with-both-amounts',
            date: '2026-12-18T09:00:00.000Z',
            tick: 75_000_090,
            type: 'market.fee',
            change: -5_000,
            balance: 2_299_539_967.94,
            market: {
              orderId: 'ord_from_market_root',
              order: {
                orderId: 'ord_should_not_win',
                type: 'sell',
                resourceType: 'XUH2O',
                price: 25,
                totalAmount: 10_000,
                remainingAmount: 10_000,
                roomName: 'E1N2',
              },
            },
          },
          {
            _id: 'npc-trade-entry',
            date: '2026-12-18T08:00:00.000Z',
            tick: 75_000_080,
            type: 'market.sell',
            change: 1_095_701_450.14,
            balance: 2_299_544_967.94,
            market: {
              npc: true,
              resourceType: 'pixel',
              amount: 23_574,
              price: 46_479.233483,
              roomName: 'No_ROOM',
              targetRoomName: 'W50S30',
            },
          },
          {
            _id: 'truthy-non-bool-npc',
            date: '2026-12-18T07:00:00.000Z',
            tick: 75_000_070,
            type: 'market.buy',
            change: -100,
            balance: 1_203_843_517.8,
            market: {
              owner: '   ',
              dealer: 'dealer_abc',
              npc: 'true' as unknown as boolean,
              extendOrder: {orderId: 'ord_from_extend', addAmount: 100},
            },
          },
        ],
      },
      'zh-Hans',
    );

    const refund = entries[0];
    assert.equal(refund.feeKind, 'refund');
    assert.equal(refund.amount, 4_000);
    assert.equal(refund.owner, '5de525aa1122334455667788');
    assert.equal(refund.dealer, null);
    assert.equal(refund.npc, false);
    assert.equal(refund.orderId, 'ord_from_nested_order');
    assert.equal(refund.orderSide, 'buy');
    assert.equal(refund.roomName, 'W12N34');
    assert.equal(refund.formattedBalance, '2,299,552,368.44');

    const refundNoResource = normalizeMoneyHistory(
      {
        list: [
          {
            _id: 'refund-no-res',
            date: '2026-12-18T10:30:00.000Z',
            type: 'market.fee',
            change: 1_000,
            balance: 10_000,
            market: {order: {type: 'sell', remainingAmount: 2_500, orderId: 'ord_999888'}},
          },
        ],
      },
      'zh-Hans',
    )[0];
    assert.equal(refundNoResource.feeKind, 'refund');
    assert.equal(refundNoResource.amount, 2_500);
    assert.equal(refundNoResource.orderId, 'ord_999888');
    assert.equal(refundNoResource.detail, '退还手续费 · 卖单 · #999888');

    const createBoth = entries[1];
    assert.equal(createBoth.feeKind, 'create');
    assert.equal(createBoth.amount, 10_000);
    assert.equal(createBoth.orderId, 'ord_from_market_root');

    const npcTrade = entries[2];
    assert.equal(npcTrade.npc, true);
    assert.equal(npcTrade.owner, null);
    assert.equal(npcTrade.roomName, null);
    assert.equal(npcTrade.targetRoomName, null); // account resource strips rooms
    assert.equal(npcTrade.price, 46_479.233483);

    const nonBoolNpc = entries[3];
    assert.equal(nonBoolNpc.npc, false);
    assert.equal(nonBoolNpc.owner, null);
    assert.equal(nonBoolNpc.dealer, 'dealer_abc');
    assert.equal(nonBoolNpc.orderId, 'ord_from_extend');
    assert.equal(nonBoolNpc.feeKind, 'extend');

    // Full precision unit price formatting avoids misleading rounding discrepancy
    assert.equal(formatMoneyHistoryUnitPrice(46_479.233483, 'en'), '46,479.233483');
    assert.equal(formatMoneyHistoryUnitPrice(24.8, 'en'), '24.8');
    assert.equal(formatMoneyHistoryUnitPrice(0.000125, 'en'), '0.000125');
    assert.equal(formatMoneyHistoryUnitPrice(null, 'en'), '—');

    // Demo money history covers refund, owner/dealer, npc, and orderId
    const demoPage0 = createDemoMoneyHistory(0).entries;
    assert.ok(demoPage0.some(e => e.feeKind === 'refund'));
    assert.ok(demoPage0.some(e => e.npc === true));
    assert.ok(demoPage0.some(e => Boolean(e.owner)));
    assert.ok(demoPage0.some(e => Boolean(e.dealer)));
    assert.ok(demoPage0.some(e => Boolean(e.orderId)));
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('resolveMoneyHistoryCounterparty identifies foreign players, real NPC trades, and excludes self or fee entries', () => {
  const selfId = 'self_user_id';

  assert.deepEqual(
    resolveMoneyHistoryCounterparty(
      {type: 'market.buy', feeKind: null, owner: 'other_owner', dealer: selfId, npc: false},
      selfId,
    ),
    {kind: 'player', userId: 'other_owner'},
  );

  assert.deepEqual(
    resolveMoneyHistoryCounterparty(
      {type: 'market.sell', feeKind: null, owner: selfId, dealer: 'other_dealer', npc: false},
      selfId,
    ),
    {kind: 'player', userId: 'other_dealer'},
  );

  // Real NPC trade: owner is empty, dealer is current user, npc is true
  assert.deepEqual(
    resolveMoneyHistoryCounterparty(
      {type: 'market.buy', feeKind: null, owner: null, dealer: selfId, npc: true},
      selfId,
    ),
    {kind: 'npc'},
  );

  // Both empty with npc true
  assert.deepEqual(
    resolveMoneyHistoryCounterparty(
      {type: 'market.sell', feeKind: null, owner: null, dealer: null, npc: true},
      selfId,
    ),
    {kind: 'npc'},
  );

  // Self-only non-NPC trade
  assert.deepEqual(
    resolveMoneyHistoryCounterparty(
      {type: 'market.sell', feeKind: null, owner: selfId, dealer: selfId, npc: false},
      selfId,
    ),
    {kind: 'none'},
  );

  // Fee / refund entries never label NPC as counterparty when no foreign player exists
  assert.deepEqual(
    resolveMoneyHistoryCounterparty(
      {type: 'market.fee', feeKind: 'create', owner: null, dealer: null, npc: true},
      selfId,
    ),
    {kind: 'none'},
  );
  assert.deepEqual(
    resolveMoneyHistoryCounterparty(
      {type: 'market.fee', feeKind: 'refund', owner: selfId, dealer: null, npc: false},
      selfId,
    ),
    {kind: 'none'},
  );

  // Demo directory exact lookup resolves seeded players & self, returns null for unknown IDs
  assert.equal(lookupDemoPlayerDirectoryEntry('demo_p_09')?.username, 'NovaRelay');
  assert.equal(lookupDemoPlayerDirectoryEntry('demo_user_001')?.username, 'DemoCommander');
  assert.equal(lookupDemoPlayerDirectoryEntry('nonexistent_user_id'), null);
});

test('formatMoneyHistoryDetailResourceName avoids double parentheses across en and zh-Hans', () => {
  const cases: Array<{code: string; locale: 'en' | 'zh-Hans'; expected: string}> = [
    {code: 'O', locale: 'zh-Hans', expected: '氧 (Oxygen)'},
    {code: 'O', locale: 'en', expected: 'Oxygen (O)'},
    {code: 'H', locale: 'zh-Hans', expected: '氢 (Hydrogen)'},
    {code: 'H', locale: 'en', expected: 'Hydrogen (H)'},
    {code: 'alloy', locale: 'zh-Hans', expected: '合金 (Alloy)'},
    {code: 'alloy', locale: 'en', expected: 'Alloy'},
    {code: 'XLH2O', locale: 'zh-Hans', expected: 'T3 建造/维修强化 (XLH2O)'},
    {code: 'XLH2O', locale: 'en', expected: 'T3 Build/Repair Boost (XLH2O)'},
    {code: 'pixel', locale: 'zh-Hans', expected: 'Pixel'},
    {code: 'pixel', locale: 'en', expected: 'Pixel'},
    {code: 'cpuUnlock', locale: 'zh-Hans', expected: 'CPU 解锁卡 (cpuUnlock)'},
    {code: 'cpuUnlock', locale: 'en', expected: 'CPU Unlock'},
    {code: 'energy', locale: 'zh-Hans', expected: '能量 (energy)'},
    {code: 'energy', locale: 'en', expected: 'Energy'},
  ];

  for (const {code, locale, expected} of cases) {
    const info = getMarketResourceInfo(code, locale);
    const showCodeInline = shouldShowMarketCodeInline(info.shortName, code);
    assert.equal(
      formatMoneyHistoryDetailResourceName(info, showCodeInline),
      expected,
      `${locale}:${code}`,
    );
  }

  // Case-insensitive suffix check for custom labels ending with (CODE)
  assert.equal(
    formatMoneyHistoryDetailResourceName({code: 'alloy', name: 'Alloy (ALLOY)', shortName: 'Alloy'}, true),
    'Alloy (ALLOY)',
  );

  // Invariant: no glossary resource in either locale ever renders multiple parenthesized groups
  for (const locale of ['en', 'zh-Hans'] as const) {
    for (const code of Object.keys(glossaryResources)) {
      const info = getMarketResourceInfo(code, locale);
      const showCodeInline = shouldShowMarketCodeInline(info.shortName, code);
      const formatted = formatMoneyHistoryDetailResourceName(info, showCodeInline);
      const openCount = (formatted.match(/[（(]/g) ?? []).length;
      assert.ok(openCount <= 1, `Duplicate parentheses in ${locale}:${code} -> ${formatted}`);
    }
  }

  // Compact tail formatter
  assert.equal(formatMoneyHistoryShortId('67a1b2c3d4e5f67890243cfd'), '#243cfd');
  assert.equal(formatMoneyHistoryShortId('abc123'), '#abc123');
  assert.equal(formatMoneyHistoryShortId('xy'), '#xy');
  assert.equal(formatMoneyHistoryShortId('   '), null);
  assert.equal(formatMoneyHistoryShortId(null), null);
});

test('groupMoneyHistoryByDate groups consecutive days with localized headers and preserves order', () => {
  const fixedOffsetParts = (offsetHours: number) => (date: Date) => {
    const shifted = new Date(date.getTime() + offsetHours * 3_600_000);
    return {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
    };
  };

  assert.deepEqual(groupMoneyHistoryByDate([]), []);

  const makeEntry = (id: string, date: string, timestamp = 0) =>
    normalizeMoneyHistory([{_id: id, date, type: 'market.sell', change: 100, balance: 1000}], 'zh-Hans').map(
      entry => ({...entry, timestamp: entry.timestamp || timestamp}),
    )[0];

  const nowMs = Date.parse('2026-12-19T13:00:00.000Z'); // 21:00 CST (+8)
  const entries = [
    makeEntry('today-1', '2026-12-19T12:14:00.000Z'),
    makeEntry('today-2', '2026-12-19T08:05:00.000Z'),
    makeEntry('yesterday-1', '2026-12-18T15:30:00.000Z'),
    makeEntry('same-year-1', '2026-12-15T01:00:00.000Z'),
    makeEntry('prev-year-1', '2025-07-10T06:00:00.000Z'),
  ];

  // zh-Hans labels in UTC+8
  const zhGrouped = groupMoneyHistoryByDate(entries, {
    nowMs,
    locale: 'zh-Hans',
    getDateParts: fixedOffsetParts(8),
  });
  assert.deepEqual(
    zhGrouped.map(item =>
      item.kind === 'header'
        ? {kind: item.kind, label: item.label, groupKind: item.groupKind}
        : {kind: item.kind, id: item.entry.id, isFirst: item.isFirst, isLast: item.isLast},
    ),
    [
      {kind: 'header', label: '今天 · 12-19', groupKind: 'today'},
      {kind: 'row', id: 'today-1', isFirst: true, isLast: false},
      {kind: 'row', id: 'today-2', isFirst: false, isLast: true},
      {kind: 'header', label: '昨天 · 12-18', groupKind: 'yesterday'},
      {kind: 'row', id: 'yesterday-1', isFirst: true, isLast: true},
      {kind: 'header', label: '12-15', groupKind: 'sameYear'},
      {kind: 'row', id: 'same-year-1', isFirst: true, isLast: true},
      {kind: 'header', label: '2025-07-10', groupKind: 'otherYear'},
      {kind: 'row', id: 'prev-year-1', isFirst: true, isLast: true},
    ],
  );

  // en labels in UTC+8
  const enGrouped = groupMoneyHistoryByDate(entries, {
    nowMs,
    locale: 'en',
    getDateParts: fixedOffsetParts(8),
  });
  assert.deepEqual(
    enGrouped.filter(item => item.kind === 'header').map(item => item.label),
    ['Today · Dec 19', 'Yesterday · Dec 18', 'Dec 15', 'Jul 10, 2025'],
  );

  // Cross-timezone flip: 2026-12-18T20:00:00Z is Dec 19 in UTC+8 but Dec 18 in UTC-5
  const boundaryEntry = makeEntry('tz-edge', '2026-12-18T20:00:00.000Z');
  const utcPlus8 = groupMoneyHistoryByDate([boundaryEntry], {
    nowMs,
    locale: 'zh-Hans',
    getDateParts: fixedOffsetParts(8),
  });
  assert.equal(utcPlus8[0].kind === 'header' ? utcPlus8[0].label : '', '今天 · 12-19');

  const utcMinus5 = groupMoneyHistoryByDate([boundaryEntry], {
    nowMs,
    locale: 'en',
    getDateParts: fixedOffsetParts(-5),
  });
  assert.equal(utcMinus5[0].kind === 'header' ? utcMinus5[0].label : '', 'Yesterday · Dec 18');

  // Preserves non-monotonic descending input order without re-sorting
  const outOfOrder = [
    makeEntry('a', '2026-12-15T10:00:00.000Z'),
    makeEntry('b', '2026-12-19T10:00:00.000Z'),
    makeEntry('c', '2026-12-15T09:00:00.000Z'),
  ];
  const preserved = groupMoneyHistoryByDate(outOfOrder, {
    nowMs,
    locale: 'zh-Hans',
    getDateParts: fixedOffsetParts(0),
  });
  assert.deepEqual(
    preserved.filter(i => i.kind === 'row').map(i => i.entry.id),
    ['a', 'b', 'c'],
  );
  const headerKeys = preserved.filter(i => i.kind === 'header').map(i => i.key);
  assert.equal(new Set(headerKeys).size, 3);

  // Parses numeric timestamp strings and invalid fallback dates safely
  const tsEntry = {
    ...makeEntry('ts-num', ''),
    date: String(Date.parse('2026-12-19T04:00:00.000Z')),
    timestamp: 0,
  };
  assert.equal(parseMoneyHistoryDate(tsEntry)?.toISOString(), '2026-12-19T04:00:00.000Z');
  const unknownGrouped = groupMoneyHistoryByDate(
    [{...makeEntry('bad', ''), date: 'not-a-date', timestamp: 0}],
    {nowMs, locale: 'zh-Hans', getDateParts: fixedOffsetParts(0)},
  );
  assert.equal(unknownGrouped[0].kind === 'header' ? unknownGrouped[0].label : '', '—');
});

test('formatMoneyHistoryRowUnitPrice formats regular, compact, and change_price entries without @', () => {
  assert.equal(
    formatMoneyHistoryRowUnitPrice({feeKind: null, oldPrice: null, price: 1817.8}, 'zh-Hans', 'zh'),
    '1,817.8 Cr/个',
  );
  assert.equal(
    formatMoneyHistoryRowUnitPrice({feeKind: null, oldPrice: null, price: 1817.8}, 'en', 'en'),
    '1,817.8 Cr/u',
  );
  assert.equal(
    formatMoneyHistoryRowUnitPrice({feeKind: null, oldPrice: null, price: 6_624_196.85}, 'zh-Hans', 'zh'),
    '662.42万 Cr/个',
  );
  assert.equal(
    formatMoneyHistoryRowUnitPrice({feeKind: null, oldPrice: null, price: 6_624_196.85}, 'en', 'en'),
    '6.62M Cr/u',
  );
  assert.equal(
    formatMoneyHistoryRowUnitPrice({feeKind: 'change_price', oldPrice: 590, price: 607.55}, 'zh-Hans', 'zh'),
    '590 → 607.55 Cr',
  );
  assert.equal(
    formatMoneyHistoryRowUnitPrice({feeKind: 'change_price', oldPrice: 590, price: 607.55}, 'en', 'en'),
    '590 → 607.55 Cr',
  );
  assert.equal(
    formatMoneyHistoryRowUnitPrice({feeKind: 'extend', oldPrice: null, price: null}, 'zh-Hans', 'zh'),
    null,
  );
  assert.equal(
    formatMoneyHistoryRowUnitPrice({feeKind: 'change_price', oldPrice: null, price: 12}, 'zh-Hans', 'zh'),
    '12 Cr/个',
  );
});

test('formatMoneyHistoryFullDateTime formats local timestamps and handles invalid dates', () => {
  const sample = new Date(2026, 11, 19, 9, 5, 4);
  assert.equal(
    formatMoneyHistoryFullDateTime({date: sample.toISOString(), timestamp: sample.getTime()}),
    '2026-12-19 09:05:04',
  );
  assert.equal(
    formatMoneyHistoryFullDateTime({date: String(sample.getTime()), timestamp: 0}),
    '2026-12-19 09:05:04',
  );
  assert.equal(formatMoneyHistoryFullDateTime({date: '', timestamp: 0}), '—');
});

test('formatMoneyHistoryDetailMeta joins present parts and skips NPC on fee/refund entries', () => {
  const sample = new Date(2026, 11, 19, 21, 6, 42);
  const iso = sample.toISOString();

  assert.equal(
    formatMoneyHistoryDetailMeta(
      {
        type: 'market.buy',
        typeLabel: '市场买入',
        feeKind: null,
        npc: true,
        shard: 'shard2',
        date: iso,
        timestamp: sample.getTime(),
      },
      'zh-Hans',
    ),
    '市场买入 · NPC · shard2 · 21:06',
  );

  assert.equal(
    formatMoneyHistoryDetailMeta(
      {
        type: 'market.sell',
        typeLabel: 'Market Sell',
        feeKind: null,
        npc: false,
        shard: null,
        date: iso,
        timestamp: sample.getTime(),
      },
      'en',
    ),
    'Market Sell · 21:06',
  );

  assert.equal(
    formatMoneyHistoryDetailMeta(
      {
        type: 'market.fee',
        typeLabel: '挂单手续费',
        feeKind: 'create',
        npc: true,
        shard: 'shard2',
        date: '',
        timestamp: 0,
      },
      'zh-Hans',
    ),
    '挂单手续费 · shard2',
  );
});

test('resolveMoneyHistoryDetailParties keeps only counterparties and assigns myRoomName by scenario', () => {
  const selfId = '5dac32ae8cf7c431637c7567';
  const otherId = '5de39acd58c184751e9294d3';

  // Player trade where self is Owner and counterparty is Dealer
  assert.deepEqual(
    resolveMoneyHistoryDetailParties(
      {
        type: 'market.sell',
        feeKind: null,
        owner: selfId,
        dealer: otherId,
        npc: false,
        roomName: 'E45N33',
        targetRoomName: 'E49N19',
      },
      selfId,
    ),
    {
      counterparties: [{kind: 'player', role: 'Dealer', userId: otherId, roomName: 'E49N19'}],
      myRoomName: 'E45N33',
      myRoomRole: 'trade',
    },
  );

  // Player trade where counterparty is Owner and self is Dealer
  assert.deepEqual(
    resolveMoneyHistoryDetailParties(
      {
        type: 'market.buy',
        feeKind: null,
        owner: otherId,
        dealer: selfId,
        npc: false,
        roomName: 'W15N22',
        targetRoomName: 'W21N4',
      },
      selfId,
    ),
    {
      counterparties: [{kind: 'player', role: 'Owner', userId: otherId, roomName: 'W15N22'}],
      myRoomName: 'W21N4',
      myRoomRole: 'trade',
    },
  );

  // Live NPC trade shape (owner null, dealer self, npc true)
  assert.deepEqual(
    resolveMoneyHistoryDetailParties(
      {
        type: 'market.buy',
        feeKind: null,
        owner: null,
        dealer: selfId,
        npc: true,
        roomName: 'W20N20',
        targetRoomName: 'E43N31',
      },
      selfId,
    ),
    {
      counterparties: [{kind: 'npc', role: 'Owner', roomName: 'W20N20'}],
      myRoomName: 'E43N31',
      myRoomRole: 'trade',
    },
  );

  // Demo NPC trade shape (owner null, dealer null, npc true)
  assert.deepEqual(
    resolveMoneyHistoryDetailParties(
      {
        type: 'market.buy',
        feeKind: null,
        owner: null,
        dealer: null,
        npc: true,
        roomName: 'W10N20',
        targetRoomName: 'W14N23',
      },
      selfId,
    ),
    {
      counterparties: [{kind: 'npc', role: 'Owner', roomName: 'W10N20'}],
      myRoomName: 'W14N23',
      myRoomRole: 'trade',
    },
  );

  // Reverse NPC trade (self is owner, dealer null, npc true)
  assert.deepEqual(
    resolveMoneyHistoryDetailParties(
      {
        type: 'market.sell',
        feeKind: null,
        owner: selfId,
        dealer: null,
        npc: true,
        roomName: 'E43N31',
        targetRoomName: 'W20N20',
      },
      selfId,
    ),
    {
      counterparties: [{kind: 'npc', role: 'Dealer', roomName: 'W20N20'}],
      myRoomName: 'E43N31',
      myRoomRole: 'trade',
    },
  );

  // Fee entry with room only
  assert.deepEqual(
    resolveMoneyHistoryDetailParties(
      {
        type: 'market.fee',
        feeKind: 'create',
        owner: null,
        dealer: null,
        npc: true,
        roomName: 'E43N29',
        targetRoomName: null,
      },
      selfId,
    ),
    {
      counterparties: [],
      myRoomName: 'E43N29',
      myRoomRole: 'fee',
    },
  );

  // Refund entry with room only
  assert.deepEqual(
    resolveMoneyHistoryDetailParties(
      {
        type: 'market.fee',
        feeKind: 'refund',
        owner: null,
        dealer: null,
        npc: false,
        roomName: 'E23S11',
        targetRoomName: null,
      },
      selfId,
    ),
    {
      counterparties: [],
      myRoomName: 'E23S11',
      myRoomRole: 'refund',
    },
  );

  // Change-price fee with no rooms
  assert.deepEqual(
    resolveMoneyHistoryDetailParties(
      {
        type: 'market.fee',
        feeKind: 'change_price',
        owner: null,
        dealer: null,
        npc: false,
        roomName: null,
        targetRoomName: null,
      },
      selfId,
    ),
    {
      counterparties: [],
      myRoomName: null,
      myRoomRole: 'fee',
    },
  );

  // Legacy trade record with rooms but no owner/dealer/npc
  assert.deepEqual(
    resolveMoneyHistoryDetailParties(
      {
        type: 'market.sell',
        feeKind: null,
        owner: null,
        dealer: null,
        npc: false,
        roomName: 'E23S11',
        targetRoomName: 'E14S19',
      },
      selfId,
    ),
    {
      counterparties: [{kind: 'room', role: 'Dealer', roomName: 'E14S19'}],
      myRoomName: 'E23S11',
      myRoomRole: 'trade',
    },
  );

  // Missing currentUserId retains both sides without guessing
  assert.deepEqual(
    resolveMoneyHistoryDetailParties(
      {
        type: 'market.sell',
        feeKind: null,
        owner: selfId,
        dealer: otherId,
        npc: false,
        roomName: 'E45N33',
        targetRoomName: 'E49N19',
      },
      null,
    ),
    {
      counterparties: [
        {kind: 'player', role: 'Owner', userId: selfId, roomName: 'E45N33'},
        {kind: 'player', role: 'Dealer', userId: otherId, roomName: 'E49N19'},
      ],
      myRoomName: null,
      myRoomRole: 'trade',
    },
  );
});

test('buildMoneyHistoryMoreInfoRows orders present identifiers and formats resolved usernames', () => {
  assert.deepEqual(
    buildMoneyHistoryMoreInfoRows(
      {
        id: '6b26831c46df5e00137242c4',
        orderId: '6b2682a7c46df5e0013723f1',
        owner: '5dac32ae8cf7c431637c7567',
        dealer: '5de39acd58c184751e9294d3',
        resourceType: 'utrium_bar',
      },
      {ownerUsername: 'zkl2333', dealerUsername: null},
    ),
    [
      {
        key: 'recordId',
        value: '6b26831c46df5e00137242c4',
        copyValue: '6b26831c46df5e00137242c4',
        mono: true,
      },
      {
        key: 'orderId',
        value: '6b2682a7c46df5e0013723f1',
        copyValue: '6b2682a7c46df5e0013723f1',
        mono: true,
      },
      {
        key: 'owner',
        value: 'zkl2333 · 5dac32ae8cf7c431637c7567',
        copyValue: '5dac32ae8cf7c431637c7567',
        mono: true,
      },
      {
        key: 'dealer',
        value: '5de39acd58c184751e9294d3',
        copyValue: '5de39acd58c184751e9294d3',
        mono: true,
      },
      {
        key: 'resourceCode',
        value: 'utrium_bar',
        copyValue: 'utrium_bar',
        mono: true,
      },
    ],
  );

  assert.deepEqual(
    buildMoneyHistoryMoreInfoRows({
      id: 'rec_1',
      orderId: null,
      owner: '   ',
      dealer: null,
      resourceType: null,
    }),
    [{key: 'recordId', value: 'rec_1', copyValue: 'rec_1', mono: true}],
  );
});
