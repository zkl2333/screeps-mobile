import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PERSISTENT_CACHE_SCHEMA_VERSION,
  PersistentJsonCache,
  type PersistentCacheStorage,
} from '../persistent-cache.ts';
import type {ScreepsUserOverviewResponse} from '../screeps-api.ts';
import {
  isOverviewStatsPayloadValid,
  isStartupSplashReady,
} from '../startup-bootstrap.ts';

function createMemoryStorage(initial: string | null = null): PersistentCacheStorage & {
  value: string | null;
} {
  return {
    value: initial,
    async read() {
      return this.value;
    },
    async write(serialized: string) {
      this.value = serialized;
    },
    async remove() {
      this.value = null;
    },
  };
}

test('isStartupSplashReady gates on settings, auth hydration, unauthenticated login route, and fallback timeout', () => {
  assert.equal(
    isStartupSplashReady({
      settingsLoaded: false,
      authHydrated: true,
      authMode: 'live',
      inLoginRoute: false,
      fallbackElapsed: false,
    }),
    false,
  );

  assert.equal(
    isStartupSplashReady({
      settingsLoaded: true,
      authHydrated: false,
      authMode: 'unauthenticated',
      inLoginRoute: true,
      fallbackElapsed: false,
    }),
    false,
  );

  // Unauthenticated must wait for /login route to settle before revealing UI
  assert.equal(
    isStartupSplashReady({
      settingsLoaded: true,
      authHydrated: true,
      authMode: 'unauthenticated',
      inLoginRoute: false,
      fallbackElapsed: false,
    }),
    false,
  );

  assert.equal(
    isStartupSplashReady({
      settingsLoaded: true,
      authHydrated: true,
      authMode: 'unauthenticated',
      inLoginRoute: true,
      fallbackElapsed: false,
    }),
    true,
  );

  // Authenticated live and demo sessions are ready once settings and auth are hydrated
  assert.equal(
    isStartupSplashReady({
      settingsLoaded: true,
      authHydrated: true,
      authMode: 'live',
      inLoginRoute: false,
      fallbackElapsed: false,
    }),
    true,
  );

  assert.equal(
    isStartupSplashReady({
      settingsLoaded: true,
      authHydrated: true,
      authMode: 'demo',
      inLoginRoute: false,
      fallbackElapsed: false,
    }),
    true,
  );

  // Fallback timeout always releases the splash screen regardless of pending local states
  assert.equal(
    isStartupSplashReady({
      settingsLoaded: false,
      authHydrated: false,
      authMode: 'unauthenticated',
      inLoginRoute: false,
      fallbackElapsed: true,
    }),
    true,
  );
});

test('isOverviewStatsPayloadValid accepts valid Screeps overview payloads and rejects empty or error payloads', () => {
  assert.equal(
    isOverviewStatsPayloadValid({
      ok: 1,
      shards: {
        shard0: {
          rooms: ['W1N1'],
          stats: {W1N1: [{endTime: 1710000000000, value: 1200}]},
        },
      },
    }),
    true,
  );

  assert.equal(
    isOverviewStatsPayloadValid({
      stats: {W1N1: [{endTime: 100, value: 50}]},
    }),
    true,
  );

  assert.equal(
    isOverviewStatsPayloadValid({
      ok: 1,
      stats: [{endTime: 100, value: 50}],
    }),
    true,
  );

  assert.equal(
    isOverviewStatsPayloadValid({
      totals: {energyHarvested: 4200},
    }),
    true,
  );

  assert.equal(
    isOverviewStatsPayloadValid({
      rooms: ['W1N1'],
    }),
    true,
  );

  // Error responses and non-1 ok values must be rejected
  assert.equal(
    isOverviewStatsPayloadValid({
      error: 'unauthorized',
      stats: {W1N1: [{endTime: 100, value: 50}]},
    }),
    false,
  );
  assert.equal(
    isOverviewStatsPayloadValid({
      ok: 0,
      stats: {W1N1: [{endTime: 100, value: 50}]},
    }),
    false,
  );
  assert.equal(
    isOverviewStatsPayloadValid({
      ok: null,
      stats: {W1N1: [{endTime: 100, value: 50}]},
    }),
    false,
  );

  // Empty objects / empty containers / non-objects must be rejected
  assert.equal(isOverviewStatsPayloadValid({}), false);
  assert.equal(isOverviewStatsPayloadValid({ok: 1}), false);
  assert.equal(
    isOverviewStatsPayloadValid({ok: 1, shards: {}, stats: [], totals: {}, rooms: []}),
    false,
  );
  assert.equal(isOverviewStatsPayloadValid([]), false);
  assert.equal(isOverviewStatsPayloadValid([{endTime: 100, value: 50}]), false);
  assert.equal(isOverviewStatsPayloadValid(null), false);
  assert.equal(isOverviewStatsPayloadValid(undefined), false);
  assert.equal(isOverviewStatsPayloadValid('stats'), false);
  assert.equal(isOverviewStatsPayloadValid(42), false);
});

test('isOverviewStatsPayloadValid self-heals invalid disk entries during PersistentJsonCache hydration', async () => {
  const validPayload: ScreepsUserOverviewResponse = {
    ok: 1,
    shards: {
      shard3: {
        rooms: ['E1S1'],
        stats: {E1S1: [{endTime: 1710000000000, value: 300}]},
      },
    },
  };
  const diskPayload = JSON.stringify({
    version: PERSISTENT_CACHE_SCHEMA_VERSION,
    entries: {
      'https://screeps.com|acc_1|energyHarvested|8': {
        value: validPayload,
        fetchedAt: 1_000,
        accessedAt: 1_000,
      },
      'https://screeps.com|acc_1|energyControl|8': {
        value: {ok: 0, error: 'rate limit'},
        fetchedAt: 1_000,
        accessedAt: 1_000,
      },
      'https://screeps.com|acc_1|creepsProduced|8': {
        value: {ok: 1, shards: {}},
        fetchedAt: 1_000,
        accessedAt: 1_000,
      },
    },
  });

  const storage = createMemoryStorage(diskPayload);
  const cache = new PersistentJsonCache<ScreepsUserOverviewResponse>({
    storage,
    now: () => 2_000,
    ttlMs: 3 * 60 * 1000,
    staleWhileRevalidate: true,
    persistDebounceMs: 0,
    validateValue: raw => (isOverviewStatsPayloadValid(raw) ? raw : null),
  });

  await cache.hydrate();
  await cache.flushPersistence();

  assert.equal(cache.getStats().entryCount, 1);
  assert.deepEqual(cache.get('https://screeps.com|acc_1|energyHarvested|8'), validPayload);
  assert.equal(cache.get('https://screeps.com|acc_1|energyControl|8'), null);
  assert.equal(cache.get('https://screeps.com|acc_1|creepsProduced|8'), null);
});
