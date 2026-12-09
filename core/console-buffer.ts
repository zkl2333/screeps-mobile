export interface ConsoleLogEntry {
  id: number;
  shard: string;
  gameTick: number | null;
  isError: boolean;
  channel: 'console' | 'result' | 'error' | 'command' | string;
  message: string;
  createdAt: string;
}

export interface ShardLiveState {
  shard: string;
  cpu: number | null;
  cpuLimit: number | null;
  bucket: number | null;
  memory: number | null;
  memoryLimit: number | null;
  gameTick: number | null;
  lastWsAt: string | null;
  updatedAt: string | null;
}

export interface AccountLiveTelemetry {
  cpu: number | null;
  cpuLimit: number | null;
  bucket: number | null;
  memory: number | null;
  memoryLimit: number | null;
  updatedAt: string | null;
}

export interface ConsoleBufferFilters {
  shard?: string;
  errorOnly?: boolean | string;
  isError?: boolean | string;
  q?: string;
  limit?: number;
}

export interface ConsoleBufferOptions {
  defaultShard?: string;
  maxLogs?: number;
  onLog?: ((entry: ConsoleLogEntry) => void) | null;
  onCpu?: ((state: ShardLiveState) => void) | null;
  now?: () => string;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(num)));
}

function finiteOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * In-memory ring buffer for official Screeps WebSocket console logs and per-shard CPU/Bucket telemetry.
 * Default capacity keeps the latest 500 log entries.
 */
export class ConsoleStreamBuffer {
  readonly defaultShard: string;
  readonly maxLogs: number;
  private onLog: ((entry: ConsoleLogEntry) => void) | null;
  private onCpu: ((state: ShardLiveState) => void) | null;
  private now: () => string;

  private nextId = 1;
  private logs: ConsoleLogEntry[] = [];
  private shardStates = new Map<string, ShardLiveState>();
  private accountTelemetry: AccountLiveTelemetry = {
    cpu: null,
    cpuLimit: null,
    bucket: null,
    memory: null,
    memoryLimit: null,
    updatedAt: null,
  };
  updatedAt: string | null = null;

  constructor({
    defaultShard = 'shard0',
    maxLogs = 500,
    onLog = null,
    onCpu = null,
    now = () => new Date().toISOString(),
  }: ConsoleBufferOptions = {}) {
    this.defaultShard = defaultShard;
    this.maxLogs = clampInt(maxLogs, 50, 10_000, 500);
    this.onLog = onLog;
    this.onCpu = onCpu;
    this.now = now;
  }

  private ensureShardState(shard: string): ShardLiveState {
    const key = String(shard || this.defaultShard || 'shard0');
    let state = this.shardStates.get(key);
    if (!state) {
      state = {
        shard: key,
        cpu: null,
        cpuLimit: null,
        bucket: null,
        memory: null,
        memoryLimit: null,
        gameTick: null,
        lastWsAt: null,
        updatedAt: null,
      };
      this.shardStates.set(key, state);
    }
    return state;
  }

  appendEntry({
    shard,
    gameTick = null,
    isError = false,
    channel = isError ? 'error' : 'console',
    message,
    createdAt = this.now(),
  }: {
    shard?: string;
    gameTick?: number | null;
    isError?: boolean;
    channel?: string;
    message: string;
    createdAt?: string;
  }): ConsoleLogEntry {
    const resolvedShard = String(shard || this.defaultShard || 'shard0');
    const state = this.ensureShardState(resolvedShard);
    const resolvedTick =
      Number.isFinite(Number(gameTick)) && gameTick !== null
        ? Math.floor(Number(gameTick))
        : state.gameTick;

    const entry: ConsoleLogEntry = {
      id: this.nextId++,
      shard: resolvedShard,
      gameTick: resolvedTick,
      isError: Boolean(isError),
      channel: String(channel || (isError ? 'error' : 'console')),
      message: String(message ?? '').slice(0, 4000),
      createdAt,
    };

    this.logs.push(entry);
    if (this.logs.length > this.maxLogs) {
      this.logs.splice(0, this.logs.length - this.maxLogs);
    }

    this.updatedAt = createdAt;
    this.onLog?.(entry);
    return entry;
  }

  ingestConsoleFrame(
    frame: {
      shard?: string;
      receivedAt?: string;
      gameTick?: number | null;
      logs?: unknown[];
      results?: unknown[];
      error?: string | null;
    } = {},
  ): ConsoleLogEntry[] {
    const shard = String(frame.shard || this.defaultShard || 'shard0');
    const receivedAt = frame.receivedAt || this.now();
    const state = this.ensureShardState(shard);
    state.lastWsAt = receivedAt;
    state.updatedAt = receivedAt;
    this.updatedAt = receivedAt;

    const resolvedTick =
      Number.isFinite(Number(frame.gameTick)) && frame.gameTick !== null && frame.gameTick !== undefined
        ? Math.floor(Number(frame.gameTick))
        : state.gameTick;

    const appended: ConsoleLogEntry[] = [];
    const logs = Array.isArray(frame.logs) ? frame.logs : [];
    for (const rawLine of logs) {
      const text = String(rawLine ?? '');
      if (!text) continue;
      appended.push(
        this.appendEntry({
          shard,
          gameTick: resolvedTick,
          isError: false,
          channel: 'console',
          message: text,
          createdAt: receivedAt,
        }),
      );
    }

    const results = Array.isArray(frame.results) ? frame.results : [];
    for (const rawResult of results) {
      const text = String(rawResult ?? '');
      if (!text) continue;
      appended.push(
        this.appendEntry({
          shard,
          gameTick: resolvedTick,
          isError: false,
          channel: 'result',
          message: text,
          createdAt: receivedAt,
        }),
      );
    }

    if (typeof frame.error === 'string' && frame.error.trim()) {
      appended.push(
        this.appendEntry({
          shard,
          gameTick: resolvedTick,
          isError: true,
          channel: 'error',
          message: frame.error,
          createdAt: receivedAt,
        }),
      );
    }

    return appended;
  }

  ingestCpuFrame(
    frame: {
      shard?: string | null;
      receivedAt?: string;
      cpu?: unknown;
      cpuLimit?: unknown;
      bucket?: unknown;
      memory?: unknown;
      memoryLimit?: unknown;
      gameTick?: unknown;
    } = {},
  ): ShardLiveState | null {
    const receivedAt = frame.receivedAt || this.now();
    const cpu = finiteOrNull(frame.cpu);
    const cpuLimit = finiteOrNull(frame.cpuLimit);
    const bucket = finiteOrNull(frame.bucket);
    const memory = finiteOrNull(frame.memory);
    const memoryLimit = finiteOrNull(frame.memoryLimit);
    const gameTick = finiteOrNull(frame.gameTick);

    const explicitShard =
      typeof frame.shard === 'string' && frame.shard.trim() ? frame.shard.trim() : null;

    if (!explicitShard) {
      if (cpu !== null) this.accountTelemetry.cpu = cpu;
      if (cpuLimit !== null) this.accountTelemetry.cpuLimit = cpuLimit;
      if (bucket !== null) this.accountTelemetry.bucket = bucket;
      if (memory !== null) this.accountTelemetry.memory = memory;
      if (memoryLimit !== null) this.accountTelemetry.memoryLimit = memoryLimit;
      this.accountTelemetry.updatedAt = receivedAt;
      this.updatedAt = receivedAt;
      return null;
    }

    const state = this.ensureShardState(explicitShard);
    if (cpu !== null) state.cpu = cpu;
    if (cpuLimit !== null) state.cpuLimit = cpuLimit;
    if (bucket !== null) state.bucket = bucket;
    if (memory !== null) state.memory = memory;
    if (memoryLimit !== null) state.memoryLimit = memoryLimit;
    if (gameTick !== null) state.gameTick = Math.floor(gameTick);
    state.lastWsAt = receivedAt;
    state.updatedAt = receivedAt;
    this.updatedAt = receivedAt;

    const snapshot = {...state};
    this.onCpu?.(snapshot);
    return snapshot;
  }

  recordShardTimes(shardTimes: Record<string, unknown> = {}, recordedAt = this.now()): void {
    if (!shardTimes || typeof shardTimes !== 'object') return;
    for (const [shard, rawTick] of Object.entries(shardTimes)) {
      const tick = finiteOrNull(rawTick);
      if (!shard || tick === null) continue;
      const state = this.ensureShardState(shard);
      state.gameTick = Math.floor(tick);
      if (!state.updatedAt) state.updatedAt = recordedAt;
    }
  }

  clearLogs(shard?: string): void {
    if (!shard || shard === 'all') {
      this.logs = [];
      return;
    }
    this.logs = this.logs.filter(entry => entry.shard !== shard);
  }

  listLogs(filters: ConsoleBufferFilters = {}): ConsoleLogEntry[] {
    const shardFilter = filters.shard && filters.shard !== 'all' ? String(filters.shard) : null;
    const errorOnly =
      filters.errorOnly === true ||
      filters.errorOnly === 'true' ||
      filters.errorOnly === '1' ||
      filters.isError === true ||
      filters.isError === 'true' ||
      filters.isError === '1';
    const q = filters.q ? String(filters.q).trim().toLowerCase() : '';
    const limit = clampInt(filters.limit ?? this.maxLogs, 1, this.maxLogs, this.maxLogs);

    const matched: ConsoleLogEntry[] = [];
    for (const entry of this.logs) {
      if (shardFilter && entry.shard !== shardFilter) continue;
      if (errorOnly && !entry.isError) continue;
      if (q && !entry.message.toLowerCase().includes(q)) continue;
      matched.push({...entry});
    }

    if (matched.length <= limit) return matched;
    return matched.slice(matched.length - limit);
  }

  getLiveStatus(): {
    shards: ShardLiveState[];
    accountTelemetry: AccountLiveTelemetry;
    logCount: number;
    maxLogs: number;
    updatedAt: string | null;
  } {
    const shards = [...this.shardStates.values()]
      .map(s => ({...s}))
      .sort((a, b) => a.shard.localeCompare(b.shard));
    return {
      shards,
      accountTelemetry: {...this.accountTelemetry},
      logCount: this.logs.length,
      maxLogs: this.maxLogs,
      updatedAt: this.updatedAt,
    };
  }
}
