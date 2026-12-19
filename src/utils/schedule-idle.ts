/**
 * Schedules a non-urgent task after the next animation frame and an idle window
 * (falling back to a macrotask timer when `requestIdleCallback` is unavailable).
 *
 * `InteractionManager` was removed from `react-native` core in 0.88, so this
 * helper provides the same post-transition deferral pattern used across the app.
 */
export function scheduleAfterFrameIdle(
  task: () => void,
  options?: {timeoutMs?: number},
): () => void {
  const globalWithIdle = globalThis as typeof globalThis & {
    requestIdleCallback?: (cb: () => void, options?: {timeout?: number}) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  const timeout = options?.timeoutMs ?? 300;
  let cancelled = false;
  let idleId: number | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const rafId = requestAnimationFrame(() => {
    if (cancelled) return;
    if (typeof globalWithIdle.requestIdleCallback === 'function') {
      idleId = globalWithIdle.requestIdleCallback(
        () => {
          idleId = null;
          if (!cancelled) {
            task();
          }
        },
        {timeout},
      );
      return;
    }
    timerId = setTimeout(() => {
      timerId = null;
      if (!cancelled) {
        task();
      }
    }, 0);
  });

  return () => {
    cancelled = true;
    cancelAnimationFrame(rafId);
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    if (idleId !== null && typeof globalWithIdle.cancelIdleCallback === 'function') {
      globalWithIdle.cancelIdleCallback(idleId);
      idleId = null;
    }
  };
}
