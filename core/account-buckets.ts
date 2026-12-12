import type {AuthMode} from './auth-session.ts';

export function resolveAccountBucketKey(mode: AuthMode, profileId?: string | null) {
  if (mode === 'demo') return 'demo';
  return mode === 'live' ? profileId?.trim() || null : null;
}

export function createSwitchGuard() {
  let sessionSwitchSeq = 0;
  return {
    begin: () => ++sessionSwitchSeq,
    isCurrent: (seq: number) => seq === sessionSwitchSeq,
  };
}

export function isOverviewMatchingAccount(
  snapshot: {account: {id?: string | null}} | null,
  {mode, userId}: {mode: AuthMode; userId?: string | null},
) {
  if (!snapshot) return false;
  const id = snapshot.account.id;
  return mode === 'demo' || (mode === 'live' && (!userId || !id || id === userId));
}

type Bucket<B> = B & {generation: symbol; reqSeq: Record<string, number>};
type Projection<B> = B & {
  activeAccountKey: string | null;
  buckets: Record<string, Bucket<B>>;
};

export type AccountState<B> = Projection<B> & {
  activateAccount: (key: string | null, initialShard?: string) => void;
  dropAccount: (key: string) => void;
  reset: (initialShard?: string) => void;
};

type Target = {mode: AuthMode; profileId?: string | null};

// Only activation allocates buckets. A request keeps its original generation even
// if the same profile is removed and immediately added again.
export function createAccountBuckets<B extends object>(
  empty: (initialShard?: string) => B,
  read: () => Projection<B>,
  write: (patch: Projection<B> | {buckets: Record<string, Bucket<B>>}) => void,
) {
  function fresh(shard?: string): Bucket<B> {
    return {...empty(shard), generation: Symbol(), reqSeq: {}};
  }

  function project(key: string | null, buckets: Record<string, Bucket<B>>, shard?: string) {
    const bucket = key && Object.hasOwn(buckets, key) ? buckets[key] : fresh(shard);
    return {
      ...bucket,
      activeAccountKey: key,
      buckets: key && buckets[key] !== bucket ? {...buckets, [key]: bucket} : buckets,
    };
  }

  const initial: AccountState<B> = {
    ...project(null, {}),
    activateAccount: (key, shard) => write(project(key, read().buckets, shard)),
    dropAccount(key) {
      const {activeAccountKey, buckets} = read();
      const remaining = {...buckets};
      delete remaining[key];
      write(project(activeAccountKey === key ? null : activeAccountKey, remaining));
    },
    reset(shard) {
      write(project(read().activeAccountKey, {}, shard));
    },
  };

  function scope(params?: Target) {
    const {activeAccountKey, buckets} = read();
    const fallback = activeAccountKey === 'demo' ? null : activeAccountKey;
    const key = params
      ? resolveAccountBucketKey(params.mode, params.profileId) ?? (params.mode === 'live' ? fallback : null)
      : activeAccountKey;
    if (!key || !Object.hasOwn(buckets, key)) return null;
    const generation = buckets[key].generation;
    let channel: string | undefined;
    let seq = 0;
    const get = () => read().buckets[key];
    function current() {
      const bucket = get();
      return bucket?.generation === generation &&
        (channel === undefined || bucket.reqSeq[channel] === seq);
    }
    const update = (patch: Partial<B> | {reqSeq: Record<string, number>}) => {
      const state = read();
      const next = {...get(), ...patch};
      const buckets = {...state.buckets, [key]: next};
      write(state.activeAccountKey === key ? {...next, activeAccountKey: key, buckets} : {buckets});
    };
    return {
      key, get, current,
      start(name: string) {
        if (!current()) return;
        const {reqSeq} = get();
        channel = name;
        seq = (reqSeq[name] ?? 0) + 1;
        update({reqSeq: {...reqSeq, [name]: seq}});
      },
      set(patch: Partial<B> | ((state: B) => Partial<B>)) {
        if (!current()) return;
        update(typeof patch === 'function' ? patch(get()) : patch);
      },
    };
  }
  return {initial, scope};
}
