import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const DEFAULT_ARCH = 'arm64-v8a';
export const ALL_ARCHS_LIST = ['armeabi-v7a', 'arm64-v8a', 'x86', 'x86_64'];
export const ALL_ARCHS = ALL_ARCHS_LIST.join(',');
export const DEFAULT_MIN_FREE_GB = 4;

const VALID_ARCHS = new Set(ALL_ARCHS_LIST);
const ARCH_ALIASES = {
  arm64: 'arm64-v8a',
  'arm64-v8a': 'arm64-v8a',
  armv7: 'armeabi-v7a',
  arm32: 'armeabi-v7a',
  'armeabi-v7a': 'armeabi-v7a',
  x86: 'x86',
  x86_64: 'x86_64',
};

const JAVA_HOME_CANDIDATES = [
  '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home',
  '/opt/homebrew/opt/openjdk@17',
  '/usr/local/opt/openjdk@17',
];

const BYTES_PER_GB = 1024 ** 3;

/**
 * Normalize CLI `--arch` value into a validated comma-separated ABI list.
 *
 * @param {string | undefined | null} rawArch
 * @returns {string}
 */
export function normalizeArchArg(rawArch) {
  if (rawArch === undefined || rawArch === null || String(rawArch).trim() === '') {
    return DEFAULT_ARCH;
  }

  const tokens = String(rawArch)
    .split(',')
    .map(token => token.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return DEFAULT_ARCH;
  }

  if (tokens.length === 1 && tokens[0].toLowerCase() === 'all') {
    return ALL_ARCHS;
  }

  const normalized = [];
  const seen = new Set();

  for (const token of tokens) {
    const lowered = token.toLowerCase();
    if (lowered === 'all') {
      for (const arch of ALL_ARCHS_LIST) {
        if (!seen.has(arch)) {
          seen.add(arch);
          normalized.push(arch);
        }
      }
      continue;
    }

    const mapped = ARCH_ALIASES[lowered];
    if (!mapped || !VALID_ARCHS.has(mapped)) {
      throw new Error(
        `Unsupported --arch value "${token}". Supported: arm64, arm64-v8a, armeabi-v7a, x86, x86_64, all, or comma-separated list.`,
      );
    }

    if (!seen.has(mapped)) {
      seen.add(mapped);
      normalized.push(mapped);
    }
  }

  return normalized.join(',');
}

/**
 * Derive a compact architecture tag for the output APK filename.
 *
 * @param {string} normalizedArchs
 * @returns {string}
 */
export function resolveArchTag(normalizedArchs) {
  const parts = String(normalizedArchs || '')
    .split(',')
    .map(part => part.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return DEFAULT_ARCH;
  }

  const partSet = new Set(parts);
  if (
    parts.length === ALL_ARCHS_LIST.length &&
    ALL_ARCHS_LIST.every(arch => partSet.has(arch))
  ) {
    return 'all';
  }

  return parts.join('-').replace(/[^a-zA-Z0-9._-]+/g, '-');
}

/**
 * Parse CLI arguments for build-android-apk.
 *
 * @param {string[]} argv
 */
export function parseCliArgs(argv = []) {
  const parsed = {
    archs: DEFAULT_ARCH,
    compressNativeLibs: true,
    minifyRelease: true,
    keepAndroid: false,
    minFreeGb: DEFAULT_MIN_FREE_GB,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
      continue;
    }

    if (arg === '--no-compress') {
      parsed.compressNativeLibs = false;
      continue;
    }

    if (arg === '--no-minify') {
      parsed.minifyRelease = false;
      continue;
    }

    if (arg === '--keep-android') {
      parsed.keepAndroid = true;
      continue;
    }

    if (arg === '--dry-run') {
      parsed.dryRun = true;
      continue;
    }

    if (arg === '--arch' || arg.startsWith('--arch=')) {
      const value = arg.startsWith('--arch=') ? arg.slice('--arch='.length) : argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing value for --arch (example: --arch arm64-v8a or --arch all)');
      }
      parsed.archs = normalizeArchArg(value);
      continue;
    }

    if (arg === '--min-free-gb' || arg.startsWith('--min-free-gb=')) {
      const rawValue = arg.startsWith('--min-free-gb=')
        ? arg.slice('--min-free-gb='.length)
        : argv[++i];
      if (rawValue === undefined || rawValue === '' || rawValue.startsWith('--')) {
        throw new Error('Missing numeric value for --min-free-gb (example: --min-free-gb 4)');
      }
      const numeric = Number(rawValue);
      if (!Number.isFinite(numeric) || numeric < 0) {
        throw new Error(`Invalid --min-free-gb value "${rawValue}". Expected a non-negative number.`);
      }
      parsed.minFreeGb = numeric;
      continue;
    }

    throw new Error(`Unknown argument: "${arg}". Run with --help to view usage.`);
  }

  return parsed;
}

/**
 * Format file size in human-readable units.
 * Bytes (< 1 KB) are formatted as integers without decimals (e.g. "512 B").
 *
 * @param {number} bytes
 * @returns {string}
 */
export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(2)} ${units[unitIndex]}`;
}

/**
 * Format usage help text (bilingual CN/EN).
 *
 * @returns {string}
 */
export function formatHelpText() {
  return [
    'screeps-mobile Android Release APK 一键打包脚本 / Local Release APK Builder',
    '',
    '用法 / Usage:',
    '  npm run build:apk -- [options]',
    '  node scripts/build-android-apk.mjs [options]',
    '',
    '选项 / Options:',
    `  --arch <abi>        目标 CPU 架构（默认: ${DEFAULT_ARCH}；支持 arm64 / arm64-v8a / armeabi-v7a / x86 / x86_64 / all / 逗号分隔列表）`,
    '  --no-compress       关闭 .so 原生库压缩（设置 ANDROID_COMPRESS_NATIVE_LIBS=false）',
    '  --no-minify         关闭 Release R8 混淆与资源裁剪（设置 ANDROID_MINIFY_RELEASE=false）',
    '  --keep-android      构建结束后保留临时生成的 android/ 目录（默认自动清理以释放空间）',
    `  --min-free-gb <N>   构建前最低可用磁盘空间阈值，单位 GiB（默认: ${DEFAULT_MIN_FREE_GB}）`,
    '  --dry-run           仅校验环境、磁盘与生效参数并打印步骤，不执行 prebuild 与 gradlew',
    '  -h, --help          显示本帮助信息',
    '',
    '示例 / Examples:',
    '  npm run build:apk -- --dry-run',
    '  npm run build:apk -- --arch arm64',
    '  npm run build:apk -- --arch all --no-compress --keep-android',
  ].join('\n');
}

/**
 * Check available disk space at targetDir against required minimum GiB.
 *
 * @param {string} targetDir
 * @param {number} [minFreeGb]
 * @param {(dir: string) => {bavail: number | bigint, bsize: number | bigint}} [statfsFn]
 */
export function checkDiskSpace(
  targetDir,
  minFreeGb = DEFAULT_MIN_FREE_GB,
  statfsFn = fs.statfsSync,
) {
  const stats = statfsFn(targetDir);
  const availableBytes = Number(stats.bavail) * Number(stats.bsize);
  const availableGb = availableBytes / BYTES_PER_GB;
  const ok = availableGb >= minFreeGb;
  return {
    ok,
    availableBytes,
    availableGb,
    requiredGb: minFreeGb,
  };
}

/**
 * Probe host JAVA_HOME (prefers existing env var, then Homebrew/usr-local OpenJDK 17).
 *
 * @param {Record<string, string | undefined>} [env]
 * @param {(candidate: string) => boolean} [pathExists]
 * @returns {string | null}
 */
export function detectJavaHome(env = process.env, pathExists = fs.existsSync) {
  const envJavaHome = env?.JAVA_HOME ? String(env.JAVA_HOME).trim() : '';
  if (envJavaHome && pathExists(envJavaHome)) {
    return envJavaHome;
  }

  for (const candidate of JAVA_HOME_CANDIDATES) {
    if (pathExists(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Resolve effective host HOME to pass through to Expo/Gradle, avoiding isolated
 * sandbox HOME issues when the real macOS user home hosts Android SDK / caches.
 *
 * @param {Record<string, string | undefined>} [env]
 * @param {string | undefined | null} [userInfoHome]
 * @param {(candidate: string) => boolean} [pathExists]
 * @returns {string}
 */
export function resolveEffectiveHome(
  env = process.env,
  userInfoHome = safeGetUserInfoHomedir(),
  pathExists = fs.existsSync,
) {
  const envHome = env?.HOME ? String(env.HOME).trim() : '';
  const hostHome = userInfoHome ? String(userInfoHome).trim() : '';

  if (envHome) {
    if (!hostHome || envHome === hostHome) {
      return envHome;
    }
    if (pathExists(path.join(envHome, 'Library', 'Android', 'sdk'))) {
      return envHome;
    }
    if (
      pathExists(path.join(hostHome, 'Library', 'Android', 'sdk')) ||
      envHome.includes('/.canvas-dev/')
    ) {
      return hostHome;
    }
    return envHome;
  }

  return hostHome || os.homedir();
}

/**
 * Probe host ANDROID_HOME (prefers existing env var, then ~/Library/Android/sdk).
 *
 * @param {Record<string, string | undefined>} [env]
 * @param {(candidate: string) => boolean} [pathExists]
 * @param {string[]} [candidateHomes]
 * @returns {string | null}
 */
export function detectAndroidHome(
  env = process.env,
  pathExists = fs.existsSync,
  candidateHomes = undefined,
) {
  const envAndroidHome = env?.ANDROID_HOME ? String(env.ANDROID_HOME).trim() : '';
  if (envAndroidHome && pathExists(envAndroidHome)) {
    return envAndroidHome;
  }

  const envSdkRoot = env?.ANDROID_SDK_ROOT ? String(env.ANDROID_SDK_ROOT).trim() : '';
  if (envSdkRoot && pathExists(envSdkRoot)) {
    return envSdkRoot;
  }

  const homes = Array.isArray(candidateHomes)
    ? candidateHomes
    : [env?.HOME, safeGetUserInfoHomedir(), os.homedir()];

  const seen = new Set();
  for (const home of homes) {
    const trimmed = home ? String(home).trim() : '';
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    const sdkDir = path.join(trimmed, 'Library', 'Android', 'sdk');
    if (pathExists(sdkDir)) {
      return sdkDir;
    }
  }

  return null;
}

/**
 * Build output APK filename: screeps-mobile-<version>-<sha>-<archTag>-release.apk
 *
 * @param {{version: string, gitSha: string, archs: string}} params
 * @returns {string}
 */
export function buildOutputApkFilename({version, gitSha, archs}) {
  const safeVersion = String(version || '0.0.0')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-');
  const safeSha = String(gitSha || 'nogit')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-');
  const archTag = resolveArchTag(archs);
  return `screeps-mobile-${safeVersion}-${safeSha}-${archTag}-release.apk`;
}

/**
 * Construct child process environment variables for Expo prebuild & Gradle.
 *
 * @param {{
 *   baseEnv?: Record<string, string | undefined>,
 *   effectiveHome: string,
 *   javaHome: string | null,
 *   androidHome: string | null,
 *   options: {archs: string, compressNativeLibs: boolean, minifyRelease: boolean}
 * }} params
 */
export function buildChildEnv({baseEnv = process.env, effectiveHome, javaHome, androidHome, options}) {
  const pathParts = [];
  if (javaHome) {
    pathParts.push(path.join(javaHome, 'bin'));
  }
  if (androidHome) {
    pathParts.push(path.join(androidHome, 'platform-tools'));
  }
  if (baseEnv?.PATH) {
    pathParts.push(baseEnv.PATH);
  }

  const nextEnv = {
    ...baseEnv,
    HOME: effectiveHome,
    ANDROID_ARCHS: options.archs,
    ANDROID_COMPRESS_NATIVE_LIBS: String(options.compressNativeLibs),
    ANDROID_MINIFY_RELEASE: String(options.minifyRelease),
    PATH: pathParts.join(path.delimiter),
  };

  if (javaHome) {
    nextEnv.JAVA_HOME = javaHome;
  }
  if (androidHome) {
    nextEnv.ANDROID_HOME = androidHome;
    nextEnv.ANDROID_SDK_ROOT = androidHome;
  }

  return nextEnv;
}

/**
 * Build an ordered description of execution steps for dry-run output and logging.
 *
 * @param {{
 *   rootDir: string,
 *   options: {archs: string, compressNativeLibs: boolean, minifyRelease: boolean, keepAndroid: boolean},
 *   version: string,
 *   gitSha: string,
 *   hasRendererHtml: boolean
 * }} params
 */
export function buildExecutionPlan({rootDir, options, version, gitSha, hasRendererHtml}) {
  const outputFilename = buildOutputApkFilename({
    version,
    gitSha,
    archs: options.archs,
  });
  const outputRelPath = path.join('dist', outputFilename);
  const steps = [];

  if (!hasRendererHtml) {
    steps.push('npm run build:renderer (assets/official-renderer.html 缺失，先生成离线渲染页)');
  } else {
    steps.push('跳过 npm run build:renderer (assets/official-renderer.html 已就绪)');
  }

  steps.push(
    `npx expo prebuild --platform android --clean --no-install (ANDROID_ARCHS=${options.archs}, ANDROID_COMPRESS_NATIVE_LIBS=${options.compressNativeLibs}, ANDROID_MINIFY_RELEASE=${options.minifyRelease})`,
  );
  steps.push('./gradlew assembleRelease --no-daemon (cwd: android/)');
  steps.push(`复制 android/app/build/outputs/apk/release/app-release.apk -> ${outputRelPath}`);
  steps.push(
    options.keepAndroid
      ? '保留临时 android/ 目录 (--keep-android)'
      : '清理临时 android/ 目录以释放磁盘空间 (finally)',
  );

  return {
    outputFilename,
    outputPath: path.join(rootDir, outputRelPath),
    outputRelPath,
    steps,
  };
}

function safeGetUserInfoHomedir() {
  try {
    return os.userInfo().homedir;
  } catch {
    return '';
  }
}

function readAppVersion(rootDir) {
  try {
    const appJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'app.json'), 'utf8'));
    if (appJson?.expo?.version) {
      return String(appJson.expo.version);
    }
  } catch {
    // Fallback to package.json below.
  }

  try {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    if (pkgJson?.version) {
      return String(pkgJson.version);
    }
  } catch {
    // Fallback to default version.
  }

  return '0.0.0';
}

function readGitShortSha(rootDir) {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'nogit';
  }
}

function runCommandOrThrow(command, args, {cwd, env, label}) {
  console.log(`[build:apk] >>> ${label}: ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
  });

  if (result.error) {
    throw new Error(`${label} failed to start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${label} exited with code ${result.status ?? 'unknown'}`);
  }
}

/**
 * Determine whether this module is being executed directly from CLI.
 *
 * @param {string} importMetaUrl
 * @param {string | undefined} argv1
 * @returns {boolean}
 */
export function isDirectExecution(importMetaUrl, argv1) {
  if (!argv1) {
    return false;
  }
  try {
    const scriptPath = fs.realpathSync(fileURLToPath(importMetaUrl));
    const entryPath = fs.realpathSync(path.resolve(argv1));
    return scriptPath === entryPath;
  } catch {
    return path.resolve(fileURLToPath(importMetaUrl)) === path.resolve(argv1);
  }
}

export function main(argv = process.argv.slice(2), rootDir = ROOT_DIR) {
  const options = parseCliArgs(argv);

  if (options.help) {
    console.log(formatHelpText());
    return 0;
  }

  const effectiveHome = resolveEffectiveHome(process.env);
  const javaHome = detectJavaHome(process.env);
  const androidHome = detectAndroidHome(process.env);
  const disk = checkDiskSpace(rootDir, options.minFreeGb);
  const version = readAppVersion(rootDir);
  const gitSha = readGitShortSha(rootDir);
  const rendererHtmlPath = path.join(rootDir, 'assets', 'official-renderer.html');
  const hasRendererHtml = fs.existsSync(rendererHtmlPath);

  const plan = buildExecutionPlan({
    rootDir,
    options,
    version,
    gitSha,
    hasRendererHtml,
  });

  const childEnv = buildChildEnv({
    baseEnv: process.env,
    effectiveHome,
    javaHome,
    androidHome,
    options,
  });

  console.log('[build:apk] 配置与环境检查 / Configuration & Environment');
  console.log(`  Mode:               ${options.dryRun ? 'dry-run (不执行实际构建)' : 'release build'}`);
  console.log(`  Architectures:      ${options.archs} (tag: ${resolveArchTag(options.archs)})`);
  console.log(`  Compress .so libs:  ${options.compressNativeLibs} (expo.useLegacyPackaging)`);
  console.log(`  Minify + Shrink:    ${options.minifyRelease} (R8 minify & shrinkResources)`);
  console.log(`  Keep android/:      ${options.keepAndroid}`);
  console.log(`  Output APK:         ${plan.outputRelPath}`);
  console.log(`  Effective HOME:     ${effectiveHome}`);
  console.log(`  JAVA_HOME:          ${javaHome ?? 'NOT FOUND'}`);
  console.log(`  ANDROID_HOME:       ${androidHome ?? 'NOT FOUND'}`);
  console.log(
    `  Disk Free Space:    ${disk.availableGb.toFixed(2)} GiB (required >= ${disk.requiredGb} GiB) [${disk.ok ? 'OK' : 'INSUFFICIENT'}]`,
  );

  const problems = [];
  if (!javaHome) {
    problems.push(
      '未探测到 JAVA_HOME（请安装 OpenJDK 17 或手动设置 JAVA_HOME 环境变量）。',
    );
  }
  if (!androidHome) {
    problems.push(
      '未探测到 ANDROID_HOME（请安装 Android SDK 或手动设置 ANDROID_HOME 环境变量）。',
    );
  }
  if (!disk.ok) {
    problems.push(
      `当前磁盘可用空间不足：仅剩 ${disk.availableGb.toFixed(2)} GiB，低于阈值 ${disk.requiredGb} GiB（可清理空间或显式传 --min-free-gb 调整）。`,
    );
  }

  console.log('[build:apk] 执行计划 / Execution Plan');
  for (let i = 0; i < plan.steps.length; i += 1) {
    console.log(`  ${i + 1}. ${plan.steps[i]}`);
  }

  if (problems.length > 0) {
    for (const msg of problems) {
      console.error(`[build:apk] ERROR: ${msg}`);
    }
    return 1;
  }

  if (options.dryRun) {
    console.log('[build:apk] Dry-run 校验通过，未执行 prebuild 或 gradlew。');
    return 0;
  }

  if (!hasRendererHtml) {
    console.log('[build:apk] 未找到 assets/official-renderer.html，先执行 npm run build:renderer...');
    runCommandOrThrow('npm', ['run', 'build:renderer'], {
      cwd: rootDir,
      env: childEnv,
      label: 'build:renderer',
    });
  }

  const androidDir = path.join(rootDir, 'android');

  try {
    runCommandOrThrow(
      'npx',
      ['expo', 'prebuild', '--platform', 'android', '--clean', '--no-install'],
      {
        cwd: rootDir,
        env: childEnv,
        label: 'expo prebuild',
      },
    );

    runCommandOrThrow('./gradlew', ['assembleRelease', '--no-daemon'], {
      cwd: androidDir,
      env: childEnv,
      label: 'gradlew assembleRelease',
    });

    const builtApkPath = path.join(
      androidDir,
      'app',
      'build',
      'outputs',
      'apk',
      'release',
      'app-release.apk',
    );
    if (!fs.existsSync(builtApkPath)) {
      throw new Error(`Expected release APK was not generated at ${builtApkPath}`);
    }

    fs.mkdirSync(path.dirname(plan.outputPath), {recursive: true});
    fs.copyFileSync(builtApkPath, plan.outputPath);

    const apkStat = fs.statSync(plan.outputPath);
    console.log(
      `[build:apk] 构建完成: ${plan.outputRelPath} (${formatFileSize(apkStat.size)})`,
    );
  } finally {
    if (!options.keepAndroid && fs.existsSync(androidDir)) {
      fs.rmSync(androidDir, {recursive: true, force: true});
      console.log('[build:apk] 已自动清理临时 android/ 目录。');
    }
  }

  return 0;
}

if (isDirectExecution(import.meta.url, process.argv[1])) {
  try {
    const exitCode = main(process.argv.slice(2));
    if (exitCode !== 0) {
      process.exit(exitCode);
    }
  } catch (err) {
    console.error(`[build:apk] Failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
