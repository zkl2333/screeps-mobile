import assert from 'node:assert/strict';
import test from 'node:test';

import {
  evaluateSeamlessShardSwitchResult,
  normalizeSeamlessRoomNavigation,
  planSeamlessNavigationDispatch,
  resolveSeamlessNavigationExecution,
  shouldClearPendingNavigation,
} from '../world-navigation.ts';

test('normalizeSeamlessRoomNavigation trims/uppercases valid room and defaults enterLive to true', () => {
  assert.deepEqual(
    normalizeSeamlessRoomNavigation({shard: ' shard1 ', roomName: ' e23s11 '}, 7),
    {
      shard: 'shard1',
      roomName: 'E23S11',
      enterLive: true,
      seq: 7,
    },
  );

  assert.deepEqual(
    normalizeSeamlessRoomNavigation(
      {shard: 'shard0', roomName: 'W14N23', enterLive: false},
      8,
    ),
    {
      shard: 'shard0',
      roomName: 'W14N23',
      enterLive: false,
      seq: 8,
    },
  );
});

test('normalizeSeamlessRoomNavigation rejects invalid shard or room coordinates', () => {
  assert.equal(normalizeSeamlessRoomNavigation({shard: '', roomName: 'W14N23'}, 1), null);
  assert.equal(normalizeSeamlessRoomNavigation({shard: '   ', roomName: 'W14N23'}, 1), null);
  assert.equal(normalizeSeamlessRoomNavigation({shard: 'shard0', roomName: ''}, 1), null);
  assert.equal(normalizeSeamlessRoomNavigation({shard: 'shard0', roomName: 'NOT_A_ROOM'}, 1), null);
});

test('shouldClearPendingNavigation guards against race conditions via seq matching', () => {
  const pending = {shard: 'shard0', roomName: 'W14N23', enterLive: true, seq: 3};
  assert.equal(shouldClearPendingNavigation(null), false);
  assert.equal(shouldClearPendingNavigation(null, 3), false);
  assert.equal(shouldClearPendingNavigation(pending), true);
  assert.equal(shouldClearPendingNavigation(pending, 3), true);
  assert.equal(shouldClearPendingNavigation(pending, 2), false);
  assert.equal(shouldClearPendingNavigation(pending, 4), false);
});

test('planSeamlessNavigationDispatch handles focus, shard switching, cold boot, and warm navigation', () => {
  const pendingLive = {shard: 'shard1', roomName: 'E23S11', enterLive: true, seq: 1};
  const pendingWorld = {shard: 'shard1', roomName: 'E23S11', enterLive: false, seq: 2};

  // Unfocused or empty -> noop
  assert.deepEqual(
    planSeamlessNavigationDispatch({
      isFocused: false,
      worldReady: true,
      currentShard: 'shard1',
      pending: pendingLive,
    }),
    {kind: 'noop'},
  );
  assert.deepEqual(
    planSeamlessNavigationDispatch({
      isFocused: true,
      worldReady: true,
      currentShard: 'shard1',
      pending: null,
    }),
    {kind: 'noop'},
  );

  // Different shard -> switch_shard regardless of worldReady
  assert.deepEqual(
    planSeamlessNavigationDispatch({
      isFocused: true,
      worldReady: false,
      currentShard: 'shard0',
      pending: pendingLive,
    }),
    {
      kind: 'switch_shard',
      targetShard: 'shard1',
      roomName: 'E23S11',
      enterLive: true,
    },
  );
  assert.deepEqual(
    planSeamlessNavigationDispatch({
      isFocused: true,
      worldReady: true,
      currentShard: 'shard0',
      pending: pendingWorld,
    }),
    {
      kind: 'switch_shard',
      targetShard: 'shard1',
      roomName: 'E23S11',
      enterLive: false,
    },
  );

  // Same shard during cold boot (worldReady=false) -> queue_until_ready
  assert.deepEqual(
    planSeamlessNavigationDispatch({
      isFocused: true,
      worldReady: false,
      currentShard: 'shard1',
      pending: pendingLive,
    }),
    {
      kind: 'queue_until_ready',
      targetShard: 'shard1',
      roomName: 'E23S11',
      enterLive: true,
    },
  );

  // Same shard & warm ready -> immediate live fit or world focus
  assert.deepEqual(
    planSeamlessNavigationDispatch({
      isFocused: true,
      worldReady: true,
      currentShard: 'shard1',
      pending: pendingLive,
    }),
    {kind: 'fit_live_now', roomName: 'E23S11'},
  );
  assert.deepEqual(
    planSeamlessNavigationDispatch({
      isFocused: true,
      worldReady: true,
      currentShard: 'shard1',
      pending: pendingWorld,
    }),
    {kind: 'focus_world_now', roomName: 'E23S11'},
  );
});

test('resolveSeamlessNavigationExecution waits for session on cross-shard switch only', () => {
  assert.deepEqual(
    resolveSeamlessNavigationExecution({
      plan: {kind: 'noop'},
      pendingShard: 'shard2',
      isSessionReady: false,
    }),
    {kind: 'noop'},
  );

  assert.deepEqual(
    resolveSeamlessNavigationExecution({
      plan: {
        kind: 'switch_shard',
        targetShard: 'shard2',
        roomName: 'W5N5',
        enterLive: true,
      },
      pendingShard: 'shard2',
      isSessionReady: false,
    }),
    {kind: 'wait_for_session'},
  );

  assert.deepEqual(
    resolveSeamlessNavigationExecution({
      plan: {
        kind: 'switch_shard',
        targetShard: 'shard2',
        roomName: 'W5N5',
        enterLive: true,
      },
      pendingShard: 'shard2',
      isSessionReady: true,
    }),
    {
      kind: 'switch_shard',
      targetShard: 'shard2',
      roomName: 'W5N5',
      enterLive: true,
    },
  );

  assert.deepEqual(
    resolveSeamlessNavigationExecution({
      plan: {
        kind: 'queue_until_ready',
        targetShard: 'shard1',
        roomName: 'E1N1',
        enterLive: false,
      },
      pendingShard: 'shard1',
      isSessionReady: false,
    }),
    {
      kind: 'queue_until_ready',
      targetShard: 'shard1',
      roomName: 'E1N1',
      enterLive: false,
    },
  );

  assert.deepEqual(
    resolveSeamlessNavigationExecution({
      plan: {kind: 'fit_live_now', roomName: 'E1N1'},
      pendingShard: 'shard1',
      isSessionReady: false,
    }),
    {kind: 'fit_live_now', targetShard: 'shard1', roomName: 'E1N1'},
  );

  assert.deepEqual(
    resolveSeamlessNavigationExecution({
      plan: {kind: 'focus_world_now', roomName: 'E1N1'},
      pendingShard: 'shard1',
      isSessionReady: false,
    }),
    {kind: 'focus_world_now', targetShard: 'shard1', roomName: 'E1N1'},
  );
});

test('evaluateSeamlessShardSwitchResult aborts only when switching shards fails', () => {
  assert.equal(
    evaluateSeamlessShardSwitchResult({
      planKind: 'switch_shard',
      setShardSucceeded: false,
    }),
    'abort_unavailable',
  );
  assert.equal(
    evaluateSeamlessShardSwitchResult({
      planKind: 'switch_shard',
      setShardSucceeded: true,
    }),
    'proceed',
  );
  assert.equal(
    evaluateSeamlessShardSwitchResult({
      planKind: 'queue_until_ready',
      setShardSucceeded: false,
    }),
    'proceed',
  );
  assert.equal(
    evaluateSeamlessShardSwitchResult({
      planKind: 'fit_live_now',
      setShardSucceeded: false,
    }),
    'proceed',
  );
  assert.equal(
    evaluateSeamlessShardSwitchResult({
      planKind: 'focus_world_now',
      setShardSucceeded: false,
    }),
    'proceed',
  );
});
