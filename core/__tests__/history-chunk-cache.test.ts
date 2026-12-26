import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildHistoryChunkFileName,
  buildHistoryChunkKey,
  HistoryChunkCache,
  type HistoryChunkCacheOptions,
  type HistoryChunkDiskStorage,
} from '../history-chunk-cache.ts';
import type {ScreepsHistoryChunk} from '../room-history.ts';
import type {HistoryChunkActivitySummary} from '../room-history-timeline.ts';

const SERVER = 'https://screeps.com/';
const SHARD = 'shard3';
const ROOM = 'W1N1';

interface MemoryDiskStorage extends HistoryChunkDiskStorage {
  index: string | null;
  files: Map<string, string>;
  calls: {
    readIndex: number;
    writeIndex: number;
    readChunkFile: string[];
    writeChunkFile: string[];
    deleteChunkFile: string[];
    clearAll: number;
    cleanupLegacyFiles: number;
  };
  /** When set, `writeChunkFile` waits for this promise before landing. */
  writeGate: Promise<void> | null;
  /** When set, `clearAll` waits for this promise and only then wipes the disk (mimics a slow recursive delete). */
  clearGate: Promise<void> | null;
  /** When set, `deleteChunkFile` waits for this promise before deleting. */
  deleteGate: Promise<void> | null;
}

function createGate(): {promise: Promise<void>; release: () => void} {
  let release!: () => void;
  const promise = new Promise<void>(resolve => {
    release = resolve;
  });
  return {promise, release};
}

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

function createMemoryDisk(): MemoryDiskStorage {
  const storage: MemoryDiskStorage = {
    index: null,
    files: new Map(),
    writeGate: null,
    clearGate: null,
    deleteGate: null,
    calls: {
      readIndex: 0,
      writeIndex: 0,
      readChunkFile: [],
      writeChunkFile: [],
      deleteChunkFile: [],
      clearAll: 0,
      cleanupLegacyFiles: 0,
    },
    async readIndex() {
      storage.calls.readIndex += 1;
      return storage.index;
    },
    async writeIndex(serialized) {
      storage.calls.writeIndex += 1;
      storage.index = serialized;
    },
    async readChunkFile(fileName) {
      storage.calls.readChunkFile.push(fileName);
      return storage.files.get(fileName) ?? null;
    },
    async writeChunkFile(fileName, rawJson) {
      storage.calls.writeChunkFile.push(fileName);
      if (storage.writeGate) await storage.writeGate;
      storage.files.set(fileName, rawJson);
    },
    async deleteChunkFile(fileName) {
      storage.calls.deleteChunkFile.push(fileName);
      if (storage.deleteGate) await storage.deleteGate;
      storage.files.delete(fileName);
    },
    async listChunkFiles() {
      return Array.from(storage.files.keys());
    },
    async clearAll() {
      storage.calls.clearAll += 1;
      if (storage.clearGate) await storage.clearGate;
      storage.index = null;
      storage.files.clear();
    },
    async cleanupLegacyFiles() {
      storage.calls.cleanupLegacyFiles += 1;
    },
  };
  return storage;
}

function makeChunk(base: number, padding = 0): ScreepsHistoryChunk {
  return {
    room: ROOM,
    base,
    timestamp: 1_700_000_000_000 + base,
    ticks: {
      [String(base)]: {obj1: {x: 1, y: 2, pad: 'p'.repeat(padding)}},
      [String(base + 1)]: {obj1: {x: 2}},
    },
  };
}

function makeSummary(base: number, maxScore = 0): HistoryChunkActivitySummary {
  return {
    base,
    byTick: {},
    maxScore,
    totalDamage: 0,
    totalStructureDamage: 0,
    totalHeal: 0,
    totalDeaths: 0,
    totalSpawns: 0,
    totalBuilds: 0,
    totalRclChanges: 0,
    totalTombstones: 0,
    totalEvents: 0,
    activeTickCount: 0,
  };
}

function keyOf(base: number): string {
  const key = buildHistoryChunkKey(SERVER, SHARD, ROOM, base);
  assert.ok(key);
  return key;
}

function createCache(
  disk: MemoryDiskStorage,
  options: Partial<HistoryChunkCacheOptions> = {},
): HistoryChunkCache {
  return new HistoryChunkCache({storage: disk, indexDebounceMs: 0, ...options});
}

async function save(cache: HistoryChunkCache, base: number, padding = 0, maxScore = 0) {
  await cache.saveChunk({
    serverUrl: SERVER,
    shard: SHARD,
    roomName: ROOM,
    baseTick: base,
    rawChunk: makeChunk(base, padding),
    summary: makeSummary(base, maxScore),
  });
}

test('buildHistoryChunkFileName is deterministic, path-safe, and distinguishes servers and shards', () => {
  const a = buildHistoryChunkKey('https://a.example', 'shard0', 'w1n1', 1000)!;
  const b = buildHistoryChunkKey('https://b.example', 'shard0', 'w1n1', 1000)!;
  const c = buildHistoryChunkKey('https://a.example', 'shard1', 'w1n1', 1000)!;
  const nameA = buildHistoryChunkFileName(a, 1000);

  assert.equal(nameA, buildHistoryChunkFileName(a, 1000));
  assert.notEqual(nameA, buildHistoryChunkFileName(b, 1000));
  assert.notEqual(nameA, buildHistoryChunkFileName(c, 1000));
  assert.match(nameA, /^[0-9a-f]{16}_W1N1_1000\.json$/);

  const hostile = buildHistoryChunkKey('https://a.example', '../x', '../../etc/passwd', 5)!;
  const hostileName = buildHistoryChunkFileName(hostile, 5);
  assert.doesNotMatch(hostileName, /[\\/]/);
  assert.match(hostileName, /^[0-9a-f]{16}_[A-Z0-9]*_5\.json$/);
});

test('hydrate reads only the hot index; listRoomEntries needs zero chunk reads; loadChunk reads one chunk on demand', async () => {
  const disk = createMemoryDisk();
  const writer = createCache(disk);
  await save(writer, 1000, 0, 7);
  await save(writer, 1100, 0, 9);
  await writer.flushPersistence();

  const reader = createCache(disk);
  assert.equal(reader.isHydrated(), false);
  await reader.hydrate();
  await reader.hydrate();
  assert.equal(reader.isHydrated(), true);
  assert.equal(disk.calls.readIndex, 2); // writer + reader, each exactly once
  assert.deepEqual(disk.calls.readChunkFile, []);

  const room = reader.listRoomEntries(SERVER, SHARD, ROOM);
  assert.deepEqual(
    room.map(e => e.base),
    [1000, 1100],
  );
  assert.equal(room[0].chunkTimestamp, 1_700_000_000_000 + 1000);
  assert.equal(room[1].summary?.maxScore, 9);
  assert.deepEqual(
    reader.listRoomEntries(SERVER, SHARD, ROOM, {minBase: 1050}).map(e => e.base),
    [1100],
  );
  assert.deepEqual(reader.listRoomEntries(SERVER, 'shard0', ROOM), []);
  assert.deepEqual(disk.calls.readChunkFile, []);

  const chunk = await reader.loadChunk(keyOf(1100));
  assert.equal(chunk?.base, 1100);
  assert.deepEqual(disk.calls.readChunkFile, [room[1].fileName]);
});

test('concurrent loadChunk calls for the same key share one disk read', async () => {
  const disk = createMemoryDisk();
  const cache = createCache(disk);
  await save(cache, 1000);
  const [a, b] = await Promise.all([cache.loadChunk(keyOf(1000)), cache.loadChunk(keyOf(1000))]);
  assert.ok(a);
  assert.equal(a, b);
  assert.equal(disk.calls.readChunkFile.length, 1);
});

test('entry-count watermark evicts the least recently accessed chunk and deletes its file', async () => {
  let now = 1_000;
  const disk = createMemoryDisk();
  const cache = createCache(disk, {now: () => now, maxEntries: 2});
  await save(cache, 1000);
  now += 10;
  await save(cache, 1100);
  now += 10;
  // Touch 1000 so 1100 becomes the oldest-accessed
  assert.ok(await cache.loadChunk(keyOf(1000)));
  now += 10;
  const evictedFile = cache.getMeta(keyOf(1100))!.fileName;
  await save(cache, 1200);
  await cache.flushPersistence();

  assert.equal(cache.getEntryCount(), 2);
  assert.equal(cache.has(keyOf(1100)), false);
  assert.equal(cache.has(keyOf(1000)), true);
  assert.equal(cache.has(keyOf(1200)), true);
  assert.ok(disk.calls.deleteChunkFile.includes(evictedFile));
  assert.equal(disk.files.has(evictedFile), false);
});

test('byte watermark evicts oldest chunks, keeps the freshly written one, and keeps byte totals exact', async () => {
  let now = 1_000;
  const disk = createMemoryDisk();
  const probe = createCache(createMemoryDisk());
  await save(probe, 1000, 2_000);
  const oneChunkBytes = probe.getMeta(keyOf(1000))!.bytes;

  const cache = createCache(disk, {now: () => now, maxBytes: Math.floor(oneChunkBytes * 2.5)});
  await save(cache, 1000, 2_000);
  now += 10;
  await save(cache, 1100, 2_000);
  now += 10;
  await save(cache, 1200, 2_000);
  await cache.flushPersistence();

  assert.equal(cache.getEntryCount(), 2);
  assert.equal(cache.has(keyOf(1000)), false);
  assert.equal(cache.has(keyOf(1200)), true);
  const chunkBytes = cache.listRoomEntries(SERVER, SHARD, ROOM).reduce((sum, e) => sum + e.bytes, 0);
  assert.equal(chunkBytes, oneChunkBytes * 2);
  assert.equal(cache.getTotalBytes(), chunkBytes + Buffer.byteLength(disk.index ?? ''));
  assert.equal(disk.files.size, 2);
});

test('chunks above the single-chunk guard are not persisted and do not throw', async () => {
  const disk = createMemoryDisk();
  const cache = createCache(disk, {maxSingleChunkBytes: 500});
  await save(cache, 1000, 5_000);
  await cache.flushPersistence();
  assert.equal(cache.getEntryCount(), 0);
  assert.deepEqual(disk.calls.writeChunkFile, []);
});

test('expired entries are dropped on hydrate (with file deletion) and on loadChunk', async () => {
  let now = 1_000;
  const disk = createMemoryDisk();
  const writer = createCache(disk, {now: () => now, ttlMs: 5_000});
  await save(writer, 1000);
  now += 3_000;
  await save(writer, 1100);
  await writer.flushPersistence();
  const oldFile = writer.getMeta(keyOf(1000))!.fileName;

  now += 3_000; // 1000 is 6s old (expired), 1100 is 3s old
  const reader = createCache(disk, {now: () => now, ttlMs: 5_000});
  await reader.hydrate();
  await reader.flushPersistence();
  assert.equal(reader.has(keyOf(1000)), false);
  assert.equal(reader.has(keyOf(1100)), true);
  assert.ok(disk.calls.deleteChunkFile.includes(oldFile));

  now += 10_000;
  assert.equal(await reader.loadChunk(keyOf(1100)), null);
  assert.equal(reader.getEntryCount(), 0);
});

test('loadChunk self-heals when a chunk file is missing or corrupted', async () => {
  const disk = createMemoryDisk();
  const cache = createCache(disk);
  await save(cache, 1000);
  await save(cache, 1100);
  await cache.flushPersistence();
  const indexBytesBefore = cache.getTotalBytes();

  const missing = cache.getMeta(keyOf(1000))!;
  const corrupted = cache.getMeta(keyOf(1100))!;
  disk.files.delete(missing.fileName);
  disk.files.set(corrupted.fileName, '{"key": not json');

  assert.equal(await cache.loadChunk(keyOf(1000)), null);
  assert.equal(await cache.loadChunk(keyOf(1100)), null);
  await cache.flushPersistence();

  assert.equal(cache.getEntryCount(), 0);
  assert.ok(cache.getTotalBytes() < indexBytesBefore);
  assert.deepEqual(JSON.parse(disk.index!).entries, []);
});

test('loadChunk rejects a file whose embedded key does not match the index entry', async () => {
  const disk = createMemoryDisk();
  const cache = createCache(disk);
  await save(cache, 1000);
  const entry = cache.getMeta(keyOf(1000))!;
  disk.files.set(entry.fileName, JSON.stringify({key: 'other|key', chunk: makeChunk(1000)}));
  assert.equal(await cache.loadChunk(keyOf(1000)), null);
  assert.equal(cache.has(keyOf(1000)), false);
});

test('hydrate sweeps orphan chunk files, triggers legacy cleanup, and discards a non-v2 index', async () => {
  const disk = createMemoryDisk();
  const writer = createCache(disk);
  await save(writer, 1000);
  await writer.flushPersistence();
  disk.files.set('deadbeefdeadbeef_W9N9_5.json', '{}');

  const legacyCallsBefore = disk.calls.cleanupLegacyFiles;
  const reader = createCache(disk);
  await reader.hydrate();
  await reader.flushPersistence();
  assert.equal(disk.calls.cleanupLegacyFiles, legacyCallsBefore + 1);
  assert.equal(disk.files.has('deadbeefdeadbeef_W9N9_5.json'), false);
  assert.equal(reader.has(keyOf(1000)), true);
  assert.equal(disk.files.size, 1);

  disk.index = JSON.stringify({version: 1, entries: []});
  const reset = createCache(disk);
  await reset.hydrate();
  await reset.flushPersistence();
  assert.equal(reset.getEntryCount(), 0);
  assert.equal(disk.calls.clearAll, 1);
  assert.equal(disk.files.size, 0);
});

test('hydrate ignores index entries whose file name does not match the canonical name', async () => {
  const disk = createMemoryDisk();
  const writer = createCache(disk);
  await save(writer, 1000);
  await writer.flushPersistence();
  const payload = JSON.parse(disk.index!);
  payload.entries[0].fileName = '../../escape.json';
  disk.index = JSON.stringify(payload);

  const reader = createCache(disk);
  await reader.hydrate();
  assert.equal(reader.getEntryCount(), 0);
});

test('updateSummary refreshes the hot index and survives re-hydration', async () => {
  const disk = createMemoryDisk();
  const cache = createCache(disk);
  await save(cache, 1000, 0, 1);
  cache.updateSummary(keyOf(1000), makeSummary(1000, 42));
  assert.equal(cache.getMeta(keyOf(1000))?.summary?.maxScore, 42);
  await cache.flushPersistence();

  const reader = createCache(disk);
  await reader.hydrate();
  assert.equal(reader.getMeta(keyOf(1000))?.summary?.maxScore, 42);
  assert.deepEqual(disk.calls.readChunkFile, []);
});

test('clear() isolates in-flight saveChunk via the clear epoch and removes the stray file', async () => {
  const disk = createMemoryDisk();
  const cache = createCache(disk);
  await cache.hydrate();

  let release!: () => void;
  disk.writeGate = new Promise<void>(resolve => {
    release = resolve;
  });
  const saving = save(cache, 1000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(disk.calls.writeChunkFile.length, 1);

  const clearing = cache.clear();
  release();
  await Promise.all([saving, clearing]);
  await cache.flushPersistence();

  assert.equal(cache.getEntryCount(), 0);
  assert.equal(cache.getTotalBytes(), 0);
  assert.equal(disk.files.size, 0);
  assert.equal(disk.calls.clearAll, 1);
  assert.ok(disk.calls.cleanupLegacyFiles >= 1);
  assert.ok(disk.index === null || JSON.parse(disk.index).entries.length === 0);
});

test('without storage the cache is a harmless no-op', async () => {
  const cache = new HistoryChunkCache({storage: null});
  await cache.hydrate();
  await save(cache, 1000);
  assert.equal(cache.getEntryCount(), 0);
  assert.equal(await cache.loadChunk(keyOf(1000)), null);
  await cache.flushPersistence();
  await cache.clear();
});

test('saveChunk right after hydrate of a corrupted index waits for clearAll and is not wiped by it', async () => {
  const disk = createMemoryDisk();
  disk.index = '{"version": 2, "entries": [broken';
  disk.files.set('deadbeefdeadbeef_W9N9_5.json', '{}');
  const gate = createGate();
  disk.clearGate = gate.promise;

  const cache = createCache(disk);
  const saving = cache.hydrate().then(() => save(cache, 1000, 0, 5));
  await tick();
  await tick();
  assert.equal(disk.calls.clearAll, 1);
  assert.equal(disk.calls.writeChunkFile.length, 0); // hydrate has not been released yet
  gate.release();
  await saving;
  await cache.flushPersistence();

  const fileName = cache.getMeta(keyOf(1000))!.fileName;
  assert.equal(disk.files.has(fileName), true);
  assert.equal(disk.files.has('deadbeefdeadbeef_W9N9_5.json'), false);
  assert.equal(JSON.parse(disk.index!).entries.length, 1);

  const reader = createCache(disk);
  await reader.hydrate();
  assert.equal((await reader.loadChunk(keyOf(1000)))?.base, 1000);
  assert.equal(reader.getMeta(keyOf(1000))?.summary?.maxScore, 5);
});

test('saveChunk issued while clear() is wiping the directory waits for it and survives', async () => {
  const disk = createMemoryDisk();
  const cache = createCache(disk);
  await save(cache, 1000);
  await cache.flushPersistence();
  const gate = createGate();
  disk.clearGate = gate.promise;
  const writesBefore = disk.calls.writeChunkFile.length;

  const clearing = cache.clear();
  await tick();
  // Sync reads reflect the empty state immediately
  assert.equal(cache.getEntryCount(), 0);
  assert.equal(cache.getTotalBytes(), 0);
  assert.deepEqual(cache.listRoomEntries(SERVER, SHARD, ROOM), []);
  assert.equal(cache.isHydrated(), false);

  const saving = save(cache, 2000, 0, 3);
  await tick();
  await tick();
  assert.equal(disk.calls.writeChunkFile.length, writesBefore); // still parked behind the clear barrier

  gate.release();
  await Promise.all([clearing, saving]);
  await cache.flushPersistence();

  assert.equal(cache.getEntryCount(), 1);
  assert.equal(disk.files.size, 1);
  const reader = createCache(disk);
  await reader.hydrate();
  assert.deepEqual(
    reader.listRoomEntries(SERVER, SHARD, ROOM).map(e => e.base),
    [2000],
  );
  assert.equal((await reader.loadChunk(keyOf(2000)))?.base, 2000);
});

test('orphan sweep re-checks live state and never deletes a chunk saved while it was running', async () => {
  const disk = createMemoryDisk();
  const targetName = buildHistoryChunkFileName(keyOf(3000), 3000);
  disk.files.set('aaaaaaaaaaaaaaaa_W1N1_1.json', '{}');
  disk.files.set(targetName, '{}');
  const gate = createGate();
  disk.deleteGate = gate.promise;

  const cache = createCache(disk);
  await cache.hydrate();
  await tick(); // sweep listed both files and is parked on deleting the first orphan
  await save(cache, 3000);
  gate.release();
  await cache.flushPersistence();

  assert.equal(disk.files.has('aaaaaaaaaaaaaaaa_W1N1_1.json'), false);
  assert.equal(disk.files.has(targetName), true);
  assert.equal((await cache.loadChunk(keyOf(3000)))?.base, 3000);
});
