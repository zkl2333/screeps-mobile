import {Directory as ExpoDirectory, File as ExpoFile, Paths} from 'expo-file-system';
import {Platform} from 'react-native';

export const USER_DATA_ROOT_DIR_NAME = 'screeps-user-data-v1';
const WEB_USER_DATA_PREFIX = 'screeps_user_data_v1:';

export interface PlatformUserDataStorage {
  read: () => Promise<string | null>;
  write: (serialized: string) => Promise<void>;
  remove: () => Promise<void>;
}

export interface CreatePlatformUserDataStorageOptions {
  fileName: string;
  webKey: string;
}

const memoryFallback = new Map<string, string>();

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

export function getManagedUserDataRootDirectory(): ExpoDirectory {
  return new ExpoDirectory(Paths.document, USER_DATA_ROOT_DIR_NAME);
}

function ensureManagedUserDataRootDirectory(): ExpoDirectory {
  const dir = getManagedUserDataRootDirectory();
  if (!dir.exists) {
    dir.create({intermediates: true, idempotent: true});
  }
  return dir;
}

/**
 * Creates a persistent storage for user-authored data under
 * `Paths.document/screeps-user-data-v1/<fileName>` (or `localStorage` with
 * prefix `screeps_user_data_v1:` on web), with an in-memory fallback when
 * disk/storage access fails. Never uses `Paths.cache` or `expo-secure-store`.
 */
export function createPlatformUserDataStorage(
  options: CreatePlatformUserDataStorageOptions,
): PlatformUserDataStorage {
  const fullWebKey = `${WEB_USER_DATA_PREFIX}${options.webKey}`;
  const fallbackKey = `${USER_DATA_ROOT_DIR_NAME}:${options.fileName}`;

  if (Platform.OS === 'web') {
    return {
      async read(): Promise<string | null> {
        const storage = getWebLocalStorage();
        if (!storage) {
          return memoryFallback.get(fallbackKey) ?? null;
        }
        try {
          const current = storage.getItem(fullWebKey);
          if (current !== null) {
            memoryFallback.set(fallbackKey, current);
            return current;
          }
          return memoryFallback.get(fallbackKey) ?? null;
        } catch {
          return memoryFallback.get(fallbackKey) ?? null;
        }
      },

      async write(serialized: string): Promise<void> {
        memoryFallback.set(fallbackKey, serialized);
        const storage = getWebLocalStorage();
        if (!storage) return;
        try {
          storage.setItem(fullWebKey, serialized);
        } catch {
          // Quota exceeded or disabled storage -> retain in memory fallback
        }
      },

      async remove(): Promise<void> {
        memoryFallback.delete(fallbackKey);
        const storage = getWebLocalStorage();
        if (!storage) return;
        try {
          storage.removeItem(fullWebKey);
        } catch {
          // Non-fatal remove failure
        }
      },
    };
  }

  return {
    async read(): Promise<string | null> {
      try {
        const file = new ExpoFile(getManagedUserDataRootDirectory(), options.fileName);
        if (file.exists) {
          const text = await file.text();
          memoryFallback.set(fallbackKey, text);
          return text;
        }
        return memoryFallback.get(fallbackKey) ?? null;
      } catch {
        return memoryFallback.get(fallbackKey) ?? null;
      }
    },

    async write(serialized: string): Promise<void> {
      memoryFallback.set(fallbackKey, serialized);
      try {
        const dir = ensureManagedUserDataRootDirectory();
        const file = new ExpoFile(dir, options.fileName);
        if (!file.exists) {
          file.create({intermediates: true, overwrite: true});
        }
        await file.write(serialized, {encoding: 'utf8'});
      } catch {
        // Non-fatal disk error -> keep in-memory fallback working
      }
    },

    async remove(): Promise<void> {
      memoryFallback.delete(fallbackKey);
      try {
        const file = new ExpoFile(getManagedUserDataRootDirectory(), options.fileName);
        if (file.exists) {
          file.delete();
        }
      } catch {
        // Non-fatal delete error
      }
    },
  };
}
