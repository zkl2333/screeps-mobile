import {useColorScheme} from 'react-native';

import {useSettingsStore} from '@/stores/useSettingsStore';
import {DARK_PALETTE, LIGHT_PALETTE, type ThemeAppearance, type ThemePalette} from './tokens';

export function useTheme(): {palette: ThemePalette; appearance: ThemeAppearance; isDark: boolean} {
  const systemScheme = useColorScheme();
  const themePreference = useSettingsStore(state => state.themePreference);

  const appearance: ThemeAppearance =
    themePreference === 'system' ? (systemScheme === 'light' ? 'light' : 'dark') : themePreference;

  const palette = appearance === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
  return {
    palette,
    appearance,
    isDark: appearance === 'dark',
  };
}
