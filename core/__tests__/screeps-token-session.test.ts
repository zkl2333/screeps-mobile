import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clearActiveTokenSession,
  recoverSessionToken,
  registerActiveTokenSession,
  reportSessionTokenRotation,
  resolveSessionToken,
  subscribeSessionTokenRecovery,
} from '../screeps-token-session.ts';

test('token session rotates tokens, preserves handle matching past 32 rotations, and isolates unregistered probes', () => {
  clearActiveTokenSession();
  const rotated: string[] = [];
  const recovered: string[] = [];

  const unregister = registerActiveTokenSession({
    serverUrl: 'http://192.168.1.20:21025/',
    initialToken: 'tok-init',
    onTokenRotated: next => rotated.push(next),
  });

  try {
    const unsubRecovery = subscribeSessionTokenRecovery(
      'http://192.168.1.20:21025',
      'tok-init',
      next => recovered.push(next),
    );

    // Unregistered token or different server remains completely isolated
    assert.equal(resolveSessionToken('http://192.168.1.20:21025', 'other-tok'), 'other-tok');
    assert.equal(resolveSessionToken('http://other.local:21025', 'tok-init'), 'tok-init');
    assert.equal(resolveSessionToken('http://192.168.1.20:21025', undefined), undefined);

    // Same token with active non-expired session is a no-op
    assert.equal(reportSessionTokenRotation('http://192.168.1.20:21025', 'tok-init', 'tok-init'), false);

    // Rotate 40 times to exceed the 32-token recent ring
    for (let i = 1; i <= 40; i++) {
      assert.equal(
        reportSessionTokenRotation('http://192.168.1.20:21025', 'tok-init', `tok-${i}`),
        true,
      );
    }

    // Stable handle still resolves to latest rotated token
    assert.equal(resolveSessionToken('http://192.168.1.20:21025', 'tok-init'), 'tok-40');
    // Recent rotated tokens still match the session
    assert.equal(resolveSessionToken('http://192.168.1.20:21025', 'tok-39'), 'tok-40');
    // Very old rotated token evicted beyond 32 entries no longer aliases the session
    assert.equal(resolveSessionToken('http://192.168.1.20:21025', 'tok-2'), 'tok-2');
    assert.equal(rotated.length, 40);
    assert.equal(recovered.length, 40);

    unsubRecovery();
    assert.equal(reportSessionTokenRotation('http://192.168.1.20:21025', 'tok-init', 'tok-41'), true);
    assert.equal(recovered.length, 40);
  } finally {
    unregister();
  }

  assert.equal(resolveSessionToken('http://192.168.1.20:21025', 'tok-init'), 'tok-init');
});

test('recoverSessionToken returns rotated token without reauth and deduplicates concurrent failures', async () => {
  clearActiveTokenSession();
  let reauthCalls = 0;
  let resolveReauth!: (token: string | null) => void;

  registerActiveTokenSession({
    serverUrl: 'http://priv.local:21025',
    initialToken: 'tok-0',
    reauthenticate: () => {
      reauthCalls += 1;
      return new Promise<string | null>(resolve => {
        resolveReauth = resolve;
      });
    },
  });

  try {
    // Another request already rotated tok-0 -> tok-1
    reportSessionTokenRotation('http://priv.local:21025', 'tok-0', 'tok-1');
    const immediate = await recoverSessionToken('http://priv.local:21025', 'tok-0', 'tok-0');
    assert.equal(immediate, 'tok-1');
    assert.equal(reauthCalls, 0);

    // Concurrent failures against tok-1 share a single reauth call
    const p1 = recoverSessionToken('http://priv.local:21025', 'tok-0', 'tok-1');
    const p2 = recoverSessionToken('http://priv.local:21025', 'tok-1', 'tok-1');
    assert.equal(reauthCalls, 1);

    resolveReauth('tok-2');
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1, 'tok-2');
    assert.equal(r2, 'tok-2');
    assert.equal(resolveSessionToken('http://priv.local:21025', 'tok-0'), 'tok-2');
  } finally {
    clearActiveTokenSession();
  }
});

test('recoverSessionToken distinguishes transient errors from auth rejections and trips authExpired circuit breaker', async () => {
  clearActiveTokenSession();
  let mode: 'network' | 'timeout' | 'server500' | 'reject401' | 'reject403' | 'null' | 'ok' = 'network';
  let reauthCalls = 0;
  let expiredEvents = 0;

  registerActiveTokenSession({
    serverUrl: 'http://priv.local:21025',
    initialToken: 'tok-a',
    reauthenticate: async () => {
      reauthCalls += 1;
      if (mode === 'network') throw Object.assign(new Error('offline'), {status: 0});
      if (mode === 'timeout') throw Object.assign(new Error('timeout'), {status: 408});
      if (mode === 'server500') throw Object.assign(new Error('boom'), {status: 503});
      if (mode === 'reject401') throw Object.assign(new Error('unauthorized'), {status: 401});
      if (mode === 'reject403') throw Object.assign(new Error('forbidden'), {status: 403});
      if (mode === 'null') return null;
      return 'tok-b';
    },
    onAuthExpired: () => {
      expiredEvents += 1;
    },
  });

  try {
    // Transient errors must NOT lock authExpired
    for (const transient of ['network', 'timeout', 'server500'] as const) {
      mode = transient;
      const res = await recoverSessionToken('http://priv.local:21025', 'tok-a', 'tok-a');
      assert.equal(res, null);
      assert.equal(expiredEvents, 0);
    }
    assert.equal(reauthCalls, 3);

    // Subsequent retry succeeds once network recovers
    mode = 'ok';
    assert.equal(await recoverSessionToken('http://priv.local:21025', 'tok-a', 'tok-a'), 'tok-b');
    assert.equal(expiredEvents, 0);

    // 401 rejection trips circuit breaker so subsequent calls skip reauthenticate
    mode = 'reject401';
    assert.equal(await recoverSessionToken('http://priv.local:21025', 'tok-a', 'tok-b'), null);
    assert.equal(expiredEvents, 1);
    const callsAfterTrip = reauthCalls;
    assert.equal(await recoverSessionToken('http://priv.local:21025', 'tok-a', 'tok-b'), null);
    assert.equal(reauthCalls, callsAfterTrip);

    // External fresh rotation clears authExpired
    const woke: string[] = [];
    const unsub = subscribeSessionTokenRecovery('http://priv.local:21025', 'tok-a', t => woke.push(t));
    assert.equal(reportSessionTokenRotation('http://priv.local:21025', 'tok-a', 'tok-b'), true);
    assert.deepEqual(woke, ['tok-b']);
    unsub();

    // 403 rejection also trips circuit breaker
    mode = 'reject403';
    assert.equal(await recoverSessionToken('http://priv.local:21025', 'tok-a', 'tok-b'), null);
    assert.equal(expiredEvents, 2);

    // Returning null (e.g. missing stored password) also trips circuit breaker
    reportSessionTokenRotation('http://priv.local:21025', 'tok-a', 'tok-c');
    mode = 'null';
    assert.equal(await recoverSessionToken('http://priv.local:21025', 'tok-a', 'tok-c'), null);
    assert.equal(expiredEvents, 3);
  } finally {
    clearActiveTokenSession();
  }

  // Session without reauthenticate callback immediately trips authExpired
  let noCredExpired = 0;
  registerActiveTokenSession({
    serverUrl: 'http://priv.local:21025',
    initialToken: 'tok-token-only',
    onAuthExpired: () => {
      noCredExpired += 1;
    },
  });
  try {
    assert.equal(await recoverSessionToken('http://priv.local:21025', 'tok-token-only', 'tok-token-only'), null);
    assert.equal(noCredExpired, 1);
  } finally {
    clearActiveTokenSession();
  }
});

test('clearActiveTokenSession and account switching prevent stale async reauth from polluting new sessions', async () => {
  clearActiveTokenSession();
  let resolveOld!: (token: string | null) => void;
  let oldRotated = 0;
  let oldExpired = 0;
  let newRotated = 0;

  registerActiveTokenSession({
    serverUrl: 'http://priv.local:21025',
    initialToken: 'tok-account-1',
    onTokenRotated: () => {
      oldRotated += 1;
    },
    onAuthExpired: () => {
      oldExpired += 1;
    },
    reauthenticate: () => new Promise<string | null>(resolve => {
      resolveOld = resolve;
    }),
  });

  const oldPending = recoverSessionToken('http://priv.local:21025', 'tok-account-1', 'tok-account-1');

  // Switch to account 2 while account 1 reauth is in-flight
  registerActiveTokenSession({
    serverUrl: 'http://priv.local:21025',
    initialToken: 'tok-account-2',
    onTokenRotated: () => {
      newRotated += 1;
    },
  });

  resolveOld('tok-account-1-stale');
  assert.equal(await oldPending, null);
  assert.equal(oldRotated, 0);
  assert.equal(oldExpired, 0);
  assert.equal(newRotated, 0);
  assert.equal(resolveSessionToken('http://priv.local:21025', 'tok-account-2'), 'tok-account-2');
  assert.equal(resolveSessionToken('http://priv.local:21025', 'tok-account-1'), 'tok-account-1');

  // Clearing session prevents late rotation callbacks from leaking back
  clearActiveTokenSession();
  assert.equal(reportSessionTokenRotation('http://priv.local:21025', 'tok-account-2', 'tok-late'), false);
  assert.equal(newRotated, 0);
});
