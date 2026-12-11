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
const CHANGELOG_HEADING_RE = /^##\s+(?:\[([^\]]+)\]|([^\s\]]+))(?:\s+-\s+.*|\s*)$/;
const LEVEL3_HEADING_RE = /^###\s+(.+?)\s*#*$/;
const EN_LOCALE_HEADING_RE = /^(?:en(?:glish)?(?:\s*[（(](?:en|en[-_]us)[）)])?|en[-_]us)$/i;
const ZH_HANS_LOCALE_HEADING_RE =
  /^(?:简体中文(?:\s*[（(]zh[-_](?:hans|cn)[）)])?|中文(?:\s*[（(](?:简体|zh[-_](?:hans|cn))[）)])?|zh(?:[-_](?:hans|cn))?|(?:simplified\s+)?chinese(?:\s*[（(](?:simplified|zh[-_](?:hans|cn))[）)])?)$/i;
const SUPPORTED_RELEASE_LOCALES = ['en', 'zh-Hans'];
const LIST_ITEM_PREFIX_RE = /^\s*(?:[-*•]|\d+[.)])\s+/;
const HORIZONTAL_RULE_RE = /^(?:---+|\*\*\*+|___+)$/;
const SKIP_CI_COMMIT_RE = /\[(?:skip ci|ci skip)\]/i;
const RELEASE_CHORE_COMMIT_RE = /^chore\(release\):/i;
const DEFAULT_PLAIN_NOTES_MAX_CHARS = 3800;

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseAndroidTag(rawEntry) {
  if (typeof rawEntry !== 'string') {
    return null;
  }
  const trimmed = rawEntry.trim();
  if (!trimmed) {
    return null;
  }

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
    return null;
  }

  const [, rawSemver, rawCode] = match;
  if (!SEMVER_RE.test(rawSemver)) {
    return null;
  }

  const versionCode = Number.parseInt(rawCode, 10);
  if (!Number.isSafeInteger(versionCode) || versionCode < 1) {
    return null;
  }

  return {
    tagName: refName,
    versionName: rawSemver,
    versionCode,
  };
}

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
 * Strip inline and prefix Markdown syntax from a single release note line so it
 * renders cleanly as plain text in AppUpdateModal and iOS TestFlight.
 *
 * @param {unknown} rawLine
 * @returns {string}
 */
export function stripMarkdownNoteLine(rawLine) {
  if (typeof rawLine !== 'string') {
    return '';
  }

  let text = rawLine.trim();
  if (!text) {
    return '';
  }

  text = text.replace(/^>\s*/, '');
  text = text.replace(LIST_ITEM_PREFIX_RE, '');
  text = text.replace(/^#{1,6}\s+/, '').trim();
  if (!text || HORIZONTAL_RULE_RE.test(text)) {
    return '';
  }

  // Unwrap Markdown images and links: ![alt](url) -> alt, [label](url) -> label
  let previous;
  do {
    previous = text;
    text = text.replace(/!\[([^\]]*)\]\((?:[^()\s]+|\([^)]*\))*\)/g, '$1');
    text = text.replace(/\[([^\]]+)\]\((?:[^()\s]+|\([^)]*\))*\)/g, '$1');
  } while (text !== previous);

  // Unwrap inline code spans, bold, strikethrough, and emphasis without breaking identifiers
  text = text.replace(/`([^`\n]+)`/g, '$1');
  text = text.replace(/\*\*([^*\n]+?)\*\*/g, '$1');
  text = text.replace(/(^|[^\w])__([^_\n]+?)__(?=[^\w]|$)/g, '$1$2');
  text = text.replace(/~~([^~\n]+?)~~/g, '$1');
  text = text.replace(/(^|[^\w*])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?=[^\w*]|$)/g, '$1$2');
  text = text.replace(/\\([*_#`[\]\\])/g, '$1');

  return text.replace(/[ \t]+/g, ' ').trim();
}

function normalizeReleaseLocale(rawLocale, {allowAll = false} = {}) {
  if (typeof rawLocale !== 'string') {
    return null;
  }
  const trimmed = rawLocale.trim();
  if (!trimmed) {
    return null;
  }
  const normalized = trimmed.toLowerCase().replace(/_/g, '-');
  if (allowAll && normalized === 'all') {
    return 'all';
  }
  if (
    normalized === 'en' ||
    normalized === 'en-us' ||
    normalized === 'english' ||
    normalized.startsWith('en-')
  ) {
    return 'en';
  }
  if (
    normalized === 'zh' ||
    normalized === 'zh-hans' ||
    normalized === 'zh-cn' ||
    normalized === 'chinese' ||
    normalized === '简体中文' ||
    normalized === '中文' ||
    normalized.startsWith('zh-')
  ) {
    return 'zh-Hans';
  }
  return null;
}

function matchLanguageHeading(line) {
  const match = LEVEL3_HEADING_RE.exec(line.trim());
  if (!match) {
    return null;
  }
  const title = match[1].trim();
  if (EN_LOCALE_HEADING_RE.test(title)) {
    return 'en';
  }
  if (ZH_HANS_LOCALE_HEADING_RE.test(title)) {
    return 'zh-Hans';
  }
  return 'other';
}

/**
 * Extract localized level-3 language blocks (`### English`, `### 简体中文`, and common
 * case-insensitive aliases) from a single CHANGELOG version section body.
 *
 * Level-4 subheadings (`#### ...`) remain inside their enclosing language block.
 * Returns `{}` when no recognized language headings are present (legacy monolingual format).
 *
 * @param {unknown} markdownBody
 * @returns {{en?: string, 'zh-Hans'?: string}}
 */
export function extractLocalizedChangelogBlocks(markdownBody) {
  if (typeof markdownBody !== 'string' || !markdownBody.trim()) {
    return {};
  }

  const lines = markdownBody.replace(/\r\n/g, '\n').split('\n');
  const buckets = {
    en: [],
    'zh-Hans': [],
  };
  let currentLocale = null;

  for (const line of lines) {
    if (/^###\s+/.test(line)) {
      const headingLocale = matchLanguageHeading(line);
      if (headingLocale === 'en' || headingLocale === 'zh-Hans') {
        currentLocale = headingLocale;
      } else {
        currentLocale = null;
      }
      continue;
    }

    if (currentLocale) {
      buckets[currentLocale].push(line);
    }
  }

  const result = {};
  for (const locale of SUPPORTED_RELEASE_LOCALES) {
    const body = buckets[locale].join('\n').trim();
    if (body) {
      result[locale] = body;
    }
  }
  return result;
}

function buildDefaultReleaseNote(fallbackMeta, locale) {
  const isZh = locale === 'zh-Hans';
  if (fallbackMeta && typeof fallbackMeta === 'object') {
    const versionName =
      typeof fallbackMeta.versionName === 'string' ? fallbackMeta.versionName.trim() : '';
    const versionCode = fallbackMeta.versionCode;
    const platform = fallbackMeta.platform === 'ios' ? 'ios' : 'android';

    if (platform === 'ios' && versionName) {
      return isZh
        ? `iOS v${versionName} 常规更新与体验优化`
        : `iOS v${versionName} routine updates and improvements`;
    }
    if (versionName && Number.isSafeInteger(versionCode) && versionCode > 0) {
      return isZh
        ? `Android v${versionName} (b${versionCode}) 常规更新与体验优化`
        : `Android v${versionName} (b${versionCode}) routine updates and improvements`;
    }
    if (versionName) {
      return isZh
        ? `Android v${versionName} 常规更新与体验优化`
        : `Android v${versionName} routine updates and improvements`;
    }
  }
  return isZh ? '常规更新与体验优化' : 'Routine updates and improvements';
}

function extractCleanedReleaseNotes(rawNotes) {
  const lines = Array.isArray(rawNotes)
    ? rawNotes.flatMap(item => (typeof item === 'string' ? item.split(/\r?\n/) : []))
    : typeof rawNotes === 'string'
      ? rawNotes.split(/\r?\n/)
      : [];

  const hasListItems = lines.some(line => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(line));

  const cleaned = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || HORIZONTAL_RULE_RE.test(trimmed)) {
      continue;
    }

    if (hasListItems) {
      if (/^#{1,6}(?:\s|$)/.test(trimmed) || !LIST_ITEM_PREFIX_RE.test(trimmed)) {
        continue;
      }
    }

    const stripped = stripMarkdownNoteLine(trimmed);
    if (stripped) {
      cleaned.push(stripped);
    }
  }

  return cleaned;
}

function buildLocalizedNotesFromBlocks(blocks) {
  if (!blocks || typeof blocks !== 'object') {
    return undefined;
  }
  const localizedNotes = {};
  for (const locale of SUPPORTED_RELEASE_LOCALES) {
    if (typeof blocks[locale] !== 'string' || !blocks[locale].trim()) {
      continue;
    }
    const cleaned = extractCleanedReleaseNotes(blocks[locale]);
    if (cleaned.length > 0) {
      localizedNotes[locale] = cleaned;
    }
  }
  return Object.keys(localizedNotes).length > 0 ? localizedNotes : undefined;
}

function sanitizeLocalizedNotesInput(rawLocalizedNotes) {
  if (!rawLocalizedNotes || typeof rawLocalizedNotes !== 'object' || Array.isArray(rawLocalizedNotes)) {
    return undefined;
  }
  const result = {};
  const canonicalKeys = new Set();

  for (const [rawKey, rawValue] of Object.entries(rawLocalizedNotes)) {
    const locale = normalizeReleaseLocale(rawKey, {allowAll: false});
    if (!locale) {
      continue;
    }
    if (typeof rawValue !== 'string' && !Array.isArray(rawValue)) {
      continue;
    }
    const cleaned = extractCleanedReleaseNotes(rawValue);
    if (cleaned.length === 0) {
      continue;
    }
    const isCanonical = rawKey.trim() === locale;
    if (isCanonical || !canonicalKeys.has(locale)) {
      result[locale] = cleaned;
      if (isCanonical) {
        canonicalKeys.add(locale);
      }
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

function selectNotesForLocale(localizedNotes, fallbackNotes, requestedLocale) {
  if (!localizedNotes) {
    return fallbackNotes;
  }
  if (requestedLocale === 'all') {
    const merged = SUPPORTED_RELEASE_LOCALES.flatMap(locale => localizedNotes[locale] ?? []);
    return merged.length > 0 ? merged : fallbackNotes;
  }
  if (requestedLocale === 'zh-Hans') {
    return localizedNotes['zh-Hans'] ?? localizedNotes.en ?? fallbackNotes;
  }
  return localizedNotes.en ?? localizedNotes['zh-Hans'] ?? fallbackNotes;
}

/**
 * Normalize multiline release notes (including Markdown changelog blocks) into a
 * clean array of plain-text bullet strings.
 *
 * When the input contains list items (`- `, `* `, `• `, `1. `), Markdown headings
 * (`#### ...`) and horizontal rules (`---`) are omitted so only the bullet entries
 * are kept. When no list items are present, non-empty lines are preserved with any
 * leading Markdown heading prefixes and inline formatting stripped.
 *
 * @param {unknown} rawNotes
 * @param {{versionName?: string, versionCode?: number, platform?: 'android' | 'ios'}} [fallbackMeta]
 * @returns {string[]}
 */
export function normalizeReleaseNotes(rawNotes, fallbackMeta) {
  const cleaned = extractCleanedReleaseNotes(rawNotes);
  if (cleaned.length > 0) {
    return cleaned;
  }

  return [buildDefaultReleaseNote(fallbackMeta)];
}

/**
 * Parse level-2 version sections from CHANGELOG.md content.
 *
 * @param {string} markdown
 * @returns {Array<{heading: string, label: string, body: string}>}
 */
function parseChangelogSections(markdown) {
  if (typeof markdown !== 'string' || !markdown.trim()) {
    return [];
  }

  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const sections = [];
  let current = null;

  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (current) {
        current.body = current.bodyLines.join('\n').trim();
        sections.push({
          heading: current.heading,
          label: current.label,
          body: current.body,
        });
      }
      const match = CHANGELOG_HEADING_RE.exec(line.trim());
      if (match) {
        const label = (match[1] ?? match[2] ?? '').trim();
        current = {
          heading: line.trim(),
          label,
          bodyLines: [],
        };
      } else {
        current = null;
      }
      continue;
    }

    if (current) {
      current.bodyLines.push(line);
    }
  }

  if (current) {
    sections.push({
      heading: current.heading,
      label: current.label,
      body: current.bodyLines.join('\n').trim(),
    });
  }

  return sections.filter(section => section.label && section.body);
}

function isUnreleasedLabel(label) {
  return /^(?:unreleased|未发布)$/i.test(String(label ?? '').trim());
}

/**
 * Extract the matching version section from CHANGELOG.md markdown content.
 *
 * Android strategy:
 *   1. Exact build heading: `<versionName>-b<versionCode>`, `v<versionName>-b<versionCode>`,
 *      `android-v<versionName>-b<versionCode>`, or `tagName`
 *   2. Non-empty `Unreleased` / `未发布` section
 *   3. Pure `<versionName>` / `v<versionName>` (only when `allowSemverOnly !== false`)
 *
 * iOS strategy:
 *   1. Exact `<versionName>` / `v<versionName>`, or non-empty `Unreleased` / `未发布`
 *   2. Top-most (newest) `<versionName>-b*` build section (e.g. `0.1.0-b3`)
 *
 * @param {string} markdown
 * @param {{
 *   platform?: 'android' | 'ios',
 *   versionName: string,
 *   versionCode?: number,
 *   tagName?: string,
 *   allowSemverOnly?: boolean,
 * }} options
 * @returns {{heading: string, label: string, body: string, matchType: 'exact-build' | 'unreleased' | 'semver' | 'latest-build'} | null}
 */
export function extractChangelogSection(markdown, options) {
  if (!options || typeof options !== 'object') {
    throw new Error('extractChangelogSection requires an options object.');
  }

  const platform = options.platform === 'ios' ? 'ios' : 'android';
  const versionName = validateVersionName(options.versionName);
  const versionCode =
    Number.isSafeInteger(options.versionCode) && options.versionCode > 0
      ? options.versionCode
      : undefined;
  const tagName = typeof options.tagName === 'string' ? options.tagName.trim() : '';
  const allowSemverOnly = options.allowSemverOnly !== false;

  const sections = parseChangelogSections(markdown);
  if (sections.length === 0) {
    return null;
  }

  const lowerSemverCandidates = new Set([versionName.toLowerCase(), `v${versionName}`.toLowerCase()]);

  if (platform === 'ios') {
    const exactSemver = sections.find(s => lowerSemverCandidates.has(s.label.toLowerCase()));
    if (exactSemver) {
      return {...exactSemver, matchType: 'semver'};
    }

    const unreleased = sections.find(s => isUnreleasedLabel(s.label));
    if (unreleased) {
      return {...unreleased, matchType: 'unreleased'};
    }

    const buildPrefixRe = new RegExp(
      `^(?:android-)?v?${escapeRegex(versionName)}-b[1-9]\\d*$`,
      'i',
    );
    const latestBuild = sections.find(s => buildPrefixRe.test(s.label));
    if (latestBuild) {
      return {...latestBuild, matchType: 'latest-build'};
    }

    return null;
  }

  // Android matching strategy
  const exactBuildCandidates = new Set();
  if (versionCode !== undefined) {
    exactBuildCandidates.add(`${versionName}-b${versionCode}`.toLowerCase());
    exactBuildCandidates.add(`v${versionName}-b${versionCode}`.toLowerCase());
    exactBuildCandidates.add(`android-v${versionName}-b${versionCode}`.toLowerCase());
  }
  if (tagName) {
    exactBuildCandidates.add(tagName.toLowerCase());
  }

  if (exactBuildCandidates.size > 0) {
    const exactBuild = sections.find(s => exactBuildCandidates.has(s.label.toLowerCase()));
    if (exactBuild) {
      return {...exactBuild, matchType: 'exact-build'};
    }
  }

  const unreleased = sections.find(s => isUnreleasedLabel(s.label));
  if (unreleased) {
    return {...unreleased, matchType: 'unreleased'};
  }

  if (allowSemverOnly) {
    const semverMatch = sections.find(s => lowerSemverCandidates.has(s.label.toLowerCase()));
    if (semverMatch) {
      return {...semverMatch, matchType: 'semver'};
    }
  }

  return null;
}

function runGitSafe(args, cwd) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5_000,
    });
  } catch {
    return null;
  }
}

function listLocalAndroidTags(cwd, mergedRef) {
  const args = mergedRef
    ? ['tag', '--merged', mergedRef, '-l', 'android-v*']
    : ['tag', '-l', 'android-v*'];
  const stdout = runGitSafe(args, cwd);
  if (!stdout) {
    return [];
  }
  return stdout
    .split(/\r?\n/)
    .map(parseAndroidTag)
    .filter(Boolean);
}

function findPreviousTag({platform, versionCode, tagName, gitRef, cwd}) {
  if (platform === 'android') {
    const mergedTags = listLocalAndroidTags(cwd, gitRef);
    if (Number.isSafeInteger(versionCode) && versionCode > 1) {
      let best = null;
      for (const entry of mergedTags) {
        if (entry.versionCode < versionCode && (!best || entry.versionCode > best.versionCode)) {
          best = entry;
        }
      }
      if (best) {
        return best.tagName;
      }
    }

    const described = runGitSafe(
      ['describe', '--tags', '--match', 'android-v*', '--abbrev=0', `${gitRef}^`],
      cwd,
    );
    const trimmed = described ? described.trim() : '';
    if (trimmed && trimmed !== tagName) {
      return trimmed;
    }
    return '';
  }

  const described = runGitSafe(['describe', '--tags', '--abbrev=0', `${gitRef}^`], cwd);
  const trimmed = described ? described.trim() : '';
  return trimmed && trimmed !== tagName ? trimmed : '';
}

function extractGitFallbackMarkdown({platform, versionCode, tagName, gitRef, cwd}) {
  const prevTag = findPreviousTag({platform, versionCode, tagName, gitRef, cwd});
  const logArgs = prevTag
    ? ['log', `${prevTag}..${gitRef}`, '--no-merges', '--pretty=format:%s']
    : ['log', gitRef, '-n', '10', '--no-merges', '--pretty=format:%s'];

  const stdout = runGitSafe(logArgs, cwd);
  if (!stdout) {
    return null;
  }

  const subjects = stdout
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .filter(line => !RELEASE_CHORE_COMMIT_RE.test(line) && !SKIP_CI_COMMIT_RE.test(line))
    .slice(0, 20);

  if (subjects.length === 0) {
    return null;
  }

  return `#### What's Changed\n${subjects.map(subject => `- ${subject}`).join('\n')}`;
}

/**
 * Format clean plain-text release note entries into bullet lines (`• <item>`)
 * safely truncated to `maxChars` (default 3800 for ASC 4000-char limit).
 *
 * @param {string[]} notes
 * @param {{maxChars?: number}} [options]
 * @returns {string}
 */
export function formatPlainReleaseNotes(notes, options = {}) {
  const maxChars =
    Number.isSafeInteger(options.maxChars) && options.maxChars > 0
      ? options.maxChars
      : DEFAULT_PLAIN_NOTES_MAX_CHARS;

  const items = Array.isArray(notes)
    ? notes.map(item => String(item ?? '').trim()).filter(Boolean)
    : [];
  if (items.length === 0) {
    return '';
  }

  const formattedLines = items.map(item => `• ${item}`);
  const full = formattedLines.join('\n');
  if (full.length <= maxChars) {
    return full;
  }

  const kept = [];
  let usedLength = 0;

  for (const line of formattedLines) {
    const separatorLen = kept.length > 0 ? 1 : 0;
    if (usedLength + separatorLen + line.length <= maxChars) {
      kept.push(line);
      usedLength += separatorLen + line.length;
      continue;
    }

    const remaining = maxChars - usedLength - separatorLen;
    if (kept.length === 0 || remaining >= 12) {
      const budget = Math.max(1, remaining - 1);
      const chars = Array.from(line);
      let truncated = '';
      for (const ch of chars) {
        if (truncated.length + ch.length > budget) {
          break;
        }
        truncated += ch;
      }
      const trimmedTruncated = truncated.trimEnd();
      if (trimmedTruncated && trimmedTruncated !== '•') {
        kept.push(`${trimmedTruncated}…`);
      } else if (kept.length === 0) {
        kept.push(line.slice(0, maxChars));
      }
    }
    break;
  }

  return kept.join('\n');
}

/**
 * Resolve release notes from explicit override -> CHANGELOG.md -> git commits -> default fallback.
 *
 * @param {{
 *   platform?: 'android' | 'ios',
 *   versionName: string,
 *   versionCode?: number,
 *   tagName?: string,
 *   changelogPath?: string,
 *   changelogContent?: string,
 *   notesOverride?: string,
 *   locale?: string,
 *   gitRef?: string,
 *   cwd?: string,
 *   allowSemverOnly?: boolean,
 *   maxChars?: number,
 * }} options
 */
export function resolveReleaseNotes(options) {
  if (!options || typeof options !== 'object') {
    throw new Error('resolveReleaseNotes requires an options object.');
  }

  const platform = options.platform === 'ios' ? 'ios' : 'android';
  const versionName = validateVersionName(options.versionName);
  const versionCode =
    Number.isSafeInteger(options.versionCode) && options.versionCode > 0
      ? options.versionCode
      : undefined;
  const tagName =
    typeof options.tagName === 'string' && options.tagName.trim()
      ? options.tagName.trim()
      : platform === 'android' && versionCode !== undefined
        ? `android-v${versionName}-b${versionCode}`
        : '';
  let requestedLocale;
  if (
    options.locale !== undefined &&
    options.locale !== null &&
    String(options.locale).trim() !== ''
  ) {
    requestedLocale = normalizeReleaseLocale(String(options.locale), {allowAll: true});
    if (!requestedLocale) {
      throw new Error(
        `Invalid locale "${options.locale}". Expected "en", "zh-Hans", or "all".`,
      );
    }
  }
  const gitRef =
    typeof options.gitRef === 'string' && options.gitRef.trim() ? options.gitRef.trim() : 'HEAD';
  const cwd = options.cwd || path.resolve(__dirname, '..');
  const maxChars = options.maxChars ?? DEFAULT_PLAIN_NOTES_MAX_CHARS;
  const fallbackMeta = {platform, versionName, versionCode};

  const override = typeof options.notesOverride === 'string' ? options.notesOverride.trim() : '';
  if (override) {
    const hasMarkdownStructure =
      /^#{1,6}\s+/m.test(override) || /^\s*(?:[-*•]|\d+[.)])\s+/m.test(override);
    const localizedNotes = buildLocalizedNotesFromBlocks(extractLocalizedChangelogBlocks(override));
    const allNotes = normalizeReleaseNotes(override, fallbackMeta);
    const notes = selectNotesForLocale(localizedNotes, allNotes, requestedLocale);
    const markdownBlock = hasMarkdownStructure
      ? override.replace(/\r\n/g, '\n')
      : `#### What's Changed\n${notes.map(line => `- ${line}`).join('\n')}`;

    return {
      source: 'override',
      markdownBlock,
      notes,
      ...(localizedNotes ? {localizedNotes} : {}),
      plainText: formatPlainReleaseNotes(notes, {maxChars}),
    };
  }

  let changelogMarkdown = '';
  if (typeof options.changelogContent === 'string') {
    changelogMarkdown = options.changelogContent;
  } else if (typeof options.changelogPath === 'string' && options.changelogPath.trim()) {
    const resolvedChangelogPath = path.resolve(options.changelogPath);
    if (fs.existsSync(resolvedChangelogPath)) {
      changelogMarkdown = fs.readFileSync(resolvedChangelogPath, 'utf8');
    }
  }

  if (changelogMarkdown.trim()) {
    let effectiveAllowSemverOnly = options.allowSemverOnly;
    if (platform === 'android' && effectiveAllowSemverOnly === undefined) {
      const existingTags = listLocalAndroidTags(cwd);
      const hasOlderBuildForSameSemver = existingTags.some(
        entry =>
          entry.versionName === versionName &&
          (versionCode === undefined || entry.versionCode < versionCode),
      );
      effectiveAllowSemverOnly = !hasOlderBuildForSameSemver;
    }

    const section = extractChangelogSection(changelogMarkdown, {
      platform,
      versionName,
      versionCode,
      tagName,
      allowSemverOnly: effectiveAllowSemverOnly,
    });

    if (section) {
      const localizedNotes = buildLocalizedNotesFromBlocks(
        extractLocalizedChangelogBlocks(section.body),
      );
      const allNotes = normalizeReleaseNotes(section.body, fallbackMeta);
      const notes = selectNotesForLocale(localizedNotes, allNotes, requestedLocale);
      return {
        source: 'changelog',
        matchType: section.matchType,
        markdownBlock: section.body,
        notes,
        ...(localizedNotes ? {localizedNotes} : {}),
        plainText: formatPlainReleaseNotes(notes, {maxChars}),
      };
    }
  }

  const gitMarkdown = extractGitFallbackMarkdown({
    platform,
    versionCode,
    tagName,
    gitRef,
    cwd,
  });
  if (gitMarkdown) {
    const notes = normalizeReleaseNotes(gitMarkdown, fallbackMeta);
    return {
      source: 'git-log',
      markdownBlock: gitMarkdown,
      notes,
      plainText: formatPlainReleaseNotes(notes, {maxChars}),
    };
  }

  const defaultLine = buildDefaultReleaseNote(fallbackMeta, requestedLocale);
  const notes = [defaultLine];
  return {
    source: 'default',
    markdownBlock: `#### What's Changed\n- ${defaultLine}`,
    notes,
    plainText: formatPlainReleaseNotes(notes, {maxChars}),
  };
}

/**
 * Format the sevo-style full Markdown body for an Android GitHub Release page.
 *
 * @param {{
 *   versionName: string,
 *   versionCode: number,
 *   tagName?: string,
 *   notesMarkdown: string,
 *   commitSha: string,
 *   archs: string,
 *   apkFileName: string,
 *   sizeBytes: number,
 *   sha256: string,
 *   certSha256: string,
 * }} params
 * @returns {string}
 */
export function formatAndroidGithubReleaseBody(params) {
  if (!params || typeof params !== 'object') {
    throw new Error('formatAndroidGithubReleaseBody requires a params object.');
  }

  const versionName = validateVersionName(params.versionName);
  const versionCode = params.versionCode;
  if (!Number.isSafeInteger(versionCode) || versionCode < 1) {
    throw new Error(`Invalid versionCode "${versionCode}". Expected a positive integer.`);
  }

  const tagName =
    typeof params.tagName === 'string' && params.tagName.trim()
      ? params.tagName.trim()
      : `android-v${versionName}-b${versionCode}`;
  const notesMarkdown =
    typeof params.notesMarkdown === 'string' && params.notesMarkdown.trim()
      ? params.notesMarkdown.replace(/\r\n/g, '\n').trim()
      : `#### What's Changed\n- ${buildDefaultReleaseNote({platform: 'android', versionName, versionCode})}`;
  const commitSha = typeof params.commitSha === 'string' ? params.commitSha.trim() : '';
  if (!commitSha) {
    throw new Error('Missing commitSha for GitHub Release body.');
  }
  const archs = typeof params.archs === 'string' ? params.archs.trim() : '';
  if (!archs) {
    throw new Error('Missing archs for GitHub Release body.');
  }
  const apkFileName = typeof params.apkFileName === 'string' ? params.apkFileName.trim() : '';
  if (!apkFileName || /[/\\\s]/.test(apkFileName)) {
    throw new Error(
      `Invalid apkFileName "${params.apkFileName}". Expected a plain filename without path separators or spaces.`,
    );
  }
  const sizeBytes = params.sizeBytes;
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
    throw new Error(`Invalid sizeBytes "${sizeBytes}". Expected a non-negative integer.`);
  }
  const rawSha256 = typeof params.sha256 === 'string' ? params.sha256.trim() : '';
  if (!SHA256_HEX_RE.test(rawSha256)) {
    throw new Error(`Invalid sha256 "${params.sha256}". Expected a 64-character hex string.`);
  }
  const sha256 = rawSha256.toLowerCase();

  const rawCertSha256 = typeof params.certSha256 === 'string' ? params.certSha256.trim() : '';
  if (!SHA256_HEX_RE.test(rawCertSha256)) {
    throw new Error(
      `Invalid certSha256 "${params.certSha256}". Expected a 64-character hex string.`,
    );
  }
  const certSha256 = rawCertSha256.toLowerCase();

  const apkMb = (sizeBytes / (1024 * 1024)).toFixed(2);

  return [
    `### Terminal for Screeps v${versionName} (b${versionCode})`,
    '',
    notesMarkdown,
    '',
    '---',
    '',
    '#### 📦 Installation & Upgrade',
    `- **Fresh install / manual upgrade**: Download \`${apkFileName}\` (\`${archs}\`) below to install or upgrade directly.`,
    '- **In-app auto-update**: Android devices running `v0.1.0 (b2)` or later can check for updates automatically on launch or via **Account → Check for Updates**, verify the APK `SHA-256` locally, and install in place.',
    '',
    '#### 🔐 Build & Verification',
    `- **Tag**: \`${tagName}\` (\`versionName: ${versionName}\` · \`versionCode: ${versionCode}\`)`,
    `- **Commit**: \`${commitSha}\``,
    `- **Target ABI**: \`${archs}\``,
    `- **Package**: \`${apkFileName}\` (\`${apkMb}\` MB / \`${sizeBytes}\` B)`,
    `- **APK SHA-256**: \`${sha256}\``,
    `- **Signing Certificate SHA-256**: \`${certSha256}\``,
  ].join('\n');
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
 *   localizedNotes?: Record<string, string | string[]>,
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
  const localizedNotes = sanitizeLocalizedNotesInput(params.localizedNotes);
  const cleanedNotes = extractCleanedReleaseNotes(params.notes);
  const notes =
    cleanedNotes.length > 0
      ? cleanedNotes
      : localizedNotes?.en ??
        localizedNotes?.['zh-Hans'] ?? [buildDefaultReleaseNote({versionName, versionCode})];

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
    notes,
    ...(localizedNotes ? {localizedNotes} : {}),
  };
}

/**
 * Parse CLI arguments for android-release-meta.
 * Supported:
 *   bump [--version-name X.Y.Z] [--max-remote-version-code N] [--discover-remote-tags] [--strict-remote-tags] [--remote origin] [--dry-run] [--app-json <path>]
 *   manifest --repo owner/repo --version-name X.Y.Z --version-code N --tag T --abi A --apk-filename F --size-bytes B --sha256 H [--notes S] [--changelog <path>] [--git-ref <ref>] [--published-at ISO] [--output <path>]
 *   notes --platform <android|ios> --format <github-release|plain-text> --version-name X.Y.Z [--version-code N] [--tag T] [--changelog <path>] [--notes S] [--locale <en|zh-Hans|all>] [--git-ref <ref>] [--commit SHA] [--archs A] [--apk-filename F] [--size-bytes B] [--sha256 H] [--cert-sha256 H] [--max-chars N] [--output <path>]
 *
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new Error(
      'Missing subcommand. Usage: node scripts/android-release-meta.mjs <bump|manifest|notes> [options]',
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
    let changelogPath;
    let gitRef;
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

      if (arg === '--changelog' || arg.startsWith('--changelog=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--changelog');
        changelogPath = path.resolve(value);
        i = nextIndex;
        continue;
      }

      if (arg === '--git-ref' || arg.startsWith('--git-ref=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--git-ref');
        gitRef = value.trim();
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

    const parsedManifest = {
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
    if (changelogPath !== undefined) {
      parsedManifest.changelogPath = changelogPath;
    }
    if (gitRef !== undefined) {
      parsedManifest.gitRef = gitRef;
    }
    return parsedManifest;
  }

  if (command === 'notes') {
    let platform = 'android';
    let format = 'plain-text';
    let versionName = '';
    let versionCode;
    let tagName = '';
    let changelogPath;
    let notes = '';
    let locale;
    let gitRef = 'HEAD';
    let commitSha = '';
    let archs = '';
    let apkFileName = '';
    let sizeBytes;
    let sha256 = '';
    let certSha256 = '';
    let maxChars = DEFAULT_PLAIN_NOTES_MAX_CHARS;
    let outputPath;

    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i];

      if (arg === '--platform' || arg.startsWith('--platform=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--platform');
        const normalized = value.trim().toLowerCase();
        if (normalized !== 'android' && normalized !== 'ios') {
          throw new Error(`Invalid value "${value}" for --platform. Expected "android" or "ios".`);
        }
        platform = normalized;
        i = nextIndex;
        continue;
      }

      if (arg === '--format' || arg.startsWith('--format=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--format');
        const normalized = value.trim().toLowerCase();
        if (normalized !== 'github-release' && normalized !== 'plain-text') {
          throw new Error(
            `Invalid value "${value}" for --format. Expected "github-release" or "plain-text".`,
          );
        }
        format = normalized;
        i = nextIndex;
        continue;
      }

      if (arg === '--version-name' || arg.startsWith('--version-name=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--version-name');
        versionName = validateVersionName(value);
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
        tagName = value.trim();
        i = nextIndex;
        continue;
      }

      if (arg === '--changelog' || arg.startsWith('--changelog=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--changelog');
        changelogPath = path.resolve(value);
        i = nextIndex;
        continue;
      }

      if (arg === '--notes' || arg.startsWith('--notes=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--notes', {allowEmpty: true});
        notes = value;
        i = nextIndex;
        continue;
      }

      if (arg === '--locale' || arg.startsWith('--locale=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--locale');
        const normalized = normalizeReleaseLocale(value, {allowAll: true});
        if (!normalized) {
          throw new Error(
            `Invalid value "${value}" for --locale. Expected "en", "zh-Hans", or "all".`,
          );
        }
        locale = normalized;
        i = nextIndex;
        continue;
      }

      if (arg === '--git-ref' || arg.startsWith('--git-ref=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--git-ref');
        gitRef = value.trim();
        i = nextIndex;
        continue;
      }

      if (arg === '--commit' || arg.startsWith('--commit=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--commit');
        commitSha = value.trim();
        i = nextIndex;
        continue;
      }

      if (arg === '--archs' || arg.startsWith('--archs=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--archs');
        archs = value.trim();
        i = nextIndex;
        continue;
      }

      if (arg === '--apk-filename' || arg.startsWith('--apk-filename=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--apk-filename');
        apkFileName = value.trim();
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
        sha256 = value.trim();
        i = nextIndex;
        continue;
      }

      if (arg === '--cert-sha256' || arg.startsWith('--cert-sha256=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--cert-sha256');
        certSha256 = value.trim();
        i = nextIndex;
        continue;
      }

      if (arg === '--max-chars' || arg.startsWith('--max-chars=')) {
        const {value, nextIndex} = readFlagValue(rest, i, '--max-chars');
        maxChars = parsePositiveInt(value, '--max-chars');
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

    if (!versionName) {
      throw new Error('Missing required argument --version-name.');
    }

    const parsedNotesArgs = {
      command,
      platform,
      format,
      versionName,
      versionCode,
      tagName,
      changelogPath,
      notes,
      gitRef,
      commitSha,
      archs,
      apkFileName,
      sizeBytes,
      sha256,
      certSha256,
      maxChars,
      outputPath,
    };
    if (locale !== undefined) {
      parsedNotesArgs.locale = locale;
    }
    return parsedNotesArgs;
  }

  throw new Error(`Unsupported subcommand "${command}". Expected "bump", "manifest", or "notes".`);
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
    let resolvedNotes = parsedArgs.notes;
    let resolvedLocalizedNotes;
    if (parsedArgs.changelogPath) {
      const resolved = resolveReleaseNotes({
        platform: 'android',
        versionName: parsedArgs.versionName,
        versionCode: parsedArgs.versionCode,
        tagName: parsedArgs.tagName,
        changelogPath: parsedArgs.changelogPath,
        notesOverride: parsedArgs.notes,
        gitRef: parsedArgs.gitRef,
        cwd: path.dirname(parsedArgs.changelogPath),
      });
      resolvedNotes = resolved.notes;
      resolvedLocalizedNotes = resolved.localizedNotes;
    } else if (parsedArgs.notes && parsedArgs.notes.trim()) {
      const localized = buildLocalizedNotesFromBlocks(
        extractLocalizedChangelogBlocks(parsedArgs.notes),
      );
      if (localized) {
        resolvedLocalizedNotes = localized;
        resolvedNotes = localized.en ?? localized['zh-Hans'] ?? parsedArgs.notes;
      }
    }

    const manifest = buildAndroidLatestManifest({
      repo: parsedArgs.repo,
      versionName: parsedArgs.versionName,
      versionCode: parsedArgs.versionCode,
      tagName: parsedArgs.tagName,
      abi: parsedArgs.abi,
      apkFileName: parsedArgs.apkFileName,
      sizeBytes: parsedArgs.sizeBytes,
      sha256: parsedArgs.sha256,
      notes: resolvedNotes,
      localizedNotes: resolvedLocalizedNotes,
      publishedAt: parsedArgs.publishedAt,
    });
    const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
    if (parsedArgs.outputPath) {
      fs.mkdirSync(path.dirname(parsedArgs.outputPath), {recursive: true});
      fs.writeFileSync(parsedArgs.outputPath, serialized, 'utf8');
    }
    process.stdout.write(serialized);
    return;
  }

  if (parsedArgs.command === 'notes') {
    const resolved = resolveReleaseNotes({
      platform: parsedArgs.platform,
      versionName: parsedArgs.versionName,
      versionCode: parsedArgs.versionCode,
      tagName: parsedArgs.tagName,
      changelogPath: parsedArgs.changelogPath,
      notesOverride: parsedArgs.notes,
      locale: parsedArgs.locale,
      gitRef: parsedArgs.gitRef,
      cwd: parsedArgs.changelogPath ? path.dirname(parsedArgs.changelogPath) : process.cwd(),
      maxChars: parsedArgs.maxChars,
    });

    let rendered;
    if (parsedArgs.format === 'github-release') {
      if (parsedArgs.platform !== 'android') {
        throw new Error('The "github-release" format is only supported for --platform android.');
      }
      rendered = formatAndroidGithubReleaseBody({
        versionName: parsedArgs.versionName,
        versionCode: parsedArgs.versionCode,
        tagName: parsedArgs.tagName,
        notesMarkdown: resolved.markdownBlock,
        commitSha: parsedArgs.commitSha,
        archs: parsedArgs.archs,
        apkFileName: parsedArgs.apkFileName,
        sizeBytes: parsedArgs.sizeBytes,
        sha256: parsedArgs.sha256,
        certSha256: parsedArgs.certSha256,
      });
    } else {
      rendered = resolved.plainText;
    }

    const output = rendered ? `${rendered}\n` : '';
    if (parsedArgs.outputPath) {
      fs.mkdirSync(path.dirname(parsedArgs.outputPath), {recursive: true});
      fs.writeFileSync(parsedArgs.outputPath, output, 'utf8');
    }
    process.stdout.write(output);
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
