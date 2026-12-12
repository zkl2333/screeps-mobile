import {
  getActiveLocale,
  getIntlLocale,
  t,
  tDynamic,
  type SupportedLocale,
} from './i18n/index.ts';

const numberFormatters = new Map<SupportedLocale, Intl.NumberFormat>();

function getNumberFormatter(locale?: SupportedLocale): Intl.NumberFormat {
  const active = locale ?? getActiveLocale();
  let formatter = numberFormatters.get(active);
  if (!formatter) {
    formatter = new Intl.NumberFormat(getIntlLocale(active));
    numberFormatters.set(active, formatter);
  }
  return formatter;
}

const STRUCTURE_KEYS = [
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

const STRUCTURE_KEY_SET = new Set<string>(STRUCTURE_KEYS);

const OFFICIAL_STAT_KEYS = [
  'energyHarvested',
  'energyConstruction',
  'energyControl',
  'energyCreeps',
  'creepsProduced',
  'creepsLost',
  'powerProcessed',
] as const;

const OFFICIAL_STAT_KEY_SET = new Set<string>(OFFICIAL_STAT_KEYS);

function createDynamicLabelProxy(
  keys: readonly string[],
  keySet: ReadonlySet<string>,
  prefix: string,
): Record<string, string> {
  return new Proxy<Record<string, string>>(
    {},
    {
      get(_target, prop) {
        if (typeof prop === 'string' && keySet.has(prop)) {
          return tDynamic(`${prefix}.${prop}`);
        }
        return undefined;
      },
      has(_target, prop) {
        return typeof prop === 'string' && keySet.has(prop);
      },
      ownKeys() {
        return [...keys];
      },
      getOwnPropertyDescriptor(_target, prop) {
        if (typeof prop === 'string' && keySet.has(prop)) {
          return {
            configurable: true,
            enumerable: true,
            value: tDynamic(`${prefix}.${prop}`),
          };
        }
        return undefined;
      },
    },
  );
}

export const STRUCTURE_LABELS: Record<string, string> = createDynamicLabelProxy(
  STRUCTURE_KEYS,
  STRUCTURE_KEY_SET,
  'format.structures',
);

export const OFFICIAL_STAT_LABELS: Record<string, string> = createDynamicLabelProxy(
  OFFICIAL_STAT_KEYS,
  OFFICIAL_STAT_KEY_SET,
  'format.officialStats',
);

function trimTrailingZeros(text: string): string {
  return text.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
}

function formatGroupedDecimal(absValue: number, maxFractionDigits: number): string {
  const factor = Math.pow(10, maxFractionDigits);
  const rounded = Math.round(absValue * factor) / factor;
  const fixed = trimTrailingZeros(rounded.toFixed(maxFractionDigits));
  const [intPart, fracPart] = fixed.split('.');
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fracPart ? `${groupedInt}.${fracPart}` : groupedInt;
}

function formatCompactNumberZh(num: number): string {
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  const wanUnit = '\u4e07';
  const yiUnit = '\u4ebf';

  if (abs < 10_000) {
    const rounded = Math.round(abs * 10) / 10;
    if (rounded === 0) return '0';
    if (rounded >= 10_000) {
      return `${sign}1${wanUnit}`;
    }
    return `${sign}${formatGroupedDecimal(rounded, 1)}`;
  }

  if (abs < 100_000_000) {
    const roundedWan = Math.round((abs / 10_000) * 10) / 10;
    if (roundedWan >= 10_000) {
      return `${sign}1${yiUnit}`;
    }
    return `${sign}${trimTrailingZeros(roundedWan.toFixed(1))}${wanUnit}`;
  }

  const roundedYi = Math.round((abs / 100_000_000) * 10) / 10;
  return `${sign}${trimTrailingZeros(roundedYi.toFixed(1))}${yiUnit}`;
}

function formatCompactNumberEn(num: number): string {
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';

  if (abs < 10_000) {
    const rounded = Math.round(abs * 10) / 10;
    if (rounded === 0) return '0';
    if (rounded >= 10_000) {
      return `${sign}10k`;
    }
    return `${sign}${formatGroupedDecimal(rounded, 1)}`;
  }

  if (abs < 1_000_000) {
    const roundedK = Math.round((abs / 1_000) * 10) / 10;
    if (roundedK >= 1_000) {
      return `${sign}1M`;
    }
    return `${sign}${trimTrailingZeros(roundedK.toFixed(1))}k`;
  }

  if (abs < 1_000_000_000) {
    const roundedM = Math.round((abs / 1_000_000) * 10) / 10;
    if (roundedM >= 1_000) {
      return `${sign}1B`;
    }
    return `${sign}${trimTrailingZeros(roundedM.toFixed(1))}M`;
  }

  const roundedB = Math.round((abs / 1_000_000_000) * 10) / 10;
  return `${sign}${trimTrailingZeros(roundedB.toFixed(1))}B`;
}

export function formatNumber(
  value: unknown,
  mode: 'compact' | 'full' = 'compact',
  locale?: SupportedLocale,
): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  const normalized = num === 0 ? 0 : num;
  const activeLocale = locale ?? getActiveLocale();
  if (mode === 'full') {
    return getNumberFormatter(activeLocale).format(normalized);
  }
  return activeLocale === 'zh-Hans'
    ? formatCompactNumberZh(normalized)
    : formatCompactNumberEn(normalized);
}

export function formatAxisNumber(value: unknown, locale?: SupportedLocale): string {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '0';
  const activeLocale = locale ?? getActiveLocale();
  if (activeLocale === 'zh-Hans') {
    const wanUnit = '\u4e07';
    const yiUnit = '\u4ebf';
    if (num >= 100_000_000) {
      return `${trimTrailingZeros((num / 100_000_000).toFixed(1))}${yiUnit}`;
    }
    if (num >= 1_000_000) {
      return `${trimTrailingZeros((num / 1_000_000).toFixed(1))}M`;
    }
    if (num >= 10_000) {
      const digits = num >= 100_000 ? 0 : 1;
      return `${trimTrailingZeros((num / 10_000).toFixed(digits))}${wanUnit}`;
    }
    if (num >= 1_000) {
      return `${Math.round(num / 1_000)}k`;
    }
    return String(Math.round(num));
  }
  if (num >= 1_000_000_000) {
    return `${trimTrailingZeros((num / 1_000_000_000).toFixed(1))}B`;
  }
  if (num >= 1_000_000) {
    return `${trimTrailingZeros((num / 1_000_000).toFixed(1))}M`;
  }
  if (num >= 1_000) {
    const digits = num >= 10_000 ? 0 : 1;
    return `${trimTrailingZeros((num / 1_000).toFixed(digits))}k`;
  }
  return String(Math.round(num));
}

export function formatHits(value: unknown, locale?: SupportedLocale): string {
  if (value === null || value === undefined) return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  if (num >= 1_000_000) {
    return `${trimTrailingZeros((num / 1_000_000).toFixed(2))}M`;
  }
  if (num >= 100_000) {
    return `${trimTrailingZeros((num / 1_000).toFixed(1))}k`;
  }
  return getNumberFormatter(locale).format(Math.round(num));
}

export function formatPercent(value: unknown): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '0.0%';
  return `${num.toFixed(num >= 10 ? 1 : 2)}%`;
}

export function formatTicks(ticks: unknown, locale?: SupportedLocale): string {
  if (ticks === null || ticks === undefined) return '—';
  const n = Math.max(0, Math.round(Number(ticks) || 0));
  return t('format.ticks', {
    value: getNumberFormatter(locale).format(n),
    ...(locale ? {lng: locale} : {}),
  });
}

export function formatUpdated(iso: string | null | undefined, locale?: SupportedLocale): string {
  const opts = locale ? {lng: locale} : undefined;
  if (!iso) return t('format.updated.notSampled', opts);
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return '—';
  const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (seconds < 5) return t('format.updated.justNow', opts);
  if (seconds < 60) return t('format.updated.secondsAgo', {count: seconds, ...opts});
  if (seconds < 3600) return t('format.updated.minutesAgo', {count: Math.floor(seconds / 60), ...opts});
  if (seconds < 86_400) return t('format.updated.hoursAgo', {count: Math.floor(seconds / 3600), ...opts});
  return t('format.updated.daysAgo', {count: Math.floor(seconds / 86_400), ...opts});
}

export function formatTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatBytes(bytes: unknown): string {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatStructureLabel(key: string, locale?: SupportedLocale): string {
  if (STRUCTURE_KEY_SET.has(key)) {
    return tDynamic(`format.structures.${key}`, locale ? {lng: locale} : undefined);
  }
  return key;
}

export function formatOfficialStatLabel(key: string, locale?: SupportedLocale): string {
  if (OFFICIAL_STAT_KEY_SET.has(key)) {
    return tDynamic(`format.officialStats.${key}`, locale ? {lng: locale} : undefined);
  }
  return key;
}

export interface LevelProgress {
  level: number;
  points: number;
  currentThreshold: number;
  nextThreshold: number;
  progressPercent: number;
}

export function computeGclProgress(gclPoints: unknown): LevelProgress {
  const points = Math.max(0, Number(gclPoints) || 0);
  const level = Math.floor(Math.pow(points / 1_000_000, 1 / 2.4)) + 1;
  const currentThreshold = Math.pow(level - 1, 2.4) * 1_000_000;
  const nextThreshold = Math.pow(level, 2.4) * 1_000_000;
  const span = Math.max(1, nextThreshold - currentThreshold);
  const progressPercent = Math.max(0, Math.min(100, ((points - currentThreshold) / span) * 100));
  return {
    level,
    points,
    currentThreshold,
    nextThreshold,
    progressPercent,
  };
}

export function computeGplProgress(powerPoints: unknown): LevelProgress {
  const points = Math.max(0, Number(powerPoints) || 0);
  const level = Math.floor(Math.sqrt(points / 1000));
  const currentThreshold = level * level * 1000;
  const nextThreshold = (level + 1) * (level + 1) * 1000;
  const span = Math.max(1, nextThreshold - currentThreshold);
  const progressPercent = Math.max(0, Math.min(100, ((points - currentThreshold) / span) * 100));
  return {
    level,
    points,
    currentThreshold,
    nextThreshold,
    progressPercent,
  };
}
