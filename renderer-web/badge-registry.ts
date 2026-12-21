import {
  resolveRendererBadgeScope,
  ScopedRendererBadgeStore,
  type RendererBadgeSyncAction,
  type ScopedRendererBadgeStoreOptions,
} from '../core/renderer-badge-registry.ts';

export const DEFAULT_BADGE_PLACEHOLDER_SIZE = 128;

export interface CachedBadgeImageEntry {
  status: 'loading' | 'ready' | 'error';
  uri: string;
  img: HTMLImageElement | null;
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = src;
  });
}

export function rasterizeSvgToCanvas(
  img: HTMLImageElement,
  forcedSize?: number,
): {canvas: HTMLCanvasElement; resolution: number} | null {
  const natW = img.naturalWidth || img.width || 100;
  const natH = img.naturalHeight || img.height || 100;
  if (natW <= 0 || natH <= 0) return null;

  let resolution = 1;
  let canvasW = Math.round(natW);
  let canvasH = Math.round(natH);

  if (forcedSize && forcedSize > 0) {
    canvasW = forcedSize;
    canvasH = forcedSize;
    resolution = 1;
  } else {
    const maxDim = Math.max(natW, natH);
    resolution = Math.min(4, Math.max(2, Math.ceil(200 / Math.max(1, maxDim))));
    while (resolution > 1 && Math.max(natW * resolution, natH * resolution) > 512) {
      resolution -= 1;
    }
    canvasW = Math.max(1, Math.round(natW * resolution));
    canvasH = Math.max(1, Math.round(natH * resolution));
  }

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.drawImage(img, 0, 0, canvasW, canvasH);
  return {canvas, resolution};
}

function makeScopedImageCacheKey(scope: string, key: string): string {
  return `${scope}|${key}`;
}

function drawImageOntoCanvas(canvas: HTMLCanvasElement, img: HTMLImageElement): boolean {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return false;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return true;
}

function clearCanvasPixels(canvas: HTMLCanvasElement): boolean {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return false;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  return true;
}

function getWritableCanvasSource(tex: any): HTMLCanvasElement | null {
  const source = tex?.baseTexture?.resource?.source;
  if (
    source &&
    typeof source.getContext === 'function' &&
    typeof source.width === 'number' &&
    typeof source.height === 'number' &&
    source.width > 0 &&
    source.height > 0
  ) {
    return source as HTMLCanvasElement;
  }
  return null;
}

function isBaseTextureUsable(tex: any): boolean {
  return Boolean(tex && !tex.destroyed && tex.baseTexture && !tex.baseTexture.destroyed);
}

/**
 * Shared browser-side badge registry backing both 2D WorldMapRenderer and
 * WebGL/Pixi creep badge textures inside the WebView host.
 */
export class RendererBadgeRegistry {
  readonly store: ScopedRendererBadgeStore;
  private pixi: any = null;
  private onPixiUpdated: (() => void) | null = null;
  private readonly pixiTextures = new Map<string, any>();
  private readonly ownedBaseTextures = new WeakSet<object>();
  private readonly imageCache2d = new Map<string, CachedBadgeImageEntry>();

  constructor(options?: ScopedRendererBadgeStoreOptions) {
    this.store = new ScopedRendererBadgeStore(options);
  }

  setPixi(PIXI: any): void {
    this.pixi = PIXI;
  }

  setOnPixiUpdated(callback: (() => void) | null): void {
    this.onPixiUpdated = callback;
  }

  getActiveScope(): string {
    return this.store.getActiveScope();
  }

  setScope(
    serverUrl?: string | null,
    authMode?: string | null,
    onPixiUpdated?: () => void,
  ): string {
    this.pruneDestroyedPixiTextures();
    const nextScope = resolveRendererBadgeScope(serverUrl, authMode);
    const actions = this.store.setActiveScope(nextScope);
    const notify = onPixiUpdated ?? this.onPixiUpdated ?? undefined;
    for (const action of actions) {
      this.applyAction(action, notify);
    }
    return nextScope;
  }

  setBadge(
    key: string,
    dataUri: string,
    onPixiUpdated?: () => void,
    scope: string = this.store.getActiveScope(),
  ): void {
    this.pruneDestroyedPixiTextures();
    const action = this.store.setBadge(key, dataUri, scope);
    if (action) {
      this.applyAction(action, onPixiUpdated ?? this.onPixiUpdated ?? undefined);
    }
  }

  setBadgeMap(
    badgeMap: Record<string, string> | null | undefined,
    resolveExtraKeys?: (rawKey: string) => readonly string[],
    onPixiUpdated?: () => void,
    scope: string = this.store.getActiveScope(),
  ): void {
    if (!badgeMap || typeof badgeMap !== 'object') return;
    for (const [rawKey, uri] of Object.entries(badgeMap)) {
      if (typeof uri !== 'string' || !uri.trim().startsWith('data:image/')) continue;
      this.setBadge(rawKey, uri, onPixiUpdated, scope);
      if (rawKey === '2') {
        this.setBadge('Invader', uri, onPixiUpdated, scope);
      }
      if (resolveExtraKeys) {
        for (const extraKey of resolveExtraKeys(rawKey)) {
          if (extraKey) {
            this.setBadge(extraKey, uri, onPixiUpdated, scope);
          }
        }
      }
    }
  }

  getBadgeUri(key: string, scope: string = this.store.getActiveScope()): string | undefined {
    return this.store.getBadgeUri(key, scope);
  }

  getScopedImageCacheKey(key: string, scope: string = this.store.getActiveScope()): string | null {
    const cleanKey = typeof key === 'string' ? key.trim() : '';
    if (!cleanKey) return null;
    return makeScopedImageCacheKey(scope, cleanKey);
  }

  getOrLoad2dImage(
    key: string,
    onLoaded: () => void,
    activeCacheKeys?: Set<string>,
  ): HTMLImageElement | null {
    const cleanKey = typeof key === 'string' ? key.trim() : '';
    if (!cleanKey) return null;
    const scope = this.store.getActiveScope();
    const uri = this.store.getBadgeUri(cleanKey, scope);
    if (!uri) return null;

    const cacheKey = makeScopedImageCacheKey(scope, cleanKey);
    const existing = this.imageCache2d.get(cacheKey);
    if (existing !== undefined) {
      this.imageCache2d.delete(cacheKey);
      this.imageCache2d.set(cacheKey, existing);
      if (existing.uri === uri) {
        activeCacheKeys?.add(cacheKey);
        return existing.status === 'ready' ? existing.img : null;
      }
    }

    const entry: CachedBadgeImageEntry = {status: 'loading', uri, img: null};
    this.imageCache2d.delete(cacheKey);
    this.imageCache2d.set(cacheKey, entry);
    activeCacheKeys?.add(cacheKey);

    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      entry.status = 'ready';
      entry.img = img;
      if (
        this.imageCache2d.get(cacheKey) === entry &&
        this.store.isLoadCurrent(cleanKey, scope, uri)
      ) {
        onLoaded();
      }
    };
    img.onerror = () => {
      entry.status = 'error';
      entry.img = null;
    };
    img.src = uri;
    return null;
  }

  prune2dCache(maxEntries: number, protectedKeys?: ReadonlySet<string>): number {
    const limit = Math.max(0, Math.floor(maxEntries));
    if (this.imageCache2d.size <= limit) return 0;
    let removed = 0;
    for (const cacheKey of this.imageCache2d.keys()) {
      if (this.imageCache2d.size <= limit) break;
      if (protectedKeys?.has(cacheKey)) continue;
      this.imageCache2d.delete(cacheKey);
      removed += 1;
    }
    return removed;
  }

  get2dCacheSize(): number {
    return this.imageCache2d.size;
  }

  getOrCreatePlaceholderCanvas(size = DEFAULT_BADGE_PLACEHOLDER_SIZE): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    return canvas;
  }

  clearPixiTextures(): void {
    this.pixiTextures.clear();
    this.store.clearTextureTracking();
  }

  async loadPixiBadgeTexture(rawUrl: string, onUpdated?: () => void): Promise<any> {
    if (!this.pixi) return null;
    this.pruneDestroyedPixiTextures();

    const key = decodeURIComponent(rawUrl.slice('screeps-badge://'.length)).trim();
    if (!key) {
      const base = new this.pixi.BaseTexture(this.getOrCreatePlaceholderCanvas(), {resolution: 1});
      return new this.pixi.Texture(base);
    }

    this.store.registerTextureKey(key);

    const registerPlaceholder = () => {
      const base = new this.pixi.BaseTexture(this.getOrCreatePlaceholderCanvas(), {resolution: 1});
      this.ownedBaseTextures.add(base);
      const tex = new this.pixi.Texture(base);
      this.store.markCleared(key);
      this.pixiTextures.set(key, tex);
      return tex;
    };

    try {
      const initialScope = this.store.getActiveScope();
      const dataUri = this.store.getBadgeUri(key, initialScope);
      if (!dataUri) {
        return registerPlaceholder();
      }

      const img = await loadImageElement(dataUri);
      if (!this.store.isLoadCurrent(key, initialScope, dataUri)) {
        // Scope changed or badge URI updated during decode: avoid baking stale server texture.
        const placeholder = registerPlaceholder();
        const activeScope = this.store.getActiveScope();
        const latestUri = this.store.getBadgeUri(key, activeScope);
        if (latestUri) {
          this.applyAction({action: 'load', key, scope: activeScope, uri: latestUri}, onUpdated);
        }
        return placeholder;
      }

      const canvas = this.getOrCreatePlaceholderCanvas(DEFAULT_BADGE_PLACEHOLDER_SIZE);
      const drewToCanvas = drawImageOntoCanvas(canvas, img);
      const base = drewToCanvas
        ? new this.pixi.BaseTexture(canvas, {resolution: 1})
        : new this.pixi.BaseTexture(img);
      this.ownedBaseTextures.add(base);
      const tex = new this.pixi.Texture(base);
      this.store.markLoaded(key, initialScope, dataUri);
      this.pixiTextures.set(key, tex);
      return tex;
    } catch {
      return registerPlaceholder();
    }
  }

  applyAction(action: RendererBadgeSyncAction, onUpdated?: () => void): void {
    const tex = this.pixiTextures.get(action.key);
    if (!isBaseTextureUsable(tex)) {
      this.pixiTextures.delete(action.key);
      this.store.unregisterTextureKey(action.key);
      return;
    }
    if (!this.pixi) return;
    const notify = onUpdated ?? this.onPixiUpdated ?? undefined;

    if (action.action === 'clear') {
      this.resetTextureToPlaceholder(tex, action.key);
      notify?.();
      return;
    }

    if (!this.store.isLoadCurrent(action.key, action.scope, action.uri)) {
      return;
    }

    // Wipe previous server's pixels immediately while the new server's SVG decodes async.
    const currentLoaded = this.store.getLoadedState(action.key);
    if (currentLoaded && currentLoaded.scope !== action.scope) {
      this.resetTextureToPlaceholder(tex, action.key);
      notify?.();
    }

    void loadImageElement(action.uri)
      .then(img => {
        if (!isBaseTextureUsable(tex)) {
          this.pixiTextures.delete(action.key);
          this.store.unregisterTextureKey(action.key);
          return;
        }
        if (!this.store.isLoadCurrent(action.key, action.scope, action.uri)) {
          return;
        }
        this.updateTextureWithImage(tex, img);
        this.store.markLoaded(action.key, action.scope, action.uri);
        notify?.();
      })
      .catch(() => {
        const loaded = this.store.getLoadedState(action.key);
        if (loaded && loaded.scope === action.scope && loaded.uri === action.uri) {
          this.store.markCleared(action.key);
        }
      });
  }

  private updateTextureWithImage(tex: any, img: HTMLImageElement): void {
    // PixiJS v7 BaseTexture.setResource throws if a resource is already bound.
    // Redraw into the texture's dedicated backing canvas in place so dirtyId/update
    // triggers texSubImage2D without reallocating or calling setResource.
    const canvas = getWritableCanvasSource(tex);
    if (canvas && drawImageOntoCanvas(canvas, img)) {
      tex.baseTexture.update();
      return;
    }
    const raster = rasterizeSvgToCanvas(img, DEFAULT_BADGE_PLACEHOLDER_SIZE);
    const nextBase = raster
      ? new this.pixi.BaseTexture(raster.canvas, {resolution: 1})
      : new this.pixi.BaseTexture(img);
    this.replaceBaseTexture(tex, nextBase);
  }

  private resetTextureToPlaceholder(tex: any, key: string): void {
    if (!this.pixi || !isBaseTextureUsable(tex)) return;
    const canvas = getWritableCanvasSource(tex);
    if (canvas && clearCanvasPixels(canvas)) {
      tex.baseTexture.update();
    } else {
      const nextBase = new this.pixi.BaseTexture(this.getOrCreatePlaceholderCanvas(), {resolution: 1});
      this.replaceBaseTexture(tex, nextBase);
    }
    this.store.markCleared(key);
  }

  private replaceBaseTexture(tex: any, nextBase: any): void {
    if (!isBaseTextureUsable(tex) || !nextBase) return;
    const oldBase = tex.baseTexture;
    if (oldBase === nextBase) {
      nextBase.update?.();
      return;
    }
    this.ownedBaseTextures.add(nextBase);
    if (oldBase && typeof oldBase.off === 'function' && typeof tex.onBaseTextureUpdated === 'function') {
      oldBase.off('loaded', tex.onBaseTextureUpdated, tex);
      oldBase.off('update', tex.onBaseTextureUpdated, tex);
    }
    tex.baseTexture = nextBase;
    if (typeof tex.onBaseTextureUpdated === 'function' && typeof nextBase.on === 'function') {
      if (tex.noFrame) {
        nextBase.on('update', tex.onBaseTextureUpdated, tex);
      }
      if (nextBase.valid) {
        tex.onBaseTextureUpdated(nextBase);
      } else if (typeof nextBase.once === 'function') {
        nextBase.once('loaded', tex.onBaseTextureUpdated, tex);
      }
    }
    if (oldBase && !oldBase.destroyed && this.ownedBaseTextures.has(oldBase)) {
      this.ownedBaseTextures.delete(oldBase);
      try {
        oldBase.destroy?.();
      } catch {
        // ignore teardown errors on replaced internal base textures
      }
    }
  }

  private pruneDestroyedPixiTextures(): void {
    for (const [key, tex] of this.pixiTextures) {
      if (!isBaseTextureUsable(tex)) {
        this.pixiTextures.delete(key);
        this.store.unregisterTextureKey(key);
      }
    }
  }
}
