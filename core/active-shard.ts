import {resolveServerDefaultShard, resolveServerPreset} from './screeps-routing.ts';
import {isShardCompatibleWithServer, type ServerShardCompatibilityParams} from './world-start-room.ts';

export {resolveAccountBucketKey as resolveActiveShardAccountKey} from './account-buckets.ts';

type Room = {
  shard: string;
  owned: boolean;
  structures?: Record<string, number>;
  terminalEnergy?: number;
};

type Options = ServerShardCompatibilityParams & {
  overview?: {
    rooms: readonly Room[];
    account?: {cpuShard?: Record<string, number>};
    shards?: readonly string[];
  } | null;
  rememberedShard?: string | null;
};

export function sortMarketShards(shards: readonly string[], rooms: readonly Room[] = []) {
  const counts = new Map<string, number>();
  for (const room of rooms) {
    if (room.owned) counts.set(room.shard, (counts.get(room.shard) ?? 0) + 1);
  }
  return [...new Set(shards)]
    .map(shard => ({shard, roomCount: counts.get(shard) ?? 0}))
    .sort((a, b) => b.roomCount - a.roomCount);
}

export function isAvailableActiveShard(shard: string, options: Options) {
  const availableShards = options.availableShards ?? options.overview?.shards;
  if (!isShardCompatibleWithServer(shard, {...options, availableShards})) return false;
  // Custom servers may reuse official names but expose a different set of Shards.
  const custom = options.serverPreset === 'custom' ||
    (options.serverUrl && resolveServerPreset(options) === 'custom');
  return !custom || !availableShards?.length || availableShards.includes(shard);
}

export function inferPrimaryActiveShard(options: Options): string {
  const {overview} = options;
  const rooms = overview?.rooms ?? [];
  const cpu = overview?.account?.cpuShard ?? {};
  const available = options.availableShards ?? overview?.shards ?? [];
  const candidates = available.length ? available : [...rooms.map(r => r.shard), ...Object.keys(cpu)];
  const valid = candidates.filter(shard => isAvailableActiveShard(shard, options));
  const terminals = rooms.filter(r => (r.structures?.terminal ?? 0) > 0 || (r.terminalEnergy ?? 0) > 0);
  for (const group of [terminals, rooms]) {
    const first = sortMarketShards(valid, group)[0];
    if (first?.roomCount) return first.shard;
  }
  let best: string | undefined;
  for (const shard of valid) {
    if (cpu[shard] > (best ? cpu[best] : 0)) best = shard;
  }
  if (best) return best;
  const fallback = resolveServerDefaultShard(options);
  return available.length && valid.length && !valid.includes(fallback) ? valid[0] : fallback;
}

export function resolvePreferredActiveShard(options: Options): string {
  const remembered = options.rememberedShard?.trim();
  return remembered && isAvailableActiveShard(remembered, options)
    ? remembered
    : inferPrimaryActiveShard(options);
}
