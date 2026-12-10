import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);

export const EXPECTED_CCACHE_CC_SUFFIX = 'scripts/xcode/ccache-clang.sh';
export const EXPECTED_CCACHE_CXX_SUFFIX = 'scripts/xcode/ccache-clang++.sh';

/**
 * Unquote a pbxproj string value (e.g. `"foo"` -> `foo`).
 *
 * @param {string} rawValue
 * @returns {string}
 */
function unquotePbxprojValue(rawValue) {
  const trimmed = rawValue.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  return trimmed;
}

/**
 * Extract all `XCBuildConfiguration` entries (name + buildSettings body) from a `.pbxproj` file
 * using a string/comment-aware brace scanner.
 *
 * @param {string} pbxprojText
 * @returns {Array<{name: string, settingsText: string}>}
 */
export function extractBuildConfigurations(pbxprojText) {
  if (typeof pbxprojText !== 'string' || !pbxprojText.trim()) {
    throw new Error('pbxprojText must be a non-empty string.');
  }

  const results = [];
  const blockStartRe = /\bisa\s*=\s*XCBuildConfiguration\s*;/g;

  while (true) {
    const match = blockStartRe.exec(pbxprojText);
    if (!match) {
      break;
    }

    // Walk backwards to the opening `{` of this XCBuildConfiguration entry.
    const entryOpenIdx = pbxprojText.lastIndexOf('{', match.index);
    if (entryOpenIdx === -1) {
      continue;
    }

    const entryCloseIdx = findMatchingBrace(pbxprojText, entryOpenIdx);
    if (entryCloseIdx === -1) {
      continue;
    }

    const entryText = pbxprojText.slice(entryOpenIdx, entryCloseIdx + 1);
    const settingsHeader = /\bbuildSettings\s*=\s*\{/.exec(entryText);
    if (!settingsHeader) {
      continue;
    }

    const settingsOpenIdx = settingsHeader.index + settingsHeader[0].length - 1;
    const settingsCloseIdx = findMatchingBrace(entryText, settingsOpenIdx);
    if (settingsCloseIdx === -1) {
      continue;
    }

    const settingsText = entryText.slice(settingsOpenIdx + 1, settingsCloseIdx);
    const tailText = entryText.slice(settingsCloseIdx + 1);
    const nameMatch = /\bname\s*=\s*([^;]+);/.exec(tailText);
    if (!nameMatch) {
      continue;
    }

    results.push({
      name: unquotePbxprojValue(nameMatch[1]),
      settingsText,
    });
  }

  return results;
}

/**
 * Find the matching closing `}` for the `{` at `openIdx`, skipping strings and C-style comments.
 *
 * @param {string} text
 * @param {number} openIdx
 * @returns {number}
 */
function findMatchingBrace(text, openIdx) {
  let depth = 1;
  let i = openIdx + 1;
  let inString = false;
  let inBlockComment = false;
  let inLineComment = false;

  while (i < text.length && depth > 0) {
    const ch = text[i];
    const next = text[i + 1];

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
        return i;
      }
    }
    i += 1;
  }

  return -1;
}

/**
 * Read a single scalar setting value inside a `buildSettings` block.
 *
 * @param {string} settingsText
 * @param {string} key
 * @returns {string | null}
 */
function readBuildSetting(settingsText, key) {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|[\\r\\n\\t ;])"?${escapedKey}"?\\s*=\\s*([^;]+);`);
  const match = re.exec(settingsText);
  if (!match) {
    return null;
  }
  return unquotePbxprojValue(match[1]);
}

/**
 * Verify that a generated Xcode `.pbxproj` has React Native's ccache compiler & linker wrappers
 * (`CC`, `CXX`, `LD`, `LDPLUSPLUS`, `CCACHE_BINARY`) injected for the required configurations.
 *
 * @param {string} pbxprojText
 * @param {{requiredConfigs?: string[], label?: string}} [options]
 * @returns {{label: string, verifiedConfigs: Array<{name: string, cc: string, cxx: string, ld: string, ldplusplus: string, ccacheBinary: string}>}}
 */
export function verifyPbxprojCcache(
  pbxprojText,
  {requiredConfigs = ['Debug', 'Release'], label = 'project.pbxproj'} = {},
) {
  const configs = extractBuildConfigurations(pbxprojText);
  if (configs.length === 0) {
    throw new Error(`No XCBuildConfiguration blocks found in ${label}.`);
  }

  const verifiedConfigs = [];
  const missingConfigs = [];

  for (const configName of requiredConfigs) {
    const candidates = configs.filter(c => c.name === configName);
    const matched = candidates.find(candidate => {
      const cc = readBuildSetting(candidate.settingsText, 'CC') ?? '';
      const cxx = readBuildSetting(candidate.settingsText, 'CXX') ?? '';
      const ld = readBuildSetting(candidate.settingsText, 'LD') ?? '';
      const ldplusplus = readBuildSetting(candidate.settingsText, 'LDPLUSPLUS') ?? '';
      const ccacheBinary = readBuildSetting(candidate.settingsText, 'CCACHE_BINARY') ?? '';
      return (
        cc.endsWith(EXPECTED_CCACHE_CC_SUFFIX) &&
        cxx.endsWith(EXPECTED_CCACHE_CXX_SUFFIX) &&
        ld.endsWith(EXPECTED_CCACHE_CC_SUFFIX) &&
        ldplusplus.endsWith(EXPECTED_CCACHE_CXX_SUFFIX) &&
        ccacheBinary.trim().length > 0
      );
    });

    if (!matched) {
      missingConfigs.push(configName);
      continue;
    }

    verifiedConfigs.push({
      name: configName,
      cc: readBuildSetting(matched.settingsText, 'CC') ?? '',
      cxx: readBuildSetting(matched.settingsText, 'CXX') ?? '',
      ld: readBuildSetting(matched.settingsText, 'LD') ?? '',
      ldplusplus: readBuildSetting(matched.settingsText, 'LDPLUSPLUS') ?? '',
      ccacheBinary: readBuildSetting(matched.settingsText, 'CCACHE_BINARY') ?? '',
    });
  }

  if (missingConfigs.length > 0) {
    throw new Error(
      `Missing ccache build settings (CC/CXX/LD/LDPLUSPLUS/CCACHE_BINARY) in ${label} for configuration(s): ${missingConfigs.join(', ')}. Ensure USE_CCACHE=1 and ccache is on PATH before running expo prebuild / pod install.`,
    );
  }

  return {label, verifiedConfigs};
}

/**
 * Format kibibytes into a compact GiB/MiB string matching ccache output style.
 *
 * @param {number} kib
 * @returns {string}
 */
function formatKibSize(kib) {
  if (kib >= 1024 * 1024) {
    return `${(kib / (1024 * 1024)).toFixed(2)} GiB`;
  }
  return `${(kib / 1024).toFixed(1)} MiB`;
}

/**
 * Parse `ccache -s` (ccache 4.8+, 4.4–4.7, 3.x) or `ccache --print-stats` TSV output
 * into structured cache hit metrics.
 *
 * @param {string} rawText
 * @returns {{
 *   hits: number | null,
 *   directHits: number | null,
 *   preprocessedHits: number | null,
 *   misses: number | null,
 *   totalCacheable: number | null,
 *   hitRatePercent: number | null,
 *   uncacheable: number | null,
 *   cacheSizeLabel: string | null,
 *   format: 'tsv' | 'v4' | 'v3' | 'unknown'
 * }}
 */
export function parseCcacheStats(rawText) {
  const empty = {
    hits: null,
    directHits: null,
    preprocessedHits: null,
    misses: null,
    totalCacheable: null,
    hitRatePercent: null,
    uncacheable: null,
    cacheSizeLabel: null,
    format: 'unknown',
  };

  if (typeof rawText !== 'string' || !rawText.trim()) {
    return empty;
  }

  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

  // 1. Machine-readable TSV from `ccache --print-stats`
  const tsvMap = new Map();
  for (const line of lines) {
    const match = /^([a-z0-9_]+)\t(\d+(?:\.\d+)?)$/.exec(line.trim());
    if (match) {
      tsvMap.set(match[1], Number(match[2]));
    }
  }
  if (tsvMap.has('direct_cache_hit') || tsvMap.has('cache_miss')) {
    const directHits = tsvMap.get('direct_cache_hit') ?? 0;
    const preprocessedHits = tsvMap.get('preprocessed_cache_hit') ?? 0;
    const hits = directHits + preprocessedHits;
    const misses = tsvMap.get('cache_miss') ?? 0;
    const totalCacheable = hits + misses;
    const hitRatePercent = totalCacheable > 0 ? (hits / totalCacheable) * 100 : null;
    let cacheSizeLabel = null;
    if (tsvMap.has('cache_size_kibibyte') && tsvMap.has('max_cache_size_kibibyte')) {
      cacheSizeLabel = `${formatKibSize(tsvMap.get('cache_size_kibibyte'))} / ${formatKibSize(tsvMap.get('max_cache_size_kibibyte'))}`;
    } else if (tsvMap.has('cache_size_kibibyte')) {
      cacheSizeLabel = formatKibSize(tsvMap.get('cache_size_kibibyte'));
    }
    return {
      hits,
      directHits,
      preprocessedHits,
      misses,
      totalCacheable,
      hitRatePercent,
      uncacheable: null,
      cacheSizeLabel,
      format: 'tsv',
    };
  }

  // 2. ccache 4.x human-readable `ccache -s` (both 4.4–4.7 and 4.8+ with Summary / Primary storage)
  let inStorageSection = false;
  let inMissesSubsection = false;
  let hits = null;
  let directHits = null;
  let preprocessedHits = null;
  let misses = null;
  let totalCacheable = null;
  let hitRatePercent = null;
  let uncacheable = null;
  let cacheSizeLabel = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }

    if (/^(Primary storage|Secondary storage|Local storage|Remote storage):$/i.test(trimmed)) {
      inStorageSection = true;
      inMissesSubsection = false;
      continue;
    }
    if (/^Summary:$/i.test(trimmed)) {
      inStorageSection = false;
      inMissesSubsection = false;
      continue;
    }

    const sizeMatch = /^Cache size\s*\(([^)]+)\):\s*([0-9.]+)\s*\/\s*([0-9.]+)(?:\s*\(([^)]+)\))?/i.exec(trimmed);
    if (sizeMatch) {
      cacheSizeLabel = `${sizeMatch[2]} / ${sizeMatch[3]} ${sizeMatch[1]}`;
      continue;
    }

    if (inStorageSection) {
      continue;
    }

    const hitsMatch = /^Hits:\s*(\d+)\s*\/\s*(\d+)(?:\s*\(\s*([0-9.]+)\s*%\s*\))?$/i.exec(trimmed);
    if (hitsMatch && hits === null) {
      hits = Number.parseInt(hitsMatch[1], 10);
      totalCacheable = Number.parseInt(hitsMatch[2], 10);
      if (hitsMatch[3] !== undefined) {
        hitRatePercent = Number.parseFloat(hitsMatch[3]);
      } else if (totalCacheable > 0) {
        hitRatePercent = (hits / totalCacheable) * 100;
      }
      inMissesSubsection = false;
      continue;
    }

    const missesMatch = /^Misses:\s*(\d+)(?:\s*\/\s*(\d+))?/i.exec(trimmed);
    if (missesMatch && misses === null) {
      misses = Number.parseInt(missesMatch[1], 10);
      if (missesMatch[2] !== undefined && totalCacheable === null) {
        totalCacheable = Number.parseInt(missesMatch[2], 10);
      }
      inMissesSubsection = true;
      continue;
    }

    if (!inMissesSubsection) {
      const directMatch = /^Direct:\s*(\d+)\s*\/\s*(\d+)/i.exec(trimmed);
      if (directMatch && directHits === null) {
        directHits = Number.parseInt(directMatch[1], 10);
        continue;
      }
      const preprocMatch = /^Preprocessed:\s*(\d+)\s*\/\s*(\d+)/i.exec(trimmed);
      if (preprocMatch && preprocessedHits === null) {
        preprocessedHits = Number.parseInt(preprocMatch[1], 10);
        continue;
      }
    }

    const uncacheableMatch = /^Uncacheable(?:\s+calls)?:\s*(\d+)/i.exec(trimmed);
    if (uncacheableMatch && uncacheable === null) {
      uncacheable = Number.parseInt(uncacheableMatch[1], 10);
      inMissesSubsection = false;
      continue;
    }
  }

  if (hits !== null || misses !== null) {
    const resolvedHits = hits ?? 0;
    const resolvedMisses =
      misses ?? (totalCacheable !== null ? Math.max(0, totalCacheable - resolvedHits) : 0);
    const resolvedTotal = totalCacheable ?? resolvedHits + resolvedMisses;
    const resolvedHitRate =
      hitRatePercent !== null
        ? hitRatePercent
        : resolvedTotal > 0
          ? (resolvedHits / resolvedTotal) * 100
          : null;
    return {
      hits: resolvedHits,
      directHits,
      preprocessedHits,
      misses: resolvedMisses,
      totalCacheable: resolvedTotal,
      hitRatePercent: resolvedHitRate,
      uncacheable,
      cacheSizeLabel,
      format: 'v4',
    };
  }

  // 3. Legacy ccache 3.x `ccache -s`
  let v3Direct = null;
  let v3Preproc = null;
  let v3Miss = null;
  let v3Size = null;
  let v3MaxSize = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const d = /^cache hit \(direct\)\s+(\d+)$/i.exec(trimmed);
    if (d) {
      v3Direct = Number.parseInt(d[1], 10);
      continue;
    }
    const p = /^cache hit \(preprocessed\)\s+(\d+)$/i.exec(trimmed);
    if (p) {
      v3Preproc = Number.parseInt(p[1], 10);
      continue;
    }
    const m = /^cache miss\s+(\d+)$/i.exec(trimmed);
    if (m) {
      v3Miss = Number.parseInt(m[1], 10);
      continue;
    }
    const s = /^cache size\s+(.+)$/i.exec(trimmed);
    if (s) {
      v3Size = s[1].trim();
      continue;
    }
    const ms = /^max cache size\s+(.+)$/i.exec(trimmed);
    if (ms) {
      v3MaxSize = ms[1].trim();
      continue;
    }
  }

  if (v3Direct !== null || v3Preproc !== null || v3Miss !== null) {
    const dHits = v3Direct ?? 0;
    const pHits = v3Preproc ?? 0;
    const totalHits = dHits + pHits;
    const totalMisses = v3Miss ?? 0;
    const total = totalHits + totalMisses;
    const sizeText = v3Size && v3MaxSize ? `${v3Size} / ${v3MaxSize}` : v3Size;
    return {
      hits: totalHits,
      directHits: dHits,
      preprocessedHits: pHits,
      misses: totalMisses,
      totalCacheable: total,
      hitRatePercent: total > 0 ? (totalHits / total) * 100 : null,
      uncacheable: null,
      cacheSizeLabel: sizeText,
      format: 'v3',
    };
  }

  return empty;
}

/**
 * Format parsed ccache stats into a single-line Markdown-safe summary suitable for GITHUB_STEP_SUMMARY.
 *
 * @param {ReturnType<typeof parseCcacheStats>} stats
 * @returns {string}
 */
export function formatCcacheSummaryLine(stats) {
  if (!stats || stats.format === 'unknown' || stats.totalCacheable === null) {
    return 'unavailable (see ccache -s log)';
  }

  const sizeSuffix = stats.cacheSizeLabel ? `, cache \`${stats.cacheSizeLabel}\`` : '';
  if (stats.totalCacheable === 0) {
    return `\`0 / 0\` cacheable compilations${sizeSuffix}`;
  }

  const rateText =
    stats.hitRatePercent !== null ? `${stats.hitRatePercent.toFixed(1)}%` : '0.0%';
  const hitBreakdown =
    stats.directHits !== null && stats.preprocessedHits !== null
      ? ` (direct ${stats.directHits}, preprocessed ${stats.preprocessedHits})`
      : '';
  const uncacheableSuffix =
    stats.uncacheable !== null && stats.uncacheable > 0
      ? `, ${stats.uncacheable} uncacheable`
      : '';

  return `\`${rateText}\` (${stats.hits}/${stats.totalCacheable} hits${hitBreakdown}, ${stats.misses} misses${uncacheableSuffix}${sizeSuffix})`
    .replace(/[\r\n|]+/g, ' ')
    .trim();
}

/**
 * Parse CLI arguments (`--flag value`, repeatable for multi-value flags).
 *
 * @param {string[]} argv
 * @returns {{command: string, flags: Map<string, string[]>}}
 */
function parseCliArgs(argv) {
  const [command = '', ...rest] = argv;
  const flags = new Map();

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected positional argument: ${token}`);
    }
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith('--')) {
      const existing = flags.get(key) ?? [];
      existing.push('true');
      flags.set(key, existing);
    } else {
      const existing = flags.get(key) ?? [];
      existing.push(next);
      flags.set(key, existing);
      i += 1;
    }
  }

  return {command, flags};
}

function cmdVerifyPbxproj(flags) {
  const pbxprojPaths = flags.get('pbxproj') ?? [];
  if (pbxprojPaths.length === 0) {
    throw new Error('verify-pbxproj requires at least one --pbxproj <path> argument.');
  }

  const configsFlag = flags.get('configs')?.[0];
  const requiredConfigs = configsFlag
    ? configsFlag
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
    : ['Debug', 'Release'];

  const results = [];
  for (const rawPath of pbxprojPaths) {
    const resolvedPath = path.resolve(rawPath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`pbxproj file not found: ${resolvedPath}`);
    }
    const content = fs.readFileSync(resolvedPath, 'utf8');
    const verified = verifyPbxprojCcache(content, {
      requiredConfigs,
      label: rawPath,
    });
    results.push(verified);
    const first = verified.verifiedConfigs[0];
    console.error(
      `[ok] ccache injected in ${rawPath} (${verified.verifiedConfigs.map(c => c.name).join('/')}, CCACHE_BINARY=${first.ccacheBinary})`,
    );
  }

  process.stdout.write(`${JSON.stringify(results)}\n`);
}

function cmdSummarizeStats(flags) {
  const inputPath = flags.get('input')?.[0];
  const asJson = flags.has('json');
  const rawText = inputPath
    ? fs.readFileSync(path.resolve(inputPath), 'utf8')
    : fs.readFileSync(0, 'utf8');

  const parsed = parseCcacheStats(rawText);
  const summary = formatCcacheSummaryLine(parsed);

  if (asJson) {
    process.stdout.write(`${JSON.stringify({...parsed, summary})}\n`);
  } else {
    process.stdout.write(`${summary}\n`);
  }
}

async function main() {
  const {command, flags} = parseCliArgs(process.argv.slice(2));
  if (command === 'verify-pbxproj') {
    cmdVerifyPbxproj(flags);
    return;
  }
  if (command === 'summarize-stats') {
    cmdSummarizeStats(flags);
    return;
  }
  throw new Error(
    `Unknown command "${command}". Supported commands: verify-pbxproj, summarize-stats.`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch(err => {
    console.error(`[error] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
