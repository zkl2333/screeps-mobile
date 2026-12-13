import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clampRoomDpr, formatRoomMetrics, roomRenderFPS, roomRenderMode} from '../room-render-policy.ts';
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

test('quality limits device resolution and budgets both idle and gesture rendering', () => {
  for (const [quality, dpr, live, moving] of [
    ['low', 1, 20, 45], ['balanced', 2, 30, 60], ['high', 3, 60, 60],
  ] as const) {
    assert.equal(clampRoomDpr(4, quality), dpr);
    assert.equal(clampRoomDpr(1.5, quality), Math.min(dpr, 1.5));
    assert.equal(roomRenderFPS('live', quality), live);
    assert.equal(roomRenderFPS('interactive', quality), moving);
    assert.equal(roomRenderFPS('oneShot', quality), 0);
    assert.equal(roomRenderFPS('stopped', quality), 0);
  }
});

test('HUD keeps fractional resolution and rounds frame timings', () => {
  assert.equal(formatRoomMetrics({quality: 'high', fps: 59.87, frameMs: 6.16, dpr: 2.625, objects: 26}, '高清', '对象'),
    '高清 · 60 FPS · 6.2 ms · DPR 2.63 · 26 对象');
});
