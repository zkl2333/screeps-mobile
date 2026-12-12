import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clampRoomDpr, roomRenderFPS, roomRenderMode} from '../room-render-policy.ts';
import {beginTransition, stepTransition} from '../room-transition.ts';

const idle = {foreground: true, paused: true, interacting: false, phase: 'live', dirty: false} as const;

test('room resolution preserves fractional scales and handles invalid device readings', () => {
  for (const value of [-Infinity, -1, 0, 0.75, 1, NaN, Infinity]) assert.equal(clampRoomDpr(value), 1);
  assert.equal(clampRoomDpr(1.5), 1.5);
  assert.equal(clampRoomDpr(2), 2);
  assert.equal(clampRoomDpr(3.5), 2);
});

test('playback, motion, pause and invalidation determine the continuous frame budget', () => {
  for (const paused of [false, true]) {
    const modes = [false, true, true, false].map(interacting =>
      roomRenderMode({...idle, interacting, paused}));
    assert.deepEqual(modes.map(roomRenderFPS), paused ? [0, 60, 60, 0] : [30, 60, 60, 30]);
  }
  assert.equal(roomRenderMode({...idle, dirty: true}), 'oneShot');
  assert.equal(roomRenderMode(idle), 'stopped');
  assert.equal(roomRenderMode({...idle, dirty: true, paused: false}), 'live');
});

test('paused rooms finish screen proof, reveal and reverse fade even without input', () => {
  const id = {roomKey: 'A', enterId: 1, viewId: 2};
  let transition = beginTransition(id, 0);
  const mode = () => roomRenderMode({...idle, phase: transition.phase});
  assert.equal(mode(), 'stopped');
  transition = stepTransition(transition, id, 'applied', 10);
  assert.equal(mode(), 'interactive');
  transition = stepTransition(transition, id, 'drawn', 20);
  assert.equal(mode(), 'interactive');
  transition = stepTransition(transition, id, 'frame', 30);
  assert.equal(mode(), 'interactive');
  transition = stepTransition(transition, id, 'frame', 300);
  assert.equal(mode(), 'stopped');
  transition = stepTransition(transition, id, 'exit', 310);
  assert.equal(mode(), 'interactive');
  transition = stepTransition(transition, id, 'frame', 600);
  assert.equal(mode(), 'stopped');
});

test('blur overrides proof, gestures and pending draws, including prewarm before the first frame', () => {
  for (const phase of [undefined, 'drawing_hidden', 'ready_to_reveal', 'live', 'retained'] as const) {
    for (const paused of [false, true]) {
      assert.equal(roomRenderMode({phase, foreground: false, paused, interacting: true, dirty: true}), 'stopped');
    }
  }
  assert.equal(roomRenderMode({...idle, paused: false, phase: undefined}), 'stopped');
});
