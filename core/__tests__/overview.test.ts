import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoOverviewSnapshot} from '../mock-data.ts';
import {sanitizeAccount, summarizeRoom} from '../overview.ts';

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
