import assert from 'node:assert/strict';
import test from 'node:test';
import {
  initialLoginForm, loginNavigation, privateEndpoint, probeResult, selectPreset, submitKey,
} from '../login-form.ts';

const live = {serverPreset: 'season', serverUrl: 'https://screeps.com/season'} as const;
const custom = {serverPreset: 'custom', serverUrl: 'http://localhost:21025'} as const;

test('official presets never seed a private address', () => {
  const form = initialLoginForm(live, false);
  assert.equal(form.preset, 'season');
  assert.equal(selectPreset(form, 'custom').customUrl, '');
});

test('resume private server but isolate a newly added account', () => {
  assert.equal(initialLoginForm(custom, false).customUrl, custom.serverUrl);
  assert.deepEqual(initialLoginForm(custom, true), {
    preset: 'official', authMode: 'token', email: '', customUrl: '',
  });
});

test('reauth restores the target server and explicit method over current defaults', () => {
  const profile = {...custom, username: 'Ada', authMode: 'token'} as const;
  assert.deepEqual(initialLoginForm(live, true, profile), {
    preset: 'custom', customUrl: custom.serverUrl, email: 'Ada', authMode: 'token',
  });
});

test('switching presets resets auth and preserves the entered private address', () => {
  const form = initialLoginForm(custom, false);
  for (const preset of ['official', 'season', 'ptr'] as const) {
    const next = selectPreset(form, preset);
    assert.equal(next.authMode, 'token');
    assert.deepEqual(selectPreset(next, 'custom'), form);
  }
});

test('reselecting an active preset keeps manual password choice', () => {
  const form = initialLoginForm(custom, true, {...live, username: 'A', authMode: 'password'});
  assert.equal(selectPreset(form, 'season').authMode, 'password');
  assert.equal(selectPreset(form, 'ptr').authMode, 'token');
});

test('probe rejects empty and unsupported URLs before networking', () => {
  assert.equal(privateEndpoint('  '), null);
  assert.equal(privateEndpoint('file:///example'), null);
});

test('probe normalizes LAN addresses and avoids duplicate API paths', () => {
  assert.equal(privateEndpoint(' 192.168.0.5:21025/ ')?.apiRoot, 'http://192.168.0.5:21025/api');
  assert.equal(privateEndpoint('example.org/game/api/')?.apiRoot, 'https://example.org/game/api');
});

test('native auth recommends password while retaining zero player counts', () => {
  const version = {users: 0, protocol: 14, packageVersion: '1.2'};
  assert.deepEqual(probeResult('root', {...version, useNativeAuth: true}), {
    ...version, apiRoot: 'root', recommended: 'password',
  });
});

test('missing or negative native auth leaves the manual selection alone', () => {
  assert.equal(probeResult('root', {}).recommended, null);
  assert.equal(probeResult('root', {useNativeAuth: false}).recommended, null);
});

test('unauthenticated entry exposes cancel only for pending profile work', () => {
  assert.equal(loginNavigation('unauthenticated', false, null).back, null);
  assert.equal(loginNavigation('unauthenticated', true, null).back, 'cancel');
  assert.deepEqual(loginNavigation('unauthenticated', false, 'id'), {focused: false, back: 'cancel'});
});

test('live and demo account entry use focused navigation until login completes', () => {
  for (const mode of ['live', 'demo'] as const) {
    assert.deepEqual(loginNavigation(mode, true, 'id'), {focused: true, back: 'account'});
    assert.deepEqual(loginNavigation(mode, false, null), {focused: false, back: null});
  }
});

test('reauth takes precedence over adding and server-specific actions', () => {
  assert.equal(submitKey('custom', true, true), 'screens.login.connectReauth');
  assert.equal(submitKey('season', true, false), 'screens.login.connectAndSave');
  assert.equal(submitKey('season', false, false), 'screens.login.connectSeason');
  assert.equal(submitKey('ptr', false, false), 'screens.login.connectPtr');
  assert.equal(submitKey('custom', false, false), 'screens.login.connectPrivate');
  assert.equal(submitKey('official', false, false), 'screens.login.connectOfficial');
});
