import * as SecureStore from 'expo-secure-store';
import {Platform} from 'react-native';

import type {ServerPresetId} from '@core/screeps-routing';
import type {ThemePreference} from '@/theme/tokens';

const TOKEN_KEY = 'screeps_mobile_auth_token_v1';
const META_KEY = 'screeps_mobile_session_meta_v1';
const THEME_KEY = 'screeps_mobile_theme_pref_v1';

export interface StoredSessionMeta {
  serverPreset: ServerPresetId;
  serverUrl: string;
  defaultShard: string;
  userId: string;
  username: string;
}

const memoryFallback = new Map<string, string>();

async function readItem(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    return memoryFallback.get(key) ?? null;
  }
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function writeItem(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    memoryFallback.set(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

async function deleteItem(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    memoryFallback.delete(key);
    return;
  }
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // ignore missing keychain entries
  }
}

export async function saveSecureSession(token: string, meta: StoredSessionMeta): Promise<void> {
  await Promise.all([writeItem(TOKEN_KEY, token), writeItem(META_KEY, JSON.stringify(meta))]);
}

export async function loadSecureSession(): Promise<{token: string; meta: StoredSessionMeta} | null> {
  const [token, rawMeta] = await Promise.all([readItem(TOKEN_KEY), readItem(META_KEY)]);
  if (!token || !rawMeta) return null;
  try {
    const parsed = JSON.parse(rawMeta) as StoredSessionMeta;
    if (!parsed?.serverUrl || !parsed?.userId) return null;
    return {token, meta: parsed};
  } catch {
    return null;
  }
}

export async function clearSecureSession(): Promise<void> {
  await Promise.all([deleteItem(TOKEN_KEY), deleteItem(META_KEY)]);
}

export async function saveThemePreference(pref: ThemePreference): Promise<void> {
  await writeItem(THEME_KEY, pref);
}

export async function loadThemePreference(): Promise<ThemePreference | null> {
  const val = await readItem(THEME_KEY);
  if (val === 'system' || val === 'dark' || val === 'light') {
    return val;
  }
  return null;
}
