import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PendingRoomPatches, httpInput, initialRoomData, reduceRoomInput, wsInput} from '../room-frame-policy.ts';

const spawn = {_id: 'a', type: 'spawn', x: 1, y: 2};
const snapshot = httpInput({objects: [spawn]});

test('clock and metadata leave room for a same-tick HTTP baseline and atomic WS correction', () => {
  let s = reduceRoomInput(initialRoomData(), {kind: 'clock', estimate: 42});
  assert.equal(s.version.objectRev, 0);
  s = reduceRoomInput(s, wsInput({info: {mode: 1}}, false, true));
  assert.equal(s.version.source, null);
  const http = reduceRoomInput(s, snapshot);
  assert.equal(http.version.source, 'http');
  assert.equal(http.gameTime, 42);
  const meta = reduceRoomInput(http, wsInput({users: {u: {username: 'x'}}}, false, true));
  assert.equal(meta.objects, http.objects);
  assert.equal(meta.version.objectRev, http.version.objectRev);
  assert.ok(meta.version.usersRev > http.version.usersRev);
  const ws = reduceRoomInput(meta, wsInput({objects: {b: {...spawn, _id: 'b'}}, gameTime: 42}, false, true));
  assert.deepEqual(Object.keys(ws.objects), ['b']);
  assert.ok(ws.version.objectRev > http.version.objectRev);
  assert.equal(reduceRoomInput(ws, snapshot), ws);
});

test('same-tick moves, flags, removal of last object and repeated deltas', () => {
  const s = reduceRoomInput(initialRoomData(), wsInput({objects: {a: spawn}, gameTime: 42}, false, true));
  const move = wsInput({gameTime: 42, objects: {a: {x: 2}}}, true, true);
  const moved = reduceRoomInput(s, move);
  assert.ok(moved.version.objectRev > s.version.objectRev);
  assert.equal(moved.objects.a.x, 2);
  assert.equal(reduceRoomInput(moved, move), moved);
  const flags = reduceRoomInput(moved, wsInput({flags: 'foo'}, true, true));
  assert.ok(flags.version.flagsRev > moved.version.flagsRev);
  assert.equal(flags.version.objectRev, moved.version.objectRev);
  const empty = reduceRoomInput(flags, wsInput({gameTime: 42, objects: {a: null}}, true, true));
  assert.ok(empty.version.confirmedEmpty);
  assert.ok(empty.version.objectRev > moved.version.objectRev);
  assert.equal(reduceRoomInput(empty, wsInput({gameTime: 41, objects: {a: spawn}}, true, true)), empty);
});

test('unknown visibility and partial payloads cannot erase a valid snapshot', () => {
  const s = reduceRoomInput(initialRoomData(), snapshot);
  for (const input of [httpInput({}), httpInput({objects: []}), httpInput({visible: false, objects: []}),
    wsInput({objects: {a: {x: 3}}}, false, true), wsInput({objects: {}}, false, true),
    wsInput({objects: {a: spawn}}, false, false)]) {
    assert.equal(input.kind, 'unknown');
    assert.equal(reduceRoomInput(s, input), s);
  }
  assert.ok(reduceRoomInput(s, httpInput({objects: [], visible: true})).version.confirmedEmpty);
  assert.ok(reduceRoomInput(s, wsInput({objects: {}, full: true}, false, false)).version.confirmedEmpty);
});

test('a reauthenticated baseline starts from an empty table and does not sort by estimated time', () => {
  const s = reduceRoomInput(initialRoomData(), {kind: 'clock', estimate: 90});
  const first = reduceRoomInput(s, wsInput({objects: {a: spawn}}, false, true));
  const next = reduceRoomInput(first, wsInput({gameTime: 80, objects: {c: {...spawn, _id: 'c'}}}, false, true));
  assert.deepEqual(Object.keys(next.objects), ['c']);
  assert.equal(next.gameTime, 80);
});

test('unbased patches replay only if strictly newer than the confirmed server tick', () => {
  const pending = new PendingRoomPatches();
  pending.add({gameTime: 9}, 10);
  pending.add({gameTime: 11}, 20);
  pending.add({info: {}}, 30);
  assert.deepEqual(pending.drain(10, 40), [{gameTime: 11}]);
  pending.add({gameTime: 12}, 50);
  assert.deepEqual(pending.drain(null, 60), []);
  pending.add({gameTime: 12}, 70);
  assert.deepEqual(pending.drain(10, 3000), []);
  assert.equal(pending.add({visual: 'x'.repeat(500000)}, 3100), false);
});
