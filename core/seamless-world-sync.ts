import type {RoomMap2Data} from './room-map2.ts';
import {normalizeBadgeServerUrl} from './badge-cache.ts';
import type {RoomDprCap} from './room-render-policy.ts';
import {isValidRoomName} from './screeps-routing.ts';
import {
  resolveWorldMapLod,
  WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX,
  type SeamlessDisplayMode,
  type SeamlessUpdateWorldDataPayload,
  type SeamlessWorldOutboundMessage,
} from './seamless-map.ts';
import {
  classifyRoomSector,
  parseRoomName,
  type VisibleRoomCell,
  type VisibleRoomWindow,
  type WorldBounds,
} from './world-coords.ts';
import {
  buildOfficialMapTileUrl,
  normalizeMapTileBaseUrl,
  OFFICIAL_MAP_TILE_CDN_BASE,
  type MapRoomStat,
  type MapRoomUser,
  type WorldMapHighlightMode,
  type WorldMapUnitsColorMode,
} from './world-map.ts';

export type WorldAuthMode = 'live' | 'demo' | 'unauthenticated';

export interface SeamlessWorldSyncState {
  serverUrl?: string | null;
  authMode?: WorldAuthMode;
  shard: string;
  bounds: WorldBounds;
  displayMode: SeamlessDisplayMode;
  shardClock?: import('./world-map-stats.ts').ShardClock | null;
  compactStyle?: import('./format.ts').CompactNumberStyle;
  statsMax: Partial<Record<string, number>>;
  selectedRoomName: string | null;
  currentUserId: string | null;
  tileBaseUrl: string | null;
  managedTileCache?: boolean;
  tileCacheResetRevision?: number;
  isDark: boolean;
  showDecorations?: boolean;
  showPlayerUnits?: boolean;
  unitsColorMode?: WorldMapUnitsColorMode;
  showMapVisuals?: boolean;
  showZones?: boolean;
  highlightMode?: WorldMapHighlightMode;
  highlightClaimableRooms?: boolean;
  mapVisual?: string | null;
  maxDpr?: RoomDprCap;
  roomsByKey: Record<string, MapRoomStat>;
  usersById: Record<string, MapRoomUser>;
  terrainsByKey: Record<string, string>;
  roomMap2ByKey: Record<string, RoomMap2Data>;
  badgesByUsername: Record<string, string>;
  tileDataUrisByKey?: Record<string, string>;
}

export interface LiveRoomSessionSyncParams {
  isScreenFocused: boolean;
  focusedLiveRoom: string | null | undefined;
  shard: string | null | undefined;
  authMode: WorldAuthMode;
}

export interface LiveRoomSessionSyncDecision {
  shouldOpen: boolean;
  roomName: string | null;
  shard: string;
  reason: 'active' | 'unfocused' | 'unauthenticated' | 'no_focused_room' | 'invalid_room';
}

export type SeamlessBootStage =
  | 'loading_html'
  | 'waiting_focus'
  | 'mounting_webview'
  | 'loading_document'
  | 'waiting_ready'
  | 'waiting_world_ready'
  | 'ready';

export type SeamlessBootStageEvent =
  | 'html_loaded_unfocused'
  | 'mount_webview'
  | 'load_start'
  | 'load_end'
  | 'bridge_ready'
  | 'world_ready';

export interface SeamlessWebViewBootParams {
  isScreenFocused: boolean;
  hasBeenFocusedOnce: boolean;
  hasPreparedHtml: boolean;
  worldReady: boolean;
  hasEngineError: boolean;
}

export interface SeamlessWebViewBootState {
  shouldPreloadHtml: boolean;
  shouldMountWebView: boolean;
  shouldRenderWebView: boolean;
  shouldRunTimeoutGuard: boolean;
}

const SEAMLESS_BOOT_STAGE_RANK: Record<SeamlessBootStage, number> = {
  loading_html: 0,
  waiting_focus: 1,
  mounting_webview: 2,
  loading_document: 3,
  waiting_ready: 4,
  waiting_world_ready: 5,
  ready: 6,
};

/**
 * Pure boot-lifecycle decision for SeamlessWorldWebView:
 * - Always allows preloading the offline HTML bundle in the background for zero disk latency on tab switch.
 * - Defers mounting `<WebView>` until the World screen has been focused at least once (iOS WKWebView skips
 *   loading while detached from a window), and keeps it mounted permanently once activated.
 * - Runs the startup timeout guard only while foregrounded, mounted, HTML is prepared, and not yet ready/errored.
 */
export function resolveSeamlessWebViewBootState(
  params: SeamlessWebViewBootParams,
): SeamlessWebViewBootState {
  const shouldMountWebView = params.hasBeenFocusedOnce || params.isScreenFocused;
  const shouldRenderWebView =
    !params.hasEngineError && params.hasPreparedHtml && shouldMountWebView;
  const shouldRunTimeoutGuard =
    !params.hasEngineError &&
    !params.worldReady &&
    shouldMountWebView &&
    params.hasPreparedHtml &&
    params.isScreenFocused;

  return {
    shouldPreloadHtml: true,
    shouldMountWebView,
    shouldRenderWebView,
    shouldRunTimeoutGuard,
  };
}

/**
 * Monotonically advances the WebView boot stage so out-of-order native callbacks
 * (e.g. a late `onLoadEnd` arriving after the JS bridge `ready` event) never regress the stage.
 */
export function advanceSeamlessBootStage(
  current: SeamlessBootStage,
  event: SeamlessBootStageEvent,
): SeamlessBootStage {
  let target: SeamlessBootStage;
  switch (event) {
    case 'html_loaded_unfocused':
      target = 'waiting_focus';
      break;
    case 'mount_webview':
      target = 'mounting_webview';
      break;
    case 'load_start':
      target = 'loading_document';
      break;
    case 'load_end':
      target = 'waiting_ready';
      break;
    case 'bridge_ready':
      target = 'waiting_world_ready';
      break;
    case 'world_ready':
      target = 'ready';
      break;
  }

  return SEAMLESS_BOOT_STAGE_RANK[target] > SEAMLESS_BOOT_STAGE_RANK[current] ? target : current;
}

/**
 * Resolves the PNG tile base URL for the WebView world renderer.
 * - When `customMapTileBaseUrl` (from `/api/version` `map-url-replace`) is valid, returns
 *   `${cleanBaseUrl}/${encodeURIComponent(cleanShard)}` (so seasonal and custom servers use
 *   their dynamic tile host without duplicating shard segments).
 * - For official main server shards (`shard0..shard3`, `shardX`) without custom override,
 *   returns `OFFICIAL_MAP_TILE_CDN_BASE`.
 * - For seasonal server (`shardSeason`) without `customMapTileBaseUrl`, PTR, private servers
 *   without `map-url-replace`, or non-live modes, returns `null`.
 */
export function resolveOfficialTileBaseUrl(
  serverUrl: string | null | undefined,
  mode: WorldAuthMode,
  shard: string | null | undefined,
  customMapTileBaseUrl?: string | null,
): string | null {
  if (mode !== 'live') return null;
  const cleanShard = typeof shard === 'string' ? shard.trim() : '';
  if (!cleanShard) return null;
  const sampleUrl = buildOfficialMapTileUrl(serverUrl, cleanShard, 'W0N0', customMapTileBaseUrl);
  if (sampleUrl === null) return null;
  const cleanCustomBase = normalizeMapTileBaseUrl(customMapTileBaseUrl);
  if (cleanCustomBase) {
    const encodedShard = encodeURIComponent(cleanShard);
    if (cleanCustomBase.endsWith(`/${encodedShard}`)) {
      return cleanCustomBase;
    }
    return `${cleanCustomBase}/${encodedShard}`;
  }
  return OFFICIAL_MAP_TILE_CDN_BASE;
}

function normalizeShardName(shard: string | null | undefined): string {
  return typeof shard === 'string' ? shard.trim() : '';
}

function normalizeRoomNameOrNull(roomName: string | null | undefined): string | null {
  if (typeof roomName !== 'string') return null;
  const clean = roomName.trim().toUpperCase();
  return clean ? clean : null;
}

function boundsEqual(a: WorldBounds, b: WorldBounds): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.minWx === b.minWx &&
    a.maxWx === b.maxWx &&
    a.minWy === b.minWy &&
    a.maxWy === b.maxWy
  );
}

function statsMaxEqual(
  a: Partial<Record<string, number>>,
  b: Partial<Record<string, number>>,
): boolean {
  if (a === b) return true;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysB) {
    if (!Object.prototype.hasOwnProperty.call(a, key)) return false;
    if (a[key] !== b[key]) return false;
  }
  return true;
}

function extractRoomNameForShard(rawKey: string, cleanShard: string): string | null {
  const sepIdx = rawKey.indexOf(':');
  if (sepIdx < 0) {
    return null;
  }
  const keyShard = rawKey.slice(0, sepIdx).trim();
  if (keyShard !== cleanShard) {
    return null;
  }
  const cleanRoom = rawKey.slice(sepIdx + 1).trim().toUpperCase();
  if (!cleanRoom || !isValidRoomName(cleanRoom)) {
    return null;
  }
  return cleanRoom;
}

function indexShardRecord<T>(
  record: Record<string, T> | null | undefined,
  cleanShard: string,
  validate?: (value: T) => boolean,
): Record<string, T> {
  const out: Record<string, T> = {};
  if (!record || typeof record !== 'object') return out;
  for (const [rawKey, value] of Object.entries(record)) {
    if (value === undefined || value === null) continue;
    if (validate && !validate(value)) continue;
    const roomName = extractRoomNameForShard(rawKey, cleanShard);
    if (!roomName) continue;
    out[roomName] = value;
  }
  return out;
}

function diffShardRecord<T>(
  prevRecord: Record<string, T> | null | undefined,
  nextRecord: Record<string, T> | null | undefined,
  cleanShard: string,
  fullEmit: boolean,
  validate?: (value: T) => boolean,
): Record<string, T> | undefined {
  if (!nextRecord || typeof nextRecord !== 'object') return undefined;
  if (!fullEmit && prevRecord === nextRecord) return undefined;

  if (fullEmit) {
    const all = indexShardRecord(nextRecord, cleanShard, validate);
    return Object.keys(all).length > 0 ? all : undefined;
  }

  const prevIndexed = indexShardRecord(prevRecord, cleanShard, validate);
  const delta: Record<string, T> = {};
  let changedCount = 0;

  for (const [rawKey, value] of Object.entries(nextRecord)) {
    if (value === undefined || value === null) continue;
    if (validate && !validate(value)) continue;
    const roomName = extractRoomNameForShard(rawKey, cleanShard);
    if (!roomName) continue;
    if (prevIndexed[roomName] !== value) {
      delta[roomName] = value;
      changedCount += 1;
    }
  }

  return changedCount > 0 ? delta : undefined;
}

function diffUsersRecord(
  prevUsers: Record<string, MapRoomUser> | null | undefined,
  nextUsers: Record<string, MapRoomUser> | null | undefined,
  fullEmit: boolean,
): Record<string, MapRoomUser> | undefined {
  if (!nextUsers || typeof nextUsers !== 'object') return undefined;
  if (!fullEmit && prevUsers === nextUsers) return undefined;

  const delta: Record<string, MapRoomUser> = {};
  let changedCount = 0;

  for (const [uid, user] of Object.entries(nextUsers)) {
    if (!uid || !user || typeof user !== 'object') continue;
    if (fullEmit || !prevUsers || prevUsers[uid] !== user) {
      delta[uid] = user;
      changedCount += 1;
    }
  }

  return changedCount > 0 ? delta : undefined;
}

function diffBadgesRecord(
  prevBadges: Record<string, string> | null | undefined,
  nextBadges: Record<string, string> | null | undefined,
  fullEmit: boolean,
): Record<string, string> | undefined {
  if (!nextBadges || typeof nextBadges !== 'object') return undefined;
  if (!fullEmit && prevBadges === nextBadges) return undefined;

  const delta: Record<string, string> = {};
  let changedCount = 0;

  for (const [rawUsername, uri] of Object.entries(nextBadges)) {
    const username = rawUsername.trim();
    if (!username || typeof uri !== 'string' || !uri.startsWith('data:image/')) continue;
    if (fullEmit || !prevBadges || prevBadges[rawUsername] !== uri) {
      delta[username] = uri;
      changedCount += 1;
    }
  }

  return changedCount > 0 ? delta : undefined;
}

function isValidEncodedTerrain(value: string): boolean {
  return typeof value === 'string' && value.length === 2500;
}

/**
 * Computes a minimal incremental `updateWorldData` payload from RN state to WebView.
 *
 * - Converts `shard:roomName` keys in `roomsByKey`, `terrainsByKey`, and `roomMap2ByKey`
 *   to uppercase `roomName` keys matching `WorldMapRenderer.applyWorldData`.
 * - Sets `resetShardData: true` whenever `shard` changes and emits all data for the new shard.
 * - Never re-emits unchanged keys; returns `null` when nothing materially changed.
 */
export function computeWorldDataDelta(
  prevSnapshot: SeamlessWorldSyncState | null,
  nextState: SeamlessWorldSyncState,
): SeamlessUpdateWorldDataPayload | null {
  const nextShard = normalizeShardName(nextState.shard);
  const prevShard = prevSnapshot ? normalizeShardName(prevSnapshot.shard) : null;
  const nextServerUrl = normalizeBadgeServerUrl(nextState.serverUrl);
  const prevServerUrl = prevSnapshot ? normalizeBadgeServerUrl(prevSnapshot.serverUrl) : '';
  const isInitial = prevSnapshot === null;
  const serverUrlChanged =
    !isInitial && Boolean(prevServerUrl || nextServerUrl) && prevServerUrl !== nextServerUrl;
  const authModeChanged =
    !isInitial &&
    prevSnapshot.authMode !== nextState.authMode &&
    (prevSnapshot.authMode !== undefined || nextState.authMode !== undefined);
  const serverChanged = serverUrlChanged || authModeChanged;
  const shardChanged = !isInitial && (prevShard !== nextShard || serverChanged);
  const fullShardEmit = isInitial || shardChanged;
  const fullServerEmit = isInitial || serverChanged;

  const payload: SeamlessUpdateWorldDataPayload = {};
  let hasChanges = false;

  if (fullServerEmit) {
    if (nextState.serverUrl !== undefined || serverChanged) {
      payload.serverUrl = nextServerUrl;
      hasChanges = true;
    }
    if (nextState.authMode !== undefined) {
      payload.authMode = nextState.authMode;
      hasChanges = true;
    }
  }

  if (serverChanged) {
    payload.resetServerData = true;
    hasChanges = true;
  }

  if (isInitial || shardChanged) {
    payload.shard = nextShard;
    hasChanges = true;
  }

  if (shardChanged) {
    payload.resetShardData = true;
    hasChanges = true;
  }

  if (isInitial || !boundsEqual(prevSnapshot.bounds, nextState.bounds)) {
    payload.bounds = {...nextState.bounds};
    hasChanges = true;
  }

  const prevClock = prevSnapshot?.shardClock ?? null;
  const nextClock = nextState.shardClock ?? null;
  const clockChanged =
    prevClock?.tick !== nextClock?.tick ||
    prevClock?.tickMs !== nextClock?.tickMs ||
    prevClock?.sampledAt !== nextClock?.sampledAt ||
    Boolean(prevClock) !== Boolean(nextClock);
  if ((isInitial && nextClock !== null) || (!isInitial && clockChanged)) {
    payload.shardClock = nextClock;
    hasChanges = true;
  }
  if (nextState.compactStyle && (isInitial || prevSnapshot.compactStyle !== nextState.compactStyle)) {
    payload.compactStyle = nextState.compactStyle;
    hasChanges = true;
  }
  if (isInitial || prevSnapshot.displayMode !== nextState.displayMode) {
    payload.displayMode = nextState.displayMode;
    hasChanges = true;
  }

  const nextSelected = normalizeRoomNameOrNull(nextState.selectedRoomName);
  const prevSelected = prevSnapshot
    ? normalizeRoomNameOrNull(prevSnapshot.selectedRoomName)
    : undefined;
  if (isInitial || prevSelected !== nextSelected) {
    payload.selectedRoomName = nextSelected;
    hasChanges = true;
  }

  const nextUserId = nextState.currentUserId ?? null;
  const prevUserId = prevSnapshot ? (prevSnapshot.currentUserId ?? null) : undefined;
  if (isInitial || prevUserId !== nextUserId) {
    payload.currentUserId = nextUserId;
    hasChanges = true;
  }

  if (isInitial || prevSnapshot.tileBaseUrl !== nextState.tileBaseUrl) {
    payload.tileBaseUrl = nextState.tileBaseUrl;
    hasChanges = true;
  }

  if (isInitial || prevSnapshot.isDark !== nextState.isDark) {
    payload.isDark = nextState.isDark;
    hasChanges = true;
  }

  const preferenceFields = [
    'showDecorations',
    'showPlayerUnits',
    'unitsColorMode',
    'showMapVisuals',
    'showZones',
    'highlightMode',
    'highlightClaimableRooms',
    'maxDpr',
  ] as const;
  for (const key of preferenceFields) {
    const val = nextState[key];
    if (val !== undefined && (isInitial || prevSnapshot[key] !== val)) {
      (payload as Record<string, unknown>)[key] = val;
      hasChanges = true;
    }
  }

  const nextMapVisual = nextState.mapVisual ?? null;
  const prevMapVisual = prevSnapshot ? (prevSnapshot.mapVisual ?? null) : null;
  if (
    (nextState.mapVisual !== undefined && isInitial && nextMapVisual !== null) ||
    (shardChanged && nextMapVisual !== null) ||
    (!isInitial && prevMapVisual !== nextMapVisual)
  ) {
    payload.mapVisual = nextMapVisual;
    hasChanges = true;
  }

  const nextStatsMax = nextState.statsMax ?? {};
  if (
    (fullShardEmit && Object.keys(nextStatsMax).length > 0) ||
    (!isInitial && !statsMaxEqual(prevSnapshot.statsMax ?? {}, nextStatsMax))
  ) {
    payload.statsMax = {...nextStatsMax};
    hasChanges = true;
  }

  const roomsDelta = diffShardRecord(
    prevSnapshot?.roomsByKey,
    nextState.roomsByKey,
    nextShard,
    fullShardEmit,
  );
  if (roomsDelta) {
    payload.rooms = roomsDelta;
    hasChanges = true;
  }

  const terrainsDelta = diffShardRecord(
    prevSnapshot?.terrainsByKey,
    nextState.terrainsByKey,
    nextShard,
    fullShardEmit,
    isValidEncodedTerrain,
  );
  if (terrainsDelta) {
    payload.terrains = terrainsDelta;
    hasChanges = true;
  }

  const roomMap2Delta = diffShardRecord(
    prevSnapshot?.roomMap2ByKey,
    nextState.roomMap2ByKey,
    nextShard,
    fullShardEmit,
  );
  if (roomMap2Delta) {
    payload.roomMap2 = roomMap2Delta;
    hasChanges = true;
  }

  // Users & badges persist across same-server shard switches, but reset when serverUrl/authMode changes.
  const usersDelta = diffUsersRecord(prevSnapshot?.usersById, nextState.usersById, fullServerEmit);
  if (usersDelta) {
    payload.users = usersDelta;
    hasChanges = true;
  }

  const badgesDelta = diffBadgesRecord(
    prevSnapshot?.badgesByUsername,
    nextState.badgesByUsername,
    fullServerEmit,
  );
  if (badgesDelta) {
    payload.badges = badgesDelta;
    hasChanges = true;
  }

  if (
    nextState.managedTileCache !== undefined &&
    (isInitial || prevSnapshot?.managedTileCache !== nextState.managedTileCache)
  ) {
    payload.managedTileCache = Boolean(nextState.managedTileCache);
    hasChanges = true;
  }

  const prevTileKeysCount = prevSnapshot?.tileDataUrisByKey
    ? Object.keys(prevSnapshot.tileDataUrisByKey).length
    : 0;
  const nextTileKeysCount = nextState.tileDataUrisByKey
    ? Object.keys(nextState.tileDataUrisByKey).length
    : 0;
  const tileResetTriggered =
    !isInitial &&
    !shardChanged &&
    ((nextState.tileCacheResetRevision !== undefined &&
      prevSnapshot?.tileCacheResetRevision !== nextState.tileCacheResetRevision) ||
      (prevTileKeysCount > 0 && nextTileKeysCount === 0));

  if (tileResetTriggered) {
    payload.resetTileCache = true;
    hasChanges = true;
  }

  const tileDataUrisDelta = diffShardRecord(
    prevSnapshot?.tileDataUrisByKey,
    nextState.tileDataUrisByKey,
    nextShard,
    fullShardEmit || tileResetTriggered,
    val => typeof val === 'string' && val.startsWith('data:image/'),
  );
  if (tileDataUrisDelta) {
    payload.tileDataUris = tileDataUrisDelta;
    hasChanges = true;
  }

  return hasChanges ? payload : null;
}

/**
 * Decides whether the world screen should keep a live room WebSocket open for the focused room.
 * Automatically pauses/closes when navigating away from the World tab and restores when returning.
 */
export function shouldSyncLiveRoomSession(
  params: LiveRoomSessionSyncParams,
): LiveRoomSessionSyncDecision {
  const cleanShard = normalizeShardName(params.shard);

  if (!params.isScreenFocused) {
    return {shouldOpen: false, roomName: null, shard: cleanShard, reason: 'unfocused'};
  }

  if (params.authMode === 'unauthenticated') {
    return {shouldOpen: false, roomName: null, shard: cleanShard, reason: 'unauthenticated'};
  }

  const cleanRoom = normalizeRoomNameOrNull(params.focusedLiveRoom);
  if (!cleanRoom) {
    return {shouldOpen: false, roomName: null, shard: cleanShard, reason: 'no_focused_room'};
  }

  if (!isValidRoomName(cleanRoom)) {
    return {shouldOpen: false, roomName: null, shard: cleanShard, reason: 'invalid_room'};
  }

  return {
    shouldOpen: true,
    roomName: cleanRoom,
    shard: cleanShard,
    reason: 'active',
  };
}

export type VisibleWindowChangedMessage = Extract<
  SeamlessWorldOutboundMessage,
  {type: 'visibleWindowChanged'}
>;

/**
 * Converts a WebView `visibleWindowChanged` message into the RN `VisibleRoomWindow` structure
 * expected by `world.tsx` (including classified `cells`).
 */
export function buildVisibleRoomWindowFromMessage(
  msg: VisibleWindowChangedMessage,
): VisibleRoomWindow {
  const cells: VisibleRoomCell[] = [];
  const rooms: string[] = [];

  for (const rawRoom of msg.rooms) {
    const parsed = parseRoomName(rawRoom);
    if (!parsed) continue;
    rooms.push(parsed.roomName);
    cells.push({
      wx: parsed.wx,
      wy: parsed.wy,
      roomName: parsed.roomName,
      sectorKind: classifyRoomSector(parsed.wx, parsed.wy),
    });
  }

  return {
    startWx: msg.startWx,
    endWx: msg.endWx,
    startWy: msg.startWy,
    endWy: msg.endWy,
    cols: msg.cols,
    rows: msg.rows,
    rooms,
    cells,
    lod: msg.lod,
    cellPx: msg.cellPx,
    ...(typeof msg.wantTerrainTiles === 'boolean'
      ? {wantTerrainTiles: msg.wantTerrainTiles}
      : {}),
  };
}

export const FALLBACK_TERRAIN_BATCH_CONCURRENCY = 5;
export const FALLBACK_TERRAIN_RETRY_COOLDOWN_MS = 15_000;

export type ViewportTileLod = 'terrain' | 'overview';

type ViewportTileLodInput = Pick<
  VisibleRoomWindow,
  'rooms' | 'cols' | 'rows' | 'lod' | 'cellPx' | 'wantTerrainTiles'
>;

/**
 * Resolves the binary terrain/tile LOD for a visible world window.
 * Uses the renderer-supplied `wantTerrainTiles` flag as the single source of truth when present,
 * falling back to the overscan-based `resolveWorldMapLod` estimate for legacy messages.
 */
export function resolveViewportTileLod(win: ViewportTileLodInput): ViewportTileLod {
  if (!win.rooms || win.rooms.length === 0) return 'overview';
  if (typeof win.wantTerrainTiles === 'boolean') {
    return win.wantTerrainTiles ? 'terrain' : 'overview';
  }
  const effectiveCellPx =
    typeof win.cellPx === 'number' && Number.isFinite(win.cellPx) && win.cellPx > 0
      ? win.cellPx
      : win.lod === 'overview'
        ? WORLD_OVERVIEW_TERRAIN_THRESHOLD_PX - 1
        : 60;
  // Visible window includes 1-room overscan around each edge; approximate on-screen rooms
  const approxCols = win.cols > 2 ? win.cols - 2 : Math.max(1, win.cols);
  const approxRows = win.rows > 2 ? win.rows - 2 : Math.max(1, win.rows);
  const approxVisibleCount = Math.min(win.rooms.length, approxCols * approxRows);
  return resolveWorldMapLod(effectiveCellPx, approxVisibleCount).isOverview
    ? 'overview'
    : 'terrain';
}

/**
 * Decides whether a visible world window is in a terrain-displaying LOD (non-overview)
 * and should trigger PNG map tile prefetch, progress reporting, or retry monitoring.
 */
export function shouldFetchViewportMapTiles(win: ViewportTileLodInput): boolean {
  return resolveViewportTileLod(win) === 'terrain';
}

/**
 * Decides whether a visible world window is in a terrain-displaying LOD (non-overview)
 * and should trigger fallback terrain loading on servers without static PNG tiles.
 */
export function shouldFetchViewportFallbackTerrains(win: ViewportTileLodInput): boolean {
  return shouldFetchViewportMapTiles(win);
}

export interface SelectFallbackTerrainBatchParams {
  shard: string;
  forcedRooms: readonly string[];
  viewportRooms: readonly string[];
  roomsByKey: Record<string, Pick<MapRoomStat, 'status'> | undefined>;
  terrainsByKey: Record<string, string | undefined>;
  inFlightKeys: ReadonlySet<string>;
  failedKeys?: ReadonlySet<string>;
  failedRetryAtByKey?: ReadonlyMap<string, number>;
  nowMs?: number;
  batchLimit?: number;
  batchSize?: number;
}

export interface FallbackTerrainBatchSelection {
  batch: string[];
  remainingCount: number;
  nextRetryInMs: number | null;
}

/**
 * Selects the next batch of rooms that still need fallback terrain fetched:
 * 1. Explicit forced rooms (e.g. from tileImageError) take top priority.
 * 2. Remaining viewport rooms are ordered from viewport center outward.
 * Closed, out-of-borders, already-cached, in-flight, and cooling-down failed rooms are skipped.
 */
export function selectNextFallbackTerrainBatch(
  params: SelectFallbackTerrainBatchParams,
): FallbackTerrainBatchSelection {
  const {
    shard,
    forcedRooms,
    viewportRooms,
    roomsByKey,
    terrainsByKey,
    inFlightKeys,
    failedKeys,
    failedRetryAtByKey,
  } = params;
  const nowMs = params.nowMs ?? Date.now();
  const batchSize = Math.max(
    1,
    Math.floor(params.batchLimit ?? params.batchSize ?? FALLBACK_TERRAIN_BATCH_CONCURRENCY),
  );

  const selected: string[] = [];
  const seen = new Set<string>();
  let earliestRetryAt = Number.POSITIVE_INFINITY;

  const isEligible = (roomName: string): boolean => {
    const key = `${shard}:${roomName}`;
    if (terrainsByKey[key]) return false;
    if (inFlightKeys.has(key)) return false;
    const stat = roomsByKey[key];
    if (stat?.status === 'closed' || stat?.status === 'out of borders') return false;
    if (failedKeys?.has(key)) return false;
    const retryAt = failedRetryAtByKey?.get(key);
    if (retryAt !== undefined && retryAt > nowMs) {
      if (retryAt < earliestRetryAt) {
        earliestRetryAt = retryAt;
      }
      return false;
    }
    return true;
  };

  for (const raw of forcedRooms) {
    const parsed = parseRoomName(raw);
    if (!parsed || seen.has(parsed.roomName)) continue;
    seen.add(parsed.roomName);
    if (isEligible(parsed.roomName)) {
      selected.push(parsed.roomName);
    }
  }

  const parsedViewport: Array<{roomName: string; wx: number; wy: number}> = [];
  let vpSumX = 0;
  let vpSumY = 0;
  let vpCount = 0;
  for (const raw of viewportRooms) {
    const parsed = parseRoomName(raw);
    if (!parsed) continue;
    vpSumX += parsed.wx;
    vpSumY += parsed.wy;
    vpCount += 1;
    if (seen.has(parsed.roomName)) continue;
    seen.add(parsed.roomName);
    if (isEligible(parsed.roomName)) {
      parsedViewport.push({roomName: parsed.roomName, wx: parsed.wx, wy: parsed.wy});
    }
  }

  if (parsedViewport.length > 0) {
    const cx = vpCount > 0 ? vpSumX / vpCount : 0;
    const cy = vpCount > 0 ? vpSumY / vpCount : 0;

    parsedViewport.sort((a, b) => {
      const da = (a.wx - cx) * (a.wx - cx) + (a.wy - cy) * (a.wy - cy);
      const db = (b.wx - cx) * (b.wx - cx) + (b.wy - cy) * (b.wy - cy);
      return da - db;
    });

    for (const item of parsedViewport) {
      selected.push(item.roomName);
    }
  }

  const batch = selected.slice(0, batchSize);
  const remainingCount = Math.max(0, selected.length - batch.length);
  const nextRetryInMs =
    earliestRetryAt < Number.POSITIVE_INFINITY ? Math.max(1, earliestRetryAt - nowMs) : null;
  return {batch, remainingCount, nextRetryInMs};
}

/**
 * Selects visible rooms that have a world-visible landscape skin (`floor` or `wall`)
 * and still lack local 2500-char terrain encoding so the renderer can draw skinned terrain
 * instead of the unskinned static CloudFront PNG tile.
 */
export function selectSkinnedRoomsNeedingTerrain(params: {
  shard: string;
  rooms: readonly string[];
  roomsByKey: Record<string, Pick<MapRoomStat, 'status' | 'skin'> | undefined>;
  terrainsByKey: Record<string, string | undefined>;
  showDecorations: boolean;
}): string[] {
  if (!params.showDecorations || params.rooms.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of params.rooms) {
    const parsed = parseRoomName(raw);
    if (!parsed || seen.has(parsed.roomName)) continue;
    seen.add(parsed.roomName);
    const key = `${params.shard}:${parsed.roomName}`;
    const existingTerrain = params.terrainsByKey[key];
    if (typeof existingTerrain === 'string' && existingTerrain.length === 2500) continue;
    const stat = params.roomsByKey[key];
    if (!stat || stat.status === 'closed' || stat.status === 'out of borders') continue;
    if (stat.skin?.floor || stat.skin?.wall) {
      out.push(parsed.roomName);
    }
  }
  return out;
}
