const {withGradleProperties} = require('expo/config-plugins');

/**
 * Expo 58's generated android/app/build.gradle already reads:
 * - android.enableMinifyInReleaseBuilds
 * - android.enableShrinkResourcesInReleaseBuilds
 * - expo.useLegacyPackaging
 * via findProperty(...), and React Native Gradle Plugin reads:
 * - reactNativeArchitectures
 *
 * Managing all four keys in android/gradle.properties keeps prebuild changes
 * declarative, minimal, and strictly idempotent without fragile Groovy regex edits.
 */

const DEFAULT_ANDROID_ARCHS = 'arm64-v8a';
const ALL_ANDROID_ARCHS_LIST = ['armeabi-v7a', 'arm64-v8a', 'x86', 'x86_64'];
const ALL_ANDROID_ARCHS = ALL_ANDROID_ARCHS_LIST.join(',');
const VALID_ANDROID_ARCHS = new Set(ALL_ANDROID_ARCHS_LIST);

const ARCH_ALIASES = {
  arm64: 'arm64-v8a',
  'arm64-v8a': 'arm64-v8a',
  armv7: 'armeabi-v7a',
  arm32: 'armeabi-v7a',
  'armeabi-v7a': 'armeabi-v7a',
  x86: 'x86',
  x86_64: 'x86_64',
};

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off']);

/**
 * Normalize architecture input (string or string[]) into a validated
 * comma-separated ABI list for `reactNativeArchitectures`.
 *
 * @param {string | string[] | undefined | null} input
 * @param {string} [fallback]
 * @returns {string}
 */
function normalizeAndroidArchitectures(input, fallback = DEFAULT_ANDROID_ARCHS) {
  if (input === undefined || input === null) {
    return fallback;
  }

  const rawTokens = Array.isArray(input)
    ? input.flatMap(item => String(item).split(','))
    : String(input).split(',');

  const trimmedTokens = rawTokens.map(token => token.trim()).filter(Boolean);
  if (trimmedTokens.length === 0) {
    return fallback;
  }

  if (trimmedTokens.length === 1 && trimmedTokens[0].toLowerCase() === 'all') {
    return ALL_ANDROID_ARCHS;
  }

  const normalized = [];
  const seen = new Set();

  for (const token of trimmedTokens) {
    const lowered = token.toLowerCase();
    if (lowered === 'all') {
      for (const arch of ALL_ANDROID_ARCHS_LIST) {
        if (!seen.has(arch)) {
          seen.add(arch);
          normalized.push(arch);
        }
      }
      continue;
    }

    const mapped = ARCH_ALIASES[lowered];
    if (!mapped || !VALID_ANDROID_ARCHS.has(mapped)) {
      throw new Error(
        `Unsupported Android architecture "${token}". Supported values: all, arm64, ${ALL_ANDROID_ARCHS_LIST.join(', ')}`,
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
 * Parse a boolean-like env/option value with strict validation.
 *
 * @param {unknown} value
 * @param {boolean} fallback
 * @param {string} [name]
 * @returns {boolean}
 */
function parseBooleanOption(value, fallback, name = 'option') {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  const normalized = String(value).trim().toLowerCase();
  if (normalized === '') {
    return fallback;
  }
  if (TRUE_VALUES.has(normalized)) {
    return true;
  }
  if (FALSE_VALUES.has(normalized)) {
    return false;
  }
  throw new Error(
    `Invalid boolean value "${value}" for ${name}. Expected true/false (or 1/0, yes/no, on/off).`,
  );
}

/**
 * Resolve final Android slimming options with precedence:
 * environment variables > app.json plugin options > defaults.
 *
 * @param {Record<string, unknown>} [pluginOptions]
 * @param {Record<string, string | undefined>} [env]
 */
function resolveAndroidSlimOptions(pluginOptions = {}, env = process.env) {
  const safeOptions = pluginOptions && typeof pluginOptions === 'object' ? pluginOptions : {};
  const safeEnv = env && typeof env === 'object' ? env : {};

  const optionArchs = normalizeAndroidArchitectures(
    safeOptions.architectures,
    DEFAULT_ANDROID_ARCHS,
  );
  const architectures =
    safeEnv.ANDROID_ARCHS !== undefined && String(safeEnv.ANDROID_ARCHS).trim() !== ''
      ? normalizeAndroidArchitectures(safeEnv.ANDROID_ARCHS, optionArchs)
      : optionArchs;

  const optionMinify = parseBooleanOption(
    safeOptions.minifyRelease,
    true,
    'minifyRelease',
  );
  const minifyRelease = parseBooleanOption(
    safeEnv.ANDROID_MINIFY_RELEASE,
    optionMinify,
    'ANDROID_MINIFY_RELEASE',
  );

  // Android Gradle Plugin requires minifyEnabled=true whenever shrinkResources=true.
  const optionShrink = parseBooleanOption(
    safeOptions.shrinkResources,
    minifyRelease,
    'shrinkResources',
  );
  const requestedShrink = parseBooleanOption(
    safeEnv.ANDROID_SHRINK_RESOURCES,
    minifyRelease ? optionShrink : false,
    'ANDROID_SHRINK_RESOURCES',
  );
  const shrinkResources = minifyRelease && requestedShrink;

  const optionCompress = parseBooleanOption(
    safeOptions.compressNativeLibs,
    true,
    'compressNativeLibs',
  );
  const compressNativeLibs = parseBooleanOption(
    safeEnv.ANDROID_COMPRESS_NATIVE_LIBS,
    optionCompress,
    'ANDROID_COMPRESS_NATIVE_LIBS',
  );

  return {
    architectures,
    minifyRelease,
    shrinkResources,
    compressNativeLibs,
  };
}

/**
 * Build the gradle.properties key-value pairs for the resolved options.
 *
 * @param {{architectures: string, minifyRelease: boolean, shrinkResources: boolean, compressNativeLibs: boolean}} resolvedOptions
 * @returns {Array<{key: string, value: string}>}
 */
function buildGradlePropertyEntries(resolvedOptions) {
  return [
    {
      key: 'reactNativeArchitectures',
      value: resolvedOptions.architectures,
    },
    {
      key: 'android.enableMinifyInReleaseBuilds',
      value: String(resolvedOptions.minifyRelease),
    },
    {
      key: 'android.enableShrinkResourcesInReleaseBuilds',
      value: String(resolvedOptions.shrinkResources),
    },
    {
      key: 'expo.useLegacyPackaging',
      value: String(resolvedOptions.compressNativeLibs),
    },
  ];
}

/**
 * Pure, strictly idempotent upsert of gradle.properties entries.
 * Existing matching keys are updated in place (and any duplicate occurrences
 * of managed keys are collapsed); missing keys are appended once.
 *
 * @param {Array<{type: string, key?: string, value?: string}>} properties
 * @param {{architectures: string, minifyRelease: boolean, shrinkResources: boolean, compressNativeLibs: boolean}} resolvedOptions
 */
function applyAndroidSlimGradleProperties(properties, resolvedOptions) {
  const entries = buildGradlePropertyEntries(resolvedOptions);
  const targetValues = new Map(entries.map(entry => [entry.key, entry.value]));
  const updatedKeys = new Set();
  const nextProperties = [];

  for (const item of Array.isArray(properties) ? properties : []) {
    if (item && item.type === 'property' && targetValues.has(item.key)) {
      if (updatedKeys.has(item.key)) {
        continue;
      }
      updatedKeys.add(item.key);
      nextProperties.push({
        type: 'property',
        key: item.key,
        value: targetValues.get(item.key),
      });
      continue;
    }
    nextProperties.push(item ? {...item} : item);
  }

  for (const entry of entries) {
    if (!updatedKeys.has(entry.key)) {
      nextProperties.push({
        type: 'property',
        key: entry.key,
        value: entry.value,
      });
    }
  }

  return nextProperties;
}

/**
 * Expo Config Plugin to slim Android release APKs via gradle.properties.
 */
function withAndroidReleaseSlim(config, options = {}) {
  return withGradleProperties(config, modConfig => {
    const resolved = resolveAndroidSlimOptions(options, process.env);
    modConfig.modResults = applyAndroidSlimGradleProperties(
      modConfig.modResults,
      resolved,
    );
    return modConfig;
  });
}

Object.assign(withAndroidReleaseSlim, {
  DEFAULT_ANDROID_ARCHS,
  ALL_ANDROID_ARCHS,
  ALL_ANDROID_ARCHS_LIST,
  normalizeAndroidArchitectures,
  parseBooleanOption,
  resolveAndroidSlimOptions,
  buildGradlePropertyEntries,
  applyAndroidSlimGradleProperties,
});

module.exports = withAndroidReleaseSlim;
