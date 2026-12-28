import assert from 'node:assert/strict';
import test from 'node:test';

import {
  resolveAndroidNavigationBarStyle,
  syncSystemBarsWithModules,
  type AndroidNavigationBarButtonStyle,
} from '../android-system-bars.ts';

test('resolveAndroidNavigationBarStyle maps dark app theme to light icons and light app theme to dark icons', () => {
  assert.equal(resolveAndroidNavigationBarStyle(true), 'light');
  assert.equal(resolveAndroidNavigationBarStyle(false), 'dark');
});

test('syncSystemBarsWithModules silently skips navigation bar when native module is missing (0.3.0-b14 OTA fallback)', async () => {
  const bgCalls: string[] = [];

  const result = await syncSystemBarsWithModules({
    platformOS: 'android',
    isDark: true,
    backgroundColor: '#000000',
    getNavigationBarModule: () => null,
    systemUI: {
      setBackgroundColorAsync: async color => {
        bgCalls.push(color);
      },
    },
  });

  assert.deepEqual(result, {
    navigationBarApplied: false,
    navigationBarStyle: null,
    backgroundColorApplied: true,
  });
  assert.deepEqual(bgCalls, ['#000000']);
});

test('syncSystemBarsWithModules invokes setStyle with verified light/dark polarity on Android', async () => {
  const styleCalls: AndroidNavigationBarButtonStyle[] = [];
  const bgCalls: string[] = [];

  const navModule = {
    setStyle: async (style: AndroidNavigationBarButtonStyle) => {
      styleCalls.push(style);
    },
  };
  const systemUI = {
    setBackgroundColorAsync: async (color: string) => {
      bgCalls.push(color);
    },
  };

  const darkResult = await syncSystemBarsWithModules({
    platformOS: 'android',
    isDark: true,
    backgroundColor: '#000000',
    getNavigationBarModule: () => navModule,
    systemUI,
  });
  const lightResult = await syncSystemBarsWithModules({
    platformOS: 'android',
    isDark: false,
    backgroundColor: '#F2F2F7',
    getNavigationBarModule: () => navModule,
    systemUI,
  });

  assert.deepEqual(darkResult, {
    navigationBarApplied: true,
    navigationBarStyle: 'light',
    backgroundColorApplied: true,
  });
  assert.deepEqual(lightResult, {
    navigationBarApplied: true,
    navigationBarStyle: 'dark',
    backgroundColorApplied: true,
  });
  assert.deepEqual(styleCalls, ['light', 'dark']);
  assert.deepEqual(bgCalls, ['#000000', '#F2F2F7']);
});

test('syncSystemBarsWithModules swallows synchronous and asynchronous native failures without bubbling', async () => {
  const bgCalls: string[] = [];

  const syncThrowResult = await syncSystemBarsWithModules({
    platformOS: 'android',
    isDark: true,
    backgroundColor: '#000000',
    getNavigationBarModule: () => {
      throw new Error('native lookup failed');
    },
    systemUI: {
      setBackgroundColorAsync: async color => {
        bgCalls.push(color);
      },
    },
  });

  assert.deepEqual(syncThrowResult, {
    navigationBarApplied: false,
    navigationBarStyle: null,
    backgroundColorApplied: true,
  });

  const asyncRejectResult = await syncSystemBarsWithModules({
    platformOS: 'android',
    isDark: false,
    backgroundColor: '#F2F2F7',
    getNavigationBarModule: () => ({
      setStyle: () => Promise.reject(new Error('window detached')),
    }),
    systemUI: {
      setBackgroundColorAsync: async color => {
        bgCalls.push(color);
      },
    },
  });

  assert.deepEqual(asyncRejectResult, {
    navigationBarApplied: false,
    navigationBarStyle: 'dark',
    backgroundColorApplied: true,
  });

  const systemUiRejectResult = await syncSystemBarsWithModules({
    platformOS: 'android',
    isDark: true,
    backgroundColor: '#000000',
    getNavigationBarModule: () => ({
      setStyle: () => Promise.resolve(),
    }),
    systemUI: {
      setBackgroundColorAsync: () => Promise.reject(new Error('system ui unavailable')),
    },
  });

  assert.deepEqual(systemUiRejectResult, {
    navigationBarApplied: true,
    navigationBarStyle: 'light',
    backgroundColorApplied: false,
  });
  assert.deepEqual(bgCalls, ['#000000', '#F2F2F7']);
});

test('syncSystemBarsWithModules skips navigation bar on iOS and skips both on web', async () => {
  let navLookupCount = 0;
  const bgCalls: string[] = [];

  const iosResult = await syncSystemBarsWithModules({
    platformOS: 'ios',
    isDark: true,
    backgroundColor: '#000000',
    getNavigationBarModule: () => {
      navLookupCount += 1;
      return {setStyle: () => Promise.resolve()};
    },
    systemUI: {
      setBackgroundColorAsync: async color => {
        bgCalls.push(color);
      },
    },
  });

  const webResult = await syncSystemBarsWithModules({
    platformOS: 'web',
    isDark: true,
    backgroundColor: '#000000',
    getNavigationBarModule: () => {
      navLookupCount += 1;
      return {setStyle: () => Promise.resolve()};
    },
    systemUI: {
      setBackgroundColorAsync: async color => {
        bgCalls.push(color);
      },
    },
  });

  assert.equal(navLookupCount, 0);
  assert.deepEqual(iosResult, {
    navigationBarApplied: false,
    navigationBarStyle: null,
    backgroundColorApplied: true,
  });
  assert.deepEqual(webResult, {
    navigationBarApplied: false,
    navigationBarStyle: null,
    backgroundColorApplied: false,
  });
  assert.deepEqual(bgCalls, ['#000000']);
});
