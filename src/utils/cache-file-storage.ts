import {Directory as ExpoDirectory, File as ExpoFile, Paths} from 'expo-file-system';
import {Platform} from 'react-native';

import {estimateUtf8ByteLength, type PersistentCacheStorage} from '@core/persistent-cache';

export const CACHE_ROOT_DIR_NAME = 'screeps-cache-v1';
const WEB_STORAGE_PREFIX = 'screeps_cache_v1:';

export interface PlatformJsonFileStorage extends PersistentCacheStorage {
  getDiskBytes: () => number | null;
}

export interface CreatePlatformJsonStorageOptions {
  fileName: string;
  webKey: string;
  legacyFileName?: string;
  legacyWebKey?: string;
}

function getWebLocalStorage(): Storage | null {
  try {
    if (
      typeof globalThis !== 'undefined' &&
      'localStorage' in globalThis &&
      globalThis.localStorage
    ) {
      return globalThis.localStorage;
    }
  } catch {
    // Restricted browser context (private mode / sandboxed iframe)
  }
  return null;
}

export function getManagedCacheRootDirectory(): ExpoDirectory {
  return new ExpoDirectory(Paths.cache, CACHE_ROOT_DIR_NAME);
}

function ensureManagedCacheRootDirectory(): ExpoDirectory {
  const dir = getManagedCacheRootDirectory();
  if (!dir.exists) {
    dir.create({intermediates: true, idempotent: true});
  }
  return dir;
}

/**
 * Creates a platform-backed JSON storage under `Paths.cache/screeps-cache-v1/<fileName>`
 * (or `localStorage` on web), with optional one-time transparent migration from legacy cache paths.
 */
export function createPlatformJsonStorage(
  options: CreatePlatformJsonStorageOptions,
): PlatformJsonFileStorage {
  const fullWebKey = `${WEB_STORAGE_PREFIX}${options.webKey}`;

  if (Platform.OS === 'web') {
    return {
      async read(): Promise<string | null> {
        const storage = getWebLocalStorage();
        if (!storage) return null;
        try {
          const current = storage.getItem(fullWebKey);
          if (current !== null) {
            return current;
          }
          if (options.legacyWebKey) {
            const legacy = storage.getItem(options.legacyWebKey);
            if (legacy !== null) {
              try {
                storage.setItem(fullWebKey, legacy);
                storage.removeItem(options.legacyWebKey);
              } catch {
                // Keep reading legacy payload even if write/remove fails
              }
              return legacy;
            }
          }
          return null;
        } catch {
          return null;
        }
      },

      async write(serialized: string): Promise<void> {
        const storage = getWebLocalStorage();
        if (!storage) return;
        try {
          storage.setItem(fullWebKey, serialized);
          if (options.legacyWebKey) {
            try {
              storage.removeItem(options.legacyWebKey);
            } catch {
              // Ignore cleanup failure
            }
          }
        } catch {
          // Quota exceeded or disabled storage -> degrade gracefully to memory cache
        }
      },

      async remove(): Promise<void> {
        const storage = getWebLocalStorage();
        if (!storage) return;
        try {
          storage.removeItem(fullWebKey);
          if (options.legacyWebKey) {
            storage.removeItem(options.legacyWebKey);
          }
        } catch {
          // Non-fatal remove failure
        }
      },

      getDiskBytes(): number | null {
        const storage = getWebLocalStorage();
        if (!storage) return null;
        try {
          const raw = storage.getItem(fullWebKey);
          if (!raw) return 0;
          return estimateUtf8ByteLength(raw);
        } catch {
          return null;
        }
      },
    };
  }

  return {
    async read(): Promise<string | null> {
      try {
        const file = new ExpoFile(getManagedCacheRootDirectory(), options.fileName);
        if (file.exists) {
          return await file.text();
        }

        if (options.legacyFileName) {
          const legacyFile = new ExpoFile(Paths.cache, options.legacyFileName);
          if (legacyFile.exists) {
            const legacyText = await legacyFile.text();
            try {
              ensureManagedCacheRootDirectory();
              if (!file.exists) {
                file.create({intermediates: true, overwrite: true});
              }
              await file.write(legacyText, {encoding: 'utf8'});
              if (legacyFile.exists) {
                legacyFile.delete();
              }
            } catch {
              // Migration write/cleanup is best-effort; still return legacy data
            }
            return legacyText;
          }
        }

        return null;
      } catch {
        return null;
      }
    },

    async write(serialized: string): Promise<void> {
      try {
        const dir = ensureManagedCacheRootDirectory();
        const file = new ExpoFile(dir, options.fileName);
        if (!file.exists) {
          file.create({intermediates: true, overwrite: true});
        }
        await file.write(serialized, {encoding: 'utf8'});

        if (options.legacyFileName) {
          try {
            const legacyFile = new ExpoFile(Paths.cache, options.legacyFileName);
            if (legacyFile.exists) {
              legacyFile.delete();
            }
          } catch {
            // Ignore legacy cleanup errors
          }
        }
      } catch {
        // Non-fatal disk error -> keep in-memory cache working
      }
    },

    async remove(): Promise<void> {
      try {
        const file = new ExpoFile(getManagedCacheRootDirectory(), options.fileName);
        if (file.exists) {
          file.delete();
        }
      } catch {
        // Non-fatal delete error
      }

      if (options.legacyFileName) {
        try {
          const legacyFile = new ExpoFile(Paths.cache, options.legacyFileName);
          if (legacyFile.exists) {
            legacyFile.delete();
          }
        } catch {
          // Non-fatal legacy delete error
        }
      }
    },

    getDiskBytes(): number | null {
      try {
        const file = new ExpoFile(getManagedCacheRootDirectory(), options.fileName);
        if (!file.exists) return 0;
        const size = Number(file.size);
        return Number.isFinite(size) && size >= 0 ? size : 0;
      } catch {
        return null;
      }
    },
  };
}
