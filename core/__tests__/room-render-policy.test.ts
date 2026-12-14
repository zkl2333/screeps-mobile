import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  clampRoomDpr,
  formatEffectiveDpr,
  formatRoomMetrics,
  resolveEffectiveRoomRenderBudget,
  roomRenderFPS,
  roomRenderMode,
  shouldSmoothWorldRoomTile,
} from '../room-render-policy.ts';
import {beginTransition, stepTransition} from '../room-transition.ts';

const idle = {foreground: true, paused: true, interacting: false, phase: 'live', dirty: false} as const;

test('room resolution preserves fractional scales, defaults to high (3x), and handles invalid device readings', () => {
  for (const value of [-Infinity, -1, 0, 0.75, 1, NaN, Infinity]) assert.equal(clampRoomDpr(value), 1);
  assert.equal(clampRoomDpr(1.5), 1.5);
  assert.equal(clampRoomDpr(2), 2);
  assert.equal(clampRoomDpr(3), 3);
  assert.equal(clampRoomDpr(3.5), 3);
  assert.equal(clampRoomDpr(3.5, 'balanced'), 2);
  assert.equal(clampRoomDpr(3.5, 'low'), 1);
});

test('playback, motion, pause and invalidation determine the continuous frame budget', () => {
  for (const paused of [false, true]) {
    const modes = [false, true, true, false].map(interacting =>
      roomRenderMode({...idle, interacting, paused}));
    assert.deepEqual(modes.map(roomRenderFPS), paused ? [0, 60, 60, 0] : [60, 60, 60, 60]);
    assert.deepEqual(modes.map(m => roomRenderFPS(m, 'balanced')), paused ? [0, 60, 60, 0] : [30, 60, 60, 30]);
  }
  assert.equal(roomRenderMode({...idle, dirty: true}), 'oneShot');
  assert.equal(roomRenderMode(idle), 'stopped');
  assert.equal(roomRenderMode({...idle, dirty: true, paused: false}), 'live');
});

test('resolveEffectiveRoomRenderBudget computes device-effective DPR, FPS, and same-DPR indicator', () => {
  // 3x phone: each quality tier scales DPR 1x -> 2x -> 3x
  assert.deepEqual(resolveEffectiveRoomRenderBudget(3, 'low'), {
    quality: 'low', deviceDpr: 3, effectiveDpr: 1, maxDpr: 1, liveFps: 20, interactiveFps: 45, sharesDprWithBalanced: false,
  });
  assert.deepEqual(resolveEffectiveRoomRenderBudget(3, 'balanced'), {
    quality: 'balanced', deviceDpr: 3, effectiveDpr: 2, maxDpr: 2, liveFps: 30, interactiveFps: 60, sharesDprWithBalanced: false,
  });
  assert.deepEqual(resolveEffectiveRoomRenderBudget(3, 'high'), {
    quality: 'high', deviceDpr: 3, effectiveDpr: 3, maxDpr: 3, liveFps: 60, interactiveFps: 60, sharesDprWithBalanced: false,
  });

  // 2x iPad/iPhone: High shares 2x DPR with Standard and boosts live FPS to 60
  const ipadHigh = resolveEffectiveRoomRenderBudget(2, 'high');
  assert.equal(ipadHigh.effectiveDpr, 2);
  assert.equal(ipadHigh.liveFps, 60);
  assert.equal(ipadHigh.sharesDprWithBalanced, true);
  assert.equal(resolveEffectiveRoomRenderBudget(2, 'balanced').sharesDprWithBalanced, false);

  // Fractional Android DPR & invalid fallback
  assert.equal(resolveEffectiveRoomRenderBudget(2.625, 'high').effectiveDpr, 2.625);
  assert.equal(resolveEffectiveRoomRenderBudget(2.625, 'balanced').effectiveDpr, 2);
  assert.equal(resolveEffectiveRoomRenderBudget(Number.NaN, 'high').effectiveDpr, 1);

  assert.equal(formatEffectiveDpr(2), '2x');
  assert.equal(formatEffectiveDpr(2.625), '2.63x');
  assert.equal(formatEffectiveDpr(0), '1x');
});

test('shouldSmoothWorldRoomTile disables smoothing once physical tile size reaches native 150px', () => {
  // 3x display: cellPx=50 already maps to 150 physical pixels
  assert.equal(shouldSmoothWorldRoomTile(49, 3), true);
  assert.equal(shouldSmoothWorldRoomTile(50, 3), false);
  assert.equal(shouldSmoothWorldRoomTile(88, 3), false);

  // 2x display: threshold at cellPx=75
  assert.equal(shouldSmoothWorldRoomTile(74, 2), true);
  assert.equal(shouldSmoothWorldRoomTile(75, 2), false);

  // 1x display: threshold at cellPx=150
  assert.equal(shouldSmoothWorldRoomTile(100, 1), true);
  assert.equal(shouldSmoothWorldRoomTile(149, 1), true);
  assert.equal(shouldSmoothWorldRoomTile(150, 1), false);

  // Invalid sizes disable smoothing safely
  assert.equal(shouldSmoothWorldRoomTile(0, 3), false);
  assert.equal(shouldSmoothWorldRoomTile(-10, 2), false);
  assert.equal(shouldSmoothWorldRoomTile(Number.NaN, 2), false);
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
