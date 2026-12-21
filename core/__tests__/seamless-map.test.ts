import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import {
  buildInjectBridgeScript,
  parseOfficialRendererMessage,
  type OfficialRendererInboundMessage,
} from '../official-renderer-bridge.ts';
import {
  buildVisibleWindowSignature,
  clampSeamlessCamera,
  computeClipPathInsets,
  computeFitRoomCamera,
  computePinchCamera,
  computeRoomScreenRect,
  computeSeamlessVisibleWindow,
  computeViewportCenterWorld,
  isRoomRectCoveringViewport,
  resolveSeamlessZoomFocus,
  screenPointToRoomTile,
  screenPointToWorldRoom,
  SEAMLESS_DEFAULT_CELL_PX,
  SEAMLESS_LIVE_ENTER_CELL_PX,
  SEAMLESS_LIVE_EXIT_CELL_PX,
  SEAMLESS_MAX_CELL_PX,
  SEAMLESS_MIN_CELL_PX,
  SEAMLESS_SWITCH_MARGIN_RATIO,
  type SeamlessCamera,
} from '../seamless-map.ts';
import {getWorldBoundsFromSize, parseRoomName} from '../world-coords.ts';

const MOBILE_VIEWPORT = {width: 390, height: 844};
const DEFAULT_BOUNDS = getWorldBoundsFromSize(122, 122);

test('clampSeamlessCamera bounds cellPx and supports free 50x50 corner browsing at max zoom', () => {
  const belowMin = clampSeamlessCamera(
    {offsetX: 0, offsetY: 0, cellPx: SEAMLESS_MIN_CELL_PX * 0.25},
    MOBILE_VIEWPORT,
    DEFAULT_BOUNDS,
  );
  assert.equal(belowMin.cellPx, SEAMLESS_MIN_CELL_PX);

  const aboveMax = clampSeamlessCamera(
    {offsetX: 0, offsetY: 0, cellPx: SEAMLESS_MAX_CELL_PX * 2},
    MOBILE_VIEWPORT,
    DEFAULT_BOUNDS,
  );
  assert.equal(aboveMax.cellPx, SEAMLESS_MAX_CELL_PX);

  // At SEAMLESS_MAX_CELL_PX, inspecting both (0,0) and (49,49) corners of edge rooms must NOT snap back
  const nwEdge = {wx: DEFAULT_BOUNDS.minWx, wy: DEFAULT_BOUNDS.minWy};
  const nwCornerCam: SeamlessCamera = {
    offsetX: -nwEdge.wx * SEAMLESS_MAX_CELL_PX,
    offsetY: -nwEdge.wy * SEAMLESS_MAX_CELL_PX,
    cellPx: SEAMLESS_MAX_CELL_PX,
  };
  const clampedNw = clampSeamlessCamera(nwCornerCam, MOBILE_VIEWPORT, DEFAULT_BOUNDS);
  assert.equal(clampedNw.offsetX, nwCornerCam.offsetX);
  assert.equal(clampedNw.offsetY, nwCornerCam.offsetY);

  const seEdge = {wx: DEFAULT_BOUNDS.maxWx, wy: DEFAULT_BOUNDS.maxWy};
  const seCornerCam: SeamlessCamera = {
    offsetX: MOBILE_VIEWPORT.width - (seEdge.wx + 1) * SEAMLESS_MAX_CELL_PX,
    offsetY: MOBILE_VIEWPORT.height - (seEdge.wy + 1) * SEAMLESS_MAX_CELL_PX,
    cellPx: SEAMLESS_MAX_CELL_PX,
  };
  const clampedSe = clampSeamlessCamera(seCornerCam, MOBILE_VIEWPORT, DEFAULT_BOUNDS);
  assert.equal(clampedSe.offsetX, seCornerCam.offsetX);
  assert.equal(clampedSe.offsetY, seCornerCam.offsetY);

  // Extreme off-world pan is pulled back so world stays visible
  const extreme = clampSeamlessCamera(
    {offsetX: 999_999, offsetY: -999_999, cellPx: SEAMLESS_DEFAULT_CELL_PX},
    MOBILE_VIEWPORT,
    DEFAULT_BOUNDS,
  );
  const nwRect = computeRoomScreenRect(nwEdge, extreme)!;
  const seRect = computeRoomScreenRect(seEdge, extreme)!;
  assert.ok(nwRect.x < MOBILE_VIEWPORT.width);
  assert.ok(seRect.y + seRect.height > 0);

  // Tiny world smaller than viewport centers cleanly
  const tinyBounds = getWorldBoundsFromSize(2, 2);
  const tinyCam = clampSeamlessCamera(
    {offsetX: 5000, offsetY: -5000, cellPx: SEAMLESS_MIN_CELL_PX},
    MOBILE_VIEWPORT,
    tinyBounds,
  );
  const tinyFirst = computeRoomScreenRect({wx: tinyBounds.minWx, wy: tinyBounds.minWy}, tinyCam)!;
  const expectedLeft = (MOBILE_VIEWPORT.width - tinyBounds.width * SEAMLESS_MIN_CELL_PX) / 2;
  const expectedTop = (MOBILE_VIEWPORT.height - tinyBounds.height * SEAMLESS_MIN_CELL_PX) / 2;
  assert.ok(Math.abs(tinyFirst.x - expectedLeft) < 1e-6);
  assert.ok(Math.abs(tinyFirst.y - expectedTop) < 1e-6);
});

test('computeRoomScreenRect aligns continuous quadrant zero coordinates without gaps', () => {
  const cam: SeamlessCamera = {offsetX: 200, offsetY: 300, cellPx: 100};
  const w1n1 = computeRoomScreenRect('W1N1', cam)!;
  const w0n0 = computeRoomScreenRect('W0N0', cam)!;
  const e0s0 = computeRoomScreenRect('E0S0', cam)!;

  assert.equal(w1n1.wx, -2);
  assert.equal(w1n1.wy, -2);
  assert.equal(w1n1.x, 0);
  assert.equal(w1n1.y, 100);
  assert.equal(w1n1.width, 100);
  assert.equal(w1n1.height, 100);
  assert.equal(w1n1.tilePx, 2);

  assert.equal(w0n0.wx, -1);
  assert.equal(w0n0.wy, -1);
  assert.equal(w0n0.x + w0n0.width, e0s0.x);
  assert.equal(w0n0.y + w0n0.height, e0s0.y);

  assert.equal(computeRoomScreenRect('INVALID_ROOM', cam), null);
  assert.equal(computeRoomScreenRect('E0S0', {offsetX: 0, offsetY: 0, cellPx: 0}), null);
});

test('computeFitRoomCamera centers room and ensures cellPx >= SEAMLESS_LIVE_ENTER_CELL_PX', () => {
  const cam = computeFitRoomCamera('W14N23', MOBILE_VIEWPORT)!;
  assert.ok(cam.cellPx >= SEAMLESS_LIVE_ENTER_CELL_PX);

  const rect = computeRoomScreenRect('W14N23', cam)!;
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  assert.ok(Math.abs(centerX - MOBILE_VIEWPORT.width / 2) < 1e-6);
  assert.ok(Math.abs(centerY - MOBILE_VIEWPORT.height / 2) < 1e-6);

  // Even on a tiny viewport, default fit camera stays >= SEAMLESS_LIVE_ENTER_CELL_PX
  const narrowCam = computeFitRoomCamera('E0S0', {width: 180, height: 180})!;
  assert.ok(narrowCam.cellPx >= SEAMLESS_LIVE_ENTER_CELL_PX);

  assert.equal(computeFitRoomCamera('BAD', MOBILE_VIEWPORT), null);
});

test('computeViewportCenterWorld returns continuous coords and null out of bounds', () => {
  const cam = computeFitRoomCamera('W0N0', MOBILE_VIEWPORT)!;
  const center = computeViewportCenterWorld(cam, MOBILE_VIEWPORT, DEFAULT_BOUNDS)!;
  assert.equal(center.roomName, 'W0N0');
  assert.equal(center.wx, -1);
  assert.equal(center.wy, -1);
  assert.ok(Math.abs(center.worldX - -0.5) < 1e-6);
  assert.ok(Math.abs(center.worldY - -0.5) < 1e-6);

  // Out of bounds center returns null
  const outCam: SeamlessCamera = {
    offsetX: MOBILE_VIEWPORT.width / 2 - (DEFAULT_BOUNDS.maxWx + 5.5) * 100,
    offsetY: MOBILE_VIEWPORT.height / 2 - 0.5 * 100,
    cellPx: 100,
  };
  assert.equal(computeViewportCenterWorld(outCam, MOBILE_VIEWPORT, DEFAULT_BOUNDS), null);
});

test('resolveSeamlessZoomFocus implements hysteresis band and 15% cross-border room switching', () => {
  const target = parseRoomName('W0N0')!;
  const centerCamAt = (worldX: number, worldY: number, cellPx: number): SeamlessCamera => ({
    offsetX: MOBILE_VIEWPORT.width / 2 - worldX * cellPx,
    offsetY: MOBILE_VIEWPORT.height / 2 - worldY * cellPx,
    cellPx,
  });

  const midBandCellPx = (SEAMLESS_LIVE_ENTER_CELL_PX + SEAMLESS_LIVE_EXIT_CELL_PX) / 2;

  // Unfocused below enter threshold -> null
  assert.equal(
    resolveSeamlessZoomFocus({
      currentFocusRoom: null,
      camera: centerCamAt(target.wx + 0.5, target.wy + 0.5, SEAMLESS_LIVE_ENTER_CELL_PX - 1),
      viewport: MOBILE_VIEWPORT,
      bounds: DEFAULT_BOUNDS,
    }),
    null,
  );

  // Unfocused inside deadband -> still null
  assert.equal(
    resolveSeamlessZoomFocus({
      currentFocusRoom: null,
      camera: centerCamAt(target.wx + 0.5, target.wy + 0.5, midBandCellPx),
      viewport: MOBILE_VIEWPORT,
      bounds: DEFAULT_BOUNDS,
    }),
    null,
  );

  // Unfocused reaching enter threshold -> locks onto center room
  assert.equal(
    resolveSeamlessZoomFocus({
      currentFocusRoom: null,
      camera: centerCamAt(target.wx + 0.5, target.wy + 0.5, SEAMLESS_LIVE_ENTER_CELL_PX),
      viewport: MOBILE_VIEWPORT,
      bounds: DEFAULT_BOUNDS,
    }),
    'W0N0',
  );

  // Focused inside deadband (between exit and enter) -> stays focused (hysteresis)
  assert.equal(
    resolveSeamlessZoomFocus({
      currentFocusRoom: 'W0N0',
      camera: centerCamAt(target.wx + 0.5, target.wy + 0.5, midBandCellPx),
      viewport: MOBILE_VIEWPORT,
      bounds: DEFAULT_BOUNDS,
    }),
    'W0N0',
  );

  // Focused dropping below exit threshold -> exits to null
  assert.equal(
    resolveSeamlessZoomFocus({
      currentFocusRoom: 'W0N0',
      camera: centerCamAt(target.wx + 0.5, target.wy + 0.5, SEAMLESS_LIVE_EXIT_CELL_PX - 1),
      viewport: MOBILE_VIEWPORT,
      bounds: DEFAULT_BOUNDS,
    }),
    null,
  );

  // Focused panning east across W0 -> E0 by less than switchMarginRatio -> stays W0N0
  const smallCross = SEAMLESS_SWITCH_MARGIN_RATIO * 0.5;
  assert.equal(
    resolveSeamlessZoomFocus({
      currentFocusRoom: 'W0N0',
      camera: centerCamAt(target.wx + 1 + smallCross, target.wy + 0.5, SEAMLESS_LIVE_ENTER_CELL_PX + 80),
      viewport: MOBILE_VIEWPORT,
      bounds: DEFAULT_BOUNDS,
    }),
    'W0N0',
  );

  // Focused panning east across W0 -> E0 past switchMarginRatio -> switches to E0N0
  const largeCross = SEAMLESS_SWITCH_MARGIN_RATIO + 0.02;
  assert.equal(
    resolveSeamlessZoomFocus({
      currentFocusRoom: 'W0N0',
      camera: centerCamAt(target.wx + 1 + largeCross, target.wy + 0.5, SEAMLESS_LIVE_ENTER_CELL_PX + 80),
      viewport: MOBILE_VIEWPORT,
      bounds: DEFAULT_BOUNDS,
    }),
    'E0N0',
  );

  // Focused panning south across N0 -> S0 past switchMarginRatio -> switches to W0S0
  assert.equal(
    resolveSeamlessZoomFocus({
      currentFocusRoom: 'W0N0',
      camera: centerCamAt(target.wx + 0.5, target.wy + 1 + largeCross, SEAMLESS_LIVE_ENTER_CELL_PX + 80),
      viewport: MOBILE_VIEWPORT,
      bounds: DEFAULT_BOUNDS,
    }),
    'W0S0',
  );

  // Focused at world boundary panning past bounds -> stays on boundary room
  const eastEdgeRoom = computeViewportCenterWorld(
    centerCamAt(DEFAULT_BOUNDS.maxWx + 0.5, 0.5, 300),
    MOBILE_VIEWPORT,
    DEFAULT_BOUNDS,
  )!.roomName;
  assert.equal(
    resolveSeamlessZoomFocus({
      currentFocusRoom: eastEdgeRoom,
      camera: centerCamAt(DEFAULT_BOUNDS.maxWx + 1 + largeCross, 0.5, 300),
      viewport: MOBILE_VIEWPORT,
      bounds: DEFAULT_BOUNDS,
    }),
    eastEdgeRoom,
  );
});

test('screenPointToWorldRoom and screenPointToRoomTile accurately map taps and reject outside clicks', () => {
  const cam = computeFitRoomCamera('E2S3', MOBILE_VIEWPORT)!;
  const rect = computeRoomScreenRect('E2S3', cam)!;

  const hit = screenPointToWorldRoom(rect.x + rect.width * 0.5, rect.y + rect.height * 0.5, cam, DEFAULT_BOUNDS);
  assert.deepEqual(hit, {wx: 2, wy: 3, roomName: 'E2S3'});

  const eastHit = screenPointToWorldRoom(rect.x + rect.width * 1.5, rect.y + rect.height * 0.5, cam, DEFAULT_BOUNDS);
  assert.deepEqual(eastHit, {wx: 3, wy: 3, roomName: 'E3S3'});

  // Tile mapping inside focused room
  assert.deepEqual(
    screenPointToRoomTile(rect.x + 0.1, rect.y + 0.1, rect),
    {x: 0, y: 0},
  );
  assert.deepEqual(
    screenPointToRoomTile(rect.x + 25.4 * rect.tilePx, rect.y + 12.8 * rect.tilePx, rect),
    {x: 25, y: 12},
  );
  assert.deepEqual(
    screenPointToRoomTile(rect.x + 49.9 * rect.tilePx, rect.y + 49.9 * rect.tilePx, rect),
    {x: 49, y: 49},
  );

  // Points outside focused room rectangle return null
  assert.equal(screenPointToRoomTile(rect.x - 1, rect.y + 10, rect), null);
  assert.equal(screenPointToRoomTile(rect.x + rect.width, rect.y + 10, rect), null);
  assert.equal(screenPointToRoomTile(rect.x + 10, rect.y - 1, rect), null);
  assert.equal(screenPointToRoomTile(rect.x + 10, rect.y + rect.height, rect), null);
});

test('computePinchCamera locks world anchor to pinch center without jump across consecutive frames', () => {
  const startCam: SeamlessCamera = {offsetX: 120, offsetY: 260, cellPx: 100};
  const startCenter = {x: 195, y: 410};
  const currentCenter = {x: 215, y: 390};
  const worldBeforeX = (startCenter.x - startCam.offsetX) / startCam.cellPx;
  const worldBeforeY = (startCenter.y - startCam.offsetY) / startCam.cellPx;

  const zoomed = computePinchCamera(
    startCam,
    startCenter,
    currentCenter,
    2.4,
    MOBILE_VIEWPORT,
    DEFAULT_BOUNDS,
  );
  assert.equal(zoomed.cellPx, 240);

  const worldAfterX = (currentCenter.x - zoomed.offsetX) / zoomed.cellPx;
  const worldAfterY = (currentCenter.y - zoomed.offsetY) / zoomed.cellPx;
  assert.ok(Math.abs(worldAfterX - worldBeforeX) < 1e-6);
  assert.ok(Math.abs(worldAfterY - worldBeforeY) < 1e-6);

  // Zero-delta step produces zero jump
  const noOp = computePinchCamera(
    zoomed,
    currentCenter,
    currentCenter,
    1,
    MOBILE_VIEWPORT,
    DEFAULT_BOUNDS,
  );
  assert.equal(noOp.cellPx, zoomed.cellPx);
  assert.ok(Math.abs(noOp.offsetX - zoomed.offsetX) < 1e-6);
  assert.ok(Math.abs(noOp.offsetY - zoomed.offsetY) < 1e-6);
});

test('computeClipPathInsets handles visible, partially cropped, oversized, and off-screen rects', () => {
  const vp = {width: 400, height: 800};

  // Fully inside
  const inside = computeClipPathInsets(
    {wx: 0, wy: 0, roomName: 'E0S0', x: 50, y: 200, width: 300, height: 300, tilePx: 6},
    vp,
  );
  assert.equal(inside.isVisible, true);
  assert.equal(inside.top, 200);
  assert.equal(inside.right, 50);
  assert.equal(inside.bottom, 300);
  assert.equal(inside.left, 50);
  assert.equal(inside.css, 'inset(200.00px 50.00px 300.00px 50.00px)');

  // Larger than viewport -> zero insets
  const oversized = computeClipPathInsets(
    {wx: 0, wy: 0, roomName: 'E0S0', x: -120, y: -80, width: 1200, height: 1200, tilePx: 24},
    vp,
  );
  assert.equal(oversized.isVisible, true);
  assert.equal(oversized.top, 0);
  assert.equal(oversized.right, 0);
  assert.equal(oversized.bottom, 0);
  assert.equal(oversized.left, 0);

  // Off-screen to the right / left / bottom / top
  assert.equal(
    computeClipPathInsets(
      {wx: 0, wy: 0, roomName: 'E0S0', x: 400, y: 100, width: 200, height: 200, tilePx: 4},
      vp,
    ).isVisible,
    false,
  );
  assert.equal(
    computeClipPathInsets(
      {wx: 0, wy: 0, roomName: 'E0S0', x: -200, y: 100, width: 200, height: 200, tilePx: 4},
      vp,
    ).isVisible,
    false,
  );
  assert.equal(
    computeClipPathInsets(
      {wx: 0, wy: 0, roomName: 'E0S0', x: 100, y: 800, width: 200, height: 200, tilePx: 4},
      vp,
    ).isVisible,
    false,
  );
  assert.equal(
    computeClipPathInsets(
      {wx: 0, wy: 0, roomName: 'E0S0', x: 100, y: -200, width: 200, height: 200, tilePx: 4},
      vp,
    ).isVisible,
    false,
  );
});

test('computeSeamlessVisibleWindow works across full seamless zoom range', () => {
  const wideCam: SeamlessCamera = {offsetX: 200, offsetY: 400, cellPx: SEAMLESS_MIN_CELL_PX};
  const wideWin = computeSeamlessVisibleWindow(MOBILE_VIEWPORT, wideCam, DEFAULT_BOUNDS, 0);
  assert.equal(wideWin.lod, 'overview');
  assert.equal(wideWin.cellPx, SEAMLESS_MIN_CELL_PX);
  assert.ok(wideWin.cols > 20);
  assert.ok(wideWin.rows > 40);

  const deepCam = computeFitRoomCamera('E0S0', MOBILE_VIEWPORT, {
    minCellPx: SEAMLESS_MAX_CELL_PX,
    maxCellPx: SEAMLESS_MAX_CELL_PX,
  })!;
  const deepWin = computeSeamlessVisibleWindow(MOBILE_VIEWPORT, deepCam, DEFAULT_BOUNDS, 0);
  assert.equal(deepWin.lod, 'detail');
  assert.equal(deepWin.cellPx, SEAMLESS_MAX_CELL_PX);
  assert.deepEqual(deepWin.rooms, ['E0S0']);
});

test('buildVisibleWindowSignature ignores cellPx changes within the same room window and LOD, and changes on grid or LOD transitions', () => {
  const winAt90 = computeSeamlessVisibleWindow(
    MOBILE_VIEWPORT,
    {offsetX: 0, offsetY: 0, cellPx: 90},
    DEFAULT_BOUNDS,
    1,
  );
  const winAt91 = computeSeamlessVisibleWindow(
    MOBILE_VIEWPORT,
    {offsetX: 0, offsetY: 0, cellPx: 91},
    DEFAULT_BOUNDS,
    1,
  );
  assert.equal(winAt90.startWx, winAt91.startWx);
  assert.equal(winAt90.endWx, winAt91.endWx);
  assert.equal(winAt90.startWy, winAt91.startWy);
  assert.equal(winAt90.endWy, winAt91.endWy);
  assert.equal(winAt90.lod, winAt91.lod);
  assert.notEqual(winAt90.cellPx, winAt91.cellPx);
  assert.equal(buildVisibleWindowSignature(winAt90), buildVisibleWindowSignature(winAt91));
  assert.equal(
    buildVisibleWindowSignature(winAt90),
    `${winAt90.startWx}:${winAt90.endWx}:${winAt90.startWy}:${winAt90.endWy}:${winAt90.lod}:tiles`,
  );

  // Same grid bounds but different LOD must produce a distinct signature
  const overviewSig = buildVisibleWindowSignature({
    startWx: -2,
    endWx: 2,
    startWy: -3,
    endWy: 3,
    lod: 'overview',
  });
  const detailSig = buildVisibleWindowSignature({
    startWx: -2,
    endWx: 2,
    startWy: -3,
    endWy: 3,
    lod: 'detail',
  });
  assert.notEqual(overviewSig, detailSig);

  // Shifting any grid edge changes the signature
  assert.notEqual(
    detailSig,
    buildVisibleWindowSignature({startWx: -1, endWx: 2, startWy: -3, endWy: 3, lod: 'detail'}),
  );
  assert.notEqual(
    detailSig,
    buildVisibleWindowSignature({startWx: -2, endWx: 3, startWy: -3, endWy: 3, lod: 'detail'}),
  );
  assert.notEqual(
    detailSig,
    buildVisibleWindowSignature({startWx: -2, endWx: 2, startWy: -2, endWy: 3, lod: 'detail'}),
  );
  assert.notEqual(
    detailSig,
    buildVisibleWindowSignature({startWx: -2, endWx: 2, startWy: -3, endWy: 4, lod: 'detail'}),
  );

  // Flipping wantTerrainTiles with identical grid bounds and lod must change the signature
  assert.notEqual(
    buildVisibleWindowSignature({
      startWx: -5,
      endWx: 4,
      startWy: -5,
      endWy: 4,
      lod: 'overview',
      wantTerrainTiles: false,
    }),
    buildVisibleWindowSignature({
      startWx: -5,
      endWx: 4,
      startWy: -5,
      endWy: 4,
      lod: 'overview',
      wantTerrainTiles: true,
    }),
  );
});

test('computeSeamlessVisibleWindow updates wantTerrainTiles and signature across the 18pt boundary even when grid bounds stay unchanged', () => {
  // Clamped 10x10 private world: 17pt -> 25pt fits entirely inside viewport, grid never shifts
  const smallBounds = getWorldBoundsFromSize(10, 10);
  const cam17 = clampSeamlessCamera({offsetX: 0, offsetY: 0, cellPx: 17}, MOBILE_VIEWPORT, smallBounds);
  const cam25 = clampSeamlessCamera({offsetX: 0, offsetY: 0, cellPx: 25}, MOBILE_VIEWPORT, smallBounds);
  const win17 = computeSeamlessVisibleWindow(MOBILE_VIEWPORT, cam17, smallBounds, 1);
  const win25 = computeSeamlessVisibleWindow(MOBILE_VIEWPORT, cam25, smallBounds, 1);
  assert.equal(win17.startWx, win25.startWx);
  assert.equal(win17.endWx, win25.endWx);
  assert.equal(win17.startWy, win25.startWy);
  assert.equal(win17.endWy, win25.endWy);
  assert.equal(win17.lod, 'overview');
  assert.equal(win25.lod, 'overview');
  assert.equal(win17.wantTerrainTiles, false);
  assert.equal(win25.wantTerrainTiles, true);
  assert.notEqual(buildVisibleWindowSignature(win17), buildVisibleWindowSignature(win25));

  // Slight pinch 17.9pt -> 18.1pt on a viewport where integer grid bounds stay identical
  const vp = {width: 100, height: 100};
  const winBelow = computeSeamlessVisibleWindow(vp, {offsetX: 0, offsetY: 0, cellPx: 17.9}, DEFAULT_BOUNDS, 1);
  const winAbove = computeSeamlessVisibleWindow(vp, {offsetX: 0, offsetY: 0, cellPx: 18.1}, DEFAULT_BOUNDS, 1);
  assert.equal(winBelow.startWx, winAbove.startWx);
  assert.equal(winBelow.endWx, winAbove.endWx);
  assert.equal(winBelow.startWy, winAbove.startWy);
  assert.equal(winBelow.endWy, winAbove.endWy);
  assert.equal(winBelow.lod, winAbove.lod);
  assert.equal(winBelow.wantTerrainTiles, false);
  assert.equal(winAbove.wantTerrainTiles, true);
  assert.notEqual(buildVisibleWindowSignature(winBelow), buildVisibleWindowSignature(winAbove));

  // Huge viewport exceeding on-screen room cap (>450) disables wantTerrainTiles even above 18pt
  const hugeWin = computeSeamlessVisibleWindow(
    {width: 500, height: 500},
    {offsetX: 0, offsetY: 0, cellPx: 20},
    DEFAULT_BOUNDS,
    1,
  );
  assert.equal(hugeWin.wantTerrainTiles, false);

  // Empty viewport / off-world window always sets wantTerrainTiles to false
  assert.equal(
    computeSeamlessVisibleWindow({width: 0, height: 0}, cam25, smallBounds, 1).wantTerrainTiles,
    false,
  );
  assert.equal(
    computeSeamlessVisibleWindow(
      {width: 100, height: 100},
      {offsetX: -10000, offsetY: -10000, cellPx: 25},
      smallBounds,
      0,
    ).wantTerrainTiles,
    false,
  );
});

test('isRoomRectCoveringViewport checks all four edges with safety margin and rejects invalid inputs', () => {
  const vp = {width: 390, height: 844};

  // Exact match covers with margin=0, but NOT with default 1px safety margin
  const exactRect = {x: 0, y: 0, width: 390, height: 844};
  assert.equal(isRoomRectCoveringViewport(exactRect, vp, 0), true);
  assert.equal(isRoomRectCoveringViewport(exactRect, vp), false);
  assert.equal(isRoomRectCoveringViewport(exactRect, vp, 1), false);

  // Covering with >= 1px margin on all four edges
  const coveredRect = {x: -1, y: -1, width: 392, height: 846};
  assert.equal(isRoomRectCoveringViewport(coveredRect, vp), true);
  assert.equal(isRoomRectCoveringViewport(coveredRect, vp, 1), true);
  assert.equal(isRoomRectCoveringViewport(coveredRect, vp, 1.5), false);

  // Short by 0.5px on each edge individually must return false
  assert.equal(isRoomRectCoveringViewport({x: -0.5, y: -2, width: 400, height: 860}, vp, 1), false);
  assert.equal(isRoomRectCoveringViewport({x: -2, y: -0.5, width: 400, height: 860}, vp, 1), false);
  assert.equal(isRoomRectCoveringViewport({x: -2, y: -2, width: 392.5, height: 860}, vp, 1), false);
  assert.equal(isRoomRectCoveringViewport({x: -2, y: -2, width: 400, height: 846.5}, vp, 1), false);

  // Partially visible / smaller room (e.g. fit-to-width square room on tall portrait screen)
  const fitPortrait = computeFitRoomCamera('W0N0', vp)!;
  const fitRect = computeRoomScreenRect('W0N0', fitPortrait)!;
  assert.equal(isRoomRectCoveringViewport(fitRect, vp), false);

  // Deeply zoomed in room centered on viewport covers viewport
  const deepZoom = computeFitRoomCamera('W0N0', vp, {minCellPx: 1200, maxCellPx: 1200})!;
  const deepRect = computeRoomScreenRect('W0N0', deepZoom)!;
  assert.equal(isRoomRectCoveringViewport(deepRect, vp), true);

  // Dragging deep room until left edge exposes 1px of neighbor room immediately stops covering
  const pannedRect = {...deepRect, x: 0};
  assert.equal(isRoomRectCoveringViewport(pannedRect, vp, 1), false);

  // Negative margin clamps to 0 (never weakens below viewport bounds)
  assert.equal(isRoomRectCoveringViewport({x: 1, y: 0, width: 400, height: 900}, vp, -5), false);
  assert.equal(isRoomRectCoveringViewport(exactRect, vp, -5), true);

  // Null / zero / non-finite edge cases
  assert.equal(isRoomRectCoveringViewport(null, vp), false);
  assert.equal(isRoomRectCoveringViewport(undefined, vp), false);
  assert.equal(isRoomRectCoveringViewport(coveredRect, null), false);
  assert.equal(isRoomRectCoveringViewport(coveredRect, {width: 0, height: 844}), false);
  assert.equal(isRoomRectCoveringViewport({x: -2, y: -2, width: 0, height: 900}, vp), false);
  assert.equal(isRoomRectCoveringViewport({x: Number.NaN, y: -2, width: 500, height: 900}, vp), false);
});

test('seamless bridge protocol messages validate and round-trip cleanly alongside singleRoom protocol', () => {
  assert.deepEqual(parseOfficialRendererMessage('{"type":"worldReady"}'), {type: 'worldReady'});

  assert.deepEqual(
    parseOfficialRendererMessage(
      JSON.stringify({
        type: 'visibleWindowChanged',
        startWx: -2,
        endWx: 0,
        startWy: -1,
        endWy: 0,
        cols: 3,
        rows: 2,
        rooms: ['W1N0', 'W0N0', 'E0N0', 'W1S0', 'W0S0', 'E0S0'],
        lod: 'detail',
        cellPx: 88,
        wantTerrainTiles: true,
      }),
    ),
    {
      type: 'visibleWindowChanged',
      startWx: -2,
      endWx: 0,
      startWy: -1,
      endWy: 0,
      cols: 3,
      rows: 2,
      rooms: ['W1N0', 'W0N0', 'E0N0', 'W1S0', 'W0S0', 'E0S0'],
      lod: 'detail',
      cellPx: 88,
      wantTerrainTiles: true,
    },
  );

  assert.deepEqual(
    parseOfficialRendererMessage(
      JSON.stringify({
        type: 'visibleWindowChanged',
        startWx: -5,
        endWx: 4,
        startWy: -5,
        endWy: 4,
        cols: 10,
        rows: 10,
        rooms: ['W0N0'],
        lod: 'overview',
        cellPx: 17,
        wantTerrainTiles: false,
      }),
    ),
    {
      type: 'visibleWindowChanged',
      startWx: -5,
      endWx: 4,
      startWy: -5,
      endWy: 4,
      cols: 10,
      rows: 10,
      rooms: ['W0N0'],
      lod: 'overview',
      cellPx: 17,
      wantTerrainTiles: false,
    },
  );

  assert.deepEqual(
    parseOfficialRendererMessage(
      JSON.stringify({
        type: 'visibleWindowChanged',
        startWx: -2,
        endWx: 0,
        startWy: -1,
        endWy: 0,
        cols: 3,
        rows: 2,
        rooms: ['W1N0', 'W0N0', 'E0N0', 'W1S0', 'W0S0', 'E0S0'],
        lod: 'detail',
        cellPx: 88,
      }),
    ),
    {
      type: 'visibleWindowChanged',
      startWx: -2,
      endWx: 0,
      startWy: -1,
      endWy: 0,
      cols: 3,
      rows: 2,
      rooms: ['W1N0', 'W0N0', 'E0N0', 'W1S0', 'W0S0', 'E0S0'],
      lod: 'detail',
      cellPx: 88,
    },
  );

  assert.deepEqual(
    parseOfficialRendererMessage(
      JSON.stringify({
        type: 'seamlessFocusChanged',
        focusedRoom: 'w14n23',
        shard: 'shard0',
        cellPx: 320,
        reason: 'zoom',
      }),
    ),
    {
      type: 'seamlessFocusChanged',
      focusedRoom: 'W14N23',
      shard: 'shard0',
      cellPx: 320,
      reason: 'zoom',
    },
  );

  assert.deepEqual(
    parseOfficialRendererMessage(
      JSON.stringify({
        type: 'seamlessFocusChanged',
        focusedRoom: null,
        shard: 'shard0',
        cellPx: 140,
        reason: 'zoom',
      }),
    ),
    {
      type: 'seamlessFocusChanged',
      focusedRoom: null,
      shard: 'shard0',
      cellPx: 140,
      reason: 'zoom',
    },
  );

  assert.deepEqual(
    parseOfficialRendererMessage('{"type":"worldRoomTap","roomName":"e1s2","wx":1,"wy":2}'),
    {type: 'worldRoomTap', roomName: 'E1S2', wx: 1, wy: 2},
  );
  assert.deepEqual(
    parseOfficialRendererMessage('{"type":"worldRoomDoubleTap","roomName":"W0N0","wx":-1,"wy":-1}'),
    {type: 'worldRoomDoubleTap', roomName: 'W0N0', wx: -1, wy: -1},
  );

  // tileTap optional roomName preserves backward compatibility
  assert.deepEqual(parseOfficialRendererMessage('{"type":"tileTap","x":10,"y":20}'), {
    type: 'tileTap',
    x: 10,
    y: 20,
  });
  assert.deepEqual(
    parseOfficialRendererMessage('{"type":"tileTap","x":10,"y":20,"roomName":"w1n1"}'),
    {type: 'tileTap', x: 10, y: 20, roomName: 'W1N1'},
  );

  // Invalid payloads rejected
  assert.equal(
    parseOfficialRendererMessage('{"type":"seamlessFocusChanged","focusedRoom":"BAD","shard":"s","cellPx":300,"reason":"zoom"}'),
    null,
  );
  assert.equal(
    parseOfficialRendererMessage('{"type":"seamlessFocusChanged","focusedRoom":null,"shard":"s","cellPx":300,"reason":"bogus"}'),
    null,
  );
  assert.equal(
    parseOfficialRendererMessage('{"type":"worldRoomTap","roomName":"BAD","wx":0,"wy":0}'),
    null,
  );

  // Inbound message round-trip via buildInjectBridgeScript
  const inbound: OfficialRendererInboundMessage = {
    type: 'initWorld',
    payload: {
      shard: 'shard0',
      bounds: DEFAULT_BOUNDS,
      currentUserId: 'u1',
      displayMode: 'owner0',
      initialFocusRoom: 'W14N23',
      initialCellPx: SEAMLESS_DEFAULT_CELL_PX,
    },
  };
  let received: unknown = null;
  const sandbox: any = {
    window: {
      __SCREEPS_RECEIVE__: (msg: unknown) => {
        received = msg;
      },
    },
  };
  vm.runInNewContext(buildInjectBridgeScript(inbound), sandbox);
  assert.deepEqual(JSON.parse(JSON.stringify(received)), inbound);
});
