import {
  DECORATION_TEXTURE_MAX_BYTES,
  DecorationTextureCacheStore,
  extractDecorationTextureUrls,
  isAllowedDecorationTextureUrl,
  rewriteDecorationTextureUrls,
  RoomDecorationMetadataCache,
  type DecorationTextureCacheStats,
  type DecorationTextureFetchResult,
  type NormalizedRoomDecorationItem,
} from '@core/room-decorations';
import {ScreepsApiClient} from '@core/screeps-api';
import {createPlatformJsonStorage} from '@/utils/cache-file-storage';

const DECORATION_CACHE_FILE_NAME = 'decorations-v1.json';
const DECORATION_WEB_KEY = 'decorations_v1';
const TEXTURE_FETCH_TIMEOUT_MS = 15_000;

const decorationTextureStorage = createPlatformJsonStorage({
  fileName: DECORATION_CACHE_FILE_NAME,
  webKey: DECORATION_WEB_KEY,
});

async function fetchDecorationTextureNative(
  url: string,
): Promise<DecorationTextureFetchResult | null> {
  if (!isAllowedDecorationTextureUrl(url)) {
    return null;
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const init: RequestInit = {
    method: 'GET',
    headers: {
      Accept: 'image/svg+xml, image/png, image/webp, image/jpeg, */*;q=0.8',
    },
  };
  if (controller) {
    init.signal = controller.signal;
    timer = setTimeout(() => {
      controller.abort();
    }, TEXTURE_FETCH_TIMEOUT_MS);
  }

  try {
    const response = await globalThis.fetch(url, init);
    if (!response.ok) {
      return null;
    }
    const contentLengthHeader = response.headers?.get?.('content-length');
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > DECORATION_TEXTURE_MAX_BYTES) {
        return null;
      }
    }

    const buffer = await response.arrayBuffer();
    if (!buffer || buffer.byteLength === 0 || buffer.byteLength > DECORATION_TEXTURE_MAX_BYTES) {
      return null;
    }

    return {
      bytes: new Uint8Array(buffer),
      contentType: response.headers?.get?.('content-type') ?? null,
    };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const sharedDecorationTextureStore = new DecorationTextureCacheStore({
  storage: decorationTextureStorage,
  maxConcurrency: 1,
  fetcher: fetchDecorationTextureNative,
});

const sharedRoomDecorationMetadataCache = new RoomDecorationMetadataCache();

export function hydrateOfficialDecorationCache(): Promise<void> {
  return sharedDecorationTextureStore.hydrate();
}

export function flushOfficialDecorationCachePersistence(): Promise<void> {
  return sharedDecorationTextureStore.flushPersistence();
}

export function getOfficialDecorationCacheStats(): DecorationTextureCacheStats {
  return sharedDecorationTextureStore.getStats();
}

export function getOfficialDecorationDiskBytes(): number | null {
  return decorationTextureStorage.getDiskBytes();
}

export async function clearOfficialDecorationCache(): Promise<void> {
  sharedRoomDecorationMetadataCache.clear();
  await sharedDecorationTextureStore.clear();
}

export interface LoadRoomDecorationsForWebViewParams {
  serverUrl: string;
  token?: string | null;
  roomName: string;
  shard?: string;
  isCancelled?: () => boolean;
}

/**
 * Loads, normalizes, and inlines (as `data:image/...;base64,...` URIs) all official room
 * decorations for a live room so the offline WebView (`https://screeps.local/`) never hits
 * S3 CORS restrictions.
 *
 * Returns `null` if cancelled mid-flight so callers discard stale room responses cleanly.
 */
export async function loadRoomDecorationsForWebView(
  params: LoadRoomDecorationsForWebViewParams,
): Promise<NormalizedRoomDecorationItem[] | null> {
  const {serverUrl, token, roomName, shard, isCancelled} = params;
  if (isCancelled?.()) return null;

  await sharedDecorationTextureStore.hydrate();
  if (isCancelled?.()) return null;

  const normalized = await sharedRoomDecorationMetadataCache.getOrFetch(
    {
      serverUrl,
      shard,
      roomName,
    },
    async () => {
      const api = new ScreepsApiClient({
        serverUrl,
        token: token ?? undefined,
      });
      return api.getRoomDecorations(roomName, shard);
    },
  );
  if (isCancelled?.()) return null;
  if (normalized.length === 0) return [];

  const textureUrls = extractDecorationTextureUrls(normalized);
  if (textureUrls.length === 0) {
    return rewriteDecorationTextureUrls(normalized, new Map());
  }

  const dataUriByUrl = await sharedDecorationTextureStore.prefetchTextures({
    urls: textureUrls,
    isCancelled,
  });
  if (isCancelled?.()) return null;

  return rewriteDecorationTextureUrls(normalized, dataUriByUrl);
}
