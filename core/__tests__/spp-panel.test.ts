import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeSppBarRatio,
  computeSppStaleness,
  createDemoSppPayload,
  createDemoSppSegmentRaw,
  estimateSppUtf8Bytes,
  extractSppSummaryStats,
  formatSppValue,
  normalizeSppSegmentNumber,
  parseSppSegmentData,
  planSppStatGrid,
  SPP_ALERTS_SOFT_LIMIT,
  SPP_CARDS_SOFT_LIMIT,
  SPP_HARD_LIMIT_CHARS,
  SPP_SOFT_LIMIT_CHARS,
  type SppPayload,
} from '../spp-panel.ts';

function blockTypes(payload: SppPayload | null): string[] {
  const types: string[] = [];
  for (const card of payload?.cards ?? []) {
    for (const block of card.blocks) types.push(block.type);
  }
  return types;
}

test('parseSppSegmentData parses a minimal valid payload', () => {
  const result = parseSppSegmentData('{"v":1,"t":123}');
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.payload, {v: 1, t: 123});
  assert.deepEqual(result.errors, []);
  assert.equal(result.skippedUnknownBlocks, 0);
  assert.equal(result.chars, 15);
  assert.ok(result.bytes > 0);
});

test('parseSppSegmentData parses a full payload with all 5 block primitives', () => {
  const raw = JSON.stringify({
    v: 1,
    t: 4_829_150,
    sys: {cpu: 18.42, limit: 40, bucket: 8920, gcl: 14.37, gpl: 4.12},
    alerts: [
      {tone: 'err', text: 'hostiles', room: 'W1N1'},
      {tone: 'warn', text: 'low reserve'},
    ],
    cards: [
      {
        id: 'kpi',
        title: 'Empire',
        badge: '3 rooms',
        tone: 'ok',
        blocks: [
          {
            type: 'stat',
            items: [
              {label: 'Energy/t', value: '+164', delta: '+8%', tone: 'ok'},
              {label: 'Creeps', value: 42, tone: 'info', room: 'W1N1'},
            ],
          },
          {type: 'bar', label: 'Bucket', value: 8920, max: 10000, text: '8,920', tone: 'ok'},
          {
            type: 'list',
            items: [
              {label: 'Queue', value: '3', tone: 'info'},
              {label: 'Lab', value: 4, tone: 'warn', room: 'W2N2'},
            ],
          },
          {
            type: 'table',
            cols: ['Room', 'RCL', 'Safe'],
            rows: [
              ['W1N1', 8, true],
              ['W2N1', null, false],
            ],
            roomCol: 0,
          },
          {type: 'text', text: 'line1\nline2', tone: 'warn', room: 'W3N1'},
        ],
      },
    ],
  });
  const result = parseSppSegmentData(raw);
  assert.equal(result.status, 'ok');
  assert.equal(result.errors.length, 0);
  assert.ok(result.payload);
  assert.equal(result.payload!.t, 4_829_150);
  assert.deepEqual(result.payload!.sys, {
    cpu: 18.42,
    limit: 40,
    bucket: 8920,
    gcl: 14.37,
    gpl: 4.12,
  });
  assert.equal(result.payload!.alerts?.length, 2);
  assert.equal(result.payload!.cards?.length, 1);
  assert.deepEqual(blockTypes(result.payload), ['stat', 'bar', 'list', 'table', 'text']);
  const table = result.payload!.cards![0].blocks[3];
  assert.equal(table.type, 'table');
  if (table.type === 'table') assert.equal(table.roomCol, 0);
});

test('parseSppSegmentData forwards compatibility: ignores unknown props and skips unknown blocks', () => {
  const raw = JSON.stringify({
    v: 1,
    t: 10,
    futureTop: 'ignored',
    sys: {cpu: 1, futureMetric: 5},
    alerts: [{tone: 'info', text: 'ok', futureFlag: true}],
    cards: [
      {
        id: 'c1',
        title: 'Mixed',
        futureCardField: 1,
        blocks: [
          {type: 'future-widget', payload: {x: 1}},
          {type: 'unknown-second', foo: 'bar'},
          {type: 'text', text: 'kept', futureBlockField: true},
        ],
      },
      {
        id: 'c2',
        title: 'Only unknown blocks',
        blocks: [{type: 'hologram'}],
      },
    ],
  });
  const result = parseSppSegmentData(raw);
  assert.equal(result.status, 'ok');
  assert.equal(result.skippedUnknownBlocks, 3);
  assert.equal(result.skippedUnknownProps, 5);
  assert.equal(result.payload!.cards?.length, 2);
  assert.deepEqual(blockTypes(result.payload), ['text']);
  assert.equal(result.payload!.cards![1].blocks.length, 0);
  assert.equal(result.payload!.cards![0].blocks[0].type, 'text');
  assert.ok(result.warnings.some(w => w.code === 'unknown_block_type'));
  assert.ok(result.warnings.some(w => w.code === 'unknown_property'));
});

test('parseSppSegmentData classifies all diagnostic statuses', () => {
  assert.equal(parseSppSegmentData(null).status, 'empty');
  assert.equal(parseSppSegmentData(undefined).status, 'empty');
  assert.equal(parseSppSegmentData('').status, 'empty');
  assert.equal(parseSppSegmentData('   \n\t ').status, 'empty');

  assert.equal(parseSppSegmentData('{not json').status, 'invalid_json');
  assert.equal(parseSppSegmentData('hello world').status, 'invalid_json');

  assert.equal(parseSppSegmentData('"just a string"').status, 'not_spp');
  assert.equal(parseSppSegmentData('[1,2,3]').status, 'not_spp');
  assert.equal(parseSppSegmentData('{"t":1,"stats":{}}').status, 'not_spp');

  assert.equal(parseSppSegmentData('{"v":2,"t":1}').status, 'unsupported_version');
  assert.equal(parseSppSegmentData('{"v":"1","t":1}').status, 'unsupported_version');
  assert.equal(parseSppSegmentData('{"v":0,"t":1}').status, 'unsupported_version');

  assert.equal(parseSppSegmentData('{"v":1}').status, 'invalid_payload');
  assert.equal(parseSppSegmentData('{"v":1,"t":-1}').status, 'invalid_payload');
  assert.equal(parseSppSegmentData('{"v":1,"t":1.5}').status, 'invalid_payload');
  assert.equal(parseSppSegmentData('{"v":1,"t":"5"}').status, 'invalid_payload');

  const tooLarge = `{"v":1,"t":1,"pad":"${'x'.repeat(SPP_HARD_LIMIT_CHARS)}"}`;
  const tooLargeResult = parseSppSegmentData(tooLarge);
  assert.equal(tooLargeResult.status, 'too_large');
  assert.equal(tooLargeResult.payload, null);
  assert.ok(tooLargeResult.errors.some(e => e.code === 'too_large'));
});

test('parseSppSegmentData emits soft-limit warning above 32,768 chars but still parses', () => {
  const padding = 'x'.repeat(SPP_SOFT_LIMIT_CHARS + 100);
  const raw = JSON.stringify({v: 1, t: 1, cards: [{title: 'Big', blocks: [{type: 'text', text: padding.slice(0, 1000)}]}]});
  // Force the raw string itself to exceed the soft limit while staying under the hard limit.
  const padded = raw + ' '.repeat(SPP_SOFT_LIMIT_CHARS + 10 - raw.length);
  assert.ok(padded.length > SPP_SOFT_LIMIT_CHARS);
  assert.ok(padded.length < SPP_HARD_LIMIT_CHARS);
  const result = parseSppSegmentData(padded);
  assert.equal(result.status, 'ok');
  assert.ok(result.warnings.some(w => w.code === 'payload_soft_limit'));
});

test('parseSppSegmentData drops bar blocks with max <= 0 and keeps siblings', () => {
  const raw = JSON.stringify({
    v: 1,
    t: 1,
    cards: [
      {
        title: 'Bars',
        blocks: [
          {type: 'bar', label: 'Zero', value: 1, max: 0},
          {type: 'bar', label: 'Negative', value: 1, max: -5},
          {type: 'bar', label: 'Good', value: 5, max: 10},
        ],
      },
    ],
  });
  const result = parseSppSegmentData(raw);
  assert.equal(result.status, 'ok');
  const blocks = result.payload!.cards![0].blocks;
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'bar');
  if (blocks[0].type === 'bar') assert.equal(blocks[0].label, 'Good');
  assert.equal(result.warnings.filter(w => w.code === 'invalid_bar_max').length, 2);
});

test('computeSppBarRatio clamps to [0, 1]', () => {
  assert.equal(computeSppBarRatio(5, 10), 0.5);
  assert.equal(computeSppBarRatio(-50, 10), 0);
  assert.equal(computeSppBarRatio(50, 10), 1);
  assert.equal(computeSppBarRatio(0, 10), 0);
  assert.equal(computeSppBarRatio(5, 0), 0);
  assert.equal(computeSppBarRatio(5, -1), 0);
  assert.equal(computeSppBarRatio(Number.NaN, 10), 0);
  assert.equal(computeSppBarRatio(5, Number.POSITIVE_INFINITY), 0);
});

test('parseSppSegmentData rejects table.roomCol out of range', () => {
  const base = {
    v: 1,
    t: 1,
    cards: [
      {
        title: 'Tables',
        blocks: [
          {type: 'table', cols: ['Room', 'RCL'], rows: [['W1N1', 8]], roomCol: 5},
          {type: 'table', cols: ['Room', 'RCL'], rows: [['W1N1', 8]], roomCol: -1},
          {type: 'table', cols: ['Room', 'RCL'], rows: [['W1N1', 8]], roomCol: 1},
        ],
      },
    ],
  };
  const result = parseSppSegmentData(JSON.stringify(base));
  assert.equal(result.status, 'ok');
  const blocks = result.payload!.cards![0].blocks;
  assert.equal(blocks.length, 1);
  const table = blocks[0];
  assert.equal(table.type, 'table');
  if (table.type === 'table') assert.equal(table.roomCol, 1);
  assert.equal(result.warnings.filter(w => w.code === 'invalid_room_col').length, 2);
});

test('parseSppSegmentData pads short rows, truncates long rows and sanitizes cells', () => {
  const raw = JSON.stringify({
    v: 1,
    t: 1,
    cards: [
      {
        title: 'Rows',
        blocks: [
          {
            type: 'table',
            cols: ['A', 'B', 'C'],
            rows: [
              ['short'],
              ['a', 'b', 'c', 'extra'],
              [1, null, true],
              [Number.POSITIVE_INFINITY, {nested: true}, 'ok'],
              'not-a-row',
            ],
          },
        ],
      },
    ],
  });
  const result = parseSppSegmentData(raw);
  assert.equal(result.status, 'ok');
  const table = result.payload!.cards![0].blocks[0];
  assert.equal(table.type, 'table');
  if (table.type !== 'table') return;
  assert.equal(table.rows.length, 4);
  assert.deepEqual(table.rows[0], ['short', null, null]);
  assert.deepEqual(table.rows[1], ['a', 'b', 'c']);
  assert.deepEqual(table.rows[2], [1, null, true]);
  assert.deepEqual(table.rows[3], [null, null, 'ok']);
  assert.ok(result.warnings.some(w => w.code === 'invalid_cell'));
  assert.ok(result.warnings.some(w => w.code === 'invalid_row'));
  assert.ok(result.warnings.some(w => w.code === 'row_length_mismatch'));
});

test('parseSppSegmentData enforces alerts/cards/table/text safety limits', () => {
  const alerts = Array.from({length: SPP_ALERTS_SOFT_LIMIT + 5}, (_, i) => ({
    tone: 'info',
    text: `alert ${i}`,
  }));
  const cards = Array.from({length: SPP_CARDS_SOFT_LIMIT + 3}, (_, i) => ({
    title: `card ${i}`,
    blocks: [{type: 'text', text: `hello ${i}`}],
  }));
  const raw = JSON.stringify({v: 1, t: 1, alerts, cards});
  const result = parseSppSegmentData(raw);
  assert.equal(result.status, 'ok');
  assert.equal(result.payload!.alerts?.length, SPP_ALERTS_SOFT_LIMIT);
  assert.equal(result.payload!.cards?.length, SPP_CARDS_SOFT_LIMIT);
  assert.ok(result.warnings.some(w => w.code === 'alerts_truncated'));
  assert.ok(result.warnings.some(w => w.code === 'cards_truncated'));

  const bounded = parseSppSegmentData(
    JSON.stringify({
      v: 1,
      t: 1,
      cards: [
        {
          title: 'Bounded',
          blocks: [
            {
              type: 'table',
              cols: ['A', 'B'],
              rows: [['r1', 'c1'], ['r2', 'c2'], ['r3', 'c3']],
            },
            {type: 'text', text: 'abcdefghij'},
          ],
        },
      ],
    }),
    {maxTableRows: 2, maxTextLength: 4, maxStringLength: 3},
  );
  assert.equal(bounded.status, 'ok');
  const table = bounded.payload!.cards![0].blocks[0];
  assert.equal(table.type, 'table');
  if (table.type === 'table') {
    assert.equal(table.rows.length, 2);
    assert.deepEqual(table.rows[0], ['r1', 'c1']);
  }
  const textBlock = bounded.payload!.cards![0].blocks[1];
  assert.equal(textBlock.type, 'text');
  if (textBlock.type === 'text') assert.equal(textBlock.text, 'abcd');
  assert.ok(bounded.warnings.some(w => w.code === 'rows_truncated'));
  assert.ok(bounded.warnings.some(w => w.code === 'text_truncated'));
});

test('normalizeSppSegmentNumber validates and normalizes 0–99 integers', () => {
  assert.equal(normalizeSppSegmentNumber(0), 0);
  assert.equal(normalizeSppSegmentNumber(98), 98);
  assert.equal(normalizeSppSegmentNumber(99), 99);
  assert.equal(normalizeSppSegmentNumber('98'), 98);
  assert.equal(normalizeSppSegmentNumber(' 7 '), 7);
  assert.equal(normalizeSppSegmentNumber('007'), 7);
  assert.equal(normalizeSppSegmentNumber(98.0), 98);

  assert.equal(normalizeSppSegmentNumber(-1), null);
  assert.equal(normalizeSppSegmentNumber(100), null);
  assert.equal(normalizeSppSegmentNumber(1.5), null);
  assert.equal(normalizeSppSegmentNumber('1.5'), null);
  assert.equal(normalizeSppSegmentNumber('abc'), null);
  assert.equal(normalizeSppSegmentNumber(''), null);
  assert.equal(normalizeSppSegmentNumber('   '), null);
  assert.equal(normalizeSppSegmentNumber(null), null);
  assert.equal(normalizeSppSegmentNumber(undefined), null);
  assert.equal(normalizeSppSegmentNumber(Number.NaN), null);
  assert.equal(normalizeSppSegmentNumber(Number.POSITIVE_INFINITY), null);
  assert.equal(normalizeSppSegmentNumber({}), null);
});

test('computeSppStaleness computes tick age and stale flag', () => {
  assert.equal(computeSppStaleness(100, null), null);
  assert.equal(computeSppStaleness(100, undefined), null);
  assert.equal(computeSppStaleness(undefined, 500), null);
  assert.equal(computeSppStaleness(Number.NaN, 500), null);

  const fresh = computeSppStaleness(100, 200);
  assert.deepEqual(fresh, {ageTicks: 100, stale: false, thresholdTicks: 150});

  const stale = computeSppStaleness(100, 300);
  assert.deepEqual(stale, {ageTicks: 200, stale: true, thresholdTicks: 150});

  const boundary = computeSppStaleness(100, 250);
  assert.equal(boundary?.ageTicks, 150);
  assert.equal(boundary?.stale, false);

  const custom = computeSppStaleness(100, 300, {thresholdTicks: 500});
  assert.equal(custom?.stale, false);
  assert.equal(custom?.thresholdTicks, 500);

  const future = computeSppStaleness(500, 100);
  assert.equal(future?.ageTicks, 0);
  assert.equal(future?.stale, false);
});

test('extractSppSummaryStats reports card/alert/block counts and byte size', () => {
  assert.deepEqual(extractSppSummaryStats(null), {
    cardCount: 0,
    alertCount: 0,
    blockCount: 0,
    bytes: 0,
    chars: 0,
  });
  const payload = createDemoSppPayload('shard0', 1000);
  const stats = extractSppSummaryStats(payload);
  assert.equal(stats.cardCount, 3);
  assert.equal(stats.alertCount, 3);
  assert.equal(stats.blockCount, 6);
  assert.ok(stats.bytes >= stats.chars);
  assert.ok(stats.chars > 0);
});

test('createDemoSppPayload produces a parseable full SPP v1 snapshot with all primitives', () => {
  const payload = createDemoSppPayload('shard1', 123_456);
  const result = parseSppSegmentData(JSON.stringify(payload));
  assert.equal(result.status, 'ok');
  assert.ok(result.payload);
  assert.equal(result.payload!.v, 1);
  assert.equal(result.payload!.t, 123_456);
  assert.ok(result.payload!.sys);
  assert.ok((result.payload!.alerts?.length ?? 0) > 0);
  assert.ok(result.payload!.cards!.some(card => card.badge === 'shard1'));
  assert.deepEqual(blockTypes(result.payload), [
    'stat',
    'bar',
    'bar',
    'table',
    'list',
    'text',
  ]);
  // Invalid tick falls back to a deterministic non-negative tick.
  const fallback = createDemoSppPayload();
  assert.ok(Number.isInteger(fallback.t) && fallback.t >= 0);
  assert.equal(fallback.cards?.[0].badge, 'shard0');
});

test('createDemoSppPayload localizes demo copy for zh-Hans and en', () => {
  const enPayload = createDemoSppPayload('shard2', 900, 'en');
  const zhPayload = createDemoSppPayload('shard2', 900, 'zh-Hans');
  assert.equal(parseSppSegmentData(JSON.stringify(enPayload)).status, 'ok');
  assert.equal(parseSppSegmentData(JSON.stringify(zhPayload)).status, 'ok');
  assert.equal(enPayload.cards?.[0].title, 'Empire Overview');
  assert.equal(zhPayload.cards?.[0].title, '帝国概览');
  assert.deepEqual(zhPayload.cards?.[1].blocks[0], {
    type: 'table',
    cols: ['房间', 'RCL', '仓库', '孵化', '安全'],
    rows: [
      ['W1N1', 8, 640_000, '2/3', false],
      ['W2N1', 7, 118_000, '1/3', true],
      ['W2N2', 6, 305_000, '0/2', true],
    ],
    roomCol: 0,
  });
  assert.equal(zhPayload.alerts?.[2].text, '演示面板数据（shard2）· 离线零网络请求');
  assert.equal(enPayload.alerts?.[2].text, 'Demo panel data on shard2 · no network access');
  assert.notDeepEqual(zhPayload.cards, enPayload.cards);
  // Default locale stays English.
  assert.deepEqual(createDemoSppPayload('shard2', 900), enPayload);
});

test('planSppStatGrid keeps clean uniform grids for all item counts', () => {
  assert.deepEqual(planSppStatGrid(0), {columns: 1, rows: []});
  assert.deepEqual(planSppStatGrid(1), {columns: 1, rows: [[0]]});
  assert.deepEqual(planSppStatGrid(2), {columns: 2, rows: [[0, 1]]});
  assert.deepEqual(planSppStatGrid(3), {columns: 3, rows: [[0, 1, 2]]});
  assert.deepEqual(planSppStatGrid(4), {
    columns: 2,
    rows: [
      [0, 1],
      [2, 3],
    ],
  });
  assert.deepEqual(planSppStatGrid(5), {
    columns: 3,
    rows: [
      [0, 1, 2],
      [3, 4, null],
    ],
  });
  assert.deepEqual(planSppStatGrid(7).rows, [
    [0, 1, 2],
    [3, 4, 5],
    [6, null, null],
  ]);
  assert.deepEqual(planSppStatGrid(-3), {columns: 1, rows: []});
});

test('estimateSppUtf8Bytes matches UTF-8 byte counts for ASCII and CJK', () => {
  assert.equal(estimateSppUtf8Bytes(''), 0);
  assert.equal(estimateSppUtf8Bytes('abc'), 3);
  assert.equal(estimateSppUtf8Bytes('é'), 2);
  assert.equal(estimateSppUtf8Bytes('中'), 3);
  assert.equal(estimateSppUtf8Bytes('😀'), 4);
});

test('parseSppSegmentData validates scope, agg, and fmt with forward-compatible warnings', () => {
  const raw = JSON.stringify({
    v: 1,
    t: 4200,
    cards: [
      {
        id: 'c1',
        title: 'Account & Economy',
        scope: 'account',
        blocks: [
          {
            type: 'stat',
            items: [
              {label: 'Credits', value: 1200000, scope: 'account', agg: 'sum', fmt: 'compact'},
              {label: 'Bucket %', value: 87.5, agg: 'avg', fmt: 'percent'},
              {label: 'Bad enum', value: 10, scope: 'global', agg: 'median', fmt: 'currency'},
              {label: 'String sum', value: '500K', agg: 'sum', fmt: 'percent'},
            ],
          },
          {
            type: 'list',
            items: [
              {label: 'Min RCL', value: 6, agg: 'min', fmt: 'number'},
              {label: 'Max Energy', value: 900000, agg: 'max', fmt: 'compact'},
              {label: 'Text row', value: 'steady', agg: 'avg', fmt: 'compact'},
            ],
          },
        ],
      },
      {
        title: 'Unknown card scope',
        scope: 'galaxy',
        blocks: [],
      },
    ],
  });

  const parsed = parseSppSegmentData(raw);
  assert.equal(parsed.status, 'ok');
  assert.ok(parsed.payload);
  const cards = parsed.payload!.cards!;
  assert.equal(cards[0].scope, 'account');
  assert.equal(cards[1].scope, undefined);

  const statItems = cards[0].blocks[0].type === 'stat' ? cards[0].blocks[0].items : [];
  assert.deepEqual(statItems[0], {
    label: 'Credits',
    value: 1200000,
    scope: 'account',
    agg: 'sum',
    fmt: 'compact',
  });
  assert.deepEqual(statItems[1], {
    label: 'Bucket %',
    value: 87.5,
    agg: 'avg',
    fmt: 'percent',
  });
  assert.deepEqual(statItems[2], {label: 'Bad enum', value: 10});
  assert.deepEqual(statItems[3], {label: 'String sum', value: '500K'});

  const listItems = cards[0].blocks[1].type === 'list' ? cards[0].blocks[1].items : [];
  assert.deepEqual(listItems[0], {label: 'Min RCL', value: 6, agg: 'min', fmt: 'number'});
  assert.deepEqual(listItems[1], {label: 'Max Energy', value: 900000, agg: 'max', fmt: 'compact'});
  assert.deepEqual(listItems[2], {label: 'Text row', value: 'steady'});

  const warningCodes = parsed.warnings.map(w => w.code);
  assert.ok(warningCodes.includes('invalid_scope'));
  assert.ok(warningCodes.includes('invalid_agg'));
  assert.ok(warningCodes.includes('invalid_fmt'));
  assert.ok(warningCodes.includes('agg_ignored_non_numeric'));
  assert.ok(warningCodes.includes('fmt_ignored_non_numeric'));
});

test('formatSppValue renders percent directly without *100 scaling and ignores fmt for strings', () => {
  assert.equal(formatSppValue(37.4, 'percent', 'en'), '37.4%');
  assert.equal(formatSppValue(100, 'percent', 'zh-Hans'), '100%');
  assert.equal(formatSppValue(0.5, 'percent', 'en'), '0.5%');
  assert.equal(formatSppValue(68.500001, 'percent', 'en'), '68.5%');
  assert.equal(formatSppValue(1_500_000, 'compact', 'en'), '1.5M');
  assert.equal(formatSppValue(1_500, undefined, 'en'), '1,500');

  // Strings always bypass fmt verbatim.
  assert.equal(formatSppValue('0.5', 'percent', 'en'), '0.5');
  assert.equal(formatSppValue('2.4M', 'compact', 'zh-Hans'), '2.4M');
  assert.equal(formatSppValue('online', 'number', 'en'), 'online');
});

test('createDemoSppSegmentRaw differentiates shard0-2 and leaves shard3 empty', () => {
  assert.equal(createDemoSppSegmentRaw('shard3', 5000, 'zh-Hans'), null);

  for (const shard of ['shard0', 'shard1', 'shard2']) {
    const raw = createDemoSppSegmentRaw(shard, 5000, 'en');
    assert.ok(typeof raw === 'string' && raw.length > 0, `expected raw JSON for ${shard}`);
    const parsed = parseSppSegmentData(raw);
    assert.equal(parsed.status, 'ok');
    assert.ok(parsed.payload);
  }
});
