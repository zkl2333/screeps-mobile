import test from 'node:test';
import assert from 'node:assert/strict';
import {computeWorldDataDelta, type SeamlessWorldSyncState} from '../seamless-world-sync.ts';
import {composeHeatMode, parseHeatMode, showClaimMask, showPowerMask, isSafeModeActive, resolveOwnerBadgeAlpha, shouldDrawBadgeBackdrop} from '../world-map-stats.ts';
import {
  createDemoWorldMapState, formatZoneRemainingDuration, getDisplayModeMeta, mergeMapRoomStat,
  normalizeMapStatsResponse, normalizeWorldMapPreferences, parseWorldSearch, pickRandomWorldRoom,
} from '../world-map.ts';

test('status survives partial stats and explicit deactivation wins', () => {
  const read = (fields: object) => normalizeMapStatsResponse({stats: {W1N1: fields}}, 'shard0').rooms.W1N1;
  for (const safeMode of [true, 45678, 1900000000000]) {
    const room = mergeMapRoomStat(read({safeMode, powerEnabled: true}), read({energyHarvested8: [{value: 45}]}));
    assert.equal(room.safeMode, true);
    assert.equal(room.safeModeUntil, safeMode === true ? null : safeMode);
    assert.equal(room.isPowerEnabled, true);
    assert.equal(room.metrics.energyHarvested8, 45);
    assert.equal(isSafeModeActive(room, 1900000000001), safeMode !== 1900000000000);
    const off = mergeMapRoomStat(room, read({safeMode: false, isPowerEnabled: false}));
    assert.equal(off.safeMode, false);
    assert.equal(off.safeModeUntil, null);
    assert.equal(off.isPowerEnabled, false);
  }
});

test('each metric and period round trips, merges and tracks its own maximum', () => {
  const demo = createDemoWorldMapState('shard0', ['W14N23', 'W15N22']);
  let cached;
  let value = 0;
  for (const metric of ['energyHarvested', 'energyControl', 'energyConstruction', 'energyCreeps', 'creepsProduced', 'creepsLost', 'powerProcessed', 'pvpDamage'] as const) {
    for (const period of [8, 180, 1440] as const) {
      const id = composeHeatMode(metric, period);
      assert.deepEqual(parseHeatMode(id), {metric, period, id: metric + period});
      assert.equal(getDisplayModeMeta(id).statName, id);
      const data = normalizeMapStatsResponse({stats: {W1N1: {[id]: [{value: ++value}]}, W1N2: {[id]: 0}}}, 'shard0', id);
      assert.equal(data.statsMax, value);
      cached = mergeMapRoomStat(cached, data.rooms.W1N1);
      assert.equal(cached.metrics[id], value);
      assert.equal(demo.statsMax[id], Math.max(...Object.values(demo.rooms).map(r => r.metrics[id]!)));
    }
  }
  assert.equal(Object.keys(cached!.metrics).length, 24);
  assert.equal(parseHeatMode('energyControl18'), undefined);
});

test('zone labels drop expired values and retain sub-hour precision', () => {
  const duration = (mins: number) => formatZoneRemainingDuration(60000 + mins * 60000, 60000, 'en');
  assert.equal(duration(4560), '3d 4h left');
  assert.equal(duration(60), '1h left');
  assert.equal(duration(59), '59m left');
  assert.equal(duration(0.1), '1m left');
  assert.equal(duration(0), '');
  assert.equal(duration(-1), '');
  assert.equal(formatZoneRemainingDuration(86400000, 0, 'zh-Hans'), '剩 1 天');
});

test('showClaimMask and showPowerMask distinguish mutual-exclusive highlight modes', () => {
  const defaults = normalizeWorldMapPreferences({});
  assert.equal(showClaimMask(defaults.highlightMode), false);
  assert.equal(showPowerMask(defaults.highlightMode), false);
  assert.equal(showClaimMask('claimable'), true);
  assert.equal(showPowerMask('claimable'), false);
  assert.equal(showClaimMask('power'), false);
  assert.equal(showPowerMask('power'), true);
});

test('search preserves player case and random jumps avoid current and inaccessible rooms', () => {
  assert.deepEqual(parseWorldSearch(' w0n1 '), {kind: 'room', query: 'W0N1'});
  assert.deepEqual(parseWorldSearch(' DemoCommander '), {kind: 'player', query: 'DemoCommander'});
  assert.equal(parseWorldSearch(' '), null);
  const rooms = normalizeMapStatsResponse({stats: {
    W0N0: {}, E0N0: {status: 'closed'}, W0S0: {status: 'out of borders'}, E0S0: {},
  }}, 'shard0').rooms;
  const size = {width: 2, height: 2};
  assert.equal(pickRandomWorldRoom(rooms, size, 'W0N0', () => 0), 'E0S0');
  assert.equal(pickRandomWorldRoom({}, size, 'W0N0', () => 0), 'E0N0');
});

test('safe mode uses shard ticks only with a clock and expires at its deadline', () => {
  const clock = {tick: 150, sampledAt: 2000000, tickMs: 3000};
  const room = {safeMode: true, safeModeUntil: 160};
  assert.equal(isSafeModeActive(room, 2029999, clock), true);
  assert.equal(isSafeModeActive(room, 2030000, clock), false);
  assert.equal(isSafeModeActive(room, 2030000), true);
});

test('world data delta emits when only compactStyle or shardClock changes', () => {
  const base: SeamlessWorldSyncState = {
    shard: 'shard0',
    bounds: {minWx: -1, maxWx: 1, minWy: -1, maxWy: 1, width: 3, height: 3},
    displayMode: 'owner0',
    compactStyle: 'en',
    shardClock: null,
    statsMax: {},
    selectedRoomName: null,
    currentUserId: null,
    tileBaseUrl: null,
    isDark: true,
    roomsByKey: {},
    terrainsByKey: {},
    roomMap2ByKey: {},
    usersById: {},
    badgesByUsername: {},
  };
  const nextStyle: SeamlessWorldSyncState = {...base, compactStyle: 'zh'};
  assert.deepEqual(computeWorldDataDelta(base, nextStyle), {compactStyle: 'zh'});

  const clock = {tick: 150, tickMs: 3000, sampledAt: 2000000};
  const withClock: SeamlessWorldSyncState = {...nextStyle, shardClock: clock};
  assert.deepEqual(computeWorldDataDelta(nextStyle, withClock), {shardClock: clock});
  assert.equal(computeWorldDataDelta(withClock, {...withClock, shardClock: {...clock}}), null);

  const withDpr: SeamlessWorldSyncState = {...withClock, maxDpr: 2};
  assert.deepEqual(computeWorldDataDelta(withClock, withDpr), {maxDpr: 2});
  assert.deepEqual(computeWorldDataDelta(withDpr, {...withDpr, maxDpr: 3}), {maxDpr: 3});
  assert.equal(computeWorldDataDelta(withDpr, {...withDpr}), null);

  const terminalRoom = normalizeMapStatsResponse(
    {stats: {W0N0: {terminalNode: {active: false, hits: 1_240_000, hitsMax: 2_000_000}}}},
    'shard0',
    'terminal0',
  ).rooms.W0N0;
  const withTerminal: SeamlessWorldSyncState = {
    ...withDpr,
    displayMode: 'terminal0',
    roomsByKey: {'shard0:W0N0': terminalRoom},
  };
  const termDelta = computeWorldDataDelta(withDpr, withTerminal);
  assert.equal(termDelta?.displayMode, 'terminal0');
  assert.deepEqual(termDelta?.rooms?.W0N0?.terminalNode, {
    active: false,
    hits: 1_240_000,
    hitsMax: 2_000_000,
  });

  const healedRoom = mergeMapRoomStat(
    terminalRoom,
    normalizeMapStatsResponse(
      {stats: {W0N0: {terminalNode: {active: true, hits: 2_000_000, hitsMax: 2_000_000}}}},
      'shard0',
      'terminal0',
    ).rooms.W0N0,
  );
  const healedDelta = computeWorldDataDelta(withTerminal, {
    ...withTerminal,
    roomsByKey: {'shard0:W0N0': healedRoom},
  });
  assert.deepEqual(healedDelta?.rooms?.W0N0?.terminalNode, {
    active: true,
    hits: 2_000_000,
    hitsMax: 2_000_000,
  });
});

test('reserved badges draw a single translucent image while opaque and fallback badges retain their backing', () => {
  const reserved = resolveOwnerBadgeAlpha(true);
  const claimed = resolveOwnerBadgeAlpha(false);
  assert.equal(reserved, 0.5);
  assert.equal(claimed, 1);
  assert.equal(shouldDrawBadgeBackdrop(reserved, true), false);
  assert.equal(shouldDrawBadgeBackdrop(claimed, true), true);
  assert.equal(shouldDrawBadgeBackdrop(reserved, false), true);
  assert.equal(shouldDrawBadgeBackdrop(claimed, false), true);
});
