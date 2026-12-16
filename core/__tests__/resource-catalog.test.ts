import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FACTORY_PRODUCTION_RECIPES,
  FACTORY_RECIPES,
  LAB_BOOST_COMPOUND_COST,
  LAB_BOOST_ENERGY_COST,
  LAB_RECIPES,
  buildResourceRecipeTree,
  collectRecipeTreeRawTotals,
  getAllExpandableRecipeNodeIds,
  getDefaultExpandedRecipeNodeIds,
  getRecipeTreeStats,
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

test('buildResourceRecipeTree builds 5-layer Lab tree for XGHO2 and aggregates raw mineral totals', () => {
  const tree = buildResourceRecipeTree('xgho2');
  assert.equal(tree.code, 'XGHO2');
  assert.equal(tree.amount, 5);
  assert.equal(tree.depth, 0);
  assert.equal(tree.recipe?.kind, 'lab');

  const stats = getRecipeTreeStats(tree);
  assert.equal(stats.maxDepth, 5);
  assert.equal(stats.totalNodes, 15);

  const [gho2, x] = tree.children;
  assert.equal(gho2.code, 'GHO2');
  assert.equal(gho2.amount, 5);
  assert.equal(x.code, 'X');
  assert.equal(x.amount, 5);
  assert.equal(x.recipe, null);
  assert.equal(x.children.length, 0);

  const [go, oh] = gho2.children;
  assert.equal(go.code, 'GO');
  assert.equal(oh.code, 'OH');
  const [g, oFromGo] = go.children;
  assert.equal(g.code, 'G');
  assert.equal(oFromGo.code, 'O');
  const [zk, ul] = g.children;
  assert.equal(zk.code, 'ZK');
  assert.equal(ul.code, 'UL');
  assert.deepEqual(
    zk.children.map(c => c.code),
    ['Z', 'K'],
  );
  assert.deepEqual(
    ul.children.map(c => c.code),
    ['U', 'L'],
  );

  // O appears twice (in GO and in OH) => 10; H/K/L/U/X/Z each => 5 (sorted desc by amount, then code asc)
  assert.deepEqual(collectRecipeTreeRawTotals(tree), [
    {code: 'O', amount: 10},
    {code: 'H', amount: 5},
    {code: 'K', amount: 5},
    {code: 'L', amount: 5},
    {code: 'U', amount: 5},
    {code: 'X', amount: 5},
    {code: 'Z', amount: 5},
  ]);

  // Scaling targetAmount = 50 (10x batch) scales all nodes and raw totals proportionally
  const scaled = buildResourceRecipeTree('XGHO2', 50);
  assert.equal(scaled.amount, 50);
  assert.deepEqual(collectRecipeTreeRawTotals(scaled), [
    {code: 'O', amount: 100},
    {code: 'H', amount: 50},
    {code: 'K', amount: 50},
    {code: 'L', amount: 50},
    {code: 'U', amount: 50},
    {code: 'X', amount: 50},
    {code: 'Z', amount: 50},
  ]);
});

test('buildResourceRecipeTree scales multi-branch Factory trees (fixtures & machine) and merges raw totals', () => {
  const fixtures = buildResourceRecipeTree('fixtures');
  assert.equal(fixtures.code, 'fixtures');
  assert.equal(fixtures.amount, 1);
  assert.equal(fixtures.recipe?.kind, 'factory');
  assert.equal(getRecipeTreeStats(fixtures).maxDepth, 3);

  assert.deepEqual(collectRecipeTreeRawTotals(fixtures), [
    {code: 'O', amount: 805},
    {code: 'energy', amount: 594},
    {code: 'Z', amount: 305},
    {code: 'metal', amount: 205},
    {code: 'U', amount: 100},
  ]);

  const fixtures10 = buildResourceRecipeTree('fixtures', 10);
  assert.deepEqual(collectRecipeTreeRawTotals(fixtures10), [
    {code: 'O', amount: 8050},
    {code: 'energy', amount: 5940},
    {code: 'Z', amount: 3050},
    {code: 'metal', amount: 2050},
    {code: 'U', amount: 1000},
  ]);

  // machine shares subcomponents (fixtures, tube) across multiple branches; each branch must expand independently
  const machine = buildResourceRecipeTree('machine');
  assert.equal(machine.code, 'machine');
  assert.equal(machine.amount, 1);
  assert.equal(getRecipeTreeStats(machine).maxDepth, 6);

  const hydraulics = machine.children.find(c => c.code === 'hydraulics');
  const frame = machine.children.find(c => c.code === 'frame');
  const directFixtures = machine.children.find(c => c.code === 'fixtures');
  assert.ok(hydraulics && hydraulics.children.length > 0);
  assert.ok(frame && frame.children.length > 0);
  assert.ok(directFixtures && directFixtures.children.length > 0);
  assert.ok((hydraulics.children.find(c => c.code === 'fixtures')?.children.length ?? 0) > 0);
  assert.ok((frame.children.find(c => c.code === 'fixtures')?.children.length ?? 0) > 0);

  const machineTotals = collectRecipeTreeRawTotals(machine);
  const rawCodes = new Set(machineTotals.map(item => item.code));
  assert.deepEqual([...rawCodes].sort(), ['H', 'K', 'L', 'O', 'U', 'X', 'Z', 'energy', 'metal']);
  assert.ok(machineTotals.every((item, idx) => idx === 0 || machineTotals[idx - 1].amount >= item.amount));
});

test('buildResourceRecipeTree stops at base resources without expanding decompression recipes (no cycles)', () => {
  const uBar = buildResourceRecipeTree('utrium_bar');
  assert.equal(uBar.code, 'utrium_bar');
  assert.equal(uBar.amount, 100);
  assert.equal(getRecipeTreeStats(uBar).maxDepth, 1);
  assert.deepEqual(
    uBar.children.map(c => ({code: c.code, amount: c.amount, hasRecipe: c.recipe !== null})),
    [
      {code: 'U', amount: 500, hasRecipe: false},
      {code: 'energy', amount: 200, hasRecipe: false},
    ],
  );
  assert.deepEqual(collectRecipeTreeRawTotals(uBar), [
    {code: 'U', amount: 500},
    {code: 'energy', amount: 200},
  ]);

  const battery = buildResourceRecipeTree('battery');
  assert.equal(battery.amount, 50);
  assert.deepEqual(collectRecipeTreeRawTotals(battery), [{code: 'energy', amount: 600}]);

  const energy = buildResourceRecipeTree('energy');
  assert.equal(energy.code, 'energy');
  assert.equal(energy.amount, 1);
  assert.equal(energy.recipe, null);
  assert.deepEqual(energy.children, []);
  assert.deepEqual(collectRecipeTreeRawTotals(energy), [{code: 'energy', amount: 1}]);

  const rawU = buildResourceRecipeTree('U', 250);
  assert.equal(rawU.code, 'U');
  assert.equal(rawU.amount, 250);
  assert.equal(rawU.recipe, null);
  assert.deepEqual(rawU.children, []);
  assert.deepEqual(collectRecipeTreeRawTotals(rawU), [{code: 'U', amount: 250}]);
});

test('getDefaultExpandedRecipeNodeIds and getAllExpandableRecipeNodeIds follow depth threshold rules', () => {
  // maxDepth <= 2: expands all expandable nodes by default
  const gTree = buildResourceRecipeTree('G'); // G -> ZK+UL -> Z/K/U/L (maxDepth = 2)
  assert.equal(getRecipeTreeStats(gTree).maxDepth, 2);
  const gAll = getAllExpandableRecipeNodeIds(gTree);
  assert.equal(gAll.length, 3); // G, ZK, UL
  assert.deepEqual(getDefaultExpandedRecipeNodeIds(gTree), gAll);

  // maxDepth > 2: expands only depth < 2 by default
  const xgho2 = buildResourceRecipeTree('XGHO2'); // maxDepth = 5
  const xgho2All = getAllExpandableRecipeNodeIds(xgho2);
  assert.equal(xgho2All.length, 7); // XGHO2, GHO2, GO, OH, G, ZK, UL
  const xgho2Default = getDefaultExpandedRecipeNodeIds(xgho2);
  assert.equal(xgho2Default.length, 2); // XGHO2(0) and GHO2(1)
  assert.equal(xgho2Default[0], xgho2.id);
  assert.equal(xgho2Default[1], xgho2.children[0].id);

  // Custom maxOpenDepth = 1 expands only root
  assert.deepEqual(getDefaultExpandedRecipeNodeIds(xgho2, 1), [xgho2.id]);
});
