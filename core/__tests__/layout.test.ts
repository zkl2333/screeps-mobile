import assert from 'node:assert/strict';
import test from 'node:test';

import {computeFloatingBottomOffset} from '../layout.ts';

test('computeFloatingBottomOffset avoids double-adding iOS NativeTabs inset height', () => {
  // iOS 26/27 Liquid Glass NativeTabs: insets.bottom already contains tab bar (~83pt)
  assert.equal(
    computeFloatingBottomOffset({platform: 'ios', bottomInset: 83, hasTabBar: true}),
    91,
  );
  assert.equal(
    computeFloatingBottomOffset({platform: 'ios', bottomInset: 60, hasTabBar: true}),
    68,
  );

  // Older iOS / fallback when insets.bottom does not include tab bar height
  assert.equal(
    computeFloatingBottomOffset({platform: 'ios', bottomInset: 34, hasTabBar: true}),
    90,
  );
  assert.equal(
    computeFloatingBottomOffset({platform: 'ios', bottomInset: 0, hasTabBar: true}),
    90,
  );

  // Android tab page
  assert.equal(
    computeFloatingBottomOffset({platform: 'android', bottomInset: 16, hasTabBar: true}),
    76,
  );
  assert.equal(
    computeFloatingBottomOffset({platform: 'android', bottomInset: 0, hasTabBar: true}),
    68,
  );
});

test('computeFloatingBottomOffset handles standalone full-screen pages without tab bar', () => {
  assert.equal(
    computeFloatingBottomOffset({platform: 'ios', bottomInset: 34, hasTabBar: false}),
    40,
  );
  assert.equal(
    computeFloatingBottomOffset({platform: 'ios', bottomInset: 0, hasTabBar: false}),
    18,
  );
  assert.equal(
    computeFloatingBottomOffset({
      platform: 'ios',
      bottomInset: 34,
      hasTabBar: false,
      extraGap: 58,
    }),
    98,
  );
});
