import assert from 'node:assert/strict';
import test from 'node:test';

import {
  GITHUB_RELEASE_MANIFEST_URL,
  GITHUB_RELEASES_LATEST_PAGE_URL,
  evaluateAndroidUpdate,
  formatAppVersion,
  formatDownloadProgress,
  isAbiCompatible,
  parseAndroidUpdateManifest,
  type AndroidUpdateManifest,
} from '../app-update.ts';
import {getActiveLocale, setActiveLocale} from '../i18n/index.ts';

const VALID_SHA256 = '0123456789abcdef'.repeat(4);

const SAMPLE_RAW_MANIFEST = {
  versionName: '0.1.0',
  versionCode: 2,
  tagName: 'android-v0.1.0-b2',
  abi: 'arm64-v8a',
  apkFileName: 'screeps-mobile-android-v0.1.0-b2-arm64-v8a.apk',
  sizeBytes: 28311552,
  sha256: VALID_SHA256.toUpperCase(),
  downloadUrl:
    'https://github.com/zkl2333/screeps-mobile/releases/download/android-v0.1.0-b2/screeps-mobile-android-v0.1.0-b2-arm64-v8a.apk',
  pageUrl: 'https://github.com/zkl2333/screeps-mobile/releases/tag/android-v0.1.0-b2',
  publishedAt: '2026-12-10T18:00:00.000Z',
  notes: ['  新增零 GMS 应用内更新  ', '', '优化房间渲染性能'],
};

test('constants point to zkl2333/screeps-mobile latest GitHub Release endpoints', () => {
  assert.equal(
    GITHUB_RELEASE_MANIFEST_URL,
    'https://github.com/zkl2333/screeps-mobile/releases/latest/download/android-latest.json',
  );
  assert.equal(
    GITHUB_RELEASES_LATEST_PAGE_URL,
    'https://github.com/zkl2333/screeps-mobile/releases/latest',
  );
});

test('parseAndroidUpdateManifest validates required fields and normalizes optional fields', () => {
  const parsed = parseAndroidUpdateManifest(SAMPLE_RAW_MANIFEST);
  assert.ok(parsed);
  assert.deepEqual(parsed, {
    versionName: '0.1.0',
    versionCode: 2,
    tagName: 'android-v0.1.0-b2',
    abi: 'arm64-v8a',
    apkFileName: 'screeps-mobile-android-v0.1.0-b2-arm64-v8a.apk',
    sizeBytes: 28311552,
    sha256: VALID_SHA256,
    downloadUrl:
      'https://github.com/zkl2333/screeps-mobile/releases/download/android-v0.1.0-b2/screeps-mobile-android-v0.1.0-b2-arm64-v8a.apk',
    pageUrl: 'https://github.com/zkl2333/screeps-mobile/releases/tag/android-v0.1.0-b2',
    publishedAt: '2026-12-10T18:00:00.000Z',
    notes: ['新增零 GMS 应用内更新', '优化房间渲染性能'],
  });

  // Minimal valid manifest gets clean defaults in active locale
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    const minimalZh = parseAndroidUpdateManifest({
      versionName: '0.2.0',
      versionCode: 3,
      sizeBytes: 0,
      sha256: VALID_SHA256,
      downloadUrl: 'https://github.com/zkl2333/screeps-mobile/releases/download/t/app.apk',
    });
    assert.ok(minimalZh);
    assert.equal(minimalZh.abi, 'universal');
    assert.equal(minimalZh.apkFileName, 'app.apk');
    assert.equal(minimalZh.pageUrl, GITHUB_RELEASES_LATEST_PAGE_URL);
    assert.deepEqual(minimalZh.notes, ['Android v0.2.0 (b3) 常规更新与体验优化']);

    setActiveLocale('en');
    const minimalEn = parseAndroidUpdateManifest({
      versionName: '0.2.0',
      versionCode: 3,
      sizeBytes: 0,
      sha256: VALID_SHA256,
      downloadUrl: 'https://github.com/zkl2333/screeps-mobile/releases/download/t/app.apk',
    });
    assert.ok(minimalEn);
    assert.deepEqual(minimalEn.notes, ['Android v0.2.0 (b3) routine update and improvements']);
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('parseAndroidUpdateManifest rejects insecure URLs, bad digests, and invalid numeric fields', () => {
  assert.equal(parseAndroidUpdateManifest(null), null);
  assert.equal(parseAndroidUpdateManifest([]), null);
  assert.equal(
    parseAndroidUpdateManifest({...SAMPLE_RAW_MANIFEST, versionName: '   '}),
    null,
  );
  assert.equal(
    parseAndroidUpdateManifest({...SAMPLE_RAW_MANIFEST, versionCode: 0}),
    null,
  );
  assert.equal(
    parseAndroidUpdateManifest({...SAMPLE_RAW_MANIFEST, versionCode: 2.5}),
    null,
  );
  assert.equal(
    parseAndroidUpdateManifest({
      ...SAMPLE_RAW_MANIFEST,
      downloadUrl: 'http://github.com/zkl2333/screeps-mobile/releases/download/a/b.apk',
    }),
    null,
  );
  assert.equal(
    parseAndroidUpdateManifest({...SAMPLE_RAW_MANIFEST, sha256: 'not-a-sha256'}),
    null,
  );
  assert.equal(
    parseAndroidUpdateManifest({...SAMPLE_RAW_MANIFEST, sizeBytes: -1}),
    null,
  );
});

test('isAbiCompatible handles universal/all, exact ABI, multi-ABI, and mismatch cases', () => {
  assert.equal(isAbiCompatible('universal', ['x86_64']), true);
  assert.equal(isAbiCompatible('all', ['x86_64']), true);
  assert.equal(isAbiCompatible('arm64-v8a', ['arm64-v8a', 'armeabi-v7a']), true);
  assert.equal(isAbiCompatible('ARM64-V8A', ['arm64-v8a']), true);
  assert.equal(isAbiCompatible('arm64-v8a', ['x86_64', 'x86']), false);
  assert.equal(isAbiCompatible('arm64-v8a,x86_64', ['x86_64']), true);
  assert.equal(isAbiCompatible('arm64-v8a', []), true);
});

test('evaluateAndroidUpdate respects versionCode comparison, ignore suppression, manual override, and ABI', () => {
  const manifest = parseAndroidUpdateManifest(SAMPLE_RAW_MANIFEST) as AndroidUpdateManifest;

  // Newer version available, not ignored
  assert.deepEqual(
    evaluateAndroidUpdate({
      manifest,
      installedVersionCode: 1,
      supportedAbis: ['arm64-v8a'],
    }),
    {
      hasUpdate: true,
      shouldPrompt: true,
      suppressedByIgnore: false,
      abiCompatible: true,
    },
  );

  // Same or older version
  assert.deepEqual(
    evaluateAndroidUpdate({
      manifest,
      installedVersionCode: 2,
      supportedAbis: ['arm64-v8a'],
    }),
    {
      hasUpdate: false,
      shouldPrompt: false,
      suppressedByIgnore: false,
      abiCompatible: true,
    },
  );

  // Ignored during silent check -> suppressed
  assert.deepEqual(
    evaluateAndroidUpdate({
      manifest,
      installedVersionCode: 1,
      ignoredVersionCode: 2,
      manual: false,
      supportedAbis: ['arm64-v8a'],
    }),
    {
      hasUpdate: true,
      shouldPrompt: false,
      suppressedByIgnore: true,
      abiCompatible: true,
    },
  );

  // Ignored earlier version -> newer manifest prompts again
  assert.deepEqual(
    evaluateAndroidUpdate({
      manifest: {...manifest, versionCode: 3},
      installedVersionCode: 1,
      ignoredVersionCode: 2,
      manual: false,
      supportedAbis: ['arm64-v8a'],
    }),
    {
      hasUpdate: true,
      shouldPrompt: true,
      suppressedByIgnore: false,
      abiCompatible: true,
    },
  );

  // Manual check overrides ignore suppression and reports ABI mismatch accurately
  assert.deepEqual(
    evaluateAndroidUpdate({
      manifest,
      installedVersionCode: 1,
      ignoredVersionCode: 2,
      manual: true,
      supportedAbis: ['x86_64'],
    }),
    {
      hasUpdate: true,
      shouldPrompt: true,
      suppressedByIgnore: false,
      abiCompatible: false,
    },
  );
});

test('formatAppVersion and formatDownloadProgress produce clean labels without decimals under 1 KB', () => {
  assert.equal(formatAppVersion('0.1.0', 2), 'v0.1.0 (b2)');
  assert.equal(formatAppVersion('v0.2.0-beta.1', 15), 'v0.2.0-beta.1 (b15)');

  assert.equal(formatDownloadProgress(512, 1024), '512 B / 1 KB');
  assert.equal(
    formatDownloadProgress(10 * 1024 * 1024, 27 * 1024 * 1024),
    '10.0 MB / 27.0 MB',
  );
  assert.equal(formatDownloadProgress(30 * 1024 * 1024, 27 * 1024 * 1024), '27.0 MB / 27.0 MB');
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    assert.equal(formatDownloadProgress(512, 0), '已下载 512 B');
    setActiveLocale('en');
    assert.equal(formatDownloadProgress(512, 0), 'Downloaded 512 B');
  } finally {
    setActiveLocale(prevLocale);
  }
});
