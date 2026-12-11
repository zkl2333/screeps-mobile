const DEFAULT_VIEW_BOX = 5000;

export function isRenderTextureLike(obj: any, PIXI?: any): boolean {
  if (!obj || typeof obj !== 'object') return false;
  if (typeof PIXI?.RenderTexture === 'function') {
    return obj instanceof PIXI.RenderTexture;
  }
  if ('texture' in obj || 'parent' in obj) {
    return false;
  }
  return Boolean(
    obj.isRenderTexture === true ||
      obj.framebuffer ||
      obj.baseTexture?.framebuffer ||
      (obj.baseTexture && typeof obj.resize === 'function'),
  );
}

export function isProtectedSharedTexture(texture: any, PIXI?: any): boolean {
  if (!texture) return true;
  if (PIXI?.Texture?.WHITE && texture === PIXI.Texture.WHITE) return true;
  if (PIXI?.Texture?.EMPTY && texture === PIXI.Texture.EMPTY) return true;
  return false;
}

function destroyTextureSafely(texture: any, PIXI?: any): void {
  if (!texture || texture.destroyed || isProtectedSharedTexture(texture, PIXI)) {
    return;
  }
  try {
    texture.destroy?.(true);
  } catch {
    // ignore teardown errors on partially-disposed textures
  }
}

export function ensureWallMaskHidden(renderer: any): void {
  const wallMask = renderer?.app?.stage?.terrainObjects?.wallMask;
  if (!wallMask || wallMask.destroyed) return;
  try {
    wallMask.renderable = false;
  } catch {
    // ignore
  }
}

export function unlinkMaskSafely(node: any): void {
  if (!node || typeof node !== 'object') return;
  try {
    if ('mask' in node && node.mask) {
      const prevMask = node.mask;
      const maskObject = prevMask?.isMaskData ? prevMask.maskObject : prevMask;
      const wasNonRenderable = Boolean(maskObject && maskObject.renderable === false);
      node.mask = null;
      if (wasNonRenderable && maskObject && !maskObject.destroyed) {
        maskObject.renderable = false;
      }
    }
  } catch {
    // ignore
  }
}

function detachAndDestroySpriteSafely(
  sprite: any,
  PIXI?: any,
  deferredRenderTextures?: Set<any>,
): void {
  if (!sprite || typeof sprite !== 'object') return;

  try {
    sprite.visible = false;
    sprite.renderable = false;
  } catch {
    // ignore
  }

  unlinkMaskSafely(sprite);

  try {
    sprite.parent?.removeChild?.(sprite);
  } catch {
    // ignore
  }

  if (sprite.destroyed) return;

  const tex = sprite.texture;
  const holdsRenderTexture = Boolean(
    tex && (deferredRenderTextures?.has(tex) || isRenderTextureLike(tex, PIXI)),
  );

  if (holdsRenderTexture) {
    deferredRenderTextures?.add(tex);
    try {
      if (PIXI?.Texture?.EMPTY) {
        sprite.texture = PIXI.Texture.EMPTY;
      }
    } catch {
      // ignore
    }
    try {
      sprite.destroy?.(false);
    } catch {
      // ignore
    }
    if (!deferredRenderTextures) {
      destroyTextureSafely(tex, PIXI);
    }
    return;
  }

  const shouldDestroyTexture =
    Boolean(sprite._generatedSvgTexture) && !isProtectedSharedTexture(tex, PIXI);

  try {
    sprite.destroy?.(shouldDestroyTexture);
  } catch {
    // ignore
  }
}

function clearMasksRecursively(node: any): void {
  if (!node || typeof node !== 'object') return;
  unlinkMaskSafely(node);
  const children = node.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      clearMasksRecursively(child);
    }
  }
}

/**
 * Safely tears down `@screeps/renderer`'s `world.decorationsContainer` before a room
 * switch, decoration toggle, or replacement `setDecorations()` call:
 * - Cancels any running `actionManager` animations on wall graffiti sprites;
 * - Clears `mask` references to `terrainObjects.wallMask` before destroying;
 * - Destroys child sprites with `texture: false` so shared cached textures are never
 *   invalidated while other sprites (e.g. lighting sprites / creep skins) still reference them;
 * - Explicitly keeps `terrainObjects.wallMask.renderable = false` because PixiJS's
 *   `DisplayObject.prototype.mask` setter flips `maskObject.renderable = true` when
 *   `_maskRefCount` drops to 0.
 */
export function clearDecorationsContainerSafely(renderer: any): void {
  const world = renderer?.world;
  if (!world) {
    ensureWallMaskHidden(renderer);
    return;
  }
  const container = world.decorationsContainer;
  if (!container) {
    ensureWallMaskHidden(renderer);
    return;
  }

  try {
    world.cancelActionsForObj?.(container);
  } catch {
    // ignore
  }
  clearMasksRecursively(container);

  try {
    container.visible = false;
    container.renderable = false;
  } catch {
    // ignore
  }
  try {
    container.parent?.removeChild?.(container);
  } catch {
    // ignore
  }
  try {
    if (!container.destroyed) {
      container.destroy?.({
        children: true,
        texture: false,
        baseTexture: false,
      });
    }
  } catch {
    // ignore
  }
  world.decorationsContainer = null;
  ensureWallMaskHidden(renderer);
}

/**
 * Cancels any running `actionManager` repeat animations attached to existing
 * `creepDecoration` / `objectDecoration` containers so swapping or disabling
 * decorations never leaves orphaned tickers running on destroyed containers.
 */
export function cancelGameObjectDecorationActions(renderer: any): void {
  const world = renderer?.world;
  const gameObjects = world?.gameObjects;
  if (!world || !gameObjects || typeof gameObjects !== 'object') return;

  for (const go of Object.values(gameObjects) as Array<any>) {
    const decoContainers = go?.scope?.object;
    if (!Array.isArray(decoContainers)) continue;
    for (const container of decoContainers) {
      if (!container) continue;
      try {
        world.cancelActionsForObj?.(container);
      } catch {
        // ignore
      }
    }
  }
}

function collectProtectedStageNodes(renderer: any, terrainObjects: any): Set<any> {
  const protectedNodes = new Set<any>();

  if (terrainObjects?.wallMask) {
    protectedNodes.add(terrainObjects.wallMask);
  }
  if (renderer?.world?.decorationsContainer) {
    protectedNodes.add(renderer.world.decorationsContainer);
  }

  const floor = terrainObjects?.previousFloor;
  if (floor && typeof floor === 'object') {
    if (floor.background) protectedNodes.add(floor.background);
    if (floor.ground) protectedNodes.add(floor.ground);
    if (floor.ground2) protectedNodes.add(floor.ground2);
  }

  const layers = renderer?.world?.layers;
  if (layers && typeof layers === 'object') {
    for (const layer of Object.values(layers)) {
      if (layer) protectedNodes.add(layer);
    }
  }

  const gameObjects = renderer?.world?.gameObjects;
  if (gameObjects && typeof gameObjects === 'object') {
    for (const go of Object.values(gameObjects) as Array<any>) {
      if (!go) continue;
      if (go.rootContainer) protectedNodes.add(go.rootContainer);
      if (go.data && typeof go.data === 'object') {
        for (const item of Object.values(go.data)) {
          if (item) protectedNodes.add(item);
        }
      }
    }
  }

  return protectedNodes;
}

function isFullRoomDimension(node: any, viewBox: number): boolean {
  const w = Number(node?.width);
  const h = Number(node?.height);
  return (
    Number.isFinite(w) &&
    Number.isFinite(h) &&
    Math.abs(w - viewBox) <= 1 &&
    Math.abs(h - viewBox) <= 1
  );
}

/**
 * Persistently tracks all terrain sprites / render textures created by `@screeps/renderer`
 * across async SVG decode cycles so superseded wall / swamp / rampart artifacts cannot
 * leak as orphaned stage children across room switches or rapid consecutive frames.
 */
export class TerrainArtifactTracker {
  private trackedWallSprites = new Set<any>();
  private trackedWallRenderTextures = new Set<any>();
  private trackedSwampObjects = new Set<any>();
  private trackedRampartSprites = new Set<any>();

  private pruneDestroyed(): void {
    for (const sprite of this.trackedWallSprites) {
      if (!sprite || sprite.destroyed) {
        this.trackedWallSprites.delete(sprite);
      }
    }
    for (const rt of this.trackedWallRenderTextures) {
      if (!rt || rt.destroyed) {
        this.trackedWallRenderTextures.delete(rt);
      }
    }
    for (const obj of this.trackedSwampObjects) {
      if (!obj || obj.destroyed) {
        this.trackedSwampObjects.delete(obj);
      }
    }
    for (const sprite of this.trackedRampartSprites) {
      if (!sprite || sprite.destroyed) {
        this.trackedRampartSprites.delete(sprite);
      }
    }
  }

  /**
   * Register all currently active terrain artifacts right after `setTerrain` / `applyState`.
   * Kept non-destructive so in-flight `@screeps/renderer` `onTextureLoaded` closures always
   * observe valid `wallObjects[i]` references and transition cleanly without throwing.
   */
  public record(renderer: any, PIXI?: any): void {
    const terrainObjects = renderer?.app?.stage?.terrainObjects;
    if (!terrainObjects) return;

    this.pruneDestroyed();

    if (Array.isArray(terrainObjects.wallObjects)) {
      for (const obj of terrainObjects.wallObjects) {
        if (!obj || obj.destroyed) continue;
        if (isRenderTextureLike(obj, PIXI)) {
          this.trackedWallRenderTextures.add(obj);
        } else {
          this.trackedWallSprites.add(obj);
        }
      }
    }

    if (Array.isArray(terrainObjects.swampObjects)) {
      for (const obj of terrainObjects.swampObjects) {
        if (obj && !obj.destroyed) {
          this.trackedSwampObjects.add(obj);
        }
      }
    }

    if (terrainObjects.rampartsObjects && typeof terrainObjects.rampartsObjects === 'object') {
      for (const entry of Object.values(terrainObjects.rampartsObjects) as Array<any>) {
        if (entry?.sprite && !entry.sprite.destroyed) {
          this.trackedRampartSprites.add(entry.sprite);
        }
      }
    }
  }

  /**
   * Thoroughly destroy all active, tracked, and orphaned terrain/wall/swamp/rampart
   * artifacts on the stage, always destroying Sprites before RenderTextures and never
   * destroying shared `PIXI.Texture.WHITE` / `PIXI.Texture.EMPTY` textures.
   *
   * Important: never mutate/truncate previously captured `wallObjects` arrays in-place,
   * because pending `@screeps/renderer` `onTextureLoaded` callbacks read `wallObjects[i].destroyed`
   * to bail out safely once we have destroyed those objects.
   */
  public clear(renderer: any, PIXI?: any, viewBox = DEFAULT_VIEW_BOX): void {
    const stage = renderer?.app?.stage;
    const terrainObjects = stage?.terrainObjects;

    // 1. Collect and destroy all wall Sprites first, then all wall RenderTextures
    const wallSprites = new Set<any>(this.trackedWallSprites);
    const wallRenderTextures = new Set<any>(this.trackedWallRenderTextures);

    if (Array.isArray(terrainObjects?.wallObjects)) {
      for (const obj of terrainObjects.wallObjects) {
        if (!obj) continue;
        if (isRenderTextureLike(obj, PIXI)) {
          wallRenderTextures.add(obj);
        } else {
          wallSprites.add(obj);
        }
      }
    }

    for (const sprite of wallSprites) {
      detachAndDestroySpriteSafely(sprite, PIXI, wallRenderTextures);
    }
    for (const rt of wallRenderTextures) {
      destroyTextureSafely(rt, PIXI);
    }

    this.trackedWallSprites.clear();
    this.trackedWallRenderTextures.clear();
    if (terrainObjects) {
      terrainObjects.wallObjects = [];
    }

    // 2. Collect and destroy all swamp objects (clear masks before destroying)
    const swampObjects = new Set<any>(this.trackedSwampObjects);
    if (Array.isArray(terrainObjects?.swampObjects)) {
      for (const obj of terrainObjects.swampObjects) {
        if (obj) swampObjects.add(obj);
      }
    }
    for (const obj of swampObjects) {
      unlinkMaskSafely(obj);
    }
    for (const obj of swampObjects) {
      detachAndDestroySpriteSafely(obj, PIXI);
    }
    this.trackedSwampObjects.clear();
    if (terrainObjects) {
      terrainObjects.swampObjects = [];
    }

    // 3. Collect and destroy all rampart sprites
    const rampartSprites = new Set<any>(this.trackedRampartSprites);
    if (terrainObjects?.rampartsObjects && typeof terrainObjects.rampartsObjects === 'object') {
      for (const entry of Object.values(terrainObjects.rampartsObjects) as Array<any>) {
        if (entry?.sprite) {
          rampartSprites.add(entry.sprite);
        }
      }
    }
    for (const sprite of rampartSprites) {
      detachAndDestroySpriteSafely(sprite, PIXI);
    }
    this.trackedRampartSprites.clear();
    if (terrainObjects) {
      terrainObjects.rampartsObjects = {};
    }

    // 4. Fallback sweep on stage.children to catch any detached full-room wall/swamp/rampart orphans
    if (stage && Array.isArray(stage.children)) {
      const protectedNodes = collectProtectedStageNodes(renderer, terrainObjects);
      const terrainLayer = renderer?.world?.layers?.terrain;
      const lightingLayer = renderer?.world?.layers?.lighting;
      const effectsLayer = renderer?.world?.layers?.effects;
      const resolvedViewBox = Number(renderer?.world?.options?.VIEW_BOX) || viewBox;

      const orphanSprites: any[] = [];
      const orphanRenderTextures = new Set<any>();

      for (const child of [...stage.children]) {
        if (!child || protectedNodes.has(child)) continue;
        if (!('texture' in child)) continue;
        if (!isFullRoomDimension(child, resolvedViewBox)) continue;

        const onTerrainOrLighting =
          (terrainLayer && child.parentLayer === terrainLayer) ||
          (lightingLayer && child.parentLayer === lightingLayer);
        const onEffectsGeneratedRampart =
          Boolean(effectsLayer && child.parentLayer === effectsLayer && child._generatedSvgTexture);

        if (onTerrainOrLighting || onEffectsGeneratedRampart) {
          orphanSprites.push(child);
        }
      }

      for (const sprite of orphanSprites) {
        unlinkMaskSafely(sprite);
      }
      for (const sprite of orphanSprites) {
        detachAndDestroySpriteSafely(sprite, PIXI, orphanRenderTextures);
      }
      for (const rt of orphanRenderTextures) {
        destroyTextureSafely(rt, PIXI);
      }
    }

    // 5. Reset wallMask texture and terrain diff caches
    if (terrainObjects) {
      const wallMask = terrainObjects.wallMask;
      if (wallMask) {
        const emptyTex = PIXI?.Texture?.EMPTY || null;
        if (
          wallMask._generatedSvgTexture &&
          wallMask.texture &&
          !isProtectedSharedTexture(wallMask.texture, PIXI)
        ) {
          const prevMaskTex = wallMask.texture;
          if (emptyTex) {
            wallMask.texture = emptyTex;
            destroyTextureSafely(prevMaskTex, PIXI);
          }
        }
        wallMask._generatedSvgTexture = false;
      }

      terrainObjects.previousSwamps = [];
      terrainObjects.previousWalls = [];
      terrainObjects.previousSwampsMd5 = null;
      terrainObjects.previousWallsMd5 = null;
      terrainObjects.decorationFloorLandscape = undefined;
      terrainObjects.decorationWallLandscape = undefined;
    }

    ensureWallMaskHidden(renderer);
  }
}
