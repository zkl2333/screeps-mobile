import {test} from 'node:test';
import assert from 'node:assert/strict';
import {displayFlagsRev, beginTransition, planFrame, resolveRoomFeedback, stepTransition} from '../room-transition.ts';
import {mergePendingSeamlessFrame} from '../../renderer-web/seamless-pending-frame.ts';

const id = {roomKey: 'A', enterId: 3, viewId: 1};
const rev = {...id, objectRev: 1, wallRev: 1, terrainRev: 1, clockRev: 1, flagsRev: 1, usersRev: 1};

test('history feedback stays silent while chunk loads, shows booting/graphics until drawn, and never retries', () => {
  const base = {mode: 'history', drawn: false, terrain: false, objects: false} as const;
  assert.equal(resolveRoomFeedback({...base, ready: false}, 0, false).label, null);
  assert.equal(resolveRoomFeedback(base, 4500, false).label, null);

  const loaded = {...base, terrain: true, objects: true};
  const booting = resolveRoomFeedback({...loaded, ready: false}, 0, false);
  assert.equal(booting.label, 'components.webviews.roomBooting');
  assert.equal(booting.compact, false);
  assert.equal(booting.retry, false);

  const drawing = resolveRoomFeedback(loaded, 4500, true);
  assert.equal(drawing.label, 'stores.liveRoom.graphics');
  assert.equal(drawing.compact, false);
  assert.equal(drawing.retry, false);

  assert.equal(resolveRoomFeedback({...loaded, drawn: true}, 4500, false).label, null);
});

test('seamless feedback stays compact during preview/sync, escalates to missing-data retry, and clears on WS reveal', () => {
  const room = {mode: 'seamless', terrain: false, objects: false, drawn: false} as const;
  assert.equal(resolveRoomFeedback(room, 100, false).label, null);

  const syncing = resolveRoomFeedback(room, 700, false);
  assert.equal(syncing.label, 'stores.liveRoom.syncing');
  assert.ok(syncing.compact && !syncing.retry);

  const missingTerrain = resolveRoomFeedback(room, 4500, false);
  assert.equal(missingTerrain.label, 'stores.liveRoom.terrain');
  assert.ok(missingTerrain.compact && missingTerrain.retry);

  const missingObjects = resolveRoomFeedback({...room, terrain: true}, 4500, false);
  assert.equal(missingObjects.label, 'stores.liveRoom.objects');
  assert.ok(missingObjects.retry);

  const waitingGraphics = resolveRoomFeedback({...room, terrain: true, objects: true}, 4500, false);
  assert.equal(waitingGraphics.label, 'stores.liveRoom.graphics');
  assert.ok(waitingGraphics.retry);
  assert.equal(resolveRoomFeedback(room, 4500, true).label, null);

  const preview = resolveRoomFeedback({...room, terrain: true, objects: true, source: 'preview'}, 100, false);
  assert.ok(preview.compact && !preview.retry);
  assert.equal(preview.label, 'stores.liveRoom.recent');
  const http = resolveRoomFeedback({...room, terrain: true, objects: true, drawn: true, source: 'http'}, 9000, false);
  assert.ok(http.compact && !http.retry);
  assert.equal(http.label, 'stores.liveRoom.syncing');
  assert.equal(resolveRoomFeedback({...room, terrain: true, objects: true, drawn: true, source: 'ws'}, 9000, false).label, null);
});

test('A → B → A and webview remount reject stale proofs even at equal content versions', () => {
  const state = stepTransition(beginTransition(id, 0), id, 'applied', 10);
  for (const stale of [{...id, enterId: 1}, {...id, roomKey: 'B'}, {...id, viewId: 2}]) {
    assert.equal(stepTransition(state, stale, 'drawn', 40), state);
    assert.equal(planFrame(rev, {...rev, ...stale}), 'reset');
  }
  assert.equal(stepTransition(state, id, 'frame', 10000).opacity, 0);
  assert.equal(planFrame(rev, {...rev}), 'skip');
  assert.equal(planFrame(rev, {...rev, objectRev: 2}), 'objects');
  assert.equal(planFrame(rev, {...rev, clockRev: 2}), 'clock');
  assert.equal(planFrame(rev, {...rev, terrainRev: 2}), 'terrain');
});

test('reversal preserves partial opacity and reduced motion still requires a draw', () => {
  let state = stepTransition(beginTransition(id, 0), id, 'applied', 1);
  assert.equal(stepTransition(state, id, 'frame', 10, true).opacity, 0);
  state = stepTransition(state, id, 'drawn', 12);
  assert.equal(stepTransition(state, id, 'frame', 16, true).phase, 'live');
  state = stepTransition(state, id, 'frame', 16);
  state = stepTransition(state, id, 'frame', 96);
  assert.ok(state.opacity > 0 && state.opacity < 1);
  const exit = stepTransition(state, id, 'exit', 96);
  assert.equal(exit.opacity, state.opacity);
  assert.ok(stepTransition(exit, id, 'frame', 120).opacity < state.opacity);
  assert.equal(stepTransition(exit, id, 'frame', 500).phase, 'recycled');
});

test('cold queue keeps reset, drops stale expansion and never inherits across generations', () => {
  const base = {roomName: 'W1N1', revision: rev};
  const initial = mergePendingSeamlessFrame(null, {...base, terrainEncoded: '1'.repeat(2500),
    terrainObjects: [{type: 'wall', x: 1, y: 1, room: 'W1N1'}]}, true);
  const merged = mergePendingSeamlessFrame(initial, {...base, terrainEncoded: '0'.repeat(2500)}, false);
  assert.equal(merged.payload.terrainObjects, undefined);
  assert.ok(merged.forceRoomReset);
  const fresh = mergePendingSeamlessFrame(initial, {...base, revision: {...rev, enterId: 4}}, false);
  assert.equal(fresh.payload.terrainEncoded, undefined);
});

test('same tick projection changes and rollback each deliver an object frame', () => {
  const first = {...rev, flagsRev: displayFlagsRev(rev.flagsRev, false, true)};
  assert.equal(planFrame(rev, first), 'objects');
  assert.equal(planFrame(first, {...first, flagsRev: displayFlagsRev(first.flagsRev,false,false)}), 'skip');
  assert.equal(planFrame(first, {...first, flagsRev: displayFlagsRev(first.flagsRev,false,true)}), 'objects');
});
