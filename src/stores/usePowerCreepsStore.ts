import {create} from 'zustand';

import {t} from '@core/i18n';
import {
  POWER_CREEP_DELETE_DELAY_MS,
  buildUpgradePowersPayload,
  createDemoPowerCreeps,
  normalizePowerCreep,
  normalizePowerCreepsList,
  type PowerCreepItem,
} from '@core/power-creeps';
import {ScreepsApiClient} from '@core/screeps-api';

export interface PowerCreepsClientParams {
  serverUrl: string;
  token: string | null;
  mode: 'live' | 'demo' | 'unauthenticated';
}

let fetchReqSeq = 0;

interface PowerCreepsState {
  creeps: PowerCreepItem[];
  loaded: boolean;
  loading: boolean;
  refreshing: boolean;
  mutating: boolean;
  error: string | null;

  fetchPowerCreeps: (
    params: PowerCreepsClientParams,
    options?: {force?: boolean; isPullToRefresh?: boolean},
  ) => Promise<void>;
  createPowerCreep: (
    params: PowerCreepsClientParams,
    name: string,
    className?: string,
  ) => Promise<{ok: boolean; error?: string}>;
  renamePowerCreep: (
    params: PowerCreepsClientParams,
    id: string,
    name: string,
  ) => Promise<{ok: boolean; error?: string}>;
  upgradePowerSkill: (
    params: PowerCreepsClientParams,
    id: string,
    powerId: number,
  ) => Promise<{ok: boolean; error?: string}>;
  deletePowerCreep: (
    params: PowerCreepsClientParams,
    id: string,
  ) => Promise<{ok: boolean; error?: string}>;
  cancelDeletePowerCreep: (
    params: PowerCreepsClientParams,
    id: string,
  ) => Promise<{ok: boolean; error?: string}>;
  reset: () => void;
}

export const usePowerCreepsStore = create<PowerCreepsState>((set, get) => ({
  creeps: [],
  loaded: false,
  loading: false,
  refreshing: false,
  mutating: false,
  error: null,

  fetchPowerCreeps: async (params, options = {}) => {
    const {force = false, isPullToRefresh = false} = options;
    if (params.mode === 'unauthenticated') return;

    if (params.mode === 'demo') {
      if (!get().loaded || force) {
        const nextCreeps = get().loaded && !force ? get().creeps : createDemoPowerCreeps();
        set({
          creeps: nextCreeps,
          loaded: true,
          loading: false,
          refreshing: false,
          error: null,
        });
      } else if (isPullToRefresh) {
        set({refreshing: false, error: null});
      }
      return;
    }

    if (get().loaded && !force && !isPullToRefresh) return;

    const seq = ++fetchReqSeq;
    set({
      loading: !get().loaded && !isPullToRefresh,
      refreshing: isPullToRefresh,
      error: null,
    });

    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      const res = await api.getPowerCreeps();
      if (seq !== fetchReqSeq) return;
      set({
        creeps: normalizePowerCreepsList(res.list),
        loaded: true,
        loading: false,
        refreshing: false,
        error: null,
      });
    } catch (err: any) {
      if (seq !== fetchReqSeq) return;
      set({
        loading: false,
        refreshing: false,
        error: err?.message ? String(err.message) : t('stores.powerCreeps.fetchFailed'),
      });
    }
  },

  createPowerCreep: async (params, name, className = 'operator') => {
    const cleanName = name.trim();
    if (!cleanName) return {ok: false, error: t('stores.powerCreeps.emptyName')};

    if (params.mode === 'demo') {
      const newItem = normalizePowerCreep({
        _id: `demo_pc_${Date.now()}`,
        name: cleanName,
        className,
        level: 0,
        hits: 1000,
        hitsMax: 1000,
        store: {},
        storeCapacity: 100,
        powers: {},
      });
      set(state => ({
        creeps: [...state.creeps, newItem],
        loaded: true,
        error: null,
      }));
      return {ok: true};
    }

    set({mutating: true, error: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      await api.createPowerCreep(cleanName, className);
      set({mutating: false});
      await get().fetchPowerCreeps(params, {force: true});
      return {ok: true};
    } catch (err: any) {
      const msg = err?.message ? String(err.message) : t('stores.powerCreeps.createFailed');
      set({mutating: false, error: msg});
      return {ok: false, error: msg};
    }
  },

  renamePowerCreep: async (params, id, name) => {
    const cleanName = name.trim();
    if (!cleanName) return {ok: false, error: t('stores.powerCreeps.emptyName')};

    if (params.mode === 'demo') {
      set(state => ({
        creeps: state.creeps.map(c => (c.id === id ? {...c, name: cleanName} : c)),
        error: null,
      }));
      return {ok: true};
    }

    set({mutating: true, error: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      await api.renamePowerCreep(id, cleanName);
      set({mutating: false});
      await get().fetchPowerCreeps(params, {force: true});
      return {ok: true};
    } catch (err: any) {
      const msg = err?.message ? String(err.message) : t('stores.powerCreeps.renameFailed');
      set({mutating: false, error: msg});
      return {ok: false, error: msg};
    }
  },

  upgradePowerSkill: async (params, id, powerId) => {
    const target = get().creeps.find(c => c.id === id);
    if (!target) return {ok: false, error: t('stores.powerCreeps.targetNotFound')};
    const payload = buildUpgradePowersPayload(target, powerId);

    if (params.mode === 'demo') {
      set(state => ({
        creeps: state.creeps.map(c => {
          if (c.id !== id) return c;
          const nextLevel = c.level + 1;
          const nextHitsMax = (nextLevel + 1) * 1000;
          const nextStoreCap = (nextLevel + 1) * 100;
          const prevSkill = c.powers[String(powerId)];
          return {
            ...c,
            level: nextLevel,
            hitsMax: nextHitsMax,
            hits: Math.min(nextHitsMax, c.hits + 1000),
            storeCapacity: nextStoreCap,
            powers: {
              ...c.powers,
              [String(powerId)]: {
                level: payload[String(powerId)],
                ...(prevSkill?.cooldown !== undefined ? {cooldown: prevSkill.cooldown} : {}),
              },
            },
          };
        }),
        error: null,
      }));
      return {ok: true};
    }

    set({mutating: true, error: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      await api.upgradePowerCreep(id, payload);
      set({mutating: false});
      await get().fetchPowerCreeps(params, {force: true});
      return {ok: true};
    } catch (err: any) {
      const msg = err?.message ? String(err.message) : t('stores.powerCreeps.upgradeFailed');
      set({mutating: false, error: msg});
      return {ok: false, error: msg};
    }
  },

  deletePowerCreep: async (params, id) => {
    if (params.mode === 'demo') {
      const deleteTime = Date.now() + POWER_CREEP_DELETE_DELAY_MS;
      set(state => ({
        creeps: state.creeps.map(c =>
          c.id === id
            ? {
                ...c,
                deleteTime,
                status: 'deleting',
              }
            : c,
        ),
        error: null,
      }));
      return {ok: true};
    }

    set({mutating: true, error: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      await api.deletePowerCreep(id);
      set({mutating: false});
      await get().fetchPowerCreeps(params, {force: true});
      return {ok: true};
    } catch (err: any) {
      const msg = err?.message ? String(err.message) : t('stores.powerCreeps.deleteFailed');
      set({mutating: false, error: msg});
      return {ok: false, error: msg};
    }
  },

  cancelDeletePowerCreep: async (params, id) => {
    if (params.mode === 'demo') {
      const now = Date.now();
      set(state => ({
        creeps: state.creeps.map(c => {
          if (c.id !== id) return c;
          const nextStatus =
            c.shard
              ? 'spawned'
              : c.spawnCooldownTime && c.spawnCooldownTime > now
                ? 'cooldown'
                : 'unspawned';
          return {
            ...c,
            deleteTime: null,
            status: nextStatus,
          };
        }),
        error: null,
      }));
      return {ok: true};
    }

    set({mutating: true, error: null});
    try {
      const api = new ScreepsApiClient({
        serverUrl: params.serverUrl,
        token: params.token ?? undefined,
      });
      await api.cancelDeletePowerCreep(id);
      set({mutating: false});
      await get().fetchPowerCreeps(params, {force: true});
      return {ok: true};
    } catch (err: any) {
      const msg = err?.message ? String(err.message) : t('stores.powerCreeps.cancelDeleteFailed');
      set({mutating: false, error: msg});
      return {ok: false, error: msg};
    }
  },

  reset: () => {
    fetchReqSeq++;
    set({
      creeps: [],
      loaded: false,
      loading: false,
      refreshing: false,
      mutating: false,
      error: null,
    });
  },
}));
