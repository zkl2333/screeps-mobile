import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BODY_BOOST_BORDER_UNITS,
  BODY_DOT_UNITS,
  BODY_GAP_UNITS,
  BODY_MATRIX_COLS,
  computeCreepBodyMatrixMetrics,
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
