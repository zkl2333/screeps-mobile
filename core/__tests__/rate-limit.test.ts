import assert from 'node:assert/strict';
import test from 'node:test';

import {en, getActiveLocale, setActiveLocale, zhHans} from '../i18n/index.ts';
import {
  buildNoRateLimitUrl,
  buildQueryTokenUrl,
  evaluateRateLimitAlert,
  formatRateLimitDuration,
  isOfficialRateLimitServer,
  isRateLimitApiError,
  normalizeRateLimitEndpoint,
  parseQueryTokenResponse,
  parseRateLimitHeaders,
  shouldShowMapErrorRetryPill,
  type RateLimitEndpointRecord,
} from '../rate-limit.ts';

test('isOfficialRateLimitServer strictly isolates screeps.com family from private/custom servers', () => {
  assert.equal(isOfficialRateLimitServer('https://screeps.com', 'official'), true);
  assert.equal(isOfficialRateLimitServer('https://screeps.com/season', 'season'), true);
  assert.equal(isOfficialRateLimitServer('https://screeps.com/ptr', 'ptr'), true);
  assert.equal(isOfficialRateLimitServer('https://screeps.com/api', 'custom'), true);
  assert.equal(isOfficialRateLimitServer('screeps.com/season'), true);
  assert.equal(isOfficialRateLimitServer(undefined, 'official'), true);
  assert.equal(isOfficialRateLimitServer(undefined, 'season'), true);
  assert.equal(isOfficialRateLimitServer(undefined, 'ptr'), true);

  assert.equal(isOfficialRateLimitServer('http://localhost:21025', 'custom'), false);
  assert.equal(isOfficialRateLimitServer('http://192.168.1.50:21025', 'custom'), false);
  assert.equal(isOfficialRateLimitServer('https://private.screeps.example.com', 'custom'), false);
  assert.equal(isOfficialRateLimitServer('https://evil-screeps.com', 'official'), false);
  assert.equal(isOfficialRateLimitServer('https://screeps.com.evil.test', 'official'), false);
  assert.equal(isOfficialRateLimitServer('ftp://screeps.com', 'official'), false);
  assert.equal(isOfficialRateLimitServer('', 'custom'), false);
  assert.equal(isOfficialRateLimitServer(null, null), false);
});

test('buildNoRateLimitUrl and buildQueryTokenUrl URL-encode tokens and always route to screeps.com root', () => {
  const token = 'abc+123/456=xyz&foo=bar';
  assert.equal(
    buildNoRateLimitUrl(token),
    'https://screeps.com/a/#!/account/auth-tokens/noratelimit?token=abc%2B123%2F456%3Dxyz%26foo%3Dbar',
  );
  assert.equal(
    buildQueryTokenUrl(token),
    'https://screeps.com/api/auth/query-token?token=abc%2B123%2F456%3Dxyz%26foo%3Dbar',
  );

  assert.throws(() => buildNoRateLimitUrl('   '));
  assert.throws(() => buildQueryTokenUrl(''));
});

test('normalizeRateLimitEndpoint strips query strings, origin, and season/ptr prefixes', () => {
  assert.equal(normalizeRateLimitEndpoint('/api/game/map-stats'), '/api/game/map-stats');
  assert.equal(
    normalizeRateLimitEndpoint('https://screeps.com/season/api/game/market/orders?resourceType=energy'),
    '/api/game/market/orders',
  );
  assert.equal(
    normalizeRateLimitEndpoint('/ptr/api/game/room-terrain?room=W1N1'),
    '/api/game/room-terrain',
  );
});

test('parseRateLimitHeaders parses official X-RateLimit-* headers and 429 retry-after body', () => {
  const nowMs = 1_750_000_000_000;
  const resetSec = Math.floor((nowMs + 45_000) / 1000);

  const headers = new Headers({
    'X-RateLimit-Limit': '60',
    'X-RateLimit-Remaining': '4',
    'X-RateLimit-Reset': String(resetSec),
  });

  const okSnap = parseRateLimitHeaders(headers, null, nowMs, 200);
  assert.deepEqual(okSnap, {
    limit: 60,
    remaining: 4,
    resetAtMs: resetSec * 1000,
    retryAfterMs: null,
    isRateLimited: false,
  });

  const body429Snap = parseRateLimitHeaders(
    {},
    'Rate limit exceeded, retry after 51243ms',
    nowMs,
    429,
  );
  assert.deepEqual(body429Snap, {
    limit: null,
    remaining: null,
    resetAtMs: nowMs + 51_243,
    retryAfterMs: 51_243,
    isRateLimited: true,
  });

  const json429Snap = parseRateLimitHeaders(
    {'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '0'},
    {error: 'Rate limit exceeded, retry after 12000ms'},
    nowMs,
    429,
  );
  assert.equal(json429Snap?.limit, 60);
  assert.equal(json429Snap?.remaining, 0);
  assert.equal(json429Snap?.retryAfterMs, 12_000);
  assert.equal(json429Snap?.resetAtMs, nowMs + 12_000);
  assert.equal(json429Snap?.isRateLimited, true);

  // Private server without rate limit headers returns null
  assert.equal(parseRateLimitHeaders({'Content-Type': 'application/json'}, {ok: 1}, nowMs, 200), null);
});

test('parseQueryTokenResponse extracts noRatelimitUntil without leaking raw token', () => {
  const nowMs = 1_750_000_000_000;
  const futureMs = nowMs + 7_200_000;

  const active = parseQueryTokenResponse(
    {
      ok: 1,
      token: {
        _id: 'tok_id_1',
        full: true,
        token: 'super-secret-full-token',
        description: 'mobile',
        noRatelimitUntil: futureMs,
      },
    },
    nowMs,
  );

  assert.deepEqual(active, {
    ok: true,
    tokenId: 'tok_id_1',
    full: true,
    noRatelimitUntilMs: futureMs,
    isNoRateLimitActive: true,
  });
  assert.equal('token' in active, false);

  const expired = parseQueryTokenResponse(
    {
      ok: 1,
      token: {
        _id: 'tok_id_1',
        full: true,
        noRatelimitUntil: nowMs - 1000,
      },
    },
    nowMs,
  );
  assert.equal(expired.noRatelimitUntilMs, nowMs - 1000);
  assert.equal(expired.isNoRateLimitActive, false);

  const missingOrZero = parseQueryTokenResponse(
    {ok: 1, token: {_id: 'tok_id_2', full: false, noRatelimitUntil: 0}},
    nowMs,
  );
  assert.equal(missingOrZero.noRatelimitUntilMs, null);
  assert.equal(missingOrZero.isNoRateLimitActive, false);
  assert.equal(missingOrZero.full, false);
});

test('evaluateRateLimitAlert switches accurately between normal, low, limited, unblocked, and ineligible', () => {
  const nowMs = 1_750_000_000_000;
  const lowEndpoint: RateLimitEndpointRecord = {
    endpoint: '/api/game/market/orders-index',
    method: 'GET',
    limit: 60,
    remaining: 3,
    resetAtMs: nowMs + 180_000,
    updatedAtMs: nowMs - 1_000,
  };
  const healthyEndpoint: RateLimitEndpointRecord = {
    endpoint: '/api/game/time',
    method: 'GET',
    limit: 120,
    remaining: 112,
    resetAtMs: nowMs + 45_000,
    updatedAtMs: nowMs - 500,
  };

  // Ineligible (private server / demo) is always normal & hidden
  const ineligible = evaluateRateLimitAlert(
    {
      eligible: false,
      noRatelimitUntilMs: null,
      lastBlocked: {endpoint: '/api/game/map-stats', resetAtMs: nowMs + 60_000, atMs: nowMs, retryAfterMs: 60_000},
      endpoints: {'GET /api/game/market/orders-index': lowEndpoint},
    },
    nowMs,
  );
  assert.equal(ineligible.level, 'normal');
  assert.equal(ineligible.shouldShowPill, false);

  // Healthy official state -> normal & hidden
  const normal = evaluateRateLimitAlert(
    {
      eligible: true,
      noRatelimitUntilMs: null,
      lastBlocked: null,
      endpoints: {'GET /api/game/time': healthyEndpoint},
    },
    nowMs,
  );
  assert.equal(normal.level, 'normal');
  assert.equal(normal.shouldShowPill, false);

  // Low remaining (<= 5 or <= 10%) -> low & visible
  const low = evaluateRateLimitAlert(
    {
      eligible: true,
      noRatelimitUntilMs: null,
      lastBlocked: null,
      endpoints: {
        'GET /api/game/time': healthyEndpoint,
        'GET /api/game/market/orders-index': lowEndpoint,
      },
    },
    nowMs,
  );
  assert.equal(low.level, 'low');
  assert.equal(low.shouldShowPill, true);
  assert.equal(low.lowRemaining, 3);
  assert.equal(low.lowEndpoint, '/api/game/market/orders-index');

  // Ratio <= 10% also triggers low even if remaining > 5 (e.g. 30 / 360 = 8.3%)
  const ratioLow = evaluateRateLimitAlert(
    {
      eligible: true,
      noRatelimitUntilMs: null,
      lastBlocked: null,
      endpoints: {
        'GET /api/game/room-terrain': {
          endpoint: '/api/game/room-terrain',
          method: 'GET',
          limit: 360,
          remaining: 30,
          resetAtMs: nowMs + 120_000,
          updatedAtMs: nowMs,
        },
      },
    },
    nowMs,
  );
  assert.equal(ratioLow.level, 'low');
  assert.equal(ratioLow.lowRemaining, 30);

  // Expired low window auto-recovers to normal
  const expiredLow = evaluateRateLimitAlert(
    {
      eligible: true,
      noRatelimitUntilMs: null,
      lastBlocked: null,
      endpoints: {
        'GET /api/game/market/orders-index': {
          ...lowEndpoint,
          resetAtMs: nowMs - 1_000,
        },
      },
    },
    nowMs,
  );
  assert.equal(expiredLow.level, 'normal');
  assert.equal(expiredLow.shouldShowPill, false);

  // Active 429 block takes precedence over low -> limited & visible
  const limited = evaluateRateLimitAlert(
    {
      eligible: true,
      noRatelimitUntilMs: null,
      lastBlocked: {
        endpoint: '/api/game/map-stats',
        resetAtMs: nowMs + 50_000,
        atMs: nowMs - 1_000,
        retryAfterMs: 51_000,
      },
      endpoints: {'GET /api/game/market/orders-index': lowEndpoint},
    },
    nowMs,
  );
  assert.equal(limited.level, 'limited');
  assert.equal(limited.shouldShowPill, true);
  assert.equal(limited.blockedEndpoint, '/api/game/map-stats');
  assert.equal(limited.blockedRemainingMs, 50_000);

  // Remaining === 0 before a 429 response is also treated as limited instead of low "0 left"
  const zeroRemaining = evaluateRateLimitAlert(
    {
      eligible: true,
      noRatelimitUntilMs: null,
      lastBlocked: null,
      endpoints: {
        'POST /api/game/map-stats': {
          endpoint: '/api/game/map-stats',
          method: 'POST',
          limit: 60,
          remaining: 0,
          resetAtMs: nowMs + 42_000,
          updatedAtMs: nowMs,
        },
      },
    },
    nowMs,
  );
  assert.equal(zeroRemaining.level, 'limited');
  assert.equal(zeroRemaining.shouldShowPill, true);
  assert.equal(zeroRemaining.blockedEndpoint, '/api/game/map-stats');
  assert.equal(zeroRemaining.blockedRemainingMs, 42_000);
  assert.equal(zeroRemaining.lowRemaining, 0);

  // Active noRatelimitUntil takes highest precedence -> unblocked & hides pill
  const unblocked = evaluateRateLimitAlert(
    {
      eligible: true,
      noRatelimitUntilMs: nowMs + 6_720_000,
      lastBlocked: {
        endpoint: '/api/game/map-stats',
        resetAtMs: nowMs + 50_000,
        atMs: nowMs - 1_000,
        retryAfterMs: 51_000,
      },
      endpoints: {'GET /api/game/market/orders-index': lowEndpoint},
    },
    nowMs,
  );
  assert.equal(unblocked.level, 'unblocked');
  assert.equal(unblocked.shouldShowPill, false);
  assert.equal(unblocked.unblockedRemainingMs, 6_720_000);
});

test('formatRateLimitDuration and rate-limit i18n keys work accurately in zh-Hans and en', () => {
  const prevLocale = getActiveLocale();
  try {
    setActiveLocale('zh-Hans');
    assert.equal(formatRateLimitDuration((1 * 60 + 52) * 60_000, 'zh-Hans'), '1 小时 52 分');
    assert.equal(formatRateLimitDuration(2 * 60 * 60_000, 'zh-Hans'), '2 小时');
    assert.equal(formatRateLimitDuration(42 * 60_000, 'zh-Hans'), '42 分钟');
    assert.equal(formatRateLimitDuration(45_200, 'zh-Hans'), '46 秒');
    assert.equal(formatRateLimitDuration(0, 'zh-Hans'), '0 秒');

    setActiveLocale('en');
    assert.equal(formatRateLimitDuration((1 * 60 + 52) * 60_000, 'en'), '1h 52m');
    assert.equal(formatRateLimitDuration(2 * 60 * 60_000, 'en'), '2h');
    assert.equal(formatRateLimitDuration(42 * 60_000, 'en'), '42m');
    assert.equal(formatRateLimitDuration(45_200, 'en'), '46s');
    assert.equal(formatRateLimitDuration(0, 'en'), '0s');

    assert.deepEqual(
      Object.keys(zhHans.account.rateLimit).sort(),
      Object.keys(en.account.rateLimit).sort(),
    );
    assert.deepEqual(
      Object.keys(zhHans.components.rateLimitPill).sort(),
      Object.keys(en.components.rateLimitPill).sort(),
    );
  } finally {
    setActiveLocale(prevLocale);
  }
});

test('isRateLimitApiError and shouldShowMapErrorRetryPill deduplicate official rate-limit pills', () => {
  assert.equal(isRateLimitApiError({status: 429}), true);
  assert.equal(isRateLimitApiError({status: 200, rateLimit: {isRateLimited: true}}), true);
  assert.equal(isRateLimitApiError({status: 502}), false);
  assert.equal(isRateLimitApiError(new Error('network timeout')), false);

  // Official rate-limit error hides redundant map retry pill when RateLimitPill is already visible
  assert.equal(
    shouldShowMapErrorRetryPill({
      mapError: 'HTTP 429',
      mapErrorIsRateLimited: true,
      rateLimitPillVisible: true,
    }),
    false,
  );

  // Non-rate-limit errors (e.g. offline / 502) still show retry pill even if quota is low
  assert.equal(
    shouldShowMapErrorRetryPill({
      mapError: 'Network request failed',
      mapErrorIsRateLimited: false,
      rateLimitPillVisible: true,
    }),
    true,
  );

  // Rate-limit error on servers without official RateLimitPill (e.g. private server) keeps retry pill
  assert.equal(
    shouldShowMapErrorRetryPill({
      mapError: 'HTTP 429',
      mapErrorIsRateLimited: true,
      rateLimitPillVisible: false,
    }),
    true,
  );

  assert.equal(
    shouldShowMapErrorRetryPill({
      mapError: null,
      mapErrorIsRateLimited: false,
      rateLimitPillVisible: false,
    }),
    false,
  );
});
