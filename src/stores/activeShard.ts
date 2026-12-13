import {isAvailableActiveShard, resolvePreferredActiveShard} from '@core/active-shard';
import type {ServerShardCompatibilityParams} from '@core/world-start-room';
import {createPlatformJsonStorage} from '@/utils/cache-file-storage';
import {useMarketStore} from './useMarketStore';
import {useOverviewStore} from './useOverviewStore';
import {useWorldMapStore} from './useWorldMapStore';

const storage = createPlatformJsonStorage({
  fileName: 'active-shards-v1.json',
  webKey: 'active_shards_v1',
});
const preferences = new Map<string, string>();
export const activeShardsReady = storage.read().then(raw => {
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') return;
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string' && value.trim()) preferences.set(key, value.trim());
    }
  } catch {
    // Ignore malformed preferences.
  }
});

let writes = activeShardsReady;
function persist(key: string, shard?: string) {
  if (preferences.get(key) === shard) return;
  if (shard) preferences.set(key, shard);
  else preferences.delete(key);
  writes = writes.then(() => storage.write(JSON.stringify(Object.fromEntries(preferences))));
}

type Session = Readonly<{
  key: string;
  server: ServerShardCompatibilityParams;
  preferred?: string;
  manual: boolean;
}>;
let session: Session | null = null;

export function getActiveShardSession() {
  return session;
}

function project(shard: string) {
  const market = useMarketStore.getState();
  if (market.selectedShard !== shard) market.applySharedShard(shard);
  useWorldMapStore.getState().applySharedShard(shard);
}

function syncOverview() {
  const {overview, activeAccountKey} = useOverviewStore.getState();
  if (!session || session.key !== activeAccountKey || session.manual) return;
  const options = {...session.server, overview};
  if (session.preferred && !isAvailableActiveShard(session.preferred, options)) {
    session = {...session, preferred: undefined};
  }
  const shard = resolvePreferredActiveShard({...options, rememberedShard: session.preferred});
  project(shard);
  // Overview is provisional until world-start-room resolves or the user selects a Shard.
  if (overview) persist(session.key, shard);
}

useOverviewStore.subscribe((next, prev) => {
  if (next.overview !== prev.overview) syncOverview();
});

export function activateSharedShard(key: string | null, server: ServerShardCompatibilityParams) {
  session = key ? {key, server, preferred: preferences.get(key), manual: false} : null;
  syncOverview();
}

export function dropSharedShard(key: string) {
  if (session?.key === key) session = null;
  persist(key);
  return writes;
}

export function setSharedActiveShard(key: string | null, shard: string, {manual}: {manual: boolean}) {
  if (!session || session.key !== key || !shard.trim()) return false;
  if (!manual && (session.manual || session.preferred)) return false;
  const options = {...session.server, overview: useOverviewStore.getState().overview};
  if (!isAvailableActiveShard(shard, options)) return false;
  // A new identity invalidates pending positioning requests even on an A → B → A switch.
  session = {...session, manual, preferred: shard};
  project(shard);
  persist(session.key, shard);
  return true;
}
