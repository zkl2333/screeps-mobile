import type {LiveRoomObject} from './live-room-state.ts';

type ControllerFields = Pick<LiveRoomObject, 'type' | 'safeMode' | 'safeModeAvailable' | 'safeModeCooldown'>;

export function roomSafeMode(
  objects: Record<string, ControllerFields>,
  currentTick: number | null,
  tickDurationMs?: number,
) {
  const controller = Object.values(objects).find(obj => obj.type === 'controller');
  if (!controller) return null;
  const {safeMode, safeModeAvailable, safeModeCooldown} = controller;
  const remainingTicks = safeMode !== undefined && Number.isFinite(safeMode) &&
    currentTick !== null && Number.isFinite(currentTick)
    ? safeMode - currentTick : 0;
  const active = remainingTicks > 0;
  const label = !active ? '' : remainingTicks < 1000
    ? String(remainingTicks)
    : (remainingTicks / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  let duration = '';
  if (active && tickDurationMs && Number.isFinite(tickDurationMs) && tickDurationMs > 0) {
    const seconds = Math.ceil(remainingTicks * tickDurationMs / 1000);
    const minutes = Math.floor(seconds / 60);
    duration = minutes >= 60
      ? Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm'
      : minutes ? minutes + 'm ' + seconds % 60 + 's' : seconds + 's';
  }
  return {safeMode, safeModeAvailable, safeModeCooldown, remainingTicks, active, label, duration};
}
