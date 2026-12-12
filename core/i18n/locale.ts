import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  type LanguagePreference,
  type SupportedLocale,
} from './types.ts';

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

export function isLanguagePreference(value: unknown): value is LanguagePreference {
  return value === 'system' || isSupportedLocale(value);
}

export function detectSystemLocale(rawLocale?: string): SupportedLocale {
  let candidate = rawLocale;
  if (candidate === undefined) {
    try {
      candidate = Intl.DateTimeFormat().resolvedOptions().locale;
    } catch {
      return DEFAULT_LOCALE;
    }
  }
  if (typeof candidate !== 'string') {
    return DEFAULT_LOCALE;
  }
  const normalized = candidate.trim().toLowerCase().replace(/_/g, '-');
  if (!normalized) {
    return DEFAULT_LOCALE;
  }
  if (normalized === 'zh' || normalized.startsWith('zh-')) {
    return 'zh-Hans';
  }
  return 'en';
}

export function resolveEffectiveLocale(
  preference: LanguagePreference,
  systemLocale?: string,
): SupportedLocale {
  if (isSupportedLocale(preference)) {
    return preference;
  }
  return detectSystemLocale(systemLocale);
}

export function getIntlLocale(locale: SupportedLocale): string {
  return locale === 'zh-Hans' ? 'zh-CN' : 'en-US';
}

export const compactUnits = {
  zh: [[1e4, '万'], [1e8, '亿'], [1e12, '万亿']],
  en: [[1e3, 'k'], [1e6, 'M'], [1e9, 'B'], [1e12, 'T']],
} as const;
