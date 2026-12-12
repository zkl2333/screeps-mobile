import {budgetFor, releaseBudget} from '@core/api-budget';
import {createPlatformJsonStorage} from '@/utils/cache-file-storage';
import {create} from 'zustand';

import {
  createEnterDemoSessionPatch,
  performLogoutTransition,
  type AuthMode,
} from '@core/auth-session';
import {t} from '@core/i18n';
import type {OfficialBadgeParams} from '@core/badge';
import {ScreepsApiClient} from '@core/screeps-api';
import {
  formatServerDisplayHost,
  normalizeServerUrl,
  resolveServerDefaultShard,
  resolveServerPreset,
  type ServerPresetId,
} from '@core/screeps-routing';
import {
  createProfileId,
  deleteProfileToken,
  loadAccountProfilesStore,
  loadProfileToken,
  saveAccountProfilesStore,
  saveProfileToken,
  type AccountProfile,
  type ProfileAuthMode,
} from '@/storage/secure-storage';
import {useCodeBranchesStore} from './useCodeBranchesStore';
import {useConsoleStore} from './useConsoleStore';
import {useLeaderboardStore} from './useLeaderboardStore';
import {useLiveRoomStore} from './useLiveRoomStore';
import {useMarketStore} from './useMarketStore';
import {useMessagesStore} from './useMessagesStore';
import {useOverviewStore} from './useOverviewStore';
import {usePowerCreepsStore} from './usePowerCreepsStore';
import {useRateLimitStore} from './useRateLimitStore';
import {useRoomHistoryStore} from './useRoomHistoryStore';
import {useWorldMapStore} from './useWorldMapStore';

function resetSecondaryStores(initialShard?: string) {
  useMarketStore.getState().reset(initialShard);
  useLeaderboardStore.getState().reset();
  useMessagesStore.getState().reset();
  useWorldMapStore.getState().reset(initialShard);
  useLiveRoomStore.getState().reset(initialShard);
  useRoomHistoryStore.getState().reset();
  usePowerCreepsStore.getState().reset();
  useCodeBranchesStore.getState().reset();
  useRateLimitStore.getState().reset();
}

export type {AuthMode};

interface AuthState {
  hydrated: boolean;
  mode: AuthMode;
  profiles: AccountProfile[];
  activeProfileId: string | null;
  addingProfile: boolean;
  editingProfileId: string | null;
  serverPreset: ServerPresetId;
  serverUrl: string;
  defaultShard: string;
  token: string | null;
  userId: string | null;
  username: string | null;
  badge: OfficialBadgeParams | null;
  connecting: boolean;
  error: string | null;

  hydrateSession: () => Promise<void>;
  beginAddProfile: (editingProfileId?: string | null) => void;
  cancelAddProfile: () => void;
  addProfile: (input: {
    preset: ServerPresetId;
    serverUrl: string;
    authMode: ProfileAuthMode;
    token?: string;
    email?: string;
    password?: string;
    label?: string;
    profileId?: string | null;
  }) => Promise<boolean>;
  loginWithToken: (input: {
    preset: ServerPresetId;
    serverUrl: string;
    token: string;
    label?: string;
    profileId?: string | null;
  }) => Promise<boolean>;
  loginWithPassword: (input: {
    preset: ServerPresetId;
    serverUrl: string;
    email: string;
    password: string;
    label?: string;
    profileId?: string | null;
  }) => Promise<boolean>;
  switchProfile: (profileId: string) => Promise<boolean>;
  updateProfile: (
    profileId: string,
    patch: Partial<Pick<AccountProfile, 'label' | 'serverPreset' | 'serverUrl' | 'defaultShard' | 'username' | 'gcl' | 'badge'>>,
  ) => Promise<void>;
  removeProfile: (profileId: string) => Promise<void>;
  enterDemoMode: () => void;
  switchServerOrAccount: () => void;
  logout: () => Promise<void>;
  clearError: () => void;
}

function activateLiveConnections(params: {
  serverUrl: string;
  token: string;
  userId: string;
  defaultShard: string;
  activeProfileId: string;
  onSyncAccount?: (patch: {gcl: number; badge: OfficialBadgeParams | null; username: string}) => void;
}) {
  useRateLimitStore.getState().syncAccountContext({
    mode: 'live',
    serverUrl: params.serverUrl,
    token: params.token,
    profileId: params.activeProfileId,
  });

  useConsoleStore.getState().startLiveWs({
    serverUrl: params.serverUrl,
    token: params.token,
    userId: params.userId,
    defaultShard: params.defaultShard,
  });

  void useMessagesStore.getState().refreshUnreadCount({
    serverUrl: params.serverUrl,
    token: params.token,
    userId: params.userId,
    mode: 'live',
  });

  void useOverviewStore
    .getState()
    .refreshOverview({
      serverUrl: params.serverUrl,
      token: params.token,
      defaultShard: params.defaultShard,
      profileId: params.activeProfileId,
      mode: 'live',
    })
    .then(() => {
      const snap = useOverviewStore.getState().overview;
      if (snap?.shardTimes) {
        useConsoleStore.getState().recordShardTimes(snap.shardTimes);
      }
      if (snap?.account && params.onSyncAccount) {
        params.onSyncAccount({
          gcl: snap.account.gcl,
          badge: snap.account.badge ?? null,
          username: snap.account.username,
        });
      }
    });
}

export const useAuthStore = create<AuthState>((set, get) => ({
  hydrated: false,
  mode: 'unauthenticated',
  profiles: [],
  activeProfileId: null,
  addingProfile: false,
  editingProfileId: null,
  serverPreset: 'official',
  serverUrl: 'https://screeps.com',
  defaultShard: 'shard0',
  token: null,
  userId: null,
  username: null,
  badge: null,
  connecting: false,
  error: null,

  clearError: () => set({error: null}),

  beginAddProfile: (editingProfileId = null) => {
    set({addingProfile: true, editingProfileId, error: null});
  },

  cancelAddProfile: () => {
    set({addingProfile: false, editingProfileId: null, error: null});
  },

  hydrateSession: async () => {
    if (get().hydrated) return;
    const store = await loadAccountProfilesStore();
    const active = store.activeProfileId
      ? store.profiles.find(p => p.id === store.activeProfileId) ?? null
      : null;

    if (!active) {
      set({
        hydrated: true,
        mode: 'unauthenticated',
        profiles: store.profiles,
        activeProfileId: null,
      });
      return;
    }

    const token = await loadProfileToken(active.id);
    if (!token) {
      set({
        hydrated: true,
        mode: 'unauthenticated',
        profiles: store.profiles,
        activeProfileId: null,
      });
      return;
    }

    const resolvedPreset = resolveServerPreset({
      serverPreset: active.serverPreset,
      serverUrl: active.serverUrl,
    });
    const resolvedDefaultShard = resolveServerDefaultShard({
      serverPreset: resolvedPreset,
      serverUrl: active.serverUrl,
      defaultShard: active.defaultShard,
    });

    resetSecondaryStores(resolvedDefaultShard);

    set({
      hydrated: true,
      mode: 'live',
      profiles: store.profiles,
      activeProfileId: active.id,
      serverPreset: resolvedPreset,
      serverUrl: active.serverUrl,
      defaultShard: resolvedDefaultShard,
      token,
      userId: active.userId,
      username: active.username,
      badge: active.badge,
      error: null,
    });

    activateLiveConnections({
      serverUrl: active.serverUrl,
      token,
      userId: active.userId,
      defaultShard: resolvedDefaultShard,
      activeProfileId: active.id,
      onSyncAccount: patch => {
        void get().updateProfile(active.id, patch);
      },
    });
  },

  addProfile: async input => {
    if (input.authMode === 'password') {
      return get().loginWithPassword({
        preset: input.preset,
        serverUrl: input.serverUrl,
        email: input.email ?? '',
        password: input.password ?? '',
        label: input.label,
        profileId: input.profileId,
      });
    }
    return get().loginWithToken({
      preset: input.preset,
      serverUrl: input.serverUrl,
      token: input.token ?? '',
      label: input.label,
      profileId: input.profileId,
    });
  },

  loginWithToken: async ({preset, serverUrl: rawServerUrl, token: rawToken, label, profileId}) => {
    const token = rawToken.trim();
    if (!token) {
      set({error: t('stores.auth.emptyToken')});
      return false;
    }

    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeServerUrl(rawServerUrl);
    } catch (err: any) {
      set({error: err?.message || t('stores.auth.invalidServerUrl')});
      return false;
    }

    const resolvedPreset = resolveServerPreset({
      serverPreset: preset,
      serverUrl: normalizedUrl,
    });
    const defaultShard = resolveServerDefaultShard({
      serverPreset: resolvedPreset,
      serverUrl: normalizedUrl,
    });

    set({connecting: true, error: null});

    try {
      const api = new ScreepsApiClient({
        serverUrl: normalizedUrl,
        token,
      });
      const me = await api.getMe();
      if (!me?._id) {
        throw new Error(t('stores.auth.missingUserId'));
      }

      const username = me.username || 'Commander';
      const resolvedId = profileId || createProfileId(normalizedUrl, me._id);
      const badge = me.badge && typeof me.badge === 'object' ? me.badge : null;
      const nowIso = new Date().toISOString();

      const nextProfile: AccountProfile = {
        id: resolvedId,
        label: label?.trim() || `${username} · ${formatServerDisplayHost(normalizedUrl)}`,
        serverPreset: resolvedPreset,
        serverUrl: normalizedUrl,
        defaultShard,
        authMode: 'token',
        username,
        userId: me._id,
        gcl: Number(me.gcl) || 0,
        badge,
        lastUsedAt: nowIso,
      };

      const existing = get().profiles.filter(p => p.id !== resolvedId);
      const nextProfiles = [nextProfile, ...existing];

      await Promise.all([
        saveProfileToken(resolvedId, token),
        saveAccountProfilesStore({activeProfileId: resolvedId, profiles: nextProfiles}),
      ]);

      useConsoleStore.getState().stopAll();
      useOverviewStore.getState().reset();
      resetSecondaryStores(defaultShard);

      set({
        hydrated: true,
        mode: 'live',
        profiles: nextProfiles,
        activeProfileId: resolvedId,
        addingProfile: false,
        editingProfileId: null,
        serverPreset: resolvedPreset,
        serverUrl: normalizedUrl,
        defaultShard,
        token,
        userId: me._id,
        username,
        badge,
        connecting: false,
        error: null,
      });

      activateLiveConnections({
        serverUrl: normalizedUrl,
        token,
        userId: me._id,
        defaultShard,
        activeProfileId: resolvedId,
        onSyncAccount: patch => {
          void get().updateProfile(resolvedId, patch);
        },
      });

      return true;
    } catch (err: any) {
      set({
        connecting: false,
        error: err?.message ? String(err.message) : t('stores.auth.connectFailed'),
      });
      return false;
    }
  },

  loginWithPassword: async ({
    preset,
    serverUrl: rawServerUrl,
    email: rawEmail,
    password,
    label,
    profileId,
  }) => {
    const email = rawEmail.trim();
    if (!email || !password) {
      set({error: t('stores.auth.emptyCredentials')});
      return false;
    }

    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeServerUrl(rawServerUrl);
    } catch (err: any) {
      set({error: err?.message || t('stores.auth.invalidServerUrl')});
      return false;
    }

    const resolvedPreset = resolveServerPreset({
      serverPreset: preset,
      serverUrl: normalizedUrl,
    });
    const defaultShard = resolveServerDefaultShard({
      serverPreset: resolvedPreset,
      serverUrl: normalizedUrl,
    });

    set({connecting: true, error: null});

    try {
      const authApi = new ScreepsApiClient({serverUrl: normalizedUrl});
      const signInRes = await authApi.signInWithPassword(email, password);
      const token = typeof signInRes?.token === 'string' ? signInRes.token.trim() : '';
      if (!token) {
        throw new Error(t('stores.auth.missingLoginToken'));
      }

      const api = new ScreepsApiClient({serverUrl: normalizedUrl, token});
      const me = await api.getMe();
      if (!me?._id) {
        throw new Error(t('stores.auth.missingUserId'));
      }

      const username = me.username || email;
      const resolvedId = profileId || createProfileId(normalizedUrl, me._id);
      const badge = me.badge && typeof me.badge === 'object' ? me.badge : null;
      const nowIso = new Date().toISOString();

      const nextProfile: AccountProfile = {
        id: resolvedId,
        label: label?.trim() || `${username} · ${formatServerDisplayHost(normalizedUrl)}`,
        serverPreset: resolvedPreset,
        serverUrl: normalizedUrl,
        defaultShard,
        authMode: 'password',
        username,
        userId: me._id,
        gcl: Number(me.gcl) || 0,
        badge,
        lastUsedAt: nowIso,
      };

      const existing = get().profiles.filter(p => p.id !== resolvedId);
      const nextProfiles = [nextProfile, ...existing];

      await Promise.all([
        saveProfileToken(resolvedId, token),
        saveAccountProfilesStore({activeProfileId: resolvedId, profiles: nextProfiles}),
      ]);

      useConsoleStore.getState().stopAll();
      useOverviewStore.getState().reset();
      resetSecondaryStores(defaultShard);

      set({
        hydrated: true,
        mode: 'live',
        profiles: nextProfiles,
        activeProfileId: resolvedId,
        addingProfile: false,
        editingProfileId: null,
        serverPreset: resolvedPreset,
        serverUrl: normalizedUrl,
        defaultShard,
        token,
        userId: me._id,
        username,
        badge,
        connecting: false,
        error: null,
      });

      activateLiveConnections({
        serverUrl: normalizedUrl,
        token,
        userId: me._id,
        defaultShard,
        activeProfileId: resolvedId,
        onSyncAccount: patch => {
          void get().updateProfile(resolvedId, patch);
        },
      });

      return true;
    } catch (err: any) {
      set({
        connecting: false,
        error: err?.message ? String(err.message) : t('stores.auth.passwordLoginFailed'),
      });
      return false;
    }
  },

  switchProfile: async profileId => {
    const target = get().profiles.find(p => p.id === profileId);
    if (!target) {
      set({error: t('stores.auth.profileNotFound')});
      return false;
    }

    const token = await loadProfileToken(profileId);
    if (!token) {
      set({
        error: t('stores.auth.profileMissingToken', {username: target.username}),
        editingProfileId: profileId,
        addingProfile: true,
      });
      return false;
    }

    const resolvedPreset = resolveServerPreset({
      serverPreset: target.serverPreset,
      serverUrl: target.serverUrl,
    });
    const resolvedDefaultShard = resolveServerDefaultShard({
      serverPreset: resolvedPreset,
      serverUrl: target.serverUrl,
      defaultShard: target.defaultShard,
    });

    const nowIso = new Date().toISOString();
    const nextProfiles = get().profiles.map(p =>
      p.id === profileId
        ? {
            ...p,
            serverPreset: resolvedPreset,
            defaultShard: resolvedDefaultShard,
            lastUsedAt: nowIso,
          }
        : p,
    );
    await saveAccountProfilesStore({activeProfileId: profileId, profiles: nextProfiles});

    useConsoleStore.getState().stopAll();
    useOverviewStore.getState().reset();
    resetSecondaryStores(resolvedDefaultShard);

    set({
      hydrated: true,
      mode: 'live',
      profiles: nextProfiles,
      activeProfileId: profileId,
      addingProfile: false,
      editingProfileId: null,
      serverPreset: resolvedPreset,
      serverUrl: target.serverUrl,
      defaultShard: resolvedDefaultShard,
      token,
      userId: target.userId,
      username: target.username,
      badge: target.badge,
      connecting: false,
      error: null,
    });

    activateLiveConnections({
      serverUrl: target.serverUrl,
      token,
      userId: target.userId,
      defaultShard: resolvedDefaultShard,
      activeProfileId: profileId,
      onSyncAccount: patch => {
        void get().updateProfile(profileId, patch);
      },
    });

    return true;
  },

  updateProfile: async (profileId, patch) => {
    const currentProfiles = get().profiles;
    if (!currentProfiles.some(p => p.id === profileId)) return;

    const nextProfiles = currentProfiles.map(p => {
      if (p.id !== profileId) return p;
      const merged = {...p, ...patch};
      const serverPreset = resolveServerPreset({
        serverPreset: merged.serverPreset,
        serverUrl: merged.serverUrl,
      });
      const defaultShard = resolveServerDefaultShard({
        serverPreset,
        serverUrl: merged.serverUrl,
        defaultShard: merged.defaultShard,
      });
      return {
        ...merged,
        serverPreset,
        defaultShard,
      };
    });

    const activeProfileId = get().activeProfileId;
    const updatedActive =
      activeProfileId === profileId ? nextProfiles.find(p => p.id === profileId) : null;

    set({
      profiles: nextProfiles,
      ...(updatedActive
        ? {
            serverPreset: updatedActive.serverPreset,
            serverUrl: updatedActive.serverUrl,
            defaultShard: updatedActive.defaultShard,
            username: updatedActive.username,
            badge: updatedActive.badge,
          }
        : {}),
    });

    await saveAccountProfilesStore({activeProfileId, profiles: nextProfiles});
  },

  removeProfile: async profileId => {
    await deleteProfileToken(profileId);
    const nextProfiles = get().profiles.filter(p => p.id !== profileId);
    const wasActive = get().activeProfileId === profileId && get().mode === 'live';

    if (wasActive) {
      useConsoleStore.getState().stopAll();
      useOverviewStore.getState().reset();
      resetSecondaryStores();
      await saveAccountProfilesStore({activeProfileId: null, profiles: nextProfiles});
      set({
        mode: 'unauthenticated',
        profiles: nextProfiles,
        activeProfileId: null,
        token: null,
        userId: null,
        username: null,
        badge: null,
        connecting: false,
        error: null,
      });
      return;
    }

    await saveAccountProfilesStore({
      activeProfileId: get().activeProfileId,
      profiles: nextProfiles,
    });
    set({profiles: nextProfiles});
  },

  enterDemoMode: () => {
    useConsoleStore.getState().stopAll();
    useOverviewStore.getState().reset();
    resetSecondaryStores();
    set(createEnterDemoSessionPatch());
    useOverviewStore.getState().loadDemoOverview();
    useConsoleStore.getState().startDemoStream();
    void useMessagesStore.getState().refreshUnreadCount({
      serverUrl: 'https://screeps.com',
      token: null,
      userId: 'demo_user_001',
      mode: 'demo',
    });
  },

  switchServerOrAccount: () => {
    useConsoleStore.getState().stopAll();
    useOverviewStore.getState().reset();
    resetSecondaryStores();
    set({
      mode: 'unauthenticated',
      activeProfileId: null,
      token: null,
      addingProfile: false,
      editingProfileId: null,
      connecting: false,
      error: null,
    });
  },

  logout: async () => {
    const {mode, activeProfileId, profiles} = get();
    const nextPatch = await performLogoutTransition(
      {mode, activeProfileId, profiles},
      {
        stopStreams: () => {
          useConsoleStore.getState().stopAll();
          useOverviewStore.getState().reset();
          resetSecondaryStores();
        },
        deleteProfileToken,
        saveAccountProfilesStore,
      },
    );
    set(nextPatch);
  },
}));

// Only local profile identifiers name quota files. No credentials or response bodies are persisted.
useAuthStore.subscribe((state, prev) => {
  const {activeProfileId, token, serverUrl} = state;
  if (prev.serverUrl !== serverUrl || prev.token !== token) {
    if (prev.token) releaseBudget(prev.serverUrl, prev.token);
    useLiveRoomStore.getState().reset(state.defaultShard);
  }
  if (!activeProfileId || !token || state.mode !== 'live' ||
      (prev.activeProfileId === activeProfileId && prev.token === token && prev.serverUrl === serverUrl)) return;
  const id = encodeURIComponent(activeProfileId);
  budgetFor(serverUrl, token).restore(createPlatformJsonStorage({
    fileName: `api-budget-${id}.json`, webKey: `api_budget_${id}`,
  }));
});
