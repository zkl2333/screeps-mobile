import {t, tDynamic, type SupportedLocale} from './i18n/index.ts';

export const SUPPORTED_SHARDS = [
  'shard0',
  'shard1',
  'shard2',
  'shard3',
  'shardX',
  'shardSeason',
] as const;

export type ServerPresetId = 'official' | 'season' | 'ptr' | 'custom';

export interface ServerPreset {
  id: Exclude<ServerPresetId, 'custom'>;
  label: string;
  shortLabel: string;
  serverUrl: string;
  defaultShard: string;
  description: string;
}

interface ServerPresetBase {
  id: Exclude<ServerPresetId, 'custom'>;
  serverUrl: string;
  defaultShard: string;
}

const SERVER_PRESET_BASES: readonly ServerPresetBase[] = [
  {
    id: 'official',
    serverUrl: 'https://screeps.com',
    defaultShard: 'shard0',
  },
  {
    id: 'season',
    serverUrl: 'https://screeps.com/season',
    defaultShard: 'shardSeason',
  },
  {
    id: 'ptr',
    serverUrl: 'https://screeps.com/ptr',
    defaultShard: 'shard0',
  },
] as const;

export function getServerPresets(locale?: SupportedLocale): ServerPreset[] {
  const opts = locale ? {lng: locale} : undefined;
  return SERVER_PRESET_BASES.map(base => ({
    ...base,
    label: tDynamic(`account.presets.${base.id}.label`, opts),
    shortLabel: tDynamic(`account.presets.${base.id}.shortLabel`, opts),
    description: tDynamic(`account.presets.${base.id}.description`, opts),
  }));
}

export const SERVER_PRESETS: readonly ServerPreset[] = SERVER_PRESET_BASES.map(base => ({
  id: base.id,
  serverUrl: base.serverUrl,
  defaultShard: base.defaultShard,
  get label() {
    return tDynamic(`account.presets.${base.id}.label`);
  },
  get shortLabel() {
    return tDynamic(`account.presets.${base.id}.shortLabel`);
  },
  get description() {
    return tDynamic(`account.presets.${base.id}.description`);
  },
}));

export const VALID_SHARD_RE = /^shard(?:[0-3]|X|Season)$/;
export const VALID_ROOM_NAME_RE = /^([EW])(\d+)([NS])(\d+)$/;
export const TERRAIN_STRING_LENGTH = 2500;
export const VALID_TERRAIN_RE = /^[0-3]{2500}$/;

export function isValidShard(shard: unknown): shard is string {
  return typeof shard === 'string' && VALID_SHARD_RE.test(shard);
}

export function isValidRoomName(roomName: unknown): roomName is string {
  return typeof roomName === 'string' && VALID_ROOM_NAME_RE.test(roomName);
}

export function isValidTerrainString(encoded: unknown): encoded is string {
  return typeof encoded === 'string' && VALID_TERRAIN_RE.test(encoded);
}

function isPrivateOrLanHost(rawHost: string): boolean {
  const hostOnly = rawHost.split('/')[0]?.toLowerCase() ?? '';
  if (!hostOnly) return false;
  if (
    hostOnly.startsWith('localhost') ||
    hostOnly.startsWith('127.') ||
    hostOnly.startsWith('192.168.') ||
    hostOnly.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostOnly) ||
    /\.local(?::\d+)?$/.test(hostOnly) ||
    /:21025$/.test(hostOnly)
  ) {
    return true;
  }
  return false;
}

export function normalizeServerUrl(rawUrl: string): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    throw new Error(t('account.routingErrors.emptyUrl'));
  }
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  const defaultScheme = isPrivateOrLanHost(trimmed) ? 'http://' : 'https://';
  const withProtocol = hasScheme ? trimmed : `${defaultScheme}${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error(t('account.routingErrors.invalidUrl'));
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(t('account.routingErrors.unsupportedProtocol'));
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

export function formatServerDisplayHost(serverUrl: string): string {
  try {
    const normalized = normalizeServerUrl(serverUrl);
    return normalized.replace(/^https?:\/\//i, '');
  } catch {
    return String(serverUrl || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  }
}

export function isSeasonServerConfig({
  serverName,
  serverUrl,
  defaultShard,
}: {
  serverName?: string;
  serverUrl?: string;
  defaultShard?: string;
} = {}): boolean {
  if (serverName === 'season' || defaultShard === 'shardSeason') return true;
  if (typeof serverUrl === 'string' && serverUrl) {
    try {
      const {pathname} = new URL(serverUrl);
      return pathname === '/season' || pathname.startsWith('/season/');
    } catch {
      return /(?:^|\/)season(?:\/|$)/.test(serverUrl);
    }
  }
  return false;
}

export function inferServerPreset(serverUrl: string): ServerPresetId {
  const normalized = String(serverUrl ?? '').trim().replace(/\/+$/, '').toLowerCase();
  if (normalized === 'https://screeps.com' || normalized === 'https://screeps.com/api') {
    return 'official';
  }
  if (normalized === 'https://screeps.com/season' || normalized === 'https://screeps.com/season/api') {
    return 'season';
  }
  if (normalized === 'https://screeps.com/ptr' || normalized === 'https://screeps.com/ptr/api') {
    return 'ptr';
  }
  return 'custom';
}

export function getPresetDefaultShard(preset: ServerPresetId, serverUrl?: string): string {
  if (preset === 'season' || isSeasonServerConfig({serverUrl})) {
    return 'shardSeason';
  }
  return 'shard0';
}

export function resolveServerPreset({
  serverPreset,
  serverUrl,
}: {
  serverPreset?: ServerPresetId | string | null;
  serverUrl?: string | null;
} = {}): ServerPresetId {
  const normalizedUrl = typeof serverUrl === 'string' ? serverUrl.trim() : '';
  if (isSeasonServerConfig({serverUrl: normalizedUrl})) {
    return 'season';
  }
  if (serverPreset === 'official' || serverPreset === 'season' || serverPreset === 'ptr') {
    return serverPreset;
  }
  if (normalizedUrl) {
    return inferServerPreset(normalizedUrl);
  }
  return 'custom';
}

export function resolveServerDefaultShard({
  serverPreset,
  serverUrl,
  defaultShard,
}: {
  serverPreset?: ServerPresetId | string | null;
  serverUrl?: string | null;
  defaultShard?: string | null;
} = {}): string {
  const normalizedUrl = typeof serverUrl === 'string' ? serverUrl.trim() : '';
  const resolvedPreset = resolveServerPreset({
    serverPreset,
    serverUrl: normalizedUrl,
  });
  if (resolvedPreset === 'season' || isSeasonServerConfig({serverUrl: normalizedUrl})) {
    return 'shardSeason';
  }
  const cleanShard = typeof defaultShard === 'string' ? defaultShard.trim() : '';
  if (cleanShard && cleanShard !== 'shardSeason') {
    return cleanShard;
  }
  return getPresetDefaultShard(resolvedPreset, normalizedUrl || undefined);
}

export function resolveApiRoot(shard?: string, serverUrl = 'https://screeps.com'): string {
  const base = String(serverUrl || 'https://screeps.com').trim().replace(/\/+$/, '');
  if (base.endsWith('/season/api')) return base;
  if (base.endsWith('/season')) return `${base}/api`;
  if (base.endsWith('/ptr/api')) return base;
  if (base.endsWith('/ptr')) return `${base}/api`;
  if (shard === 'shardSeason') {
    if (base.endsWith('/api')) return `${base.slice(0, -4)}/season/api`;
    return `${base}/season/api`;
  }
  if (base.endsWith('/api')) return base;
  return `${base}/api`;
}

export function resolveWsUrl(serverUrl = 'https://screeps.com'): string {
  const normalized = String(serverUrl || 'https://screeps.com').trim().replace(/\/+$/, '');
  const url = new URL(normalized);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  let basePath = url.pathname.replace(/\/+$/, '');
  if (basePath.endsWith('/api')) {
    basePath = basePath.slice(0, -4);
  }
  url.pathname = `${basePath}/socket/websocket`;
  url.search = '';
  url.hash = '';
  return url.toString();
}
