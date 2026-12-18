import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_RENDERER_BADGE_SCOPE,
  DEMO_RENDERER_BADGE_SCOPE,
  resolveRendererBadgeScope,
  ScopedRendererBadgeStore,
} from '../renderer-badge-registry.ts';

const OFFICIAL_URL = 'https://screeps.com/';
const SEASON_URL = 'https://screeps.com/season';
const PRIVATE_URL = 'http://192.168.31.32:21025/';

const SVG_OFFICIAL = 'data:image/svg+xml;utf8,<svg id="official"/>';
const SVG_SEASON = 'data:image/svg+xml;utf8,<svg id="season"/>';
const SVG_PRIVATE = 'data:image/svg+xml;utf8,<svg id="private"/>';
const SVG_DEMO = 'data:image/svg+xml;utf8,<svg id="demo"/>';
const SVG_INVADER = 'data:image/svg+xml;utf8,<svg id="invader"/>';

test('resolveRendererBadgeScope isolates live servers, demo mode, and empty fallback', () => {
  assert.equal(resolveRendererBadgeScope(OFFICIAL_URL, 'live'), 'https://screeps.com');
  assert.equal(resolveRendererBadgeScope(SEASON_URL, 'live'), 'https://screeps.com/season');
  assert.equal(resolveRendererBadgeScope(PRIVATE_URL, 'live'), 'http://192.168.31.32:21025');
  assert.equal(resolveRendererBadgeScope(OFFICIAL_URL, 'demo'), DEMO_RENDERER_BADGE_SCOPE);
  assert.equal(resolveRendererBadgeScope(PRIVATE_URL, 'DEMO'), DEMO_RENDERER_BADGE_SCOPE);
  assert.equal(resolveRendererBadgeScope('', 'live'), DEFAULT_RENDERER_BADGE_SCOPE);
  assert.equal(resolveRendererBadgeScope(null, undefined), DEFAULT_RENDERER_BADGE_SCOPE);
});

test('ScopedRendererBadgeStore isolates identical usernames across servers without cross-scope fallback', () => {
  const store = new ScopedRendererBadgeStore({
    initialScope: resolveRendererBadgeScope(OFFICIAL_URL, 'live'),
  });

  const officialScope = resolveRendererBadgeScope(OFFICIAL_URL, 'live');
  const seasonScope = resolveRendererBadgeScope(SEASON_URL, 'live');
  const privateScope = resolveRendererBadgeScope(PRIVATE_URL, 'live');
  const demoScope = resolveRendererBadgeScope(OFFICIAL_URL, 'demo');

  store.setBadge('zkl2333', SVG_OFFICIAL, officialScope);
  store.setBadge('zkl2333', SVG_SEASON, seasonScope);
  store.setBadge('zkl2333', SVG_PRIVATE, privateScope);
  store.setBadge('zkl2333', SVG_DEMO, demoScope);

  assert.equal(store.getBadgeUri('zkl2333'), SVG_OFFICIAL);
  assert.equal(store.getBadgeUri('zkl2333', seasonScope), SVG_SEASON);
  assert.equal(store.getBadgeUri('zkl2333', privateScope), SVG_PRIVATE);
  assert.equal(store.getBadgeUri('zkl2333', demoScope), SVG_DEMO);
  assert.equal(store.getBadgeUri('NeverSeenUser', privateScope), undefined);

  // Switching active scope exposes only that scope's badge and returns undefined if absent
  store.setActiveScope(privateScope);
  assert.equal(store.getBadgeUri('zkl2333'), SVG_PRIVATE);
  store.setBadge('OfficialOnlyPlayer', SVG_OFFICIAL, officialScope);
  assert.equal(store.getBadgeUri('OfficialOnlyPlayer'), undefined);
});

test('ScopedRendererBadgeStore clears missing textures on server switch, hot-swaps cached servers on return, and updates on async arrival', () => {
  const officialScope = resolveRendererBadgeScope(OFFICIAL_URL, 'live');
  const privateScope = resolveRendererBadgeScope(PRIVATE_URL, 'live');
  const store = new ScopedRendererBadgeStore({initialScope: officialScope});

  // Track creep badge slots bound by PIXI Assets loader
  store.registerTextureKey('zkl2333');
  store.registerTextureKey('Invader');

  // Seed official server badges and mark loaded in official scope
  assert.deepEqual(store.setBadge('zkl2333', SVG_OFFICIAL), {
    action: 'load',
    key: 'zkl2333',
    scope: officialScope,
    uri: SVG_OFFICIAL,
  });
  store.markLoaded('zkl2333', officialScope, SVG_OFFICIAL);

  assert.deepEqual(store.setBadge('Invader', SVG_INVADER), {
    action: 'load',
    key: 'Invader',
    scope: officialScope,
    uri: SVG_INVADER,
  });
  store.markLoaded('Invader', officialScope, SVG_INVADER);

  // Switch to private server before any private server badges are cached:
  // both loaded texture slots MUST emit 'clear' so transparent placeholders replace stale official textures.
  const switchToPrivateActions = store.setActiveScope(privateScope);
  assert.deepEqual(switchToPrivateActions, [
    {action: 'clear', key: 'zkl2333', scope: privateScope},
    {action: 'clear', key: 'Invader', scope: privateScope},
  ]);
  store.markCleared('zkl2333');
  store.markCleared('Invader');

  // Asynchronous private server badge arrives for zkl2333 -> hot-swap 'load' directive emitted
  const asyncArriveAction = store.setBadge('zkl2333', SVG_PRIVATE);
  assert.deepEqual(asyncArriveAction, {
    action: 'load',
    key: 'zkl2333',
    scope: privateScope,
    uri: SVG_PRIVATE,
  });
  store.markLoaded('zkl2333', privateScope, SVG_PRIVATE);

  // Switch back to official server -> already-cached official badges immediately emit 'load'
  const switchBackActions = store.setActiveScope(officialScope);
  assert.deepEqual(switchBackActions, [
    {action: 'load', key: 'zkl2333', scope: officialScope, uri: SVG_OFFICIAL},
    {action: 'load', key: 'Invader', scope: officialScope, uri: SVG_INVADER},
  ]);
  store.markLoaded('zkl2333', officialScope, SVG_OFFICIAL);

  // Switching to official again when already up-to-date emits no duplicate actions (Invader still cleared/unmarked -> emits load once)
  store.markLoaded('Invader', officialScope, SVG_INVADER);
  assert.deepEqual(store.setActiveScope(officialScope), []);
});

test('ScopedRendererBadgeStore rejects stale async decode completions across scopes and newer URIs', () => {
  const officialScope = resolveRendererBadgeScope(OFFICIAL_URL, 'live');
  const seasonScope = resolveRendererBadgeScope(SEASON_URL, 'live');
  const store = new ScopedRendererBadgeStore({initialScope: officialScope});

  store.setBadge('zkl2333', SVG_OFFICIAL);
  assert.equal(store.isLoadCurrent('zkl2333', officialScope, SVG_OFFICIAL), true);

  // Server switches before SVG_OFFICIAL decode finishes -> stale official decode must be discarded
  store.setActiveScope(seasonScope);
  assert.equal(store.isLoadCurrent('zkl2333', officialScope, SVG_OFFICIAL), false);

  // Season SVG arrives and then updates to a newer version -> older season decode becomes stale
  store.setBadge('zkl2333', SVG_SEASON);
  assert.equal(store.isLoadCurrent('zkl2333', seasonScope, SVG_SEASON), true);
  const updatedSeasonSvg = 'data:image/svg+xml;utf8,<svg id="season-v2"/>';
  store.setBadge('zkl2333', updatedSeasonSvg);
  assert.equal(store.isLoadCurrent('zkl2333', seasonScope, SVG_SEASON), false);
  assert.equal(store.isLoadCurrent('zkl2333', seasonScope, updatedSeasonSvg), true);
});

test('ScopedRendererBadgeStore validates URIs, handles untracked keys cleanly, and enforces bounded capacity', () => {
  const store = new ScopedRendererBadgeStore({
    initialScope: 'https://screeps.com',
    maxEntriesPerScope: 2,
    maxTotalEntries: 3,
  });

  // Invalid URIs are ignored
  assert.equal(store.setBadge('zkl2333', 'https://screeps.com/badge.svg'), null);
  assert.equal(store.getBadgeUri('zkl2333'), undefined);

  // Untracked key stores URI without emitting a Pixi load action
  assert.equal(store.setBadge('PlayerA', SVG_OFFICIAL), null);
  assert.equal(store.getBadgeUri('PlayerA'), SVG_OFFICIAL);

  // Exceeding maxEntriesPerScope evicts oldest entry inside that scope
  store.setBadge('PlayerB', SVG_SEASON);
  store.setBadge('PlayerC', SVG_PRIVATE);
  assert.equal(store.getBadgeUri('PlayerA'), undefined);
  assert.equal(store.getBadgeUri('PlayerB'), SVG_SEASON);
  assert.equal(store.getBadgeUri('PlayerC'), SVG_PRIVATE);

  // Switching to another scope and exceeding maxTotalEntries evicts inactive scope first
  store.setActiveScope('https://screeps.com/season');
  store.setBadge('SeasonUser1', SVG_DEMO);
  store.setBadge('SeasonUser2', SVG_INVADER);
  const stats = store.getStats();
  assert.equal(stats.entryCount <= 3, true);
  assert.equal(store.getBadgeUri('SeasonUser1'), SVG_DEMO);
  assert.equal(store.getBadgeUri('SeasonUser2'), SVG_INVADER);
});
