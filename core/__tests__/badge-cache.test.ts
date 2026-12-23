import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BADGE_CACHE_SCHEMA_VERSION,
  BADGE_CACHE_TTL_MS,
  buildOfficialBadgeCacheKey,
  collectWorldBadgePrefetchUsernames,
  deserializeBadgeCachePayload,
  encodeOfficialBadgeSvgDataUri,
  normalizeBadgeServerUrl,
  OfficialBadgeCacheStore,
  resolvePlayerBadgePresentation,
  resolveWebViewBadgeUri,
  serializeBadgeCacheEntries,
  type BadgeCacheEntry,
  type BadgeCacheStorage,
} from '../badge-cache.ts';

const SAMPLE_SVG_A =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#38bdf8"/></svg>';
const SAMPLE_SVG_B =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="10" y="10" width="80" height="80" fill="#f59e0b"/></svg>';
const SAMPLE_SVG_C =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><polygon points="50,10 90,90 10,90" fill="#22c55e"/></svg>';
const SAMPLE_SVG_INVADER =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="32" fill="#ef4444"/></svg>';

function createMemoryStorage(initial: string | null = null): BadgeCacheStorage & {
  value: string | null;
  readCount: number;
  writeCount: number;
} {
  return {
    value: initial,
    readCount: 0,
    writeCount: 0,
    async read() {
      this.readCount += 1;
      return this.value;
    },
    async write(serialized: string) {
      this.writeCount += 1;
      this.value = serialized;
    },
  };
}

test('normalizeBadgeServerUrl and buildOfficialBadgeCacheKey canonicalize keys and reject unfetchable users', () => {
  assert.equal(normalizeBadgeServerUrl('  https://screeps.com/// '), 'https://screeps.com');
  assert.equal(
    buildOfficialBadgeCacheKey('https://screeps.com/', ' Alice '),
    'https://screeps.com|Alice',
  );
  assert.equal(
    buildOfficialBadgeCacheKey('https://screeps.com', 'invader'),
    'https://screeps.com|Invader',
  );
  assert.equal(buildOfficialBadgeCacheKey('https://screeps.com', 'Source Keeper'), null);
  assert.equal(buildOfficialBadgeCacheKey('https://screeps.com', '2'), null);
  assert.equal(buildOfficialBadgeCacheKey('https://screeps.com', '3'), null);
  assert.equal(buildOfficialBadgeCacheKey('', 'Alice'), null);
});

test('encodeOfficialBadgeSvgDataUri sanitizes SVG, injects 128x128 dimensions, and rejects empty SVGs', () => {
  assert.equal(encodeOfficialBadgeSvgDataUri('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), null);
  assert.equal(encodeOfficialBadgeSvgDataUri('not an svg'), null);

  const uri = encodeOfficialBadgeSvgDataUri(
    '<svg viewBox="0 0 100 100"><script>alert(1)</script><circle cx="50" cy="50" r="30"/></svg>',
  );
  assert.ok(uri && uri.startsWith('data:image/svg+xml;base64,'));
  const decoded = Buffer.from(uri.replace('data:image/svg+xml;base64,', ''), 'base64').toString('utf8');
  assert.match(decoded, /width="128"/);
  assert.match(decoded, /height="128"/);
  assert.doesNotMatch(decoded, /<script/i);
});

test('serializeBadgeCacheEntries and deserializeBadgeCachePayload handle round-trip, LRU truncation, and corrupted inputs', () => {
  const entries = new Map<string, BadgeCacheEntry>([
    ['https://screeps.com|Oldest', {xml: SAMPLE_SVG_A, dataUri: null, fetchedAt: 1000, accessedAt: 1000}],
    ['https://screeps.com|Middle', {xml: SAMPLE_SVG_B, dataUri: null, fetchedAt: 2000, accessedAt: 2000}],
    ['https://screeps.com|Newest', {xml: SAMPLE_SVG_C, dataUri: null, fetchedAt: 3000, accessedAt: 3000}],
  ]);

  const json = serializeBadgeCacheEntries(entries, 2);
  const parsed = deserializeBadgeCachePayload(json, {maxEntries: 10, nowMs: 5000});
  assert.equal(parsed.corrupted, false);
  assert.deepEqual(
    parsed.entries.map(([k]) => k),
    ['https://screeps.com|Middle', 'https://screeps.com|Newest'],
  );

  // Corrupted JSON & version mismatch
  assert.deepEqual(deserializeBadgeCachePayload('{broken json'), {entries: [], corrupted: true});
  assert.deepEqual(
    deserializeBadgeCachePayload(JSON.stringify({version: BADGE_CACHE_SCHEMA_VERSION + 1, entries: {}})),
    {entries: [], corrupted: true},
  );
  assert.deepEqual(deserializeBadgeCachePayload('[]'), {entries: [], corrupted: true});

  // Partial corruption: drops invalid entries while preserving valid ones and marking corrupted=true
  const mixedPayload = JSON.stringify({
    version: BADGE_CACHE_SCHEMA_VERSION,
    entries: {
      'https://screeps.com|Good': {xml: SAMPLE_SVG_A, fetchedAt: 1000, accessedAt: 1500},
      'badkey_without_pipe': {xml: SAMPLE_SVG_B, fetchedAt: 1000, accessedAt: 1000},
      'https://screeps.com|EmptySvg': {
        xml: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        fetchedAt: 1000,
        accessedAt: 1000,
      },
      'https://screeps.com|DirtySvg': {
        xml: '<svg viewBox="0 0 100 100"><script>bad()</script><circle cx="50" cy="50" r="20"/></svg>',
        fetchedAt: 1200,
        accessedAt: 1200,
      },
    },
  });
  const recovered = deserializeBadgeCachePayload(mixedPayload, {maxEntries: 10, nowMs: 9000});
  assert.equal(recovered.corrupted, true);
  assert.equal(recovered.entries.length, 2);
  assert.equal(recovered.entries[0][0], 'https://screeps.com|DirtySvg');
  assert.doesNotMatch(recovered.entries[0][1].xml, /<script/i);
  assert.equal(recovered.entries[1][0], 'https://screeps.com|Good');
});

test('OfficialBadgeCacheStore deduplicates concurrent fetches, enforces negative cache TTL, and derives consistent Data URIs', async () => {
  let nowMs = 100_000;
  const fetchCalls: string[] = [];
  let releaseAlice!: (svg: string | null) => void;

  const store = new OfficialBadgeCacheStore({
    storage: null,
    now: () => nowMs,
    negativeTtlMs: 30_000,
    maxConcurrency: 2,
    fetcher: async ({username}) => {
      fetchCalls.push(username);
      if (username === 'Alice') {
        return new Promise<string | null>(resolve => {
          releaseAlice = resolve;
        });
      }
      if (username === 'Invader') {
        return SAMPLE_SVG_INVADER;
      }
      return null; // Simulate failure / empty badge for MissingUser
    },
  });

  // Concurrent requests from PlayerBadge (ensureBadge) + World/Room (prefetchBadges) share one request
  const loadedCallbacks: Array<{username: string; uri: string}> = [];
  const p1 = store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice'});
  const p2 = store.ensureBadge({serverUrl: 'https://screeps.com/', username: ' Alice '});
  const p3 = store.prefetchBadges({
    serverUrl: 'https://screeps.com',
    usernames: ['Alice', 'invader', 'MissingUser', 'Source Keeper'],
    onBadgeLoaded: (username, uri) => loadedCallbacks.push({username, uri}),
  });

  // Wait a microtask for hydration/enqueue
  await Promise.resolve();
  assert.equal(store.getSnapshot('https://screeps.com', 'Alice').status, 'loading');
  assert.equal(store.getRenderToken('https://screeps.com', 'Alice'), 'loading');

  releaseAlice(SAMPLE_SVG_A);
  const [r1, r2] = await Promise.all([p1, p2, p3]);
  assert.equal(r1, SAMPLE_SVG_A);
  assert.equal(r2, SAMPLE_SVG_A);

  // Alice only fetched once; Source Keeper never fetched
  assert.deepEqual(
    fetchCalls.slice().sort(),
    ['Alice', 'Invader', 'MissingUser'],
  );

  // XML and Data URI consistency across both accessors
  const aliceSnap = store.getSnapshot('https://screeps.com', 'Alice');
  assert.equal(aliceSnap.status, 'ready');
  assert.equal(aliceSnap.xml, SAMPLE_SVG_A);
  assert.equal(aliceSnap.dataUri, encodeOfficialBadgeSvgDataUri(SAMPLE_SVG_A));
  assert.equal(store.getCachedDataUri('https://screeps.com/', 'Alice'), aliceSnap.dataUri);
  assert.deepEqual(
    store.getCachedDataUriMap('https://screeps.com', ['Alice', 'Invader', 'MissingUser']),
    {
      Alice: encodeOfficialBadgeSvgDataUri(SAMPLE_SVG_A)!,
      Invader: encodeOfficialBadgeSvgDataUri(SAMPLE_SVG_INVADER)!,
    },
  );
  assert.ok(loadedCallbacks.some(c => c.username === 'Alice' && c.uri === aliceSnap.dataUri));
  assert.ok(loadedCallbacks.some(c => c.username === 'Invader'));

  // MissingUser entered negative cache
  assert.equal(store.getSnapshot('https://screeps.com', 'MissingUser').status, 'failed');
  assert.equal(store.getRenderToken('https://screeps.com', 'MissingUser'), 'failed');

  // Re-requesting within negative TTL does not hit fetcher again
  const callCountBefore = fetchCalls.length;
  assert.equal(await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'MissingUser'}), null);
  assert.equal(fetchCalls.length, callCountBefore);

  // After negative TTL expires, status returns to idle and fetch retries
  nowMs += 31_000;
  assert.equal(store.getSnapshot('https://screeps.com', 'MissingUser').status, 'idle');
  await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'MissingUser'});
  assert.equal(fetchCalls.length, callCountBefore + 1);
});

test('OfficialBadgeCacheStore hydrates idempotently from storage, self-heals corrupted disk files, and persists LRU eviction', async () => {
  let nowMs = 500_000;
  const initialPersisted = JSON.stringify({
    version: BADGE_CACHE_SCHEMA_VERSION,
    entries: {
      'https://screeps.com|DiskUser': {
        xml: SAMPLE_SVG_A,
        fetchedAt: nowMs - 10_000,
        accessedAt: nowMs - 5_000,
      },
      'corrupted_entry': {xml: 'invalid', fetchedAt: 0, accessedAt: 0},
    },
  });
  const storage = createMemoryStorage(initialPersisted);
  const fetched: string[] = [];

  const store = new OfficialBadgeCacheStore({
    storage,
    now: () => nowMs,
    maxEntries: 2,
    persistDebounceMs: 0,
    fetcher: async ({username}) => {
      fetched.push(username);
      if (username === 'UserB') return SAMPLE_SVG_B;
      if (username === 'UserC') return SAMPLE_SVG_C;
      return null;
    },
  });

  // Concurrent hydrate() calls only read storage once
  await Promise.all([store.hydrate(), store.hydrate(), store.hydrate()]);
  assert.equal(storage.readCount, 1);
  assert.equal(store.isHydrated(), true);
  assert.equal(store.getCachedXml('https://screeps.com', 'DiskUser'), SAMPLE_SVG_A);

  // Self-healed write removed the corrupted entry
  await store.flushPersistence();
  assert.ok(storage.writeCount >= 1);
  assert.equal(deserializeBadgeCachePayload(storage.value!).corrupted, false);

  // Disk hit never triggers network fetch
  assert.equal(await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'DiskUser'}), SAMPLE_SVG_A);
  assert.deepEqual(fetched, []);

  // Touch DiskUser at t+1000, add UserB at t+2000, touch DiskUser at t+3000, add UserC at t+4000 -> UserB evicted (maxEntries=2)
  nowMs += 1_000;
  store.getCachedXml('https://screeps.com', 'DiskUser');
  nowMs += 1_000;
  await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'UserB'});
  nowMs += 1_000;
  store.getCachedXml('https://screeps.com', 'DiskUser');
  nowMs += 1_000;
  await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'UserC'});
  await store.flushPersistence();

  assert.equal(store.getEntryCount(), 2);
  assert.equal(store.getCachedXml('https://screeps.com', 'DiskUser'), SAMPLE_SVG_A);
  assert.equal(store.getCachedXml('https://screeps.com', 'UserC'), SAMPLE_SVG_C);
  assert.equal(store.getCachedXml('https://screeps.com', 'UserB'), null);

  // Re-hydrating a fresh store from persisted JSON restores the exact 2 LRU entries
  const coldStore = new OfficialBadgeCacheStore({
    storage: createMemoryStorage(storage.value),
    now: () => nowMs,
    fetcher: async () => null,
  });
  await coldStore.hydrate();
  assert.equal(coldStore.getCachedXml('https://screeps.com', 'DiskUser'), SAMPLE_SVG_A);
  assert.equal(coldStore.getCachedXml('https://screeps.com', 'UserC'), SAMPLE_SVG_C);
  assert.equal(coldStore.getCachedXml('https://screeps.com', 'UserB'), null);
});

test('OfficialBadgeCacheStore supports stale-while-revalidate without flashing or degrading on refresh failure', async () => {
  let nowMs = 1_000_000;
  let serverSvg: string | null = SAMPLE_SVG_A;
  let fetchCount = 0;
  let listenerCalls = 0;
  const storage = createMemoryStorage(null);

  const store = new OfficialBadgeCacheStore({
    storage,
    now: () => nowMs,
    ttlMs: 10_000,
    staleRefreshCooldownMs: 60_000,
    persistDebounceMs: 0,
    fetcher: async () => {
      fetchCount += 1;
      return serverSvg;
    },
  });
  store.subscribe(() => {
    listenerCalls += 1;
  });

  await store.hydrate();
  assert.equal(await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice'}), SAMPLE_SVG_A);
  assert.equal(fetchCount, 1);

  // Advance past TTL -> stale snapshot still returns old SVG immediately (status: 'ready', isStale: true)
  nowMs += 15_000;
  const staleSnap = store.getSnapshot('https://screeps.com', 'Alice');
  assert.equal(staleSnap.status, 'ready');
  assert.equal(staleSnap.isStale, true);
  assert.equal(staleSnap.xml, SAMPLE_SVG_A);

  // Transient refresh failure preserves old SVG and enters cooldown
  serverSvg = null;
  const listenerBeforeFail = listenerCalls;
  const immediateResult = await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice'});
  assert.equal(immediateResult, SAMPLE_SVG_A);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(fetchCount, 2);
  assert.equal(store.getSnapshot('https://screeps.com', 'Alice').xml, SAMPLE_SVG_A);
  assert.equal(store.getSnapshot('https://screeps.com', 'Alice').status, 'ready');
  assert.equal(listenerCalls, listenerBeforeFail);

  // Within cooldown, no duplicate background refresh
  await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice'});
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(fetchCount, 2);

  // After cooldown, server returns updated SVG -> updates cache, dataUri, disk, and notifies subscribers
  nowMs += 65_000;
  serverSvg = SAMPLE_SVG_B;
  const beforeUpdateNotify = listenerCalls;
  await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice'});
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(fetchCount, 3);
  const updatedSnap = store.getSnapshot('https://screeps.com', 'Alice');
  assert.equal(updatedSnap.xml, SAMPLE_SVG_B);
  assert.equal(updatedSnap.dataUri, encodeOfficialBadgeSvgDataUri(SAMPLE_SVG_B));
  assert.equal(updatedSnap.isStale, false);
  assert.ok(listenerCalls > beforeUpdateNotify);
});

test('resolvePlayerBadgePresentation decides official vs placeholder vs fallback across all modes and cache states', () => {
  // Live mode: cache hit renders official immediately
  assert.deepEqual(
    resolvePlayerBadgePresentation({
      mode: 'live',
      hasServerUrl: true,
      canFetchOfficial: true,
      cacheStatus: 'ready',
      officialXml: SAMPLE_SVG_A,
    }),
    {kind: 'official', shouldRequestOfficial: false},
  );

  // Live mode: idle or loading renders neutral placeholder (never flashes colored fallback)
  assert.deepEqual(
    resolvePlayerBadgePresentation({
      mode: 'live',
      hasServerUrl: true,
      canFetchOfficial: true,
      cacheStatus: 'idle',
      officialXml: null,
    }),
    {kind: 'placeholder', shouldRequestOfficial: true},
  );
  assert.deepEqual(
    resolvePlayerBadgePresentation({
      mode: 'live',
      hasServerUrl: true,
      canFetchOfficial: true,
      cacheStatus: 'loading',
      officialXml: null,
    }),
    {kind: 'placeholder', shouldRequestOfficial: true},
  );

  // Live mode: explicit failure / negative cache falls back to procedural badge
  assert.deepEqual(
    resolvePlayerBadgePresentation({
      mode: 'live',
      hasServerUrl: true,
      canFetchOfficial: true,
      cacheStatus: 'failed',
      officialXml: null,
    }),
    {kind: 'fallback', shouldRequestOfficial: false},
  );

  // Demo / unauthenticated / missing serverUrl / unfetchable NPC -> fallback immediately
  for (const params of [
    {mode: 'demo' as const, hasServerUrl: true, canFetchOfficial: true, cacheStatus: 'idle' as const, officialXml: null},
    {mode: 'unauthenticated' as const, hasServerUrl: true, canFetchOfficial: true, cacheStatus: 'idle' as const, officialXml: null},
    {mode: 'live' as const, hasServerUrl: false, canFetchOfficial: true, cacheStatus: 'idle' as const, officialXml: null},
    {mode: 'live' as const, hasServerUrl: true, canFetchOfficial: false, cacheStatus: 'idle' as const, officialXml: null},
  ]) {
    assert.deepEqual(resolvePlayerBadgePresentation(params), {
      kind: 'fallback',
      shouldRequestOfficial: false,
    });
  }
});

test('resolveWebViewBadgeUri suppresses fake fallback during live loading and allows it in demo or after explicit failure', () => {
  let fallbackCalls = 0;
  const getFallback = () => {
    fallbackCalls += 1;
    return 'data:image/svg+xml;base64,FALLBACK';
  };
  const officialUri = 'data:image/svg+xml;base64,OFFICIAL';

  // Live hit -> official URI without touching fallback
  assert.equal(
    resolveWebViewBadgeUri({
      mode: 'live',
      hasServerUrl: true,
      canFetchOfficial: true,
      cacheStatus: 'ready',
      officialDataUri: officialUri,
      getFallbackUri: getFallback,
    }),
    officialUri,
  );
  assert.equal(fallbackCalls, 0);

  // Live idle / loading -> null without touching fallback
  assert.equal(
    resolveWebViewBadgeUri({
      mode: 'live',
      hasServerUrl: true,
      canFetchOfficial: true,
      cacheStatus: 'idle',
      officialDataUri: null,
      getFallbackUri: getFallback,
    }),
    null,
  );
  assert.equal(
    resolveWebViewBadgeUri({
      mode: 'live',
      hasServerUrl: true,
      canFetchOfficial: true,
      cacheStatus: 'loading',
      officialDataUri: null,
      getFallbackUri: getFallback,
    }),
    null,
  );
  assert.equal(fallbackCalls, 0);

  // Live explicit failure -> fallback allowed
  assert.equal(
    resolveWebViewBadgeUri({
      mode: 'live',
      hasServerUrl: true,
      canFetchOfficial: true,
      cacheStatus: 'failed',
      officialDataUri: null,
      getFallbackUri: getFallback,
    }),
    'data:image/svg+xml;base64,FALLBACK',
  );
  assert.equal(fallbackCalls, 1);

  // Demo mode -> fallback allowed immediately
  assert.equal(
    resolveWebViewBadgeUri({
      mode: 'demo',
      hasServerUrl: true,
      canFetchOfficial: true,
      cacheStatus: 'idle',
      officialDataUri: null,
      getFallbackUri: getFallback,
    }),
    'data:image/svg+xml;base64,FALLBACK',
  );
  assert.equal(fallbackCalls, 2);
});

test('OfficialBadgeCacheStore getStats and clear empty memory/storage, cancel pending persist, and notify subscribers', async () => {
  let removeCalls = 0;
  const baseStorage = createMemoryStorage();
  const storage: BadgeCacheStorage & typeof baseStorage = {
    ...baseStorage,
    async remove() {
      removeCalls += 1;
      this.value = null;
    },
  };

  const store = new OfficialBadgeCacheStore({
    storage,
    persistDebounceMs: 40,
    fetcher: async ({username}) => (username === 'Alice' ? SAMPLE_SVG_A : SAMPLE_SVG_B),
  });

  assert.deepEqual(store.getStats(), {entryCount: 0, bytes: 0});

  await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice'});
  await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Bob'});

  const statsBeforeFlush = store.getStats();
  assert.equal(statsBeforeFlush.entryCount, 2);
  assert.ok(statsBeforeFlush.bytes > 0);

  await store.flushPersistence();
  assert.ok(storage.value);
  assert.equal(store.getStats().bytes, Buffer.byteLength(storage.value, 'utf8'));

  // Trigger another pending debounced write and clear before timer fires
  const revBeforeClear = store.getRevision();
  let notified = 0;
  const unsub = store.subscribe(() => {
    notified += 1;
  });

  await store.clear();
  await new Promise(resolve => setTimeout(resolve, 60));

  assert.deepEqual(store.getStats(), {entryCount: 0, bytes: 0});
  assert.equal(store.getCachedXml('https://screeps.com', 'Alice'), null);
  assert.equal(removeCalls, 1);
  assert.equal(storage.value, null);
  assert.ok(store.getRevision() > revBeforeClear);
  assert.equal(notified, 1);

  unsub();
});

test('visible badges jump prefetch newest first, share demand and skip abandoned work before stale refresh', async () => {
  const serverUrl = 'https://screeps.com';
  const calls: string[] = [];
  let now = 1;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const store = new OfficialBadgeCacheStore({
    now: () => now, ttlMs: 1000, maxConcurrency: 1,
    fetcher: async ({username}) => {
      calls.push(username);
      await gate;
      return SAMPLE_SVG_A;
    },
  });
  await store.seedBadgeXml(serverUrl, 'stale', SAMPLE_SVG_B);
  now += 2000;
  const active = store.ensureBadge({serverUrl, username: 'active'});
  await store.ensureBadge({serverUrl, username: 'stale'});
  const prefetch = store.prefetchBadges({serverUrl, usernames: ['ordinary']});
  let cancelled = false;
  const shared = store.ensureBadge({serverUrl, username: 'shared', isStillNeeded: () => !cancelled});
  const visible = (username: string, isStillNeeded?: () => boolean) =>
    store.ensureBadge({serverUrl: serverUrl + '/', username, priority: 'high', isStillNeeded});
  const older = visible('older');
  const newer = visible('newer');
  const promoted = visible('shared');
  const abandoned = visible('gone', () => !cancelled);
  cancelled = true;
  const changes: string[] = [];
  store.subscribe(() => changes.push(store.getRenderToken(serverUrl, 'gone')));
  release();
  await Promise.all([active, prefetch, older, newer, shared, promoted, abandoned]);
  assert.deepEqual(calls, ['active', 'shared', 'newer', 'older', 'ordinary', 'stale']);
  assert.equal(await abandoned, null);
  assert.ok(changes.includes('idle'));
  assert.equal(await visible('gone'), SAMPLE_SVG_A);
});

test('default workers start six independent requests and wait for a slot before starting the next', async () => {
  const calls: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const store = new OfficialBadgeCacheStore({fetcher: async ({username}) => {
    calls.push(username);
    await gate;
    return SAMPLE_SVG_A;
  }});
  await store.hydrate();
  const usernames = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const pending = store.prefetchBadges({serverUrl: 'https://screeps.com', usernames});
  assert.deepEqual(calls, usernames.slice(0, 6));
  release();
  await pending;
  assert.deepEqual(calls, usernames);
});

test('failure expiry wakes mounted subscribers and allows a successful retry', async t => {
  t.mock.timers.enable({apis: ['Date', 'setTimeout']});
  let attempts = 0;
  const params = {serverUrl: 'https://screeps.com', username: 'Alice'};
  const store = new OfficialBadgeCacheStore({fetcher: async () => ++attempts === 1 ? null : SAMPLE_SVG_A});
  const changes: string[] = [];
  store.subscribe(() => changes.push(store.getRenderToken(params.serverUrl, params.username)));
  await store.ensureBadge(params);
  t.mock.timers.tick(29_999);
  assert.equal(await store.ensureBadge(params), null);
  assert.equal(changes.at(-1), 'failed');
  t.mock.timers.tick(1);
  assert.equal(changes.at(-1), 'idle');
  assert.equal(await store.ensureBadge(params), SAMPLE_SVG_A);
});

test('server keys strip trailing slashes while isolating main, season, PTR, and private servers', async () => {
  const serverUrl = 'https://screeps.com';
  const storage = createMemoryStorage(JSON.stringify({version: BADGE_CACHE_SCHEMA_VERSION, entries: {
    'https://screeps.com/|Alice': {xml: SAMPLE_SVG_B, fetchedAt: 20, accessedAt: 30},
    'https://screeps.com|Alice': {xml: SAMPLE_SVG_A, fetchedAt: 10, accessedAt: 40},
    'https://screeps.com/season|Alice': {xml: SAMPLE_SVG_C, fetchedAt: 25, accessedAt: 25},
    'https://screeps.com/ptr|Alice': {xml: SAMPLE_SVG_A, fetchedAt: 15, accessedAt: 15},
  }}));
  const store = new OfficialBadgeCacheStore({storage, fetcher: async () => null});
  await store.hydrate();
  await store.flushPersistence();
  assert.deepEqual(JSON.parse(storage.value!).entries, {
    'https://screeps.com|Alice': {xml: SAMPLE_SVG_B, fetchedAt: 20, accessedAt: 40},
    'https://screeps.com/season|Alice': {xml: SAMPLE_SVG_C, fetchedAt: 25, accessedAt: 25},
    'https://screeps.com/ptr|Alice': {xml: SAMPLE_SVG_A, fetchedAt: 15, accessedAt: 15},
  });
  assert.equal(store.getCachedXml('https://screeps.com/', 'Alice'), SAMPLE_SVG_B);
  assert.equal(store.getCachedXml('https://screeps.com/season/', 'Alice'), SAMPLE_SVG_C);
  assert.equal(store.getCachedXml('https://screeps.com/ptr/', 'Alice'), SAMPLE_SVG_A);
  for (const url of ['https://screeps.com.local', 'https://local:123/a', 'https://local:123/b', 'https://local:124/a']) {
    assert.equal(store.getCachedXml(url, 'Alice'), null);
    await store.seedBadgeXml(url, 'Alice', SAMPLE_SVG_C);
  }
  assert.equal(store.getCachedXml(serverUrl, 'Alice'), SAMPLE_SVG_B);
  await store.flushPersistence();
});

test('seeded badges persist without fetching, overwrite on XML change, and evict least recently used', async () => {
  const serverUrl = 'https://screeps.com';
  const storage = createMemoryStorage();
  let fetched = 0;
  const store = new OfficialBadgeCacheStore({storage, fetcher: async () => { fetched++; return null; }});
  await store.seedBadgeXml(serverUrl, 'bad', '<html/>');
  assert.equal(store.getCachedXml(serverUrl, 'bad'), null);
  for (let i = 0; i < 1000; i++) await store.seedBadgeXml(serverUrl, 'user' + i, SAMPLE_SVG_A);

  let notifyCount = 0;
  store.subscribe(() => { notifyCount += 1; });

  // Seeding identical XML with a new fingerprint backfills metadata without emitting UI change
  await store.seedBadgeXml(serverUrl, 'user0', SAMPLE_SVG_A, 'fp-v1');
  assert.equal(notifyCount, 0);

  // Seeding changed custom SVG overwrites the existing entry and emits change
  await store.seedBadgeXml(serverUrl, 'user0', SAMPLE_SVG_B, 'fp-v2');
  assert.equal(notifyCount, 1);
  assert.equal(await store.ensureBadge({serverUrl: serverUrl + '/', username: 'user0', badgeFingerprint: 'fp-v2'}), SAMPLE_SVG_B);
  assert.equal(fetched, 0);
  assert.equal(await store.ensureBadge({serverUrl: serverUrl + '/season', username: 'user0'}), null);
  assert.equal(fetched, 1);
  assert.equal(store.getCachedDataUri(serverUrl, 'user0'), encodeOfficialBadgeSvgDataUri(SAMPLE_SVG_B));
  await store.seedBadgeXml(serverUrl, 'user1000', SAMPLE_SVG_C);
  await store.flushPersistence();
  const restored = new Map(deserializeBadgeCachePayload(storage.value!).entries);
  assert.equal(restored.size, 1000);
  assert.equal(restored.has(serverUrl + '|user1'), false);
  assert.equal(restored.get(serverUrl + '|user0')?.xml, SAMPLE_SVG_B);
  assert.equal(restored.get(serverUrl + '|user0')?.badgeFingerprint, 'fp-v2');
  assert.equal(restored.get(serverUrl + '|user1000')?.xml, SAMPLE_SVG_C);
});

test('a local seed completes queued prefetch without network and supplies the shared data URI', async () => {
  const serverUrl = 'https://screeps.com';
  const calls: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const store = new OfficialBadgeCacheStore({maxConcurrency: 1, fetcher: async ({username}) => {
    calls.push(username);
    await gate;
    return SAMPLE_SVG_A;
  }});
  await store.hydrate();
  const active = store.ensureBadge({serverUrl, username: 'busy'});
  const loaded: string[] = [];
  const pending = store.prefetchBadges({
    serverUrl, usernames: ['Alice'], onBadgeLoaded: (_, uri) => loaded.push(uri),
  });
  await store.seedBadgeXml(serverUrl + '/', 'Alice', SAMPLE_SVG_B);
  release();
  await Promise.all([pending, active]);
  assert.deepEqual(calls, ['busy']);
  assert.deepEqual(loaded, [encodeOfficialBadgeSvgDataUri(SAMPLE_SVG_B)]);
});

test('clear releases waiting badges and late completions leave newer requests intact', async () => {
  const serverUrl = 'https://screeps.com';
  const params = {serverUrl, username: 'Alice'};
  const resolvers: Array<(xml: string) => void> = [];
  const store = new OfficialBadgeCacheStore({
    maxConcurrency: 1,
    fetcher: () => new Promise<string>(resolve => resolvers.push(resolve)),
  });
  await store.hydrate();
  const first = store.ensureBadge(params);
  const waiting = store.ensureBadge({serverUrl, username: 'Bob'});
  await store.clear();
  assert.equal(await waiting, null);
  assert.equal(store.getRenderToken(serverUrl, 'Alice'), 'idle');
  const second = store.ensureBadge(params);
  resolvers[0](SAMPLE_SVG_A);
  assert.equal(await first, null);
  assert.equal(store.getRenderToken(serverUrl, 'Alice'), 'loading');
  resolvers[1](SAMPLE_SVG_B);
  assert.equal(await second, SAMPLE_SVG_B);
});

test('OfficialBadgeCacheStore cold hydrate preserves serialized byte cache and skips JSON.stringify on getStats', async () => {
  const payload = JSON.stringify({
    version: BADGE_CACHE_SCHEMA_VERSION,
    entries: {
      'https://screeps.com|Alice': {
        xml: SAMPLE_SVG_A,
        fetchedAt: 1_000,
        accessedAt: 1_000,
      },
      'https://screeps.com|Bob': {
        xml: SAMPLE_SVG_B,
        fetchedAt: 2_000,
        accessedAt: 2_000,
      },
    },
  });
  const storage = createMemoryStorage(payload);
  const store = new OfficialBadgeCacheStore({
    storage,
    now: () => 5_000,
    persistDebounceMs: 0,
    fetcher: async () => null,
  });

  await store.hydrate();

  const origStringify = JSON.stringify;
  let stringifyCalls = 0;
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
    stringifyCalls += 1;
    return origStringify(...args);
  }) as typeof JSON.stringify;
  try {
    assert.equal(store.getEntryCount(), 2);
    const stats = store.getStats();
    assert.equal(stats.entryCount, 2);
    assert.equal(stats.bytes, Buffer.byteLength(payload, 'utf8'));
    assert.equal(stringifyCalls, 0);
  } finally {
    JSON.stringify = origStringify;
  }
});

test('OfficialBadgeCacheStore recomputes bytes on truncated/corrupted hydrate and syncs byte cache on flushPersistence', async () => {
  // Hydrate with LRU truncation (disk has 2 entries, maxEntries is 1)
  const diskPayload = JSON.stringify({
    version: BADGE_CACHE_SCHEMA_VERSION,
    entries: {
      'https://screeps.com|Alice': {
        xml: SAMPLE_SVG_A,
        fetchedAt: 1_000,
        accessedAt: 1_000,
      },
      'https://screeps.com|Bob': {
        xml: SAMPLE_SVG_B,
        fetchedAt: 2_000,
        accessedAt: 2_000,
      },
    },
  });
  const truncatedStorage = createMemoryStorage(diskPayload);
  const truncatedStore = new OfficialBadgeCacheStore({
    storage: truncatedStorage,
    now: () => 5_000,
    maxEntries: 1,
    persistDebounceMs: 0,
    fetcher: async () => null,
  });
  await truncatedStore.hydrate();
  await truncatedStore.flushPersistence();
  assert.ok(truncatedStorage.value);
  assert.equal(truncatedStore.getEntryCount(), 1);
  assert.equal(truncatedStore.getStats().bytes, Buffer.byteLength(truncatedStorage.value, 'utf8'));

  // flushPersistence updates cachedSerializedBytes so subsequent getStats skips JSON.stringify
  const flushStorage = createMemoryStorage(null);
  const flushStore = new OfficialBadgeCacheStore({
    storage: flushStorage,
    now: () => 5_000,
    persistDebounceMs: 0,
    fetcher: async ({username}) => (username === 'Alice' ? SAMPLE_SVG_A : SAMPLE_SVG_B),
  });
  await flushStore.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice'});
  await flushStore.ensureBadge({serverUrl: 'https://screeps.com', username: 'Bob'});
  await flushStore.flushPersistence();

  const flushedPayload = flushStorage.value!;
  const origStringify = JSON.stringify;
  let stringifyCalls = 0;
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
    stringifyCalls += 1;
    return origStringify(...args);
  }) as typeof JSON.stringify;
  try {
    const afterFlush = flushStore.getStats();
    assert.equal(afterFlush.entryCount, 2);
    assert.equal(afterFlush.bytes, Buffer.byteLength(flushedPayload, 'utf8'));
    assert.equal(stringifyCalls, 0);
  } finally {
    JSON.stringify = origStringify;
  }
});

test('collectWorldBadgePrefetchUsernames puts selected room owner first and orders remaining rooms center-first', () => {
  const coords: Record<string, {wx: number; wy: number}> = {
    R_FAR: {wx: 10, wy: 0},
    R_TIE_A: {wx: 0, wy: 3},
    R_NEAR: {wx: 1, wy: 1},
    R_TIE_B: {wx: 3, wy: 0},
    R_SELECTED: {wx: 50, wy: 50},
  };
  const roomsByKey: Record<string, {ownerUserId?: string | null}> = {
    'shard0:R_FAR': {ownerUserId: 'u_far'},
    'shard0:R_TIE_A': {ownerUserId: 'u_tie_a'},
    'shard0:R_NEAR': {ownerUserId: 'u_near'},
    'shard0:R_TIE_B': {ownerUserId: 'u_tie_b'},
    'shard0:R_BAD_A': {ownerUserId: 'u_bad_a'},
    'shard0:R_BAD_B': {ownerUserId: 'u_bad_b'},
    'shard0:R_SELECTED': {ownerUserId: 'u_selected'},
  };
  const usersById: Record<string, {username?: string | null}> = {
    u_far: {username: 'Far'},
    u_tie_a: {username: 'TieA'},
    u_near: {username: 'Near'},
    u_tie_b: {username: 'TieB'},
    u_bad_a: {username: 'BadA'},
    u_bad_b: {username: 'BadB'},
    u_selected: {username: 'Selected'},
  };

  const result = collectWorldBadgePrefetchUsernames({
    shard: 'shard0',
    roomsByKey,
    usersById,
    visibleRooms: ['R_BAD_A', 'R_FAR', 'R_TIE_A', 'R_NEAR', 'R_TIE_B', 'R_BAD_B', 'R_SELECTED'],
    selectedRoomName: 'R_SELECTED',
    viewportCenter: {wx: 0, wy: 0},
    parseRoomCoord: name => coords[name] ?? null,
  });

  assert.deepEqual(result, ['Selected', 'Near', 'TieA', 'TieB', 'Far', 'BadA', 'BadB']);
});

test('collectWorldBadgePrefetchUsernames skips cached/cooldown accounts without consuming maxCount so tail players and Invader are included', () => {
  const roomsByKey: Record<string, {ownerUserId?: string | null}> = {};
  const usersById: Record<string, {username?: string | null}> = {};
  const visibleRooms: string[] = [];
  const cachedOrCooldown = new Set<string>();

  for (let i = 0; i < 70; i++) {
    const roomName = `R${i}`;
    const uid = `u${i}`;
    const username = `Player${i}`;
    visibleRooms.push(roomName);
    roomsByKey[`shard0:${roomName}`] = {ownerUserId: uid};
    usersById[uid] = {username};
    if (i < 65) {
      cachedOrCooldown.add(username);
    }
  }
  visibleRooms.push('R_INVADER');
  roomsByKey['shard0:R_INVADER'] = {ownerUserId: '2'};
  usersById['2'] = {username: 'Invader'};

  const result = collectWorldBadgePrefetchUsernames({
    shard: 'shard0',
    roomsByKey,
    usersById,
    visibleRooms,
    shouldSkipUsername: name => cachedOrCooldown.has(name),
    maxCount: 64,
  });

  assert.deepEqual(result, [
    'Player65',
    'Player66',
    'Player67',
    'Player68',
    'Player69',
    'Invader',
  ]);
});

test('collectWorldBadgePrefetchUsernames deduplicates owners, filters Source Keeper and invalid usernames, and gives Invader no cap exemption', () => {
  const roomsByKey: Record<string, {ownerUserId?: string | null}> = {
    'shard0:R1': {ownerUserId: 'u_alice'},
    'shard0:R2': {ownerUserId: '3'},
    'shard0:R3': {ownerUserId: 'u_numeric_2'},
    'shard0:R4': {ownerUserId: 'u_numeric_3'},
    'shard0:R5': {ownerUserId: 'u_empty'},
    'shard0:R6': {ownerUserId: 'u_alice'},
    'shard0:R7': {ownerUserId: 'u_bob'},
    'shard0:R8': {ownerUserId: '2'},
    'shard0:R9': {ownerUserId: 'u_none_room'},
  };
  const usersById: Record<string, {username?: string | null}> = {
    u_alice: {username: 'Alice'},
    '3': {username: 'Source Keeper'},
    u_numeric_2: {username: '2'},
    u_numeric_3: {username: '3'},
    u_empty: {username: '   '},
    u_bob: {username: 'Bob'},
    '2': {username: 'Invader'},
  };
  const coords: Record<string, {wx: number; wy: number}> = {
    R1: {wx: 0, wy: 0},
    R7: {wx: 2, wy: 0},
    R8: {wx: 5, wy: 0},
  };

  assert.deepEqual(
    collectWorldBadgePrefetchUsernames({
      shard: 'shard0',
      roomsByKey,
      usersById,
      visibleRooms: ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9'],
    }),
    ['Alice', 'Bob', 'Invader'],
  );

  assert.deepEqual(
    collectWorldBadgePrefetchUsernames({
      shard: 'shard0',
      roomsByKey,
      usersById,
      visibleRooms: ['R8', 'R7', 'R1'],
      viewportCenter: {wx: 0, wy: 0},
      parseRoomCoord: name => coords[name] ?? null,
      maxCount: 2,
    }),
    ['Alice', 'Bob'],
  );

  assert.deepEqual(
    collectWorldBadgePrefetchUsernames({
      shard: 'shard0',
      roomsByKey,
      usersById,
      visibleRooms: ['R1', 'R7', 'R8'],
      maxCount: 0,
    }),
    [],
  );
});

test('deserializeBadgeCachePayload drops v1 payloads and sanitizes optional badgeFingerprint', () => {
  const v1Payload = JSON.stringify({
    version: 1,
    entries: {
      'https://screeps.com|OldUser': {xml: SAMPLE_SVG_A, fetchedAt: 1000, accessedAt: 2000},
    },
  });
  assert.deepEqual(deserializeBadgeCachePayload(v1Payload), {entries: [], corrupted: true});

  const mixedJson = JSON.stringify({
    version: BADGE_CACHE_SCHEMA_VERSION,
    entries: {
      'https://screeps.com|NoFp': {xml: SAMPLE_SVG_A, fetchedAt: 1000, accessedAt: 2000},
      'https://screeps.com|BadFp': {
        xml: SAMPLE_SVG_A,
        fetchedAt: 1000,
        accessedAt: 2000,
        badgeFingerprint: 12345,
      },
      'https://screeps.com|ValidFp': {
        xml: SAMPLE_SVG_B,
        fetchedAt: 1500,
        accessedAt: 2500,
        badgeFingerprint: 'v1|n:5|#111111|#222222|#333333|1|0',
      },
    },
  });
  const parsed = deserializeBadgeCachePayload(mixedJson);
  assert.equal(parsed.corrupted, true);
  const byKey = new Map(parsed.entries);
  assert.equal(byKey.get('https://screeps.com|NoFp')?.badgeFingerprint, undefined);
  assert.equal(byKey.get('https://screeps.com|BadFp')?.badgeFingerprint, undefined);
  assert.equal(
    byKey.get('https://screeps.com|ValidFp')?.badgeFingerprint,
    'v1|n:5|#111111|#222222|#333333|1|0',
  );
});

test('OfficialBadgeCacheStore 24h SWR refreshes fetchedAt quietly when SVG is unchanged and emits on change', async () => {
  let nowMs = 1_000_000;
  const requests: Array<{noCache?: boolean}> = [];
  let serverSvg = SAMPLE_SVG_A;
  let notifyCount = 0;
  const storage = createMemoryStorage();

  const store = new OfficialBadgeCacheStore({
    storage,
    now: () => nowMs,
    ttlMs: BADGE_CACHE_TTL_MS,
    persistDebounceMs: 0,
    fetcher: async ({noCache}) => {
      requests.push({noCache});
      return serverSvg;
    },
  });
  store.subscribe(() => { notifyCount += 1; });

  await store.hydrate();
  assert.equal(await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice'}), SAMPLE_SVG_A);
  assert.equal(requests.length, 1);

  // Advance past 24h TTL -> SWR returns old SVG and refreshes in background without emitChange when identical
  nowMs += BADGE_CACHE_TTL_MS + 1_000;
  assert.equal(store.getSnapshot('https://screeps.com', 'Alice').needsRevalidate, true);
  const beforeUnchangedNotify = notifyCount;
  assert.equal(await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice'}), SAMPLE_SVG_A);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(requests[1].noCache, undefined);
  assert.equal(notifyCount, beforeUnchangedNotify);
  assert.equal(store.getSnapshot('https://screeps.com', 'Alice').isStale, false);

  // Advance past 24h TTL again -> changed SVG resets dataUri and emits change
  nowMs += BADGE_CACHE_TTL_MS + 1_000;
  serverSvg = SAMPLE_SVG_B;
  const beforeChangedNotify = notifyCount;
  await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice'});
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(store.getSnapshot('https://screeps.com', 'Alice').xml, SAMPLE_SVG_B);
  assert.equal(store.getSnapshot('https://screeps.com', 'Alice').dataUri, encodeOfficialBadgeSvgDataUri(SAMPLE_SVG_B));
  assert.ok(notifyCount > beforeChangedNotify);
});

test('fingerprint mismatch triggers immediate noCache refresh while matching fingerprint stays fresh and no-fingerprint entries defer to TTL', async () => {
  let nowMs = 1_000_000;
  const requests: Array<{noCache?: boolean}> = [];
  let failNext = false;
  let serverSvg = SAMPLE_SVG_A;
  const storage = createMemoryStorage(
    JSON.stringify({
      version: BADGE_CACHE_SCHEMA_VERSION,
      entries: {
        'https://screeps.com|NoFp': {xml: SAMPLE_SVG_A, fetchedAt: nowMs, accessedAt: nowMs},
      },
    }),
  );

  const store = new OfficialBadgeCacheStore({
    storage,
    now: () => nowMs,
    ttlMs: BADGE_CACHE_TTL_MS,
    staleRefreshCooldownMs: 300_000,
    persistDebounceMs: 0,
    fetcher: async ({noCache}) => {
      requests.push({noCache});
      if (failNext) return null;
      return serverSvg;
    },
  });

  await store.hydrate();

  // Entry without fingerprint must NOT silently bind caller fingerprint before re-fetch
  assert.equal(
    store.getSnapshot('https://screeps.com', 'NoFp', 'fp-new').needsRevalidate,
    false,
  );
  await store.flushPersistence();
  const checkNoFp = new Map(deserializeBadgeCachePayload(storage.value!).entries);
  assert.equal(checkNoFp.get('https://screeps.com|NoFp')?.badgeFingerprint, undefined);

  // Fetch a fresh entry with fp-1
  assert.equal(
    await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice', badgeFingerprint: 'fp-1'}),
    SAMPLE_SVG_A,
  );
  assert.equal(requests.length, 1);

  // Matching fingerprint stays fresh even past 24h TTL -> zero extra network call
  nowMs += BADGE_CACHE_TTL_MS + 60_000;
  assert.equal(
    store.getSnapshot('https://screeps.com', 'Alice', 'fp-1').needsRevalidate,
    false,
  );
  await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice', badgeFingerprint: 'fp-1'});
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(requests.length, 1);

  // Mismatched fingerprint triggers immediate noCache fetch; failure enters staleRefreshCooldownUntil
  failNext = true;
  assert.equal(store.getSnapshot('https://screeps.com', 'Alice', 'fp-2').needsRevalidate, true);
  assert.equal(
    await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice', badgeFingerprint: 'fp-2'}),
    SAMPLE_SVG_A,
  );
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(requests.length, 2);
  assert.equal(requests[1].noCache, true);
  assert.equal(store.getSnapshot('https://screeps.com', 'Alice', 'fp-2').needsRevalidate, false);

  // After cooldown expires, mismatched fingerprint retries with noCache and updates both xml and badgeFingerprint
  nowMs += 300_000 + 1_000;
  failNext = false;
  serverSvg = SAMPLE_SVG_B;
  assert.equal(store.getSnapshot('https://screeps.com', 'Alice', 'fp-2').needsRevalidate, true);
  await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice', badgeFingerprint: 'fp-2'});
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(requests.length, 3);
  assert.equal(requests[2].noCache, true);
  assert.equal(store.getSnapshot('https://screeps.com', 'Alice', 'fp-2').xml, SAMPLE_SVG_B);
  assert.equal(store.getSnapshot('https://screeps.com', 'Alice', 'fp-2').needsRevalidate, false);
});

test('forceRefresh bypasses TTL/cooldown/negative cache, preserves old SVG during refresh, and follows up non-noCache in-flight fetch', async () => {
  let nowMs = 1_000_000;
  const requests: Array<{noCache?: boolean}> = [];
  let releaseFirst!: () => void;
  let holdFirst = false;
  let response: string | null = null;

  const store = new OfficialBadgeCacheStore({
    now: () => nowMs,
    ttlMs: BADGE_CACHE_TTL_MS,
    negativeTtlMs: 60_000,
    staleRefreshCooldownMs: 300_000,
    fetcher: async ({noCache}) => {
      requests.push({noCache});
      if (holdFirst && requests.length === 1) {
        await new Promise<void>(resolve => { releaseFirst = resolve; });
        return SAMPLE_SVG_A;
      }
      return response;
    },
  });

  await store.hydrate();

  // Negative cache entry should be bypassed by forceRefresh
  assert.equal(await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Ghost'}), null);
  assert.equal(store.getSnapshot('https://screeps.com', 'Ghost').status, 'failed');
  response = SAMPLE_SVG_A;
  assert.equal(
    await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Ghost', forceRefresh: true}),
    SAMPLE_SVG_A,
  );
  assert.equal(requests[1].noCache, true);

  // Forced refresh on cached entry keeps old SVG visible until updated and sends noCache
  requests.length = 0;
  holdFirst = true;
  nowMs += BADGE_CACHE_TTL_MS + 1_000;
  // Trigger a normal stale background revalidate that stalls in flight
  await store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Ghost'});
  response = SAMPLE_SVG_B;
  const forcePromise = store.ensureBadge({
    serverUrl: 'https://screeps.com',
    username: 'Ghost',
    forceRefresh: true,
  });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].noCache, undefined);
  assert.equal(store.getSnapshot('https://screeps.com', 'Ghost').xml, SAMPLE_SVG_A);
  // Release stalled fetch -> forceRefresh follows up with a noCache request
  releaseFirst?.();
  const forcedXml = await forcePromise;
  assert.equal(forcedXml, SAMPLE_SVG_B);
  assert.equal(requests.length, 2);
  assert.equal(store.getSnapshot('https://screeps.com', 'Ghost').xml, SAMPLE_SVG_B);
  assert.equal(requests.at(-1)?.noCache, true);
});

test('seedBadgeXml prevents late in-flight HTTP success or failure from overwriting or polluting seeded entry', async () => {
  const resolvers = new Map<string, {resolve: (xml: string | null) => void; reject: (err: Error) => void}>();
  const store = new OfficialBadgeCacheStore({
    fetcher: ({username}) =>
      new Promise<string | null>((resolve, reject) => {
        resolvers.set(username, {resolve, reject});
      }),
  });
  await store.hydrate();

  // Case 1: late HTTP success must not overwrite custom seed
  const pendingOk = store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Alice'});
  await new Promise(resolve => setTimeout(resolve, 5));
  await store.seedBadgeXml('https://screeps.com', 'Alice', SAMPLE_SVG_B, 'custom-fp');
  resolvers.get('Alice')!.resolve(SAMPLE_SVG_A);
  assert.equal(await pendingOk, SAMPLE_SVG_B);
  assert.equal(store.getCachedXml('https://screeps.com', 'Alice'), SAMPLE_SVG_B);

  // Case 2: late HTTP failure (reject) must not degrade seeded entry or record failure cooldown
  const pendingFail = store.ensureBadge({serverUrl: 'https://screeps.com', username: 'Bob'});
  await new Promise(resolve => setTimeout(resolve, 5));
  await store.seedBadgeXml('https://screeps.com', 'Bob', SAMPLE_SVG_C, 'custom-fp-bob');
  resolvers.get('Bob')!.reject(new Error('network boom'));
  assert.equal(await pendingFail, SAMPLE_SVG_C);
  const bobSnap = store.getSnapshot('https://screeps.com', 'Bob', 'newer-fp');
  assert.equal(bobSnap.status, 'ready');
  assert.equal(bobSnap.xml, SAMPLE_SVG_C);
  assert.equal(bobSnap.needsRevalidate, true);
});
