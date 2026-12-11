import Constants from 'expo-constants';
import {Alert, Linking, Platform} from 'react-native';
import {create} from 'zustand';

import {t} from '@core/i18n';
import {
  GITHUB_RELEASES_LATEST_PAGE_URL,
  GITHUB_RELEASE_MANIFEST_URL,
  evaluateAndroidUpdate,
  formatAppVersion,
  parseAndroidUpdateManifest,
  type AndroidUpdateManifest,
} from '@core/app-update';
import type {NativeUpdateCheckOutcome} from '@core/ota-update';
import {createPlatformJsonStorage} from '@/utils/cache-file-storage';
import {
  getAndroidAppUpdaterModule,
  subscribeDownloadProgress,
  type DownloadProgressEvent,
} from '../../modules/android-app-updater/src';

const CHECK_TIMEOUT_MS = 8_000;

const updatePrefsStorage = createPlatformJsonStorage({
  fileName: 'app-update-prefs-v1.json',
  webKey: 'app_update_prefs_v1',
});

export type UpdateCheckPhase = 'idle' | 'checking' | 'up-to-date' | 'available' | 'error';

export type UpdateDownloadPhase =
  | 'idle'
  | 'downloading'
  | 'verifying'
  | 'needs-permission'
  | 'ready'
  | 'error';

interface PersistedUpdatePrefs {
  ignoredVersionCode: number | null;
}

interface InstalledMeta {
  versionName: string;
  versionCode: number;
  supportedAbis: string[];
}

function readFallbackInstalledMeta(): InstalledMeta {
  const expoConfig = Constants.expoConfig;
  const nativeAppVersion =
    typeof Constants.nativeAppVersion === 'string' && Constants.nativeAppVersion.trim()
      ? Constants.nativeAppVersion.trim()
      : null;
  const versionName =
    nativeAppVersion ??
    (typeof expoConfig?.version === 'string' && expoConfig.version.trim()
      ? expoConfig.version.trim()
      : '0.1.0');

  const nativeBuildParsed =
    typeof Constants.nativeBuildVersion === 'string'
      ? Number.parseInt(Constants.nativeBuildVersion.trim(), 10)
      : Number.NaN;
  const rawPlatformCode =
    Platform.OS === 'ios'
      ? Number.parseInt(String(expoConfig?.ios?.buildNumber ?? ''), 10)
      : expoConfig?.android?.versionCode;
  const versionCode =
    Number.isInteger(nativeBuildParsed) && nativeBuildParsed > 0
      ? nativeBuildParsed
      : typeof rawPlatformCode === 'number' && Number.isInteger(rawPlatformCode) && rawPlatformCode > 0
        ? rawPlatformCode
        : 1;
  return {
    versionName,
    versionCode,
    supportedAbis: [],
  };
}

function readInstalledMeta(): InstalledMeta {
  if (Platform.OS !== 'android') {
    return readFallbackInstalledMeta();
  }
  const nativeModule = getAndroidAppUpdaterModule();
  if (nativeModule) {
    try {
      const info = nativeModule.getInstalledVersionInfo();
      if (info && typeof info.versionName === 'string' && Number.isInteger(info.versionCode)) {
        return {
          versionName: info.versionName.trim() || '0.1.0',
          versionCode: info.versionCode > 0 ? info.versionCode : 1,
          supportedAbis: Array.isArray(info.supportedAbis) ? info.supportedAbis : [],
        };
      }
    } catch {
      // Fall back to expo-constants when native module lookup fails
    }
  }
  return readFallbackInstalledMeta();
}

async function readIgnoredVersionCode(): Promise<number | null> {
  try {
    const raw = await updatePrefsStorage.read();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedUpdatePrefs>;
    if (
      typeof parsed.ignoredVersionCode === 'number' &&
      Number.isInteger(parsed.ignoredVersionCode) &&
      parsed.ignoredVersionCode > 0
    ) {
      return parsed.ignoredVersionCode;
    }
    return null;
  } catch {
    return null;
  }
}

async function persistIgnoredVersionCode(versionCode: number | null): Promise<void> {
  const payload: PersistedUpdatePrefs = {ignoredVersionCode: versionCode};
  await updatePrefsStorage.write(JSON.stringify(payload));
}

function extractNativeErrorInfo(error: unknown): {code: string; message: string} {
  if (error && typeof error === 'object') {
    const record = error as {code?: unknown; message?: unknown};
    const code = typeof record.code === 'string' ? record.code : '';
    const message = typeof record.message === 'string' ? record.message : String(error);
    return {code, message};
  }
  return {code: '', message: String(error ?? '')};
}

function formatDownloadFailureMessage(error: unknown): string {
  const {code, message} = extractNativeErrorInfo(error);
  const combined = `${code} ${message}`;
  if (combined.includes('SHA256_MISMATCH')) {
    return t('stores.appUpdate.sha256Failed');
  }
  if (combined.includes('HTTP_404')) {
    return t('stores.appUpdate.http404');
  }
  if (combined.includes('HTTP_')) {
    const match = /HTTP_\d+/.exec(combined);
    return t('stores.appUpdate.httpError', {
      status: match ? match[0] : t('stores.appUpdate.httpErrorFallback'),
    });
  }
  return t('stores.appUpdate.downloadFailed');
}

export interface AppUpdateState {
  hydrated: boolean;
  installedVersionName: string;
  installedVersionCode: number;
  supportedAbis: string[];
  ignoredVersionCode: number | null;
  checkPhase: UpdateCheckPhase;
  manifest: AndroidUpdateManifest | null;
  abiCompatible: boolean;
  modalVisible: boolean;
  downloadPhase: UpdateDownloadPhase;
  downloadProgress: number;
  downloadedBytes: number;
  totalBytes: number;
  readyApkPath: string | null;
  errorMessage: string | null;
  lastCheckedAt: number | null;

  hydrate: () => Promise<void>;
  checkForUpdate: (options?: {
    manual?: boolean;
    suppressAlerts?: boolean;
  }) => Promise<NativeUpdateCheckOutcome>;
  openUpdateModal: () => void;
  dismissModal: () => void;
  remindLater: () => Promise<void>;
  startUpdate: () => Promise<void>;
  cancelUpdate: () => void;
  retryInstall: () => void;
  handleAppForeground: () => void;
  openReleasePage: () => Promise<void>;
}

const initialMeta = readInstalledMeta();

let activeDownloadSeq = 0;
let activeDownloadPromise: Promise<unknown> | null = null;

export const useAppUpdateStore = create<AppUpdateState>((set, get) => ({
  hydrated: false,
  installedVersionName: initialMeta.versionName,
  installedVersionCode: initialMeta.versionCode,
  supportedAbis: initialMeta.supportedAbis,
  ignoredVersionCode: null,
  checkPhase: 'idle',
  manifest: null,
  abiCompatible: true,
  modalVisible: false,
  downloadPhase: 'idle',
  downloadProgress: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  readyApkPath: null,
  errorMessage: null,
  lastCheckedAt: null,

  hydrate: async () => {
    if (Platform.OS !== 'android') {
      return;
    }
    const meta = readInstalledMeta();
    const ignored = await readIgnoredVersionCode();
    set({
      hydrated: true,
      installedVersionName: meta.versionName,
      installedVersionCode: meta.versionCode,
      supportedAbis: meta.supportedAbis,
      ignoredVersionCode: ignored,
    });
  },

  checkForUpdate: async (options = {}): Promise<NativeUpdateCheckOutcome> => {
    if (Platform.OS !== 'android') {
      return 'skipped';
    }
    const manual = Boolean(options.manual);
    const suppressAlerts = Boolean(options.suppressAlerts);
    const {checkPhase, downloadPhase, manifest: existingManifest} = get();
    if (
      checkPhase === 'checking' ||
      downloadPhase === 'downloading' ||
      downloadPhase === 'verifying'
    ) {
      return existingManifest ? 'available' : 'skipped';
    }

    if (!get().hydrated) {
      await get().hydrate();
    }

    const {installedVersionName, installedVersionCode, supportedAbis, ignoredVersionCode} = get();

    set({checkPhase: 'checking', errorMessage: null});

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);

    try {
      const response = await fetch(`${GITHUB_RELEASE_MANIFEST_URL}?t=${Date.now()}`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'Cache-Control': 'no-cache',
        },
        signal: controller.signal,
      });

      if (response.status === 404) {
        set({checkPhase: 'idle', lastCheckedAt: Date.now()});
        if (manual && !suppressAlerts) {
          Alert.alert(
            t('stores.appUpdate.noReleaseTitle'),
            t('stores.appUpdate.noReleaseMessage'),
            [
              {text: t('stores.appUpdate.gotIt'), style: 'cancel'},
              {
                text: t('stores.appUpdate.openGithubReleases'),
                onPress: () => {
                  void Linking.openURL(GITHUB_RELEASES_LATEST_PAGE_URL);
                },
              },
            ],
          );
        }
        return 'no-release';
      }

      if (!response.ok) {
        throw new Error(`HTTP_${response.status}`);
      }

      const rawJson: unknown = await response.json();
      const manifest = parseAndroidUpdateManifest(rawJson);
      if (!manifest) {
        throw new Error('INVALID_MANIFEST');
      }

      const evaluation = evaluateAndroidUpdate({
        manifest,
        installedVersionCode,
        ignoredVersionCode,
        manual,
        supportedAbis,
      });

      if (evaluation.hasUpdate) {
        const currentState = get();
        const versionChanged = currentState.manifest?.versionCode !== manifest.versionCode;
        if (
          versionChanged &&
          (currentState.downloadPhase === 'downloading' ||
            currentState.downloadPhase === 'verifying' ||
            activeDownloadPromise !== null)
        ) {
          get().cancelUpdate();
        }
        set(state => ({
          checkPhase: 'available',
          manifest,
          abiCompatible: evaluation.abiCompatible,
          modalVisible: evaluation.shouldPrompt ? true : state.modalVisible,
          lastCheckedAt: Date.now(),
          errorMessage: null,
          ...(versionChanged
            ? {
                downloadPhase: 'idle' as const,
                downloadProgress: 0,
                downloadedBytes: 0,
                totalBytes: manifest.sizeBytes,
                readyApkPath: null,
              }
            : {}),
        }));
        return 'available';
      } else {
        set({
          checkPhase: 'up-to-date',
          manifest: null,
          abiCompatible: true,
          lastCheckedAt: Date.now(),
          errorMessage: null,
        });
        if (manual && !suppressAlerts) {
          Alert.alert(
            t('stores.appUpdate.upToDateTitle'),
            t('stores.appUpdate.upToDateMessage', {
              version: formatAppVersion(installedVersionName, installedVersionCode),
            }),
          );
        }
        return 'up-to-date';
      }
    } catch {
      set({checkPhase: 'error', lastCheckedAt: Date.now()});
      if (manual && !suppressAlerts) {
        Alert.alert(
          t('stores.appUpdate.checkFailedTitle'),
          t('stores.appUpdate.checkFailedMessage'),
          [
            {text: t('stores.appUpdate.gotIt'), style: 'cancel'},
            {
              text: t('stores.appUpdate.openGithubReleases'),
              onPress: () => {
                void Linking.openURL(GITHUB_RELEASES_LATEST_PAGE_URL);
              },
            },
          ],
        );
      }
      return 'error';
    } finally {
      clearTimeout(timer);
    }
  },

  openUpdateModal: () => {
    if (Platform.OS !== 'android') return;
    if (!get().manifest) return;
    set({modalVisible: true});
  },

  dismissModal: () => {
    if (Platform.OS !== 'android') return;
    const phase = get().downloadPhase;
    if (phase === 'downloading' || phase === 'verifying') {
      return;
    }
    set({modalVisible: false});
  },

  remindLater: async () => {
    if (Platform.OS !== 'android') return;
    const {manifest, downloadPhase} = get();
    if (downloadPhase === 'downloading' || downloadPhase === 'verifying') {
      get().cancelUpdate();
    }
    if (manifest) {
      set({ignoredVersionCode: manifest.versionCode, modalVisible: false});
      await persistIgnoredVersionCode(manifest.versionCode);
    } else {
      set({modalVisible: false});
    }
  },

  startUpdate: async () => {
    if (Platform.OS !== 'android') return;
    const {manifest, downloadPhase} = get();
    if (!manifest) return;
    if (downloadPhase === 'downloading' || downloadPhase === 'verifying') {
      return;
    }

    const nativeModule = getAndroidAppUpdaterModule();
    if (!nativeModule) {
      set({
        downloadPhase: 'error',
        errorMessage: t('stores.appUpdate.noNativeModule'),
      });
      return;
    }

    const seq = ++activeDownloadSeq;

    set({
      downloadPhase: 'downloading',
      downloadProgress: 0,
      downloadedBytes: 0,
      totalBytes: manifest.sizeBytes,
      errorMessage: null,
    });

    while (activeDownloadPromise) {
      const pendingDownload = activeDownloadPromise;
      await pendingDownload.catch(() => undefined);
      if (seq !== activeDownloadSeq) {
        return;
      }
      if (activeDownloadPromise === pendingDownload) {
        activeDownloadPromise = null;
      }
    }

    const subscription = subscribeDownloadProgress((event: DownloadProgressEvent) => {
      if (seq !== activeDownloadSeq) {
        return;
      }
      if (event.phase === 'verifying') {
        set({
          downloadPhase: 'verifying',
          downloadProgress: 0.99,
          downloadedBytes: event.downloadedBytes,
          totalBytes: event.totalBytes > 0 ? event.totalBytes : manifest.sizeBytes,
        });
      } else if (event.phase === 'downloading') {
        set({
          downloadPhase: 'downloading',
          downloadProgress: Math.max(0, Math.min(0.99, event.progress)),
          downloadedBytes: event.downloadedBytes,
          totalBytes: event.totalBytes > 0 ? event.totalBytes : manifest.sizeBytes,
        });
      } else if (event.phase === 'ready') {
        set({
          downloadProgress: 1,
          downloadedBytes: event.downloadedBytes,
          totalBytes: event.totalBytes > 0 ? event.totalBytes : event.downloadedBytes,
        });
      }
    });

    let downloadPromise: Promise<unknown> | null = null;
    try {
      const request = nativeModule.downloadAndVerifyApk(
        manifest.downloadUrl,
        manifest.versionName,
        manifest.versionCode,
        manifest.sha256,
        manifest.sizeBytes,
      );
      downloadPromise = request;
      activeDownloadPromise = request;

      const result = await request;
      if (seq !== activeDownloadSeq) {
        return;
      }

      set({
        readyApkPath: result.filePath,
        downloadProgress: 1,
        errorMessage: null,
      });

      const outcome = nativeModule.installApk(result.filePath);
      if (seq !== activeDownloadSeq) {
        return;
      }
      if (outcome === 'LAUNCHED') {
        set({downloadPhase: 'ready', errorMessage: null});
      } else if (outcome === 'NEEDS_PERMISSION') {
        set({downloadPhase: 'needs-permission', errorMessage: null});
      } else {
        set({
          downloadPhase: 'error',
          errorMessage: t('stores.appUpdate.installerFailed'),
        });
      }
    } catch (error) {
      if (seq !== activeDownloadSeq) {
        return;
      }
      const {code, message} = extractNativeErrorInfo(error);
      if (code === 'CANCELLED' || message.includes('CANCELLED')) {
        set({
          downloadPhase: 'idle',
          downloadProgress: 0,
          downloadedBytes: 0,
          errorMessage: null,
        });
      } else {
        set({
          downloadPhase: 'error',
          errorMessage: formatDownloadFailureMessage(error),
        });
      }
    } finally {
      subscription?.remove();
      if (downloadPromise && activeDownloadPromise === downloadPromise) {
        activeDownloadPromise = null;
      }
    }
  },

  cancelUpdate: () => {
    if (Platform.OS !== 'android') return;
    activeDownloadSeq += 1;
    const nativeModule = getAndroidAppUpdaterModule();
    try {
      nativeModule?.cancelDownload();
    } catch {
      // Ignore cancel error if no transfer is active
    }
    set({
      downloadPhase: 'idle',
      downloadProgress: 0,
      downloadedBytes: 0,
      errorMessage: null,
    });
  },

  retryInstall: () => {
    if (Platform.OS !== 'android') return;
    const {readyApkPath} = get();
    if (!readyApkPath) {
      void get().startUpdate();
      return;
    }

    const nativeModule = getAndroidAppUpdaterModule();
    if (!nativeModule) {
      set({
        downloadPhase: 'error',
        errorMessage: t('stores.appUpdate.noNativeModuleShort'),
      });
      return;
    }

    const outcome = nativeModule.installApk(readyApkPath);
    if (outcome === 'LAUNCHED') {
      set({downloadPhase: 'ready', errorMessage: null});
    } else if (outcome === 'NEEDS_PERMISSION') {
      set({downloadPhase: 'needs-permission', errorMessage: null});
    } else {
      // Cached APK might have been evicted by system cache cleaner; re-download cleanly
      set({readyApkPath: null});
      void get().startUpdate();
    }
  },

  handleAppForeground: () => {
    if (Platform.OS !== 'android') return;
    const {downloadPhase, readyApkPath} = get();
    if (downloadPhase !== 'needs-permission' || !readyApkPath) {
      return;
    }

    const nativeModule = getAndroidAppUpdaterModule();
    if (!nativeModule) {
      return;
    }

    try {
      if (nativeModule.canRequestPackageInstalls()) {
        const outcome = nativeModule.installApk(readyApkPath);
        if (outcome === 'LAUNCHED') {
          set({downloadPhase: 'ready', errorMessage: null});
        } else if (outcome === 'FAILED') {
          set({
            downloadPhase: 'error',
            errorMessage: t('stores.appUpdate.autoInstallFailed'),
          });
        }
      }
    } catch {
      // Wait for user to tap retryInstall manually
    }
  },

  openReleasePage: async () => {
    if (Platform.OS !== 'android') return;
    const {manifest} = get();
    const targetUrl =
      manifest?.pageUrl || manifest?.downloadUrl || GITHUB_RELEASES_LATEST_PAGE_URL;
    try {
      await Linking.openURL(targetUrl);
    } catch {
      Alert.alert(
        t('stores.appUpdate.cannotOpenBrowserTitle'),
        t('stores.appUpdate.cannotOpenBrowserMessage', {url: targetUrl}),
      );
    }
  },
}));
