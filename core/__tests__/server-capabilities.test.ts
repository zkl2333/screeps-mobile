import assert from 'node:assert/strict';
import test from 'node:test';

import {
  resolveServerCapabilitiesRetryDelayMs,
  ServerCapabilitiesRetryScheduler,
  type ServerCapabilitiesWatchTarget,
} from '../server-capabilities.ts';

interface ScheduledTimer {
  id: number;
  delayMs: number;
  callback: () => void;
  cleared: boolean;
  fired: boolean;
}

function createFakeTimers() {
  let nextId = 1;
  const timers: ScheduledTimer[] = [];

  return {
    timers,
    api: {
      setTimeout(callback: () => void, delayMs: number) {
        const entry: ScheduledTimer = {
          id: nextId++,
          delayMs,
          callback,
          cleared: false,
          fired: false,
        };
        timers.push(entry);
        return entry;
      },
      clearTimeout(handle: unknown) {
        const entry = handle as ScheduledTimer;
        if (entry) {
          entry.cleared = true;
        }
      },
    },
    activeTimers(): ScheduledTimer[] {
      return timers.filter(t => !t.cleared && !t.fired);
    },
    fireNext(): ScheduledTimer | null {
      const next = timers.find(t => !t.cleared && !t.fired);
      if (!next) return null;
      next.fired = true;
      next.callback();
      return next;
    },
  };
}

test('resolveServerCapabilitiesRetryDelayMs validates inputs, escalates monotonically, and caps at final step', () => {
  assert.equal(resolveServerCapabilitiesRetryDelayMs(0), null);
  assert.equal(resolveServerCapabilitiesRetryDelayMs(-2), null);
  assert.equal(resolveServerCapabilitiesRetryDelayMs(Number.NaN), null);
  assert.equal(resolveServerCapabilitiesRetryDelayMs(1, []), null);

  const schedule = [100, 300, 700];
  assert.equal(resolveServerCapabilitiesRetryDelayMs(1, schedule), 100);
  assert.equal(resolveServerCapabilitiesRetryDelayMs(2, schedule), 300);
  assert.equal(resolveServerCapabilitiesRetryDelayMs(3, schedule), 700);
  assert.equal(resolveServerCapabilitiesRetryDelayMs(8, schedule), 700);

  // Default schedule escalates and eventually caps without exposing literal defaults
  const d1 = resolveServerCapabilitiesRetryDelayMs(1);
  const d2 = resolveServerCapabilitiesRetryDelayMs(2);
  const d3 = resolveServerCapabilitiesRetryDelayMs(3);
  const d4 = resolveServerCapabilitiesRetryDelayMs(4);
  const d10 = resolveServerCapabilitiesRetryDelayMs(10);
  assert.ok(d1 !== null && d2 !== null && d3 !== null && d4 !== null && d10 !== null);
  assert.ok(d1 > 0 && d2 > d1 && d3 > d2 && d4 > d3 && d10 === d4);
});

test('ServerCapabilitiesRetryScheduler retries unrefreshed servers with backoff while watched and resets on success', () => {
  const fakeTimers = createFakeTimers();
  const refreshed = new Set<string>();
  const retried: ServerCapabilitiesWatchTarget[] = [];

  const scheduler = new ServerCapabilitiesRetryScheduler({
    retryDelaysMs: [100, 250, 600],
    timers: fakeTimers.api,
    isRefreshed: key => refreshed.has(key),
    onRetry: target => {
      retried.push(target);
    },
  });

  const seasonUrl = 'https://screeps.com/season/';
  const release = scheduler.addWatcher(seasonUrl, 'tok-season');

  // Failure #1 -> schedules step 1
  assert.equal(scheduler.recordFailure('https://screeps.com/season'), 100);
  assert.equal(scheduler.getFailureCount(seasonUrl), 1);
  assert.equal(scheduler.hasScheduledRetry(seasonUrl), true);

  const first = fakeTimers.fireNext();
  assert.equal(first?.delayMs, 100);
  assert.deepEqual(retried, [{serverUrl: seasonUrl, token: 'tok-season'}]);

  // Failure #2 -> escalates to step 2
  assert.equal(scheduler.recordFailure(seasonUrl), 250);
  assert.equal(scheduler.getFailureCount(seasonUrl), 2);
  assert.equal(fakeTimers.fireNext()?.delayMs, 250);
  assert.equal(retried.length, 2);

  // Failure #3 -> escalates to step 3, then succeeds before timer fires
  assert.equal(scheduler.recordFailure(seasonUrl), 600);
  refreshed.add('https://screeps.com/season');
  scheduler.recordSuccess(seasonUrl);

  assert.equal(scheduler.getFailureCount(seasonUrl), 0);
  assert.equal(scheduler.hasScheduledRetry(seasonUrl), false);
  assert.equal(fakeTimers.activeTimers().length, 0);

  // Failures after session refresh must not schedule retries
  assert.equal(scheduler.recordFailure(seasonUrl), null);
  assert.equal(fakeTimers.activeTimers().length, 0);

  release();
});

test('ServerCapabilitiesRetryScheduler prefers token-bearing watcher and cancels only when last watcher leaves', () => {
  const fakeTimers = createFakeTimers();
  const retried: ServerCapabilitiesWatchTarget[] = [];

  const scheduler = new ServerCapabilitiesRetryScheduler({
    retryDelaysMs: [120, 400],
    timers: fakeTimers.api,
    isRefreshed: () => false,
    onRetry: target => {
      retried.push(target);
    },
  });

  const url = 'https://screeps.com/season';
  const releaseThumb = scheduler.addWatcher(url, undefined);
  const releaseWorld = scheduler.addWatcher(url, 'auth-token-1');

  scheduler.recordFailure(url);
  assert.equal(fakeTimers.activeTimers().length, 1);

  // Double-releasing thumb must be idempotent and keep world watcher's timer alive
  releaseThumb();
  releaseThumb();
  assert.equal(scheduler.hasActiveWatchers(url), true);
  assert.equal(fakeTimers.activeTimers().length, 1);

  fakeTimers.fireNext();
  assert.deepEqual(retried, [{serverUrl: url, token: 'auth-token-1'}]);

  // Schedule another retry, then unmount last watcher -> timer must be cancelled immediately
  scheduler.recordFailure(url);
  assert.equal(fakeTimers.activeTimers().length, 1);

  releaseWorld();
  assert.equal(scheduler.hasActiveWatchers(url), false);
  assert.equal(scheduler.hasScheduledRetry(url), false);
  assert.equal(fakeTimers.activeTimers().length, 0);
  assert.equal(fakeTimers.fireNext(), null);
  assert.equal(retried.length, 1);
});

test('ServerCapabilitiesRetryScheduler skips dangling timers without watchers, isolates resets, and supports re-entrant failure', () => {
  const fakeTimers = createFakeTimers();
  const refreshed = new Set<string>();
  let retryCalls = 0;

  const scheduler = new ServerCapabilitiesRetryScheduler({
    retryDelaysMs: [50, 150],
    timers: fakeTimers.api,
    isRefreshed: key => refreshed.has(key),
    onRetry: target => {
      retryCalls += 1;
      if (retryCalls === 1) {
        // Re-entrant failure inside onRetry callback must store the new handle cleanly
        scheduler.recordFailure(target.serverUrl);
      }
    },
  });

  const seasonUrl = 'https://screeps.com/season';
  const mainUrl = 'https://screeps.com';

  // Imperative failure without any active watcher records failure count but leaves no timer
  assert.equal(scheduler.recordFailure(seasonUrl), null);
  assert.equal(scheduler.getFailureCount(seasonUrl), 1);
  assert.equal(fakeTimers.activeTimers().length, 0);

  const releaseSeason = scheduler.addWatcher(seasonUrl, 'tok');
  const releaseMain = scheduler.addWatcher(mainUrl, 'tok');

  scheduler.recordFailure(seasonUrl);
  scheduler.recordFailure(mainUrl);
  assert.equal(fakeTimers.activeTimers().length, 2);

  // Fire season's retry -> triggers re-entrant failure storing next retry timer
  fakeTimers.fireNext();
  assert.equal(retryCalls, 1);
  assert.equal(scheduler.hasScheduledRetry(seasonUrl), true);

  // If server gets refreshed before pending timer fires, callback exits without calling onRetry
  refreshed.add(seasonUrl);
  fakeTimers.fireNext(); // main
  fakeTimers.fireNext(); // season (already refreshed)
  assert.equal(retryCalls, 2);

  // Reset cancels every pending timer and clears failure counts while keeping mounted watchers
  refreshed.clear();
  scheduler.recordFailure(seasonUrl);
  assert.equal(fakeTimers.activeTimers().length, 1);
  scheduler.reset();
  assert.equal(fakeTimers.activeTimers().length, 0);
  assert.equal(scheduler.getFailureCount(seasonUrl), 0);
  assert.equal(scheduler.hasActiveWatchers(seasonUrl), true);

  // Next failure after reset restarts cleanly from the first delay step
  assert.equal(scheduler.recordFailure(seasonUrl), 50);
  assert.equal(scheduler.getFailureCount(seasonUrl), 1);

  releaseSeason();
  releaseMain();
  assert.equal(fakeTimers.activeTimers().length, 0);
});
