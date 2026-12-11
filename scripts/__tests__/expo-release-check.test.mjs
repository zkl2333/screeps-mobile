import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

import {
  compareSemver,
  evaluateReleaseDecision,
  formatGithubOutputs,
  isVersionBumped,
  parseCliArgs,
  parseSemver,
  selectLatestAndroidTag,
  summarizePlatformFingerprintDiff,
} from '../expo-release-check.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const CHECK_SCRIPT = path.resolve(__dirname, '../expo-release-check.mjs');

function makeFp(hash, sources = []) {
  return {hash, sources};
}

test('selectLatestAndroidTag chooses the highest build number monotonically', () => {
  assert.equal(
    selectLatestAndroidTag([
      'android-v0.1.0-b2',
      'android-v0.1.0-b10',
      'android-v0.1.0-b9',
      'v0.2.0',
      'misc-tag',
    ]),
    'android-v0.1.0-b10',
  );
  assert.equal(
    selectLatestAndroidTag(['android-v0.1.0-b10', 'android-v0.2.0-b11']),
    'android-v0.2.0-b11',
  );
  assert.equal(selectLatestAndroidTag([]), null);
});

test('parseSemver, compareSemver, and isVersionBumped compare SemVer cleanly', () => {
  assert.deepEqual(parseSemver('0.2.0'), {major: 0, minor: 2, patch: 0, prerelease: []});
  assert.equal(parseSemver('not-semver'), null);

  assert.equal(compareSemver('0.2.0', '0.1.0'), 1);
  assert.equal(compareSemver('0.2.0', '0.2.0'), 0);
  assert.equal(compareSemver('0.1.9', '0.2.0'), -1);
  assert.equal(compareSemver('1.0.0', '0.99.99'), 1);
  assert.equal(compareSemver('0.2.0', '0.2.0-rc.1'), 1);
  assert.equal(compareSemver('0.2.0-beta.2', '0.2.0-beta.1'), 1);
  assert.equal(compareSemver('0.2.0', null), null);

  assert.equal(isVersionBumped('0.1.0', '0.2.0'), true);
  assert.equal(isVersionBumped('0.2.0', '0.2.0'), false);
  assert.equal(isVersionBumped('0.2.0', '0.1.9'), false);
  assert.equal(isVersionBumped(null, '0.2.0'), false);
});

test('summarizePlatformFingerprintDiff returns empty for identical hashes and normalizes symlink node_modules paths', () => {
  const sameBase = makeFp('aaa', [
    {type: 'file', filePath: '../../repo/node_modules/expo/package.json', hash: 'h1', reasons: ['expoAutolinkingIos']},
  ]);
  const sameHead = makeFp('aaa', [
    {type: 'file', filePath: '../../../../tmp/node_modules/expo/package.json', hash: 'h1', reasons: ['expoAutolinkingIos']},
  ]);
  assert.deepEqual(summarizePlatformFingerprintDiff('ios', sameBase, sameHead), []);

  const changedBase = makeFp('aaa', [
    {type: 'file', filePath: '../../repo/node_modules/expo/package.json', hash: 'h1', reasons: ['expoAutolinkingIos']},
    {type: 'contents', id: 'expoConfig', contents: '{"a":1}', hash: 'c1', reasons: ['expoConfig']},
  ]);
  const changedHead = makeFp('bbb', [
    {type: 'file', filePath: '../../../../other/node_modules/expo/package.json', hash: 'h1', reasons: ['expoAutolinkingIos']},
    {type: 'contents', id: 'expoConfig', contents: '{"a":2}', hash: 'c2', reasons: ['expoConfig']},
  ]);
  const diff = summarizePlatformFingerprintDiff('ios', changedBase, changedHead);
  assert.equal(diff.length, 1);
  assert.equal(diff[0].target, 'expoConfig');
  assert.match(diff[0].summary, /\[ios\] changed contents:expoConfig/);
});

test('evaluateReleaseDecision handles auto, ota, native, version bump guard, and ota-guard modes', () => {
  const fpA = makeFp('hash-a', [
    {type: 'contents', id: 'expoConfig', contents: '{}', hash: 'c1', reasons: ['expoConfig']},
  ]);
  const fpB = makeFp('hash-b', [
    {type: 'contents', id: 'expoConfig', contents: '{"x":1}', hash: 'c2', reasons: ['expoConfig']},
  ]);

  // 1. Unchanged fingerprint + unchanged runtimeVersion -> auto selects ota
  const otaAuto = evaluateReleaseDecision({
    mode: 'detect',
    requestedMode: 'auto',
    baseRef: 'android-v0.2.0-b11',
    baseVersion: '0.2.0',
    headVersion: '0.2.0',
    baseRuntimeVersion: '0.2.0',
    headRuntimeVersion: '0.2.0',
    iosBaseFingerprint: fpA,
    iosHeadFingerprint: fpA,
    androidBaseFingerprint: fpA,
    androidHeadFingerprint: fpA,
  });
  assert.equal(otaAuto.ok, true);
  assert.equal(otaAuto.blocked, false);
  assert.equal(otaAuto.target, 'ota');
  assert.equal(otaAuto.recommendedTarget, 'ota');
  assert.equal(otaAuto.fingerprintChanged, false);

  // 2. Native fingerprint changed + version bumped -> auto selects native (ok)
  const nativeAutoBumped = evaluateReleaseDecision({
    mode: 'detect',
    requestedMode: 'auto',
    baseRef: 'android-v0.1.0-b10',
    baseVersion: '0.1.0',
    headVersion: '0.2.0',
    baseRuntimeVersion: 'native-1',
    headRuntimeVersion: '0.2.0',
    iosBaseFingerprint: fpA,
    iosHeadFingerprint: fpB,
    androidBaseFingerprint: fpA,
    androidHeadFingerprint: fpB,
  });
  assert.equal(nativeAutoBumped.ok, true);
  assert.equal(nativeAutoBumped.blocked, false);
  assert.equal(nativeAutoBumped.target, 'native');
  assert.equal(nativeAutoBumped.versionBumped, true);
  assert.equal(nativeAutoBumped.fingerprintChanged, true);
  assert.equal(nativeAutoBumped.runtimeVersionChanged, true);

  // 3. Native fingerprint changed + version NOT bumped -> BLOCKED unless allowSameVersionNative
  const nativeBlocked = evaluateReleaseDecision({
    mode: 'detect',
    requestedMode: 'auto',
    baseRef: 'android-v0.2.0-b11',
    baseVersion: '0.2.0',
    headVersion: '0.2.0',
    baseRuntimeVersion: '0.2.0',
    headRuntimeVersion: '0.2.0',
    iosBaseFingerprint: fpA,
    iosHeadFingerprint: fpB,
    androidBaseFingerprint: fpA,
    androidHeadFingerprint: fpA,
  });
  assert.equal(nativeBlocked.ok, false);
  assert.equal(nativeBlocked.blocked, true);
  assert.equal(nativeBlocked.blockReason, 'version-not-bumped');
  assert.equal(nativeBlocked.target, 'native');

  const nativeOverride = evaluateReleaseDecision({
    mode: 'detect',
    requestedMode: 'auto',
    baseRef: 'android-v0.2.0-b11',
    baseVersion: '0.2.0',
    headVersion: '0.2.0',
    baseRuntimeVersion: '0.2.0',
    headRuntimeVersion: '0.2.0',
    iosBaseFingerprint: fpA,
    iosHeadFingerprint: fpB,
    androidBaseFingerprint: fpA,
    androidHeadFingerprint: fpA,
    allowSameVersionNative: true,
  });
  assert.equal(nativeOverride.ok, true);
  assert.equal(nativeOverride.blocked, false);
  assert.equal(nativeOverride.target, 'native');

  // 4. Explicit mode=ota when fingerprint changed -> BLOCKED
  const forcedOtaBlocked = evaluateReleaseDecision({
    mode: 'detect',
    requestedMode: 'ota',
    baseRef: 'android-v0.2.0-b11',
    baseVersion: '0.2.0',
    headVersion: '0.3.0',
    baseRuntimeVersion: '0.2.0',
    headRuntimeVersion: '0.3.0',
    iosBaseFingerprint: fpA,
    iosHeadFingerprint: fpB,
    androidBaseFingerprint: fpA,
    androidHeadFingerprint: fpA,
  });
  assert.equal(forcedOtaBlocked.ok, false);
  assert.equal(forcedOtaBlocked.blocked, true);
  assert.equal(forcedOtaBlocked.blockReason, 'native-changes-in-ota-mode');

  // 5. Only runtimeVersion bumped (e.g. app.json expo.version bumped 0.2.0 -> 0.3.0) -> routes to native
  const runtimeOnlyChange = evaluateReleaseDecision({
    mode: 'detect',
    requestedMode: 'auto',
    baseRef: 'android-v0.2.0-b11',
    baseVersion: '0.2.0',
    headVersion: '0.3.0',
    baseRuntimeVersion: '0.2.0',
    headRuntimeVersion: '0.3.0',
    iosBaseFingerprint: fpA,
    iosHeadFingerprint: fpA,
    androidBaseFingerprint: fpA,
    androidHeadFingerprint: fpA,
  });
  assert.equal(runtimeOnlyChange.ok, true);
  assert.equal(runtimeOnlyChange.target, 'native');
  assert.equal(runtimeOnlyChange.runtimeVersionChanged, true);

  // 6. ota-guard blocks native changes and respects allowNativeChanges
  const otaGuardBlocked = evaluateReleaseDecision({
    mode: 'ota-guard',
    baseRef: 'android-v0.2.0-b11',
    baseVersion: '0.2.0',
    headVersion: '0.2.0',
    baseRuntimeVersion: '0.2.0',
    headRuntimeVersion: '0.2.0',
    iosBaseFingerprint: fpA,
    iosHeadFingerprint: fpA,
    androidBaseFingerprint: fpA,
    androidHeadFingerprint: fpB,
  });
  assert.equal(otaGuardBlocked.ok, false);
  assert.equal(otaGuardBlocked.blocked, true);
  assert.equal(otaGuardBlocked.blockReason, 'native-changes-detected');

  const otaGuardBypassed = evaluateReleaseDecision({
    mode: 'ota-guard',
    baseRef: 'android-v0.2.0-b11',
    baseVersion: '0.2.0',
    headVersion: '0.2.0',
    baseRuntimeVersion: '0.2.0',
    headRuntimeVersion: '0.2.0',
    iosBaseFingerprint: fpA,
    iosHeadFingerprint: fpA,
    androidBaseFingerprint: fpA,
    androidHeadFingerprint: fpB,
    allowNativeChanges: true,
  });
  assert.equal(otaGuardBypassed.ok, true);
  assert.equal(otaGuardBypassed.bypassed, true);

  const ghOut = formatGithubOutputs(nativeAutoBumped);
  assert.match(ghOut, /^target=native$/m);
  assert.match(ghOut, /^runtime_version=0\.2\.0$/m);
  assert.match(ghOut, /^version_bumped=true$/m);
});

test('parseCliArgs validates flags and rejects invalid values', () => {
  const parsed = parseCliArgs([
    '--mode',
    'ota-guard',
    '--requested-mode',
    'ota',
    '--base-ref',
    'android-v0.1.0-b10',
    '--head-ref',
    'HEAD',
    '--allow-native-changes',
    '--allow-same-version-native',
    '--json',
  ]);
  assert.equal(parsed.mode, 'ota-guard');
  assert.equal(parsed.requestedMode, 'ota');
  assert.equal(parsed.baseRef, 'android-v0.1.0-b10');
  assert.equal(parsed.allowNativeChanges, true);
  assert.equal(parsed.allowSameVersionNative, true);
  assert.equal(parsed.json, true);

  assert.throws(() => parseCliArgs(['--mode', 'bogus']), /Invalid --mode/);
  assert.throws(() => parseCliArgs(['--requested-mode', 'bogus']), /Invalid --requested-mode/);
  assert.throws(() => parseCliArgs(['--unknown-flag']), /Unknown argument/);
  assert.throws(() => parseCliArgs(['--base-ref']), /Missing value/);
});

test('CLI executes real Expo official fingerprint & runtimeversion:resolve against a temporary git repo', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'expo-release-check-e2e-'));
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

    // Copy minimal Expo project files and symlink real node_modules for authentic expo-updates CLI execution
    const realNm = fs.realpathSync(path.join(REPO_ROOT, 'node_modules'));
    fs.symlinkSync(realNm, path.join(tmpDir, 'node_modules'), 'dir');

    const baseAppJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'app.json'), 'utf8'));
    baseAppJson.expo.version = '0.2.0';
    baseAppJson.expo.runtimeVersion = {policy: 'appVersion'};
    baseAppJson.expo.plugins = ['expo-router', 'expo-secure-store'];
    delete baseAppJson.expo.icon;
    delete baseAppJson.expo.android.adaptiveIcon;
    delete baseAppJson.expo.web;

    fs.mkdirSync(path.join(tmpDir, 'src'), {recursive: true});
    fs.mkdirSync(path.join(tmpDir, 'plugins', '__tests__'), {recursive: true});
    fs.mkdirSync(path.join(tmpDir, '.github', 'workflows'), {recursive: true});
    fs.writeFileSync(path.join(tmpDir, 'app.json'), `${JSON.stringify(baseAppJson, null, 2)}\n`);
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'),
    );
    fs.writeFileSync(
      path.join(tmpDir, 'package-lock.json'),
      fs.readFileSync(path.join(REPO_ROOT, 'package-lock.json'), 'utf8'),
    );
    fs.writeFileSync(
      path.join(tmpDir, '.fingerprintignore'),
      fs.readFileSync(path.join(REPO_ROOT, '.fingerprintignore'), 'utf8'),
    );
    fs.writeFileSync(path.join(tmpDir, '.gitignore'), 'node_modules/\n');
    fs.writeFileSync(path.join(tmpDir, 'CHANGELOG.md'), '# Changelog\n');
    fs.writeFileSync(path.join(tmpDir, 'src/index.ts'), 'export const v = 1;\n');
    fs.writeFileSync(path.join(tmpDir, 'plugins/__tests__/noop.test.mjs'), '// test 1\n');
    git(['add', 'app.json', 'package.json', 'package-lock.json', '.fingerprintignore', '.gitignore', 'CHANGELOG.md', 'src/index.ts', 'plugins/__tests__/noop.test.mjs']);
    git(['commit', '-m', 'chore: release 0.2.0 baseline']);
    git(['tag', 'android-v0.2.0-b11']);

    // 1. Pure JS + docs + CI + plugin test edits -> official iOS & Android hashes strictly unchanged -> target: ota
    fs.writeFileSync(path.join(tmpDir, 'src/index.ts'), 'export const v = 2;\n');
    fs.writeFileSync(path.join(tmpDir, 'CHANGELOG.md'), '# Changelog\n\n- JS fix\n');
    fs.writeFileSync(path.join(tmpDir, '.github/workflows/ci.yml'), 'name: CI\n');
    fs.writeFileSync(path.join(tmpDir, 'plugins/__tests__/noop.test.mjs'), '// test 2\n');
    git(['add', 'src/index.ts', 'CHANGELOG.md', '.github/workflows/ci.yml', 'plugins/__tests__/noop.test.mjs']);
    git(['commit', '-m', 'fix: pure JS and CI edits']);

    const otaDetect = JSON.parse(
      execFileSync(process.execPath, [CHECK_SCRIPT, '--cwd', tmpDir, '--mode', 'detect', '--json'], {
        encoding: 'utf8',
      }),
    );
    assert.equal(otaDetect.ok, true);
    assert.equal(otaDetect.baseRef, 'android-v0.2.0-b11');
    assert.equal(otaDetect.fingerprintChanged, false);
    assert.equal(otaDetect.iosBaseHash, otaDetect.iosHeadHash);
    assert.equal(otaDetect.androidBaseHash, otaDetect.androidHeadHash);
    assert.equal(otaDetect.runtimeVersion, '0.2.0');
    assert.equal(otaDetect.target, 'ota');

    const otaGuardPass = JSON.parse(
      execFileSync(process.execPath, [CHECK_SCRIPT, '--cwd', tmpDir, '--mode', 'ota-guard', '--json'], {
        encoding: 'utf8',
      }),
    );
    assert.equal(otaGuardPass.ok, true);
    assert.equal(otaGuardPass.blocked, false);

    // 2. Native plugin change WITHOUT bumping expo.version -> fingerprint changes, detect blocked (version-not-bumped), ota-guard blocked
    fs.writeFileSync(
      path.join(tmpDir, 'plugins/with-sample.js'),
      'module.exports = function withSample(config) { return config; };\n',
    );
    const nativeAppJson = structuredClone(baseAppJson);
    nativeAppJson.expo.plugins.push('./plugins/with-sample.js');
    fs.writeFileSync(path.join(tmpDir, 'app.json'), `${JSON.stringify(nativeAppJson, null, 2)}\n`);
    git(['add', 'plugins/with-sample.js', 'app.json']);
    git(['commit', '-m', 'feat: add native config plugin without version bump']);

    const blockedDetect = spawnSync(
      process.execPath,
      [CHECK_SCRIPT, '--cwd', tmpDir, '--mode', 'detect', '--json'],
      {encoding: 'utf8'},
    );
    assert.equal(blockedDetect.status, 1);
    const blockedDetectJson = JSON.parse(blockedDetect.stdout);
    assert.equal(blockedDetectJson.fingerprintChanged, true);
    assert.equal(blockedDetectJson.versionBumped, false);
    assert.equal(blockedDetectJson.blocked, true);
    assert.equal(blockedDetectJson.blockReason, 'version-not-bumped');
    assert.equal(blockedDetectJson.recommendedTarget, 'native');

    const blockedGuard = spawnSync(
      process.execPath,
      [CHECK_SCRIPT, '--cwd', tmpDir, '--mode', 'ota-guard', '--json'],
      {encoding: 'utf8'},
    );
    assert.equal(blockedGuard.status, 1);
    assert.equal(JSON.parse(blockedGuard.stdout).blockReason, 'native-changes-detected');

    // 3. Bump expo.version to 0.3.0 -> detect PASSES with target: native & runtimeVersion: 0.3.0
    nativeAppJson.expo.version = '0.3.0';
    fs.writeFileSync(path.join(tmpDir, 'app.json'), `${JSON.stringify(nativeAppJson, null, 2)}\n`);
    git(['add', 'app.json']);
    git(['commit', '-m', 'chore: bump version to 0.3.0']);

    const nativePass = JSON.parse(
      execFileSync(process.execPath, [CHECK_SCRIPT, '--cwd', tmpDir, '--mode', 'detect', '--json'], {
        encoding: 'utf8',
      }),
    );
    assert.equal(nativePass.ok, true);
    assert.equal(nativePass.blocked, false);
    assert.equal(nativePass.fingerprintChanged, true);
    assert.equal(nativePass.versionBumped, true);
    assert.equal(nativePass.runtimeVersion, '0.3.0');
    assert.equal(nativePass.target, 'native');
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

function assertAllBashStepsValid(workflow, relPath) {
  for (const [jobName, job] of Object.entries(workflow.jobs || {})) {
    for (const step of job.steps || []) {
      if (typeof step.run === 'string') {
        const bashCheck = spawnSync('bash', ['-n'], {input: step.run, encoding: 'utf8'});
        assert.equal(
          bashCheck.status,
          0,
          `bash -n failed for ${relPath} [${jobName} / ${step.name}]: ${bashCheck.stderr}`,
        );
      }
    }
  }
}

test('release.yml defines unified Auto OTA / Native workflow with official fingerprint detection and reusable calls', () => {
  const workflow = loadWorkflowYaml('.github/workflows/release.yml');
  assertAllBashStepsValid(workflow, '.github/workflows/release.yml');

  const triggers = workflow.on || workflow.true;
  assert.ok(triggers.workflow_dispatch, 'release.yml must have workflow_dispatch');
  assert.equal(triggers.push, undefined, 'release.yml must not trigger on push');

  const inputs = triggers.workflow_dispatch.inputs;
  assert.deepEqual(inputs.mode.options, ['auto', 'ota', 'native']);
  assert.equal(inputs.mode.default, 'auto');
  assert.equal(inputs.dry_run.default, false);
  assert.equal(inputs.allow_same_version_native.default, false);
  assert.equal(workflow.permissions?.contents, 'write');

  const detectJob = workflow.jobs.detect;
  assert.equal(detectJob['runs-on'], 'ubuntu-latest');
  const detectRuns = detectJob.steps.map(s => s.run || '').join('\n');
  assert.match(detectRuns, /scripts\/expo-release-check\.mjs/);
  assert.match(detectRuns, /--mode detect/);
  assert.match(detectRuns, /GITHUB_STEP_SUMMARY/);

  assert.equal(workflow.jobs.ota.uses, './.github/workflows/ota-update.yml');
  assert.equal(workflow.jobs.ota.secrets, 'inherit');
  assert.match(workflow.jobs.ota.if, /needs\.detect\.outputs\.target == 'ota'/);
  assert.equal(workflow.jobs.ota.with.skip_guard, true);

  assert.equal(workflow.jobs.android.uses, './.github/workflows/android-release.yml');
  assert.equal(workflow.jobs.android.secrets, 'inherit');
  assert.match(workflow.jobs.android.if, /needs\.detect\.outputs\.target == 'native'/);

  assert.equal(workflow.jobs.ios.uses, './.github/workflows/ios-testflight.yml');
  assert.equal(workflow.jobs.ios.secrets, 'inherit');
  assert.match(workflow.jobs.ios.if, /needs\.detect\.outputs\.target == 'native'/);
});

test('ota-update.yml supports workflow_dispatch + workflow_call, uses expo-github-action@v8 and official Expo CLI checks', () => {
  const workflow = loadWorkflowYaml('.github/workflows/ota-update.yml');
  assertAllBashStepsValid(workflow, '.github/workflows/ota-update.yml');

  const triggers = workflow.on || workflow.true;
  assert.ok(triggers.workflow_dispatch, 'ota-update.yml must have workflow_dispatch');
  assert.ok(triggers.workflow_call, 'ota-update.yml must support workflow_call');
  assert.equal(
    triggers.workflow_dispatch.inputs?.skip_guard,
    undefined,
    'workflow_dispatch must NOT expose skip_guard so manual OTA runs always execute fingerprint guard',
  );
  assert.equal(triggers.workflow_call.inputs?.skip_guard?.default, false);
  assert.equal(triggers.push, undefined, 'ota-update.yml must not trigger on push');
  assert.equal(triggers.pull_request, undefined, 'ota-update.yml must not trigger on pull_request');

  const job = workflow.jobs['ota-update'];
  assert.equal(job['runs-on'], 'ubuntu-latest');
  const steps = job.steps;

  const expoActionStep = steps.find(s => s.uses === 'expo/expo-github-action@v8');
  assert.ok(expoActionStep, 'ota-update.yml should use official expo/expo-github-action@v8');
  assert.equal(expoActionStep.with['eas-version'], 'latest');

  const guardStep = steps.find(s => typeof s.run === 'string' && s.run.includes('expo-release-check.mjs'));
  assert.ok(guardStep, 'ota-update.yml must call scripts/expo-release-check.mjs');
  assert.match(guardStep.run, /--mode ota-guard/);
  assert.equal(guardStep.if, '${{ inputs.skip_guard != true }}');
  assert.doesNotMatch(guardStep.if, /github\.event_name/);

  const publishStep = steps.find(s => s.id === 'publish');
  assert.ok(publishStep, 'ota-update.yml must have publish step');
  assert.equal(
    publishStep.env?.EXPO_TOKEN,
    '${{ secrets.EXPO_TOKEN }}',
    'Publish step should explicitly pass EXPO_TOKEN as a safeguard alongside expo-github-action',
  );

  const summaryStep = steps.find(s => s.name === 'Write EAS OTA summary');
  assert.ok(summaryStep, 'ota-update.yml must have Write EAS OTA summary step');
  assert.match(summaryStep.run, /\[ "\$\{INPUT_SKIP_GUARD\}" = "true" \]/);
  assert.doesNotMatch(summaryStep.run, /workflow_call/);

  const allRuns = steps.map(s => s.run || '').join('\n');
  assert.match(allRuns, /expo-updates runtimeversion:resolve --platform ios/);
  assert.match(allRuns, /expo-updates runtimeversion:resolve --platform android/);
  assert.match(allRuns, /npm run build:renderer/);
  assert.match(allRuns, /npx expo export --platform all/);
  assert.match(allRuns, /eas update[\s\S]*--channel "\$\{CHANNEL\}"[\s\S]*--environment "\$\{CHANNEL\}"/);
  assert.doesNotMatch(allRuns, /ota-native-guard\.mjs/);
  assert.match(allRuns, /GITHUB_STEP_SUMMARY/);
});

test('android-release.yml supports workflow_call without degrading to PR dry-run, validates runtimeVersion, and preserves build caches', () => {
  const workflow = loadWorkflowYaml('.github/workflows/android-release.yml');
  assertAllBashStepsValid(workflow, '.github/workflows/android-release.yml');

  const triggers = workflow.on || workflow.true;
  assert.equal(triggers.push, undefined, 'android-release.yml must NOT have on.push trigger');
  assert.ok(triggers.pull_request, 'android-release.yml should keep pull_request validation');
  assert.ok(triggers.workflow_dispatch, 'android-release.yml must keep workflow_dispatch');
  assert.ok(triggers.workflow_call, 'android-release.yml must support workflow_call');

  const steps = workflow.jobs['build-android-release'].steps;
  const branchGuard = steps.find(s => s.name === 'Validate release branch guard');
  assert.ok(branchGuard);
  assert.match(branchGuard.if, /workflow_call/);

  const modeStep = steps.find(s => s.name === 'Determine release mode & build options');
  assert.ok(modeStep);
  assert.match(modeStep.run, /"workflow_call"/);

  const metaStep = steps.find(s => s.name === 'Compute monotonic Android release metadata');
  assert.ok(metaStep);
  assert.match(metaStep.run, /expo-updates runtimeversion:resolve --platform android/);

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
  assert.ok(sdkCacheStep);
  assert.equal(sdkCacheStep.uses, 'actions/cache@v4');
});

test('ios-testflight.yml supports workflow_call and keeps app.json expo.version aligned with Expo.plist runtimeVersion before prebuild', () => {
  const workflow = loadWorkflowYaml('.github/workflows/ios-testflight.yml');
  assertAllBashStepsValid(workflow, '.github/workflows/ios-testflight.yml');

  const triggers = workflow.on || workflow.true;
  assert.ok(triggers.workflow_dispatch, 'ios-testflight.yml must keep workflow_dispatch');
  assert.ok(triggers.workflow_call, 'ios-testflight.yml must support workflow_call');
  assert.equal(triggers.push, undefined);

  const prebuildStep = workflow.jobs['ios-testflight'].steps.find(s =>
    typeof s.name === 'string' && s.name.includes('Prebuild iOS native project'),
  );
  assert.ok(prebuildStep);
  const syncIdx = prebuildStep.run.indexOf('cfg.expo.version = expected');
  const rvIdx = prebuildStep.run.indexOf('expo-updates runtimeversion:resolve --platform ios');
  const prebuildCmdIdx = prebuildStep.run.indexOf('npx expo prebuild --platform ios --clean');
  assert.ok(syncIdx >= 0 && rvIdx > syncIdx && prebuildCmdIdx > rvIdx, 'iOS prebuild must sync app.json and verify runtimeVersion before expo prebuild');
  assert.match(prebuildStep.run, /EXUpdatesRuntimeVersion/);
});
