import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  validateVersionName,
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

test('validateVersionName accepts valid SemVer and rejects malformed strings', () => {
  assert.equal(validateVersionName('0.2.0'), '0.2.0');
  assert.equal(validateVersionName(' 1.4.2-beta.1 '), '1.4.2-beta.1');
  assert.equal(validateVersionName('2.0.0-rc.1+20261210'), '2.0.0-rc.1+20261210');

  for (const invalid of ['', '   ', 'v0.2.0', '0.2', '01.2.3', '0.2.0.1', 'abc']) {
    assert.throws(() => validateVersionName(invalid), /Invalid version name/);
  }
});

test('parseArgs parses bump flags and rejects unknown subcommands or arguments', () => {
  assert.deepEqual(
    parseArgs(['bump', '--version-name', '0.2.0', '--dry-run', '--app-json', './app.json']),
    {
      command: 'bump',
      versionName: '0.2.0',
      dryRun: true,
      appJsonPath: path.resolve('./app.json'),
    },
  );

  assert.deepEqual(parseArgs(['bump', '--version-name=0.3.0-beta.2']), {
    command: 'bump',
    versionName: '0.3.0-beta.2',
    dryRun: false,
    appJsonPath: path.resolve('app.json'),
  });

  assert.throws(() => parseArgs([]), /Missing subcommand/);
  assert.throws(() => parseArgs(['status']), /Unsupported subcommand/);
  assert.throws(() => parseArgs(['bump', '--unknown']), /Unknown argument/);
  assert.throws(() => parseArgs(['bump', '--version-name', 'v1.0.0']), /Invalid version name/);
});

test('computeBumpedReleaseMeta keeps versionName by default and bumps versionCode', () => {
  const snapshot = structuredClone(BASE_APP_JSON);
  const result = computeBumpedReleaseMeta(BASE_APP_JSON);

  assert.deepEqual(BASE_APP_JSON, snapshot);
  assert.equal(result.versionName, '0.1.0');
  assert.equal(result.versionCode, 2);
  assert.equal(result.previousVersionName, '0.1.0');
  assert.equal(result.previousVersionCode, 1);
  assert.equal(result.nextConfig.expo.version, '0.1.0');
  assert.equal(result.nextConfig.expo.android.versionCode, 2);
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

test('bumpAppJsonReleaseMeta respects --dry-run and writes 2-space formatted JSON when persisting', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screeps-mobile-meta-'));
  const appJsonPath = path.join(tempDir, 'app.json');
  const initialContent = `${JSON.stringify(BASE_APP_JSON, null, 2)}\n`;
  fs.writeFileSync(appJsonPath, initialContent, 'utf8');

  try {
    const dryRunResult = bumpAppJsonReleaseMeta({
      appJsonPath,
      versionName: '0.2.0',
      dryRun: true,
    });
    assert.deepEqual(dryRunResult, {
      versionName: '0.2.0',
      versionCode: 2,
      previousVersionName: '0.1.0',
      previousVersionCode: 1,
      changed: false,
    });
    assert.equal(fs.readFileSync(appJsonPath, 'utf8'), initialContent);

    const writeResult = bumpAppJsonReleaseMeta({
      appJsonPath,
      versionName: '0.2.0',
      dryRun: false,
    });
    assert.deepEqual(writeResult, {
      versionName: '0.2.0',
      versionCode: 2,
      previousVersionName: '0.1.0',
      previousVersionCode: 1,
      changed: true,
    });

    const writtenRaw = fs.readFileSync(appJsonPath, 'utf8');
    assert.ok(writtenRaw.endsWith('\n'));
    const writtenJson = JSON.parse(writtenRaw);
    assert.equal(writtenJson.expo.version, '0.2.0');
    assert.equal(writtenJson.expo.android.versionCode, 2);
    assert.equal(writtenRaw, `${JSON.stringify(writtenJson, null, 2)}\n`);
  } finally {
    fs.rmSync(tempDir, {recursive: true, force: true});
  }
});
