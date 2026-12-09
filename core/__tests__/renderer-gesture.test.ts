import assert from 'node:assert/strict';
import test from 'node:test';

import {clampCameraState, computeCameraBounds} from '../../renderer-web/gesture-controller.ts';

test('clampCameraState allows free panning at default fitTilePx and zoomed-out scales', () => {
  const width = 375;
  const height = 812;
  const bounds = computeCameraBounds(width, height);

  // At default fitTilePx, boardPx < width and << height
  const boardPx = bounds.fitTilePx * 50;
  assert.ok(boardPx <= width);
  assert.ok(boardPx < height);

  // Panning up/down/left/right away from center must NOT snap back to center
  const panned = clampCameraState(
    {
      tilePx: bounds.fitTilePx,
      offsetX: bounds.fitOffsetX - 90,
      offsetY: bounds.fitOffsetY - 140,
    },
    width,
    height,
  );
  assert.equal(panned.offsetX, bounds.fitOffsetX - 90);
  assert.equal(panned.offsetY, bounds.fitOffsetY - 140);

  // Also works when zoomed out to minTilePx
  const zoomedOutPanned = clampCameraState(
    {
      tilePx: bounds.minTilePx,
      offsetX: bounds.fitOffsetX + 75,
      offsetY: bounds.fitOffsetY + 120,
    },
    width,
    height,
  );
  assert.equal(zoomedOutPanned.offsetX, bounds.fitOffsetX + 75);
  assert.equal(zoomedOutPanned.offsetY, bounds.fitOffsetY + 120);

  // Extreme off-screen panning is bounded so part of the board always remains visible
  const extreme = clampCameraState(
    {
      tilePx: bounds.fitTilePx,
      offsetX: -5000,
      offsetY: 5000,
    },
    width,
    height,
  );
  assert.ok(extreme.offsetX + boardPx > 0);
  assert.ok(extreme.offsetY < height);
});
