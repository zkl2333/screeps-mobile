import test from 'node:test';
import assert from 'node:assert/strict';

import {buildEmpireAlerts} from '../alerts.ts';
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
