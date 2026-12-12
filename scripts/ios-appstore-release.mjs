#!/usr/bin/env node
/**
 * App Store Connect formal release helper for Terminal for Screeps.
 *
 * Zero third-party dependencies (pure Node.js built-ins + reusable JWT/HTTP helpers
 * from scripts/ios-testflight-asc.mjs).
 *
 * Subcommands:
 *   status              Read-only inspection of App, versions, build, categories, age rating,
 *                       pricing/territories, review details, localizations, and screenshots.
 *   sync                Idempotently sync version, build attachment, metadata, categories,
 *                       age rating, review details, free pricing, and territory availability.
 *                       Supports --dry-run (strictly read-only). Never triggers review submission.
 *   upload-screenshots  Validate PNG dimensions & MD5 checksums and upload/replace screenshots
 *                       for a specific locale and display type. Supports --dry-run.
 *   submit              Explicitly submit a prepared iOS App Store version via reviewSubmissions.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  ASC_BASE_URL,
  ascRequestRaw,
  createAscJwt,
  formatAscErrorBody,
  inspectPngOpaque,
  normalizePemPrivateKey,
  validateMarketingVersion,
} from './ios-testflight-asc.mjs';

export {formatAscErrorBody};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REPO_ROOT = path.resolve(__dirname, '..');
export const DEFAULT_METADATA_PATH = path.resolve(REPO_ROOT, 'store', 'appstore', 'metadata.json');
export const ASC_V2_BASE_URL = 'https://api.appstoreconnect.apple.com/v2';

export const MAX_SCREENSHOTS_PER_SET = 10;

export const METADATA_CHAR_LIMITS = {
  name: 30,
  subtitle: 30,
  promotionalText: 170,
  keywords: 100,
  description: 4000,
  whatsNew: 4000,
  reviewNotes: 4000,
  copyright: 200,
};

export const EDITABLE_VERSION_STATES = new Set([
  'PREPARE_FOR_SUBMISSION',
  'DEVELOPER_REJECTED',
  'REJECTED',
  'METADATA_REJECTED',
  'INVALID_BINARY',
]);

export const LIVE_VERSION_STATES = new Set([
  'READY_FOR_SALE',
  'READY_FOR_DISTRIBUTION',
]);

export const VALID_RELEASE_TYPES = new Set([
  'AFTER_APPROVAL',
  'MANUAL',
  'SCHEDULED',
]);

export const VALID_CONTENT_RIGHTS = new Set([
  'DOES_NOT_USE_THIRD_PARTY_CONTENT',
  'USES_THIRD_PARTY_CONTENT',
]);

export const AGE_RATING_BOOLEAN_FIELDS = new Set([
  'advertising',
  'ageAssurance',
  'datingAndRelationships',
  'gambling',
  'healthOrWellnessTopics',
  'lootBox',
  'messagingAndChat',
  'parentalControls',
  'sharedLocation',
  'socialMedia',
  'socialMediaAgeRestricted',
  'unrestrictedWebAccess',
  'userGeneratedContent',
]);

export const AGE_RATING_LEVEL_FIELDS = new Set([
  'alcoholTobaccoOrDrugUseOrReferences',
  'contests',
  'gamblingSimulated',
  'gunsOrOtherWeapons',
  'horrorOrFearThemes',
  'matureOrSuggestiveThemes',
  'medicalOrTreatmentInformation',
  'profanityOrCrudeHumor',
  'sexualContentGraphicAndNudity',
  'sexualContentOrNudity',
  'violenceCartoonOrFantasy',
  'violenceRealistic',
  'violenceRealisticProlongedGraphicOrSadistic',
]);

export const AGE_RATING_LEVEL_VALUES = new Set([
  'NONE',
  'INFREQUENT_OR_MILD',
  'FREQUENT_OR_INTENSE',
]);

export const AGE_RATING_OVERRIDE_FIELDS = new Set([
  'ageRatingOverride',
  'ageRatingOverrideV2',
  'koreaAgeRatingOverride',
]);

export const AGE_RATING_OVERRIDE_VALUES = new Set([
  'NONE',
  'SEVENTEEN_PLUS',
  'UNRATED',
  'NINETEEN_PLUS',
  'FIFTEEN_PLUS',
]);

/**
 * Accepted App Store Connect screenshot dimensions (width x height) per displayType.
 */
export const SCREENSHOT_DISPLAY_DIMENSIONS = {
  APP_IPHONE_67: [
    [1290, 2796],
    [2796, 1290],
    [1320, 2868],
    [2868, 1320],
    [1260, 2736],
    [2736, 1260],
  ],
  APP_IPHONE_65: [
    [1242, 2688],
    [2688, 1242],
    [1284, 2778],
    [2778, 1284],
  ],
  APP_IPHONE_61: [
    [1179, 2556],
    [2556, 1179],
    [1170, 2532],
    [2532, 1170],
  ],
  APP_IPHONE_58: [
    [1125, 2436],
    [2436, 1125],
    [1080, 2340],
    [2340, 1080],
  ],
  APP_IPHONE_55: [
    [1242, 2208],
    [2208, 1242],
  ],
  APP_IPAD_PRO_3GEN_129: [
    [2048, 2732],
    [2732, 2048],
    [2064, 2752],
    [2752, 2064],
  ],
  APP_IPAD_PRO_129: [
    [2048, 2732],
    [2732, 2048],
    [2064, 2752],
    [2752, 2064],
  ],
  APP_IPAD_PRO_3GEN_11: [
    [1668, 2388],
    [2388, 1668],
    [1668, 2420],
    [2420, 1668],
    [1640, 2360],
    [2360, 1640],
  ],
};

const FORBIDDEN_COPY_RULES = [
  {pattern: /复刻官方/i, reason: 'copyright-risk phrase ("复刻官方")'},
  {pattern: /照搬(?:官方)?/i, reason: 'copyright-risk phrase ("照搬")'},
  {pattern: /扒(?:取)?官方/i, reason: 'copyright-risk phrase ("扒/扒取官方")'},
  {pattern: /官方源码/i, reason: 'copyright-risk phrase ("官方源码")'},
  {pattern: /热更新/i, reason: 'App Store 2.5.2 risk phrase ("热更新")'},
  {pattern: /热修复/i, reason: 'App Store 2.5.2 risk phrase ("热修复")'},
  {pattern: /\bota\b/i, reason: 'App Store 2.5.2 risk phrase ("OTA")'},
  {pattern: /over-the-air/i, reason: 'App Store 2.5.2 risk phrase ("over-the-air")'},
  {pattern: /expo-updates/i, reason: 'internal update module reference ("expo-updates")'},
];

const SENSITIVE_PII_PATTERNS = [
  {pattern: /\+86[\s-]?1[3-9]\d{9}\b/, reason: 'personal mobile phone number (+86)'},
  {pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, reason: 'embedded PEM private key'},
];

const NON_NEGATIVE_INT_RE = /^\d+$/;
const NUMERIC_ID_RE = /^\d+$/;
const TERRITORY_CODE_RE = /^[A-Z]{3}$/;
const CONTACT_FIELD_KEYS = [
  'contactFirstName',
  'contactLastName',
  'contactPhone',
  'contactEmail',
];

/**
 * Deduplicate and validate an optional list of 3-letter uppercase ISO territory codes.
 *
 * @param {unknown} excludedTerritories
 * @returns {string[]}
 */
export function normalizeExcludedTerritories(excludedTerritories) {
  if (excludedTerritories === undefined || excludedTerritories === null) {
    return [];
  }
  if (!Array.isArray(excludedTerritories)) {
    throw new Error(
      'metadata.excludedTerritories must be an array of 3-letter uppercase ISO territory codes.',
    );
  }
  const seen = new Set();
  const normalized = [];
  for (let i = 0; i < excludedTerritories.length; i += 1) {
    const item = excludedTerritories[i];
    if (typeof item !== 'string' || !TERRITORY_CODE_RE.test(item)) {
      throw new Error(
        `metadata.excludedTerritories[${i}] must be a 3-letter uppercase ISO territory code (got ${JSON.stringify(item)}).`,
      );
    }
    if (!seen.has(item)) {
      seen.add(item);
      normalized.push(item);
    }
  }
  return normalized;
}

/**
 * Normalize a territoryAvailability item (either raw ASC v2 JSON:API record or pre-normalized record)
 * into `{territoryId, availabilityId, available}`.
 *
 * @param {any} item
 * @returns {{territoryId: string | null, availabilityId: string, available: boolean} | null}
 */
export function normalizeTerritoryAvailability(item) {
  if (!item || typeof item !== 'object') {
    return null;
  }
  const rawAvailId = item.availabilityId ?? item.id;
  if (typeof rawAvailId !== 'string' || !rawAvailId.trim()) {
    return null;
  }
  const rawTerritoryId = item.territoryId ?? item.relationships?.territory?.data?.id ?? null;
  const territoryId =
    typeof rawTerritoryId === 'string' && rawTerritoryId.trim() ? rawTerritoryId.trim() : null;
  const available =
    typeof item.available === 'boolean'
      ? item.available
      : item.attributes?.available === true;
  return {
    territoryId,
    availabilityId: rawAvailId.trim(),
    available,
  };
}

function sleep(ms) {
  return new Promise(resolve => {
    setTimeout(resolve, ms);
  });
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidHttpsUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return false;
  }
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Redact personal contact attributes before logging or printing dry-run payloads.
 *
 * @param {any} input
 * @returns {any}
 */
export function redactSensitiveData(input) {
  if (input === null || input === undefined) {
    return input;
  }
  if (Array.isArray(input)) {
    return input.map(item => redactSensitiveData(item));
  }
  if (typeof input !== 'object') {
    return input;
  }

  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (
      CONTACT_FIELD_KEYS.includes(key) ||
      key === 'demoAccountName' ||
      key === 'demoAccountPassword'
    ) {
      if (typeof value === 'string' && value.trim()) {
        out[key] = `<REDACTED len=${value.length}>`;
      } else {
        out[key] = value;
      }
    } else {
      out[key] = redactSensitiveData(value);
    }
  }
  return out;
}

/**
 * Locate the ASC .p8 private key file without logging key contents.
 *
 * @param {{
 *   explicitP8?: string | null,
 *   keyId: string,
 *   env?: Record<string, string | undefined>,
 *   existsSyncImpl?: (p: string) => boolean,
 *   homeDirs?: string[],
 * }} params
 * @returns {string}
 */
export function resolveP8Path({
  explicitP8 = null,
  keyId,
  env = process.env,
  existsSyncImpl = fs.existsSync,
  homeDirs,
}) {
  if (typeof keyId !== 'string' || !keyId.trim()) {
    throw new Error('ASC keyId is required to locate AuthKey_<keyId>.p8.');
  }

  const trimmedKeyId = keyId.trim();
  const candidates = [];
  const expandTilde = rawPath => {
    if (rawPath.startsWith('~/')) {
      return path.join(os.homedir(), rawPath.slice(2));
    }
    return rawPath;
  };

  if (typeof explicitP8 === 'string' && explicitP8.trim()) {
    candidates.push(path.resolve(expandTilde(explicitP8.trim())));
  }

  const envP8Path = typeof env.ASC_PRIVATE_KEY_PATH === 'string' ? env.ASC_PRIVATE_KEY_PATH.trim() : '';
  if (envP8Path) {
    candidates.push(path.resolve(expandTilde(envP8Path)));
  }

  const resolvedHomes = [];
  if (Array.isArray(homeDirs)) {
    for (const dir of homeDirs) {
      if (typeof dir === 'string' && dir.trim() && !resolvedHomes.includes(dir.trim())) {
        resolvedHomes.push(dir.trim());
      }
    }
  } else {
    const candidateHomes = [env.HOME, os.homedir()];
    try {
      const userInfo = os.userInfo();
      if (userInfo?.homedir) {
        candidateHomes.push(userInfo.homedir);
      }
    } catch {
      // Ignore if passwd entry is unavailable.
    }
    for (const dir of candidateHomes) {
      if (typeof dir === 'string' && dir.trim() && !resolvedHomes.includes(dir.trim())) {
        resolvedHomes.push(dir.trim());
      }
    }
  }

  const fileName = `AuthKey_${trimmedKeyId}.p8`;
  for (const homeDir of resolvedHomes) {
    candidates.push(path.join(homeDir, '.appstoreconnect', 'private_keys', fileName));
    candidates.push(path.join(homeDir, 'asc', fileName));
  }

  for (const candidate of candidates) {
    if (existsSyncImpl(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `ASC private key not found for keyId="${trimmedKeyId}". Searched: ${candidates.join(', ')}`,
  );
}

/**
 * Resolve ASC authentication credentials and mint a fresh ES256 JWT.
 */
export function resolveAscAuth({
  flags = {},
  metadata = null,
  env = process.env,
}) {
  const appId = String(flags['app-id'] || env.ASC_APP_ID || metadata?.appId || '').trim();
  if (!appId || !NUMERIC_ID_RE.test(appId)) {
    throw new Error('Missing or invalid App Store Connect appId (use --app-id, ASC_APP_ID, or metadata.appId).');
  }

  const keyId = String(flags['key-id'] || env.ASC_KEY_ID || '').trim();
  if (!keyId) {
    throw new Error('Missing ASC Key ID (pass --key-id or set ASC_KEY_ID).');
  }

  const issuerId = String(flags['issuer-id'] || env.ASC_ISSUER_ID || '').trim();
  if (!issuerId) {
    throw new Error('Missing ASC Issuer ID (pass --issuer-id or set ASC_ISSUER_ID).');
  }

  let privateKeyPem = '';
  let keySource = '';
  const explicitP8 = typeof flags.p8 === 'string' && flags.p8.trim() ? flags.p8.trim() : null;
  if (!explicitP8 && typeof env.ASC_KEY_P8 === 'string' && env.ASC_KEY_P8.trim()) {
    privateKeyPem = normalizePemPrivateKey(env.ASC_KEY_P8);
    keySource = 'env:ASC_KEY_P8';
  } else {
    const p8Path = resolveP8Path({explicitP8, keyId, env});
    privateKeyPem = normalizePemPrivateKey(fs.readFileSync(p8Path, 'utf8'));
    keySource = path.basename(p8Path);
  }

  const createToken = () => createAscJwt({keyId, issuerId, privateKeyPem});
  return {
    appId,
    keyId,
    issuerId,
    keySource,
    token: createToken(),
    createToken,
  };
}

/**
 * Validate store/appstore/metadata.json for Apple character limits, schema integrity,
 * forbidden copy phrases (copyright/OTA), and PII hygiene.
 *
 * @param {any} metadata
 * @returns {{valid: boolean, errors: string[], warnings: string[], localeStats: Record<string, any>}}
 */
export function validateStoreMetadata(metadata) {
  const errors = [];
  const warnings = [];
  const localeStats = {};

  if (!isPlainObject(metadata)) {
    return {
      valid: false,
      errors: ['Metadata root must be a JSON object.'],
      warnings,
      localeStats,
    };
  }

  if (typeof metadata.appId !== 'string' || !NUMERIC_ID_RE.test(metadata.appId.trim())) {
    errors.push('metadata.appId must be a numeric App Store Connect App ID string.');
  }

  try {
    validateMarketingVersion(metadata.version, 'metadata.version');
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  if (typeof metadata.copyright !== 'string' || !metadata.copyright.trim()) {
    errors.push('metadata.copyright must be a non-empty string.');
  } else if (metadata.copyright.trim().length > METADATA_CHAR_LIMITS.copyright) {
    errors.push(`metadata.copyright exceeds ${METADATA_CHAR_LIMITS.copyright} chars.`);
  }

  if (typeof metadata.primaryCategory !== 'string' || !metadata.primaryCategory.trim()) {
    errors.push('metadata.primaryCategory must be a non-empty ASC category ID (e.g. DEVELOPER_TOOLS).');
  }

  if (
    metadata.secondaryCategory !== undefined &&
    metadata.secondaryCategory !== null &&
    (typeof metadata.secondaryCategory !== 'string' || !metadata.secondaryCategory.trim())
  ) {
    errors.push('metadata.secondaryCategory must be a non-empty ASC category ID when provided.');
  }

  if (!VALID_CONTENT_RIGHTS.has(metadata.contentRightsDeclaration)) {
    errors.push(
      `metadata.contentRightsDeclaration must be one of: ${Array.from(VALID_CONTENT_RIGHTS).join(', ')}.`,
    );
  }

  if (metadata.releaseType !== undefined && !VALID_RELEASE_TYPES.has(metadata.releaseType)) {
    errors.push(
      `metadata.releaseType must be one of: ${Array.from(VALID_RELEASE_TYPES).join(', ')}.`,
    );
  }

  if (metadata.priceTier !== undefined && metadata.priceTier !== 'FREE') {
    errors.push(`metadata.priceTier "${metadata.priceTier}" is unsupported; currently only "FREE" is supported.`);
  }

  if (
    metadata.availableInAllTerritories !== undefined &&
    typeof metadata.availableInAllTerritories !== 'boolean'
  ) {
    errors.push('metadata.availableInAllTerritories must be a boolean.');
  }

  const baseTerritory =
    typeof metadata.baseTerritory === 'string' && metadata.baseTerritory.trim()
      ? metadata.baseTerritory.trim()
      : 'USA';
  const normalizedExcludedTerritories = [];
  if (metadata.excludedTerritories !== undefined) {
    if (!Array.isArray(metadata.excludedTerritories)) {
      errors.push(
        'metadata.excludedTerritories must be an array of 3-letter uppercase ISO territory codes.',
      );
    } else {
      const seenExcluded = new Set();
      for (let i = 0; i < metadata.excludedTerritories.length; i += 1) {
        const code = metadata.excludedTerritories[i];
        if (typeof code !== 'string' || !TERRITORY_CODE_RE.test(code)) {
          errors.push(
            `metadata.excludedTerritories[${i}] must be a 3-letter uppercase ISO territory code (got ${JSON.stringify(code)}).`,
          );
          continue;
        }
        if (!seenExcluded.has(code)) {
          seenExcluded.add(code);
          normalizedExcludedTerritories.push(code);
        }
      }
      if (normalizedExcludedTerritories.includes(baseTerritory)) {
        errors.push(
          `metadata.excludedTerritories must not include baseTerritory ("${baseTerritory}").`,
        );
      }
    }
  }

  // Ensure no personal contact fields are committed into metadata.json
  for (const forbiddenKey of CONTACT_FIELD_KEYS) {
    if (metadata[forbiddenKey] !== undefined) {
      errors.push(
        `metadata.${forbiddenKey} must NOT be stored in public repository metadata.json; supply via env vars or betaAppReviewDetail fallback.`,
      );
    }
  }

  // Validate ageRatingDeclaration
  if (!isPlainObject(metadata.ageRatingDeclaration)) {
    errors.push('metadata.ageRatingDeclaration must be an object.');
  } else {
    for (const [key, val] of Object.entries(metadata.ageRatingDeclaration)) {
      if (AGE_RATING_BOOLEAN_FIELDS.has(key)) {
        if (typeof val !== 'boolean') {
          errors.push(`ageRatingDeclaration.${key} must be a boolean (got ${typeof val}).`);
        }
      } else if (AGE_RATING_LEVEL_FIELDS.has(key)) {
        if (typeof val !== 'string' || !AGE_RATING_LEVEL_VALUES.has(val)) {
          errors.push(
            `ageRatingDeclaration.${key} must be one of ${Array.from(AGE_RATING_LEVEL_VALUES).join(', ')} (got ${JSON.stringify(val)}).`,
          );
        }
      } else if (AGE_RATING_OVERRIDE_FIELDS.has(key)) {
        if (typeof val !== 'string' || !AGE_RATING_OVERRIDE_VALUES.has(val)) {
          errors.push(
            `ageRatingDeclaration.${key} must be a valid override enum (got ${JSON.stringify(val)}).`,
          );
        }
      } else {
        errors.push(`ageRatingDeclaration.${key} is not a recognized 2026 ASC ageRatingDeclaration attribute.`);
      }
    }
  }

  const checkCopyText = (fieldLabel, text) => {
    if (typeof text !== 'string') {
      return;
    }
    for (const rule of FORBIDDEN_COPY_RULES) {
      if (rule.pattern.test(text)) {
        errors.push(`${fieldLabel} contains forbidden ${rule.reason}.`);
      }
    }
    for (const piiRule of SENSITIVE_PII_PATTERNS) {
      if (piiRule.pattern.test(text)) {
        errors.push(`${fieldLabel} contains sensitive ${piiRule.reason}.`);
      }
    }
  };

  if (typeof metadata.reviewNotes !== 'string' || !metadata.reviewNotes.trim()) {
    errors.push('metadata.reviewNotes must be a non-empty string.');
  } else {
    if (metadata.reviewNotes.length > METADATA_CHAR_LIMITS.reviewNotes) {
      errors.push(
        `metadata.reviewNotes exceeds ${METADATA_CHAR_LIMITS.reviewNotes} chars (${metadata.reviewNotes.length}).`,
      );
    }
    checkCopyText('metadata.reviewNotes', metadata.reviewNotes);
  }

  if (!isPlainObject(metadata.locales) || Object.keys(metadata.locales).length === 0) {
    errors.push('metadata.locales must be a non-empty object keyed by ASC locale (e.g. zh-Hans, en-US).');
  } else {
    for (const [locale, entry] of Object.entries(metadata.locales)) {
      if (!isPlainObject(entry)) {
        errors.push(`metadata.locales.${locale} must be an object.`);
        continue;
      }

      const name = typeof entry.name === 'string' ? entry.name.trim() : '';
      const subtitle = typeof entry.subtitle === 'string' ? entry.subtitle.trim() : '';
      const promotionalText =
        typeof entry.promotionalText === 'string' ? entry.promotionalText.trim() : '';
      const description = typeof entry.description === 'string' ? entry.description.trim() : '';
      const keywords = typeof entry.keywords === 'string' ? entry.keywords.trim() : '';
      const whatsNew = typeof entry.whatsNew === 'string' ? entry.whatsNew.trim() : '';

      if (!name) {
        errors.push(`locales.${locale}.name is required.`);
      } else if (name.length > METADATA_CHAR_LIMITS.name) {
        errors.push(
          `locales.${locale}.name exceeds ${METADATA_CHAR_LIMITS.name} chars (${name.length}).`,
        );
      }

      if (!subtitle) {
        errors.push(`locales.${locale}.subtitle is required.`);
      } else if (subtitle.length > METADATA_CHAR_LIMITS.subtitle) {
        errors.push(
          `locales.${locale}.subtitle exceeds ${METADATA_CHAR_LIMITS.subtitle} chars (${subtitle.length}).`,
        );
      }

      if (promotionalText.length > METADATA_CHAR_LIMITS.promotionalText) {
        errors.push(
          `locales.${locale}.promotionalText exceeds ${METADATA_CHAR_LIMITS.promotionalText} chars (${promotionalText.length}).`,
        );
      }

      if (!description) {
        errors.push(`locales.${locale}.description is required.`);
      } else if (description.length > METADATA_CHAR_LIMITS.description) {
        errors.push(
          `locales.${locale}.description exceeds ${METADATA_CHAR_LIMITS.description} chars (${description.length}).`,
        );
      }

      if (!keywords) {
        errors.push(`locales.${locale}.keywords is required.`);
      } else if (keywords.length > METADATA_CHAR_LIMITS.keywords) {
        errors.push(
          `locales.${locale}.keywords exceeds ${METADATA_CHAR_LIMITS.keywords} chars (${keywords.length}).`,
        );
      }

      if (whatsNew.length > METADATA_CHAR_LIMITS.whatsNew) {
        errors.push(
          `locales.${locale}.whatsNew exceeds ${METADATA_CHAR_LIMITS.whatsNew} chars (${whatsNew.length}).`,
        );
      }

      if (!isValidHttpsUrl(entry.privacyPolicyUrl)) {
        errors.push(`locales.${locale}.privacyPolicyUrl must be a valid https:// URL.`);
      }
      if (!isValidHttpsUrl(entry.supportUrl)) {
        errors.push(`locales.${locale}.supportUrl must be a valid https:// URL.`);
      }
      if (entry.marketingUrl && !isValidHttpsUrl(entry.marketingUrl)) {
        errors.push(`locales.${locale}.marketingUrl must be a valid https:// URL when provided.`);
      }

      checkCopyText(`locales.${locale}.name`, name);
      checkCopyText(`locales.${locale}.subtitle`, subtitle);
      checkCopyText(`locales.${locale}.promotionalText`, promotionalText);
      checkCopyText(`locales.${locale}.description`, description);
      checkCopyText(`locales.${locale}.keywords`, keywords);
      checkCopyText(`locales.${locale}.whatsNew`, whatsNew);

      localeStats[locale] = {
        nameChars: name.length,
        subtitleChars: subtitle.length,
        promotionalTextChars: promotionalText.length,
        keywordsChars: keywords.length,
        descriptionChars: description.length,
        whatsNewChars: whatsNew.length,
      };
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    localeStats,
    excludedTerritories: normalizedExcludedTerritories,
  };
}

export function loadStoreMetadata(metadataPath = DEFAULT_METADATA_PATH) {
  const resolved = path.resolve(metadataPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Store metadata file not found: ${resolved}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch (err) {
    throw new Error(
      `Failed to parse JSON in ${resolved}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const result = validateStoreMetadata(parsed);
  if (!result.valid) {
    throw new Error(`Invalid store metadata (${resolved}):\n- ${result.errors.join('\n- ')}`);
  }
  if (parsed.excludedTerritories !== undefined) {
    parsed.excludedTerritories = result.excludedTerritories;
  }
  return {metadata: parsed, stats: result.localeStats, metadataPath: resolved};
}

/**
 * Inspect and validate a single PNG buffer against an ASC screenshotDisplayType.
 *
 * @param {Buffer} buffer
 * @param {string} displayType
 * @param {string} [fileName]
 * @returns {{fileName: string, fileSize: number, width: number, height: number, hasAlpha: boolean, md5: string}}
 */
export function validateScreenshotPng(buffer, displayType, fileName = 'screenshot.png') {
  const allowedDims = SCREENSHOT_DISPLAY_DIMENSIONS[displayType];
  if (!allowedDims) {
    const supported = Object.keys(SCREENSHOT_DISPLAY_DIMENSIONS).join(', ');
    throw new Error(`Unsupported screenshot displayType "${displayType}". Supported: ${supported}`);
  }

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error(`Screenshot file "${fileName}" is empty.`);
  }

  const pngInfo = inspectPngOpaque(buffer);
  const matchesDim = allowedDims.some(
    ([w, h]) => pngInfo.width === w && pngInfo.height === h,
  );
  if (!matchesDim) {
    const allowedText = allowedDims.map(([w, h]) => `${w}x${h}`).join(', ');
    throw new Error(
      `Screenshot "${fileName}" has dimensions ${pngInfo.width}x${pngInfo.height}, which is invalid for ${displayType} (expected one of: ${allowedText}).`,
    );
  }

  const md5 = crypto.createHash('md5').update(buffer).digest('hex');
  return {
    fileName,
    fileSize: buffer.length,
    width: pngInfo.width,
    height: pngInfo.height,
    hasAlpha: pngInfo.hasAlpha,
    md5,
  };
}

/**
 * Scan and validate all *.png files in a directory for upload to an ASC screenshot set.
 */
export function validateScreenshotDirectory(dirPath, displayType) {
  const resolvedDir = path.resolve(dirPath);
  if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
    throw new Error(`Screenshot directory does not exist: ${resolvedDir}`);
  }

  const pngNames = fs
    .readdirSync(resolvedDir)
    .filter(name => {
      const full = path.join(resolvedDir, name);
      return name.toLowerCase().endsWith('.png') && fs.statSync(full).isFile();
    })
    .sort((a, b) => a.localeCompare(b));

  if (pngNames.length === 0) {
    throw new Error(`No .png files found in directory: ${resolvedDir}`);
  }
  if (pngNames.length > MAX_SCREENSHOTS_PER_SET) {
    throw new Error(
      `Found ${pngNames.length} PNG files in ${resolvedDir}, exceeding Apple's limit of ${MAX_SCREENSHOTS_PER_SET} screenshots per set.`,
    );
  }

  return pngNames.map(name => {
    const fullPath = path.join(resolvedDir, name);
    const buffer = fs.readFileSync(fullPath);
    const validated = validateScreenshotPng(buffer, displayType, name);
    return {
      ...validated,
      filePath: fullPath,
      buffer,
    };
  });
}

/**
 * Resolve App Review contact details from environment variables, existing appStoreReviewDetail,
 * or fallback betaAppReviewDetail (never stored in the public repository).
 */
export function resolveReviewContact({
  env = process.env,
  existingAppStoreReviewDetail = null,
  betaAppReviewDetail = null,
}) {
  const existingAttrs = existingAppStoreReviewDetail?.attributes || {};
  const betaAttrs = betaAppReviewDetail?.attributes || {};

  const pick = (envKey, attrKey) => {
    const fromEnv = typeof env[envKey] === 'string' ? env[envKey].trim() : '';
    if (fromEnv) {
      return {value: fromEnv, source: `env:${envKey}`};
    }
    const fromExisting =
      typeof existingAttrs[attrKey] === 'string' ? existingAttrs[attrKey].trim() : '';
    if (fromExisting) {
      return {value: fromExisting, source: 'appStoreReviewDetail'};
    }
    const fromBeta = typeof betaAttrs[attrKey] === 'string' ? betaAttrs[attrKey].trim() : '';
    if (fromBeta) {
      return {value: fromBeta, source: 'betaAppReviewDetail'};
    }
    return {value: '', source: 'missing'};
  };

  const first = pick('ASC_REVIEW_CONTACT_FIRST_NAME', 'contactFirstName');
  const last = pick('ASC_REVIEW_CONTACT_LAST_NAME', 'contactLastName');
  const phone = pick('ASC_REVIEW_CONTACT_PHONE', 'contactPhone');
  const email = pick('ASC_REVIEW_CONTACT_EMAIL', 'contactEmail');

  const missing = [];
  if (!first.value) missing.push('contactFirstName (ASC_REVIEW_CONTACT_FIRST_NAME)');
  if (!last.value) missing.push('contactLastName (ASC_REVIEW_CONTACT_LAST_NAME)');
  if (!phone.value) missing.push('contactPhone (ASC_REVIEW_CONTACT_PHONE)');
  if (!email.value) missing.push('contactEmail (ASC_REVIEW_CONTACT_EMAIL)');

  return {
    contactFirstName: first.value,
    contactLastName: last.value,
    contactPhone: phone.value,
    contactEmail: email.value,
    sources: {
      contactFirstName: first.source,
      contactLastName: last.source,
      contactPhone: phone.source,
      contactEmail: email.source,
    },
    missing,
  };
}

/**
 * Build an ordered, idempotent list of ASC API write operations required to reconcile
 * remote state with local store/appstore/metadata.json.
 *
 * Pure function — performs zero network I/O so it can be unit-tested and used for --dry-run.
 */
export function buildSyncPlan({
  metadata,
  remote,
  options = {},
  env = process.env,
}) {
  const targetVersion = validateMarketingVersion(
    options.version || metadata.version,
    'target version',
  );
  const releaseType = options.releaseType || metadata.releaseType || 'AFTER_APPROVAL';
  if (!VALID_RELEASE_TYPES.has(releaseType)) {
    throw new Error(`Invalid releaseType "${releaseType}".`);
  }

  const operations = [];
  const skipped = [];

  const appId = remote.app?.id || metadata.appId;
  const appAttrs = remote.app?.attributes || {};

  // 1. App contentRightsDeclaration
  if (
    metadata.contentRightsDeclaration &&
    appAttrs.contentRightsDeclaration !== metadata.contentRightsDeclaration
  ) {
    operations.push({
      id: 'app-content-rights',
      label: `Set contentRightsDeclaration = ${metadata.contentRightsDeclaration}`,
      method: 'PATCH',
      path: `/apps/${appId}`,
      body: {
        data: {
          type: 'apps',
          id: appId,
          attributes: {
            contentRightsDeclaration: metadata.contentRightsDeclaration,
          },
        },
      },
    });
  } else {
    skipped.push('app.contentRightsDeclaration already matches');
  }

  // 2. App Store Version (reuse matching version, rename editable placeholder like 1.0 -> 0.2.0, or create)
  const versions = Array.isArray(remote.versions) ? remote.versions : [];
  const liveVersions = versions.filter(v => LIVE_VERSION_STATES.has(v?.attributes?.appStoreState));
  const hasLiveVersion = liveVersions.length > 0;

  let targetVersionObj = versions.find(v => v?.attributes?.versionString === targetVersion) || null;
  let versionIdPlaceholder = targetVersionObj?.id || null;

  if (targetVersionObj) {
    const state = targetVersionObj.attributes?.appStoreState;
    if (!EDITABLE_VERSION_STATES.has(state)) {
      throw new Error(
        `App Store version ${targetVersion} (id=${targetVersionObj.id}) exists in non-editable state=${state}.`,
      );
    }
    const patchAttrs = {};
    if (targetVersionObj.attributes?.copyright !== metadata.copyright) {
      patchAttrs.copyright = metadata.copyright;
    }
    if (targetVersionObj.attributes?.releaseType !== releaseType) {
      patchAttrs.releaseType = releaseType;
    }
    if (Object.keys(patchAttrs).length > 0) {
      operations.push({
        id: 'version-update',
        label: `Update App Store version ${targetVersion} (${Object.keys(patchAttrs).join(', ')})`,
        method: 'PATCH',
        path: `/appStoreVersions/${targetVersionObj.id}`,
        body: {
          data: {
            type: 'appStoreVersions',
            id: targetVersionObj.id,
            attributes: patchAttrs,
          },
        },
      });
    } else {
      skipped.push(`appStoreVersion ${targetVersion} attributes already match`);
    }
  } else {
    const editablePlaceholder =
      versions.find(v => EDITABLE_VERSION_STATES.has(v?.attributes?.appStoreState)) || null;
    if (editablePlaceholder) {
      targetVersionObj = editablePlaceholder;
      versionIdPlaceholder = editablePlaceholder.id;
      const oldVer = editablePlaceholder.attributes?.versionString || '(unknown)';
      const patchAttrs = {versionString: targetVersion};
      if (editablePlaceholder.attributes?.copyright !== metadata.copyright) {
        patchAttrs.copyright = metadata.copyright;
      }
      if (editablePlaceholder.attributes?.releaseType !== releaseType) {
        patchAttrs.releaseType = releaseType;
      }
      operations.push({
        id: 'version-rename',
        label: `Update editable App Store version ${oldVer} -> ${targetVersion} (${Object.keys(patchAttrs).join(', ')})`,
        method: 'PATCH',
        path: `/appStoreVersions/${editablePlaceholder.id}`,
        body: {
          data: {
            type: 'appStoreVersions',
            id: editablePlaceholder.id,
            attributes: patchAttrs,
          },
        },
      });
    } else {
      versionIdPlaceholder = '__CREATED_VERSION_ID__';
      operations.push({
        id: 'version-create',
        label: `Create App Store iOS version ${targetVersion}`,
        method: 'POST',
        path: '/appStoreVersions',
        body: {
          data: {
            type: 'appStoreVersions',
            attributes: {
              platform: 'IOS',
              versionString: targetVersion,
              copyright: metadata.copyright,
              releaseType,
            },
            relationships: {
              app: {data: {type: 'apps', id: appId}},
            },
          },
        },
      });
    }
  }

  // 3. Build attachment (if --build was requested)
  if (options.buildNumber !== undefined && options.buildNumber !== null && String(options.buildNumber).trim() !== '') {
    const build = remote.targetBuild;
    if (!build) {
      throw new Error(
        `Requested build "${options.buildNumber}" (version ${targetVersion}) was not found in App Store Connect.`,
      );
    }
    if (build.processingState !== 'VALID') {
      throw new Error(
        `Build ${build.buildNumber} (id=${build.id}) is not VALID (processingState=${build.processingState}).`,
      );
    }
    if (build.expired) {
      throw new Error(`Build ${build.buildNumber} (id=${build.id}) is expired.`);
    }
    if (remote.attachedBuildId !== build.id) {
      operations.push({
        id: 'version-attach-build',
        label: `Attach VALID build ${build.marketingVersion || targetVersion} (${build.buildNumber}) to version ${targetVersion}`,
        method: 'PATCH',
        path: `/appStoreVersions/${versionIdPlaceholder}/relationships/build`,
        body: {
          data: {type: 'builds', id: build.id},
        },
      });
    } else {
      skipped.push(`build ${build.buildNumber} (${build.id}) already attached`);
    }
  }

  // 4. AppInfo categories
  const appInfo = remote.appInfo;
  if (!appInfo?.id) {
    throw new Error(`No editable appInfo resource found for app ${appId}.`);
  }
  const currentPrimaryCat = appInfo.relationships?.primaryCategory?.data?.id || null;
  const currentSecondaryCat = appInfo.relationships?.secondaryCategory?.data?.id || null;
  const catRelationships = {};
  if (metadata.primaryCategory && currentPrimaryCat !== metadata.primaryCategory) {
    catRelationships.primaryCategory = {
      data: {type: 'appCategories', id: metadata.primaryCategory},
    };
  }
  if (metadata.secondaryCategory && currentSecondaryCat !== metadata.secondaryCategory) {
    catRelationships.secondaryCategory = {
      data: {type: 'appCategories', id: metadata.secondaryCategory},
    };
  }
  if (Object.keys(catRelationships).length > 0) {
    operations.push({
      id: 'appinfo-categories',
      label: `Set categories (${Object.keys(catRelationships).join(', ')}) on appInfo ${appInfo.id}`,
      method: 'PATCH',
      path: `/appInfos/${appInfo.id}`,
      body: {
        data: {
          type: 'appInfos',
          id: appInfo.id,
          relationships: catRelationships,
        },
      },
    });
  } else {
    skipped.push('appInfo categories already match');
  }

  // 5. AppInfo Localizations (name, subtitle, privacyPolicyUrl)
  const existingInfoLocs = new Map();
  for (const item of remote.appInfoLocalizations || []) {
    const loc = item?.attributes?.locale;
    if (loc) {
      existingInfoLocs.set(loc, item);
    }
  }

  for (const [locale, entry] of Object.entries(metadata.locales)) {
    const existing = existingInfoLocs.get(locale);
    const desired = {
      name: entry.name.trim(),
      subtitle: entry.subtitle.trim(),
      privacyPolicyUrl: entry.privacyPolicyUrl.trim(),
    };
    if (existing) {
      const diff = {};
      for (const [field, val] of Object.entries(desired)) {
        if ((existing.attributes?.[field] || '') !== val) {
          diff[field] = val;
        }
      }
      if (Object.keys(diff).length > 0) {
        operations.push({
          id: `appinfo-loc-update-${locale}`,
          label: `Update appInfoLocalization ${locale} (${Object.keys(diff).join(', ')})`,
          method: 'PATCH',
          path: `/appInfoLocalizations/${existing.id}`,
          body: {
            data: {
              type: 'appInfoLocalizations',
              id: existing.id,
              attributes: diff,
            },
          },
        });
      } else {
        skipped.push(`appInfoLocalization ${locale} already matches`);
      }
    } else {
      operations.push({
        id: `appinfo-loc-create-${locale}`,
        label: `Create appInfoLocalization ${locale}`,
        method: 'POST',
        path: '/appInfoLocalizations',
        body: {
          data: {
            type: 'appInfoLocalizations',
            attributes: {
              locale,
              ...desired,
            },
            relationships: {
              appInfo: {data: {type: 'appInfos', id: appInfo.id}},
            },
          },
        },
      });
    }
  }

  // 6. App Store Version Localizations (description, keywords, promotionalText, supportUrl, marketingUrl, optional whatsNew)
  const existingVerLocs = new Map();
  for (const item of remote.versionLocalizations || []) {
    const loc = item?.attributes?.locale;
    if (loc) {
      existingVerLocs.set(loc, item);
    }
  }

  for (const [locale, entry] of Object.entries(metadata.locales)) {
    const existing = existingVerLocs.get(locale);
    const desired = {
      description: entry.description.trim(),
      keywords: entry.keywords.trim(),
      promotionalText: (entry.promotionalText || '').trim(),
      supportUrl: entry.supportUrl.trim(),
    };
    if (entry.marketingUrl && entry.marketingUrl.trim()) {
      desired.marketingUrl = entry.marketingUrl.trim();
    }
    const trimmedWhatsNew = typeof entry.whatsNew === 'string' ? entry.whatsNew.trim() : '';
    if (trimmedWhatsNew && (hasLiveVersion || options.includeWhatsNew)) {
      desired.whatsNew = trimmedWhatsNew;
    }

    if (existing) {
      const diff = {};
      for (const [field, val] of Object.entries(desired)) {
        if ((existing.attributes?.[field] || '') !== val) {
          diff[field] = val;
        }
      }
      if (Object.keys(diff).length > 0) {
        operations.push({
          id: `version-loc-update-${locale}`,
          label: `Update appStoreVersionLocalization ${locale} (${Object.keys(diff).join(', ')})`,
          method: 'PATCH',
          path: `/appStoreVersionLocalizations/${existing.id}`,
          body: {
            data: {
              type: 'appStoreVersionLocalizations',
              id: existing.id,
              attributes: diff,
            },
          },
        });
      } else {
        skipped.push(`appStoreVersionLocalization ${locale} already matches`);
      }
    } else {
      operations.push({
        id: `version-loc-create-${locale}`,
        label: `Create appStoreVersionLocalization ${locale}`,
        method: 'POST',
        path: '/appStoreVersionLocalizations',
        body: {
          data: {
            type: 'appStoreVersionLocalizations',
            attributes: {
              locale,
              ...desired,
            },
            relationships: {
              appStoreVersion: {
                data: {type: 'appStoreVersions', id: versionIdPlaceholder},
              },
            },
          },
        },
      });
    }
  }

  // 7. App Store Review Detail (contact resolved from env or betaAppReviewDetail)
  const contact = resolveReviewContact({
    env,
    existingAppStoreReviewDetail: remote.appStoreReviewDetail,
    betaAppReviewDetail: remote.betaAppReviewDetail,
  });
  if (contact.missing.length > 0) {
    throw new Error(
      `Missing App Review contact details (neither env vars nor betaAppReviewDetail provided): ${contact.missing.join(', ')}`,
    );
  }
  const desiredReview = {
    contactFirstName: contact.contactFirstName,
    contactLastName: contact.contactLastName,
    contactPhone: contact.contactPhone,
    contactEmail: contact.contactEmail,
    demoAccountRequired: false,
    notes: metadata.reviewNotes.trim(),
  };

  if (remote.appStoreReviewDetail?.id) {
    const existingAttrs = remote.appStoreReviewDetail.attributes || {};
    const diff = {};
    for (const [field, val] of Object.entries(desiredReview)) {
      if (existingAttrs[field] !== val) {
        diff[field] = val;
      }
    }
    if (Object.keys(diff).length > 0) {
      const body = {
        data: {
          type: 'appStoreReviewDetails',
          id: remote.appStoreReviewDetail.id,
          attributes: diff,
        },
      };
      operations.push({
        id: 'review-detail-update',
        label: `Update appStoreReviewDetail (${Object.keys(diff).join(', ')})`,
        method: 'PATCH',
        path: `/appStoreReviewDetails/${remote.appStoreReviewDetail.id}`,
        body,
        redactedBody: redactSensitiveData(body),
      });
    } else {
      skipped.push('appStoreReviewDetail already matches');
    }
  } else {
    const body = {
      data: {
        type: 'appStoreReviewDetails',
        attributes: desiredReview,
        relationships: {
          appStoreVersion: {
            data: {type: 'appStoreVersions', id: versionIdPlaceholder},
          },
        },
      },
    };
    operations.push({
      id: 'review-detail-create',
      label: `Create appStoreReviewDetail (contact via ${contact.sources.contactEmail})`,
      method: 'POST',
      path: '/appStoreReviewDetails',
      body,
      redactedBody: redactSensitiveData(body),
    });
  }

  // 8. Age Rating Declaration
  if (metadata.ageRatingDeclaration && remote.ageRatingDeclaration?.id) {
    const remoteAgeAttrs = remote.ageRatingDeclaration.attributes || {};
    const ageDiff = {};
    for (const [field, desiredVal] of Object.entries(metadata.ageRatingDeclaration)) {
      if (remoteAgeAttrs[field] !== desiredVal) {
        ageDiff[field] = desiredVal;
      }
    }
    if (Object.keys(ageDiff).length > 0) {
      operations.push({
        id: 'age-rating-update',
        label: `Update ageRatingDeclaration (${Object.keys(ageDiff).length} field(s))`,
        method: 'PATCH',
        path: `/ageRatingDeclarations/${remote.ageRatingDeclaration.id}`,
        body: {
          data: {
            type: 'ageRatingDeclarations',
            id: remote.ageRatingDeclaration.id,
            attributes: ageDiff,
          },
        },
      });
    } else {
      skipped.push('ageRatingDeclaration already matches');
    }
  }

  // 9. Pricing (Free price schedule)
  if (metadata.priceTier === 'FREE') {
    const baseTerritory = metadata.baseTerritory || 'USA';
    const hasExistingSchedule = Boolean(remote.priceSchedule?.data?.id);
    if (!hasExistingSchedule) {
      const freePoint = remote.freePricePoint;
      if (!freePoint?.id) {
        throw new Error(
          `Could not locate free (0.0) appPricePoint for base territory ${baseTerritory}.`,
        );
      }
      operations.push({
        id: 'price-schedule-create',
        label: `Configure FREE price schedule (baseTerritory=${baseTerritory}, pricePoint=${freePoint.id})`,
        method: 'POST',
        path: '/appPriceSchedules',
        body: {
          data: {
            type: 'appPriceSchedules',
            relationships: {
              app: {data: {type: 'apps', id: appId}},
              baseTerritory: {data: {type: 'territories', id: baseTerritory}},
              manualPrices: {
                data: [{type: 'appPrices', id: '${price1}'}],
              },
            },
          },
          included: [
            {
              type: 'appPrices',
              id: '${price1}',
              attributes: {startDate: null},
              relationships: {
                appPricePoint: {
                  data: {type: 'appPricePoints', id: freePoint.id},
                },
              },
            },
          ],
        },
      });
    } else {
      skipped.push('appPriceSchedule already configured');
    }
  }

  // 10. Global territory availability (App Availability V2)
  if (metadata.availableInAllTerritories === true) {
    const baseTerritory =
      typeof metadata.baseTerritory === 'string' && metadata.baseTerritory.trim()
        ? metadata.baseTerritory.trim()
        : 'USA';
    const excludedTerritories = normalizeExcludedTerritories(metadata.excludedTerritories);
    const excludedSet = new Set(excludedTerritories);
    if (excludedSet.has(baseTerritory)) {
      throw new Error(
        `metadata.excludedTerritories must not include baseTerritory ("${baseTerritory}").`,
      );
    }

    const existingAvail = remote.appAvailability?.data || null;
    if (!existingAvail) {
      const territories = Array.isArray(remote.territories) ? remote.territories : [];
      if (territories.length === 0) {
        throw new Error('Cannot configure global availability: /v1/territories returned no territories.');
      }
      const included = [];
      const relData = [];
      let enabledCount = 0;
      const excludedApplied = [];
      for (const territory of territories) {
        const tid = territory?.id;
        if (!tid) continue;
        const isAvailable = !excludedSet.has(tid);
        if (isAvailable) {
          enabledCount += 1;
        } else {
          excludedApplied.push(tid);
        }
        const tempId = `\${avail-${tid}}`;
        relData.push({type: 'territoryAvailabilities', id: tempId});
        included.push({
          type: 'territoryAvailabilities',
          id: tempId,
          attributes: {available: isAvailable},
          relationships: {
            territory: {data: {type: 'territories', id: tid}},
          },
        });
      }
      const excludedSuffix =
        excludedApplied.length > 0 ? `, excluded: ${excludedApplied.join(', ')}` : '';
      operations.push({
        id: 'availability-create',
        label: `Configure availability (${enabledCount}/${relData.length} territories available${excludedSuffix}, + future territories)`,
        method: 'POST',
        path: `${ASC_V2_BASE_URL}/appAvailabilities`,
        body: {
          data: {
            type: 'appAvailabilities',
            attributes: {availableInNewTerritories: true},
            relationships: {
              app: {data: {type: 'apps', id: appId}},
              territoryAvailabilities: {data: relData},
            },
          },
          included,
        },
        summaryOnly: true,
        summaryDetails: {
          availableInNewTerritories: true,
          territoryCount: relData.length,
          availableTerritoryCount: enabledCount,
          excludedTerritories: excludedApplied,
        },
      });
    } else {
      const existingTerritories = (
        Array.isArray(remote.territoryAvailabilities) ? remote.territoryAvailabilities : []
      )
        .map(normalizeTerritoryAvailability)
        .filter(Boolean);

      const mismatched = [];
      let expectedAvailableCount = 0;
      const actualExcluded = [];

      for (const t of existingTerritories) {
        if (excludedSet.size > 0 && !t.territoryId) {
          throw new Error(
            `Cannot reconcile excludedTerritories: territoryAvailability ${t.availabilityId} is missing territoryId (ensure ?include=territory was requested).`,
          );
        }
        const expectedAvailable = t.territoryId ? !excludedSet.has(t.territoryId) : true;
        if (expectedAvailable) {
          expectedAvailableCount += 1;
        } else if (t.territoryId) {
          actualExcluded.push(t.territoryId);
        }
        if (t.available !== expectedAvailable) {
          mismatched.push({
            ...t,
            expectedAvailable,
          });
        }
      }

      if (mismatched.length === 0) {
        const excludedLabel =
          actualExcluded.length > 0 ? `, excluded: ${actualExcluded.sort().join(', ')}` : '';
        skipped.push(
          `Already up-to-date: appAvailabilityV2 (${expectedAvailableCount}/${existingTerritories.length} available${excludedLabel})`,
        );
      } else {
        for (const t of mismatched) {
          const action = t.expectedAvailable ? 'enable' : 'disable';
          const tag = t.territoryId || t.availabilityId;
          operations.push({
            id: `territory-${action}-${tag}`,
            label: `${t.expectedAvailable ? 'Enable' : 'Disable'} territory ${tag} (territoryAvailability ${t.availabilityId})`,
            method: 'PATCH',
            path: `/territoryAvailabilities/${t.availabilityId}`,
            body: {
              data: {
                type: 'territoryAvailabilities',
                id: t.availabilityId,
                attributes: {available: t.expectedAvailable},
              },
            },
          });
        }
      }
    }
  }

  return {
    appId,
    targetVersion,
    releaseType,
    operations,
    skipped,
    contactSources: contact.sources,
  };
}

/**
 * Paginated ASC GET helper collecting both `data` and `included`.
 */
export async function ascGetAll({apiPath, token, fetchImpl = fetch, sleepImpl = sleep}) {
  const data = [];
  const included = [];
  let nextUrl = apiPath;
  while (nextUrl) {
    const {data: resp} = await ascRequestRaw({
      method: 'GET',
      apiPath: nextUrl,
      token,
      fetchImpl,
      sleepImpl,
    });
    if (Array.isArray(resp?.data)) {
      data.push(...resp.data);
    }
    if (Array.isArray(resp?.included)) {
      included.push(...resp.included);
    }
    nextUrl = typeof resp?.links?.next === 'string' && resp.links.next ? resp.links.next : null;
  }
  return {data, included};
}

export async function findTargetBuild({
  appId,
  buildNumber,
  marketingVersion = null,
  token,
  fetchImpl = fetch,
}) {
  const query = new URLSearchParams({
    'filter[app]': appId,
    'filter[version]': String(buildNumber),
    include: 'preReleaseVersion',
    limit: '50',
  });
  const {data: builds, included} = await ascGetAll({
    apiPath: `/builds?${query.toString()}`,
    token,
    fetchImpl,
  });

  const preReleaseById = new Map();
  for (const inc of included) {
    if (inc?.type === 'preReleaseVersions' && inc.id) {
      preReleaseById.set(inc.id, String(inc.attributes?.version || ''));
    }
  }

  const enriched = builds.map(item => {
    const attrs = item.attributes || {};
    const prId = item.relationships?.preReleaseVersion?.data?.id || null;
    return {
      id: item.id,
      buildNumber: attrs.version || '',
      marketingVersion: prId ? preReleaseById.get(prId) || '' : '',
      processingState: attrs.processingState || '',
      usesNonExemptEncryption: attrs.usesNonExemptEncryption,
      expired: Boolean(attrs.expired),
      uploadedDate: attrs.uploadedDate || null,
    };
  });

  let matched = null;
  if (marketingVersion) {
    matched = enriched.find(b => b.marketingVersion === marketingVersion) || null;
  }
  if (!matched && enriched.length > 0) {
    matched = enriched[0];
  }
  return {matched, all: enriched};
}

/**
 * Fetch complete read-only snapshot of an App from App Store Connect.
 */
export async function fetchRemoteSnapshot({
  appId,
  targetVersion,
  buildNumber = null,
  baseTerritory = 'USA',
  includeScreenshots = false,
  token,
  fetchImpl = fetch,
}) {
  const appResp = await ascRequestRaw({
    method: 'GET',
    apiPath: `/apps/${encodeURIComponent(appId)}`,
    token,
    fetchImpl,
  });

  const appInfosResp = await ascRequestRaw({
    method: 'GET',
    apiPath: `/apps/${encodeURIComponent(appId)}/appInfos?include=primaryCategory,secondaryCategory,appInfoLocalizations,ageRatingDeclaration&limit=20`,
    token,
    fetchImpl,
  });
  const appInfos = Array.isArray(appInfosResp.data?.data) ? appInfosResp.data.data : [];
  const appInfosIncluded = Array.isArray(appInfosResp.data?.included)
    ? appInfosResp.data.included
    : [];
  const appInfo =
    appInfos.find(item => EDITABLE_VERSION_STATES.has(item?.attributes?.appStoreState)) ||
    appInfos[0] ||
    null;

  let appInfoLocalizations = [];
  let ageRatingDeclaration = null;
  if (appInfo?.id) {
    const locIds = new Set(
      (appInfo.relationships?.appInfoLocalizations?.data || []).map(x => x.id),
    );
    appInfoLocalizations = appInfosIncluded.filter(
      inc => inc?.type === 'appInfoLocalizations' && (locIds.size === 0 || locIds.has(inc.id)),
    );
    if (appInfoLocalizations.length === 0) {
      const fetched = await ascGetAll({
        apiPath: `/appInfos/${encodeURIComponent(appInfo.id)}/appInfoLocalizations?limit=50`,
        token,
        fetchImpl,
      });
      appInfoLocalizations = fetched.data;
    }

    const ageId = appInfo.relationships?.ageRatingDeclaration?.data?.id || null;
    ageRatingDeclaration =
      appInfosIncluded.find(
        inc => inc?.type === 'ageRatingDeclarations' && (!ageId || inc.id === ageId),
      ) || null;
    if (!ageRatingDeclaration) {
      const ageResp = await ascRequestRaw({
        method: 'GET',
        apiPath: `/appInfos/${encodeURIComponent(appInfo.id)}/ageRatingDeclaration`,
        token,
        allowedStatuses: [404],
        fetchImpl,
      });
      if (ageResp.status === 200) {
        ageRatingDeclaration = ageResp.data?.data || null;
      }
    }
  }

  const versionsResp = await ascRequestRaw({
    method: 'GET',
    apiPath: `/apps/${encodeURIComponent(appId)}/appStoreVersions?filter[platform]=IOS&include=build,appStoreVersionLocalizations,appStoreReviewDetail&limit=50`,
    token,
    fetchImpl,
  });
  const versions = Array.isArray(versionsResp.data?.data) ? versionsResp.data.data : [];
  const versionsIncluded = Array.isArray(versionsResp.data?.included)
    ? versionsResp.data.included
    : [];

  const activeVersion =
    versions.find(v => v?.attributes?.versionString === targetVersion) ||
    versions.find(v => EDITABLE_VERSION_STATES.has(v?.attributes?.appStoreState)) ||
    versions[0] ||
    null;

  let versionLocalizations = [];
  let appStoreReviewDetail = null;
  let attachedBuildId = null;
  if (activeVersion?.id) {
    attachedBuildId = activeVersion.relationships?.build?.data?.id || null;
    const verLocIds = new Set(
      (activeVersion.relationships?.appStoreVersionLocalizations?.data || []).map(x => x.id),
    );
    versionLocalizations = versionsIncluded.filter(
      inc =>
        inc?.type === 'appStoreVersionLocalizations' &&
        (verLocIds.size === 0 || verLocIds.has(inc.id)),
    );
    if (versionLocalizations.length === 0) {
      const fetched = await ascGetAll({
        apiPath: `/appStoreVersions/${encodeURIComponent(activeVersion.id)}/appStoreVersionLocalizations?limit=50`,
        token,
        fetchImpl,
      });
      versionLocalizations = fetched.data;
    }

    const revId = activeVersion.relationships?.appStoreReviewDetail?.data?.id || null;
    if (revId) {
      appStoreReviewDetail =
        versionsIncluded.find(
          inc => inc?.type === 'appStoreReviewDetails' && inc.id === revId,
        ) || null;
    }
  }

  const screenshotsByLocale = {};
  if (includeScreenshots) {
    for (const loc of versionLocalizations) {
      const locale = loc?.attributes?.locale;
      if (!locale || !loc.id) continue;
      const setsResp = await ascGetAll({
        apiPath: `/appStoreVersionLocalizations/${encodeURIComponent(loc.id)}/appScreenshotSets?include=appScreenshots&limit=50`,
        token,
        fetchImpl,
      });
      const setsSummary = {};
      for (const setItem of setsResp.data) {
        const displayType = setItem?.attributes?.screenshotDisplayType || 'UNKNOWN';
        const shotRefs = setItem?.relationships?.appScreenshots?.data || [];
        setsSummary[displayType] = shotRefs.length;
      }
      screenshotsByLocale[locale] = setsSummary;
    }
  }

  let targetBuild = null;
  let matchingBuilds = [];
  if (buildNumber !== null && buildNumber !== undefined && String(buildNumber).trim() !== '') {
    const buildResult = await findTargetBuild({
      appId,
      buildNumber,
      marketingVersion: targetVersion,
      token,
      fetchImpl,
    });
    targetBuild = buildResult.matched;
    matchingBuilds = buildResult.all;
  }

  const betaReviewResp = await ascRequestRaw({
    method: 'GET',
    apiPath: `/apps/${encodeURIComponent(appId)}/betaAppReviewDetail`,
    token,
    allowedStatuses: [404],
    fetchImpl,
  });
  const betaAppReviewDetail =
    betaReviewResp.status === 200 ? betaReviewResp.data?.data || null : null;

  const priceResp = await ascRequestRaw({
    method: 'GET',
    apiPath: `/apps/${encodeURIComponent(appId)}/appPriceSchedule?include=baseTerritory,manualPrices&limit[manualPrices]=5`,
    token,
    allowedStatuses: [404],
    fetchImpl,
  });
  const priceSchedule = priceResp.status === 200 ? priceResp.data : null;

  let freePricePoint = null;
  if (!priceSchedule) {
    const pointsQuery = new URLSearchParams({
      'filter[territory]': baseTerritory,
      limit: '10',
    });
    const pointsResp = await ascRequestRaw({
      method: 'GET',
      apiPath: `/apps/${encodeURIComponent(appId)}/appPricePoints?${pointsQuery.toString()}`,
      token,
      fetchImpl,
    });
    const points = Array.isArray(pointsResp.data?.data) ? pointsResp.data.data : [];
    freePricePoint =
      points.find(p => Number.parseFloat(String(p?.attributes?.customerPrice ?? '')) === 0) ||
      null;
  }

  const availResp = await ascRequestRaw({
    method: 'GET',
    apiPath: `/apps/${encodeURIComponent(appId)}/appAvailabilityV2`,
    token,
    allowedStatuses: [404],
    fetchImpl,
  });
  const appAvailability = availResp.status === 200 ? availResp.data : null;
  let territoryAvailabilities = [];
  if (appAvailability?.data?.id) {
    const terrAvailResp = await ascGetAll({
      apiPath: `${ASC_V2_BASE_URL}/appAvailabilities/${encodeURIComponent(appAvailability.data.id)}/territoryAvailabilities?include=territory&limit=200`,
      token,
      fetchImpl,
    });
    territoryAvailabilities = terrAvailResp.data
      .map(normalizeTerritoryAvailability)
      .filter(Boolean);
  }

  let territories = [];
  if (!appAvailability) {
    const terrResp = await ascGetAll({
      apiPath: '/territories?limit=200',
      token,
      fetchImpl,
    });
    territories = terrResp.data;
  }

  return {
    app: appResp.data?.data || null,
    appInfo,
    appInfoLocalizations,
    ageRatingDeclaration,
    versions,
    activeVersion,
    versionLocalizations,
    screenshotsByLocale,
    attachedBuildId,
    targetBuild,
    matchingBuilds,
    appStoreReviewDetail,
    betaAppReviewDetail,
    priceSchedule,
    freePricePoint,
    appAvailability,
    territoryAvailabilities,
    territories,
  };
}

function replaceVersionPlaceholder(value, versionId) {
  if (typeof value === 'string') {
    return value.replaceAll('__CREATED_VERSION_ID__', versionId);
  }
  if (Array.isArray(value)) {
    return value.map(item => replaceVersionPlaceholder(item, versionId));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = replaceVersionPlaceholder(v, versionId);
    }
    return out;
  }
  return value;
}

/**
 * Execute a single presigned uploadOperation (without ASC Authorization header).
 */
export async function executeUploadOperation(op, fileBuffer, fileName, fetchImpl = fetch) {
  const method = String(op?.method || 'PUT').toUpperCase();
  const url = String(op?.url || '');
  const offset = Number(op?.offset ?? 0);
  const length = Number(op?.length ?? 0);

  if (!url || !Number.isInteger(length) || length <= 0) {
    throw new Error(`Invalid uploadOperation for ${fileName}: ${JSON.stringify(op)}`);
  }

  const chunk = fileBuffer.subarray(offset, offset + length);
  if (chunk.length !== length) {
    throw new Error(
      `Upload chunk bounds mismatch for ${fileName}: offset=${offset}, length=${length}, actual=${chunk.length}, fileSize=${fileBuffer.length}`,
    );
  }

  const headers = {};
  for (const h of op.requestHeaders || []) {
    const name = String(h?.name || '');
    const value = String(h?.value || '');
    if (name && name.toLowerCase() !== 'authorization') {
      headers[name] = value;
    }
  }

  const response = await fetchImpl(url, {
    method,
    headers,
    body: chunk,
    signal: AbortSignal.timeout(120_000),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(
      `Screenshot chunk upload ${method} (offset=${offset}, len=${length}) for ${fileName} failed with HTTP ${response.status}: ${errText.slice(0, 400)}`,
    );
  }
}

export async function uploadSingleScreenshot({
  setId,
  fileSpec,
  token,
  pollIntervalSeconds = 2,
  timeoutSeconds = 180,
  fetchImpl = fetch,
  sleepImpl = sleep,
}) {
  // Step 1: Reserve screenshot slot
  const reserveResp = await ascRequestRaw({
    method: 'POST',
    apiPath: '/appScreenshots',
    token,
    body: {
      data: {
        type: 'appScreenshots',
        attributes: {
          fileName: fileSpec.fileName,
          fileSize: fileSpec.fileSize,
        },
        relationships: {
          appScreenshotSet: {
            data: {type: 'appScreenshotSets', id: setId},
          },
        },
      },
    },
    fetchImpl,
    sleepImpl,
  });

  const screenshotData = reserveResp.data?.data || {};
  const screenshotId = String(screenshotData.id || '');
  const uploadOps = screenshotData.attributes?.uploadOperations || [];
  if (!screenshotId || !Array.isArray(uploadOps) || uploadOps.length === 0) {
    throw new Error(`Failed to reserve appScreenshot for ${fileSpec.fileName}: missing id or uploadOperations.`);
  }

  console.error(
    `[upload] reserved ${fileSpec.fileName} (${fileSpec.width}x${fileSpec.height}, ${fileSpec.fileSize} B, chunks=${uploadOps.length}) -> id=${screenshotId}`,
  );

  // Step 2: Upload binary chunks to presigned URLs
  for (const op of uploadOps) {
    await executeUploadOperation(op, fileSpec.buffer, fileSpec.fileName, fetchImpl);
  }

  // Step 3: Commit upload with MD5 checksum
  await ascRequestRaw({
    method: 'PATCH',
    apiPath: `/appScreenshots/${encodeURIComponent(screenshotId)}`,
    token,
    body: {
      data: {
        type: 'appScreenshots',
        id: screenshotId,
        attributes: {
          uploaded: true,
          sourceFileChecksum: fileSpec.md5,
        },
      },
    },
    fetchImpl,
    sleepImpl,
  });

  // Step 4: Poll until COMPLETE or FAILED
  const deadlineMs = Date.now() + timeoutSeconds * 1000;
  while (true) {
    const pollResp = await ascRequestRaw({
      method: 'GET',
      apiPath: `/appScreenshots/${encodeURIComponent(screenshotId)}`,
      token,
      fetchImpl,
      sleepImpl,
    });
    const attrs = pollResp.data?.data?.attributes || {};
    const delivery = attrs.assetDeliveryState || {};
    const state = String(delivery.state || '');

    if (state === 'COMPLETE') {
      const asset = attrs.imageAsset || {};
      console.error(
        `[ok] ${fileSpec.fileName} COMPLETE (id=${screenshotId}, asset=${asset.width}x${asset.height})`,
      );
      return pollResp.data.data;
    }
    if (state === 'FAILED') {
      throw new Error(
        `Screenshot ${fileSpec.fileName} (id=${screenshotId}) FAILED processing on ASC: ${JSON.stringify(delivery.errors || [])}`,
      );
    }
    if (Date.now() >= deadlineMs) {
      throw new Error(
        `Timed out after ${timeoutSeconds}s waiting for screenshot ${fileSpec.fileName} (id=${screenshotId}); last state=${state}`,
      );
    }
    await sleepImpl(pollIntervalSeconds * 1000);
  }
}

/**
 * Submit an App Store iOS version via reviewSubmissions API.
 */
export async function submitVersionForReview({
  appId,
  versionId,
  token,
  dryRun = false,
  fetchImpl = fetch,
}) {
  const query = new URLSearchParams({
    'filter[platform]': 'IOS',
    'filter[state]': 'READY_FOR_REVIEW,UNRESOLVED_ISSUES',
    limit: '10',
  });
  const {data: existingSubs} = await ascGetAll({
    apiPath: `/apps/${encodeURIComponent(appId)}/reviewSubmissions?${query.toString()}`,
    token,
    fetchImpl,
  });

  const planned = [];
  let subId = existingSubs[0]?.id || null;

  if (!subId) {
    planned.push({
      method: 'POST',
      path: '/reviewSubmissions',
      body: {
        data: {
          type: 'reviewSubmissions',
          attributes: {platform: 'IOS'},
          relationships: {
            app: {data: {type: 'apps', id: appId}},
          },
        },
      },
    });
  }

  let alreadyLinked = false;
  if (subId) {
    const {data: items} = await ascGetAll({
      apiPath: `/reviewSubmissions/${encodeURIComponent(subId)}/items?limit=50`,
      token,
      fetchImpl,
    });
    alreadyLinked = items.some(
      item =>
        item?.attributes?.state !== 'REMOVED' &&
        item?.relationships?.appStoreVersion?.data?.id === versionId,
    );
  }

  const targetSubId = subId || '__CREATED_SUBMISSION_ID__';
  if (!alreadyLinked) {
    planned.push({
      method: 'POST',
      path: '/reviewSubmissionItems',
      body: {
        data: {
          type: 'reviewSubmissionItems',
          relationships: {
            reviewSubmission: {data: {type: 'reviewSubmissions', id: targetSubId}},
            appStoreVersion: {data: {type: 'appStoreVersions', id: versionId}},
          },
        },
      },
    });
  }

  planned.push({
    method: 'PATCH',
    path: `/reviewSubmissions/${targetSubId}`,
    body: {
      data: {
        type: 'reviewSubmissions',
        id: targetSubId,
        attributes: {submitted: true},
      },
    },
  });

  if (dryRun) {
    return {dryRun: true, submissionId: subId, planned};
  }

  let resolvedSubId = subId;
  let finalState = null;
  for (const op of planned) {
    const apiPath = resolvedSubId
      ? op.path.replaceAll('__CREATED_SUBMISSION_ID__', resolvedSubId)
      : op.path;
    const body = resolvedSubId
      ? replaceVersionPlaceholder(
          JSON.parse(JSON.stringify(op.body).replaceAll('__CREATED_SUBMISSION_ID__', resolvedSubId)),
          versionId,
        )
      : op.body;
    const resp = await ascRequestRaw({
      method: op.method,
      apiPath,
      token,
      body,
      fetchImpl,
    });
    if (op.path === '/reviewSubmissions' && resp.data?.data?.id) {
      resolvedSubId = resp.data.data.id;
    }
    if (op.method === 'PATCH' && apiPath.startsWith('/reviewSubmissions/')) {
      finalState = resp.data?.data?.attributes?.state || null;
    }
  }

  return {dryRun: false, submissionId: resolvedSubId, finalState};
}

/**
 * Parse CLI arguments supporting boolean flags (--dry-run, --replace, --json) and value flags.
 */
export function parseCliArgs(argv) {
  const BOOLEAN_FLAGS = new Set([
    'dry-run',
    'replace',
    'json',
    'include-whats-new',
    'help',
  ]);
  const [command, ...rest] = argv;
  const flags = {};

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected positional argument "${token}".`);
    }
    const eqIdx = token.indexOf('=');
    if (eqIdx !== -1) {
      const name = token.slice(2, eqIdx);
      const val = token.slice(eqIdx + 1);
      flags[name] = BOOLEAN_FLAGS.has(name) ? val !== 'false' && val !== '0' : val;
      continue;
    }
    const name = token.slice(2);
    if (BOOLEAN_FLAGS.has(name)) {
      flags[name] = true;
      continue;
    }
    if (i + 1 >= rest.length) {
      throw new Error(`Missing value for flag --${name}.`);
    }
    flags[name] = rest[i + 1];
    i += 1;
  }

  return {command: command || '', flags};
}

async function cmdStatus(flags) {
  const {metadata, metadataPath} = loadStoreMetadata(flags.metadata || DEFAULT_METADATA_PATH);
  const auth = resolveAscAuth({flags, metadata});
  const targetVersion = flags.version || metadata.version;
  const buildNumber = flags.build || null;

  const snapshot = await fetchRemoteSnapshot({
    appId: auth.appId,
    targetVersion,
    buildNumber,
    baseTerritory: metadata.baseTerritory || 'USA',
    includeScreenshots: true,
    token: auth.token,
  });

  const ageAttrs = snapshot.ageRatingDeclaration?.attributes || {};
  const ageKeys = Object.keys(metadata.ageRatingDeclaration || {});
  const ageConfigured = ageKeys.filter(k => ageAttrs[k] !== null && ageAttrs[k] !== undefined).length;
  const ageMatched = ageKeys.filter(k => ageAttrs[k] === metadata.ageRatingDeclaration[k]).length;

  const infoLocByLocale = new Map(
    snapshot.appInfoLocalizations.map(l => [l?.attributes?.locale, l]),
  );
  const verLocByLocale = new Map(
    snapshot.versionLocalizations.map(l => [l?.attributes?.locale, l]),
  );
  const allLocales = Array.from(
    new Set([
      ...Object.keys(metadata.locales),
      ...infoLocByLocale.keys(),
      ...verLocByLocale.keys(),
    ]),
  ).sort();

  const localesSummary = allLocales.map(locale => {
    const il = infoLocByLocale.get(locale)?.attributes || null;
    const vl = verLocByLocale.get(locale)?.attributes || null;
    return {
      locale,
      inMetadata: Boolean(metadata.locales[locale]),
      appInfoPresent: Boolean(il),
      hasSubtitle: Boolean(il?.subtitle),
      hasPrivacyPolicyUrl: Boolean(il?.privacyPolicyUrl),
      versionLocPresent: Boolean(vl),
      hasDescription: Boolean(vl?.description),
      hasKeywords: Boolean(vl?.keywords),
      hasSupportUrl: Boolean(vl?.supportUrl),
      hasPromotionalText: Boolean(vl?.promotionalText),
      screenshots: snapshot.screenshotsByLocale[locale] || {},
    };
  });

  const betaAttrs = snapshot.betaAppReviewDetail?.attributes || null;
  const appStoreReviewAttrs = snapshot.appStoreReviewDetail?.attributes || null;
  const configuredExcludedTerritories = normalizeExcludedTerritories(
    metadata.excludedTerritories,
  );
  const normalizedTerritoryAvailabilities = (
    Array.isArray(snapshot.territoryAvailabilities) ? snapshot.territoryAvailabilities : []
  )
    .map(normalizeTerritoryAvailability)
    .filter(Boolean);
  const availableTerritoryCount = snapshot.appAvailability
    ? normalizedTerritoryAvailabilities.filter(t => t.available === true).length
    : Math.max(0, snapshot.territories.length - configuredExcludedTerritories.length);
  const remoteExcludedTerritories = normalizedTerritoryAvailabilities
    .filter(t => t.available !== true)
    .map(t => t.territoryId || t.availabilityId)
    .sort();

  const report = {
    metadataPath,
    auth: {keyId: auth.keyId, keySource: auth.keySource},
    app: {
      id: snapshot.app?.id || auth.appId,
      name: snapshot.app?.attributes?.name || null,
      bundleId: snapshot.app?.attributes?.bundleId || null,
      primaryLocale: snapshot.app?.attributes?.primaryLocale || null,
      contentRightsDeclaration: snapshot.app?.attributes?.contentRightsDeclaration || null,
    },
    versions: snapshot.versions.map(v => ({
      id: v.id,
      versionString: v.attributes?.versionString,
      appStoreState: v.attributes?.appStoreState,
      releaseType: v.attributes?.releaseType,
      copyright: v.attributes?.copyright,
    })),
    activeVersion: snapshot.activeVersion
      ? {
          id: snapshot.activeVersion.id,
          versionString: snapshot.activeVersion.attributes?.versionString,
          appStoreState: snapshot.activeVersion.attributes?.appStoreState,
          attachedBuildId: snapshot.attachedBuildId,
        }
      : null,
    targetBuild: snapshot.targetBuild,
    categories: {
      primaryCategory: snapshot.appInfo?.relationships?.primaryCategory?.data?.id || null,
      secondaryCategory: snapshot.appInfo?.relationships?.secondaryCategory?.data?.id || null,
    },
    ageRating: {
      id: snapshot.ageRatingDeclaration?.id || null,
      configuredFields: `${ageConfigured}/${ageKeys.length}`,
      matchedMetadataFields: `${ageMatched}/${ageKeys.length}`,
    },
    pricing: {
      configured: Boolean(snapshot.priceSchedule?.data?.id),
      freePricePointId: snapshot.freePricePoint?.id || null,
    },
    availability: {
      configured: Boolean(snapshot.appAvailability?.data?.id),
      availableInNewTerritories:
        snapshot.appAvailability?.data?.attributes?.availableInNewTerritories ?? null,
      territoryCount: snapshot.appAvailability
        ? normalizedTerritoryAvailabilities.length
        : snapshot.territories.length,
      availableTerritoryCount,
      excludedTerritories: snapshot.appAvailability
        ? remoteExcludedTerritories
        : configuredExcludedTerritories,
      configuredExcludedTerritories,
    },
    reviewDetail: {
      appStoreReviewDetailPresent: Boolean(appStoreReviewAttrs),
      appStoreNotesLength: appStoreReviewAttrs?.notes ? appStoreReviewAttrs.notes.length : 0,
      betaContactFallbackAvailable: Boolean(
        betaAttrs?.contactFirstName &&
          betaAttrs?.contactLastName &&
          betaAttrs?.contactPhone &&
          betaAttrs?.contactEmail,
      ),
    },
    locales: localesSummary,
  };

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  console.log(`App: ${report.app.name} (${report.app.bundleId}, id=${report.app.id})`);
  console.log(
    `Auth: keyId=${report.auth.keyId}, keySource=${report.auth.keySource} (read-only)`,
  );
  console.log(
    `Content Rights: ${report.app.contentRightsDeclaration || '(unset)'} | Primary Locale: ${report.app.primaryLocale}`,
  );

  console.log(`\n[iOS App Store Versions (${report.versions.length})]`);
  for (const v of report.versions) {
    console.log(
      `  - ${v.versionString}  state=${v.appStoreState}  releaseType=${v.releaseType}  copyright=${v.copyright || '(unset)'}  id=${v.id}`,
    );
  }
  console.log(`  Attached Build ID: ${report.activeVersion?.attachedBuildId || '(none)'}`);

  if (buildNumber) {
    console.log(`\n[Target Build ${buildNumber}]`);
    if (report.targetBuild) {
      const b = report.targetBuild;
      console.log(
        `  - id=${b.id}  version=${b.marketingVersion} (${b.buildNumber})  state=${b.processingState}  expired=${b.expired}  nonExemptEncryption=${b.usesNonExemptEncryption}`,
      );
    } else {
      console.log(`  - NOT FOUND for build=${buildNumber}`);
    }
  }

  console.log('\n[Categories & Age Rating]');
  console.log(
    `  - primary=${report.categories.primaryCategory || '(unset)'}, secondary=${report.categories.secondaryCategory || '(unset)'}`,
  );
  console.log(
    `  - ageRatingDeclaration: configured=${report.ageRating.configuredFields}, matchedMetadata=${report.ageRating.matchedMetadataFields}`,
  );

  console.log('\n[Pricing, Availability & Review Detail]');
  console.log(
    `  - pricing: ${report.pricing.configured ? 'configured' : `not configured (USA free pricePoint=${report.pricing.freePricePointId || 'unknown'})`}`,
  );
  const excludedText =
    report.availability.excludedTerritories.length > 0
      ? `, excluded: ${report.availability.excludedTerritories.join(', ')}`
      : '';
  console.log(
    `  - availabilityV2: ${report.availability.configured ? `configured (${report.availability.availableTerritoryCount}/${report.availability.territoryCount} available${excludedText})` : `not configured (${report.availability.availableTerritoryCount}/${report.availability.territoryCount} territories available to enable${excludedText})`}`,
  );
  console.log(
    `  - appStoreReviewDetail: ${report.reviewDetail.appStoreReviewDetailPresent ? `present (notes=${report.reviewDetail.appStoreNotesLength} chars)` : 'missing'} | betaContactFallback=${report.reviewDetail.betaContactFallbackAvailable ? 'available' : 'missing'}`,
  );

  console.log('\n[Locales & Screenshots]');
  for (const loc of report.locales) {
    const shotText =
      Object.keys(loc.screenshots).length > 0
        ? Object.entries(loc.screenshots)
            .map(([dt, count]) => `${dt}=${count}`)
            .join(', ')
        : '(none)';
    console.log(
      `  - ${loc.locale}: appInfo=${loc.appInfoPresent ? 'yes' : 'no'} (subtitle=${loc.hasSubtitle ? 'ok' : 'missing'}, privacy=${loc.hasPrivacyPolicyUrl ? 'ok' : 'missing'}) | versionLoc=${loc.versionLocPresent ? 'yes' : 'no'} (desc=${loc.hasDescription ? 'ok' : 'missing'}, kw=${loc.hasKeywords ? 'ok' : 'missing'}, support=${loc.hasSupportUrl ? 'ok' : 'missing'}) | screenshots=${shotText}`,
    );
  }
}

function isDuplicateAscError(respData) {
  const errors = Array.isArray(respData?.errors) ? respData.errors : [];
  return errors.some(err => {
    const code = String(err?.code || '').toUpperCase();
    const title = String(err?.title || '').toUpperCase();
    const detail = String(err?.detail || '').toUpperCase();
    return (
      code.includes('DUPLICATE') ||
      title.includes('DUPLICATE') ||
      detail.includes('DUPLICATE') ||
      detail.includes('ALREADY EXISTS')
    );
  });
}

/**
 * Execute a built sync plan against App Store Connect.
 *
 * Handles the ASC quirk where `POST /appInfoLocalizations` implicitly creates the corresponding
 * `appStoreVersionLocalization`, causing a subsequent `POST /appStoreVersionLocalizations` in the
 * same batch to return HTTP 409 DUPLICATE: automatically re-fetches the version localizations and
 * falls back to `PATCH /appStoreVersionLocalizations/{id}`.
 *
 * @param {{
 *   plan: {operations: Array<Record<string, any>>},
 *   createToken: () => string,
 *   fetchImpl?: typeof fetch,
 *   sleepImpl?: (ms: number) => Promise<void>,
 *   log?: (line: string) => void,
 * }} params
 * @returns {Promise<{createdVersionId: string | null, executed: Array<{id: string, fallbackPatched: boolean}>}>}
 */
export async function executeSyncPlan({
  plan,
  createToken,
  fetchImpl = fetch,
  sleepImpl = sleep,
  log = console.log,
}) {
  let createdVersionId = null;
  const executed = [];

  for (const op of plan.operations) {
    const resolvedPath = createdVersionId
      ? op.path.replaceAll('__CREATED_VERSION_ID__', createdVersionId)
      : op.path;
    const resolvedBody = createdVersionId
      ? replaceVersionPlaceholder(op.body, createdVersionId)
      : op.body;

    const isVersionLocCreate =
      op.method === 'POST' && resolvedPath === '/appStoreVersionLocalizations';

    const resp = await ascRequestRaw({
      method: op.method,
      apiPath: resolvedPath,
      token: createToken(),
      body: resolvedBody,
      allowedStatuses: isVersionLocCreate ? [409] : [],
      fetchImpl,
      sleepImpl,
    });

    if (isVersionLocCreate && resp.status === 409) {
      if (!isDuplicateAscError(resp.data)) {
        throw new Error(
          `ASC API POST ${resolvedPath} failed with HTTP 409: ${formatAscErrorBody(resp.data)}`,
        );
      }

      const locale = resolvedBody?.data?.attributes?.locale;
      const versionId = resolvedBody?.data?.relationships?.appStoreVersion?.data?.id;
      if (!locale || !versionId) {
        throw new Error(
          `ASC API POST ${resolvedPath} failed with HTTP 409: ${formatAscErrorBody(resp.data)}`,
        );
      }

      const {data: latestLocs} = await ascGetAll({
        apiPath: `/appStoreVersions/${encodeURIComponent(versionId)}/appStoreVersionLocalizations?limit=50`,
        token: createToken(),
        fetchImpl,
        sleepImpl,
      });
      const existingLoc = latestLocs.find(l => l?.attributes?.locale === locale) || null;
      if (!existingLoc?.id) {
        throw new Error(
          `ASC API POST ${resolvedPath} returned 409 DUPLICATE for locale "${locale}", but localization was not found under version ${versionId}: ${formatAscErrorBody(resp.data)}`,
        );
      }

      const {locale: _ignoredLocale, ...desiredAttrs} = resolvedBody.data.attributes || {};
      const existingAttrs = existingLoc.attributes || {};
      const patchAttrs = {};
      for (const [field, val] of Object.entries(desiredAttrs)) {
        if ((existingAttrs[field] || '') !== val) {
          patchAttrs[field] = val;
        }
      }

      if (Object.keys(patchAttrs).length > 0) {
        await ascRequestRaw({
          method: 'PATCH',
          apiPath: `/appStoreVersionLocalizations/${encodeURIComponent(existingLoc.id)}`,
          token: createToken(),
          body: {
            data: {
              type: 'appStoreVersionLocalizations',
              id: existingLoc.id,
              attributes: patchAttrs,
            },
          },
          fetchImpl,
          sleepImpl,
        });
      }

      executed.push({id: op.id, fallbackPatched: true});
      log(`[ok] ${op.label} (409 DUPLICATE -> patched existing ${existingLoc.id})`);
      continue;
    }

    if (op.id === 'version-create' && resp.data?.data?.id) {
      createdVersionId = resp.data.data.id;
    }
    executed.push({id: op.id, fallbackPatched: false});
    log(`[ok] ${op.label}`);
  }

  return {createdVersionId, executed};
}

async function cmdSync(flags) {
  const {metadata, stats} = loadStoreMetadata(flags.metadata || DEFAULT_METADATA_PATH);
  const auth = resolveAscAuth({flags, metadata});
  const targetVersion = flags.version || metadata.version;
  const buildNumber = flags.build || null;
  const dryRun = Boolean(flags['dry-run']);

  const snapshot = await fetchRemoteSnapshot({
    appId: auth.appId,
    targetVersion,
    buildNumber,
    baseTerritory: metadata.baseTerritory || 'USA',
    includeScreenshots: false,
    token: auth.token,
  });

  const plan = buildSyncPlan({
    metadata,
    remote: snapshot,
    options: {
      version: targetVersion,
      buildNumber,
      releaseType: flags['release-type'],
      includeWhatsNew: Boolean(flags['include-whats-new']),
    },
  });

  if (dryRun) {
    const dryReport = {
      mode: 'dry-run',
      appId: plan.appId,
      targetVersion: plan.targetVersion,
      releaseType: plan.releaseType,
      localeStats: stats,
      contactSources: plan.contactSources,
      plannedOperationCount: plan.operations.length,
      operations: plan.operations.map(op => ({
        id: op.id,
        label: op.label,
        method: op.method,
        path: op.path,
        payload: op.summaryOnly ? op.summaryDetails : op.redactedBody || op.body,
      })),
      skipped: plan.skipped,
    };

    if (flags.json) {
      process.stdout.write(`${JSON.stringify(dryReport, null, 2)}\n`);
      return;
    }

    console.log(
      `[dry-run] App ${plan.appId} -> version ${plan.targetVersion} (releaseType=${plan.releaseType})`,
    );
    console.log(
      `[dry-run] Planned write operations: ${plan.operations.length} (ZERO write requests sent; reviewSubmissions is never triggered by sync)`,
    );
    for (let i = 0; i < plan.operations.length; i += 1) {
      const op = plan.operations[i];
      console.log(`  ${i + 1}. [${op.method}] ${op.path} — ${op.label}`);
    }
    if (plan.skipped.length > 0) {
      console.log(`[dry-run] Already up-to-date (${plan.skipped.length}):`);
      for (const s of plan.skipped) {
        console.log(`  - ${s}`);
      }
    }
    return;
  }

  await executeSyncPlan({
    plan,
    createToken: auth.createToken,
  });

  console.log(
    `[done] Synced ${plan.operations.length} change(s) for version ${plan.targetVersion} (NOT submitted to App Review; run "submit" explicitly when ready).`,
  );
}

async function cmdUploadScreenshots(flags) {
  const locale = String(flags.locale || '').trim();
  const displayType = String(flags['display-type'] || '').trim();
  const dirPath = String(flags.dir || '').trim();
  const replace = Boolean(flags.replace);
  const dryRun = Boolean(flags['dry-run']);

  if (!locale) throw new Error('Missing required flag --locale (e.g. zh-Hans or en-US).');
  if (!displayType) {
    throw new Error('Missing required flag --display-type (e.g. APP_IPHONE_67 or APP_IPAD_PRO_3GEN_129).');
  }
  if (!dirPath) throw new Error('Missing required flag --dir <directory>.');

  const files = validateScreenshotDirectory(dirPath, displayType);
  const {metadata} = loadStoreMetadata(flags.metadata || DEFAULT_METADATA_PATH);
  const auth = resolveAscAuth({flags, metadata});
  const targetVersion = flags.version || metadata.version;

  const {data: versions} = await ascGetAll({
    apiPath: `/apps/${encodeURIComponent(auth.appId)}/appStoreVersions?filter[platform]=IOS&limit=50`,
    token: auth.token,
  });
  const versionItem =
    versions.find(v => v?.attributes?.versionString === targetVersion) ||
    versions.find(v => EDITABLE_VERSION_STATES.has(v?.attributes?.appStoreState)) ||
    null;
  if (!versionItem) {
    throw new Error(`No editable iOS App Store version found for version "${targetVersion}".`);
  }
  const versionState = versionItem.attributes?.appStoreState || '';
  if (!EDITABLE_VERSION_STATES.has(versionState)) {
    throw new Error(
      `App Store version ${versionItem.attributes?.versionString} (id=${versionItem.id}) is not editable (state=${versionState}).`,
    );
  }

  const {data: locs} = await ascGetAll({
    apiPath: `/appStoreVersions/${encodeURIComponent(versionItem.id)}/appStoreVersionLocalizations?limit=50`,
    token: auth.token,
  });
  const targetLoc = locs.find(l => l?.attributes?.locale === locale) || null;
  if (!targetLoc) {
    const avail = locs.map(l => l?.attributes?.locale).filter(Boolean).join(', ');
    throw new Error(
      `Locale "${locale}" not found on version ${versionItem.attributes?.versionString} (available: ${avail || '(none)'}). Run "sync" first to create missing locales.`,
    );
  }

  const {data: sets} = await ascGetAll({
    apiPath: `/appStoreVersionLocalizations/${encodeURIComponent(targetLoc.id)}/appScreenshotSets?limit=50`,
    token: auth.token,
  });
  let existingSet =
    sets.find(s => s?.attributes?.screenshotDisplayType === displayType) || null;
  let existingShots = [];
  if (existingSet) {
    const shotResp = await ascGetAll({
      apiPath: `/appScreenshotSets/${encodeURIComponent(existingSet.id)}/appScreenshots?limit=50`,
      token: auth.token,
    });
    existingShots = shotResp.data;
  }

  if (dryRun) {
    console.log(
      `[dry-run] Screenshot upload plan for version=${versionItem.attributes?.versionString}, locale=${locale}, displayType=${displayType}`,
    );
    console.log(
      `[dry-run] Existing set: ${existingSet ? `${existingSet.id} (${existingShots.length} screenshot(s))` : '(will create new set)'} | replace=${replace}`,
    );
    for (let i = 0; i < files.length; i += 1) {
      const f = files[i];
      console.log(`  ${i + 1}. ${f.fileName} (${f.width}x${f.height}, ${f.fileSize} B, md5=${f.md5})`);
    }
    return;
  }

  if (!existingSet) {
    const created = await ascRequestRaw({
      method: 'POST',
      apiPath: '/appScreenshotSets',
      token: auth.createToken(),
      body: {
        data: {
          type: 'appScreenshotSets',
          attributes: {screenshotDisplayType: displayType},
          relationships: {
            appStoreVersionLocalization: {
              data: {type: 'appStoreVersionLocalizations', id: targetLoc.id},
            },
          },
        },
      },
    });
    existingSet = created.data.data;
    console.log(`[ok] created appScreenshotSet ${existingSet.id} (${displayType})`);
  }

  const setId = existingSet.id;
  const oldIds = existingShots.map(s => s.id);
  let remainingOld = [...existingShots];
  const combined = existingShots.length + files.length;

  if (combined > MAX_SCREENSHOTS_PER_SET) {
    if (!replace) {
      throw new Error(
        `Cannot append ${files.length} screenshot(s) to set with ${existingShots.length} existing (limit=${MAX_SCREENSHOTS_PER_SET}). Pass --replace.`,
      );
    }
    const toPreDelete = combined - MAX_SCREENSHOTS_PER_SET;
    for (const shot of remainingOld.slice(0, toPreDelete)) {
      await ascRequestRaw({
        method: 'DELETE',
        apiPath: `/appScreenshots/${encodeURIComponent(shot.id)}`,
        token: auth.createToken(),
      });
    }
    remainingOld = remainingOld.slice(toPreDelete);
  }

  const pollIntervalSeconds = flags['poll-interval'] ? Number(flags['poll-interval']) : 2;
  const timeoutSeconds = flags.timeout ? Number(flags.timeout) : 180;

  const uploaded = [];
  for (const fileSpec of files) {
    const shot = await uploadSingleScreenshot({
      setId,
      fileSpec,
      token: auth.createToken(),
      pollIntervalSeconds,
      timeoutSeconds,
    });
    uploaded.push(shot);
  }

  if (replace && remainingOld.length > 0) {
    for (const shot of remainingOld) {
      await ascRequestRaw({
        method: 'DELETE',
        apiPath: `/appScreenshots/${encodeURIComponent(shot.id)}`,
        token: auth.createToken(),
      });
    }
  }

  const desiredIds = replace ? uploaded.map(s => s.id) : [...oldIds, ...uploaded.map(s => s.id)];
  await ascRequestRaw({
    method: 'PATCH',
    apiPath: `/appScreenshotSets/${encodeURIComponent(setId)}/relationships/appScreenshots`,
    token: auth.createToken(),
    body: {
      data: desiredIds.map(id => ({type: 'appScreenshots', id})),
    },
  });

  console.log(
    `[done] Uploaded and verified ${uploaded.length} screenshot(s) in set ${setId} (${displayType}, total=${desiredIds.length}).`,
  );
}

async function cmdSubmit(flags) {
  const {metadata} = loadStoreMetadata(flags.metadata || DEFAULT_METADATA_PATH);
  const auth = resolveAscAuth({flags, metadata});
  const targetVersion = validateMarketingVersion(
    flags.version || metadata.version,
    'version',
  );
  const dryRun = Boolean(flags['dry-run']);

  const {data: versions} = await ascGetAll({
    apiPath: `/apps/${encodeURIComponent(auth.appId)}/appStoreVersions?filter[platform]=IOS&limit=50`,
    token: auth.token,
  });
  const versionItem = versions.find(v => v?.attributes?.versionString === targetVersion) || null;
  if (!versionItem) {
    throw new Error(`App Store iOS version ${targetVersion} not found for app ${auth.appId}.`);
  }
  const state = versionItem.attributes?.appStoreState || '';
  if (!EDITABLE_VERSION_STATES.has(state)) {
    throw new Error(
      `App Store version ${targetVersion} (id=${versionItem.id}) is not in an editable state (state=${state}).`,
    );
  }

  const result = await submitVersionForReview({
    appId: auth.appId,
    versionId: versionItem.id,
    token: auth.createToken(),
    dryRun,
  });

  if (dryRun) {
    console.log(
      `[dry-run] Would submit iOS version ${targetVersion} (id=${versionItem.id}) via reviewSubmissions (${result.planned.length} call(s)):`,
    );
    for (const op of result.planned) {
      console.log(`  - [${op.method}] ${op.path}`);
    }
    return;
  }

  console.log(
    `[done] Submitted reviewSubmission ${result.submissionId} for version ${targetVersion} (state=${result.finalState}).`,
  );
}

function printUsage() {
  console.log(`Usage: node scripts/ios-appstore-release.mjs <command> [options]

Commands:
  status              Read-only status report for App Store Connect metadata, build, and screenshots
  sync                Idempotently sync metadata, version, build, categories, age rating, pricing, and territories
  upload-screenshots  Validate PNG screenshots and upload/replace a locale + display-type screenshot set
  submit              Explicitly submit a prepared version via reviewSubmissions API

Common options:
  --metadata <path>   Path to metadata JSON (default: store/appstore/metadata.json)
  --app-id <id>       Override App Store Connect App ID (or ASC_APP_ID)
  --key-id <id>       ASC API Key ID (or ASC_KEY_ID)
  --issuer-id <uuid>  ASC API Issuer ID (or ASC_ISSUER_ID)
  --p8 <path>         Path to AuthKey_<keyId>.p8 (or ASC_PRIVATE_KEY_PATH / ASC_KEY_P8)
  --version <x.y.z>   Override target marketing version
  --build <number>    Target build number to inspect or attach
  --dry-run           Preview planned API operations without issuing write requests
  --json              Emit machine-readable JSON output
`);
}

async function main() {
  const {command, flags} = parseCliArgs(process.argv.slice(2));
  if (!command || command === 'help' || flags.help) {
    printUsage();
    return;
  }

  if (command === 'status') {
    await cmdStatus(flags);
  } else if (command === 'sync') {
    await cmdSync(flags);
  } else if (command === 'upload-screenshots') {
    await cmdUploadScreenshots(flags);
  } else if (command === 'submit') {
    await cmdSubmit(flags);
  } else {
    throw new Error(`Unknown command "${command}". Run with --help to see available commands.`);
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isEntrypoint) {
  main().catch(err => {
    console.error(`[error] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
