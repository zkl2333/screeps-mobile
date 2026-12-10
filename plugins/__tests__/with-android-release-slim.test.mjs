import test from 'node:test';
import assert from 'node:assert/strict';

import withAndroidReleaseSlim from '../with-android-release-slim.js';

const {
  DEFAULT_ANDROID_ARCHS,
  ALL_ANDROID_ARCHS,
  normalizeAndroidArchitectures,
  parseBooleanOption,
  resolveAndroidSlimOptions,
  applyAndroidSlimGradleProperties,
} = withAndroidReleaseSlim;

test('resolveAndroidSlimOptions defaults to arm64-v8a + R8 minify/shrink + compressed .so', () => {
  const resolved = resolveAndroidSlimOptions({}, {});
  assert.deepEqual(resolved, {
    architectures: DEFAULT_ANDROID_ARCHS,
    minifyRelease: true,
    shrinkResources: true,
    compressNativeLibs: true,
  });
});

test('resolveAndroidSlimOptions supports app.json plugin options and env overrides', () => {
  const fromPluginOptions = resolveAndroidSlimOptions(
    {
      architectures: ['arm64', 'armeabi-v7a'],
      minifyRelease: true,
      shrinkResources: false,
      compressNativeLibs: false,
    },
    {},
  );
  assert.deepEqual(fromPluginOptions, {
    architectures: 'arm64-v8a,armeabi-v7a',
    minifyRelease: true,
    shrinkResources: false,
    compressNativeLibs: false,
  });

  const fromEnvOverrides = resolveAndroidSlimOptions(
    {
      architectures: 'arm64-v8a',
      minifyRelease: true,
      compressNativeLibs: true,
    },
    {
      ANDROID_ARCHS: 'all',
      ANDROID_MINIFY_RELEASE: 'false',
      ANDROID_COMPRESS_NATIVE_LIBS: 'false',
    },
  );
  assert.deepEqual(fromEnvOverrides, {
    architectures: ALL_ANDROID_ARCHS,
    minifyRelease: false,
    shrinkResources: false,
    compressNativeLibs: false,
  });
});

test('disabling minifyRelease forces shrinkResources to false even if requested true', () => {
  const resolved = resolveAndroidSlimOptions(
    {shrinkResources: true},
    {
      ANDROID_MINIFY_RELEASE: 'false',
      ANDROID_SHRINK_RESOURCES: 'true',
    },
  );
  assert.equal(resolved.minifyRelease, false);
  assert.equal(resolved.shrinkResources, false);
});

test('normalizeAndroidArchitectures handles aliases, deduplication, all, and invalid values', () => {
  assert.equal(normalizeAndroidArchitectures('arm64'), 'arm64-v8a');
  assert.equal(normalizeAndroidArchitectures(' all '), ALL_ANDROID_ARCHS);
  assert.equal(
    normalizeAndroidArchitectures('arm64, arm64-v8a, x86_64'),
    'arm64-v8a,x86_64',
  );
  assert.equal(normalizeAndroidArchitectures(''), 'arm64-v8a');
  assert.throws(
    () => normalizeAndroidArchitectures('arm64-v8a,mips64'),
    /Unsupported Android architecture "mips64"/,
  );
});

test('parseBooleanOption validates truthy/falsy strings and rejects typos', () => {
  assert.equal(parseBooleanOption('true', false), true);
  assert.equal(parseBooleanOption('1', false), true);
  assert.equal(parseBooleanOption('false', true), false);
  assert.equal(parseBooleanOption('0', true), false);
  assert.equal(parseBooleanOption('', true), true);
  assert.throws(
    () => parseBooleanOption('flase', true, 'ANDROID_MINIFY_RELEASE'),
    /Invalid boolean value "flase"/,
  );
});

test('applyAndroidSlimGradleProperties updates existing keys in place, appends missing keys, collapses duplicates, and is strictly idempotent', () => {
  const initial = [
    {type: 'comment', value: '# Project-wide Gradle settings.'},
    {type: 'property', key: 'android.useAndroidX', value: 'true'},
    {type: 'property', key: 'android.enableMinifyInReleaseBuilds', value: 'true'},
    {type: 'property', key: 'reactNativeArchitectures', value: 'armeabi-v7a,arm64-v8a,x86,x86_64'},
    {type: 'property', key: 'expo.useLegacyPackaging', value: 'false'},
    {type: 'property', key: 'expo.useLegacyPackaging', value: 'false'},
  ];
  const snapshot = structuredClone(initial);

  const resolvedDefault = resolveAndroidSlimOptions({}, {});
  const firstPass = applyAndroidSlimGradleProperties(initial, resolvedDefault);

  // Input must not be mutated.
  assert.deepEqual(initial, snapshot);

  assert.deepEqual(firstPass, [
    {type: 'comment', value: '# Project-wide Gradle settings.'},
    {type: 'property', key: 'android.useAndroidX', value: 'true'},
    {type: 'property', key: 'android.enableMinifyInReleaseBuilds', value: 'true'},
    {type: 'property', key: 'reactNativeArchitectures', value: 'arm64-v8a'},
    {type: 'property', key: 'expo.useLegacyPackaging', value: 'true'},
    {type: 'property', key: 'android.enableShrinkResourcesInReleaseBuilds', value: 'true'},
  ]);

  // Applying a second time produces identical output with zero duplicates.
  const secondPass = applyAndroidSlimGradleProperties(firstPass, resolvedDefault);
  assert.deepEqual(secondPass, firstPass);

  // Re-applying with overridden flags updates in place without growing array length.
  const resolvedAllOff = resolveAndroidSlimOptions(
    {},
    {
      ANDROID_ARCHS: 'all',
      ANDROID_MINIFY_RELEASE: 'false',
      ANDROID_COMPRESS_NATIVE_LIBS: 'false',
    },
  );
  const thirdPass = applyAndroidSlimGradleProperties(secondPass, resolvedAllOff);
  assert.equal(thirdPass.length, firstPass.length);
  assert.deepEqual(
    thirdPass.filter(item => item.type === 'property'),
    [
      {type: 'property', key: 'android.useAndroidX', value: 'true'},
      {type: 'property', key: 'android.enableMinifyInReleaseBuilds', value: 'false'},
      {type: 'property', key: 'reactNativeArchitectures', value: ALL_ANDROID_ARCHS},
      {type: 'property', key: 'expo.useLegacyPackaging', value: 'false'},
      {type: 'property', key: 'android.enableShrinkResourcesInReleaseBuilds', value: 'false'},
    ],
  );
});
