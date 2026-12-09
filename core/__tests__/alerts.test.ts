import test from 'node:test';
import assert from 'node:assert/strict';

import {buildEmpireAlerts, compareEmpireAlerts, type EmpireAlert} from '../alerts.ts';
import {createPlaceholderRoomSummary} from '../overview.ts';

test('buildEmpireAlerts returns empty array when no threats exist', () => {
  const room = {
    ...createPlaceholderRoomSummary('W14N23', 'shard0'),
    towerCount: 4,
    towerMinEnergy: 900,
  };
  const alerts = buildEmpireAlerts({
    rooms: [room],
    shardTimes: {shard0: 100_000},
    nukes: {shard0: [{room: 'E99S99', landTime: 120_000}]}, // unowned room ignored
    pvp: {shard0: {rooms: [{_id: 'E99S99', lastPvpTime: 99_990}]}},
  });
  assert.equal(alerts.length, 0);
});

test('buildEmpireAlerts matches nukes, pvp, hostiles, safeMode, and lowTower and sorts by severity', () => {
  const roomA = {
    ...createPlaceholderRoomSummary('W14N23', 'shard0'),
    towerCount: 3,
    towerMinEnergy: 200, // low tower (< 300)
    safeMode: 4_500,
  };
  const roomB = {
    ...createPlaceholderRoomSummary('W8S4', 'shard2'),
    hostileCreeps: 2,
    towerCount: 2,
    towerMinEnergy: 800,
  };

  const alerts = buildEmpireAlerts({
    rooms: [roomA, roomB],
    shardTimes: {shard0: 100_000, shard2: 50_000},
    nukes: {
      shard2: [
        {
          room: 'W8S4',
          landTime: 62_000,
          launchRoomName: 'W12S9',
        },
      ],
    },
    pvp: {
      shard0: {
        rooms: [{_id: 'W14N23', lastPvpTime: 99_980}],
      },
    },
  });

  // Expected: critical (nuke on W8S4, hostile on W8S4), then warnings (lowTower, pvp, safeMode on W14N23)
  assert.equal(alerts.length, 5);
  assert.equal(alerts[0].category, 'nuke');
  assert.equal(alerts[0].severity, 'critical');
  assert.equal(alerts[0].remainingTicks, 12_000);
  assert.ok(alerts[0].detail.includes('W12S9'));

  assert.equal(alerts[1].category, 'hostile');
  assert.equal(alerts[1].severity, 'critical');

  const warnings = alerts.slice(2);
  assert.ok(warnings.every(a => a.severity === 'warning'));
  assert.deepEqual(
    warnings.map(w => w.category).sort(),
    ['lowTower', 'pvp', 'safeMode'],
  );
});

test('compareEmpireAlerts satisfies strict weak ordering when mixing alerts with and without remainingTicks', () => {
  const mk = (partial: Partial<EmpireAlert> & Pick<EmpireAlert, 'id' | 'roomName'>): EmpireAlert => ({
    severity: 'warning',
    category: 'pvp',
    shard: 'shard0',
    title: partial.roomName,
    detail: partial.roomName,
    ...partial,
  });

  // Intentionally choose roomNames that previously broke strict weak ordering:
  // 'W9N1' (ticks: 100), 'E1N1' (ticks: undefined), 'W1N1' (ticks: 500), 'W5N1' (ticks: null)
  const items: EmpireAlert[] = [
    mk({id: 'pvp:shard0:E1N1', roomName: 'E1N1', category: 'pvp'}),
    mk({id: 'safeMode:shard0:W9N1', roomName: 'W9N1', category: 'safeMode', remainingTicks: 100}),
    mk({id: 'lowTower:shard0:W5N1', roomName: 'W5N1', category: 'lowTower', remainingTicks: null}),
    mk({id: 'safeMode:shard0:W1N1', roomName: 'W1N1', category: 'safeMode', remainingTicks: 500}),
    mk({id: 'pvp:shard0:W5N1', roomName: 'W5N1', category: 'pvp'}),
  ];

  const expectedOrder = [
    'safeMode:shard0:W9N1', // 100 ticks
    'safeMode:shard0:W1N1', // 500 ticks
    'pvp:shard0:E1N1', // Infinity, E1N1
    'lowTower:shard0:W5N1', // Infinity, W5N1, id lowTower < pvp
    'pvp:shard0:W5N1', // Infinity, W5N1
  ];

  assert.deepEqual(
    [...items].sort(compareEmpireAlerts).map(a => a.id),
    expectedOrder,
  );
  assert.deepEqual(
    [...items].reverse().sort(compareEmpireAlerts).map(a => a.id),
    expectedOrder,
  );
  // Rotate array across every offset to confirm permutation invariance
  for (let offset = 0; offset < items.length; offset += 1) {
    const rotated = [...items.slice(offset), ...items.slice(0, offset)];
    assert.deepEqual(
      rotated.sort(compareEmpireAlerts).map(a => a.id),
      expectedOrder,
    );
  }
});

test('buildEmpireAlerts deterministically orders mixed finite and missing remainingTicks warnings', () => {
  const roomW9 = {
    ...createPlaceholderRoomSummary('W9N1', 'shard0'),
    safeMode: 2_000,
    towerCount: 2,
    towerMinEnergy: 800,
  };
  const roomE1 = {
    ...createPlaceholderRoomSummary('E1N1', 'shard0'),
    towerCount: 2,
    towerMinEnergy: 100, // lowTower without remainingTicks
  };
  const roomW1 = {
    ...createPlaceholderRoomSummary('W1N1', 'shard0'),
    safeMode: 400,
    towerCount: 2,
    towerMinEnergy: 800,
  };

  const alertsForward = buildEmpireAlerts({
    rooms: [roomE1, roomW9, roomW1],
    shardTimes: {shard0: 100_000},
  });
  const alertsReverse = buildEmpireAlerts({
    rooms: [roomW1, roomW9, roomE1],
    shardTimes: {shard0: 100_000},
  });

  const expectedIds = [
    'safeMode:shard0:W1N1',
    'safeMode:shard0:W9N1',
    'lowTower:shard0:E1N1',
  ];
  assert.deepEqual(alertsForward.map(a => a.id), expectedIds);
  assert.deepEqual(alertsReverse.map(a => a.id), expectedIds);
});
