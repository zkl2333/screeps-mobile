import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  PendingRoomPatches, httpInput, initialRoomData, reduceRoomInput, roomChannelDenied, wsInput,
} from '../room-frame-policy.ts';
import {RoomPresentation} from '../../renderer-web/room-presentation.ts';

const spawn = {_id: 'a', type: 'spawn', x: 1, y: 2};
const snapshot = httpInput({objects: [spawn]});

test('an empty corridor can reveal from either the successful HTTP list or the first WS dictionary', () => {
  const users = {'2': {_id: '2', username: 'Invader'}, '3': {_id: '3', username: 'Source Keeper'}};
  const inputs = [
    httpInput({ok: 1, objects: [], users}),
    wsInput({objects: {}, gameTime: 100, info: {}, users}, false, true),
  ];
  for (const input of inputs) {
    assert.equal(input.kind, 'snapshot');
    const data = reduceRoomInput(initialRoomData(), input);
    assert.equal(data.version.source, input.source);
    assert.ok(data.version.confirmedEmpty);
    assert.deepEqual(Object.keys(data.objects), []);
    const host = new RoomPresentation();
    const terrainObjects = {wallObjects: []};
    host.apply({...data.version, roomKey: 'shard3/W0N1', viewId: 1, enterId: 1,
      terrainRev: 1, wallRev: 0}, terrainObjects, false);
    assert.equal(host.advance(true, true), undefined);
    const proof = host.lock({app: {stage: {terrainObjects}}}, Object.values(data.objects));
    assert.ok(proof);
    host.complete(proof);
    assert.equal(host.advance(true, true), proof);
    assert.equal(host.phase, 'live');
  }
});

test('only a full empty dictionary replaces objects, metadata and incremental {} preserve them', () => {
  const initial = reduceRoomInput(initialRoomData(), snapshot);
  const meta = reduceRoomInput(initial, wsInput({info: {}, users: {}, gameTime: 100}, false, true));
  assert.equal(meta.objects, initial.objects);
  assert.equal(meta.version.source, 'http');
  const empty = reduceRoomInput(meta, wsInput({objects: {}, gameTime: 100}, false, true));
  assert.ok(empty.version.confirmedEmpty && empty.version.objectRev > meta.version.objectRev);
  const next = reduceRoomInput(empty, wsInput({objects: {a: spawn}}, true, true));
  assert.equal(reduceRoomInput(next, wsInput({objects: {}}, true, true)).objects, next.objects);
});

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

test('private servers without a success marker or full-on-subscribe need explicit empty evidence', () => {
  const s = reduceRoomInput(initialRoomData(), snapshot);
  for (const input of [httpInput({ok: 1}), httpInput({objects: []}), httpInput({ok: 0, objects: []}),
    httpInput({ok: 1, objects: [{x: 3}]}), wsInput({objects: {a: {x: 3}}}, false, true),
    wsInput({objects: {}}, false, false), wsInput({objects: {a: spawn}}, false, false),
    wsInput({objects: []}, false, true), wsInput({objects: new Date()}, false, true)]) {
    assert.deepEqual(input, {kind: 'unknown', reason: 'incomplete'});
    assert.equal(reduceRoomInput(s, input), s);
  }
  assert.ok(reduceRoomInput(s, httpInput({objects: [], visible: true})).version.confirmedEmpty);
  assert.ok(reduceRoomInput(s, httpInput({objects: [], confirmedEmpty: true})).version.confirmedEmpty);
  assert.ok(reduceRoomInput(s, wsInput({objects: {}, full: true}, false, false)).version.confirmedEmpty);
});

test('an explicit visibility denial takes precedence over a successful empty payload', () => {
  for (const denial of [{visible: false}, {accessDenied: true}]) {
    const restricted = {kind: 'unknown', reason: 'restricted'};
    assert.deepEqual(httpInput({...denial, ok: 1, objects: [], confirmedEmpty: true}), restricted);
    assert.deepEqual(wsInput({...denial, objects: {}, full: true}, false, true), restricted);
  }
});

test('permission errors stop subscription while an unknown channel permits a private server retry', () => {
  for (const error of ['403', '401 Unauthorized', 'Access denied', 'No vision', 'Forbidden']) {
    assert.ok(roomChannelDenied(error));
  }
  assert.equal(roomChannelDenied('Unknown channel room:shard3/W0N1'), false);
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

test('first private-server ws frame with complete objects establishes ws baseline without full marker while rejecting incomplete diffs', () => {
  const unbased = initialRoomData();
  const fullFirstFrame = wsInput({
    gameTime: 500,
    objects: {
      a: spawn,
      b: {_id: 'b', type: 'creep', x: 12, y: 18},
    },
  }, false);
  assert.equal(fullFirstFrame.kind, 'snapshot');
  if (fullFirstFrame.kind !== 'snapshot') return;
  assert.equal(fullFirstFrame.source, 'ws');
  assert.equal(fullFirstFrame.confirmedEmpty, false);

  const synced = reduceRoomInput(unbased, fullFirstFrame);
  assert.equal(synced.version.source, 'ws');
  assert.equal(synced.objects.b.x, 12);

  // Confirmed empty first frame without explicit full flag also establishes ws snapshot
  const emptyFirst = wsInput({objects: {}}, false);
  assert.equal(emptyFirst.kind, 'snapshot');
  if (emptyFirst.kind === 'snapshot') {
    assert.equal(emptyFirst.confirmedEmpty, true);
  }

  // Subsequent delta patch on an established session updates only changed fields
  const patch = wsInput({gameTime: 501, objects: {b: {x: 13}}}, true);
  assert.equal(patch.kind, 'patch');
  const next = reduceRoomInput(synced, patch);
  assert.equal(next.objects.b.x, 13);
  assert.equal(next.objects.a.type, 'spawn');

  // Incomplete patches without an existing baseline are still rejected
  for (const delta of [
    {objects: {b: {x: 13}}},
    {objects: {b: null}},
    {objects: {b: {type: 'creep', x: 13}}},
  ]) {
    assert.deepEqual(wsInput(delta, false), {kind: 'unknown', reason: 'incomplete'});
  }
});
