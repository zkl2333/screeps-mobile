import assert from 'node:assert/strict';
import {test} from 'node:test';
import {getActiveLocale, setActiveLocale} from '../i18n/index.ts';
import {roomSafeMode} from '../room-safe-mode.ts';

const objects = {
  a: {type: 'creep', safeMode: 99999},
  b: {type: 'controller', safeMode: 19200, safeModeAvailable: 2, safeModeCooldown: 24000},
};

test('safe mode follows the displayed tick even when replay seeks backwards', () => {
  assert.equal(roomSafeMode({}, 100), null);
  assert.equal(roomSafeMode(objects, null)?.active, false);
  assert.equal(roomSafeMode(objects, 19201)?.label, '');
  assert.equal(roomSafeMode(objects, 19200)?.active, false);
  assert.deepEqual(roomSafeMode(objects, 1000, 3000), {
    safeMode: 19200, safeModeAvailable: 2, safeModeCooldown: 24000,
    active: true, remainingTicks: 18200, label: '18.2k', duration: '15h 10m',
  });
});

test('short countdowns preserve exact ticks and omit estimates without a usable clock', () => {
  assert.equal(roomSafeMode(objects, 19199, 2500)?.duration, '3s');
  assert.equal(roomSafeMode(objects, 19139, 1000)?.duration, '1m 1s');
  assert.equal(roomSafeMode(objects, 19199)?.label, '1');
  assert.equal(roomSafeMode(objects, 18200, NaN)?.duration, '');
  assert.equal(roomSafeMode(objects, 18200)?.label, '1k');
  assert.equal(roomSafeMode({a: {type: 'controller', safeModeAvailable: 3}}, 0)?.active, false);
});

test('safe mode duration formats zh-Hans when locale is provided and keeps English default when omitted', () => {
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    assert.equal(roomSafeMode(objects, 1000, 3000)?.duration, '15h 10m');
    assert.equal(roomSafeMode(objects, 1000, 3000, 'zh-Hans')?.duration, '15时 10分');
    assert.equal(roomSafeMode(objects, 19139, 1000, 'zh-Hans')?.duration, '1分 1秒');
    assert.equal(roomSafeMode(objects, 19199, 2500, 'zh-Hans')?.duration, '3秒');
    assert.equal(roomSafeMode(objects, 1000, 3000, 'en')?.duration, '15h 10m');
  } finally {
    setActiveLocale(prevLocale);
  }
});
