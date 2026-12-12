import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createAccountBuckets, createSwitchGuard, isOverviewMatchingAccount, resolveAccountBucketKey,
  type AccountState,
} from '../account-buckets.ts';
import {marketCacheKey} from '../cache-keys.ts';

test('account keys distinguish live, demo and missing sessions', () => {
  assert.equal(resolveAccountBucketKey('live', ' A '), 'A');
  assert.equal(resolveAccountBucketKey('live', '  '), null);
  assert.equal(resolveAccountBucketKey('demo', 'A'), 'demo');
  assert.equal(resolveAccountBucketKey('unauthenticated', 'A'), null);
});

test('late writes stay in their bucket and expire on replacement, deletion or reset', () => {
  let state: AccountState<{value: number}>;
  const {initial, scope} = createAccountBuckets(
    () => ({value: 0}), () => state, patch => { state = {...state, ...patch}; },
  );
  state = initial;
  state.activateAccount('A');
  const old = scope()!;
  old.start('stats');
  const a = scope()!;
  a.start('stats');
  state.activateAccount('B');
  scope()!.set({value: 2});
  a.set({value: 1});
  old.set({value: 9});
  assert.equal(state.value, 2);
  state.activateAccount('A');
  assert.equal(state.value, 1);
  state.activateAccount('B');
  state.dropAccount('A');
  a.set({value: 3});
  assert.equal(state.buckets.A, undefined);
  state.activateAccount('A');
  a.set({value: 4});
  assert.equal(state.value, 0);
  const pending = scope()!;
  state.reset();
  pending.set({value: 5});
  assert.equal(state.value, 0);
  state.dropAccount('A');
  assert.equal(state.activeAccountKey, null);
  assert.equal(scope({mode: 'live', profileId: 'A'}), null);
});

test('last selection wins even if the earlier read finishes last', () => {
  const guard = createSwitchGuard();
  const a = guard.begin();
  const b = guard.begin();
  assert.deepEqual([b, a].filter(guard.isCurrent), [b]);
});

test('live account card rejects a different owner', () => {
  const snapshot = {account: {id: 'Yachiyo'}};
  assert.equal(isOverviewMatchingAccount(snapshot, {mode: 'live', userId: 'zkl2333'}), false);
  assert.equal(isOverviewMatchingAccount(snapshot, {mode: 'live', userId: 'Yachiyo'}), true);
  assert.equal(isOverviewMatchingAccount(snapshot, {mode: 'demo'}), true);
});

test('public markets share normalized servers and isolate shards, resources and demo', () => {
  const a = {mode: 'live', serverUrl: 'https://screeps.com/', profileId: 'A'};
  const b = {...a, serverUrl: 'https://screeps.com', profileId: 'B'};
  const key = marketCacheKey(a, 'shard0', 'energy');
  assert.equal(key, marketCacheKey(b, 'shard0', 'energy'));
  assert.notEqual(key, marketCacheKey({...b, serverUrl: 'https://season.screeps.com'}, 'shard0', 'energy'));
  assert.notEqual(key, marketCacheKey({...b, mode: 'demo'}, 'shard0', 'energy'));
  assert.notEqual(key, marketCacheKey(b, 'shard1', 'energy'));
  assert.notEqual(key, marketCacheKey(b, 'shard0', 'power'));
});
