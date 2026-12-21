import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_RENDERER_BADGE_SCOPE,
  DEMO_RENDERER_BADGE_SCOPE,
  resolveRendererBadgeScope,
  ScopedRendererBadgeStore,
} from '../renderer-badge-registry.ts';
import {RendererBadgeRegistry} from '../../renderer-web/badge-registry.ts';

const OFFICIAL_URL = 'https://screeps.com/';
const SEASON_URL = 'https://screeps.com/season';
const PRIVATE_URL = 'http://192.168.31.32:21025/';

const SVG_OFFICIAL = 'data:image/svg+xml;utf8,<svg id="official"/>';
const SVG_SEASON = 'data:image/svg+xml;utf8,<svg id="season"/>';
const SVG_PRIVATE = 'data:image/svg+xml;utf8,<svg id="private"/>';
const SVG_DEMO = 'data:image/svg+xml;utf8,<svg id="demo"/>';
const SVG_INVADER = 'data:image/svg+xml;utf8,<svg id="invader"/>';

interface FakeCanvasElement {
  width: number;
  height: number;
  clearCount: number;
  drawnSrcs: string[];
  hasPixels: boolean;
  lastDrawnSrc: string | null;
  getContext: (kind: string) => {
    clearRect: (x: number, y: number, w: number, h: number) => void;
    drawImage: (img: {src?: string}, x: number, y: number, w: number, h: number) => void;
  } | null;
}

function createStrictPixiHarness(options?: {disableCanvasContext?: boolean}) {
  class StrictResource {
    source: any;
    destroyed = false;
    internal = false;
    constructor(source: any) {
      this.source = source;
    }
    bind(_baseTexture: StrictBaseTexture): void {}
    unbind(_baseTexture: StrictBaseTexture): void {}
    destroy(): void {
      this.destroyed = true;
    }
  }

  class StrictCanvasResource extends StrictResource {}
  class StrictImageResource extends StrictResource {}

  class StrictBaseTexture {
    resource: StrictResource | null = null;
    width = 0;
    height = 0;
    resolution: number;
    valid = false;
    destroyed = false;
    dirtyId = 0;
    dirtyStyleId = 0;
    private listeners = new Map<string, Array<{fn: (...args: any[]) => void; ctx: any; once: boolean}>>();

    constructor(source: any, opts?: {resolution?: number}) {
      this.resolution = opts?.resolution ?? 1;
      const resource =
        source instanceof StrictResource
          ? source
          : source && typeof source.getContext === 'function'
            ? new StrictCanvasResource(source)
            : new StrictImageResource(source);
      if (!(source instanceof StrictResource)) {
        resource.internal = true;
      }
      this.width = Number(source?.naturalWidth || source?.width || 0) / this.resolution;
      this.height = Number(source?.naturalHeight || source?.height || 0) / this.resolution;
      this.valid = this.width > 0 && this.height > 0;
      this.setResource(resource);
    }

    setResource(resource: StrictResource): this {
      if (this.resource === resource) return this;
      if (this.resource) {
        throw new Error('Resource can be set only once');
      }
      resource.bind(this);
      this.resource = resource;
      return this;
    }

    on(event: string, fn: (...args: any[]) => void, ctx?: any): this {
      const list = this.listeners.get(event) ?? [];
      list.push({fn, ctx, once: false});
      this.listeners.set(event, list);
      return this;
    }

    once(event: string, fn: (...args: any[]) => void, ctx?: any): this {
      const list = this.listeners.get(event) ?? [];
      list.push({fn, ctx, once: true});
      this.listeners.set(event, list);
      return this;
    }

    off(event: string, fn: (...args: any[]) => void, ctx?: any): this {
      const list = this.listeners.get(event);
      if (!list) return this;
      this.listeners.set(
        event,
        list.filter(entry => !(entry.fn === fn && entry.ctx === ctx)),
      );
      return this;
    }

    emit(event: string, ...args: any[]): void {
      const list = this.listeners.get(event);
      if (!list || list.length === 0) return;
      const remaining: typeof list = [];
      for (const entry of list) {
        entry.fn.apply(entry.ctx, args);
        if (!entry.once) remaining.push(entry);
      }
      this.listeners.set(event, remaining);
    }

    listenerCount(event: string): number {
      return (this.listeners.get(event) ?? []).length;
    }

    update(): void {
      if (this.valid) {
        this.dirtyId += 1;
        this.dirtyStyleId += 1;
        this.emit('update', this);
      } else if (this.width > 0 && this.height > 0) {
        this.valid = true;
        this.emit('loaded', this);
        this.emit('update', this);
      }
    }

    destroy(): void {
      if (this.resource) {
        this.resource.unbind(this);
        if (this.resource.internal) this.resource.destroy();
        this.resource = null;
      }
      this.valid = false;
      this.destroyed = true;
      this.emit('destroyed', this);
      this.listeners.clear();
    }
  }

  class StrictTexture {
    baseTexture: StrictBaseTexture;
    noFrame = true;
    valid = false;
    destroyed = false;
    _updateID = 0;
    _frame = {width: 1, height: 1};
    updateEventCount = 0;

    constructor(baseTexture: StrictBaseTexture) {
      this.baseTexture = baseTexture;
      if (baseTexture.valid) {
        this.onBaseTextureUpdated(baseTexture);
      } else {
        baseTexture.once('loaded', this.onBaseTextureUpdated, this);
      }
      baseTexture.on('update', this.onBaseTextureUpdated, this);
    }

    onBaseTextureUpdated(baseTexture: StrictBaseTexture): void {
      if (!this.baseTexture?.valid) return;
      this._frame.width = baseTexture.width;
      this._frame.height = baseTexture.height;
      this.valid = true;
      this._updateID += 1;
      this.updateEventCount += 1;
    }

    destroy(destroyBase = false): void {
      if (this.baseTexture) {
        if (destroyBase) this.baseTexture.destroy();
        this.baseTexture.off('loaded', this.onBaseTextureUpdated, this);
        this.baseTexture.off('update', this.onBaseTextureUpdated, this);
      }
      this.destroyed = true;
    }
  }

  const createdCanvases: FakeCanvasElement[] = [];
  const pendingImages: Array<{src: string; resolve: () => void; reject: (e: Error) => void}> = [];
  let autoResolveImages = true;

  class FakeImage {
    decoding = 'async';
    naturalWidth = 100;
    naturalHeight = 100;
    width = 100;
    height = 100;
    onload: (() => void) | null = null;
    onerror: ((err: Error) => void) | null = null;
    private _src = '';

    set src(value: string) {
      this._src = value;
      const fireLoad = () => this.onload?.();
      const fireErr = (e: Error) => this.onerror?.(e);
      if (autoResolveImages) {
        queueMicrotask(fireLoad);
      } else {
        pendingImages.push({src: value, resolve: fireLoad, reject: fireErr});
      }
    }
    get src(): string {
      return this._src;
    }
  }

  const fakeDocument = {
    createElement(tag: string) {
      if (tag !== 'canvas') throw new Error(`Unexpected tag: ${tag}`);
      const canvas: FakeCanvasElement = {
        width: 0,
        height: 0,
        clearCount: 0,
        drawnSrcs: [],
        hasPixels: false,
        lastDrawnSrc: null,
        getContext(kind: string) {
          if (kind !== '2d' || options?.disableCanvasContext) return null;
          return {
            clearRect() {
              canvas.clearCount += 1;
              canvas.hasPixels = false;
              canvas.lastDrawnSrc = null;
            },
            drawImage(img: {src?: string}) {
              canvas.hasPixels = true;
              canvas.lastDrawnSrc = img.src ?? '';
              canvas.drawnSrcs.push(canvas.lastDrawnSrc);
            },
          };
        },
      };
      createdCanvases.push(canvas);
      return canvas;
    },
  };

  return {
    PIXI: {
      BaseTexture: StrictBaseTexture,
      Texture: StrictTexture,
      CanvasResource: StrictCanvasResource,
      ImageResource: StrictImageResource,
    },
    fakeDocument,
    FakeImage,
    createdCanvases,
    pendingImages,
    setAutoResolve(flag: boolean) {
      autoResolveImages = flag;
    },
    async flushMicrotasks(rounds = 6) {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve();
      }
    },
  };
}

async function withFakeDom<T>(
  harness: ReturnType<typeof createStrictPixiHarness>,
  run: () => Promise<T>,
): Promise<T> {
  const prevDocument = (globalThis as any).document;
  const prevImage = (globalThis as any).Image;
  (globalThis as any).document = harness.fakeDocument;
  (globalThis as any).Image = harness.FakeImage;
  try {
    return await run();
  } finally {
    if (prevDocument === undefined) delete (globalThis as any).document;
    else (globalThis as any).document = prevDocument;
    if (prevImage === undefined) delete (globalThis as any).Image;
    else (globalThis as any).Image = prevImage;
  }
}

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

test('RendererBadgeRegistry handles placeholder -> async badge -> server switch clear -> new server load -> return to cached server without calling setResource twice', async () => {
  const harness = createStrictPixiHarness();
  await withFakeDom(harness, async () => {
    const registry = new RendererBadgeRegistry({
      initialScope: resolveRendererBadgeScope(OFFICIAL_URL, 'live'),
    });
    registry.setPixi(harness.PIXI);
    let pixiUpdateCount = 0;
    registry.setOnPixiUpdated(() => {
      pixiUpdateCount += 1;
    });

    // 1. First load with no badge yet -> registers blank placeholder canvas texture
    const texAlice = await registry.loadPixiBadgeTexture('screeps-badge://Alice');
    assert.ok(texAlice);
    const canvasAlice = texAlice.baseTexture.resource.source as FakeCanvasElement;
    const baseAlice = texAlice.baseTexture;
    assert.equal(canvasAlice.hasPixels, false);
    assert.equal(texAlice.valid, true);
    const initialDirtyId = baseAlice.dirtyId;
    const initialUpdateId = texAlice._updateID;

    // 2. Async official badge arrives -> drawn onto same canvas, dirtyId/_updateID advance
    registry.setBadge('Alice', SVG_OFFICIAL);
    await harness.flushMicrotasks();
    assert.equal(texAlice.baseTexture, baseAlice);
    assert.equal(canvasAlice.hasPixels, true);
    assert.equal(canvasAlice.lastDrawnSrc, SVG_OFFICIAL);
    assert.ok(baseAlice.dirtyId > initialDirtyId);
    assert.ok(texAlice._updateID > initialUpdateId);
    assert.equal(pixiUpdateCount, 1);

    // 3. Load a second user Bob on official server; verify dedicated canvas isolation
    registry.setBadge('Bob', SVG_INVADER);
    const texBob = await registry.loadPixiBadgeTexture('screeps-badge://Bob');
    const canvasBob = texBob.baseTexture.resource.source as FakeCanvasElement;
    assert.notEqual(canvasAlice, canvasBob);
    assert.equal(canvasBob.lastDrawnSrc, SVG_INVADER);

    // 4. Switch to private server (neither Alice nor Bob cached yet):
    //    both MUST be cleared immediately without throwing "Resource can be set only once"
    const dirtyBeforeClear = baseAlice.dirtyId;
    const updateBeforeClear = texAlice._updateID;
    registry.setScope(PRIVATE_URL, 'live');
    assert.equal(canvasAlice.hasPixels, false);
    assert.equal(canvasAlice.lastDrawnSrc, null);
    assert.equal(canvasBob.hasPixels, false);
    assert.ok(baseAlice.dirtyId > dirtyBeforeClear);
    assert.ok(texAlice._updateID > updateBeforeClear);
    assert.equal(pixiUpdateCount, 3);

    // 5. Private server badge arrives async for Alice only -> Bob stays transparent
    registry.setBadge('Alice', SVG_PRIVATE);
    await harness.flushMicrotasks();
    assert.equal(canvasAlice.hasPixels, true);
    assert.equal(canvasAlice.lastDrawnSrc, SVG_PRIVATE);
    assert.equal(canvasBob.hasPixels, false);
    assert.equal(pixiUpdateCount, 4);

    // 6. Switch back to official server (cached):
    //    Alice MUST clear immediately before async decode so private pixels never flash,
    //    then both Alice and Bob restore their official badges cleanly.
    harness.setAutoResolve(false);
    registry.setScope(OFFICIAL_URL, 'live');
    assert.equal(canvasAlice.hasPixels, false);
    assert.equal(canvasAlice.lastDrawnSrc, null);
    assert.equal(canvasBob.hasPixels, false);
    assert.equal(harness.pendingImages.length, 2);

    for (const item of harness.pendingImages) {
      item.resolve();
    }
    await harness.flushMicrotasks();

    assert.equal(canvasAlice.hasPixels, true);
    assert.equal(canvasAlice.lastDrawnSrc, SVG_OFFICIAL);
    assert.equal(canvasBob.hasPixels, true);
    assert.equal(canvasBob.lastDrawnSrc, SVG_INVADER);
    assert.equal(texAlice.baseTexture, baseAlice);
    assert.equal(baseAlice.destroyed, false);
  });
});

test('RendererBadgeRegistry discards stale in-flight decode across server switch and loads latest scope badge without setResource error', async () => {
  const harness = createStrictPixiHarness();
  await withFakeDom(harness, async () => {
    harness.setAutoResolve(false);
    const registry = new RendererBadgeRegistry({
      initialScope: resolveRendererBadgeScope(OFFICIAL_URL, 'live'),
    });
    registry.setPixi(harness.PIXI);
    registry.setBadge('Alice', SVG_OFFICIAL);

    // Begin loading Alice while on official server
    const loadPromise = registry.loadPixiBadgeTexture('screeps-badge://Alice');
    assert.equal(harness.pendingImages.length, 1);
    assert.equal(harness.pendingImages[0].src, SVG_OFFICIAL);

    // Switch to season server with a different badge BEFORE official SVG finishes decoding
    registry.setScope(SEASON_URL, 'live');
    registry.setBadge('Alice', SVG_SEASON);

    // Resolve stale official decode
    harness.pendingImages[0].resolve();
    const tex = await loadPromise;
    const canvas = tex.baseTexture.resource.source as FakeCanvasElement;

    // Must NOT bake stale official badge; should schedule season badge decode instead
    assert.equal(canvas.drawnSrcs.includes(SVG_OFFICIAL), false);
    assert.equal(harness.pendingImages.length, 2);
    assert.equal(harness.pendingImages[1].src, SVG_SEASON);

    harness.pendingImages[1].resolve();
    await harness.flushMicrotasks();
    assert.equal(canvas.hasPixels, true);
    assert.equal(canvas.lastDrawnSrc, SVG_SEASON);
  });
});

test('RendererBadgeRegistry safely swaps BaseTexture on non-canvas fallback without calling setResource or leaking listeners', async () => {
  const harness = createStrictPixiHarness({disableCanvasContext: true});
  await withFakeDom(harness, async () => {
    const registry = new RendererBadgeRegistry({
      initialScope: resolveRendererBadgeScope(OFFICIAL_URL, 'live'),
    });
    registry.setPixi(harness.PIXI);
    registry.setBadge('Alice', SVG_OFFICIAL);

    const tex = await registry.loadPixiBadgeTexture('screeps-badge://Alice');
    const firstBase = tex.baseTexture;
    assert.equal(firstBase.resource instanceof harness.PIXI.ImageResource, true);
    assert.equal(firstBase.listenerCount('update'), 1);

    // Switch to private server with no badge -> replaces owned BaseTexture cleanly and destroys old one
    const updateIdAfterFirstLoad = tex._updateID;
    registry.setScope(PRIVATE_URL, 'live');
    const placeholderBase = tex.baseTexture;
    assert.notEqual(placeholderBase, firstBase);
    assert.equal(firstBase.destroyed, true);
    assert.equal(firstBase.listenerCount('update'), 0);
    assert.equal(placeholderBase.listenerCount('update'), 1);
    assert.ok(tex._updateID > updateIdAfterFirstLoad);

    // Private badge arrives async -> swaps again cleanly without calling setResource
    const updateIdAfterClear = tex._updateID;
    registry.setBadge('Alice', SVG_PRIVATE);
    await harness.flushMicrotasks();
    const privateBase = tex.baseTexture;
    assert.notEqual(privateBase, placeholderBase);
    assert.equal(placeholderBase.destroyed, true);
    assert.equal(privateBase.destroyed, false);
    assert.equal(privateBase.resource.source.src, SVG_PRIVATE);
    assert.ok(tex._updateID > updateIdAfterClear);
  });
});
