import {normalizeBadgeServerUrl} from './badge-cache.ts';

export const DEFAULT_RENDERER_BADGE_SCOPE = '__default__';
export const DEMO_RENDERER_BADGE_SCOPE = 'demo';
export const DEFAULT_BADGE_SCOPE_MAX_ENTRIES = 500;
export const DEFAULT_BADGE_TOTAL_MAX_ENTRIES = 2000;

export type RendererBadgeSyncAction =
  | {
      action: 'load';
      key: string;
      scope: string;
      uri: string;
    }
  | {
      action: 'clear';
      key: string;
      scope: string;
    };

export interface LoadedBadgeTextureState {
  scope: string;
  uri: string;
}

export interface ScopedRendererBadgeStoreOptions {
  initialScope?: string;
  maxEntriesPerScope?: number;
  maxTotalEntries?: number;
}

/**
 * Resolves the isolation bucket key for WebView badge assets.
 * Demo mode stays isolated from live/private servers even when serverUrl is present.
 */
export function resolveRendererBadgeScope(
  serverUrl?: string | null,
  authMode?: string | null,
): string {
  if (typeof authMode === 'string' && authMode.trim().toLowerCase() === 'demo') {
    return DEMO_RENDERER_BADGE_SCOPE;
  }
  const normalized = normalizeBadgeServerUrl(serverUrl);
  return normalized || DEFAULT_RENDERER_BADGE_SCOPE;
}

function normalizeBadgeKey(key: string): string {
  return typeof key === 'string' ? key.trim() : '';
}

function normalizeBadgeDataUri(uri: unknown): string | null {
  if (typeof uri !== 'string') return null;
  const trimmed = uri.trim();
  return trimmed.startsWith('data:image/') ? trimmed : null;
}

function normalizeExplicitScope(scope?: string | null): string {
  if (typeof scope !== 'string') return DEFAULT_RENDERER_BADGE_SCOPE;
  const trimmed = scope.trim();
  return trimmed || DEFAULT_RENDERER_BADGE_SCOPE;
}

/**
 * Pure-logic scoped badge store shared by 2D WorldMapRenderer and WebGL Pixi textures.
 * Never falls back across server scopes when resolving a badge URI.
 */
export class ScopedRendererBadgeStore {
  private activeScope: string;
  private readonly scopes = new Map<string, Map<string, string>>();
  private readonly trackedTextureKeys = new Set<string>();
  private readonly loadedTextures = new Map<string, LoadedBadgeTextureState>();
  private readonly maxEntriesPerScope: number;
  private readonly maxTotalEntries: number;
  private totalEntries = 0;

  constructor(options: ScopedRendererBadgeStoreOptions = {}) {
    this.activeScope = normalizeExplicitScope(options.initialScope);
    this.maxEntriesPerScope = Math.max(
      1,
      Math.floor(options.maxEntriesPerScope ?? DEFAULT_BADGE_SCOPE_MAX_ENTRIES),
    );
    this.maxTotalEntries = Math.max(
      this.maxEntriesPerScope,
      Math.floor(options.maxTotalEntries ?? DEFAULT_BADGE_TOTAL_MAX_ENTRIES),
    );
  }

  getActiveScope(): string {
    return this.activeScope;
  }

  getBadgeUri(key: string, scope: string = this.activeScope): string | undefined {
    const cleanKey = normalizeBadgeKey(key);
    if (!cleanKey) return undefined;
    const targetScope = normalizeExplicitScope(scope);
    const scopeMap = this.scopes.get(targetScope);
    if (!scopeMap) return undefined;
    const uri = scopeMap.get(cleanKey);
    if (uri !== undefined) {
      // Refresh LRU position within the scope bucket on read.
      scopeMap.delete(cleanKey);
      scopeMap.set(cleanKey, uri);
    }
    return uri;
  }

  setBadge(
    key: string,
    dataUri: string,
    scope: string = this.activeScope,
  ): RendererBadgeSyncAction | null {
    const cleanKey = normalizeBadgeKey(key);
    const cleanUri = normalizeBadgeDataUri(dataUri);
    if (!cleanKey || !cleanUri) return null;

    const targetScope = normalizeExplicitScope(scope);
    let scopeMap = this.scopes.get(targetScope);
    if (!scopeMap) {
      scopeMap = new Map<string, string>();
      this.scopes.set(targetScope, scopeMap);
    } else {
      // Touch scope order so active/recent scopes survive global eviction longest.
      this.scopes.delete(targetScope);
      this.scopes.set(targetScope, scopeMap);
    }

    if (scopeMap.has(cleanKey)) {
      scopeMap.delete(cleanKey);
      scopeMap.set(cleanKey, cleanUri);
    } else {
      scopeMap.set(cleanKey, cleanUri);
      this.totalEntries += 1;
    }

    this.evictIfNeeded(targetScope);

    if (targetScope !== this.activeScope || !this.trackedTextureKeys.has(cleanKey)) {
      return null;
    }
    const loaded = this.loadedTextures.get(cleanKey);
    if (loaded && loaded.scope === targetScope && loaded.uri === cleanUri) {
      return null;
    }
    return {
      action: 'load',
      key: cleanKey,
      scope: targetScope,
      uri: cleanUri,
    };
  }

  setActiveScope(nextScope: string): RendererBadgeSyncAction[] {
    const targetScope = normalizeExplicitScope(nextScope);
    this.activeScope = targetScope;

    const scopeMap = this.scopes.get(targetScope);
    if (scopeMap) {
      this.scopes.delete(targetScope);
      this.scopes.set(targetScope, scopeMap);
    }

    const actions: RendererBadgeSyncAction[] = [];
    for (const key of this.trackedTextureKeys) {
      const desiredUri = scopeMap?.get(key);
      const loaded = this.loadedTextures.get(key);
      if (desiredUri) {
        if (!loaded || loaded.scope !== targetScope || loaded.uri !== desiredUri) {
          actions.push({
            action: 'load',
            key,
            scope: targetScope,
            uri: desiredUri,
          });
        }
      } else if (loaded) {
        actions.push({
          action: 'clear',
          key,
          scope: targetScope,
        });
      }
    }
    return actions;
  }

  isLoadCurrent(key: string, scope: string, uri: string): boolean {
    const cleanKey = normalizeBadgeKey(key);
    if (!cleanKey) return false;
    const targetScope = normalizeExplicitScope(scope);
    if (targetScope !== this.activeScope) return false;
    const currentUri = this.scopes.get(targetScope)?.get(cleanKey);
    return currentUri === uri.trim();
  }

  markLoaded(key: string, scope: string, uri: string): void {
    const cleanKey = normalizeBadgeKey(key);
    const cleanUri = normalizeBadgeDataUri(uri);
    if (!cleanKey || !cleanUri) return;
    this.loadedTextures.set(cleanKey, {
      scope: normalizeExplicitScope(scope),
      uri: cleanUri,
    });
  }

  markCleared(key: string): void {
    const cleanKey = normalizeBadgeKey(key);
    if (!cleanKey) return;
    this.loadedTextures.delete(cleanKey);
  }

  getLoadedState(key: string): LoadedBadgeTextureState | undefined {
    const cleanKey = normalizeBadgeKey(key);
    if (!cleanKey) return undefined;
    return this.loadedTextures.get(cleanKey);
  }

  registerTextureKey(key: string): void {
    const cleanKey = normalizeBadgeKey(key);
    if (!cleanKey) return;
    this.trackedTextureKeys.add(cleanKey);
  }

  unregisterTextureKey(key: string): void {
    const cleanKey = normalizeBadgeKey(key);
    if (!cleanKey) return;
    this.trackedTextureKeys.delete(cleanKey);
    this.loadedTextures.delete(cleanKey);
  }

  clearTextureTracking(): void {
    this.trackedTextureKeys.clear();
    this.loadedTextures.clear();
  }

  getTrackedTextureKeys(): string[] {
    return Array.from(this.trackedTextureKeys);
  }

  clearScope(scope: string = this.activeScope): RendererBadgeSyncAction[] {
    const targetScope = normalizeExplicitScope(scope);
    const scopeMap = this.scopes.get(targetScope);
    if (scopeMap) {
      this.totalEntries = Math.max(0, this.totalEntries - scopeMap.size);
      this.scopes.delete(targetScope);
    }
    if (targetScope !== this.activeScope) {
      return [];
    }
    const actions: RendererBadgeSyncAction[] = [];
    for (const key of this.trackedTextureKeys) {
      if (this.loadedTextures.has(key)) {
        actions.push({
          action: 'clear',
          key,
          scope: targetScope,
        });
      }
    }
    return actions;
  }

  clearAll(): RendererBadgeSyncAction[] {
    this.scopes.clear();
    this.totalEntries = 0;
    const actions: RendererBadgeSyncAction[] = [];
    for (const key of this.trackedTextureKeys) {
      if (this.loadedTextures.has(key)) {
        actions.push({
          action: 'clear',
          key,
          scope: this.activeScope,
        });
      }
    }
    return actions;
  }

  getStats(): {scopeCount: number; entryCount: number; trackedTextureCount: number} {
    return {
      scopeCount: this.scopes.size,
      entryCount: this.totalEntries,
      trackedTextureCount: this.trackedTextureKeys.size,
    };
  }

  private evictIfNeeded(targetScope: string): void {
    const targetMap = this.scopes.get(targetScope);
    if (targetMap) {
      while (targetMap.size > this.maxEntriesPerScope) {
        const oldestKey = targetMap.keys().next().value;
        if (oldestKey === undefined) break;
        targetMap.delete(oldestKey);
        this.totalEntries = Math.max(0, this.totalEntries - 1);
      }
      if (targetMap.size === 0) {
        this.scopes.delete(targetScope);
      }
    }

    while (this.totalEntries > this.maxTotalEntries) {
      let evicted = false;
      // Prefer evicting from oldest non-active scopes first so active server badges stay warm.
      for (const [scopeName, map] of this.scopes) {
        if (scopeName === this.activeScope) continue;
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) {
          map.delete(oldestKey);
          this.totalEntries = Math.max(0, this.totalEntries - 1);
          if (map.size === 0) {
            this.scopes.delete(scopeName);
          }
          evicted = true;
          break;
        }
      }
      if (!evicted) {
        const activeMap = this.scopes.get(this.activeScope);
        if (!activeMap || activeMap.size === 0) break;
        const oldestKey = activeMap.keys().next().value;
        if (oldestKey === undefined) break;
        activeMap.delete(oldestKey);
        this.totalEntries = Math.max(0, this.totalEntries - 1);
        if (activeMap.size === 0) {
          this.scopes.delete(this.activeScope);
        }
      }
    }
  }
}
