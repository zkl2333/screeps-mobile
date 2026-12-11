export type SupportedLocale = 'zh-Hans' | 'en';

export type LanguagePreference = 'system' | SupportedLocale;

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = ['zh-Hans', 'en'] as const;

export const DEFAULT_LOCALE: SupportedLocale = 'en';

export type DeepStringRecord<T> = {
  [K in keyof T]: T[K] extends string ? string : DeepStringRecord<T[K]>;
};

export type LeafPaths<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string
    ? Prefix extends ''
      ? K
      : `${Prefix}.${K}`
    : LeafPaths<T[K], Prefix extends '' ? K : `${Prefix}.${K}`>;
}[keyof T & string];

export interface TranslateOptions {
  lng?: SupportedLocale;
  defaultValue?: string;
  count?: number;
  [key: string]: unknown;
}
