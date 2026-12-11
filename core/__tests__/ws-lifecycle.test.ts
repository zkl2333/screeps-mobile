import test from 'node:test';
import assert from 'node:assert/strict';

import {ScreepsWsClient} from '../screeps-ws.ts';
import {
  AppWsLifecycleController,
  appWsLifecycleController,
  handleAppWsLifecycleStateChange,
  resetGlobalWsLifecycleForTests,
  type ManagedWsClient,
} from '../ws-lifecycle.ts';

function createFakeClock() {
  let nowMs = 1_000_000;
  let nextId = 1;
  const timers = new Map<number, {fireAt: number; fn: () => void}>();

  const setTimeoutFn = ((fn: () => void, delayMs = 0) => {
    const id = nextId++;
    timers.set(id, {fireAt: nowMs + Math.max(0, delayMs), fn});
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;

  const clearTimeoutFn = ((id: ReturnType<typeof setTimeout>) => {
    timers.delete(id as unknown as number);
  }) as typeof clearTimeout;

  const advanceBy = (ms: number) => {
    const target = nowMs + ms;
    while (true) {
      let nextEntry: [number, {fireAt: number; fn: () => void}] | null = null;
      for (const entry of timers.entries()) {
        if (entry[1].fireAt <= target) {
          if (!nextEntry || entry[1].fireAt < nextEntry[1].fireAt) {
            nextEntry = entry;
          }
        }
      }
      if (!nextEntry) break;
      timers.delete(nextEntry[0]);
      nowMs = nextEntry[1].fireAt;
      nextEntry[1].fn();
    }
    nowMs = target;
  };

  return {
    now: () => nowMs,
    setTimeoutFn,
    clearTimeoutFn,
    advanceBy,
    pendingTimerCount: () => timers.size,
  };
}

function createMockClient(options: {
  name: string;
  primary?: boolean;
  staleTimeoutMs?: number;
  lastMessageAt?: string | null;
  connected?: boolean;
  authenticated?: boolean;
  events: string[];
}): ManagedWsClient & {
  setLastMessageAt: (iso: string | null) => void;
  setConnected: (connected: boolean, authenticated?: boolean) => void;
} {
  let paused = false;
  let connected = options.connected ?? true;
  let authenticated = options.authenticated ?? true;
  let lastMessageAt = options.lastMessageAt ?? null;

  return {
    pause() {
      if (paused) return;
      paused = true;
      connected = false;
      authenticated = false;
      options.events.push(`pause:${options.name}`);
    },
    resume() {
      if (!paused) return;
      paused = false;
      connected = true;
      authenticated = true;
      options.events.push(`resume:${options.name}`);
    },
    isPaused() {
      return paused;
    },
    reconnect() {
      if (paused) return false;
      options.events.push(`reconnect:${options.name}`);
      return true;
    },
    getStatus() {
      return {
        enabled: true,
        connected,
        authenticated,
        paused,
        lastMessageAt,
      };
    },
    isPrimaryUserStream() {
      return Boolean(options.primary);
    },
    getStaleTimeoutMs() {
      return options.staleTimeoutMs ?? 90_000;
    },
    setLastMessageAt(iso: string | null) {
      lastMessageAt = iso;
    },
    setConnected(nextConnected: boolean, nextAuth = nextConnected) {
      connected = nextConnected;
      authenticated = nextAuth;
    },
  };
}

test('AppWsLifecycleController debounces background pause by 2500ms and ignores transient inactive state', () => {
  const clock = createFakeClock();
  const events: string[] = [];
  const controller = new AppWsLifecycleController({
    backgroundPauseDelayMs: 2500,
    resumeStaggerMs: 120,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  const c1 = createMockClient({name: 'console', primary: true, events});
  controller.register(c1);

  // Brief iOS inactive (Face ID / Control Center) never pauses
  controller.handleAppStateChange('inactive');
  clock.advanceBy(10_000);
  assert.equal(controller.isPaused(), false);
  assert.deepEqual(events, []);

  // Return to active within 2500ms of background cancels pending pause
  controller.handleAppStateChange('background');
  clock.advanceBy(2499);
  assert.equal(controller.isPaused(), false);
  controller.handleAppStateChange('active');
  clock.advanceBy(5000);
  assert.equal(controller.isPaused(), false);
  assert.deepEqual(events, []);

  // Stay in background for full 2500ms -> pauses all registered clients
  controller.handleAppStateChange('background');
  clock.advanceBy(2500);
  assert.equal(controller.isPaused(), true);
  assert.deepEqual(events, ['pause:console']);
});

test('AppWsLifecycleController resumes primary user stream at 0ms and staggers secondary sockets by 120ms', () => {
  const clock = createFakeClock();
  const events: string[] = [];
  const controller = new AppWsLifecycleController({
    backgroundPauseDelayMs: 2500,
    resumeStaggerMs: 120,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  const room = createMockClient({name: 'room', primary: false, events});
  const map2 = createMockClient({name: 'map2', primary: false, events});
  const consoleClient = createMockClient({name: 'console', primary: true, events});

  // Register secondary clients before primary to verify sorting priority
  controller.register(room);
  controller.register(map2);
  controller.register(consoleClient);

  controller.handleAppStateChange('background');
  clock.advanceBy(2500);
  assert.equal(controller.isPaused(), true);
  events.length = 0;

  controller.handleAppStateChange('active');
  assert.equal(controller.isPaused(), false);
  assert.deepEqual(events, ['resume:console'], 'primary console stream must resume immediately at 0ms');

  clock.advanceBy(119);
  assert.deepEqual(events, ['resume:console']);

  clock.advanceBy(1);
  assert.deepEqual(events, ['resume:console', 'resume:room']);

  // Unregister map2 before its staggered timer fires -> must be skipped
  controller.unregister(map2);
  clock.advanceBy(120);
  assert.deepEqual(events, ['resume:console', 'resume:room']);
});

test('AppWsLifecycleController cancels pending staggered resumes if app returns to background immediately', () => {
  const clock = createFakeClock();
  const events: string[] = [];
  const controller = new AppWsLifecycleController({
    backgroundPauseDelayMs: 2500,
    resumeStaggerMs: 120,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  const primary = createMockClient({name: 'primary', primary: true, events});
  const secondary = createMockClient({name: 'secondary', primary: false, events});
  controller.register(primary);
  controller.register(secondary);

  controller.handleAppStateChange('background');
  clock.advanceBy(2500);
  events.length = 0;

  controller.handleAppStateChange('active');
  assert.deepEqual(events, ['resume:primary']);

  // User switches back to background before secondary stagger timer fires
  clock.advanceBy(50);
  controller.handleAppStateChange('background');
  clock.advanceBy(200);
  assert.deepEqual(events, ['resume:primary'], 'secondary resume timer must be cancelled');

  clock.advanceBy(2300);
  assert.deepEqual(events, ['resume:primary', 'pause:primary']);
});

test('AppWsLifecycleController reconnects stale half-open sockets after prolonged non-active state without pause', () => {
  const clock = createFakeClock();
  const events: string[] = [];
  const controller = new AppWsLifecycleController({
    backgroundPauseDelayMs: 2500,
    staleCheckThresholdMs: 60_000,
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  const staleSocket = createMockClient({
    name: 'stale',
    lastMessageAt: new Date(clock.now()).toISOString(),
    events,
  });
  controller.register(staleSocket);

  // Stay in inactive (no pause triggered) for 70 seconds without receiving messages
  controller.handleAppStateChange('inactive');
  clock.advanceBy(70_000);
  assert.equal(controller.isPaused(), false);

  controller.handleAppStateChange('active');
  assert.deepEqual(events, ['reconnect:stale']);

  // Short inactive (< threshold) should NOT trigger reconnect on healthy socket
  events.length = 0;
  staleSocket.setLastMessageAt(new Date(clock.now()).toISOString());
  controller.handleAppStateChange('inactive');
  clock.advanceBy(5_000);
  controller.handleAppStateChange('active');
  assert.deepEqual(events, []);
});

test('ScreepsWsClient auto-registers with global lifecycle and starts paused if created while app is paused', async () => {
  resetGlobalWsLifecycleForTests();

  class FakeWebSocket {
    readyState = 1;
    sent: string[] = [];
    listeners = new Map<string, Array<(e: any) => void>>();
    static instances: FakeWebSocket[] = [];
    constructor(_url: string) {
      FakeWebSocket.instances.push(this);
    }
    addEventListener(type: string, fn: (e: any) => void) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    send(msg: string) {
      this.sent.push(msg);
    }
    close() {
      this.readyState = 3;
    }
    emit(type: string, event: any) {
      for (const fn of this.listeners.get(type) || []) fn(event);
    }
  }

  FakeWebSocket.instances = [];

  try {
    const first = new ScreepsWsClient({
      serverUrl: 'https://screeps.com',
      token: 'tok-1',
      userId: 'u-1',
      WebSocketImpl: FakeWebSocket as any,
      pingIntervalMs: 0,
    });
    await first.start();
    assert.equal(appWsLifecycleController.getClientCount(), 1);
    assert.equal(FakeWebSocket.instances.length, 1);

    // Pause globally (simulating background timeout completion)
    appWsLifecycleController.pauseAll();
    assert.equal(first.isPaused(), true);

    // A new WS client started while globally paused must immediately stay paused without connecting
    const lateClient = new ScreepsWsClient({
      serverUrl: 'https://screeps.com',
      token: 'tok-2',
      subscribeUserStreams: false,
      WebSocketImpl: FakeWebSocket as any,
      pingIntervalMs: 0,
    });
    await lateClient.start();
    assert.equal(lateClient.isPaused(), true);
    assert.equal(FakeWebSocket.instances.length, 1, 'must not open socket while globally paused');

    // Return to active -> primary resumes immediately, secondary resumes after stagger
    handleAppWsLifecycleStateChange('active');
    assert.equal(first.isPaused(), false);
    assert.equal(FakeWebSocket.instances.length, 2);

    await new Promise(resolve => setTimeout(resolve, 160));
    assert.equal(lateClient.isPaused(), false);
    assert.equal(FakeWebSocket.instances.length, 3);

    first.stop();
    lateClient.stop();
    assert.equal(appWsLifecycleController.getClientCount(), 0);
  } finally {
    resetGlobalWsLifecycleForTests();
  }
});
