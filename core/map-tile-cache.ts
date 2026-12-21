import {normalizeCacheServerUrl} from './cache-keys.ts';
import {
  PersistentJsonCache,
  type PersistentCacheStats,
  type PersistentCacheStorage,
} from './persistent-cache.ts';
import {bytesToBase64} from './room-decorations.ts';

export const MAP_TILE_CACHE_SCHEMA_VERSION = 1;
export const MAP_TILE_CACHE_MAX_ENTRIES = 1500;
export const MAP_TILE_CACHE_PERSIST_DEBOUNCE_MS = 1200;
export const MAP_TILE_DEFAULT_CONCURRENCY = 8;
export const MAP_TILE_DEFAULT_TIMEOUT_MS = 5000;
export const MAP_TILE_RETRY_DELAYS_MS = [1500, 4000, 20000] as const;
export const MAP_TILE_TERRAIN_FALLBACK_FAILURE_THRESHOLD = 1;
export const MAP_TILE_SOURCE_FAST_FALLBACK_THRESHOLD = 3;
export const MAP_TILE_SOURCE_FAST_FALLBACK_CONCURRENCY = 2;
export const MAP_TILE_MAX_BYTE_LENGTH = 512 * 1024;

export interface MapTileSourceHealth {
  consecutiveFailures: number;
  fastFallbackActive: boolean;
}

const EMPTY_TILE_SOURCE_HEALTH: MapTileSourceHealth = {
  consecutiveFailures: 0,
  fastFallbackActive: false,
};

export const EMPTY_MAP_TILE_SNAPSHOT: MapTileCacheSnapshot = {
  key: null,
  status: 'idle',
  dataUri: null,
  failureCount: 0,
  nextRetryAt: 0,
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const DATA_URI_PATTERN = /^data:image\/(png|webp);base64,([A-Za-z0-9+/=]{8,})$/;

export interface ParsedMapTileCacheKey {
  serverUrl: string;
  scope: string;
  shard: string;
  roomName: string;
}

export interface MapTileCacheSnapshot {
  key: string | null;
  status: 'idle' | 'loading' | 'ready' | 'failed';
  dataUri: string | null;
  failureCount: number;
  nextRetryAt: number;
}

export interface MapTileRetryContext {
  active: boolean;
  contextKey: string;
  visibleRooms: ReadonlySet<string>;
}

export interface MapTileRetryItemSnapshot {
  roomName: string;
  status: MapTileCacheSnapshot['status'];
  failureCount: number;
  nextRetryAt: number;
}

export interface MapTileFailureEvaluation {
  fallbackRoomsToNotify: Array<{roomName: string; notifKey: string}>;
  earliestRetryAt: number | null;
  retryDelayMs: number | null;
}

export type ViewportTileProgressPhase =
  | 'ready'
  | 'loading'
  | 'fallback_retrying'
  | 'retrying';

export interface ViewportTileProgressItemInput {
  roomName: string;
  snapshot: Pick<MapTileCacheSnapshot, 'status' | 'dataUri'>;
  hasTerrainFallback: boolean;
}

export interface ViewportTileProgress {
  phase: ViewportTileProgressPhase;
  total: number;
  tileReady: number;
  terrainFallbackReady: number;
  loading: number;
  failed: number;
  failedWithFallback: number;
  failedWithoutFallback: number;
}

export const VIEWPORT_TILE_PROGRESS_SHOW_DELAY_MS = 400;

export const EMPTY_VIEWPORT_TILE_PROGRESS: ViewportTileProgress = {
  phase: 'ready',
  total: 0,
  tileReady: 0,
  terrainFallbackReady: 0,
  loading: 0,
  failed: 0,
  failedWithFallback: 0,
  failedWithoutFallback: 0,
};

/**
 * Aggregates current viewport tile & terrain-fallback readiness into a single display phase.
 */
export function summarizeViewportTileProgress(params: {
  enabled: boolean;
  isOverview: boolean;
  items: readonly ViewportTileProgressItemInput[];
  fastFallbackActive?: boolean;
}): ViewportTileProgress {
  if (!params.enabled || params.isOverview || params.items.length === 0) {
    return EMPTY_VIEWPORT_TILE_PROGRESS;
  }

  let tileReady = 0;
  let terrainFallbackReady = 0;
  let loading = 0;
  let failed = 0;
  let failedWithFallback = 0;
  let failedWithoutFallback = 0;

  for (let i = 0; i < params.items.length; i++) {
    const item = params.items[i];
    const {status, dataUri} = item.snapshot;
    const isTileReady =
      status === 'ready' && typeof dataUri === 'string' && dataUri.trim().length > 0;

    if (isTileReady) {
      tileReady += 1;
      continue;
    }

    if (item.hasTerrainFallback) {
      terrainFallbackReady += 1;
    }

    if (status === 'failed') {
      failed += 1;
      if (item.hasTerrainFallback) {
        failedWithFallback += 1;
      } else {
        failedWithoutFallback += 1;
      }
    } else if (!item.hasTerrainFallback) {
      loading += 1;
    }
  }

  const total = params.items.length;
  let phase: ViewportTileProgressPhase;

  if (tileReady >= total) {
    phase = 'ready';
  } else if (failed > 0 && loading === 0) {
    phase = terrainFallbackReady > 0 ? 'fallback_retrying' : 'retrying';
  } else if (params.fastFallbackActive && terrainFallbackReady > 0) {
    phase = 'fallback_retrying';
  } else if (params.fastFallbackActive && failed > 0) {
    phase = 'retrying';
  } else if (failed > 0 && failedWithFallback > 0 && failed >= loading) {
    phase = 'fallback_retrying';
  } else {
    phase = 'loading';
  }

  return {
    phase,
    total,
    tileReady,
    terrainFallbackReady,
    loading,
    failed,
    failedWithFallback,
    failedWithoutFallback,
  };
}

export function isViewportTileProgressEqual(
  a: ViewportTileProgress,
  b: ViewportTileProgress,
): boolean {
  return (
    a.phase === b.phase &&
    a.total === b.total &&
    a.tileReady === b.tileReady &&
    a.terrainFallbackReady === b.terrainFallbackReady &&
    a.loading === b.loading &&
    a.failed === b.failed &&
    a.failedWithFallback === b.failedWithFallback &&
    a.failedWithoutFallback === b.failedWithoutFallback
  );
}

/**
 * Prevents brief sub-threshold flashes on fast networks while keeping visible counters live.
 */
export function resolveTileProgressVisibilityAction(params: {
  nextPhase: ViewportTileProgressPhase;
  currentlyVisible: boolean;
}): 'hide' | 'show_immediately' | 'schedule_show' {
  if (params.nextPhase === 'ready') {
    return 'hide';
  }
  return params.currentlyVisible ? 'show_immediately' : 'schedule_show';
}

export interface EnsureMapTileParams {
  serverUrl: string | null | undefined;
  scope?: string | null;
  shard: string | null | undefined;
  roomName: string | null | undefined;
  tileUrl: string | null | undefined;
  priority?: number;
  force?: boolean;
  isStillNeeded?: () => boolean;
}

export interface PrefetchMapTileItem {
  roomName: string;
  tileUrl: string;
  priority?: number;
}

export interface PrefetchMapTilesParams {
  serverUrl: string | null | undefined;
  scope?: string | null;
  shard: string | null | undefined;
  items: readonly PrefetchMapTileItem[];
  force?: boolean;
  isCancelled?: () => boolean;
  isRoomStillNeeded?: (roomName: string) => boolean;
  onTileLoaded?: (roomName: string, dataUri: string) => void;
  onTileFailed?: (roomName: string, info: {failureCount: number; nextRetryAt: number}) => void;
}

export type MapTileFetcher = (tileUrl: string, signal?: AbortSignal) => Promise<string | null>;

export interface MapTileCacheStoreOptions {
  storage?: PersistentCacheStorage | null;
  fetcher?: MapTileFetcher;
  now?: () => number;
  maxEntries?: number;
  persistDebounceMs?: number;
  maxConcurrency?: number;
  retryDelaysMs?: readonly number[];
  fastFallbackThreshold?: number;
  fastFallbackConcurrency?: number;
}

type LivenessCheck = () => boolean;
const ALWAYS_NEEDED: LivenessCheck = () => true;

function isTaskStillNeeded(checks: readonly LivenessCheck[]): boolean {
  if (checks.length === 0) return true;
  for (let i = 0; i < checks.length; i++) {
    if (checks[i]()) return true;
  }
  return false;
}

interface FailureRecord {
  failureCount: number;
  nextRetryAt: number;
}

interface QueuedTileTask {
  key: string;
  sourceKey: string;
  tileUrl: string;
  priority: number;
  order: number;
  generation: number;
  force: boolean;
  livenessChecks: LivenessCheck[];
  resolveList: Array<(value: string | null) => void>;
  onLoadedList: Array<(dataUri: string) => void>;
  onFailedList: Array<(info: {failureCount: number; nextRetryAt: number}) => void>;
}

interface ActiveTileTask {
  key: string;
  sourceKey: string;
  tileUrl: string;
  generation: number;
  controller: AbortController;
  abortedByCancel: boolean;
  promise: Promise<string | null>;
  livenessChecks: LivenessCheck[];
  resolveList: Array<(value: string | null) => void>;
  onLoadedList: Array<(dataUri: string) => void>;
  onFailedList: Array<(info: {failureCount: number; nextRetryAt: number}) => void>;
}

function sanitizeKeySegment(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\|/g, '_');
}

export function normalizeMapTileScope(rawScope: string | null | undefined): string {
  const clean = sanitizeKeySegment(rawScope).replace(/\/+$/, '');
  return clean || 'official';
}

export function buildMapTileSourceKey(
  serverUrl: string | null | undefined,
  scope: string | null | undefined,
  shard: string | null | undefined,
): string | null {
  const cleanServer = normalizeCacheServerUrl(serverUrl);
  const cleanShard = sanitizeKeySegment(shard);
  if (!cleanServer || !cleanShard) return null;
  const cleanScope = normalizeMapTileScope(scope);
  return `${cleanServer}|${cleanScope}|${cleanShard}`;
}

export function reduceMapTileSourceHealth(
  prev: MapTileSourceHealth | undefined,
  outcome: 'success' | 'failure',
  threshold = MAP_TILE_SOURCE_FAST_FALLBACK_THRESHOLD,
): MapTileSourceHealth {
  const safeThreshold = Math.max(1, Math.floor(threshold));
  if (outcome === 'success') {
    if (!prev || (prev.consecutiveFailures === 0 && !prev.fastFallbackActive)) {
      return prev ?? EMPTY_TILE_SOURCE_HEALTH;
    }
    return {consecutiveFailures: 0, fastFallbackActive: false};
  }
  const nextCount = (prev?.consecutiveFailures ?? 0) + 1;
  return {
    consecutiveFailures: nextCount,
    fastFallbackActive: nextCount >= safeThreshold,
  };
}

export function serializeMapTileSyncKey(snapshot: MapTileCacheSnapshot): string {
  const dataMarker = snapshot.dataUri ? snapshot.dataUri.length : 0;
  return `${snapshot.key ?? ''}|${snapshot.status}|${snapshot.failureCount}|${snapshot.nextRetryAt}|${dataMarker}`;
}

export function parseMapTileSyncKey(syncKey: string): MapTileCacheSnapshot {
  if (!syncKey) return EMPTY_MAP_TILE_SNAPSHOT;
  const parts = syncKey.split('|');
  if (parts.length < 5) return EMPTY_MAP_TILE_SNAPSHOT;
  const dataMarker = Number(parts[parts.length - 1]);
  const nextRetryAt = Number(parts[parts.length - 2]);
  const failureCount = Number(parts[parts.length - 3]);
  const rawStatus = parts[parts.length - 4];
  const key = parts.slice(0, parts.length - 4).join('|') || null;
  const status: MapTileCacheSnapshot['status'] =
    rawStatus === 'loading' || rawStatus === 'ready' || rawStatus === 'failed'
      ? rawStatus
      : 'idle';
  return {
    key,
    status: status === 'ready' && !(dataMarker > 0) ? 'idle' : status,
    dataUri: null,
    failureCount: Number.isFinite(failureCount) && failureCount >= 0 ? failureCount : 0,
    nextRetryAt: Number.isFinite(nextRetryAt) && nextRetryAt >= 0 ? nextRetryAt : 0,
  };
}

export function buildMapTileRetryContextKey(params: {
  serverUrl: string | null | undefined;
  mapScope: string | null | undefined;
  shard: string | null | undefined;
  lod: string | null | undefined;
  tileBaseUrl?: string | null;
}): string {
  const cleanServer = normalizeCacheServerUrl(params.serverUrl);
  const cleanScope = normalizeMapTileScope(params.mapScope);
  const cleanShard = sanitizeKeySegment(params.shard);
  const cleanLod = sanitizeKeySegment(params.lod);
  const cleanBase = sanitizeKeySegment(params.tileBaseUrl).replace(/\/+$/, '');
  return `${cleanServer}|${cleanScope}|${cleanShard}|${cleanLod}|${cleanBase}`;
}

export function buildMapTileFallbackNotifKey(
  shard: string,
  mapScope: string,
  roomName: string,
): string {
  return `${sanitizeKeySegment(shard)}|${normalizeMapTileScope(mapScope)}|${sanitizeKeySegment(roomName).toUpperCase()}`;
}

export function evaluateMapTileFailures(params: {
  shard: string;
  mapScope: string;
  snapshots: readonly MapTileRetryItemSnapshot[];
  notifiedKeys: ReadonlySet<string>;
  nowMs: number;
  failureThreshold?: number;
  minRetryDelayMs?: number;
  retryJitterBufferMs?: number;
  fastFallbackActive?: boolean;
}): MapTileFailureEvaluation {
  const threshold = Math.max(
    1,
    Math.floor(params.failureThreshold ?? MAP_TILE_TERRAIN_FALLBACK_FAILURE_THRESHOLD),
  );
  const minDelayMs = Math.max(0, params.minRetryDelayMs ?? 50);
  const bufferMs = Math.max(0, params.retryJitterBufferMs ?? 25);

  const fallbackRoomsToNotify: Array<{roomName: string; notifKey: string}> = [];
  const seenFallbackKeys = new Set<string>();
  let earliestRetryAt = Number.POSITIVE_INFINITY;

  for (let i = 0; i < params.snapshots.length; i++) {
    const snap = params.snapshots[i];
    const roomName = sanitizeKeySegment(snap.roomName).toUpperCase();
    if (!roomName) continue;

    const shouldTriggerFallback =
      (snap.status === 'failed' && snap.failureCount >= threshold) ||
      (Boolean(params.fastFallbackActive) && snap.status !== 'ready');

    if (shouldTriggerFallback) {
      const notifKey = buildMapTileFallbackNotifKey(params.shard, params.mapScope, roomName);
      if (!params.notifiedKeys.has(notifKey) && !seenFallbackKeys.has(notifKey)) {
        seenFallbackKeys.add(notifKey);
        fallbackRoomsToNotify.push({roomName, notifKey});
      }
    }

    if (snap.status === 'failed' && snap.nextRetryAt > 0 && snap.nextRetryAt < earliestRetryAt) {
      earliestRetryAt = snap.nextRetryAt;
    }
  }

  if (!Number.isFinite(earliestRetryAt)) {
    return {
      fallbackRoomsToNotify,
      earliestRetryAt: null,
      retryDelayMs: null,
    };
  }

  return {
    fallbackRoomsToNotify,
    earliestRetryAt,
    retryDelayMs: Math.max(minDelayMs, earliestRetryAt - params.nowMs + bufferMs),
  };
}

/**
 * Decouples queued retry task liveness from timer-rescheduling effect cleanups (e.g. `tileRevision` bumps).
 * A retry task stays alive only while the host remains mounted, the server/shard/scope/lod context matches,
 * and the room is still inside the latest visible room set.
 */
export function createMapTileRetryLivenessGuard(
  scheduledContextKey: string,
  readCurrentContext: () => MapTileRetryContext,
): {
  isCancelled: () => boolean;
  isRoomStillNeeded: (roomName: string) => boolean;
} {
  const isCancelled = (): boolean => {
    const current = readCurrentContext();
    return !current.active || current.contextKey !== scheduledContextKey;
  };
  const isRoomStillNeeded = (roomName: string): boolean => {
    const current = readCurrentContext();
    if (!current.active || current.contextKey !== scheduledContextKey) return false;
    const cleanRoom = sanitizeKeySegment(roomName).toUpperCase();
    return Boolean(cleanRoom) && current.visibleRooms.has(cleanRoom);
  };
  return {isCancelled, isRoomStillNeeded};
}

export function buildMapTileCacheKey(
  serverUrl: string | null | undefined,
  scope: string | null | undefined,
  shard: string | null | undefined,
  roomName: string | null | undefined,
): string | null {
  const cleanServer = normalizeCacheServerUrl(serverUrl);
  const cleanShard = sanitizeKeySegment(shard);
  const cleanRoom = sanitizeKeySegment(roomName).toUpperCase();
  if (!cleanServer || !cleanShard || !cleanRoom) return null;
  const cleanScope = normalizeMapTileScope(scope);
  return `${cleanServer}|${cleanScope}|${cleanShard}|${cleanRoom}`;
}

export function parseMapTileCacheKey(key: string): ParsedMapTileCacheKey | null {
  if (typeof key !== 'string' || !key) return null;
  const parts = key.split('|');
  if (parts.length !== 4) return null;
  const [serverUrl, scope, shard, roomName] = parts;
  if (!serverUrl || !scope || !shard || !roomName) return null;
  return {serverUrl, scope, shard, roomName};
}

export function matchesMapTileServer(
  key: string,
  serverUrl: string | null | undefined,
): boolean {
  const cleanServer = normalizeCacheServerUrl(serverUrl);
  if (!cleanServer) return false;
  const parsed = parseMapTileCacheKey(key);
  return parsed !== null && parsed.serverUrl === cleanServer;
}

export function isValidMapTileDataUri(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  return DATA_URI_PATTERN.test(trimmed);
}

export function detectMapTileMime(bytes: Uint8Array): 'image/png' | 'image/webp' | null {
  if (bytes.byteLength === 0 || bytes.byteLength > MAP_TILE_MAX_BYTE_LENGTH) {
    return null;
  }
  if (bytes.byteLength >= PNG_SIGNATURE.length) {
    let pngMatch = true;
    for (let i = 0; i < PNG_SIGNATURE.length; i++) {
      if (bytes[i] !== PNG_SIGNATURE[i]) {
        pngMatch = false;
        break;
      }
    }
    if (pngMatch) return 'image/png';
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function encodeMapTileBytesToDataUri(
  bytes: Uint8Array,
  contentType?: string | null,
): string | null {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) return null;
  if (bytes.byteLength > MAP_TILE_MAX_BYTE_LENGTH) return null;

  const detectedMime = detectMapTileMime(bytes);
  if (detectedMime) {
    return `data:${detectedMime};base64,${bytesToBase64(bytes)}`;
  }

  const normalizedType = typeof contentType === 'string' ? contentType.toLowerCase() : '';
  if (normalizedType.includes('image/png')) {
    return `data:image/png;base64,${bytesToBase64(bytes)}`;
  }
  if (normalizedType.includes('image/webp')) {
    return `data:image/webp;base64,${bytesToBase64(bytes)}`;
  }
  return null;
}

export class MapTileCacheStore {
  private readonly cache: PersistentJsonCache<string>;
  private readonly fetcher: MapTileFetcher;
  private readonly now: () => number;
  private readonly maxConcurrency: number;
  private readonly retryDelaysMs: readonly number[];
  private readonly fastFallbackThreshold: number;
  private readonly fastFallbackConcurrency: number;

  private revision = 0;
  private sessionGeneration = 0;
  private queueSeq = 0;
  private readonly listeners = new Set<() => void>();
  private readonly failuresByKey = new Map<string, FailureRecord>();
  private readonly sourceHealthByKey = new Map<string, MapTileSourceHealth>();
  private readonly queuedByKey = new Map<string, QueuedTileTask>();
  private readonly inFlightByKey = new Map<string, ActiveTileTask>();

  constructor(options: MapTileCacheStoreOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.fetcher = options.fetcher ?? (async () => null);
    this.maxConcurrency = Math.max(
      1,
      Math.floor(options.maxConcurrency ?? MAP_TILE_DEFAULT_CONCURRENCY),
    );
    this.retryDelaysMs =
      options.retryDelaysMs && options.retryDelaysMs.length > 0
        ? options.retryDelaysMs
        : MAP_TILE_RETRY_DELAYS_MS;
    this.fastFallbackThreshold = Math.max(
      1,
      Math.floor(options.fastFallbackThreshold ?? MAP_TILE_SOURCE_FAST_FALLBACK_THRESHOLD),
    );
    this.fastFallbackConcurrency = Math.max(
      1,
      Math.min(
        this.maxConcurrency,
        Math.floor(options.fastFallbackConcurrency ?? MAP_TILE_SOURCE_FAST_FALLBACK_CONCURRENCY),
      ),
    );

    this.cache = new PersistentJsonCache<string>({
      storage: options.storage ?? null,
      maxEntries: Math.max(50, options.maxEntries ?? MAP_TILE_CACHE_MAX_ENTRIES),
      ttlMs: null,
      persistDebounceMs: Math.max(
        0,
        options.persistDebounceMs ?? MAP_TILE_CACHE_PERSIST_DEBOUNCE_MS,
      ),
      validateValue: raw => (isValidMapTileDataUri(raw) ? raw.trim() : null),
      now: this.now,
    });

    this.cache.subscribe(() => {
      this.notifyChange();
    });
  }

  private notifyChange(): void {
    this.revision += 1;
    for (const listener of Array.from(this.listeners)) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getRevision(): number {
    return this.revision;
  }

  public hydrate(): Promise<void> {
    return this.cache.hydrate();
  }

  public isHydrated(): boolean {
    return this.cache.isHydrated();
  }

  public flushPersistence(): Promise<void> {
    return this.cache.flushPersistence();
  }

  public getEntryCount(): number {
    return this.cache.getEntryCount();
  }

  public getStats(): PersistentCacheStats {
    return this.cache.getStats();
  }

  public getSourceHealth(
    serverUrl: string | null | undefined,
    scope: string | null | undefined,
    shard: string | null | undefined,
  ): MapTileSourceHealth {
    const sourceKey = buildMapTileSourceKey(serverUrl, scope, shard);
    if (!sourceKey) return EMPTY_TILE_SOURCE_HEALTH;
    return this.sourceHealthByKey.get(sourceKey) ?? EMPTY_TILE_SOURCE_HEALTH;
  }

  public getCachedDataUri(
    serverUrl: string | null | undefined,
    scope: string | null | undefined,
    shard: string | null | undefined,
    roomName: string | null | undefined,
  ): string | null {
    const key = buildMapTileCacheKey(serverUrl, scope, shard, roomName);
    if (!key) return null;
    const hit = this.cache.get(key);
    return isValidMapTileDataUri(hit) ? hit : null;
  }

  public getSnapshot(
    serverUrl: string | null | undefined,
    scope: string | null | undefined,
    shard: string | null | undefined,
    roomName: string | null | undefined,
  ): MapTileCacheSnapshot {
    const key = buildMapTileCacheKey(serverUrl, scope, shard, roomName);
    if (!key) {
      return {
        key: null,
        status: 'idle',
        dataUri: null,
        failureCount: 0,
        nextRetryAt: 0,
      };
    }

    const cached = this.cache.get(key);
    if (isValidMapTileDataUri(cached)) {
      return {
        key,
        status: 'ready',
        dataUri: cached,
        failureCount: 0,
        nextRetryAt: 0,
      };
    }

    const failure = this.failuresByKey.get(key);
    if (this.inFlightByKey.has(key) || this.queuedByKey.has(key)) {
      return {
        key,
        status: 'loading',
        dataUri: null,
        failureCount: failure?.failureCount ?? 0,
        nextRetryAt: failure?.nextRetryAt ?? 0,
      };
    }

    if (failure) {
      return {
        key,
        status: 'failed',
        dataUri: null,
        failureCount: failure.failureCount,
        nextRetryAt: failure.nextRetryAt,
      };
    }

    return {
      key,
      status: 'idle',
      dataUri: null,
      failureCount: 0,
      nextRetryAt: 0,
    };
  }

  public seedDataUri(
    serverUrl: string | null | undefined,
    scope: string | null | undefined,
    shard: string | null | undefined,
    roomName: string | null | undefined,
    dataUri: string,
  ): boolean {
    const key = buildMapTileCacheKey(serverUrl, scope, shard, roomName);
    if (!key || !isValidMapTileDataUri(dataUri)) return false;
    this.failuresByKey.delete(key);
    this.cache.set(key, dataUri.trim());
    return true;
  }

  public prioritizeQueuedTile(
    serverUrl: string | null | undefined,
    scope: string | null | undefined,
    shard: string | null | undefined,
    roomName: string | null | undefined,
    priority: number,
  ): void {
    const key = buildMapTileCacheKey(serverUrl, scope, shard, roomName);
    if (!key) return;
    const task = this.queuedByKey.get(key);
    if (task && Number.isFinite(priority) && priority < task.priority) {
      task.priority = priority;
    }
  }

  public ensureTile(params: EnsureMapTileParams): Promise<string | null> {
    const key = buildMapTileCacheKey(
      params.serverUrl,
      params.scope,
      params.shard,
      params.roomName,
    );
    const cleanUrl = typeof params.tileUrl === 'string' ? params.tileUrl.trim() : '';
    if (!key || !cleanUrl) {
      return Promise.resolve(null);
    }

    const force = Boolean(params.force);
    if (!force) {
      const cached = this.cache.get(key);
      if (isValidMapTileDataUri(cached)) {
        return Promise.resolve(cached);
      }
    }

    const sourceKey = buildMapTileSourceKey(params.serverUrl, params.scope, params.shard);
    const livenessCheck: LivenessCheck = params.isStillNeeded ?? ALWAYS_NEEDED;

    const existingFlight = this.inFlightByKey.get(key);
    if (existingFlight) {
      existingFlight.livenessChecks.push(livenessCheck);
      return new Promise(resolve => {
        existingFlight.resolveList.push(resolve);
      });
    }

    const nowMs = this.now();
    if (!force) {
      const failure = this.failuresByKey.get(key);
      if (failure && nowMs < failure.nextRetryAt) {
        return Promise.resolve(null);
      }
    } else {
      this.failuresByKey.delete(key);
    }

    const priority = Number.isFinite(params.priority) ? (params.priority as number) : 0;
    const existingQueue = this.queuedByKey.get(key);
    if (existingQueue) {
      existingQueue.tileUrl = cleanUrl;
      if (priority < existingQueue.priority) {
        existingQueue.priority = priority;
      }
      existingQueue.livenessChecks.push(livenessCheck);
      if (force) {
        existingQueue.force = true;
      }
      return new Promise(resolve => {
        existingQueue.resolveList.push(resolve);
      });
    }

    return new Promise(resolve => {
      this.queuedByKey.set(key, {
        key,
        sourceKey: sourceKey ?? key,
        tileUrl: cleanUrl,
        priority,
        order: ++this.queueSeq,
        generation: this.sessionGeneration,
        force,
        livenessChecks: [livenessCheck],
        resolveList: [resolve],
        onLoadedList: [],
        onFailedList: [],
      });
      this.notifyChange();
      this.pumpQueue();
    });
  }

  public prefetchTiles(params: PrefetchMapTilesParams): void {
    const cleanServer = normalizeCacheServerUrl(params.serverUrl);
    const cleanShard = sanitizeKeySegment(params.shard);
    if (!cleanServer || !cleanShard || params.items.length === 0) return;
    if (params.isCancelled?.()) return;

    const cleanScope = normalizeMapTileScope(params.scope);
    const sourceKey = buildMapTileSourceKey(cleanServer, cleanScope, cleanShard) ?? `${cleanServer}|${cleanScope}|${cleanShard}`;
    const nowMs = this.now();
    const force = Boolean(params.force);
    let enqueuedAny = false;

    for (let i = 0; i < params.items.length; i++) {
      if (params.isCancelled?.()) break;
      const item = params.items[i];
      const roomName = sanitizeKeySegment(item.roomName).toUpperCase();
      const tileUrl = typeof item.tileUrl === 'string' ? item.tileUrl.trim() : '';
      if (!roomName || !tileUrl) continue;
      if (params.isRoomStillNeeded && !params.isRoomStillNeeded(roomName)) continue;

      const key = buildMapTileCacheKey(cleanServer, cleanScope, cleanShard, roomName);
      if (!key) continue;

      if (!force) {
        const cached = this.cache.get(key);
        if (isValidMapTileDataUri(cached)) {
          continue;
        }
      }

      const livenessCheck: LivenessCheck = params.isRoomStillNeeded
        ? () => !params.isCancelled?.() && Boolean(params.isRoomStillNeeded?.(roomName))
        : params.isCancelled
          ? () => !params.isCancelled?.()
          : ALWAYS_NEEDED;

      const existingFlight = this.inFlightByKey.get(key);
      if (existingFlight) {
        existingFlight.livenessChecks.push(livenessCheck);
        if (params.onTileLoaded) {
          const nextCb = params.onTileLoaded;
          existingFlight.onLoadedList.push(dataUri => nextCb(roomName, dataUri));
        }
        if (params.onTileFailed) {
          const nextFail = params.onTileFailed;
          existingFlight.onFailedList.push(info => nextFail(roomName, info));
        }
        continue;
      }

      if (!force) {
        const failure = this.failuresByKey.get(key);
        if (failure && nowMs < failure.nextRetryAt) {
          continue;
        }
      } else {
        this.failuresByKey.delete(key);
      }

      const priority = Number.isFinite(item.priority) ? (item.priority as number) : i;

      const existing = this.queuedByKey.get(key);
      if (existing) {
        existing.tileUrl = tileUrl;
        if (priority < existing.priority) {
          existing.priority = priority;
        }
        existing.livenessChecks.push(livenessCheck);
        if (params.onTileLoaded) {
          const nextCb = params.onTileLoaded;
          existing.onLoadedList.push(dataUri => nextCb(roomName, dataUri));
        }
        if (params.onTileFailed) {
          const nextFail = params.onTileFailed;
          existing.onFailedList.push(info => nextFail(roomName, info));
        }
        continue;
      }

      this.queuedByKey.set(key, {
        key,
        sourceKey,
        tileUrl,
        priority,
        order: ++this.queueSeq,
        generation: this.sessionGeneration,
        force,
        livenessChecks: [livenessCheck],
        resolveList: [],
        onLoadedList: params.onTileLoaded
          ? [dataUri => params.onTileLoaded?.(roomName, dataUri)]
          : [],
        onFailedList: params.onTileFailed
          ? [info => params.onTileFailed?.(roomName, info)]
          : [],
      });
      enqueuedAny = true;
    }

    if (enqueuedAny) {
      this.notifyChange();
    }
    this.pumpQueue();
  }

  private abortActiveTask(active: ActiveTileTask): void {
    active.abortedByCancel = true;
    if (this.inFlightByKey.get(active.key) === active) {
      this.inFlightByKey.delete(active.key);
    }
    active.controller.abort();
    const resolvers = active.resolveList;
    active.resolveList = [];
    for (let i = 0; i < resolvers.length; i++) {
      resolvers[i](null);
    }
  }

  /**
   * Immediately aborts in-flight tile requests that are no longer needed by any caller
   * (e.g. scrolled out of viewport), freeing concurrency slots without recording failure backoff.
   */
  public pruneUnneededInFlight(): number {
    let aborted = 0;
    for (const active of Array.from(this.inFlightByKey.values())) {
      if (
        active.generation !== this.sessionGeneration ||
        !isTaskStillNeeded(active.livenessChecks)
      ) {
        this.abortActiveTask(active);
        aborted += 1;
      }
    }
    if (aborted > 0) {
      this.notifyChange();
      this.pumpQueue();
    }
    return aborted;
  }

  private countInFlightForSource(sourceKey: string): number {
    let count = 0;
    for (const active of this.inFlightByKey.values()) {
      if (active.sourceKey === sourceKey) {
        count += 1;
      }
    }
    return count;
  }

  private pumpQueue(): void {
    // Abort unneeded in-flight requests first so freed slots are immediately reusable
    let abortedInFlight = false;
    for (const active of Array.from(this.inFlightByKey.values())) {
      if (
        active.generation !== this.sessionGeneration ||
        !isTaskStillNeeded(active.livenessChecks)
      ) {
        this.abortActiveTask(active);
        abortedInFlight = true;
      }
    }

    // Drop queued tasks no longer needed before picking highest-priority work
    for (const [key, task] of Array.from(this.queuedByKey.entries())) {
      if (
        task.generation !== this.sessionGeneration ||
        !isTaskStillNeeded(task.livenessChecks)
      ) {
        this.queuedByKey.delete(key);
        for (const resolve of task.resolveList) {
          resolve(null);
        }
      }
    }

    if (abortedInFlight) {
      this.notifyChange();
    }

    while (this.inFlightByKey.size < this.maxConcurrency && this.queuedByKey.size > 0) {
      let bestTask: QueuedTileTask | null = null;
      for (const task of this.queuedByKey.values()) {
        const sourceHealth = this.sourceHealthByKey.get(task.sourceKey);
        if (
          sourceHealth?.fastFallbackActive &&
          this.countInFlightForSource(task.sourceKey) >= this.fastFallbackConcurrency
        ) {
          continue;
        }
        if (
          !bestTask ||
          task.priority < bestTask.priority ||
          (task.priority === bestTask.priority && task.order < bestTask.order)
        ) {
          bestTask = task;
        }
      }
      if (!bestTask) break;

      this.queuedByKey.delete(bestTask.key);
      if (
        bestTask.generation !== this.sessionGeneration ||
        !isTaskStillNeeded(bestTask.livenessChecks)
      ) {
        for (const resolve of bestTask.resolveList) {
          resolve(null);
        }
        continue;
      }

      this.startTask(bestTask);
    }
  }

  private recordSourceOutcome(sourceKey: string, outcome: 'success' | 'failure'): void {
    const prev = this.sourceHealthByKey.get(sourceKey);
    const next = reduceMapTileSourceHealth(prev, outcome, this.fastFallbackThreshold);
    if (next.consecutiveFailures === 0 && !next.fastFallbackActive) {
      this.sourceHealthByKey.delete(sourceKey);
    } else {
      this.sourceHealthByKey.set(sourceKey, next);
    }
  }

  private startTask(task: QueuedTileTask): void {
    const controller = new AbortController();
    const active: ActiveTileTask = {
      key: task.key,
      sourceKey: task.sourceKey,
      tileUrl: task.tileUrl,
      generation: task.generation,
      controller,
      abortedByCancel: false,
      promise: Promise.resolve(null),
      livenessChecks: task.livenessChecks.slice(),
      resolveList: task.resolveList.slice(),
      onLoadedList: task.onLoadedList.slice(),
      onFailedList: task.onFailedList.slice(),
    };

    const flightPromise = (async (): Promise<string | null> => {
      try {
        const result = await this.fetcher(active.tileUrl, controller.signal);
        if (
          active.abortedByCancel ||
          controller.signal.aborted ||
          active.generation !== this.sessionGeneration
        ) {
          return null;
        }
        if (isValidMapTileDataUri(result)) {
          const cleanUri = result.trim();
          this.failuresByKey.delete(active.key);
          this.recordSourceOutcome(active.sourceKey, 'success');
          this.cache.set(active.key, cleanUri);
          for (let i = 0; i < active.onLoadedList.length; i++) {
            active.onLoadedList[i](cleanUri);
          }
          return cleanUri;
        }
        this.recordFailure(active);
        return null;
      } catch {
        if (
          !active.abortedByCancel &&
          !controller.signal.aborted &&
          active.generation === this.sessionGeneration
        ) {
          this.recordFailure(active);
        }
        return null;
      } finally {
        if (this.inFlightByKey.get(active.key) === active) {
          this.inFlightByKey.delete(active.key);
        }
        if (!active.abortedByCancel) {
          this.notifyChange();
          this.pumpQueue();
        }
      }
    })();

    active.promise = flightPromise;
    this.inFlightByKey.set(active.key, active);
    void flightPromise.then(val => {
      const resolvers = active.resolveList;
      active.resolveList = [];
      for (let i = 0; i < resolvers.length; i++) {
        resolvers[i](val);
      }
    });
  }

  private recordFailure(task: ActiveTileTask): void {
    const prev = this.failuresByKey.get(task.key);
    const nextCount = (prev?.failureCount ?? 0) + 1;
    const delayMs =
      this.retryDelaysMs[Math.min(nextCount - 1, this.retryDelaysMs.length - 1)] ?? 20000;
    const nextRetryAt = this.now() + delayMs;
    const info = {failureCount: nextCount, nextRetryAt};
    this.failuresByKey.set(task.key, info);
    this.recordSourceOutcome(task.sourceKey, 'failure');
    for (let i = 0; i < task.onFailedList.length; i++) {
      task.onFailedList[i](info);
    }
  }

  public deleteByServer(serverUrl: string | null | undefined): number {
    const cleanServer = normalizeCacheServerUrl(serverUrl);
    if (!cleanServer) return 0;

    for (const key of Array.from(this.failuresByKey.keys())) {
      if (matchesMapTileServer(key, cleanServer)) {
        this.failuresByKey.delete(key);
      }
    }
    for (const sourceKey of Array.from(this.sourceHealthByKey.keys())) {
      if (sourceKey.startsWith(`${cleanServer}|`)) {
        this.sourceHealthByKey.delete(sourceKey);
      }
    }
    for (const [key, task] of Array.from(this.queuedByKey.entries())) {
      if (matchesMapTileServer(key, cleanServer)) {
        this.queuedByKey.delete(key);
        for (const resolve of task.resolveList) {
          resolve(null);
        }
      }
    }
    let abortedAny = false;
    for (const active of Array.from(this.inFlightByKey.values())) {
      if (matchesMapTileServer(active.key, cleanServer)) {
        this.abortActiveTask(active);
        abortedAny = true;
      }
    }
    const deleted = this.cache.deleteWhere(key => matchesMapTileServer(key, cleanServer));
    if (abortedAny) {
      this.notifyChange();
      this.pumpQueue();
    }
    return deleted;
  }

  public pruneServerOtherScopes(
    serverUrl: string | null | undefined,
    activeScope: string | null | undefined,
  ): number {
    const cleanServer = normalizeCacheServerUrl(serverUrl);
    if (!cleanServer) return 0;
    const cleanActiveScope = normalizeMapTileScope(activeScope);

    const isStaleScopeKey = (key: string): boolean => {
      const parsed = parseMapTileCacheKey(key);
      return (
        parsed !== null &&
        parsed.serverUrl === cleanServer &&
        parsed.scope !== cleanActiveScope
      );
    };
    const isStaleSourceKey = (sourceKey: string): boolean => {
      const parts = sourceKey.split('|');
      return parts.length >= 2 && parts[0] === cleanServer && parts[1] !== cleanActiveScope;
    };

    for (const key of Array.from(this.failuresByKey.keys())) {
      if (isStaleScopeKey(key)) {
        this.failuresByKey.delete(key);
      }
    }
    for (const sourceKey of Array.from(this.sourceHealthByKey.keys())) {
      if (isStaleSourceKey(sourceKey)) {
        this.sourceHealthByKey.delete(sourceKey);
      }
    }
    for (const [key, task] of Array.from(this.queuedByKey.entries())) {
      if (isStaleScopeKey(key)) {
        this.queuedByKey.delete(key);
        for (const resolve of task.resolveList) {
          resolve(null);
        }
      }
    }
    let abortedAny = false;
    for (const active of Array.from(this.inFlightByKey.values())) {
      if (isStaleScopeKey(active.key)) {
        this.abortActiveTask(active);
        abortedAny = true;
      }
    }
    const deleted = this.cache.deleteWhere(isStaleScopeKey);
    if (abortedAny) {
      this.notifyChange();
      this.pumpQueue();
    }
    return deleted;
  }

  public async clear(): Promise<void> {
    this.sessionGeneration += 1;
    this.failuresByKey.clear();
    this.sourceHealthByKey.clear();
    for (const task of this.queuedByKey.values()) {
      for (const resolve of task.resolveList) {
        resolve(null);
      }
    }
    this.queuedByKey.clear();
    for (const active of Array.from(this.inFlightByKey.values())) {
      this.abortActiveTask(active);
    }
    this.inFlightByKey.clear();
    await this.cache.clear();
    this.notifyChange();
  }
}
