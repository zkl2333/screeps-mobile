import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ApiBudget, budgetFor, releaseBudget} from '../api-budget.ts';
import {
  ScreepsApiClient,
  ScreepsApiError,
  registerApiRateLimitObserver,
  type ApiRateLimitEvent,
} from '../screeps-api.ts';

test('short requests are bounded to 4 concurrent slots and queue additional callers cleanly', async () => {
  const budget = new ApiBudget();
  const releases: Array<() => void> = [];
  for (let i = 0; i < 4; i++) {
    const slot = budget.claim(false);
    assert.equal(typeof slot, 'function');
    releases.push(slot as () => void);
  }

  let fifthAcquired = false;
  const fifthPromise = Promise.resolve(budget.claim(false)).then(release => {
    fifthAcquired = true;
    return release;
  });

  await Promise.resolve();
  assert.equal(fifthAcquired, false);

  releases[0]();
  const releaseFifth = await fifthPromise;
  assert.equal(fifthAcquired, true);

  // Idempotent double release must not inflate capacity
  releases[0]();
  releases[1]();
  releases[2]();
  releases[3]();
  releaseFifth();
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
  await assert.rejects(queued, /Aborted/);
  releaseWarm();
  (await active)();
});

test('API client never synthesizes local 429s and forwards real server 429 responses to rate-limit listeners', async () => {
  const serverUrl = 'https://screeps.com';
  const token = 'test-token-no-local-quota';
  let calls = 0;
  const events: ApiRateLimitEvent[] = [];
  const unsubscribe = registerApiRateLimitObserver(event => {
    if (event.serverUrl === serverUrl) events.push(event);
  });

  try {
    const api = new ScreepsApiClient({
      serverUrl,
      token,
      fetch: async () => {
        calls++;
        if (calls <= 60) {
          return Response.json({ok: 1, stats: {}});
        }
        return new Response(JSON.stringify({error: 'Rate limit exceeded'}), {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'X-RateLimit-Limit': '60',
            'X-RateLimit-Remaining': '0',
            'Retry-After': '30',
          },
        });
      },
    });

    // Previously blocked locally at 48 map-stats/hour; now all 60 requests reach server freely.
    for (let i = 0; i < 60; i++) {
      const res = await api.post('/api/game/map-stats', {rooms: ['W1N1'], statName: 'owner0'});
      assert.equal(res.ok, 1);
    }
    assert.equal(calls, 60);

    // Prefetch map-stats is no longer rejected locally either.
    await assert.rejects(
      api.post('/api/game/map-stats', {rooms: ['W1N1'], statName: 'owner0'}, {}, {prefetch: true}),
      (err: unknown) => {
        assert.ok(err instanceof ScreepsApiError);
        assert.equal(err.status, 429);
        assert.equal(err.rateLimit?.isRateLimited, true);
        return true;
      },
    );
    assert.equal(calls, 61);
    assert.equal(events.length, 1);
    assert.equal(events[0].status, 429);
    assert.equal(events[0].rateLimit.isRateLimited, true);

    // Subsequent requests are NOT frozen locally after a 429; the server stays authoritative.
    await assert.rejects(
      api.post('/api/game/map-stats', {rooms: ['W1N1'], statName: 'owner0'}),
      (err: unknown) => err instanceof ScreepsApiError && err.status === 429,
    );
    assert.equal(calls, 62);
  } finally {
    unsubscribe();
    releaseBudget(serverUrl, token);
  }
});

test('API client combines caller cancellation with request concurrency release', async () => {
  const serverUrl = 'https://cancel-concurrency.invalid';
  let calls = 0;
  const api = new ScreepsApiClient({
    serverUrl,
    fetch: async (_, init) => {
      calls++;
      return new Promise((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new Error('cancel'))),
      );
    },
  });

  const controller = new AbortController();
  const pending = api.getRoomObjects('W1N1', 'shard0', {signal: controller.signal});
  controller.abort();
  await assert.rejects(pending);
  assert.equal(calls, 1);

  const budget = budgetFor(serverUrl);
  const s1 = budget.claim(false);
  const s2 = budget.claim(false);
  const s3 = budget.claim(false);
  const s4 = budget.claim(false);
  assert.equal(typeof s1, 'function');
  assert.equal(typeof s2, 'function');
  assert.equal(typeof s3, 'function');
  assert.equal(typeof s4, 'function');
  (s1 as () => void)();
  (s2 as () => void)();
  (s3 as () => void)();
  (s4 as () => void)();
  releaseBudget(serverUrl);
});
