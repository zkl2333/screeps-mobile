import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_APP_JSON_PATH = path.resolve(__dirname, '..', 'app.json');
export const DEFAULT_ICON_PATH = path.resolve(__dirname, '..', 'assets', 'images', 'icon.png');
export const ASC_BASE_URL = 'https://api.appstoreconnect.apple.com/v1';

const SIMPLE_SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const BUNDLE_ID_RE = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const NON_NEGATIVE_INT_RE = /^\d+$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MATCH_V2_PREFIX = Buffer.from('match_encrypted_v2__', 'ascii');
const MATCH_V2_PBKDF2_ITERATIONS = 10_000;
const TRANSIENT_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);

/**
 * Normalize an App Store Connect .p8 private key from either raw PEM text
 * or Base64-encoded PEM text into LF-normalized PEM ending with a newline.
 *
 * @param {unknown} rawText
 * @returns {string}
 */
export function normalizePemPrivateKey(rawText) {
  if (typeof rawText !== 'string') {
    throw new Error('ASC .p8 private key must be a non-empty string.');
  }

  const normalizedInput = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalizedInput) {
    throw new Error('ASC .p8 private key is empty.');
  }

  let candidate = normalizedInput;
  if (!candidate.includes('-----BEGIN PRIVATE KEY-----')) {
    const compact = candidate.replace(/\s+/g, '');
    if (!compact || compact.length % 4 !== 0 || !BASE64_RE.test(compact)) {
      throw new Error(
        'Invalid ASC .p8 private key: expected PEM text containing "-----BEGIN PRIVATE KEY-----" or valid Base64-encoded PEM.',
      );
    }
    const decoded = Buffer.from(compact, 'base64')
      .toString('utf8')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .trim();
    candidate = decoded;
  }

  if (
    !candidate.includes('-----BEGIN PRIVATE KEY-----') ||
    !candidate.includes('-----END PRIVATE KEY-----')
  ) {
    throw new Error(
      'Invalid ASC .p8 private key: missing "-----BEGIN PRIVATE KEY-----" / "-----END PRIVATE KEY-----" boundary markers.',
    );
  }

  return `${candidate}\n`;
}

/**
 * Generate a standard App Store Connect API v1 ES256 JWT.
 *
 * @param {{keyId: string, issuerId: string, privateKeyPem: string, nowSeconds?: number}} params
 * @returns {string}
 */
export function createAscJwt({keyId, issuerId, privateKeyPem, nowSeconds}) {
  if (typeof keyId !== 'string' || !keyId.trim()) {
    throw new Error('ASC keyId must be a non-empty string.');
  }
  if (typeof issuerId !== 'string' || !issuerId.trim()) {
    throw new Error('ASC issuerId must be a non-empty string.');
  }

  const normalizedPem = normalizePemPrivateKey(privateKeyPem);
  const now =
    nowSeconds !== undefined
      ? (() => {
          if (typeof nowSeconds !== 'number' || !Number.isFinite(nowSeconds)) {
            throw new Error('nowSeconds must be a finite number when provided.');
          }
          return Math.floor(nowSeconds);
        })()
      : Math.floor(Date.now() / 1000);

  const header = {
    alg: 'ES256',
    kid: keyId.trim(),
    typ: 'JWT',
  };
  const payload = {
    iss: issuerId.trim(),
    iat: now - 30,
    exp: now + 900,
    aud: 'appstoreconnect-v1',
  };

  const encodedHeader = Buffer.from(JSON.stringify(header), 'utf8').toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: normalizedPem,
    dsaEncoding: 'ieee-p1363',
  });

  return `${signingInput}.${signature.toString('base64url')}`;
}

/**
 * Validate a strict Apple marketing version (X.Y.Z SemVer).
 *
 * @param {unknown} version
 * @param {string} [sourceLabel]
 * @returns {string}
 */
export function validateMarketingVersion(version, sourceLabel = 'version') {
  if (typeof version !== 'string') {
    throw new Error(`Invalid ${sourceLabel}: must be a non-empty X.Y.Z SemVer string.`);
  }
  const trimmed = version.trim();
  if (!SIMPLE_SEMVER_RE.test(trimmed)) {
    throw new Error(
      `Invalid ${sourceLabel} "${version}": expected strict X.Y.Z SemVer (for example "0.1.0" or "1.2.3").`,
    );
  }
  return trimmed;
}

/**
 * Read and validate iOS release configuration from Expo app.json.
 *
 * @param {string} [appJsonPath]
 * @param {string} [versionOverride]
 * @returns {{appName: string, scheme: string, bundleId: string, marketingVersion: string, floorBuildNumber: number}}
 */
export function readIosAppConfig(appJsonPath = DEFAULT_APP_JSON_PATH, versionOverride) {
  const rawText = fs.readFileSync(appJsonPath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new Error(
      `Failed to parse JSON in ${appJsonPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!parsed || typeof parsed !== 'object' || !parsed.expo || typeof parsed.expo !== 'object') {
    throw new Error(`Invalid app.json (${appJsonPath}): missing top-level "expo" object.`);
  }

  const expo = parsed.expo;
  if (typeof expo.name !== 'string' || !expo.name.trim()) {
    throw new Error(`Invalid app.json (${appJsonPath}): missing non-empty "expo.name".`);
  }
  const appName = expo.name.trim();
  const scheme = appName.replace(/[^a-zA-Z0-9]/g, '');
  if (!scheme) {
    throw new Error(
      `Invalid app.json (${appJsonPath}): "expo.name" ("${appName}") yields an empty iOS Xcode scheme after removing non-alphanumeric characters.`,
    );
  }

  const iosConfig = expo.ios;
  if (!iosConfig || typeof iosConfig !== 'object') {
    throw new Error(`Invalid app.json (${appJsonPath}): missing "expo.ios" object.`);
  }

  const bundleId =
    typeof iosConfig.bundleIdentifier === 'string' ? iosConfig.bundleIdentifier.trim() : '';
  if (!bundleId || !BUNDLE_ID_RE.test(bundleId)) {
    throw new Error(
      `Invalid app.json (${appJsonPath}): missing or malformed "expo.ios.bundleIdentifier".`,
    );
  }

  const hasOverride =
    versionOverride !== undefined &&
    versionOverride !== null &&
    String(versionOverride).trim() !== '';
  const marketingVersion = hasOverride
    ? validateMarketingVersion(String(versionOverride), 'version override')
    : validateMarketingVersion(expo.version, 'expo.version');

  let floorBuildNumber = 0;
  if (
    iosConfig.buildNumber !== undefined &&
    iosConfig.buildNumber !== null &&
    String(iosConfig.buildNumber).trim() !== ''
  ) {
    const rawBuild = String(iosConfig.buildNumber).trim();
    if (!NON_NEGATIVE_INT_RE.test(rawBuild)) {
      throw new Error(
        `Invalid app.json (${appJsonPath}): "expo.ios.buildNumber" must be a non-negative integer string (received ${JSON.stringify(iosConfig.buildNumber)}).`,
      );
    }
    floorBuildNumber = Number.parseInt(rawBuild, 10);
  }

  return {
    appName,
    scheme,
    bundleId,
    marketingVersion,
    floorBuildNumber,
  };
}

/**
 * Inspect a PNG binary buffer for dimensions, alpha color types (4 or 6), and tRNS chunks.
 *
 * @param {Buffer|Uint8Array} inputBuffer
 * @returns {{width: number, height: number, colorType: number, hasAlpha: boolean, hasTrnsChunk: boolean}}
 */
export function inspectPngOpaque(inputBuffer) {
  const buf = Buffer.isBuffer(inputBuffer)
    ? inputBuffer
    : inputBuffer instanceof Uint8Array
      ? Buffer.from(inputBuffer.buffer, inputBuffer.byteOffset, inputBuffer.byteLength)
      : null;

  if (!buf || buf.length < 33) {
    throw new Error('Invalid PNG: buffer is empty or truncated.');
  }

  if (!buf.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new Error('Invalid PNG: file does not start with the standard PNG signature.');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = -1;
  let sawIhdr = false;
  let sawIend = false;
  let hasTrnsChunk = false;

  while (offset < buf.length) {
    if (offset + 12 > buf.length) {
      throw new Error(`Invalid PNG: truncated chunk header at byte offset ${offset}.`);
    }
    const length = buf.readUInt32BE(offset);
    const chunkType = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const chunkEnd = dataStart + length + 4; // payload + CRC32

    if (chunkEnd > buf.length) {
      throw new Error(`Invalid PNG: chunk "${chunkType}" at byte offset ${offset} is truncated.`);
    }

    if (!sawIhdr) {
      if (chunkType !== 'IHDR' || length !== 13) {
        throw new Error(`Invalid PNG: expected 13-byte IHDR as first chunk, got "${chunkType}" (${length} bytes).`);
      }
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      colorType = buf[dataStart + 9];
      if (width <= 0 || height <= 0) {
        throw new Error(`Invalid PNG: IHDR dimensions must be positive (${width}x${height}).`);
      }
      sawIhdr = true;
    } else if (chunkType === 'tRNS') {
      hasTrnsChunk = true;
    } else if (chunkType === 'IEND') {
      sawIend = true;
      break;
    }

    offset = chunkEnd;
  }

  if (!sawIhdr) {
    throw new Error('Invalid PNG: missing IHDR chunk.');
  }
  if (!sawIend) {
    throw new Error('Invalid PNG: missing IEND chunk.');
  }

  const hasAlpha = colorType === 4 || colorType === 6;

  return {
    width,
    height,
    colorType,
    hasAlpha,
    hasTrnsChunk,
  };
}

/**
 * Compute the next iOS TestFlight build number from ASC /v1/builds data and a local floor.
 *
 * @param {Array<Record<string, any>>} builds
 * @param {number} [floorBuildNumber=0]
 * @returns {number}
 */
export function computeNextBuildNumber(builds, floorBuildNumber = 0) {
  if (!Array.isArray(builds)) {
    throw new Error('builds must be an array.');
  }
  if (!Number.isInteger(floorBuildNumber) || floorBuildNumber < 0) {
    throw new Error(`floorBuildNumber must be a non-negative integer (received ${floorBuildNumber}).`);
  }

  let maxBuild = 0;
  for (const item of builds) {
    const rawVersion = item?.attributes?.version;
    if (rawVersion === undefined || rawVersion === null) {
      continue;
    }
    const trimmed = String(rawVersion).trim();
    if (!NON_NEGATIVE_INT_RE.test(trimmed)) {
      continue;
    }
    const numeric = Number.parseInt(trimmed, 10);
    if (Number.isSafeInteger(numeric) && numeric > maxBuild) {
      maxBuild = numeric;
    }
  }

  if (maxBuild > 0) {
    return Math.max(maxBuild + 1, floorBuildNumber);
  }
  return Math.max(1, floorBuildNumber);
}

/**
 * Select the target external TestFlight beta group.
 *
 * @param {Array<Record<string, any>>} groups
 * @param {string} [requestedGroupName]
 * @returns {Record<string, any> | null}
 */
export function selectExternalBetaGroup(groups, requestedGroupName) {
  if (!Array.isArray(groups)) {
    throw new Error('groups must be an array.');
  }

  const externalGroups = groups.filter(group => group?.attributes?.isInternalGroup !== true);
  const requested = typeof requestedGroupName === 'string' ? requestedGroupName.trim() : '';

  if (requested) {
    const matched = externalGroups.find(group => group?.attributes?.name === requested);
    if (matched) {
      return matched;
    }
    const availableNames = externalGroups
      .map(group => String(group?.attributes?.name ?? '').trim())
      .filter(Boolean);
    const availableLabel = availableNames.length > 0 ? availableNames.join(', ') : '(none)';
    throw new Error(
      `External betaGroup "${requested}" not found. Available external groups: ${availableLabel}`,
    );
  }

  if (externalGroups.length === 0) {
    return null;
  }

  const preferred = externalGroups.find(group => group?.attributes?.name === '外部测试');
  if (preferred) {
    return preferred;
  }

  return externalGroups[0];
}

/**
 * Escape XML text characters for plist values.
 *
 * @param {string} value
 * @returns {string}
 */
function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Build an Xcode ExportOptions.plist configured for either Apple Cloud Signing (automatic)
 * or Match/local certificate signing (manual).
 *
 * @param {{
 *   teamId: string,
 *   signingStyle?: 'automatic' | 'manual',
 *   destination?: string,
 *   bundleId?: string,
 *   profileName?: string,
 *   signingCertificate?: string,
 *   stripSwiftSymbols?: boolean,
 *   uploadSymbols?: boolean,
 *   manageAppVersionAndBuildNumber?: boolean,
 * }} options
 * @returns {string}
 */
export function buildExportOptionsPlist({
  teamId,
  signingStyle = 'automatic',
  destination,
  bundleId,
  profileName,
  signingCertificate = 'Apple Distribution',
  stripSwiftSymbols = true,
  uploadSymbols = true,
  manageAppVersionAndBuildNumber = false,
}) {
  if (typeof teamId !== 'string' || !teamId.trim()) {
    throw new Error('teamId must be a non-empty string.');
  }

  const normalizedStyle =
    typeof signingStyle === 'string' ? signingStyle.trim().toLowerCase() : '';
  if (normalizedStyle !== 'automatic' && normalizedStyle !== 'manual') {
    throw new Error(
      `Invalid signingStyle "${signingStyle}": expected "automatic" or "manual".`,
    );
  }

  const escapedTeamId = escapeXml(teamId.trim());
  const uploadSymbolsTag = uploadSymbols ? '<true/>' : '<false/>';
  const manageVersionTag = manageAppVersionAndBuildNumber ? '<true/>' : '<false/>';

  if (normalizedStyle === 'automatic') {
    const resolvedDestination =
      typeof destination === 'string' && destination.trim() ? destination.trim() : 'upload';
    const escapedDestination = escapeXml(resolvedDestination);

    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      '<dict>',
      '  <key>destination</key>',
      `  <string>${escapedDestination}</string>`,
      '  <key>manageAppVersionAndBuildNumber</key>',
      `  ${manageVersionTag}`,
      '  <key>method</key>',
      '  <string>app-store-connect</string>',
      '  <key>signingStyle</key>',
      '  <string>automatic</string>',
      '  <key>teamID</key>',
      `  <string>${escapedTeamId}</string>`,
      '  <key>uploadSymbols</key>',
      `  ${uploadSymbolsTag}`,
      '</dict>',
      '</plist>',
      '',
    ].join('\n');
  }

  if (typeof bundleId !== 'string' || !bundleId.trim()) {
    throw new Error('bundleId must be a non-empty string when signingStyle is "manual".');
  }
  if (typeof profileName !== 'string' || !profileName.trim()) {
    throw new Error('profileName must be a non-empty string when signingStyle is "manual".');
  }
  if (typeof signingCertificate !== 'string' || !signingCertificate.trim()) {
    throw new Error('signingCertificate must be a non-empty string when signingStyle is "manual".');
  }

  const resolvedDestination =
    typeof destination === 'string' && destination.trim() ? destination.trim() : 'export';
  const escapedDestination = escapeXml(resolvedDestination);
  const escapedBundleId = escapeXml(bundleId.trim());
  const escapedProfileName = escapeXml(profileName.trim());
  const escapedSigningCertificate = escapeXml(signingCertificate.trim());
  const stripSwiftSymbolsTag = stripSwiftSymbols ? '<true/>' : '<false/>';

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>destination</key>',
    `  <string>${escapedDestination}</string>`,
    '  <key>manageAppVersionAndBuildNumber</key>',
    `  ${manageVersionTag}`,
    '  <key>method</key>',
    '  <string>app-store-connect</string>',
    '  <key>provisioningProfiles</key>',
    '  <dict>',
    `    <key>${escapedBundleId}</key>`,
    `    <string>${escapedProfileName}</string>`,
    '  </dict>',
    '  <key>signingCertificate</key>',
    `  <string>${escapedSigningCertificate}</string>`,
    '  <key>signingStyle</key>',
    '  <string>manual</string>',
    '  <key>stripSwiftSymbols</key>',
    `  ${stripSwiftSymbolsTag}`,
    '  <key>teamID</key>',
    `  <string>${escapedTeamId}</string>`,
    '  <key>uploadSymbols</key>',
    `  ${uploadSymbolsTag}`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

/**
 * Decrypt a Fastlane Match v2 encrypted payload (raw binary or Base64-wrapped).
 *
 * Format: "match_encrypted_v2__" (20B) | salt (8B) | authTag (16B) | ciphertext (>=1B)
 * KDF: PBKDF2-HMAC-SHA256(password, salt, 10000, 68) -> key(32B) | iv(12B) | aad(24B)
 * Cipher: AES-256-GCM
 *
 * @param {Buffer|Uint8Array} inputBuffer
 * @param {string} password
 * @param {string} [expectedExt='']
 * @returns {Buffer}
 */
export function decryptMatchPayload(inputBuffer, password, expectedExt = '') {
  const buf = Buffer.isBuffer(inputBuffer)
    ? inputBuffer
    : inputBuffer instanceof Uint8Array
      ? Buffer.from(inputBuffer.buffer, inputBuffer.byteOffset, inputBuffer.byteLength)
      : null;

  if (!buf || buf.length === 0) {
    throw new Error('Match payload buffer must be non-empty.');
  }

  if (typeof password !== 'string') {
    throw new Error('Match password must be a non-empty string.');
  }
  const cleanPassword = password.replace(/^[\r\n]+|[\r\n]+$/g, '');
  if (!cleanPassword) {
    throw new Error('Match password is empty after stripping leading/trailing line breaks.');
  }

  let blob = buf;
  if (
    blob.length < MATCH_V2_PREFIX.length ||
    !blob.subarray(0, MATCH_V2_PREFIX.length).equals(MATCH_V2_PREFIX)
  ) {
    const compact = buf.toString('ascii').replace(/\s+/g, '');
    if (!compact || compact.length % 4 !== 0 || !BASE64_RE.test(compact)) {
      throw new Error(
        'Invalid Match v2 payload: missing "match_encrypted_v2__" header and not valid Base64.',
      );
    }
    blob = Buffer.from(compact, 'base64');
  }

  if (
    blob.length < 45 ||
    !blob.subarray(0, MATCH_V2_PREFIX.length).equals(MATCH_V2_PREFIX)
  ) {
    throw new Error(
      `Invalid Match v2 payload: expected "match_encrypted_v2__" header and at least 45 bytes (got ${blob.length} bytes).`,
    );
  }

  const salt = blob.subarray(20, 28);
  const authTag = blob.subarray(28, 44);
  const ciphertext = blob.subarray(44);

  const derived = crypto.pbkdf2Sync(
    Buffer.from(cleanPassword, 'utf8'),
    salt,
    MATCH_V2_PBKDF2_ITERATIONS,
    68,
    'sha256',
  );
  const key = derived.subarray(0, 32);
  const iv = derived.subarray(32, 44);
  const aad = derived.subarray(44, 68);

  let plain;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);
    plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error(
      'Failed to decrypt Match v2 payload: authentication failed (incorrect password or corrupted payload).',
    );
  }

  const ext = typeof expectedExt === 'string' ? expectedExt.trim().toLowerCase() : '';
  if (ext === '.cer' || ext === '.p12') {
    const isDerOrPem =
      plain.length > 64 &&
      (plain[0] === 0x30 || plain.includes(Buffer.from('-----BEGIN ', 'ascii')));
    if (!isDerOrPem) {
      throw new Error(
        `Decrypted Match payload failed ${ext} validation: expected DER (0x30) or PEM header with length > 64 bytes (got ${plain.length} bytes).`,
      );
    }
  } else if (ext === '.mobileprovision') {
    const hasProvisionMarkers =
      plain.includes(Buffer.from('<?xml', 'ascii')) &&
      plain.includes(Buffer.from('UUID', 'ascii'));
    if (!hasProvisionMarkers) {
      throw new Error(
        'Decrypted Match payload failed .mobileprovision validation: missing expected XML/UUID markers.',
      );
    }
  }

  return plain;
}

/**
 * Escape a string for safe inclusion inside double-quoted Xcode pbxproj values.
 *
 * @param {string} value
 * @returns {string}
 */
function escapePbxprojQuoted(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

const SIGNING_SETTING_LINE_RE =
  /^[ \t]*(?:"?(?:CODE_SIGN_STYLE|CODE_SIGN_IDENTITY|DEVELOPMENT_TEAM|PROVISIONING_PROFILE_SPECIFIER|PROVISIONING_PROFILE)"?|"CODE_SIGN_IDENTITY\[sdk=iphoneos\*\]"|CODE_SIGN_IDENTITY\[sdk=iphoneos\*\])\s*=\s*[^;]*;\s*$/;
const PRODUCT_BUNDLE_ID_LINE_RE =
  /^([ \t]*)PRODUCT_BUNDLE_IDENTIFIER\s*=\s*(?:"([^"]*)"|([^;\s]+))\s*;\s*$/;

/**
 * Patch an Xcode project.pbxproj file in memory so the target matching `bundleId`
 * uses manual code signing without touching other targets (such as Pods or extensions).
 *
 * @param {string} pbxprojText
 * @param {{
 *   bundleId: string,
 *   teamId: string,
 *   profileName: string,
 *   codeSignIdentity?: string,
 * }} options
 * @returns {string}
 */
export function patchPbxprojManualSigning(
  pbxprojText,
  {bundleId, teamId, profileName, codeSignIdentity = 'Apple Distribution'},
) {
  if (typeof pbxprojText !== 'string' || !pbxprojText.trim()) {
    throw new Error('pbxprojText must be a non-empty string.');
  }
  if (typeof bundleId !== 'string' || !bundleId.trim()) {
    throw new Error('bundleId must be a non-empty string.');
  }
  if (typeof teamId !== 'string' || !teamId.trim()) {
    throw new Error('teamId must be a non-empty string.');
  }
  if (typeof profileName !== 'string' || !profileName.trim()) {
    throw new Error('profileName must be a non-empty string.');
  }
  if (typeof codeSignIdentity !== 'string' || !codeSignIdentity.trim()) {
    throw new Error('codeSignIdentity must be a non-empty string.');
  }

  const trimmedBundleId = bundleId.trim();
  const trimmedTeamId = teamId.trim();
  const escapedProfileName = escapePbxprojQuoted(profileName.trim());
  const escapedIdentity = escapePbxprojQuoted(codeSignIdentity.trim());
  const lineEnding = pbxprojText.includes('\r\n') ? '\r\n' : '\n';

  // Replace ProvisioningStyle = Automatic; across the project file.
  const source = pbxprojText.replace(
    /ProvisioningStyle\s*=\s*Automatic\s*;/g,
    'ProvisioningStyle = Manual;',
  );

  // Locate each `buildSettings = { ... };` block using a string/comment-aware brace scan.
  const headerRe = /buildSettings\s*=\s*\{/g;
  const segments = [];
  let cursor = 0;
  let matchedBlocks = 0;

  while (true) {
    headerRe.lastIndex = cursor;
    const match = headerRe.exec(source);
    if (!match) {
      break;
    }

    const openBraceIdx = match.index + match[0].length - 1;
    let depth = 1;
    let i = openBraceIdx + 1;
    let inString = false;
    let inBlockComment = false;
    let inLineComment = false;

    while (i < source.length && depth > 0) {
      const ch = source[i];
      const next = source[i + 1];

      if (inLineComment) {
        if (ch === '\n') {
          inLineComment = false;
        }
        i += 1;
        continue;
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i += 2;
          continue;
        }
        i += 1;
        continue;
      }
      if (inString) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === '"') {
          inString = false;
        }
        i += 1;
        continue;
      }

      if (ch === '"') {
        inString = true;
        i += 1;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i += 2;
        continue;
      }
      if (ch === '/' && next === '/') {
        inLineComment = true;
        i += 2;
        continue;
      }
      if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          break;
        }
      }
      i += 1;
    }

    if (depth !== 0) {
      throw new Error('Malformed project.pbxproj: unclosed buildSettings block.');
    }

    const closeBraceIdx = i;
    const blockBody = source.slice(openBraceIdx + 1, closeBraceIdx);
    const lines = blockBody.split(/\r?\n/);

    const hasMatchingBundleId = lines.some(line => {
      const m = PRODUCT_BUNDLE_ID_LINE_RE.exec(line);
      if (!m) {
        return false;
      }
      const value = m[2] !== undefined ? m[2] : m[3];
      return value === trimmedBundleId;
    });

    if (!hasMatchingBundleId) {
      segments.push(source.slice(cursor, closeBraceIdx + 1));
      cursor = closeBraceIdx + 1;
      continue;
    }

    matchedBlocks += 1;
    const updatedLines = [];
    for (const line of lines) {
      if (SIGNING_SETTING_LINE_RE.test(line)) {
        continue;
      }
      updatedLines.push(line);

      const bundleMatch = PRODUCT_BUNDLE_ID_LINE_RE.exec(line);
      if (bundleMatch) {
        const value = bundleMatch[2] !== undefined ? bundleMatch[2] : bundleMatch[3];
        if (value === trimmedBundleId) {
          const indent = bundleMatch[1];
          updatedLines.push(`${indent}CODE_SIGN_STYLE = Manual;`);
          updatedLines.push(`${indent}CODE_SIGN_IDENTITY = "${escapedIdentity}";`);
          updatedLines.push(`${indent}"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "${escapedIdentity}";`);
          updatedLines.push(`${indent}DEVELOPMENT_TEAM = ${trimmedTeamId};`);
          updatedLines.push(`${indent}PROVISIONING_PROFILE_SPECIFIER = "${escapedProfileName}";`);
        }
      }
    }

    segments.push(source.slice(cursor, openBraceIdx + 1));
    segments.push(updatedLines.join(lineEnding));
    segments.push('}');
    cursor = closeBraceIdx + 1;
  }

  if (matchedBlocks === 0) {
    throw new Error(
      `No buildSettings block in project.pbxproj matched PRODUCT_BUNDLE_IDENTIFIER "${trimmedBundleId}".`,
    );
  }

  segments.push(source.slice(cursor));
  return segments.join('');
}

/**
 * Sleep for a number of milliseconds.
 *
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise(resolve => {
    setTimeout(resolve, ms);
  });
}

/**
 * Format an ASC HTTP error body concisely without leaking headers or tokens.
 * Expands `err.meta.associatedErrors` entries so 409 validation failures expose exact paths/details.
 *
 * @param {string | Record<string, any> | null | undefined} rawBody
 * @returns {string}
 */
export function formatAscErrorBody(rawBody) {
  let parsed = null;
  let trimmed = '';

  if (rawBody && typeof rawBody === 'object') {
    parsed = rawBody;
  } else {
    trimmed = typeof rawBody === 'string' ? rawBody.trim() : '';
    if (!trimmed) {
      return '(empty response body)';
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      // Fall through to truncated raw body.
    }
  }

  if (Array.isArray(parsed?.errors) && parsed.errors.length > 0) {
    const formatted = parsed.errors
      .map(err => {
        const base = [err?.code, err?.title, err?.detail].filter(Boolean).join(': ');
        const associated = err?.meta?.associatedErrors;
        if (!associated || typeof associated !== 'object' || Array.isArray(associated)) {
          return base;
        }
        const assocParts = [];
        for (const [resourcePath, subErrors] of Object.entries(associated)) {
          const list = Array.isArray(subErrors) ? subErrors : [subErrors];
          const formattedSubs = list
            .map(sub => [sub?.code, sub?.title, sub?.detail].filter(Boolean).join(': '))
            .filter(Boolean);
          if (formattedSubs.length > 0) {
            assocParts.push(`${resourcePath} -> ${formattedSubs.join('; ')}`);
          }
        }
        if (assocParts.length === 0) {
          return base;
        }
        return `${base} [associatedErrors: ${assocParts.join(' | ')}]`;
      })
      .filter(Boolean);
    if (formatted.length > 0) {
      return formatted.join(' | ');
    }
  }

  if (trimmed) {
    return trimmed.length > 600 ? `${trimmed.slice(0, 600)}...` : trimmed;
  }
  const serialized = JSON.stringify(rawBody);
  return serialized.length > 600 ? `${serialized.slice(0, 600)}...` : serialized;
}

/**
 * Perform an App Store Connect API request with safe retry behavior.
 * Retries transient HTTP statuses (429/500/502/503/504) and transient network errors on GET requests.
 * Non-GET requests are not retried automatically to avoid duplicate side effects.
 *
 * @param {{
 *   method: string,
 *   apiPath: string,
 *   token: string,
 *   body?: Record<string, any> | null,
 *   allowedStatuses?: number[],
 *   maxAttempts?: number,
 *   fetchImpl?: typeof fetch,
 *   sleepImpl?: (ms: number) => Promise<void>,
 * }} params
 * @returns {Promise<{status: number, data: Record<string, any>}>}
 */
export async function ascRequestRaw({
  method,
  apiPath,
  token,
  body = null,
  allowedStatuses = [],
  maxAttempts = 4,
  fetchImpl = fetch,
  sleepImpl = sleep,
}) {
  const upperMethod = method.toUpperCase();
  const isGet = upperMethod === 'GET';
  const attempts = isGet ? Math.max(1, maxAttempts) : 1;
  const url = apiPath.startsWith('http://') || apiPath.startsWith('https://')
    ? apiPath
    : `${ASC_BASE_URL}${apiPath}`;
  const allowedSet = new Set(allowedStatuses);

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  let payload;
  if (body !== null && body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        method: upperMethod,
        headers,
        body: payload,
        signal: AbortSignal.timeout(30_000),
      });

      const rawText = await response.text();
      let parsed = {};
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = {raw: rawText};
        }
      }

      if (response.ok || allowedSet.has(response.status)) {
        return {status: response.status, data: parsed};
      }

      if (isGet && TRANSIENT_HTTP_STATUSES.has(response.status) && attempt < attempts) {
        const retryAfterRaw = response.headers?.get?.('retry-after');
        const retryAfterSec = retryAfterRaw ? Number.parseInt(retryAfterRaw, 10) : Number.NaN;
        const delaySec =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0 && retryAfterSec <= 60
            ? retryAfterSec
            : 2 ** attempt;
        console.error(
          `[retry] ASC API ${upperMethod} ${apiPath} returned HTTP ${response.status}; retrying in ${delaySec}s (${attempt}/${attempts})...`,
        );
        await sleepImpl(delaySec * 1000);
        continue;
      }

      throw new Error(
        `ASC API ${upperMethod} ${apiPath} failed with HTTP ${response.status}: ${formatAscErrorBody(rawText)}`,
      );
    } catch (error) {
      const isAlreadyAscHttpError =
        error instanceof Error && error.message.startsWith(`ASC API ${upperMethod} `);
      if (isAlreadyAscHttpError) {
        throw error;
      }

      if (isGet && attempt < attempts) {
        const delaySec = 2 ** attempt;
        const errName = error instanceof Error ? error.name : 'NetworkError';
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error(
          `[retry] ASC API ${upperMethod} ${apiPath} transient network error (${errName}: ${errMsg}); retrying in ${delaySec}s (${attempt}/${attempts})...`,
        );
        await sleepImpl(delaySec * 1000);
        continue;
      }

      const errMsg = error instanceof Error ? error.message : String(error);
      throw new Error(
        `ASC API ${upperMethod} ${apiPath} failed after ${attempt} attempt(s): ${errMsg}`,
      );
    }
  }

  throw new Error(`ASC API ${upperMethod} ${apiPath} exhausted retries.`);
}

/**
 * Convenience wrapper around ascRequestRaw returning the parsed JSON response.
 */
async function ascRequest(params) {
  const {data} = await ascRequestRaw(params);
  return data;
}

/**
 * Follow ASC pagination links.next and collect all items from `data`.
 */
async function ascListAll({apiPath, token, fetchImpl = fetch, sleepImpl = sleep}) {
  const items = [];
  let nextUrl = apiPath;
  while (nextUrl) {
    const resp = await ascRequest({
      method: 'GET',
      apiPath: nextUrl,
      token,
      fetchImpl,
      sleepImpl,
    });
    if (Array.isArray(resp?.data)) {
      items.push(...resp.data);
    }
    nextUrl = typeof resp?.links?.next === 'string' && resp.links.next ? resp.links.next : null;
  }
  return items;
}

/**
 * Find an active, non-expired IOS_APP_STORE provisioning profile bound to `bundleId`
 * and `certId`, or delete conflicting same-name profiles and create a fresh one via ASC API.
 *
 * @param {{
 *   bundleId: string,
 *   certId: string,
 *   profileName?: string,
 *   token: string,
 *   nowMs?: number,
 *   fetchImpl?: typeof fetch,
 *   sleepImpl?: (ms: number) => Promise<void>,
 * }} params
 * @returns {Promise<{
 *   profileId: string,
 *   name: string,
 *   bundleId: string,
 *   profileContentBase64: string,
 *   created: boolean,
 * }>}
 */
export async function ensureAppStoreProfile({
  bundleId,
  certId,
  profileName,
  token,
  nowMs,
  fetchImpl = fetch,
  sleepImpl = sleep,
}) {
  if (typeof bundleId !== 'string' || !bundleId.trim()) {
    throw new Error('bundleId must be a non-empty string.');
  }
  if (typeof certId !== 'string' || !certId.trim()) {
    throw new Error('certId must be a non-empty string.');
  }
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('ASC token must be a non-empty string.');
  }

  const trimmedBundleId = bundleId.trim();
  const trimmedCertId = certId.trim();
  const resolvedProfileName =
    typeof profileName === 'string' && profileName.trim()
      ? profileName.trim()
      : `match AppStore ${trimmedBundleId}`;
  const effectiveNowMs =
    nowMs !== undefined
      ? (() => {
          if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
            throw new Error('nowMs must be a finite number when provided.');
          }
          return nowMs;
        })()
      : Date.now();

  // Step 1: Resolve bundleId resource ID.
  const bundleQuery = new URLSearchParams({
    'filter[identifier]': trimmedBundleId,
    limit: '20',
  });
  const bundleResp = await ascRequest({
    method: 'GET',
    apiPath: `/bundleIds?${bundleQuery.toString()}`,
    token,
    fetchImpl,
    sleepImpl,
  });
  const bundleItems = Array.isArray(bundleResp?.data) ? bundleResp.data : [];
  const matchedBundle = bundleItems.find(
    item => item?.attributes?.identifier === trimmedBundleId && item?.id,
  );
  if (!matchedBundle) {
    throw new Error(
      `No App Store Connect bundleId resource found for "${trimmedBundleId}".`,
    );
  }
  const bidId = matchedBundle.id;

  // Step 2: Inspect existing profiles for this bundleId.
  // Note: /bundleIds/{id}/profiles rejects `include=certificates` with HTTP 400 PARAMETER_ERROR.ILLEGAL.
  const profilesQuery = new URLSearchParams({
    limit: '50',
  });
  const bundleProfiles = await ascListAll({
    apiPath: `/bundleIds/${encodeURIComponent(bidId)}/profiles?${profilesQuery.toString()}`,
    token,
    fetchImpl,
    sleepImpl,
  });

  const validCandidates = [];
  for (const profile of bundleProfiles) {
    const attrs = profile?.attributes;
    if (!profile?.id || !attrs) {
      continue;
    }
    if (attrs.profileType !== 'IOS_APP_STORE' || attrs.profileState !== 'ACTIVE') {
      continue;
    }
    if (attrs.expirationDate !== undefined && attrs.expirationDate !== null && attrs.expirationDate !== '') {
      const expMs = Date.parse(String(attrs.expirationDate));
      if (!Number.isFinite(expMs) || expMs <= effectiveNowMs) {
        continue;
      }
    }

    const inlineCertData = profile?.relationships?.certificates?.data;
    let hasCert = false;
    if (Array.isArray(inlineCertData)) {
      hasCert = inlineCertData.some(cert => cert?.id === trimmedCertId);
    } else {
      const certItems = await ascListAll({
        apiPath: `/profiles/${encodeURIComponent(profile.id)}/certificates?limit=50`,
        token,
        fetchImpl,
        sleepImpl,
      });
      hasCert = certItems.some(cert => cert?.id === trimmedCertId);
    }

    if (hasCert) {
      validCandidates.push(profile);
    }
  }

  // Step 3: Reuse an existing valid profile (preferring exact profileName match).
  if (validCandidates.length > 0) {
    const chosen =
      validCandidates.find(item => item?.attributes?.name === resolvedProfileName) ??
      validCandidates[0];
    let profileContentBase64 = chosen?.attributes?.profileContent;
    let chosenName = chosen?.attributes?.name || resolvedProfileName;

    if (typeof profileContentBase64 !== 'string' || !profileContentBase64.trim()) {
      const detailResp = await ascRequest({
        method: 'GET',
        apiPath: `/profiles/${encodeURIComponent(chosen.id)}`,
        token,
        fetchImpl,
        sleepImpl,
      });
      profileContentBase64 = detailResp?.data?.attributes?.profileContent;
      if (detailResp?.data?.attributes?.name) {
        chosenName = detailResp.data.attributes.name;
      }
    }

    if (typeof profileContentBase64 !== 'string' || !profileContentBase64.trim()) {
      throw new Error(
        `Existing ASC profile ${chosen.id} ("${chosenName}") is missing profileContent.`,
      );
    }

    return {
      profileId: chosen.id,
      name: chosenName,
      bundleId: trimmedBundleId,
      profileContentBase64,
      created: false,
    };
  }

  // Step 4: Clean up any stale/conflicting same-name profiles before creating a new one.
  const staleProfileIds = new Set();
  for (const profile of bundleProfiles) {
    if (profile?.id && profile?.attributes?.name === resolvedProfileName) {
      staleProfileIds.add(profile.id);
    }
  }

  const nameQuery = new URLSearchParams({
    'filter[name]': resolvedProfileName,
    limit: '20',
  });
  const byNameResp = await ascRequest({
    method: 'GET',
    apiPath: `/profiles?${nameQuery.toString()}`,
    token,
    fetchImpl,
    sleepImpl,
  });
  const byNameProfiles = Array.isArray(byNameResp?.data) ? byNameResp.data : [];
  for (const profile of byNameProfiles) {
    if (profile?.id && profile?.attributes?.name === resolvedProfileName) {
      staleProfileIds.add(profile.id);
    }
  }

  for (const staleId of staleProfileIds) {
    await ascRequestRaw({
      method: 'DELETE',
      apiPath: `/profiles/${encodeURIComponent(staleId)}`,
      token,
      allowedStatuses: [200, 204, 404],
      fetchImpl,
      sleepImpl,
    });
  }

  const createResp = await ascRequest({
    method: 'POST',
    apiPath: '/profiles',
    token,
    body: {
      data: {
        type: 'profiles',
        attributes: {
          name: resolvedProfileName,
          profileType: 'IOS_APP_STORE',
        },
        relationships: {
          bundleId: {
            data: {type: 'bundleIds', id: bidId},
          },
          certificates: {
            data: [{type: 'certificates', id: trimmedCertId}],
          },
        },
      },
    },
    fetchImpl,
    sleepImpl,
  });

  const createdData = createResp?.data;
  const createdId = createdData?.id;
  const createdContent = createdData?.attributes?.profileContent;
  const createdName = createdData?.attributes?.name || resolvedProfileName;

  if (!createdId || typeof createdContent !== 'string' || !createdContent.trim()) {
    throw new Error(
      `ASC API POST /profiles returned an incomplete profile payload for "${resolvedProfileName}".`,
    );
  }

  return {
    profileId: createdId,
    name: createdName,
    bundleId: trimmedBundleId,
    profileContentBase64: createdContent,
    created: true,
  };
}

/**
 * Parse CLI flags in `--key value` or `--key=value` format.
 *
 * @param {string[]} args
 * @returns {Record<string, string>}
 */
function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected positional argument "${token}".`);
    }
    const eqIdx = token.indexOf('=');
    if (eqIdx !== -1) {
      const name = token.slice(2, eqIdx);
      const value = token.slice(eqIdx + 1);
      if (!name) {
        throw new Error(`Malformed flag "${token}".`);
      }
      flags[name] = value;
      continue;
    }
    const name = token.slice(2);
    if (!name) {
      throw new Error(`Malformed flag "${token}".`);
    }
    if (i + 1 >= args.length) {
      throw new Error(`Missing value for --${name}.`);
    }
    flags[name] = args[i + 1];
    i += 1;
  }
  return flags;
}

function requireFlag(flags, name) {
  const value = flags[name];
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Missing required flag --${name}.`);
  }
  return value.trim();
}

function parseBoolFlag(value, defaultValue, flagName) {
  if (value === undefined) {
    return defaultValue;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no') {
    return false;
  }
  throw new Error(`Invalid boolean value "${value}" for --${flagName}. Expected true or false.`);
}

function parsePositiveIntFlag(value, defaultValue, flagName) {
  if (value === undefined) {
    return defaultValue;
  }
  const trimmed = value.trim();
  if (!NON_NEGATIVE_INT_RE.test(trimmed)) {
    throw new Error(`Invalid integer value "${value}" for --${flagName}.`);
  }
  const num = Number.parseInt(trimmed, 10);
  if (num <= 0) {
    throw new Error(`Flag --${flagName} must be a positive integer.`);
  }
  return num;
}

function createJwtFromFlags(flags) {
  const keyId = requireFlag(flags, 'key-id');
  const issuerId = requireFlag(flags, 'issuer-id');
  const p8Path = requireFlag(flags, 'p8');
  const privateKeyPem = fs.readFileSync(p8Path, 'utf8');
  return createAscJwt({keyId, issuerId, privateKeyPem});
}

async function cmdReadConfig(flags) {
  const appJsonPath = flags['app-json'] ? path.resolve(flags['app-json']) : DEFAULT_APP_JSON_PATH;
  const config = readIosAppConfig(appJsonPath, flags['version-override']);
  process.stdout.write(`${JSON.stringify(config)}\n`);
}

async function cmdCheckIcon(flags) {
  const iconPath = flags.icon ? path.resolve(flags.icon) : DEFAULT_ICON_PATH;
  const expectedWidth = parsePositiveIntFlag(flags['expected-width'], 1024, 'expected-width');
  const expectedHeight = parsePositiveIntFlag(flags['expected-height'], 1024, 'expected-height');

  const rawBuf = fs.readFileSync(iconPath);
  const info = inspectPngOpaque(rawBuf);

  const problems = [];
  if (info.width !== expectedWidth || info.height !== expectedHeight) {
    problems.push(`expected ${expectedWidth}x${expectedHeight}, got ${info.width}x${info.height}`);
  }
  if (info.hasAlpha) {
    problems.push(`PNG colorType=${info.colorType} contains an alpha channel`);
  }
  if (info.hasTrnsChunk) {
    problems.push('PNG contains a tRNS transparency chunk');
  }

  if (problems.length > 0) {
    throw new Error(`Icon check failed for ${iconPath}: ${problems.join('; ')}.`);
  }

  process.stdout.write(`${JSON.stringify({...info, ok: true})}\n`);
}

async function cmdWriteExportOptions(flags) {
  const teamId = requireFlag(flags, 'team-id');
  const outputPath = path.resolve(requireFlag(flags, 'output'));
  const signingStyle = flags['signing-style'] ? flags['signing-style'].trim() : 'automatic';
  const destination = flags.destination ? flags.destination.trim() : undefined;
  const bundleId = flags['bundle-id'] ? flags['bundle-id'].trim() : undefined;
  const profileName = flags['profile-name'] ? flags['profile-name'].trim() : undefined;
  const signingCertificate = flags['signing-certificate']
    ? flags['signing-certificate'].trim()
    : 'Apple Distribution';
  const stripSwiftSymbols = parseBoolFlag(
    flags['strip-swift-symbols'],
    true,
    'strip-swift-symbols',
  );
  const uploadSymbols = parseBoolFlag(flags['upload-symbols'], true, 'upload-symbols');
  const manageAppVersionAndBuildNumber = parseBoolFlag(
    flags['manage-app-version-and-build-number'],
    false,
    'manage-app-version-and-build-number',
  );

  const plistXml = buildExportOptionsPlist({
    teamId,
    signingStyle,
    destination,
    bundleId,
    profileName,
    signingCertificate,
    stripSwiftSymbols,
    uploadSymbols,
    manageAppVersionAndBuildNumber,
  });

  fs.mkdirSync(path.dirname(outputPath), {recursive: true});
  fs.writeFileSync(outputPath, plistXml, 'utf8');
  process.stdout.write(`${outputPath}\n`);
}

function ensurePrivateParentDir(filePath) {
  const parentDir = path.dirname(filePath);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, {recursive: true, mode: 0o700});
    fs.chmodSync(parentDir, 0o700);
  }
}

async function cmdDecryptMatch(flags) {
  if (flags.password !== undefined) {
    throw new Error(
      'Do not pass plaintext passwords via --password; set the environment variable and use --env-var instead.',
    );
  }

  const inputPath = path.resolve(requireFlag(flags, 'input'));
  const outputPath = path.resolve(requireFlag(flags, 'output'));
  const envVar = flags['env-var'] ? flags['env-var'].trim() : 'MATCH_PASSWORD';
  if (!envVar) {
    throw new Error('Flag --env-var must be a non-empty environment variable name.');
  }

  const rawPassword = process.env[envVar];
  if (typeof rawPassword !== 'string' || !rawPassword.replace(/^[\r\n]+|[\r\n]+$/g, '')) {
    throw new Error(`Environment variable ${envVar} is missing or empty.`);
  }

  const encryptedBuffer = fs.readFileSync(inputPath);
  const expectedExt = path.extname(outputPath) || path.extname(inputPath);
  const plainBuffer = decryptMatchPayload(encryptedBuffer, rawPassword, expectedExt);

  ensurePrivateParentDir(outputPath);
  fs.writeFileSync(outputPath, plainBuffer, {mode: 0o600});
  fs.chmodSync(outputPath, 0o600);
  console.error(`[ok] decrypted Match v2 payload (${plainBuffer.length} bytes)`);
  process.stdout.write(`${outputPath}\n`);
}

async function cmdEnsureAppStoreProfile(flags) {
  const bundleId = requireFlag(flags, 'bundle-id');
  const certId = requireFlag(flags, 'cert-id');
  const outputPath = path.resolve(requireFlag(flags, 'output'));
  const profileName = flags['profile-name'] ? flags['profile-name'].trim() : undefined;
  const token = createJwtFromFlags(flags);

  const result = await ensureAppStoreProfile({
    bundleId,
    certId,
    profileName,
    token,
  });

  const profileBuffer = Buffer.from(result.profileContentBase64, 'base64');
  if (profileBuffer.length === 0) {
    throw new Error(`Decoded empty provisioning profile content for profile ${result.profileId}.`);
  }

  ensurePrivateParentDir(outputPath);
  fs.writeFileSync(outputPath, profileBuffer, {mode: 0o600});
  fs.chmodSync(outputPath, 0o600);

  console.error(
    `[ok] ${result.created ? 'created' : 'reused'} IOS_APP_STORE profile "${result.name}" (${result.profileId}) for ${result.bundleId}`,
  );
  process.stdout.write(
    `${JSON.stringify({
      profileId: result.profileId,
      name: result.name,
      bundleId: result.bundleId,
      created: result.created,
    })}\n`,
  );
}

async function cmdPatchPbxprojSigning(flags) {
  const pbxprojPath = path.resolve(requireFlag(flags, 'pbxproj'));
  const bundleId = requireFlag(flags, 'bundle-id');
  const teamId = requireFlag(flags, 'team-id');
  const profileName = requireFlag(flags, 'profile-name');
  const codeSignIdentity = flags['code-sign-identity']
    ? flags['code-sign-identity'].trim()
    : 'Apple Distribution';

  const original = fs.readFileSync(pbxprojPath, 'utf8');
  const patched = patchPbxprojManualSigning(original, {
    bundleId,
    teamId,
    profileName,
    codeSignIdentity,
  });

  fs.writeFileSync(pbxprojPath, patched, 'utf8');
  console.error(
    `[ok] patched manual signing in ${pbxprojPath} (bundleId=${bundleId}, teamId=${teamId}, profile="${profileName}")`,
  );
  process.stdout.write(`${pbxprojPath}\n`);
}

async function cmdWriteP8(flags) {
  const outputPath = path.resolve(requireFlag(flags, 'output'));
  const envVar = flags['env-var'] ? flags['env-var'].trim() : 'ASC_KEY_P8';
  const rawSecret = process.env[envVar];
  if (!rawSecret || !rawSecret.trim()) {
    throw new Error(`Environment variable ${envVar} is missing or empty.`);
  }

  const normalizedPem = normalizePemPrivateKey(rawSecret);
  const outputDir = path.dirname(outputPath);
  fs.mkdirSync(outputDir, {recursive: true, mode: 0o700});
  fs.chmodSync(outputDir, 0o700);
  fs.writeFileSync(outputPath, normalizedPem, {encoding: 'utf8', mode: 0o600});
  fs.chmodSync(outputPath, 0o600);
  process.stdout.write(`${outputPath}\n`);
}

async function cmdResolveApp(flags) {
  const bundleId = requireFlag(flags, 'bundle-id');
  const token = createJwtFromFlags(flags);
  const query = new URLSearchParams({
    'filter[bundleId]': bundleId,
    limit: '5',
  });
  const resp = await ascRequest({
    method: 'GET',
    apiPath: `/apps?${query.toString()}`,
    token,
  });

  const apps = Array.isArray(resp?.data) ? resp.data : [];
  const matched = apps.find(app => app?.attributes?.bundleId === bundleId);
  if (!matched || !matched.id) {
    throw new Error(
      `No App Store Connect app found for bundleId "${bundleId}". Ensure the app record exists in App Store Connect and the API key has access.`,
    );
  }

  console.error(`[ok] resolved ASC appId=${matched.id} for bundleId=${bundleId}`);
  process.stdout.write(`${matched.id}\n`);
}

async function cmdNextBuild(flags) {
  const appId = requireFlag(flags, 'app-id');
  let floorBuildNumber = 0;
  if (flags.floor !== undefined && flags.floor.trim() !== '') {
    const trimmedFloor = flags.floor.trim();
    if (!NON_NEGATIVE_INT_RE.test(trimmedFloor)) {
      throw new Error(`Invalid --floor value "${flags.floor}": expected a non-negative integer.`);
    }
    floorBuildNumber = Number.parseInt(trimmedFloor, 10);
  }

  const token = createJwtFromFlags(flags);
  const query = new URLSearchParams({
    'filter[app]': appId,
    sort: '-uploadedDate',
    limit: '50',
  });
  const resp = await ascRequest({
    method: 'GET',
    apiPath: `/builds?${query.toString()}`,
    token,
  });

  const builds = Array.isArray(resp?.data) ? resp.data : [];
  const nextBuild = computeNextBuildNumber(builds, floorBuildNumber);
  console.error(
    `[ok] inspected ${builds.length} ASC build(s) (floor=${floorBuildNumber}) -> next build=${nextBuild}`,
  );
  process.stdout.write(`${nextBuild}\n`);
}

async function cmdWaitValid(flags) {
  const appId = requireFlag(flags, 'app-id');
  const marketingVersion = validateMarketingVersion(
    requireFlag(flags, 'marketing-version'),
    'marketing-version',
  );
  const buildNumber = requireFlag(flags, 'build-number');
  const timeoutSeconds = parsePositiveIntFlag(flags['timeout-seconds'], 1200, 'timeout-seconds');
  const pollIntervalSeconds = parsePositiveIntFlag(
    flags['poll-interval-seconds'],
    20,
    'poll-interval-seconds',
  );

  const query = new URLSearchParams({
    'filter[app]': appId,
    'filter[version]': buildNumber,
    'filter[preReleaseVersion.version]': marketingVersion,
    limit: '5',
  });
  const apiPath = `/builds?${query.toString()}`;
  const deadlineMs = Date.now() + timeoutSeconds * 1000;

  while (Date.now() < deadlineMs) {
    // Refresh JWT every iteration so long polls never hit the 15-minute token expiration.
    const token = createJwtFromFlags(flags);
    const resp = await ascRequest({method: 'GET', apiPath, token});
    const items = Array.isArray(resp?.data) ? resp.data : [];

    if (items.length > 0) {
      const build = items[0];
      const buildId = build.id;
      const state = build?.attributes?.processingState ?? 'UNKNOWN';
      console.error(
        `[poll] build ${marketingVersion} (${buildNumber}) id=${buildId} state=${state}`,
      );
      if (state === 'VALID') {
        process.stdout.write(`${buildId}\n`);
        return;
      }
      if (state === 'FAILED' || state === 'INVALID') {
        throw new Error(
          `ASC build ${marketingVersion} (${buildNumber}) id=${buildId} ended in processingState=${state}.`,
        );
      }
    } else {
      console.error(
        `[poll] waiting for build ${marketingVersion} (${buildNumber}) to appear in App Store Connect...`,
      );
    }

    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) {
      break;
    }
    await sleep(Math.min(pollIntervalSeconds * 1000, remainingMs));
  }

  throw new Error(
    `Timed out after ${timeoutSeconds}s waiting for build ${marketingVersion} (${buildNumber}) to reach VALID.`,
  );
}

/**
 * Create or update a single locale entry in App Store Connect `betaBuildLocalizations`
 * for a build without modifying or overwriting any other locale entries.
 *
 * @param {{
 *   buildId: string,
 *   locale?: string,
 *   notes: string,
 *   token: string,
 *   fetchImpl?: typeof fetch,
 *   sleepImpl?: (ms: number) => Promise<void>,
 * }} params
 * @returns {Promise<{
 *   action: 'created' | 'updated' | 'skipped',
 *   localizationId: string | null,
 *   locale: string,
 * }>}
 */
export async function upsertBetaBuildLocalization({
  buildId,
  locale = 'zh-Hans',
  notes,
  token,
  fetchImpl = fetch,
  sleepImpl = sleep,
}) {
  if (typeof buildId !== 'string' || !buildId.trim()) {
    throw new Error('buildId must be a non-empty string.');
  }
  const trimmedBuildId = buildId.trim();
  const normalizedLocale =
    typeof locale === 'string' && locale.trim() ? locale.trim() : 'zh-Hans';
  const normalizedNotes = typeof notes === 'string' ? notes.trim() : '';

  if (!normalizedNotes) {
    return {
      action: 'skipped',
      localizationId: null,
      locale: normalizedLocale,
    };
  }

  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('ASC token must be a non-empty string.');
  }

  const existingItems = await ascListAll({
    apiPath: `/builds/${encodeURIComponent(trimmedBuildId)}/betaBuildLocalizations?limit=200`,
    token,
    fetchImpl,
    sleepImpl,
  });

  const targetLower = normalizedLocale.toLowerCase();
  const matched = existingItems.find(
    item =>
      typeof item?.attributes?.locale === 'string' &&
      item.attributes.locale.trim().toLowerCase() === targetLower,
  );

  if (matched?.id) {
    await ascRequest({
      method: 'PATCH',
      apiPath: `/betaBuildLocalizations/${encodeURIComponent(matched.id)}`,
      token,
      body: {
        data: {
          type: 'betaBuildLocalizations',
          id: matched.id,
          attributes: {whatsNew: normalizedNotes},
        },
      },
      fetchImpl,
      sleepImpl,
    });
    return {
      action: 'updated',
      localizationId: matched.id,
      locale: matched.attributes.locale || normalizedLocale,
    };
  }

  const createdResp = await ascRequest({
    method: 'POST',
    apiPath: '/betaBuildLocalizations',
    token,
    body: {
      data: {
        type: 'betaBuildLocalizations',
        attributes: {locale: normalizedLocale, whatsNew: normalizedNotes},
        relationships: {
          build: {data: {type: 'builds', id: trimmedBuildId}},
        },
      },
    },
    fetchImpl,
    sleepImpl,
  });

  return {
    action: 'created',
    localizationId: createdResp?.data?.id ?? null,
    locale: normalizedLocale,
  };
}

async function cmdSetNotes(flags) {
  const buildId = requireFlag(flags, 'build-id');
  const locale = (flags.locale || 'zh-Hans').trim() || 'zh-Hans';
  const notes = typeof flags.notes === 'string' ? flags.notes.trim() : '';

  if (!notes) {
    console.error(`[skip] no TestFlight beta notes provided (${locale}).`);
    return;
  }

  const token = createJwtFromFlags(flags);
  const result = await upsertBetaBuildLocalization({
    buildId,
    locale,
    notes,
    token,
  });

  if (result.action === 'updated') {
    console.error(`[ok] updated betaBuildLocalizations (${result.locale}) for build ${buildId}`);
  } else if (result.action === 'created') {
    console.error(`[ok] created betaBuildLocalizations (${result.locale}) for build ${buildId}`);
  }
}

async function cmdDistributeExternal(flags) {
  const appId = requireFlag(flags, 'app-id');
  const buildId = requireFlag(flags, 'build-id');
  const requestedGroupName =
    typeof flags['group-name'] === 'string' ? flags['group-name'].trim() : '';

  const token = createJwtFromFlags(flags);
  const allGroups = await ascListAll({
    apiPath: `/apps/${encodeURIComponent(appId)}/betaGroups?limit=200`,
    token,
  });

  const targetGroup = selectExternalBetaGroup(allGroups, requestedGroupName || undefined);
  if (!targetGroup) {
    console.error(
      `[warn] No external betaGroup exists for app ${appId}; skipping external distribution. Create an external TestFlight group in App Store Connect to enable external distribution.`,
    );
    process.stdout.write('NO_EXTERNAL_GROUP\n');
    return;
  }

  const groupId = targetGroup.id;
  const groupName = targetGroup?.attributes?.name ?? '';
  const publicLink = targetGroup?.attributes?.publicLink || '';
  const linkHint = publicLink ? ` link=${publicLink}` : '';
  console.error(`[ok] target external betaGroup: ${groupName} (${groupId})${linkHint}`);

  const locsResp = await ascRequest({
    method: 'GET',
    apiPath: `/builds/${encodeURIComponent(buildId)}/betaBuildLocalizations`,
    token,
  });
  const locs = Array.isArray(locsResp?.data) ? locsResp.data : [];
  const hasWhatsNew = locs.some(item => String(item?.attributes?.whatsNew ?? '').trim().length > 0);
  if (!hasWhatsNew) {
    console.error(
      `[warn] build ${buildId} has no non-empty betaBuildLocalizations; Apple recommends setting test notes before external distribution.`,
    );
  }

  const addResult = await ascRequestRaw({
    method: 'POST',
    apiPath: `/betaGroups/${encodeURIComponent(groupId)}/relationships/builds`,
    token,
    body: {data: [{type: 'builds', id: buildId}]},
    allowedStatuses: [409],
  });

  if (addResult.status === 409) {
    const existingBuilds = await ascListAll({
      apiPath: `/betaGroups/${encodeURIComponent(groupId)}/relationships/builds?limit=200`,
      token,
    });
    const alreadyInGroup = existingBuilds.some(item => item?.id === buildId);
    if (!alreadyInGroup) {
      throw new Error(
        `ASC API POST /betaGroups/${groupId}/relationships/builds returned HTTP 409 and build ${buildId} is not present in group ${groupName}: ${JSON.stringify(addResult.data)}`,
      );
    }
    console.error(`[ok] build ${buildId} already in external group ${groupName} (${groupId}) (HTTP 409)`);
  } else {
    console.error(
      `[ok] added build ${buildId} to external group ${groupName} (${groupId}) (HTTP ${addResult.status})`,
    );
  }

  let detailResp = await ascRequest({
    method: 'GET',
    apiPath: `/builds/${encodeURIComponent(buildId)}/buildBetaDetail`,
    token,
  });
  let externalState = detailResp?.data?.attributes?.externalBuildState ?? 'UNKNOWN';
  console.error(`[info] externalBuildState=${externalState} for build ${buildId}`);

  if (externalState === 'READY_FOR_BETA_SUBMISSION') {
    const subResult = await ascRequestRaw({
      method: 'POST',
      apiPath: '/betaAppReviewSubmissions',
      token,
      body: {
        data: {
          type: 'betaAppReviewSubmissions',
          relationships: {
            build: {data: {type: 'builds', id: buildId}},
          },
        },
      },
      allowedStatuses: [409],
    });

    if (subResult.status === 409) {
      const checkResult = await ascRequestRaw({
        method: 'GET',
        apiPath: `/builds/${encodeURIComponent(buildId)}/betaAppReviewSubmission`,
        token,
        allowedStatuses: [404],
      });
      if (checkResult.status !== 200 || !checkResult.data?.data) {
        throw new Error(
          `ASC API POST /betaAppReviewSubmissions returned HTTP 409 and no existing submission was found for build ${buildId}: ${JSON.stringify(subResult.data)}`,
        );
      }
      console.error(`[ok] betaAppReviewSubmission already exists for build ${buildId} (HTTP 409)`);
    } else {
      console.error(
        `[ok] submitted build ${buildId} to betaAppReviewSubmissions (HTTP ${subResult.status})`,
      );
    }

    await sleep(4000);
    detailResp = await ascRequest({
      method: 'GET',
      apiPath: `/builds/${encodeURIComponent(buildId)}/buildBetaDetail`,
      token,
    });
    externalState = detailResp?.data?.attributes?.externalBuildState ?? 'UNKNOWN';
    console.error(`[ok] refreshed externalBuildState=${externalState} for build ${buildId}`);
  } else {
    console.error(
      `[skip] betaAppReviewSubmissions not required (externalBuildState=${externalState})`,
    );
  }

  process.stdout.write(`${externalState}\n`);
}

const SUBCOMMANDS = {
  'read-config': cmdReadConfig,
  'check-icon': cmdCheckIcon,
  'write-export-options': cmdWriteExportOptions,
  'write-p8': cmdWriteP8,
  'decrypt-match': cmdDecryptMatch,
  'ensure-appstore-profile': cmdEnsureAppStoreProfile,
  'patch-pbxproj-signing': cmdPatchPbxprojSigning,
  'resolve-app': cmdResolveApp,
  'next-build': cmdNextBuild,
  'wait-valid': cmdWaitValid,
  'set-notes': cmdSetNotes,
  'distribute-external': cmdDistributeExternal,
};

async function main(argv = process.argv.slice(2)) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new Error(
      `Missing subcommand. Supported subcommands: ${Object.keys(SUBCOMMANDS).join(', ')}`,
    );
  }

  const [subcommand, ...rest] = argv;
  const handler = SUBCOMMANDS[subcommand];
  if (!handler) {
    throw new Error(
      `Unsupported subcommand "${subcommand}". Supported subcommands: ${Object.keys(SUBCOMMANDS).join(', ')}`,
    );
  }

  const flags = parseFlags(rest);
  await handler(flags);
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === __filename;

if (isDirectExecution) {
  main().catch(error => {
    console.error(
      `[ios-testflight-asc] ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
}
