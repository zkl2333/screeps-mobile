import {formatNumber} from './format.ts';
import {
  t,
  type SupportedLocale,
  type TranslateOptions,
  type TranslationKey,
} from './i18n/index.ts';
import type {RoomSummary} from './overview.ts';

export interface ShardOverviewSubTextInput {
  roomCount: number;
  creepCount: number;
  users: number | null;
  locale?: SupportedLocale;
  translate?: (key: TranslationKey, options?: TranslateOptions) => string;
}

/** Format shard summary subtext with localized singular/plural nouns. */
export function formatShardOverviewSubText({
  roomCount,
  creepCount,
  users,
  locale,
  translate = t,
}: ShardOverviewSubTextInput): string {
  const players =
    users !== null
      ? translate(
          users === 1
            ? 'components.shardOverview.playerCountOne'
            : 'components.shardOverview.playerCountOther',
          {value: formatNumber(users, 'full', locale)},
        )
      : null;

  if (roomCount <= 0) {
    return players !== null
      ? translate('components.shardOverview.rowNoRoomsPlayers', {players})
      : translate('screens.overview.noRooms');
  }

  const rooms = translate(
    roomCount === 1
      ? 'components.shardOverview.roomCountOne'
      : 'components.shardOverview.roomCountOther',
    {count: roomCount},
  );
  const creeps = translate(
    creepCount === 1
      ? 'components.shardOverview.creepCountOne'
      : 'components.shardOverview.creepCountOther',
    {count: creepCount},
  );

  return players !== null
    ? translate('components.shardOverview.rowRoomsCreepsPlayers', {rooms, creeps, players})
    : translate('components.shardOverview.rowRoomsCreeps', {rooms, creeps});
}

export interface EmpireRoomMetrics {
  roomCount: number;
  shardCount: number;
  totalCreeps: number;
  totalStoredEnergy: number;
  nukeRoomCount: number;
  hasNukeAlert: boolean;
}

export function hasRoomIncomingNuke(room: Pick<RoomSummary, 'incomingNukes'>): boolean {
  return (room.incomingNukes?.count ?? 0) > 0;
}

export function summarizeEmpireRooms(rooms: readonly RoomSummary[]): EmpireRoomMetrics {
  const shardSet = new Set<string>();
  let totalCreeps = 0;
  let totalStoredEnergy = 0;
  let nukeRoomCount = 0;

  for (const room of rooms) {
    if (room.shard) shardSet.add(room.shard);
    totalCreeps += Math.max(0, Number(room.creeps) || 0);
    totalStoredEnergy += Math.max(0, Number(room.storedEnergy) || 0);

    if (hasRoomIncomingNuke(room)) {
      nukeRoomCount += 1;
    }
  }

  return {
    roomCount: rooms.length,
    shardCount: shardSet.size,
    totalCreeps,
    totalStoredEnergy,
    nukeRoomCount,
    hasNukeAlert: nukeRoomCount > 0,
  };
}

export function formatCompactTick(tick: number | null | undefined): string {
  if (tick === null || tick === undefined || !Number.isFinite(tick) || tick < 0) return '—';
  if (tick >= 1_000_000) {
    return `#${(tick / 1_000_000).toFixed(1)}M`;
  }
  if (tick >= 10_000) {
    return `#${(tick / 1_000).toFixed(1)}k`;
  }
  return `#${Math.round(tick).toLocaleString('en-US')}`;
}
