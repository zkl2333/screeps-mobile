import {create} from 'zustand';

import {
  resolveEffectiveLocale,
  setActiveLocale,
  type LanguagePreference,
  type SupportedLocale,
} from '@core/i18n';
import {
  loadLanguagePreference,
  loadThemePreference,
  saveLanguagePreference,
  saveThemePreference,
} from '@/storage/secure-storage';
import type {ThemePreference} from '@/theme/tokens';

interface SettingsState {
  themePreference: ThemePreference;
  languagePreference: LanguagePreference;
  resolvedLocale: SupportedLocale;
  loaded: boolean;
  loadSettings: () => Promise<void>;
  setThemePreference: (pref: ThemePreference) => Promise<void>;
  setLanguagePreference: (pref: LanguagePreference) => Promise<void>;
}

const initialResolvedLocale = setActiveLocale(resolveEffectiveLocale('system'));

export const useSettingsStore = create<SettingsState>(set => ({
  themePreference: 'dark',
  languagePreference: 'system',
  resolvedLocale: initialResolvedLocale,
  loaded: false,
  loadSettings: async () => {
    const [storedTheme, storedLanguage] = await Promise.all([
      loadThemePreference(),
      loadLanguagePreference(),
    ]);
    const languagePreference: LanguagePreference = storedLanguage ?? 'system';
    const resolvedLocale = setActiveLocale(resolveEffectiveLocale(languagePreference));
    set({
      themePreference: storedTheme ?? 'dark',
      languagePreference,
      resolvedLocale,
      loaded: true,
    });
  },
  setThemePreference: async pref => {
    set({themePreference: pref});
    await saveThemePreference(pref);
  },
  setLanguagePreference: async pref => {
    const resolvedLocale = setActiveLocale(resolveEffectiveLocale(pref));
    set({
      languagePreference: pref,
      resolvedLocale,
    });
    await saveLanguagePreference(pref);
  },
}));
