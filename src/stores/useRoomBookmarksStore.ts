import {create} from 'zustand';

import {t} from '@core/i18n';
import {
  buildDemoRoomBookmarks,
  isRoomBookmarked,
  moveRoomBookmark,
  parseRoomBookmarksPayload,
  pinRoomBookmarkToTop,
  removeRoomBookmark,
  serializeRoomBookmarksPayload,
  toggleRoomBookmark,
  upsertRoomBookmarkNote,
  type RoomBookmark,
} from '@core/room-bookmarks';
import {createPlatformUserDataStorage} from '@/utils/user-data-storage';

const storage = createPlatformUserDataStorage({
  fileName: 'room-bookmarks-v1.json',
  webKey: 'room_bookmarks_v1',
});

const buckets: Record<string, RoomBookmark[]> = {};
const dirtyKeysBeforeHydrate = new Set<string>();
const bucketGenerations = new Map<string, symbol>();

let hydratePromise: Promise<void> | null = null;
let hydrateSettled = false;
let writes: Promise<void> = Promise.resolve();
let activeIsDemo = false;

function getBucketGeneration(key: string): symbol {
  let token = bucketGenerations.get(key);
  if (!token) {
    token = Symbol(key);
    bucketGenerations.set(key, token);
  }
  return token;
}

function rotateBucketGeneration(key: string): void {
  bucketGenerations.set(key, Symbol(key));
}

function buildLocalizedDemoBookmarks(): RoomBookmark[] {
  return buildDemoRoomBookmarks(Date.now(), {
    remote: t('components.roomBookmarks.demoNoteRemote'),
    highway: t('components.roomBookmarks.demoNoteHighway'),
    neighbor: t('components.roomBookmarks.demoNoteNeighbor'),
  });
}

function schedulePersist(): Promise<void> {
  const ready = !hydrateSettled && hydratePromise ? hydratePromise : Promise.resolve();
  const nextWrite = Promise.all([writes, ready]).then(() =>
    storage.write(serializeRoomBookmarksPayload(buckets)),
  );
  writes = nextWrite.then(
    () => undefined,
    () => undefined,
  );
  return writes;
}

function readBucketSnapshot(key: string | null): RoomBookmark[] {
  if (!key) return [];
  const list = buckets[key];
  return Array.isArray(list) ? list.slice() : [];
}

interface RoomBookmarksState {
  hydrated: boolean;
  activeBucketKey: string | null;
  bookmarks: RoomBookmark[];

  hydrateBookmarks: () => Promise<void>;
  activateBookmarksBucket: (bucketKey: string | null, isDemo?: boolean) => void;
  dropBookmarksBucket: (bucketKey: string) => Promise<void>;
  toggleBookmark: (shard: string, roomName: string) => boolean;
  updateBookmarkNote: (shard: string, roomName: string, note: string) => void;
  moveBookmark: (shard: string, roomName: string, direction: 'up' | 'down') => void;
  pinBookmarkToTop: (shard: string, roomName: string) => void;
  removeBookmark: (shard: string, roomName: string) => void;
}

export const useRoomBookmarksStore = create<RoomBookmarksState>((set, get) => {
  const seedDemoIfUntouched = (): boolean => {
    if (Object.hasOwn(buckets, 'demo') || dirtyKeysBeforeHydrate.has('demo')) {
      return false;
    }
    buckets.demo = buildLocalizedDemoBookmarks();
    void schedulePersist();
    return true;
  };

  const commitBucketList = (key: string, nextList: RoomBookmark[], expectedGen: symbol) => {
    if (getBucketGeneration(key) !== expectedGen) return;
    if (!get().hydrated) {
      dirtyKeysBeforeHydrate.add(key);
    }
    buckets[key] = nextList;
    if (get().activeBucketKey === key) {
      set({bookmarks: nextList.slice()});
    }
    void schedulePersist();
  };

  return {
    hydrated: false,
    activeBucketKey: null,
    bookmarks: [],

    hydrateBookmarks: () => {
      if (get().hydrated) return Promise.resolve();
      if (hydratePromise) return hydratePromise;

      hydratePromise = (async () => {
        try {
          const raw = await storage.read();
          const parsed = parseRoomBookmarksPayload(raw);
          for (const [key, list] of Object.entries(parsed)) {
            if (!dirtyKeysBeforeHydrate.has(key)) {
              buckets[key] = list;
            }
          }
        } catch {
          // Ignore malformed persisted data; keep in-memory state intact.
        } finally {
          hydrateSettled = true;
          const currentKey = get().activeBucketKey;
          if (activeIsDemo && currentKey === 'demo') {
            seedDemoIfUntouched();
          }
          set({
            hydrated: true,
            bookmarks: readBucketSnapshot(currentKey),
          });
        }
      })();

      return hydratePromise;
    },

    activateBookmarksBucket: (bucketKey, isDemo = false) => {
      const cleanKey = typeof bucketKey === 'string' ? bucketKey.trim() : '';
      const nextKey = cleanKey || null;
      activeIsDemo = Boolean(nextKey && (isDemo || nextKey === 'demo'));

      if (nextKey) {
        getBucketGeneration(nextKey);
      }

      if (activeIsDemo && nextKey === 'demo' && get().hydrated) {
        seedDemoIfUntouched();
      }

      set({
        activeBucketKey: nextKey,
        bookmarks: readBucketSnapshot(nextKey),
      });
    },

    dropBookmarksBucket: bucketKey => {
      const cleanKey = typeof bucketKey === 'string' ? bucketKey.trim() : '';
      if (!cleanKey) return Promise.resolve();

      rotateBucketGeneration(cleanKey);
      if (!get().hydrated) {
        dirtyKeysBeforeHydrate.add(cleanKey);
      }
      delete buckets[cleanKey];

      if (get().activeBucketKey === cleanKey) {
        set({bookmarks: []});
      }

      return schedulePersist();
    },

    toggleBookmark: (shard, roomName) => {
      const key = get().activeBucketKey;
      if (!key) return false;
      const expectedGen = getBucketGeneration(key);
      const current = buckets[key] ?? [];
      const next = toggleRoomBookmark(current, {shard, roomName});
      if (next.length === current.length) return isRoomBookmarked(current, shard, roomName);
      commitBucketList(key, next, expectedGen);
      return isRoomBookmarked(next, shard, roomName);
    },

    updateBookmarkNote: (shard, roomName, note) => {
      const key = get().activeBucketKey;
      if (!key) return;
      const expectedGen = getBucketGeneration(key);
      const current = buckets[key] ?? [];
      const next = upsertRoomBookmarkNote(current, {shard, roomName}, note);
      commitBucketList(key, next, expectedGen);
    },

    moveBookmark: (shard, roomName, direction) => {
      const key = get().activeBucketKey;
      if (!key) return;
      const expectedGen = getBucketGeneration(key);
      const current = buckets[key] ?? [];
      const next = moveRoomBookmark(current, {shard, roomName}, direction);
      commitBucketList(key, next, expectedGen);
    },

    pinBookmarkToTop: (shard, roomName) => {
      const key = get().activeBucketKey;
      if (!key) return;
      const expectedGen = getBucketGeneration(key);
      const current = buckets[key] ?? [];
      const next = pinRoomBookmarkToTop(current, {shard, roomName});
      commitBucketList(key, next, expectedGen);
    },

    removeBookmark: (shard, roomName) => {
      const key = get().activeBucketKey;
      if (!key) return;
      const expectedGen = getBucketGeneration(key);
      const current = buckets[key] ?? [];
      const next = removeRoomBookmark(current, {shard, roomName});
      if (next.length === current.length) return;
      commitBucketList(key, next, expectedGen);
    },
  };
});
