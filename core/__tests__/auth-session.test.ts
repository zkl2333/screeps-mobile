import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createEnterDemoSessionPatch,
  performLogoutTransition,
} from '../auth-session.ts';

interface MockProfile {
  id: string;
  username: string;
}

test('createEnterDemoSessionPatch clears activeProfileId and token in memory', () => {
  const demoPatch = createEnterDemoSessionPatch();
  assert.equal(demoPatch.mode, 'demo');
  assert.equal(demoPatch.activeProfileId, null);
  assert.equal(demoPatch.token, null);
  assert.equal(demoPatch.hydrated, true);
});

test('performLogoutTransition from demo mode preserves Keychain tokens and persisted activeProfileId', async () => {
  const keychainTokens = new Map<string, string>([
    ['prof_live_1', 'tok_secret_123'],
  ]);
  let persistedActiveId: string | null = 'prof_live_1';
  const profiles: MockProfile[] = [{id: 'prof_live_1', username: 'Alice'}];
  let stoppedStreams = 0;
  let savedCalls = 0;

  // 1. Entering demo clears activeProfileId in memory without touching storage
  const demoState = createEnterDemoSessionPatch();
  assert.equal(demoState.activeProfileId, null);

  // 2. Exiting demo calls logout() while mode === 'demo'
  const nextPatch = await performLogoutTransition(
    {
      mode: demoState.mode,
      activeProfileId: demoState.activeProfileId,
      profiles,
    },
    {
      stopStreams: () => {
        stoppedStreams += 1;
      },
      deleteProfileToken: async id => {
        keychainTokens.delete(id);
      },
      saveAccountProfilesStore: async payload => {
        savedCalls += 1;
        persistedActiveId = payload.activeProfileId;
      },
    },
  );

  assert.equal(stoppedStreams, 1);
  assert.equal(savedCalls, 0);
  assert.equal(keychainTokens.get('prof_live_1'), 'tok_secret_123');
  assert.equal(persistedActiveId, 'prof_live_1');
  assert.equal(nextPatch.mode, 'unauthenticated');
  assert.equal(nextPatch.activeProfileId, null);

  // Defensive check: even if activeProfileId was stale while mode === 'demo', token must not be deleted
  const defensivePatch = await performLogoutTransition(
    {
      mode: 'demo',
      activeProfileId: 'prof_live_1',
      profiles,
    },
    {
      stopStreams: () => {
        stoppedStreams += 1;
      },
      deleteProfileToken: async id => {
        keychainTokens.delete(id);
      },
      saveAccountProfilesStore: async payload => {
        savedCalls += 1;
        persistedActiveId = payload.activeProfileId;
      },
    },
  );

  assert.equal(savedCalls, 0);
  assert.equal(keychainTokens.get('prof_live_1'), 'tok_secret_123');
  assert.equal(persistedActiveId, 'prof_live_1');
  assert.equal(defensivePatch.mode, 'unauthenticated');
});

test('performLogoutTransition from live mode deletes active Keychain token and clears persisted activeProfileId', async () => {
  const keychainTokens = new Map<string, string>([
    ['prof_live_1', 'tok_secret_123'],
    ['prof_live_2', 'tok_secret_456'],
  ]);
  let persistedActiveId: string | null = 'prof_live_1';
  const profiles: MockProfile[] = [
    {id: 'prof_live_1', username: 'Alice'},
    {id: 'prof_live_2', username: 'Bob'},
  ];
  let stoppedStreams = 0;

  const nextPatch = await performLogoutTransition(
    {
      mode: 'live',
      activeProfileId: 'prof_live_1',
      profiles,
    },
    {
      stopStreams: () => {
        stoppedStreams += 1;
      },
      deleteProfileToken: async id => {
        keychainTokens.delete(id);
      },
      saveAccountProfilesStore: async payload => {
        persistedActiveId = payload.activeProfileId;
      },
    },
  );

  assert.equal(stoppedStreams, 1);
  assert.equal(keychainTokens.has('prof_live_1'), false);
  assert.equal(keychainTokens.get('prof_live_2'), 'tok_secret_456');
  assert.equal(persistedActiveId, null);
  assert.equal(nextPatch.mode, 'unauthenticated');
  assert.equal(nextPatch.activeProfileId, null);
  assert.equal(nextPatch.token, null);
});
