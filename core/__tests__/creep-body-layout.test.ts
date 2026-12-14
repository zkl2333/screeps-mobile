import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BODY_BOOST_BORDER_UNITS,
  BODY_DOT_UNITS,
  BODY_GAP_UNITS,
  BODY_MATRIX_COLS,
  computeCreepBodyDamageOverlay,
  computeCreepBodyDotCanvasMetrics,
  computeCreepBodyMatrixMetrics,
  getCreepBodyLayoutSignature,
  reconcileSelectedBodySlotIndex,
  selectBodySlotForCategory,
  toggleSelectedBodySlotIndex,
} from '../creep-body-layout.ts';

test('scales dots and spacing proportionally to preserve standard dot-to-gap ratio on phones', () => {
  const m = computeCreepBodyMatrixMetrics(319);
  const targetGapRatio = BODY_GAP_UNITS / BODY_DOT_UNITS;
  const targetBorderRatio = BODY_BOOST_BORDER_UNITS / BODY_DOT_UNITS;

  assert.equal(m.cols, BODY_MATRIX_COLS);
  assert.ok(m.totalWidth <= 319, `expected totalWidth ${m.totalWidth} <= 319`);
  assert.ok(m.totalWidth >= 305, `expected matrix to fill card width cleanly, got ${m.totalWidth}`);
  assert.ok(
    Math.abs(m.dotGap / m.baseDotSize - targetGapRatio) < 0.04,
    `gap/dot ratio ${m.dotGap / m.baseDotSize} drifted from ${targetGapRatio}`,
  );
  assert.ok(
    Math.abs(m.boostBorderWidth / m.baseDotSize - targetBorderRatio) < 0.03,
    `border/dot ratio ${m.boostBorderWidth / m.baseDotSize} drifted from ${targetBorderRatio}`,
  );
  assert.equal(m.rowGap, m.cellGap, 'vertical and horizontal grid pitch should stay equal');
  assert.ok(m.cellGap >= 1, 'adjacent boosted dots must keep positive clearance');
});

test('fits narrower mobile containers without horizontal overflow', () => {
  for (const width of [260, 290, 301, 319, 356]) {
    const m = computeCreepBodyMatrixMetrics(width);
    assert.ok(
      m.totalWidth <= width,
      `width=${width}: totalWidth=${m.totalWidth} should not overflow`,
    );
    assert.equal(m.boostDotSize, m.baseDotSize + m.boostBorderWidth * 2);
    assert.equal(m.step, m.baseDotSize + m.dotGap);
    assert.equal(m.step, m.cellSize + m.cellGap);
  }
});

test('caps dot size on wide screens instead of stretching inter-dot spacing', () => {
  const phone = computeCreepBodyMatrixMetrics(356);
  const tablet = computeCreepBodyMatrixMetrics(680);

  assert.equal(tablet.baseDotSize, phone.baseDotSize);
  assert.equal(tablet.dotGap, phone.dotGap);
  assert.equal(tablet.totalWidth, phone.totalWidth);
});

test('embedded spawn preview stays smaller than standalone card while preserving proportions', () => {
  const card = computeCreepBodyMatrixMetrics(319, {embedded: false});
  const embedded = computeCreepBodyMatrixMetrics(319, {embedded: true});

  assert.ok(embedded.baseDotSize < card.baseDotSize);
  assert.ok(embedded.totalWidth <= 319);
  assert.ok(
    Math.abs(embedded.dotGap / embedded.baseDotSize - BODY_GAP_UNITS / BODY_DOT_UNITS) < 0.04,
  );
});

test('falls back cleanly when container width has not been measured yet', () => {
  const fallback = computeCreepBodyMatrixMetrics(undefined);
  const zero = computeCreepBodyMatrixMetrics(0);

  assert.deepEqual(fallback, zero);
  assert.ok(fallback.baseDotSize > BODY_DOT_UNITS);
  assert.ok(fallback.deadOverlayRadius > 0);
});

test('toggleSelectedBodySlotIndex toggles dots cleanly and rejects out-of-range indices', () => {
  assert.equal(toggleSelectedBodySlotIndex(null, 0, 5), 0);
  assert.equal(toggleSelectedBodySlotIndex(0, 0, 5), null);
  assert.equal(toggleSelectedBodySlotIndex(0, 4, 5), 4);
  assert.equal(toggleSelectedBodySlotIndex(2, -1, 5), null);
  assert.equal(toggleSelectedBodySlotIndex(2, 5, 5), null);
  assert.equal(toggleSelectedBodySlotIndex(2, 1.5, 5), null);
  assert.equal(toggleSelectedBodySlotIndex(0, 0, 0), null);
});

test('reconcileSelectedBodySlotIndex preserves selection on HP updates and resets on layout or bounds changes', () => {
  const initial = [
    {type: 'move', status: 'intact' as const},
    {type: 'attack', status: 'damaged' as const},
    {type: 'heal', status: 'intact' as const},
  ];
  const sameLayoutHpChanged = [
    {type: 'move', status: 'damaged' as const},
    {type: 'attack', status: 'destroyed' as const},
    {type: 'heal', status: 'intact' as const},
  ];
  const differentLayout = [
    {type: 'tough', status: 'intact' as const},
    {type: 'move', status: 'intact' as const},
  ];

  const sig = getCreepBodyLayoutSignature(initial);
  assert.equal(reconcileSelectedBodySlotIndex(1, sameLayoutHpChanged, sig), 1);
  assert.equal(reconcileSelectedBodySlotIndex(1, differentLayout, sig), null);
  assert.equal(reconcileSelectedBodySlotIndex(2, differentLayout), null);
  assert.equal(reconcileSelectedBodySlotIndex(-1, initial), null);
  assert.equal(reconcileSelectedBodySlotIndex(null, initial), null);
});

test('selectBodySlotForCategory prioritizes damaged then destroyed slots and cycles within a category', () => {
  const slots = [
    {index: 0, type: 'move', status: 'destroyed' as const},
    {index: 1, type: 'move', status: 'damaged' as const},
    {index: 2, type: 'move', status: 'intact' as const},
    {index: 3, type: 'heal', status: 'intact' as const},
  ];

  assert.equal(selectBodySlotForCategory(slots, 'move', null), 1);
  assert.equal(selectBodySlotForCategory(slots, 'move', 1), 2);
  assert.equal(selectBodySlotForCategory(slots, 'move', 2), 0);
  assert.equal(selectBodySlotForCategory(slots, 'heal', 0), 3);
  assert.equal(selectBodySlotForCategory(slots, 'heal', 3), null);
  assert.equal(selectBodySlotForCategory(slots, 'work', null), null);
});

test('computeCreepBodyDamageOverlay maps exact missing-HP proportions and boundary inputs', () => {
  const r = 8;

  // Intact or over-max HP -> hidden
  assert.deepEqual(computeCreepBodyDamageOverlay(r, 100, 100), {
    visible: false,
    deadRatio: 0,
    coverHeight: 0,
  });
  assert.deepEqual(computeCreepBodyDamageOverlay(r, 120, 100), {
    visible: false,
    deadRatio: 0,
    coverHeight: 0,
  });

  // Destroyed (0 HP or negative) -> full cover
  assert.deepEqual(computeCreepBodyDamageOverlay(r, 0, 100), {
    visible: true,
    deadRatio: 1,
    coverHeight: 16,
  });
  assert.deepEqual(computeCreepBodyDamageOverlay(r, -10, 100), {
    visible: true,
    deadRatio: 1,
    coverHeight: 16,
  });

  // Partial damage uses exact ratio without clamping to an artificial range
  const hp20 = computeCreepBodyDamageOverlay(r, 20, 100);
  assert.equal(hp20.visible, true);
  assert.ok(Math.abs(hp20.deadRatio - 0.8) < 1e-9);
  assert.ok(Math.abs(hp20.coverHeight - 12.8) < 1e-9);

  const hp50 = computeCreepBodyDamageOverlay(r, 50, 100);
  assert.equal(hp50.visible, true);
  assert.ok(Math.abs(hp50.deadRatio - 0.5) < 1e-9);
  assert.ok(Math.abs(hp50.coverHeight - 8) < 1e-9);

  const hp95 = computeCreepBodyDamageOverlay(r, 95, 100);
  assert.equal(hp95.visible, true);
  assert.ok(Math.abs(hp95.deadRatio - 0.05) < 1e-9);
  assert.ok(Math.abs(hp95.coverHeight - 0.8) < 1e-9);

  // Invalid / non-positive geometry or maxHits -> hidden
  for (const [radius, hits, maxHits] of [
    [0, 50, 100],
    [-2, 50, 100],
    [Number.NaN, 50, 100],
    [r, 50, 0],
    [r, 50, -100],
    [r, 50, Number.NaN],
    [r, Number.NaN, 100],
    [r, Number.POSITIVE_INFINITY, 100],
  ] as const) {
    assert.deepEqual(computeCreepBodyDamageOverlay(radius, hits, maxHits), {
      visible: false,
      deadRatio: 0,
      coverHeight: 0,
    });
  }
});

test('computeCreepBodyDotCanvasMetrics pads half-point diameters into centered integer canvases', () => {
  // Half-point boosted diameter (e.g. 30.5pt) must round up to an integer canvas with symmetric bleed >= 1.
  const halfPoint = computeCreepBodyDotCanvasMetrics(30.5);
  assert.equal(Number.isInteger(halfPoint.canvasSize), true);
  assert.equal(halfPoint.canvasSize, 33);
  assert.equal(halfPoint.center, 16.5);
  assert.equal(halfPoint.outerRadius, 15.25);
  assert.equal(halfPoint.bleed, 1.25);
  assert.ok(halfPoint.bleed >= 1);
  assert.equal(halfPoint.center - halfPoint.outerRadius, halfPoint.bleed);
  assert.equal(halfPoint.canvasSize - (halfPoint.center + halfPoint.outerRadius), halfPoint.bleed);

  // Integer diameter adds exact 1px symmetric bleed on each side.
  const integerDot = computeCreepBodyDotCanvasMetrics(24);
  assert.deepEqual(integerDot, {
    canvasSize: 26,
    center: 13,
    outerRadius: 12,
    bleed: 1,
  });

  // Explicit zero bleed still rounds half-point diameters up to an integer canvas.
  const zeroBleed = computeCreepBodyDotCanvasMetrics(20.5, 0);
  assert.deepEqual(zeroBleed, {
    canvasSize: 21,
    center: 10.5,
    outerRadius: 10.25,
    bleed: 0.25,
  });

  // Invalid bleed inputs fall back to the default 1px bleed.
  for (const invalidBleed of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(computeCreepBodyDotCanvasMetrics(24, invalidBleed), integerDot);
  }

  // Non-positive or non-finite outerSize returns zeroed metrics.
  for (const invalidSize of [0, -10, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.deepEqual(computeCreepBodyDotCanvasMetrics(invalidSize), {
      canvasSize: 0,
      center: 0,
      outerRadius: 0,
      bleed: 0,
    });
  }
});
