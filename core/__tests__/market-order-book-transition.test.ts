import assert from 'node:assert/strict';
import test from 'node:test';

import {
  completeOrderBookDismiss,
  createOrderBookModalTransitionState,
  queueOrderBookDetailNavigation,
  resolveOrderBookDisplayTarget,
  syncOrderBookModalProps,
} from '../market-order-book-transition.ts';

test('iOS retains modal target across close until onDismiss fires, then navigates once', () => {
  let state = createOrderBookModalTransitionState();

  // Modal opens with energy on shard0
  state = syncOrderBookModalProps(state, {
    visible: true,
    resourceType: 'energy',
    shard: 'shard0',
    platform: 'ios',
  });
  assert.deepEqual(resolveOrderBookDisplayTarget(state, {visible: true, resourceType: 'energy', shard: 'shard0'}), {
    resourceType: 'energy',
    shard: 'shard0',
  });

  // User taps Guide button on iOS
  const queued = queueOrderBookDetailNavigation(
    state,
    {resourceType: 'energy', shard: 'shard0'},
    'ios',
  );
  assert.equal(queued.mode, 'wait_dismiss');
  state = queued.nextState;

  // Parent synchronously sets visible=false and resourceType=null
  state = syncOrderBookModalProps(state, {
    visible: false,
    resourceType: null,
    shard: 'shard0',
    platform: 'ios',
  });
  // Display target stays retained so <Modal> does not unmount before onDismiss
  assert.deepEqual(resolveOrderBookDisplayTarget(state, {visible: false, resourceType: null, shard: 'shard0'}), {
    resourceType: 'energy',
    shard: 'shard0',
  });

  // Native onDismiss fires first -> consumes navigation once and clears retained state
  const dismissed = completeOrderBookDismiss(state);
  assert.equal(dismissed.didConsume, true);
  assert.deepEqual(dismissed.navigateTo, {resourceType: 'energy', shard: 'shard0'});
  state = dismissed.nextState;
  assert.equal(resolveOrderBookDisplayTarget(state, {visible: false, resourceType: null, shard: 'shard0'}), null);

  // Fallback timer firing afterward is strictly a no-op
  const lateTimer = completeOrderBookDismiss(state, queued.dismissSeq);
  assert.equal(lateTimer.didConsume, false);
  assert.equal(lateTimer.navigateTo, null);
});

test('iOS fallback timer navigates once when native onDismiss never arrives', () => {
  let state = createOrderBookModalTransitionState();
  state = syncOrderBookModalProps(state, {
    visible: true,
    resourceType: 'H',
    shard: 'shard2',
    platform: 'ios',
  });

  const queued = queueOrderBookDetailNavigation(
    state,
    {resourceType: 'H', shard: 'shard2'},
    'ios',
  );
  state = queued.nextState;
  state = syncOrderBookModalProps(state, {
    visible: false,
    resourceType: null,
    shard: 'shard2',
    platform: 'ios',
  });

  const fallback = completeOrderBookDismiss(state, queued.dismissSeq);
  assert.equal(fallback.didConsume, true);
  assert.deepEqual(fallback.navigateTo, {resourceType: 'H', shard: 'shard2'});
  state = fallback.nextState;
  assert.equal(resolveOrderBookDisplayTarget(state, {visible: false, resourceType: null, shard: 'shard2'}), null);

  // Delayed native onDismiss afterward does not duplicate navigation
  const lateDismiss = completeOrderBookDismiss(state);
  assert.equal(lateDismiss.didConsume, false);
  assert.equal(lateDismiss.navigateTo, null);
});

test('normal iOS close clears retained target without navigating', () => {
  let state = createOrderBookModalTransitionState();
  state = syncOrderBookModalProps(state, {
    visible: true,
    resourceType: 'O',
    shard: 'shard1',
    platform: 'ios',
  });
  state = syncOrderBookModalProps(state, {
    visible: false,
    resourceType: null,
    shard: 'shard1',
    platform: 'ios',
  });
  assert.deepEqual(resolveOrderBookDisplayTarget(state, {visible: false, resourceType: null, shard: 'shard1'}), {
    resourceType: 'O',
    shard: 'shard1',
  });

  const dismissed = completeOrderBookDismiss(state);
  assert.equal(dismissed.didConsume, true);
  assert.equal(dismissed.navigateTo, null);
  assert.equal(dismissed.nextState.retained, null);
});

test('reopening modal invalidates pending navigation and stale fallback timers', () => {
  let state = createOrderBookModalTransitionState();
  state = syncOrderBookModalProps(state, {
    visible: true,
    resourceType: 'energy',
    shard: 'shard0',
    platform: 'ios',
  });

  const queued = queueOrderBookDetailNavigation(
    state,
    {resourceType: 'energy', shard: 'shard0'},
    'ios',
  );
  state = queued.nextState;

  // User immediately reopens another resource before dismissal finishes
  state = syncOrderBookModalProps(state, {
    visible: true,
    resourceType: 'X',
    shard: 'shard3',
    platform: 'ios',
  });
  assert.equal(state.pendingNavigation, null);
  assert.deepEqual(state.retained, {resourceType: 'X', shard: 'shard3'});

  // Stale timer from the previous close must not dismiss or navigate the new modal
  const stale = completeOrderBookDismiss(state, queued.dismissSeq);
  assert.equal(stale.didConsume, false);
  assert.equal(stale.navigateTo, null);
  assert.deepEqual(stale.nextState.retained, {resourceType: 'X', shard: 'shard3'});
});

test('Android clears retained target immediately and signals post-close navigation', () => {
  let state = createOrderBookModalTransitionState();
  state = syncOrderBookModalProps(state, {
    visible: true,
    resourceType: 'power',
    shard: 'shard0',
    platform: 'android',
  });

  const queued = queueOrderBookDetailNavigation(
    state,
    {resourceType: 'power', shard: 'shard0'},
    'android',
  );
  assert.equal(queued.mode, 'immediate_after_close');
  assert.equal(queued.nextState.retained, null);
  assert.equal(queued.nextState.pendingNavigation, null);

  state = syncOrderBookModalProps(queued.nextState, {
    visible: false,
    resourceType: null,
    shard: 'shard0',
    platform: 'android',
  });
  assert.equal(resolveOrderBookDisplayTarget(state, {visible: false, resourceType: null, shard: 'shard0'}), null);
});
