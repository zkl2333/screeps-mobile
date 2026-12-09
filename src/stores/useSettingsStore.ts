import {create} from 'zustand';

import {loadThemePreference, saveThemePreference} from '@/storage/secure-storage';
import type {ThemePreference} from '@/theme/tokens';

interface SettingsState {
  themePreference: ThemePreference;
  loaded: boolean;
  loadSettings: () => Promise<void>;
  setThemePreference: (pref: ThemePreference) => Promise<void>;
}

export const useSettingsStore = create<SettingsState>(set => ({
  themePreference: 'dark',
  loaded: false,
  loadSettings: async () => {
    const stored = await loadThemePreference();
    set({
      themePreference: stored ?? 'dark',
      loaded: true,
    });
  },
  setThemePreference: async pref => {
    set({themePreference: pref});
    await saveThemePreference(pref);
  },
}));
