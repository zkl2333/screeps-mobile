import {create} from 'zustand';

import {t} from '@core/i18n';
import {
  ConsoleStreamBuffer,
  type AccountLiveTelemetry,
  type ConsoleLogEntry,
  type ShardLiveState,
} from '@core/console-buffer';
import {
  ConsoleFrameCoalescer,
  DEFAULT_CONSOLE_COALESCE_WINDOW_MS,
} from '@core/console-frame-coalescer';
import {
  createDemoAccountTelemetry,
  createDemoInitialLogs,
  createDemoShardTimes,
  evaluateDemoCommand,
} from '@core/mock-data';
import {ScreepsApiClient} from '@core/screeps-api';
import {ScreepsWsClient, type ScreepsWsStatus} from '@core/screeps-ws';

const INITIAL_WS_STATUS: ScreepsWsStatus = {
  enabled: false,
  connected: false,
  authenticated: false,
  paused: false,
  userId: null,
  reconnectAttempts: 0,
  lastConnectedAt: null,
  lastMessageAt: null,
  lastError: null,
  disconnectedSince: null,
  subscribedChannels: 0,
};

const INITIAL_ACCOUNT_TELEMETRY: AccountLiveTelemetry = {
  cpu: null,
  cpuLimit: null,
  bucket: null,
  memory: null,
  memoryLimit: null,
  updatedAt: null,
};

interface ConsoleState {
  logs: ConsoleLogEntry[];
  shardLiveStates: ShardLiveState[];
  accountTelemetry: AccountLiveTelemetry;
  wsStatus: ScreepsWsStatus;
  lastServerTime: number | null;
  filterShard: string;
  searchQuery: string;
  errorOnly: boolean;
  autoScroll: boolean;
  targetShard: string;
  targetShardLockedByUser: boolean;
  commandHistory: string[];
  sending: boolean;
  sendError: string | null;

  setFilterShard: (shard: string) => void;
  setSearchQuery: (q: string) => void;
  setErrorOnly: (errorOnly: boolean) => void;
  setAutoScroll: (autoScroll: boolean) => void;
  setTargetShard: (shard: string) => void;
  syncTargetShard: (shard: string) => void;
  clearLogs: () => void;
  recordShardTimes: (shardTimes: Record<string, number>) => void;
  startLiveWs: (params: {serverUrl: string; token: string; userId: string; defaultShard: string}) => void;
  reconnectWs: () => void;
  startDemoStream: () => void;
  stopAll: () => void;
  sendCommand: (
    expression: string,
    params: {mode: 'live' | 'demo'; serverUrl?: string; token?: string},
  ) => Promise<boolean>;
}

let bufferInstance = new ConsoleStreamBuffer({defaultShard: 'shard0', maxLogs: 500});
let wsInstance: ScreepsWsClient | null = null;
let wsSessionSeq = 0;
let frameCoalescer: ConsoleFrameCoalescer | null = null;
let demoTimer: ReturnType<typeof setInterval> | null = null;
let demoTickCounter = 68_421_905;

function cancelFrameCoalescer() {
  if (frameCoalescer) {
    frameCoalescer.cancel();
  }
}

function syncFromBuffer(
  set: (partial: Partial<ConsoleState>) => void,
  extra?: Partial<ConsoleState>,
) {
  const status = bufferInstance.getLiveStatus();
  set({
    logs: bufferInstance.listLogs({limit: 500}),
    shardLiveStates: status.shards,
    accountTelemetry: status.accountTelemetry,
    ...extra,
  });
}

function stopDemoTimer() {
  if (demoTimer) {
    clearInterval(demoTimer);
    demoTimer = null;
  }
}

function stopWsClient() {
  if (wsInstance) {
    wsInstance.stop();
    wsInstance = null;
  }
}

export const useConsoleStore = create<ConsoleState>((set, get) => ({
  logs: [],
  shardLiveStates: [],
  accountTelemetry: INITIAL_ACCOUNT_TELEMETRY,
  wsStatus: INITIAL_WS_STATUS,
  lastServerTime: null,
  filterShard: 'all',
  searchQuery: '',
  errorOnly: false,
  autoScroll: true,
  targetShard: 'shard0',
  targetShardLockedByUser: false,
  commandHistory: ['Game.time', 'Game.cpu.bucket', 'Object.keys(Game.rooms)'],
  sending: false,
  sendError: null,

  setFilterShard: shard => set({filterShard: shard}),
  setSearchQuery: q => set({searchQuery: q}),
  setErrorOnly: errorOnly => set({errorOnly}),
  setAutoScroll: autoScroll => set({autoScroll}),
  setTargetShard: shard => set({targetShard: shard, targetShardLockedByUser: true}),
  syncTargetShard: shard => {
    const clean = shard.trim();
    if (!clean || get().targetShard === clean) return;
    set({targetShard: clean});
  },

  clearLogs: () => {
    cancelFrameCoalescer();
    bufferInstance.clearLogs(get().filterShard);
    syncFromBuffer(set);
  },

  recordShardTimes: shardTimes => {
    bufferInstance.recordShardTimes(shardTimes);
    syncFromBuffer(set);
  },

  startLiveWs: ({serverUrl, token, userId, defaultShard}) => {
    wsSessionSeq += 1;
    const currentSessionSeq = wsSessionSeq;
    cancelFrameCoalescer();
    stopDemoTimer();
    stopWsClient();

    bufferInstance = new ConsoleStreamBuffer({defaultShard, maxLogs: 500});
    frameCoalescer = new ConsoleFrameCoalescer({
      windowMs: DEFAULT_CONSOLE_COALESCE_WINDOW_MS,
      onFlush: ({bufferDirty, lastServerTime}) => {
        if (currentSessionSeq !== wsSessionSeq) return;
        const partial: Partial<ConsoleState> = {};
        if (bufferDirty) {
          const status = bufferInstance.getLiveStatus();
          partial.logs = bufferInstance.listLogs({limit: 500});
          partial.shardLiveStates = status.shards;
          partial.accountTelemetry = status.accountTelemetry;
        }
        if (lastServerTime !== null) {
          partial.lastServerTime = lastServerTime;
        }
        if (Object.keys(partial).length > 0) {
          set(partial);
        }
      },
    });

    set({
      logs: [],
      shardLiveStates: [],
      accountTelemetry: INITIAL_ACCOUNT_TELEMETRY,
      targetShard: defaultShard,
      targetShardLockedByUser: false,
      filterShard: 'all',
      lastServerTime: null,
      sendError: null,
    });

    const api = new ScreepsApiClient({serverUrl, token});
    wsInstance = new ScreepsWsClient({
      serverUrl,
      token,
      userId,
      defaultShard,
      api,
      onConsole: frame => {
        if (currentSessionSeq !== wsSessionSeq) return;
        bufferInstance.ingestConsoleFrame(frame);
        frameCoalescer?.markBufferDirty();
      },
      onCpu: frame => {
        if (currentSessionSeq !== wsSessionSeq) return;
        bufferInstance.ingestCpuFrame(frame);
        frameCoalescer?.markBufferDirty();
      },
      onServerTime: time => {
        if (currentSessionSeq !== wsSessionSeq) return;
        if (time !== null) {
          frameCoalescer?.markServerTime(time);
        }
      },
      onStateChange: wsStatus => {
        if (currentSessionSeq !== wsSessionSeq) return;
        set({wsStatus});
      },
    });

    set({wsStatus: wsInstance.getStatus()});
    void wsInstance.start();
  },

  reconnectWs: () => {
    if (wsInstance) {
      wsInstance.reconnect();
    }
  },

  startDemoStream: () => {
    wsSessionSeq += 1;
    cancelFrameCoalescer();
    stopDemoTimer();
    stopWsClient();

    bufferInstance = new ConsoleStreamBuffer({defaultShard: 'shard0', maxLogs: 500});
    const startedAt = new Date().toISOString();
    bufferInstance.recordShardTimes(createDemoShardTimes(), startedAt);
    bufferInstance.ingestCpuFrame(createDemoAccountTelemetry(startedAt));
    for (const entry of createDemoInitialLogs()) {
      bufferInstance.appendEntry(entry);
    }
    demoTickCounter = 68_421_905;

    set({
      wsStatus: {
        ...INITIAL_WS_STATUS,
        enabled: false,
        connected: true,
        authenticated: true,
        userId: 'demo_user_001',
        lastConnectedAt: startedAt,
        lastMessageAt: startedAt,
      },
      lastServerTime: Date.now(),
      targetShard: 'shard0',
      targetShardLockedByUser: false,
      filterShard: 'all',
      sendError: null,
    });
    syncFromBuffer(set);

    demoTimer = setInterval(() => {
      demoTickCounter += 1;
      const nowIso = new Date().toISOString();
      const jitter = (base: number, amp: number) =>
        Math.round((base + (Math.random() - 0.5) * amp) * 10) / 10;
      const baseTelemetry = createDemoAccountTelemetry(nowIso);

      bufferInstance.recordShardTimes(
        {
          shard0: demoTickCounter,
          shard1: demoTickCounter - 14_303_584,
          shard2: demoTickCounter - 18_618_794,
        },
        nowIso,
      );
      bufferInstance.ingestCpuFrame({
        ...baseTelemetry,
        cpu: jitter(baseTelemetry.cpu, 12.6),
        memory: Math.round(baseTelemetry.memory + (Math.random() - 0.5) * 24_000),
        receivedAt: nowIso,
      });

      if (demoTickCounter % 2 === 0) {
        bufferInstance.appendEntry({
          shard: 'shard0',
          gameTick: demoTickCounter,
          isError: false,
          channel: 'console',
          message: t('stores.console.demoTickLog', {tick: demoTickCounter}),
          createdAt: nowIso,
        });
      }
      set({lastServerTime: Date.now()});
      syncFromBuffer(set);
    }, 6000);
  },

  stopAll: () => {
    wsSessionSeq += 1;
    cancelFrameCoalescer();
    frameCoalescer = null;
    stopDemoTimer();
    stopWsClient();
    bufferInstance = new ConsoleStreamBuffer({defaultShard: 'shard0', maxLogs: 500});
    set({
      logs: [],
      shardLiveStates: [],
      accountTelemetry: INITIAL_ACCOUNT_TELEMETRY,
      wsStatus: INITIAL_WS_STATUS,
      lastServerTime: null,
      targetShardLockedByUser: false,
      sendError: null,
    });
  },

  sendCommand: async (rawExpression, params) => {
    const expression = rawExpression.trim();
    if (!expression) return false;

    const shard = get().targetShard || 'shard0';
    set({sending: true, sendError: null});

    const prevHistory = get().commandHistory.filter(item => item !== expression);
    const nextHistory = [expression, ...prevHistory].slice(0, 12);

    bufferInstance.appendEntry({
      shard,
      isError: false,
      channel: 'command',
      message: `> ${expression}`,
    });
    set({commandHistory: nextHistory});
    syncFromBuffer(set);

    if (params.mode === 'demo') {
      const state = bufferInstance.getLiveStatus().shards.find(s => s.shard === shard);
      const tick = state?.gameTick ?? demoTickCounter;
      const evaluated = evaluateDemoCommand(expression, shard, tick);
      bufferInstance.appendEntry({
        shard,
        gameTick: tick,
        isError: Boolean(evaluated.error),
        channel: evaluated.error ? 'error' : 'result',
        message: evaluated.error ?? evaluated.result ?? 'undefined',
      });
      syncFromBuffer(set);
      set({sending: false});
      return true;
    }

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl || 'https://screeps.com',
        token: params.token,
      });
      await api.sendConsole(expression, shard);
      set({sending: false, sendError: null});
      return true;
    } catch (err: any) {
      const msg = err?.message ? String(err.message) : t('stores.console.sendFailed');
      bufferInstance.appendEntry({
        shard,
        isError: true,
        channel: 'error',
        message: msg,
      });
      syncFromBuffer(set);
      set({sending: false, sendError: msg});
      return false;
    }
  },
}));
