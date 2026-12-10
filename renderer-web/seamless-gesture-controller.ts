import {
  clampSeamlessCamera,
  computeFitRoomCamera,
  computePinchCamera,
  computeRoomScreenRect,
  screenPointToRoomTile,
  screenPointToWorldRoom,
  SEAMLESS_MAX_CELL_PX,
  SEAMLESS_MIN_CELL_PX,
  type SeamlessCamera,
  type SeamlessFocusChangeReason,
  type SeamlessViewport,
} from '../core/seamless-map.ts';
import type {WorldBounds} from '../core/world-coords.ts';

export interface SeamlessCameraUpdateOptions {
  immediate?: boolean;
}

export interface SeamlessGestureCallbacks {
  getCamera: () => SeamlessCamera;
  getViewportSize: () => SeamlessViewport;
  getBounds: () => WorldBounds;
  getFocusedRoom: () => string | null;
  setCamera: (
    next: SeamlessCamera,
    reason: SeamlessFocusChangeReason,
    options?: SeamlessCameraUpdateOptions,
  ) => void;
  onWorldRoomTap: (roomName: string, wx: number, wy: number) => void;
  onWorldRoomDoubleTap: (roomName: string, wx: number, wy: number) => void;
  onRoomTileTap: (roomName: string, x: number, y: number) => void;
}

export interface SeamlessGestureController {
  animateTo: (
    target: SeamlessCamera,
    durationMs?: number,
    reason?: SeamlessFocusChangeReason,
  ) => void;
  cancelMotion: () => void;
  destroy: () => void;
}

const TAP_MAX_DIST = 10;
const TAP_MAX_MS = 280;
const DOUBLE_TAP_MAX_MS = 250;
const DOUBLE_TAP_MAX_DIST = 28;
const INERTIA_DECAY_RATE = 6.8;
const INERTIA_MIN_SPEED = 18;
const INERTIA_MAX_SPEED = 2800;

export function attachSeamlessGestures(
  element: HTMLElement,
  callbacks: SeamlessGestureCallbacks,
): SeamlessGestureController {
  let animRafId: number | null = null;
  let inertiaRafId: number | null = null;
  let pendingTapTimer: ReturnType<typeof setTimeout> | null = null;

  let mode: 'idle' | 'pan' | 'pinch' = 'idle';
  let panStartX = 0;
  let panStartY = 0;
  let panLastX = 0;
  let panLastY = 0;
  let panStartTime = 0;
  let panLastTime = 0;
  let panMoved = false;
  let velX = 0;
  let velY = 0;

  // Anchor-locked pinch state (cumulative from pinch start to prevent drift/jumps)
  let pinchStartCamera: SeamlessCamera | null = null;
  let pinchStartCenter = {x: 0, y: 0};
  let pinchStartDist = 1;

  // Desktop mouse/pointer fallback state
  let activePointerId: number | null = null;

  let lastTapTime = 0;
  let lastTapX = 0;
  let lastTapY = 0;

  const cancelMotion = () => {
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

  const getLocalPoint = (clientX: number, clientY: number) => {
    const rect = element.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  };

  const animateTo = (
    target: SeamlessCamera,
    durationMs = 240,
    reason: SeamlessFocusChangeReason = 'command',
  ) => {
    cancelMotion();
    const viewport = callbacks.getViewportSize();
    const bounds = callbacks.getBounds();
    const clampedTarget = clampSeamlessCamera(target, viewport, bounds);

    if (durationMs <= 0) {
      callbacks.setCamera(clampedTarget, reason, {immediate: true});
      return;
    }

    const start = callbacks.getCamera();
    const startAt = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startAt) / durationMs);
      const ease = 1 - Math.pow(1 - t, 3);
      const interp: SeamlessCamera = {
        offsetX: start.offsetX + (clampedTarget.offsetX - start.offsetX) * ease,
        offsetY: start.offsetY + (clampedTarget.offsetY - start.offsetY) * ease,
        cellPx: start.cellPx + (clampedTarget.cellPx - start.cellPx) * ease,
      };
      callbacks.setCamera(
        clampSeamlessCamera(interp, callbacks.getViewportSize(), callbacks.getBounds()),
        reason,
        {immediate: true},
      );
      if (t < 1) {
        animRafId = requestAnimationFrame(step);
      } else {
        animRafId = null;
      }
    };

    animRafId = requestAnimationFrame(step);
  };

  const startInertia = (initVx: number, initVy: number) => {
    cancelMotion();
    let vx = initVx;
    let vy = initVy;
    let prev = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prev) / 1000));
      prev = now;
      const decay = Math.exp(-INERTIA_DECAY_RATE * dt);
      vx *= decay;
      vy *= decay;

      if (Math.hypot(vx, vy) < INERTIA_MIN_SPEED) {
        inertiaRafId = null;
        return;
      }

      const cur = callbacks.getCamera();
      const next = clampSeamlessCamera(
        {
          offsetX: cur.offsetX + vx * dt,
          offsetY: cur.offsetY + vy * dt,
          cellPx: cur.cellPx,
        },
        callbacks.getViewportSize(),
        callbacks.getBounds(),
      );

      // Zero-bounce boundary stop
      if (Math.abs(next.offsetX - cur.offsetX) < 0.01) vx = 0;
      if (Math.abs(next.offsetY - cur.offsetY) < 0.01) vy = 0;

      callbacks.setCamera(next, 'pan', {immediate: true});

      if (Math.hypot(vx, vy) < INERTIA_MIN_SPEED) {
        inertiaRafId = null;
        return;
      }
      inertiaRafId = requestAnimationFrame(step);
    };

    inertiaRafId = requestAnimationFrame(step);
  };

  const fireSingleTap = (localX: number, localY: number) => {
    const cam = callbacks.getCamera();
    const viewport = callbacks.getViewportSize();
    const bounds = callbacks.getBounds();
    const focusedRoom = callbacks.getFocusedRoom();

    if (focusedRoom) {
      const focusedRect = computeRoomScreenRect(focusedRoom, cam);
      const tileHit = screenPointToRoomTile(localX, localY, focusedRect);
      if (tileHit) {
        callbacks.onRoomTileTap(focusedRoom, tileHit.x, tileHit.y);
        return;
      }

      // Tap on neighboring room outside focused room rect -> smoothly pan to focus that neighbor
      const neighbor = screenPointToWorldRoom(localX, localY, cam, bounds);
      if (neighbor && neighbor.roomName !== focusedRoom) {
        const nextCam: SeamlessCamera = {
          offsetX: viewport.width / 2 - (neighbor.wx + 0.5) * cam.cellPx,
          offsetY: viewport.height / 2 - (neighbor.wy + 0.5) * cam.cellPx,
          cellPx: cam.cellPx,
        };
        animateTo(nextCam, 240, 'pan');
      }
      return;
    }

    const hit = screenPointToWorldRoom(localX, localY, cam, bounds);
    if (hit) {
      callbacks.onWorldRoomTap(hit.roomName, hit.wx, hit.wy);
    }
  };

  const handleDoubleTap = (localX: number, localY: number) => {
    const cam = callbacks.getCamera();
    const viewport = callbacks.getViewportSize();
    const bounds = callbacks.getBounds();
    const focusedRoom = callbacks.getFocusedRoom();

    if (focusedRoom) {
      const focusedRect = computeRoomScreenRect(focusedRoom, cam);
      const tileHit = screenPointToRoomTile(localX, localY, focusedRect);
      if (tileHit) {
        const fitCam = computeFitRoomCamera(focusedRoom, viewport);
        if (!fitCam) return;

        // Toggle between 2x detail zoom and full-room fit
        if (cam.cellPx > fitCam.cellPx * 1.45) {
          animateTo(fitCam, 240, 'zoom');
        } else {
          const nextCellPx = Math.min(SEAMLESS_MAX_CELL_PX, fitCam.cellPx * 2);
          const worldX = (localX - cam.offsetX) / cam.cellPx;
          const worldY = (localY - cam.offsetY) / cam.cellPx;
          animateTo(
            {
              offsetX: viewport.width / 2 - worldX * nextCellPx,
              offsetY: viewport.height / 2 - worldY * nextCellPx,
              cellPx: nextCellPx,
            },
            240,
            'zoom',
          );
        }
        return;
      }

      const neighbor = screenPointToWorldRoom(localX, localY, cam, bounds);
      if (neighbor) {
        const fitNeighbor = computeFitRoomCamera(neighbor.roomName, viewport);
        if (fitNeighbor) {
          animateTo(fitNeighbor, 260, 'command');
        }
      }
      return;
    }

    // World mode double-tap: emit callback & smoothly zoom into live room
    const hit = screenPointToWorldRoom(localX, localY, cam, bounds);
    if (!hit) return;
    callbacks.onWorldRoomDoubleTap(hit.roomName, hit.wx, hit.wy);
    const fitCam = computeFitRoomCamera(hit.roomName, viewport);
    if (fitCam) {
      animateTo(fitCam, 280, 'zoom');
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

  const beginPan = (x: number, y: number, alreadyMoved = false) => {
    mode = 'pan';
    panStartX = x;
    panStartY = y;
    panLastX = x;
    panLastY = y;
    panStartTime = performance.now();
    panLastTime = panStartTime;
    panMoved = alreadyMoved;
    velX = 0;
    velY = 0;
    pinchStartCamera = null;
  };

  const updatePan = (x: number, y: number) => {
    const now = performance.now();
    const dx = x - panLastX;
    const dy = y - panLastY;
    const dt = Math.max(0.004, (now - panLastTime) / 1000);

    if (!panMoved && Math.hypot(x - panStartX, y - panStartY) > TAP_MAX_DIST) {
      panMoved = true;
      cancelPendingTap();
    }

    if (panMoved) {
      const cur = callbacks.getCamera();
      const next = clampSeamlessCamera(
        {
          offsetX: cur.offsetX + dx,
          offsetY: cur.offsetY + dy,
          cellPx: cur.cellPx,
        },
        callbacks.getViewportSize(),
        callbacks.getBounds(),
      );
      callbacks.setCamera(next, 'pan');

      const instVx = dx / dt;
      const instVy = dy / dt;
      velX = velX * 0.45 + instVx * 0.55;
      velY = velY * 0.45 + instVy * 0.55;
    }

    panLastX = x;
    panLastY = y;
    panLastTime = now;
  };

  const finishPan = () => {
    const now = performance.now();
    const wasQuickTap = mode === 'pan' && !panMoved && now - panStartTime <= TAP_MAX_MS;

    if (wasQuickTap) {
      handleTapCandidate(panStartX, panStartY);
    } else if (mode === 'pan' && panMoved && now - panLastTime < 90) {
      const speed = Math.hypot(velX, velY);
      if (speed >= INERTIA_MIN_SPEED * 2) {
        const capped = Math.min(speed, INERTIA_MAX_SPEED);
        const factor = capped / speed;
        startInertia(velX * factor, velY * factor);
      }
    }

    mode = 'idle';
    velX = 0;
    velY = 0;
    pinchStartCamera = null;
  };

  // --- Touch events (primary on iOS / Android WKWebView) ---
  const onTouchStart = (e: TouchEvent) => {
    e.preventDefault();
    cancelMotion();

    if (e.touches.length === 1) {
      const pt = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
      beginPan(pt.x, pt.y, false);
    } else if (e.touches.length >= 2) {
      cancelPendingTap();
      const p0 = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
      const p1 = getLocalPoint(e.touches[1].clientX, e.touches[1].clientY);
      mode = 'pinch';
      panMoved = true;
      velX = 0;
      velY = 0;
      pinchStartCamera = {...callbacks.getCamera()};
      pinchStartCenter = {x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2};
      pinchStartDist = Math.max(4, Math.hypot(p1.x - p0.x, p1.y - p0.y));
    }
  };

  const onTouchMove = (e: TouchEvent) => {
    e.preventDefault();

    if (mode === 'pinch' && e.touches.length >= 2 && pinchStartCamera) {
      const p0 = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
      const p1 = getLocalPoint(e.touches[1].clientX, e.touches[1].clientY);
      const currentCenter = {x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2};
      const dist = Math.max(4, Math.hypot(p1.x - p0.x, p1.y - p0.y));
      const scaleFactor = dist / Math.max(4, pinchStartDist);

      const next = computePinchCamera(
        pinchStartCamera,
        pinchStartCenter,
        currentCenter,
        scaleFactor,
        callbacks.getViewportSize(),
        callbacks.getBounds(),
      );
      callbacks.setCamera(next, 'zoom');
      return;
    }

    if (mode === 'pan' && e.touches.length === 1) {
      const pt = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
      updatePan(pt.x, pt.y);
    }
  };

  const onTouchEnd = (e: TouchEvent) => {
    e.preventDefault();

    if (e.touches.length === 1) {
      // Seamless 2-finger -> 1-finger handoff with zero coordinate jump
      const pt = getLocalPoint(e.touches[0].clientX, e.touches[0].clientY);
      beginPan(pt.x, pt.y, true);
      return;
    }

    if (e.touches.length === 0) {
      finishPan();
    }
  };

  // --- Desktop pointer/mouse + wheel events (Chrome verification & desktop debug) ---
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    cancelMotion();
    activePointerId = e.pointerId;
    try {
      element.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore synthetic pointer events without active capture
    }
    const pt = getLocalPoint(e.clientX, e.clientY);
    beginPan(pt.x, pt.y, false);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || activePointerId !== e.pointerId || mode !== 'pan') return;
    const pt = getLocalPoint(e.clientX, e.clientY);
    updatePan(pt.x, pt.y);
  };

  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || activePointerId !== e.pointerId) return;
    activePointerId = null;
    try {
      element.releasePointerCapture?.(e.pointerId);
    } catch {
      // ignore
    }
    finishPan();
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    cancelMotion();
    const pt = getLocalPoint(e.clientX, e.clientY);
    const cur = callbacks.getCamera();
    const deltaScale = Math.exp(-e.deltaY * 0.0022);
    const clampedFactor = Math.max(0.6, Math.min(1.65, deltaScale));
    const nextCellPx = Math.max(
      SEAMLESS_MIN_CELL_PX,
      Math.min(SEAMLESS_MAX_CELL_PX, cur.cellPx * clampedFactor),
    );
    const actualFactor = nextCellPx / cur.cellPx;
    const next = computePinchCamera(
      cur,
      pt,
      pt,
      actualFactor,
      callbacks.getViewportSize(),
      callbacks.getBounds(),
    );
    callbacks.setCamera(next, 'zoom');
  };

  element.addEventListener('touchstart', onTouchStart, {passive: false});
  element.addEventListener('touchmove', onTouchMove, {passive: false});
  element.addEventListener('touchend', onTouchEnd, {passive: false});
  element.addEventListener('touchcancel', onTouchEnd, {passive: false});
  element.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  element.addEventListener('wheel', onWheel, {passive: false});

  return {
    animateTo,
    cancelMotion,
    destroy: () => {
      cancelMotion();
      cancelPendingTap();
      element.removeEventListener('touchstart', onTouchStart);
      element.removeEventListener('touchmove', onTouchMove);
      element.removeEventListener('touchend', onTouchEnd);
      element.removeEventListener('touchcancel', onTouchEnd);
      element.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      element.removeEventListener('wheel', onWheel);
    },
  };
}
