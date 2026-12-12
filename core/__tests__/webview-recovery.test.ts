import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_WEBVIEW_MAX_RECOVERIES,
  DEFAULT_WEBVIEW_RECOVERY_WINDOW_MS,
  roomWebViewDeadline,
  WebViewRecoveryGuard,
} from '../webview-recovery.ts';

test('room initialization and first draw have separate deadlines with no timeout during data waits', () => {
  const initial = {htmlLoaded: true, webViewReady: false, terrain: false, trusted: false, drawn: false};
  assert.equal(roomWebViewDeadline({...initial, htmlLoaded: false}), null);
  assert.equal(roomWebViewDeadline(initial), 'init');
  const ready = {...initial, webViewReady: true};
  assert.equal(roomWebViewDeadline(ready), null);
  assert.equal(roomWebViewDeadline({...ready, terrain: true}), null);
  assert.equal(roomWebViewDeadline({...ready, trusted: true}), null);
  const complete = {...ready, trusted: true, terrain: true};
  assert.equal(roomWebViewDeadline(complete), 'draw');
  assert.equal(roomWebViewDeadline({...complete, trusted: false}), null);
  assert.equal(roomWebViewDeadline({...complete, drawn: true}), null);
  assert.equal(roomWebViewDeadline({...complete, webViewReady: false}), 'init');
});

test('WebViewRecoveryGuard allows up to 2 recoveries per 60s sliding window and blocks the 3rd', () => {
  let nowMs = 100_000;
  const guard = new WebViewRecoveryGuard({
    windowMs: DEFAULT_WEBVIEW_RECOVERY_WINDOW_MS,
    maxRecoveries: DEFAULT_WEBVIEW_MAX_RECOVERIES,
    now: () => nowMs,
  });

  const first = guard.recordTerminationAndDecide();
  assert.equal(first.shouldRecover, true);
  assert.equal(first.attemptCountInWindow, 1);

  nowMs += 15_000;
  const second = guard.recordTerminationAndDecide();
  assert.equal(second.shouldRecover, true);
  assert.equal(second.attemptCountInWindow, 2);

  nowMs += 15_000;
  const third = guard.recordTerminationAndDecide();
  assert.equal(third.shouldRecover, false);
  assert.equal(third.attemptCountInWindow, 2);

  // Once the 1st crash falls outside the 60s window (100_000 + 60_001), recovery is allowed again
  nowMs = 160_001;
  assert.equal(guard.getAttemptsInWindow(), 1);
  const fourth = guard.recordTerminationAndDecide();
  assert.equal(fourth.shouldRecover, true);
  assert.equal(fourth.attemptCountInWindow, 2);
});

test('WebViewRecoveryGuard reset() restores full quota after manual user retry', () => {
  let nowMs = 50_000;
  const guard = new WebViewRecoveryGuard({now: () => nowMs});

  assert.equal(guard.recordTerminationAndDecide().shouldRecover, true);
  assert.equal(guard.recordTerminationAndDecide().shouldRecover, true);
  assert.equal(guard.recordTerminationAndDecide().shouldRecover, false);

  guard.reset();
  assert.equal(guard.getAttemptsInWindow(), 0);
  assert.equal(guard.recordTerminationAndDecide().shouldRecover, true);
});

test('WebViewRecoveryGuard respects maxRecoveries=0 configuration', () => {
  const guard = new WebViewRecoveryGuard({maxRecoveries: 0, now: () => 10_000});
  const decision = guard.recordTerminationAndDecide();
  assert.equal(decision.shouldRecover, false);
  assert.equal(decision.attemptCountInWindow, 0);
});
