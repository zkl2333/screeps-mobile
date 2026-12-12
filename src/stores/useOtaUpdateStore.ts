import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import {Alert, Linking, Platform} from 'react-native';
import {create} from 'zustand';

import {GITHUB_RELEASES_LATEST_PAGE_URL} from '@core/app-update';
import {t} from '@core/i18n';
import {
  decideUpdateOrchestration,
  formatOtaShortId,
  getPlatformUpdateUiPolicy,
  resolveConfiguredRuntimeVersion,
  shouldCheckNativePackageFirst,
  type NativeUpdateCheckOutcome,
} from '@core/ota-update';
import {useAppUpdateStore} from '@/stores/useAppUpdateStore';

export type OtaUpdatePhase =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'ready'
  | 'up-to-date'
  | 'unavailable'
  | 'error';

interface OtaInitialRuntime {
  isEnabled: boolean;
  isEmbeddedLaunch: boolean;
  isEmergencyLaunch: boolean;
  updateId: string | null;
  createdAt: string | null;
  runtimeVersion: string | null;
  channel: string | null;
}

function readConfiguredRuntimeVersion(): string | null {
  return resolveConfiguredRuntimeVersion(Constants.expoConfig);
}

function readConfiguredChannel(): string | null {
  const headers = Constants.expoConfig?.updates?.requestHeaders;
  if (headers && typeof headers === 'object') {
    const channelName = (headers as Record<string, unknown>)['expo-channel-name'];
    if (typeof channelName === 'string' && channelName.trim()) {
      return channelName.trim();
    }
  }
  return null;
}

function isOtaRuntimeSupported(): boolean {
  if (__DEV__ || Platform.OS === 'web') {
    return false;
  }
  try {
    return Boolean(Updates.isEnabled);
  } catch {
    return false;
  }
}

function readInitialRuntime(): OtaInitialRuntime {
  const supported = isOtaRuntimeSupported();
  const fallbackRuntime = readConfiguredRuntimeVersion();
  const fallbackChannel = readConfiguredChannel();

  if (!supported) {
    return {
      isEnabled: false,
      isEmbeddedLaunch: true,
      isEmergencyLaunch: false,
      updateId: null,
      createdAt: null,
      runtimeVersion: fallbackRuntime,
      channel: fallbackChannel,
    };
  }

  try {
    const createdAtIso =
      Updates.createdAt instanceof Date && !Number.isNaN(Updates.createdAt.getTime())
        ? Updates.createdAt.toISOString()
        : null;
    return {
      isEnabled: true,
      isEmbeddedLaunch: Boolean(Updates.isEmbeddedLaunch),
      isEmergencyLaunch: Boolean(Updates.isEmergencyLaunch),
      updateId: typeof Updates.updateId === 'string' ? Updates.updateId : null,
      createdAt: createdAtIso,
      runtimeVersion:
        typeof Updates.runtimeVersion === 'string' && Updates.runtimeVersion.trim()
          ? Updates.runtimeVersion.trim()
          : fallbackRuntime,
      channel:
        typeof Updates.channel === 'string' && Updates.channel.trim()
          ? Updates.channel.trim()
          : fallbackChannel,
    };
  } catch {
    return {
      isEnabled: false,
      isEmbeddedLaunch: true,
      isEmergencyLaunch: false,
      updateId: null,
      createdAt: null,
      runtimeVersion: fallbackRuntime,
      channel: fallbackChannel,
    };
  }
}

function extractManifestUpdateId(manifest: unknown): string | null {
  if (manifest && typeof manifest === 'object' && 'id' in manifest) {
    const rawId = (manifest as {id?: unknown}).id;
    if (typeof rawId === 'string' && rawId.trim()) {
      return rawId.trim();
    }
  }
  return null;
}

export interface OtaUpdateState {
  isEnabled: boolean;
  isEmbeddedLaunch: boolean;
  isEmergencyLaunch: boolean;
  updateId: string | null;
  createdAt: string | null;
  runtimeVersion: string | null;
  channel: string | null;
  phase: OtaUpdatePhase;
  bannerVisible: boolean;
  pendingUpdateId: string | null;
  errorMessage: string | null;
  lastCheckedAt: number | null;
  reloading: boolean;

  checkAndFetchOtaUpdate: (options?: {manual?: boolean}) => Promise<OtaUpdatePhase>;
  checkAllUpdates: (options?: {manual?: boolean}) => Promise<void>;
  dismissBanner: () => void;
  reloadToApplyUpdate: () => Promise<void>;
}

const initialRuntime = readInitialRuntime();

export const useOtaUpdateStore = create<OtaUpdateState>((set, get) => ({
  isEnabled: initialRuntime.isEnabled,
  isEmbeddedLaunch: initialRuntime.isEmbeddedLaunch,
  isEmergencyLaunch: initialRuntime.isEmergencyLaunch,
  updateId: initialRuntime.updateId,
  createdAt: initialRuntime.createdAt,
  runtimeVersion: initialRuntime.runtimeVersion,
  channel: initialRuntime.channel,
  phase: 'idle',
  bannerVisible: false,
  pendingUpdateId: null,
  errorMessage: null,
  lastCheckedAt: null,
  reloading: false,

  checkAndFetchOtaUpdate: async (options = {}): Promise<OtaUpdatePhase> => {
    const manual = Boolean(options.manual);
    if (!isOtaRuntimeSupported()) {
      set({
        isEnabled: false,
        phase: manual ? 'unavailable' : get().phase,
        lastCheckedAt: Date.now(),
        errorMessage: null,
      });
      return 'unavailable';
    }

    const current = get();
    if (current.phase === 'checking' || current.phase === 'downloading') {
      return current.phase;
    }
    if (current.phase === 'ready') {
      if (manual && getPlatformUpdateUiPolicy(Platform.OS).showOtaReadyBanner) {
        set({bannerVisible: true});
      }
      return 'ready';
    }

    set({
      isEnabled: true,
      phase: 'checking',
      errorMessage: null,
    });

    try {
      const checkResult = await Updates.checkForUpdateAsync();
      if (!checkResult.isAvailable) {
        set({
          phase: 'up-to-date',
          lastCheckedAt: Date.now(),
          errorMessage: null,
        });
        return 'up-to-date';
      }

      set({phase: 'downloading', errorMessage: null});

      const fetchResult = await Updates.fetchUpdateAsync();
      if (fetchResult.isNew) {
        const fetchedId =
          extractManifestUpdateId(fetchResult.manifest) ??
          extractManifestUpdateId(checkResult.manifest);
        set({
          phase: 'ready',
          bannerVisible: getPlatformUpdateUiPolicy(Platform.OS).showOtaReadyBanner,
          pendingUpdateId: formatOtaShortId(fetchedId),
          lastCheckedAt: Date.now(),
          errorMessage: null,
        });
        return 'ready';
      }

      set({
        phase: 'up-to-date',
        lastCheckedAt: Date.now(),
        errorMessage: null,
      });
      return 'up-to-date';
    } catch {
      set({
        phase: 'error',
        errorMessage: t('stores.otaUpdate.checkFailed'),
        lastCheckedAt: Date.now(),
      });
      return 'error';
    }
  },

  checkAllUpdates: async (options = {}): Promise<void> => {
    const manual = Boolean(options.manual);
    const otaSupported = isOtaRuntimeSupported();
    let nativeOutcome: NativeUpdateCheckOutcome = 'skipped';

    if (shouldCheckNativePackageFirst(Platform.OS)) {
      nativeOutcome = await useAppUpdateStore.getState().checkForUpdate({
        manual,
        suppressAlerts: true,
      });
    }

    const decision = decideUpdateOrchestration({
      platform: Platform.OS,
      otaEnabled: otaSupported,
      nativeOutcome,
    });

    if (decision.shouldCheckOta) {
      await get().checkAndFetchOtaUpdate({manual});
      return;
    }

    if (decision.reason === 'ota-disabled' && manual) {
      if (Platform.OS === 'android') {
        if (nativeOutcome === 'error') {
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
        } else if (nativeOutcome === 'no-release') {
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
        } else {
          set({phase: 'unavailable', lastCheckedAt: Date.now(), errorMessage: null});
        }
      } else {
        set({phase: 'unavailable', lastCheckedAt: Date.now(), errorMessage: null});
      }
    }
  },

  dismissBanner: () => {
    set({bannerVisible: false});
  },

  reloadToApplyUpdate: async () => {
    if (!isOtaRuntimeSupported()) {
      return;
    }
    if (get().reloading) {
      return;
    }
    set({reloading: true, errorMessage: null});
    try {
      await Updates.reloadAsync();
    } catch {
      set({
        reloading: false,
        phase: 'error',
        errorMessage: t('stores.otaUpdate.reloadFailed'),
      });
    }
  },
}));
