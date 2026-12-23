import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCustomPathBadgeSvg,
  buildFallbackBadgeSvg,
  computeBadgeFingerprint,
  isInvaderUser,
  isNpcUserId,
  isSourceKeeperUser,
  resolveOfficialBadgeColorHex,
  resolveOfficialBadgeUsername,
  sanitizeSvgXml,
  shouldFetchOfficialBadge,
} from '../badge.ts';

test('buildFallbackBadgeSvg generates deterministic valid SVG from seed and badge params', () => {
  const svgA = buildFallbackBadgeSvg(null, 'AlphaCmd');
  const svgB = buildFallbackBadgeSvg(null, 'AlphaCmd');
  const svgC = buildFallbackBadgeSvg(null, 'BetaCmd');

  assert.equal(svgA, svgB);
  assert.notEqual(svgA, svgC);
  assert.ok(svgA.startsWith('<svg '));
  assert.ok(svgA.includes('viewBox="0 0 100 100"'));
  assert.ok(svgA.endsWith('</svg>'));

  const custom = buildFallbackBadgeSvg({
    type: 3,
    color1: '#112233',
    color2: '#445566',
    color3: '#778899',
    param: 2,
    flip: true,
  }, 'CustomCmd');

  assert.ok(custom.includes('fill="#112233"'));
  assert.ok(custom.includes('fill="#445566"'));
  assert.ok(custom.includes('fill="#778899"'));
  assert.ok(custom.includes('scale(-1 1)'));
});

test('sanitizeSvgXml strips unsafe tags/attributes and normalizes viewBox', () => {
  const dirty = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<svg width="64" height="64" onload="alert(1)">',
    '<script>alert(1)</script>',
    '<foreignObject><div>bad</div></foreignObject>',
    '<circle cx="32" cy="32" r="28" fill="#0A84FF" onclick="evil()" />',
    '<a xlink:href="javascript:alert(2)"><path d="M10 10L50 50" /></a>',
    '</svg>',
  ].join('');

  const cleaned = sanitizeSvgXml(dirty);
  assert.ok(cleaned.startsWith('<svg '));
  assert.ok(cleaned.includes('viewBox="0 0 64 64"'));
  assert.ok(cleaned.includes('<circle cx="32" cy="32" r="28" fill="#0A84FF"'));
  assert.ok(!/script/i.test(cleaned));
  assert.ok(!/foreignObject/i.test(cleaned));
  assert.ok(!/onload/i.test(cleaned));
  assert.ok(!/onclick/i.test(cleaned));
  assert.ok(!/javascript:/i.test(cleaned));

  assert.equal(sanitizeSvgXml('<html><body>not svg</body></html>'), '');
  assert.equal(sanitizeSvgXml(''), '');
});

test('sanitizeSvgXml rejects empty SVG documents with no drawable child elements', () => {
  // Official Source Keeper 46-byte empty SVG response
  assert.equal(sanitizeSvgXml('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), '');
  assert.equal(sanitizeSvgXml('<svg viewBox="0 0 100 100">   </svg>'), '');
  assert.equal(sanitizeSvgXml('<svg><defs></defs><g></g></svg>'), '');
  assert.equal(sanitizeSvgXml('<svg><script>alert(1)</script></svg>'), '');
});

test('NPC predicates and badge fetch policy distinguish Invader, Source Keeper, and human players', () => {
  assert.equal(isNpcUserId('2'), true);
  assert.equal(isNpcUserId('3'), true);
  assert.equal(isNpcUserId(' 2 '), true);
  assert.equal(isNpcUserId('u_alice'), false);
  assert.equal(isNpcUserId(null), false);

  assert.equal(isInvaderUser('2', undefined), true);
  assert.equal(isInvaderUser(null, 'Invader'), true);
  assert.equal(isInvaderUser(null, ' invader '), true);
  assert.equal(isInvaderUser('3', 'Source Keeper'), false);
  assert.equal(isInvaderUser('u1', 'Alice'), false);

  assert.equal(isSourceKeeperUser('3', undefined), true);
  assert.equal(isSourceKeeperUser(null, 'Source Keeper'), true);
  assert.equal(isSourceKeeperUser(null, ' source keeper '), true);
  assert.equal(isSourceKeeperUser('2', 'Invader'), false);
  assert.equal(isSourceKeeperUser('u1', 'Alice'), false);

  // Official badge fetch policy
  assert.equal(shouldFetchOfficialBadge('u1', 'Alice'), true);
  assert.equal(shouldFetchOfficialBadge(null, 'Alice'), true);
  assert.equal(shouldFetchOfficialBadge('2', 'Invader'), true);
  assert.equal(shouldFetchOfficialBadge(null, 'Invader'), true);
  assert.equal(shouldFetchOfficialBadge('2', null), true);
  assert.equal(shouldFetchOfficialBadge('3', 'Source Keeper'), false);
  assert.equal(shouldFetchOfficialBadge(null, 'Source Keeper'), false);
  assert.equal(shouldFetchOfficialBadge(null, 'source keeper'), false);
  assert.equal(shouldFetchOfficialBadge('3', null), false);
  assert.equal(shouldFetchOfficialBadge(null, '2'), false);
  assert.equal(shouldFetchOfficialBadge(null, '3'), false);
  assert.equal(shouldFetchOfficialBadge('2', '2'), false);
  assert.equal(shouldFetchOfficialBadge(null, ''), false);

  // Canonical badge query username
  assert.equal(resolveOfficialBadgeUsername('2', undefined), 'Invader');
  assert.equal(resolveOfficialBadgeUsername('2', '2'), 'Invader');
  assert.equal(resolveOfficialBadgeUsername(null, 'invader'), 'Invader');
  assert.equal(resolveOfficialBadgeUsername('3', 'Source Keeper'), null);
  assert.equal(resolveOfficialBadgeUsername(null, '2'), null);
  assert.equal(resolveOfficialBadgeUsername(null, '3'), null);
  assert.equal(resolveOfficialBadgeUsername('u1', 'Alice'), 'Alice');
});

test('buildFallbackBadgeSvg treats Invader seed with the same generic SVG generator as normal users', () => {
  const defaultInvader = buildFallbackBadgeSvg(null, 'Invader');
  assert.ok(defaultInvader.startsWith('<svg '));
  assert.ok(defaultInvader.endsWith('</svg>'));
  assert.equal(sanitizeSvgXml(defaultInvader), defaultInvader);

  const customInvader = buildFallbackBadgeSvg(
    {type: 1, color1: '#00ff00', color2: '#0000ff', color3: '#ff0000', flip: true},
    'Invader',
  );
  assert.notEqual(customInvader, defaultInvader);
  assert.ok(customInvader.includes('fill="#00ff00"'));
  assert.ok(customInvader.includes('fill="#0000ff"'));
  assert.ok(customInvader.includes('fill="#ff0000"'));
  assert.ok(customInvader.includes('scale(-1 1)'));
});

test('custom paths retain coordinates and use background, first and second fills in order', () => {
  const type = {path1: 'M0 0L1e-2 3Z', path2: 'm.5,1h2v-3z'};
  const badge = {type, color1: 21, color2: 33, color3: 0};
  const svg = buildCustomPathBadgeSvg(badge);
  assert.ok(svg);
  assert.match(svg, /viewBox="0 0 100 100"/);
  assert.match(svg, /<circle cx="50" cy="50" r="52"/);
  assert.match(svg, /fill="#d92626".*d="M0 0L1e-2 3Z" fill="#264cd9".*d="m\.5,1h2v-3z" fill="#cccccc"/);
  assert.equal(buildCustomPathBadgeSvg({...badge, flip: true, param: -100}), svg);
  const one = buildCustomPathBadgeSvg({type: {path2: type.path2}, color3: '#ff8a06'});
  assert.ok(one);
  assert.ok(one.includes('fill="#ff8a06"'));
  assert.equal(one.match(/<path /g)?.length, 1);
});

test('custom paths reject malformed commands, markup, excessive lengths and unsafe colors', () => {
  for (const path1 of ['M1', 'M0 0,,1 1', 'Z', 'M1e999 0', 'M0 0" onload="x', 'M0 0<script/>', 'M0 0' + 'H1'.repeat(40000)]) {
    assert.equal(buildCustomPathBadgeSvg({type: {path1, path2: 'M0 0L1 1'}}), null);
  }
  assert.equal(buildCustomPathBadgeSvg({type: {path1: 'M0 0L1 1'}, color2: 'url(#bad)'}), null);
  assert.equal(buildCustomPathBadgeSvg({type: {path2: ' '}}), null);
  assert.equal(buildCustomPathBadgeSvg({type: 5}), null);
});

test('computeBadgeFingerprint normalizes colors, types, params, flip, custom paths, and empty values', () => {
  assert.equal(computeBadgeFingerprint(null), null);
  assert.equal(computeBadgeFingerprint(undefined), null);
  assert.equal(computeBadgeFingerprint({}), null);
  assert.equal(computeBadgeFingerprint({color1: '#ff0000'}), null);
  assert.equal(computeBadgeFingerprint({type: '   '}), null);
  assert.equal(computeBadgeFingerprint({type: {}}), null);
  assert.equal(computeBadgeFingerprint({type: {path1: '   ', path2: ''}}), null);

  const hex21 = resolveOfficialBadgeColorHex(21)!;
  const fpIndexed = computeBadgeFingerprint({
    type: 5,
    color1: 21,
    color2: '#0F0',
    color3: '#AABBCC',
    param: 42,
    flip: true,
  });
  const fpNormalized = computeBadgeFingerprint({
    type: '5',
    color1: hex21.toUpperCase(),
    color2: '#00ff00',
    color3: '#aabbcc',
    param: 42,
    flip: true,
  });
  assert.ok(fpIndexed);
  assert.equal(fpIndexed, fpNormalized);

  const fpUnflipped = computeBadgeFingerprint({
    type: 5,
    color1: 21,
    color2: '#0f0',
    color3: '#aabbcc',
    param: 42,
    flip: false,
  });
  assert.notEqual(fpIndexed, fpUnflipped);

  // Unknown color falls back to trimmed lowercase string
  const fpFallbackColorA = computeBadgeFingerprint({type: 2, color1: '  RebeccaPurple '});
  const fpFallbackColorB = computeBadgeFingerprint({type: 2, color1: 'rebeccapurple'});
  assert.equal(fpFallbackColorA, fpFallbackColorB);

  // Custom paths hash compactly without embedding raw 30KB path strings
  const longPath = 'M0 0' + 'L1 1'.repeat(5000);
  const fpCustomA = computeBadgeFingerprint({type: {path1: longPath}, color1: 1, color2: 2});
  const fpCustomB = computeBadgeFingerprint({type: {path1: longPath + 'L2 2'}, color1: 1, color2: 2});
  const fpCustomDup = computeBadgeFingerprint({type: {path1: longPath}, color1: 1, color2: 2});
  assert.ok(fpCustomA && fpCustomA.includes('custom:') && fpCustomA.length < 128);
  assert.equal(fpCustomA, fpCustomDup);
  assert.notEqual(fpCustomA, fpCustomB);
  assert.notEqual(fpCustomA, computeBadgeFingerprint({type: 1, color1: 1, color2: 2}));

  // Non-finite param normalizes identically to omitted param
  assert.equal(
    computeBadgeFingerprint({type: 3, param: Number.NaN}),
    computeBadgeFingerprint({type: 3}),
  );
});
