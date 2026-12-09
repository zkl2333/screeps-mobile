import {sanitizeSvgXml, type OfficialBadgeParams} from './badge.ts';
import type {ExperimentalNukeEntry, ExperimentalPvpRoomEntry} from './alerts.ts';
import {resolveApiRoot} from './screeps-routing.ts';

export type FetchLike = typeof globalThis.fetch;

export interface ScreepsApiClientOptions {
  serverUrl: string;
  token?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

export interface RequestOptions {
  shard?: string;
  timeoutMs?: number;
}

export class ScreepsApiError extends Error {
  readonly status: number;
  readonly endpoint: string;

  constructor(status: number, endpoint: string, message: string) {
    super(message);
    this.name = 'ScreepsApiError';
    this.status = status;
    this.endpoint = endpoint;
  }
}

export interface ScreepsMeResponse {
  _id: string;
  username: string;
  gcl?: number;
  power?: number;
  money?: number;
  cpu?: number;
  badge?: OfficialBadgeParams | null;
  cpuShard?: Record<string, number>;
  [key: string]: unknown;
}

export interface ScreepsVersionResponse {
  ok?: number;
  protocol?: number;
  useNativeAuth?: boolean;
  users?: number;
  serverData?: {
    shards?: string[];
    customObjectTypes?: Record<string, unknown>;
    [key: string]: unknown;
  };
  packageVersion?: string;
  [key: string]: unknown;
}

export interface ScreepsSignInResponse {
  ok?: number;
  token?: string;
  error?: string;
  [key: string]: unknown;
}

export interface ScreepsExperimentalNukesResponse {
  ok?: number;
  nukes?: Record<string, ExperimentalNukeEntry[]> | ExperimentalNukeEntry[];
  [key: string]: unknown;
}

export interface ScreepsExperimentalPvpResponse {
  ok?: number;
  pvp?: Record<string, {rooms?: ExperimentalPvpRoomEntry[]}> | {rooms?: ExperimentalPvpRoomEntry[]};
  time?: number;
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

export interface ScreepsGameTimeResponse {
  time: number;
}

export interface ScreepsRoomOverviewResponse {
  owner?: {username?: string; badge?: unknown};
  totals?: Record<string, number>;
  stats?: Record<string, Array<{value: number; endTime: number}>>;
  [key: string]: unknown;
}

export interface ScreepsRoomObjectsResponse {
  objects?: Array<Record<string, any>>;
  users?: Record<string, {username?: string}>;
}

export interface ScreepsUserOverviewResponse {
  shards?: string[];
  totals?: Record<string, number>;
  gametimes?: number[];
  stats?: Record<string, unknown>;
  rooms?: string[];
  [key: string]: unknown;
}

export interface ScreepsConsolePostResponse {
  ok?: number;
  [key: string]: unknown;
}

export class ScreepsApiClient {
  readonly serverUrl: string;
  readonly token?: string;
  readonly fetchFn: FetchLike;
  readonly timeoutMs: number;

  constructor({serverUrl, token, fetch = globalThis.fetch, timeoutMs = 20_000}: ScreepsApiClientOptions) {
    this.serverUrl = String(serverUrl).replace(/\/+$/, '');
    this.token = token;
    this.fetchFn = fetch;
    this.timeoutMs = timeoutMs;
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
    const routeShard =
      options.shard ??
      (typeof query.shard === 'string' ? query.shard : undefined) ??
      (body && typeof body === 'object' && typeof (body as Record<string, unknown>).shard === 'string'
        ? String((body as Record<string, unknown>).shard)
        : undefined);

    const url = endpoint.startsWith('/api/')
      ? new URL(`${resolveApiRoot(routeShard, this.serverUrl)}${endpoint.slice(4)}`)
      : new URL(endpoint, `${this.serverUrl}/`);

    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value));
      }
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (this.token) {
      headers['X-Token'] = this.token;
      headers['X-Username'] = this.token;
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

    try {
      const response = await this.fetchFn(url.toString(), init);
      const data = (await response.json().catch(() => ({}))) as Record<string, any>;
      if (!response.ok || data?.error) {
        const msg = formatApiErrorMessage(response.status, data?.error || response.statusText);
        throw new ScreepsApiError(response.status, endpoint, msg);
      }
      return data as T;
    } catch (error: any) {
      if (error instanceof ScreepsApiError) throw error;
      if (error?.name === 'AbortError') {
        throw new ScreepsApiError(408, endpoint, `请求超时 (${Math.round(timeoutMs / 1000)}s)`);
      }
      throw new ScreepsApiError(0, endpoint, error?.message ? String(error.message) : '网络请求失败');
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  getMe(): Promise<ScreepsMeResponse> {
    return this.get<ScreepsMeResponse>('/api/auth/me');
  }

  getServerVersion(): Promise<ScreepsVersionResponse> {
    return this.get<ScreepsVersionResponse>('/api/version');
  }

  signInWithPassword(email: string, password: string): Promise<ScreepsSignInResponse> {
    return this.post<ScreepsSignInResponse>('/api/auth/signin', {email, password});
  }

  getShardsInfo(): Promise<ScreepsShardsInfoResponse> {
    return this.get<ScreepsShardsInfoResponse>('/api/game/shards/info');
  }

  getGameTime(shard?: string): Promise<ScreepsGameTimeResponse> {
    return this.get<ScreepsGameTimeResponse>('/api/game/time', shard ? {shard} : {}, {shard});
  }

  getUserRooms(userId: string): Promise<ScreepsUserRoomsResponse> {
    return this.get<ScreepsUserRoomsResponse>('/api/user/rooms', {id: userId});
  }

  getUserOverview(interval: 8 | 180 | 1440 | number = 8, statName = 'energyHarvested'): Promise<ScreepsUserOverviewResponse> {
    return this.get<ScreepsUserOverviewResponse>('/api/user/overview', {interval, statName});
  }

  getRoomOverview(room: string, shard?: string, interval = 8): Promise<ScreepsRoomOverviewResponse> {
    return this.get<ScreepsRoomOverviewResponse>('/api/game/room-overview', {room, interval, shard}, {shard});
  }

  getRoomObjects(room: string, shard?: string): Promise<ScreepsRoomObjectsResponse> {
    return this.get<ScreepsRoomObjectsResponse>('/api/game/room-objects', {room, shard}, {shard});
  }

  async getRoomTerrainEncoded(room: string, shard?: string): Promise<string | null> {
    try {
      const payload = await this.get<ScreepsRoomTerrainResponse>(
        '/api/game/room-terrain',
        {room, encoded: 1, shard},
        {shard},
      );
      const encoded = payload?.terrain?.[0]?.terrain;
      return typeof encoded === 'string' && encoded.length === 2500 ? encoded : null;
    } catch {
      return null;
    }
  }

  getExperimentalNukes(): Promise<ScreepsExperimentalNukesResponse> {
    return this.get<ScreepsExperimentalNukesResponse>('/api/experimental/nukes');
  }

  getExperimentalPvp(interval = 100): Promise<ScreepsExperimentalPvpResponse> {
    return this.get<ScreepsExperimentalPvpResponse>('/api/experimental/pvp', {interval});
  }

  async getBadgeSvg(username: string, options: RequestOptions = {}): Promise<string | null> {
    const trimmed = String(username ?? '').trim();
    if (!trimmed) return null;

    const url = new URL(`${resolveApiRoot(options.shard, this.serverUrl)}/user/badge-svg`);
    url.searchParams.set('username', trimmed);

    const headers: Record<string, string> = {
      Accept: 'image/svg+xml, text/plain, */*',
    };
    if (this.token) {
      headers['X-Token'] = this.token;
      headers['X-Username'] = this.token;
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
      const response = await this.fetchFn(url.toString(), init);
      if (!response.ok) return null;
      const rawText = await response.text();
      const cleaned = sanitizeSvgXml(rawText);
      return cleaned || null;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  sendConsole(expression: string, shard?: string): Promise<ScreepsConsolePostResponse> {
    const body: Record<string, string> = {expression};
    if (shard) body.shard = shard;
    return this.post<ScreepsConsolePostResponse>('/api/user/console', body, {}, {shard});
  }
}

function formatApiErrorMessage(status: number, detail: unknown): string {
  const detailText = detail ? String(detail) : '';
  if (status === 401 || status === 403 || detailText.toLowerCase() === 'unauthorized') {
    return `认证失败 (${status || 401})：Token 无效或已过期`;
  }
  if (status === 429) {
    return '请求过于频繁 (429)，请稍后再试';
  }
  return `Screeps API ${status}: ${detailText || '未知错误'}`;
}
