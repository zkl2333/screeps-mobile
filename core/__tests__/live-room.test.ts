import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createDemoLiveRoomSession,
  DEMO_USER_ID,
  stepDemoLiveRoomState,
} from '../live-room-demo.ts';
import {
  buildObjectInspectSections,
  CREEP_BODY_PART_COLORS,
  getObjectDisplayTitle,
  summarizeCreepBody,
  summarizeObjectStore,
} from '../live-room-inspector.ts';
import {
  applyRoomDelta,
  bootstrapRoomStateFromObjects,
  computeNeighborRooms,
  createEmptyLiveRoomState,
  formatRoomChannel,
  getObjectsAtTile,
  mergeObjectPatch,
  normalizeRoomObjects,
  parseRoomFlags,
  parseRoomVisuals,
  resolveLiveRoomWsStateChange,
  resolveRestSnapshotFinally,
  isRoomStoreMatchingActive,
  selectActiveRoomFrameData,
} from '../live-room-state.ts';
import {isValidTerrainString} from '../screeps-routing.ts';
import {drawOverlayCanvas, MAX_VISUAL_ITEMS} from '../../renderer-web/overlay-renderer.ts';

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
    name: 'HM_defender_1',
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

  assert.equal(getObjectDisplayTitle(creep), 'creep · HM_defender_1');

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

  const legacySource = {
    _id: 'src1',
    type: 'source',
    x: 10,
    y: 10,
    energy: 2_500,
    energyCapacity: 3_000,
  };
  const storeLegacy = summarizeObjectStore(legacySource);
  assert.equal(storeLegacy.used, 2_500);
  assert.equal(storeLegacy.capacity, 3_000);

  const report = buildObjectInspectSections(creep, {u1: {username: 'StarForge'}}, 10_000, 'u1');
  assert.equal(report.owner?.username, 'StarForge');
  assert.equal(report.owner?.isMe, true);
  assert.equal(report.ttl, 500);
  assert.equal(report.say, '⚔');
  assert.ok(report.sections.some(s => s.id === 'base'));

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
      sign: {text: 'Official Client', username: 'StarForge'},
    },
    {u1: {username: 'StarForge'}},
    10_000,
    'u1',
  );
  assert.equal(controllerReport.title, '控制器 · RCL 8');
  assert.ok(controllerReport.sections.some(s => s.id === 'controller'));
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
    assert.equal(normalized.summary.myCreeps, 12);
    assert.equal(normalized.summary.hostileCreeps, 1);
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
  const overLimit = Array.from({length: 2100}, (_, i) =>
    JSON.stringify({t: 'r', x: i % 50, y: Math.floor(i / 50) % 50, w: 1, h: 1}),
  ).join('\n');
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
