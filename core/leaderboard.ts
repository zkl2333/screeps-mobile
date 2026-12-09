import type {OfficialBadgeParams} from './badge.ts';
import {computeGclProgress, computeGplProgress} from './format.ts';
import type {
  ScreepsLeaderboardEntryRaw,
  ScreepsLeaderboardFindResponse,
  ScreepsLeaderboardListResponse,
  ScreepsLeaderboardSeasonsResponse,
  ScreepsLeaderboardUserMeta,
  ScreepsScoreboardListResponse,
  ScreepsUserFindResponse,
  ScreepsUserRoomsResponse,
} from './screeps-api.ts';

export type LeaderboardTabMode = 'world' | 'power' | 'scoreboard';

export interface LeaderboardSeason {
  id: string;
  label: string;
  date: string;
}

export interface LeaderboardEntry {
  id: string;
  rank: number;
  userId: string;
  username: string;
  score: number;
  badge: OfficialBadgeParams | null;
  gcl: number;
  power: number;
}

export interface LeaderboardFindResult {
  rank: number;
  score: number;
  season: string | null;
}

export interface PlayerProfileSummary {
  userId: string;
  username: string;
  badge: OfficialBadgeParams | null;
  gcl: number;
  power: number;
  gclLevel: number;
  gclProgressPercent: number;
  gplLevel: number;
  gplProgressPercent: number;
  worldRank: number | null;
  worldScore: number | null;
  powerRank: number | null;
  powerScore: number | null;
  season: string | null;
  roomsByShard: Record<string, string[]>;
  totalRooms: number;
}

export function normalizeLeaderboardSeasons(
  payload: ScreepsLeaderboardSeasonsResponse | null | undefined,
): LeaderboardSeason[] {
  const raw = payload?.seasons ?? [];
  const seen = new Set<string>();
  const seasons: LeaderboardSeason[] = [];

  for (const item of raw) {
    const id = String(item?._id || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    seasons.push({
      id,
      label: String(item?.name || id),
      date: String(item?.date || ''),
    });
  }

  return seasons.sort((a, b) => b.id.localeCompare(a.id));
}

export function pickLatestSeasonId(seasons: LeaderboardSeason[]): string | null {
  return seasons[0]?.id ?? null;
}

function parseZeroBasedRank(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

export function normalizeLeaderboardEntries(
  payload: ScreepsLeaderboardListResponse | ScreepsScoreboardListResponse | null | undefined,
  offset = 0,
): {
  entries: LeaderboardEntry[];
  totalCount: number;
} {
  const rawList: ScreepsLeaderboardEntryRaw[] = payload?.list ?? [];
  const users: Record<string, ScreepsLeaderboardUserMeta> = payload?.users ?? {};

  const entries: LeaderboardEntry[] = rawList.map((item, idx) => {
    const userId = String(item?.user || item?._id || `unknown_${offset + idx}`);
    const userMeta = users[userId];
    const rawRank = parseZeroBasedRank(item?.rank);
    const rank = rawRank !== null ? rawRank + 1 : offset + idx + 1;
    const score = Number(item?.score ?? 0) || 0;

    return {
      id: String(item?._id || `${userId}_${rank}`),
      rank,
      userId,
      username: String(userMeta?.username || item?.username || userId),
      score,
      badge: userMeta?.badge && typeof userMeta.badge === 'object' ? userMeta.badge : null,
      gcl: Number(userMeta?.gcl ?? 0) || 0,
      power: Number(userMeta?.power ?? 0) || 0,
    };
  });

  entries.sort((a, b) => a.rank - b.rank);

  const rawCount = Number(
    (payload as ScreepsLeaderboardListResponse | undefined)?.count ??
      (payload as ScreepsScoreboardListResponse | undefined)?.total ??
      entries.length,
  );

  return {
    entries,
    totalCount: Number.isFinite(rawCount) ? Math.max(entries.length, rawCount) : entries.length,
  };
}

export function normalizeLeaderboardFindRank(
  payload: ScreepsLeaderboardFindResponse | null | undefined,
  preferredSeason?: string | null,
): LeaderboardFindResult | null {
  if (!payload) return null;

  if (Array.isArray(payload.list) && payload.list.length > 0) {
    const sorted = [...payload.list].sort((a, b) =>
      String(b.season || '').localeCompare(String(a.season || '')),
    );
    const matched =
      (preferredSeason ? sorted.find(item => item.season === preferredSeason) : null) ?? sorted[0];
    const matchedRank = matched ? parseZeroBasedRank(matched.rank) : null;
    if (!matched || matchedRank === null) return null;
    return {
      rank: matchedRank + 1,
      score: Number(matched.score ?? 0) || 0,
      season: matched.season ? String(matched.season) : null,
    };
  }

  const payloadRank = parseZeroBasedRank(payload.rank);
  if (payloadRank !== null) {
    return {
      rank: payloadRank + 1,
      score: Number(payload.score ?? 0) || 0,
      season: payload.season ? String(payload.season) : preferredSeason ?? null,
    };
  }

  return null;
}

export function normalizeUserRoomsByShard(
  payload: ScreepsUserRoomsResponse | null | undefined,
  defaultShard = 'shard0',
): Record<string, string[]> {
  const result: Record<string, string[]> = {};

  if (payload?.shards && typeof payload.shards === 'object') {
    for (const [shard, rooms] of Object.entries(payload.shards)) {
      if (!Array.isArray(rooms)) continue;
      const cleaned = rooms.map(r => String(r).trim()).filter(Boolean);
      if (cleaned.length > 0) {
        result[shard] = cleaned;
      }
    }
  } else if (Array.isArray(payload?.rooms) && payload.rooms.length > 0) {
    const cleaned = payload.rooms.map(r => String(r).trim()).filter(Boolean);
    if (cleaned.length > 0) {
      result[defaultShard] = cleaned;
    }
  }

  return result;
}

export function buildPlayerProfileSummary(params: {
  user: ScreepsUserFindResponse['user'] | ScreepsLeaderboardUserMeta | null | undefined;
  worldFind?: LeaderboardFindResult | null;
  powerFind?: LeaderboardFindResult | null;
  roomsPayload?: ScreepsUserRoomsResponse | null;
  season?: string | null;
  defaultShard?: string;
}): PlayerProfileSummary | null {
  const user = params.user;
  if (!user?._id) return null;

  const gcl = Number(user.gcl ?? 0) || 0;
  const power = Number(user.power ?? 0) || 0;
  const gclProgress = computeGclProgress(gcl);
  const gplProgress = computeGplProgress(power);
  const roomsByShard = normalizeUserRoomsByShard(params.roomsPayload, params.defaultShard ?? 'shard0');
  const totalRooms = Object.values(roomsByShard).reduce((acc, list) => acc + list.length, 0);

  return {
    userId: String(user._id),
    username: String(user.username || user._id),
    badge: user.badge && typeof user.badge === 'object' ? user.badge : null,
    gcl,
    power,
    gclLevel: gclProgress.level,
    gclProgressPercent: gclProgress.progressPercent,
    gplLevel: gplProgress.level,
    gplProgressPercent: gplProgress.progressPercent,
    worldRank: params.worldFind?.rank ?? null,
    worldScore: params.worldFind?.score ?? null,
    powerRank: params.powerFind?.rank ?? null,
    powerScore: params.powerFind?.score ?? null,
    season: params.season ?? params.worldFind?.season ?? params.powerFind?.season ?? null,
    roomsByShard,
    totalRooms,
  };
}
