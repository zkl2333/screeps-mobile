import {FORMAT_STRUCTURE_KEYS} from './i18n/glossary.ts';
import {compactUnits} from './i18n/locale.ts';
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

const STRUCTURE_KEY_SET = new Set<string>(FORMAT_STRUCTURE_KEYS);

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
  FORMAT_STRUCTURE_KEYS,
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

export type CompactNumberStyle = 'zh' | 'en';
export type CompactNumberStylePreference = 'auto' | CompactNumberStyle;

let activeCompactNumberStylePreference: CompactNumberStylePreference = 'auto';

export function isCompactNumberStylePreference(value: unknown): value is CompactNumberStylePreference {
  return value === 'auto' || value === 'zh' || value === 'en';
}

export function getActiveCompactNumberStylePreference(): CompactNumberStylePreference {
  return activeCompactNumberStylePreference;
}

export function setActiveCompactNumberStylePreference(
  pref: CompactNumberStylePreference,
): CompactNumberStylePreference {
  activeCompactNumberStylePreference = pref;
  return pref;
}

export function resolveCompactNumberStyle(
  preference: CompactNumberStylePreference = getActiveCompactNumberStylePreference(),
  locale?: SupportedLocale,
): CompactNumberStyle {
  if (preference !== 'auto') return preference;
  return (locale ?? getActiveLocale()) === 'zh-Hans' ? 'zh' : 'en';
}

// 调用方决定起始阈值。按显示精度舍入后再检查进位，避免出现 10000万 或 1000M。
export function formatCompactMagnitude(
  magnitude: number,
  style: CompactNumberStyle,
  usage: 'number' | 'axis' | 'credits' | 'balance',
): string {
  const units = compactUnits[style];
  let index = 0;
  while (index + 1 < units.length && magnitude >= units[index + 1][0]) index++;
  const [scale, suffix] = units[index];

  if (usage === 'balance') {
    const digits = scale >= 100_000_000 ? 4 : 3;
    const factor = 10 ** digits;
    const rounded = Math.round(magnitude / (scale / factor)) / factor;
    const next = units[index + 1];
    if (next && rounded >= next[0] / scale) {
      return '1' + next[1];
    }
    const unit = suffix === 'k' ? 'K' : suffix;
    return trimTrailingZeros(rounded.toFixed(digits)) + unit;
  }

  const fixed = usage === 'credits' && scale >= 1_000_000;
  let digits = 1;
  if (usage === 'credits' && suffix !== 'k') digits = 2;
  if (usage === 'axis' && index === 0 && magnitude >= scale * 10) digits = 0;

  const factor = 10 ** digits;
  const rounded = Math.round(magnitude / (scale / factor)) / factor;
  const next = units[index + 1];
  if (next && rounded >= next[0] / scale) {
    return (usage === 'credits' ? '1.00' : '1') + next[1];
  }
  const unit = usage === 'credits' && suffix === 'k' ? 'K' : suffix;
  return (fixed ? rounded.toFixed(digits) : String(rounded)) + unit;
}

export function formatNumber(
  value: unknown,
  mode: 'compact' | 'full' = 'compact',
  locale?: SupportedLocale,
  compactStyle?: CompactNumberStylePreference,
): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  if (mode === 'full') return getNumberFormatter(locale).format(num === 0 ? 0 : num);

  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  const style = resolveCompactNumberStyle(compactStyle, locale);
  const threshold = compactUnits[style][0][0];
  if (abs < threshold) {
    const rounded = Math.round(abs * 10) / 10;
    if (rounded === 0) return '0';
    if (rounded < threshold) return sign + formatGroupedDecimal(rounded, 1);
  }
  return sign + formatCompactMagnitude(abs, style, 'number');
}

export function formatAxisNumber(
  value: unknown,
  locale?: SupportedLocale,
  compactStyle?: CompactNumberStylePreference,
): string {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '0';
  const style = resolveCompactNumberStyle(compactStyle, locale);
  if (Math.round(num) < compactUnits[style][0][0]) return String(Math.round(num));
  return formatCompactMagnitude(num, style, 'axis');
}

export function formatHits(
  value: unknown,
  locale?: SupportedLocale,
  compactStyle?: CompactNumberStylePreference,
): string {
  if (value === null || value === undefined) return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  if (num < 100_000) return getNumberFormatter(locale).format(Math.round(num));

  const style = resolveCompactNumberStyle(compactStyle, locale);
  const [[small, smallUnit], [large, largeUnit]] = compactUnits[style];
  const rounded = Math.round(num / (small / 10)) / 10;
  if (rounded >= large / small) {
    return trimTrailingZeros((num / large).toFixed(2)) + largeUnit;
  }
  return String(rounded) + smallUnit;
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

export function formatRelativeTime(
  timestampMs: number | string | null | undefined,
  nowMs: number = Date.now(),
  locale?: SupportedLocale,
): string | null {
  const ms =
    typeof timestampMs === 'number'
      ? timestampMs
      : typeof timestampMs === 'string' && timestampMs.trim()
        ? Date.parse(timestampMs)
        : NaN;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const opts = locale ? {lng: locale} : undefined;
  const seconds = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (seconds < 5) return t('format.updated.justNow', opts);
  if (seconds < 60) return t('format.updated.secondsAgo', {count: seconds, ...opts});
  if (seconds < 3600) return t('format.updated.minutesAgo', {count: Math.floor(seconds / 60), ...opts});
  if (seconds < 86_400) return t('format.updated.hoursAgo', {count: Math.floor(seconds / 3600), ...opts});
  return t('format.updated.daysAgo', {count: Math.floor(seconds / 86_400), ...opts});
}

export function formatUpdated(iso: string | null | undefined, locale?: SupportedLocale): string {
  const opts = locale ? {lng: locale} : undefined;
  if (!iso) return t('format.updated.notSampled', opts);
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return '—';
  return formatRelativeTime(ms, Date.now(), locale) ?? '—';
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

export function getOfficialStatUnitKind(statName: string): 'energy' | 'parts' | 'power' {
  if (statName === 'creepsProduced' || statName === 'creepsLost') return 'parts';
  if (statName === 'powerProcessed') return 'power';
  return 'energy';
}

export function formatOfficialStatUnit(statName: string, locale?: SupportedLocale): string {
  return tDynamic(`format.statUnits.${getOfficialStatUnitKind(statName)}`, locale ? {lng: locale} : undefined);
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
