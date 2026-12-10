import {useEffect, useState} from 'react';

import {normalizeCacheServerUrl} from '@core/cache-keys';
import {PersistentJsonCache} from '@core/persistent-cache';
import {extractServerMapTileBaseUrl, ScreepsApiClient} from '@core/screeps-api';
import {normalizeMapTileBaseUrl} from '@core/world-map';
import {createPlatformJsonStorage} from '@/utils/cache-file-storage';

export interface CachedServerCapabilities {
  mapTileBaseUrl: string | null;
}

const SERVER_CAPABILITIES_MAX_ENTRIES = 32;
const SERVER_CAPABILITIES_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (revalidated once per app session)

const serverCapabilitiesStorage = createPlatformJsonStorage({
  fileName: 'server-capabilities-v1.json',
  webKey: 'server_capabilities_v1',
});

function validateCapabilities(raw: unknown): CachedServerCapabilities | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (rec.mapTileBaseUrl === null) {
    return {mapTileBaseUrl: null};
  }
  const normalized = normalizeMapTileBaseUrl(
    typeof rec.mapTileBaseUrl === 'string' ? rec.mapTileBaseUrl : null,
  );
  if (!normalized) return null;
  return {mapTileBaseUrl: normalized};
}

const capabilitiesCache = new PersistentJsonCache<CachedServerCapabilities>({
  storage: serverCapabilitiesStorage,
  maxEntries: SERVER_CAPABILITIES_MAX_ENTRIES,
  ttlMs: SERVER_CAPABILITIES_TTL_MS,
  staleWhileRevalidate: true,
  validateValue: validateCapabilities,
});

const listeners = new Set<() => void>();
const inFlightByServer = new Map<string, Promise<string | null>>();
const refreshedInSession = new Set<string>();
let hydratePromise: Promise<void> | null = null;

function notifyListeners(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // isolate subscriber errors
    }
  }
}

export function subscribeServerCapabilities(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function hydrateServerCapabilitiesCache(): Promise<void> {
  if (!hydratePromise) {
    hydratePromise = capabilitiesCache
      .hydrate()
      .then(() => {
        notifyListeners();
      })
      .catch(() => {
        // ignore disk hydration errors
      });
  }
  return hydratePromise;
}

export function getCachedServerMapTileBaseUrl(
  serverUrl: string | null | undefined,
): string | null {
  const key = normalizeCacheServerUrl(serverUrl);
  if (!key) return null;
  const entry = capabilitiesCache.get(key);
  return entry?.mapTileBaseUrl ?? null;
}

/**
 * Resolves and caches `/api/version` -> `map-url-replace` base URL per normalized `serverUrl`.
 * Deduplicates concurrent requests and silently revalidates once per app session so season
 * rollovers (e.g. season12 -> season13) automatically refresh persisted entries.
 */
export function ensureServerMapTileBaseUrl(
  serverUrl: string | null | undefined,
  token?: string | null,
  options?: {force?: boolean},
): Promise<string | null> {
  const key = normalizeCacheServerUrl(serverUrl);
  if (!key || !serverUrl) return Promise.resolve(null);

  const cached = capabilitiesCache.get(key);
  if (!options?.force && refreshedInSession.has(key)) {
    return Promise.resolve(cached?.mapTileBaseUrl ?? null);
  }

  const existing = inFlightByServer.get(key);
  if (existing) {
    return existing;
  }

  const req = (async () => {
    try {
      await hydrateServerCapabilitiesCache();
      const api = new ScreepsApiClient({
        serverUrl,
        token: token ?? undefined,
      });
      const version = await api.getServerVersion();
      const nextUrl = extractServerMapTileBaseUrl(version);
      refreshedInSession.add(key);
      const prevUrl = capabilitiesCache.get(key)?.mapTileBaseUrl ?? null;
      capabilitiesCache.set(key, {mapTileBaseUrl: nextUrl});
      if (prevUrl !== nextUrl) {
        notifyListeners();
      }
      return nextUrl;
    } catch {
      return capabilitiesCache.get(key)?.mapTileBaseUrl ?? null;
    } finally {
      inFlightByServer.delete(key);
    }
  })();

  inFlightByServer.set(key, req);
  return req;
}

export async function clearServerCapabilitiesCache(): Promise<void> {
  refreshedInSession.clear();
  await capabilitiesCache.clear();
  notifyListeners();
}

/**
 * React hook returning the cached dynamic `mapTileBaseUrl` for the given live server,
 * automatically triggering `/api/version` resolution & re-rendering when updated.
 */
export function useServerMapTileBaseUrl(
  serverUrl: string | null | undefined,
  token: string | null | undefined,
  mode: 'live' | 'demo' | 'unauthenticated' | undefined,
): string | null {
  const [, setRevision] = useState(0);

  useEffect(() => {
    return subscribeServerCapabilities(() => {
      setRevision(n => n + 1);
    });
  }, []);

  useEffect(() => {
    if (mode !== 'live' || !serverUrl) return;
    void ensureServerMapTileBaseUrl(serverUrl, token);
  }, [mode, serverUrl, token]);

  if (mode !== 'live' || !serverUrl) return null;
  return getCachedServerMapTileBaseUrl(serverUrl);
}
