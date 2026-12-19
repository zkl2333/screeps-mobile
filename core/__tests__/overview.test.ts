import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoOverviewSnapshot} from '../mock-data.ts';
import {patchOverviewAccountFromMe, sanitizeAccount, summarizeRoom} from '../overview.ts';

test('account assets retain finite nonnegative balances', () => {
  const me = {_id: 'u', username: 'A'};
  assert.deepEqual(sanitizeAccount(me).resources, {});
  assert.deepEqual(sanitizeAccount({...me, resources: {
    pixel: 23, cpuUnlock: 0, token: undefined, accessKey: -1, other: Infinity,
  }}).resources, {pixel: 23, cpuUnlock: 0});
});

test('room terminal snapshot excludes other structures and computes remaining capacity and ticks', () => {
  const foreign = {type: 'terminal', user: 'v', store: {energy: 900}};
  const own = {type: 'terminal', user: 'u', _id: 't', storeCapacity: 100, cooldownTime: 112,
    store: {energy: 23, H: 5, O: 0, U: NaN, L: -1}};
  const room = summarizeRoom('W1N1', 'shard0', [
    {type: 'storage', user: 'u', store: {energy: 500}}, own, foreign,
  ], 'u', 100);
  assert.deepEqual(room.terminal, {
    id: 't', store: {energy: 23, H: 5}, storeCapacity: 100, usedCapacity: 28,
    freeCapacity: 72, cooldownTime: 112, cooldownTicks: 12,
  });
  assert.equal(room.terminalEnergy, 23);
  assert.equal(summarizeRoom('W1N1', 'shard0', [foreign], 'u', 100).terminal, null);
});

test('legacy terminal energy is included once and unavailable game time does not inflate cooldown', () => {
  const legacy = {type: 'terminal', user: 'u', store: {X: 4}, energy: 300_000, cooldownTime: 42};
  const terminal = summarizeRoom('E1S1', '', [legacy], 'u', 0).terminal;
  assert.equal(terminal?.usedCapacity, 300_004);
  assert.equal(terminal?.freeCapacity, 0);
  assert.equal(terminal?.cooldownTicks, 0);
  assert.equal(summarizeRoom('E1S1', '', [{...legacy, store: {energy: 0}}], 'u', 50).terminal?.usedCapacity, 0);
});

test('demo terminals use only their own energy and balance capacity across all resources', () => {
  const {rooms} = createDemoOverviewSnapshot();
  const equipped = rooms.filter(room => room.structures.terminal);
  assert.ok(equipped.length > 0);
  for (const room of equipped) {
    const {terminal} = room;
    assert.ok(terminal);
    assert.equal(terminal.store.energy, room.terminalEnergy);
    assert.equal(Object.values(terminal.store).reduce((sum, n) => sum + n, 0) + terminal.freeCapacity,
      terminal.storeCapacity);
  }
  assert.ok(rooms.filter(room => !room.structures.terminal).every(room => room.terminal === null));
});

test('patchOverviewAccountFromMe updates money and account resources while preserving snapshot fields', () => {
  const base = createDemoOverviewSnapshot();
  const snapshot = {
    ...base,
    account: {
      ...base.account,
      id: 'user-1',
      username: 'Alice',
      money: 1000,
      gcl: 500,
      power: 20,
      cpu: 100,
      resources: {pixel: 5, cpuUnlock: 2, accessKey: 1, token: 3},
      cpuShard: {shard0: 100},
      cpuShardUpdatedTime: 123456,
    },
    collectedAt: '2026-01-01T00:00:00.000Z',
  };

  const patched = patchOverviewAccountFromMe(snapshot, {
    _id: 'user-1',
    username: 'Alice',
    money: 12500.75,
    gcl: 550,
    resources: {
      pixel: 0,
      cpuUnlock: 4,
      accessKey: 0,
      token: 1,
      ignoredNeg: -5,
      ignoredInf: Infinity,
      ignoredUndef: undefined,
    },
  });

  assert.ok(patched);
  assert.notEqual(patched, snapshot);
  assert.equal(patched.account.money, 12500.75);
  assert.deepEqual(patched.account.resources, {pixel: 0, cpuUnlock: 4, accessKey: 0, token: 1});
  assert.equal(patched.account.gcl, 550);
  assert.equal(patched.account.power, 20);
  assert.equal(patched.account.cpu, 100);
  assert.equal(patched.account.cpuShard, snapshot.account.cpuShard);
  assert.equal(patched.account.cpuShardUpdatedTime, 123456);
  assert.equal(patched.account.badge, snapshot.account.badge);
  assert.equal(patched.rooms, snapshot.rooms);
  assert.equal(patched.shards, snapshot.shards);
  assert.equal(patched.shardInfos, snapshot.shardInfos);
  assert.equal(patched.collectedAt, '2026-01-01T00:00:00.000Z');

  const zeroed = patchOverviewAccountFromMe(patched, {
    _id: 'user-1',
    username: 'Alice',
    money: 0,
    resources: {},
  });
  assert.ok(zeroed);
  assert.equal(zeroed.account.money, 0);
  assert.deepEqual(zeroed.account.resources, {});
  assert.equal(zeroed.collectedAt, '2026-01-01T00:00:00.000Z');
});

test('patchOverviewAccountFromMe rejects mismatched account ids or usernames', () => {
  const base = createDemoOverviewSnapshot();
  const withId = {
    ...base,
    account: {...base.account, id: 'user-1', username: 'Alice', money: 100},
  };

  assert.equal(
    patchOverviewAccountFromMe(withId, {_id: 'user-2', username: 'Alice', money: 999}),
    withId,
  );

  const withoutId = {
    ...base,
    account: {...base.account, id: '', username: 'Alice', money: 100},
  };

  assert.equal(
    patchOverviewAccountFromMe(withoutId, {_id: '', username: 'Bob', money: 999}),
    withoutId,
  );

  const matchedByName = patchOverviewAccountFromMe(withoutId, {
    _id: '',
    username: 'alice',
    money: 250,
    resources: {pixel: 1},
  });
  assert.ok(matchedByName);
  assert.notEqual(matchedByName, withoutId);
  assert.equal(matchedByName.account.money, 250);
  assert.deepEqual(matchedByName.account.resources, {pixel: 1});
});

test('patchOverviewAccountFromMe handles null and undefined inputs safely', () => {
  const snapshot = createDemoOverviewSnapshot();
  assert.equal(patchOverviewAccountFromMe(null, {_id: 'u', username: 'A', money: 1}), null);
  assert.equal(patchOverviewAccountFromMe(snapshot, null), snapshot);
  assert.equal(patchOverviewAccountFromMe(snapshot, undefined), snapshot);
});
