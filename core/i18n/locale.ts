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

export const numericInputUnitPowers: Readonly<Record<string, number>> = {
  k: 3,
  千: 3,
  w: 4,
  万: 4,
  m: 6,
  亿: 8,
  b: 9,
};

export const numericInputUnitOptions = {
  zh: [
    {power: 0, label: '个', suffixPrefix: ''},
    {power: 4, label: '万', suffixPrefix: '万'},
    {power: 8, label: '亿', suffixPrefix: '亿'},
  ],
  en: [
    {power: 0, label: '1', suffixPrefix: ''},
    {power: 3, label: 'K', suffixPrefix: 'K'},
    {power: 6, label: 'M', suffixPrefix: 'M'},
    {power: 9, label: 'B', suffixPrefix: 'B'},
  ],
} as const;

export const numericQuickPresets = {
  zh: {
    addSteps: [
      {value: 1_000, label: '+1千'},
      {value: 10_000, label: '+1万'},
      {value: 100_000, label: '+10万'},
      {value: 500_000, label: '+50万'},
    ],
  },
  en: {
    addSteps: [
      {value: 1_000, label: '+1K'},
      {value: 10_000, label: '+10K'},
      {value: 50_000, label: '+50K'},
      {value: 100_000, label: '+100K'},
    ],
  },
} as const;
