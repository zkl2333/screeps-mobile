import {t, type SupportedLocale} from './i18n/index.ts';
import type {LiveRoomObject} from './live-room-state.ts';

type ControllerFields = Pick<LiveRoomObject, 'type' | 'safeMode' | 'safeModeAvailable' | 'safeModeCooldown'>;

export function roomSafeMode(
  objects: Record<string, ControllerFields>,
  currentTick: number | null,
  tickDurationMs?: number,
  locale?: SupportedLocale,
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
    const lng: SupportedLocale = locale ?? 'en';
    const seconds = Math.ceil(remainingTicks * tickDurationMs / 1000);
    const minutes = Math.floor(seconds / 60);
    duration = minutes >= 60
      ? t('room.safeModeDuration.hoursMinutes', {hours: Math.floor(minutes / 60), minutes: minutes % 60, lng})
      : minutes
        ? t('room.safeModeDuration.minutesSeconds', {minutes, seconds: seconds % 60, lng})
        : t('room.safeModeDuration.seconds', {seconds, lng});
  }
  return {safeMode, safeModeAvailable, safeModeCooldown, remainingTicks, active, label, duration};
}
