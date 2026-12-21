import {normalizeCacheServerUrl} from '@core/cache-keys';
import {create} from 'zustand';

import {t} from '@core/i18n';
import {createDemoPvpResponse} from '@core/mock-data';
import {
  normalizePvpResponse,
  resolveInitialPvpShard,
  type NormalizedPvpSnapshot,
  type PvpInterval,
} from '@core/pvp';
import {ScreepsApiClient, ScreepsApiError} from '@core/screeps-api';

export type ExploreTabKey = 'pvp' | 'leaderboard';

export interface PvpClientParams {
  serverUrl: string;
  token: string | null;
  defaultShard?: string;
  mode: 'live' | 'demo' | 'unauthenticated';
}

interface PvpState {
  scopeKey: string;
  interval: PvpInterval;
  snapshotByInterval: Partial<Record<PvpInterval, NormalizedPvpSnapshot>>;
  selectedShard: string | null;
  searchQuery: string;
  loading: boolean;
  refreshing: boolean;
  unsupported: boolean;
  error: string | null;
  pendingExploreTab: ExploreTabKey | null;

  reset: (scopeKey?: string) => void;
  setInterval: (interval: PvpInterval) => void;
  setSelectedShard: (shard: string) => void;
  setSearchQuery: (query: string) => void;
  requestOpenExploreTab: (tab: ExploreTabKey) => void;
  consumePendingExploreTab: () => ExploreTabKey | null;
  fetchPvp: (
    params: PvpClientParams,
    options?: {
      interval?: PvpInterval;
      force?: boolean;
      isPullToRefresh?: boolean;
      preferredShard?: string | null;
    },
  ) => Promise<void>;
}

let fetchEpoch = 0;

export function buildPvpScopeKey(params: {
  mode: 'live' | 'demo' | 'unauthenticated';
  serverUrl: string;
}): string {
  if (params.mode === 'demo') return 'demo';
  if (params.mode === 'unauthenticated') return 'unauthenticated';
  return `live|${normalizeCacheServerUrl(params.serverUrl)}`;
}

export const usePvpStore = create<PvpState>((set, get) => ({
  scopeKey: '',
  interval: 1000,
  snapshotByInterval: {},
  selectedShard: null,
  searchQuery: '',
  loading: false,
  refreshing: false,
  unsupported: false,
  error: null,
  pendingExploreTab: null,

  reset: (scopeKey = '') => {
    fetchEpoch += 1;
    set({
      scopeKey,
      interval: 1000,
      snapshotByInterval: {},
      selectedShard: null,
      searchQuery: '',
      loading: false,
      refreshing: false,
      unsupported: false,
      error: null,
    });
  },

  setInterval: interval => set({interval}),

  setSelectedShard: shard => set({selectedShard: shard.trim() || null}),

  setSearchQuery: query => set({searchQuery: query}),

  requestOpenExploreTab: tab => set({pendingExploreTab: tab}),

  consumePendingExploreTab: () => {
    const next = get().pendingExploreTab;
    if (next) set({pendingExploreTab: null});
    return next;
  },

  fetchPvp: async (params, options = {}) => {
    if (params.mode === 'unauthenticated') return;

    const nextScope = buildPvpScopeKey(params);
    const currentState = get();
    const scopeChanged = currentState.scopeKey !== nextScope;
    const targetInterval = options.interval ?? (scopeChanged ? 1000 : currentState.interval);
    const force = options.force ?? false;
    const isPullToRefresh = options.isPullToRefresh ?? false;

    if (scopeChanged) {
      fetchEpoch += 1;
      set({
        scopeKey: nextScope,
        interval: targetInterval,
        snapshotByInterval: {},
        selectedShard: null,
        searchQuery: '',
        loading: false,
        refreshing: false,
        unsupported: false,
        error: null,
      });
    } else if (options.interval && options.interval !== currentState.interval) {
      set({interval: targetInterval});
    }

    const stateAfterReset = get();
    if (stateAfterReset.unsupported && !force && !isPullToRefresh) {
      return;
    }

    const cached = stateAfterReset.snapshotByInterval[targetInterval];
    if (cached && !force && !isPullToRefresh) {
      const nextShard = resolveInitialPvpShard(
        cached.order,
        cached.shards,
        stateAfterReset.selectedShard ?? options.preferredShard ?? params.defaultShard,
      );
      if (nextShard !== stateAfterReset.selectedShard) {
        set({selectedShard: nextShard});
      }
      return;
    }

    const myEpoch = ++fetchEpoch;

    if (params.mode === 'demo') {
      const raw = createDemoPvpResponse(targetInterval);
      const normalized = normalizePvpResponse(raw, {
        defaultShard: params.defaultShard,
        interval: targetInterval,
      });
      if (myEpoch !== fetchEpoch) return;
      if (normalized) {
        const nextShard = resolveInitialPvpShard(
          normalized.order,
          normalized.shards,
          get().selectedShard ?? options.preferredShard ?? params.defaultShard,
        );
        set(s => ({
          snapshotByInterval: {...s.snapshotByInterval, [targetInterval]: normalized},
          selectedShard: nextShard,
          loading: false,
          refreshing: false,
          unsupported: false,
          error: null,
        }));
      }
      return;
    }

    set({
      loading: !cached && !isPullToRefresh,
      refreshing: isPullToRefresh,
      error: null,
      ...(force || isPullToRefresh ? {unsupported: false} : {}),
    });

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      const raw = await api.getExperimentalPvp(targetInterval);
      if (myEpoch !== fetchEpoch) return;

      const normalized = normalizePvpResponse(raw, {
        defaultShard: params.defaultShard,
        interval: targetInterval,
      });
      if (!normalized) {
        set({
          loading: false,
          refreshing: false,
          unsupported: true,
          error: null,
        });
        return;
      }

      const nextShard = resolveInitialPvpShard(
        normalized.order,
        normalized.shards,
        get().selectedShard ?? options.preferredShard ?? params.defaultShard,
      );

      set(s => ({
        snapshotByInterval: {...s.snapshotByInterval, [targetInterval]: normalized},
        selectedShard: nextShard,
        loading: false,
        refreshing: false,
        unsupported: false,
        error: null,
      }));
    } catch (err: unknown) {
      if (myEpoch !== fetchEpoch) return;
      if (err instanceof ScreepsApiError && (err.status === 404 || err.status === 405 || err.status === 501)) {
        set({
          loading: false,
          refreshing: false,
          unsupported: true,
          error: null,
        });
        return;
      }
      const message =
        err instanceof Error && err.message
          ? err.message
          : t('stores.pvp.fetchFailed');
      set({
        loading: false,
        refreshing: false,
        error: message,
      });
    }
  },
}));
