import assert from 'node:assert/strict';
import test from 'node:test';

import {getActiveLocale, setActiveLocale} from '../i18n/index.ts';
import vm from 'node:vm';

import {buildFallbackBadgeSvg} from '../badge.ts';
import {
  buildInjectBridgeScript,
  buildOfficialTerrainObjects,
  encodeSvgToDataUri,
  parseOfficialRendererMessage,
  prepareOfficialRendererPayload,
  resolveUserBadgeDataUri,
  type OfficialRendererInboundMessage,
} from '../official-renderer-bridge.ts';
import {applyRoomDelta, createEmptyLiveRoomState, type LiveRoomState} from '../live-room-state.ts';
import {projectRoom} from '../room-tools.ts';

function makeTerrainString(overrides: Record<string, string> = {}): string {
  const chars = Array.from({length: 2500}, () => '0');
  for (const [coord, ch] of Object.entries(overrides)) {
    const [xs, ys] = coord.split(',');
    const idx = Number(ys) * 50 + Number(xs);
    chars[idx] = ch;
  }
  return chars.join('');
}

test('buildOfficialTerrainObjects converts 2500-char terrain encoding and skips invalid inputs', () => {
  assert.deepEqual(buildOfficialTerrainObjects(null, 'W1N1'), []);
  assert.deepEqual(buildOfficialTerrainObjects('0123', 'W1N1'), []);

  const terrain = makeTerrainString({
    '0,0': '1', // wall
    '5,10': '2', // swamp
    '49,49': '3', // wall+swamp -> wall precedence
  });
  const objs = buildOfficialTerrainObjects(terrain, 'w1n1');
  assert.deepEqual(objs, [
    {type: 'wall', x: 0, y: 0, room: 'W1N1'},
    {type: 'swamp', x: 5, y: 10, room: 'W1N1'},
    {type: 'wall', x: 49, y: 49, room: 'W1N1'},
  ]);
});

test('prepareOfficialRendererPayload packs terrain, objects, flags, badges and tolerates missing fields', () => {
  const terrain = makeTerrainString({'2,3': '1', '4,5': '2'});
  const roomState: LiveRoomState = {
    gameTime: 12345,
    objects: {
      c1: {
        _id: 'c1',
        type: 'creep',
        x: 12,
        y: 18,
        user: 'u1',
        name: 'harvester_1',
        say: {message: '⛏ 采能', isPublic: true},
        body: [{type: 'work', hits: 100}, {type: 'invalid_part', hits: -5}],
      },
      s1: {
        _id: 's1',
        type: 'spawn',
        x: 20,
        y: 25,
        user: 'u1',
        energy: 250,
        energyCapacity: 300,
        spawning: {name: 'upgrader_2', needTime: 15, spawnTime: 12355},
      },
      r1: {
        _id: 'r1',
        type: 'resource',
        x: 10,
        y: 10,
        resourceType: 'U',
        amount: 420,
      },
      broken: {
        _id: 'broken',
        type: 'tower',
        x: Number.NaN,
        y: 10,
      },
    },
    users: {
      u1: {
        _id: 'u1',
        username: 'DemoCommander',
        badge: {type: 2, color1: '#3A86FF', color2: '#FFBE0B', color3: '#FB5607'},
      },
    },
    flags: 'Rally~3~6~15~22|Invalid~1~2~99~99',
    visual: '{"t":"c","x":12,"y":18,"s":{"fill":"#00ff00"}}',
    info: {},
  };

  const payload = prepareOfficialRendererPayload({
    roomName: 'w1n1',
    shard: 'shard3',
    roomState,
    encodedTerrain: terrain,
    currentUserId: 'u1',
    ownerBadgeMap: {
      DemoCommander: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#38bdf8"/></svg>',
    },
    tickDuration: 1.5,
  });

  assert.equal(payload.roomName, 'W1N1');
  assert.equal(payload.shard, 'shard3');
  assert.equal(payload.gameTime, 12345);
  assert.equal(payload.tickDuration, 1.5);
  assert.equal('terrainObjects' in payload, false);
  assert.equal(payload.terrainEncoded?.length, 2500);

  // User badge encoded as data:image/svg+xml;base64,... with explicit width/height
  assert.ok(payload.users.u1);
  assert.equal(payload.users.u1.color, '#8fbb93');
  assert.ok(payload.users.u1.badgeDataUri?.startsWith('data:image/svg+xml;base64,'));
  const decodedSvg = Buffer.from(
    payload.users.u1.badgeDataUri!.replace('data:image/svg+xml;base64,', ''),
    'base64',
  ).toString('utf8');
  assert.match(decodedSvg, /width="128"/);
  assert.match(decodedSvg, /height="128"/);

  // Special NPC users auto-seeded: Invader gets fallback/official badge, Source Keeper gets none
  assert.equal(payload.users['2'].username, 'Invader');
  assert.ok(payload.users['2'].badgeDataUri?.startsWith('data:image/svg+xml;base64,'));
  assert.equal(payload.users['3'].username, 'Source Keeper');
  assert.equal(payload.users['3'].badgeDataUri, undefined);

  // Objects sanitized & broken object dropped
  assert.equal(payload.objects.length, 4); // c1 + s1 + r1 + Rally flag
  const creep = payload.objects.find(o => o._id === 'c1') as any;
  assert.equal(creep.body[1].type, 'move');
  assert.equal(creep.body[1].hits, 0);
  assert.equal(creep.actionLog.say.message, '⛏ 采能');

  const spawn = payload.objects.find(o => o._id === 's1') as any;
  assert.equal(spawn.store.energy, 250);
  assert.equal(spawn.storeCapacityResource.energy, 300);

  const dropped = payload.objects.find(o => o._id === 'r1') as any;
  assert.equal(dropped.type, 'energy');
  assert.equal(dropped.resourceType, 'U');
  assert.equal(dropped.U, 420);

  const flag = payload.objects.find(o => o.type === 'flag') as any;
  assert.equal(flag.name, 'Rally');
  assert.equal(flag.x, 15);
  assert.equal(flag.y, 22);
  assert.equal(flag.color, 3);
  assert.equal(flag.secondaryColor, 6);
});

test('prepareOfficialRendererPayload generates fallback badge data URI when official SVG is absent', () => {
  const payload = prepareOfficialRendererPayload({
    roomName: 'E1S1',
    roomState: {
      gameTime: null,
      objects: {
        c1: {_id: 'c1', type: 'creep', x: 5, y: 5, user: 'u_unknown'},
      },
      users: {},
      flags: '',
      visual: '',
      info: {},
    },
    encodedTerrain: null,
    currentUserId: null,
  });

  assert.equal(payload.gameTime, 0);
  assert.ok(payload.users.u_unknown.badgeDataUri?.startsWith('data:image/svg+xml;base64,'));
});

test('encodeSvgToDataUri strips script tags and returns empty string on invalid or empty SVG XML', () => {
  assert.equal(encodeSvgToDataUri('not svg'), '');
  assert.equal(encodeSvgToDataUri('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), '');
  const uri = encodeSvgToDataUri(
    '<svg viewBox="0 0 100 100"><script>alert(1)</script><rect width="100" height="100"/></svg>',
  );
  assert.ok(uri.startsWith('data:image/svg+xml;base64,'));
  const decoded = Buffer.from(uri.replace('data:image/svg+xml;base64,', ''), 'base64').toString(
    'utf8',
  );
  assert.doesNotMatch(decoded, /<script/i);
});

test('resolveUserBadgeDataUri returns official or generic fallback badge for Invader and undefined for Source Keeper', () => {
  const officialInvaderUri = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTI4IiBoZWlnaHQ9IjEyOCI+PGNpcmNsZSBjeD0iNTAiIGN5PSI1MCIgcj0iNDAiLz48L3N2Zz4=';
  const expectedFallbackUri = encodeSvgToDataUri(buildFallbackBadgeSvg(null, 'Invader'));
  const customBadgeParams = {type: 2, color1: '#123456', color2: '#abcdef', color3: '#fedcba'};
  const expectedCustomFallbackUri = encodeSvgToDataUri(
    buildFallbackBadgeSvg(customBadgeParams, 'Invader'),
  );

  // Invader prefers official badge from ownerBadgeMap['Invader'] or ownerBadgeMap['2']
  assert.equal(
    resolveUserBadgeDataUri('2', 'Invader', null, {Invader: officialInvaderUri}),
    officialInvaderUri,
  );
  assert.equal(
    resolveUserBadgeDataUri('2', '2', null, {'2': officialInvaderUri}),
    officialInvaderUri,
  );

  // Invader falls back to generic buildFallbackBadgeSvg when absent or when official SVG is empty
  assert.equal(resolveUserBadgeDataUri('2', 'Invader', null, undefined), expectedFallbackUri);
  assert.equal(
    resolveUserBadgeDataUri('2', 'Invader', customBadgeParams, undefined),
    expectedCustomFallbackUri,
  );
  assert.equal(
    resolveUserBadgeDataUri('2', 'Invader', null, {
      Invader: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    }),
    expectedFallbackUri,
  );

  // Source Keeper always returns undefined even if ownerBadgeMap has entries
  assert.equal(
    resolveUserBadgeDataUri('3', 'Source Keeper', null, {
      'Source Keeper': officialInvaderUri,
      '3': officialInvaderUri,
    }),
    undefined,
  );

  // When allowFallback is false (live mode while loading), absent users & Invader return undefined instead of fake badges
  assert.equal(resolveUserBadgeDataUri('2', 'Invader', null, undefined, false), undefined);
  assert.equal(resolveUserBadgeDataUri('u1', 'Alice', {type: 1}, undefined, false), undefined);
  assert.equal(
    resolveUserBadgeDataUri('2', 'Invader', null, {Invader: officialInvaderUri}, false),
    officialInvaderUri,
  );
  assert.equal(
    resolveUserBadgeDataUri('u1', 'Alice', {type: 1}, {Alice: officialInvaderUri}, false),
    officialInvaderUri,
  );
});

test('prepareOfficialRendererPayload omits uncached badges when allowFallbackBadges is false', () => {
  const officialUri =
    'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTI4IiBoZWlnaHQ9IjEyOCI+PGNpcmNsZSBjeD0iNTAiIGN5PSI1MCIgcj0iNDAiLz48L3N2Zz4=';
  const payload = prepareOfficialRendererPayload({
    roomName: 'W2N2',
    roomState: {
      gameTime: 42,
      objects: {},
      users: {
        u1: {_id: 'u1', username: 'LoadedPlayer', badge: {type: 1}},
        u2: {_id: 'u2', username: 'PendingPlayer', badge: {type: 2}},
      },
      flags: '',
      visual: '',
      info: {},
    },
    encodedTerrain: null,
    currentUserId: 'u1',
    ownerBadgeMap: {
      LoadedPlayer: officialUri,
    },
    allowFallbackBadges: false,
  });

  assert.equal(payload.users.u1.badgeDataUri, officialUri);
  assert.equal(payload.users.u2.badgeDataUri, undefined);
  assert.equal(payload.users['2'].badgeDataUri, undefined);
  assert.equal(payload.users['3'].badgeDataUri, undefined);
});

test('parseOfficialRendererMessage validates ready, tileTap bounds, cameraChanged, rendererError and malformed JSON', () => {
  assert.deepEqual(parseOfficialRendererMessage('{"type":"ready"}'), {type: 'ready'});
  assert.deepEqual(parseOfficialRendererMessage('{"type":"tileTap","x":0,"y":49}'), {
    type: 'tileTap',
    x: 0,
    y: 49,
  });

  // Out of bounds / non-integer / wrong types rejected
  assert.equal(parseOfficialRendererMessage('{"type":"tileTap","x":-1,"y":10}'), null);
  assert.equal(parseOfficialRendererMessage('{"type":"tileTap","x":50,"y":10}'), null);
  assert.equal(parseOfficialRendererMessage('{"type":"tileTap","x":12.5,"y":10}'), null);
  assert.equal(parseOfficialRendererMessage('{"type":"tileTap","x":"12","y":10}'), null);

  assert.deepEqual(
    parseOfficialRendererMessage(
      '{"type":"cameraChanged","tilePx":12.5,"offsetX":10,"offsetY":-20,"zoomPercent":150}',
    ),
    {type: 'cameraChanged', tilePx: 12.5, offsetX: 10, offsetY: -20, zoomPercent: 150},
  );
  assert.equal(
    parseOfficialRendererMessage('{"type":"cameraChanged","tilePx":0,"offsetX":0,"offsetY":0,"zoomPercent":100}'),
    null,
  );

  assert.deepEqual(
    parseOfficialRendererMessage('{"type":"rendererError","message":"WebGL context lost"}'),
    {type: 'rendererError', message: 'WebGL context lost'},
  );
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    assert.deepEqual(parseOfficialRendererMessage('{"type":"rendererError","message":""}'), {
      type: 'rendererError',
      message: 'WebGL 渲染器异常',
    });
    setActiveLocale('en');
    assert.deepEqual(parseOfficialRendererMessage('{"type":"rendererError","message":""}'), {
      type: 'rendererError',
      message: 'WebGL renderer error',
    });
  } finally {
    setActiveLocale(prevLocale);
  }

  // Malformed or unknown
  assert.equal(parseOfficialRendererMessage(''), null);
  assert.equal(parseOfficialRendererMessage('{not valid json'), null);
  assert.equal(parseOfficialRendererMessage('{"type":"unknownEvent"}'), null);
});

test('buildInjectBridgeScript safely escapes U+2028, U+2029, quotes, and script tags into executable JS', () => {
  const trickyText = `line1\u2028line2\u2029'single' "double" </script><script>alert(1)</script>`;
  const msg: OfficialRendererInboundMessage = {
    type: 'updateFrame',
    payload: {
      roomName: 'W1N1',
      shard: 'shard0',
      terrainEncoded: null,
      objects: [{_id: 'c1', type: 'creep', x: 1, y: 1, say: {message: trickyText}}],
      users: {},
      flags: [],
      visual: trickyText,
      gameTime: 100,
      tickDuration: 1,
      currentUserId: null,
    },
  };

  const script = buildInjectBridgeScript(msg);
  assert.ok(!script.includes('\u2028'));
  assert.ok(!script.includes('\u2029'));
  assert.ok(!/<\/script/i.test(script));
  assert.ok(script.endsWith('true;'));

  // Execute in real JS VM sandbox to prove syntax validity and lossless round-trip
  let received: unknown = null;
  const sandbox: any = {
    window: {
      __SCREEPS_RECEIVE__: (arg: unknown) => {
        received = arg;
      },
    },
  };
  const ret = vm.runInNewContext(script, sandbox);
  assert.equal(ret, true);
  assert.deepEqual(JSON.parse(JSON.stringify(received)), msg);
});

test('prepareOfficialRendererPayload normalizes stronghold loot containers, overfilled stores, and invaderCore decayTime', () => {
  const payload = prepareOfficialRendererPayload({
    roomName: 'W5S5',
    shard: 'shard2',
    encodedTerrain: null,
    currentUserId: 'u1',
    roomState: {
      gameTime: 50_000,
      users: {},
      flags: '',
      visual: '',
      info: {},
      objects: {
        lootFull: {
          _id: 'lootFull',
          type: 'container',
          x: 20,
          y: 20,
          storeCapacity: 0,
          store: {utrium_bar: 6000, lemergium_bar: 4000},
        },
        lootEmpty: {
          _id: 'lootEmpty',
          type: 'container',
          x: 21,
          y: 20,
          storeCapacity: 0,
          store: {},
        },
        overfilledContainer: {
          _id: 'overfilledContainer',
          type: 'container',
          x: 22,
          y: 20,
          storeCapacity: 2000,
          store: {energy: 3500},
        },
        overfilledFactory: {
          _id: 'overfilledFactory',
          type: 'factory',
          x: 23,
          y: 20,
          storeCapacity: 50_000,
          store: {energy: 60_000},
        },
        normalContainer: {
          _id: 'normalContainer',
          type: 'container',
          x: 24,
          y: 20,
          storeCapacity: 2000,
          store: {energy: 800},
        },
        lvl0Core: {
          _id: 'lvl0Core',
          type: 'invaderCore',
          x: 25,
          y: 25,
          level: 0,
          user: '2',
        },
        zeroDecayCore: {
          _id: 'zeroDecayCore',
          type: 'invaderCore',
          x: 26,
          y: 25,
          level: 0,
          user: '2',
          decayTime: 0,
        },
        strongholdCore: {
          _id: 'strongholdCore',
          type: 'invaderCore',
          x: 27,
          y: 25,
          level: 3,
          user: '2',
          decayTime: 112_500,
        },
      },
    },
  });

  const byId = new Map(payload.objects.map(o => [o._id, o as Record<string, any>]));

  // Non-empty withdraw-only stronghold loot container -> storeCapacity matches total resources (100% fill, no 5x tower)
  assert.equal(byId.get('lootFull')?.storeCapacity, 10_000);
  // Emptied withdraw-only container -> falls back to positive default (2000) to avoid 0/0 NaN
  assert.equal(byId.get('lootEmpty')?.storeCapacity, 2000);
  // Overfilled normal container / factory -> clamped up to resourcesTotal
  assert.equal(byId.get('overfilledContainer')?.storeCapacity, 3500);
  assert.equal(byId.get('overfilledFactory')?.storeCapacity, 60_000);
  // Standard container keeps its capacity
  assert.equal(byId.get('normalContainer')?.storeCapacity, 2000);

  // Level-0 / non-positive decayTime invaderCore must NOT synthesize a fake decayTime
  assert.equal('decayTime' in (byId.get('lvl0Core') ?? {}), false);
  assert.equal('decayTime' in (byId.get('zeroDecayCore') ?? {}), false);
  // Stronghold invaderCore with positive decayTime preserves it
  assert.equal(byId.get('strongholdCore')?.decayTime, 112_500);
});

test('parseOfficialRendererMessage validates tileImageError messages with optional shard', () => {
  assert.deepEqual(
    parseOfficialRendererMessage(JSON.stringify({type: 'tileImageError', roomName: ' w14n23 ', shard: ' shard2 '})),
    {type: 'tileImageError', roomName: 'W14N23', shard: 'shard2'},
  );
  assert.deepEqual(
    parseOfficialRendererMessage(JSON.stringify({type: 'tileImageError', roomName: 'E0S0'})),
    {type: 'tileImageError', roomName: 'E0S0'},
  );
  assert.equal(
    parseOfficialRendererMessage(JSON.stringify({type: 'tileImageError', roomName: 'INVALID_ROOM'})),
    null,
  );
  assert.equal(
    parseOfficialRendererMessage(JSON.stringify({type: 'tileImageError'})),
    null,
  );
});

test('renderer proof and frame receipt are distinct, view-specific messages', () => {
  const proof = {type: 'firstFrameDrawn', roomKey: 'key', enterId: 9, viewId: 4, focusId: 1};
  const wire = JSON.stringify({...proof, hostViewId: 4});
  assert.equal(parseOfficialRendererMessage(wire, 3), null);
  assert.deepEqual(parseOfficialRendererMessage(wire, 4), proof);
  assert.equal(parseOfficialRendererMessage('{"type":"firstFrameDrawn"}'), null);
  const receipt = {type: 'frameReceived', seq: 11, viewId: 4};
  assert.deepEqual(parseOfficialRendererMessage(JSON.stringify(receipt)), receipt);
});

test('removing the last flag or construction site delivers an explicit empty frame', () => {
  for (const edit of [{kind:'delete',name:'A'}, {kind:'cancel',id:'s'}] as const) {
    const state = createEmptyLiveRoomState();
    if (edit.kind === 'delete') state.flags = 'A~10~1~2~3';
    else state.objects.s = {_id:'s',user:'me',type:'constructionSite',structureType:'road',x:1,y:2};
    const render = (roomState: LiveRoomState) => prepareOfficialRendererPayload({
      roomState,roomName:'W1N1',currentUserId:'me',encodedTerrain:null,
    });
    assert.equal(render(state).objects.length,1);
    const empty = render(projectRoom(state,'me',[{edit,serial:1,expires:20}]));
    assert.deepEqual(empty.objects,[]);
    assert.deepEqual(empty.flags,[]);
    assert.equal(empty.confirmedEmpty,true);
  }
});

test('store clears survive room deltas and only legacy objects synthesize flat amounts', () => {
  const tower = {_id: 'a', type: 'tower', x: 2, y: 4, energy: 36, energyCapacity: 50};
  const render = (roomState: LiveRoomState) => prepareOfficialRendererPayload({
    roomState, roomName: 'W1N1', currentUserId: 'me', encodedTerrain: null,
  }).objects[0].store;
  const legacy = applyRoomDelta(null, {objects: {a: tower}});
  assert.deepEqual(render(legacy), {energy: 36});
  assert.deepEqual(render(applyRoomDelta(legacy, {objects: {a: {energy: 9}}})), {energy: 9});

  const prev = applyRoomDelta(legacy, {objects: {a: {store: {energy: 50}}}});
  for (const store of [{energy: null}, null]) {
    const cleared = applyRoomDelta(prev, {objects: {a: {store}}});
    assert.deepEqual(cleared.objects.a.store, {});
    assert.deepEqual(render(cleared), {energy: 0});
    assert.deepEqual(render(applyRoomDelta(cleared, {objects: {a: {hits: 5}}})), {energy: 0});
  }
  assert.deepEqual(render(prev), {energy: 50});
  const mixed = {...tower, power: 1, ghodium: 2, mineralType: 'H', mineralAmount: 3};
  assert.deepEqual(render({...prev, objects: {a: mixed}}), {energy: 36, power: 1, G: 2, H: 3});
  for (const store of [null, {}, {Z: 4}]) {
    const a = {...mixed, store} as unknown as LiveRoomState['objects'][string];
    assert.deepEqual(render({...prev, objects: {a}}), {energy: 0, ...store});
  }
});
