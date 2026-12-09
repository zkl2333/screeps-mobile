import test from 'node:test';
import assert from 'node:assert/strict';

import {buildFallbackBadgeSvg, sanitizeSvgXml} from '../badge.ts';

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
