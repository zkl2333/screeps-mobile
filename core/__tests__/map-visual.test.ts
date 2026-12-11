import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatMapVisualChannel,
  parseMapVisualData,
  roomPosToWorldPoint,
} from '../map-visual.ts';

test('formatMapVisualChannel formats multi-shard and shardless private server channels', () => {
  assert.equal(formatMapVisualChannel('u123', 'shard3'), 'mapVisual:u123/shard3');
  assert.equal(formatMapVisualChannel(' u123 ', ' shard0 '), 'mapVisual:u123/shard0');
  assert.equal(formatMapVisualChannel('u123', ''), 'mapVisual:u123');
  assert.equal(formatMapVisualChannel('u123', null), 'mapVisual:u123');
  assert.equal(formatMapVisualChannel('u123'), 'mapVisual:u123');
  assert.equal(formatMapVisualChannel('   ', 'shard0'), '');
});

test('roomPosToWorldPoint maps room-local 0..50 coordinates continuously across quadrant boundaries', () => {
  // W0N0 -> wx=-1, wy=-1; E0N0 -> wx=0, wy=-1; E0S0 -> wx=0, wy=0
  const w0RightEdge = roomPosToWorldPoint(49, 25, 'W0N0');
  const e0LeftEdge = roomPosToWorldPoint(1, 25, 'E0N0');
  assert.ok(w0RightEdge && e0LeftEdge);
  assert.ok(Math.abs(w0RightEdge.x - -0.02) < 1e-9);
  assert.ok(Math.abs(e0LeftEdge.x - 0.02) < 1e-9);
  // Distance across the W0/E0 border is exactly 2 tiles (0.04 rooms), seamless with no gap
  assert.ok(Math.abs(e0LeftEdge.x - w0RightEdge.x - 0.04) < 1e-9);
  assert.equal(w0RightEdge.y, e0LeftEdge.y);

  const n0Bottom = roomPosToWorldPoint(25, 49, 'E0N0');
  const s0Top = roomPosToWorldPoint(25, 1, 'E0S0');
  assert.ok(n0Bottom && s0Top);
  assert.ok(Math.abs(s0Top.y - n0Bottom.y - 0.04) < 1e-9);

  // Case-insensitive room name & invalid inputs
  assert.deepEqual(roomPosToWorldPoint(25, 25, ' e1s2 '), {x: 1.5, y: 2.5});
  assert.equal(roomPosToWorldPoint(25, 25, 'INVALID'), null);
  assert.equal(roomPosToWorldPoint(Number.NaN, 10, 'W1N1'), null);
  assert.equal(roomPosToWorldPoint(10, Number.POSITIVE_INFINITY, 'W1N1'), null);
  assert.equal(roomPosToWorldPoint(null, 10, 'W1N1'), null);
});

test('parseMapVisualData parses all 5 official MapVisual primitives with defaults and cross-room continuity', () => {
  const ndjson = [
    // 1. Cross-room line
    JSON.stringify({
      t: 'l',
      x1: 25,
      y1: 25,
      n1: 'W1N1',
      x2: 25,
      y2: 25,
      n2: 'E0S0',
      s: {width: 1.5, color: '#38BDF8', opacity: 0.85, lineStyle: 'dashed'},
    }),
    // 2. Circle with top-level r fallback and style overrides
    JSON.stringify({
      t: 'c',
      x: 10,
      y: 40,
      n: 'W1N1',
      r: 8,
      s: {fill: '#30D158', stroke: '#FFFFFF', strokeWidth: 1, lineStyle: 'dotted', opacity: 0.7},
    }),
    // 2b. Circle preferring s.radius over top-level r and default fill/opacity
    JSON.stringify({
      t: 'c',
      x: 25,
      y: 25,
      n: 'E0N0',
      r: 4,
      s: {radius: 12},
    }),
    // 3. Rect with negative width/height normalized cleanly
    JSON.stringify({
      t: 'r',
      x: 40,
      y: 40,
      n: 'E1S1',
      w: -20,
      h: -10,
      s: {fill: '#FF9F0A', stroke: '#FFD60A', strokeWidth: 0.8, opacity: 0.6},
    }),
    // 4. Cross-room polygon
    JSON.stringify({
      t: 'p',
      points: [
        {x: 10, y: 10, n: 'W1N1'},
        {x: 40, y: 10, n: 'W0N1'},
        {x: 25, y: 40, n: 'W0N0'},
      ],
      s: {fill: '#A78BFA', stroke: '#C4B5FD', strokeWidth: 1, opacity: 0.4},
    }),
    // 5. Text with full style options
    JSON.stringify({
      t: 't',
      text: 'Main Base',
      x: 25,
      y: 15,
      n: 'W1N1',
      s: {
        color: '#F8FAFC',
        fontFamily: 'monospace',
        fontSize: 12,
        fontStyle: 'italic',
        fontVariant: 'small-caps',
        stroke: '#0F172A',
        strokeWidth: 0.4,
        backgroundColor: '#1E293B',
        backgroundPadding: 3,
        align: 'left',
        opacity: 0.95,
      },
    }),
  ].join('\n');

  const items = parseMapVisualData(ndjson);
  assert.equal(items.length, 6);

  const line = items[0];
  assert.equal(line.type, 'l');
  assert.deepEqual(line.p1, {x: -1.5, y: -1.5});
  assert.deepEqual(line.p2, {x: 0.5, y: 0.5});
  assert.equal(line.style.width, 1.5);
  assert.equal(line.style.color, '#38BDF8');
  assert.equal(line.style.opacity, 0.85);
  assert.equal(line.style.lineStyle, 'dashed');
  assert.ok(line.bounds.minX <= -1.5 && line.bounds.maxX >= 0.5);

  const circleA = items[1];
  assert.equal(circleA.type, 'c');
  assert.equal(circleA.radius, 8);
  assert.equal(circleA.style.fill, '#30D158');
  assert.equal(circleA.style.stroke, '#FFFFFF');
  assert.equal(circleA.style.lineStyle, 'dotted');

  const circleB = items[2];
  assert.equal(circleB.type, 'c');
  assert.equal(circleB.radius, 12);
  assert.equal(circleB.style.fill, '#ffffff');
  assert.equal(circleB.style.opacity, 0.5);

  const rect = items[3];
  assert.equal(rect.type, 'r');
  assert.ok(Math.abs(rect.x - 1.4) < 1e-9);
  assert.ok(Math.abs(rect.y - 1.6) < 1e-9);
  assert.ok(Math.abs(rect.width - 0.4) < 1e-9);
  assert.ok(Math.abs(rect.height - 0.2) < 1e-9);

  const poly = items[4];
  assert.equal(poly.type, 'p');
  assert.equal(poly.points.length, 3);
  assert.ok(Math.abs(poly.points[0].x - -1.8) < 1e-9 && Math.abs(poly.points[0].y - -1.8) < 1e-9);
  assert.ok(Math.abs(poly.points[1].x - -0.2) < 1e-9 && Math.abs(poly.points[1].y - -1.8) < 1e-9);
  assert.ok(Math.abs(poly.points[2].x - -0.5) < 1e-9 && Math.abs(poly.points[2].y - -0.2) < 1e-9);

  const text = items[5];
  assert.equal(text.type, 't');
  assert.equal(text.text, 'Main Base');
  assert.equal(text.style.fontFamily, 'monospace');
  assert.equal(text.style.fontSize, 12);
  assert.equal(text.style.fontStyle, 'italic');
  assert.equal(text.style.fontVariant, 'small-caps');
  assert.equal(text.style.backgroundColor, '#1E293B');
  assert.equal(text.style.backgroundPadding, 3);
  assert.equal(text.style.align, 'left');
  assert.equal(text.style.opacity, 0.95);
});

test('parseMapVisualData handles null clearing, malformed lines, oversized lines, and item/byte caps safely', () => {
  assert.deepEqual(parseMapVisualData(null), []);
  assert.deepEqual(parseMapVisualData(undefined), []);
  assert.deepEqual(parseMapVisualData('   \n  '), []);

  const validLine = JSON.stringify({t: 'c', x: 25, y: 25, n: 'W1N1'});
  const oversizedText = JSON.stringify({
    t: 't',
    text: 'A'.repeat(400),
    x: 25,
    y: 25,
    n: 'W1N1',
  });
  const dirty = [
    '{broken json',
    'null',
    JSON.stringify({t: 'unknown', x: 1, y: 1, n: 'W1N1'}),
    JSON.stringify({t: 'l', x1: 1, y1: 1, n1: 'BAD', x2: 2, y2: 2, n2: 'W1N1'}),
    JSON.stringify({t: 'r', x: 10, y: 10, n: 'W1N1', w: 0, h: 10}),
    JSON.stringify({t: 'p', points: [{x: 10, y: 10, n: 'W1N1'}]}),
    JSON.stringify({t: 't', text: '', x: 10, y: 10, n: 'W1N1'}),
    JSON.stringify({t: 'c', x: 10, y: 10, n: 'W1N1', s: {opacity: 0}}),
    oversizedText,
    validLine,
  ].join('\n');

  const parsed = parseMapVisualData(dirty, {maxLineLength: 300});
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].type, 'c');

  // Enforces maxItems and maxBytes caps without throwing
  const manyLines = Array.from({length: 20}, () => validLine).join('\n');
  assert.equal(parseMapVisualData(manyLines, {maxItems: 5}).length, 5);
  const cappedByBytes = parseMapVisualData(manyLines, {maxBytes: 1024});
  assert.ok(cappedByBytes.length > 0 && cappedByBytes.length <= 20);
});
