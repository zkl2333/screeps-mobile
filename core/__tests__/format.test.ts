import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAxisNumber,
  formatCompactMagnitude,
  formatHits,
  formatNumber,
  formatOfficialStatUnit,
  formatRelativeTime,
  getOfficialStatUnitKind,
  getActiveCompactNumberStylePreference,
  isCompactNumberStylePreference,
  resolveCompactNumberStyle,
  setActiveCompactNumberStylePreference,
} from '../format.ts';

test('compact preferences validate and resolve independently of the UI language', () => {
  for (const locale of ['zh-Hans', 'en'] as const) {
    assert.equal(resolveCompactNumberStyle('auto', locale), locale === 'zh-Hans' ? 'zh' : 'en');
    for (const style of ['en', 'zh'] as const) {
      assert.equal(resolveCompactNumberStyle(style, locale), style);
      assert.ok(isCompactNumberStylePreference(style));
    }
  }
  assert.ok(isCompactNumberStylePreference('auto'));
  for (const invalid of [null, undefined, 'zh-Hans', 'system', 1]) {
    assert.equal(isCompactNumberStylePreference(invalid), false);
  }
});

test('compact numbers carry across units without affecting full precision', () => {
  for (const [value, zh, en] of [
    [0, '0', '0'],
    [999.94, '999.9', '999.9'],
    [999.95, '1,000', '1k'],
    [1_000, '1,000', '1k'],
    [4_520, '4,520', '4.5k'],
    [-4_520, '-4,520', '-4.5k'],
    [9_999, '9,999', '10k'],
    [9_999.95, '1万', '10k'],
    [9_999.96, '1万', '10k'],
    [10_000, '1万', '10k'],
    [999_949, '100万', '999.9k'],
    [999_950, '100万', '1M'],
    [99_999_999, '1亿', '100M'],
    [999_950_000, '10亿', '1B'],
    [999_999_999_999, '1万亿', '1T'],
    [1_250_000_000_000, '1.3万亿', '1.3T'],
    [-1_250_000_000_000, '-1.3万亿', '-1.3T'],
  ] as const) {
    assert.equal(formatNumber(value, 'compact', 'en', 'zh'), zh);
    assert.equal(formatNumber(value, 'compact', 'zh-Hans', 'en'), en);
  }
  assert.equal(formatNumber(1e12, 'full', 'en', 'zh'), '1,000,000,000,000');
});

test('axis labels stay in one unit system and hits compact from 100,000', () => {
  const values = [1_000, 5_000, 15_000, 125_000, 2_500_000, 120_000_000, 1e9, 1e12];
  assert.deepEqual(values.map(n => formatAxisNumber(n, 'en', 'zh')),
    ['1000', '5000', '1.5万', '13万', '250万', '1.2亿', '10亿', '1万亿']);
  assert.deepEqual(values.map(n => formatAxisNumber(n, 'zh-Hans', 'en')),
    ['1k', '5k', '15k', '125k', '2.5M', '120M', '1B', '1T']);
  const hits = [99_999, 100_000, 120_000, 1_250_000, 300_000_000];
  assert.deepEqual(hits.map(n => formatHits(n, 'en', 'zh')),
    ['99,999', '10万', '12万', '125万', '3亿']);
  assert.deepEqual(hits.map(n => formatHits(n, 'zh-Hans', 'en')),
    ['99,999', '100k', '120k', '1.25M', '300M']);
});

test('omitted style follows active preference and explicit auto follows locale', () => {
  const previous = getActiveCompactNumberStylePreference();
  try {
    setActiveCompactNumberStylePreference('zh');
    assert.equal(formatNumber(1e8, 'compact', 'en'), '1亿');
    assert.equal(formatNumber(1e8, 'compact', 'en', 'auto'), '100M');
    setActiveCompactNumberStylePreference('en');
    assert.equal(formatAxisNumber(1e8, 'zh-Hans'), '100M');
    setActiveCompactNumberStylePreference('auto');
    assert.equal(formatHits(1e8, 'zh-Hans'), '1亿');
    assert.equal(formatHits(1e8, 'en'), '100M');
  } finally {
    setActiveCompactNumberStylePreference(previous);
  }
});

test('formatCompactMagnitude balance usage preserves 3/4 decimal precision, trims zeros, and carries cleanly', () => {
  for (const [value, zh, en] of [
    [125_400, '12.54万', '125.4K'],
    [125_432, '12.543万', '125.432K'],
    [999_999, '100万', '999.999K'],
    [999_999.5, '100万', '1M'],
    [4_852_100, '485.21万', '4.852M'],
    [99_999_999, '1亿', '100M'],
    [123_456_789, '1.2346亿', '123.457M'],
    [1_234_567_890, '12.3457亿', '1.2346B'],
    [2_600_000_000, '26亿', '2.6B'],
    [999_999_999_999, '1万亿', '1T'],
    [1.25e12, '1.25万亿', '1.25T'],
  ] as const) {
    assert.equal(formatCompactMagnitude(value, 'zh', 'balance'), zh);
    assert.equal(formatCompactMagnitude(value, 'en', 'balance'), en);
  }
  // Credits usage (used by market compact prices) stays unchanged
  assert.equal(formatCompactMagnitude(2_600_000_000, 'zh', 'credits'), '26.00亿');
  assert.equal(formatCompactMagnitude(2_600_000_000, 'en', 'credits'), '2.60B');
  assert.equal(formatCompactMagnitude(99_999_999, 'zh', 'credits'), '1.00亿');
});

test('overview units describe the measured quantity in each locale', () => {
  for (const [names, kind, zh] of [
    [['energyHarvested', 'energyControl', 'energyConstruction', 'energyCreeps'], 'energy', '能量'],
    [['creepsProduced', 'creepsLost'], 'parts', '部件'],
    [['powerProcessed'], 'power', 'Power'],
  ] as const) {
    for (const name of names) {
      assert.equal(getOfficialStatUnitKind(name), kind);
      assert.equal(formatOfficialStatUnit(name, 'zh-Hans'), zh);
      assert.equal(formatOfficialStatUnit(name, 'en'), kind);
    }
  }
});

test('formatRelativeTime formats elapsed ms/ISO timestamps in both locales and handles invalid inputs', () => {
  const now = 1_750_000_000_000;
  assert.equal(formatRelativeTime(null, now, 'en'), null);
  assert.equal(formatRelativeTime(undefined, now, 'zh-Hans'), null);
  assert.equal(formatRelativeTime(0, now, 'en'), null);
  assert.equal(formatRelativeTime(-1000, now, 'en'), null);
  assert.equal(formatRelativeTime('not-a-date', now, 'en'), null);

  assert.equal(formatRelativeTime(now - 2_000, now, 'en'), 'Just now');
  assert.equal(formatRelativeTime(now - 2_000, now, 'zh-Hans'), '刚刚');
  assert.equal(formatRelativeTime(now + 10_000, now, 'en'), 'Just now');
  assert.equal(formatRelativeTime(now - 35_000, now, 'en'), '35s ago');
  assert.equal(formatRelativeTime(now - 35_000, now, 'zh-Hans'), '35 秒前');
  assert.equal(formatRelativeTime(now - 5 * 60_000, now, 'en'), '5m ago');
  assert.equal(formatRelativeTime(now - 5 * 60_000, now, 'zh-Hans'), '5 分钟前');
  assert.equal(formatRelativeTime(now - 2 * 3_600_000, now, 'en'), '2h ago');
  assert.equal(formatRelativeTime(now - 2 * 3_600_000, now, 'zh-Hans'), '2 小时前');
  assert.equal(formatRelativeTime(now - 3 * 86_400_000, now, 'en'), '3d ago');
  assert.equal(formatRelativeTime(now - 3 * 86_400_000, now, 'zh-Hans'), '3 天前');
  assert.equal(formatRelativeTime(new Date(now - 2 * 3_600_000).toISOString(), now, 'en'), '2h ago');
});
