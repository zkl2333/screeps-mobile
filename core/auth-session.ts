import type {OfficialBadgeParams} from './badge.ts';
import type {ServerPresetId} from './screeps-routing.ts';

export type AuthMode = 'unauthenticated' | 'live' | 'demo';

export interface DemoSessionPatch {
  hydrated: true;
  mode: 'demo';
  activeProfileId: null;
  addingProfile: false;
  editingProfileId: null;
  serverPreset: ServerPresetId;
  serverUrl: string;
  defaultShard: string;
  token: null;
  userId: string;
  username: string;
  badge: OfficialBadgeParams;
  connecting: false;
  authExpired: false;
  error: null;
}

export interface UnauthenticatedSessionPatch {
  mode: 'unauthenticated';
  activeProfileId: null;
  addingProfile: false;
  editingProfileId: null;
  token: null;
  userId: null;
  username: null;
  badge: null;
  connecting: false;
  authExpired: false;
  error: null;
}

export function createEnterDemoSessionPatch(): DemoSessionPatch {
  return {
    hydrated: true,
    mode: 'demo',
    activeProfileId: null,
    addingProfile: false,
    editingProfileId: null,
    serverPreset: 'official',
    serverUrl: 'https://screeps.com',
    defaultShard: 'shard0',
    token: null,
    userId: 'demo_user_001',
    username: 'DemoCommander',
    badge: {
      type: 3,
      color1: '#1C2541',
      color2: '#3A86FF',
      color3: '#4CC9F0',
      param: 4,
      flip: false,
    },
    connecting: false,
    authExpired: false,
    error: null,
  };
}

export function createUnauthenticatedSessionPatch(): UnauthenticatedSessionPatch {
  return {
    mode: 'unauthenticated',
    activeProfileId: null,
    addingProfile: false,
    editingProfileId: null,
    token: null,
    userId: null,
    username: null,
    badge: null,
    connecting: false,
    authExpired: false,
    error: null,
  };
}

export interface LogoutTransitionState<TProfile> {
  mode: AuthMode;
  activeProfileId: string | null;
  profiles: TProfile[];
}

export interface LogoutTransitionDeps<TProfile> {
  stopStreams: () => void;
  deleteProfileToken: (profileId: string) => Promise<void>;
  saveAccountProfilesStore: (payload: {
    activeProfileId: string | null;
    profiles: TProfile[];
  }) => Promise<void>;
}

/**
 * 执行退出登录/退出演示模式的状态迁移。
 * 仅当当前处于真实 live 会话且存在 activeProfileId 时，才删除对应 Keychain Token 并清空持久化 activeProfileId；
 * 从演示模式退出时绝不删除已保存档案的凭据或篡改持久化档案配置。
 */
export async function performLogoutTransition<TProfile>(
  state: LogoutTransitionState<TProfile>,
  deps: LogoutTransitionDeps<TProfile>,
): Promise<UnauthenticatedSessionPatch> {
  deps.stopStreams();

  if (state.mode === 'live' && state.activeProfileId) {
    await deps.deleteProfileToken(state.activeProfileId);
    await deps.saveAccountProfilesStore({
      activeProfileId: null,
      profiles: state.profiles,
    });
  }

  return createUnauthenticatedSessionPatch();
}
