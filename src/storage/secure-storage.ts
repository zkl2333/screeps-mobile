import * as SecureStore from 'expo-secure-store';
import {Platform} from 'react-native';

import {estimateUtf8ByteLength} from '@core/persistent-cache';
import {
  deserializeWebShortcuts,
  MAX_WEB_SHORTCUTS,
  partitionWebShortcuts,
  type WebShortcut,
} from '@core/web-shortcuts';
import type {OfficialBadgeParams} from '@core/badge';
import {isCompactNumberStylePreference, type CompactNumberStylePreference} from '@core/format';
import {isLanguagePreference, type LanguagePreference} from '@core/i18n';
import {
  normalizeSppSegmentNumber,
  SPP_RECOMMENDED_SEGMENT,
} from '@core/spp-panel';
import {
  resolveServerDefaultShard,
  resolveServerPreset,
  type ServerPresetId,
} from '@core/screeps-routing';
import type {ThemePreference} from '@/theme/tokens';

const LEGACY_TOKEN_KEY = 'screeps_mobile_auth_token_v1';
const LEGACY_META_KEY = 'screeps_mobile_session_meta_v1';
const PROFILES_KEY = 'screeps_mobile_profiles_v2';
const PROFILE_TOKEN_PREFIX = 'screeps_profile_token_';
const PROFILE_CREDENTIALS_PREFIX = 'screeps_profile_creds_';
const THEME_KEY = 'screeps_mobile_theme_pref_v1';
const COMPACT_NUMBER_STYLE_KEY = 'screeps_mobile_compact_number_style_v1';
const LANGUAGE_KEY = 'screeps_mobile_language_pref_v1';

export type ProfileAuthMode = 'token' | 'password';

export interface StoredSessionMeta {
  serverPreset: ServerPresetId;
  serverUrl: string;
  defaultShard: string;
  userId: string;
  username: string;
}

export interface AccountProfile {
  id: string;
  label: string;
  serverPreset: ServerPresetId;
  serverUrl: string;
  defaultShard: string;
  authMode: ProfileAuthMode;
  username: string;
  userId: string;
  gcl: number;
  badge: OfficialBadgeParams | null;
  lastUsedAt: string;
}

export interface AccountProfilesStorePayload {
  activeProfileId: string | null;
  profiles: AccountProfile[];
}

const memoryFallback = new Map<string, string>();

function sanitizeKeySuffix(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function getProfileTokenKey(profileId: string): string {
  return `${PROFILE_TOKEN_PREFIX}${sanitizeKeySuffix(profileId)}`;
}

function getProfileCredentialsKey(profileId: string): string {
  return `${PROFILE_CREDENTIALS_PREFIX}${sanitizeKeySuffix(profileId)}`;
}

export interface StoredProfileCredentials {
  email: string;
  password: string;
}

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

export function createProfileId(serverUrl: string, userId: string): string {
  const safeUser = sanitizeKeySuffix(userId || 'user');
  let hostPart = 'server';
  try {
    const parsed = new URL(serverUrl);
    hostPart = sanitizeKeySuffix(`${parsed.host}${parsed.pathname}`);
  } catch {
    hostPart = sanitizeKeySuffix(serverUrl);
  }
  return `${hostPart}_${safeUser}`.slice(0, 64);
}

export async function saveProfileToken(profileId: string, token: string): Promise<void> {
  await writeItem(getProfileTokenKey(profileId), token);
}

export async function loadProfileToken(profileId: string): Promise<string | null> {
  return readItem(getProfileTokenKey(profileId));
}

export async function deleteProfileToken(profileId: string): Promise<void> {
  await deleteItem(getProfileTokenKey(profileId));
}

export async function saveProfileCredentials(
  profileId: string,
  credentials: StoredProfileCredentials,
): Promise<void> {
  await writeItem(
    getProfileCredentialsKey(profileId),
    JSON.stringify({email: credentials.email, password: credentials.password}),
  );
}

export async function loadProfileCredentials(
  profileId: string,
): Promise<StoredProfileCredentials | null> {
  const raw = await readItem(getProfileCredentialsKey(profileId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredProfileCredentials>;
    if (
      typeof parsed?.email === 'string' &&
      parsed.email.length > 0 &&
      typeof parsed?.password === 'string' &&
      parsed.password.length > 0
    ) {
      return {email: parsed.email, password: parsed.password};
    }
    return null;
  } catch {
    return null;
  }
}

export async function deleteProfileCredentials(profileId: string): Promise<void> {
  await deleteItem(getProfileCredentialsKey(profileId));
}

function normalizeAccountProfile(profile: AccountProfile): AccountProfile {
  const serverPreset = resolveServerPreset({
    serverPreset: profile.serverPreset,
    serverUrl: profile.serverUrl,
  });
  const defaultShard = resolveServerDefaultShard({
    serverPreset,
    serverUrl: profile.serverUrl,
    defaultShard: profile.defaultShard,
  });
  if (profile.serverPreset === serverPreset && profile.defaultShard === defaultShard) {
    return profile;
  }
  return {
    ...profile,
    serverPreset,
    defaultShard,
  };
}

export async function saveAccountProfilesStore(payload: AccountProfilesStorePayload): Promise<void> {
  const normalizedPayload: AccountProfilesStorePayload = {
    activeProfileId: payload.activeProfileId,
    profiles: payload.profiles.map(normalizeAccountProfile),
  };
  await writeItem(PROFILES_KEY, JSON.stringify(normalizedPayload));
}

export async function loadAccountProfilesStore(): Promise<AccountProfilesStorePayload> {
  const raw = await readItem(PROFILES_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<AccountProfilesStorePayload>;
      const profiles = Array.isArray(parsed.profiles)
        ? parsed.profiles
            .filter((p): p is AccountProfile => Boolean(p?.id && p?.serverUrl && p?.userId))
            .map(normalizeAccountProfile)
        : [];
      const activeProfileId =
        typeof parsed.activeProfileId === 'string' &&
        profiles.some(p => p.id === parsed.activeProfileId)
          ? parsed.activeProfileId
          : null;
      return {activeProfileId, profiles};
    } catch {
      return {activeProfileId: null, profiles: []};
    }
  }

  // Smooth migration from Stage 1 single-account storage
  const [legacyToken, rawLegacyMeta] = await Promise.all([
    readItem(LEGACY_TOKEN_KEY),
    readItem(LEGACY_META_KEY),
  ]);
  if (legacyToken && rawLegacyMeta) {
    try {
      const meta = JSON.parse(rawLegacyMeta) as StoredSessionMeta;
      if (meta?.serverUrl && meta?.userId) {
        const id = createProfileId(meta.serverUrl, meta.userId);
        const serverPreset = resolveServerPreset({
          serverPreset: meta.serverPreset,
          serverUrl: meta.serverUrl,
        });
        const defaultShard = resolveServerDefaultShard({
          serverPreset,
          serverUrl: meta.serverUrl,
          defaultShard: meta.defaultShard,
        });
        const migrated: AccountProfile = {
          id,
          label: meta.username || 'Commander',
          serverPreset,
          serverUrl: meta.serverUrl,
          defaultShard,
          authMode: 'token',
          username: meta.username || 'Commander',
          userId: meta.userId,
          gcl: 0,
          badge: null,
          lastUsedAt: new Date().toISOString(),
        };
        const payload: AccountProfilesStorePayload = {
          activeProfileId: id,
          profiles: [migrated],
        };
        await Promise.all([
          saveProfileToken(id, legacyToken),
          saveAccountProfilesStore(payload),
          deleteItem(LEGACY_TOKEN_KEY),
          deleteItem(LEGACY_META_KEY),
        ]);
        return payload;
      }
    } catch {
      // ignore corrupted legacy data
    }
  }

  return {activeProfileId: null, profiles: []};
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

export async function saveLanguagePreference(pref: LanguagePreference): Promise<void> {
  await writeItem(LANGUAGE_KEY, pref);
}

export async function loadLanguagePreference(): Promise<LanguagePreference | null> {
  const val = await readItem(LANGUAGE_KEY);
  if (isLanguagePreference(val)) {
    return val;
  }
  return null;
}

export async function saveCompactNumberStylePreference(pref: CompactNumberStylePreference): Promise<void> {
  await writeItem(COMPACT_NUMBER_STYLE_KEY, pref);
}

export async function loadCompactNumberStylePreference(): Promise<CompactNumberStylePreference> {
  const val = await readItem(COMPACT_NUMBER_STYLE_KEY);
  return isCompactNumberStylePreference(val) ? val : 'auto';
}

export interface SppPanelConfig {
  enabled: boolean;
  segment: number;
}

const SPP_PANEL_CONFIG_PREFIX = 'screeps_spp_panel_v1_';

function getSppPanelConfigKey(bucketKey: string): string {
  return `${SPP_PANEL_CONFIG_PREFIX}${sanitizeKeySuffix(bucketKey)}`;
}

export async function loadSppPanelConfig(bucketKey: string): Promise<SppPanelConfig | null> {
  const key = bucketKey.trim();
  if (!key) return null;
  const raw = await readItem(getSppPanelConfigKey(key));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SppPanelConfig>;
    const segment = normalizeSppSegmentNumber(parsed.segment);
    return {
      enabled: parsed.enabled === true,
      segment: segment ?? SPP_RECOMMENDED_SEGMENT,
    };
  } catch {
    return null;
  }
}

export async function saveSppPanelConfig(
  bucketKey: string,
  config: SppPanelConfig,
): Promise<void> {
  const key = bucketKey.trim();
  if (!key) return;
  const segment = normalizeSppSegmentNumber(config.segment) ?? SPP_RECOMMENDED_SEGMENT;
  await writeItem(
    getSppPanelConfigKey(key),
    JSON.stringify({enabled: config.enabled === true, segment}),
  );
}

export async function deleteSppPanelConfig(bucketKey: string): Promise<void> {
  const key = bucketKey.trim();
  if (!key) return;
  await deleteItem(getSppPanelConfigKey(key));
}

const WEB_SHORTCUTS_KEY = 'screeps_mobile_web_shortcuts_v1';

// Alternate slots so an interrupted write leaves the previous list readable.
function shortcutParts(raw: string | null) {
  const match = /^parts:([ab]):(\d+)$/.exec(raw ?? '');
  if (!match || Number(match[2]) > MAX_WEB_SHORTCUTS) return [];
  return Array.from({length: Number(match[2])}, (_, i) => WEB_SHORTCUTS_KEY + '_' + match[1] + i);
}

export async function loadWebShortcuts(): Promise<WebShortcut[]> {
  const raw = await readItem(WEB_SHORTCUTS_KEY);
  const keys = shortcutParts(raw);
  if (!keys.length) return deserializeWebShortcuts(raw);
  const parts = await Promise.all(keys.map(readItem));
  const items = parts.flatMap(deserializeWebShortcuts);
  return items
    .filter((item, i) => items.findIndex(x => x.id === item.id) === i)
    .slice(0, MAX_WEB_SHORTCUTS);
}

export async function saveWebShortcuts(shortcuts: WebShortcut[]) {
  const previous = await readItem(WEB_SHORTCUTS_KEY);
  const parts = partitionWebShortcuts(shortcuts, estimateUtf8ByteLength);
  if (parts.length === 1) {
    await writeItem(WEB_SHORTCUTS_KEY, parts[0]);
  } else {
    const slot = previous?.startsWith('parts:a:') ? 'b' : 'a';
    const marker = 'parts:' + slot + ':' + parts.length;
    const keys = shortcutParts(marker);
    try {
      for (const [i, key] of keys.entries()) await writeItem(key, parts[i]);
      await writeItem(WEB_SHORTCUTS_KEY, marker);
    } catch (error) {
      await Promise.all(keys.map(deleteItem));
      throw error;
    }
  }
  await Promise.all(shortcutParts(previous).map(deleteItem));
}
