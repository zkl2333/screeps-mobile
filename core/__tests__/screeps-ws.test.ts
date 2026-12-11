import test from 'node:test';
import assert from 'node:assert/strict';

import {ScreepsWsClient, buildScreepsWsUrl, parseScreepsWsFrame} from '../screeps-ws.ts';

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
