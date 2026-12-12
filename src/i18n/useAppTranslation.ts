import {useCallback} from 'react';
import {useTranslation} from 'react-i18next';

import {
  detectSystemLocale,
  isSupportedLocale,
  type SupportedLocale,
  type TranslateOptions,
  type TranslationKey,
} from '@core/i18n';
import {useSettingsStore} from '@/stores/useSettingsStore';

export function useAppTranslation() {
  const {t: rawT, i18n, ready} = useTranslation();
  const compactNumberStylePreference = useSettingsStore(s => s.compactNumberStylePreference);
  const rawLang = i18n.resolvedLanguage ?? i18n.language;
  const locale: SupportedLocale = isSupportedLocale(rawLang)
    ? rawLang
    : detectSystemLocale(rawLang);

  const t = useCallback(
    (key: TranslationKey, options?: TranslateOptions): string => {
      const result = options ? rawT(key, options as Record<string, unknown>) : rawT(key);
      return typeof result === 'string' ? result : String(result);
    },
    [rawT],
  );

  return {t, i18n, locale, ready, compactNumberStylePreference};
}
