import assert from 'node:assert/strict';
import test from 'node:test';

import {
  cancelGameObjectDecorationActions,
  clearDecorationsContainerSafely,
  isRenderTextureLike,
  TerrainArtifactTracker,
} from '../../renderer-web/terrain-cleanup.ts';

class MockTexture {
  public label: string;
  public destroyed = false;
  public destroyCalls = 0;
  public destroyBaseArgs: Array<boolean | undefined> = [];
  public baseTexture: {destroyed: boolean; framebuffer?: unknown} | null = {destroyed: false};
  protected log?: string[];

  constructor(label: string, log?: string[]) {
    this.label = label;
    this.log = log;
  }

  destroy(destroyBase?: boolean): void {
    if (this.destroyed) {
      throw new Error(`Double destroy on texture ${this.label}`);
    }
    this.destroyCalls += 1;
    this.destroyBaseArgs.push(destroyBase);
    this.destroyed = true;
    if (destroyBase && this.baseTexture) {
      this.baseTexture.destroyed = true;
    }
    this.log?.push(`texture:${this.label}`);
  }
}

class MockRenderTexture extends MockTexture {
  public framebuffer = {destroyed: false};

  constructor(label: string, log?: string[]) {
    super(label, log);
    this.baseTexture = {destroyed: false, framebuffer: this.framebuffer};
  }

  resize(_width: number, _height: number): void {
    // PIXI.RenderTexture interface method
  }

  override destroy(destroyBase?: boolean): void {
    if (this.destroyed) {
      throw new Error(`Double destroy on renderTexture ${this.label}`);
    }
    this.destroyCalls += 1;
    this.destroyBaseArgs.push(destroyBase);
    this.destroyed = true;
    if (destroyBase && this.baseTexture) {
      this.baseTexture.destroyed = true;
      this.framebuffer.destroyed = true;
    }
    this.log?.push(`rt:${this.label}`);
  }
}

class MockSprite {
  public label: string;
  public texture: any;
  public parent: MockStage | null = null;
  public parentLayer: any = null;
  public width = 5000;
  public height = 5000;
  public visible = true;
  public renderable = true;
  protected _mask: any = null;
  public _generatedSvgTexture = false;
  public destroyed = false;
  public destroyCalls = 0;
  public destroyOptions: unknown[] = [];
  private log?: string[];

  get mask(): any {
    return this._mask;
  }

  set mask(value: any) {
    this._mask = value;
  }

  constructor(
    label: string,
    texture: any,
    opts?: {
      parentLayer?: any;
      width?: number;
      height?: number;
      visible?: boolean;
      generatedSvg?: boolean;
      log?: string[];
    },
  ) {
    this.label = label;
    this.texture = texture;
    this.parentLayer = opts?.parentLayer ?? null;
    this.width = opts?.width ?? 5000;
    this.height = opts?.height ?? 5000;
    this.visible = opts?.visible ?? true;
    this._generatedSvgTexture = Boolean(opts?.generatedSvg);
    this.log = opts?.log;
  }

  destroy(destroyTexture?: boolean): void {
    if (this.destroyed) {
      throw new Error(`Double destroy on sprite ${this.label}`);
    }
    // Mirror PIXI v7 behavior: if texture was already destroyed before sprite, fail loudly
    if (this.texture && this.texture.destroyed) {
      throw new Error(`Sprite ${this.label} destroyed after its texture ${this.texture.label}`);
    }
    this.destroyCalls += 1;
    this.destroyOptions.push(destroyTexture);
    if (this.parent) {
      this.parent.removeChild(this);
    }
    this.destroyed = true;
    this.log?.push(`sprite:${this.label}`);
    if (destroyTexture && this.texture) {
      this.texture.destroy(true);
    }
    this.texture = null;
  }
}

class MockStage {
  public children: any[] = [];
  public terrainObjects: any = {};

  addChild(node: any): any {
    if (!this.children.includes(node)) {
      this.children.push(node);
    }
    node.parent = this;
    return node;
  }

  removeChild(node: any): any {
    const idx = this.children.indexOf(node);
    if (idx >= 0) {
      this.children.splice(idx, 1);
    }
    if (node.parent === this) {
      node.parent = null;
    }
    return node;
  }
}

function createMockPixi(log?: string[]) {
  const WHITE = new MockTexture('PIXI.WHITE', log);
  const EMPTY = new MockTexture('PIXI.EMPTY', log);
  return {
    RenderTexture: MockRenderTexture,
    Texture: {WHITE, EMPTY},
  };
}

function createMockRenderer(PIXI: ReturnType<typeof createMockPixi>) {
  const stage = new MockStage();
  const terrainLayer = {__id: 'terrain'};
  const lightingLayer = {__id: 'lighting'};
  const effectsLayer = {__id: 'effects'};
  const objectsLayer = {__id: 'objects'};

  stage.addChild(terrainLayer);
  stage.addChild(lightingLayer);
  stage.addChild(effectsLayer);
  stage.addChild(objectsLayer);

  const wallMask = stage.addChild(
    new MockSprite('wallMask', PIXI.Texture.EMPTY, {visible: true, width: 5000, height: 5000}),
  );
  const floorBg = stage.addChild({label: 'floorBg', parentLayer: terrainLayer});
  const floorGround = stage.addChild(
    new MockSprite('floorGround', new MockTexture('ground'), {parentLayer: terrainLayer}),
  );
  const floorGround2 = stage.addChild(
    new MockSprite('floorGround2', new MockTexture('ground-mask'), {parentLayer: terrainLayer}),
  );

  stage.terrainObjects = {
    wallMask,
    previousFloor: {background: floorBg, ground: floorGround, ground2: floorGround2},
    wallObjects: [],
    swampObjects: [],
    rampartsObjects: {},
    previousSwamps: [{type: 'swamp', x: 1, y: 1}],
    previousWalls: [{type: 'wall', x: 2, y: 2}],
    previousSwampsMd5: 'swamp-md5',
    previousWallsMd5: 'wall-md5',
  };

  return {
    app: {stage},
    world: {
      options: {VIEW_BOX: 5000},
      layers: {
        terrain: terrainLayer,
        lighting: lightingLayer,
        effects: effectsLayer,
        objects: objectsLayer,
      },
      gameObjects: {} as Record<string, any>,
    },
  };
}

test('TerrainArtifactTracker destroys orphaned wallObjects from repeated setTerrain/applyState, destroys Sprites before RenderTextures, and preserves PIXI.Texture.WHITE/EMPTY', () => {
  const destroyLog: string[] = [];
  const PIXI = createMockPixi(destroyLog);
  const renderer = createMockRenderer(PIXI);
  const {stage} = renderer.app;
  const {terrain: terrainLayer, lighting: lightingLayer} = renderer.world.layers;
  const tracker = new TerrainArtifactTracker();

  // Batch 1 (from setTerrain): visible walls bound to RenderTextures
  const rt1Base = new MockRenderTexture('rt1_base', destroyLog);
  const rt1Shadow = new MockRenderTexture('rt1_shadow', destroyLog);
  const sp1Wall = stage.addChild(
    new MockSprite('sp1_wall', rt1Base, {parentLayer: terrainLayer, visible: true, log: destroyLog}),
  );
  const sp1Shadow = stage.addChild(
    new MockSprite('sp1_shadow', rt1Shadow, {parentLayer: lightingLayer, visible: true, log: destroyLog}),
  );
  const sp1Light = stage.addChild(
    new MockSprite('sp1_light', new MockTexture('svg1_light', destroyLog), {
      parentLayer: lightingLayer,
      visible: true,
      generatedSvg: true,
      log: destroyLog,
    }),
  );
  const wallBatch1 = [rt1Base, sp1Wall, rt1Shadow, sp1Shadow, sp1Light];
  stage.terrainObjects.wallObjects = wallBatch1;
  tracker.record(renderer, PIXI);

  // Batch 2 (from applyState with constructedWall): supersedes wallBatch1 while still loading (WHITE texture, visible=false)
  const rt2Base = new MockRenderTexture('rt2_base', destroyLog);
  const rt2Shadow = new MockRenderTexture('rt2_shadow', destroyLog);
  const sp2Wall = stage.addChild(
    new MockSprite('sp2_wall', PIXI.Texture.WHITE, {
      parentLayer: terrainLayer,
      visible: false,
      log: destroyLog,
    }),
  );
  const sp2Shadow = stage.addChild(
    new MockSprite('sp2_shadow', PIXI.Texture.WHITE, {
      parentLayer: lightingLayer,
      visible: false,
      log: destroyLog,
    }),
  );
  const sp2Light = stage.addChild(
    new MockSprite('sp2_light', new MockTexture('svg2_light', destroyLog), {
      parentLayer: lightingLayer,
      visible: false,
      generatedSvg: true,
      log: destroyLog,
    }),
  );
  const wallBatch2 = [rt2Base, sp2Wall, rt2Shadow, sp2Shadow, sp2Light];
  stage.terrainObjects.wallObjects = wallBatch2;
  tracker.record(renderer, PIXI);

  // Batch 1 was visible, so record() keeps it alive until batch 2 finishes or room switches
  assert.equal(sp1Wall.destroyed, false);
  assert.equal(sp2Wall.destroyed, false);

  // Room switch happens before batch 2 finishes loading -> clear() must destroy BOTH batch 1 and batch 2!
  tracker.clear(renderer, PIXI, 5000);

  for (const sprite of [sp1Wall, sp1Shadow, sp1Light, sp2Wall, sp2Shadow, sp2Light]) {
    assert.equal(sprite.destroyed, true, `${sprite.label} should be destroyed`);
    assert.equal(sprite.parent, null, `${sprite.label} should be detached from stage`);
    assert.equal(stage.children.includes(sprite), false);
  }
  for (const rt of [rt1Base, rt1Shadow, rt2Base, rt2Shadow]) {
    assert.equal(rt.destroyed, true, `${rt.label} should be destroyed`);
  }

  // Every wall Sprite must have been destroyed strictly BEFORE any RenderTexture
  const lastSpriteIdx = destroyLog.reduce(
    (acc, entry, idx) => (entry.startsWith('sprite:') ? idx : acc),
    -1,
  );
  const firstRtIdx = destroyLog.findIndex(entry => entry.startsWith('rt:'));
  assert.ok(lastSpriteIdx >= 0 && firstRtIdx > lastSpriteIdx, `Expected all sprites before RTs, got ${destroyLog.join(', ')}`);

  // Shared PIXI static textures must NEVER be destroyed
  assert.equal(PIXI.Texture.WHITE.destroyed, false);
  assert.equal(PIXI.Texture.WHITE.destroyCalls, 0);
  assert.equal(PIXI.Texture.EMPTY.destroyed, false);
  assert.equal(PIXI.Texture.EMPTY.destroyCalls, 0);

  // Previously captured wallObjects arrays must keep their destroyed object references intact
  // so pending `@screeps/renderer` onTextureLoaded callbacks can safely read `wallObjects[i].destroyed === true`
  assert.equal(wallBatch1[1]?.destroyed, true);
  assert.equal(wallBatch2[1]?.destroyed, true);
  assert.deepEqual(stage.terrainObjects.wallObjects, []);
  assert.deepEqual(stage.terrainObjects.previousWalls, []);
  assert.equal(stage.terrainObjects.previousWallsMd5, null);
});

test('TerrainArtifactTracker.clear destroys both batches when same-frame setTerrain + applyState(constructedWall) is interrupted before load', () => {
  const destroyLog: string[] = [];
  const PIXI = createMockPixi(destroyLog);
  const renderer = createMockRenderer(PIXI);
  const {stage} = renderer.app;
  const {terrain: terrainLayer, lighting: lightingLayer} = renderer.world.layers;
  const tracker = new TerrainArtifactTracker();

  // Same-frame setTerrain creates batch 1 (still invisible)
  const rt1 = new MockRenderTexture('rt1', destroyLog);
  const sp1 = stage.addChild(
    new MockSprite('sp1', PIXI.Texture.WHITE, {parentLayer: terrainLayer, visible: false, log: destroyLog}),
  );
  const wallBatch1 = [rt1, sp1];
  stage.terrainObjects.wallObjects = wallBatch1;
  tracker.record(renderer, PIXI);

  // Same-frame applyState({objects: [constructedWall]}) supersedes batch 1 with batch 2
  const rt2 = new MockRenderTexture('rt2', destroyLog);
  const sp2 = stage.addChild(
    new MockSprite('sp2', PIXI.Texture.WHITE, {parentLayer: lightingLayer, visible: false, log: destroyLog}),
  );
  const wallBatch2 = [rt2, sp2];
  stage.terrainObjects.wallObjects = wallBatch2;
  tracker.record(renderer, PIXI);

  // Neither batch is truncated while active; on room switch clear() destroys both cleanly
  tracker.clear(renderer, PIXI, 5000);
  assert.equal(sp1.destroyed, true);
  assert.equal(rt1.destroyed, true);
  assert.equal(sp2.destroyed, true);
  assert.equal(rt2.destroyed, true);
  assert.equal(wallBatch1[1]?.destroyed, true);
  assert.equal(wallBatch2[1]?.destroyed, true);
  assert.equal(PIXI.Texture.WHITE.destroyCalls, 0);
});

test('TerrainArtifactTracker.clear cleans swamp masks safely, destroys ramparts, resets wallMask, and sweeps detached stage orphans without touching protected nodes', () => {
  const PIXI = createMockPixi();
  const renderer = createMockRenderer(PIXI);
  const {stage} = renderer.app;
  const {terrain: terrainLayer, lighting: lightingLayer, effects: effectsLayer, objects: objectsLayer} =
    renderer.world.layers;
  const tracker = new TerrainArtifactTracker();

  // Shared noise2 texture must NOT be destroyed when swamp TilingSprites are destroyed
  const sharedNoiseTex = new MockTexture('noise2');
  const swampMask1 = stage.addChild(
    new MockSprite('swampMask1', new MockTexture('swampSvg1'), {
      parentLayer: terrainLayer,
      generatedSvg: true,
    }),
  );
  const swampTiling = stage.addChild(
    new MockSprite('swampTiling', sharedNoiseTex, {parentLayer: terrainLayer, generatedSvg: false}),
  );
  swampTiling.mask = swampMask1;
  stage.terrainObjects.swampObjects = [swampMask1, swampTiling];

  // Ramparts (including an older superseded rampart tracked earlier)
  const oldRampart = stage.addChild(
    new MockSprite('oldRampart', new MockTexture('rampartSvg1'), {
      parentLayer: effectsLayer,
      generatedSvg: true,
    }),
  );
  stage.terrainObjects.rampartsObjects = {u1: {md5: 'a', sprite: oldRampart}};
  tracker.record(renderer, PIXI);

  const curRampart = stage.addChild(
    new MockSprite('curRampart', new MockTexture('rampartSvg2'), {
      parentLayer: effectsLayer,
      generatedSvg: true,
    }),
  );
  stage.terrainObjects.rampartsObjects = {u1: {md5: 'b', sprite: curRampart}};
  tracker.record(renderer, PIXI);

  // Generated wallMask texture
  const maskTex = new MockTexture('wallMaskSvg');
  stage.terrainObjects.wallMask.texture = maskTex;
  stage.terrainObjects.wallMask._generatedSvgTexture = true;

  // Protected non-full-room exit arrow (100x5000) and gameObject rootContainer
  const exitLeft = stage.addChild(
    new MockSprite('exitLeft', new MockTexture('exit-left'), {
      parentLayer: terrainLayer,
      width: 100,
      height: 5000,
    }),
  );
  const gameObjRoot = stage.addChild({label: 'creepRoot', parentLayer: objectsLayer});
  renderer.world.gameObjects.c1 = {rootContainer: gameObjRoot};

  // Unrecorded detached 5000x5000 orphan wall sprite on stage
  const orphanRt = new MockRenderTexture('orphanRt');
  const detachedOrphanWall = stage.addChild(
    new MockSprite('detachedOrphanWall', orphanRt, {
      parentLayer: terrainLayer,
      width: 5000,
      height: 5000,
    }),
  );
  const detachedOrphanLight = stage.addChild(
    new MockSprite('detachedOrphanLight', new MockTexture('orphanLightSvg'), {
      parentLayer: lightingLayer,
      width: 5000,
      height: 5000,
      generatedSvg: true,
    }),
  );

  tracker.clear(renderer, PIXI, 5000);

  // Swamps & ramparts & detached orphans all destroyed
  assert.equal(swampMask1.destroyed, true);
  assert.equal(swampTiling.destroyed, true);
  assert.equal(swampTiling.mask, null);
  assert.equal(sharedNoiseTex.destroyed, false, 'Shared noise2 texture must survive swamp cleanup');

  assert.equal(oldRampart.destroyed, true);
  assert.equal(curRampart.destroyed, true);
  assert.equal(detachedOrphanWall.destroyed, true);
  assert.equal(orphanRt.destroyed, true);
  assert.equal(detachedOrphanLight.destroyed, true);

  // wallMask reset cleanly to EMPTY
  assert.equal(stage.terrainObjects.wallMask.destroyed, false);
  assert.equal(stage.terrainObjects.wallMask.texture, PIXI.Texture.EMPTY);
  assert.equal(stage.terrainObjects.wallMask._generatedSvgTexture, false);
  assert.equal(maskTex.destroyed, true);

  // Protected floor, wallMask, exit arrows, layers, and gameObjects must stay intact
  assert.equal(stage.terrainObjects.previousFloor.ground.destroyed, false);
  assert.equal(stage.terrainObjects.previousFloor.ground2.destroyed, false);
  assert.equal(exitLeft.destroyed, false);
  assert.equal(stage.children.includes(exitLeft), true);
  assert.equal(stage.children.includes(gameObjRoot), true);
  assert.equal(stage.children.includes(stage.terrainObjects.wallMask), true);
  assert.deepEqual(stage.terrainObjects.previousSwamps, []);
  assert.equal(stage.terrainObjects.previousSwampsMd5, null);
});

test('isRenderTextureLike strictly distinguishes RenderTexture from normal Texture with and without PIXI', () => {
  const PIXI = createMockPixi();
  const normalTex = new MockTexture('svg-normal');
  const rt = new MockRenderTexture('wall-rt');
  const sprite = new MockSprite('sprite-with-rt', rt);

  // With PIXI.RenderTexture present: strictly instanceof, never fall through to baseTexture heuristic
  assert.equal(isRenderTextureLike(normalTex, PIXI), false);
  assert.equal(isRenderTextureLike(rt, PIXI), true);
  assert.equal(isRenderTextureLike(sprite, PIXI), false);
  assert.equal(isRenderTextureLike({baseTexture: {destroyed: false}}, PIXI), false);
  assert.equal(isRenderTextureLike({baseTexture: {destroyed: false}, isRenderTexture: true}, PIXI), false);

  // Without PIXI: fallback still separates RenderTexture from plain {baseTexture} Texture
  assert.equal(isRenderTextureLike(normalTex), false);
  assert.equal(isRenderTextureLike({baseTexture: {destroyed: false}}), false);
  assert.equal(isRenderTextureLike(rt), true);
  assert.equal(isRenderTextureLike({isRenderTexture: true}), true);
  assert.equal(isRenderTextureLike({baseTexture: {framebuffer: {}}}), true);
  assert.equal(isRenderTextureLike({baseTexture: {}, resize() {}}), true);
  assert.equal(isRenderTextureLike(sprite), false);
});

test('TerrainArtifactTracker.clear destroys generated SVG textures on swampObjects and rampartsObjects via destroy(true) while keeping shared textures intact', () => {
  const destroyLog: string[] = [];
  const PIXI = createMockPixi(destroyLog);
  const renderer = createMockRenderer(PIXI);
  const {stage} = renderer.app;
  const {terrain: terrainLayer, effects: effectsLayer} = renderer.world.layers;
  const tracker = new TerrainArtifactTracker();

  const swampSvgTex = new MockTexture('swamp-svg', destroyLog);
  const sharedNoiseTex = new MockTexture('noise2-shared', destroyLog);
  const rampartSvgTex1 = new MockTexture('rampart-svg-1', destroyLog);
  const rampartSvgTex2 = new MockTexture('rampart-svg-2', destroyLog);
  const swampUnexpectedRt = new MockRenderTexture('swamp-rt', destroyLog);

  const swampSvgSprite = stage.addChild(
    new MockSprite('swampSvgSprite', swampSvgTex, {
      parentLayer: terrainLayer,
      generatedSvg: true,
      log: destroyLog,
    }),
  );
  const swampTilingSprite = stage.addChild(
    new MockSprite('swampTilingSprite', sharedNoiseTex, {
      parentLayer: terrainLayer,
      generatedSvg: false,
      log: destroyLog,
    }),
  );
  swampTilingSprite.mask = swampSvgSprite;
  // Also verify no-deferred-collector RenderTexture fallback destroys Sprite before RT without leaking RT
  const swampRtSprite = stage.addChild(
    new MockSprite('swampRtSprite', swampUnexpectedRt, {
      parentLayer: terrainLayer,
      generatedSvg: false,
      log: destroyLog,
    }),
  );
  stage.terrainObjects.swampObjects = [swampSvgSprite, swampTilingSprite, swampRtSprite];

  const oldRampartSprite = stage.addChild(
    new MockSprite('oldRampartSprite', rampartSvgTex1, {
      parentLayer: effectsLayer,
      generatedSvg: true,
      log: destroyLog,
    }),
  );
  stage.terrainObjects.rampartsObjects = {userA: {md5: 'old', sprite: oldRampartSprite}};
  tracker.record(renderer, PIXI);

  const curRampartSprite = stage.addChild(
    new MockSprite('curRampartSprite', rampartSvgTex2, {
      parentLayer: effectsLayer,
      generatedSvg: true,
      log: destroyLog,
    }),
  );
  stage.terrainObjects.rampartsObjects = {userA: {md5: 'cur', sprite: curRampartSprite}};
  tracker.record(renderer, PIXI);

  tracker.clear(renderer, PIXI, 5000);

  // Generated SVG textures on swamp and ramparts must be destroyed with destroy(true)
  assert.deepEqual(swampSvgSprite.destroyOptions, [true]);
  assert.equal(swampSvgTex.destroyed, true);
  assert.equal(swampSvgTex.destroyCalls, 1);
  assert.deepEqual(swampSvgTex.destroyBaseArgs, [true]);
  assert.equal(swampSvgTex.baseTexture?.destroyed, true);

  assert.deepEqual(oldRampartSprite.destroyOptions, [true]);
  assert.equal(rampartSvgTex1.destroyed, true);
  assert.equal(rampartSvgTex1.destroyCalls, 1);
  assert.deepEqual(rampartSvgTex1.destroyBaseArgs, [true]);
  assert.equal(rampartSvgTex1.baseTexture?.destroyed, true);

  assert.deepEqual(curRampartSprite.destroyOptions, [true]);
  assert.equal(rampartSvgTex2.destroyed, true);
  assert.equal(rampartSvgTex2.destroyCalls, 1);
  assert.deepEqual(rampartSvgTex2.destroyBaseArgs, [true]);
  assert.equal(rampartSvgTex2.baseTexture?.destroyed, true);

  // Shared non-generated noise2 texture must NOT be destroyed
  assert.deepEqual(swampTilingSprite.destroyOptions, [false]);
  assert.equal(sharedNoiseTex.destroyed, false);
  assert.equal(sharedNoiseTex.destroyCalls, 0);
  assert.equal(sharedNoiseTex.baseTexture?.destroyed, false);

  // No-collector RenderTexture path destroys sprite(false) first and then RenderTexture(true)
  assert.deepEqual(swampRtSprite.destroyOptions, [false]);
  assert.equal(swampUnexpectedRt.destroyed, true);
  assert.equal(swampUnexpectedRt.destroyCalls, 1);
  assert.deepEqual(swampUnexpectedRt.destroyBaseArgs, [true]);
  assert.ok(
    destroyLog.indexOf('sprite:swampRtSprite') >= 0 &&
      destroyLog.indexOf('rt:swamp-rt') > destroyLog.indexOf('sprite:swampRtSprite'),
    `Expected swampRtSprite destroyed before swamp-rt, got ${destroyLog.join(', ')}`,
  );
});

test('clearDecorationsContainerSafely cancels animations, unlinks masks, preserves shared textures, and resets terrain landscape markers', () => {
  const cancelled: unknown[] = [];
  const sharedTex = new MockTexture('deco-shared');
  const wallMask = new MockSprite('wallMask', new MockTexture('mask-tex'));
  const childSprite = new MockSprite('graffitiSprite', sharedTex);
  childSprite.mask = wallMask;

  let containerDestroyOpts: unknown = null;
  const decorationsContainer: any = {
    children: [childSprite],
    visible: true,
    renderable: true,
    destroyed: false,
    parent: {
      removed: false,
      removeChild(node: unknown) {
        if (node === decorationsContainer) this.removed = true;
      },
    },
    destroy(opts: unknown) {
      containerDestroyOpts = opts;
      this.destroyed = true;
    },
  };

  const creepDecoContainer = {id: 'creepDeco1'};
  const renderer = {
    app: {
      stage: {
        children: [],
        terrainObjects: {
          wallMask,
          wallObjects: [],
          swampObjects: [],
          rampartsObjects: {},
          previousSwamps: [],
          previousWalls: [],
          previousSwampsMd5: 'a',
          previousWallsMd5: 'b',
          decorationFloorLandscape: {decoration: {type: 'floorLandscape'}},
          decorationWallLandscape: {decoration: {type: 'wallLandscape'}},
        },
      },
    },
    world: {
      decorationsContainer,
      decorations: [{decoration: {type: 'wallGraffiti'}}],
      gameObjects: {
        c1: {scope: {object: [creepDecoContainer]}},
      },
      cancelActionsForObj(obj: unknown) {
        cancelled.push(obj);
      },
    },
  };

  clearDecorationsContainerSafely(renderer);
  cancelGameObjectDecorationActions(renderer);

  assert.equal(childSprite.mask, null);
  assert.equal(renderer.world.decorationsContainer, null);
  assert.equal(sharedTex.destroyed, false);
  assert.deepEqual(containerDestroyOpts, {
    children: true,
    texture: false,
    baseTexture: false,
  });
  assert.deepEqual(cancelled, [decorationsContainer, creepDecoContainer]);

  const tracker = new TerrainArtifactTracker();
  tracker.clear(renderer, {Texture: {EMPTY: new MockTexture('empty'), WHITE: new MockTexture('white')}}, 5000);
  assert.equal(renderer.app.stage.terrainObjects.decorationFloorLandscape, undefined);
  assert.equal(renderer.app.stage.terrainObjects.decorationWallLandscape, undefined);
});

test('clearDecorationsContainerSafely and TerrainArtifactTracker.clear keep wallMask.renderable false despite PixiJS mask setter flipping it to true', () => {
  const PIXI = createMockPixi();
  const renderer = createMockRenderer(PIXI);
  const {stage} = renderer.app;
  const wallMask: any = stage.terrainObjects.wallMask;
  wallMask.renderable = false;
  wallMask._maskRefCount = 0;
  wallMask.isMask = false;

  // Mirror PixiJS DisplayObject.prototype.mask setter behavior:
  // binding increments _maskRefCount and sets renderable=false; unbinding back to 0 flips renderable=true!
  class PixiMaskAwareSprite extends MockSprite {
    override get mask(): any {
      return this._mask;
    }

    override set mask(value: any) {
      if (this._mask !== value) {
        if (this._mask) {
          const maskObject = this._mask.isMaskData ? this._mask.maskObject : this._mask;
          if (maskObject) {
            maskObject._maskRefCount = (maskObject._maskRefCount ?? 1) - 1;
            if (maskObject._maskRefCount === 0) {
              maskObject.renderable = true;
              maskObject.isMask = false;
            }
          }
        }
        this._mask = value;
        if (this._mask) {
          const maskObject = this._mask.isMaskData ? this._mask.maskObject : this._mask;
          if (maskObject) {
            if ((maskObject._maskRefCount ?? 0) === 0) {
              maskObject.renderable = false;
              maskObject.isMask = true;
            }
            maskObject._maskRefCount = (maskObject._maskRefCount ?? 0) + 1;
          }
        }
      }
    }

    override destroy(destroyTexture?: boolean): void {
      this.mask = null;
      super.destroy(destroyTexture);
    }
  }

  const wallLandscapeSprite = new PixiMaskAwareSprite(
    'wallLandscapeForeground',
    new MockTexture('wall-fg'),
  );
  const graffitiSprite = new PixiMaskAwareSprite('wallGraffiti', new MockTexture('graffiti'));
  wallLandscapeSprite.mask = wallMask;
  graffitiSprite.mask = wallMask;
  assert.equal(wallMask._maskRefCount, 2);
  assert.equal(wallMask.renderable, false);

  const nestedContainer: any = {
    children: [graffitiSprite],
    destroyed: false,
  };
  const decorationsContainer: any = {
    children: [wallLandscapeSprite, nestedContainer],
    visible: true,
    renderable: true,
    destroyed: false,
    parent: stage,
    destroy() {
      wallLandscapeSprite.destroy(false);
      graffitiSprite.destroy(false);
      this.destroyed = true;
    },
  };
  (renderer.world as any).decorationsContainer = decorationsContainer;

  clearDecorationsContainerSafely(renderer);

  assert.equal(wallLandscapeSprite.mask, null);
  assert.equal(graffitiSprite.mask, null);
  assert.equal(wallMask._maskRefCount, 0);
  assert.equal(
    wallMask.renderable,
    false,
    'wallMask.renderable must remain false after unlinking decoration masks',
  );

  // Also verify TerrainArtifactTracker.clear keeps wallMask.renderable false if an orphan sprite held wallMask
  const orphanWallOverlay = stage.addChild(
    new PixiMaskAwareSprite('orphanWallOverlay', new MockTexture('orphan-fg'), {
      parentLayer: renderer.world.layers.terrain,
      width: 5000,
      height: 5000,
    }),
  );
  orphanWallOverlay.mask = wallMask;
  assert.equal(wallMask._maskRefCount, 1);

  const tracker = new TerrainArtifactTracker();
  tracker.clear(renderer, PIXI, 5000);

  assert.equal(orphanWallOverlay.destroyed, true);
  assert.equal(wallMask._maskRefCount, 0);
  assert.equal(
    wallMask.renderable,
    false,
    'wallMask.renderable must remain false after TerrainArtifactTracker.clear',
  );
});
