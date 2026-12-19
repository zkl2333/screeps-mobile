import assert from 'node:assert/strict';
import test from 'node:test';

import {getActiveLocale, setActiveLocale} from '../i18n/index.ts';

import {
  buildStorageOverviewSummary,
  computeStorageSegments,
  formatByteSize,
  resolveFastManagedBytes,
  resolveManagedBytes,
  type StorageCategorySummary,
} from '../storage-stats.ts';

test('formatByteSize formats B without decimals and handles KB/MB/GB boundaries cleanly', () => {
  assert.equal(formatByteSize(0), '0 B');
  assert.equal(formatByteSize(-100), '0 B');
  assert.equal(formatByteSize(Number.NaN), '0 B');
  assert.equal(formatByteSize(Number.POSITIVE_INFINITY), '0 B');

  // Strictly integer bytes for < 1024 B (no decimal places)
  assert.equal(formatByteSize(1), '1 B');
  assert.equal(formatByteSize(512), '512 B');
  assert.equal(formatByteSize(512.4), '512 B');
  assert.equal(formatByteSize(1023), '1023 B');
  assert.equal(formatByteSize(1023.8), '1 KB');

  // KB range: rounded integer KB
  assert.equal(formatByteSize(1024), '1 KB');
  assert.equal(formatByteSize(285 * 1024), '285 KB');
  assert.equal(formatByteSize(1024 * 1024 - 1), '1.0 MB');

  // MB range: 1 decimal place
  assert.equal(formatByteSize(1024 * 1024), '1.0 MB');
  assert.equal(formatByteSize(3 * 1024 * 1024), '3.0 MB');
  assert.equal(formatByteSize(Math.round(791.8 * 1024 * 1024)), '791.8 MB');
  assert.equal(formatByteSize(1024 * 1024 * 1024 - 1), '1.0 GB');

  // GB range: 1 decimal place
  assert.equal(formatByteSize(1024 * 1024 * 1024), '1.0 GB');
  assert.equal(formatByteSize(Math.round(1.24 * 1024 * 1024 * 1024)), '1.2 GB');
});

test('computeStorageSegments filters zeros, protects tiny visible segments, and normalizes sum to 100', () => {
  // All zeros -> empty segments
  assert.deepEqual(
    computeStorageSegments([
      {id: 'terrain', label: '房间地形', color: '#E06D3B', bytes: 0},
      {id: 'badges', label: '玩家徽章', color: '#AF52DE', bytes: 0},
    ]),
    [],
  );

  // Single non-zero category -> 100%
  const single = computeStorageSegments([
    {id: 'terrain', label: '房间地形', color: '#E06D3B', bytes: 2048},
    {id: 'badges', label: '玩家徽章', color: '#AF52DE', bytes: 0},
  ]);
  assert.equal(single.length, 1);
  assert.equal(single[0].id, 'terrain');
  assert.equal(single[0].percent, 100);

  // Huge dominant category + tiny non-zero categories -> tiny ones get minimum visible width and total == 100
  const skewed = computeStorageSegments(
    [
      {id: 'tiles', label: '地图缩略图', color: '#007AFF', bytes: 500 * 1024 * 1024},
      {id: 'terrain', label: '房间地形', color: '#E06D3B', bytes: 50 * 1024 * 1024},
      {id: 'badges', label: '玩家徽章', color: '#AF52DE', bytes: 1024},
      {id: 'profiles', label: '玩家资料', color: '#34C759', bytes: 512},
      {id: 'snapshots', label: '快照与回放', color: '#E5A435', bytes: 0},
    ],
    {minVisiblePercent: 2.5},
  );

  assert.equal(skewed.length, 4);
  const badgeSeg = skewed.find(s => s.id === 'badges');
  const profileSeg = skewed.find(s => s.id === 'profiles');
  assert.ok(badgeSeg && badgeSeg.percent >= 2.5);
  assert.ok(profileSeg && profileSeg.percent >= 2.5);
  const total = skewed.reduce((sum, seg) => sum + seg.percent, 0);
  assert.equal(total, 100);
});

test('buildStorageOverviewSummary formats concise counts or empty fallback message', () => {
  const emptyCats: StorageCategorySummary[] = [
    {
      id: 'terrain',
      label: '房间地形',
      color: '#E06D3B',
      bytes: 0,
      entryCount: 0,
      measured: true,
      subtitle: '',
    },
    {
      id: 'tiles',
      label: '地图缩略图',
      color: '#007AFF',
      bytes: 0,
      entryCount: 0,
      measured: false,
      subtitle: '',
    },
  ];
  const populatedCats: StorageCategorySummary[] = [
    {
      id: 'terrain',
      label: '房间地形',
      color: '#E06D3B',
      bytes: 320_000,
      entryCount: 128,
      measured: true,
      subtitle: '',
    },
    {
      id: 'tiles',
      label: '地图缩略图',
      color: '#007AFF',
      bytes: 0,
      entryCount: 0,
      measured: true,
      subtitle: '',
    },
    {
      id: 'badges',
      label: '玩家徽章',
      color: '#AF52DE',
      bytes: 80_000,
      entryCount: 45,
      measured: true,
      subtitle: '',
    },
    {
      id: 'profiles',
      label: '玩家资料',
      color: '#34C759',
      bytes: 24_000,
      entryCount: 12,
      measured: true,
      subtitle: '',
    },
  ];

  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    assert.equal(buildStorageOverviewSummary(emptyCats), '本机暂无缓存数据');
    assert.equal(
      buildStorageOverviewSummary(populatedCats),
      '128 个房间地形 · 45 枚徽章 · 12 份玩家资料',
    );
    setActiveLocale('en');
    assert.equal(buildStorageOverviewSummary(emptyCats), 'No local cache data yet');
    assert.equal(
      buildStorageOverviewSummary(populatedCats),
      '128 room terrains · 45 badges · 12 player profiles',
    );
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('resolveManagedBytes lazily skips fallback serialization when empty or disk size is available', () => {
  let fallbackCalls = 0;
  const fallback = () => {
    fallbackCalls += 1;
    return 4096;
  };

  assert.equal(resolveManagedBytes(0, 12_345, fallback), 0);
  assert.equal(resolveManagedBytes(-2, null, fallback), 0);
  assert.equal(resolveManagedBytes(10, 99_999, fallback), 99_999);
  assert.equal(fallbackCalls, 0);

  assert.equal(resolveManagedBytes(3, null, fallback), 4096);
  assert.equal(resolveManagedBytes(3, 0, fallback), 4096);
  assert.equal(fallbackCalls, 2);

  assert.equal(resolveManagedBytes(2, 0, () => -50), 0);
  assert.equal(resolveManagedBytes(2, null, () => Number.NaN), 0);
});

test('resolveFastManagedBytes avoids entry count and serialization on unhydrated caches with disk files', () => {
  let countCalls = 0;
  let fallbackCalls = 0;

  // Unhydrated + positive disk bytes -> return disk bytes without reading count or serializing
  const fastDisk = resolveFastManagedBytes({
    hydrated: false,
    diskBytes: 5_000_000,
    getEntryCount: () => {
      countCalls += 1;
      return 0;
    },
    getFallbackMemoryBytes: () => {
      fallbackCalls += 1;
      return 123;
    },
  });
  assert.equal(fastDisk, 5_000_000);
  assert.equal(countCalls, 0);
  assert.equal(fallbackCalls, 0);

  // Hydrated + empty memory -> return 0 even if diskBytes is non-zero (cleared/expired)
  assert.equal(
    resolveFastManagedBytes({
      hydrated: true,
      diskBytes: 8_192,
      getEntryCount: () => 0,
      getFallbackMemoryBytes: () => {
        fallbackCalls += 1;
        return 8_192;
      },
    }),
    0,
  );
  assert.equal(fallbackCalls, 0);

  // Hydrated + populated + diskBytes -> return diskBytes without fallback serialization
  assert.equal(
    resolveFastManagedBytes({
      hydrated: true,
      diskBytes: 20_480,
      getEntryCount: () => 12,
      getFallbackMemoryBytes: () => {
        fallbackCalls += 1;
        return 999;
      },
    }),
    20_480,
  );
  assert.equal(fallbackCalls, 0);

  // Unhydrated + missing disk size -> falls back only when entries exist in memory
  assert.equal(
    resolveFastManagedBytes({
      hydrated: false,
      diskBytes: 0,
      getEntryCount: () => 0,
      getFallbackMemoryBytes: () => {
        fallbackCalls += 1;
        return 512;
      },
    }),
    0,
  );
  assert.equal(fallbackCalls, 0);

  assert.equal(
    resolveFastManagedBytes({
      hydrated: false,
      diskBytes: null,
      getEntryCount: () => 2,
      getFallbackMemoryBytes: () => {
        fallbackCalls += 1;
        return 2_048;
      },
    }),
    2_048,
  );
  assert.equal(fallbackCalls, 1);
});
