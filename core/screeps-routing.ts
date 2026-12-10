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

export const SERVER_PRESETS: readonly ServerPreset[] = [
  {
    id: 'official',
    label: '正式服',
    shortLabel: '正式服',
    serverUrl: 'https://screeps.com',
    defaultShard: 'shard0',
    description: 'screeps.com · shard0 ~ shard3 / shardX',
  },
  {
    id: 'season',
    label: '赛季服',
    shortLabel: '赛季服',
    serverUrl: 'https://screeps.com/season',
    defaultShard: 'shardSeason',
    description: 'screeps.com/season · shardSeason',
  },
  {
    id: 'ptr',
    label: 'PTR 测试服',
    shortLabel: 'PTR',
    serverUrl: 'https://screeps.com/ptr',
    defaultShard: 'shard0',
    description: 'screeps.com/ptr · 公开测试',
  },
] as const;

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
    throw new Error('请输入服务器地址');
  }
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  const defaultScheme = isPrivateOrLanHost(trimmed) ? 'http://' : 'https://';
  const withProtocol = hasScheme ? trimmed : `${defaultScheme}${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error('服务器地址格式无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 服务器地址');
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
