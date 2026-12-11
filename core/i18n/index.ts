import i18next, {type i18n as I18nInstance} from 'i18next';

import {
  detectSystemLocale,
  getIntlLocale,
  isLanguagePreference,
  isSupportedLocale,
  resolveEffectiveLocale,
} from './locale.ts';
import {en, type TranslationResources} from './locales/en.ts';
import {zhHans} from './locales/zh-Hans.ts';
import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  type LanguagePreference,
  type LeafPaths,
  type SupportedLocale,
  type TranslateOptions,
} from './types.ts';

export type TranslationKey = LeafPaths<TranslationResources>;

export const I18N_RESOURCES = {
  en: {translation: en},
  'zh-Hans': {translation: zhHans},
} as const;

const initialLocale = detectSystemLocale();

export const i18n: I18nInstance = i18next.createInstance();

void i18n.init({
  resources: I18N_RESOURCES,
  lng: initialLocale,
  fallbackLng: DEFAULT_LOCALE,
  defaultNS: 'translation',
  supportedLngs: [...SUPPORTED_LOCALES],
  interpolation: {
    escapeValue: false,
  },
  initAsync: false,
  returnNull: false,
});

export function getActiveLocale(): SupportedLocale {
  const current = i18n.resolvedLanguage ?? i18n.language;
  if (isSupportedLocale(current)) {
    return current;
  }
  return detectSystemLocale(current);
}

export function setActiveLocale(locale: SupportedLocale): SupportedLocale {
  const normalized = isSupportedLocale(locale) ? locale : detectSystemLocale(locale);
  if (i18n.language !== normalized) {
    void i18n.changeLanguage(normalized);
  }
  return normalized;
}

export function t(key: TranslationKey, options?: TranslateOptions): string {
  const result = options ? i18n.t(key, options as Record<string, unknown>) : i18n.t(key);
  return typeof result === 'string' ? result : String(result);
}

export function tDynamic(key: string, options?: TranslateOptions): string {
  const result = options ? i18n.t(key, options as Record<string, unknown>) : i18n.t(key);
  return typeof result === 'string' ? result : String(result);
}

export {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  detectSystemLocale,
  en,
  getIntlLocale,
  isLanguagePreference,
  isSupportedLocale,
  resolveEffectiveLocale,
  zhHans,
};

export type {
  LanguagePreference,
  SupportedLocale,
  TranslateOptions,
  TranslationResources,
};
