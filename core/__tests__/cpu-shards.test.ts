import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CPU_SHARD_COOLDOWN_MS,
  diffShardCpuAllocation,
  distributeCpuEvenly,
  formatCpuCooldown,
  normalizeShardCpuAllocation,
  validateShardCpuDraft,
} from '../cpu-shards.ts';
import {getActiveLocale, setActiveLocale} from '../i18n/index.ts';

test('normalizeShardCpuAllocation merges me and shardsInfo and computes cooldown', () => {
  const now = 1_700_000_000_000;
  const snap = normalizeShardCpuAllocation(
    {
      cpu: 180,
      cpuShard: {shard0: 90, shard1: 60, shard2: 20},
      cpuShardUpdatedTime: now - 2 * 60 * 60 * 1000,
    },
    {
      shards: [
        {name: 'shard2', tick: 3400, users: 389},
        {name: 'shard0', tick: 3200, users: 612},
        {name: 'shard1', tick: 2900, users: 428},
        {name: 'shard3', tick: 2800, users: 305},
      ],
    },
    now,
  );

  assert.equal(snap.isMultiShard, true);
  assert.equal(snap.totalCpu, 180);
  assert.equal(snap.allocatedCpu, 170);
  assert.equal(snap.unallocatedCpu, 10);
  assert.deepEqual(
    snap.entries.map(e => e.shard),
    ['shard0', 'shard1', 'shard2', 'shard3'],
  );
  assert.equal(snap.entries[0].tickMs, 3200);
  assert.equal(snap.entries[0].users, 612);
  assert.equal(snap.entries[3].currentLimit, 0);
  assert.equal(snap.cooldownRemainingMs, CPU_SHARD_COOLDOWN_MS - 2 * 60 * 60 * 1000);

  // Single shard fallback assigns totalCpu when cpuShard is omitted
  const single = normalizeShardCpuAllocation(
    {cpu: 100},
    {shards: [{name: 'shardSeason', tick: 2500, users: 120}]},
    now,
  );
  assert.equal(single.isMultiShard, false);
  assert.equal(single.entries[0].currentLimit, 100);
  assert.equal(single.cooldownRemainingMs, 0);
});

test('validateShardCpuDraft catches over-allocation, negatives, floats, and unchanged drafts', () => {
  const shards = ['shard0', 'shard1', 'shard2'];
  const current = {shard0: 90, shard1: 60, shard2: 30};

  // Unchanged draft rejected when current is supplied
  const unchanged = validateShardCpuDraft({...current}, 180, shards, current);
  assert.equal(unchanged.ok, false);
  assert.equal(unchanged.hasChanges, false);

  // Over-allocation reports exact overBy
  const over = validateShardCpuDraft({shard0: 100, shard1: 60, shard2: 35}, 180, shards, current);
  assert.equal(over.ok, false);
  assert.equal(over.overBy, 15);
  assert.equal(over.allocated, 195);

  // Negative value rejected
  const neg = validateShardCpuDraft({shard0: -10, shard1: 100, shard2: 50}, 180, shards, current);
  assert.equal(neg.ok, false);

  // Decimal float rejected
  const frac = validateShardCpuDraft({shard0: 89.5, shard1: 60.5, shard2: 30}, 180, shards, current);
  assert.equal(frac.ok, false);

  // Valid change with remaining balance
  const valid = validateShardCpuDraft({shard0: 80, shard1: 60, shard2: 30}, 180, shards, current);
  assert.equal(valid.ok, true);
  assert.equal(valid.allocated, 170);
  assert.equal(valid.remaining, 10);
  assert.equal(valid.overBy, 0);
  assert.equal(valid.hasChanges, true);
});

test('distributeCpuEvenly divides cleanly and assigns remainder in order', () => {
  const even = distributeCpuEvenly(180, ['shard0', 'shard1', 'shard2', 'shard3']);
  assert.deepEqual(even, {shard0: 45, shard1: 45, shard2: 45, shard3: 45});

  const rem = distributeCpuEvenly(100, ['shard0', 'shard1', 'shard2']);
  assert.deepEqual(rem, {shard0: 34, shard1: 33, shard2: 33});
  assert.equal(
    Object.values(rem).reduce((a, b) => a + b, 0),
    100,
  );

  assert.deepEqual(distributeCpuEvenly(100, []), {});
});

test('diffShardCpuAllocation returns only modified shards with deltas', () => {
  const diffs = diffShardCpuAllocation(
    {shard0: 90, shard1: 60, shard2: 30, shard3: 0},
    {shard0: 100, shard1: 60, shard2: 15, shard3: 5},
  );
  assert.deepEqual(diffs, [
    {shard: 'shard0', before: 90, after: 100, delta: 10},
    {shard: 'shard2', before: 30, after: 15, delta: -15},
    {shard: 'shard3', before: 0, after: 5, delta: 5},
  ]);
});

test('formatCpuCooldown formats remaining duration accurately', () => {
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    assert.equal(formatCpuCooldown(0), '当前可立即调整');
    assert.equal(formatCpuCooldown(-500), '当前可立即调整');
    assert.equal(formatCpuCooldown(45 * 60 * 1000), '45 分钟后可再次调整');
    assert.equal(formatCpuCooldown(3 * 60 * 60 * 1000), '3 小时后可再次调整');
    assert.equal(formatCpuCooldown((5 * 60 + 23) * 60 * 1000), '5 小时 23 分钟后可再次调整');

    setActiveLocale('en');
    assert.equal(formatCpuCooldown(0), 'Ready to adjust now');
    assert.equal(formatCpuCooldown(45 * 60 * 1000), 'Available again in 45m');
    assert.equal(formatCpuCooldown(3 * 60 * 60 * 1000), 'Available again in 3h');
    assert.equal(formatCpuCooldown((5 * 60 + 23) * 60 * 1000), 'Available again in 5h 23m');
  } finally {
    setActiveLocale(prevLocale);
  }
});
