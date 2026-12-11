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
  resolveAndroidUpdateNotes,
  resolveInstalledAppMeta,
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
  assert.equal(formatAppVersion('0.2.0', 14), '0.2.0 (14)');
  assert.equal(formatAppVersion('0.1.0', 2), '0.1.0 (2)');
  assert.equal(formatAppVersion('v0.2.0-beta.1', 15), '0.2.0-beta.1 (15)');
  assert.equal(formatAppVersion('V1.0.0', 1), '1.0.0 (1)');
  assert.equal(formatAppVersion('0.2.0', 0), '0.2.0');
  assert.equal(formatAppVersion('0.2.0', -1), '0.2.0');
  assert.equal(formatAppVersion('0.2.0', 2.5), '0.2.0');
  assert.equal(formatAppVersion('0.2.0', Number.NaN), '0.2.0');
  assert.equal(formatAppVersion('0.2.0', Number.POSITIVE_INFINITY), '0.2.0');
  assert.equal(formatAppVersion('0.2.0', undefined), '0.2.0');
  assert.equal(formatAppVersion('0.2.0', null), '0.2.0');
  assert.equal(formatAppVersion('   ', 14), '0.0.0 (14)');
  assert.equal(formatAppVersion('', 0), '0.0.0');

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

test('parseAndroidUpdateManifest normalizes localizedNotes and handles legacy or empty notes safely', () => {
  const bilingual = parseAndroidUpdateManifest({
    ...SAMPLE_RAW_MANIFEST,
    notes: ['English default note'],
    localizedNotes: {
      'en-US': ['  English localized note 1  ', '', 'English localized note 2'],
      'zh-CN': ['  中文更新说明 1  ', '中文更新说明 2'],
      ja: ['Unsupported locale ignored'],
    },
  });

  assert.ok(bilingual);
  assert.deepEqual(bilingual.notes, ['English default note']);
  assert.deepEqual(bilingual.localizedNotes, {
    en: ['English localized note 1', 'English localized note 2'],
    'zh-Hans': ['中文更新说明 1', '中文更新说明 2'],
  });

  // Canonical keys take precedence over alias keys
  const canonicalPreferred = parseAndroidUpdateManifest({
    ...SAMPLE_RAW_MANIFEST,
    notes: [],
    localizedNotes: {
      'en-US': ['Alias EN'],
      en: ['Canonical EN'],
      zh: ['Alias ZH'],
      'zh-Hans': ['Canonical ZH'],
    },
  });
  assert.ok(canonicalPreferred);
  assert.deepEqual(canonicalPreferred.localizedNotes, {
    en: ['Canonical EN'],
    'zh-Hans': ['Canonical ZH'],
  });
  // Empty `notes` falls back to localizedNotes.en
  assert.deepEqual(canonicalPreferred.notes, ['Canonical EN']);

  // Empty `notes` with only zh-Hans localizedNotes falls back to zh-Hans
  const zhOnly = parseAndroidUpdateManifest({
    ...SAMPLE_RAW_MANIFEST,
    notes: [],
    localizedNotes: {
      'zh-Hans': ['仅中文更新说明'],
    },
  });
  assert.ok(zhOnly);
  assert.deepEqual(zhOnly.notes, ['仅中文更新说明']);
  assert.deepEqual(zhOnly.localizedNotes, {'zh-Hans': ['仅中文更新说明']});

  // Legacy manifest without localizedNotes omits the optional property
  const legacy = parseAndroidUpdateManifest(SAMPLE_RAW_MANIFEST);
  assert.ok(legacy);
  assert.equal('localizedNotes' in legacy, false);
});

test('resolveAndroidUpdateNotes selects active locale with fallback chain to en, legacy notes, and default note', () => {
  const bilingual = parseAndroidUpdateManifest({
    ...SAMPLE_RAW_MANIFEST,
    notes: ['Fallback legacy note'],
    localizedNotes: {
      en: ['English note A', 'English note B'],
      'zh-Hans': ['中文说明 A', '中文说明 B'],
    },
  }) as AndroidUpdateManifest;

  assert.deepEqual(resolveAndroidUpdateNotes(bilingual, 'zh-Hans'), ['中文说明 A', '中文说明 B']);
  assert.deepEqual(resolveAndroidUpdateNotes(bilingual, 'en'), ['English note A', 'English note B']);

  // Omitted locale follows active i18n locale dynamically
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    assert.deepEqual(resolveAndroidUpdateNotes(bilingual), ['中文说明 A', '中文说明 B']);
    setActiveLocale('en');
    assert.deepEqual(resolveAndroidUpdateNotes(bilingual), ['English note A', 'English note B']);
  } finally {
    setActiveLocale(prevLocale);
  }

  // Missing requested locale falls back to localizedNotes.en
  const enOnlyLocalized: AndroidUpdateManifest = {
    ...bilingual,
    localizedNotes: {en: ['Only English localized']},
  };
  assert.deepEqual(resolveAndroidUpdateNotes(enOnlyLocalized, 'zh-Hans'), [
    'Only English localized',
  ]);

  // Missing localizedNotes falls back to legacy manifest.notes
  const legacy = parseAndroidUpdateManifest(SAMPLE_RAW_MANIFEST) as AndroidUpdateManifest;
  assert.deepEqual(resolveAndroidUpdateNotes(legacy, 'zh-Hans'), [
    '新增零 GMS 应用内更新',
    '优化房间渲染性能',
  ]);
  assert.deepEqual(resolveAndroidUpdateNotes(legacy, 'en'), [
    '新增零 GMS 应用内更新',
    '优化房间渲染性能',
  ]);

  // Completely empty localizedNotes and notes fall back to default note in target locale
  const emptyManifest: AndroidUpdateManifest = {
    ...legacy,
    notes: [],
    localizedNotes: undefined,
  };
  assert.deepEqual(resolveAndroidUpdateNotes(emptyManifest, 'zh-Hans'), [
    'Android v0.1.0 (b2) 常规更新与体验优化',
  ]);
  assert.deepEqual(resolveAndroidUpdateNotes(emptyManifest, 'en'), [
    'Android v0.1.0 (b2) routine update and improvements',
  ]);
});

test('resolveInstalledAppMeta prioritizes native module > expo-application > expo-constants > fallback', () => {
  // iOS: expo-application overrides static app.json buildNumber "1" even when expo-constants nativeBuildVersion is null
  assert.deepEqual(
    resolveInstalledAppMeta({
      platform: 'ios',
      applicationInfo: {
        nativeApplicationVersion: '0.2.0',
        nativeBuildVersion: '14',
      },
      constantsInfo: {
        nativeAppVersion: null,
        nativeBuildVersion: null,
        expoConfig: {
          version: '0.2.0',
          ios: {buildNumber: '1'},
          android: {versionCode: 1},
        },
      },
    }),
    {
      versionName: '0.2.0',
      versionCode: 14,
      supportedAbis: [],
    },
  );

  // Android: custom native module takes precedence over expo-application & expo-constants and preserves supportedAbis
  assert.deepEqual(
    resolveInstalledAppMeta({
      platform: 'android',
      nativeModuleInfo: {
        versionName: '0.2.0',
        versionCode: 18,
        supportedAbis: ['arm64-v8a', '  ', 'armeabi-v7a'],
      },
      applicationInfo: {
        nativeApplicationVersion: '0.1.9',
        nativeBuildVersion: '17',
      },
      constantsInfo: {
        nativeAppVersion: '0.1.8',
        nativeBuildVersion: '16',
        expoConfig: {
          version: '0.1.0',
          android: {versionCode: 1},
        },
      },
    }),
    {
      versionName: '0.2.0',
      versionCode: 18,
      supportedAbis: ['arm64-v8a', 'armeabi-v7a'],
    },
  );

  // Android: falls back to expo-application when native module is unavailable or returns partial data
  assert.deepEqual(
    resolveInstalledAppMeta({
      platform: 'android',
      nativeModuleInfo: null,
      applicationInfo: {
        nativeApplicationVersion: '0.2.0',
        nativeBuildVersion: '15',
      },
      constantsInfo: {
        nativeAppVersion: '0.1.0',
        nativeBuildVersion: '10',
        expoConfig: {
          version: '0.1.0',
          android: {versionCode: 1},
        },
      },
    }),
    {
      versionName: '0.2.0',
      versionCode: 15,
      supportedAbis: [],
    },
  );

  // Fallback chain: expo-constants native fields > expoConfig > defaults
  assert.deepEqual(
    resolveInstalledAppMeta({
      platform: 'ios',
      applicationInfo: {
        nativeApplicationVersion: '   ',
        nativeBuildVersion: '0',
      },
      constantsInfo: {
        nativeAppVersion: '0.2.1',
        nativeBuildVersion: '22',
        expoConfig: {
          version: '0.2.0',
          ios: {buildNumber: '1'},
        },
      },
    }),
    {
      versionName: '0.2.1',
      versionCode: 22,
      supportedAbis: [],
    },
  );

  // Web / test environment: null application & invalid build values degrade cleanly without throwing
  assert.deepEqual(
    resolveInstalledAppMeta({
      platform: 'web',
      nativeModuleInfo: null,
      applicationInfo: {
        nativeApplicationVersion: null,
        nativeBuildVersion: undefined,
      },
      constantsInfo: {
        nativeAppVersion: undefined,
        nativeBuildVersion: 'invalid-build',
        expoConfig: {
          version: '0.2.0',
          ios: {buildNumber: '1.2'},
          android: {versionCode: 7},
        },
      },
    }),
    {
      versionName: '0.2.0',
      versionCode: 7,
      supportedAbis: [],
    },
  );

  assert.deepEqual(
    resolveInstalledAppMeta({
      platform: 'ios',
      nativeModuleInfo: {versionName: '', versionCode: -3, supportedAbis: null},
      applicationInfo: null,
      constantsInfo: null,
    }),
    {
      versionName: '0.1.0',
      versionCode: 1,
      supportedAbis: [],
    },
  );
});
