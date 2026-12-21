import type {PersistentCacheStats} from '@core/persistent-cache';
import {
  EMPTY_MAP_TILE_SNAPSHOT,
  encodeMapTileBytesToDataUri,
  MAP_TILE_DEFAULT_TIMEOUT_MS,
  MapTileCacheStore,
  parseMapTileSyncKey,
  serializeMapTileSyncKey,
  type EnsureMapTileParams,
  type MapTileCacheSnapshot,
  type MapTileSourceHealth,
  type PrefetchMapTilesParams,
} from '@core/map-tile-cache';

import {createPlatformJsonStorage} from '@/utils/cache-file-storage';

const mapTileStorage = createPlatformJsonStorage({
  fileName: 'map-tiles-v1.json',
  webKey: 'map_tiles_v1',
});

async function fetchMapTileAsDataUri(
  tileUrl: string,
  externalSignal?: AbortSignal,
): Promise<string | null> {
  if (externalSignal?.aborted) return null;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, MAP_TILE_DEFAULT_TIMEOUT_MS);

  const onExternalAbort = () => {
    controller.abort();
  };
  externalSignal?.addEventListener('abort', onExternalAbort, {once: true});

  try {
    const response = await fetch(tileUrl, {signal: controller.signal});
    if (!response.ok) return null;
    const buffer = await response.arrayBuffer();
    if (!buffer || buffer.byteLength === 0) return null;
    return encodeMapTileBytesToDataUri(
      new Uint8Array(buffer),
      response.headers.get('content-type'),
    );
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

const mapTileStore = new MapTileCacheStore({
  storage: mapTileStorage,
  fetcher: fetchMapTileAsDataUri,
});

export function hydrateMapTileCache(): Promise<void> {
  return mapTileStore.hydrate();
}

export function isMapTileCacheHydrated(): boolean {
  return mapTileStore.isHydrated();
}

export function subscribeMapTileCache(listener: () => void): () => void {
  return mapTileStore.subscribe(listener);
}

export function getMapTileCacheRevision(): number {
  return mapTileStore.getRevision();
}

export function getCachedMapTileDataUri(
  serverUrl: string | null | undefined,
  scope: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
): string | null {
  return mapTileStore.getCachedDataUri(serverUrl, scope, shard, roomName);
}

export function getMapTileSnapshot(
  serverUrl: string | null | undefined,
  scope: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
): MapTileCacheSnapshot {
  return mapTileStore.getSnapshot(serverUrl, scope, shard, roomName);
}

export function getMapTileSyncKey(
  serverUrl: string | null | undefined,
  scope: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
): string {
  return serializeMapTileSyncKey(mapTileStore.getSnapshot(serverUrl, scope, shard, roomName));
}

export function getMapTileSnapshotForSyncKey(
  syncKey: string,
  serverUrl: string | null | undefined,
  scope: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
): MapTileCacheSnapshot {
  if (!syncKey) return EMPTY_MAP_TILE_SNAPSHOT;
  const parsed = parseMapTileSyncKey(syncKey);
  if (parsed.status !== 'ready') {
    return parsed;
  }
  const dataUri = mapTileStore.getCachedDataUri(serverUrl, scope, shard, roomName);
  if (!dataUri) {
    return {
      key: parsed.key,
      status: 'idle',
      dataUri: null,
      failureCount: 0,
      nextRetryAt: 0,
    };
  }
  return {
    key: parsed.key,
    status: 'ready',
    dataUri,
    failureCount: 0,
    nextRetryAt: 0,
  };
}

export function getMapTileSnapshotForRevision(
  revision: number,
  resetRevision: number,
  serverUrl: string | null | undefined,
  scope: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
): MapTileCacheSnapshot {
  if (revision < 0 || resetRevision < 0) return EMPTY_MAP_TILE_SNAPSHOT;
  return mapTileStore.getSnapshot(serverUrl, scope, shard, roomName);
}

export function getCachedMapTileDataUriForRevision(
  revision: number,
  resetRevision: number,
  serverUrl: string | null | undefined,
  scope: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
): string | null {
  if (revision < 0 || resetRevision < 0) return null;
  return mapTileStore.getCachedDataUri(serverUrl, scope, shard, roomName);
}

export function getMapTileSourceHealth(
  serverUrl: string | null | undefined,
  scope: string | null | undefined,
  shard: string | null | undefined,
): MapTileSourceHealth {
  return mapTileStore.getSourceHealth(serverUrl, scope, shard);
}

export function pruneUnneededMapTiles(): number {
  return mapTileStore.pruneUnneededInFlight();
}

export function ensureMapTile(params: EnsureMapTileParams): Promise<string | null> {
  return mapTileStore.ensureTile(params);
}

export function prefetchMapTiles(params: PrefetchMapTilesParams): void {
  mapTileStore.prefetchTiles(params);
}

export function prioritizeQueuedMapTile(
  serverUrl: string | null | undefined,
  scope: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
  priority: number,
): void {
  mapTileStore.prioritizeQueuedTile(serverUrl, scope, shard, roomName, priority);
}

export function flushMapTileCachePersistence(): Promise<void> {
  return mapTileStore.flushPersistence();
}

export function clearMapTileCache(): Promise<void> {
  return mapTileStore.clear();
}

export function deleteMapTilesByServer(serverUrl: string | null | undefined): number {
  return mapTileStore.deleteByServer(serverUrl);
}

export function pruneStaleMapTilesForServer(
  serverUrl: string | null | undefined,
  activeScope: string | null | undefined,
): number {
  return mapTileStore.pruneServerOtherScopes(serverUrl, activeScope);
}

export function getMapTileCacheEntryCount(): number {
  return mapTileStore.getEntryCount();
}

export function getMapTileCacheStats(): PersistentCacheStats {
  return mapTileStore.getStats();
}

export function getMapTileDiskBytes(): number | null {
  return mapTileStorage.getDiskBytes();
}
