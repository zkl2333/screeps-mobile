import {createSwitchGuard, resolveAccountBucketKey} from '@core/account-buckets';
import {normalizeCacheServerUrl} from '@core/cache-keys';
import {releaseBudget} from '@core/api-budget';
import {create} from 'zustand';

import {
  createEnterDemoSessionPatch,
  createUnauthenticatedSessionPatch,
  type AuthMode,
} from '@core/auth-session';
import {getActiveLocale, t} from '@core/i18n';
import type {OfficialBadgeParams} from '@core/badge';
import {ScreepsApiClient} from '@core/screeps-api';
import {
  clearActiveTokenSession,
  registerActiveTokenSession,
} from '@core/screeps-token-session';
import {
  formatServerDisplayHost,
  normalizeServerUrl,
  resolveServerDefaultShard,
  resolveServerPreset,
  type ServerPresetId,
} from '@core/screeps-routing';
import {
  createProfileId,
  deleteProfileCredentials,
  deleteProfileToken,
  loadAccountProfilesStore,
  loadProfileCredentials,
  loadProfileToken,
  saveAccountProfilesStore,
  saveProfileCredentials,
  saveProfileToken,
  type AccountProfile,
  type ProfileAuthMode,
  type StoredProfileCredentials,
} from '@/storage/secure-storage';
import {
  clearCachedOverviewForProfile,
  hydrateStartupOverviewCaches,
} from '@/utils/cache-manager';
import {activateSharedShard, activeShardsReady, dropSharedShard} from './activeShard';
import {useCodeBranchesStore} from './useCodeBranchesStore';
import {useConsoleStore} from './useConsoleStore';
import {useLeaderboardStore} from './useLeaderboardStore';
import {useLiveRoomStore} from './useLiveRoomStore';
import {useMarketStore} from './useMarketStore';
import {useMessagesStore} from './useMessagesStore';
import {useOverviewStore} from './useOverviewStore';
import {usePowerCreepsStore} from './usePowerCreepsStore';
import {buildPvpScopeKey, usePvpStore} from './usePvpStore';
import {useRateLimitStore} from './useRateLimitStore';
import {useRoomBookmarksStore} from './useRoomBookmarksStore';
import {useRoomHistoryStore} from './useRoomHistoryStore';
import {useSppPanelStore} from './useSppPanelStore';
import {useWorldMapStore} from './useWorldMapStore';

const switches = createSwitchGuard();
let writes = Promise.resolve();
// Demo and the login screen leave the last saved live selection intact.
let savedProfileId: string | null = null;
const TOKEN_PERSIST_DEBOUNCE_MS = 2000;
let tokenPersistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingTokenPersist: {profileId: string; token: string; seq: number; sessionGen: number} | null = null;
let unregisterActiveTokenSession: (() => void) | null = null;

function cancelPendingTokenPersist() {
  if (tokenPersistTimer) {
    clearTimeout(tokenPersistTimer);
    tokenPersistTimer = null;
  }
  pendingTokenPersist = null;
}

function clearRegisteredTokenSession() {
  cancelPendingTokenPersist();
  if (unregisterActiveTokenSession) {
    unregisterActiveTokenSession();
    unregisterActiveTokenSession = null;
  }
  clearActiveTokenSession();
}

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const result = writes.then(job);
  writes = result.then(() => undefined, () => undefined);
  return result;
}

function privateStores() {
  return [
    useMarketStore.getState(), useOverviewStore.getState(), useMessagesStore.getState(),
    usePowerCreepsStore.getState(), useCodeBranchesStore.getState(),
    useSppPanelStore.getState(),
  ];
}

function dropAccount(key: string) {
  for (const store of privateStores()) store.dropAccount(key);
  clearCachedOverviewForProfile(key);
  return Promise.all([
    dropSharedShard(key),
    useRoomBookmarksStore.getState().dropBookmarksBucket(key),
  ]);
}

function activateStores(key: string | null, initialShard?: string, serverUrl?: string, serverPreset?: ServerPresetId) {
  useConsoleStore.getState().stopAll();
  for (const store of privateStores()) store.activateAccount(key, initialShard);
  useRoomBookmarksStore.getState().activateBookmarksBucket(key, key === 'demo');
  const server = key === 'demo' ? 'demo' : normalizeCacheServerUrl(serverUrl);
  useLeaderboardStore.getState().reset(server ? JSON.stringify([server, initialShard]) : undefined);
  usePvpStore.getState().reset(
    key === 'demo'
      ? buildPvpScopeKey({mode: 'demo', serverUrl: ''})
      : key && serverUrl
        ? buildPvpScopeKey({mode: 'live', serverUrl})
        : '',
  );
  useWorldMapStore.getState().reset(initialShard, server);
  activateSharedShard(key, {defaultShard: initialShard, serverUrl, serverPreset});
  useLiveRoomStore.getState().reset(initialShard);
  useRoomHistoryStore.getState().reset();
  useRateLimitStore.getState().reset();
}

type SwitchResult = 'switched' | 'superseded' | 'loginRequired' | 'missing';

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
  authExpired: boolean;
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
  switchProfile: (profileId: string) => Promise<SwitchResult>;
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

function activateLiveConnections(seq: number, params: {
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
    profileId: params.activeProfileId,
    mode: 'live',
  });

  void useOverviewStore
    .getState()
    .refreshOverview({
      serverUrl: params.serverUrl,
      token: params.token,
      defaultShard: params.defaultShard,
      profileId: params.activeProfileId,
      userId: params.userId,
      mode: 'live',
    })
    .then(snap => {
      if (!snap || snap.account.id !== params.userId) return;
      if (switches.isCurrent(seq) && snap.shardTimes) {
        useConsoleStore.getState().recordShardTimes(snap.shardTimes);
      }
      if (params.onSyncAccount) {
        params.onSyncAccount({
          gcl: snap.account.gcl,
          badge: snap.account.badge ?? null,
          username: snap.account.username,
        });
      }
    });
}

export const useAuthStore = create<AuthState>((set, get) => {
  function saveLatest() {
    const {mode, profiles, activeProfileId} = get();
    return saveAccountProfilesStore({
      activeProfileId: mode === 'live' ? activeProfileId : savedProfileId,
      profiles,
    });
  }

  function activate(seq: number, profile: AccountProfile, token: string, profiles: AccountProfile[]) {
    const {id, serverUrl, userId, defaultShard, serverPreset, username, badge, authMode} = profile;
    savedProfileId = id;
    clearRegisteredTokenSession();
    let sessionActive = true;
    const unregister = registerActiveTokenSession({
      serverUrl,
      initialToken: token,
      onTokenRotated: (nextToken, {sessionGen}) => {
        if (!sessionActive || !switches.isCurrent(seq)) return;
        const current = get();
        if (current.mode !== 'live' || current.activeProfileId !== id) return;
        pendingTokenPersist = {profileId: id, token: nextToken, seq, sessionGen};
        if (tokenPersistTimer) clearTimeout(tokenPersistTimer);
        tokenPersistTimer = setTimeout(() => {
          const pending = pendingTokenPersist;
          tokenPersistTimer = null;
          pendingTokenPersist = null;
          if (!pending || !sessionActive || pending.seq !== seq || !switches.isCurrent(seq)) return;
          const now = get();
          if (now.mode !== 'live' || now.activeProfileId !== pending.profileId) return;
          void enqueue(async () => {
            if (!sessionActive || pending.seq !== seq || !switches.isCurrent(seq)) return;
            const latest = get();
            if (latest.mode !== 'live' || latest.activeProfileId !== pending.profileId) return;
            await saveProfileToken(pending.profileId, pending.token);
          });
        }, TOKEN_PERSIST_DEBOUNCE_MS);
      },
      reauthenticate:
        authMode === 'password'
          ? async () => {
              const credentials = await loadProfileCredentials(id);
              if (!credentials) return null;
              const authApi = new ScreepsApiClient({serverUrl});
              const signInRes = await authApi.signInWithPassword(
                credentials.email,
                credentials.password,
              );
              const nextToken = typeof signInRes?.token === 'string' ? signInRes.token.trim() : '';
              return nextToken || null;
            }
          : undefined,
      onAuthExpired: () => {
        if (!sessionActive || !switches.isCurrent(seq)) return;
        const current = get();
        if (current.mode !== 'live' || current.activeProfileId !== id) return;
        set({authExpired: true});
      },
    });
    unregisterActiveTokenSession = () => {
      sessionActive = false;
      unregister();
    };
    activateStores(id, defaultShard, serverUrl, serverPreset);
    useOverviewStore.getState().seedFromCache({
      serverUrl,
      profileId: id,
      userId,
      mode: 'live',
    });
    set({
      hydrated: true,
      mode: 'live',
      profiles,
      activeProfileId: id,
      addingProfile: false,
      editingProfileId: null,
      serverPreset, serverUrl, defaultShard, token, userId, username, badge,
      connecting: false,
      authExpired: false,
      error: null,
    });
    activateLiveConnections(seq, {
      serverUrl, token, userId, defaultShard, activeProfileId: id,
      onSyncAccount: patch => {
        const target = get().profiles.find(p => p.id === id);
        if (target?.userId === userId && target.serverUrl === serverUrl) {
          void get().updateProfile(id, patch);
        }
      },
    });
  }

  // Serialize the native write and its in-memory commit together. If a new
  // selection arrives during I/O, restore the last committed pointer before
  // releasing the queue (the next selection might have no token).
  function commitSelection(
    seq: number,
    profile: AccountProfile,
    token: string,
    login: boolean,
    credentials?: StoredProfileCredentials | null,
  ) {
    const {id} = profile;
    const previous = get().profiles.find(p => p.id === id);
    return enqueue(async () => {
      const valid = () => switches.isCurrent(seq) &&
        ((!previous && login) || get().profiles.some(p => p.id === id));
      if (!valid()) return false;
      const previousToken = login ? await loadProfileToken(id) : null;
      const previousCredentials = login ? await loadProfileCredentials(id) : null;
      if (!valid()) return false;
      const merge = () => login
        ? [profile, ...get().profiles.filter(p => p.id !== id)]
        : get().profiles.map(p => p.id === id ? {
            ...p, lastUsedAt: profile.lastUsedAt,
            serverPreset: profile.serverPreset, defaultShard: profile.defaultShard,
          } : p);
      let committed = false;
      try {
        if (login) {
          await saveProfileToken(id, token);
          if (profile.authMode === 'password' && credentials) {
            await saveProfileCredentials(id, credentials);
          } else {
            await deleteProfileCredentials(id);
          }
        }
        if (!valid()) return false;
        await saveAccountProfilesStore({activeProfileId: id, profiles: merge()});
        if (!valid()) {
          await saveLatest();
          return false;
        }
        committed = true;
        const profiles = merge();
        if (previous && (previous.userId !== profile.userId || previous.serverUrl !== profile.serverUrl)) {
          dropAccount(id);
        }
        activate(seq, profiles.find(p => p.id === id)!, token, profiles);
        return true;
      } finally {
        if (login && !committed) {
          if (previousToken) await saveProfileToken(id, previousToken);
          else await deleteProfileToken(id);
          if (previousCredentials) await saveProfileCredentials(id, previousCredentials);
          else await deleteProfileCredentials(id);
        }
      }
    });
  }

  return {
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
    authExpired: false,
    error: null,

    clearError: () => set({error: null}),

    beginAddProfile: (editingProfileId = null) => {
      set({addingProfile: true, editingProfileId, error: null});
    },

    cancelAddProfile: () => {
      // Invalidate pending login work before it can activate a dismissed profile.
      if (get().connecting) switches.begin();
      set({connecting: false, addingProfile: false, editingProfileId: null, error: null});
    },

    hydrateSession: async () => {
      if (get().hydrated) return;
      const seq = switches.begin();
      // Legacy migration can itself write profiles and credentials.
      const [store] = await Promise.all([
        enqueue(loadAccountProfilesStore),
        activeShardsReady,
        hydrateStartupOverviewCaches(),
        useRoomBookmarksStore.getState().hydrateBookmarks(),
      ]);
      if (!switches.isCurrent(seq)) return;
      savedProfileId = store.activeProfileId;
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
      if (!switches.isCurrent(seq)) return;
      if (!token) {
        set({
          hydrated: true,
          mode: 'unauthenticated',
          profiles: store.profiles,
          activeProfileId: null,
        });
        return;
      }

      activate(seq, active, token, store.profiles);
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
      const seq = switches.begin();
      set({connecting: false});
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
        if (!switches.isCurrent(seq)) return false;
        if (!me?._id) {
          throw new Error(t('stores.auth.missingUserId'));
        }

        const username = me.username || t('common.defaultCommander', {lng: getActiveLocale()});
        if (profileId && !get().profiles.some(p => p.id === profileId)) {
          set({connecting: false, error: t('stores.auth.profileNotFound')});
          return false;
        }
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

        return await commitSelection(seq, nextProfile, token, true);
      } catch (err: any) {
        if (!switches.isCurrent(seq)) return false;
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
      const seq = switches.begin();
      set({connecting: false});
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
        if (!switches.isCurrent(seq)) return false;
        const token = typeof signInRes?.token === 'string' ? signInRes.token.trim() : '';
        if (!token) {
          throw new Error(t('stores.auth.missingLoginToken'));
        }

        const api = new ScreepsApiClient({serverUrl: normalizedUrl, token});
        const me = await api.getMe();
        if (!switches.isCurrent(seq)) return false;
        if (!me?._id) {
          throw new Error(t('stores.auth.missingUserId'));
        }

        const username = me.username || email;
        if (profileId && !get().profiles.some(p => p.id === profileId)) {
          set({connecting: false, error: t('stores.auth.profileNotFound')});
          return false;
        }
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

        return await commitSelection(seq, nextProfile, token, true, {email, password});
      } catch (err: any) {
        if (!switches.isCurrent(seq)) return false;
        set({
          connecting: false,
          error: err?.message ? String(err.message) : t('stores.auth.passwordLoginFailed'),
        });
        return false;
      }
    },

    switchProfile: async profileId => {
      const seq = switches.begin();
      set({connecting: false});
      const target = get().profiles.find(p => p.id === profileId);
      if (!target) {
        set({error: t('stores.auth.profileNotFound')});
        return 'missing';
      }

      try {
        await writes;
        if (!switches.isCurrent(seq)) return 'superseded';
        const token = await loadProfileToken(profileId);
        if (!switches.isCurrent(seq) || !get().profiles.some(p => p.id === profileId)) {
          return 'superseded';
        }
        if (!token) throw new Error(t('stores.auth.profileMissingToken', {username: target.username}));
        const serverPreset = resolveServerPreset(target);
        const defaultShard = resolveServerDefaultShard({...target, serverPreset});
        const committed = await commitSelection(seq, {
          ...target, serverPreset, defaultShard, lastUsedAt: new Date().toISOString(),
        }, token, false);
        return committed && switches.isCurrent(seq) ? 'switched' : 'superseded';
      } catch (err) {
        if (!switches.isCurrent(seq)) return 'superseded';
        set({
          error: err instanceof Error ? err.message : t('stores.auth.connectFailed'),
          editingProfileId: profileId,
          addingProfile: true,
        });
        return 'loginRequired';
      }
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

      await enqueue(saveLatest);
    },

    removeProfile: async profileId => {
      const wasActive = get().activeProfileId === profileId && get().mode === 'live';
      if (wasActive) {
        switches.begin();
        clearRegisteredTokenSession();
        activateStores(null);
      }
      if (get().editingProfileId === profileId) {
        set({connecting: false, editingProfileId: null});
      }
      if (savedProfileId === profileId) savedProfileId = null;
      const dropped = dropAccount(profileId);
      const sppRemoved = useSppPanelStore.getState().removeAccountData(profileId);
      set({
        ...(wasActive ? createUnauthenticatedSessionPatch() : {}),
        profiles: get().profiles.filter(p => p.id !== profileId),
      });
      await enqueue(async () => {
        await Promise.all([
          deleteProfileToken(profileId),
          deleteProfileCredentials(profileId),
        ]);
        await saveLatest();
      });
      await Promise.all([dropped, sppRemoved]);
    },

    enterDemoMode: () => {
      switches.begin();
      clearRegisteredTokenSession();
      activateStores('demo');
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
      switches.begin();
      clearRegisteredTokenSession();
      activateStores(null);
      set({...createUnauthenticatedSessionPatch(), hydrated: true});
    },

    logout: async () => {
      switches.begin();
      const {mode, activeProfileId} = get();
      const key = resolveAccountBucketKey(mode, activeProfileId);
      clearRegisteredTokenSession();
      activateStores(null);
      const dropped = key ? dropAccount(key) : undefined;
      set({...createUnauthenticatedSessionPatch(), hydrated: true});
      if (mode === 'live' && activeProfileId) {
        savedProfileId = null;
        await enqueue(async () => {
          await Promise.all([
            deleteProfileToken(activeProfileId),
            deleteProfileCredentials(activeProfileId),
          ]);
          await saveLatest();
        });
      }
      await dropped;
    },
  };
});

useAuthStore.subscribe((state, prev) => {
  const {token, serverUrl} = state;
  if (prev.serverUrl !== serverUrl || prev.token !== token) {
    if (prev.token) releaseBudget(prev.serverUrl, prev.token);
  }
});
