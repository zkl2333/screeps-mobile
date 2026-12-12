import {test} from 'node:test';
import assert from 'node:assert/strict';
import {roomKey, RoomCache, RoomConnections, SharedRequests} from '../room-session.ts';
import {initialRoomData} from '../room-frame-policy.ts';
import type {ScreepsWsStatus} from '../screeps-ws.ts';

test('room identity isolates account, shard, route and timeline while normalizing aliases', () => {
  const key = roomKey('https://example.org/', 'a', 's', 'w1n1', 'live');
  assert.equal(key, roomKey('https://example.org', 'a', 's', 'W1N1', 'live'));
  for (const [server, user, shard, mode] of [
    ['example.org', 'b', 's', 'live'], ['example.org', 'a', 's2', 'live'],
    ['example.org', 'a', 's', 'history'], ['example.org/ptr', 'a', 's', 'live'],
  ]) assert.notEqual(key, roomKey(server, user, shard, 'W1N1', mode));
});

test('recent previews are immutable, size bounded, and age out before terrain', () => {
  const cache = new RoomCache();
  const data = initialRoomData();
  const entry = {at: 0, data, terrain: '0'.repeat(2500)};
  for (const key of ['a', 'b', 'c']) cache.put(key, entry);
  assert.ok(Object.isFrozen(cache.read('a', 100)?.data?.objects));
  cache.put('d', entry);
  assert.equal(cache.read('b', 100), undefined);
  assert.equal(cache.read('a', 4000)?.data, null);
  assert.ok(cache.read('a', 4000)?.terrain);
  assert.equal(cache.read('a', 20000), undefined);
  cache.put('x', {...entry, data: {...data, visual: '中'.repeat(200000)}});
  assert.equal(cache.read('x', 1), undefined);
  cache.clear();
  assert.equal(cache.read('d', 1), undefined);
});

test('card and live consumers share one fetch; only final release aborts', async () => {
  const group = new SharedRequests<string>();
  let starts = 0, aborts = 0;
  const load = (signal: AbortSignal) => new Promise<string>(resolve => {
    starts++;
    signal.addEventListener('abort', () => { aborts++; resolve('stopped'); });
  });
  const a = new AbortController(), b = new AbortController();
  const first = group.run('room', a.signal, load);
  const second = group.run('room', b.signal, load);
  a.abort();
  assert.equal(starts, 1);
  assert.equal(aborts, 0);
  b.abort();
  await Promise.all([first, second]);
  assert.equal(aborts, 1);
});

test('leases reuse only authenticated sockets, ignore stale releases and stop idle clients on background', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const pool = new RoomConnections();
  let starts = 0, stops = 0, removed = 0;
  const acquire = (key: string) => pool.acquire(key, () => ({
    getStatus: () => ({authenticated: true} as ScreepsWsStatus),
    start: async () => { starts++; }, stop: () => { stops++; },
    subscribeChannel: () => () => { removed++; },
  }), () => {});
  const a = acquire('first');
  a.subscribe('room:a', () => {});
  a.release();
  assert.equal(removed, 1);
  t.mock.timers.tick(6000);
  const b = acquire('first');
  a.release();
  t.mock.timers.tick(9000);
  assert.equal(starts, 1);
  assert.equal(stops, 0);
  b.release();
  pool.setForeground(false);
  assert.equal(stops, 1);
  pool.setForeground(true);
  const c = acquire('second');
  const d = acquire('third');
  c.release();
  assert.equal(stops, 2);
  d.release();
  t.mock.timers.tick(9000);
  assert.equal(stops, 3);
});
