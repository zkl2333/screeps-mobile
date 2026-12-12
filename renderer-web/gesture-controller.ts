import type {CameraState} from './overlay-renderer.ts';

export interface GestureCallbacks {
  getCamera: () => CameraState;
  getViewportSize: () => {width: number; height: number};
  setCamera: (next: CameraState) => void;
  onTileTap: (tileX: number, tileY: number) => void;
}

export interface CameraBounds {
  fitTilePx: number;
  minTilePx: number;
  maxTilePx: number;
  fitOffsetX: number;
  fitOffsetY: number;
}

const BOARD_TILES = 50;
const FIT_PADDING = 10;
const TAP_MAX_DIST = 10;
const TAP_MAX_MS = 260;
const DOUBLE_TAP_MAX_MS = 240;
const DOUBLE_TAP_MAX_DIST = 28;
const INERTIA_DECAY_RATE = 7.2;
const INERTIA_MIN_SPEED = 18; // px/sec

export function computeCameraBounds(width: number, height: number): CameraBounds {
  const safeW = Math.max(120, width || 375);
  const safeH = Math.max(120, height || 667);
  const availW = Math.max(60, safeW - FIT_PADDING * 2);
  const availH = Math.max(60, safeH - FIT_PADDING * 2);
  const fitTilePx = Math.min(availW, availH) / BOARD_TILES;
  const minTilePx = fitTilePx * 0.88;
  const maxTilePx = Math.max(fitTilePx * 8.5, 96);
  return {
    fitTilePx,
    minTilePx,
    maxTilePx,
    fitOffsetX: (safeW - fitTilePx * BOARD_TILES) / 2,
    fitOffsetY: (safeH - fitTilePx * BOARD_TILES) / 2,
  };
}

export function clampCameraState(
  raw: CameraState,
  width: number,
  height: number,
): CameraState {
  const safeW = Math.max(120, width || 375);
  const safeH = Math.max(120, height || 667);
  const bounds = computeCameraBounds(safeW, safeH);
  const tilePx = Math.max(bounds.minTilePx, Math.min(bounds.maxTilePx, raw.tilePx));
  const boardPx = tilePx * BOARD_TILES;

  // Always keep a tappable/draggable region of the 50x50 board inside the viewport
  // so users can freely pan even at default fitTilePx or zoomed-out states.
  const keepVisibleX = Math.min(boardPx * 0.45, Math.max(96, safeW * 0.28));
  const keepVisibleY = Math.min(boardPx * 0.45, Math.max(110, safeH * 0.22));
  const minOffsetX = keepVisibleX - boardPx;
  const maxOffsetX = safeW - keepVisibleX;
  const minOffsetY = keepVisibleY - boardPx;
  const maxOffsetY = safeH - keepVisibleY;

  const offsetX = Math.max(minOffsetX, Math.min(maxOffsetX, raw.offsetX));
  const offsetY = Math.max(minOffsetY, Math.min(maxOffsetY, raw.offsetY));

  return {tilePx, offsetX, offsetY};
}

export interface GestureController {
  animateTo: (target: CameraState, durationMs?: number) => void;
  isInteracting: () => boolean;
  cancelMotion: () => void;
  destroy: () => void;
}

export function attachRoomGestures(
  element: HTMLElement,
  callbacks: GestureCallbacks,
): GestureController {
  let animRafId: number | null = null;
  let inertiaRafId: number | null = null;
  let pendingTapTimer: ReturnType<typeof setTimeout> | null = null;

  let mode: 'idle' | 'pan' | 'pinch' = 'idle';
  let panLastX = 0;
  let panLastY = 0;
  let panLastTime = 0;
  let panStartX = 0;
  let panStartY = 0;
  let panStartTime = 0;
  let panMoved = false;
  let velX = 0;
  let velY = 0;

  let pinchPrevMidX = 0;
  let pinchPrevMidY = 0;
  let pinchPrevDist = 1;

  let lastTapTime = 0;
  let lastTapX = 0;
  let lastTapY = 0;

  // Mouse drag fallback for desktop web previews
  let mouseDown = false;

  const cancelAnimation = () => {
    if (animRafId !== null) {
      cancelAnimationFrame(animRafId);
      animRafId = null;
    }
    if (inertiaRafId !== null) {
      cancelAnimationFrame(inertiaRafId);
      inertiaRafId = null;
    }
  };

  const cancelPendingTap = () => {
    if (pendingTapTimer !== null) {
      clearTimeout(pendingTapTimer);
      pendingTapTimer = null;
    }
  };

  const animateTo = (target: CameraState, durationMs = 230) => {
    cancelAnimation();
    const {width, height} = callbacks.getViewportSize();
    const clampedTarget = clampCameraState(target, width, height);
    if (durationMs <= 0) {
      callbacks.setCamera(clampedTarget);
      return;
    }

    const start = callbacks.getCamera();
    const startAt = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startAt) / durationMs);
      const ease = 1 - Math.pow(1 - t, 3);
      callbacks.setCamera({
        tilePx: start.tilePx + (clampedTarget.tilePx - start.tilePx) * ease,
        offsetX: start.offsetX + (clampedTarget.offsetX - start.offsetX) * ease,
        offsetY: start.offsetY + (clampedTarget.offsetY - start.offsetY) * ease,
      });
      if (t < 1) {
        animRafId = requestAnimationFrame(step);
      } else {
        animRafId = null;
      }
    };
    animRafId = requestAnimationFrame(step);
  };

  const startInertia = (initVx: number, initVy: number) => {
    cancelAnimation();
    let vx = initVx;
    let vy = initVy;
    let prev = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prev) / 1000));
      prev = now;
      const decay = Math.exp(-INERTIA_DECAY_RATE * dt);
      vx *= decay;
      vy *= decay;

      const speed = Math.hypot(vx, vy);
      if (speed < INERTIA_MIN_SPEED) {
        inertiaRafId = null;
        return;
      }

      const {width, height} = callbacks.getViewportSize();
      const cur = callbacks.getCamera();
      const next = clampCameraState(
        {
          tilePx: cur.tilePx,
          offsetX: cur.offsetX + vx * dt,
          offsetY: cur.offsetY + vy * dt,
        },
        width,
        height,
      );

      // Zero-bounce: stop axis velocity immediately if clamped against boundary
      if (Math.abs(next.offsetX - cur.offsetX) < 0.01) vx = 0;
      if (Math.abs(next.offsetY - cur.offsetY) < 0.01) vy = 0;
      callbacks.setCamera(next);

      if (Math.hypot(vx, vy) < INERTIA_MIN_SPEED) {
        inertiaRafId = null;
        return;
      }
      inertiaRafId = requestAnimationFrame(step);
    };

    inertiaRafId = requestAnimationFrame(step);
  };

  const handleDoubleTap = (localX: number, localY: number) => {
    const {width, height} = callbacks.getViewportSize();
    const bounds = computeCameraBounds(width, height);
    const cur = callbacks.getCamera();

    if (cur.tilePx > bounds.fitTilePx * 1.85) {
      animateTo(
        {
          tilePx: bounds.fitTilePx,
          offsetX: bounds.fitOffsetX,
          offsetY: bounds.fitOffsetY,
        },
        240,
      );
      return;
    }

    const nextTilePx = Math.min(bounds.maxTilePx, bounds.fitTilePx * 2.8);
    const worldTileX = (localX - cur.offsetX) / cur.tilePx;
    const worldTileY = (localY - cur.offsetY) / cur.tilePx;
    animateTo(
      {
        tilePx: nextTilePx,
        offsetX: width / 2 - worldTileX * nextTilePx,
        offsetY: height / 2 - worldTileY * nextTilePx,
      },
      240,
    );
  };

  const fireSingleTap = (localX: number, localY: number) => {
    const cur = callbacks.getCamera();
    if (cur.tilePx <= 0) return;
    const tileX = Math.floor((localX - cur.offsetX) / cur.tilePx);
    const tileY = Math.floor((localY - cur.offsetY) / cur.tilePx);
    if (tileX >= 0 && tileX < BOARD_TILES && tileY >= 0 && tileY < BOARD_TILES) {
      callbacks.onTileTap(tileX, tileY);
    }
  };

  const handleTapCandidate = (localX: number, localY: number) => {
    const now = performance.now();
    const isDouble =
      now - lastTapTime <= DOUBLE_TAP_MAX_MS &&
      Math.hypot(localX - lastTapX, localY - lastTapY) <= DOUBLE_TAP_MAX_DIST;

    if (isDouble) {
      cancelPendingTap();
      lastTapTime = 0;
      handleDoubleTap(localX, localY);
      return;
    }

    lastTapTime = now;
    lastTapX = localX;
    lastTapY = localY;
    cancelPendingTap();
    pendingTapTimer = setTimeout(() => {
      pendingTapTimer = null;
      fireSingleTap(localX, localY);
    }, DOUBLE_TAP_MAX_MS);
  };

  const getLocalPoint = (clientX: number, clientY: number) => {
    const rect = element.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  };

  const onTouchStart = (e: TouchEvent) => {
    e.preventDefault();
    cancelAnimation();

    if (e.touches.length === 1) {
      const pt = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
      mode = 'pan';
      panStartX = pt.x;
      panStartY = pt.y;
      panLastX = pt.x;
      panLastY = pt.y;
      panStartTime = performance.now();
      panLastTime = panStartTime;
      panMoved = false;
      velX = 0;
      velY = 0;
    } else if (e.touches.length >= 2) {
      cancelPendingTap();
      const p0 = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
      const p1 = getLocalPoint(e.touches[1].clientX, e.touches[1].clientY);
      mode = 'pinch';
      panMoved = true;
      velX = 0;
      velY = 0;
      pinchPrevMidX = (p0.x + p1.x) / 2;
      pinchPrevMidY = (p0.y + p1.y) / 2;
      pinchPrevDist = Math.max(4, Math.hypot(p1.x - p0.x, p1.y - p0.y));
    }
  };

  const onTouchMove = (e: TouchEvent) => {
    e.preventDefault();
    const {width, height} = callbacks.getViewportSize();

    if (mode === 'pinch' && e.touches.length >= 2) {
      const p0 = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
      const p1 = getLocalPoint(e.touches[1].clientX, e.touches[1].clientY);
      const midX = (p0.x + p1.x) / 2;
      const midY = (p0.y + p1.y) / 2;
      const dist = Math.max(4, Math.hypot(p1.x - p0.x, p1.y - p0.y));

      const cur = callbacks.getCamera();
      const bounds = computeCameraBounds(width, height);
      const scaleFactor = dist / Math.max(4, pinchPrevDist);
      const nextTilePx = Math.max(
        bounds.minTilePx,
        Math.min(bounds.maxTilePx, cur.tilePx * scaleFactor),
      );
      const worldTileX = (pinchPrevMidX - cur.offsetX) / cur.tilePx;
      const worldTileY = (pinchPrevMidY - cur.offsetY) / cur.tilePx;

      const next = clampCameraState(
        {
          tilePx: nextTilePx,
          offsetX: midX - worldTileX * nextTilePx,
          offsetY: midY - worldTileY * nextTilePx,
        },
        width,
        height,
      );
      callbacks.setCamera(next);

      pinchPrevMidX = midX;
      pinchPrevMidY = midY;
      pinchPrevDist = dist;
      return;
    }

    if (mode === 'pan' && e.touches.length === 1) {
      const pt = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
      const now = performance.now();
      const dx = pt.x - panLastX;
      const dy = pt.y - panLastY;
      const dt = Math.max(0.004, (now - panLastTime) / 1000);

      if (!panMoved && Math.hypot(pt.x - panStartX, pt.y - panStartY) > TAP_MAX_DIST) {
        panMoved = true;
        cancelPendingTap();
      }

      if (panMoved) {
        const cur = callbacks.getCamera();
        const next = clampCameraState(
          {
            tilePx: cur.tilePx,
            offsetX: cur.offsetX + dx,
            offsetY: cur.offsetY + dy,
          },
          width,
          height,
        );
        callbacks.setCamera(next);

        const instVx = dx / dt;
        const instVy = dy / dt;
        velX = velX * 0.45 + instVx * 0.55;
        velY = velY * 0.45 + instVy * 0.55;
      }

      panLastX = pt.x;
      panLastY = pt.y;
      panLastTime = now;
    }
  };

  const onTouchEnd = (e: TouchEvent) => {
    e.preventDefault();
    if (e.touches.length === 1) {
      // Transition cleanly from 2-finger pinch back to 1-finger pan without jumping
      const pt = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
      mode = 'pan';
      panLastX = pt.x;
      panLastY = pt.y;
      panLastTime = performance.now();
      panMoved = true;
      velX = 0;
      velY = 0;
      return;
    }

    if (e.touches.length === 0) {
      const now = performance.now();
      const wasQuickTap =
        mode === 'pan' && !panMoved && now - panStartTime <= TAP_MAX_MS;

      if (wasQuickTap) {
        handleTapCandidate(panStartX, panStartY);
      } else if (mode === 'pan' && panMoved && now - panLastTime < 85) {
        const speed = Math.hypot(velX, velY);
        if (speed >= INERTIA_MIN_SPEED * 2) {
          const cappedSpeed = Math.min(speed, 2600);
          const scale = cappedSpeed / speed;
          startInertia(velX * scale, velY * scale);
        }
      }

      mode = 'idle';
      velX = 0;
      velY = 0;
    }
  };

  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    cancelAnimation();
    const pt = getLocalPoint(e.clientX, e.clientY);
    mouseDown = true;
    panStartX = pt.x;
    panStartY = pt.y;
    panLastX = pt.x;
    panLastY = pt.y;
    panStartTime = performance.now();
    panLastTime = panStartTime;
    panMoved = false;
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!mouseDown) return;
    const pt = getLocalPoint(e.clientX, e.clientY);
    const dx = pt.x - panLastX;
    const dy = pt.y - panLastY;
    if (!panMoved && Math.hypot(pt.x - panStartX, pt.y - panStartY) > TAP_MAX_DIST) {
      panMoved = true;
      cancelPendingTap();
    }
    if (panMoved) {
      const {width, height} = callbacks.getViewportSize();
      const cur = callbacks.getCamera();
      callbacks.setCamera(
        clampCameraState(
          {
            tilePx: cur.tilePx,
            offsetX: cur.offsetX + dx,
            offsetY: cur.offsetY + dy,
          },
          width,
          height,
        ),
      );
    }
    panLastX = pt.x;
    panLastY = pt.y;
  };

  const onMouseUp = () => {
    if (!mouseDown) return;
    mouseDown = false;
    const now = performance.now();
    if (!panMoved && now - panStartTime <= TAP_MAX_MS) {
      handleTapCandidate(panStartX, panStartY);
    }
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    cancelAnimation();
    const pt = getLocalPoint(e.clientX, e.clientY);
    const {width, height} = callbacks.getViewportSize();
    const cur = callbacks.getCamera();
    const bounds = computeCameraBounds(width, height);
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    const nextTilePx = Math.max(
      bounds.minTilePx,
      Math.min(bounds.maxTilePx, cur.tilePx * factor),
    );
    const worldTileX = (pt.x - cur.offsetX) / cur.tilePx;
    const worldTileY = (pt.y - cur.offsetY) / cur.tilePx;
    callbacks.setCamera(
      clampCameraState(
        {
          tilePx: nextTilePx,
          offsetX: pt.x - worldTileX * nextTilePx,
          offsetY: pt.y - worldTileY * nextTilePx,
        },
        width,
        height,
      ),
    );
  };

  element.addEventListener('touchstart', onTouchStart, {passive: false});
  element.addEventListener('touchmove', onTouchMove, {passive: false});
  element.addEventListener('touchend', onTouchEnd, {passive: false});
  element.addEventListener('touchcancel', onTouchEnd, {passive: false});
  element.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  element.addEventListener('wheel', onWheel, {passive: false});

  return {
    animateTo,
    isInteracting: () => animRafId !== null || inertiaRafId !== null ||
      mode === 'pinch' || ((mode === 'pan' || mouseDown) && panMoved),
    cancelMotion: () => {
      mode = 'idle';
      mouseDown = false;
      cancelAnimation();
    },
    destroy: () => {
      cancelAnimation();
      cancelPendingTap();
      element.removeEventListener('touchstart', onTouchStart);
      element.removeEventListener('touchmove', onTouchMove);
      element.removeEventListener('touchend', onTouchEnd);
      element.removeEventListener('touchcancel', onTouchEnd);
      element.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      element.removeEventListener('wheel', onWheel);
    },
  };
}
