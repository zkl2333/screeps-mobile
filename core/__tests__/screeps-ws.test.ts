import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ScreepsWsClient,
  buildScreepsWsUrl,
  createWsChannelShardMode,
  fallbackWsChannelShardMode,
  parseScreepsWsFrame,
  resolveWsChannelShard,
} from '../screeps-ws.ts';

test('buildScreepsWsUrl builds correct WebSocket endpoints', () => {
  assert.equal(buildScreepsWsUrl('https://screeps.com'), 'wss://screeps.com/socket/websocket');
  assert.equal(buildScreepsWsUrl('https://screeps.com/ptr'), 'wss://screeps.com/ptr/socket/websocket');
  assert.equal(buildScreepsWsUrl('https://screeps.com/season'), 'wss://screeps.com/season/socket/websocket');
});

test('parseScreepsWsFrame parses SockJS, auth, time, console, cpu, and error frames', () => {
  assert.deepEqual(parseScreepsWsFrame('o'), [{type: 'sockjs_open'}]);
  assert.deepEqual(parseScreepsWsFrame('h'), [{type: 'heartbeat'}]);
  assert.deepEqual(parseScreepsWsFrame('auth ok token'), [{type: 'auth_ok'}]);
  assert.deepEqual(parseScreepsWsFrame('auth failed'), [{type: 'auth_failed'}]);
  assert.deepEqual(parseScreepsWsFrame('time 68421904'), [{type: 'server_time', time: 68421904}]);

  const sockBatch = `a${JSON.stringify([
    JSON.stringify([
      'user:u1/console',
      {
        shard: 'shard1',
        messages: {log: ['hello'], results: ['42']},
        error: 'Boom',
      },
    ]),
    JSON.stringify([
      'user:u1/cpu',
      {
        shard: 'shard1',
        cpu: 42.5,
        cpuLimit: 60,
        bucket: 9500,
        memory: 102400,
      },
    ]),
  ])}`;

  const parsed = parseScreepsWsFrame(sockBatch, 'shard0');
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], {
    type: 'console',
    userId: 'u1',
    shard: 'shard1',
    logs: ['hello'],
    results: ['42'],
    error: 'Boom',
  });
  assert.deepEqual(parsed[1], {
    type: 'cpu',
    userId: 'u1',
    shard: 'shard1',
    cpu: 42.5,
    cpuLimit: 60,
    bucket: 9500,
    memory: 102400,
    memoryLimit: null,
  });

  // Official multi-shard servers push account-level user:<id>/cpu without shard or bucket
  const officialCpu = parseScreepsWsFrame(
    `a${JSON.stringify([JSON.stringify(['user:u1/cpu', {cpu: 141, memory: 758407}])])}`,
    'shard3',
  );
  assert.deepEqual(officialCpu, [
    {
      type: 'cpu',
      userId: 'u1',
      shard: null,
      cpu: 141,
      cpuLimit: null,
      bucket: null,
      memory: 758407,
      memoryLimit: null,
    },
  ]);
});

test('ScreepsWsClient authenticates, subscribes to user streams, and forwards console/cpu events', async () => {
  class FakeWebSocket {
    readyState = 1;
    sent: string[] = [];
    listeners = new Map<string, Array<(e: any) => void>>();
    url: string;

    constructor(url: string) {
      this.url = url;
      FakeWebSocket.instances.push(this);
    }

    static instances: FakeWebSocket[] = [];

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
      this.emit('close', {});
    }

    emit(type: string, event: any) {
      for (const fn of this.listeners.get(type) || []) {
        fn(event);
      }
    }
  }

  FakeWebSocket.instances = [];
  const consoleEvents: any[] = [];
  const cpuEvents: any[] = [];

  const wsClient = new ScreepsWsClient({
    serverUrl: 'https://screeps.com',
    token: 'tok-abc',
    userId: 'user-42',
    WebSocketImpl: FakeWebSocket as any,
    pingIntervalMs: 0,
    onConsole: frame => {
      consoleEvents.push(frame);
    },
    onCpu: frame => {
      cpuEvents.push(frame);
    },
  });

  await wsClient.start();
  const socket = FakeWebSocket.instances[0];
  assert.equal(socket.url, 'wss://screeps.com/socket/websocket');

  socket.emit('open', {});
  assert.deepEqual(socket.sent, ['auth tok-abc']);

  socket.emit('message', {data: 'auth ok tok-abc'});
  assert.deepEqual(socket.sent, [
    'auth tok-abc',
    'subscribe user:user-42/console',
    'subscribe user:user-42/cpu',
  ]);
  assert.equal(wsClient.getStatus().authenticated, true);

  socket.emit('message', {
    data: JSON.stringify(['user:user-42/cpu', {shard: 'shard0', cpu: 24, bucket: 9999}]),
  });
  socket.emit('message', {
    data: JSON.stringify(['user:user-42/console', {shard: 'shard0', messages: {log: ['tick ok']}}]),
  });

  assert.equal(cpuEvents.length, 1);
  assert.equal(cpuEvents[0].cpu, 24);
  assert.equal(consoleEvents.length, 1);
  assert.deepEqual(consoleEvents[0].logs, ['tick ok']);

  wsClient.stop();
  assert.equal(wsClient.getStatus().connected, false);
});

test('parseScreepsWsFrame and ScreepsWsClient handle mapVisual multi-shard, shardless, null frames, and unsubscribe', async () => {
  const linePayload = JSON.stringify({t: 'l', x1: 10, y1: 10, n1: 'W1N1', x2: 40, y2: 40, n2: 'W1N1'});
  const multiShard = parseScreepsWsFrame(
    `a${JSON.stringify([
      JSON.stringify(['mapVisual:u99/shard3', linePayload]),
      JSON.stringify(['mapVisual:u99/shard3', null]),
      JSON.stringify(['mapVisual:u99', linePayload]),
    ])}`,
    'shard0',
  );
  assert.deepEqual(multiShard, [
    {type: 'mapVisual', channel: 'mapVisual:u99/shard3', userId: 'u99', shard: 'shard3', payload: linePayload},
    {type: 'mapVisual', channel: 'mapVisual:u99/shard3', userId: 'u99', shard: 'shard3', payload: null},
    {type: 'mapVisual', channel: 'mapVisual:u99', userId: 'u99', shard: 'shard0', payload: linePayload},
  ]);

  class FakeWebSocket {
    readyState = 1;
    sent: string[] = [];
    listeners = new Map<string, Array<(e: any) => void>>();
    url: string;
    static instances: FakeWebSocket[] = [];
    constructor(url: string) {
      this.url = url;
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
  const wsClient = new ScreepsWsClient({
    serverUrl: 'https://screeps.com',
    token: 'tok-mv',
    defaultShard: 'shard3',
    userId: 'u99',
    subscribeUserStreams: false,
    WebSocketImpl: FakeWebSocket as any,
    pingIntervalMs: 0,
  });

  const received: Array<string | null> = [];
  const unsub = wsClient.subscribeChannel('mapVisual:u99/shard3', frame => {
    if (frame.type === 'mapVisual') {
      received.push(frame.payload);
    }
  });

  await wsClient.start();
  const socket = FakeWebSocket.instances[0];
  socket.emit('open', {});
  socket.emit('message', {data: 'auth ok tok-mv'});
  assert.ok(socket.sent.includes('subscribe mapVisual:u99/shard3'));

  socket.emit('message', {data: JSON.stringify(['mapVisual:u99/shard3', linePayload])});
  socket.emit('message', {data: JSON.stringify(['mapVisual:u99/shard3', null])});
  assert.deepEqual(received, [linePayload, null]);

  // Turning off showMapVisuals / leaving world map immediately unsubscribes
  unsub();
  assert.ok(socket.sent.includes('unsubscribe mapVisual:u99/shard3'));
  wsClient.stop();
});

test('ScreepsWsClient pause() and resume() are idempotent, preserve channel subscriptions, and avoid error/reconnect loops', async () => {
  class FakeWebSocket {
    readyState = 1;
    sent: string[] = [];
    closedCount = 0;
    listeners = new Map<string, Array<(e: any) => void>>();
    url: string;
    static instances: FakeWebSocket[] = [];

    constructor(url: string) {
      this.url = url;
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
      this.closedCount += 1;
      this.readyState = 3;
      this.emit('close', {});
    }

    emit(type: string, event: any) {
      for (const fn of this.listeners.get(type) || []) fn(event);
    }
  }

  FakeWebSocket.instances = [];
  const stateHistory: Array<{connected: boolean; authenticated: boolean; paused?: boolean; lastError: string | null}> = [];
  const roomEvents: any[] = [];

  const wsClient = new ScreepsWsClient({
    serverUrl: 'https://screeps.com',
    token: 'tok-pause',
    userId: 'u-pause',
    autoManageLifecycle: false,
    WebSocketImpl: FakeWebSocket as any,
    pingIntervalMs: 0,
    reconnectDelaysMs: [10, 20],
    onStateChange: status => {
      stateHistory.push({
        connected: status.connected,
        authenticated: status.authenticated,
        paused: status.paused,
        lastError: status.lastError,
      });
    },
  });

  wsClient.subscribeChannel('room:shard0/W1N1', frame => {
    roomEvents.push(frame);
  });

  await wsClient.start();
  assert.equal(FakeWebSocket.instances.length, 1);
  const firstSocket = FakeWebSocket.instances[0];
  firstSocket.emit('open', {});
  firstSocket.emit('message', {data: 'auth ok tok-pause'});
  assert.equal(wsClient.getStatus().authenticated, true);
  assert.equal(wsClient.isPaused(), false);
  assert.ok(firstSocket.sent.includes('subscribe room:shard0/W1N1'));

  const stateCountBeforePause = stateHistory.length;
  wsClient.pause();
  assert.equal(wsClient.isPaused(), true);
  assert.equal(firstSocket.closedCount, 1);
  assert.equal(wsClient.getStatus().connected, false);
  assert.equal(wsClient.getStatus().authenticated, false);
  assert.equal(wsClient.getStatus().paused, true);
  assert.equal(wsClient.getStatus().lastError, null);
  assert.equal(wsClient.getStatus().subscribedChannels, 1);

  // Idempotent second pause should not emit or reconnect
  wsClient.pause();
  assert.equal(stateHistory.length, stateCountBeforePause + 1);
  assert.equal(wsClient.reconnect(), false);

  await new Promise(resolve => setTimeout(resolve, 35));
  assert.equal(FakeWebSocket.instances.length, 1, 'must not auto-reconnect while paused');

  // Resume should open a fresh socket and re-subscribe user streams + channels
  wsClient.resume();
  assert.equal(wsClient.isPaused(), false);
  wsClient.resume(); // idempotent
  assert.equal(FakeWebSocket.instances.length, 2);

  const secondSocket = FakeWebSocket.instances[1];
  secondSocket.emit('open', {});
  secondSocket.emit('message', {data: 'auth ok tok-pause'});
  assert.equal(wsClient.getStatus().authenticated, true);
  assert.ok(secondSocket.sent.includes('subscribe user:u-pause/console'));
  assert.ok(secondSocket.sent.includes('subscribe user:u-pause/cpu'));
  assert.ok(secondSocket.sent.includes('subscribe room:shard0/W1N1'));

  secondSocket.emit('message', {
    data: JSON.stringify(['room:shard0/W1N1', {gameTime: 100}]),
  });
  assert.equal(roomEvents.length, 1);

  wsClient.stop();
  assert.equal(wsClient.isPaused(), false);
  wsClient.pause();
  assert.equal(wsClient.isPaused(), false, 'pause after stop is a no-op');
});

test('ScreepsWsClient aborts in-flight resolveUserId connect if paused mid-flight and recovers cleanly on resume', async () => {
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
  let resolveMe!: (value: {_id: string}) => void;
  let meCallCount = 0;

  const wsClient = new ScreepsWsClient({
    serverUrl: 'https://screeps.com',
    token: 'tok-inflight',
    autoManageLifecycle: false,
    WebSocketImpl: FakeWebSocket as any,
    pingIntervalMs: 0,
    api: {
      get: async <T,>() => {
        meCallCount += 1;
        if (meCallCount === 1) {
          return (await new Promise<{_id: string}>(resolve => {
            resolveMe = resolve;
          })) as unknown as T;
        }
        return {_id: 'u-resolved'} as unknown as T;
      },
    },
  });

  const startPromise = wsClient.start();
  // Pause while /api/auth/me is still in-flight
  wsClient.pause();
  resolveMe({_id: 'u-resolved'});
  await startPromise;

  assert.equal(FakeWebSocket.instances.length, 0, 'paused mid-flight connect must not instantiate socket');
  assert.equal(wsClient.isPaused(), true);
  assert.equal(wsClient.getStatus().lastError, null);

  wsClient.resume();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(FakeWebSocket.instances.length, 1);
  wsClient.stop();
});

test('createWsChannelShardMode starts shardless on custom servers with one-shot bidirectional fallback', () => {
  const customMode = createWsChannelShardMode('http://192.168.1.50:21025');
  assert.equal(resolveWsChannelShard('shard0', customMode), undefined);

  const customFallback = fallbackWsChannelShardMode(customMode, 'shard0');
  assert.ok(customFallback);
  assert.equal(resolveWsChannelShard('shard0', customFallback), 'shard0');
  assert.equal(fallbackWsChannelShardMode(customFallback, 'shard0'), null);
  assert.equal(fallbackWsChannelShardMode(customMode, ''), null);

  for (const url of ['https://screeps.com', 'https://screeps.com/season', 'https://screeps.com/ptr']) {
    const officialMode = createWsChannelShardMode(url);
    assert.equal(resolveWsChannelShard('shard3', officialMode), 'shard3');
    // World map streams stay sharded on official presets
    assert.equal(fallbackWsChannelShardMode(officialMode, 'shard3'), null);
    // Live room may fall back once to shardless when explicitly allowed
    const roomFallback = fallbackWsChannelShardMode(officialMode, 'shard3', {
      allowOfficialShardlessFallback: true,
    });
    assert.ok(roomFallback);
    assert.equal(resolveWsChannelShard('shard3', roomFallback), undefined);
    assert.equal(
      fallbackWsChannelShardMode(roomFallback, 'shard3', {allowOfficialShardlessFallback: true}),
      null,
    );
  }
});
