import {estimateUtf8ByteLength} from './persistent-cache.ts';
import {normalizeServerUrl} from './screeps-routing.ts';
import type {ScreepsApiClient} from './screeps-api.ts';
import type {ScreepsWsClient, ScreepsWsStatus} from './screeps-ws.ts';
import type {RoomData} from './room-frame-policy.ts';

export function roomKey(server: string, account: string, shard: string, room: string, mode: string) {
  return JSON.stringify([normalizeServerUrl(server), account, shard.trim(), room.trim().toUpperCase(), mode]);
}

interface Snapshot {
  data: RoomData;
  terrain: string | null;
  at: number;
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export class RoomCache {
  private entries = new Map<string, Snapshot>();
  clear() { this.entries.clear(); }
  read(key: string, now: number) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    if (now - entry.at > 15_000) return;
    this.entries.set(key, entry);
    return {at: entry.at, terrain: entry.terrain, data: now - entry.at <= 3000 ? entry.data : null};
  }
  put(key: string, entry: Snapshot) {
    this.entries.delete(key);
    const json = JSON.stringify(entry);
    if (json.length > 512 * 1024 || estimateUtf8ByteLength(json) > 512 * 1024) return;
    // Own the copy. The reducer always creates new records for changed IDs.
    this.entries.set(key, freeze(JSON.parse(json)));
    if (this.entries.size > 3) this.entries.delete(this.entries.keys().next().value!);
  }
}

export class SharedRequests<T> {
  private active = new Map<string, {controller: AbortController; promise: Promise<T>; count: number}>();
  clear() {
    for (const item of this.active.values()) item.controller.abort();
    this.active.clear();
  }
  run(key: string, signal: AbortSignal, load: (signal: AbortSignal) => Promise<T>) {
    if (signal.aborted) return Promise.reject(new Error('Aborted'));
    let item = this.active.get(key);
    if (!item) {
      const controller = new AbortController();
      item = {controller, count: 0, promise: load(controller.signal).finally(() => {
        if (this.active.get(key) === item) this.active.delete(key);
      })};
      this.active.set(key, item);
    }
    item.count++;
    const release = () => {
      if (--item.count === 0 && this.active.get(key) === item) {
        this.active.delete(key);
        item.controller.abort();
      }
    };
    signal.addEventListener('abort', release, {once: true});
    return item.promise.finally(() => signal.removeEventListener('abort', release));
  }
}

export const terrainRequests = new SharedRequests<string | null>();
export const snapshotRequests = new SharedRequests<Awaited<ReturnType<ScreepsApiClient['getRoomObjects']>>>();
export const roomCache = new RoomCache();
const clocks = new Map<string, {at: number; time: number}>();
const clockRequests = new SharedRequests<{time: number}>();

export function clearRoomRequests() {
  clocks.clear();
  clockRequests.clear();
  terrainRequests.clear();
  snapshotRequests.clear();
}

export async function roomClock(api: ScreepsApiClient, shard: string, signal: AbortSignal) {
  const key = JSON.stringify([api.serverUrl, shard]);
  const clock = clocks.get(key);
  if (clock && Date.now() - clock.at < 2000) return clock;
  const result = await clockRequests.run(key, signal, signal => api.getGameTime(shard, {signal}));
  if (!signal.aborted && result.time > 0) clocks.set(key, {time: result.time, at: Date.now()});
  return result;
}

type Listener = (status: ScreepsWsStatus) => void;
type Client = Pick<ScreepsWsClient, 'start' | 'stop' | 'getStatus' | 'subscribeChannel'>;

export class RoomConnections {
  private client?: Client;
  private key?: string;
  private listeners = new Set<Listener>();
  private timer?: ReturnType<typeof setTimeout>;
  private foreground = true;

  setForeground(active: boolean) {
    this.foreground = active;
    if (!active && !this.listeners.size) this.stop();
  }

  stop() {
    clearTimeout(this.timer);
    this.listeners.clear();
    const previous = this.client;
    this.client = undefined;
    previous?.stop();
  }

  acquire(key: string, create: (notify: Listener) => Client, notify: Listener) {
    if (key !== this.key) this.stop();
    clearTimeout(this.timer);
    this.key = key;
    const listener: Listener = status => notify(status);
    this.listeners.add(listener);
    const fresh = !this.client;
    const client: Client = this.client ??= create(status => {
      if (client !== this.client) return;
      if (!this.listeners.size && !status.authenticated) this.stop();
      else this.listeners.forEach(fn => fn(status));
    });
    notify(client.getStatus());
    if (fresh) void client.start();
    let unsubscribe: (() => void) | undefined;
    return {
      subscribe: (channel: string, handle: (event: any) => void) => {
        if (!this.listeners.has(listener)) return;
        unsubscribe?.();
        unsubscribe = client.subscribeChannel(channel, handle);
      },
      release: () => {
        if (!this.listeners.delete(listener)) return;
        unsubscribe?.();
        if (this.listeners.size) return;
        if (!this.foreground || !client.getStatus().authenticated) this.stop();
        else this.timer = setTimeout(() => this.stop(), 8000);
      },
    };
  }
}
