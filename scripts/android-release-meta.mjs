import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_APP_JSON_PATH = path.resolve(__dirname, '..', 'app.json');

const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

const ANDROID_TAG_RE = /^android-v(.+)-b([1-9]\d*)$/;
const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA256_HEX_RE = /^[0-9a-fA-F]{64}$/;

/**
 * Validate a Semantic Versioning 2.0.0 string (e.g. "0.2.0" or "0.2.0-beta.1").
 *
 * @param {unknown} versionName
 * @returns {string}
 */
export function validateVersionName(versionName) {
  if (typeof versionName !== 'string') {
    throw new Error('Version name must be a non-empty string.');
  }
  const trimmed = versionName.trim();
  if (!trimmed || !SEMVER_RE.test(trimmed)) {
    throw new Error(
      `Invalid version name "${versionName}". Expected valid SemVer such as "0.2.0" or "0.2.0-beta.1".`,
    );
  }
  return trimmed;
}

/**
 * Extract the maximum positive integer versionCode from Android release git tags
 * formatted as `android-v<semver>-b<versionCode>` (optionally prefixed with `refs/tags/`
 * and/or suffixed with `^{}`).
 *
 * @param {Iterable<string>} tags
 * @returns {number}
 */
export function extractMaxVersionCodeFromTags(tags) {
  if (!tags || typeof tags[Symbol.iterator] !== 'function') {
    return 0;
  }

  let maxCode = 0;
  for (const rawEntry of tags) {
    if (typeof rawEntry !== 'string') {
      continue;
    }
    const trimmed = rawEntry.trim();
    if (!trimmed) {
      continue;
    }

    // Also tolerate full `git ls-remote` lines such as "<sha>\trefs/tags/android-v0.1.0-b2^{}".
    const parts = trimmed.split(/\s+/);
    let refName = parts.length >= 2 ? parts[1] : parts[0];
    if (refName.startsWith('refs/tags/')) {
      refName = refName.slice('refs/tags/'.length);
    }
    if (refName.endsWith('^{}')) {
      refName = refName.slice(0, -3);
    }

    const match = ANDROID_TAG_RE.exec(refName);
    if (!match) {
      continue;
    }

    const [, rawSemver, rawCode] = match;
    if (!SEMVER_RE.test(rawSemver)) {
      continue;
    }

    const code = Number.parseInt(rawCode, 10);
    if (Number.isSafeInteger(code) && code > maxCode) {
      maxCode = code;
    }
  }

  return maxCode;
}

/**
 * Query remote (`git ls-remote --tags <remote> refs/tags/android-v*`) and local
 * (`git tag -l android-v*`) Android release tags and return the highest versionCode.
 *
 * When `strict` is true, failure to query remote tags throws immediately so production
 * releases never silently fall back to 0 and overwrite an existing Release.
 *
 * @param {{remote?: string, cwd?: string, strict?: boolean}} [options]
 * @returns {number}
 */
export function discoverMaxRemoteVersionCode(options = {}) {
  const remote =
    typeof options.remote === 'string' && options.remote.trim()
      ? options.remote.trim()
      : 'origin';
  const cwd = options.cwd || path.resolve(__dirname, '..');
  const strict = Boolean(options.strict);

  let remoteMax = 0;
  try {
    const stdout = execFileSync(
      'git',
      ['ls-remote', '--tags', remote, 'refs/tags/android-v*'],
      {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 15_000,
      },
    );
    remoteMax = extractMaxVersionCodeFromTags(stdout.split(/\r?\n/));
  } catch (error) {
    if (strict) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Failed to query remote Android release tags from "${remote}" in strict mode: ${detail}`,
      );
    }
  }

  let localMax = 0;
  try {
    const stdout = execFileSync('git', ['tag', '-l', 'android-v*'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5_000,
    });
    localMax = extractMaxVersionCodeFromTags(stdout.split(/\r?\n/));
  } catch {
    // Ignore local git tag lookup errors outside a git repository
  }

  return Math.max(remoteMax, localMax);
}

/**
 * Parse a strict non-negative integer CLI option.
 *
 * @param {string} rawValue
 * @param {string} flagName
 * @returns {number}
 */
function parseNonNegativeInt(rawValue, flagName) {
  const trimmed = String(rawValue ?? '').trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid integer value "${rawValue}" for ${flagName}.`);
  }
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid integer value "${rawValue}" for ${flagName}.`);
  }
  return value;
}

/**
 * Parse a strict positive integer CLI option.
 *
 * @param {string} rawValue
 * @param {string} flagName
 * @returns {number}
 */
function parsePositiveInt(rawValue, flagName) {
  const value = parseNonNegativeInt(rawValue, flagName);
  if (value < 1) {
    throw new Error(`Value for ${flagName} must be a positive integer (received ${value}).`);
  }
  return value;
}

/**
 * Read a flag value supporting both `--flag value` and `--flag=value`.
 *
 * @param {string[]} args
 * @param {number} index
 * @param {string} flagName
 * @param {{allowEmpty?: boolean}} [options]
 * @returns {{value: string, nextIndex: number}}
 */
function readFlagValue(args, index, flagName, options = {}) {
  const arg = args[index];
  const prefix = `${flagName}=`;
  let value;
  let nextIndex = index;

  if (arg.startsWith(prefix)) {
    value = arg.slice(prefix.length);
  } else {
    if (index + 1 >= args.length) {
      throw new Error(`Missing value for ${flagName}.`);
    }
    value = args[index + 1];
    nextIndex = index + 1;
  }

  if (!options.allowEmpty && value === '') {
    throw new Error(`Missing value for ${flagName}.`);
  }

  return {value, nextIndex};
}

/**
 * Normalize multiline release notes into a clean array of bullet strings.
 *
 * @param {unknown} rawNotes
 * @param {{versionName: string, versionCode: number}} fallbackMeta
 * @returns {string[]}
 */
export function normalizeReleaseNotes(rawNotes, fallbackMeta) {
  const lines = Array.isArray(rawNotes)
    ? rawNotes.flatMap(item => (typeof item === 'string' ? item.split(/\r?\n/) : []))
    : typeof rawNotes === 'string'
      ? rawNotes.split(/\r?\n/)
      : [];

  const cleaned = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    const stripped = trimmed.replace(/^[-*•]\s+/, '').trim();
    if (stripped) {
      cleaned.push(stripped);
    }
  }

  if (cleaned.length > 0) {
    return cleaned;
  }

  return [`Android v${fallbackMeta.versionName} (b${fallbackMeta.versionCode}) 常规更新与体验优化`];
}

/**
 * Build and validate the structured `android-latest.json` update manifest.
 *
 * @param {{
 *   repo: string,
 *   versionName: string,
 *   versionCode: number,
 *   tagName: string,
 *   abi: string,
 *   apkFileName: string,
 *   sizeBytes: number,
 *   sha256: string,
 *   notes?: string | string[],
 *   publishedAt?: string,
 * }} params
 */
export function buildAndroidLatestManifest(params) {
  if (!params || typeof params !== 'object') {
    throw new Error('Manifest parameters must be an object.');
  }

  const repo = typeof params.repo === 'string' ? params.repo.trim() : '';
  if (!GITHUB_REPO_RE.test(repo)) {
    throw new Error(`Invalid GitHub repository "${params.repo}". Expected "owner/repo".`);
  }

  const versionName = validateVersionName(params.versionName);

  const versionCode = params.versionCode;
  if (!Number.isSafeInteger(versionCode) || versionCode < 1) {
    throw new Error(
      `Invalid versionCode "${versionCode}". Expected a positive integer.`,
    );
  }

  const tagName = typeof params.tagName === 'string' ? params.tagName.trim() : '';
  if (!tagName || /\s/.test(tagName)) {
    throw new Error(`Invalid tagName "${params.tagName}". Expected a non-empty git tag without spaces.`);
  }

  const abi = typeof params.abi === 'string' ? params.abi.trim() : '';
  if (!abi || /\s/.test(abi)) {
    throw new Error(`Invalid abi "${params.abi}". Expected a non-empty ABI label.`);
  }

  const apkFileName = typeof params.apkFileName === 'string' ? params.apkFileName.trim() : '';
  if (!apkFileName || /[/\\\s]/.test(apkFileName)) {
    throw new Error(`Invalid apkFileName "${params.apkFileName}". Expected a plain filename without path separators or spaces.`);
  }

  const sizeBytes = params.sizeBytes;
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
    throw new Error(
      `Invalid sizeBytes "${sizeBytes}". Expected a non-negative integer.`,
    );
  }

  const rawSha256 = typeof params.sha256 === 'string' ? params.sha256.trim() : '';
  if (!SHA256_HEX_RE.test(rawSha256)) {
    throw new Error(`Invalid sha256 "${params.sha256}". Expected a 64-character hex string.`);
  }
  const sha256 = rawSha256.toLowerCase();

  let publishedAt;
  if (params.publishedAt !== undefined && String(params.publishedAt).trim() !== '') {
    const parsedTime = Date.parse(String(params.publishedAt).trim());
    if (!Number.isFinite(parsedTime)) {
      throw new Error(`Invalid publishedAt timestamp "${params.publishedAt}".`);
    }
    publishedAt = new Date(parsedTime).toISOString();
  } else {
    publishedAt = new Date().toISOString();
  }

  const encodedTag = encodeURIComponent(tagName);
  const encodedFileName = encodeURIComponent(apkFileName);

  return {
    versionName,
    versionCode,
    tagName,
    abi,
    apkFileName,
    sizeBytes,
    sha256,
    downloadUrl: `https://github.com/${repo}/releases/download/${encodedTag}/${encodedFileName}`,
    pageUrl: `https://github.com/${repo}/releases/tag/${encodedTag}`,
    publishedAt,
    notes: normalizeReleaseNotes(params.notes, {versionName, versionCode}),
  };
}

/**
 * Parse CLI arguments for android-release-meta.
 * Supported:
 *   bump [--version-name X.Y.Z] [--max-remote-version-code N] [--discover-remote-tags] [--strict-remote-tags] [--remote origin] [--dry-run] [--app-json <path>]
 *   manifest --repo owner/repo --version-name X.Y.Z --version-code N --tag T --abi A --apk-filename F --size-bytes B --sha256 H [--notes S] [--published-at ISO] [--output <path>]
 *
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new Error(
      'Missing subcommand. Usage: node scripts/android-release-meta.mjs <bump|manifest> [options]',
    );
  }

  const [command, ...rest] = argv;

  if (command === 'bump') {
    let versionName = '';
    let dryRun = false;
    let appJsonPath = DEFAULT_APP_JSON_PATH;
    let maxRemoteVersionCode = 0;
    let discoverRemoteTags = false;
    let strictRemoteTags = false;
    let remote = 'origin';

    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i];

      if (arg === '--dry-run') {
        dryRun = true;
        continue;
      }

      if (arg === '--discover-remote-tags') {
        discoverRemoteTags = true;
        continue;
      }

      if (arg === '--strict-remote-tags') {
        strictRemoteTags = true;
        continue;
      }

      if (arg === '--version-name' || arg.startsWith('--version-name=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--version-name', {allowEmpty: true});
        versionName = value;
        i = nextIndex;
        continue;
      }

      if (arg === '--app-json' || arg.startsWith('--app-json=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--app-json');
        appJsonPath = path.resolve(value);
        i = nextIndex;
        continue;
      }

      if (arg === '--max-remote-version-code' || arg.startsWith('--max-remote-version-code=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--max-remote-version-code');
        maxRemoteVersionCode = parseNonNegativeInt(value, '--max-remote-version-code');
        i = nextIndex;
        continue;
      }

      if (arg === '--remote' || arg.startsWith('--remote=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--remote');
        remote = value.trim();
        i = nextIndex;
        continue;
      }

      throw new Error(`Unknown argument "${arg}".`);
    }

    const normalizedVersionName = versionName.trim()
      ? validateVersionName(versionName)
      : undefined;

    return {
      command,
      versionName: normalizedVersionName,
      dryRun,
      appJsonPath,
      maxRemoteVersionCode,
      discoverRemoteTags,
      strictRemoteTags,
      remote,
    };
  }

  if (command === 'manifest') {
    let repo = '';
    let versionName = '';
    let versionCode;
    let tagName = '';
    let abi = '';
    let apkFileName = '';
    let sizeBytes;
    let sha256 = '';
    let notes = '';
    let publishedAt;
    let outputPath;

    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i];

      if (arg === '--repo' || arg.startsWith('--repo=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--repo');
        repo = value;
        i = nextIndex;
        continue;
      }

      if (arg === '--version-name' || arg.startsWith('--version-name=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--version-name');
        versionName = value;
        i = nextIndex;
        continue;
      }

      if (arg === '--version-code' || arg.startsWith('--version-code=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--version-code');
        versionCode = parsePositiveInt(value, '--version-code');
        i = nextIndex;
        continue;
      }

      if (arg === '--tag' || arg.startsWith('--tag=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--tag');
        tagName = value;
        i = nextIndex;
        continue;
      }

      if (arg === '--abi' || arg.startsWith('--abi=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--abi');
        abi = value;
        i = nextIndex;
        continue;
      }

      if (arg === '--apk-filename' || arg.startsWith('--apk-filename=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--apk-filename');
        apkFileName = value;
        i = nextIndex;
        continue;
      }

      if (arg === '--size-bytes' || arg.startsWith('--size-bytes=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--size-bytes');
        sizeBytes = parseNonNegativeInt(value, '--size-bytes');
        i = nextIndex;
        continue;
      }

      if (arg === '--sha256' || arg.startsWith('--sha256=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--sha256');
        sha256 = value;
        i = nextIndex;
        continue;
      }

      if (arg === '--notes' || arg.startsWith('--notes=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--notes', {allowEmpty: true});
        notes = value;
        i = nextIndex;
        continue;
      }

      if (arg === '--published-at' || arg.startsWith('--published-at=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--published-at');
        publishedAt = value;
        i = nextIndex;
        continue;
      }

      if (arg === '--output' || arg.startsWith('--output=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--output');
        outputPath = path.resolve(value);
        i = nextIndex;
        continue;
      }

      throw new Error(`Unknown argument "${arg}".`);
    }

    return {
      command,
      repo,
      versionName,
      versionCode,
      tagName,
      abi,
      apkFileName,
      sizeBytes,
      sha256,
      notes,
      publishedAt,
      outputPath,
    };
  }

  throw new Error(`Unsupported subcommand "${command}". Expected "bump" or "manifest".`);
}

/**
 * Pure computation of bumped Android release metadata from parsed app.json content.
 * Does not mutate the input object.
 *
 * @param {Record<string, any>} appConfig
 * @param {{versionName?: string, maxRemoteVersionCode?: number}} [options]
 */
export function computeBumpedReleaseMeta(appConfig, options = {}) {
  if (!appConfig || typeof appConfig !== 'object' || !appConfig.expo || typeof appConfig.expo !== 'object') {
    throw new Error('Invalid app.json: missing top-level "expo" object.');
  }

  const previousVersionName = appConfig.expo.version;
  if (typeof previousVersionName !== 'string' || !previousVersionName.trim()) {
    throw new Error('Invalid app.json: "expo.version" must be a non-empty string.');
  }
  validateVersionName(previousVersionName);

  const androidConfig = appConfig.expo.android;
  if (!androidConfig || typeof androidConfig !== 'object') {
    throw new Error('Invalid app.json: missing "expo.android" object.');
  }

  const previousVersionCode = androidConfig.versionCode;
  if (!Number.isInteger(previousVersionCode) || previousVersionCode < 1) {
    throw new Error(
      `Invalid app.json: "expo.android.versionCode" must be a positive integer (received ${JSON.stringify(previousVersionCode)}).`,
    );
  }

  const normalizedRemoteCode =
    Number.isInteger(options.maxRemoteVersionCode) && options.maxRemoteVersionCode > 0
      ? options.maxRemoteVersionCode
      : 0;

  const baseCode = Math.max(previousVersionCode, normalizedRemoteCode);
  const nextVersionName =
    options.versionName !== undefined && String(options.versionName).trim() !== ''
      ? validateVersionName(options.versionName)
      : previousVersionName.trim();
  const nextVersionCode = baseCode + 1;

  const nextConfig = structuredClone(appConfig);
  nextConfig.expo.version = nextVersionName;
  nextConfig.expo.android.versionCode = nextVersionCode;

  return {
    versionName: nextVersionName,
    versionCode: nextVersionCode,
    previousVersionName: previousVersionName.trim(),
    previousVersionCode,
    maxRemoteVersionCode: normalizedRemoteCode,
    nextConfig,
  };
}

/**
 * Read app.json, compute bumped metadata, optionally write back, and return summary JSON payload.
 *
 * @param {{
 *   appJsonPath?: string,
 *   versionName?: string,
 *   dryRun?: boolean,
 *   maxRemoteVersionCode?: number,
 *   discoverRemoteTags?: boolean,
 *   strictRemoteTags?: boolean,
 *   remote?: string,
 * }} [options]
 */
export function bumpAppJsonReleaseMeta(options = {}) {
  const appJsonPath = options.appJsonPath || DEFAULT_APP_JSON_PATH;
  const dryRun = Boolean(options.dryRun);

  const rawText = fs.readFileSync(appJsonPath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new Error(
      `Failed to parse JSON in ${appJsonPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const explicitRemoteCode =
    Number.isInteger(options.maxRemoteVersionCode) && options.maxRemoteVersionCode > 0
      ? options.maxRemoteVersionCode
      : 0;
  const discoveredRemoteCode =
    options.discoverRemoteTags || options.strictRemoteTags
      ? discoverMaxRemoteVersionCode({
          remote: options.remote,
          cwd: path.dirname(appJsonPath),
          strict: Boolean(options.strictRemoteTags),
        })
      : 0;
  const effectiveRemoteCode = Math.max(explicitRemoteCode, discoveredRemoteCode);

  const computed = computeBumpedReleaseMeta(parsed, {
    versionName: options.versionName,
    maxRemoteVersionCode: effectiveRemoteCode,
  });

  if (!dryRun) {
    fs.writeFileSync(appJsonPath, `${JSON.stringify(computed.nextConfig, null, 2)}\n`, 'utf8');
  }

  return {
    versionName: computed.versionName,
    versionCode: computed.versionCode,
    previousVersionName: computed.previousVersionName,
    previousVersionCode: computed.previousVersionCode,
    maxRemoteVersionCode: computed.maxRemoteVersionCode,
    changed: !dryRun,
  };
}

function main(argv = process.argv.slice(2)) {
  const parsedArgs = parseArgs(argv);

  if (parsedArgs.command === 'bump') {
    const result = bumpAppJsonReleaseMeta({
      appJsonPath: parsedArgs.appJsonPath,
      versionName: parsedArgs.versionName,
      dryRun: parsedArgs.dryRun,
      maxRemoteVersionCode: parsedArgs.maxRemoteVersionCode,
      discoverRemoteTags: parsedArgs.discoverRemoteTags,
      strictRemoteTags: parsedArgs.strictRemoteTags,
      remote: parsedArgs.remote,
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }

  if (parsedArgs.command === 'manifest') {
    const manifest = buildAndroidLatestManifest({
      repo: parsedArgs.repo,
      versionName: parsedArgs.versionName,
      versionCode: parsedArgs.versionCode,
      tagName: parsedArgs.tagName,
      abi: parsedArgs.abi,
      apkFileName: parsedArgs.apkFileName,
      sizeBytes: parsedArgs.sizeBytes,
      sha256: parsedArgs.sha256,
      notes: parsedArgs.notes,
      publishedAt: parsedArgs.publishedAt,
    });
    const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
    if (parsedArgs.outputPath) {
      fs.mkdirSync(path.dirname(parsedArgs.outputPath), {recursive: true});
      fs.writeFileSync(parsedArgs.outputPath, serialized, 'utf8');
    }
    process.stdout.write(serialized);
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === __filename;

if (isDirectExecution) {
  try {
    main();
  } catch (error) {
    console.error(
      `[android-release-meta] ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
