import test from 'node:test';
import assert from 'node:assert/strict';

import {ScreepsApiClient, ScreepsApiError} from '../screeps-api.ts';

test('ScreepsApiClient attaches X-Token and X-Username headers and routes shards', async () => {
  const calls: Array<{url: string; init: RequestInit}> = [];
  const fakeFetch: typeof fetch = async (input, init = {}) => {
    calls.push({url: String(input), init});
    return new Response(JSON.stringify({_id: 'u1', username: 'Alice'}), {
      status: 200,
      headers: {'Content-Type': 'application/json'},
    });
  };

  const client = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'secret-token',
    fetch: fakeFetch,
  });

  const me = await client.getMe();
  assert.equal(me.username, 'Alice');
  assert.equal(calls[0].url, 'https://screeps.com/api/auth/me');
  assert.deepEqual(calls[0].init.headers, {
    Accept: 'application/json',
    'X-Token': 'secret-token',
    'X-Username': 'secret-token',
  });

  await client.getRoomOverview('W1N1', 'shardSeason', 8);
  assert.equal(
    calls[1].url,
    'https://screeps.com/season/api/game/room-overview?room=W1N1&interval=8&shard=shardSeason',
  );
});

test('ScreepsApiClient supports POST /api/user/console and never calls /api/user/memory', async () => {
  const calls: Array<{url: string; init: RequestInit}> = [];
  const fakeFetch: typeof fetch = async (input, init = {}) => {
    calls.push({url: String(input), init});
    return new Response(JSON.stringify({ok: 1}), {
      status: 200,
      headers: {'Content-Type': 'application/json'},
    });
  };

  const client = new ScreepsApiClient({
    serverUrl: 'https://screeps.com/ptr',
    token: 'tok-123',
    fetch: fakeFetch,
  });

  const res = await client.sendConsole('Game.time', 'shard0');
  assert.equal(res.ok, 1);
  assert.equal(calls[0].url, 'https://screeps.com/ptr/api/user/console');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.body, JSON.stringify({expression: 'Game.time', shard: 'shard0'}));
});

test('ScreepsApiClient formats 401 errors and handles AbortController timeouts', async () => {
  const authFailFetch: typeof fetch = async () =>
    new Response(JSON.stringify({error: 'Unauthorized'}), {
      status: 401,
      headers: {'Content-Type': 'application/json'},
    });

  const client = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'bad',
    fetch: authFailFetch,
  });

  await assert.rejects(
    () => client.getMe(),
    err => err instanceof ScreepsApiError && err.status === 401 && /Token 无效/.test(err.message),
  );

  const hangingFetch: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        reject(abortErr);
      });
    });

  const timeoutClient = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'tok',
    fetch: hangingFetch,
    timeoutMs: 15,
  });

  await assert.rejects(
    () => timeoutClient.getMe(),
    err => err instanceof ScreepsApiError && err.status === 408 && /请求超时/.test(err.message),
  );
});

test('ScreepsApiClient supports private server version, password signin, badge SVG, experimental alerts, and room terrain', async () => {
  const calls: Array<{url: string; init: RequestInit}> = [];
  const fakeFetch: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({url, init});

    if (url.endsWith('/api/version')) {
      return new Response(JSON.stringify({ok: 1, protocol: 14, useNativeAuth: true, users: 12}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    }
    if (url.endsWith('/api/auth/signin')) {
      return new Response(JSON.stringify({ok: 1, token: 'private-jwt-token'}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    }
    if (url.includes('/api/user/badge-svg')) {
      return new Response('<svg width="100" height="100"><script>bad()</script><circle cx="50" cy="50" r="40" /></svg>', {
        status: 200,
        headers: {'Content-Type': 'image/svg+xml'},
      });
    }
    if (url.includes('/api/game/room-terrain')) {
      return new Response(JSON.stringify({ok: 1, terrain: [{terrain: '0'.repeat(2500)}]}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    }
    if (url.includes('/api/experimental/nukes')) {
      return new Response(JSON.stringify({ok: 1, nukes: {shard0: [{room: 'W1N1', landTime: 999}]}}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    }
    if (url.includes('/api/experimental/pvp')) {
      return new Response(JSON.stringify({ok: 1, pvp: {shard0: {rooms: [{_id: 'W1N1', lastPvpTime: 888}]}}}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    }
    return new Response(JSON.stringify({error: 'not found'}), {status: 404});
  };

  const client = new ScreepsApiClient({
    serverUrl: 'http://192.168.1.10:21025',
    fetch: fakeFetch,
  });

  const version = await client.getServerVersion();
  assert.equal(version.protocol, 14);
  assert.equal(version.useNativeAuth, true);

  const signin = await client.signInWithPassword('alice@local', 'pass123');
  assert.equal(signin.token, 'private-jwt-token');
  assert.equal(calls[1].init.method, 'POST');
  assert.equal(calls[1].init.body, JSON.stringify({email: 'alice@local', password: 'pass123'}));

  const badgeSvg = await client.getBadgeSvg('Alice');
  assert.ok(badgeSvg && badgeSvg.includes('<circle'));
  assert.ok(!badgeSvg.includes('script'));

  const terrain = await client.getRoomTerrainEncoded('W1N1', 'shard0');
  assert.equal(terrain?.length, 2500);

  const nukes = await client.getExperimentalNukes();
  assert.ok(nukes.nukes);

  const pvp = await client.getExperimentalPvp(100);
  assert.ok(pvp.pvp);

  // Never calls /api/user/memory
  assert.equal(calls.some(c => c.url.includes('/api/user/memory')), false);
});
