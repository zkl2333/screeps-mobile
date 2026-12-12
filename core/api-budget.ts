import type {PersistentCacheStorage} from './persistent-cache.ts';
import type {RateLimitSnapshot} from './rate-limit.ts';

const minute = 60_000;
const hour = 60 * minute;
const warmThreshold = 96 * 0.8;
const interactiveCeiling = 180;
const untrackedRequest = Symbol();

export class ApiBudget {
  private requests: Array<{time: number; terrain: boolean; stats: boolean; warm: boolean}> = [];
  private freezeUntil = 0;
  private coldUntil = 0;
  private probe?: symbol;
  private active = 0;
  private speculative = 0;
  private waiters = new Set<() => void>();

  // Only short map/room requests use these slots. Occupancy is tracked separately from quotas.
  claim(warm: boolean, signal?: AbortSignal | null): (() => void) | Promise<() => void> {
    if (this.active < 4 && (!warm || !this.speculative)) {
      this.active++;
      if (warm) this.speculative++;
      return () => {
        this.active--;
        if (warm) this.speculative--;
        for (const wake of [...this.waiters]) wake();
      };
    }
    return new Promise((resolve, reject) => {
      const cancel = () => {
        this.waiters.delete(wake);
        reject(new Error('Aborted'));
      };
      const wake = () => {
        if (this.active >= 4 || (warm && this.speculative)) return;
        signal?.removeEventListener('abort', cancel);
        this.waiters.delete(wake);
        resolve(this.claim(warm, signal));
      };
      if (signal?.aborted) return cancel();
      signal?.addEventListener('abort', cancel, {once: true});
      this.waiters.add(wake);
    });
  }

  private storage?: PersistentCacheStorage;
  private scheduled?: ReturnType<typeof setTimeout>;
  private restoring?: Promise<void>;

  restore(storage: PersistentCacheStorage) {
    if (this.storage) return;
    this.storage = storage;
    this.restoring = storage.read().then(raw => {
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!Array.isArray(saved.requests)) return;
      this.requests = saved.requests.filter((r: any) => r && Date.now() - r.time < hour).concat(this.requests);
      this.freezeUntil = Math.max(this.freezeUntil, Number(saved.freezeUntil) || 0);
      this.coldUntil = Math.max(this.coldUntil, Number(saved.coldUntil) || 0);
    }).catch(() => {}).finally(() => { this.restoring = undefined; });
  }

  get ready() { return this.restoring; }

  private persist() {
    const storage = this.storage;
    if (!storage || this.scheduled) return;
    this.scheduled = setTimeout(() => {
      this.scheduled = undefined;
      void storage.write(JSON.stringify({requests: this.requests, freezeUntil: this.freezeUntil,
        coldUntil: this.coldUntil})).catch(() => {});
    }, 300);
  }

  private remaining = new Map<string, {count: number; until: number}>();

  reserve(endpoint: string, warm: boolean, now: number, requestId = untrackedRequest): boolean {
    if (now < this.freezeUntil || (warm && now < this.coldUntil) || this.probe) return false;
    const terrain = endpoint === '/api/game/room-terrain';
    const stats = endpoint === '/api/game/map-stats';
    if (warm && (stats || this.freezeUntil)) return false;
    const server = this.remaining.get(endpoint);
    if (server && server.until > now && server.count <= 0) return false;
    this.requests = this.requests.filter(r => now - r.time < (r.terrain || r.stats ? hour : minute));
    const recent = this.requests.filter(r => now - r.time < minute);
    if (recent.length >= (warm ? warmThreshold : interactiveCeiling)) return false;
    if (warm && recent.filter(r => r.warm).length >= 6) return false;
    if (terrain && (this.requests.filter(r => r.terrain).length >= 300 ||
        (warm && this.requests.filter(r => r.warm && r.terrain).length >= 30))) return false;
    if (stats && this.requests.filter(r => r.stats).length >= 48) return false;
    if (server && server.until > now) server.count--;
    this.requests.push({time: now, warm, terrain, stats});
    this.persist();
    if (this.freezeUntil) this.probe = requestId;
    return true;
  }

  // A cancelled probe leaves the expired freeze marker for the next interactive request.
  // Older in-flight requests cannot release or complete somebody else's probe.
  cancelProbe(requestId = untrackedRequest) {
    if (this.probe === requestId) this.probe = undefined;
  }

  observe(endpoint: string, status: number, limit: RateLimitSnapshot | null, now: number, requestId = untrackedRequest) {
    const until = Math.max(limit?.resetAtMs ?? 0, now + (limit?.retryAfterMs ?? 0));
    const reset = until > now ? until : now + minute;
    if (status === 429 || limit?.isRateLimited) {
      this.freezeUntil = Math.max(this.freezeUntil, reset);
      this.coldUntil = Math.max(this.coldUntil, reset);
      this.probe = undefined;
    } else if (this.probe && this.probe === requestId) {
      this.freezeUntil = status ? 0 : now + minute;
      this.probe = undefined;
    }
    this.persist();
    if (limit?.remaining != null) {
      const previous = this.remaining.get(endpoint);
      const count = previous && previous.until > now ? Math.min(previous.count, limit.remaining) : limit.remaining;
      const expires = Math.max(previous?.until ?? 0, reset);
      this.remaining.set(endpoint, {count, until: expires});
      if (limit.limit && count <= limit.limit * 0.2) this.coldUntil = Math.max(this.coldUntil, expires);
    }
  }
}

// Bounded, process-local scopes. Credentials never enter serialized keys or diagnostics.
const scopes: Array<{server: string; token?: string; budget: ApiBudget}> = [];
export function releaseBudget(server: string, token: string) {
  const index = scopes.findIndex(s => s.server === server && s.token === token);
  if (index >= 0) scopes.splice(index, 1);
}

export function budgetFor(server: string, token?: string) {
  const index = scopes.findIndex(s => s.server === server && s.token === token);
  const scope = index < 0 ? {server, token, budget: new ApiBudget()} : scopes.splice(index, 1)[0];
  scopes.unshift(scope);
  scopes.length = Math.min(scopes.length, 8);
  return scope.budget;
}
