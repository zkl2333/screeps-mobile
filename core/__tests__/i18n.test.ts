import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

import {canDeleteBranch, validateBranchName} from '../code-branches.ts';
import {formatCpuCooldown} from '../cpu-shards.ts';
import {
  OFFICIAL_STAT_LABELS,
  STRUCTURE_LABELS,
  formatNumber,
  formatTicks,
  formatUpdated,
} from '../format.ts';
import {
  detectSystemLocale,
  en,
  getActiveLocale,
  resolveEffectiveLocale,
  setActiveLocale,
  t,
  zhHans,
} from '../i18n/index.ts';
import {
  OBJECT_TYPE_LABELS,
  buildObjectInspectSections,
  getObjectDisplayTitle,
} from '../live-room-inspector.ts';
import {
  MARKET_CATEGORY_OPTIONS,
  getMarketResourceInfo,
  getMoneyHistoryTypeLabel,
  getResourceVisualBadge,
} from '../market.ts';
import {
  OPERATOR_POWERS,
  POWER_CATEGORY_META,
  canUpgradePowerSkill,
  formatPowerCountdown,
  getPowerCreepClassLabel,
} from '../power-creeps.ts';
import {SERVER_PRESETS, normalizeServerUrl} from '../screeps-routing.ts';
import {buildStorageOverviewSummary} from '../storage-stats.ts';
import {WORLD_MAP_DISPLAY_MODES, getDisplayModeMeta, getMineralLabel} from '../world-map.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

function flattenLocaleDict(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      result[fullKey] = value;
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(result, flattenLocaleDict(value as Record<string, unknown>, fullKey));
    } else {
      throw new Error(`Unexpected non-string leaf value at "${fullKey}": ${typeof value}`);
    }
  }
  return result;
}

function extractPlaceholders(template: string): string[] {
  const matches = new Set<string>();
  const re = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(template)) !== null) {
    matches.add(m[1]);
  }
  return [...matches].sort();
}

function walkSourceFiles(dir: string, excludedRelPrefixes: string[]): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(REPO_ROOT, fullPath).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (
        entry.name === '__tests__' ||
        excludedRelPrefixes.some(prefix => relPath === prefix || relPath.startsWith(`${prefix}/`))
      ) {
        continue;
      }
      out.push(...walkSourceFiles(fullPath, excludedRelPrefixes));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

function stripCommentsFromLine(
  rawLine: string,
  state: {inBlockComment: boolean},
): string {
  let line = rawLine;
  if (state.inBlockComment) {
    const endIdx = line.indexOf('*/');
    if (endIdx === -1) return '';
    line = line.slice(endIdx + 2);
    state.inBlockComment = false;
  }

  while (true) {
    const startIdx = line.indexOf('/*');
    if (startIdx === -1) break;
    const endIdx = line.indexOf('*/', startIdx + 2);
    if (endIdx === -1) {
      line = line.slice(0, startIdx);
      state.inBlockComment = true;
      break;
    }
    line = line.slice(0, startIdx) + line.slice(endIdx + 2);
  }

  const trimmed = line.trim();
  if (trimmed.startsWith('//') || trimmed.startsWith('*')) {
    return '';
  }

  // Strip trailing single-line comment while preserving http:// and https:// URLs
  return line.replace(/(^|[^:])\/\/.*$/, '$1');
}

test('zh-Hans and en dictionaries have identical flattened key sets and no empty strings', () => {
  const enFlat = flattenLocaleDict(en as unknown as Record<string, unknown>);
  const zhFlat = flattenLocaleDict(zhHans as unknown as Record<string, unknown>);

  const enKeys = Object.keys(enFlat).sort();
  const zhKeys = Object.keys(zhFlat).sort();

  assert.ok(enKeys.length > 500, `Expected >500 dictionary keys, got ${enKeys.length}`);
  assert.deepEqual(
    zhKeys,
    enKeys,
    'zh-Hans and en flattened dictionary keys must match 100%',
  );

  for (const key of enKeys) {
    assert.ok(
      enFlat[key].trim().length > 0,
      `en dictionary value for "${key}" must not be empty`,
    );
    assert.ok(
      zhFlat[key].trim().length > 0,
      `zh-Hans dictionary value for "${key}" must not be empty`,
    );
  }
});

test('all interpolated {{placeholder}} tokens match identically between zh-Hans and en', () => {
  const enFlat = flattenLocaleDict(en as unknown as Record<string, unknown>);
  const zhFlat = flattenLocaleDict(zhHans as unknown as Record<string, unknown>);

  let interpolatedCount = 0;
  for (const key of Object.keys(enFlat)) {
    const enPlaceholders = extractPlaceholders(enFlat[key]);
    const zhPlaceholders = extractPlaceholders(zhFlat[key]);
    if (enPlaceholders.length > 0 || zhPlaceholders.length > 0) {
      interpolatedCount += 1;
      assert.deepEqual(
        zhPlaceholders,
        enPlaceholders,
        `Placeholder mismatch for "${key}": en=${JSON.stringify(enPlaceholders)} vs zh-Hans=${JSON.stringify(zhPlaceholders)}`,
      );
    }
  }
  assert.ok(interpolatedCount > 50, `Expected >50 interpolated keys, got ${interpolatedCount}`);
});

test('detectSystemLocale and resolveEffectiveLocale handle edge cases accurately', () => {
  assert.equal(detectSystemLocale('zh'), 'zh-Hans');
  assert.equal(detectSystemLocale('zh-CN'), 'zh-Hans');
  assert.equal(detectSystemLocale('zh-Hans'), 'zh-Hans');
  assert.equal(detectSystemLocale('zh-Hans-CN'), 'zh-Hans');
  assert.equal(detectSystemLocale('zh-SG'), 'zh-Hans');
  assert.equal(detectSystemLocale('zh-TW'), 'zh-Hans');
  assert.equal(detectSystemLocale('zh_HK'), 'zh-Hans');
  assert.equal(detectSystemLocale('ZH-cn'), 'zh-Hans');
  assert.equal(detectSystemLocale('  zh-Hans-US  '), 'zh-Hans');

  assert.equal(detectSystemLocale('en'), 'en');
  assert.equal(detectSystemLocale('en-US'), 'en');
  assert.equal(detectSystemLocale('en-GB'), 'en');
  assert.equal(detectSystemLocale('ja-JP'), 'en');
  assert.equal(detectSystemLocale('ru-RU'), 'en');
  assert.equal(detectSystemLocale('ko-KR'), 'en');
  assert.equal(detectSystemLocale(''), 'en');
  assert.equal(detectSystemLocale('   '), 'en');

  // Auto-detect without explicit parameter always returns a supported locale
  const detected = detectSystemLocale();
  assert.ok(detected === 'zh-Hans' || detected === 'en');

  assert.equal(resolveEffectiveLocale('system', 'zh-CN'), 'zh-Hans');
  assert.equal(resolveEffectiveLocale('system', 'en-US'), 'en');
  assert.equal(resolveEffectiveLocale('system', 'ja-JP'), 'en');
  assert.equal(resolveEffectiveLocale('zh-Hans', 'en-US'), 'zh-Hans');
  assert.equal(resolveEffectiveLocale('en', 'zh-CN'), 'en');
});

test('runtime locale switching dynamically updates core modules without restart', () => {
  const prevLocale = getActiveLocale();
  try {
    // 1. Switch to zh-Hans
    setActiveLocale('zh-Hans');
    assert.equal(getActiveLocale(), 'zh-Hans');
    assert.equal(t('common.tabs.overview'), '总览');

    // core/format
    assert.equal(STRUCTURE_LABELS.spawn, '母巢');
    assert.equal(STRUCTURE_LABELS.storage, '仓库');
    assert.equal(STRUCTURE_LABELS.powerSpawn, 'Power Spawn');
    assert.equal(OFFICIAL_STAT_LABELS.energyHarvested, '能量采集');
    assert.equal(formatNumber(25_000), '2.5万');
    assert.equal(formatTicks(1_500), '1,500 tick');
    assert.equal(formatUpdated(null), '尚未采样');

    // core/market
    assert.equal(MARKET_CATEGORY_OPTIONS[0].label, '全部');
    assert.equal(getMarketResourceInfo('energy').shortName, '能量');
    assert.equal(getMoneyHistoryTypeLabel('market.sell'), '市场卖出');
    assert.equal(getResourceVisualBadge('energy').tierLabel, '基础');

    // core/live-room-inspector
    assert.equal(OBJECT_TYPE_LABELS.controller, '控制器');
    assert.equal(OBJECT_TYPE_LABELS.keeperLair, '守卫巢穴');
    assert.equal(getObjectDisplayTitle({_id: 's1', type: 'spawn', name: 'Spawn1', x: 1, y: 1}), '母巢 · Spawn1');
    const zhReport = buildObjectInspectSections(
      {_id: 'c1', type: 'controller', x: 25, y: 25, user: 'u1', level: 8, isPowerEnabled: true},
      {u1: {username: 'Alice'}},
      1000,
      'u1',
    );
    assert.ok(zhReport.sections.some(s => s.title === '控制器详情'));

    // core/power-creeps
    assert.equal(POWER_CATEGORY_META[0].label, '经济生产');
    assert.equal(OPERATOR_POWERS[0].name, '生成 ops');
    assert.equal(getPowerCreepClassLabel('operator'), '操作员');
    assert.equal(getPowerCreepClassLabel('strategist'), 'Strategist');
    assert.equal(formatPowerCountdown(null), '即将就绪');
    const zhUpgradeCheck = canUpgradePowerSkill(
      {
        level: 0,
        powers: {},
      },
      1,
      0,
    );
    assert.equal(zhUpgradeCheck.ok, false);
    assert.match(zhUpgradeCheck.reason ?? '', /GPL/);

    // core/world-map
    assert.equal(WORLD_MAP_DISPLAY_MODES[0].label, '纯地形与建筑（无着色）');
    assert.equal(getDisplayModeMeta('owner0').label, '势力归属');
    assert.equal(getMineralLabel('X'), '催化剂 (X)');

    // core/screeps-routing, storage-stats, cpu-shards, code-branches
    assert.equal(SERVER_PRESETS[0].shortLabel, '正式服');
    assert.throws(() => normalizeServerUrl(''), /请输入服务器地址/);
    assert.equal(buildStorageOverviewSummary([]), '本机暂无缓存数据');
    assert.equal(formatCpuCooldown(0), '当前可立即调整');
    assert.equal(validateBranchName('', []).ok, false);
    assert.match(validateBranchName('', []).error ?? '', /分支名称/);
    assert.match(
      canDeleteBranch({
        branch: 'default',
        activeWorld: true,
        activeSim: false,
      }).reason ?? '',
      /World/,
    );

    // 2. Switch to en at runtime — same getters/functions immediately return English
    setActiveLocale('en');
    assert.equal(getActiveLocale(), 'en');
    assert.equal(t('common.tabs.overview'), 'Overview');

    // core/format
    assert.equal(STRUCTURE_LABELS.spawn, 'Spawn');
    assert.equal(STRUCTURE_LABELS.storage, 'Storage');
    assert.equal(STRUCTURE_LABELS.powerSpawn, 'Power Spawn');
    assert.equal(OFFICIAL_STAT_LABELS.energyHarvested, 'Energy Harvested');
    assert.equal(formatNumber(25_000), '25k');
    assert.equal(formatTicks(1_500), '1,500 tick');
    assert.equal(formatUpdated(null), 'Not sampled yet');

    // core/market
    assert.equal(MARKET_CATEGORY_OPTIONS[0].label, 'All');
    assert.equal(getMarketResourceInfo('energy').shortName, 'Energy');
    assert.equal(getMoneyHistoryTypeLabel('market.sell'), 'Market Sell');
    assert.equal(getResourceVisualBadge('energy').tierLabel, 'Base');

    // core/live-room-inspector
    assert.equal(OBJECT_TYPE_LABELS.controller, 'Controller');
    assert.equal(OBJECT_TYPE_LABELS.keeperLair, 'Keeper Lair');
    assert.equal(getObjectDisplayTitle({_id: 's1', type: 'spawn', name: 'Spawn1', x: 1, y: 1}), 'Spawn · Spawn1');
    const enReport = buildObjectInspectSections(
      {_id: 'c1', type: 'controller', x: 25, y: 25, user: 'u1', level: 8, isPowerEnabled: true},
      {u1: {username: 'Alice'}},
      1000,
      'u1',
    );
    assert.ok(enReport.sections.some(s => s.title === 'Controller Details'));

    // core/power-creeps
    assert.equal(POWER_CATEGORY_META[0].label, 'Economy');
    assert.equal(OPERATOR_POWERS[0].name, 'Generate Ops');
    assert.equal(getPowerCreepClassLabel('operator'), 'Operator');
    assert.equal(getPowerCreepClassLabel('strategist'), 'Strategist');
    assert.equal(formatPowerCountdown(null), 'Ready soon');

    // core/world-map
    assert.equal(WORLD_MAP_DISPLAY_MODES[0].label, 'Terrain & Structures (No Overlay)');
    assert.equal(getDisplayModeMeta('owner0').label, 'Territory Ownership');
    assert.equal(getMineralLabel('X'), 'Catalyst (X)');

    // core/screeps-routing, storage-stats, cpu-shards, code-branches
    assert.equal(SERVER_PRESETS[0].shortLabel, 'Official');
    assert.throws(() => normalizeServerUrl(''), /server URL/i);
    assert.equal(buildStorageOverviewSummary([]), 'No local cache data yet');
    assert.equal(formatCpuCooldown(0), 'Ready to adjust now');
    assert.match(validateBranchName('', []).error ?? '', /branch name/i);
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('guard: zero hardcoded non-comment Chinese UI strings remain outside core/i18n/', () => {
  const cjkRe = /[\u4e00-\u9fff]/;

  // Explicit minimal whitelist: regex matchers classifying user-bot console channel tags (both ZH & EN)
  const whitelistedLinePredicate = (relPath: string, strippedLine: string): boolean => {
    if (relPath === 'core/console-format.ts' && /if\s*\(\/.*\/\.test\(key\)\)\s*return\s*'/.test(strippedLine)) {
      return true;
    }
    return false;
  };

  const violations: string[] = [];
  for (const rootDir of ['core', 'src']) {
    const absRoot = path.join(REPO_ROOT, rootDir);
    const files = walkSourceFiles(absRoot, ['core/i18n']);
    for (const file of files) {
      const relPath = path.relative(REPO_ROOT, file).split(path.sep).join('/');
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      const state = {inBlockComment: false};
      lines.forEach((rawLine, index) => {
        const stripped = stripCommentsFromLine(rawLine, state);
        if (!stripped || !cjkRe.test(stripped)) return;
        if (whitelistedLinePredicate(relPath, stripped)) return;
        violations.push(`${relPath}:${index + 1}: ${stripped.trim()}`);
      });
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found ${violations.length} hardcoded non-comment Chinese line(s) outside core/i18n/:\n${violations.join('\n')}`,
  );
});

test('app.json and package.json satisfy zero-native-module and iOS localization constraints', () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'app.json'), 'utf8'));
  assert.equal(appJson.expo.name, 'Terminal');
  assert.deepEqual(appJson.expo.ios.infoPlist.CFBundleLocalizations, ['en', 'zh-Hans']);

  const pkgJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.ok(pkgJson.dependencies.i18next, 'i18next must be installed');
  assert.ok(pkgJson.dependencies['react-i18next'], 'react-i18next must be installed');
  assert.equal(
    pkgJson.dependencies['expo-localization'],
    undefined,
    'expo-localization must NOT be installed (zero new native dependencies)',
  );
});
