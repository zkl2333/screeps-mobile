import {
  isSourceKeeperUser,
  resolveOfficialBadgeUsername,
  sanitizeSvgXml,
  shouldFetchOfficialBadge,
} from './badge.ts';
import {utf8ToBase64} from './official-renderer-bridge.ts';
import {estimateUtf8ByteLength} from './persistent-cache.ts';

export const BADGE_CACHE_SCHEMA_VERSION = 1;
export const BADGE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (stale-while-revalidate)
export const BADGE_CACHE_MAX_ENTRIES = 1000;
export const BADGE_NEGATIVE_CACHE_TTL_MS = 30 * 1000;
export const BADGE_STALE_REFRESH_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
export const BADGE_CACHE_PERSIST_DEBOUNCE_MS = 400;
export const BADGE_CACHE_DEFAULT_CONCURRENCY = 6;
export const BADGE_CACHE_MAX_XML_LENGTH = 64 * 1024;
export const MAX_WORLD_BADGE_PREFETCH_BATCH = 64;

export type BadgeAuthMode = 'live' | 'demo' | 'unauthenticated';
export type OfficialBadgeEntryStatus = 'idle' | 'loading' | 'ready' | 'failed';
export type PlayerBadgeRenderKind = 'official' | 'placeholder' | 'fallback';

export interface BadgeCacheEntry {
  xml: string;
  dataUri: string | null;
  fetchedAt: number;
  accessedAt: number;
}

export interface PersistedBadgeEntry {
  xml: string;
  fetchedAt: number;
  accessedAt: number;
}

export interface PersistedBadgeCachePayload {
  version: number;
  entries: Record<string, PersistedBadgeEntry>;
}

export interface OfficialBadgeEntrySnapshot {
  key: string | null;
  status: OfficialBadgeEntryStatus;
  xml: string | null;
  dataUri: string | null;
  isStale: boolean;
  hydrated: boolean;
}

export interface BadgeCacheStorage {
  read: () => Promise<string | null>;
  write: (serialized: string) => Promise<void>;
  remove?: () => Promise<void>;
}

export interface OfficialBadgeCacheStats {
  entryCount: number;
  bytes: number;
}

export type OfficialBadgeFetcher = (params: {
  serverUrl: string;
  token?: string | null;
  username: string;
}) => Promise<string | null>;

export interface OfficialBadgeCacheStoreOptions {
  storage?: BadgeCacheStorage | null;
  fetcher: OfficialBadgeFetcher;
  now?: () => number;
  ttlMs?: number;
  negativeTtlMs?: number;
  staleRefreshCooldownMs?: number;
  maxEntries?: number;
  maxConcurrency?: number;
  persistDebounceMs?: number;
}

export interface EnsureOfficialBadgeParams {
  priority?: 'high' | 'normal';
  isStillNeeded?: () => boolean;
  serverUrl: string;
  token?: string | null;
  username: string;
}

export interface PrefetchOfficialBadgesStoreParams {
  serverUrl: string;
  token?: string | null;
  usernames: Iterable<string>;
  concurrency?: number;
  isCancelled?: () => boolean;
  onBadgeLoaded?: (username: string, dataUri: string) => void;
}

export interface ResolvePlayerBadgePresentationParams {
  mode: BadgeAuthMode;
  hasServerUrl: boolean;
  canFetchOfficial: boolean;
  cacheStatus: OfficialBadgeEntryStatus;
  officialXml: string | null;
}

export interface PlayerBadgePresentation {
  kind: PlayerBadgeRenderKind;
  shouldRequestOfficial: boolean;
}

export interface ResolveWebViewBadgeUriParams {
  mode: BadgeAuthMode;
  hasServerUrl: boolean;
  canFetchOfficial: boolean;
  cacheStatus: OfficialBadgeEntryStatus;
  officialDataUri: string | null;
  getFallbackUri: () => string | null;
}

export interface CollectWorldBadgePrefetchUsernamesParams {
  shard: string;
  roomsByKey: Record<string, {ownerUserId?: string | null} | undefined>;
  usersById: Record<string, {username?: string | null} | undefined>;
  visibleRooms: readonly string[];
  selectedRoomName?: string | null;
  viewportCenter?: {wx: number; wy: number} | null;
  parseRoomCoord?: (roomName: string) => {wx: number; wy: number} | null;
  shouldSkipUsername?: (username: string) => boolean;
  maxCount?: number;
  getRoomKey?: (shard: string, roomName: string) => string;
}

/**
 * Collects fetchable owner badge usernames for the visible world window:
 * 1. Selected room owner comes first (if fetchable and not skipped).
 * 2. Remaining visible rooms are ordered by planar distance squared to `viewportCenter`
 *    when both `viewportCenter` and `parseRoomCoord` are provided (ties and unparseable
 *    room names preserve their original relative order).
 * 3. Deduplicates usernames, excludes Source Keeper and invalid usernames, and skips any
 *    username for which `shouldSkipUsername` returns `true` (without consuming `maxCount`).
 * 4. Applies no special truncation exemption for `Invader`.
 */
export function collectWorldBadgePrefetchUsernames(
  params: CollectWorldBadgePrefetchUsernamesParams,
): string[] {
  const {
    shard,
    roomsByKey,
    usersById,
    visibleRooms,
    selectedRoomName,
    viewportCenter,
    parseRoomCoord,
    shouldSkipUsername,
    maxCount,
  } = params;
  const resolveRoomKey = params.getRoomKey ?? ((s: string, r: string) => `${s}:${r}`);
  const limit =
    typeof maxCount === 'number' && Number.isFinite(maxCount) && maxCount >= 0
      ? Math.floor(maxCount)
      : null;

  if (limit === 0) {
    return [];
  }

  const seen = new Set<string>();
  const result: string[] = [];

  const tryAddRoomOwner = (roomName: string) => {
    const stat = roomsByKey[resolveRoomKey(shard, roomName)];
    if (!stat?.ownerUserId) return;
    const uid = stat.ownerUserId;
    const user = usersById[uid];
    if (isSourceKeeperUser(uid, user?.username)) return;
    const badgeUsername = resolveOfficialBadgeUsername(uid, user?.username);
    if (!badgeUsername || !shouldFetchOfficialBadge(uid, badgeUsername)) return;
    if (seen.has(badgeUsername)) return;
    seen.add(badgeUsername);
    if (shouldSkipUsername?.(badgeUsername) === true) return;
    result.push(badgeUsername);
  };

  if (selectedRoomName) {
    tryAddRoomOwner(selectedRoomName);
    if (limit !== null && result.length >= limit) {
      return result;
    }
  }

  const orderedRooms =
    viewportCenter && parseRoomCoord
      ? visibleRooms
          .map((roomName, index) => {
            const coord = parseRoomCoord(roomName);
            const distSq =
              coord && Number.isFinite(coord.wx) && Number.isFinite(coord.wy)
                ? (coord.wx - viewportCenter.wx) * (coord.wx - viewportCenter.wx) +
                  (coord.wy - viewportCenter.wy) * (coord.wy - viewportCenter.wy)
                : Number.POSITIVE_INFINITY;
            return {roomName, index, distSq};
          })
          .sort((a, b) => (a.distSq !== b.distSq ? (a.distSq < b.distSq ? -1 : 1) : a.index - b.index))
          .map(item => item.roomName)
      : visibleRooms;

  for (let i = 0; i < orderedRooms.length; i++) {
    tryAddRoomOwner(orderedRooms[i]);
    if (limit !== null && result.length >= limit) {
      break;
    }
  }

  return result;
}

export function normalizeBadgeServerUrl(serverUrl: string | null | undefined): string {
  if (typeof serverUrl !== 'string') return '';
  return serverUrl.trim().replace(/\/+$/, '');
}

export function buildOfficialBadgeCacheKey(
  serverUrl: string | null | undefined,
  username: string | null | undefined,
): string | null {
  const cleanServer = normalizeBadgeServerUrl(serverUrl);
  if (!cleanServer) return null;
  const canonical = resolveOfficialBadgeUsername(null, username);
  if (!canonical || !shouldFetchOfficialBadge(null, canonical)) return null;
  return `${cleanServer}|${canonical}`;
}

/**
 * Sanitizes a raw SVG document, ensures explicit 128x128 dimensions for reliable
 * WKWebView / Canvas 2D / PixiJS decoding, and encodes it as a base64 data URI.
 */
export function encodeOfficialBadgeSvgDataUri(rawSvg: string): string | null {
  const sanitized = sanitizeSvgXml(rawSvg);
  if (!sanitized) return null;

  let withDims = sanitized;
  const openMatch = withDims.match(/^<svg\b([^>]*)>/i);
  if (openMatch) {
    const attrs = openMatch[1] ?? '';
    const adds: string[] = [];
    if (!/\bwidth\s*=/i.test(attrs)) adds.push('width="128"');
    if (!/\bheight\s*=/i.test(attrs)) adds.push('height="128"');
    if (adds.length > 0) {
      withDims = withDims.replace(/^<svg\b/i, `<svg ${adds.join(' ')}`);
    }
  }

  return `data:image/svg+xml;base64,${utf8ToBase64(withDims)}`;
}

/**
 * Pure presentation decision for `<PlayerBadge />`:
 * - In `live` mode with a valid server URL & fetchable username:
 *   - Render official SVG immediately on cache hit (zero flash).
 *   - Render restrained neutral placeholder while hydrating or fetching (never flash colored fallback).
 *   - Only fall back to procedural badge when fetch explicitly failed / hit negative cache.
 * - In `demo` / `unauthenticated` or unfetchable users (e.g. Source Keeper):
 *   - Keep existing procedural fallback behavior.
 */
export function resolvePlayerBadgePresentation(
  params: ResolvePlayerBadgePresentationParams,
): PlayerBadgePresentation {
  if (params.mode !== 'live' || !params.hasServerUrl || !params.canFetchOfficial) {
    return {kind: 'fallback', shouldRequestOfficial: false};
  }

  if (params.officialXml) {
    return {kind: 'official', shouldRequestOfficial: false};
  }

  if (params.cacheStatus === 'failed') {
    return {kind: 'fallback', shouldRequestOfficial: false};
  }

  return {kind: 'placeholder', shouldRequestOfficial: true};
}

/**
 * Pure badge URI decision for World Map & Live Room WebViews:
 * - In `live` mode with a valid server URL & fetchable username:
 *   - Return cached official Data URI when available.
 *   - Return fallback Data URI ONLY after official fetch explicitly failed (negative cache).
 *   - Return `null` while hydrating or loading so WebViews never flash a fake badge first.
 * - In non-live modes (`demo`, etc.), immediately return the fallback Data URI.
 */
export function resolveWebViewBadgeUri(params: ResolveWebViewBadgeUriParams): string | null {
  if (params.mode !== 'live' || !params.hasServerUrl || !params.canFetchOfficial) {
    return params.getFallbackUri();
  }

  if (params.officialDataUri) {
    return params.officialDataUri;
  }

  if (params.cacheStatus === 'failed') {
    return params.getFallbackUri();
  }

  return null;
}

export function serializeBadgeCacheEntries(
  entries: Map<string, BadgeCacheEntry>,
  maxEntries = BADGE_CACHE_MAX_ENTRIES,
): string {
  const safeLimit = Math.max(1, Math.floor(maxEntries));
  const sorted = Array.from(entries.entries()).sort((a, b) => a[1].accessedAt - b[1].accessedAt);
  const kept = sorted.length > safeLimit ? sorted.slice(sorted.length - safeLimit) : sorted;

  const outEntries: Record<string, PersistedBadgeEntry> = {};
  for (const [key, entry] of kept) {
    outEntries[key] = {
      xml: entry.xml,
      fetchedAt: entry.fetchedAt,
      accessedAt: entry.accessedAt,
    };
  }

  const payload: PersistedBadgeCachePayload = {
    version: BADGE_CACHE_SCHEMA_VERSION,
    entries: outEntries,
  };
  return JSON.stringify(payload);
}

export interface DeserializeBadgeCacheResult {
  entries: Array<[string, BadgeCacheEntry]>;
  corrupted: boolean;
}

function isValidPersistedCacheKey(key: string): boolean {
  const sep = key.indexOf('|');
  if (sep <= 0 || sep >= key.length - 1) return false;
  const serverPart = key.slice(0, sep).trim();
  const userPart = key.slice(sep + 1).trim();
  return Boolean(serverPart && userPart);
}

export function deserializeBadgeCachePayload(
  rawJson: string,
  options?: {maxEntries?: number; nowMs?: number},
): DeserializeBadgeCacheResult {
  const maxEntries = Math.max(1, Math.floor(options?.maxEntries ?? BADGE_CACHE_MAX_ENTRIES));
  const fallbackNow = options?.nowMs ?? Date.now();

  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return {entries: [], corrupted: true};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {entries: [], corrupted: true};
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {entries: [], corrupted: true};
  }

  const record = parsed as Record<string, unknown>;
  if (record.version !== BADGE_CACHE_SCHEMA_VERSION) {
    return {entries: [], corrupted: true};
  }

  if (!record.entries || typeof record.entries !== 'object' || Array.isArray(record.entries)) {
    return {entries: [], corrupted: true};
  }

  let corrupted = false;
  const merged = new Map<string, BadgeCacheEntry>();

  for (const [rawKey, rawVal] of Object.entries(record.entries as Record<string, unknown>)) {
    if (!isValidPersistedCacheKey(rawKey) || !rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) {
      corrupted = true;
      continue;
    }

    const item = rawVal as Record<string, unknown>;
    if (typeof item.xml !== 'string' || item.xml.length === 0 || item.xml.length > BADGE_CACHE_MAX_XML_LENGTH) {
      corrupted = true;
      continue;
    }

    const cleanedXml = sanitizeSvgXml(item.xml);
    if (!cleanedXml) {
      corrupted = true;
      continue;
    }

    const fetchedAt =
      typeof item.fetchedAt === 'number' && Number.isFinite(item.fetchedAt) && item.fetchedAt > 0
        ? item.fetchedAt
        : fallbackNow;
    const accessedAt =
      typeof item.accessedAt === 'number' && Number.isFinite(item.accessedAt) && item.accessedAt > 0
        ? item.accessedAt
        : fetchedAt;

    if (cleanedXml !== item.xml || fetchedAt !== item.fetchedAt || accessedAt !== item.accessedAt) {
      corrupted = true;
    }

    const sep = rawKey.indexOf('|');
    const key = buildOfficialBadgeCacheKey(rawKey.slice(0, sep), rawKey.slice(sep + 1));
    if (!key) {
      corrupted = true;
      continue;
    }
    const prev = merged.get(key);
    if (key !== rawKey || prev) corrupted = true; // Rewrite legacy keys on the next flush.
    const latest = prev && prev.fetchedAt > fetchedAt
      ? prev
      : {xml: cleanedXml, dataUri: null, fetchedAt, accessedAt};
    latest.accessedAt = Math.max(accessedAt, prev?.accessedAt ?? 0);
    merged.set(key, latest);
  }

  const normalized = Array.from(merged);
  normalized.sort((a, b) => a[1].accessedAt - b[1].accessedAt);
  const kept = normalized.length > maxEntries ? normalized.slice(normalized.length - maxEntries) : normalized;
  if (kept.length !== normalized.length) {
    corrupted = true;
  }

  return {entries: kept, corrupted};
}

interface QueuedFetchTask {
  key: string;
  serverUrl: string;
  token?: string | null;
  username: string;
  isBackgroundRevalidate: boolean;
  isStillNeededChecks: Array<() => boolean>;
  resolve: (xml: string | null) => void;
  promise: Promise<string | null>;
}

export class OfficialBadgeCacheStore {
  private readonly storage: BadgeCacheStorage | null;
  private readonly fetcher: OfficialBadgeFetcher;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly negativeTtlMs: number;
  private readonly staleRefreshCooldownMs: number;
  private readonly maxEntries: number;
  private readonly maxConcurrency: number;
  private readonly persistDebounceMs: number;

  private readonly entries = new Map<string, BadgeCacheEntry>();
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly failureUntil = new Map<string, number>();
  private readonly staleRefreshCooldownUntil = new Map<string, number>();
  private readonly inFlight = new Map<string, Promise<string | null>>();
  private readonly queuedByKey = new Map<string, QueuedFetchTask>();
  private readonly queue: QueuedFetchTask[] = [];
  private activeWorkers = 0;

  private hydrationState: 'idle' | 'hydrating' | 'hydrated' = 'idle';
  private hydrationPromise: Promise<void> | null = null;

  private revision = 0;
  private clearEpoch = 0;
  private cachedSerializedBytes: number | null = 0;
  private readonly listeners = new Set<() => void>();

  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private persistDirty = false;
  private persistInFlight: Promise<void> | null = null;

  constructor(options: OfficialBadgeCacheStoreOptions) {
    this.storage = options.storage ?? null;
    this.fetcher = options.fetcher;
    this.now = options.now ?? (() => Date.now());
    this.ttlMs = Math.max(1_000, options.ttlMs ?? BADGE_CACHE_TTL_MS);
    this.negativeTtlMs = Math.max(1_000, options.negativeTtlMs ?? BADGE_NEGATIVE_CACHE_TTL_MS);
    this.staleRefreshCooldownMs = Math.max(
      1_000,
      options.staleRefreshCooldownMs ?? BADGE_STALE_REFRESH_COOLDOWN_MS,
    );
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? BADGE_CACHE_MAX_ENTRIES));
    this.maxConcurrency = Math.max(1, Math.floor(options.maxConcurrency ?? BADGE_CACHE_DEFAULT_CONCURRENCY));
    this.persistDebounceMs = Math.max(0, options.persistDebounceMs ?? BADGE_CACHE_PERSIST_DEBOUNCE_MS);
  }

  public getRevision(): number {
    return this.revision;
  }

  public isHydrated(): boolean {
    return this.hydrationState === 'hydrated';
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    this.revision += 1;
    for (const listener of Array.from(this.listeners)) {
      try {
        listener();
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  /**
   * Idempotently hydrates the in-memory badge cache from persistent disk/storage.
   * Safe to call concurrently from app startup and component mounts.
   */
  public hydrate(): Promise<void> {
    if (this.hydrationState === 'hydrated') {
      return Promise.resolve();
    }
    if (this.hydrationPromise) {
      return this.hydrationPromise;
    }

    if (!this.storage) {
      this.hydrationState = 'hydrated';
      return Promise.resolve();
    }

    const startClearEpoch = this.clearEpoch;
    this.hydrationState = 'hydrating';
    const task = (async () => {
      let changed = false;
      try {
        const raw = await this.storage!.read();
        if (this.clearEpoch !== startClearEpoch) {
          return;
        }
        if (raw !== null && raw.trim() !== '') {
          const {entries, corrupted} = deserializeBadgeCachePayload(raw, {
            maxEntries: this.maxEntries,
            nowMs: this.now(),
          });

          const hadEntriesBeforeHydrate = this.entries.size > 0;
          for (const [key, loaded] of entries) {
            const existing = this.entries.get(key);
            if (!existing || loaded.fetchedAt > existing.fetchedAt) {
              this.entries.delete(key);
              this.entries.set(key, loaded);
              this.failureUntil.delete(key);
              changed = true;
            }
          }

          this.evictLruIfNeeded();

          if (corrupted) {
            this.cachedSerializedBytes = null;
            this.schedulePersist();
          } else if (!hadEntriesBeforeHydrate && this.entries.size === entries.length) {
            this.cachedSerializedBytes =
              this.entries.size === 0 ? 0 : estimateUtf8ByteLength(raw);
          } else {
            this.cachedSerializedBytes = null;
          }
        }
      } catch {
        // Storage read errors gracefully fall back to in-memory cache
      } finally {
        this.hydrationState = 'hydrated';
        this.hydrationPromise = null;
        if (changed || this.listeners.size > 0) {
          this.emitChange();
        }
      }
    })();

    this.hydrationPromise = task;
    return task;
  }

  private touchEntry(key: string, entry: BadgeCacheEntry): void {
    entry.accessedAt = this.now();
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private evictLruIfNeeded(): void {
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  private ensureEntryDataUri(entry: BadgeCacheEntry): string | null {
    if (entry.dataUri === null) {
      entry.dataUri = encodeOfficialBadgeSvgDataUri(entry.xml);
    }
    return entry.dataUri;
  }

  public getEntryCount(): number {
    return this.entries.size;
  }

  public getStats(): OfficialBadgeCacheStats {
    if (this.entries.size === 0) {
      this.cachedSerializedBytes = 0;
      return {entryCount: 0, bytes: 0};
    }
    if (this.cachedSerializedBytes === null) {
      const serialized = serializeBadgeCacheEntries(this.entries, this.maxEntries);
      this.cachedSerializedBytes = estimateUtf8ByteLength(serialized);
    }
    return {
      entryCount: this.entries.size,
      bytes: this.cachedSerializedBytes,
    };
  }

  public async clear(): Promise<void> {
    const epochAtClear = ++this.clearEpoch;

    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.persistDirty = false;
    this.entries.clear();
    this.failureUntil.clear();
    if (this.expiryTimer !== null) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    for (const task of this.queue) task.resolve(null);
    this.queue.length = 0;
    this.queuedByKey.clear();
    this.inFlight.clear();
    this.staleRefreshCooldownUntil.clear();
    this.cachedSerializedBytes = 0;

    if (this.persistInFlight) {
      try {
        await this.persistInFlight;
      } catch {
        // Ignore previous persist failure before clearing storage
      }
    }

    if (this.storage && this.clearEpoch === epochAtClear && this.entries.size === 0) {
      try {
        if (this.storage.remove) {
          await this.storage.remove();
        } else {
          await this.storage.write(serializeBadgeCacheEntries(new Map(), this.maxEntries));
        }
      } catch {
        // Non-fatal storage clear failure
      }
    }

    this.emitChange();
  }

  public getSnapshot(
    serverUrl: string | null | undefined,
    username: string | null | undefined,
  ): OfficialBadgeEntrySnapshot {
    const key = buildOfficialBadgeCacheKey(serverUrl, username);
    const hydrated = this.hydrationState === 'hydrated';
    if (!key) {
      return {
        key: null,
        status: 'idle',
        xml: null,
        dataUri: null,
        isStale: false,
        hydrated,
      };
    }

    const nowMs = this.now();
    const entry = this.entries.get(key);
    if (entry) {
      this.touchEntry(key, entry);
      const isStale = nowMs - entry.fetchedAt > this.ttlMs;
      return {
        key,
        status: 'ready',
        xml: entry.xml,
        dataUri: this.ensureEntryDataUri(entry),
        isStale,
        hydrated,
      };
    }

    if (this.inFlight.has(key) || this.queuedByKey.has(key) || this.hydrationState === 'hydrating') {
      return {
        key,
        status: 'loading',
        xml: null,
        dataUri: null,
        isStale: false,
        hydrated,
      };
    }

    const failUntil = this.failureUntil.get(key) ?? 0;
    if (failUntil > nowMs) {
      return {
        key,
        status: 'failed',
        xml: null,
        dataUri: null,
        isStale: false,
        hydrated,
      };
    }
    if (failUntil > 0) {
      this.failureUntil.delete(key);
    }

    return {
      key,
      status: 'idle',
      xml: null,
      dataUri: null,
      isStale: false,
      hydrated,
    };
  }

  /**
   * Compact primitive selector for React `useSyncExternalStore`:
   * Returns the SVG XML string on hit (always starts with `<svg`), or status token otherwise.
   * Prevents unrelated PlayerBadge instances from re-rendering when other players load.
   */
  public getRenderToken(
    serverUrl: string | null | undefined,
    username: string | null | undefined,
  ): string {
    const key = buildOfficialBadgeCacheKey(serverUrl, username);
    if (!key) return 'idle';
    const entry = this.entries.get(key);
    if (entry) return entry.xml;
    if (this.inFlight.has(key) || this.queuedByKey.has(key) || this.hydrationState === 'hydrating') {
      return 'loading';
    }
    const failUntil = this.failureUntil.get(key) ?? 0;
    if (failUntil > this.now()) {
      return 'failed';
    }
    return 'idle';
  }

  public getCachedXml(
    serverUrl: string | null | undefined,
    username: string | null | undefined,
  ): string | null {
    const key = buildOfficialBadgeCacheKey(serverUrl, username);
    if (!key) return null;
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.touchEntry(key, entry);
    return entry.xml;
  }

  public getCachedDataUri(
    serverUrl: string | null | undefined,
    username: string | null | undefined,
  ): string | null {
    const key = buildOfficialBadgeCacheKey(serverUrl, username);
    if (!key) return null;
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.touchEntry(key, entry);
    return this.ensureEntryDataUri(entry);
  }

  public getCachedDataUriMap(
    serverUrl: string | null | undefined,
    usernames: Iterable<string>,
  ): Record<string, string> {
    const out: Record<string, string> = {};
    const cleanServer = normalizeBadgeServerUrl(serverUrl);
    if (!cleanServer) return out;
    for (const raw of usernames) {
      const cleanName = typeof raw === 'string' ? raw.trim() : '';
      if (!shouldFetchOfficialBadge(null, cleanName)) continue;
      const uri = this.getCachedDataUri(cleanServer, cleanName);
      if (uri) {
        out[cleanName] = uri;
      }
    }
    return out;
  }

  // A newly mounted badge can already be loading via prefetch or another instance.
  public prioritizeQueuedBadge(serverUrl: string, username: string, isStillNeeded: () => boolean): void {
    const key = buildOfficialBadgeCacheKey(serverUrl, username);
    const queued = key && this.queuedByKey.get(key);
    if (!queued || queued.isBackgroundRevalidate) return;
    queued.isStillNeededChecks.push(isStillNeeded);
    this.queue.splice(this.queue.indexOf(queued), 1);
    this.queue.unshift(queued);
  }

  public async seedBadgeXml(serverUrl: string, username: string, xml: string): Promise<void> {
    const key = buildOfficialBadgeCacheKey(serverUrl, username);
    if (!key || xml.length > BADGE_CACHE_MAX_XML_LENGTH) return;
    const epoch = this.clearEpoch;
    if (!this.isHydrated()) await this.hydrate();
    if (epoch !== this.clearEpoch || this.entries.has(key)) return;
    const cleaned = sanitizeSvgXml(xml);
    if (!cleaned) return;
    const now = this.now();
    this.entries.set(key, {xml: cleaned, dataUri: null, fetchedAt: now, accessedAt: now});
    this.evictLruIfNeeded();
    this.failureUntil.delete(key);
    this.cachedSerializedBytes = null;
    this.schedulePersist();
    const queued = this.queuedByKey.get(key);
    if (queued) {
      this.queue.splice(this.queue.indexOf(queued), 1);
      this.queuedByKey.delete(key);
      this.inFlight.delete(key);
      queued.resolve(cleaned);
    }
    this.emitChange();
  }

  public async ensureBadge(params: EnsureOfficialBadgeParams): Promise<string | null> {
    const cleanServer = normalizeBadgeServerUrl(params.serverUrl);
    const canonical = resolveOfficialBadgeUsername(null, params.username);
    if (!cleanServer || !canonical || !shouldFetchOfficialBadge(null, canonical)) {
      return null;
    }

    if (this.hydrationState !== 'hydrated') {
      await this.hydrate();
    }

    return this.requestKey({
      serverUrl: cleanServer,
      token: params.token,
      canonicalUsername: canonical,
      priority: params.priority ?? 'normal',
      isStillNeeded: params.isStillNeeded ?? (() => true),
    });
  }

  public async prefetchBadges(params: PrefetchOfficialBadgesStoreParams): Promise<void> {
    const cleanServer = normalizeBadgeServerUrl(params.serverUrl);
    if (!cleanServer) return;

    if (this.hydrationState !== 'hydrated') {
      await this.hydrate();
    }
    if (params.isCancelled?.()) return;

    const seen = new Set<string>();
    const promises: Array<Promise<void>> = [];

    for (const raw of params.usernames) {
      const rawName = typeof raw === 'string' ? raw.trim() : '';
      if (!shouldFetchOfficialBadge(null, rawName)) continue;
      const canonical = resolveOfficialBadgeUsername(null, rawName);
      if (!canonical || seen.has(canonical)) continue;
      seen.add(canonical);

      const key = `${cleanServer}|${canonical}`;
      const existingEntry = this.entries.get(key);
      if (existingEntry) {
        this.touchEntry(key, existingEntry);
        const nowMs = this.now();
        if (nowMs - existingEntry.fetchedAt > this.ttlMs) {
          this.scheduleBackgroundRevalidate(key, cleanServer, params.token, canonical);
        }
        continue;
      }

      const taskPromise = this.requestKey({
        serverUrl: cleanServer,
        token: params.token,
        canonicalUsername: canonical,
        priority: 'normal',
        isStillNeeded: () => !params.isCancelled?.(),
      }).then(xml => {
        if (!xml || params.isCancelled?.()) return;
        const uri = this.getCachedDataUri(cleanServer, canonical);
        if (uri) {
          params.onBadgeLoaded?.(canonical, uri);
        }
      });

      promises.push(taskPromise);
    }

    if (promises.length > 0) {
      await Promise.all(promises);
    }
  }

  private requestKey(params: {
    serverUrl: string;
    token?: string | null;
    canonicalUsername: string;
    priority: 'high' | 'normal';
    isStillNeeded: () => boolean;
  }): Promise<string | null> {
    const key = `${normalizeBadgeServerUrl(params.serverUrl)}|${params.canonicalUsername}`;
    const nowMs = this.now();

    const cached = this.entries.get(key);
    if (cached) {
      this.touchEntry(key, cached);
      if (nowMs - cached.fetchedAt > this.ttlMs) {
        this.scheduleBackgroundRevalidate(
          key,
          params.serverUrl,
          params.token,
          params.canonicalUsername,
        );
      }
      return Promise.resolve(cached.xml);
    }

    const queued = this.queuedByKey.get(key);
    if (queued) {
      if (params.priority === 'high') {
        this.prioritizeQueuedBadge(params.serverUrl, params.canonicalUsername, params.isStillNeeded);
      } else {
        queued.isStillNeededChecks.push(params.isStillNeeded);
      }
      if (params.token && !queued.token) {
        queued.token = params.token;
      }
      return queued.promise;
    }

    const active = this.inFlight.get(key);
    if (active) {
      return active;
    }

    const failUntil = this.failureUntil.get(key) ?? 0;
    if (failUntil > nowMs) {
      return Promise.resolve(null);
    }
    if (failUntil > 0) {
      this.failureUntil.delete(key);
    }

    return this.enqueueFetch({
      key,
      serverUrl: params.serverUrl,
      token: params.token,
      username: params.canonicalUsername,
      priority: params.priority,
      isBackgroundRevalidate: false,
      isStillNeeded: params.isStillNeeded,
    });
  }

  private scheduleBackgroundRevalidate(
    key: string,
    serverUrl: string,
    token: string | null | undefined,
    canonicalUsername: string,
  ): void {
    if (this.inFlight.has(key) || this.queuedByKey.has(key)) return;
    const cooldownUntil = this.staleRefreshCooldownUntil.get(key) ?? 0;
    if (cooldownUntil > this.now()) return;

    void this.enqueueFetch({
      key,
      serverUrl,
      token,
      username: canonicalUsername,
      priority: 'normal',
      isBackgroundRevalidate: true,
      isStillNeeded: () => true,
    });
  }

  private enqueueFetch(params: {
    key: string;
    serverUrl: string;
    token?: string | null;
    username: string;
    isBackgroundRevalidate: boolean;
    priority: 'high' | 'normal';
    isStillNeeded: () => boolean;
  }): Promise<string | null> {
    let resolveFn!: (xml: string | null) => void;
    const promise = new Promise<string | null>(resolve => {
      resolveFn = resolve;
    });

    const task: QueuedFetchTask = {
      key: params.key,
      serverUrl: params.serverUrl,
      token: params.token,
      username: params.username,
      isBackgroundRevalidate: params.isBackgroundRevalidate,
      isStillNeededChecks: [params.isStillNeeded],
      resolve: resolveFn,
      promise,
    };

    this.inFlight.set(params.key, promise);
    this.queuedByKey.set(params.key, task);
    if (params.priority === 'high') {
      this.queue.unshift(task);
    } else {
      const background = params.isBackgroundRevalidate ? -1 : this.queue.findIndex(t => t.isBackgroundRevalidate);
      if (background < 0) this.queue.push(task);
      else this.queue.splice(background, 0, task);
    }

    if (!params.isBackgroundRevalidate) {
      this.emitChange();
    }

    this.pumpQueue();
    return promise;
  }

  private pumpQueue(): void {
    while (this.activeWorkers < this.maxConcurrency && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.queuedByKey.delete(task.key);

      const stillNeeded = task.isStillNeededChecks.some(fn => {
        try {
          return fn();
        } catch {
          return false;
        }
      });

      if (!stillNeeded) {
        this.inFlight.delete(task.key);
        task.resolve(null);
        if (!task.isBackgroundRevalidate) {
          this.emitChange();
        }
        continue;
      }

      this.activeWorkers += 1;
      void this.executeTask(task).finally(() => {
        this.activeWorkers -= 1;
        this.pumpQueue();
      });
    }
  }

  private async executeTask(task: QueuedFetchTask): Promise<void> {
    const startClearEpoch = this.clearEpoch;
    let resolvedXml: string | null = null;
    try {
      const rawXml = await this.fetcher({
        serverUrl: task.serverUrl,
        token: task.token,
        username: task.username,
      });

      if (this.clearEpoch !== startClearEpoch) {
        task.resolve(null);
        return;
      }

      const cleaned =
        typeof rawXml === 'string' && rawXml.length <= BADGE_CACHE_MAX_XML_LENGTH
          ? sanitizeSvgXml(rawXml)
          : '';

      if (cleaned) {
        const nowMs = this.now();
        const prev = this.entries.get(task.key);
        const xmlChanged = !prev || prev.xml !== cleaned;
        const nextEntry: BadgeCacheEntry = {
          xml: cleaned,
          dataUri: xmlChanged ? null : prev.dataUri,
          fetchedAt: nowMs,
          accessedAt: nowMs,
        };

        this.entries.delete(task.key);
        this.entries.set(task.key, nextEntry);
        this.evictLruIfNeeded();
        this.failureUntil.delete(task.key);
        this.staleRefreshCooldownUntil.delete(task.key);
        this.cachedSerializedBytes = null;
        this.schedulePersist();

        resolvedXml = cleaned;
        this.inFlight.delete(task.key);

        if (xmlChanged || !task.isBackgroundRevalidate) {
          this.emitChange();
        }
        task.resolve(resolvedXml);
        return;
      }

      this.handleTaskFailure(task);
      task.resolve(null);
    } catch {
      if (this.clearEpoch !== startClearEpoch) {
        task.resolve(null);
        return;
      }
      this.handleTaskFailure(task);
      task.resolve(null);
    }
  }

  private handleTaskFailure(task: QueuedFetchTask): void {
    const nowMs = this.now();
    this.inFlight.delete(task.key);

    if (task.isBackgroundRevalidate && this.entries.has(task.key)) {
      // Preserve existing stale SVG so the UI never flashes or degrades on transient refresh error
      this.staleRefreshCooldownUntil.set(task.key, nowMs + this.staleRefreshCooldownMs);
      return;
    }

    this.failureUntil.set(task.key, nowMs + this.negativeTtlMs);
    this.scheduleExpiry();
    this.emitChange();
  }

  // A mounted subscriber needs a notification even when no other request completes.
  private scheduleExpiry(): void {
    if (this.expiryTimer !== null || !this.failureUntil.size) return;
    const next = Math.min(...this.failureUntil.values());
    this.expiryTimer = setTimeout(() => {
      this.expiryTimer = null;
      const now = this.now();
      for (const [key, until] of this.failureUntil) {
        if (until <= now) this.failureUntil.delete(key);
      }
      this.emitChange();
      this.scheduleExpiry();
    }, Math.max(0, next - this.now()));
    (this.expiryTimer as {unref?: () => void}).unref?.();
  }

  private schedulePersist(): void {
    if (!this.storage) return;
    this.persistDirty = true;

    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }

    if (this.persistDebounceMs === 0) {
      void this.flushPersistence();
      return;
    }

    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.flushPersistence();
    }, this.persistDebounceMs);
  }

  public async flushPersistence(): Promise<void> {
    if (!this.storage) return;
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (!this.persistDirty && !this.persistInFlight) return;

    if (this.persistInFlight) {
      await this.persistInFlight;
      if (!this.persistDirty) return;
    }

    const writeLoop = async () => {
      while (this.persistDirty) {
        this.persistDirty = false;
        if (this.entries.size === 0 && this.storage?.remove) {
          this.cachedSerializedBytes = 0;
          try {
            await this.storage.remove();
          } catch {
            // Non-fatal remove failure
          }
          continue;
        }
        const serialized = serializeBadgeCacheEntries(this.entries, this.maxEntries);
        this.cachedSerializedBytes =
          this.entries.size === 0 ? 0 : estimateUtf8ByteLength(serialized);
        try {
          await this.storage!.write(serialized);
        } catch {
          // Non-fatal persistence failure; keep in-memory cache intact
        }
      }
    };

    const run = writeLoop().finally(() => {
      if (this.persistInFlight === run) {
        this.persistInFlight = null;
      }
    });
    this.persistInFlight = run;
    await run;
  }
}
