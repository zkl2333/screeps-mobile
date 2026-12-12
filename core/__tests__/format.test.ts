import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAxisNumber,
  formatHits,
  formatNumber,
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
    [1_000, '1,000', '1,000'],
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
