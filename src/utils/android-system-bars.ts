import {requireOptionalNativeModule} from 'expo-modules-core';
import * as SystemUI from 'expo-system-ui';
import {Platform} from 'react-native';

import {
  EXPO_NAVIGATION_BAR_MODULE_NAME,
  syncSystemBarsWithModules,
  type OptionalExpoNavigationBarModule,
} from '@core/android-system-bars';

let cachedNavBarModule: OptionalExpoNavigationBarModule | null | undefined;

function getOptionalExpoNavigationBarModule(): OptionalExpoNavigationBarModule | null {
  if (cachedNavBarModule !== undefined) {
    return cachedNavBarModule;
  }
  try {
    cachedNavBarModule =
      requireOptionalNativeModule<OptionalExpoNavigationBarModule>(
        EXPO_NAVIGATION_BAR_MODULE_NAME,
      ) ?? null;
  } catch {
    cachedNavBarModule = null;
  }
  return cachedNavBarModule;
}

/**
 * Synchronizes Android three-button navigation bar icon polarity (when bundled in
 * the native host binary) and native root view background color.
 *
 * Uses `requireOptionalNativeModule('ExpoNavigationBar')` instead of importing
 * `expo-navigation-bar` at module top level so OTA updates remain 100% compatible
 * with older `0.3.0-b14` Android APKs that do not include `ExpoNavigationBar`.
 */
export function syncSystemBars(isDark: boolean, backgroundColor: string): Promise<void> {
  return syncSystemBarsWithModules({
    platformOS: Platform.OS,
    isDark,
    backgroundColor,
    getNavigationBarModule: getOptionalExpoNavigationBarModule,
    systemUI: SystemUI,
  })
    .then(() => undefined)
    .catch(() => undefined);
}
