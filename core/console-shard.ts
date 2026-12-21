export interface ConsoleTargetShardRoom {
  shard: string;
  owned?: boolean;
}

export interface ConsoleTargetShardLiveState {
  shard: string;
  cpu?: number | null;
  cpuLimit?: number | null;
}

export interface ResolveConsoleTargetShardParams {
  currentTargetShard?: string | null;
  userSelectedShard?: boolean;
  availableShards?: ReadonlyArray<string> | null;
  globalActiveShard?: string | null;
  overview?: {
    shards?: ReadonlyArray<string> | null;
    rooms?: ReadonlyArray<ConsoleTargetShardRoom> | null;
    account?: {
      cpuShard?: Record<string, number> | null;
    } | null;
  } | null;
  shardLiveStates?: ReadonlyArray<ConsoleTargetShardLiveState> | null;
  defaultShard?: string | null;
}

function normalizeShard(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function collectCandidateShards(params: ResolveConsoleTargetShardParams): string[] {
  const seen = new Set<string>();
  const add = (raw: string | null | undefined) => {
    const clean = normalizeShard(raw);
    if (clean) seen.add(clean);
  };

  if (params.availableShards && params.availableShards.length > 0) {
    for (const s of params.availableShards) add(s);
    return [...seen];
  }

  for (const s of params.overview?.shards ?? []) add(s);
  for (const r of params.overview?.rooms ?? []) add(r.shard);
  for (const s of Object.keys(params.overview?.account?.cpuShard ?? {})) add(s);
  for (const live of params.shardLiveStates ?? []) add(live.shard);
  add(params.defaultShard);
  return [...seen];
}

export function resolveConsoleTargetShard(params: ResolveConsoleTargetShardParams): string {
  const candidates = collectCandidateShards(params);
  const candidateSet = new Set(candidates);
  const isUsable = (raw: string | null | undefined): string | null => {
    const clean = normalizeShard(raw);
    if (!clean) return null;
    if (candidateSet.size > 0 && !candidateSet.has(clean)) return null;
    return clean;
  };

  // 1. Preserve explicit user selection inside console as long as it remains available.
  if (params.userSelectedShard) {
    const selected = isUsable(params.currentTargetShard);
    if (selected) return selected;
  }

  // 2. Follow global active shard (e.g. useMarketStore.selectedShard) when available.
  const globalActive = isUsable(params.globalActiveShard);
  if (globalActive) return globalActive;

  // 3. Pick first active shard from overview/live telemetry:
  //    owned/active rooms -> positive CPU quota -> non-zero live CPU/limit.
  const rooms = params.overview?.rooms ?? [];
  const cpuShard = params.overview?.account?.cpuShard ?? {};
  const liveStates = params.shardLiveStates ?? [];

  for (const room of rooms) {
    if (room.owned === false) continue;
    const shard = isUsable(room.shard);
    if (shard) return shard;
  }

  const quotaPool = candidates.length > 0 ? candidates : Object.keys(cpuShard);
  for (const shard of quotaPool) {
    const rawQuota = cpuShard[shard];
    if (typeof rawQuota === 'number' && Number.isFinite(rawQuota) && rawQuota > 0) {
      const valid = isUsable(shard);
      if (valid) return valid;
    }
  }

  for (const live of liveStates) {
    const hasLiveCpu = typeof live.cpu === 'number' && Number.isFinite(live.cpu) && live.cpu > 0;
    const hasLiveLimit =
      typeof live.cpuLimit === 'number' && Number.isFinite(live.cpuLimit) && live.cpuLimit > 0;
    if (hasLiveCpu || hasLiveLimit) {
      const valid = isUsable(live.shard);
      if (valid) return valid;
    }
  }

  // 4. Server defaultShard if available.
  const fallbackDefault = isUsable(params.defaultShard);
  if (fallbackDefault) return fallbackDefault;

  // 5. Final fallback to first available shard, else 'shard0'.
  return candidates[0] ?? 'shard0';
}
