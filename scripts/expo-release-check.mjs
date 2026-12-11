#!/usr/bin/env node

import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');
const PLATFORMS = ['ios', 'android'];
const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

const requireFromHere = createRequire(import.meta.url);

function loadOfficialDiffFingerprints(cwd = DEFAULT_REPO_ROOT) {
  const candidates = [cwd, DEFAULT_REPO_ROOT];
  for (const baseDir of candidates) {
    try {
      const req = createRequire(path.join(baseDir, 'package.json'));
      const mod = req('@expo/fingerprint');
      if (typeof mod?.diffFingerprints === 'function') {
        return mod.diffFingerprints;
      }
    } catch {
      // Try next candidate
    }
  }
  try {
    const mod = requireFromHere('@expo/fingerprint');
    if (typeof mod?.diffFingerprints === 'function') {
      return mod.diffFingerprints;
    }
  } catch {
    // Fallback below
  }
  return null;
}

/**
 * Parse an Android release tag such as `android-v0.1.0-b10` for monotonic sorting.
 */
export function parseAndroidTag(tag) {
  const match = /^android-v(\d+)\.(\d+)\.(\d+)-b(\d+)$/.exec(String(tag ?? '').trim());
  if (!match) {
    return null;
  }
  return {
    tag: String(tag).trim(),
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    build: Number.parseInt(match[4], 10),
  };
}

export function selectLatestAndroidTag(tags) {
  const parsed = [];
  for (const raw of tags ?? []) {
    const item = parseAndroidTag(raw);
    if (item) {
      parsed.push(item);
    }
  }
  if (parsed.length === 0) {
    return null;
  }
  parsed.sort((a, b) => {
    if (a.build !== b.build) return b.build - a.build;
    if (a.major !== b.major) return b.major - a.major;
    if (a.minor !== b.minor) return b.minor - a.minor;
    if (a.patch !== b.patch) return b.patch - a.patch;
    return b.tag.localeCompare(a.tag);
  });
  return parsed[0].tag;
}

/**
 * Parse and compare two SemVer 2.0.0 version strings.
 * Returns 1 if a > b, -1 if a < b, 0 if equal, or null if either input is not valid SemVer.
 */
export function parseSemver(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  const match = SEMVER_RE.exec(raw.trim());
  if (!match) {
    return null;
  }
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    return null;
  }

  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) {
      return pa[key] > pb[key] ? 1 : -1;
    }
  }

  const preA = pa.prerelease;
  const preB = pb.prerelease;
  if (preA.length === 0 && preB.length === 0) return 0;
  if (preA.length === 0) return 1;
  if (preB.length === 0) return -1;

  const len = Math.max(preA.length, preB.length);
  for (let i = 0; i < len; i += 1) {
    if (i >= preA.length) return -1;
    if (i >= preB.length) return 1;
    const idA = preA[i];
    const idB = preB[i];
    if (idA === idB) continue;
    const numA = /^\d+$/.test(idA);
    const numB = /^\d+$/.test(idB);
    if (numA && numB) {
      return Number.parseInt(idA, 10) > Number.parseInt(idB, 10) ? 1 : -1;
    }
    if (numA) return -1;
    if (numB) return 1;
    return idA > idB ? 1 : -1;
  }
  return 0;
}

export function isVersionBumped(baseVersion, headVersion) {
  const cmp = compareSemver(headVersion, baseVersion);
  return cmp !== null && cmp > 0;
}

function normalizeNodeModulesPath(filePath) {
  if (typeof filePath !== 'string') {
    return filePath;
  }
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.indexOf('node_modules/');
  return idx > 0 ? normalized.slice(idx) : normalized;
}

function normalizeFingerprintForDiff(fp) {
  if (!fp || typeof fp !== 'object' || !Array.isArray(fp.sources)) {
    return {hash: String(fp?.hash ?? ''), sources: []};
  }
  return {
    hash: String(fp.hash ?? ''),
    sources: fp.sources.map(source => {
      if (!source || typeof source !== 'object') {
        return source;
      }
      if (typeof source.filePath === 'string') {
        return {
          ...source,
          filePath: normalizeNodeModulesPath(source.filePath),
        };
      }
      return source;
    }),
  };
}

function describeSource(source) {
  if (!source || typeof source !== 'object') {
    return {
      type: 'unknown',
      target: 'unknown',
      reasons: [],
    };
  }
  const type = String(source.type ?? 'unknown');
  const target = String(source.id ?? source.filePath ?? 'unknown');
  const reasons = Array.isArray(source.reasons)
    ? Array.from(new Set(source.reasons.map(r => String(r)).filter(Boolean)))
    : [];
  return {type, target, reasons};
}

function fallbackDiffFingerprints(baseFp, headFp) {
  const keyOf = s => `${s?.type ?? 'unknown'}:${s?.id ?? s?.filePath ?? ''}`;
  const baseMap = new Map((baseFp.sources ?? []).map(s => [keyOf(s), s]));
  const headMap = new Map((headFp.sources ?? []).map(s => [keyOf(s), s]));
  const items = [];

  for (const [key, beforeSource] of baseMap.entries()) {
    const afterSource = headMap.get(key);
    if (!afterSource) {
      items.push({op: 'removed', removedSource: beforeSource});
    } else if (beforeSource.hash !== afterSource.hash) {
      items.push({op: 'changed', beforeSource, afterSource});
    }
  }
  for (const [key, addedSource] of headMap.entries()) {
    if (!baseMap.has(key)) {
      items.push({op: 'added', addedSource});
    }
  }
  return items;
}

/**
 * Summarize official `@expo/fingerprint` source differences for one platform.
 */
export function summarizePlatformFingerprintDiff(platform, baseFp, headFp, options = {}) {
  const baseHash = String(baseFp?.hash ?? '').trim();
  const headHash = String(headFp?.hash ?? '').trim();
  if (!baseHash || !headHash || baseHash === headHash) {
    return [];
  }

  const normalizedBase = normalizeFingerprintForDiff(baseFp);
  const normalizedHead = normalizeFingerprintForDiff(headFp);
  const diffFn = options.diffFingerprints ?? loadOfficialDiffFingerprints(options.cwd) ?? fallbackDiffFingerprints;
  const rawDiff = diffFn(normalizedBase, normalizedHead);

  if (!Array.isArray(rawDiff) || rawDiff.length === 0) {
    return [
      {
        platform,
        op: 'changed',
        type: 'fingerprint',
        target: `${platform} hash`,
        reasons: ['fingerprint'],
        summary: `[${platform}] fingerprint hash changed (${baseHash.slice(0, 10)} -> ${headHash.slice(0, 10)})`,
      },
    ];
  }

  return rawDiff.map(item => {
    const op = String(item?.op ?? 'changed');
    const source =
      op === 'added'
        ? item.addedSource
        : op === 'removed'
          ? item.removedSource
          : (item.afterSource ?? item.beforeSource);
    const {type, target, reasons} = describeSource(source);
    const reasonSuffix = reasons.length > 0 ? ` (${reasons.join(', ')})` : '';
    return {
      platform,
      op,
      type,
      target,
      reasons,
      summary: `[${platform}] ${op} ${type}:${target}${reasonSuffix}`,
    };
  });
}

/**
 * Pure release routing & guard evaluator built solely on official fingerprint & runtimeVersion outputs.
 */
export function evaluateReleaseDecision({
  mode = 'detect',
  requestedMode = 'auto',
  baseRef,
  headRef = 'HEAD',
  baseVersion = null,
  headVersion = null,
  baseRuntimeVersion = null,
  headRuntimeVersion,
  iosBaseFingerprint,
  iosHeadFingerprint,
  androidBaseFingerprint,
  androidHeadFingerprint,
  allowNativeChanges = false,
  allowSameVersionNative = false,
  diffFingerprints = undefined,
  cwd = DEFAULT_REPO_ROOT,
}) {
  const iosBaseHash = String(iosBaseFingerprint?.hash ?? '').trim();
  const iosHeadHash = String(iosHeadFingerprint?.hash ?? '').trim();
  const androidBaseHash = String(androidBaseFingerprint?.hash ?? '').trim();
  const androidHeadHash = String(androidHeadFingerprint?.hash ?? '').trim();

  if (!iosBaseHash || !iosHeadHash || !androidBaseHash || !androidHeadHash) {
    throw new Error('Missing official fingerprint hashes for iOS or Android.');
  }

  const cleanHeadRuntime =
    typeof headRuntimeVersion === 'string' && headRuntimeVersion.trim()
      ? headRuntimeVersion.trim()
      : null;
  if (!cleanHeadRuntime) {
    throw new Error('Missing resolved runtimeVersion for head.');
  }

  const cleanBaseRuntime =
    typeof baseRuntimeVersion === 'string' && baseRuntimeVersion.trim()
      ? baseRuntimeVersion.trim()
      : null;

  const iosFingerprintChanged = iosBaseHash !== iosHeadHash;
  const androidFingerprintChanged = androidBaseHash !== androidHeadHash;
  const fingerprintChanged = iosFingerprintChanged || androidFingerprintChanged;
  const runtimeVersionChanged = Boolean(
    cleanBaseRuntime && cleanBaseRuntime !== cleanHeadRuntime,
  );
  const requiresNative = fingerprintChanged || runtimeVersionChanged;
  const versionBumped = isVersionBumped(baseVersion, headVersion);
  const recommendedTarget = requiresNative ? 'native' : 'ota';

  const changedSources = [
    ...summarizePlatformFingerprintDiff('ios', iosBaseFingerprint, iosHeadFingerprint, {
      diffFingerprints,
      cwd,
    }),
    ...summarizePlatformFingerprintDiff('android', androidBaseFingerprint, androidHeadFingerprint, {
      diffFingerprints,
      cwd,
    }),
  ];

  const reasons = changedSources.map(item => item.summary);
  if (runtimeVersionChanged) {
    reasons.push(
      `[runtimeVersion] resolved runtimeVersion changed (${cleanBaseRuntime} -> ${cleanHeadRuntime})`,
    );
  }

  let target = recommendedTarget;
  let blocked = false;
  let bypassed = false;
  let blockReason = null;

  if (mode === 'ota-guard') {
    target = 'ota';
    if (requiresNative) {
      if (allowNativeChanges) {
        bypassed = true;
      } else {
        blocked = true;
        blockReason = 'native-changes-detected';
      }
    }
  } else if (mode === 'detect') {
    if (requestedMode === 'ota') {
      target = 'ota';
      if (requiresNative) {
        if (allowNativeChanges) {
          bypassed = true;
        } else {
          blocked = true;
          blockReason = 'native-changes-in-ota-mode';
        }
      }
    } else if (requestedMode === 'native') {
      target = 'native';
    } else if (requestedMode === 'auto') {
      target = recommendedTarget;
    } else {
      throw new Error(`Unsupported requestedMode "${requestedMode}". Expected auto, ota, or native.`);
    }

    if (
      !blocked &&
      target === 'native' &&
      fingerprintChanged &&
      !versionBumped &&
      !allowSameVersionNative
    ) {
      blocked = true;
      blockReason = 'version-not-bumped';
    }
  } else {
    throw new Error(`Unsupported mode "${mode}". Expected "detect" or "ota-guard".`);
  }

  return {
    ok: !blocked,
    blocked,
    bypassed,
    blockReason,
    mode,
    requestedMode,
    baseRef,
    headRef,
    target,
    recommendedTarget,
    fingerprintChanged,
    iosFingerprintChanged,
    androidFingerprintChanged,
    iosBaseHash,
    iosHeadHash,
    androidBaseHash,
    androidHeadHash,
    runtimeVersion: cleanHeadRuntime,
    baseRuntimeVersion: cleanBaseRuntime,
    runtimeVersionChanged,
    baseVersion: typeof baseVersion === 'string' && baseVersion.trim() ? baseVersion.trim() : null,
    headVersion: typeof headVersion === 'string' && headVersion.trim() ? headVersion.trim() : null,
    versionBumped,
    reasons,
    changedSources,
  };
}

function runGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function readAppVersion(dir) {
  const fullPath = path.join(dir, 'app.json');
  if (!fs.existsSync(fullPath)) {
    return null;
  }
  const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  const version = parsed?.expo?.version;
  return typeof version === 'string' && version.trim() ? version.trim() : null;
}

function readFallbackRuntimeVersionFromAppJson(dir) {
  const fullPath = path.join(dir, 'app.json');
  if (!fs.existsSync(fullPath)) {
    return null;
  }
  const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  const rv = parsed?.expo?.runtimeVersion;
  if (typeof rv === 'string' && rv.trim()) {
    return rv.trim();
  }
  if (rv && typeof rv === 'object' && rv.policy === 'appVersion') {
    const version = parsed?.expo?.version;
    return typeof version === 'string' && version.trim() ? version.trim() : null;
  }
  return null;
}

function fileSha256(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function resolveExpoUpdatesCli(cwd) {
  const localBin = path.join(
    cwd,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'expo-updates.cmd' : 'expo-updates',
  );
  if (fs.existsSync(localBin)) {
    return {cmd: localBin, prefixArgs: []};
  }
  return {cmd: 'npx', prefixArgs: ['--no-install', 'expo-updates']};
}

function parseTrailingJson(stdout, contextLabel) {
  const trimmed = String(stdout ?? '').trim();
  if (!trimmed) {
    throw new Error(`Empty output from ${contextLabel}`);
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error(`Failed to parse JSON output from ${contextLabel}: ${trimmed.slice(0, 300)}`);
  }
}

export function generateOfficialFingerprint(projectDir, platform) {
  const {cmd, prefixArgs} = resolveExpoUpdatesCli(projectDir);
  const stdout = execFileSync(
    cmd,
    [...prefixArgs, 'fingerprint:generate', '--platform', platform],
    {
      cwd: projectDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  const parsed = parseTrailingJson(stdout, `expo-updates fingerprint:generate --platform ${platform}`);
  if (!parsed || typeof parsed.hash !== 'string' || !parsed.hash.trim()) {
    throw new Error(`Invalid fingerprint JSON returned for ${platform} in ${projectDir}`);
  }
  return parsed;
}

export function resolveOfficialRuntimeVersion(projectDir, platform) {
  const {cmd, prefixArgs} = resolveExpoUpdatesCli(projectDir);
  const stdout = execFileSync(
    cmd,
    [...prefixArgs, 'runtimeversion:resolve', '--platform', platform],
    {
      cwd: projectDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 8 * 1024 * 1024,
    },
  );
  const parsed = parseTrailingJson(stdout, `expo-updates runtimeversion:resolve --platform ${platform}`);
  const runtimeVersion =
    typeof parsed?.runtimeVersion === 'string' && parsed.runtimeVersion.trim()
      ? parsed.runtimeVersion.trim()
      : null;
  if (!runtimeVersion) {
    throw new Error(`Unable to resolve runtimeVersion for ${platform} in ${projectDir}`);
  }
  return runtimeVersion;
}

export function resolveUnifiedRuntimeVersion(projectDir) {
  const iosRuntime = resolveOfficialRuntimeVersion(projectDir, 'ios');
  const androidRuntime = resolveOfficialRuntimeVersion(projectDir, 'android');
  if (iosRuntime !== androidRuntime) {
    throw new Error(
      `Resolved runtimeVersion mismatch between platforms: ios="${iosRuntime}", android="${androidRuntime}".`,
    );
  }
  return iosRuntime;
}

export function discoverBaseRef(cwd, explicitBaseRef = null) {
  if (explicitBaseRef && explicitBaseRef.trim()) {
    const trimmed = explicitBaseRef.trim();
    runGit(['rev-parse', '--verify', `${trimmed}^{commit}`], cwd);
    return trimmed;
  }

  const tagsOutput = runGit(['tag', '-l', 'android-v*'], cwd);
  const tags = tagsOutput
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  const latestAndroidTag = selectLatestAndroidTag(tags);
  if (latestAndroidTag) {
    return latestAndroidTag;
  }

  throw new Error(
    'Could not locate any baseline "android-v*" git tag. Fetch tags (git fetch --tags) or pass --base-ref <ref>.',
  );
}

function prepareWorktreeNodeModules(sourceCwd, worktreeDir) {
  const targetNodeModules = path.join(worktreeDir, 'node_modules');
  if (fs.existsSync(targetNodeModules)) {
    return;
  }

  const sourceNodeModules = path.join(sourceCwd, 'node_modules');
  const sourceLockHash = fileSha256(path.join(sourceCwd, 'package-lock.json'));
  const targetLockHash = fileSha256(path.join(worktreeDir, 'package-lock.json'));

  const canReuseNodeModules =
    fs.existsSync(sourceNodeModules) &&
    ((sourceLockHash && targetLockHash && sourceLockHash === targetLockHash) ||
      (!sourceLockHash && !targetLockHash));

  if (canReuseNodeModules) {
    const realSourceNodeModules = fs.realpathSync(sourceNodeModules);
    fs.symlinkSync(realSourceNodeModules, targetNodeModules, 'dir');
    return;
  }

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npmArgs = targetLockHash
    ? ['ci', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund']
    : ['install', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund'];
  execFileSync(npmCmd, npmArgs, {
    cwd: worktreeDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 32 * 1024 * 1024,
  });
}

function withDetachedWorktree(repoCwd, ref, fn) {
  const tmpParent = fs.mkdtempSync(path.join(os.tmpdir(), 'expo-release-check-'));
  const worktreeDir = path.join(tmpParent, 'wt');
  try {
    runGit(['worktree', 'add', '--detach', worktreeDir, ref], repoCwd);
    prepareWorktreeNodeModules(repoCwd, worktreeDir);
    return fn(worktreeDir);
  } finally {
    try {
      runGit(['worktree', 'remove', '--force', worktreeDir], repoCwd);
    } catch {
      // Best-effort git metadata cleanup
    }
    try {
      fs.rmSync(tmpParent, {recursive: true, force: true});
    } catch {
      // Best-effort temp directory cleanup
    }
    try {
      runGit(['worktree', 'prune'], repoCwd);
    } catch {
      // Ignore prune failures
    }
  }
}

export function runReleaseCheckOnRepo({
  cwd = DEFAULT_REPO_ROOT,
  mode = 'detect',
  requestedMode = 'auto',
  baseRef = null,
  headRef = 'HEAD',
  allowNativeChanges = false,
  allowSameVersionNative = false,
}) {
  const resolvedBaseRef = discoverBaseRef(cwd, baseRef);
  runGit(['rev-parse', '--verify', `${headRef}^{commit}`], cwd);

  const inspectProject = (projectDir, {allowFallbackRuntime = false} = {}) => {
    const fingerprints = {};
    for (const platform of PLATFORMS) {
      fingerprints[platform] = generateOfficialFingerprint(projectDir, platform);
    }
    let runtimeVersion = null;
    try {
      runtimeVersion = resolveUnifiedRuntimeVersion(projectDir);
    } catch (error) {
      if (!allowFallbackRuntime) {
        throw error;
      }
      runtimeVersion = readFallbackRuntimeVersionFromAppJson(projectDir);
    }
    return {
      fingerprints,
      runtimeVersion,
      version: readAppVersion(projectDir),
    };
  };

  const headInfo =
    headRef === 'HEAD'
      ? inspectProject(cwd)
      : withDetachedWorktree(cwd, headRef, worktreeDir => inspectProject(worktreeDir));

  const baseInfo = withDetachedWorktree(cwd, resolvedBaseRef, worktreeDir =>
    inspectProject(worktreeDir, {allowFallbackRuntime: true}),
  );

  return evaluateReleaseDecision({
    mode,
    requestedMode,
    baseRef: resolvedBaseRef,
    headRef,
    baseVersion: baseInfo.version,
    headVersion: headInfo.version,
    baseRuntimeVersion: baseInfo.runtimeVersion,
    headRuntimeVersion: headInfo.runtimeVersion,
    iosBaseFingerprint: baseInfo.fingerprints.ios,
    iosHeadFingerprint: headInfo.fingerprints.ios,
    androidBaseFingerprint: baseInfo.fingerprints.android,
    androidHeadFingerprint: headInfo.fingerprints.android,
    allowNativeChanges,
    allowSameVersionNative,
    cwd,
  });
}

export function parseCliArgs(argv) {
  const args = {
    mode: 'detect',
    requestedMode: 'auto',
    baseRef: null,
    headRef: 'HEAD',
    allowNativeChanges: false,
    allowSameVersionNative: false,
    json: false,
    githubOutput: null,
    cwd: DEFAULT_REPO_ROOT,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--mode') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing value for --mode');
      }
      if (value !== 'detect' && value !== 'ota-guard') {
        throw new Error(`Invalid --mode "${value}". Expected "detect" or "ota-guard".`);
      }
      args.mode = value;
      i += 1;
    } else if (token === '--requested-mode') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing value for --requested-mode');
      }
      if (value !== 'auto' && value !== 'ota' && value !== 'native') {
        throw new Error(`Invalid --requested-mode "${value}". Expected "auto", "ota", or "native".`);
      }
      args.requestedMode = value;
      i += 1;
    } else if (token === '--base-ref') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing value for --base-ref');
      }
      args.baseRef = value;
      i += 1;
    } else if (token === '--head-ref') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing value for --head-ref');
      }
      args.headRef = value;
      i += 1;
    } else if (token === '--cwd') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing value for --cwd');
      }
      args.cwd = path.resolve(value);
      i += 1;
    } else if (token === '--github-output') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing value for --github-output');
      }
      args.githubOutput = value;
      i += 1;
    } else if (token === '--allow-native-changes') {
      args.allowNativeChanges = true;
    } else if (token === '--allow-same-version-native') {
      args.allowSameVersionNative = true;
    } else if (token === '--json') {
      args.json = true;
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  return args;
}

export function formatGithubOutputs(result) {
  const escapeSingleLine = value => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  const pairs = [
    ['ok', String(Boolean(result.ok))],
    ['blocked', String(Boolean(result.blocked))],
    ['bypassed', String(Boolean(result.bypassed))],
    ['block_reason', escapeSingleLine(result.blockReason ?? '')],
    ['target', escapeSingleLine(result.target)],
    ['recommended_target', escapeSingleLine(result.recommendedTarget)],
    ['base_ref', escapeSingleLine(result.baseRef)],
    ['runtime_version', escapeSingleLine(result.runtimeVersion)],
    ['base_runtime_version', escapeSingleLine(result.baseRuntimeVersion ?? '')],
    ['runtime_version_changed', String(Boolean(result.runtimeVersionChanged))],
    ['fingerprint_changed', String(Boolean(result.fingerprintChanged))],
    ['ios_fingerprint_changed', String(Boolean(result.iosFingerprintChanged))],
    ['android_fingerprint_changed', String(Boolean(result.androidFingerprintChanged))],
    ['ios_base_hash', escapeSingleLine(result.iosBaseHash)],
    ['ios_head_hash', escapeSingleLine(result.iosHeadHash)],
    ['android_base_hash', escapeSingleLine(result.androidBaseHash)],
    ['android_head_hash', escapeSingleLine(result.androidHeadHash)],
    ['base_version', escapeSingleLine(result.baseVersion ?? '')],
    ['head_version', escapeSingleLine(result.headVersion ?? '')],
    ['version_bumped', String(Boolean(result.versionBumped))],
    ['reason_count', String((result.reasons ?? []).length)],
    ['reasons_summary', escapeSingleLine((result.reasons ?? []).slice(0, 6).join('; '))],
  ];
  return `${pairs.map(([k, v]) => `${k}=${v}`).join('\n')}\n`;
}

function formatHumanReport(result) {
  const lines = [];
  lines.push(
    `[expo-release-check] Mode=${result.mode} (requested=${result.requestedMode}) | Baseline: ${result.baseRef} -> ${result.headRef}`,
  );
  lines.push(
    `[expo-release-check] Version: ${result.baseVersion ?? 'unknown'} -> ${result.headVersion ?? 'unknown'} (bumped=${result.versionBumped}) | RuntimeVersion: ${result.baseRuntimeVersion ?? 'unknown'} -> ${result.runtimeVersion}`,
  );
  lines.push(
    `[expo-release-check] Official Fingerprint (iOS): ${result.iosBaseHash.slice(0, 12)} -> ${result.iosHeadHash.slice(0, 12)} (${result.iosFingerprintChanged ? 'CHANGED' : 'same'})`,
  );
  lines.push(
    `[expo-release-check] Official Fingerprint (Android): ${result.androidBaseHash.slice(0, 12)} -> ${result.androidHeadHash.slice(0, 12)} (${result.androidFingerprintChanged ? 'CHANGED' : 'same'})`,
  );

  if (result.reasons.length > 0) {
    lines.push(`[expo-release-check] Official diff reasons (${result.reasons.length}):`);
    for (const reason of result.reasons) {
      lines.push(`  - ${reason}`);
    }
  }

  if (result.blocked) {
    if (result.blockReason === 'version-not-bumped') {
      lines.push(
        `[expo-release-check] BLOCKED: Official native fingerprint changed since ${result.baseRef}, but app.json expo.version is still "${result.headVersion}" (baseline "${result.baseVersion}").`,
      );
      lines.push(
        '[expo-release-check] Action required: Bump expo.version in app.json before releasing a new native base (policy: appVersion), or pass --allow-same-version-native / allow_same_version_native=true for an emergency rebuild.',
      );
    } else if (result.blockReason === 'native-changes-in-ota-mode') {
      lines.push(
        '[expo-release-check] BLOCKED: Mode "ota" was explicitly requested, but official native fingerprint or runtimeVersion changed.',
      );
      lines.push(
        '[expo-release-check] Action required: Re-run Release with mode="auto" or mode="native" to publish updated Android & iOS native bases.',
      );
    } else {
      lines.push(
        '[expo-release-check] BLOCKED: Official native fingerprint or runtimeVersion changed since last native release; OTA update is not safe.',
      );
      lines.push(
        '[expo-release-check] Action required: Run the unified Release workflow (or Android Release & iOS TestFlight), or re-run with --allow-native-changes only if verified safe.',
      );
    }
  } else if (result.bypassed) {
    lines.push(
      '[expo-release-check] WARN (BYPASSED): Proceeding despite official native fingerprint/runtime changes because --allow-native-changes was explicitly passed.',
    );
  } else {
    lines.push(
      `[expo-release-check] PASS: Recommended target="${result.recommendedTarget}", selected target="${result.target}".`,
    );
  }

  return lines.join('\n');
}

function printHelp() {
  console.log(`Usage: node scripts/expo-release-check.mjs [options]

Options:
  --mode <detect|ota-guard>          Evaluation mode (default: detect)
  --requested-mode <auto|ota|native> Requested release mode in detect mode (default: auto)
  --base-ref <ref>                   Override baseline git ref (defaults to latest android-v* tag)
  --head-ref <ref>                   Target git ref to inspect (default: HEAD / working tree)
  --cwd <dir>                        Repository working directory
  --allow-native-changes             Warn instead of blocking in ota-guard / ota mode
  --allow-same-version-native        Allow native release even if expo.version was not bumped
  --github-output <path>             Append key=value outputs to the given GitHub Output file
  --json                             Output structured JSON report
  -h, --help                         Show this help message
`);
}

function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const result = runReleaseCheckOnRepo({
    cwd: args.cwd,
    mode: args.mode,
    requestedMode: args.requestedMode,
    baseRef: args.baseRef,
    headRef: args.headRef,
    allowNativeChanges: args.allowNativeChanges,
    allowSameVersionNative: args.allowSameVersionNative,
  });

  if (args.githubOutput) {
    fs.appendFileSync(args.githubOutput, formatGithubOutputs(result), 'utf8');
  }

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const report = formatHumanReport(result);
    if (result.blocked) {
      console.error(report);
    } else {
      console.log(report);
    }
  }

  if (result.blocked) {
    process.exitCode = 1;
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  try {
    main();
  } catch (error) {
    console.error(
      `[expo-release-check] ERROR: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(2);
  }
}
