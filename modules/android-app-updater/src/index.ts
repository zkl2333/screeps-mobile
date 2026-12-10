import {
  requireOptionalNativeModule,
  type EventSubscription,
} from 'expo-modules-core';
import {Platform} from 'react-native';

export interface InstalledVersionInfo {
  versionName: string;
  versionCode: number;
  packageName: string;
  supportedAbis: string[];
}

export type DownloadProgressPhase = 'downloading' | 'verifying' | 'ready';

export interface DownloadProgressEvent {
  phase: DownloadProgressPhase;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface DownloadAndVerifyResult {
  filePath: string;
  reusedCache: boolean;
}

export type InstallApkOutcome = 'LAUNCHED' | 'NEEDS_PERMISSION' | 'FAILED';

export interface AndroidAppUpdaterNativeModule {
  getInstalledVersionInfo(): InstalledVersionInfo;
  canRequestPackageInstalls(): boolean;
  openUnknownAppSourcesSettings(): boolean;
  downloadAndVerifyApk(
    url: string,
    versionName: string,
    versionCode: number,
    expectedSha256: string,
    expectedSizeBytes: number,
  ): Promise<DownloadAndVerifyResult>;
  cancelDownload(): boolean;
  installApk(filePath: string): InstallApkOutcome;
  addListener(
    eventName: 'onDownloadProgress',
    listener: (event: DownloadProgressEvent) => void,
  ): EventSubscription;
}

let cachedModule: AndroidAppUpdaterNativeModule | null | undefined;

export function getAndroidAppUpdaterModule(): AndroidAppUpdaterNativeModule | null {
  if (Platform.OS !== 'android') {
    return null;
  }
  if (cachedModule !== undefined) {
    return cachedModule;
  }
  try {
    cachedModule =
      requireOptionalNativeModule<AndroidAppUpdaterNativeModule>('AndroidAppUpdater');
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

export function subscribeDownloadProgress(
  listener: (event: DownloadProgressEvent) => void,
): EventSubscription | null {
  const nativeModule = getAndroidAppUpdaterModule();
  if (!nativeModule || typeof nativeModule.addListener !== 'function') {
    return null;
  }
  return nativeModule.addListener('onDownloadProgress', listener);
}
