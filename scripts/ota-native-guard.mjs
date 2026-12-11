#!/usr/bin/env node

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');

export const NATIVE_PATH_PREFIXES = [
  'plugins/',
  'modules/',
  'ios/',
  'android/',
];

export const DEFAULT_NATIVE_ASSET_PATHS = new Set([
  'assets/images/icon.png',
  'assets/images/splash-icon.png',
  'assets/images/android-icon-foreground.png',
  'assets/images/android-icon-background.png',
  'assets/images/android-icon-monochrome.png',
]);

export const APP_JSON_NATIVE_EXPO_KEYS = [
  'name',
  'slug',
  'owner',
  'orientation',
  'icon',
  'scheme',
  'userInterfaceStyle',
  'splash',
  'ios',
  'android',
  'plugins',
  'runtimeVersion',
  'updates',
];

const KNOWN_PURE_JS_PACKAGES = new Set([
  'react',
  'react-dom',
  'react-native-web',
  'i18next',
  'react-i18next',
  'zustand',
  'lucide-react-native',
  'sf-symbols-typescript',
]);

const NATIVE_DEP_PREFIXES = [
  'expo-',
  'react-native-',
  '@react-native/',
  '@react-native-community/',
  '@shopify/flash-list',
];

const EXACT_NATIVE_DEPS = new Set([
  'expo',
  'react-native',
]);

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(item => stableStringify(item)).join(',')}]`;
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function normalizeRepoPath(rawPath) {
  return String(rawPath ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

/**
 * Parse an Android release tag such as `android-v0.1.0-b9` for monotonic sorting.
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
 * Extract icon/splash image paths declared in app.json so edits to those assets
 * are always treated as native-layer changes.
 */
export function extractNativeAssetPathsFromAppJson(appJson) {
  const paths = new Set(DEFAULT_NATIVE_ASSET_PATHS);
  const expo = isPlainObject(appJson?.expo) ? appJson.expo : null;
  if (!expo) {
    return paths;
  }

  const addIfString = candidate => {
    if (typeof candidate === 'string' && candidate.trim()) {
      paths.add(normalizeRepoPath(candidate));
    }
  };

  addIfString(expo.icon);
  addIfString(expo.splash?.image);
  addIfString(expo.ios?.icon);
  addIfString(expo.android?.icon);
  addIfString(expo.android?.adaptiveIcon?.foregroundImage);
  addIfString(expo.android?.adaptiveIcon?.backgroundImage);
  addIfString(expo.android?.adaptiveIcon?.monochromeImage);

  if (Array.isArray(expo.plugins)) {
    for (const pluginEntry of expo.plugins) {
      if (Array.isArray(pluginEntry) && pluginEntry.length >= 2 && isPlainObject(pluginEntry[1])) {
        const pluginName = String(pluginEntry[0] ?? '');
        const pluginOptions = pluginEntry[1];
        if (pluginName === 'expo-splash-screen') {
          addIfString(pluginOptions.image);
          addIfString(pluginOptions.dark?.image);
        }
      }
    }
  }

  return paths;
}

/**
 * Classify whether a changed repository path directly affects the native binary layer.
 */
export function classifyNativePath(filePath, nativeAssetPaths = DEFAULT_NATIVE_ASSET_PATHS) {
  const normalized = normalizeRepoPath(filePath);
  if (!normalized) {
    return null;
  }

  for (const prefix of NATIVE_PATH_PREFIXES) {
    if (normalized === prefix.slice(0, -1) || normalized.startsWith(prefix)) {
      return {
        category: 'native-path',
        path: normalized,
        reason: `touches native directory "${prefix}"`,
      };
    }
  }

  if (nativeAssetPaths.has(normalized)) {
    return {
      category: 'native-asset',
      path: normalized,
      reason: 'modifies native app icon or splash screen asset',
    };
  }

  return null;
}

/**
 * Compare native-critical fields in `app.json` between baseline and head.
 */
export function diffAppJsonNativeFields(baseAppJson, headAppJson) {
  const baseExpo = isPlainObject(baseAppJson?.expo) ? baseAppJson.expo : {};
  const headExpo = isPlainObject(headAppJson?.expo) ? headAppJson.expo : {};
  const violations = [];

  for (const key of APP_JSON_NATIVE_EXPO_KEYS) {
    const baseVal = baseExpo[key];
    const headVal = headExpo[key];
    if (stableStringify(baseVal) !== stableStringify(headVal)) {
      violations.push({
        category: 'app-json',
        path: 'app.json',
        field: `expo.${key}`,
        reason: `app.json native field "expo.${key}" changed`,
      });
    }
  }

  const baseEasProjectId = baseExpo.extra?.eas?.projectId;
  const headEasProjectId = headExpo.extra?.eas?.projectId;
  if (stableStringify(baseEasProjectId) !== stableStringify(headEasProjectId)) {
    violations.push({
      category: 'app-json',
      path: 'app.json',
      field: 'expo.extra.eas.projectId',
      reason: 'app.json native field "expo.extra.eas.projectId" changed',
    });
  }

  return violations;
}

/**
 * Determine whether a package in `package.json#dependencies` includes native iOS/Android code.
 */
export function isNativeDependencyName(pkgName, options = {}) {
  const name = String(pkgName ?? '').trim();
  if (!name) {
    return false;
  }
  if (KNOWN_PURE_JS_PACKAGES.has(name)) {
    return false;
  }
  if (EXACT_NATIVE_DEPS.has(name)) {
    return true;
  }
  if (NATIVE_DEP_PREFIXES.some(prefix => name.startsWith(prefix))) {
    return true;
  }

  const nodeModulesDir = options.nodeModulesDir;
  if (nodeModulesDir) {
    const pkgDir = path.join(nodeModulesDir, ...name.split('/'));
    if (
      fs.existsSync(path.join(pkgDir, 'expo-module.config.json')) ||
      fs.existsSync(path.join(pkgDir, 'react-native.config.js')) ||
      fs.existsSync(path.join(pkgDir, 'android')) ||
      fs.existsSync(path.join(pkgDir, 'ios'))
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Compare native module dependency additions, removals, or version changes in `package.json`.
 */
export function diffPackageJsonNativeDeps(basePkgJson, headPkgJson, options = {}) {
  const baseDeps = isPlainObject(basePkgJson?.dependencies) ? basePkgJson.dependencies : {};
  const headDeps = isPlainObject(headPkgJson?.dependencies) ? headPkgJson.dependencies : {};
  const allNames = Array.from(new Set([...Object.keys(baseDeps), ...Object.keys(headDeps)])).sort();
  const violations = [];

  for (const name of allNames) {
    const prev = typeof baseDeps[name] === 'string' ? baseDeps[name] : null;
    const next = typeof headDeps[name] === 'string' ? headDeps[name] : null;
    if (prev === next) {
      continue;
    }
    if (!isNativeDependencyName(name, options)) {
      continue;
    }
    const changeType = prev === null ? 'added' : next === null ? 'removed' : 'updated';
    const detail =
      changeType === 'added'
        ? `added native dependency "${name}" (${next})`
        : changeType === 'removed'
          ? `removed native dependency "${name}" (${prev})`
          : `changed native dependency "${name}" (${prev} -> ${next})`;
    violations.push({
      category: 'package-json',
      path: 'package.json',
      dependency: name,
      changeType,
      previousVersion: prev,
      nextVersion: next,
      reason: detail,
    });
  }

  return violations;
}

/**
 * Pure top-level evaluator combining changed paths, app.json diff, and package.json diff.
 */
export function evaluateNativeGuard({
  changedFiles,
  baseAppJson,
  headAppJson,
  basePackageJson,
  headPackageJson,
  allowNativeChanges = false,
  nodeModulesDir = null,
}) {
  const normalizedFiles = Array.from(
    new Set((changedFiles ?? []).map(normalizeRepoPath).filter(Boolean)),
  ).sort();

  const nativeAssetPaths = new Set([
    ...extractNativeAssetPathsFromAppJson(baseAppJson),
    ...extractNativeAssetPathsFromAppJson(headAppJson),
  ]);

  const violations = [];

  for (const filePath of normalizedFiles) {
    const pathViolation = classifyNativePath(filePath, nativeAssetPaths);
    if (pathViolation) {
      violations.push(pathViolation);
    }
  }

  if (normalizedFiles.includes('app.json')) {
    violations.push(...diffAppJsonNativeFields(baseAppJson, headAppJson));
  }

  if (normalizedFiles.includes('package.json')) {
    violations.push(
      ...diffPackageJsonNativeDeps(basePackageJson, headPackageJson, {nodeModulesDir}),
    );
  }

  const hasNativeChanges = violations.length > 0;
  const blocked = hasNativeChanges && !allowNativeChanges;

  return {
    ok: !blocked,
    blocked,
    bypassed: hasNativeChanges && Boolean(allowNativeChanges),
    hasNativeChanges,
    changedFileCount: normalizedFiles.length,
    violations,
  };
}

function runGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function readJsonAtRef(ref, repoRelPath, cwd) {
  try {
    const raw = runGit(['show', `${ref}:${repoRelPath}`], cwd);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function readWorkingTreeJson(repoRelPath, cwd) {
  const fullPath = path.join(cwd, repoRelPath);
  if (!fs.existsSync(fullPath)) {
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  } catch {
    return null;
  }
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

export function parseCliArgs(argv) {
  const args = {
    baseRef: null,
    headRef: 'HEAD',
    allowNativeChanges: false,
    json: false,
    cwd: DEFAULT_REPO_ROOT,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--base-ref') {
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
    } else if (token === '--allow-native-changes') {
      args.allowNativeChanges = true;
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

export function runNativeGuardOnRepo({
  cwd = DEFAULT_REPO_ROOT,
  baseRef = null,
  headRef = 'HEAD',
  allowNativeChanges = false,
}) {
  const resolvedBaseRef = discoverBaseRef(cwd, baseRef);
  runGit(['rev-parse', '--verify', `${headRef}^{commit}`], cwd);

  const diffOutput = runGit(
    ['diff', '--name-only', `${resolvedBaseRef}..${headRef}`],
    cwd,
  );
  const changedFiles = diffOutput
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  const baseAppJson = readJsonAtRef(resolvedBaseRef, 'app.json', cwd);
  const headAppJson =
    headRef === 'HEAD'
      ? (readJsonAtRef('HEAD', 'app.json', cwd) ?? readWorkingTreeJson('app.json', cwd))
      : readJsonAtRef(headRef, 'app.json', cwd);

  const basePackageJson = readJsonAtRef(resolvedBaseRef, 'package.json', cwd);
  const headPackageJson =
    headRef === 'HEAD'
      ? (readJsonAtRef('HEAD', 'package.json', cwd) ?? readWorkingTreeJson('package.json', cwd))
      : readJsonAtRef(headRef, 'package.json', cwd);

  const nodeModulesDir = path.join(cwd, 'node_modules');
  const evaluation = evaluateNativeGuard({
    changedFiles,
    baseAppJson,
    headAppJson,
    basePackageJson,
    headPackageJson,
    allowNativeChanges,
    nodeModulesDir: fs.existsSync(nodeModulesDir) ? nodeModulesDir : null,
  });

  return {
    baseRef: resolvedBaseRef,
    headRef,
    ...evaluation,
  };
}

function formatHumanReport(result) {
  const lines = [];
  lines.push(
    `[ota-native-guard] Baseline: ${result.baseRef} -> ${result.headRef} (${result.changedFileCount} changed files)`,
  );

  if (!result.hasNativeChanges) {
    lines.push('[ota-native-guard] PASS: No native-layer changes detected. Safe for EAS OTA update.');
    return lines.join('\n');
  }

  const prefix = result.bypassed ? 'WARN (BYPASSED)' : 'BLOCKED';
  lines.push(
    `[ota-native-guard] ${prefix}: Detected ${result.violations.length} native-layer change(s) since ${result.baseRef}:`,
  );
  for (const item of result.violations) {
    lines.push(`  - [${item.category}] ${item.path}: ${item.reason}`);
  }

  if (result.bypassed) {
    lines.push(
      '[ota-native-guard] Continuing because --allow-native-changes was explicitly passed. Ensure target native binaries are compatible with this bundle.',
    );
  } else {
    lines.push(
      '[ota-native-guard] Action required: Run full native builds (Android Release & iOS TestFlight) instead of OTA, and increment expo.runtimeVersion if native modules/config changed.',
    );
    lines.push(
      '[ota-native-guard] If you have verified these changes are safe for existing native binaries, re-run with --allow-native-changes.',
    );
  }

  return lines.join('\n');
}

function printHelp() {
  console.log(`Usage: node scripts/ota-native-guard.mjs [options]

Options:
  --base-ref <ref>         Override baseline git ref (defaults to latest android-v* tag)
  --head-ref <ref>         Target git ref to inspect (defaults to HEAD)
  --cwd <dir>              Repository working directory
  --allow-native-changes   Warn instead of exiting non-zero when native changes are detected
  --json                   Output structured JSON report
  -h, --help               Show this help message
`);
}

function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const result = runNativeGuardOnRepo({
    cwd: args.cwd,
    baseRef: args.baseRef,
    headRef: args.headRef,
    allowNativeChanges: args.allowNativeChanges,
  });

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
    console.error(`[ota-native-guard] ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}
