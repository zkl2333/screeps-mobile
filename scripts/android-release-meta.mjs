import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_APP_JSON_PATH = path.resolve(__dirname, '..', 'app.json');

const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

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
 * Parse CLI arguments for android-release-meta.
 * Supported:
 *   bump [--version-name X.Y.Z] [--dry-run] [--app-json <path>]
 *
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new Error(
      'Missing subcommand. Usage: node scripts/android-release-meta.mjs bump [--version-name X.Y.Z] [--dry-run] [--app-json <path>]',
    );
  }

  const [command, ...rest] = argv;
  if (command !== 'bump') {
    throw new Error(`Unsupported subcommand "${command}". Expected "bump".`);
  }

  let versionName = '';
  let dryRun = false;
  let appJsonPath = DEFAULT_APP_JSON_PATH;

  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];

    if (arg === '--dry-run') {
      dryRun = true;
      continue;
    }

    if (arg === '--version-name') {
      if (i + 1 >= rest.length) {
        throw new Error('Missing value for --version-name.');
      }
      versionName = rest[i + 1];
      i += 1;
      continue;
    }

    if (arg.startsWith('--version-name=')) {
      versionName = arg.slice('--version-name='.length);
      continue;
    }

    if (arg === '--app-json') {
      if (i + 1 >= rest.length) {
        throw new Error('Missing value for --app-json.');
      }
      appJsonPath = path.resolve(rest[i + 1]);
      i += 1;
      continue;
    }

    if (arg.startsWith('--app-json=')) {
      const rawPath = arg.slice('--app-json='.length);
      if (!rawPath) {
        throw new Error('Missing value for --app-json.');
      }
      appJsonPath = path.resolve(rawPath);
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
  };
}

/**
 * Pure computation of bumped Android release metadata from parsed app.json content.
 * Does not mutate the input object.
 *
 * @param {Record<string, any>} appConfig
 * @param {{versionName?: string}} [options]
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

  const nextVersionName =
    options.versionName !== undefined && String(options.versionName).trim() !== ''
      ? validateVersionName(options.versionName)
      : previousVersionName.trim();
  const nextVersionCode = previousVersionCode + 1;

  const nextConfig = structuredClone(appConfig);
  nextConfig.expo.version = nextVersionName;
  nextConfig.expo.android.versionCode = nextVersionCode;

  return {
    versionName: nextVersionName,
    versionCode: nextVersionCode,
    previousVersionName: previousVersionName.trim(),
    previousVersionCode,
    nextConfig,
  };
}

/**
 * Read app.json, compute bumped metadata, optionally write back, and return summary JSON payload.
 *
 * @param {{appJsonPath?: string, versionName?: string, dryRun?: boolean}} [options]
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

  const computed = computeBumpedReleaseMeta(parsed, {
    versionName: options.versionName,
  });

  if (!dryRun) {
    fs.writeFileSync(appJsonPath, `${JSON.stringify(computed.nextConfig, null, 2)}\n`, 'utf8');
  }

  return {
    versionName: computed.versionName,
    versionCode: computed.versionCode,
    previousVersionName: computed.previousVersionName,
    previousVersionCode: computed.previousVersionCode,
    changed: !dryRun,
  };
}

function main(argv = process.argv.slice(2)) {
  const parsedArgs = parseArgs(argv);
  const result = bumpAppJsonReleaseMeta({
    appJsonPath: parsedArgs.appJsonPath,
    versionName: parsedArgs.versionName,
    dryRun: parsedArgs.dryRun,
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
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
