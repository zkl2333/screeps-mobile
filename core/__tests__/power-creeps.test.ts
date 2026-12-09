import test from 'node:test';
import assert from 'node:assert/strict';

import {
  OPERATOR_POWERS,
  OPERATOR_POWER_BY_ID,
  POWER_CATEGORY_META,
  buildUpgradePowersPayload,
  calcFreePowerLevels,
  calcUsedPowerLevels,
  canUpgradePowerSkill,
  createDemoPowerCreeps,
  normalizePowerCreep,
  validatePowerCreepName,
} from '../power-creeps.ts';

test('OPERATOR_POWERS contains complete 19 official Operator skills across 4 categories', () => {
  assert.equal(OPERATOR_POWERS.length, 19);
  const ids = OPERATOR_POWERS.map(p => p.id).sort((a, b) => a - b);
  assert.deepEqual(
    ids,
    Array.from({length: 19}, (_, i) => i + 1),
  );

  const codes = new Set(OPERATOR_POWERS.map(p => p.code));
  assert.equal(codes.size, 19);

  const categories = new Set(OPERATOR_POWERS.map(p => p.category));
  for (const cat of POWER_CATEGORY_META) {
    assert.ok(categories.has(cat.id), `Missing category ${cat.id}`);
  }

  for (const skill of OPERATOR_POWERS) {
    assert.equal(skill.levels.length, 5);
    assert.equal(skill.effects.length, 5);
    assert.ok(skill.nameZh.length > 0);
    assert.equal(OPERATOR_POWER_BY_ID[skill.id], skill);
  }
});

test('calcFreePowerLevels matches official formula level - sum(1 + creep.level)', () => {
  const creeps = [{level: 15}, {level: 9}, {level: 4}];
  assert.equal(calcUsedPowerLevels(creeps), 31);
  assert.equal(calcFreePowerLevels(36, creeps), 5);
  assert.equal(calcFreePowerLevels(31, creeps), 0);
  assert.equal(calcFreePowerLevels(20, creeps), 0);
  assert.equal(calcFreePowerLevels(5, []), 5);
});

test('normalizePowerCreep derives all 4 statuses and handles both power formats', () => {
  const now = 1_700_000_000_000;

  const spawned = normalizePowerCreep(
    {
      _id: 'pc1',
      name: 'Op_1',
      level: 10,
      shard: 'shard0',
      room: 'W1N1',
      store: {ops: 250},
      powers: {'1': {level: 3, cooldown: 20}, '2': 2},
    },
    now,
  );
  assert.equal(spawned.status, 'spawned');
  assert.equal(spawned.ops, 250);
  assert.equal(spawned.powers['1']?.level, 3);
  assert.equal(spawned.powers['1']?.cooldown, 20);
  assert.equal(spawned.powers['2']?.level, 2);

  const deleting = normalizePowerCreep(
    {
      _id: 'pc2',
      name: 'Op_2',
      level: 3,
      shard: null,
      deleteTime: now + 3600_000,
      spawnCooldownTime: now + 7200_000,
    },
    now,
  );
  assert.equal(deleting.status, 'deleting');

  const cooldown = normalizePowerCreep(
    {
      _id: 'pc3',
      name: 'Op_3',
      level: 2,
      shard: null,
      deleteTime: null,
      spawnCooldownTime: now + 1800_000,
    },
    now,
  );
  assert.equal(cooldown.status, 'cooldown');

  const unspawned = normalizePowerCreep(
    {
      _id: 'pc4',
      name: 'Op_4',
      level: 0,
      shard: null,
      spawnCooldownTime: now - 1000,
    },
    now,
  );
  assert.equal(unspawned.status, 'unspawned');
});

test('canUpgradePowerSkill enforces level gates, max skill level, max creep level, and free GPL', () => {
  // Lv.0 can learn PWR_GENERATE_OPS (id=1, req Lv.0) but not Lv.2 (req Lv.2) or PWR_REGEN_SOURCE (id=13, req Lv.10)
  assert.deepEqual(canUpgradePowerSkill({level: 0, powers: {}}, 1, 2), {ok: true, nextLevel: 1});
  assert.equal(canUpgradePowerSkill({level: 0, powers: {'1': {level: 1}}}, 1, 2).ok, false);
  assert.equal(canUpgradePowerSkill({level: 2, powers: {'1': {level: 1}}}, 1, 2).ok, true);
  assert.equal(canUpgradePowerSkill({level: 9, powers: {}}, 13, 2).ok, false);
  assert.equal(canUpgradePowerSkill({level: 10, powers: {}}, 13, 2).ok, true);

  // No free GPL points
  assert.equal(canUpgradePowerSkill({level: 10, powers: {}}, 13, 0).ok, false);

  // Skill already max Lv.5
  assert.equal(canUpgradePowerSkill({level: 24, powers: {'1': {level: 5}}}, 1, 3).ok, false);

  // Creep already max Lv.25
  assert.equal(canUpgradePowerSkill({level: 25, powers: {'2': {level: 2}}}, 2, 3).ok, false);

  // Unknown power ID
  assert.equal(canUpgradePowerSkill({level: 10, powers: {}}, 999, 3).ok, false);
});

test('buildUpgradePowersPayload preserves existing powers without downgrade and increments target', () => {
  const payload = buildUpgradePowersPayload(
    {
      powers: {
        '1': {level: 3, cooldown: 10},
        '6': {level: 2},
      },
    },
    2,
  );
  assert.deepEqual(payload, {'1': 3, '6': 2, '2': 1});

  const payload2 = buildUpgradePowersPayload(
    {
      powers: {
        '1': {level: 3},
        '6': {level: 2},
      },
    },
    1,
  );
  assert.deepEqual(payload2, {'1': 4, '6': 2});
});

test('validatePowerCreepName validates empty, length, duplicate, and rename ignoreId', () => {
  const existing = [
    {id: '1', name: 'Op_Alpha'},
    {id: '2', name: 'Op_Beta'},
  ];

  assert.equal(validatePowerCreepName('   ', existing).ok, false);
  assert.equal(validatePowerCreepName('a'.repeat(51), existing).ok, false);
  assert.equal(validatePowerCreepName('op_alpha', existing).ok, false);
  assert.equal(validatePowerCreepName('Op_Alpha', existing, '1').ok, true);

  const valid = validatePowerCreepName('  Op_Gamma  ', existing);
  assert.equal(valid.ok, true);
  assert.equal(valid.value, 'Op_Gamma');
});

test('createDemoPowerCreeps provides 3 coherent demo operators', () => {
  const demo = createDemoPowerCreeps();
  assert.equal(demo.length, 3);
  assert.equal(demo[0].level, 15);
  assert.equal(demo[0].shard, 'shard0');
  assert.equal(demo[0].room, 'W1N1');
  assert.equal(demo[0].status, 'spawned');

  assert.equal(demo[1].level, 9);
  assert.equal(demo[1].shard, 'shard2');
  assert.equal(demo[1].room, 'E2S2');
  assert.equal(demo[1].status, 'spawned');

  assert.equal(demo[2].level, 4);
  assert.equal(demo[2].status, 'unspawned');

  for (const creep of demo) {
    const skillSum = Object.values(creep.powers).reduce((acc, s) => acc + s.level, 0);
    assert.equal(skillSum, creep.level);
  }
});
