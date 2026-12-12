import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ApiBudget, budgetFor} from '../api-budget.ts';
import {ScreepsApiClient} from '../screeps-api.ts';

const stats = '/api/game/map-stats';
const terrain = '/api/game/room-terrain';
test('low remaining disables speculative calls, 429 waits for the later reset and admits one probe', () => {
  const budget = new ApiBudget();
  const limit = {limit: 100, remaining: 20, resetAtMs: 5000, retryAfterMs: null, isRateLimited: false};
  budget.observe(stats, 200, limit, 0);
  assert.equal(budget.reserve(terrain, true, 1), false);
  assert.equal(budget.reserve(terrain, false, 1), true);
  budget.observe(stats, 429, {...limit, retryAfterMs: 8000}, 2000);
  assert.equal(budget.reserve(terrain, false, 9000), false);
  assert.equal(budget.reserve(terrain, false, 10000), true);
  assert.equal(budget.reserve(stats, false, 10001), false);
  budget.observe(terrain, 200, null, 10002);
  assert.ok(budget.reserve(stats, false, 10003));
});

test('preheating cannot spend stats or exhaust interactive capacity; rolling windows reopen', () => {
  const b = new ApiBudget();
  assert.equal(b.reserve(stats, true, 0), false);
  let n = 0;
  while (n < 500 && b.reserve(terrain, true, 0)) n++;
  assert.ok(n > 0 && n < 500 && b.reserve(terrain, false, 1));
  assert.ok(b.reserve(terrain, true, 61000));
  for (let i = 0; i < 150; i++) b.reserve(stats, false, 62000);
  assert.equal(b.reserve(stats, false, 125000), false);
  assert.ok(b.reserve(terrain, false, 125000));
  assert.ok(b.reserve(stats, false, 3700000));
});

test('busy interactive sessions outlast prefetch but still respect endpoint exhaustion and a burst ceiling', () => {
  const budget = new ApiBudget();
  const objects = '/api/game/room-objects';
  for (let i = 0; i < 120; i++) {
    assert.ok(budget.reserve(objects, false, i));
    if (i === 80) assert.equal(budget.reserve(terrain, true, i), false);
  }
  budget.observe(objects, 200, {limit: 120, remaining: 0, resetAtMs: 90000,
    retryAfterMs: null, isRateLimited: false}, 130);
  assert.equal(budget.reserve(objects, false, 131), false);
  assert.ok(budget.reserve(terrain, false, 132));
  for (let i = 0; i < 200; i++) budget.reserve('/api/game/time', false, 140);
  assert.equal(budget.reserve(terrain, false, 150), false);
  assert.ok(budget.reserve(terrain, false, 61000));
  assert.equal(budget.reserve(objects, false, 61000), false);
  assert.ok(budget.reserve(objects, false, 90001));
});

test('cancelling an active probe permits an immediate interactive retry but no speculative probe', async () => {
  const serverUrl = 'https://cancel-probe.invalid';
  const budget = budgetFor(serverUrl);
  budget.observe(stats, 429, null, Date.now() - 61000);
  let calls = 0;
  const api = new ScreepsApiClient({serverUrl, fetch: async (_, init) => {
    if (++calls > 1) return Response.json({ok: 1, objects: []});
    return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('cancel'))));
  }});
  const controller = new AbortController();
  const pending = api.getRoomObjects('W0N1', 'shard3', {signal: controller.signal});
  controller.abort();
  await assert.rejects(pending, /cancel/);
  assert.equal(budget.reserve(terrain, true, Date.now()), false);
  assert.equal((await api.getRoomObjects('W0N2')).ok, 1);
  assert.ok(budget.reserve(terrain, true, Date.now()));
  assert.equal(calls, 2);
});

test('an older response or cancellation cannot release a different request’s probe', () => {
  const budget = new ApiBudget();
  const older = Symbol(), probe = Symbol();
  assert.ok(budget.reserve(terrain, false, 0, older));
  budget.observe(stats, 429, null, 100);
  assert.ok(budget.reserve(stats, false, 61000, probe));
  budget.cancelProbe(older);
  budget.observe(terrain, 200, null, 61001, older);
  assert.equal(budget.reserve(terrain, false, 61002), false);
  budget.cancelProbe(probe);
  assert.ok(budget.reserve(terrain, false, 61003));
});

test('fetch abort releases the probe, while a network failure or an internal timeout freezes it', async () => {
  for (const mode of ['abort', 'failure', 'timeout']) {
    const serverUrl = 'https://' + mode + '-probe.invalid';
    const budget = budgetFor(serverUrl);
    budget.observe(stats, 429, null, Date.now() - 61000);
    const api = new ScreepsApiClient({serverUrl, fetch: async (_, init) => {
      if (mode === 'failure') throw new TypeError('offline');
      const abort = new DOMException('aborted', 'AbortError');
      if (mode === 'abort') throw abort;
      return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(abort)));
    }});
    await assert.rejects(api.getRoomObjects('W0N1', 'shard3', {timeoutMs: 5}));
    assert.equal(budget.reserve(terrain, false, Date.now()), mode === 'abort', mode);
  }
});

test('API reserves before fetch and combines caller cancellation with its timeout', async () => {
  let calls = 0;
  const api = new ScreepsApiClient({serverUrl: 'https://test.invalid', fetch: async (_, init) => {
    calls++;
    return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('cancel'))));
  }});
  await assert.rejects(api.get(stats, {}, {prefetch: true}));
  assert.equal(calls, 0);
  const controller = new AbortController();
  const pending = api.getRoomObjects('W1N1', 'shard0', {signal: controller.signal});
  controller.abort();
  await assert.rejects(pending);
  assert.equal(calls, 1);
});

test('a queued warm request is cancelled without consuming an interactive slot', async () => {
  const budget = new ApiBudget();
  const releaseWarm = await budget.claim(true);
  const controller = new AbortController();
  const queued = budget.claim(true, controller.signal);
  assert.ok(queued instanceof Promise);
  const active = budget.claim(false);
  assert.equal(typeof active, 'function');
  controller.abort();
  await assert.rejects(queued);
  releaseWarm();
  (await active)();
});

test('persistent budget restores freeze without credentials, URLs or room records', async () => {
  const budget = new ApiBudget();
  const now = Date.now();
  budget.restore({read: async () => JSON.stringify({requests: [], freezeUntil: now + 10000}),
    write: async () => {}});
  await budget.ready;
  assert.equal(budget.reserve(terrain, false, now), false);
  assert.equal(budget.reserve(stats, true, now + 11000), false);
});
