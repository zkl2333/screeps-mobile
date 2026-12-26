import assert from 'node:assert/strict';
import test from 'node:test';

import type {LiveRoomObject} from '../live-room-state.ts';
import {computeRoomCombatNumbers} from '../room-combat-numbers.ts';

function makeCreep(overrides: Partial<LiveRoomObject> & {_id: string; x: number; y: number}): LiveRoomObject {
  return {
    type: 'creep',
    user: 'u1',
    hits: 1000,
    hitsMax: 1000,
    body: [{type: 'move', hits: 100}],
    ...overrides,
  };
}

function makeStructure(
  overrides: Partial<LiveRoomObject> & {_id: string; type: string; x: number; y: number},
): LiveRoomObject {
  return {
    hits: 5000,
    hitsMax: 5000,
    ...overrides,
  };
}

test('computeRoomCombatNumbers strictly requires consecutive ticks (currTick - prevTick === 1)', () => {
  const prev = {c1: makeCreep({_id: 'c1', x: 10, y: 10, hits: 1000})};
  const curr = {c1: makeCreep({_id: 'c1', x: 10, y: 10, hits: 700})};

  assert.deepEqual(computeRoomCombatNumbers({prevObjects: prev, currObjects: curr, prevTick: null, currTick: 100}), []);
  assert.deepEqual(computeRoomCombatNumbers({prevObjects: prev, currObjects: curr, prevTick: 99, currTick: null}), []);
  assert.deepEqual(computeRoomCombatNumbers({prevObjects: prev, currObjects: curr, prevTick: 98, currTick: 100}), []);
  assert.deepEqual(computeRoomCombatNumbers({prevObjects: prev, currObjects: curr, prevTick: 100, currTick: 100}), []);
  assert.deepEqual(computeRoomCombatNumbers({prevObjects: prev, currObjects: curr, prevTick: 101, currTick: 100}), []);
  assert.deepEqual(computeRoomCombatNumbers({prevObjects: null, currObjects: curr, prevTick: 99, currTick: 100}), []);
  assert.deepEqual(computeRoomCombatNumbers({prevObjects: prev, currObjects: undefined, prevTick: 99, currTick: 100}), []);

  // Works for valid consecutive ticks with both Record and Array inputs
  const fromRecord = computeRoomCombatNumbers({prevObjects: prev, currObjects: curr, prevTick: 99, currTick: 100});
  const fromArray = computeRoomCombatNumbers({
    prevObjects: Object.values(prev),
    currObjects: Object.values(curr),
    prevTick: 99,
    currTick: 100,
  });
  assert.deepEqual(fromRecord, [{id: 'c1:dmg', x: 10, y: 10, kind: 'damage', amount: -300, slot: 0}]);
  assert.deepEqual(fromArray, fromRecord);
});

test('computeRoomCombatNumbers reports net damage and net heal for creeps and powerCreeps', () => {
  const prev = {
    c1: makeCreep({_id: 'c1', x: 10, y: 10, hits: 800}),
    c2: makeCreep({_id: 'c2', x: 12, y: 10, hits: 500}),
    pc1: {
      _id: 'pc1',
      type: 'powerCreep',
      user: 'u1',
      x: 14,
      y: 10,
      hits: 1000,
      hitsMax: 1000,
    } satisfies LiveRoomObject,
  };
  const curr = {
    // Moved while taking net damage -> anchored at curr position
    c1: makeCreep({_id: 'c1', x: 11, y: 10, hits: 716}),
    c2: makeCreep({_id: 'c2', x: 12, y: 10, hits: 620}),
    pc1: {
      _id: 'pc1',
      type: 'powerCreep',
      user: 'u1',
      x: 14,
      y: 10,
      hits: 940,
      hitsMax: 1000,
    } satisfies LiveRoomObject,
  };

  assert.deepEqual(
    computeRoomCombatNumbers({prevObjects: prev, currObjects: curr, prevTick: 10, currTick: 11}),
    [
      {id: 'c1:dmg', x: 11, y: 10, kind: 'damage', amount: -84, slot: 0},
      {id: 'c2:heal', x: 12, y: 10, kind: 'heal', amount: 120, slot: 0},
      {id: 'pc1:dmg', x: 14, y: 10, kind: 'damage', amount: -60, slot: 0},
    ],
  );
});

test('computeRoomCombatNumbers suppresses idle full-HP self-heal but shows tanked heal with boosts', () => {
  const makeHealerBody = () => [
    {type: 'heal', hits: 100}, // 12 melee / 4 ranged
    {type: 'heal', hits: 100, boost: 'LO'}, // 24 / 8
    {type: 'heal', hits: 100, boost: 'LHO2'}, // 36 / 12
    {type: 'heal', hits: 100, boost: 'XLHO2'}, // 48 / 16
    {type: 'heal', hits: 0, boost: 'XLHO2'}, // destroyed -> ignored
  ];

  // Expected melee heal: 12 + 24 + 36 + 48 = 120
  // Expected ranged heal: 4 + 8 + 12 + 16 = 40
  const prev = {
    idleTank: makeCreep({_id: 'idleTank', x: 10, y: 10, hits: 1000, body: makeHealerBody()}),
    meleeTank: makeCreep({_id: 'meleeTank', x: 20, y: 20, hits: 1000, body: makeHealerBody()}),
    rangedHealer: makeCreep({_id: 'rangedHealer', x: 22, y: 20, hits: 1000, body: makeHealerBody()}),
    attacker: makeCreep({_id: 'attacker', user: 'u2', x: 21, y: 20, hits: 1000}),
  };
  const curr = {
    // Full HP self-heal with NO incoming attack -> must be suppressed
    idleTank: makeCreep({
      _id: 'idleTank',
      x: 10,
      y: 10,
      hits: 1000,
      body: makeHealerBody(),
      actionLog: {heal: {x: 10, y: 10}},
    }),
    // Full HP meleeTank moved after combat; self-heal (120) + rangedHeal (40) = 160 while attacked at prev (20,20)
    meleeTank: makeCreep({
      _id: 'meleeTank',
      x: 20,
      y: 19,
      hits: 1000,
      // Even if body lost heal parts in curr, prev.body determines intent power!
      body: [{type: 'heal', hits: 0, boost: 'XLHO2'}],
      actionLog: {heal: {x: 20, y: 20}},
    }),
    rangedHealer: makeCreep({
      _id: 'rangedHealer',
      x: 22,
      y: 20,
      hits: 1000,
      body: makeHealerBody(),
      actionLog: {rangedHeal: {x: 20, y: 20}},
    }),
    attacker: makeCreep({
      _id: 'attacker',
      user: 'u2',
      x: 21,
      y: 20,
      hits: 1000,
      actionLog: {attack: {x: 20, y: 20}},
    }),
  };

  assert.deepEqual(
    computeRoomCombatNumbers({prevObjects: prev, currObjects: curr, prevTick: 50, currTick: 51}),
    [{id: 'meleeTank:heal', x: 20, y: 19, kind: 'heal', amount: 160, slot: 0}],
  );
});

test('computeRoomCombatNumbers calculates tower heal falloff and Operate/Disrupt multipliers', () => {
  const prev = {
    tFull: makeStructure({
      _id: 'tFull',
      type: 'tower',
      user: 'u1',
      x: 10,
      y: 10,
      effects: [{power: 14, level: 2, endTime: 120}], // PWR_OPERATE_TOWER lvl 2 -> x1.2
    }),
    tMid: makeStructure({
      _id: 'tMid',
      type: 'tower',
      user: 'u1',
      x: 10,
      y: 10,
      effects: [{power: 13, level: 1, endTime: 120}], // PWR_DISRUPT_TOWER lvl 1 -> x0.9
    }),
    tFar: makeStructure({
      _id: 'tFar',
      type: 'tower',
      user: 'u1',
      x: 0,
      y: 0,
      // no effects field -> x1
    }),
    tExpired: makeStructure({
      _id: 'tExpired',
      type: 'tower',
      user: 'u1',
      x: 10,
      y: 10,
      effects: [{power: 14, level: 5, endTime: 99}], // expired before tick 101 -> ignored
    }),
    sp1: makeStructure({
      _id: 'sp1',
      type: 'spawn',
      user: 'u1',
      x: 14,
      y: 10,
    }),
    cFull: makeCreep({_id: 'cFull', user: 'u1', x: 15, y: 10, hits: 1000}), // dist 5 from (10,10) -> 400*1.2 = 480
    cMid: makeCreep({_id: 'cMid', user: 'u1', x: 20, y: 10, hits: 1000}), // dist 10 -> 300*0.9 = 270
    cFar: makeCreep({_id: 'cFar', user: 'u1', x: 25, y: 25, hits: 1000}), // dist 25 -> 100*1 = 100
    cExp: makeCreep({_id: 'cExp', user: 'u1', x: 12, y: 10, hits: 1000}), // dist 2 -> 400*1 = 400
    enemy: makeCreep({_id: 'enemy', user: 'u2', x: 16, y: 10, hits: 1000}),
  };

  const curr = {
    tFull: {...prev.tFull, actionLog: {heal: {x: 15, y: 10}}},
    tMid: {...prev.tMid, actionLog: {heal: {x: 20, y: 10}}},
    tFar: {...prev.tFar, actionLog: {heal: {x: 25, y: 25}}},
    tExpired: {...prev.tExpired, actionLog: {heal: {x: 12, y: 10}}},
    // Spawn heal / renewCreep must be ignored
    sp1: {...prev.sp1, actionLog: {healed: {x: 15, y: 10}, heal: {x: 15, y: 10}}},
    cFull: {...prev.cFull},
    cMid: {...prev.cMid},
    cFar: {...prev.cFar},
    cExp: {...prev.cExp},
    enemy: {
      ...prev.enemy,
      actionLog: {
        rangedAttack: {x: 15, y: 10},
        rangedMassAttack: {x: 16, y: 10},
      },
    },
    attackerFar: makeCreep({
      _id: 'attackerFar',
      user: 'u2',
      x: 25,
      y: 26,
      hits: 1000,
      actionLog: {attack: {x: 25, y: 25}},
    }),
    attackerMid: makeCreep({
      _id: 'attackerMid',
      user: 'u2',
      x: 20,
      y: 11,
      hits: 1000,
      actionLog: {attack: {x: 20, y: 10}},
    }),
    attackerExp: makeCreep({
      _id: 'attackerExp',
      user: 'u2',
      x: 12,
      y: 11,
      hits: 1000,
      actionLog: {attack: {x: 12, y: 10}},
    }),
  };

  assert.deepEqual(
    computeRoomCombatNumbers({prevObjects: prev, currObjects: curr, prevTick: 100, currTick: 101}),
    [
      {id: 'cExp:heal', x: 12, y: 10, kind: 'heal', amount: 400, slot: 0},
      {id: 'cFull:heal', x: 15, y: 10, kind: 'heal', amount: 480, slot: 0},
      {id: 'cMid:heal', x: 20, y: 10, kind: 'heal', amount: 270, slot: 0},
      {id: 'cFar:heal', x: 25, y: 25, kind: 'heal', amount: 100, slot: 0},
    ],
  );
});

test('computeRoomCombatNumbers suppresses natural decay and routine repairs but shows attacked/dismantled structures', () => {
  const prev = {
    roadDecay: makeStructure({_id: 'roadDecay', type: 'road', x: 5, y: 5, hits: 5000}),
    containerDecay: makeStructure({_id: 'containerDecay', type: 'container', x: 6, y: 5, hits: 250000}),
    rampartDecay: makeStructure({_id: 'rampartDecay', type: 'rampart', user: 'u1', x: 7, y: 5, hits: 100000}),
    wallRepaired: makeStructure({_id: 'wallRepaired', type: 'constructedWall', x: 8, y: 5, hits: 100000}),
    wallDismantled: makeStructure({_id: 'wallDismantled', type: 'constructedWall', x: 10, y: 5, hits: 5000}),
    rampartDestroyed: makeStructure({_id: 'rampartDestroyed', type: 'rampart', user: 'u1', x: 12, y: 5, hits: 400}),
    worker: makeCreep({_id: 'worker', user: 'u1', x: 8, y: 6, hits: 100}),
    dismantler: makeCreep({_id: 'dismantler', user: 'u2', x: 10, y: 6, hits: 100}),
    raider: makeCreep({_id: 'raider', user: 'u2', x: 12, y: 6, hits: 100}),
  };

  const curr = {
    roadDecay: {...prev.roadDecay, hits: 4900},
    containerDecay: {...prev.containerDecay, hits: 245000},
    rampartDecay: {...prev.rampartDecay, hits: 99700},
    wallRepaired: {...prev.wallRepaired, hits: 100500},
    wallDismantled: {...prev.wallDismantled, hits: 4750},
    // rampartDestroyed removed from curr -> destroyed by raider
    worker: {...prev.worker, actionLog: {repair: {x: 8, y: 5}}},
    dismantler: {...prev.dismantler, actionLog: {dismantle: {x: 10, y: 5}}},
    raider: {...prev.raider, actionLog: {attack: {x: 12, y: 5}}},
  };

  assert.deepEqual(
    computeRoomCombatNumbers({prevObjects: prev, currObjects: curr, prevTick: 1, currTick: 2}),
    [
      {id: 'wallDismantled:sdmg', x: 10, y: 5, kind: 'structureDamage', amount: -250, slot: 0},
      {id: 'rampartDestroyed:sdestroy', x: 12, y: 5, kind: 'structureDamage', amount: -400, slot: 0},
    ],
  );
});

test('computeRoomCombatNumbers conservatively attributes kills and supports rangedMassAttack', () => {
  const prev = {
    ttlDead: makeCreep({_id: 'ttlDead', user: 'u1', x: 5, y: 5, hits: 500}),
    exited: makeCreep({_id: 'exited', user: 'u1', x: 0, y: 20, hits: 400}),
    killedByTower: makeCreep({_id: 'killedByTower', user: 'u2', x: 10, y: 10, hits: 320}),
    killedByRma: makeCreep({_id: 'killedByRma', user: 'u2', x: 23, y: 20, hits: 150}),
    farFriend: makeCreep({_id: 'farFriend', user: 'u1', x: 21, y: 20, hits: 500}), // friendly -> never hit by RMA
    shooter: makeCreep({_id: 'shooter', user: 'u1', x: 20, y: 20, hits: 800}),
    tower: makeStructure({_id: 'tower', type: 'tower', user: 'u1', x: 10, y: 12}),
  };

  const curr = {
    // ttlDead, exited, killedByTower, killedByRma, farFriend all vanished from curr
    // Only killedByTower and killedByRma had incoming attacks matching their prev positions!
    shooter: {...prev.shooter, x: 19, y: 20, actionLog: {rangedMassAttack: {x: 20, y: 20}}},
    tower: {...prev.tower, actionLog: {attack: {x: 10, y: 10}}},
  };

  assert.deepEqual(
    computeRoomCombatNumbers({prevObjects: prev, currObjects: curr, prevTick: 200, currTick: 201}),
    [
      {id: 'killedByTower:kill', x: 10, y: 10, kind: 'damage', amount: -320, slot: 0, isKill: true},
      {id: 'killedByRma:kill', x: 23, y: 20, kind: 'damage', amount: -150, slot: 0, isKill: true},
    ],
  );
});

test('computeRoomCombatNumbers assigns ascending slots when creep and rampart share a tile', () => {
  const prev = {
    defender: makeCreep({_id: 'defender', user: 'u1', x: 15, y: 15, hits: 1000}),
    rampart: makeStructure({_id: 'rampart', type: 'rampart', user: 'u1', x: 15, y: 15, hits: 5000}),
    attacker: makeCreep({_id: 'attacker', user: 'u2', x: 16, y: 15, hits: 1000}),
  };
  const curr = {
    defender: {...prev.defender, hits: 900},
    rampart: {...prev.rampart, hits: 4700},
    attacker: {...prev.attacker, actionLog: {attack: {x: 15, y: 15}}},
  };

  assert.deepEqual(
    computeRoomCombatNumbers({prevObjects: prev, currObjects: curr, prevTick: 30, currTick: 31}),
    [
      {id: 'defender:dmg', x: 15, y: 15, kind: 'damage', amount: -100, slot: 0},
      {id: 'rampart:sdmg', x: 15, y: 15, kind: 'structureDamage', amount: -300, slot: 1},
    ],
  );
});
