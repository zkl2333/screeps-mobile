import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createRoomTickDurationEstimatorState,
  DEFAULT_TICK_DURATION_SECONDS,
  estimateNextTickDuration,
  MAX_ESTIMATED_TICK_SECONDS,
  MIN_ESTIMATED_TICK_SECONDS,
  resolveShardBaselineTickSeconds,
} from '../room-tick-duration.ts';

test('resolveShardBaselineTickSeconds matches shard case-insensitively and clamps to [0.6, 3.5]', () => {
  const shardInfos = [
    {name: 'shard0', rooms: 100, tickDurationMs: 2800},
    {name: 'shard1', rooms: 100, tickDurationMs: 1450},
    {name: 'shard2', rooms: 100, tickDurationMs: 250},
    {name: 'shard3', rooms: 100, tickDurationMs: 6000},
  ];

  assert.equal(resolveShardBaselineTickSeconds(shardInfos, 'shard0'), 2.8);
  assert.equal(resolveShardBaselineTickSeconds(shardInfos, ' SHARD1 '), 1.45);
  assert.equal(resolveShardBaselineTickSeconds(shardInfos, 'shard2'), 0.6);
  assert.equal(resolveShardBaselineTickSeconds(shardInfos, 'shard3'), 3.5);
  assert.equal(resolveShardBaselineTickSeconds(shardInfos, 'shard9'), DEFAULT_TICK_DURATION_SECONDS);
  assert.equal(resolveShardBaselineTickSeconds(undefined, 'shard0'), DEFAULT_TICK_DURATION_SECONDS);
});

test('estimateNextTickDuration guards against partial first-tick subscription interval without polluting EMA', () => {
  let state = createRoomTickDurationEstimatorState();
  const baseline = 2.0;

  // Frame 0: room switch / initial live WS frame at t=1000ms
  const f0 = estimateNextTickDuration(state, {
    roomKey: 'shard0:W14N23',
    gameTime: 100,
    nowMs: 1000,
    baselineSeconds: baseline,
    isReset: true,
  });
  state = f0.state;
  assert.equal(f0.tickDuration, 0);
  assert.equal(f0.isSameTick, false);
  assert.equal(state.observedIntervals, 0);

  // Frame 1: arrives only 180ms later (tail of server tick) -> must return baseline (2.0s), NOT 0.18s or 0.45s
  const f1 = estimateNextTickDuration(state, {
    roomKey: 'shard0:W14N23',
    gameTime: 101,
    nowMs: 1180,
    baselineSeconds: baseline,
  });
  state = f1.state;
  assert.equal(f1.wasPartialFirstInterval, true);
  assert.equal(f1.tickDuration, 2.0);
  assert.equal(state.emaSeconds, null); // EMA remains unpolluted!

  // Frame 2: full tick arrives 2100ms later -> EMA blends baseline (2.0) * 0.6 + 2.1 * 0.4 = 2.04
  const f2 = estimateNextTickDuration(state, {
    roomKey: 'shard0:W14N23',
    gameTime: 102,
    nowMs: 3280,
    baselineSeconds: baseline,
  });
  state = f2.state;
  assert.equal(f2.wasPartialFirstInterval, false);
  assert.ok(Math.abs(f2.tickDuration - 2.04) < 1e-6);
  assert.ok(Math.abs((state.emaSeconds ?? 0) - 2.04) < 1e-6);

  // Same-tick re-emission (e.g. late terrain/visual) -> reports isSameTick=true and preserves state untouched
  const dup = estimateNextTickDuration(state, {
    roomKey: 'shard0:W14N23',
    gameTime: 102,
    nowMs: 3400,
    baselineSeconds: baseline,
  });
  assert.equal(dup.isSameTick, true);
  assert.equal(dup.tickDuration, 0);
  assert.deepEqual(dup.state, state);

  // Frame 3: 2-tick catch-up after 4200ms -> per-tick = 2.1s -> EMA = 2.04*0.6 + 2.1*0.4 = 2.064
  const f3 = estimateNextTickDuration(state, {
    roomKey: 'shard0:W14N23',
    gameTime: 104,
    nowMs: 7480,
    baselineSeconds: baseline,
  });
  state = f3.state;
  assert.equal(f3.isSameTick, false);
  assert.ok(Math.abs(f3.tickDuration - 2.064) < 1e-6);

  // Large jump (> 2 ticks) -> snaps with tickDuration=0 and resets interval count
  const jump = estimateNextTickDuration(state, {
    roomKey: 'shard0:W14N23',
    gameTime: 120,
    nowMs: 9000,
    baselineSeconds: baseline,
  });
  assert.equal(jump.tickDuration, 0);
  assert.equal(jump.state.observedIntervals, 0);
  assert.equal(jump.state.emaSeconds, null);
});

test('estimateNextTickDuration handles terrain-only init followed by first WS frame, clamping, and explicit history duration', () => {
  let state = createRoomTickDurationEstimatorState();

  // Terrain-only init with null gameTime
  const preInit = estimateNextTickDuration(state, {
    roomKey: 'shard1:E1N1',
    gameTime: null,
    nowMs: 1000,
    baselineSeconds: 1.2,
    isReset: true,
  });
  state = preInit.state;
  assert.equal(preInit.tickDuration, 0);
  assert.equal(state.lastGameTime, null);

  // First real WS frame arrives -> snaps cleanly with tickDuration=0
  const wsFirst = estimateNextTickDuration(state, {
    roomKey: 'shard1:E1N1',
    gameTime: 5000,
    nowMs: 1350,
    baselineSeconds: 1.2,
  });
  state = wsFirst.state;
  assert.equal(wsFirst.tickDuration, 0);
  assert.equal(wsFirst.isSameTick, false);
  assert.equal(state.observedIntervals, 0);

  // Full first interval (1.1s >= 1.2*0.65=0.78) -> updates EMA directly
  const wsSecond = estimateNextTickDuration(state, {
    roomKey: 'shard1:E1N1',
    gameTime: 5001,
    nowMs: 2450,
    baselineSeconds: 1.2,
  });
  state = wsSecond.state;
  assert.equal(wsSecond.wasPartialFirstInterval, false);
  assert.ok(wsSecond.tickDuration >= MIN_ESTIMATED_TICK_SECONDS);
  assert.ok(wsSecond.tickDuration <= MAX_ESTIMATED_TICK_SECONDS);
  assert.ok(Math.abs(wsSecond.tickDuration - (1.2 * 0.6 + 1.1 * 0.4)) < 1e-6);

  // Explicit history replay duration bypasses EMA
  const hist = estimateNextTickDuration(state, {
    roomKey: 'shard1:E1N1',
    gameTime: 5002,
    nowMs: 2600,
    explicitSeconds: 0.38,
  });
  assert.equal(hist.tickDuration, 0.38);
  assert.equal(hist.isSameTick, false);
});
