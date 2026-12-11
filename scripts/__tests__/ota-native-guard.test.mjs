import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

import {
  classifyNativePath,
  diffAppJsonNativeFields,
  diffPackageJsonNativeDeps,
  evaluateNativeGuard,
  extractNativeAssetPathsFromAppJson,
  isNativeDependencyName,
  parseCliArgs,
  selectLatestAndroidTag,
} from '../ota-native-guard.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const GUARD_SCRIPT = path.resolve(__dirname, '../ota-native-guard.mjs');

const BASE_APP_JSON = {
  expo: {
    name: 'Terminal',
    slug: 'screeps-mobile',
    owner: 'zkl2333',
    version: '0.1.0',
    orientation: 'portrait',
    icon: './assets/images/icon.png',
    scheme: 'screepsmobile',
    userInterfaceStyle: 'automatic',
    runtimeVersion: 'native-1',
    ios: {
      supportsTablet: true,
      bundleIdentifier: 'com.zkl2333.screepsclient',
      buildNumber: '1',
    },
    android: {
      package: 'com.zkl2333.screepsclient',
      versionCode: 1,
      adaptiveIcon: {
        foregroundImage: './assets/images/android-icon-foreground.png',
      },
    },
    updates: {
      url: 'https://u.expo.dev/0f7fea1b-d5c7-4ac6-ad62-cc01709d663d',
      enabled: true,
      checkAutomatically: 'NEVER',
      fallbackToCacheTimeout: 0,
      requestHeaders: {'expo-channel-name': 'production'},
    },
    plugins: [
      'expo-router',
      ['expo-splash-screen', {image: './assets/images/splash-icon.png'}],
    ],
    extra: {
      eas: {projectId: '0f7fea1b-d5c7-4ac6-ad62-cc01709d663d'},
    },
    web: {output: 'static'},
  },
};

const BASE_PACKAGE_JSON = {
  name: 'screeps-mobile',
  dependencies: {
    expo: '^58.1.2',
    'expo-updates': '~58.0.23',
    'react-native': '0.88.1',
    'react-native-webview': '14.0.1',
    'react-native-web': '~0.21.0',
    zustand: '^5.1.0',
    i18next: '^27.2.11',
  },
  devDependencies: {
    typescript: '~6.0.3',
  },
};

test('selectLatestAndroidTag chooses the highest build number monotonically', () => {
  assert.equal(
    selectLatestAndroidTag([
      'android-v0.1.0-b2',
      'android-v0.1.0-b10',
      'android-v0.1.0-b9',
      'v0.1.0',
      'misc-tag',
    ]),
    'android-v0.1.0-b10',
  );
  assert.equal(selectLatestAndroidTag([]), null);
});

test('classifyNativePath flags plugins, modules, ios, android, and native icon/splash assets', () => {
  const assets = extractNativeAssetPathsFromAppJson(BASE_APP_JSON);
  assert.equal(classifyNativePath('plugins/with-android-release-slim.js', assets)?.category, 'native-path');
  assert.equal(classifyNativePath('modules/android-app-updater/src/index.ts', assets)?.category, 'native-path');
  assert.equal(classifyNativePath('ios/Terminal/Info.plist', assets)?.category, 'native-path');
  assert.equal(classifyNativePath('android/app/build.gradle', assets)?.category, 'native-path');
  assert.equal(classifyNativePath('assets/images/icon.png', assets)?.category, 'native-asset');
  assert.equal(classifyNativePath('assets/images/splash-icon.png', assets)?.category, 'native-asset');

  // JS / TS / web / renderer assets should pass
  assert.equal(classifyNativePath('src/app/(tabs)/account.tsx', assets), null);
  assert.equal(classifyNativePath('core/ota-update.ts', assets), null);
  assert.equal(classifyNativePath('assets/official-renderer.html', assets), null);
});

test('diffAppJsonNativeFields flags native config keys and ignores web-only edits', () => {
  const webOnlyHead = structuredClone(BASE_APP_JSON);
  webOnlyHead.expo.web.favicon = './assets/images/favicon-v2.png';
  assert.deepEqual(diffAppJsonNativeFields(BASE_APP_JSON, webOnlyHead), []);

  const nativeChangedHead = structuredClone(BASE_APP_JSON);
  nativeChangedHead.expo.runtimeVersion = 'native-2';
  nativeChangedHead.expo.plugins.push('expo-camera');
  nativeChangedHead.expo.updates.requestHeaders['expo-channel-name'] = 'preview';
  const violations = diffAppJsonNativeFields(BASE_APP_JSON, nativeChangedHead);
  assert.deepEqual(
    violations.map(v => v.field).sort(),
    ['expo.plugins', 'expo.runtimeVersion', 'expo.updates'],
  );
});

test('diffPackageJsonNativeDeps flags native dependency edits while allowing pure JS changes', () => {
  assert.equal(isNativeDependencyName('expo-camera'), true);
  assert.equal(isNativeDependencyName('react-native-reanimated'), true);
  assert.equal(isNativeDependencyName('react-native-web'), false);
  assert.equal(isNativeDependencyName('zustand'), false);
  assert.equal(isNativeDependencyName('lucide-react-native'), false);

  const pureJsHead = structuredClone(BASE_PACKAGE_JSON);
  pureJsHead.dependencies.zustand = '^5.2.0';
  pureJsHead.dependencies['date-fns'] = '^4.0.0';
  pureJsHead.devDependencies.typescript = '~6.1.0';
  assert.deepEqual(diffPackageJsonNativeDeps(BASE_PACKAGE_JSON, pureJsHead), []);

  const nativeDepHead = structuredClone(BASE_PACKAGE_JSON);
  nativeDepHead.dependencies['expo-camera'] = '~58.0.1';
  nativeDepHead.dependencies['react-native-webview'] = '14.1.0';
  delete nativeDepHead.dependencies['expo-updates'];

  const violations = diffPackageJsonNativeDeps(BASE_PACKAGE_JSON, nativeDepHead);
  assert.deepEqual(
    violations.map(v => `${v.dependency}:${v.changeType}`),
    ['expo-camera:added', 'expo-updates:removed', 'react-native-webview:updated'],
  );
});

test('evaluateNativeGuard blocks on native changes and honors allowNativeChanges bypass', () => {
  const passResult = evaluateNativeGuard({
    changedFiles: ['src/app/_layout.tsx', 'core/ota-update.ts', 'assets/official-renderer.html'],
    baseAppJson: BASE_APP_JSON,
    headAppJson: BASE_APP_JSON,
    basePackageJson: BASE_PACKAGE_JSON,
    headPackageJson: BASE_PACKAGE_JSON,
  });
  assert.equal(passResult.ok, true);
  assert.equal(passResult.blocked, false);
  assert.equal(passResult.hasNativeChanges, false);

  const blockedResult = evaluateNativeGuard({
    changedFiles: ['plugins/custom.js', 'src/app/_layout.tsx'],
    baseAppJson: BASE_APP_JSON,
    headAppJson: BASE_APP_JSON,
    basePackageJson: BASE_PACKAGE_JSON,
    headPackageJson: BASE_PACKAGE_JSON,
    allowNativeChanges: false,
  });
  assert.equal(blockedResult.ok, false);
  assert.equal(blockedResult.blocked, true);
  assert.equal(blockedResult.bypassed, false);
  assert.equal(blockedResult.violations.length, 1);

  const bypassedResult = evaluateNativeGuard({
    changedFiles: ['plugins/custom.js'],
    baseAppJson: BASE_APP_JSON,
    headAppJson: BASE_APP_JSON,
    basePackageJson: BASE_PACKAGE_JSON,
    headPackageJson: BASE_PACKAGE_JSON,
    allowNativeChanges: true,
  });
  assert.equal(bypassedResult.ok, true);
  assert.equal(bypassedResult.blocked, false);
  assert.equal(bypassedResult.bypassed, true);
  assert.equal(bypassedResult.hasNativeChanges, true);
});

test('parseCliArgs parses flags and rejects unknown or incomplete options', () => {
  const parsed = parseCliArgs([
    '--base-ref',
    'android-v0.1.0-b9',
    '--head-ref',
    'HEAD',
    '--allow-native-changes',
    '--json',
  ]);
  assert.equal(parsed.baseRef, 'android-v0.1.0-b9');
  assert.equal(parsed.headRef, 'HEAD');
  assert.equal(parsed.allowNativeChanges, true);
  assert.equal(parsed.json, true);

  assert.throws(() => parseCliArgs(['--unknown-flag']), /Unknown argument/);
  assert.throws(() => parseCliArgs(['--base-ref']), /Missing value/);
});

test('CLI executes end-to-end against a temporary git repository for pass, block, and bypass paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ota-native-guard-test-'));
  try {
    const git = args =>
      execFileSync('git', args, {
        cwd: tmpDir,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Test',
          GIT_AUTHOR_EMAIL: 'test@example.com',
          GIT_COMMITTER_NAME: 'Test',
          GIT_COMMITTER_EMAIL: 'test@example.com',
        },
      });

    git(['init']);
    fs.mkdirSync(path.join(tmpDir, 'src'), {recursive: true});
    fs.mkdirSync(path.join(tmpDir, 'plugins'), {recursive: true});
    fs.writeFileSync(path.join(tmpDir, 'app.json'), JSON.stringify(BASE_APP_JSON, null, 2));
    fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify(BASE_PACKAGE_JSON, null, 2));
    fs.writeFileSync(path.join(tmpDir, 'src/index.ts'), 'export const v = 1;\n');
    git(['add', '.']);
    git(['commit', '-m', 'initial native release']);
    git(['tag', 'android-v0.1.0-b9']);

    // 1. Pure JS change -> PASS (exit 0)
    fs.writeFileSync(path.join(tmpDir, 'src/index.ts'), 'export const v = 2;\n');
    git(['add', 'src/index.ts']);
    git(['commit', '-m', 'pure js update']);

    const passOut = execFileSync(process.execPath, [GUARD_SCRIPT, '--cwd', tmpDir, '--json'], {
      encoding: 'utf8',
    });
    const passJson = JSON.parse(passOut);
    assert.equal(passJson.baseRef, 'android-v0.1.0-b9');
    assert.equal(passJson.ok, true);
    assert.equal(passJson.hasNativeChanges, false);

    // 2. Native plugin change -> BLOCKED (exit 1)
    fs.writeFileSync(path.join(tmpDir, 'plugins/new-plugin.js'), 'module.exports = c => c;\n');
    git(['add', 'plugins/new-plugin.js']);
    git(['commit', '-m', 'add native plugin']);

    let exitCode = 0;
    let blockedStdout = '';
    try {
      execFileSync(process.execPath, [GUARD_SCRIPT, '--cwd', tmpDir, '--json'], {
        encoding: 'utf8',
      });
    } catch (error) {
      exitCode = error.status;
      blockedStdout = String(error.stdout ?? '');
    }
    assert.equal(exitCode, 1);
    const blockedJson = JSON.parse(blockedStdout);
    assert.equal(blockedJson.blocked, true);
    assert.equal(blockedJson.violations[0].path, 'plugins/new-plugin.js');

    // 3. Same commit with --allow-native-changes -> BYPASSED (exit 0)
    const bypassOut = execFileSync(
      process.execPath,
      [GUARD_SCRIPT, '--cwd', tmpDir, '--allow-native-changes', '--json'],
      {encoding: 'utf8'},
    );
    const bypassJson = JSON.parse(bypassOut);
    assert.equal(bypassJson.ok, true);
    assert.equal(bypassJson.bypassed, true);
    assert.equal(bypassJson.hasNativeChanges, true);
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

function loadWorkflowYaml(relPath) {
  const fullPath = path.join(REPO_ROOT, relPath);
  const res = spawnSync(
    'ruby',
    [
      '-ryaml',
      '-rjson',
      '-e',
      'data = YAML.safe_load(File.read(ARGV[0]), aliases: true); puts JSON.generate(data)',
      fullPath,
    ],
    {encoding: 'utf8'},
  );
  assert.equal(res.status, 0, `YAML parse failed for ${relPath}: ${res.stderr}`);
  return JSON.parse(res.stdout);
}

test('ota-update.yml is manual-only, runs native guard & renderer build, passes --environment, and has valid bash syntax', () => {
  const workflow = loadWorkflowYaml('.github/workflows/ota-update.yml');
  const triggers = workflow.on || workflow.true;
  assert.ok(triggers.workflow_dispatch, 'ota-update.yml must have workflow_dispatch');
  assert.equal(triggers.push, undefined, 'ota-update.yml must not trigger on push');
  assert.equal(triggers.pull_request, undefined, 'ota-update.yml must not trigger on pull_request');

  const inputs = triggers.workflow_dispatch.inputs;
  assert.deepEqual(inputs.channel.options, ['production', 'preview']);
  assert.equal(inputs.channel.default, 'production');
  assert.deepEqual(inputs.platform.options, ['all', 'ios', 'android']);
  assert.equal(inputs.dry_run.default, false);
  assert.equal(inputs.allow_native_changes.default, false);

  const job = workflow.jobs['ota-update'];
  assert.equal(job['runs-on'], 'ubuntu-latest');
  const steps = job.steps;

  for (const step of steps) {
    if (typeof step.run === 'string') {
      const bashCheck = spawnSync('bash', ['-n'], {input: step.run, encoding: 'utf8'});
      assert.equal(bashCheck.status, 0, `bash -n failed for "${step.name}": ${bashCheck.stderr}`);
    }
  }

  const allRuns = steps.map(s => s.run || '').join('\n');
  assert.match(allRuns, /scripts\/ota-native-guard\.mjs/);
  assert.match(allRuns, /npm run build:renderer/);
  assert.match(allRuns, /npx expo export --platform all/);
  assert.match(allRuns, /eas-cli update[\s\S]*--channel "\$\{CHANNEL\}"[\s\S]*--environment "\$\{CHANNEL\}"/);
  assert.match(allRuns, /GITHUB_STEP_SUMMARY/);
});

test('android-release.yml disables push auto-builds and configures Gradle Build Cache, ccache content check, and NDK/CMake cache', () => {
  const workflow = loadWorkflowYaml('.github/workflows/android-release.yml');
  const triggers = workflow.on || workflow.true;
  assert.equal(triggers.push, undefined, 'android-release.yml must NOT have on.push trigger');
  assert.ok(triggers.pull_request, 'android-release.yml should keep pull_request validation');
  assert.ok(triggers.workflow_dispatch, 'android-release.yml must keep workflow_dispatch manual trigger');

  const steps = workflow.jobs['build-android-release'].steps;
  for (const step of steps) {
    if (typeof step.run === 'string') {
      const bashCheck = spawnSync('bash', ['-n'], {input: step.run, encoding: 'utf8'});
      assert.equal(bashCheck.status, 0, `bash -n failed for "${step.name}": ${bashCheck.stderr}`);
    }
  }

  const buildStep = steps.find(s => s.name === 'Build Android Release APK');
  assert.ok(buildStep);
  assert.match(buildStep.run, /--build-cache/);
  assert.match(buildStep.run, /-Dorg\.gradle\.caching=true/);
  assert.match(buildStep.run, /-Dorg\.gradle\.parallel=true/);

  const ccacheSetupStep = steps.find(s => s.name.includes('Setup ccache'));
  assert.ok(ccacheSetupStep);
  assert.match(ccacheSetupStep.run, /CCACHE_COMPILERCHECK=content/);
  assert.match(ccacheSetupStep.run, /CCACHE_SLOPPINESS=/);
  assert.match(ccacheSetupStep.run, /CCACHE_BASEDIR=/);

  const sdkCacheStep = steps.find(s => s.name.includes('Cache Android NDK & CMake'));
  assert.ok(sdkCacheStep, 'Missing Android NDK & CMake cache step');
  assert.equal(sdkCacheStep.uses, 'actions/cache@v4');
});
