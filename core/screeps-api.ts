import {isAccountMarketResource, isIntershardOrderGroup, normalizeCreditPrice} from './market.ts';
import type {Colors, Flag, Site} from './room-tools.ts';
import {budgetFor} from './api-budget.ts';
import {sanitizeSvgXml, type OfficialBadgeParams} from './badge.ts';
import {t} from './i18n/index.ts';
import {
  buildQueryTokenUrl,
  parseQueryTokenResponse,
  parseRateLimitHeaders,
  type QueryTokenStatus,
  type RateLimitSnapshot,
} from './rate-limit.ts';
import {
  buildRoomHistoryUrl,
  type ScreepsHistoryChunk,
} from './room-history.ts';
import type {RawRoomDecorationItem} from './room-decorations.ts';
import {inferServerPreset, resolveApiRoot} from './screeps-routing.ts';
import {
  recoverSessionToken,
  reportSessionTokenRotation,
  resolveSessionToken,
} from './screeps-token-session.ts';
import {normalizeSppSegmentNumber} from './spp-panel.ts';
import type {MapStatName} from './world-map.ts';
import {normalizeMapTileBaseUrl} from './world-map.ts';

export type FetchLike = typeof globalThis.fetch;

export interface ApiRateLimitEvent {
  serverUrl: string;
  endpoint: string;
  method: 'GET' | 'POST';
  status: number;
  rateLimit: RateLimitSnapshot;
  nowMs: number;
}

export type ApiRateLimitObserver = (
  event: ApiRateLimitEvent,
  matchesToken: (token: string | null) => boolean,
) => void;

const rateLimitObservers = new Set<ApiRateLimitObserver>();

export function registerApiRateLimitObserver(observer: ApiRateLimitObserver): () => void {
  rateLimitObservers.add(observer);
  return () => {
    rateLimitObservers.delete(observer);
  };
}

function emitApiRateLimitEvent(token: string | undefined, event: ApiRateLimitEvent): void {
  if (rateLimitObservers.size === 0) return;
  for (const observer of rateLimitObservers) {
    try {
      observer(event, candidate => candidate === token);
    } catch {
      // Never allow an observer failure to break API requests
    }
  }
}

async function readJsonOrTextResponse(
  response: Response,
): Promise<{data: Record<string, any>; rawText: string}> {
  if (typeof response.text === 'function') {
    const rawText = await response.text().catch(() => '');
    if (!rawText) {
      return {data: {}, rawText: ''};
    }
    try {
      const parsed = JSON.parse(rawText);
      return {
        data: parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : {},
        rawText,
      };
    } catch {
      return {data: {}, rawText};
    }
  }
  const data = (await response.json().catch(() => ({}))) as Record<string, any>;
  return {
    data: data && typeof data === 'object' ? data : {},
    rawText: '',
  };
}

export interface ScreepsApiClientOptions {
  serverUrl: string;
  token?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

export interface RequestOptions {
  signal?: AbortSignal;
  prefetch?: boolean;
  shard?: string;
  timeoutMs?: number;
}

export class ScreepsApiError extends Error {
  readonly status: number;
  readonly serverError?: string;
  readonly endpoint: string;
  readonly rateLimit: RateLimitSnapshot | null;

  constructor(
    status: number,
    endpoint: string,
    message: string,
    rateLimit: RateLimitSnapshot | null = null,
    serverError?: string,
  ) {
    super(message);
    this.name = 'ScreepsApiError';
    this.serverError = serverError;
    this.status = status;
    this.endpoint = endpoint;
    this.rateLimit = rateLimit;
  }
}

export interface ScreepsMeResponse {
  resources?: Record<string, number | undefined>;
  _id: string;
  username: string;
  gcl?: number;
  power?: number;
  money?: number;
  cpu?: number;
  badge?: OfficialBadgeParams | null;
  cpuShard?: Record<string, number>;
  cpuShardUpdatedTime?: number;
  powerExperimentations?: number;
  powerExperimentationTime?: number;
  [key: string]: unknown;
}

export interface ScreepsVersionFeature {
  name?: string;
  version?: number;
  mapUrl?: string;
  [key: string]: unknown;
}

export interface ScreepsVersionResponse {
  ok?: number;
  protocol?: number;
  useNativeAuth?: boolean;
  users?: number;
  serverData?: {
    shards?: string[];
    historyChunkSize?: number;
    customObjectTypes?: Record<string, unknown>;
    features?: ScreepsVersionFeature[];
    [key: string]: unknown;
  };
  packageVersion?: string;
  [key: string]: unknown;
}

/**
 * Extracts a validated dynamic map tile base URL from `/api/version` (`serverData.features`
 * `name === 'map-url-replace'`), stripping any trailing slash.
 * Returns `null` when absent or not a valid `http(s)://` URL.
 */
export function extractServerMapTileBaseUrl(versionPayload: unknown): string | null {
  if (!versionPayload || typeof versionPayload !== 'object') return null;
  const serverData = (versionPayload as Record<string, unknown>).serverData;
  if (!serverData || typeof serverData !== 'object') return null;
  const features = (serverData as Record<string, unknown>).features;
  if (!Array.isArray(features)) return null;

  for (const item of features) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (rec.name !== 'map-url-replace') continue;
    if (typeof rec.mapUrl !== 'string') continue;
    const trimmed = rec.mapUrl.trim();
    if (!/^https?:\/\//i.test(trimmed)) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      const clean = trimmed.replace(/\/+$/, '');
      if (clean) return clean;
    } catch {
      continue;
    }
  }
  return null;
}

export interface ServerMapScopeSnapshot {
  mapTileBaseUrl: string | null;
  seasonFeature?: string | null;
  mapScope?: string | null;
}

export interface ResolvedServerMapCapabilities {
  mapTileBaseUrl: string | null;
  seasonFeature: string | null;
  mapScope: string;
}

const SEASON_FEATURE_PATTERN = /^season\d+$/i;

/**
 * Extracts seasonal feature identifier (e.g. `season12`) strictly from
 * `serverData.features`. Main-server top-level `currentSeason` is intentionally
 * ignored so persistent shards (`shard0`..`shard3`) are not treated as seasonal resets.
 */
export function extractServerSeasonFeatureName(versionPayload: unknown): string | null {
  if (!versionPayload || typeof versionPayload !== 'object') return null;
  const serverData = (versionPayload as Record<string, unknown>).serverData;
  if (!serverData || typeof serverData !== 'object') return null;
  const features = (serverData as Record<string, unknown>).features;
  if (!Array.isArray(features)) return null;

  for (const item of features) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.name !== 'string') continue;
    const clean = rec.name.trim();
    if (SEASON_FEATURE_PATTERN.test(clean)) {
      return clean.toLowerCase();
    }
  }
  return null;
}

/**
 * Derives a deterministic map source scope key from normalized `mapTileBaseUrl`
 * and/or seasonal feature identifier.
 */
export function resolveServerMapScope(params: {
  mapTileBaseUrl?: string | null;
  seasonFeature?: string | null;
}): string {
  const cleanUrl = normalizeMapTileBaseUrl(params.mapTileBaseUrl);
  const cleanSeason =
    typeof params.seasonFeature === 'string' && params.seasonFeature.trim().length > 0
      ? params.seasonFeature.trim().toLowerCase()
      : null;
  if (cleanSeason && cleanUrl) {
    return `${cleanSeason}:${cleanUrl}`;
  }
  if (cleanUrl) {
    return cleanUrl;
  }
  if (cleanSeason) {
    return cleanSeason;
  }
  return 'official';
}

export function extractServerMapCapabilities(
  versionPayload: unknown,
): ResolvedServerMapCapabilities {
  const mapTileBaseUrl = normalizeMapTileBaseUrl(extractServerMapTileBaseUrl(versionPayload));
  const seasonFeature = extractServerSeasonFeatureName(versionPayload);
  const mapScope = resolveServerMapScope({mapTileBaseUrl, seasonFeature});
  return {mapTileBaseUrl, seasonFeature, mapScope};
}

/**
 * Returns `true` only when an existing persisted server entry had a known active map
 * source (`mapScope` or legacy `mapTileBaseUrl`) and the freshly fetched capabilities
 * switched to a different scope/URL. Fresh installs, cleared caches, and upgrade
 * migrations of legacy `{mapTileBaseUrl: null}` entries return `false`.
 */
export function hasServerMapScopeChanged(
  prev: ServerMapScopeSnapshot | null | undefined,
  next: ServerMapScopeSnapshot,
): boolean {
  if (!prev) return false;
  const prevExplicitScope =
    typeof prev.mapScope === 'string' && prev.mapScope.trim().length > 0
      ? prev.mapScope.trim()
      : null;
  if (prevExplicitScope) {
    const nextScope =
      typeof next.mapScope === 'string' && next.mapScope.trim().length > 0
        ? next.mapScope.trim()
        : resolveServerMapScope({
            mapTileBaseUrl: next.mapTileBaseUrl,
            seasonFeature: next.seasonFeature,
          });
    return prevExplicitScope !== nextScope;
  }

  // Legacy persisted records only had `{mapTileBaseUrl}`.
  const prevLegacyUrl = normalizeMapTileBaseUrl(prev.mapTileBaseUrl);
  if (!prevLegacyUrl) {
    return false;
  }
  const nextUrl = normalizeMapTileBaseUrl(next.mapTileBaseUrl);
  if (nextUrl) {
    return prevLegacyUrl !== nextUrl;
  }
  return Boolean(next.seasonFeature);
}

export interface ScreepsSignInResponse {
  ok?: number;
  token?: string;
  error?: string;
  [key: string]: unknown;
}

export interface ScreepsRoomTerrainResponse {
  ok?: number;
  terrain?: Array<{
    _id?: string;
    room?: string;
    terrain?: string;
    type?: string;
  }>;
  [key: string]: unknown;
}

export interface ScreepsRoomsTerrainBatchEntry {
  _id?: string;
  room?: string;
  terrain?: string;
  type?: string;
}

export interface ScreepsRoomsTerrainBatchResponse {
  ok?: number;
  rooms?: ScreepsRoomsTerrainBatchEntry[];
}

export interface ScreepsMemorySegmentResponse {
  ok?: number;
  data?: string | null;
  error?: string;
  [key: string]: unknown;
}

export interface ScreepsShardInfo {
  name: string;
  tick?: number;
  users?: number;
  [key: string]: unknown;
}

export interface ScreepsShardsInfoResponse {
  shards?: ScreepsShardInfo[];
}

export interface ScreepsUserRoomsResponse {
  shards?: Record<string, string[]>;
  rooms?: string[];
}

export interface ScreepsWorldStartRoomResponse {
  ok?: number;
  room?: string[] | string | null;
}

export interface ScreepsGameTimeResponse {
  time: number;
}

export interface ScreepsWorldSizeResponse {
  ok?: number;
  width: number;
  height: number;
}

export interface ScreepsMapStatsRoomRaw {
  safeMode?: boolean | number;
  isPowerEnabled?: boolean;
  powerEnabled?: boolean;
  power0?: number;
  status?: string;
  novice?: number;
  respawnArea?: number;
  openTime?: number;
  own?: {user: string; level: number} | null;
  sign?: {user?: string; text?: string; time?: number; datetime?: number | string | null} | null;
  minerals0?: {type: string; density?: number} | null;
  terminalNode?: {active?: boolean; hits?: number; hitsMax?: number} | null;
  [key: string]: unknown;
}

export interface ScreepsMapStatsResponse {
  ok?: number;
  stats?: Record<string, ScreepsMapStatsRoomRaw>;
  users?: Record<string, {_id?: string; username?: string; badge?: OfficialBadgeParams | null}>;
  statsMax?: number | Record<string, number>;
}

export interface ScreepsRoomOverviewResponse {
  owner?: {username?: string; badge?: unknown};
  totals?: Record<string, number>;
  stats?: Record<string, Array<{value: number; endTime: number}>>;
  [key: string]: unknown;
}

export interface ScreepsRoomObjectsResponse {
  ok?: number;
  accessDenied?: boolean;
  confirmedEmpty?: boolean;
  visible?: boolean;
  gameTime?: number;
  objects?: Array<Record<string, any>>;
  users?: Record<string, {_id?: string; username?: string}>;
}

export interface ScreepsRoomDecorationsResponse {
  ok?: number;
  decorations?: RawRoomDecorationItem[];
}

export interface ScreepsUserOverviewShardData {
  rooms?: string[];
  stats?: Record<string, Array<{endTime?: number; value?: number}> | unknown> | unknown;
  gametimes?: number[];
  [key: string]: unknown;
}

export interface ScreepsUserOverviewResponse {
  shards?: string[] | Record<string, ScreepsUserOverviewShardData>;
  totals?: Record<string, number>;
  gametimes?: number[];
  stats?: Record<string, unknown> | unknown[];
  rooms?: string[];
  statsMax?: number;
  [key: string]: unknown;
}

export interface ScreepsConsolePostResponse {
  ok?: number;
  [key: string]: unknown;
}

export interface ScreepsMarketOrderIndexItem {
  _id: string;
  count: number;
  resourceType?: string;
  avgPrice?: number;
  stddevPrice?: number;
  buying?: number;
  selling?: number;
}

export interface ScreepsMarketOrdersIndexResponse {
  ok?: number;
  list?: ScreepsMarketOrderIndexItem[];
}

export interface ScreepsMarketOrderRaw {
  _id: string;
  created?: number;
  createdTimestamp?: number;
  user?: string;
  active?: boolean;
  type: 'buy' | 'sell';
  amount?: number;
  remainingAmount: number;
  totalAmount?: number;
  resourceType?: string;
  price: number;
  roomName?: string;
  shard?: string;
}

export interface ScreepsMarketOrdersResponse {
  ok?: number;
  list?: ScreepsMarketOrderRaw[];
}

export interface ScreepsMarketStatRaw {
  _id?: string;
  resourceType?: string;
  date: string;
  transactions?: number;
  volume?: number;
  totalVolume?: number;
  avgPrice?: number;
  stddevPrice?: number;
}

export interface ScreepsMarketStatsResponse {
  ok?: number;
  stats?: ScreepsMarketStatRaw[];
  list?: ScreepsMarketStatRaw[];
}

export interface ScreepsMyMarketOrdersResponse {
  [key: string]: unknown;
  ok?: number;
  shards?: Record<string, ScreepsMarketOrderRaw[]>;
  list?: ScreepsMarketOrderRaw[];
}

export interface ScreepsMoneyHistoryItemRaw {
  _id: string;
  date: string;
  tick?: number;
  user?: string;
  shard?: string;
  type: string;
  balance: number;
  change: number;
  market?: {
    shard?: string;
    resourceType?: string;
    amount?: number;
    price?: number;
    roomName?: string;
    targetRoomName?: string;
    owner?: string;
    dealer?: string;
    orderId?: string;
    npc?: boolean;
    order?: {
      orderId?: string;
      shard?: string;
      type?: string;
      resourceType?: string;
      price?: number;
      totalAmount?: number;
      remainingAmount?: number;
      roomName?: string;
      [key: string]: unknown;
    };
    extendOrder?: {
      orderId?: string;
      addAmount?: number;
      [key: string]: unknown;
    };
    changeOrderPrice?: {
      orderId?: string;
      oldPrice?: number;
      newPrice?: number;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
}

export interface ScreepsMoneyHistoryResponse {
  ok?: number;
  page?: number;
  hasMore?: boolean;
  list?: ScreepsMoneyHistoryItemRaw[];
}

export type ScreepsLeaderboardMode = 'world' | 'power';

export interface ScreepsLeaderboardSeasonRaw {
  _id: string;
  name?: string;
  date?: string;
}

export interface ScreepsLeaderboardSeasonsResponse {
  ok?: number;
  seasons?: ScreepsLeaderboardSeasonRaw[];
}

export interface ScreepsLeaderboardEntryRaw {
  _id?: string;
  season?: string;
  user: string;
  username?: string;
  score: number;
  rank?: number;
}

export interface ScreepsLeaderboardUserMeta {
  _id: string;
  username: string;
  badge?: OfficialBadgeParams | null;
  gcl?: number;
  power?: number;
}

export interface ScreepsLeaderboardListResponse {
  ok?: number;
  list?: ScreepsLeaderboardEntryRaw[];
  count?: number;
  users?: Record<string, ScreepsLeaderboardUserMeta>;
}

export interface ScreepsLeaderboardFindResponse {
  ok?: number;
  _id?: string;
  season?: string;
  user?: string;
  score?: number;
  rank?: number;
  list?: ScreepsLeaderboardEntryRaw[];
}

export interface ScreepsScoreboardUserRaw extends Partial<ScreepsLeaderboardUserMeta> {
  user?: string;
  rank?: number;
  score?: number;
}

export interface ScreepsScoreboardListResponse {
  meta?: {length?: number};
  ok?: number;
  list?: ScreepsLeaderboardEntryRaw[];
  total?: number;
  count?: number;
  users?: ScreepsScoreboardUserRaw[] | Record<string, ScreepsLeaderboardUserMeta>;
}

export interface ScreepsUserFindResponse {
  ok?: number;
  user?: ScreepsLeaderboardUserMeta & {
    cpu?: number;
    active?: number;
    [key: string]: unknown;
  };
}

export interface ScreepsMessageRaw {
  _id: string;
  user?: string;
  respondent?: string;
  date: string;
  type: 'in' | 'out' | number;
  text: string;
  unread?: boolean;
}

export interface ScreepsMessageIndexItemRaw {
  _id: string;
  message: ScreepsMessageRaw;
}

export interface ScreepsMessageUserMeta {
  _id: string;
  username: string;
  badge?: OfficialBadgeParams | null;
}

export interface ScreepsMessageUnreadCountResponse {
  ok?: number;
  count?: number;
}

export interface ScreepsMessageIndexResponse {
  ok?: number;
  messages?: ScreepsMessageIndexItemRaw[];
  users?: Record<string, ScreepsMessageUserMeta>;
}

export interface ScreepsMessageListResponse {
  ok?: number;
  messages?: ScreepsMessageRaw[];
}

export interface ScreepsPowerCreepRaw {
  _id: string;
  name: string;
  className?: string;
  level?: number;
  hits?: number;
  hitsMax?: number;
  shard?: string | null;
  room?: string | null;
  x?: number | null;
  y?: number | null;
  ticksToLive?: number | null;
  spawnCooldownTime?: number | null;
  deleteTime?: number | null;
  store?: Record<string, number>;
  storeCapacity?: number;
  powers?: Record<string, number | {level?: number; cooldown?: number; cooldownTime?: number}>;
  [key: string]: unknown;
}

export interface ScreepsPowerCreepsListResponse {
  ok?: number;
  list?: ScreepsPowerCreepRaw[];
}

export interface ScreepsPowerCreepCreateResponse {
  ok?: number;
  _id?: string;
  [key: string]: unknown;
}

export interface ScreepsBranchRaw {
  _id?: string;
  branch: string;
  activeWorld?: boolean;
  activeSim?: boolean;
  timestamp?: number;
  modules?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ScreepsUserBranchesResponse {
  ok?: number;
  list?: ScreepsBranchRaw[];
}

export type ScreepsCodeModuleRaw = string | {binary: string};

export interface ScreepsUserCodeResponse {
  ok?: number;
  branch?: string;
  modules?: Record<string, ScreepsCodeModuleRaw>;
}

export interface ScreepsExperimentalPvpRoomRaw {
  _id?: string;
  lastPvpTime?: number;
}

export interface ScreepsExperimentalPvpShardRaw {
  time?: number;
  rooms?: ScreepsExperimentalPvpRoomRaw[];
}

export interface ScreepsExperimentalPvpResponse {
  ok?: number;
  pvp?: Record<string, ScreepsExperimentalPvpShardRaw>;
  time?: number;
  rooms?: ScreepsExperimentalPvpRoomRaw[];
}

function isAuthRecoveryExcludedEndpoint(endpoint: string): boolean {
  const normalized = endpoint.trim().replace(/\/+$/, '');
  return normalized === '/api/auth/signin' || normalized === '/api/auth/steam-ticket';
}

function readResponseHeader(
  headers: Response['headers'] | Record<string, unknown> | null | undefined,
  name: string,
): string | null {
  if (!headers || typeof headers !== 'object') return null;
  const target = name.toLowerCase();
  const maybeGet = (headers as {get?: unknown}).get;
  if (typeof maybeGet === 'function') {
    const value = (maybeGet as (key: string) => unknown).call(headers, name)
      ?? (maybeGet as (key: string) => unknown).call(headers, target);
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() !== target) continue;
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (Array.isArray(value)) {
      const first = value.find(item => typeof item === 'string' && item.trim());
      if (typeof first === 'string') return first.trim();
    }
  }
  return null;
}

export class ScreepsApiClient {
  readonly serverUrl: string;
  readonly token?: string;
  readonly fetchFn: FetchLike;
  readonly timeoutMs: number;
  private rotatedToken?: string;

  constructor({serverUrl, token, fetch = globalThis.fetch, timeoutMs = 20_000}: ScreepsApiClientOptions) {
    this.serverUrl = String(serverUrl).replace(/\/+$/, '');
    this.token = token;
    this.fetchFn = fetch;
    this.timeoutMs = timeoutMs;
  }

  private resolveEffectiveToken(): string | undefined {
    if (!this.token) return undefined;
    return resolveSessionToken(this.serverUrl, this.token, this.rotatedToken) ?? this.token;
  }

  private captureRotatedToken(headers: Response['headers'] | Record<string, unknown> | null | undefined): void {
    if (!this.token) return;
    const headerToken = readResponseHeader(headers, 'X-Token');
    if (!headerToken) return;
    this.rotatedToken = headerToken;
    reportSessionTokenRotation(this.serverUrl, this.token, headerToken);
  }

  private async send(endpoint: string, url: string, init: RequestInit, options: RequestOptions) {
    if (options.signal?.aborted) throw new Error('Aborted');
    const short = /^\/api\/game\/(room-terrain|room-objects|time|map-stats)$/.test(endpoint);
    const budget = short ? budgetFor(this.serverUrl, this.token) : undefined;
    const slot = budget ? budget.claim(!!options.prefetch, init.signal) : undefined;
    const release = slot instanceof Promise ? await slot : slot;
    if (init.signal?.aborted) {
      release?.();
      throw new Error('Aborted');
    }
    try {
      return await this.fetchFn(url, init);
    } finally {
      release?.();
    }
  }

  get<T = any>(
    endpoint: string,
    query: Record<string, string | number | boolean | null | undefined> = {},
    options: RequestOptions = {},
  ): Promise<T> {
    return this.request<T>('GET', endpoint, query, undefined, options);
  }

  post<T = any>(
    endpoint: string,
    body: unknown = {},
    query: Record<string, string | number | boolean | null | undefined> = {},
    options: RequestOptions = {},
  ): Promise<T> {
    return this.request<T>('POST', endpoint, query, body, options);
  }

  async request<T = any>(
    method: 'GET' | 'POST',
    endpoint: string,
    query: Record<string, string | number | boolean | null | undefined> = {},
    body?: unknown,
    options: RequestOptions = {},
  ): Promise<T> {
    return this.requestInternal<T>(method, endpoint, query, body, options, false);
  }

  private async requestInternal<T = any>(
    method: 'GET' | 'POST',
    endpoint: string,
    query: Record<string, string | number | boolean | null | undefined> = {},
    body?: unknown,
    options: RequestOptions = {},
    retried = false,
  ): Promise<T> {
    const url = endpoint.startsWith('/api/')
      ? new URL(`${resolveApiRoot(this.serverUrl)}${endpoint.slice(4)}`)
      : new URL(endpoint, `${this.serverUrl}/`);

    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value));
      }
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    const effectiveToken = this.resolveEffectiveToken();
    if (effectiveToken) {
      headers['X-Token'] = effectiveToken;
      headers['X-Username'] = effectiveToken;
    }

    const init: RequestInit = {
      method,
      headers,
    };

    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body ?? {});
    }

    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (controller && timeoutMs > 0) {
      init.signal = controller.signal;
      timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs);
    }

    const cancel = () => controller?.abort();
    if (controller) init.signal = controller.signal;
    options.signal?.addEventListener('abort', cancel, {once: true});
    try {
      const response = await this.send(endpoint, url.toString(), init, options);
      this.captureRotatedToken(response.headers);
      const {data, rawText} = await readJsonOrTextResponse(response);
      const nowMs = Date.now();
      const rateLimit = parseRateLimitHeaders(
        response.headers,
        data?.error ?? rawText,
        nowMs,
        response.status,
      );
      if (rateLimit) {
        emitApiRateLimitEvent(this.token, {
          serverUrl: this.serverUrl,
          endpoint,
          method,
          status: response.status,
          rateLimit,
          nowMs,
        });
      }
      if (!response.ok || data?.error) {
        const msg = formatApiErrorMessage(response.status, data?.error || rawText || response.statusText);
        if (
          response.status === 401 &&
          effectiveToken &&
          this.token &&
          !retried &&
          !isAuthRecoveryExcludedEndpoint(endpoint)
        ) {
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          options.signal?.removeEventListener('abort', cancel);
          const recovered = await recoverSessionToken(this.serverUrl, this.token, effectiveToken);
          if (recovered && !options.signal?.aborted) {
            this.rotatedToken = recovered;
            return this.requestInternal<T>(method, endpoint, query, body, options, true);
          }
        }
        throw new ScreepsApiError(response.status, endpoint, msg, rateLimit, data?.error ? String(data.error) : undefined);
      }
      return data as T;
    } catch (error: any) {
      if (error instanceof ScreepsApiError) throw error;
      if (error?.name === 'AbortError') {
        throw new ScreepsApiError(
          408,
          endpoint,
          t('account.apiErrors.timeout', {seconds: Math.round(timeoutMs / 1000)}),
        );
      }
      throw new ScreepsApiError(
        0,
        endpoint,
        error?.message ? String(error.message) : t('account.apiErrors.networkFailed'),
      );
    } finally {
      options.signal?.removeEventListener('abort', cancel);
      if (timer) clearTimeout(timer);
    }
  }

  getMe(): Promise<ScreepsMeResponse> {
    return this.get<ScreepsMeResponse>('/api/auth/me');
  }

  async queryToken(tokenOverride?: string, options: RequestOptions = {}): Promise<QueryTokenStatus> {
    const targetToken = String(tokenOverride ?? this.token ?? '').trim();
    const endpointLabel = '/api/auth/query-token';
    if (!targetToken) {
      throw new ScreepsApiError(401, endpointLabel, t('account.apiErrors.authFailed', {status: 401}));
    }

    const url = buildQueryTokenUrl(targetToken);
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const init: RequestInit = {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
    };
    if (controller && timeoutMs > 0) {
      init.signal = controller.signal;
      timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs);
    }

    try {
      const response = await this.send(endpointLabel, url, init, options);
      const {data, rawText} = await readJsonOrTextResponse(response);
      const nowMs = Date.now();
      const rateLimit = parseRateLimitHeaders(
        response.headers,
        data?.error ?? rawText,
        nowMs,
        response.status,
      );
      if (!response.ok || data?.error) {
        const msg = formatApiErrorMessage(
          response.status,
          data?.error || response.statusText,
        );
        throw new ScreepsApiError(response.status, endpointLabel, msg, rateLimit);
      }
      return parseQueryTokenResponse(data, nowMs);
    } catch (error: any) {
      if (error instanceof ScreepsApiError) throw error;
      if (error?.name === 'AbortError') {
        throw new ScreepsApiError(
          408,
          endpointLabel,
          t('account.apiErrors.timeout', {seconds: Math.round(timeoutMs / 1000)}),
        );
      }
      throw new ScreepsApiError(
        0,
        endpointLabel,
        t('account.apiErrors.networkFailed'),
      );
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  getServerVersion(): Promise<ScreepsVersionResponse> {
    return this.get<ScreepsVersionResponse>('/api/version');
  }

  async getServerMapTileBaseUrl(): Promise<string | null> {
    try {
      const version = await this.getServerVersion();
      return extractServerMapTileBaseUrl(version);
    } catch {
      return null;
    }
  }

  signInWithPassword(email: string, password: string): Promise<ScreepsSignInResponse> {
    return this.post<ScreepsSignInResponse>('/api/auth/signin', {email, password});
  }

  getShardsInfo(): Promise<ScreepsShardsInfoResponse> {
    return this.get<ScreepsShardsInfoResponse>('/api/game/shards/info');
  }

  getGameTime(shard?: string, options: RequestOptions = {}): Promise<ScreepsGameTimeResponse> {
    return this.get<ScreepsGameTimeResponse>('/api/game/time', shard ? {shard} : {}, {...options, shard});
  }

  getWorldSize(shard?: string): Promise<ScreepsWorldSizeResponse> {
    return this.get<ScreepsWorldSizeResponse>('/api/game/world-size', shard ? {shard} : {}, {shard});
  }

  getMapStats(
    rooms: string[],
    statName: MapStatName,
    shard?: string,
  ): Promise<ScreepsMapStatsResponse> {
    const body: Record<string, unknown> = {rooms, statName};
    if (shard) body.shard = shard;
    return this.post<ScreepsMapStatsResponse>('/api/game/map-stats', body, {}, {shard});
  }

  getUserRooms(userId: string): Promise<ScreepsUserRoomsResponse> {
    return this.get<ScreepsUserRoomsResponse>('/api/user/rooms', {id: userId});
  }

  getWorldStartRoom(
    shard?: string,
    options: RequestOptions = {},
  ): Promise<ScreepsWorldStartRoomResponse> {
    const cleanShard = typeof shard === 'string' ? shard.trim() : '';
    const routeShard =
      cleanShard ||
      (typeof options.shard === 'string' && options.shard.trim()
        ? options.shard.trim()
        : undefined);
    return this.get<ScreepsWorldStartRoomResponse>(
      '/api/user/world-start-room',
      cleanShard ? {shard: cleanShard} : {},
      {
        ...options,
        shard: routeShard,
      },
    );
  }

  getUserOverview(interval: 8 | 180 | 1440 | number = 8, statName = 'energyHarvested'): Promise<ScreepsUserOverviewResponse> {
    return this.get<ScreepsUserOverviewResponse>('/api/user/overview', {interval, statName});
  }

  getRoomOverview(room: string, shard?: string, interval = 8): Promise<ScreepsRoomOverviewResponse> {
    return this.get<ScreepsRoomOverviewResponse>('/api/game/room-overview', {room, interval, shard}, {shard});
  }

  getRoomObjects(room: string, shard?: string, options: RequestOptions = {}): Promise<ScreepsRoomObjectsResponse> {
    return this.get<ScreepsRoomObjectsResponse>('/api/game/room-objects', {room, shard}, {...options, shard});
  }

  async getRoomDecorations(
    room: string,
    shard?: string,
    options: RequestOptions = {},
  ): Promise<RawRoomDecorationItem[]> {
    const cleanRoom = String(room ?? '').trim().toUpperCase();
    if (!cleanRoom) return [];
    const cleanShard = typeof shard === 'string' ? shard.trim() : '';
    const query: Record<string, string> = {room: cleanRoom};
    if (cleanShard) {
      query.shard = cleanShard;
    }
    try {
      const payload = await this.get<ScreepsRoomDecorationsResponse>(
        '/api/game/room-decorations',
        query,
        {
          ...options,
          shard: cleanShard || undefined,
        },
      );
      return Array.isArray(payload?.decorations) ? payload.decorations : [];
    } catch {
      // Private servers or transient errors degrade gracefully without blocking room loading
      return [];
    }
  }

  async getRoomHistoryChunk(
    room: string,
    baseTick: number,
    shard?: string,
    options: RequestOptions = {},
  ): Promise<ScreepsHistoryChunk> {
    const cleanRoom = String(room ?? '').trim();
    const safeBase = Math.floor(Number(baseTick) || 0);
    const primaryUrl = buildRoomHistoryUrl(this.serverUrl, cleanRoom, safeBase, shard);

    const fetchChunkFromUrl = async (targetUrl: string, retried = false): Promise<ScreepsHistoryChunk> => {
      const headers: Record<string, string> = {
        Accept: 'application/json',
      };
      const effectiveToken = this.resolveEffectiveToken();
      if (effectiveToken) {
        headers['X-Token'] = effectiveToken;
        headers['X-Username'] = effectiveToken;
      }

      const timeoutMs = options.timeoutMs ?? this.timeoutMs;
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const init: RequestInit = {method: 'GET', headers};
      if (controller && timeoutMs > 0) {
        init.signal = controller.signal;
        timer = setTimeout(() => {
          controller.abort();
        }, timeoutMs);
      }

      try {
        const response = await this.send('/history', targetUrl, init, options);
        this.captureRotatedToken(response.headers);
        const nowMs = Date.now();
        if (!response.ok) {
          const {data, rawText} = await readJsonOrTextResponse(response);
          const rateLimit = parseRateLimitHeaders(
            response.headers,
            data?.error ?? rawText,
            nowMs,
            response.status,
          );
          if (rateLimit) {
            emitApiRateLimitEvent(this.token, {
              serverUrl: this.serverUrl,
              endpoint: targetUrl,
              method: 'GET',
              status: response.status,
              rateLimit,
              nowMs,
            });
          }
          const msg = formatApiErrorMessage(response.status, data?.error || rawText || response.statusText);
          if (response.status === 401 && effectiveToken && this.token && !retried) {
            if (timer) {
              clearTimeout(timer);
              timer = null;
            }
            const recovered = await recoverSessionToken(this.serverUrl, this.token, effectiveToken);
            if (recovered && !options.signal?.aborted) {
              this.rotatedToken = recovered;
              return fetchChunkFromUrl(targetUrl, true);
            }
          }
          throw new ScreepsApiError(response.status, targetUrl, msg, rateLimit);
        }
        const okRateLimit = parseRateLimitHeaders(response.headers, null, nowMs, response.status);
        if (okRateLimit) {
          emitApiRateLimitEvent(this.token, {
            serverUrl: this.serverUrl,
            endpoint: targetUrl,
            method: 'GET',
            status: response.status,
            rateLimit: okRateLimit,
            nowMs,
          });
        }
        const data = (await response.json().catch(() => null)) as Record<string, any> | null;
        if (!data || typeof data !== 'object' || !data.ticks || typeof data.ticks !== 'object') {
          throw new ScreepsApiError(502, targetUrl, t('account.apiErrors.invalidHistoryChunk'));
        }
        return {
          timestamp: typeof data.timestamp === 'number' ? data.timestamp : undefined,
          room: typeof data.room === 'string' && data.room ? data.room : cleanRoom,
          base: Number.isFinite(Number(data.base)) ? Number(data.base) : safeBase,
          ticks: data.ticks,
        };
      } catch (error: any) {
        if (error instanceof ScreepsApiError) throw error;
        if (error?.name === 'AbortError') {
          throw new ScreepsApiError(
            408,
            targetUrl,
            t('account.apiErrors.timeout', {seconds: Math.round(timeoutMs / 1000)}),
          );
        }
        throw new ScreepsApiError(
          0,
          targetUrl,
          error?.message ? String(error.message) : t('account.apiErrors.networkFailed'),
        );
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    try {
      return await fetchChunkFromUrl(primaryUrl);
    } catch (error) {
      if (
        error instanceof ScreepsApiError &&
        error.status === 404 &&
        inferServerPreset(this.serverUrl) === 'custom'
      ) {
        const apiRoot = resolveApiRoot(this.serverUrl);
        const fallbackUrl = `${apiRoot}/room-history?room=${encodeURIComponent(cleanRoom)}&time=${safeBase}`;
        if (fallbackUrl !== primaryUrl) {
          return fetchChunkFromUrl(fallbackUrl);
        }
      }
      throw error;
    }
  }

  async getMemorySegment(
    params: {segment: number; shard?: string},
    options: RequestOptions | AbortSignal = {},
  ): Promise<string | null> {
    const endpoint = '/api/user/memory-segment';
    const resolvedOptions: RequestOptions =
      options && typeof (options as AbortSignal).aborted === 'boolean'
        ? {signal: options as AbortSignal}
        : ((options as RequestOptions) ?? {});
    const segment = normalizeSppSegmentNumber(params?.segment);
    if (segment === null) {
      throw new ScreepsApiError(400, endpoint, t('account.apiErrors.invalidSegment'));
    }
    const cleanShard = typeof params?.shard === 'string' ? params.shard.trim() : '';
    const query: Record<string, string | number> = {segment};
    if (cleanShard) query.shard = cleanShard;
    const payload = await this.get<ScreepsMemorySegmentResponse>(endpoint, query, {
      ...resolvedOptions,
      shard: resolvedOptions.shard ?? (cleanShard || undefined),
    });
    const data = payload && typeof payload === 'object' ? payload.data : undefined;
    if (typeof data !== 'string' || data.length === 0) return null;
    return data;
  }

  async getRoomTerrainEncoded(room: string, shard?: string, options: RequestOptions = {}): Promise<string | null> {
    try {
      const payload = await this.get<ScreepsRoomTerrainResponse>(
        '/api/game/room-terrain',
        {room, encoded: 1, shard},
        {...options, shard},
      );
      const encoded = payload?.terrain?.[0]?.terrain;
      return typeof encoded === 'string' && /^[0-3]{2500}$/.test(encoded) ? encoded : null;
    } catch {
      return null;
    }
  }

  getRoomsTerrainBatch(
    rooms: string[],
    options: {shard?: string} & RequestOptions = {},
  ): Promise<ScreepsRoomsTerrainBatchResponse> {
    const cleanShard = typeof options.shard === 'string' ? options.shard.trim() : '';
    const query: Record<string, string | number | boolean> = {encoded: true};
    if (cleanShard) {
      query.shard = cleanShard;
    }
    const {shard: _ignoredShard, ...reqOptions} = options;
    return this.post<ScreepsRoomsTerrainBatchResponse>(
      '/api/game/rooms',
      {rooms},
      query,
      {
        ...reqOptions,
        shard: cleanShard || undefined,
      },
    );
  }

  async getBadgeSvg(
    username: string,
    options: RequestOptions & {retryDelayMs?: number; noCache?: boolean} = {},
  ): Promise<string | null> {
    const trimmed = String(username ?? '').trim();
    if (!trimmed) return null;

    const url = new URL(`${resolveApiRoot(this.serverUrl)}/user/badge-svg`);
    url.searchParams.set('username', trimmed);
    const headers: Record<string, string> = {Accept: 'image/svg+xml, text/plain, */*'};
    const useNoCache = Boolean(options.noCache);
    if (useNoCache) {
      headers['Cache-Control'] = 'no-cache';
    }

    const timeoutMs = options.timeoutMs ?? 6_000;
    const delay = options.retryDelayMs ?? 250;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (options.signal?.aborted) return null;
      const controller = new AbortController();
      const cancel = () => controller.abort();
      options.signal?.addEventListener('abort', cancel, {once: true});
      const timer = timeoutMs > 0 ? setTimeout(cancel, timeoutMs) : null;
      try {
        const init: RequestInit = {
          method: 'GET',
          headers,
          signal: controller.signal,
          ...(useNoCache ? {cache: 'no-cache' as RequestCache} : {}),
        };
        const response = await this.send('/api/user/badge-svg', url.toString(), init, options);
        const nowMs = Date.now();
        const rateLimit = parseRateLimitHeaders(response.headers, null, nowMs, response.status);
        if (rateLimit) {
          emitApiRateLimitEvent(this.token, {
            serverUrl: this.serverUrl,
            endpoint: '/api/user/badge-svg',
            method: 'GET',
            status: response.status,
            rateLimit,
            nowMs,
          });
        }
        if (response.ok) {
          const cleaned = sanitizeSvgXml(await response.text());
          if (cleaned) return cleaned;
        } else if (response.status < 500) {
          return null;
        }
      } catch {
        if (options.signal?.aborted) return null;
      } finally {
        if (timer !== null) clearTimeout(timer);
        options.signal?.removeEventListener('abort', cancel);
      }
      if (attempt === 0 && delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    }
    return null;
  }

  private async gameWrite<T extends {ok: number} = {ok: number}>(
    action: string, params: object, shard?: string,
  ) {
    const target = shard?.trim() || undefined;
    const endpoint = '/api/game/' + action;
    const result = await this.post<T>(endpoint, target ? {...params, shard: target} : params, {}, {shard: target});
    // A blank or non-JSON 200 response must not authorize replacing an existing name.
    if (result?.ok !== 1) throw new ScreepsApiError(200, endpoint, t('world.tools.invalidReply'));
    return result;
  }

  createFlag(room: string, flag: Flag, shard?: string) {
    const {x, y, name, color, secondaryColor} = flag;
    return this.gameWrite('create-flag', {room, x, y, name, color, secondaryColor}, shard);
  }

  changeFlagColor(room: string, name: string, {color, secondaryColor}: Colors, shard?: string) {
    return this.gameWrite('change-flag-color', {room, name, color, secondaryColor}, shard);
  }

  removeFlag(room: string, name: string, shard?: string) {
    return this.gameWrite('remove-flag', {room, name}, shard);
  }

  genUniqueFlagName(shard?: string) {
    return this.gameWrite<{ok: number; name: string}>('gen-unique-flag-name', {}, shard);
  }

  checkUniqueFlagName(name: string, shard?: string) {
    return this.gameWrite('check-unique-flag-name', {name}, shard);
  }

  createConstruction(room: string, {x, y, structureType, name}: Site, shard?: string) {
    if (structureType === 'spawn' && !name?.trim()) throw new Error('invalid args');
    return this.gameWrite<{ok: number; _id?: string}>('create-construction',
      {room, x, y, structureType, name: structureType === 'spawn' ? name : undefined}, shard);
  }

  genUniqueObjectName(type: 'spawn', shard?: string) {
    return this.gameWrite<{ok: number; name: string}>('gen-unique-object-name', {type}, shard);
  }

  checkUniqueObjectName(type: 'spawn', name: string, shard?: string) {
    return this.gameWrite('check-unique-object-name', {type, name}, shard);
  }

  destroyStructure(room: string, structureId: string, user: string, shard?: string) {
    return this.gameWrite('add-object-intent', {
      room, _id: 'room', name: 'destroyStructure', intent: [{id: structureId, roomName: room, user}],
    }, shard);
  }

  suicideCreep(room: string, creepId: string, shard?: string) {
    return this.gameWrite('add-object-intent', {
      room, _id: creepId, name: 'suicide', intent: {id: creepId},
    }, shard);
  }

  suicidePowerCreep(powerCreepId: string, shard?: string) {
    return this.gameWrite('add-global-intent', {name: 'suicidePowerCreep', intent: {id: powerCreepId}}, shard);
  }

  removeConstructionSite(room: string, siteId: string, shard?: string) {
    return this.gameWrite('add-object-intent', {
      room, _id: 'room', name: 'removeConstructionSite', intent: [{id: siteId, roomName: room}],
    }, shard);
  }

  sendConsole(expression: string, shard?: string): Promise<ScreepsConsolePostResponse> {
    const body: Record<string, string> = {expression};
    if (shard) body.shard = shard;
    return this.post<ScreepsConsolePostResponse>('/api/user/console', body, {}, {shard});
  }

  getMarketOrdersIndex(shard?: string): Promise<ScreepsMarketOrdersIndexResponse> {
    return this.get<ScreepsMarketOrdersIndexResponse>(
      '/api/game/market/orders-index',
      shard ? {shard} : {},
      {shard},
    );
  }

  private marketIntent(name: string, intent: object, shard?: string) {
    const target = isIntershardOrderGroup(shard) ? undefined : shard?.trim() || undefined;
    return this.gameWrite('add-global-intent', {name, intent}, target);
  }

  createMarketOrder(params: {
    type: 'buy' | 'sell'; resourceType: string; price: number; totalAmount: number; roomName?: string;
  }, shard?: string) {
    const {type, totalAmount} = params;
    const resourceType = params.resourceType?.trim();
    const roomName = params.roomName?.trim();
    const price = normalizeCreditPrice(params.price);
    if ((type !== 'buy' && type !== 'sell') || !resourceType || !Number.isFinite(params.price) ||
        !Number.isFinite(price) || price <= 0 || !Number.isInteger(totalAmount) || totalAmount <= 0 ||
        (!roomName && !isAccountMarketResource(resourceType))) throw new Error('invalid args');
    return this.marketIntent('createOrder', {
      type, resourceType, price, totalAmount, ...(roomName ? {roomName} : {}),
    }, shard);
  }

  dealMarketOrder(params: {orderId: string; amount: number; targetRoomName?: string}, shard?: string) {
    const orderId = params.orderId?.trim();
    const targetRoomName = params.targetRoomName?.trim();
    const {amount} = params;
    if (!orderId || !Number.isInteger(amount) || amount <= 0) throw new Error('invalid args');
    return this.marketIntent('deal', {
      orderId, amount, ...(targetRoomName ? {targetRoomName} : {}),
    }, shard);
  }

  changeMarketOrderPrice(params: {orderId: string; newPrice: number}, shard?: string) {
    const orderId = params.orderId?.trim();
    const newPrice = normalizeCreditPrice(params.newPrice);
    if (!orderId || !Number.isFinite(params.newPrice) || !Number.isFinite(newPrice) || newPrice <= 0) {
      throw new Error('invalid args');
    }
    return this.marketIntent('changeOrderPrice', {orderId, newPrice}, shard);
  }

  extendMarketOrder(params: {orderId: string; addAmount: number}, shard?: string) {
    const orderId = params.orderId?.trim();
    const {addAmount} = params;
    if (!orderId || !Number.isInteger(addAmount) || addAmount <= 0) throw new Error('invalid args');
    return this.marketIntent('extendOrder', {orderId, addAmount}, shard);
  }

  cancelMarketOrder(params: {orderId: string}, shard?: string) {
    const orderId = params.orderId?.trim();
    if (!orderId) throw new Error('invalid args');
    return this.marketIntent('cancelOrder', {orderId}, shard);
  }

  getMarketOrders(resourceType: string, shard?: string): Promise<ScreepsMarketOrdersResponse> {
    if (isAccountMarketResource(resourceType) || isIntershardOrderGroup(shard)) shard = undefined;
    return this.get<ScreepsMarketOrdersResponse>(
      '/api/game/market/orders',
      {resourceType, ...(shard ? {shard} : {})},
      {shard},
    );
  }

  getMarketStats(resourceType: string, shard?: string): Promise<ScreepsMarketStatsResponse> {
    if (isAccountMarketResource(resourceType) || isIntershardOrderGroup(shard)) shard = undefined;
    return this.get<ScreepsMarketStatsResponse>(
      '/api/game/market/stats',
      {resourceType, ...(shard ? {shard} : {})},
      {shard},
    );
  }

  getMyMarketOrders(): Promise<ScreepsMyMarketOrdersResponse> {
    return this.get<ScreepsMyMarketOrdersResponse>('/api/game/market/my-orders');
  }

  getMoneyHistory(page = 0): Promise<ScreepsMoneyHistoryResponse> {
    return this.get<ScreepsMoneyHistoryResponse>('/api/user/money-history', {page});
  }

  getLeaderboardSeasons(): Promise<ScreepsLeaderboardSeasonsResponse> {
    return this.get<ScreepsLeaderboardSeasonsResponse>('/api/leaderboard/seasons');
  }

  getLeaderboardList(
    mode: ScreepsLeaderboardMode,
    season: string,
    limit = 20,
    offset = 0,
  ): Promise<ScreepsLeaderboardListResponse> {
    return this.get<ScreepsLeaderboardListResponse>('/api/leaderboard/list', {
      limit,
      mode,
      offset,
      season,
    });
  }

  findLeaderboardRank(
    mode: ScreepsLeaderboardMode,
    season: string | undefined,
    username: string,
  ): Promise<ScreepsLeaderboardFindResponse> {
    return this.get<ScreepsLeaderboardFindResponse>('/api/leaderboard/find', {
      mode,
      ...(season ? {season} : {}),
      username,
    });
  }

  getScoreboardList(limit = 20, offset = 0, search = ''): Promise<ScreepsScoreboardListResponse> {
    return this.get<ScreepsScoreboardListResponse>('/api/scoreboard/list', {
      limit,
      offset,
      ...(search ? {search} : {}),
    });
  }

  findUserByUsername(username: string): Promise<ScreepsUserFindResponse> {
    return this.get<ScreepsUserFindResponse>('/api/user/find', {username});
  }

  findUserById(id: string): Promise<ScreepsUserFindResponse> {
    return this.get<ScreepsUserFindResponse>('/api/user/find', {id});
  }

  getUnreadMessageCount(): Promise<ScreepsMessageUnreadCountResponse> {
    return this.get<ScreepsMessageUnreadCountResponse>('/api/user/messages/unread-count');
  }

  getMessageIndex(): Promise<ScreepsMessageIndexResponse> {
    return this.get<ScreepsMessageIndexResponse>('/api/user/messages/index');
  }

  getMessagesWithRespondent(respondentId: string): Promise<ScreepsMessageListResponse> {
    return this.get<ScreepsMessageListResponse>('/api/user/messages/list', {
      respondent: respondentId,
    });
  }

  sendMessage(respondentId: string, text: string): Promise<ScreepsConsolePostResponse> {
    return this.post<ScreepsConsolePostResponse>('/api/user/messages/send', {
      respondent: respondentId,
      text,
    });
  }

  markMessageRead(messageId: string): Promise<ScreepsConsolePostResponse> {
    return this.post<ScreepsConsolePostResponse>('/api/user/messages/mark-read', {
      id: messageId,
    });
  }

  getPowerCreeps(): Promise<ScreepsPowerCreepsListResponse> {
    return this.get<ScreepsPowerCreepsListResponse>('/api/game/power-creeps/list');
  }

  createPowerCreep(
    name: string,
    className = 'operator',
  ): Promise<ScreepsPowerCreepCreateResponse> {
    return this.post<ScreepsPowerCreepCreateResponse>('/api/game/power-creeps/create', {
      name,
      className,
    });
  }

  renamePowerCreep(id: string, name: string): Promise<ScreepsConsolePostResponse> {
    return this.post<ScreepsConsolePostResponse>('/api/game/power-creeps/rename', {
      id,
      name,
    });
  }

  upgradePowerCreep(
    id: string,
    powers: Record<string, number>,
  ): Promise<ScreepsConsolePostResponse> {
    return this.post<ScreepsConsolePostResponse>('/api/game/power-creeps/upgrade', {
      id,
      powers,
    });
  }

  deletePowerCreep(id: string): Promise<ScreepsConsolePostResponse> {
    return this.post<ScreepsConsolePostResponse>('/api/game/power-creeps/delete', {
      id,
    });
  }

  cancelDeletePowerCreep(id: string): Promise<ScreepsConsolePostResponse> {
    return this.post<ScreepsConsolePostResponse>('/api/game/power-creeps/cancel-delete', {
      id,
    });
  }

  setCpuShards(cpu: Record<string, number>): Promise<ScreepsConsolePostResponse> {
    return this.post<ScreepsConsolePostResponse>('/api/user/cpu-shards', {
      cpu,
    });
  }

  getUserBranches(): Promise<ScreepsUserBranchesResponse> {
    return this.get<ScreepsUserBranchesResponse>('/api/user/branches');
  }

  getUserCode(branch?: string): Promise<ScreepsUserCodeResponse> {
    return this.get<ScreepsUserCodeResponse>('/api/user/code', branch ? {branch} : {});
  }

  setActiveBranch(
    branch: string,
    activeName: 'activeWorld' | 'activeSim' = 'activeWorld',
  ): Promise<ScreepsConsolePostResponse> {
    return this.post<ScreepsConsolePostResponse>('/api/user/set-active-branch', {
      branch,
      activeName,
    });
  }

  cloneBranch(branch: string, newName: string): Promise<ScreepsConsolePostResponse> {
    return this.post<ScreepsConsolePostResponse>('/api/user/clone-branch', {
      branch,
      newName,
    });
  }

  deleteBranch(branch: string): Promise<ScreepsConsolePostResponse> {
    return this.post<ScreepsConsolePostResponse>('/api/user/delete-branch', {
      branch,
    });
  }

  getExperimentalPvp(interval = 1000): Promise<ScreepsExperimentalPvpResponse> {
    const safeInterval = Number.isFinite(interval) && interval > 0 ? Math.floor(interval) : 1000;
    return this.get<ScreepsExperimentalPvpResponse>('/api/experimental/pvp', {
      interval: safeInterval,
    });
  }
}

function formatApiErrorMessage(status: number, detail: unknown): string {
  const detailText = detail ? String(detail) : '';
  if (status === 401 || status === 403 || detailText.toLowerCase() === 'unauthorized') {
    return t('account.apiErrors.authFailed', {status: status || 401});
  }
  if (status === 429) {
    return t('account.apiErrors.rateLimited');
  }
  return t('account.apiErrors.generic', {
    status,
    detail: detailText || t('account.apiErrors.unknownDetail'),
  });
}

/**
 * Convenience wrapper around `ScreepsApiClient.getMemorySegment`.
 * Reads a private RawMemory segment (`GET /api/user/memory-segment`).
 */
export function getMemorySegment(
  config: ScreepsApiClientOptions,
  params: {segment: number; shard?: string},
  signal?: AbortSignal,
): Promise<string | null> {
  return new ScreepsApiClient(config).getMemorySegment(params, signal ? {signal} : {});
}
