import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  clampRoomDpr,
  formatEffectiveDpr,
  formatRoomMetrics,
  resolveEffectiveInteractiveFps,
  resolveEffectiveRoomDpr,
  resolvePixiTickerMaxFps,
  resolveRoomRenderLoopTarget,
  roomRenderMode,
  shouldSmoothWorldRoomTile,
} from '../room-render-policy.ts';
import {beginTransition, stepTransition} from '../room-transition.ts';

const idle = {foreground: true, paused: true, interacting: false, phase: 'live', dirty: false} as const;

function simulatePixiTickerFps(
  pixiMaxFps: number,
  refreshHz: number,
  quantization: 'exact' | 'floor' | 'round',
  durationSec = 10,
): number {
  // Mirrors node_modules/@pixi/ticker/lib/Ticker.js update() & maxFPS setter verbatim.
  const minElapsedMS = pixiMaxFps === 0 ? 0 : 1 / (Math.max(10, pixiMaxFps) / 1e3);
  const totalSteps = Math.round(refreshHz * durationSec);
  let lastTime = 0;
  let lastFrame = 0;
  let emitted = 0;

  for (let i = 1; i <= totalSteps; i++) {
    const rawTime = (i * 1000) / refreshHz;
    const currentTime =
      quantization === 'exact'
        ? rawTime
        : quantization === 'floor'
          ? Math.floor(rawTime)
          : Math.round(rawTime);
    if (currentTime > lastTime) {
      if (minElapsedMS) {
        const delta = (currentTime - lastFrame) | 0;
        if (delta < minElapsedMS) {
          continue;
        }
        lastFrame = currentTime - (delta % minElapsedMS);
      }
      emitted++;
    }
    lastTime = currentTime;
  }

  return emitted / durationSec;
}

test('room resolution preserves fractional scales, caps to maxDpr (default 3x), and handles invalid device readings', () => {
  for (const value of [-Infinity, -1, 0, 0.75, 1, NaN, Infinity]) assert.equal(clampRoomDpr(value), 1);
  assert.equal(clampRoomDpr(1.5), 1.5);
  assert.equal(clampRoomDpr(2), 2);
  assert.equal(clampRoomDpr(3), 3);
  assert.equal(clampRoomDpr(3.5), 3);
  assert.equal(clampRoomDpr(3.5, 2), 2);
  assert.equal(clampRoomDpr(3.5, 1), 1);
  assert.equal(clampRoomDpr(1.5, 1), 1);
  assert.equal(clampRoomDpr(1.5, 2), 1.5);
});

test('resolveEffectiveRoomDpr reports device-capped DPR and formats effective scale cleanly', () => {
  assert.deepEqual(resolveEffectiveRoomDpr(3, 1), {
    deviceDpr: 3, maxDpr: 1, effectiveDpr: 1, cappedByDevice: false,
  });
  assert.deepEqual(resolveEffectiveRoomDpr(3, 2), {
    deviceDpr: 3, maxDpr: 2, effectiveDpr: 2, cappedByDevice: false,
  });
  assert.deepEqual(resolveEffectiveRoomDpr(3, 3), {
    deviceDpr: 3, maxDpr: 3, effectiveDpr: 3, cappedByDevice: false,
  });

  // 2x iPad/iPhone: selecting 3x caps at 2x device max
  const ipad3x = resolveEffectiveRoomDpr(2, 3);
  assert.equal(ipad3x.effectiveDpr, 2);
  assert.equal(ipad3x.cappedByDevice, true);
  assert.equal(resolveEffectiveRoomDpr(2, 2).cappedByDevice, false);

  // Fractional Android DPR & invalid fallback
  const android3x = resolveEffectiveRoomDpr(2.625, 3);
  assert.equal(android3x.effectiveDpr, 2.625);
  assert.equal(android3x.cappedByDevice, true);
  assert.equal(resolveEffectiveRoomDpr(2.625, 2).effectiveDpr, 2);
  assert.equal(resolveEffectiveRoomDpr(2.625, 2).cappedByDevice, false);
  assert.equal(resolveEffectiveRoomDpr(Number.NaN, 3).effectiveDpr, 1);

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

test('playback, motion, pause and invalidation determine render loop activation and FPS targets', () => {
  for (const paused of [false, true]) {
    const modes = [false, true, true, false].map(interacting =>
      roomRenderMode({...idle, interacting, paused}));
    const targets60 = modes.map(m => resolveRoomRenderLoopTarget(m, 60));
    assert.deepEqual(
      targets60.map(t => (t.active ? t.targetFps : null)),
      paused ? [null, 60, 60, null] : [60, 60, 60, 60],
    );

    const targets30 = modes.map(m => resolveRoomRenderLoopTarget(m, 30));
    assert.deepEqual(
      targets30.map(t => (t.active ? t.targetFps : null)),
      paused ? [null, 60, 60, null] : [30, 60, 60, 30],
    );

    const targets20 = modes.map(m => resolveRoomRenderLoopTarget(m, 20));
    assert.deepEqual(
      targets20.map(t => (t.active ? t.targetFps : null)),
      paused ? [null, 60, 60, null] : [20, 60, 60, 20],
    );

    // Native never throttles down to 60 during interaction and still stops cleanly when paused
    const targetsNative = modes.map(m => resolveRoomRenderLoopTarget(m, 'native'));
    assert.deepEqual(
      targetsNative.map(t => (t.active ? t.targetFps : null)),
      paused ? [null, 'native', 'native', null] : ['native', 'native', 'native', 'native'],
    );
    assert.deepEqual(
      targetsNative.map(t => (t.active ? t.pixiMaxFps : null)),
      paused ? [null, 0, 0, null] : [0, 0, 0, 0],
    );
  }

  assert.equal(roomRenderMode({...idle, dirty: true}), 'oneShot');
  assert.equal(roomRenderMode(idle), 'stopped');
  assert.equal(roomRenderMode({...idle, dirty: true, paused: false}), 'live');

  // Stopped & oneShot always deactivate ticker even under native mode
  for (const maxFps of [20, 30, 60, 'native'] as const) {
    assert.deepEqual(resolveRoomRenderLoopTarget('stopped', maxFps), {active: false});
    assert.deepEqual(resolveRoomRenderLoopTarget('oneShot', maxFps), {active: false});
  }

  assert.equal(resolveEffectiveInteractiveFps(20), 60);
  assert.equal(resolveEffectiveInteractiveFps(30), 60);
  assert.equal(resolveEffectiveInteractiveFps(60), 60);
  assert.equal(resolveEffectiveInteractiveFps('native'), 'native');
});

test('resolvePixiTickerMaxFps prevents integer-truncation frame drops across 60/80/90/120Hz and 1ms quantization', () => {
  // Verify the integer-truncation trap: subtracting only 0.5ms leaves _minElapsedMS = 16.167 > 16,
  // causing 60Hz 1ms-quantized timestamps (16/17/17ms) to drop to 40 FPS.
  const halfMsTrap = 1000 / (1000 / 60 - 0.5);
  assert.equal(simulatePixiTickerFps(halfMsTrap, 60, 'floor'), 40);
  assert.equal(simulatePixiTickerFps(halfMsTrap, 60, 'round'), 40);

  for (const refreshHz of [60, 80, 90, 120] as const) {
    for (const quantization of ['exact', 'floor', 'round'] as const) {
      const nativeActual = simulatePixiTickerFps(resolvePixiTickerMaxFps('native'), refreshHz, quantization);
      assert.equal(nativeActual, refreshHz, `native @ ${refreshHz}Hz (${quantization})`);

      const fps60 = simulatePixiTickerFps(resolvePixiTickerMaxFps(60), refreshHz, quantization);
      assert.ok(
        fps60 >= 59.5 && fps60 <= 63,
        `60 FPS target @ ${refreshHz}Hz (${quantization}) got ${fps60}`,
      );
      if (refreshHz === 60) {
        assert.equal(fps60, 60, `60 FPS target @ 60Hz (${quantization}) must not drop frames`);
      }

      const fps30 = simulatePixiTickerFps(resolvePixiTickerMaxFps(30), refreshHz, quantization);
      assert.ok(
        fps30 >= 29.5 && fps30 <= 31,
        `30 FPS target @ ${refreshHz}Hz (${quantization}) got ${fps30}`,
      );

      const fps20 = simulatePixiTickerFps(resolvePixiTickerMaxFps(20), refreshHz, quantization);
      assert.ok(
        fps20 >= 19.5 && fps20 <= 21,
        `20 FPS target @ ${refreshHz}Hz (${quantization}) got ${fps20}`,
      );
    }
  }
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

test('HUD formats FPS, frame time, fractional DPR, and object count without quality tier prefix', () => {
  assert.equal(
    formatRoomMetrics({fps: 59.87, frameMs: 6.16, dpr: 2.625, objects: 26}, '对象'),
    '60 FPS · 6.2 ms · DPR 2.63 · 26 对象',
  );
  assert.equal(
    formatRoomMetrics({fps: 60, frameMs: 1.1, dpr: 3, objects: 15}, 'obj'),
    '60 FPS · 1.1 ms · DPR 3 · 15 obj',
  );
});
