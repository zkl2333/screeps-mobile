import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {
  extractBuildConfigurations,
  verifyPbxprojCcache,
  parseCcacheStats,
  formatCcacheSummaryLine,
} from '../ios-ccache-helper.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const HELPER_SCRIPT = path.resolve(__dirname, '..', 'ios-ccache-helper.mjs');
const WORKFLOW_PATH = path.resolve(REPO_ROOT, '.github', 'workflows', 'ios-testflight.yml');

function makeSyntheticPbxproj({
  includeDebugCcache = true,
  includeReleaseCcache = true,
  ccacheBinary = '/opt/homebrew/bin/ccache',
} = {}) {
  const ccacheSettings = `
\t\t\t\tCC = "$(REACT_NATIVE_PATH)/scripts/xcode/ccache-clang.sh";
\t\t\t\tCCACHE_BINARY = "${ccacheBinary}";
\t\t\t\tCXX = "$(REACT_NATIVE_PATH)/scripts/xcode/ccache-clang++.sh";
\t\t\t\tLD = "$(REACT_NATIVE_PATH)/scripts/xcode/ccache-clang.sh";
\t\t\t\tLDPLUSPLUS = "$(REACT_NATIVE_PATH)/scripts/xcode/ccache-clang++.sh";`;

  return `// !$*UTF8*$!
{
\tarchiveVersion = 1;
\tobjects = {
/* Begin XCBuildConfiguration section */
\t\t46EB2E00000040 /* Debug */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tALWAYS_SEARCH_USER_PATHS = NO;${includeDebugCcache ? ccacheSettings : ''}
\t\t\t\tOTHER_CFLAGS = (
\t\t\t\t\t"$(inherited)",
\t\t\t\t\t"-DFOO=\\"{bar}\\"" /* brace inside string */
\t\t\t\t);
\t\t\t\tREACT_NATIVE_PATH = "\${PODS_ROOT}/../../node_modules/react-native";
\t\t\t};
\t\t\tname = Debug;
\t\t};
\t\t46EB2E00000050 /* Release */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tALWAYS_SEARCH_USER_PATHS = NO;${includeReleaseCcache ? ccacheSettings : ''}
\t\t\t\tREACT_NATIVE_PATH = "\${PODS_ROOT}/../../node_modules/react-native";
\t\t\t};
\t\t\tname = Release;
\t\t};
/* End XCBuildConfiguration section */
\t};
}
`;
}

test('extractBuildConfigurations & verifyPbxprojCcache accept valid Debug/Release ccache settings', () => {
  const pbxproj = makeSyntheticPbxproj();
  const configs = extractBuildConfigurations(pbxproj);
  assert.equal(configs.length, 2);
  assert.deepEqual(
    configs.map(c => c.name),
    ['Debug', 'Release'],
  );

  const verified = verifyPbxprojCcache(pbxproj, {label: 'Pods.xcodeproj'});
  assert.equal(verified.label, 'Pods.xcodeproj');
  assert.equal(verified.verifiedConfigs.length, 2);
  assert.equal(verified.verifiedConfigs[1].name, 'Release');
  assert.equal(verified.verifiedConfigs[1].cc, '$(REACT_NATIVE_PATH)/scripts/xcode/ccache-clang.sh');
  assert.equal(
    verified.verifiedConfigs[1].cxx,
    '$(REACT_NATIVE_PATH)/scripts/xcode/ccache-clang++.sh',
  );
  assert.equal(verified.verifiedConfigs[1].ccacheBinary, '/opt/homebrew/bin/ccache');
});

test('verifyPbxprojCcache rejects pbxproj missing Release ccache settings or empty CCACHE_BINARY', () => {
  const missingRelease = makeSyntheticPbxproj({includeReleaseCcache: false});
  assert.throws(
    () => verifyPbxprojCcache(missingRelease, {label: 'Pods.xcodeproj'}),
    /Release/,
  );

  const emptyBinary = makeSyntheticPbxproj({ccacheBinary: ''});
  assert.throws(
    () => verifyPbxprojCcache(emptyBinary, {label: 'Pods.xcodeproj'}),
    /Debug, Release/,
  );
});

test('parseCcacheStats parses ccache 4.8+ Summary without conflating Primary storage hits', () => {
  const sample = `
Summary:
  Hits:             120 / 150 (80.00 %)
    Direct:         100 / 150 (66.67 %)
    Preprocessed:    20 /  50 (40.00 %)
  Misses:            30
    Direct:          50
    Preprocessed:    30
  Uncacheable:       12
Primary storage:
  Hits:             240 / 300 (80.00 %)
  Misses:            60
  Reads:            300
  Writes:            60
  Cache size (GiB): 0.42 / 2.00 (21.00 %)
`;

  const stats = parseCcacheStats(sample);
  assert.equal(stats.format, 'v4');
  assert.equal(stats.hits, 120);
  assert.equal(stats.directHits, 100);
  assert.equal(stats.preprocessedHits, 20);
  assert.equal(stats.misses, 30);
  assert.equal(stats.totalCacheable, 150);
  assert.equal(stats.hitRatePercent, 80);
  assert.equal(stats.uncacheable, 12);
  assert.equal(stats.cacheSizeLabel, '0.42 / 2.00 GiB');

  const line = formatCcacheSummaryLine(stats);
  assert.equal(
    line,
    '`80.0%` (120/150 hits (direct 100, preprocessed 20), 30 misses, 12 uncacheable, cache `0.42 / 2.00 GiB`)',
  );
  assert.ok(!line.includes('\n') && !line.includes('|'));
});

test('parseCcacheStats handles ccache 4.8+ cold build (0%) and zero-compilation states', () => {
  const cold = `
Summary:
  Hits:               0 / 150 ( 0.00 %)
    Direct:           0 / 150 ( 0.00 %)
    Preprocessed:     0 / 150 ( 0.00 %)
  Misses:           150
    Direct:         150
    Preprocessed:   150
Primary storage:
  Cache size (GiB): 0.35 / 2.00 (17.50 %)
`;
  const coldStats = parseCcacheStats(cold);
  assert.equal(coldStats.hits, 0);
  assert.equal(coldStats.misses, 150);
  assert.equal(coldStats.hitRatePercent, 0);
  assert.match(formatCcacheSummaryLine(coldStats), /^`0\.0%` \(0\/150 hits/);

  const zero = `
Summary:
  Hits:               0 /   0
    Direct:           0 /   0
    Preprocessed:     0 /   0
  Misses:             0
Primary storage:
  Cache size (GiB): 0.00 / 2.00 ( 0.00 %)
`;
  const zeroStats = parseCcacheStats(zero);
  assert.equal(zeroStats.totalCacheable, 0);
  assert.equal(formatCcacheSummaryLine(zeroStats), '`0 / 0` cacheable compilations, cache `0.00 / 2.00 GiB`');
});

test('parseCcacheStats parses ccache 4.4-4.7, ccache 3.x, TSV --print-stats, and unknown input', () => {
  const v44 = `
Cacheable calls:    90 / 100 (90.00%)
  Hits:             90 / 100 (90.00%)
    Direct:         85 / 100 (85.00%)
    Preprocessed:    5 /  15 (33.33%)
  Misses:           10 / 100 (10.00%)
Uncacheable calls:   4 / 104 ( 3.85%)
Local storage:
  Cache size (GB):  0.55 / 2.00 (27.50%)
`;
  const v44Stats = parseCcacheStats(v44);
  assert.equal(v44Stats.format, 'v4');
  assert.equal(v44Stats.hits, 90);
  assert.equal(v44Stats.misses, 10);
  assert.equal(v44Stats.cacheSizeLabel, '0.55 / 2.00 GB');

  const v3 = `
cache directory                     /Users/runner/.cache/ccache
cache hit (direct)                   75
cache hit (preprocessed)             15
cache miss                           10
cache size                         512.0 MB
max cache size                       2.0 GB
`;
  const v3Stats = parseCcacheStats(v3);
  assert.equal(v3Stats.format, 'v3');
  assert.equal(v3Stats.hits, 90);
  assert.equal(v3Stats.misses, 10);
  assert.equal(v3Stats.hitRatePercent, 90);
  assert.equal(v3Stats.cacheSizeLabel, '512.0 MB / 2.0 GB');

  const tsv = [
    'direct_cache_hit\t80',
    'preprocessed_cache_hit\t20',
    'cache_miss\t25',
    'cache_size_kibibyte\t524288',
    'max_cache_size_kibibyte\t2097152',
  ].join('\n');
  const tsvStats = parseCcacheStats(tsv);
  assert.equal(tsvStats.format, 'tsv');
  assert.equal(tsvStats.hits, 100);
  assert.equal(tsvStats.misses, 25);
  assert.equal(tsvStats.hitRatePercent, 80);
  assert.equal(tsvStats.cacheSizeLabel, '512.0 MiB / 2.00 GiB');

  const unknown = parseCcacheStats('ccache: command not found');
  assert.equal(unknown.format, 'unknown');
  assert.equal(formatCcacheSummaryLine(unknown), 'unavailable (see ccache -s log)');
});

test('CLI verify-pbxproj and summarize-stats work end-to-end', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-ccache-helper-test-'));
  try {
    const validPath = path.join(tmpDir, 'valid.pbxproj');
    const invalidPath = path.join(tmpDir, 'invalid.pbxproj');
    fs.writeFileSync(validPath, makeSyntheticPbxproj(), 'utf8');
    fs.writeFileSync(invalidPath, makeSyntheticPbxproj({includeReleaseCcache: false}), 'utf8');

    const okOut = execFileSync(process.execPath, [HELPER_SCRIPT, 'verify-pbxproj', '--pbxproj', validPath], {
      encoding: 'utf8',
    });
    const parsed = JSON.parse(okOut);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].verifiedConfigs.length, 2);

    const failRes = spawnSync(
      process.execPath,
      [HELPER_SCRIPT, 'verify-pbxproj', '--pbxproj', invalidPath],
      {encoding: 'utf8'},
    );
    assert.notEqual(failRes.status, 0);
    assert.match(failRes.stderr, /Release/);

    const sumOut = execFileSync(process.execPath, [HELPER_SCRIPT, 'summarize-stats'], {
      input: 'Summary:\n  Hits: 45 / 50 (90.00 %)\n  Misses: 5\nPrimary storage:\n  Cache size (GiB): 0.18 / 2.00 (9.00 %)\n',
      encoding: 'utf8',
    }).trim();
    assert.equal(sumOut, '`90.0%` (45/50 hits, 5 misses, cache `0.18 / 2.00 GiB`)');
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

test('ios-testflight.yml configures ccache + RN prebuilt caches safely without breaking release steps', () => {
  const yamlText = fs.readFileSync(WORKFLOW_PATH, 'utf8');

  // Parse YAML via system Ruby Psych parser when available (always present on macOS/GitHub runners).
  const rubyCheck = spawnSync(
    'ruby',
    [
      '-ryaml',
      '-rjson',
      '-e',
      'data = YAML.safe_load(File.read(ARGV[0]), aliases: true); puts JSON.generate(data)',
      WORKFLOW_PATH,
    ],
    {encoding: 'utf8'},
  );
  assert.equal(rubyCheck.status, 0, `YAML parse failed: ${rubyCheck.stderr}`);
  const workflow = JSON.parse(rubyCheck.stdout);
  const steps = workflow.jobs['ios-testflight'].steps;
  assert.ok(Array.isArray(steps) && steps.length >= 14);

  const findStepIdx = nameSubstring =>
    steps.findIndex(step => typeof step.name === 'string' && step.name.includes(nameSubstring));

  const cocoapodsCacheIdx = findStepIdx('Cache CocoaPods downloads');
  const rnPrebuiltCacheIdx = findStepIdx('Cache React Native prebuilt iOS artifacts');
  const ccacheCacheIdx = findStepIdx('Cache ccache compilation objects');
  const ccacheSetupIdx = findStepIdx('Setup ccache');
  const prebuildIdx = findStepIdx('Prebuild iOS native project and install Pods');
  const archiveIdx = findStepIdx('Archive & export iOS release build');
  const summaryIdx = findStepIdx('Write iOS TestFlight summary');
  const cleanupIdx = findStepIdx('Clean up temporary keychain');

  assert.ok(cocoapodsCacheIdx >= 0, 'Missing CocoaPods cache step');
  assert.ok(rnPrebuiltCacheIdx >= 0, 'Missing React Native prebuilt cache step');
  assert.ok(ccacheCacheIdx >= 0, 'Missing ccache cache step');
  assert.ok(ccacheSetupIdx >= 0, 'Missing ccache setup step');
  assert.ok(prebuildIdx > ccacheSetupIdx, 'ccache setup must run before prebuild');
  assert.ok(prebuildIdx > ccacheCacheIdx, 'ccache restore must run before prebuild');
  assert.ok(prebuildIdx > rnPrebuiltCacheIdx, 'RN prebuilt restore must run before prebuild');
  assert.ok(archiveIdx > prebuildIdx);
  assert.ok(summaryIdx > archiveIdx);
  assert.ok(cleanupIdx > summaryIdx);

  // Verify RN prebuilt cache path & key
  const rnCacheStep = steps[rnPrebuiltCacheIdx];
  assert.equal(rnCacheStep.uses, 'actions/cache@v4');
  assert.equal(rnCacheStep.with.path, '~/Library/Caches/ReactNative');
  assert.match(rnCacheStep.with.key, /hashFiles\('package-lock\.json'\)/);

  // Verify ccache actions/cache@v4 path, key (includes runner.os, xcode27, lock+app hash, run_id), restore-keys
  const ccacheCacheStep = steps[ccacheCacheIdx];
  assert.equal(ccacheCacheStep.uses, 'actions/cache@v4');
  assert.equal(ccacheCacheStep.with.path, '~/.cache/ccache');
  assert.match(ccacheCacheStep.with.key, /runner\.os/);
  assert.match(ccacheCacheStep.with.key, /xcode27/);
  assert.match(ccacheCacheStep.with.key, /hashFiles\('package-lock\.json', 'app\.json'\)/);
  assert.match(ccacheCacheStep.with.key, /github\.run_id/);
  assert.match(ccacheCacheStep.with['restore-keys'], /hashFiles\('package-lock\.json', 'app\.json'\)/);
  assert.match(ccacheCacheStep.with['restore-keys'], /ios-ccache-\$\{\{ runner\.os \}\}-xcode27-/);

  // Verify ccache setup exports required env vars (including CCACHE_BINARY for Xcode 27 SWBBuildService) and installs only when missing
  const setupRun = steps[ccacheSetupIdx].run;
  assert.match(setupRun, /command -v ccache/);
  assert.match(setupRun, /HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install ccache/);
  for (const envVar of [
    'USE_CCACHE=1',
    'CCACHE_BINARY=${CCACHE_BIN}',
    'CCACHE_DIR=',
    'CCACHE_BASEDIR=${CCACHE_BASEDIR_PATH}',
    'CCACHE_MAXSIZE=2G',
    'CCACHE_COMPRESS=true',
    'CCACHE_CONFIGPATH=',
  ]) {
    assert.ok(setupRun.includes(envVar), `Expected ${envVar} in ccache setup step`);
  }
  assert.match(setupRun, /export CCACHE_BINARY="\$\{CCACHE_BIN\}"/);
  assert.match(setupRun, /dirname "\$\{RUNNER_TEMP\}"/);
  assert.ok(setupRun.includes('GITHUB_ENV'));

  // Verify prebuild checks pbxproj ccache injection
  const prebuildRun = steps[prebuildIdx].run;
  assert.match(prebuildRun, /npx expo prebuild --platform ios --clean/);
  assert.match(prebuildRun, /scripts\/ios-ccache-helper\.mjs verify-pbxproj/);

  // Verify archive resets stats before build, prints stats after build, and outputs ccache_summary
  const archiveRun = steps[archiveIdx].run;
  const zeroIdx = archiveRun.indexOf('ccache -z');
  const archiveMatches = [...archiveRun.matchAll(/^\s*archive\s*\\$/gm)];
  assert.equal(archiveMatches.length, 2, 'Expected both signed and unsigned xcodebuild archive branches');
  const firstArchiveInvocationIdx = archiveRun.search(/xcodebuild\s+\\/);
  const lastArchiveCmdIdx = archiveMatches[archiveMatches.length - 1].index;
  const statsIdx = archiveRun.indexOf('ccache -s');
  assert.ok(
    zeroIdx >= 0 && firstArchiveInvocationIdx > zeroIdx,
    'ccache -z must run before xcodebuild archive',
  );
  assert.ok(
    statsIdx > lastArchiveCmdIdx && lastArchiveCmdIdx > firstArchiveInvocationIdx,
    'ccache -s must run after xcodebuild archive branches',
  );
  assert.match(archiveRun, /scripts\/ios-ccache-helper\.mjs summarize-stats/);
  assert.match(archiveRun, /ccache_summary=/);
  assert.ok(
    archiveRun.includes(
      '::warning::ccache recorded 0 cacheable compilations during xcodebuild archive; check CCACHE_BINARY forwarding.',
    ),
    'Expected 0 / 0 ccache warning in archive step',
  );

  // Validate bash syntax for every modified shell step using `bash -n`
  for (const idx of [ccacheSetupIdx, prebuildIdx, archiveIdx, summaryIdx, cleanupIdx]) {
    const bashCheck = spawnSync('bash', ['-n'], {
      input: steps[idx].run,
      encoding: 'utf8',
    });
    assert.equal(
      bashCheck.status,
      0,
      `bash -n failed for step "${steps[idx].name}": ${bashCheck.stderr}`,
    );
  }

  // Verify summary step consumes ccache_summary and writes to GITHUB_STEP_SUMMARY
  const summaryStep = steps[summaryIdx];
  assert.equal(summaryStep.env.CCACHE_SUMMARY, '${{ steps.archive.outputs.ccache_summary }}');
  assert.match(summaryStep.run, /Native Build Cache \(ccache\)/);
  assert.match(summaryStep.run, /GITHUB_STEP_SUMMARY/);

  // Verify cleanup step does NOT wipe ~/.cache/ccache, ~/Library/Caches/ReactNative, or CocoaPods cache
  const cleanupRun = steps[cleanupIdx].run;
  assert.ok(!cleanupRun.includes('.cache/ccache'), 'Cleanup step must not delete CCACHE_DIR');
  assert.ok(!cleanupRun.includes('Caches/ReactNative'), 'Cleanup step must not delete RN prebuilt cache');
  assert.ok(!cleanupRun.includes('Caches/CocoaPods'), 'Cleanup step must not delete CocoaPods cache');

  // Verify core release guardrails remain intact on macOS job and ASC wait is decoupled to ubuntu-latest
  assert.ok(findStepIdx('Validate release branch guard') >= 0);
  assert.ok(findStepIdx('Prepare Match certificate') >= 0);
  assert.ok(findStepIdx('Upload IPA to TestFlight via altool') >= 0);
  assert.equal(
    findStepIdx('Wait for ASC VALID'),
    -1,
    'ASC VALID wait must be offloaded from macOS xcode-27 job to downstream ubuntu-latest job',
  );
  assert.ok(workflow.jobs['ios-testflight'].outputs?.app_id);
  assert.ok(workflow.jobs['ios-testflight'].outputs?.build_number);

  const ascJob = workflow.jobs['ios-testflight-asc'];
  assert.ok(ascJob, 'Missing downstream ios-testflight-asc job');
  assert.equal(ascJob.needs, 'ios-testflight');
  assert.equal(ascJob['runs-on'], 'ubuntu-latest');
  assert.match(String(ascJob.if ?? ''), /inputs\.dry_run\s*!=\s*true/);
  const ascSteps = ascJob.steps;
  assert.ok(Array.isArray(ascSteps));
  const ascWaitStep = ascSteps.find(s => typeof s.name === 'string' && s.name.includes('Wait for ASC VALID'));
  const ascSummaryStep = ascSteps.find(s => typeof s.name === 'string' && s.name.includes('summary'));
  const ascCleanupStep = ascSteps.find(s => typeof s.name === 'string' && s.name.includes('Clean up'));
  assert.ok(ascWaitStep, 'Missing Wait for ASC VALID step in ios-testflight-asc');
  assert.ok(ascSummaryStep, 'Missing summary step in ios-testflight-asc');
  assert.ok(ascCleanupStep, 'Missing cleanup step in ios-testflight-asc');
  assert.equal(ascCleanupStep.if, 'always()');
  for (const step of [ascWaitStep, ascSummaryStep, ascCleanupStep]) {
    const bashCheck = spawnSync('bash', ['-n'], {
      input: step.run,
      encoding: 'utf8',
    });
    assert.equal(
      bashCheck.status,
      0,
      `bash -n failed for step "${step.name}": ${bashCheck.stderr}`,
    );
  }
  assert.match(yamlText, /dry_run/);
});
