import assert from 'node:assert/strict';
import test from 'node:test';

import {getActiveLocale, setActiveLocale} from '../i18n/index.ts';

import {
  createDemoLiveRoomSession,
  DEMO_USER_ID,
  stepDemoLiveRoomState,
} from '../live-room-demo.ts';
import {
  buildObjectInspectSections,
  computeCreepBodyCategoryCombatMetrics,
  CONTROLLER_LEVEL_PROGRESS_TOTAL,
  CREEP_BODY_PART_COLORS,
  formatCreepBodyCombatSummary,
  formatSpawnDirectionArrows,
  getCreepBodyBoostHint,
  getCreepBodyBoostTier,
  getObjectDisplayTitle,
  getObjectTypeLabel,
  groupCreepBodyPartsInOrder,
  normalizeSpawnDirections,
  SCREEPS_DIRECTION_ARROWS,
  summarizeCreepBody,
  summarizeCreepBodyBoostTiers,
  summarizeObjectStore,
} from '../live-room-inspector.ts';
import {
  applyRoomDelta,
  bootstrapRoomStateFromObjects,
  computeNeighborRooms,
  createEmptyLiveRoomState,
  findSpawningCreepForSpawn,
  formatRoomChannel,
  getObjectsAtTile,
  isRoomStoreMatchingActive,
  isSpawningCreep,
  mergeObjectPatch,
  mergeSpawningCreepsIntoSpawnsForInspect,
  normalizeRoomObjects,
  parseRoomFlags,
  parseRoomVisuals,
  resolveLiveRoomWsStateChange,
  resolveRestSnapshotFinally,
  selectActiveRoomFrameData,
  selectHistoryRoomFrameData,
} from '../live-room-state.ts';
import {isValidTerrainString} from '../screeps-routing.ts';
import {
  drawOverlayCanvas,
  MAX_VISUAL_ITEMS,
  resolveStrokeDashStyle,
} from '../../renderer-web/overlay-renderer.ts';

test('formatRoomChannel supports multi-shard and private single-shard servers', () => {
  assert.equal(formatRoomChannel('shard0', 'w14n23'), 'room:shard0/W14N23');
  assert.equal(formatRoomChannel('', 'E5S8'), 'room:E5S8');
  assert.equal(formatRoomChannel(undefined, 'W0N0'), 'room:W0N0');
});

test('applyRoomDelta merges objects, deletes null fields/objects, merges users/flags, and clears stale visual on next tick', () => {
  const s0 = createEmptyLiveRoomState();
  const s1 = applyRoomDelta(s0, {
    gameTime: 100,
    objects: {
      c1: {
        _id: 'c1',
        type: 'creep',
        name: 'harv_1',
        x: 10,
        y: 12,
        hits: 500,
        hitsMax: 500,
        store: {energy: 50, X: 20},
        say: {message: 'hi'},
      },
      s1: {
        _id: 's1',
        type: 'spawn',
        name: 'Spawn1',
        x: 20,
        y: 20,
        store: {energy: 300},
      },
    },
    users: {
      u1: {username: 'Alice', badge: {type: 1, color1: '#fff', color2: '#000', color3: '#f00', param: 1, flip: false}},
    },
    flags: 'Rally~4~10~15~15',
    visual: '{"t":"t","x":20,"y":19,"text":"tick 100"}',
  });

  assert.equal(s1.gameTime, 100);
  assert.equal(s1.objects.c1.store?.energy, 50);
  assert.equal(s1.objects.c1.store?.X, 20);
  assert.equal(s1.users.u1.username, 'Alice');
  assert.equal(s1.visual, '{"t":"t","x":20,"y":19,"text":"tick 100"}');

  // Tick 101: delete nested store.X and say via null, delete s1 via null, omit visual -> should clear stale visual
  const s2 = applyRoomDelta(s1, {
    gameTime: 101,
    objects: {
      c1: {
        x: 11,
        store: {energy: 80, X: null},
        say: null,
      },
      s1: null,
    },
    users: {
      u1: {username: 'AlicePrime'},
      u2: {username: 'Bob'},
    },
    flags: 'Rally~4~10~15~15|Next~1~6~30~30',
  });

  assert.equal(s2.gameTime, 101);
  assert.equal(s2.objects.c1.x, 11);
  assert.equal(s2.objects.c1.y, 12);
  assert.equal(s2.objects.c1.store?.energy, 80);
  assert.equal('X' in (s2.objects.c1.store ?? {}), false);
  assert.equal('say' in s2.objects.c1, false);
  assert.equal(s2.objects.s1, undefined);
  assert.equal(s2.users.u1.username, 'AlicePrime');
  assert.equal(s2.users.u2.username, 'Bob');
  assert.equal(s2.visual, '');

  // Ensure prev state s1 was not mutated
  assert.equal(s1.objects.c1.x, 10);
  assert.equal(s1.objects.s1?.name, 'Spawn1');
  assert.equal(mergeObjectPatch({a: 1}, null), null);
});

test('parseRoomFlags parses pipe strings (5-part & 6-part) and object arrays cleanly', () => {
  const fromPipe = parseRoomFlags('Alpha~1~6~12~34|Beta~4~10~W14N23~5~8|Broken~1~2', 'W14N23');
  assert.equal(fromPipe.length, 2);
  assert.deepEqual(
    {name: fromPipe[0].name, color: fromPipe[0].color, secondaryColor: fromPipe[0].secondaryColor, x: fromPipe[0].x, y: fromPipe[0].y},
    {name: 'Alpha', color: 1, secondaryColor: 6, x: 12, y: 34},
  );
  assert.deepEqual(
    {name: fromPipe[1].name, x: fromPipe[1].x, y: fromPipe[1].y, room: fromPipe[1].room},
    {name: 'Beta', x: 5, y: 8, room: 'W14N23'},
  );

  const fromArray = parseRoomFlags([
    {name: 'ArrFlag', color: 3, secondaryColor: 10, x: 25, y: 25},
    {name: 'OutOfBounds', color: 1, secondaryColor: 1, x: 99, y: 1},
  ]);
  assert.equal(fromArray.length, 1);
  assert.equal(fromArray[0].name, 'ArrFlag');
});

test('parseRoomVisuals parses c/r/l/p/t NDJSON, skips broken lines, and respects maxItems cap', () => {
  const ndjson = [
    '{"t":"c","x":10,"y":12,"s":{"radius":0.6,"fill":"#ff0000","opacity":0.8}}',
    'NOT_JSON{{{',
    '{"t":"r","x":1,"y":2,"w":4,"h":5,"s":{"stroke":"#00ff00"}}',
    '{"t":"l","x1":1,"y1":1,"x2":5,"y2":5,"s":{"color":"#00aaff","width":0.2}}',
    '{"t":"p","points":[[1,1],[2,2],[3,1]],"s":{"fill":"#ffffff","stroke":"#000000"}}',
    '{"t":"t","x":25,"y":25,"text":"Hello","s":{"color":"#ffff00","font":0.7,"align":"left"}}',
  ].join('\n');

  const items = parseRoomVisuals(ndjson);
  assert.equal(items.length, 5);
  assert.deepEqual(
    items.map(i => i.t),
    ['c', 'r', 'l', 'p', 't'],
  );
  assert.equal(items[4].t === 't' && items[4].text, 'Hello');

  // Verify cap enforcement (default 2000)
  const manyLines = Array.from({length: 2200}, (_, i) =>
    JSON.stringify({t: 'c', x: i % 50, y: Math.floor(i / 50), s: {radius: 0.2}}),
  ).join('\n');
  assert.equal(parseRoomVisuals(manyLines).length, 2000);
  assert.equal(parseRoomVisuals(manyLines, 10).length, 10);
});

test('parseRoomVisuals normalizes negative rect dimensions and drops zero/negative rect or circle sizes', () => {
  const ndjson = [
    // Negative width & height -> normalized origin + positive dimensions
    '{"t":"r","x":10,"y":12,"w":-4,"h":-3,"s":{"stroke":"#00ff00","strokeWidth":-0.5}}',
    // Negative width only
    '{"t":"r","x":8,"y":5,"w":-2,"h":3}',
    // Zero width or height -> dropped
    '{"t":"r","x":1,"y":1,"w":0,"h":4}',
    '{"t":"r","x":1,"y":1,"w":4,"h":0}',
    // Negative / zero radius circles -> dropped
    '{"t":"c","x":5,"y":5,"s":{"radius":-1.5}}',
    '{"t":"c","x":6,"y":6,"s":{"radius":0}}',
    // Valid circle with default radius and valid circle with explicit positive radius
    '{"t":"c","x":7,"y":7,"s":{"fill":"#ff0000"}}',
    '{"t":"c","x":8,"y":8,"s":{"radius":0.02,"strokeWidth":-1}}',
  ].join('\n');

  const items = parseRoomVisuals(ndjson);
  assert.equal(items.length, 4);

  const rectBothNeg = items[0];
  assert.equal(rectBothNeg.t, 'r');
  if (rectBothNeg.t === 'r') {
    assert.equal(rectBothNeg.x, 6);
    assert.equal(rectBothNeg.y, 9);
    assert.equal(rectBothNeg.w, 4);
    assert.equal(rectBothNeg.h, 3);
    assert.equal(rectBothNeg.strokeWidth, 0);
  }

  const rectNegW = items[1];
  assert.equal(rectNegW.t, 'r');
  if (rectNegW.t === 'r') {
    assert.equal(rectNegW.x, 6);
    assert.equal(rectNegW.y, 5);
    assert.equal(rectNegW.w, 2);
    assert.equal(rectNegW.h, 3);
  }

  const circleDefault = items[2];
  assert.equal(circleDefault.t, 'c');
  if (circleDefault.t === 'c') {
    assert.equal(circleDefault.radius, 0.15);
  }

  const circleSmall = items[3];
  assert.equal(circleSmall.t, 'c');
  if (circleSmall.t === 'c') {
    assert.ok(circleSmall.radius > 0);
    assert.equal(circleSmall.radius, 0.05);
    assert.equal(circleSmall.strokeWidth, 0);
  }
});

test('resolveLiveRoomWsStateChange preserves channelError and resolveRestSnapshotFinally clears stuck loading', () => {
  // 1. After channel_error, subsequent authenticated onStateChange must NOT overwrite status back to live or clear error
  const afterChannelErr = resolveLiveRoomWsStateChange(
    {status: 'error', loading: false, error: 'invalid room'},
    {connected: true, authenticated: true, reconnectAttempts: 0, lastError: null},
    {
      channelError: 'invalid room',
      hasReceivedWsFrame: false,
      restSnapshotSettled: true,
      restSnapshotError: null,
    },
  );
  assert.deepEqual(afterChannelErr, {
    status: 'error',
    loading: false,
    error: 'invalid room',
  });

  // 2. REST snapshot failed while WS is authenticated (no WS frame yet) -> loading must become false
  const afterRestFailedAuthed = resolveRestSnapshotFinally(
    {status: 'live', loading: true, error: null},
    {
      channelError: null,
      hasReceivedWsFrame: false,
      wsAuthenticated: true,
      restSnapshotError: 'HTTP 502',
    },
  );
  assert.deepEqual(afterRestFailedAuthed, {
    status: 'live',
    loading: false,
    error: null,
  });

  // 3. WS authenticated after REST already settled -> loading also clears to false
  const afterAuthWhenRestSettled = resolveLiveRoomWsStateChange(
    {status: 'connecting', loading: true, error: null},
    {connected: true, authenticated: true, reconnectAttempts: 0, lastError: null},
    {
      channelError: null,
      hasReceivedWsFrame: false,
      restSnapshotSettled: true,
      restSnapshotError: 'timeout',
    },
  );
  assert.deepEqual(afterAuthWhenRestSettled, {
    status: 'live',
    loading: false,
    error: null,
  });

  // 4. REST snapshot failed and WS is already in error without message -> surface REST error and end loading
  const afterBothFailed = resolveRestSnapshotFinally(
    {status: 'error', loading: true, error: null},
    {
      channelError: null,
      hasReceivedWsFrame: false,
      wsAuthenticated: false,
      restSnapshotError: '房间快照加载失败',
    },
  );
  assert.deepEqual(afterBothFailed, {
    status: 'error',
    loading: false,
    error: '房间快照加载失败',
  });

  // 5. Background pause transitions live room gracefully to reconnecting without error
  const afterBackgroundPause = resolveLiveRoomWsStateChange(
    {status: 'live', loading: false, error: null},
    {connected: false, authenticated: false, paused: true, reconnectAttempts: 0, lastError: null},
    {
      channelError: null,
      hasReceivedWsFrame: true,
      restSnapshotSettled: true,
      restSnapshotError: null,
    },
  );
  assert.deepEqual(afterBackgroundPause, {
    status: 'reconnecting',
    loading: false,
    error: null,
  });
});

test('getObjectsAtTile and normalizeRoomObjects prioritize user-relevant objects and extract action beams', () => {
  const state = bootstrapRoomStateFromObjects(
    [
      {_id: 'r1', type: 'road', x: 20, y: 20},
      {_id: 'rm1', type: 'rampart', x: 20, y: 20, user: 'u1', hits: 1000, hitsMax: 1000},
      {_id: 'sp1', type: 'spawn', name: 'Spawn1', x: 20, y: 20, user: 'u1', store: {energy: 300}, storeCapacityResource: {energy: 300}},
      {_id: 'cr1', type: 'creep', name: 'worker_1', x: 20, y: 20, user: 'u1', actionLog: {repair: {x: 20, y: 21}}},
      {_id: 'tb1', type: 'tombstone', x: 20, y: 20, store: {energy: 50}},
      {_id: 'tw1', type: 'tower', x: 22, y: 20, user: 'u1', actionLog: {attack: {x: 30, y: 20}}},
    ],
    {u1: {username: 'Tester'}},
    5000,
  );

  const atTile = getObjectsAtTile(state.objects, 20, 20);
  assert.deepEqual(
    atTile.map(o => o.type),
    ['creep', 'spawn', 'rampart', 'tombstone', 'road'],
  );

  const normalized = normalizeRoomObjects(state, 'u1', 'W1N1');
  assert.equal(normalized.roadCoords.has('20,20'), true);
  assert.equal(normalized.actionBeams.length, 2);
  assert.equal(normalized.summary.myCreeps, 1);
  assert.equal(normalized.summary.energyAvailable, 300);
  assert.equal(normalized.summary.energyCapacity, 300);
  assert.equal(normalized.summary.towerCount, 1);

  const neighbors = computeNeighborRooms('W0N0');
  assert.deepEqual(neighbors, {north: 'W0N1', south: 'W0S0', west: 'W1N0', east: 'E0N0'});
});

test('live-room-inspector summarizes store (modern & legacy), creep body, display titles, and sections', () => {
  const creep = {
    _id: 'c_test',
    type: 'creep',
    name: 'defender_1',
    x: 32,
    y: 21,
    user: 'u1',
    hits: 2_800,
    hitsMax: 3_000,
    ageTime: 10_500,
    store: {energy: 120, XLH2O: 50},
    storeCapacity: 200,
    say: {message: '⚔'},
    body: [
      {type: 'tough', hits: 0, boost: 'XGHO2'},
      {type: 'tough', hits: 100, boost: 'XGHO2'},
      {type: 'attack', hits: 100, boost: 'XUH2O'},
      {type: 'move', hits: 100},
      {type: 'move', hits: 100},
    ],
  };

  const prevLocale = getActiveLocale();
  setActiveLocale('zh-Hans');
  try {
    assert.equal(getObjectDisplayTitle(creep), 'creep · defender_1');
    assert.equal(getObjectDisplayTitle(creep, 'en'), 'Creep · defender_1');

  const bodySummary = summarizeCreepBody(creep.body);
  assert.ok(bodySummary);
  assert.equal(bodySummary.totalParts, 5);
  assert.equal(bodySummary.activeParts, 4);
  assert.equal(bodySummary.damagedParts, 1);
  assert.equal(bodySummary.boostedParts, 3);
  const toughPart = bodySummary.parts.find(p => p.type === 'tough');
  assert.equal(toughPart?.color, CREEP_BODY_PART_COLORS.tough);
  assert.equal(toughPart?.boostType, 'XGHO2');
  assert.equal(toughPart?.active, 1);
  assert.equal(toughPart?.total, 2);

  const storeModern = summarizeObjectStore(creep);
  assert.equal(storeModern.used, 170);
  assert.equal(storeModern.capacity, 200);
  assert.equal(storeModern.resources[0].type, 'energy');

  const legacyTower = {
    _id: 'tw_legacy',
    type: 'tower',
    x: 10,
    y: 10,
    energy: 800,
    energyCapacity: 1_000,
  };
  const storeLegacy = summarizeObjectStore(legacyTower);
  assert.equal(storeLegacy.used, 800);
  assert.equal(storeLegacy.capacity, 1_000);

  // Natural sources, minerals, and powerBanks use dedicated cards instead of generic store table
  assert.deepEqual(
    summarizeObjectStore({_id: 'src1', type: 'source', x: 10, y: 10, energy: 2_500, energyCapacity: 3_000}),
    {used: 0, capacity: null, resources: []},
  );
  assert.deepEqual(
    summarizeObjectStore({_id: 'min1', type: 'mineral', x: 12, y: 10, mineralType: 'U', mineralAmount: 50_000}),
    {used: 0, capacity: null, resources: []},
  );
  assert.deepEqual(
    summarizeObjectStore({_id: 'pb1', type: 'powerBank', x: 14, y: 10, power: 4_500}),
    {used: 0, capacity: null, resources: []},
  );

  const report = buildObjectInspectSections(creep, {u1: {username: 'DemoCommander'}}, 10_000, 'u1');
  assert.equal(report.owner?.username, 'DemoCommander');
  assert.equal(report.owner?.isMe, true);
  assert.equal(report.ttl, 500);
  assert.equal(report.say, '⚔');
  assert.equal(report.hits?.label, '血量');
  assert.equal(report.hits?.tone, 'success');
  assert.equal(report.fatigue, 0);
  // Plain creep has no extra base fields (coords/hits/ttl/fatigue/say already shown in header/vitals)
  assert.equal(report.sections.some(s => s.id === 'base'), false);

  const tiredCreepReport = buildObjectInspectSections(
    {...creep, fatigue: 14, hits: 900, hitsMax: 3_000},
    {u1: {username: 'DemoCommander'}},
    10_000,
    'u1',
  );
  assert.equal(tiredCreepReport.fatigue, 14);
  assert.equal(tiredCreepReport.hits?.tone, 'danger');

  const powerCreepReport = buildObjectInspectSections(
    {_id: 'pc1', type: 'powerCreep', name: 'Operator_1', x: 20, y: 20, hits: 5_000, hitsMax: 5_000},
    {},
    10_000,
    'u1',
  );
  assert.equal(powerCreepReport.hits?.label, '血量');
  assert.equal(powerCreepReport.fatigue, null);

  // Rampart / constructedWall use absolute durability thresholds instead of 300M ratio
  const strongRampart = buildObjectInspectSections(
    {
      _id: 'rm_strong',
      type: 'rampart',
      x: 31,
      y: 21,
      user: 'u1',
      hits: 3_500_000,
      hitsMax: 300_000_000,
      isPublic: false,
      decayTime: 10_080,
    },
    {u1: {username: 'DemoCommander'}},
    10_000,
    'u1',
  );
  assert.equal(strongRampart.hits?.label, '耐久');
  assert.equal(strongRampart.hits?.tone, 'success');
  assert.equal(strongRampart.fatigue, null);
  assert.ok(strongRampart.sections.some(s => s.id === 'base'));

  const midWall = buildObjectInspectSections(
    {_id: 'wall_mid', type: 'constructedWall', x: 31, y: 16, hits: 250_000, hitsMax: 300_000_000},
    {},
    10_000,
    'u1',
  );
  assert.equal(midWall.hits?.label, '耐久');
  assert.equal(midWall.hits?.tone, 'warning');
  assert.equal(midWall.sections.some(s => s.id === 'base'), false);

  const weakRampart = buildObjectInspectSections(
    {_id: 'rm_weak', type: 'rampart', x: 31, y: 22, hits: 20_000, hitsMax: 300_000_000},
    {},
    10_000,
    'u1',
  );
  assert.equal(weakRampart.hits?.tone, 'danger');

  const controllerReport = buildObjectInspectSections(
    {
      _id: 'ctrl1',
      type: 'controller',
      x: 14,
      y: 37,
      user: 'u1',
      level: 8,
      downgradeTime: 210_000,
      safeModeAvailable: 4,
      sign: {text: 'Official Client', username: 'DemoCommander'},
    },
    {u1: {username: 'DemoCommander'}},
    10_000,
    'u1',
  );
  assert.equal(controllerReport.title, '控制器 · RCL 8');
  assert.ok(controllerReport.sections.some(s => s.id === 'controller'));

  setActiveLocale('en');
  assert.equal(
    buildObjectInspectSections(
      {_id: 'ctrl1', type: 'controller', x: 14, y: 37, user: 'u1', level: 8},
      {u1: {username: 'DemoCommander'}},
      10_000,
      'u1',
    ).title,
    'Controller · RCL 8',
  );
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('createDemoLiveRoomSession and stepDemoLiveRoomState run smoothly without wall collisions or mutation', () => {
  const session = createDemoLiveRoomSession('W14N23', 'shard0');
  assert.equal(isValidTerrainString(session.terrainEncoded), true);

  let current = session.state;
  const startTick = current.gameTime!;
  const startHaulerPos = `${current.objects.demo_creep_haul_1.x},${current.objects.demo_creep_haul_1.y}`;

  for (let i = 0; i < 20; i++) {
    const next = stepDemoLiveRoomState(current);
    assert.equal(next.gameTime, current.gameTime! + 1);
    const normalized = normalizeRoomObjects(next, DEMO_USER_ID, 'W14N23');
    // 12 active friendly creeps, 2 spawning creeps and a deployed PowerCreep
    assert.equal(normalized.summary.myCreeps, 15);
    assert.equal(normalized.summary.spawningCount, 2);
    assert.equal(normalized.summary.hostileCreeps, next.objects.demo_invader_1 ? 1 : 0);
    assert.ok(normalized.actionBeams.length >= 6);
    assert.ok(normalized.visuals.length >= 4);
    assert.equal(normalized.flags.length, 2);

    // Ensure every creep stays on passable terrain (not wall '1')
    for (const obj of normalized.byLayer.dynamic) {
      const ch = session.terrainEncoded[obj.y * 50 + obj.x];
      assert.notEqual(ch, '1', `${obj._id} stepped onto wall at (${obj.x},${obj.y})`);
    }
    current = next;
  }

  assert.ok(session.state.objects.demo_invader_1);
  assert.equal(current.objects.demo_invader_1, undefined);
  assert.equal(current.gameTime, startTick + 20);
  const endHaulerPos = `${current.objects.demo_creep_haul_1.x},${current.objects.demo_creep_haul_1.y}`;
  assert.notEqual(endHaulerPos, startHaulerPos);
  // Original initial state unchanged
  assert.equal(session.state.gameTime, startTick);
});

test('drawOverlayCanvas aligns RoomVisual.rect by +0.5 tile, handles negative w/h, fill/stroke defaults, and 2000 cap', () => {
  assert.equal(MAX_VISUAL_ITEMS, 2000);

  const fillRectCalls: Array<{x: number; y: number; w: number; h: number; fillStyle: string}> = [];
  const strokeRectCalls: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    strokeStyle: string;
    lineWidth: number;
  }> = [];

  const mockCtx: Record<string, any> = {
    globalAlpha: 1,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineJoin: 'miter',
    lineCap: 'butt',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    closePath: () => {},
    rect: () => {},
    clip: () => {},
    arc: () => {},
    moveTo: () => {},
    lineTo: () => {},
    quadraticCurveTo: () => {},
    setLineDash: () => {},
    fill: () => {},
    stroke: () => {},
    fillText: () => {},
    strokeText: () => {},
    measureText: (text: string) => ({
      width: text.length * 8,
      actualBoundingBoxAscent: 8,
      actualBoundingBoxDescent: 2,
    }),
    fillRect: (x: number, y: number, w: number, h: number) => {
      fillRectCalls.push({x, y, w, h, fillStyle: mockCtx.fillStyle});
    },
    strokeRect: (x: number, y: number, w: number, h: number) => {
      strokeRectCalls.push({
        x,
        y,
        w,
        h,
        strokeStyle: mockCtx.strokeStyle,
        lineWidth: mockCtx.lineWidth,
      });
    },
  };

  const visuals = [
    // Positive rect: (10, 10, 2, 2) -> aligned at (10.5, 10.5)
    JSON.stringify({t: 'r', x: 10, y: 10, w: 2, h: 2, s: {stroke: '#ffff00'}}),
    // Negative width & height: (12, 12, -2, -3) -> normalized top-left (10, 9), +0.5 => (10.5, 9.5)
    JSON.stringify({
      t: 'r',
      x: 12,
      y: 12,
      w: -2,
      h: -3,
      s: {fill: '#00ffcc', stroke: 'transparent'},
    }),
    // Empty/null/transparent fill should NOT fillRect
    JSON.stringify({t: 'r', x: 1, y: 1, w: 3, h: 3, s: {fill: '', stroke: '#ff00ff', strokeWidth: 0.2}}),
    JSON.stringify({t: 'r', x: 2, y: 2, w: 3, h: 3, s: {fill: null, stroke: '#00ff00'}}),
    JSON.stringify({t: 'r', x: 3, y: 3, w: 3, h: 3, s: {fill: 'transparent'}}),
  ].join('\n');

  drawOverlayCanvas(mockCtx as unknown as CanvasRenderingContext2D, {
    width: 1200,
    height: 1200,
    camera: {tilePx: 20, offsetX: 100, offsetY: 50},
    layers: {visuals: true, effects: false, labels: false, grid: false},
    visualStr: visuals,
    objects: [],
    users: {},
    currentUserId: null,
    selectedTile: null,
  });

  // Only the first two rects should fill (default #ffffff and explicit #00ffcc)
  assert.equal(fillRectCalls.length, 2);
  assert.deepEqual(fillRectCalls[0], {
    x: 100 + 10.5 * 20,
    y: 50 + 10.5 * 20,
    w: 40,
    h: 40,
    fillStyle: '#ffffff',
  });
  assert.deepEqual(fillRectCalls[1], {
    x: 100 + 10.5 * 20,
    y: 50 + 9.5 * 20,
    w: 40,
    h: 60,
    fillStyle: '#00ffcc',
  });

  // Rects with valid stroke (#ffff00 default 0.1, #ff00ff 0.2, #00ff00 default 0.1)
  assert.equal(strokeRectCalls.length, 3);
  assert.equal(strokeRectCalls[0].x, 100 + 10.5 * 20);
  assert.equal(strokeRectCalls[0].y, 50 + 10.5 * 20);
  assert.equal(strokeRectCalls[0].lineWidth, 2); // 20 * 0.1
  assert.equal(strokeRectCalls[1].lineWidth, 4); // 20 * 0.2
  assert.equal(strokeRectCalls[2].strokeStyle, '#00ff00');

  // Verify 2000-item limit in drawOverlayCanvas
  fillRectCalls.length = 0;
  const overLimit = Array(2100).fill('{"t":"r","x":1,"y":1,"w":1,"h":1}').join('\n');
  drawOverlayCanvas(mockCtx as unknown as CanvasRenderingContext2D, {
    width: 1200,
    height: 1200,
    camera: {tilePx: 20, offsetX: 0, offsetY: 0},
    layers: {visuals: true, effects: false, labels: false, grid: false},
    visualStr: overLimit,
    objects: [],
    users: {},
    currentUserId: null,
    selectedTile: null,
  });
  assert.equal(fillRectCalls.length, 2000);
});

test('resolveStrokeDashStyle and drawOverlayCanvas enforce butt-cap dashed lines, dotted cadence, and same-frame layering', () => {
  const dashed = resolveStrokeDashStyle('dashed', 0.2, 30);
  assert.equal(dashed.lineCap, 'butt');
  assert.equal(dashed.lineJoin, 'miter');
  assert.equal(dashed.lineWidthPx, 6);
  assert.deepEqual(dashed.lineDash, [6.6, 7.5]); // gap >= lineWidthPx * 1.25 so dashes never merge

  const dotted = resolveStrokeDashStyle('dotted', 0.15, 20);
  assert.equal(dotted.lineCap, 'round');
  assert.equal(dotted.lineJoin, 'round');
  assert.equal(dotted.lineWidthPx, 3);
  assert.deepEqual(dotted.lineDash, [0.8, 5.4]);

  const solid = resolveStrokeDashStyle(undefined, 0.1, 20);
  assert.equal(solid.lineCap, 'round');
  assert.equal(solid.lineJoin, 'round');
  assert.deepEqual(solid.lineDash, []);

  const strokeRecords: Array<{
    lineCap: CanvasLineCap;
    lineJoin: CanvasLineJoin;
    lineWidth: number;
    dash: number[];
  }> = [];
  let lastDash: number[] = [];

  const mockCtx: Record<string, any> = {
    globalAlpha: 1,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineJoin: 'round',
    lineCap: 'round',
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    closePath: () => {},
    rect: () => {},
    clip: () => {},
    setLineDash: (d: number[]) => {
      lastDash = [...d];
    },
    fillRect: () => {},
    strokeRect: () => {
      strokeRecords.push({
        lineCap: mockCtx.lineCap,
        lineJoin: mockCtx.lineJoin,
        lineWidth: mockCtx.lineWidth,
        dash: lastDash,
      });
    },
  };

  const controllerBox = JSON.stringify({
    t: 'r',
    x: 10,
    y: 33,
    w: 7,
    h: 7,
    s: {fill: 'transparent', stroke: '#888', lineStyle: 'dashed', strokeWidth: 0.2, opacity: 0.5},
  });
  const dottedBox = JSON.stringify({
    t: 'r',
    x: 2,
    y: 2,
    w: 3,
    h: 3,
    s: {fill: 'transparent', stroke: '#38BDF8', lineStyle: 'dotted', strokeWidth: 0.1},
  });

  const visualStr = [controllerBox, `  ${controllerBox}  `, controllerBox, dottedBox].join('\n');

  drawOverlayCanvas(mockCtx as unknown as CanvasRenderingContext2D, {
    width: 1200,
    height: 1200,
    camera: {tilePx: 30, offsetX: 0, offsetY: 0},
    layers: {visuals: true, effects: false, labels: false, grid: false},
    visualStr,
    objects: [],
    users: {},
    currentUserId: null,
    selectedTile: null,
  });

  assert.equal(strokeRecords.length, 4);
  assert.deepEqual(strokeRecords[1], strokeRecords[0]);
  assert.deepEqual(strokeRecords[2], strokeRecords[0]);
  assert.equal(strokeRecords[0].lineCap, 'butt');
  assert.equal(strokeRecords[0].lineJoin, 'miter');
  assert.equal(strokeRecords[0].lineWidth, 6);
  assert.deepEqual(strokeRecords[0].dash, [6.6, 7.5]);
  assert.equal(strokeRecords[3].lineCap, 'round');
  assert.equal(strokeRecords[3].lineJoin, 'round');
});

test('selectActiveRoomFrameData blocks stale room/shard terrain and state during room switch', () => {
  const emptyState = createEmptyLiveRoomState();
  const roomAState = bootstrapRoomStateFromObjects(
    [{_id: 'cw1', type: 'constructedWall', x: 10, y: 10}],
    {},
    500,
  );
  const historyAState = bootstrapRoomStateFromObjects(
    [{_id: 'c1', type: 'creep', x: 12, y: 12, user: 'u1'}],
    {},
    450,
  );
  const terrainA = '1'.repeat(2500);

  // 1. Live mode matching active room & shard (case-insensitive room name)
  assert.equal(
    isRoomStoreMatchingActive({
      activeRoomName: 'W1N1',
      activeShard: 'shard0',
      storeRoomName: ' w1n1 ',
      storeShard: 'shard0',
    }),
    true,
  );
  const matchedLive = selectActiveRoomFrameData({
    activeRoomName: 'W1N1',
    activeShard: 'shard0',
    liveStoreRoomName: 'W1N1',
    liveStoreShard: 'shard0',
    liveTerrainEncoded: terrainA,
    liveRoomState: roomAState,
    historyActive: false,
    historyStoreRoomName: null,
    historyStoreShard: null,
    historyRoomState: null,
    emptyState,
  });
  assert.equal(matchedLive.isLiveStoreMatched, true);
  assert.equal(matchedLive.terrainEncoded, terrainA);
  assert.equal(matchedLive.roomState, roomAState);

  // 2. Room switch frame before parent openRoom runs: active is W2N1 while store still holds W1N1
  const switchedRoom = selectActiveRoomFrameData({
    activeRoomName: 'W2N1',
    activeShard: 'shard0',
    liveStoreRoomName: 'W1N1',
    liveStoreShard: 'shard0',
    liveTerrainEncoded: terrainA,
    liveRoomState: roomAState,
    historyActive: false,
    historyStoreRoomName: null,
    historyStoreShard: null,
    historyRoomState: null,
    emptyState,
  });
  assert.equal(switchedRoom.isLiveStoreMatched, false);
  assert.equal(switchedRoom.terrainEncoded, null);
  assert.equal(switchedRoom.roomState, emptyState);

  // 3. Cross-shard switch with identical roomName: shard0 -> shard1 must also block stale data
  const switchedShard = selectActiveRoomFrameData({
    activeRoomName: 'W1N1',
    activeShard: 'shard1',
    liveStoreRoomName: 'W1N1',
    liveStoreShard: 'shard0',
    liveTerrainEncoded: terrainA,
    liveRoomState: roomAState,
    historyActive: false,
    historyStoreRoomName: null,
    historyStoreShard: null,
    historyRoomState: null,
    emptyState,
  });
  assert.equal(switchedShard.isLiveStoreMatched, false);
  assert.equal(switchedShard.terrainEncoded, null);
  assert.equal(switchedShard.roomState, emptyState);

  // 4. History mode: blocks previous room's historyRoomState & terrain during switch
  const historySwitched = selectActiveRoomFrameData({
    activeRoomName: 'W2N1',
    activeShard: 'shard0',
    liveStoreRoomName: 'W1N1',
    liveStoreShard: 'shard0',
    liveTerrainEncoded: terrainA,
    liveRoomState: roomAState,
    historyActive: true,
    historyStoreRoomName: 'W1N1',
    historyStoreShard: 'shard0',
    historyRoomState: historyAState,
    emptyState,
  });
  assert.equal(historySwitched.isLiveStoreMatched, false);
  assert.equal(historySwitched.isHistoryStoreMatched, false);
  assert.equal(historySwitched.terrainEncoded, null);
  assert.equal(historySwitched.roomState, emptyState);

  // 5. History mode matching active room & shard
  const historyMatched = selectActiveRoomFrameData({
    activeRoomName: 'W1N1',
    activeShard: 'shard0',
    liveStoreRoomName: 'W1N1',
    liveStoreShard: 'shard0',
    liveTerrainEncoded: terrainA,
    liveRoomState: roomAState,
    historyActive: true,
    historyStoreRoomName: 'W1N1',
    historyStoreShard: 'shard0',
    historyRoomState: historyAState,
    emptyState,
  });
  assert.equal(historyMatched.isLiveStoreMatched, true);
  assert.equal(historyMatched.isHistoryStoreMatched, true);
  assert.equal(historyMatched.terrainEncoded, terrainA);
  assert.equal(historyMatched.roomState, historyAState);
});

test('selectHistoryRoomFrameData strictly gates history terrain and state without live store dependency', () => {
  const emptyState = createEmptyLiveRoomState();
  const historyState = bootstrapRoomStateFromObjects(
    [{_id: 'c1', type: 'creep', x: 12, y: 12, user: 'u1'}],
    {},
    10200,
  );
  const terrainA = '1'.repeat(2500);

  const matched = selectHistoryRoomFrameData({
    activeRoomName: 'W1N1',
    activeShard: 'shard0',
    historyActive: true,
    historyStoreRoomName: ' w1n1 ',
    historyStoreShard: 'shard0',
    historyTerrainEncoded: terrainA,
    historyRoomState: historyState,
    emptyState,
  });
  assert.equal(matched.isHistoryStoreMatched, true);
  assert.equal(matched.terrainEncoded, terrainA);
  assert.equal(matched.roomState, historyState);

  const loadingChunk = selectHistoryRoomFrameData({
    activeRoomName: 'W1N1',
    activeShard: 'shard0',
    historyActive: true,
    historyStoreRoomName: 'W1N1',
    historyStoreShard: 'shard0',
    historyTerrainEncoded: terrainA,
    historyRoomState: null,
    emptyState,
  });
  assert.equal(loadingChunk.isHistoryStoreMatched, true);
  assert.equal(loadingChunk.terrainEncoded, terrainA);
  assert.equal(loadingChunk.roomState, emptyState);

  const switchedRoom = selectHistoryRoomFrameData({
    activeRoomName: 'W2N1',
    activeShard: 'shard0',
    historyActive: true,
    historyStoreRoomName: 'W1N1',
    historyStoreShard: 'shard0',
    historyTerrainEncoded: terrainA,
    historyRoomState: historyState,
    emptyState,
  });
  assert.equal(switchedRoom.isHistoryStoreMatched, false);
  assert.equal(switchedRoom.terrainEncoded, null);
  assert.equal(switchedRoom.roomState, emptyState);

  const switchedShard = selectHistoryRoomFrameData({
    activeRoomName: 'W1N1',
    activeShard: 'shard1',
    historyActive: true,
    historyStoreRoomName: 'W1N1',
    historyStoreShard: 'shard0',
    historyTerrainEncoded: terrainA,
    historyRoomState: historyState,
    emptyState,
  });
  assert.equal(switchedShard.isHistoryStoreMatched, false);
  assert.equal(switchedShard.terrainEncoded, null);
  assert.equal(switchedShard.roomState, emptyState);

  const inactive = selectHistoryRoomFrameData({
    activeRoomName: 'W1N1',
    activeShard: 'shard0',
    historyActive: false,
    historyStoreRoomName: 'W1N1',
    historyStoreShard: 'shard0',
    historyTerrainEncoded: terrainA,
    historyRoomState: historyState,
    emptyState,
  });
  assert.equal(inactive.isHistoryStoreMatched, false);
  assert.equal(inactive.terrainEncoded, null);
  assert.equal(inactive.roomState, emptyState);
});

test('mergeObjectPatch preserves full 50-part boosted creep body array across indexed WebSocket damage and heal deltas', () => {
  const fullBody = [
    ...Array.from({length: 10}, () => ({type: 'tough', hits: 100, boost: 'XGHO2'})),
    ...Array.from({length: 20}, () => ({type: 'attack', hits: 100, boost: 'XUH2O'})),
    ...Array.from({length: 10}, () => ({type: 'heal', hits: 100, boost: 'XLHO2'})),
    ...Array.from({length: 10}, () => ({type: 'move', hits: 100, boost: 'XZHO2'})),
  ];

  const baseState = bootstrapRoomStateFromObjects(
    [
      {
        _id: 'creep_50',
        type: 'creep',
        name: 'Quad_Tank_1',
        x: 20,
        y: 20,
        user: 'u1',
        hits: 5000,
        hitsMax: 5000,
        body: fullBody,
      },
    ],
    {u1: {username: 'Tester'}},
    1000,
  );

  // Screeps WS indexed delta: part 0 destroyed (0 hits), part 1 wounded (37 hits)
  const damagedState = applyRoomDelta(baseState, {
    gameTime: 1001,
    objects: {
      creep_50: {
        hits: 4837,
        body: {
          '0': {hits: 0},
          '1': {hits: 37},
        },
      },
    },
  });

  const damagedCreep = damagedState.objects.creep_50;
  assert.equal(Array.isArray(damagedCreep.body), true);
  assert.equal(damagedCreep.body?.length, 50);
  assert.deepEqual(damagedCreep.body?.[0], {type: 'tough', hits: 0, boost: 'XGHO2'});
  assert.deepEqual(damagedCreep.body?.[1], {type: 'tough', hits: 37, boost: 'XGHO2'});
  assert.deepEqual(damagedCreep.body?.[2], {type: 'tough', hits: 100, boost: 'XGHO2'});
  assert.deepEqual(damagedCreep.body?.[49], {type: 'move', hits: 100, boost: 'XZHO2'});

  const damagedSummary = summarizeCreepBody(damagedCreep.body);
  assert.ok(damagedSummary);
  assert.equal(damagedSummary.totalParts, 50);
  assert.equal(damagedSummary.activeParts, 49);
  assert.equal(damagedSummary.damagedParts, 2);
  assert.equal(damagedSummary.woundedParts, 1);
  assert.equal(damagedSummary.destroyedParts, 1);
  assert.equal(damagedSummary.totalHits, 4837);
  assert.equal(damagedSummary.maxHits, 5000);
  assert.equal(damagedSummary.orderedParts.length, 50);
  assert.equal(damagedSummary.orderedParts[0].status, 'destroyed');
  assert.equal(damagedSummary.orderedParts[0].hits, 0);
  assert.equal(damagedSummary.orderedParts[1].status, 'damaged');
  assert.equal(damagedSummary.orderedParts[1].hits, 37);
  assert.equal(damagedSummary.orderedParts[1].healthPercent, 37);
  assert.equal(damagedSummary.orderedParts[2].status, 'intact');
  const toughCategory = damagedSummary.parts.find(p => p.type === 'tough');
  assert.equal(toughCategory?.active, 9);
  assert.equal(toughCategory?.total, 10);
  assert.equal(toughCategory?.hits, 837);
  assert.equal(toughCategory?.maxHits, 1000);

  // Screeps WS heal delta: part 0 and part 1 healed back to 100 hits
  const healedState = applyRoomDelta(damagedState, {
    gameTime: 1002,
    objects: {
      creep_50: {
        hits: 5000,
        body: {
          '0': {hits: 100},
          '1': {hits: 100},
        },
      },
    },
  });

  const healedCreep = healedState.objects.creep_50;
  assert.equal(Array.isArray(healedCreep.body), true);
  assert.equal(healedCreep.body?.length, 50);
  assert.deepEqual(healedCreep.body?.[0], {type: 'tough', hits: 100, boost: 'XGHO2'});
  assert.deepEqual(healedCreep.body?.[1], {type: 'tough', hits: 100, boost: 'XGHO2'});
  const healedSummary = summarizeCreepBody(healedCreep.body);
  assert.equal(healedSummary?.activeParts, 50);
  assert.equal(healedSummary?.damagedParts, 0);
  assert.equal(healedSummary?.woundedParts, 0);
  assert.equal(healedSummary?.destroyedParts, 0);
  assert.equal(healedSummary?.totalHits, 5000);
});

test('buildObjectInspectSections covers controller RCL thresholds, nextDecayTime, and all 8 live room object categories', () => {
  const prevLocale = getActiveLocale();
  setActiveLocale('zh-Hans');
  try {
  const nowTick = 250_000;
  const nowMs = 1_750_000_000_000;
  const users = {u1: {username: 'SeasonAce'}};

  // 1. Controller RCL 5 without progressTotal -> uses CONTROLLER_LEVEL_PROGRESS_TOTAL[5] + power/upgradeBlocked
  const ctrlRcl5 = buildObjectInspectSections(
    {
      _id: 'ctrl5',
      type: 'controller',
      x: 25,
      y: 25,
      user: 'u1',
      level: 5,
      progress: 607_500,
      isPowerEnabled: true,
      upgradeBlocked: nowTick + 450,
    },
    users,
    nowTick,
    'u1',
    nowMs,
  );
  assert.ok(ctrlRcl5.progress);
  assert.equal(ctrlRcl5.hits, null);
  assert.equal(ctrlRcl5.progress?.total, CONTROLLER_LEVEL_PROGRESS_TOTAL[5]);
  assert.equal(ctrlRcl5.progress?.current, 607_500);
  assert.equal(ctrlRcl5.progress?.percent, 50);
  const ctrlSection = ctrlRcl5.sections.find(s => s.id === 'controller');
  assert.ok(ctrlSection);
  assert.equal(ctrlSection?.rows.some(r => r.label === '升级进度'), false);
  assert.ok(ctrlSection?.rows.some(r => r.label === 'Power 状态' && r.value === '已启用'));
  assert.ok(ctrlSection?.rows.some(r => r.label === '升级封锁' && r.value.includes('450')));

  // Controller RCL 7 downgrade edge (progress > progressTotal) keeps raw current/total & clamps bar to 100 without duplicating row
  const ctrlOverflow = buildObjectInspectSections(
    {_id: 'ctrl7', type: 'controller', x: 25, y: 25, user: 'u1', level: 7, progress: 12_000_000},
    users,
    nowTick,
    'u1',
    nowMs,
  );
  assert.equal(ctrlOverflow.hits, null);
  assert.equal(ctrlOverflow.progress?.current, 12_000_000);
  assert.equal(ctrlOverflow.progress?.total, CONTROLLER_LEVEL_PROGRESS_TOTAL[7]);
  assert.equal(ctrlOverflow.progress?.percent, 100);
  const ctrlOverflowSec = ctrlOverflow.sections.find(s => s.id === 'controller');
  assert.equal(ctrlOverflowSec?.rows.some(r => r.label === '升级进度'), false);

  // 2. nextDecayTime compatibility (road, container, rampart)
  for (const type of ['road', 'container', 'rampart'] as const) {
    const rep = buildObjectInspectSections(
      {_id: `dec_${type}`, type, x: 10, y: 10, nextDecayTime: nowTick + 320},
      users,
      nowTick,
      'u1',
      nowMs,
    );
    const baseSec = rep.sections.find(s => s.id === 'base');
    assert.ok(baseSec?.rows.some(r => r.label === '衰减倒计时' && r.value.includes('320')));
  }

  // 3. Tombstone flat fields (creepName, creepTicksToLive, creepBody string[], creepSaying) & Ruin (structureType, destroyTime)
  const tomb = buildObjectInspectSections(
    {
      _id: 'tb_flat',
      type: 'tombstone',
      x: 15,
      y: 16,
      creepName: 'hauler_9',
      creepTicksToLive: 412,
      creepBody: [...Array(33).fill('carry'), ...Array(17).fill('move')],
      creepSaying: 'gg',
      decayTime: nowTick + 90,
      store: {energy: 300},
    },
    users,
    nowTick,
    'u1',
    nowMs,
  );
  assert.equal(tomb.title, '墓碑 · hauler_9');
  const tombSec = tomb.sections.find(s => s.id === 'tombstone');
  assert.ok(tombSec);
  assert.ok(tombSec?.rows.some(r => r.label === '原 creep' && r.value === 'hauler_9'));
  assert.ok(tombSec?.rows.some(r => r.label === '阵亡前剩余寿命' && r.value.includes('412')));
  assert.ok(tombSec?.rows.some(r => r.label === '身体规格' && r.value === '50 部件 · CARRY×33 MOVE×17'));
  assert.ok(tombSec?.rows.some(r => r.label === '遗言' && r.value.includes('gg')));

  const ruin = buildObjectInspectSections(
    {
      _id: 'rn_flat',
      type: 'ruin',
      x: 18,
      y: 19,
      structureType: 'storage',
      destroyTime: nowTick - 125,
      decayTime: nowTick + 500,
    },
    users,
    nowTick,
    'u1',
    nowMs,
  );
  assert.equal(ruin.title, '废墟 · 仓库');
  const ruinSec = ruin.sections.find(s => s.id === 'ruin');
  assert.ok(ruinSec?.rows.some(r => r.label === '原建筑类型' && r.value === '仓库'));
  assert.ok(ruinSec?.rows.some(r => r.label === '已摧毁时长' && r.value.includes('125')));

  // 4. Source, Mineral (density 1~4), Deposit
  const srcRep = buildObjectInspectSections(
    {_id: 'src_1', type: 'source', x: 5, y: 5, energy: 1_800, nextRegenerationTime: nowTick + 140},
    users,
    nowTick,
    'u1',
    nowMs,
  );
  assert.equal(srcRep.store.resources.length, 0);
  const srcSec = srcRep.sections.find(s => s.id === 'source');
  assert.ok(srcSec?.rows.some(r => r.label === '当前能量' && r.value === '1,800 / 3,000'));
  assert.ok(srcSec?.rows.some(r => r.label === '再生倒计时' && r.value.includes('140')));

  const minRep = buildObjectInspectSections(
    {_id: 'min_1', type: 'mineral', x: 6, y: 6, mineralType: 'X', mineralAmount: 82_000, density: 4},
    users,
    nowTick,
    'u1',
    nowMs,
  );
  const minSec = minRep.sections.find(s => s.id === 'mineral');
  assert.ok(minSec?.rows.some(r => r.label === '元素类型' && r.value === '催化剂 (Catalyst)'));
  assert.ok(minSec?.rows.some(r => r.label === '矿脉密度' && r.value === '极高密度 (100,000)'));

  const depRep = buildObjectInspectSections(
    {_id: 'dep_1', type: 'deposit', x: 7, y: 7, depositType: 'silicon', harvested: 12_400, lastCooldown: 120},
    users,
    nowTick,
    'u1',
    nowMs,
  );
  const depSec = depRep.sections.find(s => s.id === 'deposit');
  assert.ok(depSec?.rows.some(r => r.label === '商品原矿' && r.value === '硅'));
  assert.ok(depSec?.rows.some(r => r.label === '累计已开采' && r.value === '12,400'));
  assert.ok(depSec?.rows.some(r => r.label === '上次开采冷却' && r.tone === 'warning'));

  // 5. KeeperLair, InvaderCore, PowerBank, Portal
  const lairRep = buildObjectInspectSections(
    {_id: 'kl_1', type: 'keeperLair', x: 8, y: 8, nextSpawnTime: nowTick + 25},
    users,
    nowTick,
    'u1',
    nowMs,
  );
  assert.ok(lairRep.sections.find(s => s.id === 'keeperLair')?.rows.some(r => r.label === '下一只刷新' && r.value.includes('25')));

  const coreRep = buildObjectInspectSections(
    {
      _id: 'ic_1',
      type: 'invaderCore',
      x: 9,
      y: 9,
      level: 3,
      deployTime: nowTick + 1_200,
      spawning: {name: 'inv_1', needTime: 60, spawnTime: nowTick + 20},
    },
    users,
    nowTick,
    'u1',
    nowMs,
  );
  const coreSec = coreRep.sections.find(s => s.id === 'invaderCore');
  assert.ok(coreSec?.rows.some(r => r.label === '核心类型' && r.value === 'Lv.3 要塞核心'));
  assert.ok(coreSec?.rows.some(r => r.label === '部署护盾剩余' && r.value.includes('1,200')));
  assert.ok(coreSec?.rows.some(r => r.label === '正在孵化' && r.value.includes('inv_1')));

  const pbRep = buildObjectInspectSections(
    {_id: 'pb_1', type: 'powerBank', x: 10, y: 10, hits: 1_500_000, hitsMax: 2_000_000, power: 6_200},
    users,
    nowTick,
    'u1',
    nowMs,
  );
  assert.equal(pbRep.store.resources.length, 0);
  assert.ok(pbRep.sections.find(s => s.id === 'powerBank')?.rows.some(r => r.label === 'Power 储量' && r.value === '6,200 Power'));

  const portalRep = buildObjectInspectSections(
    {
      _id: 'pt_1',
      type: 'portal',
      x: 25,
      y: 25,
      destination: {room: 'W25N25', x: 24, y: 26},
      unstableDate: nowMs + 3 * 3600_000 + 20 * 60_000,
      decayTime: nowTick + 850,
    },
    users,
    nowTick,
    'u1',
    nowMs,
  );
  const portalSec = portalRep.sections.find(s => s.id === 'portal');
  assert.ok(portalSec?.rows.some(r => r.label === '目标位置' && r.value === 'W25N25 (24, 26)'));
  assert.ok(portalSec?.rows.some(r => r.label === '不稳定倒计时' && r.value.includes('3 小时 20 分钟')));
  assert.ok(portalSec?.rows.some(r => r.label === '坍缩剩余' && r.value.includes('850')));

  // 6. PowerCreep skills + generic active effects filtering
  const pcRep = buildObjectInspectSections(
    {
      _id: 'pc_op',
      type: 'powerCreep',
      name: 'AlphaOp',
      className: 'operator',
      level: 14,
      x: 12,
      y: 12,
      powers: {
        '1': {level: 4, cooldownTime: nowTick + 18},
        '2': {level: 3, cooldownTime: nowTick - 10},
      },
    },
    users,
    nowTick,
    'u1',
    nowMs,
  );
  const pcSec = pcRep.sections.find(s => s.id === 'powerCreep');
  assert.ok(pcSec?.rows.some(r => r.label === '职业与等级' && r.value === '操作员 · Lv.14'));
  assert.ok(pcSec?.rows.some(r => r.label === '生成 ops' && r.value.includes('Lv.4') && r.value.includes('18')));
  assert.ok(pcSec?.rows.some(r => r.label === '强化母巢' && r.value === 'Lv.3 · 就绪'));

  const buffedSpawn = buildObjectInspectSections(
    {
      _id: 'sp_buff',
      type: 'spawn',
      name: 'Spawn1',
      x: 20,
      y: 20,
      effects: [
        {power: 2, level: 3, endTime: nowTick + 600},
        {power: 9, level: 1, endTime: nowTick - 5}, // expired -> must be filtered out
        {effect: 1001, endTime: nowTick + 1_500},
      ],
    },
    users,
    nowTick,
    'u1',
    nowMs,
  );
  const effSec = buffedSpawn.sections.find(s => s.id === 'effects');
  assert.equal(effSec?.rows.length, 2);
  assert.ok(effSec?.rows.some(r => r.label === '强化母巢 (Operate Spawn) Lv.3' && r.value.includes('600')));
  assert.ok(effSec?.rows.some(r => r.label === '无敌护盾 (Invulnerability)' && r.value.includes('1,500')));

  // 7. Seasonal terminalNode + unknown seasonal object fallback
  const termNode = buildObjectInspectSections(
    {_id: 'tn_1', type: 'terminalNode', x: 30, y: 30, active: true, hits: 2_000_000, hitsMax: 2_000_000},
    users,
    nowTick,
    'u1',
    nowMs,
  );
  assert.equal(termNode.title, '终端节点');
  const fullActiveSec = termNode.sections.find(s => s.id === 'terminalNode');
  assert.equal(fullActiveSec?.rows.length, 1);
  assert.deepEqual(fullActiveSec?.rows[0], {label: '节点状态', value: '已激活', tone: 'success'});

  const damagedTermNode = buildObjectInspectSections(
    {_id: 'tn_2', type: 'terminalNode', x: 30, y: 30, active: true, hits: 1_999_200, hitsMax: 2_000_000},
    users,
    nowTick,
    'u1',
    nowMs,
  );
  const damagedRows = damagedTermNode.sections.find(s => s.id === 'terminalNode')?.rows ?? [];
  assert.deepEqual(damagedRows[0], {label: '节点状态', value: '已激活（受损）', tone: 'warning'});
  assert.equal(damagedRows[1]?.label, '自愈满血');
  assert.ok(damagedRows[1]?.value.includes('2'));

  const regrowingTermNode = buildObjectInspectSections(
    {_id: 'tn_3', type: 'terminalNode', x: 30, y: 30, active: false, hits: 1_200_000, hitsMax: 2_000_000},
    users,
    nowTick,
    'u1',
    nowMs,
    'en',
  );
  const regrowRows = regrowingTermNode.sections.find(s => s.id === 'terminalNode')?.rows ?? [];
  assert.deepEqual(regrowRows[0], {label: 'Node Status', value: 'Regrowing', tone: 'warning'});
  assert.equal(regrowRows[1]?.label, 'Activates In');
  assert.ok(regrowRows[1]?.value.includes('2,000'));

  const noHitsActive = buildObjectInspectSections(
    {_id: 'tn_4', type: 'terminalNode', x: 30, y: 30, active: true},
    users,
    nowTick,
    'u1',
    nowMs,
  );
  assert.deepEqual(noHitsActive.sections.find(s => s.id === 'terminalNode')?.rows, [
    {label: '节点状态', value: '已激活', tone: 'success'},
  ]);

  const noHitsInactive = buildObjectInspectSections(
    {_id: 'tn_5', type: 'terminalNode', x: 30, y: 30, active: false},
    users,
    nowTick,
    'u1',
    nowMs,
  );
  assert.deepEqual(noHitsInactive.sections.find(s => s.id === 'terminalNode')?.rows, [
    {label: '节点状态', value: '未激活', tone: 'warning'},
  ]);

  assert.equal(getObjectTypeLabel('scoreCollector'), 'Score Collector');
  const unknownSeasonObj = buildObjectInspectSections(
    {_id: 'sc_1', type: 'scoreCollector', x: 31, y: 31, score: 5000, active: true},
    users,
    nowTick,
    'u1',
    nowMs,
  );
  assert.equal(unknownSeasonObj.title, 'Score Collector');
  assert.ok(unknownSeasonObj.sections.find(s => s.id === 'extra')?.rows.some(r => r.label === '积分' && r.value === '5,000'));

  // 8. Unclaimed remote mining room summary aggregates source energy when energyCapacity === 0
  const remoteState = bootstrapRoomStateFromObjects(
    [
      {_id: 's_a', type: 'source', x: 10, y: 10, energy: 2_100, energyCapacity: 3_000},
      {_id: 's_b', type: 'source', x: 40, y: 40, energy: 1_500}, // default cap 3,000
      {_id: 'tn_tile', type: 'terminalNode', x: 25, y: 25, active: false},
      {_id: 'rd_tile', type: 'road', x: 25, y: 25},
    ],
    {},
    nowTick,
  );
  const remoteNorm = normalizeRoomObjects(remoteState, 'u1', 'W19N25');
  assert.equal(remoteNorm.summary.energyCapacity, 0);
  assert.equal(remoteNorm.summary.sourceCount, 2);
  assert.equal(remoteNorm.summary.sourceEnergyAvailable, 3_600);
  assert.equal(remoteNorm.summary.sourceEnergyCapacity, 6_000);
  assert.deepEqual(
    getObjectsAtTile(remoteState.objects, 25, 25).map(o => o.type),
    ['terminalNode', 'road'],
  );
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('buildObjectInspectSections suppresses 0/0 and controller hits while falling back on progressTotal=0', () => {
  const prevLocale = getActiveLocale();
  setActiveLocale('zh-Hans');
  try {
    const nowTick = 500_000;
    const nowMs = 1_750_000_000_000;
    const users = {u1: {username: 'SeasonAce'}};

    // RCL 0 reserved controller carrying hits: 0, hitsMax: 0, progressTotal: 0
    const rcl0 = buildObjectInspectSections(
      {
        _id: 'ctrl0',
        type: 'controller',
        x: 20,
        y: 20,
        level: 0,
        hits: 0,
        hitsMax: 0,
        progress: 0,
        progressTotal: 0,
        reservation: {user: 'u1', endTime: nowTick + 2_500},
        sign: {text: 'Outpost', user: 'u1'},
      },
      users,
      nowTick,
      'u1',
      nowMs,
    );
    assert.equal(rcl0.hits, null);
    assert.equal(rcl0.progress, undefined);
    const rcl0Rows = rcl0.sections.find(s => s.id === 'controller')?.rows ?? [];
    assert.ok(rcl0Rows.some(r => r.label === 'RCL 等级' && r.value === 'RCL 0'));
    assert.ok(rcl0Rows.some(r => r.label === '预订状态' && r.value.includes('SeasonAce')));
    assert.equal(rcl0Rows.some(r => r.label === '控制器签名'), false);
    assert.equal(rcl0.sign?.text, 'Outpost');
    assert.equal(rcl0.sign?.signer?.username, 'SeasonAce');
    assert.equal(rcl0Rows.some(r => r.label === '升级进度'), false);

    // RCL 5 carrying hits: 0, hitsMax: 0, progressTotal: 0 -> falls back to level table, no duplicate detail row
    const rcl5 = buildObjectInspectSections(
      {
        _id: 'ctrl5_zero',
        type: 'controller',
        x: 20,
        y: 20,
        user: 'u1',
        level: 5,
        hits: 0,
        hitsMax: 0,
        progress: 607_500,
        progressTotal: 0,
      },
      users,
      nowTick,
      'u1',
      nowMs,
    );
    assert.equal(rcl5.hits, null);
    assert.deepEqual(rcl5.progress, {
      label: '升级进度',
      current: 607_500,
      total: CONTROLLER_LEVEL_PROGRESS_TOTAL[5],
      percent: 50,
      tone: 'accent',
    });
    assert.equal(
      rcl5.sections.find(s => s.id === 'controller')?.rows.some(r => r.label === '升级进度'),
      false,
    );

    // Positive progressTotal from server is respected instead of table fallback
    const rcl5CustomTotal = buildObjectInspectSections(
      {
        _id: 'ctrl5_custom',
        type: 'controller',
        x: 20,
        y: 20,
        user: 'u1',
        level: 5,
        progress: 125_000,
        progressTotal: 500_000,
      },
      users,
      nowTick,
      'u1',
      nowMs,
    );
    assert.equal(rcl5CustomTotal.progress?.total, 500_000);
    assert.equal(rcl5CustomTotal.progress?.percent, 25);

    // RCL 7 overflow with progressTotal: 0 -> keeps raw values, clamps percent to 100, no duplicate detail row
    const rcl7 = buildObjectInspectSections(
      {
        _id: 'ctrl7_zero',
        type: 'controller',
        x: 20,
        y: 20,
        user: 'u1',
        level: 7,
        hits: 0,
        hitsMax: 0,
        progress: 12_000_000,
        progressTotal: 0,
      },
      users,
      nowTick,
      'u1',
      nowMs,
    );
    assert.equal(rcl7.hits, null);
    assert.equal(rcl7.progress?.current, 12_000_000);
    assert.equal(rcl7.progress?.total, CONTROLLER_LEVEL_PROGRESS_TOTAL[7]);
    assert.equal(rcl7.progress?.percent, 100);
    assert.equal(
      rcl7.sections.find(s => s.id === 'controller')?.rows.some(r => r.label === '升级进度'),
      false,
    );

    // RCL 8 with hits: 0, hitsMax: 0, progressTotal: 0 -> no progress card, keeps Max Level row in details
    const rcl8 = buildObjectInspectSections(
      {
        _id: 'ctrl8_zero',
        type: 'controller',
        x: 20,
        y: 20,
        user: 'u1',
        level: 8,
        hits: 0,
        hitsMax: 0,
        progress: 0,
        progressTotal: 0,
      },
      users,
      nowTick,
      'u1',
      nowMs,
    );
    assert.equal(rcl8.hits, null);
    assert.equal(rcl8.progress, undefined);
    assert.ok(
      rcl8.sections
        .find(s => s.id === 'controller')
        ?.rows.some(r => r.label === '升级进度' && r.value === '已满级 (RCL 8)' && r.tone === 'success'),
    );

    // Controller never shows hits even if positive values are supplied
    const ctrlPositiveHits = buildObjectInspectSections(
      {_id: 'ctrl_pos', type: 'controller', x: 20, y: 20, user: 'u1', level: 3, hits: 100, hitsMax: 100},
      users,
      nowTick,
      'u1',
      nowMs,
    );
    assert.equal(ctrlPositiveHits.hits, null);

    // Generic object with 0/0 or 0/missing hits suppresses the hits card
    const zeroMaxHits = buildObjectInspectSections(
      {_id: 'obj_zero_0', type: 'portal', x: 12, y: 12, hits: 0, hitsMax: 0},
      users,
      nowTick,
      'u1',
      nowMs,
    );
    assert.equal(zeroMaxHits.hits, null);

    const zeroMissingMaxHits = buildObjectInspectSections(
      {_id: 'obj_zero_null', type: 'portal', x: 12, y: 12, hits: 0},
      users,
      nowTick,
      'u1',
      nowMs,
    );
    assert.equal(zeroMissingMaxHits.hits, null);

    // Regrowing terminalNode with hits: 0 and hitsMax: 2_000_000 keeps valid hits card
    const regrowingZeroNode = buildObjectInspectSections(
      {_id: 'tn_zero', type: 'terminalNode', x: 30, y: 30, active: false, hits: 0, hitsMax: 2_000_000},
      users,
      nowTick,
      'u1',
      nowMs,
    );
    assert.ok(regrowingZeroNode.hits);
    assert.equal(regrowingZeroNode.hits?.current, 0);
    assert.equal(regrowingZeroNode.hits?.max, 2_000_000);
    assert.equal(regrowingZeroNode.hits?.percent, 0);
    assert.equal(regrowingZeroNode.hits?.tone, 'danger');
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('normalizeSpawnDirections & formatSpawnDirectionArrows map 1..8 and filter/dedupe invalid entries', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7, 8].map(d => SCREEPS_DIRECTION_ARROWS[d]),
    ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'],
  );
  assert.deepEqual(
    normalizeSpawnDirections([6, 5, 4, 5, 0, 9, -1, 2.5, Number.NaN, '3', null, undefined, 1, 6]),
    [6, 5, 4, 1],
  );
  assert.deepEqual(
    formatSpawnDirectionArrows([6, 5, 4, 5, 0, 9, '3', 8]),
    ['↙', '↓', '↘', '↖'],
  );
  assert.deepEqual(formatSpawnDirectionArrows(null), []);
  assert.deepEqual(formatSpawnDirectionArrows(undefined), []);
});

test('applyRoomDelta transitions spawning cleanly across object, boolean, and null states', () => {
  let state = bootstrapRoomStateFromObjects(
    [
      {
        _id: 'sp1',
        type: 'spawn',
        name: 'Spawn1',
        x: 20,
        y: 20,
        spawning: {name: 'Assault_ao', needTime: 150, spawnTime: 10_150, directions: [6, 5, 4]},
      },
      {
        _id: 'cr1',
        type: 'creep',
        name: 'Assault_ao',
        x: 20,
        y: 20,
        spawning: true,
        body: [{type: 'work', hits: 100}],
      },
    ],
    {},
    10_000,
  );

  assert.equal(isSpawningCreep(state.objects.cr1), true);
  assert.deepEqual(
    (state.objects.sp1.spawning as {directions?: number[]})?.directions,
    [6, 5, 4],
  );

  // Delta updates directions and transitions creep spawning: true -> false
  state = applyRoomDelta(state, {
    gameTime: 10_010,
    objects: {
      sp1: {spawning: {directions: [1, 2]}},
      cr1: {spawning: false},
    },
  });
  assert.deepEqual(
    (state.objects.sp1.spawning as {directions?: number[]})?.directions,
    [1, 2],
  );
  assert.equal(state.objects.cr1.spawning, false);
  assert.equal(isSpawningCreep(state.objects.cr1), false);

  // Delta clears spawn.spawning -> null and creep.spawning -> null
  state = applyRoomDelta(state, {
    gameTime: 10_150,
    objects: {
      sp1: {spawning: null},
      cr1: {spawning: null},
    },
  });
  assert.equal(state.objects.sp1.spawning, undefined);
  assert.equal(state.objects.cr1.spawning, undefined);
  assert.equal(isSpawningCreep(state.objects.cr1), false);
});

test('spawning creep merges into same-tile spawn without hiding live creeps or orphan spawning creeps', () => {
  const prevLocale = getActiveLocale();
  setActiveLocale('zh-Hans');
  try {
    const state = bootstrapRoomStateFromObjects(
      [
        {_id: 'rd1', type: 'road', x: 20, y: 20},
        {_id: 'rm1', type: 'rampart', x: 20, y: 20, user: 'u1', hits: 1_000_000, hitsMax: 300_000_000},
        {
          _id: 'sp1',
          type: 'spawn',
          name: 'Spawn1',
          x: 20,
          y: 20,
          user: 'u1',
          hits: 5_000,
          hitsMax: 5_000,
          store: {energy: 300},
          storeCapacityResource: {energy: 300},
          spawning: {
            name: 'Assault_ao',
            needTime: 150,
            spawnTime: 10_010,
            directions: [6, 5, 4],
          },
        },
        {
          _id: 'cr_spawning',
          type: 'creep',
          name: 'Assault_ao',
          x: 20,
          y: 20,
          user: 'u1',
          spawning: true,
          body: [
            {type: 'work', hits: 100, boost: 'XGH2O'},
            {type: 'work', hits: 100, boost: 'XGH2O'},
            {type: 'carry', hits: 100},
            {type: 'move', hits: 100},
          ],
        },
        // Orphan spawning creep on another tile without any spawn
        {
          _id: 'cr_orphan',
          type: 'creep',
          name: 'Orphan_1',
          x: 30,
          y: 30,
          user: 'u1',
          spawning: true,
          body: [{type: 'move', hits: 100}],
        },
        // Idle spawn on another tile
        {
          _id: 'sp_idle',
          type: 'spawn',
          name: 'SpawnIdle',
          x: 25,
          y: 25,
          user: 'u1',
          hits: 5_000,
          hitsMax: 5_000,
          spawning: null,
        },
      ],
      {u1: {username: 'DemoCommander'}},
      10_000,
    );

    // 1. normalizeRoomObjects only counts actively spawning spawns (not creep.spawning === true)
    const normalized = normalizeRoomObjects(state, 'u1', 'W1N1');
    assert.equal(normalized.summary.spawningCount, 1);

    // 2. Same-tile raw objects include spawning creep; inspect-merged list hides it & puts spawn first
    const rawTile = getObjectsAtTile(state.objects, 20, 20);
    assert.deepEqual(
      rawTile.map(o => o._id),
      ['cr_spawning', 'sp1', 'rm1', 'rd1'],
    );
    const mergedTile = mergeSpawningCreepsIntoSpawnsForInspect(rawTile);
    assert.deepEqual(
      mergedTile.map(o => o._id),
      ['sp1', 'rm1', 'rd1'],
    );
    assert.equal(findSpawningCreepForSpawn(state.objects.sp1, rawTile)?._id, 'cr_spawning');

    // 3. Active spawn inspect report embeds directions + spawning creep body and omits duplicate 'spawning' section
    const activeSpawnReport = buildObjectInspectSections(
      state.objects.sp1,
      state.users,
      10_000,
      'u1',
      Date.now(),
      'zh-Hans',
      {tileObjects: rawTile},
    );
    assert.ok(activeSpawnReport.spawning);
    assert.equal(activeSpawnReport.spawning.name, 'Assault_ao');
    assert.equal(activeSpawnReport.spawning.remainingTicks, 10);
    assert.equal(activeSpawnReport.spawning.needTime, 150);
    assert.deepEqual(activeSpawnReport.spawning.directions, [6, 5, 4]);
    assert.deepEqual(activeSpawnReport.spawning.directionArrows, ['↙', '↓', '↘']);
    assert.equal(activeSpawnReport.spawning.body?.totalParts, 4);
    assert.equal(activeSpawnReport.spawning.body?.boostedParts, 2);
    assert.equal(
      activeSpawnReport.sections.some(s => s.id === 'spawning'),
      false,
    );

    // 4. Idle spawn keeps concise idle spawning section
    const idleSpawnReport = buildObjectInspectSections(
      state.objects.sp_idle,
      state.users,
      10_000,
      'u1',
      Date.now(),
      'zh-Hans',
      {tileObjects: getObjectsAtTile(state.objects, 25, 25)},
    );
    assert.equal(idleSpawnReport.spawning, null);
    const idleSec = idleSpawnReport.sections.find(s => s.id === 'spawning');
    assert.ok(idleSec);
    assert.equal(idleSec.rows.length, 1);
    assert.equal(idleSec.rows[0].value, '空闲待命');

    // 5. A live creep standing on the spawning spawn tile is NEVER hidden
    const withLiveCreep = [
      {
        _id: 'cr_live',
        type: 'creep',
        name: 'Renew_Me',
        x: 20,
        y: 20,
        user: 'u1',
        spawning: false,
      },
      ...rawTile,
    ];
    const mergedWithLive = mergeSpawningCreepsIntoSpawnsForInspect(withLiveCreep);
    assert.equal(mergedWithLive.some(o => o._id === 'cr_live'), true);
    assert.equal(mergedWithLive.some(o => o._id === 'sp1'), true);
    assert.equal(mergedWithLive.some(o => o._id === 'cr_spawning'), false);

    // 6. Orphan spawning creep without a same-tile spawn is preserved
    const orphanTile = getObjectsAtTile(state.objects, 30, 30);
    const mergedOrphan = mergeSpawningCreepsIntoSpawnsForInspect(orphanTile);
    assert.deepEqual(
      mergedOrphan.map(o => o._id),
      ['cr_orphan'],
    );
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('demo room spawning spawns merge same-tile spawning creeps and provide body + directions across ticks', () => {
  const session = createDemoLiveRoomSession('W14N23', 'shard0');
  const checkSpawnTile = (state: typeof session.state, spawnId: string, x: number, y: number) => {
    const rawTile = getObjectsAtTile(state.objects, x, y);
    const mergedTile = mergeSpawningCreepsIntoSpawnsForInspect(rawTile);
    assert.equal(mergedTile[0]?._id, spawnId);
    assert.equal(mergedTile.some(isSpawningCreep), false);

    const spawnObj = state.objects[spawnId];
    const report = buildObjectInspectSections(
      spawnObj,
      state.users,
      state.gameTime,
      DEMO_USER_ID,
      Date.now(),
      'en',
      {tileObjects: rawTile},
    );
    assert.ok(report.spawning, `${spawnId} should report active spawning`);
    assert.ok(report.spawning.directionArrows.length > 0, `${spawnId} should have direction arrows`);
    assert.ok(
      report.spawning.body && report.spawning.body.totalParts >= 10,
      `${spawnId} should embed spawning creep body`,
    );
    assert.equal(report.sections.some(s => s.id === 'spawning'), false);
  };

  checkSpawnTile(session.state, 'demo_spawn_1', 23, 21);
  checkSpawnTile(session.state, 'demo_spawn_2', 25, 21);

  // Advance 20 ticks (crossing both Spawn1 and Spawn2 queue rotations) and verify sync stays intact
  let stepped = session.state;
  for (let i = 0; i < 20; i++) {
    stepped = stepDemoLiveRoomState(stepped);
  }
  checkSpawnTile(stepped, 'demo_spawn_1', 23, 21);
  checkSpawnTile(stepped, 'demo_spawn_2', 25, 21);
});

test('wire flag escapes are decoded after splitting entries and fields', () => {
  assert.deepEqual(parseRoomFlags('a$TILDE$b$VLINE$c~1~2~W1N1~3~4|d~2~3~5~6').map(f => f.name),
    ['a~b|c','d']);
});

test('an empty flags patch and final site tombstone clear both inspector entries', () => {
  const before = applyRoomDelta(createEmptyLiveRoomState(), {
    flags: 'last~10~10~3~4',
    objects: {s: {_id:'s',type:'constructionSite',structureType:'road',x:3,y:4,user:'me'}},
  });
  const after = applyRoomDelta(before, {flags:'', objects:{s:null}});
  assert.equal(normalizeRoomObjects(before,'me','W1N1').byTile.get('3,4')?.length,2);
  assert.equal(normalizeRoomObjects(after,'me','W1N1').byTile.has('3,4'),false);
});

test('RoomVisual preserves repeated fills, shape strokes, text anchors and legacy sizes', () => {
  const fills: number[] = [];
  const strokes: unknown[] = [];
  const labels: unknown[] = [];
  const moves: number[][] = [];
  const ctx = {
    globalAlpha: 1, strokeStyle: '', lineWidth: 0, font: '', textAlign: '', textBaseline: '',
    clearRect() {}, save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, arc() {},
    closePath() {}, lineTo() {}, quadraticCurveTo() {}, setLineDash() {},
    moveTo(x: number, y: number) { moves.push([x, y]); },
    fill() { fills.push(this.globalAlpha); },
    stroke() { strokes.push([this.strokeStyle, this.lineWidth]); },
    measureText() { return {width: 10, actualBoundingBoxAscent: 4, actualBoundingBoxDescent: 2}; },
    fillText() { labels.push([this.font.split(' ')[0], this.textAlign, this.textBaseline]); },
  };
  const draw = (...items: object[]) => drawOverlayCanvas(ctx as unknown as CanvasRenderingContext2D, {
    width: 500, height: 500, camera: {tilePx: 10, offsetX: 0, offsetY: 0},
    layers: {visuals: true, grid: false}, selectedTile: null,
    visualStr: items.map(item => JSON.stringify(item)).join('\n'),
  });
  const circle = {t: 'c', x: 1, y: 1, s: {fill: 'red', opacity: 0.2}};
  const poly = {t: 'p', points: [[1, 1], [1, 2], [2, 2]]};
  draw(circle, circle, {...circle, s: {stroke: 'blue', strokeWidth: 0.2}},
    {...poly, s: {fill: 'red'}}, {...poly, s: {stroke: null}}, {...poly, s: {stroke: 'transparent'}});
  assert.deepEqual(fills, [0.2, 0.2, 0.5, 0.5]);
  assert.deepEqual(strokes, [['blue', 2], ['#ffffff', 1]]);

  moves.length = 0;
  const text = {t: 't', text: 'X', x: 2, y: 2};
  draw({...text, s: {size: 0.1}},
    {...text, s: {font: 0.8, size: 2, align: 'right', backgroundColor: 'red'}},
    {...text, s: {size: -1, align: 'left', backgroundColor: 'red', backgroundPadding: 0}});
  assert.deepEqual(labels, [
    ['1px', 'center', 'alphabetic'], ['8px', 'right', 'middle'], ['7px', 'left', 'middle'],
  ]);
  // Rounded paths begin one corner radius (2px) inside the padded left edge.
  assert.deepEqual(moves, [[14, 18], [27, 21]]);
});

test('snapshot and partial resource deltas preserve modern store semantics', () => {
  const tower = {_id: 'a', type: 'tower', x: 2, y: 4, energy: 36};
  const state = bootstrapRoomStateFromObjects([{...tower, store: null}]);
  assert.deepEqual(state.objects.a.store, {});
  const filled = applyRoomDelta(state, {objects: {a: {store: {energy: 50, Z: 4}}}});
  const cleared = applyRoomDelta(filled, {objects: {a: {store: {energy: null}}}});
  assert.deepEqual(cleared.objects.a.store, {Z: 4});
  assert.deepEqual(filled.objects.a.store, {energy: 50, Z: 4});
});

test('groupCreepBodyPartsInOrder preserves first-appearance order and aggregates counts, HP, and boosts', () => {
  const summary = summarizeCreepBody([
    {type: 'move', hits: 0, boost: 'XZHO2'},
    {type: 'move', hits: 40, boost: 'XZHO2'},
    {type: 'attack', hits: 100, boost: 'XUH2O'},
    {type: 'move', hits: 100, boost: 'ZO'},
    {type: 'heal', hits: 100, boost: 'XLHO2'},
    {type: 'heal', hits: 100, boost: 'XLHO2'},
    {type: 'heal', hits: 0},
    {type: 'tough', hits: 100},
  ]);

  assert.ok(summary);
  assert.deepEqual(
    summary.categories.map(c => c.type),
    ['move', 'attack', 'heal', 'tough'],
  );

  const [moveCat, attackCat, healCat, toughCat] = summary.categories;
  assert.equal(moveCat.totalCount, 3);
  assert.equal(moveCat.activeCount, 2);
  assert.equal(moveCat.woundedCount, 1);
  assert.equal(moveCat.destroyedCount, 1);
  assert.equal(moveCat.hits, 140);
  assert.equal(moveCat.hitsMax, 300);
  assert.deepEqual(moveCat.boosts, [
    {boost: 'XZHO2', count: 2, tier: 3},
    {boost: 'ZO', count: 1, tier: 1},
  ]);
  assert.deepEqual(moveCat.combat, {kind: 'move', fatigue: 12});

  assert.equal(attackCat.totalCount, 1);
  assert.equal(attackCat.activeCount, 1);
  assert.equal(attackCat.woundedCount, 0);
  assert.equal(attackCat.destroyedCount, 0);
  assert.equal(attackCat.hits, 100);
  assert.equal(attackCat.hitsMax, 100);
  assert.deepEqual(attackCat.boosts, [{boost: 'XUH2O', count: 1, tier: 3}]);
  assert.deepEqual(attackCat.combat, {kind: 'attack', melee: 120});

  assert.equal(healCat.totalCount, 3);
  assert.equal(healCat.activeCount, 2);
  assert.equal(healCat.woundedCount, 0);
  assert.equal(healCat.destroyedCount, 1);
  assert.equal(healCat.hits, 200);
  assert.equal(healCat.hitsMax, 300);
  assert.deepEqual(healCat.boosts, [{boost: 'XLHO2', count: 2, tier: 3}]);
  assert.deepEqual(healCat.combat, {kind: 'heal', heal: 96, rangedHeal: 32});

  assert.equal(toughCat.totalCount, 1);
  assert.equal(toughCat.activeCount, 1);
  assert.equal(toughCat.woundedCount, 0);
  assert.equal(toughCat.destroyedCount, 0);
  assert.deepEqual(toughCat.boosts, []);
  assert.deepEqual(toughCat.combat, {kind: 'tough', ehp: 100});

  assert.deepEqual(groupCreepBodyPartsInOrder([]), []);
});

test('groupCreepBodyPartsInOrder sorts category boosts by tier desc, count desc, then code asc', () => {
  const summary = summarizeCreepBody([
    {type: 'work', hits: 100, boost: 'CUSTOM_X'},
    {type: 'work', hits: 100, boost: 'CUSTOM_X'},
    {type: 'work', hits: 100, boost: 'CUSTOM_X'},
    {type: 'work', hits: 100, boost: 'UO'},
    {type: 'work', hits: 100, boost: 'UO'},
    {type: 'work', hits: 100, boost: 'GH'},
    {type: 'work', hits: 100, boost: 'GH'},
    {type: 'work', hits: 100, boost: 'XLH2O'},
    {type: 'work', hits: 100, boost: 'LH2O'},
  ]);

  assert.ok(summary);
  assert.deepEqual(summary.categories[0].boosts, [
    {boost: 'XLH2O', count: 1, tier: 3},
    {boost: 'LH2O', count: 1, tier: 2},
    {boost: 'GH', count: 2, tier: 1},
    {boost: 'UO', count: 2, tier: 1},
    {boost: 'CUSTOM_X', count: 3, tier: null},
  ]);
});

test('getCreepBodyBoostHint resolves official boost modifiers across locales and ignores unknown inputs', () => {
  assert.match(getCreepBodyBoostHint('XZHO2', 'zh-Hans') ?? '', /\+300%/);
  assert.match(getCreepBodyBoostHint('XZHO2', 'en') ?? '', /\+300%/);
  assert.match(getCreepBodyBoostHint('XGHO2', 'zh-Hans') ?? '', /-70%/);
  assert.match(getCreepBodyBoostHint('XGHO2', 'en') ?? '', /-70%/);
  assert.equal(getCreepBodyBoostHint(null, 'en'), null);
  assert.equal(getCreepBodyBoostHint('UNKNOWN_MINERAL', 'en'), null);
});

test('getCreepBodyBoostTier classifies T1/T2/T3 compounds, trims whitespace, and ignores unknowns', () => {
  assert.equal(getCreepBodyBoostTier('GO'), 1);
  assert.equal(getCreepBodyBoostTier('UH'), 1);
  assert.equal(getCreepBodyBoostTier('UO'), 1);
  assert.equal(getCreepBodyBoostTier('LH'), 1);
  assert.equal(getCreepBodyBoostTier('GH'), 1);

  assert.equal(getCreepBodyBoostTier('GHO2'), 2);
  assert.equal(getCreepBodyBoostTier('KHO2'), 2);
  assert.equal(getCreepBodyBoostTier('UHO2'), 2);
  assert.equal(getCreepBodyBoostTier('ZH2O'), 2);

  assert.equal(getCreepBodyBoostTier('XGHO2'), 3);
  assert.equal(getCreepBodyBoostTier('  XLHO2  '), 3);
  assert.equal(getCreepBodyBoostTier('XUHO2'), 3);
  assert.equal(getCreepBodyBoostTier('XKH2O'), 3);

  assert.equal(getCreepBodyBoostTier(null), null);
  assert.equal(getCreepBodyBoostTier(undefined), null);
  assert.equal(getCreepBodyBoostTier('   '), null);
  assert.equal(getCreepBodyBoostTier('PRIVATE_BOOST'), null);
});

test('summarizeCreepBodyBoostTiers aggregates uniform, mixed, unboosted, and unknown boosts', () => {
  const uniformT3 = summarizeCreepBody([
    {type: 'tough', hits: 100, boost: 'XGHO2'},
    {type: 'heal', hits: 100, boost: 'XLHO2'},
    {type: 'move', hits: 100, boost: 'XZHO2'},
  ]);
  assert.ok(uniformT3);
  assert.deepEqual(summarizeCreepBodyBoostTiers(uniformT3.orderedParts), {
    boostedCount: 3,
    tiers: [3],
    minTier: 3,
    maxTier: 3,
  });

  const mixedTiers = summarizeCreepBody([
    {type: 'tough', hits: 100, boost: 'XGHO2'},
    {type: 'move', hits: 100, boost: 'ZO'},
    {type: 'heal', hits: 100, boost: 'LHO2'},
    {type: 'move', hits: 100},
  ]);
  assert.ok(mixedTiers);
  assert.deepEqual(summarizeCreepBodyBoostTiers(mixedTiers.orderedParts), {
    boostedCount: 3,
    tiers: [1, 2, 3],
    minTier: 1,
    maxTier: 3,
  });

  const unboosted = summarizeCreepBody([
    {type: 'work', hits: 100},
    {type: 'carry', hits: 100},
  ]);
  assert.ok(unboosted);
  assert.deepEqual(summarizeCreepBodyBoostTiers(unboosted.orderedParts), {
    boostedCount: 0,
    tiers: [],
    minTier: null,
    maxTier: null,
  });

  const unknownOnly = summarizeCreepBody([
    {type: 'attack', hits: 100, boost: 'MYSTERY_CHEM'},
    {type: 'attack', hits: 100, boost: 'MYSTERY_CHEM'},
  ]);
  assert.ok(unknownOnly);
  assert.deepEqual(summarizeCreepBodyBoostTiers(unknownOnly.orderedParts), {
    boostedCount: 2,
    tiers: [],
    minTier: null,
    maxTier: null,
  });
});

test('computeCreepBodyCategoryCombatMetrics and formatCreepBodyCombatSummary cover all 8 part types and inactive states', () => {
  // TOUGH: 1 destroyed XGHO2 (ignored) + 1 damaged XGHO2 (60 HP -> 200 EHP) + 1 GHO2 (100 HP -> 200 EHP) + 1 GO (100 HP -> 142.857) + 1 plain (100 HP -> 100)
  const toughBody = summarizeCreepBody([
    {type: 'tough', hits: 0, boost: 'XGHO2'},
    {type: 'tough', hits: 60, boost: 'XGHO2'},
    {type: 'tough', hits: 100, boost: 'GHO2'},
    {type: 'tough', hits: 100, boost: 'GO'},
    {type: 'tough', hits: 100},
    {type: 'move', hits: 100, boost: 'XZHO2'},
  ]);
  assert.ok(toughBody);
  const toughMetrics = computeCreepBodyCategoryCombatMetrics('tough', toughBody.orderedParts);
  assert.deepEqual(toughMetrics, {kind: 'tough', ehp: 643});
  assert.equal(formatCreepBodyCombatSummary(toughMetrics, 'zh-Hans'), '等效承伤 643 EHP');
  assert.equal(formatCreepBodyCombatSummary(toughMetrics, 'en'), '643 EHP');

  // ATTACK / RANGED_ATTACK / HEAL / MOVE / CARRY / CLAIM
  const combatBody = summarizeCreepBody([
    {type: 'attack', hits: 100, boost: 'XUH2O'},
    {type: 'attack', hits: 100, boost: 'UH'},
    {type: 'attack', hits: 0, boost: 'XUH2O'},
    {type: 'ranged_attack', hits: 100, boost: 'XKHO2'},
    {type: 'ranged_attack', hits: 50, boost: 'KHO2'},
    {type: 'heal', hits: 100, boost: 'XLHO2'},
    {type: 'heal', hits: 100},
    {type: 'move', hits: 100, boost: 'XZHO2'},
    {type: 'move', hits: 100, boost: 'UH'}, // mismatched boost must fall back to 1x
    {type: 'carry', hits: 100, boost: 'XKH2O'},
    {type: 'carry', hits: 100, boost: 'KH2O'},
    {type: 'claim', hits: 100},
    {type: 'claim', hits: 20},
    {type: 'claim', hits: 0},
  ]);
  assert.ok(combatBody);

  const attackMetrics = computeCreepBodyCategoryCombatMetrics('attack', combatBody.orderedParts);
  assert.deepEqual(attackMetrics, {kind: 'attack', melee: 180});
  assert.equal(formatCreepBodyCombatSummary(attackMetrics, 'zh-Hans'), '近战攻击 180/t');
  assert.equal(formatCreepBodyCombatSummary(attackMetrics, 'en'), 'Melee 180/t');

  const rangedMetrics = computeCreepBodyCategoryCombatMetrics(
    'ranged_attack',
    combatBody.orderedParts,
  );
  assert.deepEqual(rangedMetrics, {kind: 'ranged_attack', ranged: 70});
  assert.equal(formatCreepBodyCombatSummary(rangedMetrics, 'zh-Hans'), '远程攻击 70/t');
  assert.equal(formatCreepBodyCombatSummary(rangedMetrics, 'en'), 'Ranged 70/t');

  const healMetrics = computeCreepBodyCategoryCombatMetrics('heal', combatBody.orderedParts);
  assert.deepEqual(healMetrics, {kind: 'heal', heal: 60, rangedHeal: 20});
  assert.equal(
    formatCreepBodyCombatSummary(healMetrics, 'zh-Hans'),
    '近疗 60/t · 远疗 20/t',
  );
  assert.equal(
    formatCreepBodyCombatSummary(healMetrics, 'en'),
    'Heal 60/t · Ranged 20/t',
  );

  const moveMetrics = computeCreepBodyCategoryCombatMetrics('move', combatBody.orderedParts);
  assert.deepEqual(moveMetrics, {kind: 'move', fatigue: 10});
  assert.equal(formatCreepBodyCombatSummary(moveMetrics, 'zh-Hans'), '疲劳消减 -10/t');
  assert.equal(formatCreepBodyCombatSummary(moveMetrics, 'en'), 'Fatigue -10/t');

  const carryMetrics = computeCreepBodyCategoryCombatMetrics('carry', combatBody.orderedParts);
  assert.deepEqual(carryMetrics, {kind: 'carry', capacity: 350});
  assert.equal(formatCreepBodyCombatSummary(carryMetrics, 'zh-Hans'), '载重容量 350');
  assert.equal(formatCreepBodyCombatSummary(carryMetrics, 'en'), 'Capacity 350');

  const claimMetrics = computeCreepBodyCategoryCombatMetrics('claim', combatBody.orderedParts);
  assert.deepEqual(claimMetrics, {kind: 'claim', reserve: 2, downgrade: 600});
  assert.equal(
    formatCreepBodyCombatSummary(claimMetrics, 'zh-Hans'),
    '预订 +2/t · 削弱 600t',
  );
  assert.equal(
    formatCreepBodyCombatSummary(claimMetrics, 'en'),
    'Reserve +2/t · Downgrade -600t',
  );

  // All destroyed -> inactive
  const destroyedBody = summarizeCreepBody([
    {type: 'heal', hits: 0, boost: 'XLHO2'},
    {type: 'heal', hits: 0, boost: 'XLHO2'},
  ]);
  assert.ok(destroyedBody);
  const inactiveMetrics = computeCreepBodyCategoryCombatMetrics('heal', destroyedBody.orderedParts);
  assert.deepEqual(inactiveMetrics, {kind: 'inactive'});
  assert.equal(formatCreepBodyCombatSummary(inactiveMetrics, 'zh-Hans'), '已失效（0 生效）');
  assert.equal(formatCreepBodyCombatSummary(inactiveMetrics, 'en'), 'Inactive (0 active)');

  // Unknown part type returns null summary
  assert.equal(formatCreepBodyCombatSummary({kind: 'unknown'}, 'en'), null);
});

test('WORK combat metrics distinguish unboosted, single-direction, harvest 3/5/7x, and mixed boosts', () => {
  // Unboosted WORK -> shows harvest, build, upgrade
  const plainWork = summarizeCreepBody([
    {type: 'work', hits: 100},
    {type: 'work', hits: 100},
    {type: 'work', hits: 100},
  ]);
  assert.ok(plainWork);
  const plainMetrics = plainWork.categories[0].combat;
  assert.deepEqual(plainMetrics, {
    kind: 'work',
    harvest: 6,
    build: 15,
    repair: 300,
    dismantle: 150,
    upgrade: 3,
    boostedKinds: [],
  });
  assert.equal(
    formatCreepBodyCombatSummary(plainMetrics, 'zh-Hans'),
    '采集 6/t · 建造 15/t · 升级 3/t',
  );
  assert.equal(
    formatCreepBodyCombatSummary(plainMetrics, 'en'),
    'Harvest 6/t · Build 15/t · Upgrade 3/t',
  );

  // Harvest boosts UO (3x), UHO2 (5x), XUHO2 (7x) -> 2*(3+5+7) = 30/t
  const harvestWork = summarizeCreepBody([
    {type: 'work', hits: 100, boost: 'UO'},
    {type: 'work', hits: 100, boost: 'UHO2'},
    {type: 'work', hits: 100, boost: 'XUHO2'},
  ]);
  assert.ok(harvestWork);
  const harvestMetrics = harvestWork.categories[0].combat;
  assert.equal(harvestMetrics.kind, 'work');
  assert.equal(harvestMetrics.harvest, 30);
  assert.deepEqual(harvestMetrics.boostedKinds, ['harvest']);
  assert.equal(formatCreepBodyCombatSummary(harvestMetrics, 'zh-Hans'), '采集 30/t');
  assert.equal(formatCreepBodyCombatSummary(harvestMetrics, 'en'), 'Harvest 30/t');

  // Single buildRepair boost (6 XLH2O) -> 60 build, 1,200 repair
  const builderWork = summarizeCreepBody(
    Array.from({length: 6}, () => ({type: 'work', hits: 100, boost: 'XLH2O'})),
  );
  assert.ok(builderWork);
  assert.equal(
    formatCreepBodyCombatSummary(builderWork.categories[0].combat, 'zh-Hans'),
    '建造 60/t · 维修 1,200/t',
  );
  assert.equal(
    formatCreepBodyCombatSummary(builderWork.categories[0].combat, 'en'),
    'Build 60/t · Repair 1,200/t',
  );

  // Single dismantle boost (20 XZH2O) -> 4,000 dismantle
  const dismantlerWork = summarizeCreepBody(
    Array.from({length: 20}, () => ({type: 'work', hits: 100, boost: 'XZH2O'})),
  );
  assert.ok(dismantlerWork);
  assert.equal(
    formatCreepBodyCombatSummary(dismantlerWork.categories[0].combat, 'zh-Hans'),
    '拆除 4,000/t',
  );
  assert.equal(
    formatCreepBodyCombatSummary(dismantlerWork.categories[0].combat, 'en'),
    'Dismantle 4,000/t',
  );

  // Mixed XLH2O (6) + GH2O (4) + plain (2) -> build 90, repair 1,800, upgrade 15.2
  const mixedWork = summarizeCreepBody([
    ...Array.from({length: 6}, () => ({type: 'work', hits: 100, boost: 'XLH2O'})),
    ...Array.from({length: 4}, () => ({type: 'work', hits: 100, boost: 'GH2O'})),
    ...Array.from({length: 2}, () => ({type: 'work', hits: 100})),
  ]);
  assert.ok(mixedWork);
  assert.equal(
    formatCreepBodyCombatSummary(mixedWork.categories[0].combat, 'zh-Hans'),
    '建造 90/t · 维修 1,800/t · 升级 15.2/t',
  );
  assert.equal(
    formatCreepBodyCombatSummary(mixedWork.categories[0].combat, 'en'),
    'Build 90/t · Repair 1,800/t · Upgrade 15.2/t',
  );

  // Fractional build output (1 LH -> 7.5 build, 150 repair)
  const lhWork = summarizeCreepBody([{type: 'work', hits: 100, boost: 'LH'}]);
  assert.ok(lhWork);
  assert.equal(
    formatCreepBodyCombatSummary(lhWork.categories[0].combat, 'en'),
    'Build 7.5/t · Repair 150/t',
  );
});

test('live room inspector localizes resource titles, lab compounds, nuker, unknown power class, spawning fallback, and extra resourceType', () => {
  const users = {u1: {username: 'Tester'}};
  const nowTick = 10_000;

  assert.equal(
    getObjectDisplayTitle({_id: 'l1', type: 'lab', x: 1, y: 1, store: {XUH2O: 500}}, 'zh-Hans'),
    '实验室 · T3 攻击',
  );
  assert.equal(
    getObjectDisplayTitle({_id: 'l1', type: 'lab', x: 1, y: 1, store: {XUH2O: 500}}, 'en'),
    'Lab · T3 Attack',
  );
  assert.equal(
    getObjectDisplayTitle({_id: 'm1', type: 'mineral', x: 2, y: 2, mineralType: 'U'}, 'zh-Hans'),
    '矿物 · Utrium (U)',
  );
  assert.equal(
    getObjectDisplayTitle({_id: 'd1', type: 'deposit', x: 3, y: 3, depositType: 'metal'}, 'zh-Hans'),
    '沉积物 · 金属',
  );
  assert.equal(
    getObjectDisplayTitle({_id: 'r1', type: 'energy', x: 4, y: 4, resourceType: 'energy'}, 'zh-Hans'),
    '掉落能量 · 能量',
  );
  assert.equal(
    getObjectDisplayTitle({_id: 'r2', type: 'resource', x: 4, y: 5, resourceType: 'power'}, 'zh-Hans'),
    '掉落资源 · Power',
  );

  // Lab compound formats shortName (code) when distinct, and omits duplicate code when equal
  const labBoosted = buildObjectInspectSections(
    {_id: 'lab_b', type: 'lab', x: 5, y: 5, store: {XUH2O: 1500, energy: 2000}},
    users,
    nowTick,
    'u1',
    0,
    'zh-Hans',
  );
  assert.ok(
    labBoosted.sections
      .find(s => s.id === 'lab')
      ?.rows.some(r => r.label === '当前化合物' && r.value === 'T3 攻击 (XUH2O) · 1,500'),
  );

  const labOh = buildObjectInspectSections(
    {_id: 'lab_oh', type: 'lab', x: 5, y: 6, store: {OH: 600, energy: 0}},
    users,
    nowTick,
    'u1',
    0,
    'zh-Hans',
  );
  assert.ok(
    labOh.sections
      .find(s => s.id === 'lab')
      ?.rows.some(r => r.label === '当前化合物' && r.value === 'OH · 600'),
  );

  // Nuker ghodiumStore field
  const nukerRep = buildObjectInspectSections(
    {_id: 'nk1', type: 'nuker', x: 6, y: 6, store: {energy: 100_000, G: 2_500}},
    users,
    nowTick,
    'u1',
    0,
    'zh-Hans',
  );
  assert.ok(
    nukerRep.sections
      .find(s => s.id === 'nuker')
      ?.rows.some(r => r.label === 'Ghodium (G)' && r.value === '2,500 / 5,000'),
  );

  // Spawning without explicit name uses localized creep label
  const spawnRep = buildObjectInspectSections(
    {_id: 'sp1', type: 'spawn', x: 7, y: 7, spawning: {needTime: 30, spawnTime: nowTick + 10}},
    users,
    nowTick,
    'u1',
    0,
    'en',
  );
  assert.equal(spawnRep.spawning?.name, 'Creep');

  // Unknown power creep class capitalizes fallback; extra resourceType localizes via market info
  const customPc = buildObjectInspectSections(
    {_id: 'pc_c', type: 'powerCreep', x: 8, y: 8, className: 'executor', level: 2},
    users,
    nowTick,
    'u1',
    0,
    'zh-Hans',
  );
  assert.ok(
    customPc.sections
      .find(s => s.id === 'powerCreep')
      ?.rows.some(r => r.label === '职业与等级' && r.value === 'Executor · Lv.2'),
  );

  const extraObj = buildObjectInspectSections(
    {_id: 'ex1', type: 'seasonSymbol', x: 9, y: 9, resourceType: 'power'},
    users,
    nowTick,
    'u1',
    0,
    'zh-Hans',
  );
  assert.ok(
    extraObj.sections
      .find(s => s.id === 'extra')
      ?.rows.some(r => r.label === '资源类型' && r.value === 'Power'),
  );
});

test('buildObjectInspectSections exposes full multiline controller sign with signer badge and relative time', () => {
  const nowMs = 1_750_000_000_000;
  const nowTick = 100_000;
  const badge = {type: 14, color1: '#0A84FF', color2: '#30D158', color3: '#FFD60A', param: 36, flip: false};
  const signText = '⚡ Base Online\n🛡 Def: 6/6 · 📦 580k\n🧪 XGH2O ready';
  const users = {
    u1: {_id: 'u1', username: 'Commander', badge},
  };

  const withDatetime = buildObjectInspectSections(
    {
      _id: 'ctrl_sign_dt',
      type: 'controller',
      x: 10,
      y: 12,
      user: 'u1',
      level: 8,
      sign: {
        user: 'u1',
        text: signText,
        time: nowTick - 5_000,
        datetime: new Date(nowMs - 2 * 3_600_000).toISOString(),
      },
    },
    users,
    nowTick,
    'u1',
    nowMs,
    'en',
    {shardClock: {tick: nowTick, tickMs: 3_000, sampledAt: nowMs}},
  );
  assert.equal(withDatetime.sign?.text, signText);
  assert.equal(withDatetime.sign?.signer?.username, 'Commander');
  assert.deepEqual(withDatetime.sign?.signer?.badge, badge);
  assert.equal(withDatetime.sign?.signer?.isMe, true);
  assert.equal(withDatetime.sign?.timestampMs, nowMs - 2 * 3_600_000);
  assert.equal(withDatetime.sign?.relativeTime, '2h ago');
  assert.equal(
    withDatetime.sections.find(s => s.id === 'controller')?.rows.some(r => r.label === 'Controller Sign'),
    false,
  );

  // Unknown userId must not leak raw 24-hex id; shardClock fallback computes relative time from tick
  const rawUid = '507f1f77bcf86cd799439011';
  const tickFallback = buildObjectInspectSections(
    {
      _id: 'ctrl_sign_tick',
      type: 'controller',
      x: 10,
      y: 12,
      level: 0,
      sign: {
        user: rawUid,
        text: 'Tick-only sign',
        time: nowTick - 100,
      },
    },
    users,
    nowTick,
    null,
    nowMs,
    'zh-Hans',
    {shardClock: {tick: nowTick, tickMs: 3_000, sampledAt: nowMs}},
  );
  assert.equal(tickFallback.sign?.text, 'Tick-only sign');
  assert.equal(tickFallback.sign?.signer, null);
  assert.equal(tickFallback.sign?.timestampMs, nowMs - 300_000);
  assert.equal(tickFallback.sign?.relativeTime, '5 分钟前');

  // Without datetime or shardClock, relativeTime is omitted
  const noClock = buildObjectInspectSections(
    {
      _id: 'ctrl_sign_noclock',
      type: 'controller',
      x: 10,
      y: 12,
      level: 0,
      sign: {
        user: '2',
        text: 'NPC sign',
        time: nowTick - 100,
      },
    },
    users,
    nowTick,
    null,
    nowMs,
    'en',
  );
  assert.equal(noClock.sign?.signer?.username, 'Invader');
  assert.equal(noClock.sign?.signer?.isNpc, true);
  assert.equal(noClock.sign?.timestampMs, null);
  assert.equal(noClock.sign?.relativeTime, null);

  // Demo room controller carries multiline emoji sign with datetime and resolvable user
  const demoSession = createDemoLiveRoomSession('W14N23', 'shard0');
  const demoCtrl = demoSession.state.objects.demo_controller;
  assert.ok(demoCtrl?.sign?.text && demoCtrl.sign.text.includes('\n'));
  assert.ok(demoCtrl.sign.text.length <= 100);
  assert.ok(typeof demoCtrl.sign.datetime === 'number' && demoCtrl.sign.datetime > 0);
  assert.ok(demoCtrl.sign.user && demoSession.state.users[demoCtrl.sign.user]?.badge);
});
