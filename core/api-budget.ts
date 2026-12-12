const MAX_CONCURRENT_SHORT_REQUESTS = 4;

export class ApiBudget {
  private active = 0;
  private speculative = 0;
  private waiters = new Set<() => void>();

  // Only short map/room requests use these concurrency slots.
  // No client-side quota guessing or persisted freeze state is applied.
  claim(warm: boolean, signal?: AbortSignal | null): (() => void) | Promise<() => void> {
    if (this.active < MAX_CONCURRENT_SHORT_REQUESTS && (!warm || !this.speculative)) {
      this.active++;
      if (warm) this.speculative++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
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
        if (this.active >= MAX_CONCURRENT_SHORT_REQUESTS || (warm && this.speculative)) return;
        signal?.removeEventListener('abort', cancel);
        this.waiters.delete(wake);
        resolve(this.claim(warm, signal));
      };
      if (signal?.aborted) return cancel();
      signal?.addEventListener('abort', cancel, {once: true});
      this.waiters.add(wake);
    });
  }
}

// Bounded, process-local concurrency scopes.
const scopes: Array<{server: string; token?: string; budget: ApiBudget}> = [];

export function releaseBudget(server: string, token?: string) {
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
