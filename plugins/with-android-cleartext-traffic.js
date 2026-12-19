const {AndroidConfig, withAndroidManifest} = require('expo/config-plugins');

/**
 * Locate the main `<application>` node inside a parsed AndroidManifest object.
 * Uses `AndroidConfig.Manifest.getMainApplicationOrThrow` whenever a named
 * `.MainApplication` entry is present, and falls back to a sole `<application>`
 * entry if `android:name` is omitted in minimal/mock manifests.
 *
 * @param {import('expo/config-plugins').AndroidConfig.Manifest.AndroidManifest} androidManifest
 */
function resolveMainApplication(androidManifest) {
  const applications = androidManifest?.manifest?.application;
  if (!Array.isArray(applications) || applications.length === 0) {
    throw new Error(
      'AndroidManifest.xml is missing the required <application> element.',
    );
  }

  const hasNamedMainApplication = applications.some(
    entry =>
      typeof entry?.$?.['android:name'] === 'string' &&
      entry.$['android:name'].endsWith('.MainApplication'),
  );
  if (hasNamedMainApplication) {
    return AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);
  }

  if (
    applications.length === 1 &&
    applications[0] &&
    typeof applications[0] === 'object'
  ) {
    return applications[0];
  }

  throw new Error(
    'AndroidManifest.xml is missing the required MainApplication <application> element.',
  );
}

/**
 * Pure, strictly idempotent transformation that sets
 * `android:usesCleartextTraffic` on the main `<application>` node while
 * preserving all other attributes and child elements.
 *
 * @param {import('expo/config-plugins').AndroidConfig.Manifest.AndroidManifest} androidManifest
 * @param {boolean} [enabled=true]
 */
function applyAndroidCleartextTraffic(androidManifest, enabled = true) {
  if (!androidManifest || typeof androidManifest !== 'object') {
    throw new TypeError('androidManifest must be an object.');
  }
  if (typeof enabled !== 'boolean') {
    throw new TypeError('enabled must be a boolean.');
  }

  const nextManifest = structuredClone(androidManifest);
  const mainApplication = resolveMainApplication(nextManifest);

  if (!mainApplication.$ || typeof mainApplication.$ !== 'object') {
    mainApplication.$ = {};
  }
  mainApplication.$['android:usesCleartextTraffic'] = enabled ? 'true' : 'false';

  return nextManifest;
}

/**
 * Expo Config Plugin to control `android:usesCleartextTraffic` in AndroidManifest.xml.
 * Enabled by default so release APKs can connect to self-hosted HTTP Screeps servers
 * (LAN IPs and public HTTP-only private servers).
 *
 * @param {import('expo/config').ExpoConfig} config
 * @param {{enabled?: boolean}} [options]
 */
function withAndroidCleartextTraffic(config, options = {}) {
  const safeOptions = options && typeof options === 'object' ? options : {};
  if (
    safeOptions.enabled !== undefined &&
    typeof safeOptions.enabled !== 'boolean'
  ) {
    throw new TypeError(
      'withAndroidCleartextTraffic option "enabled" must be a boolean.',
    );
  }
  const enabled = safeOptions.enabled ?? true;

  return withAndroidManifest(config, modConfig => {
    modConfig.modResults = applyAndroidCleartextTraffic(
      modConfig.modResults,
      enabled,
    );
    return modConfig;
  });
}

Object.assign(withAndroidCleartextTraffic, {
  applyAndroidCleartextTraffic,
});

module.exports = withAndroidCleartextTraffic;
