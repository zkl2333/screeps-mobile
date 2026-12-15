import {
  resolveCompactNumberStyle,
  type CompactNumberStyle,
  type CompactNumberStylePreference,
} from './format.ts';
import {
  compactUnits,
  numericInputUnitOptions,
  numericInputUnitPowers,
  numericQuickPresets,
} from './i18n/locale.ts';
import type {SupportedLocale} from './i18n/index.ts';

export const DEFAULT_MAX_FRACTION_DIGITS = 3;
export const DEFAULT_MAX_INTEGER_DIGITS = 12;

export interface ReconcileNumericInputOptions {
  allowDecimal: boolean;
  maxFractionDigits?: number;
  maxIntegerDigits?: number;
}

export interface NumericInputHintOptions {
  locale: SupportedLocale;
  compactNumberStylePreference: CompactNumberStylePreference;
  suffix?: string;
}

export interface AdditiveAmountOptions {
  max?: number;
  maxIntegerDigits?: number;
}

export interface NumericQuickStep {
  value: number;
  label: string;
}

export interface NumericQuickPresets {
  addSteps: readonly NumericQuickStep[];
}

export interface NumericInputUnitOption {
  power: number;
  label: string;
  suffixPrefix: string;
}

export interface BaseToScaledOptions {
  allowDecimal: boolean;
  maxFractionDigits?: number;
}

export interface ScaledToBaseOptions {
  allowDecimal: boolean;
  maxFractionDigits?: number;
  maxIntegerDigits?: number;
}

export interface ReconcileScaledNumericInputOptions {
  unitPower: number;
  allowDecimal: boolean;
  maxFractionDigits?: number;
  maxIntegerDigits?: number;
}

export interface ReconcileScaledNumericInputResult {
  scaledRaw: string;
  baseRaw: string;
  resetUnitToBase: boolean;
}

export interface ScaledConversionHintOptions {
  unitPower: number;
  allowDecimal: boolean;
  locale: SupportedLocale;
  compactNumberStylePreference: CompactNumberStylePreference;
  suffix?: string;
}

function formatHintUnitLabel(style: CompactNumberStyle, rawUnit: string): string {
  return style === 'en' && rawUnit === 'k' ? 'K' : rawUnit;
}

function groupIntegerDigits(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function normalizeFullWidthChars(input: string): string {
  return input
    .replace(/[\uFF10-\uFF19]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xff10 + 48))
    .replace(/[\u3002\uFF0E]/g, '.');
}

function trimTrailingFractionZeros(text: string): string {
  return text.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
}

function normalizePlainNumericString(
  stripped: string,
  allowDecimal: boolean,
  maxFractionDigits: number,
  maxIntegerDigits: number,
): string | null {
  if (!stripped) return null;
  const effectiveMaxFraction = allowDecimal ? Math.max(0, Math.floor(maxFractionDigits)) : 0;
  const pattern =
    allowDecimal && effectiveMaxFraction > 0
      ? new RegExp(`^\\d*(?:\\.\\d{0,${effectiveMaxFraction}})?$`)
      : /^\d*$/;
  if (!pattern.test(stripped)) return null;

  const dotIdx = stripped.indexOf('.');
  if (dotIdx !== -1) {
    const rawInt = stripped.slice(0, dotIdx);
    const rawFrac = stripped.slice(dotIdx + 1);
    const normInt = rawInt === '' ? '0' : rawInt.replace(/^0+(?=\d)/, '');
    if (normInt.length > maxIntegerDigits) return null;
    return `${normInt}.${rawFrac}`;
  }

  const normInt = stripped.replace(/^0+(?=\d)/, '');
  if (normInt.length > maxIntegerDigits) return null;
  return normInt;
}

interface ScaledBigInt {
  value: bigint;
  scale: number;
}

/**
 * Parses a non-negative finite number or decimal string (including scientific notation)
 * into an exact `{value, scale}` pair where numeric value = value * 10^(-scale).
 */
function parseExactNonNegativeDecimal(input: string): ScaledBigInt | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = /^(\d+(?:\.\d*)?|\.\d+)(?:e([+-]?\d+))?$/i.exec(trimmed);
  if (!match) return null;
  const [, mantissa, expRaw] = match;
  const exp = expRaw ? Number.parseInt(expRaw, 10) : 0;
  if (!Number.isFinite(exp)) return null;

  const dotIdx = mantissa.indexOf('.');
  const digits = dotIdx === -1 ? mantissa : mantissa.slice(0, dotIdx) + mantissa.slice(dotIdx + 1);
  const fracLen = dotIdx === -1 ? 0 : mantissa.length - dotIdx - 1;
  const netScale = fracLen - exp;

  const rawBig = BigInt(digits || '0');
  if (netScale >= 0) {
    return {value: rawBig, scale: netScale};
  }
  return {value: rawBig * 10n ** BigInt(-netScale), scale: 0};
}

/**
 * Rounds a non-negative scaled BigInt half-up to `targetScale` decimal places and
 * returns a clean decimal string with trailing fractional zeros removed.
 */
function formatRoundedScaledBigInt(scaled: ScaledBigInt, targetScale: number): string {
  const safeTarget = Math.max(0, Math.floor(targetScale));
  let roundedValue: bigint;
  if (scaled.scale > safeTarget) {
    const drop = BigInt(scaled.scale - safeTarget);
    const divisor = 10n ** drop;
    const half = divisor / 2n;
    roundedValue = (scaled.value + half) / divisor;
  } else if (scaled.scale < safeTarget) {
    roundedValue = scaled.value * 10n ** BigInt(safeTarget - scaled.scale);
  } else {
    roundedValue = scaled.value;
  }

  if (roundedValue === 0n) return '0';
  if (safeTarget === 0) return roundedValue.toString();

  const raw = roundedValue.toString().padStart(safeTarget + 1, '0');
  const intPart = raw.slice(0, raw.length - safeTarget);
  const fracPart = raw.slice(raw.length - safeTarget).replace(/0+$/, '');
  return fracPart ? `${intPart}.${fracPart}` : intPart;
}

function integerDigitCount(decimalStr: string): number {
  const dotIdx = decimalStr.indexOf('.');
  const rawInt = dotIdx === -1 ? decimalStr : decimalStr.slice(0, dotIdx);
  const normInt = rawInt === '' ? '0' : rawInt.replace(/^0+(?=\d)/, '');
  return normInt.length;
}

function normalizeTextForParsing(text: string): string {
  return normalizeFullWidthChars(text)
    .replace(/[\s_]+/g, '')
    .replace(/cr$/i, '');
}

type UnitShorthandParseResult =
  | {matched: false}
  | {matched: true; baseRaw: string | null};

function tryParseUnitShorthand(
  normalized: string,
  allowDecimal: boolean,
  maxFractionDigits: number,
  maxIntegerDigits: number,
): UnitShorthandParseResult {
  const unitMatch = /^(\d[\d,]*(?:\.\d+)?|\.\d+)([^\d.,\s]+)$/.exec(normalized);
  if (!unitMatch) {
    return {matched: false};
  }
  const [, rawNumPart, rawUnit] = unitMatch;
  const unitKey = rawUnit.toLowerCase();
  const power = Object.hasOwn(numericInputUnitPowers, unitKey)
    ? numericInputUnitPowers[unitKey]
    : undefined;
  if (power === undefined) {
    return {matched: true, baseRaw: null};
  }
  const parsed = parseExactNonNegativeDecimal(rawNumPart.replace(/,/g, ''));
  if (!parsed || parsed.value === 0n) {
    return {matched: true, baseRaw: null};
  }

  const scaled: ScaledBigInt =
    parsed.scale >= power
      ? {value: parsed.value, scale: parsed.scale - power}
      : {value: parsed.value * 10n ** BigInt(power - parsed.scale), scale: 0};

  const targetScale = allowDecimal ? Math.max(0, Math.floor(maxFractionDigits)) : 0;
  const formatted = formatRoundedScaledBigInt(scaled, targetScale);
  if (formatted === '0') {
    return {matched: true, baseRaw: null};
  }
  if (integerDigitCount(formatted) > maxIntegerDigits) {
    return {matched: true, baseRaw: null};
  }
  return {matched: true, baseRaw: formatted};
}

export function getNumericInputUnits(style: CompactNumberStyle): readonly NumericInputUnitOption[] {
  return numericInputUnitOptions[style];
}

export function getUnitMaxFractionDigits(
  unitPower: number,
  allowBaseDecimal: boolean,
  baseMaxFractionDigits = DEFAULT_MAX_FRACTION_DIGITS,
): number {
  const safePower = Math.max(0, Math.floor(unitPower));
  const safeBaseMax = Math.max(0, Math.floor(baseMaxFractionDigits));
  if (safePower === 0) {
    return allowBaseDecimal ? safeBaseMax : 0;
  }
  return allowBaseDecimal ? safePower + safeBaseMax : safePower;
}

export function baseRawToScaledRaw(
  baseRaw: string,
  unitPower: number,
  options: BaseToScaledOptions,
): string {
  if (!baseRaw) return '';
  const safePower = Math.max(0, Math.floor(unitPower));
  if (safePower === 0) return baseRaw;

  const parsed = parseExactNonNegativeDecimal(baseRaw);
  if (!parsed) return '';
  if (parsed.value === 0n) return '0';

  const scaled: ScaledBigInt = {
    value: parsed.value,
    scale: parsed.scale + safePower,
  };
  const targetScale = getUnitMaxFractionDigits(
    safePower,
    options.allowDecimal,
    options.maxFractionDigits ?? DEFAULT_MAX_FRACTION_DIGITS,
  );
  return formatRoundedScaledBigInt(scaled, targetScale);
}

export function scaledRawToBaseRaw(
  scaledRaw: string,
  unitPower: number,
  options: ScaledToBaseOptions,
): string | null {
  const trimmed = scaledRaw.trim();
  if (!trimmed) return '';

  const safePower = Math.max(0, Math.floor(unitPower));
  const baseMaxFrac = options.maxFractionDigits ?? DEFAULT_MAX_FRACTION_DIGITS;
  const maxIntegerDigits = options.maxIntegerDigits ?? DEFAULT_MAX_INTEGER_DIGITS;

  const parsed = parseExactNonNegativeDecimal(trimmed);
  if (!parsed) return null;

  if (safePower === 0) {
    if (integerDigitCount(trimmed) > maxIntegerDigits) return null;
    return trimmed;
  }

  const baseScaled: ScaledBigInt =
    parsed.scale >= safePower
      ? {value: parsed.value, scale: parsed.scale - safePower}
      : {value: parsed.value * 10n ** BigInt(safePower - parsed.scale), scale: 0};

  const targetScale = options.allowDecimal ? Math.max(0, Math.floor(baseMaxFrac)) : 0;
  const formatted = formatRoundedScaledBigInt(baseScaled, targetScale);
  if (integerDigitCount(formatted) > maxIntegerDigits) return null;
  return formatted;
}

export function formatEditableNumberDisplay(raw: string, allowDecimal: boolean): string {
  if (!raw) return '';
  const dotIdx = raw.indexOf('.');
  if (allowDecimal && dotIdx !== -1) {
    const intPart = raw.slice(0, dotIdx);
    const fracPart = raw.slice(dotIdx + 1);
    return `${groupIntegerDigits(intPart)}.${fracPart}`;
  }
  const intPart = dotIdx === -1 ? raw : raw.slice(0, dotIdx);
  return groupIntegerDigits(intPart);
}

export function reconcileNumericInputChange(
  prevRaw: string,
  nextDisplayText: string,
  options: ReconcileNumericInputOptions,
): string | null {
  const {
    allowDecimal,
    maxFractionDigits = DEFAULT_MAX_FRACTION_DIGITS,
    maxIntegerDigits = DEFAULT_MAX_INTEGER_DIGITS,
  } = options;

  if (nextDisplayText.trim() === '') {
    return '';
  }

  const prevDisplay = formatEditableNumberDisplay(prevRaw, allowDecimal);

  // If the user backspaced a thousands-separator comma, also remove the digit immediately to its left.
  if (nextDisplayText.length === prevDisplay.length - 1) {
    for (let idx = 0; idx < prevDisplay.length; idx++) {
      if (
        prevDisplay[idx] === ',' &&
        prevDisplay.slice(0, idx) + prevDisplay.slice(idx + 1) === nextDisplayText
      ) {
        const adjusted =
          idx > 0
            ? prevDisplay.slice(0, idx - 1) + prevDisplay.slice(idx + 1)
            : nextDisplayText;
        const stripped = adjusted.replace(/,/g, '');
        if (!stripped) return '';
        return normalizePlainNumericString(
          stripped,
          allowDecimal,
          maxFractionDigits,
          maxIntegerDigits,
        );
      }
    }
  }

  // Only treat a newly typed trailing comma as a decimal separator when decimal input has no dot yet.
  if (
    allowDecimal &&
    maxFractionDigits > 0 &&
    !prevRaw.includes('.') &&
    nextDisplayText === `${prevDisplay},`
  ) {
    const stripped = `${prevDisplay.replace(/,/g, '')}.`;
    return normalizePlainNumericString(
      stripped,
      allowDecimal,
      maxFractionDigits,
      maxIntegerDigits,
    );
  }

  const normalized = normalizeTextForParsing(nextDisplayText);
  if (!normalized) {
    return null;
  }

  const shorthand = tryParseUnitShorthand(
    normalized,
    allowDecimal,
    maxFractionDigits,
    maxIntegerDigits,
  );
  if (shorthand.matched) {
    return shorthand.baseRaw;
  }

  const stripped = normalized.replace(/,/g, '');
  return normalizePlainNumericString(
    stripped,
    allowDecimal,
    maxFractionDigits,
    maxIntegerDigits,
  );
}

export function reconcileScaledNumericInputChange(
  prevScaledRaw: string,
  nextDisplayText: string,
  options: ReconcileScaledNumericInputOptions,
): ReconcileScaledNumericInputResult | null {
  const safePower = Math.max(0, Math.floor(options.unitPower));
  const baseMaxFrac = options.maxFractionDigits ?? DEFAULT_MAX_FRACTION_DIGITS;
  const maxIntegerDigits = options.maxIntegerDigits ?? DEFAULT_MAX_INTEGER_DIGITS;

  if (nextDisplayText.trim() === '') {
    return {scaledRaw: '', baseRaw: '', resetUnitToBase: false};
  }

  const normalized = normalizeTextForParsing(nextDisplayText);
  if (!normalized) {
    return null;
  }

  // Pasted unit shorthand (e.g. 50k, 1.5m, 250万 Cr) always resolves directly to base units
  // and resets the selector to base so it is never scaled twice.
  const shorthand = tryParseUnitShorthand(
    normalized,
    options.allowDecimal,
    baseMaxFrac,
    maxIntegerDigits,
  );
  if (shorthand.matched) {
    if (shorthand.baseRaw === null) return null;
    return {
      scaledRaw: shorthand.baseRaw,
      baseRaw: shorthand.baseRaw,
      resetUnitToBase: true,
    };
  }

  const scaledAllowDecimal = safePower > 0 ? true : options.allowDecimal;
  const scaledMaxFrac = getUnitMaxFractionDigits(safePower, options.allowDecimal, baseMaxFrac);
  const nextScaledRaw = reconcileNumericInputChange(prevScaledRaw, nextDisplayText, {
    allowDecimal: scaledAllowDecimal,
    maxFractionDigits: scaledMaxFrac,
    maxIntegerDigits,
  });
  if (nextScaledRaw === null) {
    return null;
  }
  if (nextScaledRaw === '') {
    return {scaledRaw: '', baseRaw: '', resetUnitToBase: false};
  }

  const baseRaw = scaledRawToBaseRaw(nextScaledRaw, safePower, {
    allowDecimal: options.allowDecimal,
    maxFractionDigits: baseMaxFrac,
    maxIntegerDigits,
  });
  if (baseRaw === null) {
    return null;
  }

  return {
    scaledRaw: nextScaledRaw,
    baseRaw,
    resetUnitToBase: false,
  };
}

export function formatNumericInputHint(
  raw: string,
  options: NumericInputHintOptions,
): string | null {
  if (!raw) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;

  const style = resolveCompactNumberStyle(options.compactNumberStylePreference, options.locale);
  const units = compactUnits[style];
  const minThreshold = units[0][0];
  if (num < minThreshold) return null;

  let index = 0;
  while (index + 1 < units.length && num >= units[index + 1][0]) {
    index++;
  }

  const [scale, rawUnitLabel] = units[index];
  const rounded = Math.round(num / (scale / 100)) / 100;
  const next = units[index + 1];

  let compact: string;
  if (next && rounded >= next[0] / scale) {
    compact = `1${formatHintUnitLabel(style, next[1])}`;
  } else {
    compact = `${trimTrailingFractionZeros(rounded.toFixed(2))}${formatHintUnitLabel(style, rawUnitLabel)}`;
  }

  const suffix = options.suffix?.trim();
  return suffix ? `≈ ${compact} ${suffix}` : `≈ ${compact}`;
}

export function formatScaledConversionHint(
  baseRaw: string,
  options: ScaledConversionHintOptions,
): string | null {
  const safePower = Math.max(0, Math.floor(options.unitPower));
  if (safePower === 0) {
    return formatNumericInputHint(baseRaw, {
      locale: options.locale,
      compactNumberStylePreference: options.compactNumberStylePreference,
      suffix: options.suffix,
    });
  }

  if (!baseRaw) return null;
  const num = Number(baseRaw);
  if (!Number.isFinite(num) || num <= 0) return null;

  const formatted = formatEditableNumberDisplay(baseRaw, options.allowDecimal);
  const suffix = options.suffix?.trim();
  return suffix ? `= ${formatted} ${suffix}` : `= ${formatted}`;
}

export function applyAdditiveAmount(
  prevRaw: string,
  delta: number,
  options?: AdditiveAmountOptions,
): string {
  const maxIntegerDigits = options?.maxIntegerDigits ?? DEFAULT_MAX_INTEGER_DIGITS;
  const safeDelta = Number.isFinite(delta) && delta > 0 ? Math.round(delta) : 0;
  if (safeDelta <= 0) return prevRaw;

  const parsed = prevRaw ? Number(prevRaw) : 0;
  const current = Number.isFinite(parsed) && parsed > 0 ? BigInt(Math.floor(parsed)) : 0n;
  let next = current + BigInt(safeDelta);

  if (options?.max !== undefined && Number.isFinite(options.max) && options.max > 0) {
    const cap = BigInt(Math.floor(options.max));
    if (next > cap) next = cap;
  }

  const maxByDigits = 10n ** BigInt(Math.max(1, Math.floor(maxIntegerDigits))) - 1n;
  if (next > maxByDigits) {
    next = maxByDigits;
  }

  return next.toString();
}

export function getNumericQuickPresets(style: CompactNumberStyle): NumericQuickPresets {
  return numericQuickPresets[style];
}
