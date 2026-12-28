export const EXPO_NAVIGATION_BAR_MODULE_NAME = 'ExpoNavigationBar';

/**
 * Style argument accepted by `ExpoNavigationBar.setStyle(style)` in Expo SDK 58:
 * - `'light'`: light/white navigation bar buttons (`isAppearanceLightNavigationBars = false`) for dark app themes
 * - `'dark'`: dark navigation bar buttons (`isAppearanceLightNavigationBars = true`) for light app themes
 */
export type AndroidNavigationBarButtonStyle = 'light' | 'dark';

export interface OptionalExpoNavigationBarModule {
  setStyle?: (style: AndroidNavigationBarButtonStyle) => Promise<void> | void;
}

export interface OptionalSystemUIModule {
  setBackgroundColorAsync?: (color: string) => Promise<void> | void;
}

export interface AndroidSystemBarsSyncOptions {
  platformOS: string;
  isDark: boolean;
  backgroundColor: string;
  getNavigationBarModule: () => OptionalExpoNavigationBarModule | null | undefined;
  systemUI?: OptionalSystemUIModule | null;
}

export interface AndroidSystemBarsSyncResult {
  navigationBarApplied: boolean;
  navigationBarStyle: AndroidNavigationBarButtonStyle | null;
  backgroundColorApplied: boolean;
}

/**
 * Maps app theme polarity to `ExpoNavigationBar.setStyle()`'s verified Kotlin semantics:
 * `NavigationBarModule.kt` computes `hasLightBackground = (style == "dark")` and assigns
 * `isAppearanceLightNavigationBars = hasLightBackground`.
 * - Dark app theme (`isDark === true`) -> `'light'` (light/white three-button icons)
 * - Light app theme (`isDark === false`) -> `'dark'` (dark three-button icons)
 */
export function resolveAndroidNavigationBarStyle(
  isDark: boolean,
): AndroidNavigationBarButtonStyle {
  return isDark ? 'light' : 'dark';
}

/**
 * Synchronizes Android three-button navigation bar icon polarity and native root view background color.
 *
 * Safe for OTA updates delivered to older Android binaries (such as `0.3.0-b14`) that do not
 * bundle the `ExpoNavigationBar` native module: when `getNavigationBarModule()` returns `null`
 * or throws, navigation bar syncing silently no-ops without propagating an error.
 */
export async function syncSystemBarsWithModules(
  options: AndroidSystemBarsSyncOptions,
): Promise<AndroidSystemBarsSyncResult> {
  const {platformOS, isDark, backgroundColor, getNavigationBarModule, systemUI} = options;
  let navigationBarApplied = false;
  let navigationBarStyle: AndroidNavigationBarButtonStyle | null = null;
  let backgroundColorApplied = false;

  if (platformOS === 'android') {
    const style = resolveAndroidNavigationBarStyle(isDark);
    try {
      const navBarModule = getNavigationBarModule();
      if (navBarModule && typeof navBarModule.setStyle === 'function') {
        navigationBarStyle = style;
        await Promise.resolve(navBarModule.setStyle(style));
        navigationBarApplied = true;
      }
    } catch {
      navigationBarApplied = false;
    }
  }

  if (platformOS !== 'web' && backgroundColor) {
    try {
      if (systemUI && typeof systemUI.setBackgroundColorAsync === 'function') {
        await Promise.resolve(systemUI.setBackgroundColorAsync(backgroundColor));
        backgroundColorApplied = true;
      }
    } catch {
      backgroundColorApplied = false;
    }
  }

  return {
    navigationBarApplied,
    navigationBarStyle,
    backgroundColorApplied,
  };
}
