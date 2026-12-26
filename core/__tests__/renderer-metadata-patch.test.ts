import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

import {DEFAULT_TICK_DURATION_SECONDS} from '../room-tick-duration.ts';

import {
  DEFAULT_OFFICIAL_RENDERER_LAYERS,
  inferCreepStoreCapacityFromBody,
  normalizeOfficialRendererLayerOptions,
  parseOfficialRendererMessage,
  prepareOfficialRendererPayload,
} from '../official-renderer-bridge.ts';
import {
  computePowerBankPulseDuration,
  computeSafeInvaderCoreTtl,
  computeSafeSpawnSpawningAngle,
  INVADER_CORE_MAX_TTL,
  isControllerSafeModeActive,
  patchControllerMetadataForSafeMode,
  patchCreepMetadataForAccurateResourceOverlay,
  shouldShowCreepOtherResourceCircle,
  patchInvaderCoreMetadataForSafeTimers,
  patchMetadataForDynamicDisplayOptions,
  patchPowerBankMetadataForSafePulseDuration,
  patchSpawnMetadataForSafeSpawningAndLighting,
  SPAWN_ARC_START_ANGLE,
} from '../renderer-metadata-patch.ts';

test('white creep circle requires a non-NPC carrying resources beyond energy and power', () => {
  const show = (store: Record<string, unknown>, resourcesTotal: unknown, user = 'player') =>
    shouldShowCreepOtherResourceCircle({state: {store, user}, calcs: {resourcesTotal}});

  assert.equal(show({}, 0), false);
  assert.equal(show({energy: 50}, 50), false);
  assert.equal(show({power: 50}, 50), false);
  assert.equal(show({energy: 30, power: 20}, 50), false);
  assert.equal(show({energy: 30, power: 19, H: 1}, 50), true);
  assert.equal(show({ops: 50}, 50), true);
  for (const user of ['2', '3']) assert.equal(show({H: 5}, 5, user), false);

  assert.equal(shouldShowCreepOtherResourceCircle(), false);
  assert.equal(shouldShowCreepOtherResourceCircle({state: {store: {H: 1}}}), false);
  assert.equal(shouldShowCreepOtherResourceCircle({calcs: {resourcesTotal: 1}}), false);
  for (const total of [NaN, Infinity, -1, 'invalid']) assert.equal(show({H: 1}, total), false);
  assert.equal(show({energy: -1}, 0), false);
  assert.equal(show({power: NaN}, 1), false);
});

test('overlay patch leaves unrelated processors alone and can retry after a miss', () => {
  const processors: any[] = [
    null,
    {type: 'circle'},
    {type: 'circle', once: true, payload: {parentId: 'mainContainer', color: 0xffffff}},
    {type: 'circle', payload: {parentId: 'other', color: 0xffffff}},
    {type: 'sprite', payload: {parentId: 'mainContainer', color: 0xffffff}},
  ];
  const metadata = {objects: {creep: {processors}}};
  const before = structuredClone(metadata);
  assert.equal(patchCreepMetadataForAccurateResourceOverlay(null), false);
  assert.equal(patchCreepMetadataForAccurateResourceOverlay(metadata), false);
  assert.deepEqual(metadata, before);
  processors.push({type: 'circle', payload: {parentId: 'mainContainer', color: 0xffffff}});
  assert.equal(patchCreepMetadataForAccurateResourceOverlay(metadata), true);
});

test('real creep processors retain their order, redraw behavior and actions across repeated patches', () => {
  const {RENDERER_METADATA: metadata} = loadRenderer();
  const creep = metadata.objects.creep;
  const before = [...creep.processors];
  const circles = before.filter(p => p.type === 'circle' && !p.once &&
    p.payload?.parentId === 'mainContainer' && [0xffffff, 0xf41f33, 0xffe56d].includes(p.payload.color));
  const [white, red, yellow] = circles;
  const originalWhen = white.when;
  const expected = before.map(p => ({...p}));
  expected[before.indexOf(white)].when = shouldShowCreepOtherResourceCircle;

  assert.equal(patchCreepMetadataForAccurateResourceOverlay(metadata), true);
  assert.equal(patchCreepMetadataForAccurateResourceOverlay(metadata), false);
  assert.notEqual(white.when, originalWhen);
  assert.equal(creep.processors.length, before.length);
  before.forEach((processor, i) => assert.equal(creep.processors[i], processor));
  assert.deepEqual([...creep.processors].map(p => ({...p})), expected);
  for (const circle of circles) {
    assert.ok(!circle.once);
    assert.ok(!circle.actions);
  }

  const visible = (store: Record<string, number>) => {
    const resourcesTotal = Object.values(store).reduce((sum, amount) => sum + amount, 0);
    return [white, red, yellow].map(p => Boolean(p.when({state: {store}, calcs: {resourcesTotal}})));
  };
  assert.deepEqual(visible({energy: 50}), [false, false, true]);
  assert.deepEqual(visible({power: 50}), [false, true, false]);
  assert.deepEqual(visible({energy: 49, H: 1}), [true, false, true]);
  assert.deepEqual(visible({}), [false, false, false]);
});

test('dynamic display options are idempotent and guard missing users', () => {
  const mockMetadata: any = {
    objects: {
      creep: {
        calculations: [
          {id: 'displayName', func: ({state, stateExtra}: any) => stateExtra.users[state.user].username},
          {id: 'resourcesTotal', func: () => 0},
        ],
      },
      flag: {
        processors: [
          {type: 'sprite', props: ['color'], layer: 'effects', payload: {texture: 'flag'}},
          {type: 'text', props: ['color'], layer: 'effects', payload: {text: {$state: 'name'}}},
        ],
      },
    },
  };

  assert.equal(patchMetadataForDynamicDisplayOptions(mockMetadata), true);
  assert.equal(patchMetadataForDynamicDisplayOptions(mockMetadata), false);
  const flagTextProc = mockMetadata.objects.flag.processors.find((p: any) => p.type === 'text');
  assert.equal(flagTextProc.props, '*');

  const displayNameCalc = mockMetadata.objects.creep.calculations.find(
    (c: any) => c.id === 'displayName',
  );
  assert.equal(
    displayNameCalc.func({calcs: {isOwner: false}, state: {name: 'c1', user: 'missing'}, stateExtra: {users: {}}}),
    'c1',
  );
});

test('creep storeCapacity normalization preserves 0 for non-carry creeps and infers boosted carry capacity', () => {
  assert.equal(
    inferCreepStoreCapacityFromBody([
      {type: 'carry', hits: 100},
      {type: 'carry', hits: 100, boost: 'XKH2O'},
      {type: 'carry', hits: 0, boost: 'XKH2O'},
      {type: 'move', hits: 100},
    ]),
    250,
  );

  const payload = prepareOfficialRendererPayload({
    roomName: 'W14N23',
    shard: 'shard0',
    encodedTerrain: null,
    currentUserId: 'u1',
    roomState: {
      gameTime: 100,
      users: {u1: {_id: 'u1', username: 'Alice'}},
      flags: '',
      visual: '',
      info: {},
      objects: {
        fighter: {
          _id: 'fighter',
          type: 'creep',
          name: 'def_1',
          x: 10,
          y: 10,
          user: 'u1',
          storeCapacity: 0,
          body: [{type: 'attack', hits: 100}, {type: 'move', hits: 100}],
        },
        haulerNoCap: {
          _id: 'haulerNoCap',
          type: 'creep',
          name: 'haul_1',
          x: 11,
          y: 10,
          user: 'u1',
          store: {energy: 150},
          body: [
            {type: 'carry', hits: 100, boost: 'KH2O'},
            {type: 'carry', hits: 100},
          ],
        },
      },
    },
  });

  const fighter = payload.objects.find(o => o._id === 'fighter');
  const hauler = payload.objects.find(o => o._id === 'haulerNoCap');
  assert.equal(fighter?.storeCapacity, 0);
  assert.equal(hauler?.storeCapacity, 200);
});

test('normalizeOfficialRendererLayerOptions migrates legacy labels field and validates enums', () => {
  const migrated = normalizeOfficialRendererLayerOptions({
    labels: false,
    lighting: 'low',
    swampTexture: 'static',
    grid: true,
  });
  assert.equal(migrated.showMySpawnNames, false);
  assert.equal(migrated.showMyCreepNames, false);
  assert.equal(migrated.showFlagNames, false);
  assert.equal(migrated.showCreepSpeech, false);
  assert.equal(migrated.showHostileSpawnNames, DEFAULT_OFFICIAL_RENDERER_LAYERS.showHostileSpawnNames);
  assert.equal(migrated.showHostileCreepNames, DEFAULT_OFFICIAL_RENDERER_LAYERS.showHostileCreepNames);
  assert.equal(migrated.showDecorations, true);
  assert.equal(migrated.lighting, 'low');
  assert.equal(migrated.swampTexture, 'static');
  assert.equal(migrated.grid, true);

  const disabledDecorations = normalizeOfficialRendererLayerOptions({
    showDecorations: false,
  });
  assert.equal(disabledDecorations.showDecorations, false);
  assert.equal(disabledDecorations.showCombatNumbers, DEFAULT_OFFICIAL_RENDERER_LAYERS.showCombatNumbers);

  const disabledCombat = normalizeOfficialRendererLayerOptions({
    showCombatNumbers: false,
  });
  assert.equal(disabledCombat.showCombatNumbers, false);

  const fallback = normalizeOfficialRendererLayerOptions({
    lighting: 'ultra',
    swampTexture: 'invalid',
    showDecorations: 'yes',
    showCombatNumbers: 'yes',
  });
  assert.equal(fallback.lighting, 'normal');
  assert.equal(fallback.swampTexture, 'animated');
  assert.equal(fallback.showDecorations, true);
  assert.equal(fallback.showCombatNumbers, true);
});

test('patchSpawnMetadataForSafeSpawningAndLighting clamps spawningAngle safely and marks glow processor once', () => {
  const start = SPAWN_ARC_START_ANGLE;
  const maxEnd = start + Math.PI * 2;

  // Frame #1 where WS omits gameTime -> gameTime=0 must NEVER produce negative wraparound angle
  assert.equal(
    computeSafeSpawnSpawningAngle({
      state: {spawning: {needTime: 150, spawnTime: 250_532}},
      stateExtra: {gameTime: 0},
    }),
    start,
  );

  // Initial spawning tick where spawnTime - gameTime > needTime -> clamped to startAngle
  assert.equal(
    computeSafeSpawnSpawningAngle({
      state: {spawning: {needTime: 150, spawnTime: 250_700}},
      stateExtra: {gameTime: 250_500},
    }),
    start,
  );

  // Mid-spawn (50% complete) -> startAngle + Math.PI
  const halfAngle = computeSafeSpawnSpawningAngle({
    state: {spawning: {needTime: 150, spawnTime: 250_532}},
    stateExtra: {gameTime: 250_457},
  });
  assert.ok(Math.abs(halfAngle - (start + Math.PI)) < 1e-9);
  assert.ok(halfAngle >= start && halfAngle <= maxEnd);

  // Spawn completed (gameTime >= spawnTime) -> clamped strictly within [start, start + 2π)
  const doneAngle = computeSafeSpawnSpawningAngle({
    state: {spawning: {needTime: 150, spawnTime: 250_532}},
    stateExtra: {gameTime: 250_540},
  });
  assert.ok(doneAngle > start + Math.PI * 1.99 && doneAngle < maxEnd);

  // Non-spawning or invalid spawning payload -> returns startAngle
  assert.equal(computeSafeSpawnSpawningAngle({state: {spawning: null}, stateExtra: {gameTime: 1000}}), start);
  assert.equal(
    computeSafeSpawnSpawningAngle({
      state: {spawning: {needTime: 0, spawnTime: 1005}},
      stateExtra: {gameTime: 1000},
    }),
    start,
  );

  // Metadata patching & idempotency
  const mockMeta: any = {
    objects: {
      spawn: {
        calculations: [
          {
            id: 'spawningAngle',
            func: ({state, stateExtra}: any) =>
              start + (2 * Math.PI * (state.spawning.needTime - (state.spawning.spawnTime - stateExtra.gameTime))) / state.spawning.needTime,
          },
        ],
        processors: [
          {
            type: 'sprite',
            layer: 'lighting',
            props: ['store'],
            shouldRun: ({state}: any) => state.store.energy > 0,
            payload: {texture: 'glow', width: 100, height: 100, alpha: 1},
          },
          {
            id: 'light',
            type: 'sprite',
            layer: 'lighting',
            once: true,
            payload: {texture: 'glow', width: 600, height: 600, alpha: 0.5},
          },
        ],
      },
    },
  };

  assert.equal(patchSpawnMetadataForSafeSpawningAndLighting(mockMeta), true);
  assert.equal(patchSpawnMetadataForSafeSpawningAndLighting(mockMeta), false);

  const patchedCalc = mockMeta.objects.spawn.calculations[0].func;
  assert.equal(
    patchedCalc({
      state: {spawning: {needTime: 150, spawnTime: 250_532}},
      stateExtra: {gameTime: 0},
    }),
    start,
  );
  assert.equal(mockMeta.objects.spawn.processors[0].once, true);
  assert.equal(mockMeta.objects.spawn.processors[1].once, true);
});

test('computeSafeInvaderCoreTtl and patchInvaderCoreMetadataForSafeTimers clamp ttl and spawningAngle safely', () => {
  const start = SPAWN_ARC_START_ANGLE;

  // Missing / invalid decayTime or Frame #1 gameTime=0 -> 0
  assert.equal(computeSafeInvaderCoreTtl({state: {}, stateExtra: {gameTime: 50_000}}), 0);
  assert.equal(computeSafeInvaderCoreTtl({state: {decayTime: null}, stateExtra: {gameTime: 50_000}}), 0);
  assert.equal(computeSafeInvaderCoreTtl({state: {decayTime: 100_000}, stateExtra: {gameTime: 0}}), 0);
  assert.equal(computeSafeInvaderCoreTtl({state: {decayTime: 100_000}, stateExtra: {}}), 0);

  // Remaining > 75_000 -> clamped to INVADER_CORE_MAX_TTL (75_000)
  assert.equal(
    computeSafeInvaderCoreTtl({state: {decayTime: 200_000}, stateExtra: {gameTime: 100_000}}),
    INVADER_CORE_MAX_TTL,
  );

  // Normal countdown quantized to 100-tick floor
  assert.equal(
    computeSafeInvaderCoreTtl({state: {decayTime: 150_275}, stateExtra: {gameTime: 100_000}}),
    50_200,
  );
  assert.equal(
    computeSafeInvaderCoreTtl({state: {decayTime: 100_050}, stateExtra: {gameTime: 100_000}}),
    0,
  );

  // Already expired -> 0
  assert.equal(
    computeSafeInvaderCoreTtl({state: {decayTime: 99_500}, stateExtra: {gameTime: 100_000}}),
    0,
  );

  // Metadata patching & idempotency
  const mockMeta: any = {
    objects: {
      invaderCore: {
        calculations: [
          {
            id: 'spawningAngle',
            func: ({state, stateExtra}: any) =>
              start + (2 * Math.PI * (state.spawning.needTime - (state.spawning.spawnTime - stateExtra.gameTime))) / state.spawning.needTime,
          },
          {
            id: 'ttl',
            func: ({state, stateExtra}: any) => 100 * Math.floor((state.decayTime - stateExtra.gameTime) / 100),
          },
        ],
        processors: [],
      },
    },
  };

  assert.equal(patchInvaderCoreMetadataForSafeTimers(mockMeta), true);
  assert.equal(patchInvaderCoreMetadataForSafeTimers(mockMeta), false);

  const angleCalc = mockMeta.objects.invaderCore.calculations.find((c: any) => c.id === 'spawningAngle');
  const ttlCalc = mockMeta.objects.invaderCore.calculations.find((c: any) => c.id === 'ttl');

  assert.equal(
    angleCalc.func({
      state: {spawning: {needTime: 90, spawnTime: 50_200}},
      stateExtra: {gameTime: 0},
    }),
    start,
  );
  assert.equal(
    angleCalc.func({
      state: {spawning: {needTime: 90, spawnTime: 50_200}},
      stateExtra: {gameTime: 50_050},
    }),
    start,
  );
  const halfAngle = angleCalc.func({
    state: {spawning: {needTime: 100, spawnTime: 50_100}},
    stateExtra: {gameTime: 50_050},
  });
  assert.ok(Math.abs(halfAngle - (start + Math.PI)) < 1e-9);

  assert.equal(ttlCalc.func({state: {}, stateExtra: {gameTime: 50_000}}), 0);
  assert.equal(ttlCalc.func({state: {decayTime: 160_000}, stateExtra: {gameTime: 50_000}}), 75_000);
  assert.equal(ttlCalc.func({state: {decayTime: 82_345}, stateExtra: {gameTime: 50_000}}), 32_300);
});

test('powerBank pulse scales valid ticks and falls back only for invalid durations', () => {
  for (const tick of [0, -1, NaN, undefined, Infinity, -Infinity]) {
    assert.equal(computePowerBankPulseDuration(tick, 0.33), DEFAULT_TICK_DURATION_SECONDS * 0.33);
    assert.equal(computePowerBankPulseDuration(tick, 0.66, 2), 2 * 0.66);
  }
  for (const baseline of [0, -1, NaN, Infinity]) {
    assert.equal(computePowerBankPulseDuration(0, 0.34, baseline), DEFAULT_TICK_DURATION_SECONDS * 0.34);
  }
  assert.equal(computePowerBankPulseDuration(0.1, 0.66, 2), 0.1 * 0.66);
});

function loadRenderer() {
  const require = createRequire(import.meta.url);
  const context = vm.createContext({console});
  vm.runInContext('window = self = globalThis', context);
  // Expose private classes in this isolated in-memory copy only. Keep the real
  // processor lifecycle, expression parser, action constructors and clock.
  const bundle = readFileSync(require.resolve('@screeps/renderer'), 'utf8');
  vm.runInContext(bundle.replace('window.GameRenderer = GameRenderer;',
    '$& Object.assign(window, {GameObject, World, ActionManager});'), context);
  vm.runInContext(readFileSync(require.resolve('@screeps/renderer-metadata'), 'utf8'), context);
  return context;
}

test('powerBank patch preserves the once-only processor and all non-duration action parameters', () => {
  const {RENDERER_METADATA: metadata} = loadRenderer();
  const bank = metadata.objects.powerBank;
  const draw = bank.processors.find((p: any) => p.type === 'draw');
  const before = JSON.stringify(bank.processors, (_, value) =>
    value?.$processorParam === 'tickDuration' ? value.koef * 2 : value);
  assert.equal(patchPowerBankMetadataForSafePulseDuration(metadata, {baselineSeconds: 2}), true);
  assert.equal(patchPowerBankMetadataForSafePulseDuration(metadata), false);
  assert.equal(draw.once, true);
  for (const tickDuration of [0, 2]) {
    const after = JSON.stringify(bank.processors, (_, value) =>
      typeof value === 'function' ? value({tickDuration}) : value);
    assert.equal(after, before);
  }
});

test('compiled powerBank completes the same pulse cycles at 60 and 120 Hz across repeated ticks', t => {
  const {GameRenderer, GameObject, World, ActionManager, RENDERER_METADATA: metadata} = loadRenderer();
  assert.ok(patchPowerBankMetadataForSafePulseDuration(metadata));
  GameRenderer.compileMetadata(metadata);

  function simulate(hz: number) {
    const actionManager = new ActionManager();
    // Only the display objects are stand-ins. No canvas or GPU is needed.
    const world = {
      options: {logger: {debug() {}}}, layers: {}, stage: {actionManager},
      createData: () => ({}),
      runProcessor: () => ({scale: {x: 1, y: 1}, tint: 0xffffff}),
      runActions: World.prototype.runActions,
    };
    const bank = new GameObject('bank', metadata.objects.powerBank, world);
    const update = (gameTime: number, duration: number) =>
      bank.applyState({_id: 'bank', type: 'powerBank', store: {power: 1000}, hits: 5000 - gameTime},
        duration, {gameTime});
    update(0, 0);
    const handles = () => Object.values(actionManager.actions) as any[];
    assert.equal(handles().length, 1);
    const initial = handles()[0].actionHandle;
    const spawn = initial.action.action;
    // Spawn finishes once per cycle. Both finish and Repeat call reset.
    const completions = t.mock.method(spawn, 'finish');
    for (let frame = 1; frame <= hz * 30; frame++) {
      actionManager.update(1 / hz);
      if (frame % hz === 0) {
        update(frame / hz, 1);
        assert.equal(handles().length, 1);
        assert.equal(handles()[0].actionHandle, initial);
      }
    }
    return completions.mock.callCount();
  }

  const cycles = [simulate(60), simulate(120)];
  t.diagnostic('Completed pulses in 30s at 60/120 Hz: ' + cycles.join('/'));
  assert.equal(cycles[0], cycles[1]);
  // Sequence advances at frame boundaries and uses one update to report completion.
  assert.ok(Math.abs(cycles[0] - 30 / DEFAULT_TICK_DURATION_SECONDS) <= 1);
});

test('legacy layers migrate renderQuality into independent maxDpr/maxFps with explicit fields taking priority', () => {
  const legacy = normalizeOfficialRendererLayerOptions({labels: true});
  assert.equal(legacy.maxDpr, 3);
  assert.equal(legacy.maxFps, 60);
  assert.equal(legacy.showMetrics, false);

  const fromLow = normalizeOfficialRendererLayerOptions({renderQuality: 'low', showMetrics: true});
  assert.equal(fromLow.maxDpr, 1);
  assert.equal(fromLow.maxFps, 20);
  assert.equal(fromLow.showMetrics, true);

  const fromBalanced = normalizeOfficialRendererLayerOptions({renderQuality: 'balanced'});
  assert.equal(fromBalanced.maxDpr, 2);
  assert.equal(fromBalanced.maxFps, 30);

  const fromHigh = normalizeOfficialRendererLayerOptions({renderQuality: 'high'}, fromLow);
  assert.equal(fromHigh.maxDpr, 3);
  assert.equal(fromHigh.maxFps, 60);

  // Explicit valid maxDpr/maxFps override legacy renderQuality; missing field still inherits from renderQuality
  const mixedA = normalizeOfficialRendererLayerOptions({renderQuality: 'low', maxFps: 'native'});
  assert.equal(mixedA.maxDpr, 1);
  assert.equal(mixedA.maxFps, 'native');

  const mixedB = normalizeOfficialRendererLayerOptions({renderQuality: 'balanced', maxDpr: 3});
  assert.equal(mixedB.maxDpr, 3);
  assert.equal(mixedB.maxFps, 30);

  // Invalid values fall back to base
  assert.deepEqual(
    normalizeOfficialRendererLayerOptions({renderQuality: 'auto', maxDpr: 4, maxFps: 120, showMetrics: 0}, mixedA),
    mixedA,
  );
});

test('metric bridge accepts screen samples only for the active host with valid numeric metrics', () => {
  const metrics = {fps: 29.7, frameMs: 4.8, dpr: 2, objects: 82};
  const message = {type: 'roomMetrics', metrics};
  const raw = JSON.stringify({...message, hostViewId: 5});
  assert.deepEqual(parseOfficialRendererMessage(raw, 5), message);
  assert.equal(parseOfficialRendererMessage(raw, 4), null);
  for (const patch of [{fps: -1}, {objects: null}, {dpr: -0.5}, {frameMs: 'bad'}]) {
    assert.equal(parseOfficialRendererMessage(JSON.stringify({
      ...message, metrics: {...metrics, ...patch},
    })), null);
  }
});

test('name switches migrate independently, with explicit booleans taking priority', () => {
  const names = (input: unknown) => {
    const layers = normalizeOfficialRendererLayerOptions(input);
    return [
      layers.showMySpawnNames,
      layers.showMyCreepNames,
      layers.showHostileSpawnNames,
      layers.showHostileCreepNames,
    ];
  };
  assert.deepEqual(names({}), [true, false, true, false]);
  assert.deepEqual(names({labels: true}), [true, true, true, false]);
  assert.deepEqual(names({labels: false}), [false, false, true, false]);
  const old = {labels: true, showMyNames: false, showHostileNames: true};
  assert.deepEqual(names(old), [false, false, true, true]);
  assert.deepEqual(names({showMyNames: true, showHostileNames: false}), [true, true, false, false]);
  assert.deepEqual(names({
    ...old,
    showMySpawnNames: true,
    showMyCreepNames: 'true',
    showHostileCreepNames: false,
  }), [true, false, true, false]);
  assert.deepEqual(names({...old, showMyCreepNames: true, showHostileSpawnNames: false}),
    [false, true, false, true]);
});

test('isControllerSafeModeActive guards gameTime <= 0 and expired safeMode timestamps', () => {
  // Frame #1 where gameTime is 0 or missing must never activate an expired historical safeMode
  assert.equal(
    isControllerSafeModeActive({state: {safeMode: 12_345}, stateExtra: {gameTime: 0}}),
    false,
  );
  assert.equal(
    isControllerSafeModeActive({state: {safeMode: 12_345}, stateExtra: {}}),
    false,
  );
  assert.equal(
    isControllerSafeModeActive({state: {safeMode: 12_345}, stateExtra: {gameTime: -1}}),
    false,
  );

  // Expired or invalid safeMode values -> false
  assert.equal(
    isControllerSafeModeActive({state: {safeMode: 10_000}, stateExtra: {gameTime: 10_000}}),
    false,
  );
  assert.equal(
    isControllerSafeModeActive({state: {safeMode: 9_999}, stateExtra: {gameTime: 10_000}}),
    false,
  );
  assert.equal(
    isControllerSafeModeActive({state: {safeMode: 0}, stateExtra: {gameTime: 10_000}}),
    false,
  );
  assert.equal(
    isControllerSafeModeActive({state: {}, stateExtra: {gameTime: 10_000}}),
    false,
  );
  assert.equal(isControllerSafeModeActive(), false);
  assert.equal(
    isControllerSafeModeActive({state: {safeMode: Number.NaN}, stateExtra: {gameTime: 10_000}}),
    false,
  );
  assert.equal(
    isControllerSafeModeActive({state: {safeMode: Number.POSITIVE_INFINITY}, stateExtra: {gameTime: 10_000}}),
    false,
  );

  // Active safe mode with positive finite gameTime -> true
  assert.equal(
    isControllerSafeModeActive({state: {safeMode: 15_000}, stateExtra: {gameTime: 10_000}}),
    true,
  );
});

test('patchControllerMetadataForSafeMode idempotently guards safeMode processors without altering visuals', () => {
  assert.equal(patchControllerMetadataForSafeMode(null), false);
  assert.equal(patchControllerMetadataForSafeMode({objects: {controller: {processors: []}}}), false);

  const {RENDERER_METADATA: metadata} = loadRenderer();
  const controller = metadata.objects.controller;
  const ringProc = controller.processors.find((p: any) => p?.id === 'safeMode1');
  const rippleProc = controller.processors.find(
    (p: any) =>
      p?.type === 'sprite' &&
      p?.layer === 'effects' &&
      p?.payload?.texture === 'glow' &&
      p?.payload?.tint === 16765312,
  );
  assert.ok(ringProc, 'expected safeMode1 circle processor in controller metadata');
  assert.ok(rippleProc, 'expected safeMode effects glow sprite processor in controller metadata');

  const ringPayloadBefore = JSON.stringify(ringProc.payload);
  const ringActionsBefore = JSON.stringify(ringProc.actions);
  const ripplePayloadBefore = JSON.stringify(rippleProc.payload);
  const rippleActionsBefore = JSON.stringify(rippleProc.actions);

  assert.equal(patchControllerMetadataForSafeMode(metadata), true);
  assert.equal(patchControllerMetadataForSafeMode(metadata), false);

  assert.equal(ringProc.shouldRun, isControllerSafeModeActive);
  assert.equal(rippleProc.shouldRun, isControllerSafeModeActive);
  assert.equal(JSON.stringify(ringProc.payload), ringPayloadBefore);
  assert.equal(JSON.stringify(ringProc.actions), ringActionsBefore);
  assert.equal(JSON.stringify(rippleProc.payload), ripplePayloadBefore);
  assert.equal(JSON.stringify(rippleProc.actions), rippleActionsBefore);

  assert.equal(ringProc.shouldRun({state: {safeMode: 12_000}, stateExtra: {gameTime: 0}}), false);
  assert.equal(ringProc.shouldRun({state: {safeMode: 12_000}, stateExtra: {gameTime: 10_000}}), true);
  assert.equal(rippleProc.shouldRun({state: {safeMode: 12_000}, stateExtra: {gameTime: 0}}), false);
  assert.equal(rippleProc.shouldRun({state: {safeMode: 12_000}, stateExtra: {gameTime: 10_000}}), true);
});
