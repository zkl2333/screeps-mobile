import assert from 'node:assert/strict';
import test from 'node:test';

import {
  aggregateSppShards,
  collectAvailableSppShards,
  formatSppShardTag,
  planSppAllStatGrid,
  runSppShardBatchFetch,
  type SppAggregatedStatItem,
  type SppShardSnapshotInput,
} from '../spp-aggregate.ts';
import {
  createDemoSppSegmentRaw,
  parseSppSegmentData,
  type SppPayload,
} from '../spp-panel.ts';

function makeSnapshot(
  shard: string,
  payload: SppPayload | null,
  options: {
    status?: 'ok' | 'empty' | 'invalid_json' | 'not_spp';
    fetchedAt?: number | null;
    error?: string | null;
    errorStatus?: number | null;
  } = {},
): SppShardSnapshotInput {
  const status = options.status ?? (payload ? 'ok' : 'empty');
  return {
    shard,
    fetchedAt: options.fetchedAt ?? 1000,
    error: options.error ?? null,
    errorStatus: options.errorStatus ?? null,
    parse:
      status === 'ok' && payload
        ? {
            status: 'ok',
            payload,
            errors: [],
            warnings: [],
            skippedUnknownBlocks: 0,
            skippedUnknownProps: 0,
            chars: 100,
            bytes: 100,
          }
        : options.status
          ? {
              status,
              payload: null,
              errors: [],
              warnings: [],
              skippedUnknownBlocks: 0,
              skippedUnknownProps: 0,
              chars: 0,
              bytes: 0,
            }
          : null,
  };
}

test('collectAvailableSppShards deduplicates and sorts shards generically', () => {
  const shards = collectAvailableSppShards({
    overview: {
      shards: ['shard2', 'shard0'],
      shardInfos: [{name: 'shardSeason'}],
      account: {cpuShard: {shard1: 20, shard0: 20}},
      shardTimes: {shard10: 500},
    },
    shardLiveStates: [{shard: 'shard3'}],
    defaultShard: 'shard0',
    extraShards: ['  shard1 ', null, 'customA'],
  });
  assert.deepEqual(shards, [
    'shard0',
    'shard1',
    'shard2',
    'shard3',
    'shard10',
    'customA',
    'shardSeason',
  ]);
});

test('formatSppShardTag uses generic shardN shorthand and preserves multi-word names', () => {
  assert.equal(formatSppShardTag('shard0'), 'S0');
  assert.equal(formatSppShardTag('shardX'), 'SX');
  assert.equal(formatSppShardTag('shard12'), 'S12');
  assert.equal(formatSppShardTag('shardSeason'), 'shardSeason');
  assert.equal(formatSppShardTag('eu-west-1'), 'eu-west-1');
});

test('aggregateSppShards enforces pure-payload admission independent of CPU or status', () => {
  const result = aggregateSppShards([
    makeSnapshot('shard2', {v: 1, t: 200, sys: {cpu: 12, limit: 20}}),
    makeSnapshot('shard0', {v: 1, t: 190, sys: {cpu: 5, limit: 10}}),
    makeSnapshot('shard1', null, {status: 'empty'}),
    makeSnapshot('shard3', null, {status: 'invalid_json'}),
    {
      shard: 'shard4',
      parse: null,
      fetchedAt: null,
      error: 'HTTP 429',
      errorStatus: 429,
    },
    // Cached valid snapshot with a transient refresh error still participates cleanly.
    makeSnapshot(
      'shard5',
      {v: 1, t: 180, alerts: [{tone: 'info', text: 'cached alert'}]},
      {error: 'Network timeout', errorStatus: 503},
    ),
  ]);

  assert.deepEqual(result.activeShards, ['shard0', 'shard2', 'shard5']);
  assert.deepEqual(result.inactiveShards, [
    {shard: 'shard1', status: 'empty'},
    {shard: 'shard3', status: 'invalid_json'},
  ]);
  assert.deepEqual(result.failedShards, [
    {shard: 'shard4', error: 'HTTP 429', errorStatus: 429},
  ]);
  assert.deepEqual(result.cachedShards, [
    {shard: 'shard5', error: 'Network timeout', errorStatus: 503},
  ]);
  assert.equal(result.latestTick, 200);
  assert.equal(result.latestTickShard, 'shard2');
});

test('aggregateSppShards hides sys when empty and keeps buckets per-shard without summing', () => {
  const noSys = aggregateSppShards([
    makeSnapshot('shard0', {v: 1, t: 100}),
    makeSnapshot('shard1', {v: 1, t: 120, sys: {}}),
  ]);
  assert.equal(noSys.sys, null);

  const withSys = aggregateSppShards([
    makeSnapshot(
      'shard0',
      {v: 1, t: 100, sys: {cpu: 10.5, limit: 20, bucket: 9800, gcl: 14.1, gpl: 3.2}},
      {fetchedAt: 1000},
    ),
    makeSnapshot(
      'shard1',
      {v: 1, t: 250, sys: {cpu: 18.25, limit: 30, bucket: 4100, gcl: 14.6, gpl: 3.5}},
      {fetchedAt: 900},
    ),
  ]);

  assert.ok(withSys.sys);
  assert.equal(withSys.sys!.cpu, 28.75);
  assert.equal(withSys.sys!.limit, 50);
  assert.equal(withSys.sys!.minBucket, 4100);
  assert.deepEqual(withSys.sys!.buckets, [
    {shard: 'shard0', bucket: 9800},
    {shard: 'shard1', bucket: 4100},
  ]);
  // Account-level GCL/GPL pick newest payload tick (`t: 250` on shard1).
  assert.deepEqual(withSys.sys!.gcl, {value: 14.6, shard: 'shard1', t: 250});
  assert.deepEqual(withSys.sys!.gpl, {value: 3.5, shard: 'shard1', t: 250});
});

test('aggregateSppShards merges alerts with severity ordering and shard tags', () => {
  const result = aggregateSppShards([
    makeSnapshot('shard2', {
      v: 1,
      t: 100,
      alerts: [
        {tone: 'ok', text: 'all fine'},
        {tone: 'err', text: 'nuke inbound', room: 'E5S5'},
      ],
    }),
    makeSnapshot('shard0', {
      v: 1,
      t: 100,
      alerts: [
        {tone: 'info', text: 'status note'},
        {tone: 'warn', text: 'low energy', room: 'W1N1'},
      ],
    }),
  ]);

  assert.deepEqual(
    result.alerts.map(a => [a.tone, a.shard, a.room ?? null]),
    [
      ['err', 'shard2', 'E5S5'],
      ['warn', 'shard0', 'W1N1'],
      ['info', 'shard0', null],
      ['ok', 'shard2', null],
    ],
  );
});

test('aggregateSppShards matches cards by id or normalized title and deduplicates account cards', () => {
  const result = aggregateSppShards([
    makeSnapshot(
      'shard0',
      {
        v: 1,
        t: 500,
        cards: [
          {
            id: 'acct',
            title: 'Account Summary',
            scope: 'account',
            blocks: [{type: 'stat', items: [{label: 'Pixel', value: 120}]}],
          },
          {
            title: '  War   Rooms ',
            blocks: [{type: 'text', text: 'raid ready on s0', room: 'W1N1'}],
          },
          {
            id: 'only-s0',
            title: 'Shard0 Only',
            blocks: [{type: 'bar', label: 'Nuker', value: 50, max: 100, room: 'W1N2'}],
          },
        ],
      },
      {fetchedAt: 2000},
    ),
    makeSnapshot(
      'shard1',
      {
        v: 1,
        t: 540,
        cards: [
          {
            id: 'acct',
            title: 'Account Summary',
            scope: 'account',
            blocks: [{type: 'stat', items: [{label: 'Pixel', value: 155}]}],
          },
          {
            title: 'war rooms',
            blocks: [{type: 'text', text: 'harass active on s1', room: 'E2N2'}],
          },
        ],
      },
      {fetchedAt: 1500},
    ),
  ]);

  assert.equal(result.cards.length, 3);
  const acct = result.cards[0];
  assert.equal(acct.scope, 'account');
  assert.equal(acct.primaryShard, 'shard1'); // max t = 540
  assert.equal(acct.blocks[0].type, 'stat');
  if (acct.blocks[0].type === 'stat') {
    assert.equal(acct.blocks[0].items[0].mode, 'account');
    if (acct.blocks[0].items[0].mode === 'account') {
      assert.equal(acct.blocks[0].items[0].value, 155);
      assert.equal(acct.blocks[0].items[0].shard, 'shard1');
    }
  }

  const war = result.cards[1];
  assert.deepEqual(war.sourceShards, ['shard0', 'shard1']);
  assert.equal(war.blocks.length, 2);
  assert.equal(war.blocks[0].type, 'text');
  assert.equal(war.blocks[1].type, 'text');
  if (war.blocks[0].type === 'text' && war.blocks[1].type === 'text') {
    assert.equal(war.blocks[0].shard, 'shard0');
    assert.equal(war.blocks[0].room, 'W1N1');
    assert.equal(war.blocks[1].shard, 'shard1');
    assert.equal(war.blocks[1].room, 'E2N2');
  }

  const exclusive = result.cards[2];
  assert.deepEqual(exclusive.sourceShards, ['shard0']);
  assert.equal(exclusive.blocks[0].type, 'bar');
  if (exclusive.blocks[0].type === 'bar') {
    assert.equal(exclusive.blocks[0].shard, 'shard0');
    assert.equal(exclusive.blocks[0].room, 'W1N2');
  }
});

test('aggregateSppShards performs numeric agg and falls back losslessly without guessing strings', () => {
  const result = aggregateSppShards(
    [
      makeSnapshot('shard0', {
        v: 1,
        t: 100,
        cards: [
          {
            id: 'eco',
            title: 'Economy',
            blocks: [
              {
                type: 'stat',
                items: [
                  {label: 'Stored', value: 1_200_000, agg: 'sum', fmt: 'compact', room: 'W1N1'},
                  {label: 'Bucket %', value: 90, agg: 'avg', fmt: 'percent'},
                  {label: 'Min RCL', value: 7, agg: 'min'},
                  {label: 'Max Queue', value: 12, agg: 'max'},
                  {label: 'No Agg Num', value: 42, room: 'W1N1'},
                  {label: 'String Metric', value: '1.5M'},
                  {label: 'Identical Note', value: 'Active', tone: 'ok', room: 'W0N0'},
                ],
              },
              {
                type: 'list',
                items: [
                  {label: 'Power', value: 5000, agg: 'sum', fmt: 'compact'},
                  {label: 'Unannotated', value: 88, room: 'W1N1'},
                  {label: 'Text List', value: '300 Ops'},
                ],
              },
            ],
          },
        ],
      }),
      makeSnapshot('shard1', {
        v: 1,
        t: 105,
        cards: [
          {
            id: 'eco',
            title: 'Economy',
            blocks: [
              {
                type: 'stat',
                items: [
                  {label: 'Stored', value: 800_000, agg: 'sum', fmt: 'compact', room: 'E4S4'},
                  {label: 'Bucket %', value: 75, agg: 'avg', fmt: 'percent'},
                  {label: 'Min RCL', value: 5, agg: 'min'},
                  {label: 'Max Queue', value: 30, agg: 'max'},
                  {label: 'No Agg Num', value: 100, room: 'W1N1'},
                  {label: 'String Metric', value: '2.5M'},
                  {label: 'Identical Note', value: 'Active', tone: 'ok', room: 'W0N0'},
                ],
              },
              {
                type: 'list',
                items: [
                  {label: 'Power', value: 2500, agg: 'sum', fmt: 'compact'},
                  {label: 'Unannotated', value: 14, room: 'E2S2'},
                  {label: 'Text List', value: '120 Ops'},
                ],
              },
            ],
          },
        ],
      }),
    ],
    {locale: 'en'},
  );

  const eco = result.cards[0];
  const stat = eco.blocks[0];
  assert.equal(stat.type, 'stat');
  if (stat.type !== 'stat') return;

  assert.equal(stat.items[0].mode, 'aggregated');
  if (stat.items[0].mode === 'aggregated') {
    assert.equal(stat.items[0].value, 2_000_000);
    assert.equal(stat.items[0].formattedValue, '2M');
    assert.equal(stat.items[0].entries.length, 2);
  }

  assert.equal(stat.items[1].mode, 'aggregated');
  if (stat.items[1].mode === 'aggregated') {
    assert.equal(stat.items[1].value, 82.5);
    assert.equal(stat.items[1].formattedValue, '82.5%');
  }

  assert.equal(stat.items[2].mode, 'aggregated');
  if (stat.items[2].mode === 'aggregated') {
    assert.equal(stat.items[2].value, 5);
  }

  assert.equal(stat.items[3].mode, 'aggregated');
  if (stat.items[3].mode === 'aggregated') {
    assert.equal(stat.items[3].value, 30);
  }

  // Unannotated numeric item MUST NOT be blindly summed.
  assert.equal(stat.items[4].mode, 'per-shard');
  if (stat.items[4].mode === 'per-shard') {
    assert.deepEqual(
      stat.items[4].entries.map(e => [e.shard, e.value, e.room]),
      [
        ['shard0', 42, 'W1N1'],
        ['shard1', 100, 'W1N1'],
      ],
    );
  }

  // String item MUST NEVER be parsed into numbers.
  assert.equal(stat.items[5].mode, 'per-shard');
  if (stat.items[5].mode === 'per-shard') {
    assert.deepEqual(
      stat.items[5].entries.map(e => [e.shard, e.value]),
      [
        ['shard0', '1.5M'],
        ['shard1', '2.5M'],
      ],
    );
  }

  // Strictly identical across shards can deduplicate without loss.
  assert.equal(stat.items[6].mode, 'identical');
  if (stat.items[6].mode === 'identical') {
    assert.deepEqual(stat.items[6].shards, ['shard0', 'shard1']);
    assert.equal(stat.items[6].formattedValue, 'Active');
  }

  const list = eco.blocks[1];
  assert.equal(list.type, 'list');
  if (list.type !== 'list') return;
  assert.equal(list.items[0].mode, 'aggregated');
  if (list.items[0].mode === 'aggregated') {
    assert.equal(list.items[0].value, 7_500);
    assert.equal(list.items[0].formattedValue, '7.5k');
  }
  assert.equal(list.items[1].mode, 'per-shard');
  assert.equal(list.items[2].mode, 'per-shard');
});

test('aggregateSppShards merges matching tables with per-row shard and splits mismatched cols', () => {
  const result = aggregateSppShards([
    makeSnapshot('shard0', {
      v: 1,
      t: 100,
      cards: [
        {
          id: 'rooms',
          title: 'Rooms',
          blocks: [
            {
              type: 'table',
              cols: ['Room', 'RCL', 'Energy'],
              rows: [['W1N1', 8, 500_000]],
              roomCol: 0,
            },
          ],
        },
      ],
    }),
    makeSnapshot('shard1', {
      v: 1,
      t: 101,
      cards: [
        {
          id: 'rooms',
          title: 'Rooms',
          blocks: [
            {
              type: 'table',
              cols: ['Room', 'RCL', 'Energy'],
              // Same room name W1N1 must keep shard1 binding per row!
              rows: [['W1N1', 6, 120_000]],
              roomCol: 0,
            },
          ],
        },
      ],
    }),
    makeSnapshot('shard2', {
      v: 1,
      t: 102,
      cards: [
        {
          id: 'rooms',
          title: 'Rooms',
          blocks: [
            {
              type: 'table',
              cols: ['Room', 'Controller'],
              rows: [['E9N9', '84%']],
              roomCol: 0,
            },
          ],
        },
      ],
    }),
  ]);

  const card = result.cards[0];
  assert.equal(card.blocks.length, 2);
  const merged = card.blocks[0];
  const split = card.blocks[1];
  assert.equal(merged.type, 'table');
  assert.equal(split.type, 'table');
  if (merged.type === 'table') {
    assert.deepEqual(merged.sourceShards, ['shard0', 'shard1']);
    assert.deepEqual(
      merged.rows.map(r => ({shard: r.shard, room: r.cells[0]})),
      [
        {shard: 'shard0', room: 'W1N1'},
        {shard: 'shard1', room: 'W1N1'},
      ],
    );
  }
  if (split.type === 'table') {
    assert.deepEqual(split.sourceShards, ['shard2']);
    assert.deepEqual(split.cols, ['Room', 'Controller']);
    assert.equal(split.rows[0].shard, 'shard2');
  }
});

test('aggregateSppShards integrates end-to-end with createDemoSppSegmentRaw', () => {
  const snapshots: SppShardSnapshotInput[] = ['shard0', 'shard1', 'shard2', 'shard3'].map(
    shard => {
      const raw = createDemoSppSegmentRaw(shard, 52_800_100, 'en');
      return {
        shard,
        parse: parseSppSegmentData(raw),
        fetchedAt: 1000,
      };
    },
  );
  const agg = aggregateSppShards(snapshots, {locale: 'en'});
  assert.deepEqual(agg.activeShards, ['shard0', 'shard1', 'shard2']);
  assert.deepEqual(agg.inactiveShards, [{shard: 'shard3', status: 'empty'}]);
  assert.ok(agg.sys);
  assert.equal(agg.sys!.buckets.length, 3);
  assert.ok(agg.cards.some(c => c.scope === 'account'));
});

test('runSppShardBatchFetch enforces concurrency <= 2 and stops dispatching on HTTP 429', async () => {
  let active = 0;
  let maxActive = 0;
  const started: string[] = [];

  const result = await runSppShardBatchFetch({
    shards: ['shard0', 'shard1', 'shard2', 'shard3', 'shard4', 'shard5'],
    concurrency: 2,
    fetchOne: async shard => {
      started.push(shard);
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, shard === 'shard1' ? 5 : 30));
      active -= 1;
      if (shard === 'shard1') {
        const err = Object.assign(new Error('Rate limited'), {status: 429});
        throw err;
      }
      return {shard, ok: true};
    },
  });

  assert.ok(maxActive <= 2, `expected concurrency <= 2, got ${maxActive}`);
  assert.equal(result.rateLimited, true);
  assert.equal(result.abortedAtShard, 'shard1');
  // Only shard0 and shard1 should have started before the circuit breaker stopped workers.
  assert.deepEqual(started, ['shard0', 'shard1']);
  assert.equal(result.results[0].status, 'fulfilled');
  assert.equal(result.results[1].status, 'rate_limited');
  assert.equal(result.results[1].httpStatus, 429);
  for (let i = 2; i < result.results.length; i += 1) {
    assert.equal(result.results[i].status, 'skipped');
    assert.equal(result.results[i].skippedByRateLimit, true);
  }
});

test('runSppShardBatchFetch supports status-429 return values via isRateLimitedResult', async () => {
  const started: string[] = [];
  const res = await runSppShardBatchFetch<{status: number}>({
    shards: ['s0', 's1', 's2', 's3'],
    concurrency: 1,
    isRateLimitedResult: val => val.status === 429,
    fetchOne: async shard => {
      started.push(shard);
      if (shard === 's1') return {status: 429};
      return {status: 200};
    },
  });

  assert.deepEqual(started, ['s0', 's1']);
  assert.equal(res.rateLimited, true);
  assert.deepEqual(
    res.results.map(r => r.status),
    ['fulfilled', 'rate_limited', 'skipped', 'skipped'],
  );
});

test('aggregateSppShards folds strictly identical list items and falls back on any field mismatch', () => {
  const result = aggregateSppShards(
    [
      makeSnapshot('shard0', {
        v: 1,
        t: 100,
        cards: [
          {
            id: 'cfg',
            title: 'Config',
            blocks: [
              {
                type: 'list',
                items: [
                  {label: 'Mode', value: 'Auto', tone: 'ok', room: 'W1N1'},
                  {label: 'Ratio', value: 0.75, fmt: 'percent'},
                  {label: 'ValueDiff', value: 'A', tone: 'ok', room: 'W1N1'},
                  {label: 'ToneDiff', value: 'Same', tone: 'ok', room: 'W1N1'},
                  {label: 'RoomDiff', value: 'Same', tone: 'ok', room: 'W1N1'},
                  {label: 'FmtDiff', value: 100, fmt: 'number'},
                  {label: 'PartialOnly', value: 'Standby', tone: 'info'},
                ],
              },
            ],
          },
        ],
      }),
      makeSnapshot('shard1', {
        v: 1,
        t: 105,
        cards: [
          {
            id: 'cfg',
            title: 'Config',
            blocks: [
              {
                type: 'list',
                items: [
                  {label: 'Mode', value: 'Auto', tone: 'ok', room: 'W1N1'},
                  {label: 'Ratio', value: 0.75, fmt: 'percent'},
                  {label: 'ValueDiff', value: 'B', tone: 'ok', room: 'W1N1'},
                  {label: 'ToneDiff', value: 'Same', tone: 'warn', room: 'W1N1'},
                  {label: 'RoomDiff', value: 'Same', tone: 'ok', room: 'E2S2'},
                  {label: 'FmtDiff', value: 100, fmt: 'compact'},
                  {label: 'PartialOnly', value: 'Standby', tone: 'info'},
                ],
              },
            ],
          },
        ],
      }),
      makeSnapshot('shard2', {
        v: 1,
        t: 110,
        cards: [
          {
            id: 'cfg',
            title: 'Config',
            blocks: [
              {
                type: 'list',
                items: [
                  {label: 'Mode', value: 'Auto', tone: 'ok', room: 'W1N1'},
                  {label: 'Ratio', value: 0.75, fmt: 'percent'},
                  {label: 'ValueDiff', value: 'A', tone: 'ok', room: 'W1N1'},
                  {label: 'ToneDiff', value: 'Same', tone: 'ok', room: 'W1N1'},
                  {label: 'RoomDiff', value: 'Same', tone: 'ok', room: 'W1N1'},
                  {label: 'FmtDiff', value: 100, fmt: 'number'},
                ],
              },
            ],
          },
        ],
      }),
    ],
    {locale: 'en'},
  );

  const list = result.cards[0].blocks[0];
  assert.equal(list.type, 'list');
  if (list.type !== 'list') return;

  assert.equal(list.items[0].mode, 'identical');
  if (list.items[0].mode === 'identical') {
    assert.deepEqual(list.items[0].shards, ['shard0', 'shard1', 'shard2']);
    assert.equal(list.items[0].shard, 'shard0');
    assert.equal(list.items[0].value, 'Auto');
    assert.equal(list.items[0].formattedValue, 'Auto');
    assert.equal(list.items[0].tone, 'ok');
    assert.equal(list.items[0].room, 'W1N1');
    assert.equal(list.items[0].entries.length, 3);
  }

  assert.equal(list.items[1].mode, 'identical');
  if (list.items[1].mode === 'identical') {
    assert.equal(list.items[1].formattedValue, '0.75%');
  }

  // Any mismatch in value / tone / room / fmt falls back to per-shard.
  assert.equal(list.items[2].mode, 'per-shard');
  assert.equal(list.items[3].mode, 'per-shard');
  assert.equal(list.items[4].mode, 'per-shard');
  assert.equal(list.items[5].mode, 'per-shard');

  // Identical across a subset of active shards preserves exact participating shards.
  assert.equal(list.items[6].mode, 'identical');
  if (list.items[6].mode === 'identical') {
    assert.deepEqual(list.items[6].shards, ['shard0', 'shard1']);
  }
});

test('planSppAllStatGrid preserves 1-3 cols for single-value items and caps at 2 cols when multi-shard details exist', () => {
  assert.deepEqual(planSppAllStatGrid([]), {columns: 1, rows: []});

  const makeAccount = (label: string): SppAggregatedStatItem => ({
    mode: 'account',
    label,
    shard: 'shard0',
    value: 1,
    formattedValue: '1',
    scope: 'account',
  });
  const makeIdentical = (label: string): SppAggregatedStatItem => ({
    mode: 'identical',
    label,
    shards: ['shard0', 'shard1'],
    shard: 'shard0',
    value: 'OK',
    formattedValue: 'OK',
    entries: [
      {shard: 'shard0', value: 'OK', formattedValue: 'OK'},
      {shard: 'shard1', value: 'OK', formattedValue: 'OK'},
    ],
  });
  const makeSinglePerShard = (label: string): SppAggregatedStatItem => ({
    mode: 'per-shard',
    label,
    entries: [{shard: 'shard0', value: 10, formattedValue: '10'}],
  });
  const makeMultiPerShard = (label: string): SppAggregatedStatItem => ({
    mode: 'per-shard',
    label,
    entries: [
      {shard: 'shard0', value: 10, formattedValue: '10'},
      {shard: 'shard1', value: 20, formattedValue: '20'},
    ],
  });
  const makeMultiAggregated = (label: string): SppAggregatedStatItem => ({
    mode: 'aggregated',
    label,
    agg: 'sum',
    fmt: 'number',
    value: 30,
    formattedValue: '30',
    entries: [
      {shard: 'shard0', value: 10, formattedValue: '10'},
      {shard: 'shard1', value: 20, formattedValue: '20'},
    ],
  });

  // Single-value only: delegates to planSppStatGrid (1-3 columns).
  assert.deepEqual(
    planSppAllStatGrid([makeAccount('A'), makeIdentical('B'), makeSinglePerShard('C')]),
    {columns: 3, rows: [[0, 1, 2]]},
  );
  assert.deepEqual(
    planSppAllStatGrid([
      makeAccount('A'),
      makeIdentical('B'),
      makeSinglePerShard('C'),
      makeAccount('D'),
      makeIdentical('E'),
    ]),
    {
      columns: 3,
      rows: [
        [0, 1, 2],
        [3, 4, null],
      ],
    },
  );

  // Multi-shard per-shard detail: 1 item stays 1 col; >= 2 items cap at 2 cols with null padding.
  assert.deepEqual(planSppAllStatGrid([makeMultiPerShard('A')]), {
    columns: 1,
    rows: [[0]],
  });
  assert.deepEqual(
    planSppAllStatGrid([makeMultiPerShard('A'), makeIdentical('B')]),
    {columns: 2, rows: [[0, 1]]},
  );
  assert.deepEqual(
    planSppAllStatGrid([makeIdentical('A'), makeMultiPerShard('B'), makeAccount('C')]),
    {
      columns: 2,
      rows: [
        [0, 1],
        [2, null],
      ],
    },
  );

  // Multi-shard aggregated detail also caps at 2 cols.
  assert.deepEqual(
    planSppAllStatGrid([
      makeMultiAggregated('A'),
      makeIdentical('B'),
      makeAccount('C'),
      makeIdentical('D'),
      makeAccount('E'),
    ]),
    {
      columns: 2,
      rows: [
        [0, 1],
        [2, 3],
        [4, null],
      ],
    },
  );
});
