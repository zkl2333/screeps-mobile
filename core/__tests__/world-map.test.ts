import test from 'node:test';
import assert from 'node:assert/strict';

import {getActiveLocale, setActiveLocale} from '../i18n/index.ts';
import {createDemoLiveRoomSession} from '../live-room-demo.ts';

import {
  BASE_TILE_PX,
  buildCustomWorldBoundsProbeGrid,
  buildCustomWorldBoundsRefinementRooms,
  chunkRoomNames,
  classifyRoomSector,
  computeCameraToCenterRoom,
  computeFixedWorldTransform,
  computeVisibleRoomWindow,
  computeWorldBoundsFromRooms,
  expandWorldBoundsToIncludeRooms,
  formatRoomName,
  getWorldBoundsFromSize,
  isCenterNineRoom,
  isCenterRoom,
  isHighwayRoom,
  isSourceKeeperRoom,
  parseRoomName,
  screenPointToRoomCoords,
} from '../world-coords.ts';
import {
  buildOfficialMapTileUrl,
  createDemoWorldMapState,
  DEFAULT_WORLD_MAP_PREFERENCES,
  formatWorldRoomTerminalNodeStatus,
  getDisplayModeMeta,
  getMineralColor,
  getPlayerColor,
  getWorldMapDisplayModes,
  isRoomClaimable,
  mergeMapRoomStat,
  normalizeMapStatsResponse,
  normalizeWorldMapDisplayMode,
  normalizeWorldMapPreferences,
  partitionWorldMapDisplayModes,
  shouldMarkMissingStatsAsOutOfBorders,
} from '../world-map.ts';
import {
  heatMetrics,
  heatPeriods,
  parseHeatMode,
  parseSignDatetime,
  resolveSignTimestampMs,
} from '../world-map-stats.ts';

test('map layer groups cover every mode once and preserve input order', () => {
  const modes = getWorldMapDisplayModes();
  const {base, heat} = partitionWorldMapDisplayModes(modes);
  assert.deepEqual(base.map(item => item.id), ['none', 'owner0', 'minerals0', 'terminal0']);
  assert.equal(heat.length, 24);
  assert.equal(Object.keys(heatMetrics)[0], 'pvpDamage');
  assert.equal(heat[0]?.id, 'pvpDamage8');
  const ids = [...base, ...heat].map(item => item.id);
  assert.equal(new Set(ids).size, 28);
  assert.equal(ids.includes('claim0' as never), false);
  assert.equal(ids.includes('power0' as never), false);
  assert.deepEqual(ids.sort(), modes.map(item => item.id).sort());

  assert.deepEqual(partitionWorldMapDisplayModes([...modes].reverse()), {
    base: base.reverse(),
    heat: heat.reverse(),
  });
});

test('each map period keeps base group and eight distinct heat metrics with pvpDamage first', () => {
  const modes = getWorldMapDisplayModes();
  const all = partitionWorldMapDisplayModes(modes);
  for (const period of heatPeriods) {
    const filtered = modes.filter(({id}) => {
      const stat = parseHeatMode(id);
      return !stat || stat.period === period;
    });
    const {base, heat} = partitionWorldMapDisplayModes(filtered);
    assert.deepEqual(base, all.base);
    assert.equal(heat.length, 8);
    assert.equal(parseHeatMode(heat[0]?.id ?? '')?.metric, 'pvpDamage');
    assert.ok(heat.every(({id}) => parseHeatMode(id)?.period === period));
    assert.equal(new Set(heat.map(({id}) => parseHeatMode(id)?.metric)).size, 8);
  }
});

test('parseRoomName and formatRoomName handle quadrant zero boundaries without gaps', () => {
  const cases: Array<[string, number, number]> = [
    ['W1N1', -2, -2],
    ['W0N0', -1, -1],
    ['E0N0', 0, -1],
    ['W0S0', -1, 0],
    ['E0S0', 0, 0],
    ['E1S1', 1, 1],
    ['W14N23', -15, -24],
    ['E23S11', 23, 11],
    ['W8S4', -9, 4],
  ];

  for (const [name, expectedWx, expectedWy] of cases) {
    const parsed = parseRoomName(name);
    assert.ok(parsed, `Expected ${name} to parse`);
    assert.equal(parsed.wx, expectedWx);
    assert.equal(parsed.wy, expectedWy);
    assert.equal(formatRoomName(parsed.wx, parsed.wy), name);
  }

  // Case-insensitive & whitespace tolerant
  assert.equal(parseRoomName('  w0n0 ')?.roomName, 'W0N0');
  assert.equal(parseRoomName('invalid'), null);
  assert.equal(parseRoomName('W-1N0'), null);
});

test('world bounds, highway, center, and source keeper room classification', () => {
  const officialBounds = getWorldBoundsFromSize(122, 122);
  assert.deepEqual(officialBounds, {
    width: 122,
    height: 122,
    minWx: -61,
    maxWx: 60,
    minWy: -61,
    maxWy: 60,
  });
  assert.equal(formatRoomName(officialBounds.minWx, officialBounds.minWy), 'W60N60');
  assert.equal(formatRoomName(officialBounds.maxWx, officialBounds.maxWy), 'E60S60');

  const smallBounds = getWorldBoundsFromSize(22, 22);
  assert.equal(formatRoomName(smallBounds.minWx, smallBounds.minWy), 'W10N10');
  assert.equal(formatRoomName(smallBounds.maxWx, smallBounds.maxWy), 'E10S10');

  // Highways at x%10===0 or y%10===0 across all quadrants
  for (const room of ['W0N0', 'E0S0', 'W10N5', 'E20S3', 'W14N20']) {
    const p = parseRoomName(room)!;
    assert.equal(isHighwayRoom(p.wx, p.wy), true, `${room} should be highway`);
    assert.equal(classifyRoomSector(p.wx, p.wy), 'highway');
  }

  // Center portal rooms
  for (const room of ['W5N5', 'E5S5', 'W15N25', 'E25S15']) {
    const p = parseRoomName(room)!;
    assert.equal(isCenterRoom(p.wx, p.wy), true, `${room} should be center`);
    assert.equal(isSourceKeeperRoom(p.wx, p.wy), false);
    assert.equal(isCenterNineRoom(p.wx, p.wy), true);
    assert.equal(classifyRoomSector(p.wx, p.wy), 'center');
  }

  // Source keeper rooms surrounding center
  for (const room of ['W4N4', 'W6N6', 'E14S16', 'W16N24']) {
    const p = parseRoomName(room)!;
    assert.equal(isSourceKeeperRoom(p.wx, p.wy), true, `${room} should be SK`);
    assert.equal(isCenterRoom(p.wx, p.wy), false);
    assert.equal(isCenterNineRoom(p.wx, p.wy), true);
    assert.equal(classifyRoomSector(p.wx, p.wy), 'sk');
  }

  // Normal controller rooms
  const normal = parseRoomName('W14N23')!;
  assert.equal(classifyRoomSector(normal.wx, normal.wy), 'normal');
});

test('computeVisibleRoomWindow clips to world bounds, computes LOD, and round-trips screen taps', () => {
  const bounds = getWorldBoundsFromSize(122, 122);
  const viewport = {width: 400, height: 800};

  const detailCam = computeCameraToCenterRoom('W14N23', viewport, 100)!;
  const detailWin = computeVisibleRoomWindow(viewport, detailCam, bounds, 1);
  assert.equal(detailWin.lod, 'detail');
  assert.ok(detailWin.rooms.includes('W14N23'));
  assert.equal(detailWin.cols, detailWin.endWx - detailWin.startWx + 1);
  assert.equal(detailWin.rows, detailWin.endWy - detailWin.startWy + 1);
  assert.equal(detailWin.rooms.length, detailWin.cols * detailWin.rows);

  // Tapping exact center of viewport resolves back to W14N23
  const hit = screenPointToRoomCoords(viewport.width / 2, viewport.height / 2, detailCam, bounds);
  assert.equal(hit?.roomName, 'W14N23');

  // Standard and overview LOD thresholds
  const standardCam = computeCameraToCenterRoom('W14N23', viewport, 60)!;
  assert.equal(computeVisibleRoomWindow(viewport, standardCam, bounds, 1).lod, 'standard');

  const overviewCam = computeCameraToCenterRoom('W14N23', viewport, 32)!;
  assert.equal(computeVisibleRoomWindow(viewport, overviewCam, bounds, 1).lod, 'overview');

  // Clamping at extreme world corner (W60N60)
  const cornerCam = computeCameraToCenterRoom('W60N60', viewport, 80)!;
  const cornerWin = computeVisibleRoomWindow(viewport, cornerCam, bounds, 1);
  assert.equal(cornerWin.startWx, bounds.minWx);
  assert.equal(cornerWin.startWy, bounds.minWy);
});

test('chunkRoomNames deduplicates, validates, and respects 250-room batch limit', () => {
  const rooms: string[] = [];
  for (let i = 0; i < 520; i++) {
    rooms.push(`E${i % 60}S${Math.floor(i / 60)}`);
  }
  rooms.push('E0S0', 'invalid-room', '  e1s0 ');

  const chunks = chunkRoomNames(rooms, 250);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 250);
  assert.equal(chunks[1].length, 250);
  assert.equal(chunks[2].length, 20);
  assert.ok(chunks[0].includes('E0S0'));
  assert.ok(!chunks.flat().includes('invalid-room'));
});

test('computeFixedWorldTransform projects room coordinates to exact screen coordinates and round-trips with screenPointToRoomCoords', () => {
  const boundsList = [
    getWorldBoundsFromSize(122, 122),
    getWorldBoundsFromSize(62, 62),
    getWorldBoundsFromSize(22, 22),
  ];
  const cameras = [
    {tx: 180, ty: 320, scale: 88},
    {tx: -1240.5, ty: 912.25, scale: 24},
    {tx: 2150.75, ty: -1840.5, scale: 180},
    {tx: 0, ty: 0, scale: 100},
    {tx: -312.4, ty: -518.9, scale: 63.5},
  ];
  const sampleRooms = ['W0N0', 'E0S0', 'W14N23', 'E10S10', 'W10N10', 'E5N4'];

  for (const bounds of boundsList) {
    for (const camera of cameras) {
      const transform = computeFixedWorldTransform(camera, bounds, BASE_TILE_PX);
      assert.equal(transform.worldCols, bounds.maxWx - bounds.minWx + 1);
      assert.equal(transform.worldRows, bounds.maxWy - bounds.minWy + 1);
      assert.equal(transform.fixedWorldW, transform.worldCols * BASE_TILE_PX);
      assert.equal(transform.fixedWorldH, transform.worldRows * BASE_TILE_PX);

      const cx = transform.fixedWorldW / 2;
      const cy = transform.fixedWorldH / 2;

      for (const roomName of sampleRooms) {
        const parsed = parseRoomName(roomName)!;
        if (
          parsed.wx < bounds.minWx ||
          parsed.wx > bounds.maxWx ||
          parsed.wy < bounds.minWy ||
          parsed.wy > bounds.maxWy
        ) {
          continue;
        }

        // Apply RN default center-pivoted transform [{translateX}, {translateY}, {scale: ratio}]
        // to top-left corner (lx, ly) and center (lx + 0.5*B, ly + 0.5*B)
        const lx = (parsed.wx - bounds.minWx) * BASE_TILE_PX;
        const ly = (parsed.wy - bounds.minWy) * BASE_TILE_PX;

        const screenTopLeftX = cx + (lx - cx) * transform.ratio + transform.translateX;
        const screenTopLeftY = cy + (ly - cy) * transform.ratio + transform.translateY;
        const expectedTopLeftX = camera.tx + parsed.wx * camera.scale;
        const expectedTopLeftY = camera.ty + parsed.wy * camera.scale;

        assert.ok(
          Math.abs(screenTopLeftX - expectedTopLeftX) < 1e-6,
          `X mismatch for ${roomName}: got ${screenTopLeftX}, expected ${expectedTopLeftX}`,
        );
        assert.ok(
          Math.abs(screenTopLeftY - expectedTopLeftY) < 1e-6,
          `Y mismatch for ${roomName}: got ${screenTopLeftY}, expected ${expectedTopLeftY}`,
        );

        const screenCenterX =
          cx + (lx + BASE_TILE_PX * 0.5 - cx) * transform.ratio + transform.translateX;
        const screenCenterY =
          cy + (ly + BASE_TILE_PX * 0.5 - cy) * transform.ratio + transform.translateY;
        const hit = screenPointToRoomCoords(screenCenterX, screenCenterY, camera, bounds);
        assert.equal(hit?.roomName, roomName);
        assert.equal(hit?.wx, parsed.wx);
        assert.equal(hit?.wy, parsed.wy);
      }
    }
  }
});

test('buildOfficialMapTileUrl resolves official CloudFront, dynamic season S3, and blocks stale season fallback', () => {
  const season12MapUrl = 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/';
  assert.equal(
    buildOfficialMapTileUrl('https://screeps.com', 'shard0', 'W14N23'),
    'https://d3os7yery2usni.cloudfront.net/map/shard0/W14N23.png',
  );
  assert.equal(
    buildOfficialMapTileUrl('https://screeps.com/api', 'shard3', 'e2s4'),
    'https://d3os7yery2usni.cloudfront.net/map/shard3/E2S4.png',
  );
  assert.equal(
    buildOfficialMapTileUrl('https://screeps.com', 'shardX', 'E47N32'),
    'https://d3os7yery2usni.cloudfront.net/map/shardX/E47N32.png',
  );
  assert.equal(
    buildOfficialMapTileUrl('https://screeps.com/api', ' shardX ', ' e47n32 '),
    'https://d3os7yery2usni.cloudfront.net/map/shardX/E47N32.png',
  );
  // Season server MUST NOT fall back to stale 2023 CloudFront shardSeason tiles
  assert.equal(buildOfficialMapTileUrl('https://screeps.com/season', 'shardSeason', 'W19N24'), null);
  assert.equal(buildOfficialMapTileUrl('https://screeps.com/season/api', 'shardSeason', 'w1n1'), null);
  assert.equal(buildOfficialMapTileUrl('https://screeps.com', 'shardSeason', 'W19N24'), null);
  // Once /api/version map-url-replace arrives, seasonal server uses the dynamic S3 URL
  assert.equal(
    buildOfficialMapTileUrl('https://screeps.com/season', 'shardSeason', 'W19N24', season12MapUrl),
    'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/shardSeason/W19N24.png',
  );
  assert.equal(
    buildOfficialMapTileUrl('https://screeps.com/season/api', 'shardSeason', 'w1n1', season12MapUrl),
    'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/shardSeason/W1N1.png',
  );
  // Private servers with map-url-replace also benefit automatically
  assert.equal(
    buildOfficialMapTileUrl(
      'http://192.168.1.10:21025',
      'shard0',
      'W1N1',
      'http://192.168.1.10:21025/assets/map/',
    ),
    'http://192.168.1.10:21025/assets/map/shard0/W1N1.png',
  );
  assert.equal(buildOfficialMapTileUrl('https://screeps.com/season', 'shard0', 'W1N1', season12MapUrl), null);
  assert.equal(buildOfficialMapTileUrl('https://screeps.com/season', 'shard0', 'W1N1'), null);
  assert.equal(buildOfficialMapTileUrl('https://screeps.com/season', 'shardX', 'E47N32'), null);
  assert.equal(buildOfficialMapTileUrl('https://screeps.com/ptr', 'shard0', 'W1N1'), null);
  assert.equal(buildOfficialMapTileUrl('https://screeps.com/ptr', 'shardX', 'E47N32'), null);
  assert.equal(buildOfficialMapTileUrl('http://192.168.1.10:21025', 'shard0', 'W1N1'), null);
  assert.equal(buildOfficialMapTileUrl('http://192.168.1.10:21025', 'shardX', 'E47N32'), null);
  assert.equal(buildOfficialMapTileUrl('https://screeps.com', 'shard0', 'bad'), null);
});

test('normalizeMapStatsResponse and mergeMapRoomStat normalize official payloads cleanly', () => {
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    const noneMeta = getDisplayModeMeta('none');
    assert.equal(noneMeta.id, 'none');
    assert.equal(noneMeta.label, '纯地形与建筑（无着色）');
    assert.equal(noneMeta.statName, 'owner0');

    assert.equal(getDisplayModeMeta('none', 'en').label, 'Terrain & Structures (No Overlay)');
  } finally {
    setActiveLocale(prevLocale);
  }

  const ownerPayload = {
    ok: 1,
    stats: {
      W14N23: {
        status: 'normal',
        own: {user: 'u1', level: 8},
        sign: {user: 'u1', text: 'Hello World', time: 12345},
      },
      W14N22: {
        status: 'normal',
        own: {user: 'u1', level: 0},
        novice: 1_900_000_000_000,
      },
      W14N21: {
        status: 'closed',
      },
    },
    users: {
      u1: {_id: 'u1', username: 'Alice', badge: {type: 3, color1: '#0A84FF'}},
    },
  };

  const normalizedOwner = normalizeMapStatsResponse(ownerPayload, 'shard0', 'owner0');
  assert.equal(normalizedOwner.users.u1.username, 'Alice');
  assert.equal(normalizedOwner.rooms.W14N23.ownerUserId, 'u1');
  assert.equal(normalizedOwner.rooms.W14N23.ownerLevel, 8);
  assert.equal(normalizedOwner.rooms.W14N23.isClaimed, true);
  assert.equal(normalizedOwner.rooms.W14N23.isReserved, false);
  assert.equal(normalizedOwner.rooms.W14N22.isReserved, true);
  assert.equal(normalizedOwner.rooms.W14N22.isClaimed, false);
  assert.equal(normalizedOwner.rooms.W14N22.noviceUntil, 1_900_000_000_000);
  assert.equal(normalizedOwner.rooms.W14N21.status, 'closed');

  const mineralPayload = {
    ok: 1,
    stats: {
      W14N23: {
        status: 'normal',
        minerals0: {type: 'X', density: 4},
        energyHarvested8: [{user: 'u1', value: 420_000}],
      },
    },
    statsMax: 500_000,
  };

  const normalizedMineral = normalizeMapStatsResponse(mineralPayload, 'shard0', 'minerals0');
  const merged = mergeMapRoomStat(
    normalizedOwner.rooms.W14N23,
    normalizedMineral.rooms.W14N23,
  );
  assert.equal(merged.ownerUserId, 'u1');
  assert.equal(merged.ownerLevel, 8);
  assert.deepEqual(merged.mineral, {type: 'X', density: 4});
  assert.equal(merged.metrics.energyHarvested8, 420_000);
  assert.equal(merged.loadedModes.owner0, true);
  assert.equal(merged.loadedModes.minerals0, true);
});

test('mergeMapRoomStat clears stale ownership, sign, zone, mineral, and metric fields on mode refresh', () => {
  const initialOwned = normalizeMapStatsResponse(
    {
      ok: 1,
      stats: {
        W14N23: {
          status: 'normal',
          own: {user: 'u1', level: 8},
          sign: {user: 'u1', text: 'Owned sector', time: 12345},
          novice: 1_900_000_000_000,
          respawnArea: 1_900_000_100_000,
          openTime: 1_900_000_200_000,
          minerals0: {type: 'X', density: 4},
          energyHarvested8: [{user: 'u1', value: 420_000}],
        },
      },
    },
    'shard0',
    'owner0',
  ).rooms.W14N23;

  // Refreshing owner0 when the room loses ownership, sign, and zone timestamps clears them
  const refreshedUnowned = mergeMapRoomStat(
    initialOwned,
    normalizeMapStatsResponse(
      {ok: 1, stats: {W14N23: {status: 'normal'}}},
      'shard0',
      'owner0',
    ).rooms.W14N23,
  );
  assert.equal(refreshedUnowned.ownerUserId, null);
  assert.equal(refreshedUnowned.ownerLevel, 0);
  assert.equal(refreshedUnowned.isClaimed, false);
  assert.equal(refreshedUnowned.isReserved, false);
  assert.equal(refreshedUnowned.sign, null);
  assert.equal(refreshedUnowned.noviceUntil, null);
  assert.equal(refreshedUnowned.respawnUntil, null);
  assert.equal(refreshedUnowned.openTime, null);
  // Fields belonging to other display modes remain intact on owner0 refresh
  assert.deepEqual(refreshedUnowned.mineral, {type: 'X', density: 4});
  assert.equal(refreshedUnowned.metrics.energyHarvested8, 420_000);

  // Refreshing owner0 clears stale reservation, sign, and zone fields
  const initialReserved = normalizeMapStatsResponse(
    {
      ok: 1,
      stats: {
        W14N22: {
          status: 'normal',
          own: {user: 'u1', level: 0},
          sign: {user: 'u1', text: 'Keep out', time: 54321},
          novice: 1_900_000_000_000,
          respawnArea: 1_900_000_100_000,
          openTime: 1_900_000_200_000,
        },
      },
    },
    'shard0',
    'owner0',
  ).rooms.W14N22;
  const refreshedClaimCleared = mergeMapRoomStat(
    initialReserved,
    normalizeMapStatsResponse(
      {ok: 1, stats: {W14N22: {status: 'normal'}}},
      'shard0',
      'owner0',
    ).rooms.W14N22,
  );
  assert.equal(refreshedClaimCleared.ownerUserId, null);
  assert.equal(refreshedClaimCleared.isReserved, false);
  assert.equal(refreshedClaimCleared.sign, null);
  assert.equal(refreshedClaimCleared.noviceUntil, null);
  assert.equal(refreshedClaimCleared.respawnUntil, null);
  assert.equal(refreshedClaimCleared.openTime, null);

  // Refreshing minerals0 clears mineral if incoming payload has none, while keeping ownership untouched
  const refreshedMineralCleared = mergeMapRoomStat(
    initialOwned,
    normalizeMapStatsResponse(
      {ok: 1, stats: {W14N23: {status: 'normal'}}},
      'shard0',
      'minerals0',
    ).rooms.W14N23,
  );
  assert.equal(refreshedMineralCleared.mineral, null);
  assert.equal(refreshedMineralCleared.ownerUserId, 'u1');
  assert.equal(refreshedMineralCleared.sign?.text, 'Owned sector');

  // Refreshing energyHarvested8 clears stale metric if the room has no activity in the latest window
  const refreshedMetricCleared = mergeMapRoomStat(
    initialOwned,
    normalizeMapStatsResponse(
      {ok: 1, stats: {W14N23: {status: 'normal'}}},
      'shard0',
      'energyHarvested8',
    ).rooms.W14N23,
  );
  assert.equal(refreshedMetricCleared.metrics.energyHarvested8, undefined);
  assert.equal(refreshedMetricCleared.ownerUserId, 'u1');
});

test('color helpers and createDemoWorldMapState produce deterministic rich world data', () => {
  assert.equal(getPlayerColor('demo_user_001', true), '#30D158');
  assert.equal(getPlayerColor('other_u1', false), getPlayerColor('other_u1', false));
  assert.equal(getMineralColor('X'), '#EF5350');
  assert.equal(getMineralColor('u'), '#4FC3F7');

  const demoRooms = ['W14N23', 'W15N22', 'W14N22', 'W10N20', 'W15N25', 'W18N27', 'W11N28'];
  const demo = createDemoWorldMapState('shard0', demoRooms, 1_700_000_000_000);

  assert.equal(demo.rooms.W14N23.ownerUserId, 'demo_user_001');
  assert.equal(demo.rooms.W14N23.ownerLevel, 8);
  assert.equal(demo.rooms.W14N23.mineral?.type, 'X');
  assert.equal(demo.rooms.W14N22.isReserved, true);
  assert.equal(demo.rooms.W10N20.mineral, null);
  assert.equal(demo.rooms.W18N27.noviceUntil && demo.rooms.W18N27.noviceUntil > 1_700_000_000_000, true);
  assert.equal(demo.rooms.W11N28.respawnUntil && demo.rooms.W11N28.respawnUntil > 1_700_000_000_000, true);
  assert.equal(demo.terrains.W14N23.length, 2500);
  assert.ok(demo.users.demo_user_001.username === 'DemoCommander');
  assert.deepEqual(demo.rooms.W14N23.terminalNode, {active: true, hits: 2_000_000, hitsMax: 2_000_000});
  assert.deepEqual(demo.rooms.W14N22.terminalNode, {active: true, hits: 1_450_000, hitsMax: 2_000_000});
  assert.equal(demo.rooms.W10N20.terminalNode, null);
  assert.ok(demo.statsMax.pvpDamage8 > 0);
});

test('normalizeMapStatsResponse parses statsMax object keyed by statName, max fallback, and legacy number', () => {
  const byExactKey = normalizeMapStatsResponse(
    {
      stats: {W1N1: {pvpDamage8: [{value: 200}]}},
      statsMax: {pvpDamage8: 123_456, pvpDamage180: 999_999},
    },
    'shard0',
    'pvpDamage8',
  );
  assert.equal(byExactKey.statsMax, 123_456);

  const byObjectMaxFallback = normalizeMapStatsResponse(
    {
      stats: {W1N1: {pvpDamage8: [{value: 200}]}},
      statsMax: {otherMetric: 88_000, energyHarvested8: 42_000, invalid: -5},
    },
    'shard0',
    'pvpDamage8',
  );
  assert.equal(byObjectMaxFallback.statsMax, 88_000);

  const byLocalFallback = normalizeMapStatsResponse(
    {
      stats: {W1N1: {pvpDamage8: [{value: 3_500}]}},
      statsMax: {pvpDamage8: 0},
    },
    'shard0',
    'pvpDamage8',
  );
  assert.equal(byLocalFallback.statsMax, 3_500);

  const legacyNumeric = normalizeMapStatsResponse(
    {
      stats: {W1N1: {powerProcessed8: [{value: 1_000}]}},
      statsMax: 50_000,
    },
    'shard0',
    'powerProcessed8',
  );
  assert.equal(legacyNumeric.statsMax, 50_000);
});

test('terminal0 normalization parses node fields and mergeMapRoomStat preserves terminalNode across non-terminal refreshes', () => {
  const termPayload = normalizeMapStatsResponse(
    {
      ok: 1,
      stats: {
        W14N23: {status: 'normal', terminalNode: {active: true, hits: 1_800_000, hitsMax: 2_000_000}},
        W14N22: {status: 'normal', terminalNode: {active: false, hits: 500_000}},
        W14N24: {status: 'normal', terminalNode: null},
      },
    },
    'shard0',
    'terminal0',
  );
  assert.deepEqual(termPayload.rooms.W14N23.terminalNode, {active: true, hits: 1_800_000, hitsMax: 2_000_000});
  assert.deepEqual(termPayload.rooms.W14N22.terminalNode, {active: false, hits: 500_000, hitsMax: 2_000_000});
  assert.equal(termPayload.rooms.W14N24.terminalNode, null);

  const nonTermPayload = normalizeMapStatsResponse(
    {
      ok: 1,
      stats: {
        W14N23: {status: 'normal', own: {user: 'u1', level: 8}},
        W14N24: {status: 'normal', own: {user: 'u2', level: 4}},
      },
    },
    'shard0',
    'owner0',
  );
  assert.equal(nonTermPayload.rooms.W14N23.terminalNode, undefined);

  const preservedActive = mergeMapRoomStat(termPayload.rooms.W14N23, nonTermPayload.rooms.W14N23);
  assert.deepEqual(preservedActive.terminalNode, {active: true, hits: 1_800_000, hitsMax: 2_000_000});
  assert.equal(preservedActive.ownerUserId, 'u1');

  const preservedNull = mergeMapRoomStat(termPayload.rooms.W14N24, nonTermPayload.rooms.W14N24);
  assert.equal(preservedNull.terminalNode, null);
  assert.equal(preservedNull.ownerUserId, 'u2');

  const clearedByTerminalRefresh = mergeMapRoomStat(
    preservedActive,
    normalizeMapStatsResponse({stats: {W14N23: {status: 'normal'}}}, 'shard0', 'terminal0').rooms.W14N23,
  );
  assert.equal(clearedByTerminalRefresh.terminalNode, null);
});

test('normalizeMapStatsResponse parses top-level and per-room decorations into world-visible skins and preserves across mode merges', () => {
  const payload = {
    ok: 1,
    decorations: {
      decoLandscape: {
        _id: 'decoLandscape',
        type: 'landscape',
        floorForegroundUrl: 'https://static.screeps.com/decorations/floor.png',
        foregroundUrl: 'https://static.screeps.com/decorations/wall.png',
        props: {
          world: {default: true},
          floorBackgroundColor: {default: '#8EFF99'},
          floorBackgroundBrightness: {default: 1},
          floorForegroundColor: {default: '#50A672'},
          floorForegroundAlpha: {default: 0.4},
          swampColor: {default: '#CDA418'},
          swampStrokeColor: {default: '#F3C300'},
          backgroundColor: {default: '#158542'},
          backgroundBrightness: {default: 0.9},
          foregroundColor: {default: '#5BBB87'},
          foregroundAlpha: {default: 0.7},
          strokeColor: {default: '#318B64'},
          strokeLighting: {default: 0.3},
        },
      },
      decoForegroundUrlDefaults: {
        _id: 'decoForegroundUrlDefaults',
        type: 'landscape',
        floorForegroundUrl: 'https://static.screeps.com/decorations/floor-default.png',
        foregroundUrl: 'http://insecure.example.com/wall.png',
        props: {
          world: {default: true},
          floorBackgroundColor: {default: '#334455'},
          backgroundColor: {default: '#112233'},
        },
      },
      decoWall: {
        _id: 'decoWall',
        type: 'wallLandscape',
        props: {
          world: {default: true},
          backgroundColor: {default: '#322932'},
        },
      },
      decoFloor: {
        _id: 'decoFloor',
        type: 'floorLandscape',
        props: {
          world: {default: true},
          floorBackgroundColor: {default: '#442233'},
        },
      },
      decoGraffiti: {
        _id: 'decoGraffiti',
        type: 'wallGraffiti',
        graphics: [
          {url: 'https://static.screeps.com/decorations/g1.png', color: 'mainColor', alpha: 'alpha'},
          {url: 'http://insecure.example.com/bad.png'},
        ],
        props: {
          world: {default: true},
          mainColor: {default: '#FFFFFF'},
          x: {default: 10},
          y: {default: 12},
          width: {default: 8},
          height: {default: 6},
          alpha: {default: '0.85'},
          lighting: {default: true},
          rotation: {default: '0.5'},
          flip: {default: false},
          tiling: {default: true},
          tileScale: {default: 50},
        },
      },
    },
    stats: {
      W11N32: {
        status: 'normal',
        own: {user: 'u1', level: 8},
        decorations: [
          {
            _id: 'inst1',
            decoration: 'decoLandscape',
            active: {world: true, floorBackgroundColor: '#77EE88'},
          },
        ],
      },
      W12N29: {
        status: 'normal',
        decorations: [
          {
            _id: 'inst2',
            decoration: 'decoWall',
            active: {
              world: true,
              backgroundColor: '#37170F',
              foregroundColor: '#FF7859',
              foregroundAlpha: '0.5',
              strokeColor: '#B0452D',
              strokeBrightness: '0.83',
              strokeLighting: '0.2',
            },
          },
          {
            _id: 'inst3',
            decoration: 'decoFloor',
            active: {world: false, floorBackgroundColor: '#112233'},
          },
          {
            _id: 'inst4',
            decoration: 'decoGraffiti',
            active: {world: true, x: 20, y: 18, flip: true},
          },
        ],
      },
      W13N29: {
        status: 'normal',
        decorations: [
          {
            _id: 'inst5',
            decoration: 'decoFloor',
            active: {world: true, floorBackgroundColor: '#442233'},
          },
          {
            _id: 'inst6',
            decoration: 'decoWall',
            active: {world: true, backgroundColor: '#322932'},
          },
        ],
      },
      W14N29: {
        status: 'normal',
        decorations: [
          {
            _id: 'inst7',
            decoration: 'decoForegroundUrlDefaults',
            active: {world: true},
          },
        ],
      },
    },
  };

  const normalized = normalizeMapStatsResponse(payload, 'shard3', 'owner0');
  const roomA = normalized.rooms.W11N32;
  assert.ok(roomA.skin?.floor);
  assert.ok(roomA.skin?.wall);
  assert.equal(roomA.skin.floor.floorBackgroundColor, '#77ee88');
  assert.equal(roomA.skin.floor.floorForegroundUrl, 'https://static.screeps.com/decorations/floor.png');
  assert.equal(roomA.skin.floor.floorForegroundColor, '#50a672');
  assert.equal(roomA.skin.floor.swampColor, '#cda418');
  assert.equal(roomA.skin.wall.backgroundColor, '#158542');
  assert.equal(roomA.skin.wall.foregroundUrl, 'https://static.screeps.com/decorations/wall.png');
  assert.equal(roomA.skin.wall.foregroundColor, '#5bbb87');
  assert.equal(roomA.skin.wall.strokeColor, '#318b64');
  assert.equal(roomA.skin.wall.strokeLighting, 0.3);

  // Foreground URL without explicit floorForegroundColor populates defaults; insecure http URL is rejected
  const roomD = normalized.rooms.W14N29;
  assert.equal(roomD.skin?.floor?.floorForegroundUrl, 'https://static.screeps.com/decorations/floor-default.png');
  assert.equal(roomD.skin?.floor?.floorForegroundColor, '#ffffff');
  assert.equal(roomD.skin?.floor?.floorForegroundBrightness, 1);
  assert.equal(roomD.skin?.floor?.floorForegroundAlpha, 1);
  assert.equal(roomD.skin?.wall?.foregroundUrl, undefined);
  assert.equal(roomD.skin?.wall?.foregroundColor, undefined);

  // Missing foreground colors must remain undefined instead of injecting #ffffff
  const roomC = normalized.rooms.W13N29;
  assert.equal(roomC.skin?.floor?.floorForegroundColor, undefined);
  assert.equal(roomC.skin?.wall?.foregroundColor, undefined);

  const roomB = normalized.rooms.W12N29;
  assert.ok(roomB.skin?.wall);
  // Active world: false floorLandscape must be excluded
  assert.equal(roomB.skin.floor, undefined);
  assert.equal(roomB.skin.wall.backgroundColor, '#37170f');
  assert.equal(roomB.skin.wall.foregroundAlpha, 0.5);
  assert.equal(roomB.skin.wall.strokeBrightness, 0.83);
  // Only https graffiti graphic is kept and lighting is coerced
  assert.equal(roomB.skin.graffiti?.length, 1);
  assert.equal(roomB.skin.graffiti?.[0].url, 'https://static.screeps.com/decorations/g1.png');
  assert.equal(roomB.skin.graffiti?.[0].x, 20);
  assert.equal(roomB.skin.graffiti?.[0].y, 18);
  assert.equal(roomB.skin.graffiti?.[0].alpha, 0.85);
  assert.equal(roomB.skin.graffiti?.[0].lighting, true);
  assert.equal(roomB.skin.graffiti?.[0].rotation, 0.5);
  assert.equal(roomB.skin.graffiti?.[0].flip, true);
  assert.equal(roomB.skin.graffiti?.[0].tiling, true);
  assert.equal(roomB.skin.graffiti?.[0].tileScale, 50);

  // Switching to minerals0 (without decorations in payload) preserves existing skin
  const mineralOnly = normalizeMapStatsResponse(
    {ok: 1, stats: {W11N32: {status: 'normal', minerals0: {type: 'U', density: 3}}}},
    'shard3',
    'minerals0',
  ).rooms.W11N32;
  const mergedMineral = mergeMapRoomStat(roomA, mineralOnly);
  assert.equal(mergedMineral.skin?.floor?.floorBackgroundColor, '#77ee88');
  assert.equal(mergedMineral.mineral?.type, 'U');

  // Refreshing owner0 when room removed its skin clears stale skin
  const clearedOwner = normalizeMapStatsResponse(
    {ok: 1, stats: {W11N32: {status: 'normal', own: {user: 'u1', level: 8}}}},
    'shard3',
    'owner0',
  ).rooms.W11N32;
  const mergedCleared = mergeMapRoomStat(roomA, clearedOwner);
  assert.equal(mergedCleared.skin, null);
});

test('isRoomClaimable enforces official controller, ownership, status, openTime, and novice/respawn rules', () => {
  const now = 1_750_000_000_000;
  const baseNormal = {
    status: 'normal',
    ownerUserId: null,
    ownerLevel: 0,
    isClaimed: false,
    isReserved: false,
    openTime: null,
    noviceUntil: null,
    respawnUntil: null,
  };

  // Unowned normal room is claimable
  assert.equal(isRoomClaimable('W14N23', baseNormal, now), true);

  // Missing stat (unloaded) or invalid room name is NOT claimable
  assert.equal(isRoomClaimable('W14N23', undefined, now), false);
  assert.equal(isRoomClaimable('INVALID', baseNormal, now), false);

  // Claimed or reserved rooms are NOT claimable
  assert.equal(
    isRoomClaimable('W14N23', {...baseNormal, ownerUserId: 'u1', ownerLevel: 8, isClaimed: true}, now),
    false,
  );
  assert.equal(
    isRoomClaimable('W14N23', {...baseNormal, ownerUserId: 'u1', ownerLevel: 0, isReserved: true}, now),
    false,
  );

  // Highways, SK rooms, and center portal rooms have no claimable controller
  assert.equal(isRoomClaimable('W10N23', baseNormal, now), false);
  assert.equal(isRoomClaimable('E0S0', baseNormal, now), false);
  assert.equal(isRoomClaimable('W14N25', baseNormal, now), false); // SK room (4..6, 4..6)
  assert.equal(isRoomClaimable('W15N25', baseNormal, now), false); // Center room (5, 5)

  // Closed or out-of-borders rooms are NOT claimable
  assert.equal(isRoomClaimable('W14N23', {...baseNormal, status: 'closed'}, now), false);
  assert.equal(isRoomClaimable('W14N23', {...baseNormal, status: 'out of borders'}, now), false);

  // Future openTime blocks claiming; past openTime allows claiming
  assert.equal(isRoomClaimable('W14N23', {...baseNormal, openTime: now + 60_000}, now), false);
  assert.equal(isRoomClaimable('W14N23', {...baseNormal, openTime: now - 1000}, now), true);

  // Active novice/respawn locks block claiming; expired locks allow claiming
  assert.equal(isRoomClaimable('W14N23', {...baseNormal, noviceUntil: now + 10_000}, now), false);
  assert.equal(isRoomClaimable('W14N23', {...baseNormal, noviceUntil: now - 10_000}, now), true);
  assert.equal(isRoomClaimable('W14N23', {...baseNormal, respawnUntil: now + 10_000}, now), false);
  assert.equal(isRoomClaimable('W14N23', {...baseNormal, respawnUntil: now - 10_000}, now), true);
});

test('normalizeWorldMapPreferences migrates legacy fields and falls back cleanly', () => {
  assert.deepEqual(normalizeWorldMapPreferences(null), DEFAULT_WORLD_MAP_PREFERENCES);
  assert.deepEqual(normalizeWorldMapPreferences([]), DEFAULT_WORLD_MAP_PREFERENCES);
  assert.deepEqual(
    normalizeWorldMapPreferences({
      showPlayerUnits: false,
      unitsColorMode: 'classic',
      showMapVisuals: 'invalid',
      showZones: false,
      highlightClaimableRooms: true,
    }),
    {
      showPlayerUnits: false,
      unitsColorMode: 'classic',
      showMapVisuals: true,
      showZones: false,
      highlightMode: 'claimable',
    },
  );
  assert.deepEqual(
    normalizeWorldMapPreferences({
      highlightMode: 'power',
      highlightClaimableRooms: true,
    }),
    {
      ...DEFAULT_WORLD_MAP_PREFERENCES,
      highlightMode: 'power',
    },
  );
});

test('normalizeWorldMapDisplayMode migrates legacy modes and unknown fallbacks', () => {
  assert.equal(normalizeWorldMapDisplayMode('none0'), 'none');
  assert.equal(normalizeWorldMapDisplayMode('claim0'), 'owner0');
  assert.equal(normalizeWorldMapDisplayMode('power0'), 'owner0');
  assert.equal(normalizeWorldMapDisplayMode('unknown_mode'), 'owner0');
  assert.equal(normalizeWorldMapDisplayMode('terminal0'), 'terminal0');
  assert.equal(normalizeWorldMapDisplayMode('pvpDamage8'), 'pvpDamage8');
});

test('formatWorldRoomTerminalNodeStatus handles visibility, null, full active, damaged, and regrowing states', () => {
  assert.equal(formatWorldRoomTerminalNodeStatus(undefined, 'owner0', 'en'), null);
  assert.deepEqual(formatWorldRoomTerminalNodeStatus(undefined, 'terminal0', 'en'), {
    summary: 'Loading…',
    tone: 'muted',
  });
  assert.deepEqual(
    formatWorldRoomTerminalNodeStatus({terminalNode: null, loadedModes: {terminal0: true}}, 'owner0', 'zh-Hans'),
    {summary: '无节点', tone: 'muted'},
  );
  assert.deepEqual(
    formatWorldRoomTerminalNodeStatus(
      {terminalNode: {active: true, hits: 2_000_000, hitsMax: 2_000_000}, loadedModes: {terminal0: true}},
      'terminal0',
      'en',
    ),
    {summary: 'Active', tone: 'active'},
  );

  const damaged = formatWorldRoomTerminalNodeStatus(
    {terminalNode: {active: true, hits: 1_450_000, hitsMax: 2_000_000}, loadedModes: {terminal0: true}},
    'terminal0',
    'zh-Hans',
  );
  assert.equal(damaged?.tone, 'warning');
  assert.ok(damaged?.summary.includes('已激活（受损）'));
  assert.ok(damaged?.summary.includes('72.5%'));
  assert.ok(damaged?.summary.includes('1,375'));

  const regrowing = formatWorldRoomTerminalNodeStatus(
    {terminalNode: {active: false, hits: 1_240_000, hitsMax: 2_000_000}, loadedModes: {terminal0: true}},
    'terminal0',
    'en',
  );
  assert.equal(regrowing?.tone, 'warning');
  assert.ok(regrowing?.summary.startsWith('Regrowing'));
  assert.ok(regrowing?.summary.includes('1,900'));
});

test('Demo safeMode is assigned to unskinned W15N23 so W14N23 purple skin stays unobstructed', () => {
  const demo = createDemoWorldMapState(
    'shard0',
    ['W14N23', 'W15N22', 'W15N23'],
    1_700_000_000_000,
  );

  assert.equal(demo.rooms.W14N23.ownerUserId, 'demo_user_001');
  assert.ok(demo.rooms.W14N23.skin, 'W14N23 should retain purple showcase skin');
  assert.equal(Boolean(demo.rooms.W14N23.safeMode), false);

  assert.ok(demo.rooms.W15N22.skin, 'W15N22 should retain crimson showcase skin');
  assert.equal(Boolean(demo.rooms.W15N22.safeMode), false);

  assert.equal(demo.rooms.W15N23.ownerUserId, 'demo_user_001');
  assert.equal(demo.rooms.W15N23.skin, null);
  assert.equal(demo.rooms.W15N23.safeMode, true);

  const w15Session = createDemoLiveRoomSession('W15N23', 'shard0');
  const w15Ctrl = Object.values(w15Session.state.objects).find(obj => obj.type === 'controller');
  assert.ok(
    typeof w15Ctrl?.safeMode === 'number' && w15Ctrl.safeMode > (w15Session.state.gameTime ?? 0),
    'W15N23 live demo controller should have active safeMode countdown',
  );

  const w14Session = createDemoLiveRoomSession('W14N23', 'shard0');
  const w14Ctrl = Object.values(w14Session.state.objects).find(obj => obj.type === 'controller');
  assert.equal(w14Ctrl?.safeMode, undefined);
});

test('normalizeMapStatsResponse marks absent requested rooms as out of borders only when custom missing marking is enabled', () => {
  const payload = {
    ok: 1,
    stats: {
      W1N1: {status: 'normal', own: {user: 'u1', level: 4}},
    },
    users: {
      u1: {_id: 'u1', username: 'Alice'},
    },
  };

  // Official mode leaves absent rooms unpopulated
  const officialRes = normalizeMapStatsResponse(payload, 'shard0', 'owner0');
  assert.equal(officialRes.rooms.W1N1.status, 'normal');
  assert.equal(officialRes.rooms.W1N2, undefined);

  // Custom private-server mode marks ungenerated requested rooms as out of borders
  const customRes = normalizeMapStatsResponse(payload, 'shard0', 'owner0', {
    requestedRooms: ['W1N1', 'w1n2', 'W2N2'],
    markMissingAsOutOfBorders: true,
  });
  assert.equal(customRes.rooms.W1N1.status, 'normal');
  assert.equal(customRes.rooms.W1N2.status, 'out of borders');
  assert.equal(customRes.rooms.W2N2.status, 'out of borders');

  // Non-ok or invalid stats responses must not mark rooms out of borders
  const failedRes = normalizeMapStatsResponse({ok: 0}, 'shard0', 'owner0', {
    requestedRooms: ['W1N2'],
    markMissingAsOutOfBorders: true,
  });
  assert.equal(failedRes.rooms.W1N2, undefined);

  // Subsequent real mineral stats recover a previously synthetic out-of-borders entry
  const recoveredMinerals = normalizeMapStatsResponse(
    {ok: 1, stats: {W1N2: {status: 'normal', minerals0: {type: 'H', density: 3}}}},
    'shard0',
    'minerals0',
  );
  const merged = mergeMapRoomStat(customRes.rooms.W1N2, recoveredMinerals.rooms.W1N2);
  assert.equal(merged.status, 'normal');
  assert.equal(merged.mineral?.type, 'H');
});

test('custom world bounds probe locates symmetrical and asymmetrical custom server quadrants accurately', () => {
  const probeRectWorld = (
    worldSizeW: number,
    worldSizeH: number,
    trueMinX: number,
    trueMaxX: number,
    trueMinY: number,
    trueMaxY: number,
  ) => {
    const exists = (roomName: string): boolean => {
      const parsed = parseRoomName(roomName);
      if (!parsed) return false;
      return (
        parsed.wx >= trueMinX &&
        parsed.wx <= trueMaxX &&
        parsed.wy >= trueMinY &&
        parsed.wy <= trueMaxY
      );
    };

    const grid = buildCustomWorldBoundsProbeGrid(worldSizeW, worldSizeH);
    assert.ok(grid.xs.length <= 10 && grid.ys.length <= 10);
    assert.ok(grid.rooms.length <= 100);

    const coarseHits = grid.rooms.filter(exists);
    const refineCandidates = buildCustomWorldBoundsRefinementRooms(
      coarseHits,
      grid.xs,
      grid.ys,
      worldSizeW,
      worldSizeH,
    );
    assert.ok(refineCandidates.length <= 100);
    const refineHits = refineCandidates.filter(exists);
    const bounds = computeWorldBoundsFromRooms([...coarseHits, ...refineHits]);
    return {grid, refineCandidates, bounds};
  };

  // 1. 21x21 NW-only private server W20N20..W0N0 (world-size = 22) -> 1 coarse probe suffices
  const nw21 = probeRectWorld(22, 22, -21, -1, -21, -1);
  assert.deepEqual(nw21.refineCandidates, []);
  assert.deepEqual(nw21.bounds, {
    width: 21,
    height: 21,
    minWx: -21,
    maxWx: -1,
    minWy: -21,
    maxWy: -1,
  });

  // 2. 11x11 standard NW-only private server W10N10..W0N0 (world-size = 12) -> 1 coarse probe suffices
  const nw11 = probeRectWorld(12, 12, -11, -1, -11, -1);
  assert.deepEqual(nw11.refineCandidates, []);
  assert.deepEqual(nw11.bounds, {
    width: 11,
    height: 11,
    minWx: -11,
    maxWx: -1,
    minWy: -11,
    maxWy: -1,
  });

  // 3. 10x10 NW without 0-axis highways W10N10..W1N1 (world-size = 12) -> coarse + refinement narrows to [-11, -2]
  const nw10 = probeRectWorld(12, 12, -11, -2, -11, -2);
  assert.ok(nw10.refineCandidates.length > 0);
  assert.deepEqual(nw10.bounds, {
    width: 10,
    height: 10,
    minWx: -11,
    maxWx: -2,
    minWy: -11,
    maxWy: -2,
  });

  // 4. Symmetric four-quadrant server W10N10..E10S10 (world-size = 22) -> exact [-11, 10]
  const sym22 = probeRectWorld(22, 22, -11, 10, -11, 10);
  assert.deepEqual(sym22.bounds, {
    width: 22,
    height: 22,
    minWx: -11,
    maxWx: 10,
    minWy: -11,
    maxWy: 10,
  });

  // 5. SE-only server E0S0..E10S10 (world-size = 11) -> 1 coarse probe suffices, exact [0, 10]
  const se11 = probeRectWorld(11, 11, 0, 10, 0, 10);
  assert.deepEqual(se11.refineCandidates, []);
  assert.deepEqual(se11.bounds, {
    width: 11,
    height: 11,
    minWx: 0,
    maxWx: 10,
    minWy: 0,
    maxWy: 10,
  });
});

test('expandWorldBoundsToIncludeRooms keeps reference inside bounds and expands symmetrically/asymmetrically outside', () => {
  const initial = {width: 21, height: 21, minWx: -21, maxWx: -1, minWy: -21, maxWy: -1};
  assert.equal(expandWorldBoundsToIncludeRooms(initial, ['W20N20', 'W0N0']), initial);

  const expanded = expandWorldBoundsToIncludeRooms(initial, ['W20N20', 'E2S1']);
  assert.notEqual(expanded, initial);
  assert.deepEqual(expanded, {
    width: 24,
    height: 23,
    minWx: -21,
    maxWx: 2,
    minWy: -21,
    maxWy: 1,
  });
});

test('normalizeMapStatsResponse parses sign datetime across ms, numeric string, ISO string, and legacy missing fields', () => {
  const iso = '2026-12-20T12:00:00.000Z';
  const isoMs = Date.parse(iso);
  const payload = {
    ok: 1,
    stats: {
      W14N23: {
        status: 'normal',
        own: {user: 'u1', level: 8},
        sign: {user: 'u1', text: 'Line 1\nLine 2 ⚡', time: 68_000_000, datetime: 1_750_000_000_000},
      },
      W14N22: {
        status: 'normal',
        sign: {user: 'u1', text: 'Numeric str', time: 68_000_001, datetime: '1750000005000'},
      },
      W14N21: {
        status: 'normal',
        sign: {user: 'u1', text: 'ISO sign', time: 68_000_002, datetime: iso},
      },
      W14N20: {
        status: 'normal',
        sign: {user: 'u1', text: 'Legacy tick only', time: 68_000_003},
      },
      W14N19: {
        status: 'normal',
        sign: {user: 'u1', text: 'Bad datetime', time: 68_000_004, datetime: 'invalid-ts'},
      },
    },
    users: {
      u1: {_id: 'u1', username: 'Alice'},
    },
  };

  const normalized = normalizeMapStatsResponse(payload, 'shard0', 'owner0');
  assert.deepEqual(normalized.rooms.W14N23.sign, {
    user: 'u1',
    text: 'Line 1\nLine 2 ⚡',
    time: 68_000_000,
    datetime: 1_750_000_000_000,
  });
  assert.equal(normalized.rooms.W14N22.sign?.datetime, 1_750_000_005_000);
  assert.equal(normalized.rooms.W14N21.sign?.datetime, isoMs);
  assert.equal(normalized.rooms.W14N20.sign?.datetime, null);
  assert.equal(normalized.rooms.W14N20.sign?.time, 68_000_003);
  assert.equal(normalized.rooms.W14N19.sign?.datetime, null);
  assert.equal(normalized.rooms.W14N19.sign?.time, 68_000_004);
});

test('parseSignDatetime and resolveSignTimestampMs prefer datetime and safely fall back to shardClock', () => {
  assert.equal(parseSignDatetime(0), null);
  assert.equal(parseSignDatetime(-50), null);
  assert.equal(parseSignDatetime('  '), null);
  assert.equal(parseSignDatetime('1750000000123'), 1_750_000_000_123);

  const sampledAt = 1_750_000_000_000;
  const clock = {tick: 100_000, tickMs: 3_000, sampledAt};

  // datetime takes precedence over time + shardClock
  assert.equal(
    resolveSignTimestampMs({datetime: sampledAt - 60_000, time: 99_000}, clock),
    sampledAt - 60_000,
  );
  // Missing datetime (including legacy persisted cache shape without datetime property) uses shardClock
  assert.equal(
    resolveSignTimestampMs({time: 99_980}, clock),
    sampledAt - 60_000,
  );
  // Missing or invalid shardClock omits timestamp rather than guessing
  assert.equal(resolveSignTimestampMs({time: 99_980}, null), null);
  assert.equal(resolveSignTimestampMs({time: 99_980}, {tick: 100_000, tickMs: 0, sampledAt}), null);
  assert.equal(resolveSignTimestampMs({time: 99_980}, {tick: 0, tickMs: 3_000, sampledAt}), null);
  assert.equal(resolveSignTimestampMs({time: 99_980}, {tick: 100_000, tickMs: 3_000, sampledAt: NaN}), null);
  // Epoch ms accidentally stored in time field is still handled
  assert.equal(resolveSignTimestampMs({time: sampledAt - 5_000}, null), sampledAt - 5_000);
});

test('createDemoWorldMapState attaches multiline emoji signs with datetime and resolvable signer for W14N23', () => {
  const prevLocale = getActiveLocale();
  try {
    for (const locale of ['en', 'zh-Hans'] as const) {
      setActiveLocale(locale);
      const nowMs = 1_750_000_000_000;
      const state = createDemoWorldMapState('shard0', ['W14N23'], nowMs);
      const room = state.rooms.W14N23;
      assert.ok(room?.sign);
      assert.ok(room.sign.text.includes('\n'));
      assert.ok(room.sign.text.length <= 100);
      assert.ok(typeof room.sign.datetime === 'number' && room.sign.datetime > 0 && room.sign.datetime < nowMs);
      assert.ok(room.sign.user && state.users[room.sign.user]?.username);
    }
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('normalizeMapStatsResponse preserves user.color for string and numeric values', () => {
  const result = normalizeMapStatsResponse(
    {
      users: {
        keyA: {_id: 'uA', username: 'Alice', color: '#12AB34', badge: {color1: '#FF0000'}},
        uB: {_id: 'uB', username: 'Bob', color: 0x3366ff, badge: null},
        uC: {_id: 'uC', username: 'Carol', color: null, badge: {color1: '#AABBCC'}},
        uD: {_id: 'uD', username: 'Dave', color: {invalid: true}},
      },
      stats: {},
    },
    'shard0',
    'owner0',
  );

  assert.equal(result.users.uA?.color, '#12AB34');
  assert.equal(result.users.keyA?.color, '#12AB34');
  assert.equal(result.users.uB?.color, 0x3366ff);
  assert.equal('color' in (result.users.uC ?? {}), false);
  assert.equal('color' in (result.users.uD ?? {}), false);
});

test('shouldMarkMissingStatsAsOutOfBorders marks custom and season servers true while keeping official shards false', () => {
  assert.equal(shouldMarkMissingStatsAsOutOfBorders({serverUrl: 'https://screeps.com', shard: 'shard0'}), false);
  assert.equal(shouldMarkMissingStatsAsOutOfBorders({serverUrl: 'https://screeps.com', shard: 'shard1'}), false);
  assert.equal(shouldMarkMissingStatsAsOutOfBorders({serverUrl: 'https://screeps.com', shard: 'shard2'}), false);
  assert.equal(shouldMarkMissingStatsAsOutOfBorders({serverUrl: 'https://screeps.com', shard: 'shard3'}), false);
  assert.equal(shouldMarkMissingStatsAsOutOfBorders({serverUrl: 'https://screeps.com/ptr', shard: 'shard0'}), false);
  assert.equal(shouldMarkMissingStatsAsOutOfBorders({serverUrl: 'https://screeps.com/season', shard: 'shardSeason'}), true);
  assert.equal(shouldMarkMissingStatsAsOutOfBorders({serverUrl: 'https://screeps.com/season/api', shard: 'shardSeason'}), true);
  assert.equal(shouldMarkMissingStatsAsOutOfBorders({serverUrl: 'https://screeps.com/season', shard: undefined}), true);
  assert.equal(shouldMarkMissingStatsAsOutOfBorders({serverUrl: 'https://screeps.com', shard: 'shardSeason'}), true);
  assert.equal(shouldMarkMissingStatsAsOutOfBorders({serverUrl: 'https://private.screeps.example', shard: 'shard0'}), true);
  assert.equal(shouldMarkMissingStatsAsOutOfBorders({serverUrl: 'http://192.168.1.50:21025', shard: 'shard0'}), true);
  assert.equal(shouldMarkMissingStatsAsOutOfBorders({serverUrl: '', shard: 'shard0'}), false);
});
