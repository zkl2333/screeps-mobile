import {create} from 'zustand';

import {
  setActiveCompactNumberStylePreference,
  type CompactNumberStylePreference,
} from '@core/format';
import {
  resolveEffectiveLocale,
  setActiveLocale,
  type LanguagePreference,
  type SupportedLocale,
} from '@core/i18n';
import {
  loadCompactNumberStylePreference,
  loadLanguagePreference,
  loadThemePreference,
  saveCompactNumberStylePreference,
  saveLanguagePreference,
  saveThemePreference,
} from '@/storage/secure-storage';
import type {ThemePreference} from '@/theme/tokens';

interface SettingsState {
  themePreference: ThemePreference;
  languagePreference: LanguagePreference;
  compactNumberStylePreference: CompactNumberStylePreference;
  resolvedLocale: SupportedLocale;
  loaded: boolean;
  loadSettings: () => Promise<void>;
  setThemePreference: (pref: ThemePreference) => Promise<void>;
  setCompactNumberStylePreference: (pref: CompactNumberStylePreference) => Promise<void>;
  setLanguagePreference: (pref: LanguagePreference) => Promise<void>;
}

const initialResolvedLocale = setActiveLocale(resolveEffectiveLocale('system'));

export const useSettingsStore = create<SettingsState>(set => ({
  themePreference: 'dark',
  languagePreference: 'system',
  compactNumberStylePreference: 'auto',
  resolvedLocale: initialResolvedLocale,
  loaded: false,
  loadSettings: async () => {
    const [storedTheme, storedLanguage, compactNumberStylePreference] = await Promise.all([
      loadThemePreference(),
      loadLanguagePreference(),
      loadCompactNumberStylePreference(),
    ]);
    const languagePreference: LanguagePreference = storedLanguage ?? 'system';
    const resolvedLocale = setActiveLocale(resolveEffectiveLocale(languagePreference));
    setActiveCompactNumberStylePreference(compactNumberStylePreference);
    set({
      compactNumberStylePreference,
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
  setCompactNumberStylePreference: async pref => {
    setActiveCompactNumberStylePreference(pref);
    set({compactNumberStylePreference: pref});
    await saveCompactNumberStylePreference(pref);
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
