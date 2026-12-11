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
  stripMarkdownNoteLine,
  normalizeReleaseNotes,
  extractChangelogSection,
  formatPlainReleaseNotes,
  resolveReleaseNotes,
  formatAndroidGithubReleaseBody,
  buildAndroidLatestManifest,
  parseArgs,
  computeBumpedReleaseMeta,
  bumpAppJsonReleaseMeta,
} from '../android-release-meta.mjs';

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const SCRIPT_PATH = path.join(REPO_ROOT, 'scripts', 'android-release-meta.mjs');
const REPO_CHANGELOG_PATH = path.join(REPO_ROOT, 'CHANGELOG.md');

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
    ['Android v0.1.0 (b2) routine updates and improvements'],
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

test('stripMarkdownNoteLine and normalizeReleaseNotes clean Markdown blocks without leaking formatting symbols', () => {
  assert.equal(
    stripMarkdownNoteLine(
      '- **修复要塞容器白柱**：补齐 `renderer-metadata-patch`，详见 [Release 说明](https://example.com/r) 与 __细节__。',
    ),
    '修复要塞容器白柱：补齐 renderer-metadata-patch，详见 Release 说明 与 细节。',
  );
  assert.equal(
    stripMarkdownNoteLine('- 保留 snake_case_token 与 2 * 3 计算结果'),
    '保留 snake_case_token 与 2 * 3 计算结果',
  );

  const markdownBlock = [
    '#### 修复要塞容器白柱、移除实时房底部常驻条并收紧安卓底栏',
    '---',
    '- **修复要塞与特殊房间容器白柱渲染异常**：补齐 `renderer-metadata-patch` 与桥接处理。',
    '- **移除实时房间底部常驻状态条**：详情统一由 [检视抽屉](https://example.com/drawer) 呈现。',
    '1. **安卓紧凑五栏底部导航适配**：收紧五栏高度与安全区留白。',
  ].join('\n');

  const cleaned = normalizeReleaseNotes(markdownBlock, {versionName: '0.1.0', versionCode: 3});
  assert.deepEqual(cleaned, [
    '修复要塞与特殊房间容器白柱渲染异常：补齐 renderer-metadata-patch 与桥接处理。',
    '移除实时房间底部常驻状态条：详情统一由 检视抽屉 呈现。',
    '安卓紧凑五栏底部导航适配：收紧五栏高度与安全区留白。',
  ]);
  for (const item of cleaned) {
    assert.equal(item.includes('####'), false);
    assert.equal(item.includes('**'), false);
    assert.equal(item.includes('`'), false);
    assert.equal(item.includes(']('), false);
  }

  // Plain paragraphs without list items preserve non-empty lines and strip leading headings
  assert.deepEqual(
    normalizeReleaseNotes('#### 紧急修复\n---\n修复 **登录状态** 失效问题', {
      versionName: '0.1.0',
      versionCode: 4,
    }),
    ['紧急修复', '修复 登录状态 失效问题'],
  );
});

test('extractChangelogSection matches exact Android builds, iOS latest build, semver, and respects allowSemverOnly', () => {
  const realChangelog = fs.readFileSync(REPO_CHANGELOG_PATH, 'utf8');

  const b3 = extractChangelogSection(realChangelog, {
    platform: 'android',
    versionName: '0.1.0',
    versionCode: 3,
    tagName: 'android-v0.1.0-b3',
  });
  assert.ok(b3);
  assert.equal(b3.matchType, 'exact-build');
  assert.equal(b3.label, '0.1.0-b3');
  assert.match(b3.body, /Fix stronghold container artifacts/);

  const b2 = extractChangelogSection(realChangelog, {
    platform: 'android',
    versionName: '0.1.0',
    versionCode: 2,
    tagName: 'android-v0.1.0-b2',
  });
  assert.ok(b2);
  assert.equal(b2.matchType, 'exact-build');
  assert.equal(b2.label, '0.1.0-b2');
  assert.match(b2.body, /zero-GMS in-app updater/);

  const topBuildMatch = realChangelog.match(/^## \[(0\.1\.0-b\d+)\]/m);
  assert.ok(topBuildMatch);
  const iosLatest = extractChangelogSection(realChangelog, {
    platform: 'ios',
    versionName: '0.1.0',
  });
  assert.ok(iosLatest);
  assert.equal(iosLatest.matchType, 'latest-build');
  assert.equal(iosLatest.label, topBuildMatch[1]);

  const syntheticChangelog = [
    '# Changelog',
    '',
    '## [Unreleased]',
    '',
    '## [0.2.0] - 2026-12-15',
    '',
    '#### 大版本更新',
    '- **重构市场筛选**：支持多条件快速筛选。',
    '',
    '## [0.1.0] - 2026-12-10',
    '',
    '#### 初始版本',
    '- **首发基线**：基础功能可用。',
  ].join('\n');

  const semverAllowed = extractChangelogSection(syntheticChangelog, {
    platform: 'android',
    versionName: '0.2.0',
    versionCode: 4,
    allowSemverOnly: true,
  });
  assert.ok(semverAllowed);
  assert.equal(semverAllowed.matchType, 'semver');
  assert.equal(semverAllowed.label, '0.2.0');

  // Empty Unreleased must be ignored, and allowSemverOnly=false must not reuse old [0.1.0]
  const semverBlocked = extractChangelogSection(syntheticChangelog, {
    platform: 'android',
    versionName: '0.1.0',
    versionCode: 4,
    allowSemverOnly: false,
  });
  assert.equal(semverBlocked, null);
});

test('resolveReleaseNotes falls back to git commits instead of stale semver section when older builds exist', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'screeps-mobile-notes-'));
  const runGit = args =>
    execFileSync('git', args, {
      cwd: tempRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  try {
    runGit(['init']);
    runGit(['config', 'user.email', 'ci@example.com']);
    runGit(['config', 'user.name', 'CI']);

    const changelogPath = path.join(tempRoot, 'CHANGELOG.md');
    fs.writeFileSync(
      changelogPath,
      [
        '# Changelog',
        '',
        '## [0.2.0] - 2026-12-15',
        '',
        '#### 0.2.0 新特性',
        '- **离线缓存升级**：显著缩短首屏加载时间。',
        '',
        '## [0.1.0-b3] - 2026-12-11',
        '',
        '#### b3 更新',
        '- **修复渲染**：修正容器叠加效果。',
        '',
        '## [0.1.0] - 2026-12-10',
        '',
        '#### 旧版 0.1.0 汇总',
        '- **旧日志**：不应被 b4 误复用。',
      ].join('\n'),
      'utf8',
    );
    runGit(['add', 'CHANGELOG.md']);
    runGit(['commit', '-m', 'feat(core): initial release baseline']);
    runGit(['tag', 'android-v0.1.0-b3']);

    fs.writeFileSync(path.join(tempRoot, 'feature.txt'), 'a\n', 'utf8');
    runGit(['add', 'feature.txt']);
    runGit(['commit', '-m', 'feat(room): 优化弱网房间重连提示']);

    fs.writeFileSync(path.join(tempRoot, 'doc.txt'), 'b\n', 'utf8');
    runGit(['add', 'doc.txt']);
    runGit(['commit', '-m', 'docs(readme): 更新文档 [skip ci]']);

    fs.writeFileSync(path.join(tempRoot, 'chore.txt'), 'c\n', 'utf8');
    runGit(['add', 'chore.txt']);
    runGit(['commit', '-m', 'chore(release): bump metadata']);

    // Same 0.1.0 without [0.1.0-b4] entry: must skip stale [0.1.0] and use git log since b3
    const b4Resolved = resolveReleaseNotes({
      platform: 'android',
      versionName: '0.1.0',
      versionCode: 4,
      tagName: 'android-v0.1.0-b4',
      changelogPath,
      cwd: tempRoot,
    });
    assert.equal(b4Resolved.source, 'git-log');
    assert.deepEqual(b4Resolved.notes, ['feat(room): 优化弱网房间重连提示']);
    assert.match(b4Resolved.markdownBlock, /^#### What's Changed\n- feat\(room\): 优化弱网房间重连提示$/);

    // New major/minor version 0.2.0 has no older android-v0.2.0-b* tag: matches ## [0.2.0]
    const v020Resolved = resolveReleaseNotes({
      platform: 'android',
      versionName: '0.2.0',
      versionCode: 4,
      tagName: 'android-v0.2.0-b4',
      changelogPath,
      cwd: tempRoot,
    });
    assert.equal(v020Resolved.source, 'changelog');
    assert.equal(v020Resolved.matchType, 'semver');
    assert.deepEqual(v020Resolved.notes, ['离线缓存升级：显著缩短首屏加载时间。']);

    // Explicit override always takes precedence
    const overrideResolved = resolveReleaseNotes({
      platform: 'android',
      versionName: '0.1.0',
      versionCode: 3,
      changelogPath,
      notesOverride: '- **手工说明**：优先展示自定义条目',
      cwd: tempRoot,
    });
    assert.equal(overrideResolved.source, 'override');
    assert.deepEqual(overrideResolved.notes, ['手工说明：优先展示自定义条目']);
    assert.equal(overrideResolved.markdownBlock, '- **手工说明**：优先展示自定义条目');
  } finally {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
});

test('formatAndroidGithubReleaseBody and formatPlainReleaseNotes format outputs and enforce maxChars', () => {
  const certSha = 'b'.repeat(64);
  const body = formatAndroidGithubReleaseBody({
    versionName: '0.1.0',
    versionCode: 3,
    tagName: 'android-v0.1.0-b3',
    notesMarkdown: '#### 修复要塞容器白柱\n- **修复容器渲染**：补齐 `renderer-metadata-patch`。',
    commitSha: '532ef266d645d3b5ac32c9af14b3a44f1cdc4c40',
    archs: 'arm64-v8a',
    apkFileName: 'screeps-mobile-android-v0.1.0-b3-arm64-v8a.apk',
    sizeBytes: 28_311_552,
    sha256: SAMPLE_SHA256.toUpperCase(),
    certSha256: certSha.toUpperCase(),
  });

  assert.match(body, /^### Terminal for Screeps v0\.1\.0 \(b3\)/);
  assert.match(body, /#### 修复要塞容器白柱/);
  assert.match(body, /#### 📦 Installation & Upgrade/);
  assert.match(body, /`screeps-mobile-android-v0\.1\.0-b3-arm64-v8a\.apk` \(`arm64-v8a`\)/);
  assert.match(body, /#### 🔐 Build & Verification/);
  assert.match(body, /`android-v0\.1\.0-b3` \(`versionName: 0\.1\.0` · `versionCode: 3`\)/);
  assert.match(body, /`27\.00` MB \/ `28311552` B/);
  assert.match(body, new RegExp(`\`${SAMPLE_SHA256}\``));
  assert.match(body, new RegExp(`\`${certSha}\``));

  const plainFull = formatPlainReleaseNotes(['第一条更新', '第二条更新']);
  assert.equal(plainFull, '• 第一条更新\n• 第二条更新');

  const truncated = formatPlainReleaseNotes(
    ['第一条很长很长的说明文本用于测试截断边界情况', '第二条也很长的说明文本'],
    {maxChars: 20},
  );
  assert.ok(truncated.length <= 20);
  assert.ok(truncated.startsWith('• '));
  assert.ok(truncated.endsWith('…'));
});

test('CLI supports manifest --changelog and notes subcommand for android github-release and ios plain-text', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screeps-mobile-cli-'));
  const manifestOut = path.join(tempDir, 'android-latest.json');
  const releaseNotesOut = path.join(tempDir, 'release-notes.md');
  const certSha = 'c'.repeat(64);

  try {
    const manifestStdout = execFileSync(
      'node',
      [
        SCRIPT_PATH,
        'manifest',
        '--repo',
        'zkl2333/screeps-mobile',
        '--version-name',
        '0.1.0',
        '--version-code',
        '3',
        '--tag',
        'android-v0.1.0-b3',
        '--abi',
        'arm64-v8a',
        '--apk-filename',
        'screeps-mobile-android-v0.1.0-b3-arm64-v8a.apk',
        '--size-bytes',
        '28311552',
        '--sha256',
        SAMPLE_SHA256,
        '--changelog',
        REPO_CHANGELOG_PATH,
        '--notes',
        '',
        '--published-at',
        '2026-12-11T08:40:00.000Z',
        '--output',
        manifestOut,
      ],
      {cwd: REPO_ROOT, encoding: 'utf8'},
    );

    const manifest = JSON.parse(manifestStdout);
    assert.equal(manifest.notes.length, 3);
    assert.match(manifest.notes[0], /^Fix stronghold & special-room container white-pillar artifact:/);
    for (const note of manifest.notes) {
      assert.equal(note.includes('####'), false);
      assert.equal(note.includes('**'), false);
      assert.equal(note.includes('`'), false);
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(manifestOut, 'utf8')), manifest);

    execFileSync(
      'node',
      [
        SCRIPT_PATH,
        'notes',
        '--platform',
        'android',
        '--format',
        'github-release',
        '--version-name',
        '0.1.0',
        '--version-code',
        '3',
        '--tag',
        'android-v0.1.0-b3',
        '--changelog',
        REPO_CHANGELOG_PATH,
        '--notes',
        '',
        '--commit',
        '532ef266d645d3b5ac32c9af14b3a44f1cdc4c40',
        '--archs',
        'arm64-v8a',
        '--apk-filename',
        'screeps-mobile-android-v0.1.0-b3-arm64-v8a.apk',
        '--size-bytes',
        '28311552',
        '--sha256',
        SAMPLE_SHA256,
        '--cert-sha256',
        certSha,
        '--output',
        releaseNotesOut,
      ],
      {cwd: REPO_ROOT, encoding: 'utf8'},
    );
    const renderedReleaseBody = fs.readFileSync(releaseNotesOut, 'utf8');
    assert.match(renderedReleaseBody, /### Terminal for Screeps v0\.1\.0 \(b3\)/);
    assert.match(
      renderedReleaseBody,
      /#### Fix stronghold container artifacts, remove persistent live-room footer, and tighten Android tab bar/,
    );
    assert.match(renderedReleaseBody, /#### 📦 Installation & Upgrade/);
    assert.match(renderedReleaseBody, /#### 🔐 Build & Verification/);

    const iosPlain = execFileSync(
      'node',
      [
        SCRIPT_PATH,
        'notes',
        '--platform',
        'ios',
        '--format',
        'plain-text',
        '--version-name',
        '0.1.0',
        '--changelog',
        REPO_CHANGELOG_PATH,
        '--notes',
        '',
        '--max-chars',
        '120',
      ],
      {cwd: REPO_ROOT, encoding: 'utf8'},
    ).trim();
    assert.ok(iosPlain.length > 0 && iosPlain.length <= 120);
    assert.ok(iosPlain.startsWith('• '));
    assert.equal(iosPlain.includes('####'), false);
    assert.equal(iosPlain.includes('**'), false);
    assert.equal(iosPlain.includes('`'), false);
  } finally {
    fs.rmSync(tempDir, {recursive: true, force: true});
  }
});
