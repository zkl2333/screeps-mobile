import {
  powers as glossaryPowers,
  resources as glossaryResources,
  structures as glossaryStructures,
  type PowerCode,
  type ResourceCode,
  type StructureCode,
} from 'screeps-glossary';

import type {SupportedLocale} from './types.ts';

export type MarketResourceLocaleEntry = {
  readonly name: string;
  readonly shortName: string;
};

export const FORMAT_STRUCTURE_KEYS = [
  'spawn',
  'extension',
  'road',
  'container',
  'storage',
  'tower',
  'rampart',
  'constructedWall',
  'link',
  'extractor',
  'lab',
  'terminal',
  'observer',
  'factory',
  'powerSpawn',
  'nuker',
  'controller',
  'constructionSite',
] as const;

export type FormatStructureKey = (typeof FORMAT_STRUCTURE_KEYS)[number];
export type OperatorPowerCode = Exclude<PowerCode, 'operator'>;

const EN_RESOURCE_SHORT_NAMES: Partial<Record<ResourceCode, string>> = {
  H: 'H',
  O: 'O',
  U: 'U',
  L: 'L',
  K: 'K',
  Z: 'Z',
  X: 'X',
  G: 'Ghodium',
  token: 'Token',
  OH: 'OH',
  ZK: 'ZK',
  UL: 'UL',
};

function resolveEnglishResourceShortName(code: ResourceCode, fullName: string, category: string): string {
  const override = EN_RESOURCE_SHORT_NAMES[code];
  if (override) return override;
  if (category === 'compound') {
    return fullName.replace(/\/Repair Boost$/, '').replace(/ Boost$/, '');
  }
  return fullName;
}

/** Build localized market resource labels from `screeps-glossary` as the single source of truth. */
export function buildMarketResources(
  locale: SupportedLocale,
): Readonly<Record<ResourceCode, MarketResourceLocaleEntry>> {
  const result = {} as Record<ResourceCode, MarketResourceLocaleEntry>;
  for (const code of Object.keys(glossaryResources) as ResourceCode[]) {
    const entry = glossaryResources[code];
    if (locale === 'en') {
      result[code] = {
        name: entry.en,
        shortName: resolveEnglishResourceShortName(code, entry.en, entry.category),
      };
    } else {
      result[code] = {
        name: entry.zhHans,
        shortName: entry.shortZh ?? entry.zhHans,
      };
    }
  }
  return result;
}

/** Build localized room object type labels from `screeps-glossary`. */
export function buildInspectorObjectTypes(
  locale: SupportedLocale,
): Readonly<Record<StructureCode | 'unknown', string>> {
  const field = locale === 'en' ? 'en' : 'zhHans';
  const result = {} as Record<StructureCode | 'unknown', string>;
  for (const code of Object.keys(glossaryStructures) as StructureCode[]) {
    result[code] = glossaryStructures[code][field];
  }
  result.unknown = locale === 'en' ? 'Unknown Object' : '未知对象';
  return result;
}

/** Build localized structure labels for `core/format.ts` from `screeps-glossary`. */
export function buildFormatStructures(
  locale: SupportedLocale,
): Readonly<Record<FormatStructureKey, string>> {
  const field = locale === 'en' ? 'en' : 'zhHans';
  const result = {} as Record<FormatStructureKey, string>;
  for (const key of FORMAT_STRUCTURE_KEYS) {
    result[key] = glossaryStructures[key][field];
  }
  return result;
}

/** Read a localized Power Creep class or skill name from `screeps-glossary`. */
export function getGlossaryPowerName(code: PowerCode, locale: SupportedLocale): string {
  return glossaryPowers[code][locale === 'en' ? 'en' : 'zhHans'];
}
