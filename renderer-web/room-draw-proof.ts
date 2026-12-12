import {sameRoom, type FrameRevision} from '../core/room-transition.ts';

export interface DrawProof extends FrameRevision {
  drawId: number;
}

function valid(texture: any) {
  return !!texture && !texture.destroyed && texture.valid && texture.baseTexture?.valid;
}

export function wallsReady(terrain: any, hasWalls: boolean, baseDrawn: WeakSet<object>) {
  if (!hasWalls) return true;
  const [target, sprite] = terrain?.wallObjects ?? [];
  const mask = terrain?.wallMask;
  return !!(sprite?.parent && sprite.visible && !sprite.destroyed && sprite.renderable &&
    sprite.texture === target && valid(target) && baseDrawn.has(target) &&
    mask?._generatedSvgTexture && !mask.destroyed && valid(mask.texture));
}

export function canReveal(current: FrameRevision | null, proof: DrawProof) {
  return !!current && sameRoom(current, proof) && current.objectRev > 0 && current.terrainRev > 0 &&
    current.terrainRev === proof.terrainRev && current.objectRev === proof.objectRev &&
    current.wallRev === proof.wallRev && current.usersRev === proof.usersRev &&
    current.flagsRev === proof.flagsRev;
}

// A nested texture pass can emit the same renderer events as the outer screen pass.
// Bracket the concrete synchronous render call and keep the locked revision on its stack.
export function observeDraw(app: any, lock: () => DrawProof | null,
  complete: (proof: DrawProof) => void, baseDrawn: WeakSet<object>) {
  const renderer = app.renderer;
  const original = renderer.render;
  renderer.render = function (stage: any, options: any, ...rest: any[]) {
    const target = options?.renderTexture ?? (options?.baseTexture ? options : null);
    const proof = stage === app.stage && !target && !renderer.context?.isLost ? lock() : null;
    const result = original.call(this, stage, options, ...rest);
    if (target && options?.clear !== false) baseDrawn.add(target);
    if (proof && !renderer.context?.isLost) complete(proof);
    return result;
  };
  return () => { renderer.render = original; };
}

export function coreObjectsReady(world: any, objects: readonly Record<string, any>[]) {
  return objects.every(obj => {
    if (!/^(spawn|extension|tower|storage|terminal|factory|lab|link|creep|powerCreep|observer|nuker|powerSpawn|container)$/.test(obj.type)) return true;
    const node = world?.gameObjects?.[obj._id]?.rootContainer;
    return !!node?.parent && !node.destroyed && node.visible && node.renderable &&
      node.children?.some((child: any) => child.visible && !child.destroyed &&
        (!child.texture || valid(child.texture)));
  });
}
