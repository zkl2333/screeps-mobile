import {normalizeRoomPreviewKey, type OverviewRoomPreviewInput} from './profile-room-preview.ts';
import {parseRoomName} from './world-coords.ts';

export const ROOM_BOOKMARKS_LIMIT = 200;
export const ROOM_BOOKMARK_NOTE_MAX_LENGTH = 40;
export const ROOM_BOOKMARKS_SCHEMA_VERSION = 1;

export interface RoomBookmark {
  shard: string;
  roomName: string;
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface RoomBookmarkTarget {
  shard: string;
  roomName: string;
}

export interface NormalizedRoomBookmarkTarget {
  shard: string;
  roomName: string;
  key: string;
}

export interface RoomBookmarksPayload {
  version: typeof ROOM_BOOKMARKS_SCHEMA_VERSION;
  buckets: Record<string, RoomBookmark[]>;
}

export type OverviewRoomsSectionTab = 'owned' | 'bookmarks' | 'assets';

export interface DemoRoomBookmarkNotes {
  remote?: string;
  highway?: string;
  neighbor?: string;
}

function normalizeTimestamp(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.trunc(value);
  }
  return fallback;
}

export function getRoomBookmarkKey(shard: string, roomName: string): string {
  return normalizeRoomPreviewKey(shard, roomName);
}

export function normalizeRoomBookmarkTarget(
  shard: string | null | undefined,
  roomName: string | null | undefined,
): NormalizedRoomBookmarkTarget | null {
  if (typeof shard !== 'string' || typeof roomName !== 'string') return null;
  const cleanShard = shard.trim();
  if (!cleanShard) return null;
  const parsed = parseRoomName(roomName);
  if (!parsed) return null;
  const cleanRoomName = parsed.roomName;
  return {
    shard: cleanShard,
    roomName: cleanRoomName,
    key: getRoomBookmarkKey(cleanShard, cleanRoomName),
  };
}

/**
 * Collapses newlines/tabs/repeated whitespace into single spaces, trims,
 * and caps length by Unicode code points so surrogate pairs are never split.
 */
export function sanitizeRoomBookmarkNote(note: string | null | undefined): string | undefined {
  if (typeof note !== 'string') return undefined;
  const collapsed = note.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!collapsed) return undefined;
  const chars = Array.from(collapsed);
  if (chars.length <= ROOM_BOOKMARK_NOTE_MAX_LENGTH) {
    return collapsed;
  }
  return chars.slice(0, ROOM_BOOKMARK_NOTE_MAX_LENGTH).join('').trim() || undefined;
}

export function findRoomBookmark(
  list: readonly RoomBookmark[],
  shard: string,
  roomName: string,
): RoomBookmark | undefined {
  const normalized = normalizeRoomBookmarkTarget(shard, roomName);
  if (!normalized) return undefined;
  return list.find(
    item => getRoomBookmarkKey(item.shard, item.roomName) === normalized.key,
  );
}

export function isRoomBookmarked(
  list: readonly RoomBookmark[],
  shard: string,
  roomName: string,
): boolean {
  return Boolean(findRoomBookmark(list, shard, roomName));
}

export function toggleRoomBookmark(
  list: readonly RoomBookmark[],
  target: RoomBookmarkTarget,
  now = Date.now(),
): RoomBookmark[] {
  const normalized = normalizeRoomBookmarkTarget(target.shard, target.roomName);
  if (!normalized) return [...list];

  const existingIndex = list.findIndex(
    item => getRoomBookmarkKey(item.shard, item.roomName) === normalized.key,
  );
  if (existingIndex >= 0) {
    return list.filter((_, idx) => idx !== existingIndex);
  }

  const ts = normalizeTimestamp(now, Date.now());
  const nextItem: RoomBookmark = {
    shard: normalized.shard,
    roomName: normalized.roomName,
    createdAt: ts,
    updatedAt: ts,
  };
  return [nextItem, ...list].slice(0, ROOM_BOOKMARKS_LIMIT);
}

export function removeRoomBookmark(
  list: readonly RoomBookmark[],
  target: RoomBookmarkTarget,
): RoomBookmark[] {
  const normalized = normalizeRoomBookmarkTarget(target.shard, target.roomName);
  if (!normalized) return [...list];
  const next = list.filter(
    item => getRoomBookmarkKey(item.shard, item.roomName) !== normalized.key,
  );
  return next.length === list.length ? [...list] : next;
}

export function upsertRoomBookmarkNote(
  list: readonly RoomBookmark[],
  target: RoomBookmarkTarget,
  note: string | null | undefined,
  now = Date.now(),
): RoomBookmark[] {
  const normalized = normalizeRoomBookmarkTarget(target.shard, target.roomName);
  if (!normalized) return [...list];

  const index = list.findIndex(
    item => getRoomBookmarkKey(item.shard, item.roomName) === normalized.key,
  );
  if (index < 0) return [...list];

  const cleanNote = sanitizeRoomBookmarkNote(note);
  const current = list[index];
  if (current.note === cleanNote) return [...list];

  const ts = normalizeTimestamp(now, Date.now());
  const updated: RoomBookmark = {
    shard: current.shard,
    roomName: current.roomName,
    ...(cleanNote ? {note: cleanNote} : {}),
    createdAt: current.createdAt,
    updatedAt: ts,
  };
  const next = list.slice();
  next[index] = updated;
  return next;
}

export function moveRoomBookmark(
  list: readonly RoomBookmark[],
  target: RoomBookmarkTarget,
  direction: 'up' | 'down',
): RoomBookmark[] {
  const normalized = normalizeRoomBookmarkTarget(target.shard, target.roomName);
  if (!normalized) return [...list];

  const index = list.findIndex(
    item => getRoomBookmarkKey(item.shard, item.roomName) === normalized.key,
  );
  if (index < 0) return [...list];

  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= list.length) return [...list];

  const next = list.slice();
  const [item] = next.splice(index, 1);
  next.splice(targetIndex, 0, item);
  return next;
}

export function pinRoomBookmarkToTop(
  list: readonly RoomBookmark[],
  target: RoomBookmarkTarget,
): RoomBookmark[] {
  const normalized = normalizeRoomBookmarkTarget(target.shard, target.roomName);
  if (!normalized) return [...list];

  const index = list.findIndex(
    item => getRoomBookmarkKey(item.shard, item.roomName) === normalized.key,
  );
  if (index <= 0) return [...list];

  const next = list.slice();
  const [item] = next.splice(index, 1);
  next.unshift(item);
  return next;
}

export function filterRoomBookmarksByShard(
  list: readonly RoomBookmark[],
  selectedShard?: string | null,
): RoomBookmark[] {
  const targetShard = typeof selectedShard === 'string' ? selectedShard.trim() : '';
  if (!targetShard || targetShard === 'all') {
    return list.slice();
  }
  return list.filter(item => item.shard.trim() === targetShard);
}

export function normalizeRoomBookmarkList(
  rawList: unknown,
  fallbackNow = 0,
): RoomBookmark[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const out: RoomBookmark[] = [];

  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const normalized = normalizeRoomBookmarkTarget(
      typeof entry.shard === 'string' ? entry.shard : null,
      typeof entry.roomName === 'string' ? entry.roomName : null,
    );
    if (!normalized || seen.has(normalized.key)) continue;
    seen.add(normalized.key);

    const cleanNote = sanitizeRoomBookmarkNote(
      typeof entry.note === 'string' ? entry.note : undefined,
    );
    const createdAt = normalizeTimestamp(entry.createdAt, fallbackNow);
    const updatedAt = normalizeTimestamp(entry.updatedAt, createdAt);

    out.push({
      shard: normalized.shard,
      roomName: normalized.roomName,
      ...(cleanNote ? {note: cleanNote} : {}),
      createdAt,
      updatedAt,
    });

    if (out.length >= ROOM_BOOKMARKS_LIMIT) break;
  }

  return out;
}

export function parseRoomBookmarksPayload(raw: unknown): Record<string, RoomBookmark[]> {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return {};
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {};
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }

  const root = parsed as Record<string, unknown>;
  const rawBuckets = root.buckets;
  if (!rawBuckets || typeof rawBuckets !== 'object' || Array.isArray(rawBuckets)) {
    return {};
  }

  const buckets: Record<string, RoomBookmark[]> = {};
  for (const [rawKey, rawList] of Object.entries(rawBuckets as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (!key || !Array.isArray(rawList)) continue;
    buckets[key] = normalizeRoomBookmarkList(rawList);
  }
  return buckets;
}

export function serializeRoomBookmarksPayload(
  buckets: Readonly<Record<string, readonly RoomBookmark[]>>,
): string {
  const cleaned: Record<string, RoomBookmark[]> = {};
  for (const [rawKey, rawList] of Object.entries(buckets)) {
    const key = rawKey.trim();
    if (!key) continue;
    cleaned[key] = normalizeRoomBookmarkList(rawList);
  }
  const payload: RoomBookmarksPayload = {
    version: ROOM_BOOKMARKS_SCHEMA_VERSION,
    buckets: cleaned,
  };
  return JSON.stringify(payload);
}

/**
 * Seeds realistic sample bookmarks for an untouched Demo Mode bucket so users
 * can try filtering, `roomMap2` previews, quick jumping, note editing, and removal.
 */
export function buildDemoRoomBookmarks(
  now = Date.now(),
  notes: DemoRoomBookmarkNotes = {},
): RoomBookmark[] {
  const ts = normalizeTimestamp(now, Date.now());
  const remoteNote = sanitizeRoomBookmarkNote(notes.remote ?? 'Remote');
  const highwayNote = sanitizeRoomBookmarkNote(notes.highway ?? 'Highway');
  const neighborNote = sanitizeRoomBookmarkNote(notes.neighbor ?? 'Neighbor');

  return [
    {
      shard: 'shard0',
      roomName: 'W14N22',
      ...(remoteNote ? {note: remoteNote} : {}),
      createdAt: ts - 120_000,
      updatedAt: ts - 120_000,
    },
    {
      shard: 'shard0',
      roomName: 'W10N20',
      ...(highwayNote ? {note: highwayNote} : {}),
      createdAt: ts - 240_000,
      updatedAt: ts - 240_000,
    },
    {
      shard: 'shard0',
      roomName: 'W15N23',
      ...(neighborNote ? {note: neighborNote} : {}),
      createdAt: ts - 360_000,
      updatedAt: ts - 360_000,
    },
  ];
}

/**
 * Selects the exact room list that Overview should subscribe to via `roomMap2`
 * based on the active section tab (`owned` vs `bookmarks`) so hidden sections
 * never consume redundant WebSocket subscriptions.
 */
export function buildOverviewSubscriptionTargets(params: {
  section: OverviewRoomsSectionTab;
  ownedRooms: readonly OverviewRoomPreviewInput[] | null | undefined;
  bookmarks: readonly RoomBookmark[] | null | undefined;
}): OverviewRoomPreviewInput[] {
  if (params.section === 'assets') {
    return [];
  }
  if (params.section === 'bookmarks') {
    const list = params.bookmarks ?? [];
    return list.map(item => ({shard: item.shard, name: item.roomName}));
  }
  return Array.isArray(params.ownedRooms) ? [...params.ownedRooms] : [];
}
