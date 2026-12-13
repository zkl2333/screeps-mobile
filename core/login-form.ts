import type {AuthMode} from './auth-session.ts';
import type {ScreepsVersionResponse} from './screeps-api.ts';
import {
  getPresetDefaultShard, normalizeServerUrl, resolveApiRoot, type ServerPresetId,
} from './screeps-routing.ts';

type LoginMethod = 'token' | 'password';

interface Server {
  serverPreset: ServerPresetId;
  serverUrl: string;
}

interface LoginForm {
  preset: ServerPresetId;
  customUrl: string;
  authMode: LoginMethod;
  email: string;
}

export function initialLoginForm(
  current: Server,
  adding: boolean,
  profile?: Server & {authMode: LoginMethod; username: string},
): LoginForm {
  const source = profile ?? (adding ? undefined : current);
  const preset = source?.serverPreset ?? 'official';
  return {
    preset,
    customUrl: source?.serverPreset === 'custom' ? source.serverUrl : '',
    authMode: profile?.authMode ?? (preset === 'custom' ? 'password' : 'token'),
    email: profile?.username ?? '',
  };
}

export function selectPreset(form: LoginForm, preset: ServerPresetId): LoginForm {
  if (preset === form.preset) return form;
  return {...form, preset, authMode: preset === 'custom' ? 'password' : 'token'};
}

export function privateEndpoint(url: string) {
  try {
    const serverUrl = normalizeServerUrl(url);
    return {serverUrl, apiRoot: resolveApiRoot(getPresetDefaultShard('custom', serverUrl), serverUrl)};
  } catch {
    return null;
  }
}

export function probeResult(apiRoot: string, version: ScreepsVersionResponse) {
  const {packageVersion, protocol, users, useNativeAuth} = version;
  return {
    apiRoot, packageVersion, protocol, users,
    recommended: useNativeAuth ? 'password' as const : null,
  };
}

export function loginNavigation(mode: AuthMode, adding: boolean, editingId: string | null) {
  const focused = adding && mode !== 'unauthenticated';
  const back = focused ? 'account' : mode === 'unauthenticated' && (adding || editingId) ? 'cancel' : null;
  return {focused, back} as const;
}

export function submitKey(preset: ServerPresetId, adding: boolean, editing: boolean) {
  if (editing) return 'screens.login.connectReauth';
  if (adding) return 'screens.login.connectAndSave';
  return ({
    official: 'screens.login.connectOfficial',
    season: 'screens.login.connectSeason',
    ptr: 'screens.login.connectPtr',
    custom: 'screens.login.connectPrivate',
  } as const)[preset];
}
