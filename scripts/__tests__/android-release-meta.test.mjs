import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  validateVersionName,
  extractMaxVersionCodeFromTags,
  discoverMaxRemoteVersionCode,
  normalizeReleaseNotes,
  buildAndroidLatestManifest,
  parseArgs,
  computeBumpedReleaseMeta,
  bumpAppJsonReleaseMeta,
} from '../android-release-meta.mjs';

const BASE_APP_JSON = {
  expo: {
    name: 'Screeps Mobile',
    slug: 'screeps-mobile',
    version: '0.1.0',
    android: {
      package: 'com.screepsmobile.app',
      versionCode: 1,
    },
  },
};

const SAMPLE_SHA256 = 'a'.repeat(64);

test('validateVersionName accepts valid SemVer and rejects malformed strings', () => {
  assert.equal(validateVersionName('0.2.0'), '0.2.0');
  assert.equal(validateVersionName(' 1.4.2-beta.1 '), '1.4.2-beta.1');
  assert.equal(validateVersionName('2.0.0-rc.1+20261210'), '2.0.0-rc.1+20261210');

  for (const invalid of ['', '   ', 'v0.2.0', '0.2', '01.2.3', '0.2.0.1', 'abc']) {
    assert.throws(() => validateVersionName(invalid), /Invalid version name/);
  }
});

test('extractMaxVersionCodeFromTags extracts highest positive build code and ignores malformed tags', () => {
  assert.equal(extractMaxVersionCodeFromTags([]), 0);
  assert.equal(
    extractMaxVersionCodeFromTags([
      'android-v0.1.0-b2',
      'refs/tags/android-v0.1.0-b12',
      'refs/tags/android-v0.2.0-beta.1-b15^{}',
      'deadbeef\trefs/tags/android-v0.2.0-rc.2+20261210-b19^{}',
      'refs/tags/android-v0.1.0-b7',
    ]),
    19,
  );

  // Malformed or non-android tags must be ignored safely
  assert.equal(
    extractMaxVersionCodeFromTags([
      '',
      'v0.1.0-b99',
      'ios-v0.1.0-b50',
      'android-v0.1-b30',
      'android-v0.1.0-b0',
      'android-v0.1.0-b01',
      'android-v0.1.0-babc',
      'android-v0.1.0',
      'refs/tags/android-v0.1.0-b4',
    ]),
    4,
  );
});

test('parseArgs parses bump and manifest flags and rejects unknown subcommands or arguments', () => {
  assert.deepEqual(
    parseArgs([
      'bump',
      '--version-name',
      '0.2.0',
      '--max-remote-version-code',
      '12',
      '--discover-remote-tags',
      '--strict-remote-tags',
      '--dry-run',
      '--app-json',
      './app.json',
    ]),
    {
      command: 'bump',
      versionName: '0.2.0',
      dryRun: true,
      appJsonPath: path.resolve('./app.json'),
      maxRemoteVersionCode: 12,
      discoverRemoteTags: true,
      strictRemoteTags: true,
      remote: 'origin',
    },
  );

  assert.deepEqual(parseArgs(['bump', '--version-name=0.3.0-beta.2']), {
    command: 'bump',
    versionName: '0.3.0-beta.2',
    dryRun: false,
    appJsonPath: path.resolve('app.json'),
    maxRemoteVersionCode: 0,
    discoverRemoteTags: false,
    strictRemoteTags: false,
    remote: 'origin',
  });

  assert.deepEqual(
    parseArgs([
      'manifest',
      '--repo',
      'zkl2333/screeps-mobile',
      '--version-name',
      '0.1.0',
      '--version-code',
      '2',
      '--tag',
      'android-v0.1.0-b2',
      '--abi',
      'arm64-v8a',
      '--apk-filename',
      'screeps-mobile-android-v0.1.0-b2-arm64-v8a.apk',
      '--size-bytes',
      '28311552',
      '--sha256',
      SAMPLE_SHA256,
      '--notes',
      '- 新增更新检测',
      '--published-at',
      '2026-12-10T18:00:00.000Z',
      '--output',
      './out/android-latest.json',
    ]),
    {
      command: 'manifest',
      repo: 'zkl2333/screeps-mobile',
      versionName: '0.1.0',
      versionCode: 2,
      tagName: 'android-v0.1.0-b2',
      abi: 'arm64-v8a',
      apkFileName: 'screeps-mobile-android-v0.1.0-b2-arm64-v8a.apk',
      sizeBytes: 28311552,
      sha256: SAMPLE_SHA256,
      notes: '- 新增更新检测',
      publishedAt: '2026-12-10T18:00:00.000Z',
      outputPath: path.resolve('./out/android-latest.json'),
    },
  );

  assert.throws(() => parseArgs([]), /Missing subcommand/);
  assert.throws(() => parseArgs(['status']), /Unsupported subcommand/);
  assert.throws(() => parseArgs(['bump', '--unknown']), /Unknown argument/);
  assert.throws(() => parseArgs(['bump', '--version-name', 'v1.0.0']), /Invalid version name/);
  assert.throws(() => parseArgs(['bump', '--max-remote-version-code', '-1']), /Invalid integer/);
  assert.throws(() => parseArgs(['manifest', '--version-code', '0']), /positive integer/);
});

test('computeBumpedReleaseMeta keeps versionName by default and bumps monotonically with maxRemoteVersionCode', () => {
  const snapshot = structuredClone(BASE_APP_JSON);
  const result = computeBumpedReleaseMeta(BASE_APP_JSON);

  assert.deepEqual(BASE_APP_JSON, snapshot);
  assert.equal(result.versionName, '0.1.0');
  assert.equal(result.versionCode, 2);
  assert.equal(result.previousVersionName, '0.1.0');
  assert.equal(result.previousVersionCode, 1);
  assert.equal(result.maxRemoteVersionCode, 0);
  assert.equal(result.nextConfig.expo.version, '0.1.0');
  assert.equal(result.nextConfig.expo.android.versionCode, 2);

  // Remote tags higher than app.json versionCode
  const higherRemote = computeBumpedReleaseMeta(BASE_APP_JSON, {maxRemoteVersionCode: 12});
  assert.equal(higherRemote.versionCode, 13);
  assert.equal(higherRemote.maxRemoteVersionCode, 12);
  assert.equal(higherRemote.nextConfig.expo.android.versionCode, 13);

  // Remote tags lower than app.json versionCode
  const higherLocalAppJson = structuredClone(BASE_APP_JSON);
  higherLocalAppJson.expo.android.versionCode = 20;
  const lowerRemote = computeBumpedReleaseMeta(higherLocalAppJson, {maxRemoteVersionCode: 12});
  assert.equal(lowerRemote.versionCode, 21);
  assert.equal(lowerRemote.maxRemoteVersionCode, 12);
  assert.equal(lowerRemote.nextConfig.expo.android.versionCode, 21);
});

test('computeBumpedReleaseMeta updates versionName when provided and bumps versionCode', () => {
  const result = computeBumpedReleaseMeta(BASE_APP_JSON, {versionName: '0.2.0-beta.1'});

  assert.equal(result.versionName, '0.2.0-beta.1');
  assert.equal(result.versionCode, 2);
  assert.equal(result.previousVersionName, '0.1.0');
  assert.equal(result.previousVersionCode, 1);
  assert.equal(result.nextConfig.expo.version, '0.2.0-beta.1');
  assert.equal(result.nextConfig.expo.android.versionCode, 2);
});

test('computeBumpedReleaseMeta rejects invalid versionCode in app.json', () => {
  assert.throws(
    () =>
      computeBumpedReleaseMeta({
        expo: {
          version: '0.1.0',
          android: {versionCode: 0},
        },
      }),
    /versionCode/,
  );

  assert.throws(
    () =>
      computeBumpedReleaseMeta({
        expo: {
          version: '0.1.0',
          android: {},
        },
      }),
    /versionCode/,
  );
});

test('normalizeReleaseNotes strips bullets/blanks and falls back when empty', () => {
  assert.deepEqual(
    normalizeReleaseNotes('\n - 修复房间渲染卡顿 \r\n* 新增应用内更新\n• 支持 SHA-256 校验\n\n  ', {
      versionName: '0.1.0',
      versionCode: 2,
    }),
    ['修复房间渲染卡顿', '新增应用内更新', '支持 SHA-256 校验'],
  );

  assert.deepEqual(
    normalizeReleaseNotes('   \n\n  ', {versionName: '0.1.0', versionCode: 2}),
    ['Android v0.1.0 (b2) 常规更新与体验优化'],
  );
});

test('buildAndroidLatestManifest constructs validated manifest JSON and rejects invalid inputs', () => {
  const manifest = buildAndroidLatestManifest({
    repo: 'zkl2333/screeps-mobile',
    versionName: '0.1.0',
    versionCode: 2,
    tagName: 'android-v0.1.0-b2',
    abi: 'arm64-v8a',
    apkFileName: 'screeps-mobile-android-v0.1.0-b2-arm64-v8a.apk',
    sizeBytes: 28311552,
    sha256: SAMPLE_SHA256.toUpperCase(),
    notes: '- 首版正式发版\n* 零 GMS 应用内更新',
    publishedAt: '2026-12-10T18:00:00Z',
  });

  assert.deepEqual(manifest, {
    versionName: '0.1.0',
    versionCode: 2,
    tagName: 'android-v0.1.0-b2',
    abi: 'arm64-v8a',
    apkFileName: 'screeps-mobile-android-v0.1.0-b2-arm64-v8a.apk',
    sizeBytes: 28311552,
    sha256: SAMPLE_SHA256,
    downloadUrl:
      'https://github.com/zkl2333/screeps-mobile/releases/download/android-v0.1.0-b2/screeps-mobile-android-v0.1.0-b2-arm64-v8a.apk',
    pageUrl: 'https://github.com/zkl2333/screeps-mobile/releases/tag/android-v0.1.0-b2',
    publishedAt: '2026-12-10T18:00:00.000Z',
    notes: ['首版正式发版', '零 GMS 应用内更新'],
  });

  assert.throws(
    () =>
      buildAndroidLatestManifest({
        repo: 'invalid-repo',
        versionName: '0.1.0',
        versionCode: 2,
        tagName: 'android-v0.1.0-b2',
        abi: 'arm64-v8a',
        apkFileName: 'app.apk',
        sizeBytes: 100,
        sha256: SAMPLE_SHA256,
      }),
    /Invalid GitHub repository/,
  );

  assert.throws(
    () =>
      buildAndroidLatestManifest({
        repo: 'zkl2333/screeps-mobile',
        versionName: '0.1.0',
        versionCode: 2,
        tagName: 'android-v0.1.0-b2',
        abi: 'arm64-v8a',
        apkFileName: 'app.apk',
        sizeBytes: 100,
        sha256: 'deadbeef',
      }),
    /Invalid sha256/,
  );

  assert.throws(
    () =>
      buildAndroidLatestManifest({
        repo: 'zkl2333/screeps-mobile',
        versionName: '0.1.0',
        versionCode: 2,
        tagName: 'android-v0.1.0-b2',
        abi: 'arm64-v8a',
        apkFileName: '../evil.apk',
        sizeBytes: 100,
        sha256: SAMPLE_SHA256,
      }),
    /Invalid apkFileName/,
  );
});

test('bumpAppJsonReleaseMeta respects --dry-run and writes 2-space formatted JSON when persisting', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screeps-mobile-meta-'));
  const appJsonPath = path.join(tempDir, 'app.json');
  const initialContent = `${JSON.stringify(BASE_APP_JSON, null, 2)}\n`;
  fs.writeFileSync(appJsonPath, initialContent, 'utf8');

  try {
    const dryRunResult = bumpAppJsonReleaseMeta({
      appJsonPath,
      versionName: '0.2.0',
      maxRemoteVersionCode: 5,
      dryRun: true,
    });
    assert.deepEqual(dryRunResult, {
      versionName: '0.2.0',
      versionCode: 6,
      previousVersionName: '0.1.0',
      previousVersionCode: 1,
      maxRemoteVersionCode: 5,
      changed: false,
    });
    assert.equal(fs.readFileSync(appJsonPath, 'utf8'), initialContent);

    const writeResult = bumpAppJsonReleaseMeta({
      appJsonPath,
      versionName: '0.2.0',
      maxRemoteVersionCode: 5,
      dryRun: false,
    });
    assert.deepEqual(writeResult, {
      versionName: '0.2.0',
      versionCode: 6,
      previousVersionName: '0.1.0',
      previousVersionCode: 1,
      maxRemoteVersionCode: 5,
      changed: true,
    });

    const writtenRaw = fs.readFileSync(appJsonPath, 'utf8');
    assert.ok(writtenRaw.endsWith('\n'));
    const writtenJson = JSON.parse(writtenRaw);
    assert.equal(writtenJson.expo.version, '0.2.0');
    assert.equal(writtenJson.expo.android.versionCode, 6);
    assert.equal(writtenRaw, `${JSON.stringify(writtenJson, null, 2)}\n`);
  } finally {
    fs.rmSync(tempDir, {recursive: true, force: true});
  }
});

test('discoverMaxRemoteVersionCode merges local/remote tags and throws on remote failure in strict mode', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'screeps-mobile-tags-'));
  const remoteDir = path.join(tempRoot, 'remote.git');
  const localDir = path.join(tempRoot, 'local');

  const runGit = (cwd, args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  try {
    fs.mkdirSync(remoteDir, {recursive: true});
    fs.mkdirSync(localDir, {recursive: true});

    runGit(remoteDir, ['init', '--bare']);
    runGit(localDir, ['init']);
    runGit(localDir, ['config', 'user.email', 'ci@example.com']);
    runGit(localDir, ['config', 'user.name', 'CI']);

    fs.writeFileSync(path.join(localDir, 'README.md'), 'init\n', 'utf8');
    runGit(localDir, ['add', 'README.md']);
    runGit(localDir, ['commit', '-m', 'init']);
    runGit(localDir, ['remote', 'add', 'origin', remoteDir]);
    runGit(localDir, ['tag', 'android-v0.1.0-b5']);
    runGit(localDir, ['push', 'origin', 'android-v0.1.0-b5']);
    runGit(localDir, ['tag', 'android-v0.1.0-b9']);

    // Merges remote (b5) and local-only (b9) tags -> 9
    assert.equal(discoverMaxRemoteVersionCode({cwd: localDir, remote: 'origin', strict: true}), 9);

    // Non-strict mode falls back to local tags when remote lookup fails
    assert.equal(
      discoverMaxRemoteVersionCode({cwd: localDir, remote: 'missing-remote', strict: false}),
      9,
    );

    // Strict mode throws immediately when git ls-remote fails
    assert.throws(
      () => discoverMaxRemoteVersionCode({cwd: localDir, remote: 'missing-remote', strict: true}),
      /Failed to query remote Android release tags/,
    );
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
});
