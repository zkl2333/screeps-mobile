import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BurstFrameThrottle,
  ConsoleFrameCoalescer,
  type ConsoleFrameFlushPayload,
} from '../console-frame-coalescer.ts';

function createFakeClock() {
  let nowMs = 10_000;
  let nextId = 1;
  const timers = new Map<number, {fireAt: number; fn: () => void}>();

  const setTimeoutFn = ((fn: () => void, delayMs = 0) => {
    const id = nextId++;
    timers.set(id, {fireAt: nowMs + Math.max(0, delayMs), fn});
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;

  const clearTimeoutFn = ((id: ReturnType<typeof setTimeout>) => {
    timers.delete(id as unknown as number);
  }) as typeof clearTimeout;

  const advanceBy = (ms: number) => {
    const target = nowMs + ms;
    while (true) {
      let nextEntry: [number, {fireAt: number; fn: () => void}] | null = null;
      for (const entry of timers.entries()) {
        if (entry[1].fireAt <= target) {
          if (!nextEntry || entry[1].fireAt < nextEntry[1].fireAt) {
            nextEntry = entry;
          }
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry[0]);
      nowMs = nextEntry[1].fireAt;
      nextEntry[1].fn();
    }
    nowMs = target;
  };

  return {
    now: () => nowMs,
    setTimeoutFn,
    clearTimeoutFn,
    advanceBy,
  };
}

test('ConsoleFrameCoalescer collapses high-frequency frames into a single flush per 120ms window with latest serverTime', () => {
  const clock = createFakeClock();
  const flushes: ConsoleFrameFlushPayload[] = [];
  const coalescer = new ConsoleFrameCoalescer({
    windowMs: 120,
    onFlush: payload => flushes.push(payload),
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  // Burst of 50 frames + serverTime updates within 100ms
  for (let i = 0; i < 50; i++) {
    coalescer.markBufferDirty();
    coalescer.markServerTime(68_400_000 + i);
    clock.advanceBy(2);
  }

  assert.equal(flushes.length, 0, 'should wait until 120ms window completes');
  assert.equal(coalescer.hasPending(), true);

  // At t=120ms, exactly one flush happens despite continuous incoming frames (never starved like debounce)
  clock.advanceBy(20);
  assert.equal(flushes.length, 1);
  assert.deepEqual(flushes[0], {
    bufferDirty: true,
    lastServerTime: 68_400_049,
  });
  assert.equal(coalescer.hasPending(), false);
});

test('ConsoleFrameCoalescer cancel() prevents stale timers from polluting a new session', () => {
  const clock = createFakeClock();
  const flushes: ConsoleFrameFlushPayload[] = [];
  const coalescer = new ConsoleFrameCoalescer({
    windowMs: 120,
    onFlush: payload => flushes.push(payload),
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  coalescer.markBufferDirty();
  coalescer.markServerTime(12345);
  clock.advanceBy(60);
  coalescer.cancel();
  assert.equal(coalescer.hasPending(), false);

  clock.advanceBy(200);
  assert.equal(flushes.length, 0, 'cancelled coalescer must never fire');

  // Time-only update does not mark bufferDirty
  coalescer.markServerTime(99999);
  clock.advanceBy(120);
  assert.deepEqual(flushes, [{bufferDirty: false, lastServerTime: 99999}]);
});

test('ConsoleFrameCoalescer flush() commits immediately and cancels pending timer', () => {
  const clock = createFakeClock();
  const flushes: ConsoleFrameFlushPayload[] = [];
  const coalescer = new ConsoleFrameCoalescer({
    windowMs: 120,
    onFlush: payload => flushes.push(payload),
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  coalescer.markBufferDirty();
  coalescer.flush();
  assert.deepEqual(flushes, [{bufferDirty: true, lastServerTime: null}]);

  clock.advanceBy(200);
  assert.equal(flushes.length, 1);
});

test('BurstFrameThrottle commits normal ticks immediately and coalesces rapid bursts within window', () => {
  const clock = createFakeClock();
  let flushCount = 0;
  const throttle = new BurstFrameThrottle({
    windowMs: 80,
    onFlush: () => {
      flushCount += 1;
    },
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  // First frame commits immediately (0ms delay)
  throttle.trigger();
  assert.equal(flushCount, 1);

  // Rapid burst of 15 frames inside 40ms -> coalesced to a single trailing flush at t=80ms
  for (let i = 0; i < 15; i++) {
    clock.advanceBy(2);
    throttle.trigger();
  }
  assert.equal(flushCount, 1);

  clock.advanceBy(50);
  assert.equal(flushCount, 2);

  // Normal slow tick 1000ms later -> commits immediately again
  clock.advanceBy(1000);
  throttle.trigger();
  assert.equal(flushCount, 3);

  // Cancel discards pending trailing flush
  clock.advanceBy(10);
  throttle.trigger();
  throttle.cancel();
  clock.advanceBy(200);
  assert.equal(flushCount, 3);
});
