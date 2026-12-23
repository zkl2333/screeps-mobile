import test from 'node:test';
import assert from 'node:assert/strict';

import {getActiveLocale, setActiveLocale} from '../i18n/index.ts';
import {PersistentJsonCache, type PersistentCacheStorage} from '../persistent-cache.ts';
import {
  extractServerMapCapabilities,
  extractServerMapTileBaseUrl,
  extractServerSeasonFeatureName,
  getMemorySegment,
  hasServerMapScopeChanged,
  registerApiRateLimitObserver,
  resolveServerMapScope,
  ScreepsApiClient,
  ScreepsApiError,
  type ApiRateLimitEvent,
} from '../screeps-api.ts';
import {
  clearActiveTokenSession,
  registerActiveTokenSession,
  reportSessionTokenRotation,
} from '../screeps-token-session.ts';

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

  await client.getRoomOverview('W1N1', 'shard2', 8);
  assert.equal(
    calls[1].url,
    'https://screeps.com/api/game/room-overview?room=W1N1&interval=8&shard=shard2',
  );

  const seasonClient = new ScreepsApiClient({
    serverUrl: 'https://screeps.com/season',
    token: 'secret-token',
    fetch: fakeFetch,
  });
  await seasonClient.getRoomOverview('W1N1', 'shardSeason', 8);
  assert.equal(
    calls[2].url,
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
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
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

    setActiveLocale('en');
    await assert.rejects(
      () => client.getMe(),
      err => err instanceof ScreepsApiError && err.status === 401 && /invalid|expired/i.test(err.message),
    );

    setActiveLocale('zh-Hans');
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
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('ScreepsApiClient supports private server version, password signin, badge SVG, and room terrain', async () => {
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

  // Never calls /api/user/memory
  assert.equal(calls.some(c => c.url.includes('/api/user/memory')), false);
});

test('ScreepsApiClient supports market, leaderboard, user lookup, and messages endpoints with auth headers', async () => {
  const calls: Array<{url: string; init: RequestInit}> = [];
  const fakeFetch: typeof fetch = async (input, init = {}) => {
    calls.push({url: String(input), init});
    return new Response(JSON.stringify({ok: 1, list: [], seasons: [], messages: [], count: 2}), {
      status: 200,
      headers: {'Content-Type': 'application/json'},
    });
  };

  const client = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'tok-stage15b',
    fetch: fakeFetch,
  });

  await client.getMarketOrdersIndex('shard0');
  await client.getMarketOrders('energy', 'shard2');
  await client.getMarketStats('XLH2O', 'shard1');
  await client.getMyMarketOrders();
  await client.getMoneyHistory(2);
  await client.getLeaderboardSeasons();
  await client.getLeaderboardList('world', '2026-12', 20, 40);
  await client.findLeaderboardRank('power', '2026-12', 'Alice');
  await client.getScoreboardList(20, 0, 'Alice');
  await client.findUserByUsername('Alice');
  await client.findUserById('u1');
  await client.getUnreadMessageCount();
  await client.getMessageIndex();
  await client.getMessagesWithRespondent('u2');
  await client.sendMessage('u2', 'hello');
  await client.markMessageRead('m1');

  assert.equal(calls[0].url, 'https://screeps.com/api/game/market/orders-index?shard=shard0');
  assert.equal(
    calls[1].url,
    'https://screeps.com/api/game/market/orders?resourceType=energy&shard=shard2',
  );
  assert.equal(calls[2].url, 'https://screeps.com/api/game/market/stats?resourceType=XLH2O&shard=shard1');
  assert.equal(calls[3].url, 'https://screeps.com/api/game/market/my-orders');
  assert.equal(calls[4].url, 'https://screeps.com/api/user/money-history?page=2');
  assert.equal(calls[5].url, 'https://screeps.com/api/leaderboard/seasons');
  assert.equal(
    calls[6].url,
    'https://screeps.com/api/leaderboard/list?limit=20&mode=world&offset=40&season=2026-12',
  );
  assert.equal(
    calls[7].url,
    'https://screeps.com/api/leaderboard/find?mode=power&season=2026-12&username=Alice',
  );
  assert.equal(calls[8].url, 'https://screeps.com/api/scoreboard/list?limit=20&offset=0&search=Alice');
  assert.equal(calls[9].url, 'https://screeps.com/api/user/find?username=Alice');
  assert.equal(calls[10].url, 'https://screeps.com/api/user/find?id=u1');
  assert.equal(calls[11].url, 'https://screeps.com/api/user/messages/unread-count');
  assert.equal(calls[12].url, 'https://screeps.com/api/user/messages/index');
  assert.equal(calls[13].url, 'https://screeps.com/api/user/messages/list?respondent=u2');
  assert.equal(calls[14].url, 'https://screeps.com/api/user/messages/send');
  assert.equal(calls[14].init.method, 'POST');
  assert.equal(calls[14].init.body, JSON.stringify({respondent: 'u2', text: 'hello'}));
  assert.equal(calls[15].url, 'https://screeps.com/api/user/messages/mark-read');
  assert.equal(calls[15].init.method, 'POST');
  assert.equal(calls[15].init.body, JSON.stringify({id: 'm1'}));

  for (const call of calls) {
    const hdrs = call.init.headers as Record<string, string>;
    assert.equal(hdrs['X-Token'], 'tok-stage15b');
    assert.equal(hdrs['X-Username'], 'tok-stage15b');
  }
  assert.equal(calls.some(c => c.url.includes('/api/user/memory')), false);
});

test('ScreepsApiClient supports getWorldSize and getMapStats with shard routing and zero memory calls', async () => {
  const calls: Array<{url: string; init: RequestInit}> = [];
  const fakeFetch: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({url, init});
    if (url.includes('/game/world-size')) {
      return new Response(JSON.stringify({ok: 1, width: 122, height: 122}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    }
    if (url.includes('/game/map-stats')) {
      return new Response(
        JSON.stringify({
          ok: 1,
          stats: {W14N23: {status: 'normal', own: {user: 'u1', level: 8}}},
          users: {u1: {_id: 'u1', username: 'Alice'}},
        }),
        {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        },
      );
    }
    return new Response(JSON.stringify({error: 'not found'}), {status: 404});
  };

  const client = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'tok-world-map',
    fetch: fakeFetch,
  });

  const size = await client.getWorldSize('shard1');
  assert.equal(size.width, 122);
  assert.equal(size.height, 122);
  assert.equal(calls[0].url, 'https://screeps.com/api/game/world-size?shard=shard1');

  const seasonClient = new ScreepsApiClient({
    serverUrl: 'https://screeps.com/season',
    token: 'tok-world-map',
    fetch: fakeFetch,
  });
  const stats = await seasonClient.getMapStats(['W14N23', 'W15N22'], 'owner0', 'shardSeason');
  assert.equal(stats.stats?.W14N23?.own?.level, 8);
  assert.equal(calls[1].url, 'https://screeps.com/season/api/game/map-stats');
  assert.equal(calls[1].init.method, 'POST');
  assert.equal(
    calls[1].init.body,
    JSON.stringify({rooms: ['W14N23', 'W15N22'], statName: 'owner0', shard: 'shardSeason'}),
  );

  assert.equal(calls.some(c => c.url.includes('/api/user/memory')), false);
});

test('ScreepsApiClient supports Power Creeps, CPU Shards, and Code Branches official endpoints', async () => {
  const calls: Array<{url: string; method: string; body?: string}> = [];
  const fakeFetch: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({
      url,
      method: String(init.method ?? 'GET'),
      body: typeof init.body === 'string' ? init.body : undefined,
    });
    return new Response(JSON.stringify({ok: 1, list: [], modules: {}}), {
      status: 200,
      headers: {'Content-Type': 'application/json'},
    });
  };

  const client = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'tok-3b',
    fetch: fakeFetch,
  });

  await client.getPowerCreeps();
  await client.createPowerCreep('Op_1', 'operator');
  await client.renamePowerCreep('pc1', 'Op_1_New');
  await client.upgradePowerCreep('pc1', {'1': 2});
  await client.deletePowerCreep('pc1');
  await client.cancelDeletePowerCreep('pc1');
  await client.setCpuShards({shard0: 100, shard1: 80});
  await client.getUserBranches();
  await client.getUserCode('main');
  await client.setActiveBranch('sim-test', 'activeWorld');
  await client.cloneBranch('main', 'backup-1');
  await client.deleteBranch('backup-1');

  assert.deepEqual(
    calls.map(c => `${c.method} ${c.url}`),
    [
      'GET https://screeps.com/api/game/power-creeps/list',
      'POST https://screeps.com/api/game/power-creeps/create',
      'POST https://screeps.com/api/game/power-creeps/rename',
      'POST https://screeps.com/api/game/power-creeps/upgrade',
      'POST https://screeps.com/api/game/power-creeps/delete',
      'POST https://screeps.com/api/game/power-creeps/cancel-delete',
      'POST https://screeps.com/api/user/cpu-shards',
      'GET https://screeps.com/api/user/branches',
      'GET https://screeps.com/api/user/code?branch=main',
      'POST https://screeps.com/api/user/set-active-branch',
      'POST https://screeps.com/api/user/clone-branch',
      'POST https://screeps.com/api/user/delete-branch',
    ],
  );
  assert.equal(calls[1].body, JSON.stringify({name: 'Op_1', className: 'operator'}));
  assert.equal(calls[3].body, JSON.stringify({id: 'pc1', powers: {'1': 2}}));
  assert.equal(calls[6].body, JSON.stringify({cpu: {shard0: 100, shard1: 80}}));
  assert.equal(calls[9].body, JSON.stringify({branch: 'sim-test', activeName: 'activeWorld'}));
  assert.equal(calls[10].body, JSON.stringify({branch: 'main', newName: 'backup-1'}));
  assert.equal(calls[11].body, JSON.stringify({branch: 'backup-1'}));
  assert.equal(calls.some(c => c.url.includes('/api/user/memory')), false);
});

test('extractServerMapTileBaseUrl and getServerMapTileBaseUrl parse map-url-replace cleanly', async () => {
  assert.equal(
    extractServerMapTileBaseUrl({
      ok: 1,
      serverData: {
        features: [
          {name: 'other', version: 1},
          {
            name: 'map-url-replace',
            version: 1,
            mapUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/',
          },
        ],
      },
    }),
    'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map',
  );

  // Rejects missing, empty, or non-http(s) URLs
  assert.equal(extractServerMapTileBaseUrl({ok: 1, serverData: {features: []}}), null);
  assert.equal(
    extractServerMapTileBaseUrl({
      serverData: {features: [{name: 'map-url-replace', mapUrl: 'javascript:alert(1)'}]},
    }),
    null,
  );
  assert.equal(extractServerMapTileBaseUrl(null), null);

  const client = new ScreepsApiClient({
    serverUrl: 'https://screeps.com/season',
    fetch: (async () =>
      new Response(
        JSON.stringify({
          ok: 1,
          serverData: {
            features: [
              {
                name: 'map-url-replace',
                version: 1,
                mapUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/',
              },
            ],
          },
        }),
        {status: 200},
      )) as typeof fetch,
  });

  assert.equal(
    await client.getServerMapTileBaseUrl(),
    'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map',
  );
});

test('ScreepsApiClient observes X-RateLimit-* headers on 200 and attaches rateLimit on 429 errors', async () => {
  const observed: ApiRateLimitEvent[] = [];
  const unsubscribe = registerApiRateLimitObserver((event, matchesToken) => {
    if (matchesToken('tok-xyz') && !matchesToken('other-account')) observed.push(event);
  });

  try {
    let callIdx = 0;
    const fakeFetch: typeof fetch = async () => {
      callIdx += 1;
      if (callIdx === 1) {
        return new Response(JSON.stringify({ok: 1, list: []}), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-RateLimit-Limit': '60',
            'X-RateLimit-Remaining': '4',
            'X-RateLimit-Reset': '1795545504',
          },
        });
      }
      return new Response('Rate limit exceeded, retry after 51243ms', {
        status: 429,
        headers: {
          'Content-Type': 'text/plain',
          'X-RateLimit-Limit': '60',
          'X-RateLimit-Remaining': '0',
        },
      });
    };

    const client = new ScreepsApiClient({
      serverUrl: 'https://screeps.com',
      token: 'tok-xyz',
      fetch: fakeFetch,
    });

    await client.getMarketOrdersIndex('shard0');
    assert.equal(observed.length, 1);
    assert.equal(observed[0].endpoint, '/api/game/market/orders-index');
    assert.equal(observed[0].status, 200);
    assert.equal(observed[0].rateLimit.limit, 60);
    assert.equal(observed[0].rateLimit.remaining, 4);
    assert.equal(observed[0].rateLimit.resetAtMs, 1795545504000);
    assert.equal(observed[0].rateLimit.isRateLimited, false);

    let caught: unknown = null;
    try {
      await client.getMapStats(['W1N1'], 'owner0', 'shard0');
    } catch (err) {
      caught = err;
    }

    assert.ok(caught instanceof ScreepsApiError);
    assert.equal(caught.status, 429);
    assert.equal(caught.rateLimit?.isRateLimited, true);
    assert.equal(caught.rateLimit?.retryAfterMs, 51243);
    assert.equal(caught.rateLimit?.remaining, 0);
    assert.equal(observed.length, 2);
    assert.equal(observed[1].endpoint, '/api/game/map-stats');
    assert.equal(observed[1].status, 429);
    assert.equal(observed[1].rateLimit.retryAfterMs, 51243);
  } finally {
    unsubscribe();
  }
});

test('ScreepsApiClient.queryToken routes directly to screeps.com root even on season preset and never leaks token in errors', async () => {
  const calls: string[] = [];
  const fullToken = 'secret-full-token-999999';
  const futureMs = Date.now() + 3_600_000;

  let shouldFail = false;
  const fakeFetch: typeof fetch = async input => {
    calls.push(String(input));
    if (shouldFail) {
      throw new Error(`socket hang up for ${String(input)}`);
    }
    return new Response(
      JSON.stringify({
        ok: 1,
        token: {
          _id: 'tok_abc',
          full: true,
          token: fullToken,
          noRatelimitUntil: futureMs,
        },
      }),
      {status: 200, headers: {'Content-Type': 'application/json'}},
    );
  };

  const seasonClient = new ScreepsApiClient({
    serverUrl: 'https://screeps.com/season',
    token: fullToken,
    fetch: fakeFetch,
  });

  const status = await seasonClient.queryToken();
  assert.equal(
    calls[0],
    `https://screeps.com/api/auth/query-token?token=${encodeURIComponent(fullToken)}`,
  );
  assert.equal(status.ok, true);
  assert.equal(status.full, true);
  assert.equal(status.noRatelimitUntilMs, futureMs);
  assert.equal(status.isNoRateLimitActive, true);

  shouldFail = true;
  let networkErr: unknown = null;
  try {
    await seasonClient.queryToken();
  } catch (err) {
    networkErr = err;
  }
  assert.ok(networkErr instanceof ScreepsApiError);
  assert.equal(networkErr.endpoint, '/api/auth/query-token');
  assert.equal(networkErr.message.includes(fullToken), false);
});

test('ScreepsApiClient.getRoomDecorations supports official shard, omits empty shard on private server, and degrades to [] on errors', async () => {
  const calls: string[] = [];
  let mode: 'ok' | 'http404' | 'network' = 'ok';
  const fakeFetch: typeof fetch = async input => {
    calls.push(String(input));
    if (mode === 'network') {
      throw new Error('ECONNREFUSED');
    }
    if (mode === 'http404') {
      return new Response(JSON.stringify({error: 'not found'}), {
        status: 404,
        headers: {'Content-Type': 'application/json'},
      });
    }
    return new Response(
      JSON.stringify({
        ok: 1,
        decorations: [
          {
            _id: 'deco1',
            user: 'u1',
            active: {alpha: 1},
            decoration: {type: 'wallGraffiti', graphics: [{url: 'https://static.example/a.svg'}]},
          },
        ],
      }),
      {status: 200, headers: {'Content-Type': 'application/json'}},
    );
  };

  const official = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'tok',
    fetch: fakeFetch,
  });
  const officialRes = await official.getRoomDecorations('w1n1', 'shard3');
  assert.equal(officialRes.length, 1);
  assert.equal(calls[0], 'https://screeps.com/api/game/room-decorations?room=W1N1&shard=shard3');

  const privateServer = new ScreepsApiClient({
    serverUrl: 'https://private.example:21025',
    token: 'tok',
    fetch: fakeFetch,
  });
  const privateRes = await privateServer.getRoomDecorations('E2S3', '');
  assert.equal(privateRes.length, 1);
  assert.equal(calls[1], 'https://private.example:21025/api/game/room-decorations?room=E2S3');

  mode = 'http404';
  assert.deepEqual(await privateServer.getRoomDecorations('E2S3'), []);

  mode = 'network';
  assert.deepEqual(await privateServer.getRoomDecorations('E2S3'), []);
});

test('ScreepsApiClient.getWorldStartRoom routes official, shard query, season, and private servers with auth headers', async () => {
  const calls: Array<{url: string; init: RequestInit}> = [];
  const fakeFetch: typeof fetch = async (input, init = {}) => {
    calls.push({url: String(input), init});
    return new Response(JSON.stringify({ok: 1, room: ['shard2/E47N27']}), {
      status: 200,
      headers: {'Content-Type': 'application/json'},
    });
  };

  const official = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'tok-world-start',
    fetch: fakeFetch,
  });

  const resDefault = await official.getWorldStartRoom();
  assert.deepEqual(resDefault, {ok: 1, room: ['shard2/E47N27']});
  assert.equal(calls[0].url, 'https://screeps.com/api/user/world-start-room');
  assert.deepEqual(calls[0].init.headers, {
    Accept: 'application/json',
    'X-Token': 'tok-world-start',
    'X-Username': 'tok-world-start',
  });

  await official.getWorldStartRoom('shard3');
  assert.equal(calls[1].url, 'https://screeps.com/api/user/world-start-room?shard=shard3');

  // Explicit season serverUrl without shard arg
  const season = new ScreepsApiClient({
    serverUrl: 'https://screeps.com/season',
    token: 'tok-world-start',
    fetch: fakeFetch,
  });
  await season.getWorldStartRoom();
  assert.equal(calls[2].url, 'https://screeps.com/season/api/user/world-start-room');

  // Whitespace shard treated as omitted
  await official.getWorldStartRoom('   ');
  assert.equal(calls[3].url, 'https://screeps.com/api/user/world-start-room');

  // Private server
  const priv = new ScreepsApiClient({
    serverUrl: 'http://192.168.1.10:21025',
    token: 'tok-priv',
    fetch: fakeFetch,
  });
  await priv.getWorldStartRoom();
  assert.equal(calls[4].url, 'http://192.168.1.10:21025/api/user/world-start-room');
});

function roomWriter(replies: object[] = [], serverUrl = 'https://screeps.com') {
  const calls: [string, unknown][] = [];
  const client = new ScreepsApiClient({
    serverUrl, token: 'test',
    fetch: async (input, init) => {
      assert.equal(init?.method, 'POST');
      assert.equal(new Headers(init.headers).get('X-Token'), 'test');
      calls.push([new URL(String(input)).pathname, JSON.parse(String(init.body))]);
      return Response.json(replies.shift() ?? {ok: 1});
    },
  });
  return {client, calls};
}

for (const shard of ['shard2', 'shardSeason', undefined]) {
  test(`room writes route and serialize all room operations for ${shard ?? 'unsharded'}`, async () => {
    const {client, calls} = roomWriter([{ok: 1, name: 'A'}, ...Array(4).fill({ok: 1}),
      {ok: 1, name: 'Base'}, {ok: 1}, {ok: 1, _id: 'abc'}],
      shard === 'shardSeason' ? 'https://screeps.com/season' : shard ? undefined : 'https://private.example');
    const room = 'W1N1';
    const colors = {color: 1, secondaryColor: 4};
    const {name} = await client.genUniqueFlagName(shard);
    await client.checkUniqueFlagName(name, shard);
    await client.createFlag(room, {name, ...colors, x: 0, y: 49}, shard);
    await client.changeFlagColor(room, name, colors, shard);
    await client.removeFlag(room, name, shard);
    const spawn = await client.genUniqueObjectName('spawn', shard);
    await client.checkUniqueObjectName('spawn', spawn.name, shard);
    const result = await client.createConstruction(room,
      {x: 12, y: 9, name: spawn.name, structureType: 'spawn'}, shard);
    await client.removeConstructionSite(room, result._id!, shard);
    await client.destroyStructure(room, 'wall', 'me', shard);
    await client.suicideCreep(room, 'unit', shard);
    await client.suicidePowerCreep('operator', shard);
    const path = shard === 'shardSeason' ? '/season/api/game/' : '/api/game/';
    const route = shard ? {shard} : {};
    assert.deepEqual(calls, [
      [path + 'gen-unique-flag-name', route],
      [path + 'check-unique-flag-name', {...route, name: 'A'}],
      [path + 'create-flag', {...route, room, name: 'A', ...colors, x: 0, y: 49}],
      [path + 'change-flag-color', {...route, room, name: 'A', ...colors}],
      [path + 'remove-flag', {...route, room, name: 'A'}],
      [path + 'gen-unique-object-name', {...route, type: 'spawn'}],
      [path + 'check-unique-object-name', {...route, type: 'spawn', name: 'Base'}],
      [path + 'create-construction', {...route, room, x: 12, y: 9, structureType: 'spawn', name: 'Base'}],
      [path + 'add-object-intent', {...route, room, _id: 'room', name: 'removeConstructionSite',
        intent: [{id: 'abc', roomName: room}]}],
      [path + 'add-object-intent', {...route, room, _id: 'room', name: 'destroyStructure',
        intent: [{id: 'wall', roomName: room, user: 'me'}]}],
      [path + 'add-object-intent', {...route, room, _id: 'unit', name: 'suicide', intent: {id: 'unit'}}],
      [path + 'add-global-intent', {...route, name: 'suicidePowerCreep', intent: {id: 'operator'}}],
    ]);
  });
}

test('unsharded writes omit blank Shard and non-Spawn names, reject unnamed Spawns before sending', async () => {
  const {client, calls} = roomWriter([], 'https://private.example');
  const pos = {x: 9, y: 4};
  assert.equal((await client.createConstruction('W1N1', {...pos, structureType: 'road', name: 'unused'}, ' '))._id, undefined);
  await client.removeFlag('W1N1', 'Flag1');
  assert.throws(() => client.createConstruction('W1N1', {...pos, structureType: 'spawn'}));
  assert.deepEqual(calls, [
    ['/api/game/create-construction', {...pos, room: 'W1N1', structureType: 'road'}],
    ['/api/game/remove-flag', {room: 'W1N1', name: 'Flag1'}],
  ]);
});

test('removal never retries errors or accepts ambiguous success markers', async () => {
  for (const reply of [{error: 'invalid params'}, {error: 'not owner'}, {ok: 0}, {ok: 2}, {ok: '1'}]) {
    for (const write of [
      (api: ScreepsApiClient) => api.removeConstructionSite('E1S1', 'ab1'),
      (api: ScreepsApiClient) => api.destroyStructure('E1S1', 'ab1', 'me'),
      (api: ScreepsApiClient) => api.suicideCreep('E1S1', 'ab1'),
      (api: ScreepsApiClient) => api.suicidePowerCreep('ab1'),
    ]) {
      const {client, calls} = roomWriter([reply]);
      await assert.rejects(write(client), ScreepsApiError);
      assert.equal(calls.length, 1);
    }
  }
});

test('flag uniqueness checks preserve duplicate and unrelated service errors separately', async () => {
  const {client} = roomWriter([{error: 'name exists'}, {error: 'full'}]);
  await assert.rejects(client.checkUniqueFlagName('A'), {serverError: 'name exists'});
  await assert.rejects(client.checkUniqueFlagName('B'), {serverError: 'full'});
});

test('a missing success marker cannot pass a uniqueness check', async () => {
  const {client} = roomWriter([{}]);
  await assert.rejects(client.checkUniqueFlagName('A'), ScreepsApiError);
});

const badgeXml = '<svg viewBox="0 0 100 100"><circle r="40"/></svg>';

test('getBadgeSvg routes via resolveApiRoot across official and private servers without auth headers', async () => {
  const cases: Array<{serverUrl: string; shard?: string; expectedUrl: string}> = [
    {
      serverUrl: 'https://screeps.com',
      expectedUrl: 'https://screeps.com/api/user/badge-svg?username=Alice',
    },
    {
      serverUrl: 'https://screeps.com',
      shard: 'shardSeason',
      expectedUrl: 'https://screeps.com/api/user/badge-svg?username=Alice',
    },
    {
      serverUrl: 'https://screeps.com/season',
      expectedUrl: 'https://screeps.com/season/api/user/badge-svg?username=Alice',
    },
    {
      serverUrl: 'https://screeps.com/ptr',
      expectedUrl: 'https://screeps.com/ptr/api/user/badge-svg?username=Alice',
    },
    {
      serverUrl: 'https://local:123/game',
      expectedUrl: 'https://local:123/game/api/user/badge-svg?username=Alice',
    },
    {
      serverUrl: 'https://local:123/game',
      shard: 'shardSeason',
      expectedUrl: 'https://local:123/game/api/user/badge-svg?username=Alice',
    },
  ];

  for (const {serverUrl, shard, expectedUrl} of cases) {
    const calls: Array<{url: string; headers: Headers}> = [];
    const api = new ScreepsApiClient({serverUrl, token: 'test', fetch: async (url, init) => {
      calls.push({url: String(url), headers: new Headers(init?.headers)});
      return new Response(badgeXml);
    }});
    assert.equal(await api.getBadgeSvg('Alice', shard ? {shard} : {}), badgeXml);
    assert.equal(calls[0].url, expectedUrl);
    for (const name of ['X-Token', 'X-Username']) {
      assert.equal(calls[0].headers.get(name), null);
    }
  }
});

test('badge timeout aborts the first attempt and retries once with a fresh signal', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  for (const timeoutMs of [undefined, 123]) {
    const signals: AbortSignal[] = [];
    const api = new ScreepsApiClient({serverUrl: 'https://screeps.com', fetch: async (_, init) => {
      const signal = init!.signal!;
      signals.push(signal);
      if (signals.length > 1) return new Response(badgeXml);
      return new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      });
    }});
    const result = api.getBadgeSvg('Alice', {timeoutMs, retryDelayMs: 0});
    t.mock.timers.tick((timeoutMs ?? 6000) - 1);
    assert.equal(signals[0].aborted, false);
    t.mock.timers.tick(1);
    assert.equal(signals[0].aborted, true);
    assert.equal(await result, badgeXml);
    assert.equal(signals.length, 2);
    assert.equal(signals[1].aborted, false);
  }
});

test('badge network failures, invalid gateway bodies and server errors retry only once', async () => {
  for (const status of [0, 200, 503]) {
    let calls = 0;
    const api = new ScreepsApiClient({serverUrl: 'https://screeps.com', fetch: async () => {
      calls++;
      if (!status) throw new TypeError('offline');
      return new Response('<html>gateway error</html>', {status});
    }});
    assert.equal(await api.getBadgeSvg('Alice', {retryDelayMs: 0}), null);
    assert.equal(calls, 2);
  }
});

test('badge client errors never retry and rate limiting is reported once', async () => {
  const events: ApiRateLimitEvent[] = [];
  const unsubscribe = registerApiRateLimitObserver(event => events.push(event));
  try {
    for (const status of [400, 404, 429]) {
      let calls = 0;
      const api = new ScreepsApiClient({serverUrl: 'https://screeps.com', fetch: async () => {
        calls++;
        return new Response('', {status});
      }});
      assert.equal(await api.getBadgeSvg('Alice', {retryDelayMs: 0}), null);
      assert.equal(calls, 1);
    }
    assert.deepEqual(events.map(event => event.status), [429]);
  } finally {
    unsubscribe();
  }
});

test('getBadgeSvg sends Cache-Control and fetch cache mode only when noCache is true', async () => {
  const seen: Array<{headers: Headers; cache?: RequestCache}> = [];
  const api = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    fetch: async (_, init) => {
      seen.push({headers: new Headers(init?.headers), cache: init?.cache});
      return new Response(badgeXml, {status: 200});
    },
  });

  assert.equal(await api.getBadgeSvg('Alice'), badgeXml);
  assert.equal(seen[0].headers.get('If-None-Match'), null);
  assert.equal(seen[0].headers.get('Cache-Control'), null);
  assert.equal(seen[0].cache, undefined);

  assert.equal(await api.getBadgeSvg('Alice', {noCache: true}), badgeXml);
  assert.equal(seen[1].headers.get('If-None-Match'), null);
  assert.equal(seen[1].headers.get('Cache-Control'), 'no-cache');
  assert.equal(seen[1].cache, 'no-cache');
});

test('market reads omit shard routing for account resources and intershard groups', async () => {
  const urls: string[] = [];
  const client = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    fetch: async input => {
      urls.push(String(input));
      return Response.json({ok: 1, list: []});
    },
  });
  for (const code of ['pixel', 'cpuUnlock', 'accessKey', 'token']) {
    await client.getMarketOrders(code, 'shardSeason');
    assert.equal(urls.pop(), `https://screeps.com/api/game/market/orders?resourceType=${code}`);
    await client.getMarketStats(code, 'shardSeason');
    assert.equal(urls.pop(), `https://screeps.com/api/game/market/stats?resourceType=${code}`);
  }
  await client.getMarketStats('energy', ' InterShard ');
  assert.equal(urls.pop(), 'https://screeps.com/api/game/market/stats?resourceType=energy');
  await client.getMarketStats('energy', 'shard1');
  assert.equal(urls.pop(), 'https://screeps.com/api/game/market/stats?resourceType=energy&shard=shard1');
  await client.getMarketOrders('energy', 'shard0');
  assert.equal(urls.pop(), 'https://screeps.com/api/game/market/orders?resourceType=energy&shard=shard0');
});

test('market writes send rounded credit prices and route only to game shards', async () => {
  const {client, calls} = roomWriter();
  const path = '/api/game/add-global-intent';
  await client.createMarketOrder({
    type: 'sell', resourceType: ' pixel ', price: 12.3456, totalAmount: 4,
  }, ' InTerShard ');
  await client.createMarketOrder({
    type: 'buy', resourceType: 'energy', price: 0.001, totalAmount: 50, roomName: ' E1S1 ',
  }, ' shard1 ');
  await client.dealMarketOrder({orderId: ' id ', amount: 2, targetRoomName: ' W1N1 '}, 'shard1');
  await client.dealMarketOrder({orderId: 'b', amount: 1}, '   ');
  await client.changeMarketOrderPrice({orderId: ' a ', newPrice: 1234.5671}, 'shard0');
  await client.extendMarketOrder({orderId: ' b ', addAmount: 3}, 'intershard');
  await client.cancelMarketOrder({orderId: ' c '}, 'shard2');
  assert.deepEqual(calls, [
    [path, {name: 'createOrder', intent: {type: 'sell', resourceType: 'pixel', price: 12.346, totalAmount: 4}}],
    [path, {name: 'createOrder', shard: 'shard1', intent: {
      type: 'buy', resourceType: 'energy', price: 0.001, totalAmount: 50, roomName: 'E1S1',
    }}],
    [path, {name: 'deal', shard: 'shard1', intent: {orderId: 'id', amount: 2, targetRoomName: 'W1N1'}}],
    [path, {name: 'deal', intent: {orderId: 'b', amount: 1}}],
    [path, {name: 'changeOrderPrice', shard: 'shard0', intent: {orderId: 'a', newPrice: 1234.567}}],
    [path, {name: 'extendOrder', intent: {orderId: 'b', addAmount: 3}}],
    [path, {name: 'cancelOrder', shard: 'shard2', intent: {orderId: 'c'}}],
  ]);
  const season = roomWriter([], 'https://screeps.com/season');
  await season.client.cancelMarketOrder({orderId: ' c '}, 'shardSeason');
  assert.deepEqual(season.calls, [
    ['/season' + path, {name: 'cancelOrder', shard: 'shardSeason', intent: {orderId: 'c'}}],
  ]);
});

test('invalid trade arguments never reach transport and rejected writes are not retried', async () => {
  const {client, calls} = roomWriter([{ok: 0}]);
  const input = {type: 'buy' as const, price: 1, resourceType: 'energy', totalAmount: 1, roomName: 'E1N1'};
  for (const invalid of [{roomName: ' '}, {price: Infinity}, {price: 0}, {totalAmount: 1.5}, {resourceType: ''}]) {
    assert.throws(() => client.createMarketOrder({...input, ...invalid}), /invalid args/);
  }
  assert.throws(() => client.dealMarketOrder({orderId: 'a', amount: 0}), /invalid args/);
  assert.throws(() => client.changeMarketOrderPrice({orderId: 'a', newPrice: NaN}), /invalid args/);
  assert.throws(() => client.extendMarketOrder({orderId: 'a', addAmount: 1.1}), /invalid args/);
  assert.throws(() => client.cancelMarketOrder({orderId: ' '}), /invalid args/);
  assert.equal(calls.length, 0);
  await assert.rejects(client.cancelMarketOrder({orderId: 'a'}), ScreepsApiError);
  assert.equal(calls.length, 1);
});

test('ScreepsApiClient.getMemorySegment builds URL, routes season shards and parses data', async () => {
  const calls: Array<{url: string; init: RequestInit}> = [];
  const fakeFetch: typeof fetch = async (input, init = {}) => {
    calls.push({url: String(input), init});
    return new Response(JSON.stringify({ok: 1, data: '{"v":1,"t":1}'}), {
      status: 200,
      headers: {'Content-Type': 'application/json'},
    });
  };
  const client = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'seg-token',
    fetch: fakeFetch,
  });

  const data = await client.getMemorySegment({segment: 98, shard: 'shard0'});
  assert.equal(data, '{"v":1,"t":1}');
  assert.equal(
    calls[0].url,
    'https://screeps.com/api/user/memory-segment?segment=98&shard=shard0',
  );
  assert.equal((calls[0].init.headers as Record<string, string>)['X-Token'], 'seg-token');

  const seasonClient = new ScreepsApiClient({
    serverUrl: 'https://screeps.com/season',
    token: 'seg-token',
    fetch: fakeFetch,
  });
  await seasonClient.getMemorySegment({segment: 98, shard: 'shardSeason'});
  assert.equal(
    calls[1].url,
    'https://screeps.com/season/api/user/memory-segment?segment=98&shard=shardSeason',
  );

  // Omitting shard keeps single-shard private servers compatible.
  const standalone = await getMemorySegment(
    {serverUrl: 'https://screeps.example.com', token: 't', fetch: fakeFetch},
    {segment: 12},
  );
  assert.equal(standalone, '{"v":1,"t":1}');
  assert.equal(
    calls[2].url,
    'https://screeps.example.com/api/user/memory-segment?segment=12',
  );
});

test('ScreepsApiClient.getMemorySegment normalizes empty/null data to null', async () => {
  const responses: Array<Record<string, unknown>> = [
    {ok: 1, data: null},
    {ok: 1},
    {ok: 1, data: ''},
    {ok: 1, data: 42},
  ];
  let index = 0;
  const fakeFetch: typeof fetch = async () =>
    new Response(JSON.stringify(responses[index++]), {
      status: 200,
      headers: {'Content-Type': 'application/json'},
    });
  const client = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'tok',
    fetch: fakeFetch,
  });
  assert.equal(await client.getMemorySegment({segment: 98}), null);
  assert.equal(await client.getMemorySegment({segment: 98}), null);
  assert.equal(await client.getMemorySegment({segment: 98}), null);
  assert.equal(await client.getMemorySegment({segment: 98}), null);
});

test('ScreepsApiClient.getMemorySegment rejects invalid segment ids before transport', async () => {
  let calls = 0;
  const fakeFetch: typeof fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ok: 1, data: null}), {status: 200});
  };
  const client = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'tok',
    fetch: fakeFetch,
  });
  for (const invalid of [-1, 100, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assert.rejects(
      () => client.getMemorySegment({segment: invalid}),
      (error: unknown) => error instanceof ScreepsApiError && error.status === 400,
    );
  }
  assert.equal(calls, 0);
});

test('ScreepsApiClient.getMemorySegment surfaces 429 rate limit errors', async () => {
  const fakeFetch: typeof fetch = async () =>
    new Response(JSON.stringify({error: 'rate limit exceeded'}), {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'X-RateLimit-Limit': '360',
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': '60',
      },
    });
  const client = new ScreepsApiClient({
    serverUrl: 'https://screeps.com',
    token: 'tok',
    fetch: fakeFetch,
  });
  await assert.rejects(
    () => client.getMemorySegment({segment: 98, shard: 'shard0'}),
    (error: unknown) => error instanceof ScreepsApiError && error.status === 429,
  );
});

test('season scope extraction ignores main currentSeason and detects real season switch transitions cleanly', () => {
  const mainServerVersion = {
    ok: 1,
    serverData: {
      currentSeason: '12',
      features: [{name: 'power-creeps'}],
    },
  };
  assert.equal(extractServerSeasonFeatureName(mainServerVersion), null);
  assert.deepEqual(extractServerMapCapabilities(mainServerVersion), {
    mapTileBaseUrl: null,
    seasonFeature: null,
    mapScope: 'official',
  });

  const season12Version = {
    ok: 1,
    serverData: {
      features: [
        {name: 'season12'},
        {
          name: 'map-url-replace',
          mapUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map/',
        },
      ],
    },
  };
  assert.equal(extractServerSeasonFeatureName(season12Version), 'season12');
  assert.deepEqual(extractServerMapCapabilities(season12Version), {
    mapTileBaseUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map',
    seasonFeature: 'season12',
    mapScope: 'season12:https://s3.amazonaws.com/static.screeps.com/seasons/season12/map',
  });

  assert.equal(
    resolveServerMapScope({mapTileBaseUrl: null, seasonFeature: 'season13'}),
    'season13',
  );

  // Fresh install or cleared capabilities cache never triggers wipe
  assert.equal(
    hasServerMapScopeChanged(null, extractServerMapCapabilities(season12Version)),
    false,
  );
  // Upgrading legacy main-server {mapTileBaseUrl: null} entry does NOT trigger reset
  assert.equal(
    hasServerMapScopeChanged(
      {mapTileBaseUrl: null},
      extractServerMapCapabilities(mainServerVersion),
    ),
    false,
  );
  // Upgrading legacy season12 entry with matching URL does NOT falsely wipe season12 cache
  assert.equal(
    hasServerMapScopeChanged(
      {mapTileBaseUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map'},
      extractServerMapCapabilities(season12Version),
    ),
    false,
  );

  const season13Version = {
    ok: 1,
    serverData: {
      features: [
        {name: 'season13'},
        {
          name: 'map-url-replace',
          mapUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season13/map/',
        },
      ],
    },
  };

  // Switching season12 -> season13 triggers reset both from legacy and explicit scope entries
  assert.equal(
    hasServerMapScopeChanged(
      {mapTileBaseUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map'},
      extractServerMapCapabilities(season13Version),
    ),
    true,
  );
  assert.equal(
    hasServerMapScopeChanged(
      extractServerMapCapabilities(season12Version),
      extractServerMapCapabilities(season13Version),
    ),
    true,
  );
  // Same season stays unchanged
  assert.equal(
    hasServerMapScopeChanged(
      extractServerMapCapabilities(season13Version),
      extractServerMapCapabilities(season13Version),
    ),
    false,
  );
});

test('PersistentJsonCache with staleWhileRevalidate keeps capabilities past 24h TTL so cross-day season rollover still triggers cleanup', async () => {
  let fakeNow = 1_000_000;
  let storedPayload: string | null = null;
  const storage: PersistentCacheStorage = {
    async read() {
      return storedPayload;
    },
    async write(payload) {
      storedPayload = payload;
    },
    async remove() {
      storedPayload = null;
    },
  };

  const season12Caps = extractServerMapCapabilities({
    ok: 1,
    serverData: {
      features: [
        {name: 'season12'},
        {
          name: 'map-url-replace',
          mapUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season12/map',
        },
      ],
    },
  });
  const season13Caps = extractServerMapCapabilities({
    ok: 1,
    serverData: {
      features: [
        {name: 'season13'},
        {
          name: 'map-url-replace',
          mapUrl: 'https://s3.amazonaws.com/static.screeps.com/seasons/season13/map',
        },
      ],
    },
  });

  const DAY_MS = 24 * 60 * 60 * 1000;
  const session1 = new PersistentJsonCache<typeof season12Caps>({
    storage,
    maxEntries: 32,
    ttlMs: DAY_MS,
    staleWhileRevalidate: true,
    persistDebounceMs: 0,
    now: () => fakeNow,
  });
  await session1.hydrate();
  session1.set('https://screeps.com/season', season12Caps);
  await session1.flushPersistence();
  assert.ok(storedPayload);

  // User reopens the app 72 hours later (well past 24h TTL) during Season 13
  fakeNow += 3 * DAY_MS;

  const session2 = new PersistentJsonCache<typeof season12Caps>({
    storage,
    maxEntries: 32,
    ttlMs: DAY_MS,
    staleWhileRevalidate: true,
    persistDebounceMs: 0,
    now: () => fakeNow,
  });
  await session2.hydrate();

  const prevEntry = session2.get('https://screeps.com/season');
  assert.deepEqual(prevEntry, season12Caps);
  assert.equal(hasServerMapScopeChanged(prevEntry, season13Caps), true);
});

test('ScreepsApiClient.getRoomsTerrainBatch sends POST /api/game/rooms with encoded=true, optional shard, and rooms body', async () => {
  const calls: Array<{url: string; init: RequestInit}> = [];
  const fakeTerrain = '0'.repeat(2500);
  const fakeFetch: typeof fetch = async (input, init = {}) => {
    calls.push({url: String(input), init});
    return new Response(
      JSON.stringify({
        ok: 1,
        rooms: [{_id: 'W0N0', room: 'W0N0', terrain: fakeTerrain, type: 'normal'}],
      }),
      {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      },
    );
  };

  // Unauthenticated private server call (no token header required)
  const unauthClient = new ScreepsApiClient({
    serverUrl: 'http://nas.local:21025',
    fetch: fakeFetch,
  });
  const res1 = await unauthClient.getRoomsTerrainBatch(['W0N0', 'W1N0']);
  assert.equal(calls[0].url, 'http://nas.local:21025/api/game/rooms?encoded=true');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.body, JSON.stringify({rooms: ['W0N0', 'W1N0']}));
  assert.equal((calls[0].init.headers as Record<string, string>)['X-Token'], undefined);
  assert.equal(res1.ok, 1);
  assert.equal(res1.rooms?.[0]?.room, 'W0N0');
  assert.equal(res1.rooms?.[0]?.terrain, fakeTerrain);

  // Explicit shard option appends shard query param
  const authClient = new ScreepsApiClient({
    serverUrl: 'http://nas.local:21025',
    token: 'tok',
    fetch: fakeFetch,
  });
  await authClient.getRoomsTerrainBatch(['W20N20'], {shard: 'shard0'});
  assert.equal(calls[1].url, 'http://nas.local:21025/api/game/rooms?encoded=true&shard=shard0');
  assert.equal(calls[1].init.body, JSON.stringify({rooms: ['W20N20']}));
});

test('ScreepsApiClient shares rotated X-Token headers across clients and keeps rate-limit bucket on session handle', async () => {
  clearActiveTokenSession();
  registerActiveTokenSession({
    serverUrl: 'http://priv.local:21025',
    initialToken: 'handle-tok',
  });
  const seenTokens: string[] = [];
  const rateLimitMatches: boolean[] = [];
  const unsubRate = registerApiRateLimitObserver((_event, matchesToken) => {
    rateLimitMatches.push(matchesToken('handle-tok'));
  });

  try {
    let step = 0;
    const fakeFetch: typeof fetch = async (_input, init = {}) => {
      const headers = init.headers as Record<string, string>;
      seenTokens.push(headers['X-Token']);
      step += 1;
      if (step === 1) {
        return new Response(JSON.stringify({_id: 'u1', username: 'Alice'}), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-Token': 'rotated-1',
            'X-RateLimit-Limit': '120',
            'X-RateLimit-Remaining': '119',
          },
        });
      }
      // Plain-object response headers with lowercase x-token
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: {'x-token': 'rotated-2'},
        text: async () => JSON.stringify({time: 100}),
      } as unknown as Response;
    };

    const clientA = new ScreepsApiClient({
      serverUrl: 'http://priv.local:21025',
      token: 'handle-tok',
      fetch: fakeFetch,
    });
    const clientB = new ScreepsApiClient({
      serverUrl: 'http://priv.local:21025',
      token: 'handle-tok',
      fetch: fakeFetch,
    });

    await clientA.getMe();
    await clientB.getGameTime();
    await clientA.getGameTime();

    assert.deepEqual(seenTokens, ['handle-tok', 'rotated-1', 'rotated-2']);
    assert.deepEqual(rateLimitMatches, [true]);
  } finally {
    unsubRate();
    clearActiveTokenSession();
  }
});

test('ScreepsApiClient retries 401 once using already-rotated token or single-flight reauth, and never recurses on signin/steam-ticket', async () => {
  clearActiveTokenSession();
  let reauthCalls = 0;
  let resolveReauth!: (token: string | null) => void;

  registerActiveTokenSession({
    serverUrl: 'http://priv.local:21025',
    initialToken: 'handle-tok',
    reauthenticate: () => {
      reauthCalls += 1;
      return new Promise<string | null>(resolve => {
        resolveReauth = resolve;
      });
    },
  });

  try {
    // 1) Already rotated before 401 recovery runs -> retry directly without calling reauthenticate
    const directRetryTokens: string[] = [];
    const directClient = new ScreepsApiClient({
      serverUrl: 'http://priv.local:21025',
      token: 'handle-tok',
      fetch: async (_input, init = {}) => {
        const sent = (init.headers as Record<string, string>)['X-Token'];
        directRetryTokens.push(sent);
        if (directRetryTokens.length === 1) {
          reportSessionTokenRotation('http://priv.local:21025', 'handle-tok', 'fresh-before-retry');
          return new Response(JSON.stringify({error: 'Unauthorized'}), {status: 401});
        }
        return new Response(JSON.stringify({time: 200}), {status: 200});
      },
    });
    assert.deepEqual(await directClient.getGameTime(), {time: 200});
    assert.deepEqual(directRetryTokens, ['handle-tok', 'fresh-before-retry']);
    assert.equal(reauthCalls, 0);

    // 2) Concurrent 401s share one reauthenticate call and each retries once
    const sentTokens: string[] = [];
    const sharedClient = new ScreepsApiClient({
      serverUrl: 'http://priv.local:21025',
      token: 'handle-tok',
      fetch: async (_input, init = {}) => {
        const sent = (init.headers as Record<string, string>)['X-Token'];
        sentTokens.push(sent);
        if (sent === 'fresh-before-retry') {
          return new Response(JSON.stringify({error: 'Unauthorized'}), {status: 401});
        }
        return new Response(JSON.stringify({ok: 1, token: sent}), {status: 200});
      },
    });

    const p1 = sharedClient.getGameTime();
    const p2 = sharedClient.getMe();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(reauthCalls, 1);
    resolveReauth('reauthed-tok');
    await Promise.all([p1, p2]);
    assert.equal(sentTokens.filter(t => t === 'fresh-before-retry').length, 2);
    assert.equal(sentTokens.filter(t => t === 'reauthed-tok').length, 2);
  } finally {
    clearActiveTokenSession();
  }

  // 3) Retry that still returns 401 stops after one retry; signin and steam-ticket never recover
  let excludedReauthCalls = 0;
  registerActiveTokenSession({
    serverUrl: 'http://priv.local:21025',
    initialToken: 'handle-tok',
    reauthenticate: async () => {
      excludedReauthCalls += 1;
      return 'still-bad-tok';
    },
  });
  try {
    let attempts = 0;
    const always401Client = new ScreepsApiClient({
      serverUrl: 'http://priv.local:21025',
      token: 'handle-tok',
      fetch: async () => {
        attempts += 1;
        return new Response(JSON.stringify({error: 'Unauthorized'}), {status: 401});
      },
    });

    await assert.rejects(
      () => always401Client.getMe(),
      err => err instanceof ScreepsApiError && err.status === 401,
    );
    assert.equal(attempts, 2);
    assert.equal(excludedReauthCalls, 1);

    attempts = 0;
    await assert.rejects(
      () => always401Client.signInWithPassword('u@example.com', 'pw'),
      err => err instanceof ScreepsApiError && err.status === 401,
    );
    assert.equal(attempts, 1);
    assert.equal(excludedReauthCalls, 1);

    attempts = 0;
    await assert.rejects(
      () => always401Client.post('/api/auth/steam-ticket', {ticket: 'abc'}),
      err => err instanceof ScreepsApiError && err.status === 401,
    );
    assert.equal(attempts, 1);
    assert.equal(excludedReauthCalls, 1);
  } finally {
    clearActiveTokenSession();
  }
});

test('standalone ScreepsApiClient rotates X-Token locally even without a registered active session', async () => {
  clearActiveTokenSession();
  const seenTokens: string[] = [];
  const client = new ScreepsApiClient({
    serverUrl: 'http://standalone.local:21025',
    token: 'solo-tok-1',
    fetch: async (_input, init = {}) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      seenTokens.push(headers['X-Token']);
      if (seenTokens.length === 1) {
        return new Response(JSON.stringify({time: 10}), {
          status: 200,
          headers: {'X-Token': 'solo-tok-2'},
        });
      }
      return new Response(JSON.stringify({time: 11}), {status: 200});
    },
  });

  assert.deepEqual(await client.getGameTime(), {time: 10});
  assert.deepEqual(await client.getGameTime(), {time: 11});
  assert.deepEqual(seenTokens, ['solo-tok-1', 'solo-tok-2']);
});
