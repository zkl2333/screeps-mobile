import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createSeamlessInertiaMotion,
  createSeamlessTweenMotion,
  resolveSeamlessFrameClockMode,
  stepSeamlessMotion,
  type SeamlessMotionState,
} from '../seamless-frame-sync.ts';
import {
  computeFitRoomCamera,
  resolveSeamlessZoomFocus,
  type SeamlessCamera,
} from '../seamless-map.ts';
import {getWorldBoundsFromSize} from '../world-coords.ts';
import {attachSeamlessGestures} from '../../renderer-web/seamless-gesture-controller.ts';

const VIEWPORT = {width: 390, height: 844};
const BOUNDS = getWorldBoundsFromSize(20);

function installControlledClock(t: test.TestContext, initialNow = 1000) {
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevPerf = globalThis.performance;

  let now = initialNow;
  let nextId = 1;
  const rafQueue = new Map<number, FrameRequestCallback>();
  let rafRequestCount = 0;

  const mockPerf = {
    now: () => now,
  } as Performance;

  const mockWindow = {
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
    rafRequestCount += 1;
    const id = nextId++;
    rafQueue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id: number | null | undefined) => {
    if (typeof id === 'number') {
      rafQueue.delete(id);
    }
  };
  (globalThis as Record<string, unknown>).window = mockWindow;
  Object.defineProperty(globalThis, 'performance', {
    value: mockPerf,
    configurable: true,
    writable: true,
  });

  t.after(() => {
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
    Object.defineProperty(globalThis, 'performance', {
      value: prevPerf,
      configurable: true,
      writable: true,
    });
  });

  return {
    getNow: () => now,
    advance: (ms: number) => {
      now += ms;
      return now;
    },
    pendingRafCount: () => rafQueue.size,
    totalRafRequests: () => rafRequestCount,
    flushOneRaf: (deltaMs: number) => {
      now += deltaMs;
      const entries = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of entries) {
        cb(now);
      }
      return entries.length;
    },
  };
}

function createFakeTouchElement() {
  const listeners = new Map<string, Set<(e: any) => void>>();
  const element = {
    addEventListener(type: string, fn: (e: any) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (e: any) => void) {
      listeners.get(type)?.delete(fn);
    },
    getBoundingClientRect: () => ({left: 0, top: 0, width: VIEWPORT.width, height: VIEWPORT.height}),
  } as unknown as HTMLElement;

  const dispatch = (type: string, event: Record<string, unknown>) => {
    const evt = {preventDefault: () => {}, ...event};
    for (const fn of listeners.get(type) ?? []) {
      fn(evt);
    }
  };

  return {element, dispatch};
}

test('resolveSeamlessFrameClockMode selects liveTicker only when WebGL is ready, unpaused, and ticker is started', () => {
  assert.equal(
    resolveSeamlessFrameClockMode({webglReady: true, webglPaused: false, tickerStarted: true}),
    'liveTicker',
  );
  assert.equal(
    resolveSeamlessFrameClockMode({webglReady: false, webglPaused: false, tickerStarted: true}),
    'localRaf',
  );
  assert.equal(
    resolveSeamlessFrameClockMode({webglReady: true, webglPaused: true, tickerStarted: true}),
    'localRaf',
  );
  assert.equal(
    resolveSeamlessFrameClockMode({webglReady: true, webglPaused: false, tickerStarted: false}),
    'localRaf',
  );
  assert.equal(
    resolveSeamlessFrameClockMode({webglReady: false, webglPaused: true, tickerStarted: false}),
    'localRaf',
  );
});

test('stepSeamlessMotion advances tween monotonically, prevents duplicate same-timestamp steps, and guards negative elapsed time', () => {
  const start: SeamlessCamera = {offsetX: 100, offsetY: 200, cellPx: 300};
  const target: SeamlessCamera = {offsetX: 40, offsetY: 120, cellPx: 100};
  const initial = createSeamlessTweenMotion({
    start,
    target,
    startAt: 1000,
    durationMs: 200,
    reason: 'command',
  });

  // Timestamp slightly before startAt must clamp elapsed to 0 instead of overshooting backwards
  const early = stepSeamlessMotion({
    state: initial,
    now: 995,
    currentCamera: start,
    viewport: VIEWPORT,
    bounds: BOUNDS,
  });
  assert.equal(early.stepped, true);
  assert.equal(early.completed, false);
  assert.equal(early.nextCamera?.cellPx, start.cellPx);

  // Mid-way step progresses smoothly toward target
  const mid = stepSeamlessMotion({
    state: early.nextState!,
    now: 1100,
    currentCamera: early.nextCamera!,
    viewport: VIEWPORT,
    bounds: BOUNDS,
  });
  assert.equal(mid.stepped, true);
  assert.equal(mid.completed, false);
  assert.ok(mid.nextCamera!.cellPx < start.cellPx && mid.nextCamera!.cellPx > target.cellPx);

  // Calling again with the same or older timestamp must be ignored (prevents double-stepping during clock handoff)
  const duplicate = stepSeamlessMotion({
    state: mid.nextState!,
    now: 1100,
    currentCamera: mid.nextCamera!,
    viewport: VIEWPORT,
    bounds: BOUNDS,
  });
  assert.equal(duplicate.stepped, false);
  assert.equal(duplicate.nextCamera, null);
  assert.equal(duplicate.completed, false);

  // Reaching duration completes motion at exact clamped target
  const end = stepSeamlessMotion({
    state: duplicate.nextState!,
    now: 1200,
    currentCamera: mid.nextCamera!,
    viewport: VIEWPORT,
    bounds: BOUNDS,
  });
  assert.equal(end.stepped, true);
  assert.equal(end.completed, true);
  assert.equal(end.nextState, null);
  assert.equal(end.nextCamera?.cellPx, target.cellPx);
  assert.equal(end.nextCamera?.offsetX, target.offsetX);
  assert.equal(end.nextCamera?.offsetY, target.offsetY);
});

test('stepSeamlessMotion decays inertia smoothly to rest and stops cleanly at world boundaries without bounce', () => {
  let cam: SeamlessCamera = {offsetX: 180, offsetY: 400, cellPx: 280};
  let state: SeamlessMotionState | null = createSeamlessInertiaMotion({
    vx: 900,
    vy: -450,
    startAt: 2000,
  });
  let now = 2000;

  // Same-timestamp first call does not advance or terminate inertia
  const zeroDt = stepSeamlessMotion({
    state,
    now,
    currentCamera: cam,
    viewport: VIEWPORT,
    bounds: BOUNDS,
  });
  assert.equal(zeroDt.stepped, false);
  assert.ok(zeroDt.nextState !== null);

  let steps = 0;
  let prevOffsetX = cam.offsetX;
  while (state && steps < 200) {
    now += 16;
    const res = stepSeamlessMotion({
      state,
      now,
      currentCamera: cam,
      viewport: VIEWPORT,
      bounds: BOUNDS,
    });
    if (res.stepped && res.nextCamera) {
      assert.ok(res.nextCamera.offsetX >= prevOffsetX, 'positive vx must move monotonically right');
      prevOffsetX = res.nextCamera.offsetX;
      cam = res.nextCamera;
    }
    state = res.nextState;
    steps += 1;
  }
  assert.equal(state, null, 'inertia must naturally converge to rest');
  assert.ok(cam.offsetX > 180, 'camera should coast forward before stopping');

  // Boundary clamp stops velocity on blocked axis immediately (zero bounce)
  const edgeCam: SeamlessCamera = {offsetX: 1_000_000, offsetY: 400, cellPx: 280};
  const clampedStart = stepSeamlessMotion({
    state: createSeamlessTweenMotion({
      start: edgeCam,
      target: edgeCam,
      startAt: 3000,
      durationMs: 0,
      reason: 'command',
    }),
    now: 3000,
    currentCamera: edgeCam,
    viewport: VIEWPORT,
    bounds: BOUNDS,
  }).nextCamera!;

  const hitEdge = stepSeamlessMotion({
    state: createSeamlessInertiaMotion({vx: 1500, vy: 0, startAt: 3000}),
    now: 3016,
    currentCamera: clampedStart,
    viewport: VIEWPORT,
    bounds: BOUNDS,
  });
  assert.equal(hitEdge.completed, true);
  assert.equal(hitEdge.nextState, null);
  assert.equal(hitEdge.nextCamera?.offsetX, clampedStart.offsetX);
});

test('stepSeamlessMotion preserves inertia velocity on very short dt away from bounds and zeroes only clamped axes at bounds', () => {
  const interiorCam: SeamlessCamera = {offsetX: 180, offsetY: 400, cellPx: 280};
  // Speed above minSpeed (18px/s), but over dt = 0.2ms displacement is ~0.006px (< 0.01px)
  const shortDtStep = stepSeamlessMotion({
    state: createSeamlessInertiaMotion({vx: 30, vy: -25, startAt: 4000}),
    now: 4000.2,
    currentCamera: interiorCam,
    viewport: VIEWPORT,
    bounds: BOUNDS,
  });

  assert.equal(shortDtStep.stepped, true);
  assert.equal(shortDtStep.completed, false);
  assert.ok(shortDtStep.nextState !== null && shortDtStep.nextState.kind === 'inertia');
  assert.ok(
    shortDtStep.nextState.vx > 25,
    `short dt away from bounds must not zero vx, got ${shortDtStep.nextState.vx}`,
  );
  assert.ok(
    shortDtStep.nextState.vy < -20,
    `short dt away from bounds must not zero vy, got ${shortDtStep.nextState.vy}`,
  );
  assert.ok(shortDtStep.nextCamera!.offsetX > interiorCam.offsetX);
  assert.ok(shortDtStep.nextCamera!.offsetY < interiorCam.offsetY);

  // When hitting only the horizontal world boundary diagonally, vx must be zeroed while vy continues
  const rightEdgeCam = stepSeamlessMotion({
    state: createSeamlessTweenMotion({
      start: {offsetX: 1_000_000, offsetY: 400, cellPx: 280},
      target: {offsetX: 1_000_000, offsetY: 400, cellPx: 280},
      startAt: 4100,
      durationMs: 0,
      reason: 'command',
    }),
    now: 4100,
    currentCamera: interiorCam,
    viewport: VIEWPORT,
    bounds: BOUNDS,
  }).nextCamera!;

  const diagonalHit = stepSeamlessMotion({
    state: createSeamlessInertiaMotion({vx: 600, vy: -300, startAt: 4100}),
    now: 4116,
    currentCamera: rightEdgeCam,
    viewport: VIEWPORT,
    bounds: BOUNDS,
  });
  assert.equal(diagonalHit.stepped, true);
  assert.equal(diagonalHit.completed, false);
  assert.ok(diagonalHit.nextState !== null && diagonalHit.nextState.kind === 'inertia');
  assert.equal(diagonalHit.nextState.vx, 0, 'blocked X axis velocity must be cleared immediately');
  assert.ok(diagonalHit.nextState.vy < -200, 'unblocked Y axis velocity must keep gliding');
  assert.equal(diagonalHit.nextCamera?.offsetX, rightEdgeCam.offsetX);
  assert.ok(diagonalHit.nextCamera!.offsetY < rightEdgeCam.offsetY);
});

test('attachSeamlessGestures drives live-mode tween/inertia from external clock and hands off to local rAF when exiting live room', t => {
  const clock = installControlledClock(t, 5000);
  const {element} = createFakeTouchElement();

  let camera: SeamlessCamera = computeFitRoomCamera('W0N0', VIEWPORT)!;
  let focusedRoom: string | null = 'W0N0';
  let liveTickerRunning = true;
  const setCameraCalls: Array<{cellPx: number; immediate?: boolean}> = [];

  const controller = attachSeamlessGestures(element, {
    getCamera: () => camera,
    getViewportSize: () => VIEWPORT,
    getBounds: () => BOUNDS,
    getFocusedRoom: () => focusedRoom,
    shouldUseExternalFrameClock: () => liveTickerRunning,
    setCamera: (next, _reason, options) => {
      camera = next;
      setCameraCalls.push({cellPx: next.cellPx, immediate: options?.immediate});
      const nextFocus = resolveSeamlessZoomFocus({
        currentFocusRoom: focusedRoom,
        camera,
        viewport: VIEWPORT,
        bounds: BOUNDS,
      });
      if (nextFocus !== focusedRoom) {
        focusedRoom = nextFocus;
        if (!focusedRoom) {
          // Simulate pauseLiveWebGL stopping PIXI ticker mid-animation
          liveTickerRunning = false;
          controller.syncMotionClock();
        }
      }
    },
    onWorldRoomTap: () => {},
    onWorldRoomDoubleTap: () => {},
    onRoomTileTap: () => {},
  });

  // Start exitLiveToWorld tween from live room (~366pt) down to 88pt
  const target: SeamlessCamera = {
    offsetX: VIEWPORT.width / 2 - -0.5 * 88,
    offsetY: VIEWPORT.height / 2 - -0.5 * 88,
    cellPx: 88,
  };
  controller.animateTo(target, 260, 'command');

  // While live ticker is running, gesture controller must NOT start a competing local rAF
  assert.equal(controller.hasActiveMotion(), true);
  assert.equal(clock.pendingRafCount(), 0);
  assert.equal(clock.totalRafRequests(), 0);

  // External ticker steps frames until focus drops below exit threshold and pauses ticker
  let tickerSteps = 0;
  while (liveTickerRunning && tickerSteps < 40) {
    clock.advance(16);
    controller.stepMotion(clock.getNow());
    tickerSteps += 1;
  }

  assert.equal(focusedRoom, null, 'tween should cross exit threshold and clear focused room');
  assert.equal(liveTickerRunning, false);
  assert.equal(controller.hasActiveMotion(), true, 'remaining exit animation must stay active');
  assert.equal(
    clock.pendingRafCount(),
    1,
    'stopping live ticker mid-animation must immediately hand remaining tween to local rAF',
  );
  // Every external ticker step should have passed immediate: false so ticker pre-render flushes atomically
  assert.ok(setCameraCalls.every(c => c.immediate === false));

  // Local rAF seamlessly finishes the rest of the exit tween down to target cellPx=88
  let localFrames = 0;
  while (controller.hasActiveMotion() && localFrames < 40) {
    const ran = clock.flushOneRaf(16);
    assert.equal(ran, 1);
    localFrames += 1;
  }

  assert.equal(controller.hasActiveMotion(), false);
  assert.equal(clock.pendingRafCount(), 0);
  assert.ok(Math.abs(camera.cellPx - 88) < 1e-6, `expected final cellPx=88, got ${camera.cellPx}`);

  controller.destroy();
});

test('attachSeamlessGestures hands off world-mode enter tween to live ticker once crossing enter threshold without double-stepping', t => {
  const clock = installControlledClock(t, 8000);
  const {element} = createFakeTouchElement();

  let camera: SeamlessCamera = {
    offsetX: VIEWPORT.width / 2 - -0.5 * 88,
    offsetY: VIEWPORT.height / 2 - -0.5 * 88,
    cellPx: 88,
  };
  let focusedRoom: string | null = null;
  let liveTickerRunning = false;

  const controller = attachSeamlessGestures(element, {
    getCamera: () => camera,
    getViewportSize: () => VIEWPORT,
    getBounds: () => BOUNDS,
    getFocusedRoom: () => focusedRoom,
    shouldUseExternalFrameClock: () => liveTickerRunning,
    setCamera: next => {
      camera = next;
      const nextFocus = resolveSeamlessZoomFocus({
        currentFocusRoom: focusedRoom,
        camera,
        viewport: VIEWPORT,
        bounds: BOUNDS,
      });
      if (nextFocus !== focusedRoom) {
        focusedRoom = nextFocus;
        if (focusedRoom) {
          // Simulate resumeLiveWebGL starting PIXI ticker mid-animation
          liveTickerRunning = true;
          controller.syncMotionClock();
        }
      }
    },
    onWorldRoomTap: () => {},
    onWorldRoomDoubleTap: () => {},
    onRoomTileTap: () => {},
  });

  const fitTarget = computeFitRoomCamera('W0N0', VIEWPORT)!;
  controller.animateTo(fitTarget, 280, 'zoom');
  assert.equal(clock.pendingRafCount(), 1, 'world mode tween starts on local rAF');

  // Step local rAF until crossing 240pt threshold
  let localSteps = 0;
  while (!liveTickerRunning && localSteps < 40) {
    clock.flushOneRaf(16);
    localSteps += 1;
  }

  assert.equal(focusedRoom, 'W0N0');
  assert.equal(liveTickerRunning, true);
  assert.equal(
    clock.pendingRafCount(),
    0,
    'once live ticker takes over, local rAF must not be scheduled again',
  );
  assert.equal(controller.hasActiveMotion(), true);

  // Calling stepMotion at the exact same timestamp as the handoff frame must not double-step
  const cameraAtHandoff = {...camera};
  const steppedSameFrame = controller.stepMotion(clock.getNow());
  assert.equal(steppedSameFrame, false);
  assert.equal(camera.cellPx, cameraAtHandoff.cellPx);

  // Subsequent external ticker frames complete the zoom-in smoothly to exact fitTarget
  let tickerSteps = 0;
  while (controller.hasActiveMotion() && tickerSteps < 40) {
    clock.advance(16);
    controller.stepMotion(clock.getNow());
    tickerSteps += 1;
  }

  assert.equal(controller.hasActiveMotion(), false);
  assert.equal(clock.pendingRafCount(), 0);
  assert.ok(Math.abs(camera.cellPx - fitTarget.cellPx) < 1e-6);
  assert.ok(Math.abs(camera.offsetX - fitTarget.offsetX) < 1e-6);
  assert.ok(Math.abs(camera.offsetY - fitTarget.offsetY) < 1e-6);

  controller.destroy();
});

test('attachSeamlessGestures tracks touch pan 1:1 without filtering lag and runs live inertia on external clock', t => {
  const clock = installControlledClock(t, 12000);
  const {element, dispatch} = createFakeTouchElement();

  let camera: SeamlessCamera = {offsetX: 150, offsetY: 320, cellPx: 280};
  const liveTickerRunning = true;

  const controller = attachSeamlessGestures(element, {
    getCamera: () => camera,
    getViewportSize: () => VIEWPORT,
    getBounds: () => BOUNDS,
    getFocusedRoom: () => 'W0N0',
    shouldUseExternalFrameClock: () => liveTickerRunning,
    setCamera: next => {
      camera = next;
    },
    onWorldRoomTap: () => {},
    onWorldRoomDoubleTap: () => {},
    onRoomTileTap: () => {},
  });

  dispatch('touchstart', {touches: [{clientX: 200, clientY: 400}]});
  clock.advance(16);
  // First move exceeds TAP_MAX_DIST (10px) -> 1:1 immediate offset shift
  dispatch('touchmove', {touches: [{clientX: 220, clientY: 415}]});
  assert.equal(camera.offsetX, 170);
  assert.equal(camera.offsetY, 335);

  clock.advance(16);
  dispatch('touchmove', {touches: [{clientX: 255, clientY: 440}]});
  assert.equal(camera.offsetX, 205);
  assert.equal(camera.offsetY, 360);

  // Release finger -> inertia starts on external clock without spawning local rAF
  clock.advance(8);
  dispatch('touchend', {touches: []});
  assert.equal(controller.hasActiveMotion(), true);
  assert.equal(clock.pendingRafCount(), 0);
  assert.equal(clock.totalRafRequests(), 0);

  const offsetAtRelease = camera.offsetX;
  clock.advance(16);
  const stepped = controller.stepMotion(clock.getNow());
  assert.equal(stepped, true);
  assert.ok(camera.offsetX > offsetAtRelease, 'external ticker step advances inertia smoothly');

  controller.destroy();
});
