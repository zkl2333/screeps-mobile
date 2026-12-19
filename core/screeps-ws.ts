import {t} from './i18n/index.ts';
import {inferServerPreset, resolveWsUrl} from './screeps-routing.ts';
import type {ScreepsApiClient} from './screeps-api.ts';
import {
  recoverSessionToken,
  reportSessionTokenRotation,
  resolveSessionToken,
  subscribeSessionTokenRecovery,
} from './screeps-token-session.ts';
import {
  isGlobalWsLifecyclePaused,
  registerManagedWsClient,
  unregisterManagedWsClient,
} from './ws-lifecycle.ts';

const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 15_000, 60_000];

export type ScreepsWsFrame =
  | {type: 'sockjs_open'}
  | {type: 'heartbeat'}
  | {type: 'auth_ok'; token?: string}
  | {type: 'auth_failed'}
  | {type: 'server_time'; time: number | null}
  | {type: 'channel_error'; channel: string; targetChannel: string; error: string}
  | {type: 'mapVisual'; channel: string; userId: string; shard: string; payload: string | null}
  | {
      type: 'console';
      userId: string;
      shard: string;
      logs: string[];
      results: string[];
      error: string | null;
      receivedAt?: string;
    }
  | {
      type: 'cpu';
      userId: string;
      shard: string | null;
      cpu: number | null;
      cpuLimit: number | null;
      bucket: number | null;
      memory: number | null;
      memoryLimit: number | null;
      receivedAt?: string;
    }
  | {type: 'roomMap2'; channel: string; shard: string; room: string; payload: Record<string, unknown>}
  | {type: 'room'; channel: string; shard: string; room: string; payload: Record<string, unknown>}
  | {type: 'channel'; channel: string; payload: Record<string, unknown>}
  | {type: 'unknown'; raw: string};

export interface ScreepsWsStatus {
  enabled: boolean;
  connected: boolean;
  authenticated: boolean;
  connGen?: number;
  authFailed?: boolean;
  paused?: boolean;
  userId: string | null;
  reconnectAttempts: number;
  lastConnectedAt: string | null;
  lastMessageAt: string | null;
  lastError: string | null;
  disconnectedSince: string | null;
  subscribedChannels: number;
}

export interface WebSocketLike {
  readyState?: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  ping?: () => void;
  addEventListener?: (type: string, listener: (event: any) => void) => void;
  onopen?: ((event: any) => void) | null;
  onmessage?: ((event: any) => void) | null;
  onclose?: ((event: any) => void) | null;
  onerror?: ((event: any) => void) | null;
}

export interface WebSocketConstructorLike {
  new (url: string): WebSocketLike;
}

export interface ScreepsWsClientOptions {
  serverUrl: string;
  token: string;
  defaultShard?: string;
  userId?: string | null;
  api?: Pick<ScreepsApiClient, 'get'> | null;
  enabled?: boolean;
  subscribeUserStreams?: boolean;
  autoManageLifecycle?: boolean;
  WebSocketImpl?: WebSocketConstructorLike;
  pingIntervalMs?: number;
  staleTimeoutMs?: number;
  orphanUnsubscribeThrottleMs?: number;
  reconnectDelaysMs?: number[];
  onConsole?: (frame: Extract<ScreepsWsFrame, {type: 'console'}> & {receivedAt: string}) => void | Promise<void>;
  onCpu?: (frame: Extract<ScreepsWsFrame, {type: 'cpu'}> & {receivedAt: string}) => void | Promise<void>;
  onServerTime?: (time: number | null) => void;
  onStateChange?: (status: ScreepsWsStatus) => void;
  logger?: Pick<Console, 'warn'>;
}

export function buildScreepsWsUrl(serverUrl: string): string {
  return resolveWsUrl(serverUrl);
}

export function parseScreepsWsFrame(rawText: unknown, defaultShard = 'shard0'): ScreepsWsFrame[] {
  const text = typeof rawText === 'string' ? rawText.trim() : String(rawText ?? '').trim();
  if (!text) return [];
  if (text === 'o') return [{type: 'sockjs_open'}];
  if (text === 'h') return [{type: 'heartbeat'}];

  if (text.startsWith('a[')) {
    try {
      const inner = JSON.parse(text.slice(1));
      if (Array.isArray(inner)) {
        return inner.flatMap(item => parseScreepsWsFrame(item, defaultShard));
      }
    } catch {
      return [{type: 'unknown', raw: text}];
    }
  }

  if (text === 'auth ok' || text.startsWith('auth ok ')) {
    const nextToken = text.slice('auth ok'.length).trim();
    return [nextToken ? {type: 'auth_ok', token: nextToken} : {type: 'auth_ok'}];
  }
  if (text.startsWith('auth failed')) {
    return [{type: 'auth_failed'}];
  }
  if (text.startsWith('time ')) {
    const t = Number(text.slice(5));
    return [{type: 'server_time', time: Number.isFinite(t) ? t : null}];
  }

  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed) || parsed.length < 2) return [{type: 'unknown', raw: text}];
      const [channel, payload] = parsed;
      if (typeof channel !== 'string') {
        return [{type: 'unknown', raw: text}];
      }

      if (channel.startsWith('err@')) {
        const targetChannel = channel.slice(4);
        if (!targetChannel) {
          return [{type: 'unknown', raw: text}];
        }
        const errorMessage =
          typeof payload === 'string'
            ? payload
            : payload && typeof payload === 'object'
              ? typeof (payload as Record<string, unknown>).error === 'string'
                ? String((payload as Record<string, unknown>).error)
                : typeof (payload as Record<string, unknown>).message === 'string'
                  ? String((payload as Record<string, unknown>).message)
                  : JSON.stringify(payload)
              : String(payload ?? '');
        return [
          {
            type: 'channel_error',
            channel,
            targetChannel,
            error: errorMessage,
          },
        ];
      }

      const mapVisualMatch = channel.match(/^mapVisual:([^/]+)(?:\/([^/]+))?$/);
      if (mapVisualMatch) {
        if (payload !== null && typeof payload !== 'string') {
          return [{type: 'unknown', raw: text}];
        }
        return [
          {
            type: 'mapVisual',
            channel,
            userId: mapVisualMatch[1],
            shard: mapVisualMatch[2] || defaultShard,
            payload: typeof payload === 'string' ? payload : null,
          },
        ];
      }

      if (!payload || typeof payload !== 'object') {
        return [{type: 'unknown', raw: text}];
      }

      const obj = payload as Record<string, any>;

      const consoleMatch = channel.match(/^user:([^/]+)\/console$/);
      if (consoleMatch) {
        return [
          {
            type: 'console',
            userId: consoleMatch[1],
            shard: obj.shard || defaultShard,
            logs: Array.isArray(obj.messages?.log) ? obj.messages.log.map(String) : [],
            results: Array.isArray(obj.messages?.results) ? obj.messages.results.map(String) : [],
            error: typeof obj.error === 'string' && obj.error ? obj.error : null,
          },
        ];
      }

      const cpuMatch = channel.match(/^user:([^/]+)\/cpu$/);
      if (cpuMatch) {
        // Official multi-shard servers emit `user:<id>/cpu` without `shard` or `bucket`
        // (account-level telemetry). Never fabricate a shard assignment when `obj.shard` is absent.
        const explicitShard =
          typeof obj.shard === 'string' && obj.shard.trim() ? obj.shard.trim() : null;
        return [
          {
            type: 'cpu',
            userId: cpuMatch[1],
            shard: explicitShard,
            cpu: finiteOrNull(obj.cpu),
            cpuLimit: finiteOrNull(obj.cpuLimit),
            bucket: finiteOrNull(obj.bucket),
            memory: finiteOrNull(obj.memory),
            memoryLimit: finiteOrNull(obj.memoryLimit),
          },
        ];
      }

      const roomMapMatch = channel.match(/^roomMap2:(?:([^/]+)\/)?([EW]\d+[NS]\d+)$/);
      if (roomMapMatch) {
        return [
          {
            type: 'roomMap2',
            channel,
            shard: roomMapMatch[1] || defaultShard,
            room: roomMapMatch[2],
            payload: obj,
          },
        ];
      }

      const roomMatch = channel.match(/^room:(?:([^/]+)\/)?([EW]\d+[NS]\d+)$/);
      if (roomMatch) {
        return [
          {
            type: 'room',
            channel,
            shard: roomMatch[1] || defaultShard,
            room: roomMatch[2],
            payload: obj,
          },
        ];
      }

      return [{type: 'channel', channel, payload: obj}];
    } catch {
      return [{type: 'unknown', raw: text}];
    }
  }

  return [{type: 'unknown', raw: text}];
}

function finiteOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export class ScreepsWsClient {
  private serverUrl: string;
  private token: string;
  private defaultShard: string;
  private userId: string | null;
  private api: Pick<ScreepsApiClient, 'get'> | null;
  private enabled: boolean;
  private subscribeUserStreams: boolean;
  private autoManageLifecycle: boolean;
  private WebSocketImpl: WebSocketConstructorLike | undefined;
  private pingIntervalMs: number;
  private staleTimeoutMs: number;
  private orphanUnsubscribeThrottleMs: number;
  private reconnectDelaysMs: number[];
  private onConsole?: ScreepsWsClientOptions['onConsole'];
  private onCpu?: ScreepsWsClientOptions['onCpu'];
  private onServerTime?: ScreepsWsClientOptions['onServerTime'];
  private onStateChange?: ScreepsWsClientOptions['onStateChange'];
  private logger: Pick<Console, 'warn'>;

  private ws: WebSocketLike | null = null;
  private connectPromise: Promise<void> | null = null;
  private connectSeq = 0;
  private stopped = false;
  private paused = false;
  private connected = false;
  private authenticated = false;
  private connGen = 0;
  private authFailed = false;
  private rotatedToken?: string;
  private sentAuthToken: string | null = null;
  private recoveringAuth = false;
  private recoveryAttempted = false;
  private unsubTokenRecovery: (() => void) | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private lastConnectedAt: string | null = null;
  private lastMessageAt: string | null = null;
  private lastError: string | null = null;
  private disconnectedSince: string | null = null;
  private channelListeners = new Map<string, Set<(event: any) => void>>();
  private orphanUnsubscribeSentAt = new Map<string, number>();

  constructor(options: ScreepsWsClientOptions) {
    this.serverUrl = options.serverUrl;
    this.token = options.token;
    this.defaultShard = options.defaultShard ?? 'shard0';
    this.userId = options.userId ?? null;
    this.api = options.api ?? null;
    this.enabled = options.enabled ?? true;
    this.subscribeUserStreams = options.subscribeUserStreams ?? true;
    this.autoManageLifecycle = options.autoManageLifecycle ?? true;
    this.WebSocketImpl = options.WebSocketImpl ?? (globalThis.WebSocket as unknown as WebSocketConstructorLike);
    this.pingIntervalMs = options.pingIntervalMs ?? 25_000;
    this.staleTimeoutMs = options.staleTimeoutMs ?? 90_000;
    this.orphanUnsubscribeThrottleMs = options.orphanUnsubscribeThrottleMs ?? 3000;
    this.reconnectDelaysMs = options.reconnectDelaysMs ?? RECONNECT_DELAYS_MS;
    this.onConsole = options.onConsole;
    this.onCpu = options.onCpu;
    this.onServerTime = options.onServerTime;
    this.onStateChange = options.onStateChange;
    this.logger = options.logger ?? console;
  }

  subscribeChannel(channel: string, listener: (event: any) => void): () => void {
    if (typeof channel !== 'string' || !channel.trim()) {
      throw new Error('channel must be a non-empty string');
    }
    if (typeof listener !== 'function') {
      throw new Error('listener must be a function');
    }
    const normalizedChannel = channel.trim();
    this.orphanUnsubscribeSentAt.delete(normalizedChannel);
    let listeners = this.channelListeners.get(normalizedChannel);
    const wasEmpty = !listeners || listeners.size === 0;
    if (!listeners) {
      listeners = new Set();
      this.channelListeners.set(normalizedChannel, listeners);
    }
    listeners.add(listener);

    if (wasEmpty && this.isSocketReady()) {
      this.safeSend(`subscribe ${normalizedChannel}`);
    }

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const current = this.channelListeners.get(normalizedChannel);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.channelListeners.delete(normalizedChannel);
        if (this.isSocketReady()) {
          this.safeSend(`unsubscribe ${normalizedChannel}`);
        }
      }
    };
  }

  isPaused(): boolean {
    return this.paused;
  }

  isPrimaryUserStream(): boolean {
    return this.subscribeUserStreams;
  }

  getStaleTimeoutMs(): number {
    return this.staleTimeoutMs;
  }

  async start(): Promise<void> {
    if (!this.enabled) return;
    this.stopped = false;
    this.paused = false;
    this.ensureTokenRecoverySubscription();
    if (this.autoManageLifecycle) {
      registerManagedWsClient(this);
      if (isGlobalWsLifecyclePaused()) {
        this.pause();
        return;
      }
    }
    if (this.ws && (this.ws.readyState === undefined || this.ws.readyState === 0 || this.ws.readyState === 1)) {
      return;
    }
    if (this.connectPromise) {
      await this.connectPromise;
      return;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempts = 0;
    await this.connect();
  }

  pause(): void {
    if (this.stopped || this.paused) return;
    this.paused = true;
    this.recoveringAuth = false;
    this.connectSeq += 1;
    this.connectPromise = null;
    this.stopPing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      try {
        socket.close(1000, 'paused');
      } catch {
        // ignore close errors
      }
    }
    this.connected = false;
    this.authenticated = false;
    this.emitState();
  }

  resume(): void {
    if (this.stopped || !this.paused || !this.enabled) return;
    this.paused = false;
    if (this.authFailed) {
      this.emitState();
      return;
    }
    this.reconnectAttempts = 0;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.emitState();
    void this.connect();
  }

  reconnect(): boolean {
    if (this.stopped || this.paused || !this.enabled) return false;
    this.ensureTokenRecoverySubscription();
    this.authFailed = false;
    this.recoveringAuth = false;
    this.recoveryAttempted = false;
    this.stopPing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempts = 0;
    const socket = this.ws;
    if (socket) {
      this.ws = null;
      this.connected = false;
      this.authenticated = false;
      if (!this.disconnectedSince) this.disconnectedSince = new Date().toISOString();
      try {
        socket.close(4000, 'reconnect');
      } catch {
        // ignore close errors
      }
      this.emitState();
      this.scheduleReconnect();
      return true;
    }
    void this.connect();
    return true;
  }

  stop(): void {
    this.stopped = true;
    this.paused = false;
    this.recoveringAuth = false;
    this.connectSeq += 1;
    this.connectPromise = null;
    this.unsubTokenRecovery?.();
    this.unsubTokenRecovery = null;
    if (this.autoManageLifecycle) {
      unregisterManagedWsClient(this);
    }
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.orphanUnsubscribeSentAt.clear();
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      try {
        socket.close(1000, 'shutdown');
      } catch {
        // ignore close errors
      }
    }
    this.connected = false;
    this.authenticated = false;
    this.emitState();
  }

  getStatus(): ScreepsWsStatus {
    return {
      enabled: this.enabled,
      connected: this.connected,
      authenticated: this.authenticated,
      connGen: this.connGen,
      authFailed: this.authFailed,
      paused: this.paused,
      userId: this.userId,
      reconnectAttempts: this.reconnectAttempts,
      lastConnectedAt: this.lastConnectedAt,
      lastMessageAt: this.lastMessageAt,
      lastError: this.lastError,
      disconnectedSince: this.disconnectedSince,
      subscribedChannels: this.channelListeners.size,
    };
  }

  private isSocketReady(): boolean {
    if (!this.ws || !this.authenticated) return false;
    return this.ws.readyState === undefined || this.ws.readyState === 1;
  }

  private safeSend(message: string): boolean {
    if (!this.ws) return false;
    try {
      this.ws.send(message);
      return true;
    } catch (error: any) {
      this.logger.warn?.(`Screeps WS send failed: ${error?.message || error}`);
      return false;
    }
  }

  private maybeSendOrphanUnsubscribe(channel: string): void {
    if (!channel || !this.isSocketReady()) return;
    const nowMs = Date.now();
    const lastSentAt = this.orphanUnsubscribeSentAt.get(channel) || 0;
    if (this.orphanUnsubscribeThrottleMs > 0 && nowMs - lastSentAt < this.orphanUnsubscribeThrottleMs) {
      return;
    }
    if (this.safeSend(`unsubscribe ${channel}`)) {
      this.orphanUnsubscribeSentAt.set(channel, nowMs);
    }
  }

  private dispatchChannelFrame(frame: Extract<ScreepsWsFrame, {channel: string}>, receivedAt: string): void {
    const targetChannel = frame.type === 'channel_error' ? frame.targetChannel : frame.channel;
    const listeners = this.channelListeners.get(targetChannel);
    if (!listeners || listeners.size === 0) {
      if (
        frame.type === 'room' ||
        frame.type === 'roomMap2' ||
        frame.type === 'mapVisual' ||
        frame.type === 'channel_error'
      ) {
        this.maybeSendOrphanUnsubscribe(targetChannel);
      }
      return;
    }
    const event = {...frame, receivedAt};
    for (const listener of [...listeners]) {
      try {
        void listener(event);
      } catch (error: any) {
        this.logger.warn?.(`Screeps WS channel listener error (${targetChannel}): ${error?.message || error}`);
      }
    }
  }

  private async resolveUserId(): Promise<string> {
    if (this.userId) return this.userId;
    if (!this.api) throw new Error('Screeps API client is required to resolve userId');
    const me = await this.api.get<{_id?: string}>('/api/auth/me');
    if (!me?._id) throw new Error('Failed to resolve Screeps userId from /api/auth/me');
    this.userId = me._id;
    return this.userId;
  }

  private ensureTokenRecoverySubscription(): void {
    if (this.unsubTokenRecovery) return;
    this.unsubTokenRecovery = subscribeSessionTokenRecovery(
      this.serverUrl,
      this.token,
      nextToken => {
        if (this.stopped || this.paused) return;
        this.rotatedToken = nextToken;
        if (!this.authFailed) return;
        this.authFailed = false;
        this.recoveringAuth = false;
        this.recoveryAttempted = false;
        this.lastError = null;
        this.reconnectAttempts = 0;
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        this.emitState();
        void this.connect();
      },
    );
  }

  private async connect(): Promise<void> {
    if (this.stopped || this.paused) return;
    this.ensureTokenRecoverySubscription();
    if (this.connectPromise) {
      await this.connectPromise;
      return;
    }
    if (this.ws && (this.ws.readyState === undefined || this.ws.readyState === 0 || this.ws.readyState === 1)) {
      return;
    }

    const seq = ++this.connectSeq;
    const promise = (async () => {
      if (typeof this.WebSocketImpl !== 'function') {
        this.lastError = 'WebSocket implementation unavailable';
        this.emitState();
        return;
      }

      if (this.subscribeUserStreams && !this.userId) {
        try {
          await this.resolveUserId();
        } catch (error: any) {
          if (this.stopped || this.paused || seq !== this.connectSeq) return;
          this.lastError = error?.message || String(error);
          if (!this.disconnectedSince) this.disconnectedSince = new Date().toISOString();
          this.emitState();
          this.scheduleReconnect();
          return;
        }
      }

      if (this.stopped || this.paused || seq !== this.connectSeq) return;
      if (this.ws && (this.ws.readyState === undefined || this.ws.readyState === 0 || this.ws.readyState === 1)) {
        return;
      }

      const wsUrl = buildScreepsWsUrl(this.serverUrl);
      const socket = new this.WebSocketImpl(wsUrl);
      if (this.stopped || this.paused || seq !== this.connectSeq) {
        try {
          socket.close(1000, this.paused ? 'paused' : 'shutdown');
        } catch {
          // ignore close errors
        }
        return;
      }
      this.ws = socket;

      const handleOpen = () => {
        if (this.ws !== socket || this.stopped || this.paused) return;
        this.connected = true;
        this.authenticated = false;
        this.lastConnectedAt = new Date().toISOString();
        this.lastMessageAt = this.lastConnectedAt;
        this.lastError = null;
        this.emitState();
        const authToken =
          resolveSessionToken(this.serverUrl, this.token, this.rotatedToken) ?? this.token;
        this.sentAuthToken = authToken;
        socket.send(`auth ${authToken}`);
        this.startPing();
      };

      const handleMessage = (event: any) => {
        if (this.ws !== socket || this.stopped || this.paused) return;
        const nowIso = new Date().toISOString();
        this.lastMessageAt = nowIso;
        const data = typeof event?.data === 'string' ? event.data : String(event?.data ?? '');
        const frames = parseScreepsWsFrame(data, this.defaultShard);
        for (const frame of frames) {
          if (frame.type === 'auth_ok') {
            if (frame.token) {
              this.rotatedToken = frame.token;
              reportSessionTokenRotation(this.serverUrl, this.token, frame.token);
            }
            this.authFailed = false;
            this.recoveringAuth = false;
            this.recoveryAttempted = false;
            this.connGen++;
            this.authenticated = true;
            this.reconnectAttempts = 0;
            this.disconnectedSince = null;
            this.lastError = null;
            this.orphanUnsubscribeSentAt.clear();
            if (this.subscribeUserStreams && this.userId) {
              socket.send(`subscribe user:${this.userId}/console`);
              socket.send(`subscribe user:${this.userId}/cpu`);
            }
            for (const [channel, listeners] of this.channelListeners.entries()) {
              if (listeners.size > 0) {
                this.safeSend(`subscribe ${channel}`);
              }
            }
            this.emitState();
          } else if (frame.type === 'auth_failed') {
            const failedToken = this.sentAuthToken ?? this.token;
            if (this.recoveryAttempted || this.recoveringAuth) {
              this.recoveringAuth = false;
              this.authFailed = true;
              this.connected = false;
              this.authenticated = false;
              this.lastError = t('account.wsErrors.authFailed');
              this.stopPing();
              this.ws = null;
              if (!this.disconnectedSince) this.disconnectedSince = new Date().toISOString();
              this.emitState();
              try {
                socket.close();
              } catch {
                // ignore close errors
              }
              return;
            }
            this.recoveryAttempted = true;
            this.recoveringAuth = true;
            this.stopPing();
            this.ws = null;
            this.connected = false;
            this.authenticated = false;
            const recoverySeq = this.connectSeq;
            try {
              socket.close();
            } catch {
              // ignore close errors
            }
            void recoverSessionToken(this.serverUrl, this.token, failedToken)
              .then(nextToken => {
                if (this.stopped || this.paused || recoverySeq !== this.connectSeq) return;
                this.recoveringAuth = false;
                if (nextToken) {
                  this.rotatedToken = nextToken;
                  this.authFailed = false;
                  this.lastError = null;
                  this.reconnectAttempts = 0;
                  void this.connect();
                  return;
                }
                this.authFailed = true;
                this.authenticated = false;
                this.lastError = t('account.wsErrors.authFailed');
                if (!this.disconnectedSince) this.disconnectedSince = new Date().toISOString();
                this.emitState();
              })
              .catch(() => {
                if (this.stopped || this.paused || recoverySeq !== this.connectSeq) return;
                this.recoveringAuth = false;
                this.authFailed = true;
                this.authenticated = false;
                this.lastError = t('account.wsErrors.authFailed');
                if (!this.disconnectedSince) this.disconnectedSince = new Date().toISOString();
                this.emitState();
              });
            return;
          } else if (frame.type === 'server_time') {
            this.onServerTime?.(frame.time);
          } else if (frame.type === 'console') {
            void this.onConsole?.({...frame, receivedAt: nowIso});
          } else if (frame.type === 'cpu') {
            void this.onCpu?.({...frame, receivedAt: nowIso});
          } else if (
            frame.type === 'roomMap2' ||
            frame.type === 'room' ||
            frame.type === 'mapVisual' ||
            frame.type === 'channel' ||
            frame.type === 'channel_error'
          ) {
            this.dispatchChannelFrame(frame, nowIso);
          }
        }
      };

      const handleClose = () => {
        if (this.ws !== socket) return;
        this.stopPing();
        this.ws = null;
        this.connected = false;
        this.authenticated = false;
        if (!this.disconnectedSince) this.disconnectedSince = new Date().toISOString();
        this.emitState();
        if (!this.stopped && !this.paused && !this.authFailed && !this.recoveringAuth) {
          this.scheduleReconnect();
        }
      };

      const handleError = (err: any) => {
        if (this.ws !== socket || this.stopped || this.paused) return;
        const message = err?.message || err?.error?.message || t('account.wsErrors.connectionError');
        this.lastError = String(message);
        this.logger.warn?.(`Screeps WS error: ${this.lastError}`);
        this.emitState();
      };

      if (typeof socket.addEventListener === 'function') {
        socket.addEventListener('open', handleOpen);
        socket.addEventListener('message', handleMessage);
        socket.addEventListener('close', handleClose);
        socket.addEventListener('error', handleError);
      } else {
        socket.onopen = handleOpen;
        socket.onmessage = handleMessage;
        socket.onclose = handleClose;
        socket.onerror = handleError;
      }
    })().finally(() => {
      if (this.connectPromise === promise) {
        this.connectPromise = null;
      }
    });

    this.connectPromise = promise;
    await promise;
  }

  private startPing(): void {
    this.stopPing();
    if (this.pingIntervalMs <= 0) return;
    this.pingTimer = setInterval(() => {
      if (!this.ws || !this.connected) return;
      const lastMsgMs = this.lastMessageAt ? new Date(this.lastMessageAt).getTime() : 0;
      if (this.staleTimeoutMs > 0 && lastMsgMs && Date.now() - lastMsgMs > this.staleTimeoutMs) {
        this.lastError = t('account.wsErrors.heartbeatTimeout');
        try {
          this.ws.close();
        } catch {
          // ignore
        }
        return;
      }
      try {
        if (typeof this.ws.ping === 'function') {
          this.ws.ping();
        } else {
          this.ws.send('ping');
        }
      } catch {
        // ignore send errors, close handler will reconnect
      }
    }, this.pingIntervalMs);
    (this.pingTimer as any)?.unref?.();
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private scheduleReconnect(): void {
    if (
      this.stopped ||
      this.paused ||
      this.authFailed ||
      this.recoveringAuth ||
      this.reconnectTimer
    ) {
      return;
    }
    const idx = Math.min(this.reconnectAttempts, this.reconnectDelaysMs.length - 1);
    const delayMs = this.reconnectDelaysMs[idx] || 5000;
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delayMs);
    (this.reconnectTimer as any)?.unref?.();
  }

  private emitState(): void {
    this.onStateChange?.(this.getStatus());
  }
}

export interface WsChannelShardMode {
  isCustomServer: boolean;
  useShardless: boolean;
  triedFallback: boolean;
}

/**
 * Private (`custom`) servers run `@screeps/backend`, which subscribes to unprefixed channels
 * (`room:<roomName>`, `roomMap2:<roomName>`, `mapVisual:<userId>`) and ignores unknown sharded
 * channels silently without emitting `channel_error`. Start custom servers shardless-first and
 * reserve `shard` prefixes for official presets unless a private multi-shard channel error arrives.
 */
export function createWsChannelShardMode(serverUrl: string): WsChannelShardMode {
  const isCustomServer = inferServerPreset(serverUrl) === 'custom';
  return {
    isCustomServer,
    useShardless: isCustomServer,
    triedFallback: false,
  };
}

export function resolveWsChannelShard(
  shard: string | undefined,
  mode: WsChannelShardMode,
): string | undefined {
  const cleanShard = String(shard ?? '').trim();
  if (!cleanShard || mode.useShardless) return undefined;
  return cleanShard;
}

export function fallbackWsChannelShardMode(
  mode: WsChannelShardMode,
  shard: string | undefined,
  options?: {allowOfficialShardlessFallback?: boolean},
): WsChannelShardMode | null {
  const cleanShard = String(shard ?? '').trim();
  if (!cleanShard || mode.triedFallback) return null;
  if (!mode.isCustomServer && !options?.allowOfficialShardlessFallback) {
    return null;
  }
  return {
    isCustomServer: mode.isCustomServer,
    useShardless: !mode.useShardless,
    triedFallback: true,
  };
}
