import {create} from 'zustand';

import {ScreepsApiClient} from '@core/screeps-api';
import {
  getPresetDefaultShard,
  inferServerPreset,
  normalizeServerUrl,
  type ServerPresetId,
} from '@core/screeps-routing';
import {
  clearSecureSession,
  loadSecureSession,
  saveSecureSession,
} from '@/storage/secure-storage';
import {useConsoleStore} from './useConsoleStore';
import {useOverviewStore} from './useOverviewStore';

export type AuthMode = 'unauthenticated' | 'live' | 'demo';

interface AuthState {
  hydrated: boolean;
  mode: AuthMode;
  serverPreset: ServerPresetId;
  serverUrl: string;
  defaultShard: string;
  token: string | null;
  userId: string | null;
  username: string | null;
  connecting: boolean;
  error: string | null;

  hydrateSession: () => Promise<void>;
  loginWithToken: (input: {
    preset: ServerPresetId;
    serverUrl: string;
    token: string;
  }) => Promise<boolean>;
  enterDemoMode: () => void;
  switchServerOrAccount: () => void;
  logout: () => Promise<void>;
  clearError: () => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  hydrated: false,
  mode: 'unauthenticated',
  serverPreset: 'official',
  serverUrl: 'https://screeps.com',
  defaultShard: 'shard0',
  token: null,
  userId: null,
  username: null,
  connecting: false,
  error: null,

  clearError: () => set({error: null}),

  hydrateSession: async () => {
    if (get().hydrated) return;
    const saved = await loadSecureSession();
    if (!saved) {
      set({hydrated: true, mode: 'unauthenticated'});
      return;
    }

    const {token, meta} = saved;
    set({
      hydrated: true,
      mode: 'live',
      serverPreset: meta.serverPreset,
      serverUrl: meta.serverUrl,
      defaultShard: meta.defaultShard,
      token,
      userId: meta.userId,
      username: meta.username,
      error: null,
    });

    useConsoleStore.getState().startLiveWs({
      serverUrl: meta.serverUrl,
      token,
      userId: meta.userId,
      defaultShard: meta.defaultShard,
    });
    void useOverviewStore
      .getState()
      .refreshOverview({
        serverUrl: meta.serverUrl,
        token,
        defaultShard: meta.defaultShard,
        mode: 'live',
      })
      .then(() => {
        const snap = useOverviewStore.getState().overview;
        if (snap?.shardTimes) {
          useConsoleStore.getState().recordShardTimes(snap.shardTimes);
        }
      });
  },

  loginWithToken: async ({preset, serverUrl: rawServerUrl, token: rawToken}) => {
    const token = rawToken.trim();
    if (!token) {
      set({error: '请输入 Screeps Auth Token'});
      return false;
    }

    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeServerUrl(rawServerUrl);
    } catch (err: any) {
      set({error: err?.message || '服务器地址格式无效'});
      return false;
    }

    const resolvedPreset = preset === 'custom' ? inferServerPreset(normalizedUrl) : preset;
    const defaultShard = getPresetDefaultShard(resolvedPreset, normalizedUrl);

    set({connecting: true, error: null});

    try {
      const api = new ScreepsApiClient({
        serverUrl: normalizedUrl,
        token,
      });
      const me = await api.getMe();
      if (!me?._id) {
        throw new Error('服务器未返回有效的账号 ID');
      }

      const username = me.username || 'Commander';
      await saveSecureSession(token, {
        serverPreset: resolvedPreset,
        serverUrl: normalizedUrl,
        defaultShard,
        userId: me._id,
        username,
      });

      set({
        hydrated: true,
        mode: 'live',
        serverPreset: resolvedPreset,
        serverUrl: normalizedUrl,
        defaultShard,
        token,
        userId: me._id,
        username,
        connecting: false,
        error: null,
      });

      useConsoleStore.getState().startLiveWs({
        serverUrl: normalizedUrl,
        token,
        userId: me._id,
        defaultShard,
      });
      void useOverviewStore
        .getState()
        .refreshOverview({
          serverUrl: normalizedUrl,
          token,
          defaultShard,
          mode: 'live',
        })
        .then(() => {
          const snap = useOverviewStore.getState().overview;
          if (snap?.shardTimes) {
            useConsoleStore.getState().recordShardTimes(snap.shardTimes);
          }
        });

      return true;
    } catch (err: any) {
      set({
        connecting: false,
        error: err?.message ? String(err.message) : '连接官方服务器失败',
      });
      return false;
    }
  },

  enterDemoMode: () => {
    set({
      hydrated: true,
      mode: 'demo',
      serverPreset: 'official',
      serverUrl: 'https://screeps.com',
      defaultShard: 'shard0',
      token: null,
      userId: 'demo_user_001',
      username: 'Commander_CN',
      connecting: false,
      error: null,
    });
    useOverviewStore.getState().loadDemoOverview();
    useConsoleStore.getState().startDemoStream();
  },

  switchServerOrAccount: () => {
    useConsoleStore.getState().stopAll();
    useOverviewStore.getState().reset();
    set({
      mode: 'unauthenticated',
      connecting: false,
      error: null,
    });
  },

  logout: async () => {
    useConsoleStore.getState().stopAll();
    useOverviewStore.getState().reset();
    await clearSecureSession();
    set({
      mode: 'unauthenticated',
      token: null,
      userId: null,
      username: null,
      connecting: false,
      error: null,
    });
  },
}));
