import test from 'node:test';
import assert from 'node:assert/strict';

import {isValidTerrainString} from '../screeps-routing.ts';
import {decodeTerrainRuns, generateMockTerrainEncoded} from '../terrain.ts';

test('decodeTerrainRuns merges contiguous row runs into compact SVG paths', () => {
  // Construct 50x50 grid: row 0 has 3 walls at x=0..2 and 2 swamps at x=5..6; row 1 has 1 wall+swamp ('3') at x=10
  const cells = new Array<string>(2500).fill('0');
  cells[0] = '1';
  cells[1] = '1';
  cells[2] = '3';
  cells[5] = '2';
  cells[6] = '2';
  cells[50 + 10] = '3';

  const decoded = decodeTerrainRuns(cells.join(''));
  assert.equal(decoded.valid, true);
  assert.equal(decoded.wallCells, 4);
  assert.equal(decoded.swampCells, 2);
  assert.equal(decoded.plainCells, 2500 - 6);
  assert.equal(decoded.wallPath, 'M0 0h3v1h-3zM10 1h1v1h-1z');
  assert.equal(decoded.swampPath, 'M5 0h2v1h-2z');

  const invalid = decodeTerrainRuns('0123');
  assert.equal(invalid.valid, false);
  assert.equal(invalid.wallPath, '');
  assert.equal(invalid.swampPath, '');
});

test('generateMockTerrainEncoded produces valid deterministic 2500-char terrain per room', () => {
  const t1 = generateMockTerrainEncoded('W14N23');
  const t2 = generateMockTerrainEncoded('W14N23');
  const t3 = generateMockTerrainEncoded('E23S11');

  assert.equal(t1.length, 2500);
  assert.equal(isValidTerrainString(t1), true);
  assert.equal(t1, t2);
  assert.notEqual(t1, t3);

  const decoded = decodeTerrainRuns(t1);
  assert.equal(decoded.valid, true);
  assert.ok(decoded.wallCells > 100);
  assert.ok(decoded.plainCells > 500);
  // Check that border row 0 has at least one exit opening ('0')
  const topRow = t1.slice(0, 50);
  assert.ok(topRow.includes('0'));
  assert.ok(topRow.includes('1'));
});
