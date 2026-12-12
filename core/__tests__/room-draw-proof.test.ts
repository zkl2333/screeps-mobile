import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canReveal, observeDraw, wallsReady} from '../../renderer-web/room-draw-proof.ts';
import {RoomPresentation} from '../../renderer-web/room-presentation.ts';
import {DecorationStage} from '../../renderer-web/decoration-stage.ts';

const frame = {roomKey: 'A', viewId: 1, enterId: 1, objectRev: 1, terrainRev: 1,
  wallRev: 1, flagsRev: 1, usersRev: 1, clockRev: 1};
test('screen evidence belongs to the locked view, room, object and wall revision', () => {
  const proof = {...frame, drawId: 1};
  assert.ok(canReveal(frame, proof));
  for (const diff of [{objectRev: 0}, {objectRev: 2}, {viewId: 2}, {wallRev: 2},
    {terrainRev: 0}, {enterId: 2}, {roomKey: 'B'}]) assert.ok(!canReveal({...frame, ...diff}, proof));
});

test('offscreen, nested and failed calls provide no independent screen evidence', () => {
  let locks = 0, completions = 0;
  const target = {};
  const observed = new WeakSet<object>();
  const stage = {};
  let fail = false;
  const renderer = {render(node: object, options?: {renderTexture: object}) {
    if (fail) throw Error('render failed');
    if (node === stage && !options) renderer.render({}, {renderTexture: target});
  }};
  const detach = observeDraw({renderer, stage}, () => ({...frame, drawId: ++locks}),
    () => completions++, observed);
  renderer.render(stage, {renderTexture: {}});
  renderer.render({});
  assert.equal(locks, 0);
  renderer.render(stage);
  assert.equal(completions, 1);
  assert.ok(observed.has(target));
  fail = true;
  assert.throws(() => renderer.render(stage));
  assert.equal(completions, 1);
  fail = false;
  detach();
  renderer.render(stage);
  assert.equal(completions, 1);
});

test('a main wall needs the actual base pass and generated mask, flat rooms bypass this requirement', () => {
  const base = new WeakSet<object>();
  const texture = {valid: true, baseTexture: {valid: true}};
  const terrain = {wallObjects: [texture, {parent: {}, visible: true, renderable: true, texture}],
    wallMask: {_generatedSvgTexture: false, texture}};
  assert.ok(wallsReady(null, false, base));
  assert.ok(!wallsReady(terrain, true, base));
  base.add(texture);
  assert.ok(!wallsReady(terrain, true, base));
  terrain.wallMask._generatedSvgTexture = true;
  assert.ok(wallsReady(terrain, true, base));
});

test('an empty baseline is drawable; new walls invalidate draw without changing object version', () => {
  const host = new RoomPresentation();
  const terrainObjects = {wallObjects: []};
  const renderer = {app: {stage: {terrainObjects}}};
  host.apply({...frame, objectRev: 0}, terrainObjects, false);
  assert.equal(host.lock(renderer, []), null);
  host.apply(frame, terrainObjects, false);
  assert.equal(host.lock(renderer, [{_id: 'x', type: 'spawn'}]), null);
  const locked = host.lock(renderer, [])!;
  host.complete(locked);
  host.syncWalls({wallObjects: []});
  assert.equal(host.revision?.objectRev, locked.objectRev);
  assert.equal(host.advance(false, true), undefined);
  assert.equal(host.opacity, 0);
});

test('decoration dimensions gate allocations and repeated image URLs count once', async () => {
  const stage = new DecorationStage();
  const svg = (side: number, id = 0) => 'data:image/svg+xml;base64,' +
    btoa(`<svg width="${side}" height="${side}" id="${id}"/>`);
  let allocations = 0;
  const pixi = {Texture: {from() { allocations++; return {valid: true}; }}};
  assert.equal(await stage.prepare(pixi, new Set([svg(4096)]), new Set()), false);
  assert.equal(allocations, 0);
  const images = new Set([svg(1024), svg(1024), svg(1024, 1), svg(1024, 2)]);
  assert.ok(await stage.prepare(pixi, images, new Set()));
  assert.equal(allocations, images.size);
  assert.equal(await stage.prepare(pixi, new Set([svg(1024, 3)]), images), false);
});
