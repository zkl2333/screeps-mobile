import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FACTORY_PRODUCTION_RECIPES,
  FACTORY_RECIPES,
  LAB_BOOST_COMPOUND_COST,
  LAB_BOOST_ENERGY_COST,
  LAB_RECIPES,
  getResourceBoostDetail,
  getResourceClassification,
  getResourceRecipe,
  getResourceUsedIn,
  normalizeResourceCode,
} from '../resource-catalog.ts';
import {setActiveLocale, getActiveLocale} from '../i18n/index.ts';

test('normalizeResourceCode resolves exact and case-insensitive known codes and rejects unknown values', () => {
  assert.equal(normalizeResourceCode('XUH2O'), 'XUH2O');
  assert.equal(normalizeResourceCode(' xuh2o '), 'XUH2O');
  assert.equal(normalizeResourceCode('cpuunlock'), 'cpuUnlock');
  assert.equal(normalizeResourceCode('utrium_bar'), 'utrium_bar');
  assert.equal(normalizeResourceCode(''), null);
  assert.equal(normalizeResourceCode('   '), null);
  assert.equal(normalizeResourceCode('not_a_resource'), null);
});

test('multi-level recipe lookup traces T3 boost chain down to raw minerals', () => {
  const xuh2o = getResourceRecipe('XUH2O');
  assert.equal(xuh2o.kind, 'lab');
  if (xuh2o.kind !== 'lab') return;
  assert.deepEqual(xuh2o.inputs, ['UH2O', 'X']);
  assert.ok(xuh2o.cooldown > 0);

  const uh2o = getResourceRecipe(xuh2o.inputs[0]);
  assert.equal(uh2o.kind, 'lab');
  if (uh2o.kind !== 'lab') return;
  assert.deepEqual(uh2o.inputs, ['UH', 'OH']);

  const uh = getResourceRecipe(uh2o.inputs[0]);
  assert.equal(uh.kind, 'lab');
  if (uh.kind !== 'lab') return;
  assert.deepEqual(uh.inputs, ['U', 'H']);

  const oh = getResourceRecipe(uh2o.inputs[1]);
  assert.equal(oh.kind, 'lab');
  if (oh.kind !== 'lab') return;
  assert.deepEqual(oh.inputs, ['H', 'O']);

  const rawU = getResourceRecipe('U');
  assert.equal(rawU.kind, 'source');
  if (rawU.kind !== 'source') return;
  assert.equal(rawU.sourceType, 'mineral');
  assert.equal(rawU.decompressRecipe?.components[0].resource, 'utrium_bar');
});

test('Ghodium supports both Lab synthesis and Factory decompression from ghodium_melt', () => {
  const g = getResourceRecipe('G');
  assert.equal(g.kind, 'lab');
  if (g.kind !== 'lab') return;
  assert.deepEqual(g.inputs, ['ZK', 'UL']);
  assert.equal(g.decompressRecipe?.output, 'G');
  assert.equal(g.decompressRecipe?.components[0].resource, 'ghodium_melt');
});

test('multi-level Factory commodity chain resolves Lv.5 -> Lv.0 -> compressed bar & deposit', () => {
  const device = getResourceRecipe('device');
  assert.equal(device.kind, 'factory');
  if (device.kind !== 'factory') return;
  assert.equal(device.level, 5);
  assert.ok(device.components.some(c => c.resource === 'circuit'));
  assert.ok(device.components.some(c => c.resource === 'crystal'));

  const wire = getResourceRecipe('wire');
  assert.equal(wire.kind, 'factory');
  if (wire.kind !== 'factory') return;
  assert.equal(wire.level, undefined);
  assert.ok(wire.components.some(c => c.resource === 'silicon'));
  assert.ok(wire.components.some(c => c.resource === 'utrium_bar'));

  const silicon = getResourceRecipe('silicon');
  assert.equal(silicon.kind, 'source');
  if (silicon.kind !== 'source') return;
  assert.equal(silicon.sourceType, 'deposit');
});

test('upstream recipe and downstream getResourceUsedIn are strictly symmetric across all Lab and Factory recipes', () => {
  for (const lab of LAB_RECIPES) {
    for (const input of lab.inputs) {
      const downstream = getResourceUsedIn(input);
      const match = downstream.find(item => item.kind === 'lab' && item.output === lab.output);
      assert.ok(match, `Expected getResourceUsedIn(${input}) to include Lab product ${lab.output}`);
      if (match && match.kind === 'lab') {
        const expectedPartner = lab.inputs[0] === input ? lab.inputs[1] : lab.inputs[0];
        assert.equal(match.partner, expectedPartner);
      }
    }
  }

  for (const factory of FACTORY_RECIPES) {
    for (const comp of factory.components) {
      const downstream = getResourceUsedIn(comp.resource);
      const match = downstream.find(
        item =>
          item.kind === 'factory' &&
          item.output === factory.output &&
          item.isDecompression === Boolean(factory.isDecompression),
      );
      assert.ok(
        match,
        `Expected getResourceUsedIn(${comp.resource}) to include Factory product ${factory.output}`,
      );
      if (match && match.kind === 'factory') {
        assert.equal(match.requiredAmount, comp.amount);
      }
    }
  }
});

test('getResourceUsedIn orders Lab compounds before Factory production and decompression last', () => {
  const hUsed = getResourceUsedIn('H');
  const firstFactoryIdx = hUsed.findIndex(item => item.kind === 'factory');
  assert.ok(firstFactoryIdx > 0);
  assert.ok(hUsed.slice(0, firstFactoryIdx).every(item => item.kind === 'lab'));
  assert.ok(hUsed.slice(firstFactoryIdx).every(item => item.kind === 'factory'));

  const batteryUsed = getResourceUsedIn('battery');
  assert.equal(batteryUsed.length, 1);
  assert.equal(batteryUsed[0].kind, 'factory');
  assert.equal(batteryUsed[0].output, 'energy');
  if (batteryUsed[0].kind === 'factory') {
    assert.equal(batteryUsed[0].isDecompression, true);
  }

  const uBarUsed = getResourceUsedIn('utrium_bar');
  const nonDecomp = uBarUsed.filter(i => i.kind === 'factory' && !i.isDecompression);
  const decomp = uBarUsed.filter(i => i.kind === 'factory' && i.isDecompression);
  assert.ok(nonDecomp.length >= 3);
  assert.equal(decomp.length, 1);
  assert.equal(decomp[0].output, 'U');
  const firstDecompIdx = uBarUsed.findIndex(i => i.kind === 'factory' && i.isDecompression);
  assert.equal(firstDecompIdx, uBarUsed.length - 1);
});

test('getResourceBoostDetail returns localized boost info with 30 compound + 20 energy cost and null for non-boosts', () => {
  const prev = getActiveLocale();
  try {
    setActiveLocale('en');
    const enAttack = getResourceBoostDetail('XUH2O', 'en');
    assert.ok(enAttack);
    assert.equal(enAttack.tier, 3);
    assert.equal(enAttack.partType, 'attack');
    assert.equal(enAttack.multiplier, 4);
    assert.equal(enAttack.mineralCost, LAB_BOOST_COMPOUND_COST);
    assert.equal(enAttack.energyCost, LAB_BOOST_ENERGY_COST);
    assert.match(enAttack.effectText, /\+300%/);

    const tough = getResourceBoostDetail('XGHO2', 'zh-Hans');
    assert.ok(tough);
    assert.equal(tough.tier, 3);
    assert.equal(tough.partType, 'tough');
    assert.equal(tough.multiplier, 0.3);
    assert.match(tough.effectText, /-70%/);

    assert.equal(getResourceBoostDetail('OH'), null);
    assert.equal(getResourceBoostDetail('energy'), null);
    assert.equal(getResourceBoostDetail('unknown_compound'), null);
  } finally {
    setActiveLocale(prev);
  }
});

test('unknown resources fail safely across all catalog query helpers', () => {
  const unknownRecipe = getResourceRecipe('not_a_real_resource');
  assert.equal(unknownRecipe.kind, 'unknown');
  assert.deepEqual(getResourceUsedIn('not_a_real_resource'), []);
  assert.equal(getResourceBoostDetail('not_a_real_resource'), null);

  const cls = getResourceClassification('not_a_real_resource');
  assert.equal(cls.isKnown, false);
  assert.equal(cls.glossaryCategory, null);
  assert.equal(cls.boostTier, null);
  assert.equal(cls.factoryLevel, null);

  assert.equal(FACTORY_PRODUCTION_RECIPES.length > 0, true);
});
