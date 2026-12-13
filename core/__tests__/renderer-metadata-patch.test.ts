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
  computeCreepEnergyScale,
  computeCreepPowerScale,
  computeCreepResourcesTotalScale,
  computePowerBankPulseDuration,
  computeSafeInvaderCoreTtl,
  computeSafeSpawnSpawningAngle,
  INVADER_CORE_MAX_TTL,
  patchCreepMetadataForSmoothResourceTween,
  patchInvaderCoreMetadataForSafeTimers,
  patchMetadataForDynamicDisplayOptions,
  patchPowerBankMetadataForSafePulseDuration,
  patchSpawnMetadataForSafeSpawningAndLighting,
  SPAWN_ARC_START_ANGLE,
} from '../renderer-metadata-patch.ts';

test('creep resource scale calculations avoid white fringe on pure energy and handle zero capacity safely', () => {
  // Pure energy creep: yellow circle scales cleanly, white/red stay 0 (no white fringe!)
  const pureEnergy = {
    state: {store: {energy: 300}, storeCapacity: 600},
    calcs: {resourcesTotal: 300},
  };
  assert.equal(computeCreepEnergyScale(pureEnergy), 0.5);
  assert.equal(computeCreepPowerScale(pureEnergy), 0);
  assert.equal(computeCreepResourcesTotalScale(pureEnergy), 0);

  // Empty energy -> smoothly targets 0
  const emptyCreep = {
    state: {store: {energy: 0}, storeCapacity: 600},
    calcs: {resourcesTotal: 0},
  };
  assert.equal(computeCreepEnergyScale(emptyCreep), 0);
  assert.equal(computeCreepPowerScale(emptyCreep), 0);
  assert.equal(computeCreepResourcesTotalScale(emptyCreep), 0);

  // Combat creep with zero CARRY parts (storeCapacity = 0)
  const zeroCap = {
    state: {store: {}, storeCapacity: 0},
    calcs: {resourcesTotal: 0},
  };
  assert.equal(computeCreepEnergyScale(zeroCap), 0);
  assert.equal(computeCreepPowerScale(zeroCap), 0);
  assert.equal(computeCreepResourcesTotalScale(zeroCap), 0);

  // Mixed energy + power + mineral
  const mixed = {
    state: {store: {energy: 200, power: 100, X: 300}, storeCapacity: 1000},
    calcs: {resourcesTotal: 600},
  };
  assert.equal(computeCreepEnergyScale(mixed), 0.2);
  assert.equal(computeCreepPowerScale(mixed), 0.3);
  assert.equal(computeCreepResourcesTotalScale(mixed), 0.6);
});

test('patchCreepMetadataForSmoothResourceTween and patchMetadataForDynamicDisplayOptions are idempotent and preserve layering', () => {
  const mockMetadata: any = {
    objects: {
      creep: {
        calculations: [
          {id: 'displayName', func: ({state, stateExtra}: any) => stateExtra.users[state.user].username},
          {id: 'resourcesTotal', func: () => 0},
        ],
        processors: [
          {type: 'container', once: true, payload: {id: 'mainContainer'}},
          {type: 'userBadge', once: true, payload: {parentId: 'mainContainer', radius: 26}},
          {type: 'circle', props: ['store', 'resourcesTotal'], payload: {parentId: 'mainContainer', color: 0xffffff, radius: {$calc: 'resourcesTotalRadius'}}},
          {type: 'circle', props: ['store'], payload: {parentId: 'mainContainer', color: 0xf41f33, radius: {$calc: 'powerRadius'}}},
          {type: 'circle', props: ['store'], payload: {parentId: 'mainContainer', color: 0xffe56d, radius: {$calc: 'energyRadius'}}},
          {type: 'creepActions', props: '*', payload: {parentId: 'mainContainer'}},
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

  assert.equal(patchCreepMetadataForSmoothResourceTween(mockMetadata), true);
  // Idempotent second call must be a no-op
  assert.equal(patchCreepMetadataForSmoothResourceTween(mockMetadata), false);

  const calcIds = mockMetadata.objects.creep.calculations.map((c: any) => c.id);
  assert.ok(calcIds.includes('resourcesTotalScale'));
  assert.ok(calcIds.includes('powerScale'));
  assert.ok(calcIds.includes('energyScale'));

  const procs = mockMetadata.objects.creep.processors;
  // Original 3 static circles replaced by 6 persistent circle + runAction pairs, sitting between userBadge and creepActions
  const badgeIdx = procs.findIndex((p: any) => p.type === 'userBadge');
  const actionsIdx = procs.findIndex((p: any) => p.type === 'creepActions');
  assert.equal(actionsIdx - badgeIdx, 7);

  const energyCircle = procs.find((p: any) => p.id === 'creepEnergyCircle');
  assert.ok(energyCircle);
  assert.equal(energyCircle.once, true);
  assert.equal(energyCircle.payload.radius, 20);
  assert.equal(energyCircle.payload.color, 0xffe56d);
  assert.deepEqual(energyCircle.payload.scale, {
    x: {$calc: 'energyScale'},
    y: {$calc: 'energyScale'},
  });

  const energyAction = procs.find(
    (p: any) => p.type === 'runAction' && p.payload?.id === 'creepEnergyCircle',
  );
  assert.ok(energyAction);
  assert.deepEqual(energyAction.props, ['energyScale']);
  assert.equal(energyAction.actions[0].action, 'Ease');
  assert.equal(energyAction.actions[0].params[0].action, 'ScaleTo');
  assert.equal(energyAction.actions[0].params[1], 'EASE_IN_OUT_QUAD');

  // Dynamic display options patch makes flag text reactive to showFlagsNames and guards missing users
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
  assert.equal(migrated.showMyNames, false);
  assert.equal(migrated.showFlagNames, false);
  assert.equal(migrated.showCreepSpeech, false);
  assert.equal(migrated.showHostileNames, DEFAULT_OFFICIAL_RENDERER_LAYERS.showHostileNames);
  assert.equal(migrated.showDecorations, true);
  assert.equal(migrated.lighting, 'low');
  assert.equal(migrated.swampTexture, 'static');
  assert.equal(migrated.grid, true);

  const disabledDecorations = normalizeOfficialRendererLayerOptions({
    showDecorations: false,
  });
  assert.equal(disabledDecorations.showDecorations, false);

  const fallback = normalizeOfficialRendererLayerOptions({
    lighting: 'ultra',
    swampTexture: 'invalid',
    showDecorations: 'yes',
  });
  assert.equal(fallback.lighting, 'normal');
  assert.equal(fallback.swampTexture, 'animated');
  assert.equal(fallback.showDecorations, true);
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

function loadPulseRenderer() {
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
  const {RENDERER_METADATA: metadata} = loadPulseRenderer();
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
  const {GameRenderer, GameObject, World, ActionManager, RENDERER_METADATA: metadata} = loadPulseRenderer();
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

test('legacy layers migrate and partial patches preserve valid display preferences', () => {
  const legacy = normalizeOfficialRendererLayerOptions({labels: true});
  assert.equal(legacy.renderQuality, 'balanced');
  assert.equal(legacy.showMetrics, false);
  const updated = normalizeOfficialRendererLayerOptions({renderQuality: 'high', showMetrics: true}, legacy);
  assert.equal(updated.renderQuality, 'high');
  assert.equal(updated.showMetrics, true);
  assert.deepEqual(normalizeOfficialRendererLayerOptions({renderQuality: 'auto', showMetrics: 0}, updated), updated);
  const reset = normalizeOfficialRendererLayerOptions({renderQuality: 'low', showMetrics: false}, updated);
  assert.equal(reset.renderQuality, 'low');
  assert.equal(reset.showMetrics, false);
});

test('metric bridge accepts screen samples only for the active host and known quality', () => {
  const metrics = {quality: 'balanced', fps: 29.7, frameMs: 4.8, dpr: 2, objects: 82};
  const message = {type: 'roomMetrics', metrics};
  const raw = JSON.stringify({...message, hostViewId: 5});
  assert.deepEqual(parseOfficialRendererMessage(raw, 5), message);
  assert.equal(parseOfficialRendererMessage(raw, 4), null);
  for (const patch of [{fps: -1}, {objects: null}, {quality: 'other'}]) {
    assert.equal(parseOfficialRendererMessage(JSON.stringify({
      ...message, metrics: {...metrics, ...patch},
    })), null);
  }
});
