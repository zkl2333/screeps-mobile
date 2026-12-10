import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_ARCHS,
  DEFAULT_ARCH,
  DEFAULT_MIN_FREE_GB,
  buildChildEnv,
  buildExecutionPlan,
  buildOutputApkFilename,
  checkDiskSpace,
  detectAndroidHome,
  detectJavaHome,
  formatFileSize,
  normalizeArchArg,
  parseCliArgs,
  resolveArchTag,
  resolveEffectiveHome,
} from '../build-android-apk.mjs';

test('parseCliArgs returns expected defaults', () => {
  assert.deepEqual(parseCliArgs([]), {
    archs: DEFAULT_ARCH,
    compressNativeLibs: true,
    minifyRelease: true,
    keepAndroid: false,
    minFreeGb: DEFAULT_MIN_FREE_GB,
    dryRun: false,
    help: false,
  });
});

test('parseCliArgs parses all supported flags and aliases', () => {
  assert.deepEqual(
    parseCliArgs([
      '--arch',
      'arm64',
      '--no-compress',
      '--no-minify',
      '--keep-android',
      '--min-free-gb',
      '6.5',
      '--dry-run',
    ]),
    {
      archs: 'arm64-v8a',
      compressNativeLibs: false,
      minifyRelease: false,
      keepAndroid: true,
      minFreeGb: 6.5,
      dryRun: true,
      help: false,
    },
  );

  assert.deepEqual(
    parseCliArgs(['--arch=all', '--min-free-gb=2', '-h']),
    {
      archs: ALL_ARCHS,
      compressNativeLibs: true,
      minifyRelease: true,
      keepAndroid: false,
      minFreeGb: 2,
      dryRun: false,
      help: true,
    },
  );
});

test('parseCliArgs rejects unknown flags and invalid values', () => {
  assert.throws(() => parseCliArgs(['--bogus']), /Unknown argument/);
  assert.throws(() => parseCliArgs(['--arch']), /Missing value for --arch/);
  assert.throws(() => parseCliArgs(['--arch', 'riscv64']), /Unsupported --arch value/);
  assert.throws(() => parseCliArgs(['--min-free-gb', '-1']), /Invalid --min-free-gb/);
  assert.throws(() => parseCliArgs(['--min-free-gb', 'abc']), /Invalid --min-free-gb/);
});

test('normalizeArchArg and resolveArchTag handle single, all, and custom multi-arch lists', () => {
  assert.equal(normalizeArchArg('arm64'), 'arm64-v8a');
  assert.equal(normalizeArchArg('all'), ALL_ARCHS);
  assert.equal(normalizeArchArg('arm64, armeabi-v7a, arm64-v8a'), 'arm64-v8a,armeabi-v7a');

  assert.equal(resolveArchTag('arm64-v8a'), 'arm64-v8a');
  assert.equal(resolveArchTag(ALL_ARCHS), 'all');
  assert.equal(resolveArchTag('arm64-v8a,armeabi-v7a'), 'arm64-v8a-armeabi-v7a');
});

test('buildOutputApkFilename formats dist artifact name cleanly', () => {
  assert.equal(
    buildOutputApkFilename({
      version: '0.1.0',
      gitSha: 'a1b2c3d',
      archs: 'arm64-v8a',
    }),
    'screeps-mobile-0.1.0-a1b2c3d-arm64-v8a-release.apk',
  );
  assert.equal(
    buildOutputApkFilename({
      version: '0.2.0',
      gitSha: 'deadbee',
      archs: ALL_ARCHS,
    }),
    'screeps-mobile-0.2.0-deadbee-all-release.apk',
  );
});

test('formatFileSize uses integer bytes under 1 KB and two decimals at or above 1 KB', () => {
  assert.equal(formatFileSize(0), '0 B');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(1023), '1023 B');
  assert.equal(formatFileSize(1024), '1.00 KB');
  assert.equal(formatFileSize(22 * 1024 * 1024), '22.00 MB');
});

test('checkDiskSpace evaluates available GiB against minFreeGb threshold', () => {
  const GiB = 1024 ** 3;
  const okResult = checkDiskSpace('/repo', 4, () => ({
    bavail: 6 * 262144,
    bsize: 4096,
  }));
  assert.equal(okResult.ok, true);
  assert.equal(okResult.availableBytes, 6 * GiB);
  assert.equal(okResult.availableGb, 6);

  const lowResult = checkDiskSpace('/repo', 4, () => ({
    bavail: 3 * 262144,
    bsize: 4096,
  }));
  assert.equal(lowResult.ok, false);
  assert.equal(lowResult.availableGb, 3);
  assert.equal(lowResult.requiredGb, 4);
});

test('detectJavaHome, detectAndroidHome, and resolveEffectiveHome follow expected precedence', () => {
  const existing = new Set([
    '/custom/jdk',
    '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home',
    '/Users/tester/Library/Android/sdk',
  ]);
  const exists = p => existing.has(p);

  assert.equal(detectJavaHome({JAVA_HOME: '/custom/jdk'}, exists), '/custom/jdk');
  assert.equal(
    detectJavaHome({}, exists),
    '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home',
  );
  assert.equal(detectJavaHome({}, () => false), null);

  assert.equal(
    detectAndroidHome({ANDROID_HOME: '/Users/tester/Library/Android/sdk'}, exists),
    '/Users/tester/Library/Android/sdk',
  );
  assert.equal(
    detectAndroidHome({HOME: '/Users/tester/.canvas-dev/isolated/home'}, exists, [
      '/Users/tester/.canvas-dev/isolated/home',
      '/Users/tester',
    ]),
    '/Users/tester/Library/Android/sdk',
  );

  assert.equal(
    resolveEffectiveHome(
      {HOME: '/Users/tester/.canvas-dev/isolated/home'},
      '/Users/tester',
      exists,
    ),
    '/Users/tester',
  );
  assert.equal(
    resolveEffectiveHome({HOME: '/Users/tester'}, '/Users/tester', exists),
    '/Users/tester',
  );
});

test('buildChildEnv and buildExecutionPlan reflect slimming flags and renderer availability', () => {
  const options = parseCliArgs(['--arch', 'all', '--no-compress', '--no-minify', '--keep-android']);
  const env = buildChildEnv({
    baseEnv: {PATH: '/usr/bin'},
    effectiveHome: '/Users/tester',
    javaHome: '/jdk17',
    androidHome: '/android-sdk',
    options,
  });

  assert.equal(env.HOME, '/Users/tester');
  assert.equal(env.JAVA_HOME, '/jdk17');
  assert.equal(env.ANDROID_HOME, '/android-sdk');
  assert.equal(env.ANDROID_SDK_ROOT, '/android-sdk');
  assert.equal(env.ANDROID_ARCHS, ALL_ARCHS);
  assert.equal(env.ANDROID_COMPRESS_NATIVE_LIBS, 'false');
  assert.equal(env.ANDROID_MINIFY_RELEASE, 'false');
  assert.ok(env.PATH.startsWith('/jdk17/bin:/android-sdk/platform-tools:'));

  const planMissingRenderer = buildExecutionPlan({
    rootDir: '/repo',
    options,
    version: '0.1.0',
    gitSha: 'abc1234',
    hasRendererHtml: false,
  });
  assert.equal(
    planMissingRenderer.outputRelPath,
    'dist/screeps-mobile-0.1.0-abc1234-all-release.apk',
  );
  assert.match(planMissingRenderer.steps[0], /npm run build:renderer/);
  assert.match(planMissingRenderer.steps[planMissingRenderer.steps.length - 1], /保留临时 android/);
});
