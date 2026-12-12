import assert from 'node:assert/strict';
import test from 'node:test';

import {en} from '../i18n/index.ts';
import {
  OFFICIAL_ACCOUNT_CATALOG,
  OFFICIAL_BASE_CATALOG,
  OFFICIAL_COMMODITY_CATALOG,
  OFFICIAL_COMPOUND_CATALOG,
  getOfficialMarketCatalog,
} from '../market.ts';
import {
  ALL_KNOWN_COMPOUNDS,
  COMPOUND_FAMILY_COLORS,
  getResourceIconSpec,
  hexToRgba,
  parseCompoundSpec,
  resolveThemedColor,
  sanitizeSvgIdPrefix,
  type CompoundElementFamily,
  type CompoundTier,
} from '../resource-icon-spec.ts';

test('every tradable resource in core/market.ts and i18n catalog has a non-fallback icon spec', () => {
  const allCodes = new Set<string>([
    ...getOfficialMarketCatalog('shard3'),
    ...OFFICIAL_ACCOUNT_CATALOG,
    'token',
    ...OFFICIAL_BASE_CATALOG,
    ...OFFICIAL_COMPOUND_CATALOG,
    ...OFFICIAL_COMMODITY_CATALOG,
    ...Object.keys(en.market.resources),
  ]);

  assert.ok(allCodes.size >= 88, `expected at least 88 known resources, got ${allCodes.size}`);

  for (const code of allCodes) {
    const spec = getResourceIconSpec(code);
    assert.notEqual(
      spec.kind,
      'fallback',
      `expected dedicated non-fallback icon spec for resource "${code}"`,
    );
    assert.equal(spec.code, code);
  }
});

test('all compounds resolve exact tiers (T0/T1/T2/T3) and element family palettes', () => {
  const expectedT0: Array<{code: string; family: CompoundElementFamily}> = [
    {code: 'OH', family: 'OH'},
    {code: 'ZK', family: 'Z'},
    {code: 'UL', family: 'U'},
  ];

  const expectedT1: Array<{code: string; family: CompoundElementFamily}> = [
    {code: 'UH', family: 'U'},
    {code: 'UO', family: 'U'},
    {code: 'KH', family: 'K'},
    {code: 'KO', family: 'K'},
    {code: 'LH', family: 'L'},
    {code: 'LO', family: 'L'},
    {code: 'ZH', family: 'Z'},
    {code: 'ZO', family: 'Z'},
    {code: 'GH', family: 'G'},
    {code: 'GO', family: 'G'},
  ];

  const expectedT2: Array<{code: string; family: CompoundElementFamily}> = [
    {code: 'UH2O', family: 'U'},
    {code: 'UHO2', family: 'U'},
    {code: 'KH2O', family: 'K'},
    {code: 'KHO2', family: 'K'},
    {code: 'LH2O', family: 'L'},
    {code: 'LHO2', family: 'L'},
    {code: 'ZH2O', family: 'Z'},
    {code: 'ZHO2', family: 'Z'},
    {code: 'GH2O', family: 'G'},
    {code: 'GHO2', family: 'G'},
  ];

  const expectedT3: Array<{code: string; family: CompoundElementFamily}> = [
    {code: 'XUH2O', family: 'U'},
    {code: 'XUHO2', family: 'U'},
    {code: 'XKH2O', family: 'K'},
    {code: 'XKHO2', family: 'K'},
    {code: 'XLH2O', family: 'L'},
    {code: 'XLHO2', family: 'L'},
    {code: 'XZH2O', family: 'Z'},
    {code: 'XZHO2', family: 'Z'},
    {code: 'XGH2O', family: 'G'},
    {code: 'XGHO2', family: 'G'},
  ];

  const groups: Array<{tier: CompoundTier; items: Array<{code: string; family: CompoundElementFamily}>}> = [
    {tier: 'T0', items: expectedT0},
    {tier: 'T1', items: expectedT1},
    {tier: 'T2', items: expectedT2},
    {tier: 'T3', items: expectedT3},
  ];

  const verifiedCodes: string[] = [];
  for (const {tier, items} of groups) {
    for (const {code, family} of items) {
      verifiedCodes.push(code);
      const spec = getResourceIconSpec(code);
      assert.equal(spec.kind, 'compound', `${code} should be compound`);
      assert.equal(spec.tier, tier, `${code} tier mismatch`);
      assert.equal(spec.tierBadge, tier, `${code} tierBadge mismatch`);
      assert.equal(spec.family, family, `${code} family mismatch`);
      assert.deepEqual(spec.color, COMPOUND_FAMILY_COLORS[family], `${code} color mismatch`);
    }
  }

  assert.equal(verifiedCodes.length, ALL_KNOWN_COMPOUNDS.length);
  assert.deepEqual(new Set(verifiedCodes), new Set(OFFICIAL_COMPOUND_CATALOG));
  assert.equal(parseCompoundSpec('not_a_compound'), null);
});

test('minerals, compressed bars, account items, base resources, neutral and 4 factory chains match spec', () => {
  for (const mineral of ['H', 'O', 'U', 'L', 'K', 'Z', 'X', 'G'] as const) {
    const spec = getResourceIconSpec(mineral);
    assert.equal(spec.kind, 'mineral');
    assert.equal(spec.category, 'mineral');
    assert.equal(spec.hasDashedInnerRing, mineral === 'G');
  }

  const bars: Array<{code: string; letter: string; whiteBar: boolean}> = [
    {code: 'utrium_bar', letter: 'U', whiteBar: false},
    {code: 'lemergium_bar', letter: 'L', whiteBar: false},
    {code: 'zynthium_bar', letter: 'Z', whiteBar: false},
    {code: 'keanium_bar', letter: 'K', whiteBar: false},
    {code: 'ghodium_melt', letter: 'G', whiteBar: true},
    {code: 'oxidant', letter: 'O', whiteBar: false},
    {code: 'reductant', letter: 'H', whiteBar: false},
    {code: 'purifier', letter: 'X', whiteBar: false},
  ];
  for (const item of bars) {
    const spec = getResourceIconSpec(item.code);
    assert.equal(spec.kind, 'compressed_bar');
    assert.equal(spec.category, 'compressed');
    assert.equal(spec.letter, item.letter);
    assert.equal(spec.whiteBar, item.whiteBar);
  }

  const battery = getResourceIconSpec('battery');
  assert.equal(battery.kind, 'custom');
  assert.equal(battery.category, 'compressed');

  for (const acc of ['pixel', 'cpuUnlock', 'accessKey', 'token']) {
    const spec = getResourceIconSpec(acc);
    assert.equal(spec.kind, 'custom');
    assert.equal(spec.category, 'account');
  }

  for (const base of ['energy', 'power', 'ops']) {
    const spec = getResourceIconSpec(base);
    assert.equal(spec.kind, 'custom');
    assert.equal(spec.category, 'base');
  }

  for (const neutral of ['composite', 'crystal', 'liquid']) {
    const spec = getResourceIconSpec(neutral);
    assert.equal(spec.kind, 'custom');
    assert.equal(spec.category, 'neutral_commodity');
  }

  const chains = [
    {
      category: 'factory_mechanical',
      codes: ['metal', 'alloy', 'tube', 'fixtures', 'frame', 'hydraulics', 'machine'],
    },
    {
      category: 'factory_biological',
      codes: ['biomass', 'cell', 'phlegm', 'tissue', 'muscle', 'organoid', 'organism'],
    },
    {
      category: 'factory_electronic',
      codes: ['silicon', 'wire', 'switch', 'transistor', 'microchip', 'circuit', 'device'],
    },
    {
      category: 'factory_mystical',
      codes: ['mist', 'condensate', 'concentrate', 'extract', 'spirit', 'emanation', 'essence'],
    },
  ] as const;

  const expectedTiers = ['raw', 'T0', 'T1', 'T2', 'T3', 'T4', 'T5'] as const;
  for (const chain of chains) {
    chain.codes.forEach((code, idx) => {
      const spec = getResourceIconSpec(code);
      assert.equal(spec.kind, 'custom');
      assert.equal(spec.category, chain.category);
      assert.equal(spec.factoryTier, expectedTiers[idx]);
      assert.equal(spec.tierBadge, idx === 0 ? null : expectedTiers[idx]);
    });
  }
});

test('unknown or malformed resource codes fall back safely without throwing', () => {
  const unknownBar = getResourceIconSpec('thorium_core');
  assert.equal(unknownBar.kind, 'fallback');
  assert.equal(unknownBar.category, 'fallback');
  assert.equal(unknownBar.symbol, 'THC');

  const shortUnknown = getResourceIconSpec('score');
  assert.equal(shortUnknown.kind, 'fallback');
  assert.equal(shortUnknown.symbol, 'SCO');

  const tinyUnknown = getResourceIconSpec('Q2');
  assert.equal(tinyUnknown.kind, 'fallback');
  assert.equal(tinyUnknown.symbol, 'Q2');

  const empty = getResourceIconSpec('   ');
  assert.equal(empty.kind, 'fallback');
  assert.equal(empty.symbol, '?');
});

test('color and SVG gradient id helpers produce valid cross-platform values', () => {
  assert.equal(hexToRgba('#38BDF8', 0.25), 'rgba(56, 189, 248, 0.25)');
  assert.equal(hexToRgba('#FFF', 0.5), 'rgba(255, 255, 255, 0.5)');
  assert.equal(hexToRgba('invalid', 0.3), 'rgba(148, 163, 184, 0.3)');

  assert.equal(resolveThemedColor({dark: '#38BDF8', light: '#0284C7'}, true), '#38BDF8');
  assert.equal(resolveThemedColor({dark: '#38BDF8', light: '#0284C7'}, false), '#0284C7');

  assert.equal(sanitizeSvgIdPrefix(':r0:'), 'ri_r0');
  assert.equal(sanitizeSvgIdPrefix('«r12»'), 'ri_r12');
  assert.equal(sanitizeSvgIdPrefix(':::'), 'ri_svg');
});
