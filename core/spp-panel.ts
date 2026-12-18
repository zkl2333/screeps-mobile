/**
 * Screeps Panel Protocol (SPP) v1 — zero-dependency client core.
 *
 * Pure parsing / validation / diagnostics helpers that align with
 * `screeps-panel-protocol` SPEC.md (forward-compatible runtime mode).
 * Only imports pure locale copy constants, with no React Native / DOM
 * dependencies, so it can run directly in Node tests.
 */

import {formatNumber, type CompactNumberStylePreference} from './format.ts';
import {spp as enSpp} from './i18n/locales/en/spp.ts';
import {spp as zhHansSpp} from './i18n/locales/zh-Hans/spp.ts';

export const SPP_VERSION = 1 as const;

export const SPP_SOFT_LIMIT_CHARS = 32_768;
export const SPP_HARD_LIMIT_CHARS = 102_400;
export const SPP_ALERTS_SOFT_LIMIT = 10;
export const SPP_CARDS_SOFT_LIMIT = 20;
export const SPP_RECOMMENDED_SEGMENT = 98;
export const SPP_MIN_SEGMENT = 0;
export const SPP_MAX_SEGMENT = 99;
export const SPP_STALE_TICK_THRESHOLD = 150;

/** Safety caps applied to untrusted slices before building the UI tree. */
export const SPP_MAX_TABLE_ROWS = 100;
export const SPP_MAX_TABLE_COLS = 32;
export const SPP_MAX_TEXT_LENGTH = 4_000;
export const SPP_MAX_STRING_LENGTH = 500;
export const SPP_MAX_STAT_ITEMS = 50;
export const SPP_MAX_LIST_ITEMS = 100;
export const SPP_MAX_BLOCKS_PER_CARD = 50;
export const SPP_MAX_WARNINGS = 100;

export type SppTone = 'info' | 'ok' | 'warn' | 'err';

export const SPP_TONES: readonly SppTone[] = ['info', 'ok', 'warn', 'err'] as const;

export type SppScope = 'shard' | 'account';

export const SPP_SCOPES: readonly SppScope[] = ['shard', 'account'] as const;

export type SppAgg = 'sum' | 'avg' | 'min' | 'max';

export const SPP_AGGS: readonly SppAgg[] = ['sum', 'avg', 'min', 'max'] as const;

export type SppValueFormat = 'number' | 'compact' | 'percent';

export const SPP_VALUE_FORMATS: readonly SppValueFormat[] = [
  'number',
  'compact',
  'percent',
] as const;

export interface SppSys {
  cpu?: number;
  limit?: number;
  bucket?: number;
  gcl?: number;
  gpl?: number;
}

export interface SppAlert {
  tone: SppTone;
  text: string;
  room?: string;
}

export interface SppStatItem {
  label: string;
  value: string | number;
  delta?: string;
  tone?: SppTone;
  room?: string;
  scope?: SppScope;
  agg?: SppAgg;
  fmt?: SppValueFormat;
}

export interface SppStatBlock {
  type: 'stat';
  items: SppStatItem[];
}

export interface SppBarBlock {
  type: 'bar';
  label: string;
  value: number;
  max: number;
  text?: string;
  tone?: SppTone;
  room?: string;
}

export interface SppListItem {
  label: string;
  value: string | number;
  tone?: SppTone;
  room?: string;
  scope?: SppScope;
  agg?: SppAgg;
  fmt?: SppValueFormat;
}

export interface SppListBlock {
  type: 'list';
  items: SppListItem[];
}

export type SppTableCell = string | number | boolean | null;

export interface SppTableBlock {
  type: 'table';
  cols: string[];
  rows: SppTableCell[][];
  roomCol?: number;
}

export interface SppTextBlock {
  type: 'text';
  text: string;
  tone?: SppTone;
  room?: string;
}

export type SppBlock =
  | SppStatBlock
  | SppBarBlock
  | SppListBlock
  | SppTableBlock
  | SppTextBlock;

export interface SppCard {
  id?: string;
  title: string;
  badge?: string;
  tone?: SppTone;
  scope?: SppScope;
  blocks: SppBlock[];
}

export interface SppPayload {
  v: 1;
  t: number;
  sys?: SppSys;
  alerts?: SppAlert[];
  cards?: SppCard[];
}

export interface SppValidationIssue {
  path: string;
  code: string;
  message: string;
}

export type SppParseStatus =
  | 'ok'
  | 'empty'
  | 'too_large'
  | 'invalid_json'
  | 'not_spp'
  | 'unsupported_version'
  | 'invalid_payload';

export interface SppParseResult {
  status: SppParseStatus;
  payload: SppPayload | null;
  errors: SppValidationIssue[];
  warnings: SppValidationIssue[];
  chars: number;
  bytes: number;
  skippedUnknownBlocks: number;
  skippedUnknownProps: number;
}

export interface SppParseOptions {
  maxChars?: number;
  softLimitChars?: number;
  alertsLimit?: number;
  cardsLimit?: number;
  maxTableRows?: number;
  maxTableCols?: number;
  maxTextLength?: number;
  maxStringLength?: number;
  maxStatItems?: number;
  maxListItems?: number;
  maxBlocksPerCard?: number;
}

export interface SppStatGridPlan {
  columns: number;
  rows: Array<Array<number | null>>;
}

export interface SppSummaryStats {
  cardCount: number;
  alertCount: number;
  blockCount: number;
  bytes: number;
  chars: number;
}

export interface SppStaleness {
  ageTicks: number;
  stale: boolean;
  thresholdTicks: number;
}

export interface SppStalenessOptions {
  thresholdTicks?: number;
}

const ENVELOPE_KEYS = new Set(['v', 't', 'sys', 'alerts', 'cards']);
const SYS_KEYS: readonly (keyof SppSys)[] = ['cpu', 'limit', 'bucket', 'gcl', 'gpl'];
const SYS_KEY_SET = new Set<string>(SYS_KEYS);
const ALERT_KEYS = new Set(['tone', 'text', 'room']);
const CARD_KEYS = new Set(['id', 'title', 'badge', 'tone', 'scope', 'blocks']);
const STAT_BLOCK_KEYS = new Set(['type', 'items']);
const STAT_ITEM_KEYS = new Set([
  'label',
  'value',
  'delta',
  'tone',
  'room',
  'scope',
  'agg',
  'fmt',
]);
const BAR_BLOCK_KEYS = new Set(['type', 'label', 'value', 'max', 'text', 'tone', 'room']);
const LIST_BLOCK_KEYS = new Set(['type', 'items']);
const LIST_ITEM_KEYS = new Set([
  'label',
  'value',
  'tone',
  'room',
  'scope',
  'agg',
  'fmt',
]);
const TABLE_BLOCK_KEYS = new Set(['type', 'cols', 'rows', 'roomCol']);
const TEXT_BLOCK_KEYS = new Set(['type', 'text', 'tone', 'room']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidTone(value: unknown): value is SppTone {
  return typeof value === 'string' && (SPP_TONES as readonly string[]).includes(value);
}

function isValidScope(value: unknown): value is SppScope {
  return typeof value === 'string' && (SPP_SCOPES as readonly string[]).includes(value);
}

function isValidAgg(value: unknown): value is SppAgg {
  return typeof value === 'string' && (SPP_AGGS as readonly string[]).includes(value);
}

function isValidValueFormat(value: unknown): value is SppValueFormat {
  return typeof value === 'string' && (SPP_VALUE_FORMATS as readonly string[]).includes(value);
}

/**
 * Formats an SPP `stat` or `list` item value according to `fmt`:
 * - String values ignore `fmt` and are returned verbatim.
 * - `'compact'` delegates to `formatNumber(value, 'compact', locale)`.
 * - `'percent'` renders direct percentage points (e.g. `37.4` -> `"37.4%"`, `100` -> `"100%"`),
 *   never multiplying `[0, 1]` values by 100.
 * - Default `'number'` delegates to `formatNumber(value, 'full', locale)`.
 */
export function formatSppValue(
  value: string | number,
  fmt: SppValueFormat | undefined,
  locale: 'zh-Hans' | 'en',
  compactStyle?: CompactNumberStylePreference,
): string {
  if (typeof value === 'string') return value;
  if (!Number.isFinite(value)) return fmt === 'percent' ? '0%' : '0';
  if (fmt === 'compact') {
    return formatNumber(value, 'compact', locale, compactStyle);
  }
  if (fmt === 'percent') {
    const normalized = value === 0 ? 0 : value;
    const rounded = Math.round(normalized * 100) / 100;
    const fixed = rounded
      .toFixed(2)
      .replace(/\.0+$/, '')
      .replace(/(\.\d*[1-9])0+$/, '$1');
    return `${fixed === '-0' ? '0' : fixed}%`;
  }
  return formatNumber(value, 'full', locale);
}

function clampPositiveInt(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

/** Zero-dependency UTF-8 byte length (works without TextEncoder). */
export function estimateSppUtf8Bytes(input: string): number {
  let bytes = 0;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      // High surrogate: pair with next code unit when present.
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function truncateString(value: string, maxLength: number): string {
  if (maxLength <= 0 || value.length <= maxLength) return value;
  return value.slice(0, maxLength);
}

function pushWarning(list: SppValidationIssue[], issue: SppValidationIssue): void {
  if (list.length >= SPP_MAX_WARNINGS) return;
  list.push(issue);
}

/** Validates and normalizes a RawMemory segment id into the 0–99 range. */
export function normalizeSppSegmentNumber(input: unknown): number | null {
  if (typeof input === 'number') {
    return Number.isInteger(input) && input >= SPP_MIN_SEGMENT && input <= SPP_MAX_SEGMENT
      ? input
      : null;
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isInteger(parsed) && parsed >= SPP_MIN_SEGMENT && parsed <= SPP_MAX_SEGMENT
      ? parsed
      : null;
  }
  return null;
}

/** Clamps a `bar` value/max pair into a [0, 1] render ratio. */
export function computeSppBarRatio(value: unknown, max: unknown): number {
  if (!isFiniteNumber(value) || !isFiniteNumber(max) || max <= 0) return 0;
  const ratio = value / max;
  if (!Number.isFinite(ratio)) return 0;
  return Math.max(0, Math.min(1, ratio));
}

/**
 * Computes snapshot staleness from payload tick and the current Shard tick.
 * Returns `null` when the current Shard tick is unavailable.
 */
export function computeSppStaleness(
  payloadTick: unknown,
  currentShardTick: unknown,
  options: SppStalenessOptions = {},
): SppStaleness | null {
  if (!isFiniteNumber(payloadTick) || !isFiniteNumber(currentShardTick)) return null;
  const requestedThreshold = options.thresholdTicks;
  const thresholdTicks =
    isFiniteNumber(requestedThreshold) && requestedThreshold > 0
      ? Math.floor(requestedThreshold)
      : SPP_STALE_TICK_THRESHOLD;
  const ageTicks = Math.max(0, Math.floor(currentShardTick - payloadTick));
  return {
    ageTicks,
    stale: ageTicks > thresholdTicks,
    thresholdTicks,
  };
}

/** Extracts lightweight summary stats for diagnostics UI. */
/**
 * Plans a clean uniform grid for stat items: 1–3 items fill one row,
 * 4 items use a 2×2 grid, and larger sets use 3 columns with blank
 * placeholders on the final row so lone cells never stretch wider.
 */
export function planSppStatGrid(itemCount: number): SppStatGridPlan {
  const count = Number.isFinite(itemCount) ? Math.max(0, Math.floor(itemCount)) : 0;
  if (count === 0) return {columns: 1, rows: []};
  const columns = count <= 3 ? count : count === 4 ? 2 : 3;
  const rows: Array<Array<number | null>> = [];
  for (let start = 0; start < count; start += columns) {
    const row: Array<number | null> = [];
    for (let col = 0; col < columns; col += 1) {
      const index = start + col;
      row.push(index < count ? index : null);
    }
    rows.push(row);
  }
  return {columns, rows};
}

export function extractSppSummaryStats(payload: SppPayload | null | undefined): SppSummaryStats {
  if (!payload) {
    return {cardCount: 0, alertCount: 0, blockCount: 0, bytes: 0, chars: 0};
  }
  const cards = Array.isArray(payload.cards) ? payload.cards : [];
  const alerts = Array.isArray(payload.alerts) ? payload.alerts : [];
  let blockCount = 0;
  for (const card of cards) {
    if (Array.isArray(card?.blocks)) blockCount += card.blocks.length;
  }
  let serialized = '';
  try {
    serialized = JSON.stringify(payload);
  } catch {
    serialized = '';
  }
  return {
    cardCount: cards.length,
    alertCount: alerts.length,
    blockCount,
    bytes: estimateSppUtf8Bytes(serialized),
    chars: serialized.length,
  };
}

function countUnknownProps(
  obj: Record<string, unknown>,
  allowed: Set<string>,
  path: string,
  warnings: SppValidationIssue[],
): number {
  let count = 0;
  for (const key of Object.keys(obj)) {
    if (allowed.has(key)) continue;
    count += 1;
    pushWarning(warnings, {
      path: `${path}.${key}`,
      code: 'unknown_property',
      message: `Unknown property "${key}" ignored for forward compatibility.`,
    });
  }
  return count;
}

function makeFailure(
  status: SppParseStatus,
  errors: SppValidationIssue[],
  warnings: SppValidationIssue[],
  chars: number,
  bytes: number,
  skippedUnknownBlocks = 0,
  skippedUnknownProps = 0,
): SppParseResult {
  return {
    status,
    payload: null,
    errors,
    warnings,
    chars,
    bytes,
    skippedUnknownBlocks,
    skippedUnknownProps,
  };
}

function applyItemAggregationHints(
  rawItem: Record<string, unknown>,
  item: {value: string | number; scope?: SppScope; agg?: SppAgg; fmt?: SppValueFormat},
  itemPath: string,
  warnings: SppValidationIssue[],
): void {
  const isNumeric = typeof item.value === 'number' && Number.isFinite(item.value);
  if (rawItem.scope !== undefined) {
    if (isValidScope(rawItem.scope)) {
      item.scope = rawItem.scope;
    } else {
      pushWarning(warnings, {
        path: `${itemPath}.scope`,
        code: 'invalid_scope',
        message: 'Expected scope to be shard | account.',
      });
    }
  }
  if (rawItem.agg !== undefined) {
    if (!isValidAgg(rawItem.agg)) {
      pushWarning(warnings, {
        path: `${itemPath}.agg`,
        code: 'invalid_agg',
        message: 'Expected agg to be sum | avg | min | max.',
      });
    } else if (!isNumeric) {
      pushWarning(warnings, {
        path: `${itemPath}.agg`,
        code: 'agg_ignored_non_numeric',
        message: 'agg hint ignored on non-numeric value.',
      });
    } else {
      item.agg = rawItem.agg;
    }
  }
  if (rawItem.fmt !== undefined) {
    if (!isValidValueFormat(rawItem.fmt)) {
      pushWarning(warnings, {
        path: `${itemPath}.fmt`,
        code: 'invalid_fmt',
        message: 'Expected fmt to be number | compact | percent.',
      });
    } else if (!isNumeric) {
      pushWarning(warnings, {
        path: `${itemPath}.fmt`,
        code: 'fmt_ignored_non_numeric',
        message: 'fmt hint ignored on non-numeric value.',
      });
    } else {
      item.fmt = rawItem.fmt;
    }
  }
}

function parseStatBlock(
  block: Record<string, unknown>,
  path: string,
  warnings: SppValidationIssue[],
  maxStatItems: number,
  maxStringLength: number,
  stats: {skippedUnknownProps: number},
): SppStatBlock | null {
  stats.skippedUnknownProps += countUnknownProps(block, STAT_BLOCK_KEYS, path, warnings);
  const rawItems = block.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    pushWarning(warnings, {
      path: `${path}.items`,
      code: 'invalid_items',
      message: 'stat block requires a non-empty items array.',
    });
    return null;
  }
  if (rawItems.length > maxStatItems) {
    pushWarning(warnings, {
      path: `${path}.items`,
      code: 'items_truncated',
      message: `stat block items truncated to ${maxStatItems}.`,
    });
  }
  const items: SppStatItem[] = [];
  const limit = Math.min(rawItems.length, maxStatItems);
  for (let i = 0; i < limit; i += 1) {
    const rawItem = rawItems[i];
    const itemPath = `${path}.items[${i}]`;
    if (!isPlainObject(rawItem)) {
      pushWarning(warnings, {path: itemPath, code: 'invalid_type', message: 'Expected stat item object.'});
      continue;
    }
    stats.skippedUnknownProps += countUnknownProps(rawItem, STAT_ITEM_KEYS, itemPath, warnings);
    if (!isNonEmptyString(rawItem.label)) {
      pushWarning(warnings, {
        path: `${itemPath}.label`,
        code: 'invalid_label',
        message: 'stat item label must be a non-empty string.',
      });
      continue;
    }
    const rawValue = rawItem.value;
    if (typeof rawValue !== 'string' && !isFiniteNumber(rawValue)) {
      pushWarning(warnings, {
        path: `${itemPath}.value`,
        code: 'invalid_value',
        message: 'stat item value must be a string or finite number.',
      });
      continue;
    }
    const item: SppStatItem = {
      label: truncateString(rawItem.label, maxStringLength),
      value: typeof rawValue === 'string' ? truncateString(rawValue, maxStringLength) : rawValue,
    };
    if (rawItem.delta !== undefined) {
      if (typeof rawItem.delta === 'string') {
        item.delta = truncateString(rawItem.delta, maxStringLength);
      } else {
        pushWarning(warnings, {
          path: `${itemPath}.delta`,
          code: 'invalid_type',
          message: 'stat item delta must be a string.',
        });
      }
    }
    if (rawItem.tone !== undefined) {
      if (isValidTone(rawItem.tone)) item.tone = rawItem.tone;
      else {
        pushWarning(warnings, {
          path: `${itemPath}.tone`,
          code: 'invalid_tone',
          message: 'Expected tone to be info | ok | warn | err.',
        });
      }
    }
    if (rawItem.room !== undefined) {
      if (isNonEmptyString(rawItem.room)) item.room = truncateString(rawItem.room.trim(), maxStringLength);
      else {
        pushWarning(warnings, {
          path: `${itemPath}.room`,
          code: 'invalid_room',
          message: 'Expected room to be a non-empty string.',
        });
      }
    }
    applyItemAggregationHints(rawItem, item, itemPath, warnings);
    items.push(item);
  }
  if (items.length === 0) return null;
  return {type: 'stat', items};
}

function parseBarBlock(
  block: Record<string, unknown>,
  path: string,
  warnings: SppValidationIssue[],
  maxStringLength: number,
  stats: {skippedUnknownProps: number},
): SppBarBlock | null {
  stats.skippedUnknownProps += countUnknownProps(block, BAR_BLOCK_KEYS, path, warnings);
  if (!isNonEmptyString(block.label)) {
    pushWarning(warnings, {
      path: `${path}.label`,
      code: 'invalid_label',
      message: 'bar block label must be a non-empty string.',
    });
    return null;
  }
  if (!isFiniteNumber(block.value)) {
    pushWarning(warnings, {
      path: `${path}.value`,
      code: 'invalid_value',
      message: 'bar block value must be a finite number.',
    });
    return null;
  }
  if (!isFiniteNumber(block.max) || block.max <= 0) {
    pushWarning(warnings, {
      path: `${path}.max`,
      code: 'invalid_bar_max',
      message: 'bar block max must be a finite number > 0.',
    });
    return null;
  }
  const bar: SppBarBlock = {
    type: 'bar',
    label: truncateString(block.label, maxStringLength),
    value: block.value,
    max: block.max,
  };
  if (block.text !== undefined) {
    if (typeof block.text === 'string') bar.text = truncateString(block.text, maxStringLength);
    else {
      pushWarning(warnings, {
        path: `${path}.text`,
        code: 'invalid_type',
        message: 'bar block text must be a string.',
      });
    }
  }
  if (block.tone !== undefined) {
    if (isValidTone(block.tone)) bar.tone = block.tone;
    else {
      pushWarning(warnings, {
        path: `${path}.tone`,
        code: 'invalid_tone',
        message: 'Expected tone to be info | ok | warn | err.',
      });
    }
  }
  if (block.room !== undefined) {
    if (isNonEmptyString(block.room)) bar.room = truncateString(block.room.trim(), maxStringLength);
    else {
      pushWarning(warnings, {
        path: `${path}.room`,
        code: 'invalid_room',
        message: 'Expected room to be a non-empty string.',
      });
    }
  }
  return bar;
}

function parseListBlock(
  block: Record<string, unknown>,
  path: string,
  warnings: SppValidationIssue[],
  maxListItems: number,
  maxStringLength: number,
  stats: {skippedUnknownProps: number},
): SppListBlock | null {
  stats.skippedUnknownProps += countUnknownProps(block, LIST_BLOCK_KEYS, path, warnings);
  const rawItems = block.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    pushWarning(warnings, {
      path: `${path}.items`,
      code: 'invalid_items',
      message: 'list block requires a non-empty items array.',
    });
    return null;
  }
  if (rawItems.length > maxListItems) {
    pushWarning(warnings, {
      path: `${path}.items`,
      code: 'items_truncated',
      message: `list block items truncated to ${maxListItems}.`,
    });
  }
  const items: SppListItem[] = [];
  const limit = Math.min(rawItems.length, maxListItems);
  for (let i = 0; i < limit; i += 1) {
    const rawItem = rawItems[i];
    const itemPath = `${path}.items[${i}]`;
    if (!isPlainObject(rawItem)) {
      pushWarning(warnings, {path: itemPath, code: 'invalid_type', message: 'Expected list item object.'});
      continue;
    }
    stats.skippedUnknownProps += countUnknownProps(rawItem, LIST_ITEM_KEYS, itemPath, warnings);
    if (!isNonEmptyString(rawItem.label)) {
      pushWarning(warnings, {
        path: `${itemPath}.label`,
        code: 'invalid_label',
        message: 'list item label must be a non-empty string.',
      });
      continue;
    }
    const rawValue = rawItem.value;
    if (typeof rawValue !== 'string' && !isFiniteNumber(rawValue)) {
      pushWarning(warnings, {
        path: `${itemPath}.value`,
        code: 'invalid_value',
        message: 'list item value must be a string or finite number.',
      });
      continue;
    }
    const item: SppListItem = {
      label: truncateString(rawItem.label, maxStringLength),
      value: typeof rawValue === 'string' ? truncateString(rawValue, maxStringLength) : rawValue,
    };
    if (rawItem.tone !== undefined) {
      if (isValidTone(rawItem.tone)) item.tone = rawItem.tone;
      else {
        pushWarning(warnings, {
          path: `${itemPath}.tone`,
          code: 'invalid_tone',
          message: 'Expected tone to be info | ok | warn | err.',
        });
      }
    }
    if (rawItem.room !== undefined) {
      if (isNonEmptyString(rawItem.room)) item.room = truncateString(rawItem.room.trim(), maxStringLength);
      else {
        pushWarning(warnings, {
          path: `${itemPath}.room`,
          code: 'invalid_room',
          message: 'Expected room to be a non-empty string.',
        });
      }
    }
    applyItemAggregationHints(rawItem, item, itemPath, warnings);
    items.push(item);
  }
  if (items.length === 0) return null;
  return {type: 'list', items};
}

function parseTableBlock(
  block: Record<string, unknown>,
  path: string,
  warnings: SppValidationIssue[],
  maxTableRows: number,
  maxTableCols: number,
  maxStringLength: number,
  stats: {skippedUnknownProps: number},
): SppTableBlock | null {
  stats.skippedUnknownProps += countUnknownProps(block, TABLE_BLOCK_KEYS, path, warnings);
  const rawCols = block.cols;
  if (!Array.isArray(rawCols) || rawCols.length === 0) {
    pushWarning(warnings, {
      path: `${path}.cols`,
      code: 'invalid_cols',
      message: 'table block requires a non-empty cols array.',
    });
    return null;
  }
  if (rawCols.length > maxTableCols) {
    pushWarning(warnings, {
      path: `${path}.cols`,
      code: 'cols_truncated',
      message: `table column count truncated to ${maxTableCols}.`,
    });
  }
  const colLimit = Math.min(rawCols.length, maxTableCols);
  const cols: string[] = [];
  for (let c = 0; c < colLimit; c += 1) {
    const header = rawCols[c];
    if (!isNonEmptyString(header)) {
      pushWarning(warnings, {
        path: `${path}.cols[${c}]`,
        code: 'invalid_col_header',
        message: 'table column header must be a non-empty string.',
      });
      return null;
    }
    cols.push(truncateString(header, maxStringLength));
  }

  let roomCol: number | undefined;
  if (block.roomCol !== undefined) {
    const rawRoomCol = block.roomCol;
    const inBounds =
      typeof rawRoomCol === 'number' &&
      Number.isInteger(rawRoomCol) &&
      rawRoomCol >= 0 &&
      rawRoomCol < cols.length;
    if (!inBounds) {
      pushWarning(warnings, {
        path: `${path}.roomCol`,
        code: 'invalid_room_col',
        message: 'table roomCol must be an integer with 0 <= roomCol < cols.length.',
      });
      // Core invariant broken: reject this table block entirely.
      return null;
    }
    roomCol = rawRoomCol;
  }

  const rawRows = block.rows;
  if (!Array.isArray(rawRows)) {
    pushWarning(warnings, {
      path: `${path}.rows`,
      code: 'invalid_rows',
      message: 'table block rows must be an array.',
    });
    return null;
  }
  if (rawRows.length > maxTableRows) {
    pushWarning(warnings, {
      path: `${path}.rows`,
      code: 'rows_truncated',
      message: `table rows truncated to ${maxTableRows}.`,
    });
  }
  const rows: SppTableCell[][] = [];
  const rowLimit = Math.min(rawRows.length, maxTableRows);
  for (let r = 0; r < rowLimit; r += 1) {
    const rawRow = rawRows[r];
    const rowPath = `${path}.rows[${r}]`;
    if (!Array.isArray(rawRow)) {
      pushWarning(warnings, {path: rowPath, code: 'invalid_row', message: 'Each table row must be an array.'});
      continue;
    }
    if (rawRow.length !== cols.length) {
      pushWarning(warnings, {
        path: rowPath,
        code: 'row_length_mismatch',
        message: `Row length (${rawRow.length}) does not match cols length (${cols.length}).`,
      });
    }
    const row: SppTableCell[] = [];
    for (let c = 0; c < cols.length; c += 1) {
      const cell = rawRow[c];
      if (cell === undefined || cell === null) {
        row.push(null);
      } else if (typeof cell === 'string') {
        row.push(truncateString(cell, maxStringLength));
      } else if (typeof cell === 'number') {
        if (Number.isFinite(cell)) row.push(cell);
        else {
          pushWarning(warnings, {
            path: `${rowPath}[${c}]`,
            code: 'invalid_cell',
            message: 'table cell number must be finite.',
          });
          row.push(null);
        }
      } else if (typeof cell === 'boolean') {
        row.push(cell);
      } else {
        pushWarning(warnings, {
          path: `${rowPath}[${c}]`,
          code: 'invalid_cell',
          message: 'table cell must be string, finite number, boolean, or null.',
        });
        row.push(null);
      }
    }
    rows.push(row);
  }
  const table: SppTableBlock = {type: 'table', cols, rows};
  if (roomCol !== undefined) table.roomCol = roomCol;
  return table;
}

function parseTextBlock(
  block: Record<string, unknown>,
  path: string,
  warnings: SppValidationIssue[],
  maxTextLength: number,
  maxStringLength: number,
  stats: {skippedUnknownProps: number},
): SppTextBlock | null {
  stats.skippedUnknownProps += countUnknownProps(block, TEXT_BLOCK_KEYS, path, warnings);
  if (!isNonEmptyString(block.text)) {
    pushWarning(warnings, {
      path: `${path}.text`,
      code: 'invalid_text',
      message: 'text block text must be a non-empty string.',
    });
    return null;
  }
  let text = block.text;
  if (text.length > maxTextLength) {
    pushWarning(warnings, {
      path: `${path}.text`,
      code: 'text_truncated',
      message: `text block truncated to ${maxTextLength} characters.`,
    });
    text = text.slice(0, maxTextLength);
  }
  const result: SppTextBlock = {type: 'text', text};
  if (block.tone !== undefined) {
    if (isValidTone(block.tone)) result.tone = block.tone;
    else {
      pushWarning(warnings, {
        path: `${path}.tone`,
        code: 'invalid_tone',
        message: 'Expected tone to be info | ok | warn | err.',
      });
    }
  }
  if (block.room !== undefined) {
    if (isNonEmptyString(block.room)) result.room = truncateString(block.room.trim(), maxStringLength);
    else {
      pushWarning(warnings, {
        path: `${path}.room`,
        code: 'invalid_room',
        message: 'Expected room to be a non-empty string.',
      });
    }
  }
  return result;
}

function parseBlock(
  rawBlock: unknown,
  path: string,
  warnings: SppValidationIssue[],
  options: {
    maxStatItems: number;
    maxListItems: number;
    maxTableRows: number;
    maxTableCols: number;
    maxTextLength: number;
    maxStringLength: number;
  },
  stats: {skippedUnknownBlocks: number; skippedUnknownProps: number},
): SppBlock | null {
  if (!isPlainObject(rawBlock)) {
    pushWarning(warnings, {path, code: 'invalid_type', message: 'Expected block to be an object.'});
    return null;
  }
  if (!isNonEmptyString(rawBlock.type)) {
    pushWarning(warnings, {
      path: `${path}.type`,
      code: 'missing_block_type',
      message: 'Block requires a non-empty string type.',
    });
    return null;
  }
  switch (rawBlock.type) {
    case 'stat':
      return parseStatBlock(
        rawBlock,
        path,
        warnings,
        options.maxStatItems,
        options.maxStringLength,
        stats,
      );
    case 'bar':
      return parseBarBlock(rawBlock, path, warnings, options.maxStringLength, stats);
    case 'list':
      return parseListBlock(
        rawBlock,
        path,
        warnings,
        options.maxListItems,
        options.maxStringLength,
        stats,
      );
    case 'table':
      return parseTableBlock(
        rawBlock,
        path,
        warnings,
        options.maxTableRows,
        options.maxTableCols,
        options.maxStringLength,
        stats,
      );
    case 'text':
      return parseTextBlock(
        rawBlock,
        path,
        warnings,
        options.maxTextLength,
        options.maxStringLength,
        stats,
      );
    default:
      stats.skippedUnknownBlocks += 1;
      pushWarning(warnings, {
        path: `${path}.type`,
        code: 'unknown_block_type',
        message: `Unknown block type "${rawBlock.type}" skipped for forward compatibility.`,
      });
      return null;
  }
}

/**
 * Parses raw RawMemory segment data using SPP v1 forward-compatible runtime rules.
 * Never throws; returns a structured status for precise diagnostics.
 */
export function parseSppSegmentData(
  raw: string | null | undefined,
  options: SppParseOptions = {},
): SppParseResult {
  const maxChars = clampPositiveInt(options.maxChars, SPP_HARD_LIMIT_CHARS);
  const softLimitChars = clampPositiveInt(options.softLimitChars, SPP_SOFT_LIMIT_CHARS);
  const alertsLimit = clampPositiveInt(options.alertsLimit, SPP_ALERTS_SOFT_LIMIT);
  const cardsLimit = clampPositiveInt(options.cardsLimit, SPP_CARDS_SOFT_LIMIT);
  const maxTableRows = clampPositiveInt(options.maxTableRows, SPP_MAX_TABLE_ROWS);
  const maxTableCols = clampPositiveInt(options.maxTableCols, SPP_MAX_TABLE_COLS);
  const maxTextLength = clampPositiveInt(options.maxTextLength, SPP_MAX_TEXT_LENGTH);
  const maxStringLength = clampPositiveInt(options.maxStringLength, SPP_MAX_STRING_LENGTH);
  const maxStatItems = clampPositiveInt(options.maxStatItems, SPP_MAX_STAT_ITEMS);
  const maxListItems = clampPositiveInt(options.maxListItems, SPP_MAX_LIST_ITEMS);
  const maxBlocksPerCard = clampPositiveInt(options.maxBlocksPerCard, SPP_MAX_BLOCKS_PER_CARD);

  const warnings: SppValidationIssue[] = [];
  const errors: SppValidationIssue[] = [];

  if (raw === null || raw === undefined) {
    return makeFailure('empty', errors, warnings, 0, 0);
  }
  const text = typeof raw === 'string' ? raw : '';
  if (!text || text.trim() === '') {
    return makeFailure('empty', errors, warnings, text.length, estimateSppUtf8Bytes(text));
  }
  const chars = text.length;
  const bytes = estimateSppUtf8Bytes(text);
  if (chars > maxChars) {
    errors.push({
      path: '$',
      code: 'too_large',
      message: `Payload size (${chars} chars) exceeds hard limit (${maxChars}).`,
    });
    return makeFailure('too_large', errors, warnings, chars, bytes);
  }
  if (chars > softLimitChars) {
    pushWarning(warnings, {
      path: '$',
      code: 'payload_soft_limit',
      message: `Payload size (${chars} chars) exceeds recommended soft limit (${softLimitChars}).`,
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error: any) {
    errors.push({
      path: '$',
      code: 'invalid_json',
      message: error?.message ? String(error.message) : 'Payload is not valid JSON.',
    });
    return makeFailure('invalid_json', errors, warnings, chars, bytes);
  }

  if (!isPlainObject(parsed)) {
    errors.push({
      path: '$',
      code: 'not_spp',
      message: 'SPP payload must be a JSON object.',
    });
    return makeFailure('not_spp', errors, warnings, chars, bytes);
  }

  if (!Object.hasOwn(parsed, 'v')) {
    errors.push({
      path: '$.v',
      code: 'not_spp',
      message: 'Missing SPP version field "v".',
    });
    return makeFailure('not_spp', errors, warnings, chars, bytes);
  }

  if (parsed.v !== SPP_VERSION) {
    errors.push({
      path: '$.v',
      code: 'unsupported_version',
      message: `Unsupported SPP major version ${JSON.stringify(parsed.v)} (expected 1).`,
    });
    return makeFailure('unsupported_version', errors, warnings, chars, bytes);
  }

  const rawTick = parsed.t;
  if (typeof rawTick !== 'number' || !Number.isInteger(rawTick) || rawTick < 0) {
    errors.push({
      path: '$.t',
      code: 'invalid_tick',
      message: 'SPP payload requires a non-negative integer "t" tick.',
    });
    return makeFailure('invalid_payload', errors, warnings, chars, bytes);
  }

  const stats = {skippedUnknownBlocks: 0, skippedUnknownProps: 0};
  stats.skippedUnknownProps += countUnknownProps(parsed, ENVELOPE_KEYS, '$', warnings);

  // sys
  let sys: SppSys | undefined;
  if (parsed.sys !== undefined) {
    if (!isPlainObject(parsed.sys)) {
      pushWarning(warnings, {path: '$.sys', code: 'invalid_type', message: 'Expected sys to be an object.'});
    } else {
      stats.skippedUnknownProps += countUnknownProps(parsed.sys, SYS_KEY_SET, '$.sys', warnings);
      const nextSys: SppSys = {};
      for (const field of SYS_KEYS) {
        if (parsed.sys[field] === undefined) continue;
        const value = parsed.sys[field];
        if (isFiniteNumber(value) && value >= 0) {
          nextSys[field] = value;
        } else {
          pushWarning(warnings, {
            path: `$.sys.${field}`,
            code: 'invalid_sys_metric',
            message: `Expected sys.${field} to be a non-negative finite number.`,
          });
        }
      }
      if (Object.keys(nextSys).length > 0) sys = nextSys;
    }
  }

  // alerts
  let alerts: SppAlert[] | undefined;
  if (parsed.alerts !== undefined) {
    if (!Array.isArray(parsed.alerts)) {
      pushWarning(warnings, {
        path: '$.alerts',
        code: 'invalid_type',
        message: 'Expected alerts to be an array.',
      });
    } else {
      const rawAlerts = parsed.alerts;
      if (rawAlerts.length > alertsLimit) {
        pushWarning(warnings, {
          path: '$.alerts',
          code: 'alerts_truncated',
          message: `Alert count (${rawAlerts.length}) truncated to ${alertsLimit}.`,
        });
      }
      const nextAlerts: SppAlert[] = [];
      const limit = Math.min(rawAlerts.length, alertsLimit);
      for (let i = 0; i < limit; i += 1) {
        const rawAlert = rawAlerts[i];
        const alertPath = `$.alerts[${i}]`;
        if (!isPlainObject(rawAlert)) {
          pushWarning(warnings, {path: alertPath, code: 'invalid_type', message: 'Expected alert object.'});
          continue;
        }
        stats.skippedUnknownProps += countUnknownProps(rawAlert, ALERT_KEYS, alertPath, warnings);
        if (!isValidTone(rawAlert.tone)) {
          pushWarning(warnings, {
            path: `${alertPath}.tone`,
            code: 'invalid_tone',
            message: 'Alert tone must be one of info | ok | warn | err.',
          });
          continue;
        }
        if (!isNonEmptyString(rawAlert.text)) {
          pushWarning(warnings, {
            path: `${alertPath}.text`,
            code: 'invalid_text',
            message: 'Alert text must be a non-empty string.',
          });
          continue;
        }
        const alert: SppAlert = {
          tone: rawAlert.tone,
          text: truncateString(rawAlert.text, maxTextLength),
        };
        if (rawAlert.room !== undefined) {
          if (isNonEmptyString(rawAlert.room)) {
            alert.room = truncateString(rawAlert.room.trim(), maxStringLength);
          } else {
            pushWarning(warnings, {
              path: `${alertPath}.room`,
              code: 'invalid_room',
              message: 'Expected room to be a non-empty string.',
            });
          }
        }
        nextAlerts.push(alert);
      }
      alerts = nextAlerts;
    }
  }

  // cards
  let cards: SppCard[] | undefined;
  if (parsed.cards !== undefined) {
    if (!Array.isArray(parsed.cards)) {
      pushWarning(warnings, {
        path: '$.cards',
        code: 'invalid_type',
        message: 'Expected cards to be an array.',
      });
    } else {
      const rawCards = parsed.cards;
      if (rawCards.length > cardsLimit) {
        pushWarning(warnings, {
          path: '$.cards',
          code: 'cards_truncated',
          message: `Card count (${rawCards.length}) truncated to ${cardsLimit}.`,
        });
      }
      const nextCards: SppCard[] = [];
      const cardLimit = Math.min(rawCards.length, cardsLimit);
      for (let i = 0; i < cardLimit; i += 1) {
        const rawCard = rawCards[i];
        const cardPath = `$.cards[${i}]`;
        if (!isPlainObject(rawCard)) {
          pushWarning(warnings, {path: cardPath, code: 'invalid_type', message: 'Expected card object.'});
          continue;
        }
        stats.skippedUnknownProps += countUnknownProps(rawCard, CARD_KEYS, cardPath, warnings);
        if (!isNonEmptyString(rawCard.title)) {
          pushWarning(warnings, {
            path: `${cardPath}.title`,
            code: 'invalid_title',
            message: 'Card title must be a non-empty string.',
          });
          continue;
        }
        if (!Array.isArray(rawCard.blocks)) {
          pushWarning(warnings, {
            path: `${cardPath}.blocks`,
            code: 'invalid_blocks',
            message: 'Card blocks must be an array.',
          });
          continue;
        }
        const card: SppCard = {
          title: truncateString(rawCard.title, maxStringLength),
          blocks: [],
        };
        if (rawCard.id !== undefined) {
          if (isNonEmptyString(rawCard.id)) card.id = truncateString(rawCard.id, maxStringLength);
          else {
            pushWarning(warnings, {
              path: `${cardPath}.id`,
              code: 'invalid_id',
              message: 'Card id must be a non-empty string when present.',
            });
          }
        }
        if (rawCard.badge !== undefined) {
          if (typeof rawCard.badge === 'string') {
            card.badge = truncateString(rawCard.badge, maxStringLength);
          } else {
            pushWarning(warnings, {
              path: `${cardPath}.badge`,
              code: 'invalid_type',
              message: 'Card badge must be a string.',
            });
          }
        }
        if (rawCard.tone !== undefined) {
          if (isValidTone(rawCard.tone)) card.tone = rawCard.tone;
          else {
            pushWarning(warnings, {
              path: `${cardPath}.tone`,
              code: 'invalid_tone',
              message: 'Expected tone to be info | ok | warn | err.',
            });
          }
        }
        if (rawCard.scope !== undefined) {
          if (isValidScope(rawCard.scope)) card.scope = rawCard.scope;
          else {
            pushWarning(warnings, {
              path: `${cardPath}.scope`,
              code: 'invalid_scope',
              message: 'Expected scope to be shard | account.',
            });
          }
        }
        const rawBlocks = rawCard.blocks;
        if (rawBlocks.length > maxBlocksPerCard) {
          pushWarning(warnings, {
            path: `${cardPath}.blocks`,
            code: 'blocks_truncated',
            message: `Card block count truncated to ${maxBlocksPerCard}.`,
          });
        }
        const blockLimit = Math.min(rawBlocks.length, maxBlocksPerCard);
        for (let b = 0; b < blockLimit; b += 1) {
          const parsedBlock = parseBlock(
            rawBlocks[b],
            `${cardPath}.blocks[${b}]`,
            warnings,
            {
              maxStatItems,
              maxListItems,
              maxTableRows,
              maxTableCols,
              maxTextLength,
              maxStringLength,
            },
            stats,
          );
          if (parsedBlock) card.blocks.push(parsedBlock);
        }
        // Keep the card even when all its blocks were skipped (forward compatibility).
        nextCards.push(card);
      }
      cards = nextCards;
    }
  }

  const payload: SppPayload = {v: SPP_VERSION, t: rawTick};
  if (sys) payload.sys = sys;
  if (alerts !== undefined) payload.alerts = alerts;
  if (cards !== undefined) payload.cards = cards;

  return {
    status: 'ok',
    payload,
    errors,
    warnings,
    chars,
    bytes,
    skippedUnknownBlocks: stats.skippedUnknownBlocks,
    skippedUnknownProps: stats.skippedUnknownProps,
  };
}

function fillDemoShard(template: string, shard: string): string {
  return template.replace(/\{\{\s*shard\s*\}\}/g, shard);
}

/**
 * Builds a complete built-in SPP v1 demo snapshot (used by Demo Mode with zero
 * network requests). Covers `sys`, `alerts` and all 5 block primitives.
 * Defaults to English to keep existing callers and tests stable.
 */
export function createDemoSppPayload(
  shardInput?: string,
  currentTick?: number,
  locale: 'zh-Hans' | 'en' = 'en',
): SppPayload {
  const shard = typeof shardInput === 'string' && shardInput.trim() ? shardInput.trim() : 'shard0';
  const tick =
    typeof currentTick === 'number' && Number.isFinite(currentTick) && currentTick >= 0
      ? Math.floor(currentTick)
      : 48_291_500;
  const copy = locale === 'zh-Hans' ? zhHansSpp.demo : enSpp.demo;
  return {
    v: 1,
    t: tick,
    sys: {
      cpu: 18.4,
      limit: 40,
      bucket: 8_920,
      gcl: 14.37,
      gpl: 4.12,
    },
    alerts: [
      {tone: 'err', text: copy.alertHostile, room: 'W1N1'},
      {tone: 'warn', text: copy.alertEnergyLow, room: 'W2N1'},
      {tone: 'info', text: fillDemoShard(copy.alertInfo, shard)},
    ],
    cards: [
      {
        id: 'empire-kpi',
        title: copy.empireTitle,
        badge: shard,
        tone: 'ok',
        blocks: [
          {
            type: 'stat',
            items: [
              {label: copy.energyNet, value: '+164', delta: '+8%', tone: 'ok'},
              {label: copy.creepTotal, value: 42, delta: '-1', tone: 'info'},
              {label: copy.credits, value: '2.48M', tone: 'info'},
            ],
          },
          {
            type: 'bar',
            label: copy.cpuBucket,
            value: 8_920,
            max: 10_000,
            text: '8,920 / 10,000',
            tone: 'ok',
          },
          {
            type: 'bar',
            label: copy.storageRoom,
            value: 640_000,
            max: 1_000_000,
            tone: 'info',
            room: 'W1N1',
          },
        ],
      },
      {
        id: 'room-table',
        title: copy.ownedRoomsTitle,
        badge: copy.roomsBadge,
        blocks: [
          {
            type: 'table',
            cols: [copy.colRoom, copy.colRcl, copy.colStorage, copy.colSpawn, copy.colSafe],
            rows: [
              ['W1N1', 8, 640_000, '2/3', false],
              ['W2N1', 7, 118_000, '1/3', true],
              ['W2N2', 6, 305_000, '0/2', true],
            ],
            roomCol: 0,
          },
        ],
      },
      {
        id: 'logistics-notes',
        title: copy.logisticsTitle,
        tone: 'warn',
        blocks: [
          {
            type: 'list',
            items: [
              {label: copy.terminalQueue, value: copy.terminalQueueValue, tone: 'info', room: 'W1N1'},
              {label: copy.labReaction, value: copy.labReactionValue, tone: 'ok', room: 'W2N2'},
              {label: copy.remoteHarvest, value: copy.remoteHarvestValue, tone: 'warn', room: 'W3N1'},
            ],
          },
          {
            type: 'text',
            text: copy.logisticsText,
            tone: 'warn',
            room: 'W3N1',
          },
        ],
      },
    ],
  };
}

/**
 * Builds per-Shard raw SPP v1 segment JSON strings for Demo Mode:
 * - `shard0` / `shard1` / `shard2` return differentiated valid SPP v1 snapshots covering
 *   `scope: 'account'`, `agg` + `fmt` (`compact` & direct `percent`), lossless string/non-agg
 *   comparison, shared-column tables with duplicate room names across Shards (`W1N1`),
 *   single-Shard exclusive cards, and severity-varied alerts.
 * - `shard3` returns `null` (empty segment) to exercise pure-payload Shard admission.
 */
export function createDemoSppSegmentRaw(
  shardInput?: string,
  currentTick?: number,
  locale: 'zh-Hans' | 'en' = 'en',
): string | null {
  const shard = typeof shardInput === 'string' && shardInput.trim() ? shardInput.trim() : 'shard0';
  const tick =
    typeof currentTick === 'number' && Number.isFinite(currentTick) && currentTick >= 0
      ? Math.floor(currentTick)
      : 48_291_500;
  const copy = locale === 'zh-Hans' ? zhHansSpp.demo : enSpp.demo;

  if (shard === 'shard3') {
    return null;
  }

  if (shard === 'shard0') {
    const payload: SppPayload = {
      v: 1,
      t: tick,
      sys: {
        cpu: 18.4,
        limit: 40,
        bucket: 8_920,
        gcl: 14.37,
        gpl: 4.12,
      },
      alerts: [
        {tone: 'err', text: copy.alertHostile, room: 'W1N1'},
        {tone: 'warn', text: copy.alertEnergyLow, room: 'W2N1'},
        {tone: 'info', text: fillDemoShard(copy.alertInfo, shard)},
      ],
      cards: [
        {
          id: 'account-assets',
          title: copy.accountCardTitle,
          scope: 'account',
          tone: 'info',
          blocks: [
            {
              type: 'list',
              items: [
                {
                  label: copy.credits,
                  value: 2_480_000,
                  tone: 'info',
                  scope: 'account',
                  fmt: 'compact',
                },
                {
                  label: copy.pixelLabel,
                  value: 1_420,
                  tone: 'ok',
                  scope: 'account',
                  fmt: 'number',
                },
              ],
            },
          ],
        },
        {
          id: 'empire-kpi',
          title: copy.empireTitle,
          tone: 'ok',
          blocks: [
            {
              type: 'stat',
              items: [
                {label: copy.energyNet, value: '+164', delta: '+8%', tone: 'ok'},
                {label: copy.creepTotal, value: 42, delta: '-1', tone: 'info', agg: 'sum'},
                {
                  label: copy.storedEnergyTotal,
                  value: 1_063_000,
                  tone: 'info',
                  agg: 'sum',
                  fmt: 'compact',
                },
                {
                  label: copy.storageFill,
                  value: 64.5,
                  tone: 'ok',
                  agg: 'avg',
                  fmt: 'percent',
                },
              ],
            },
            {
              type: 'bar',
              label: copy.storageRoom,
              value: 640_000,
              max: 1_000_000,
              tone: 'info',
              room: 'W1N1',
            },
          ],
        },
        {
          id: 'room-table',
          title: copy.ownedRoomsTitle,
          blocks: [
            {
              type: 'table',
              cols: [copy.colRoom, copy.colRcl, copy.colStorage, copy.colSpawn, copy.colSafe],
              rows: [
                ['W1N1', 8, 640_000, '2/3', false],
                ['W2N1', 7, 118_000, '1/3', true],
              ],
              roomCol: 0,
            },
          ],
        },
        {
          id: 'logistics-notes',
          title: copy.logisticsTitle,
          tone: 'warn',
          blocks: [
            {
              type: 'list',
              items: [
                {label: copy.terminalQueue, value: 3, tone: 'info', room: 'W1N1', agg: 'sum'},
                {label: copy.labReaction, value: copy.labReactionValue, tone: 'ok', room: 'W2N1'},
              ],
            },
            {
              type: 'text',
              text: copy.logisticsText,
              tone: 'warn',
              room: 'W3N1',
            },
          ],
        },
      ],
    };
    return JSON.stringify(payload);
  }

  if (shard === 'shard1') {
    const payload: SppPayload = {
      v: 1,
      t: tick + 2,
      sys: {
        cpu: 24.6,
        limit: 60,
        bucket: 9_610,
        gcl: 14.38,
        gpl: 4.12,
      },
      alerts: [
        {tone: 'warn', text: copy.alertShard1Warn, room: 'E23S11'},
        {tone: 'ok', text: copy.alertShard1Ok},
      ],
      cards: [
        {
          id: 'account-assets',
          title: copy.accountCardTitle,
          scope: 'account',
          tone: 'info',
          blocks: [
            {
              type: 'list',
              items: [
                {
                  label: copy.credits,
                  value: 2_485_000,
                  tone: 'info',
                  scope: 'account',
                  fmt: 'compact',
                },
                {
                  label: copy.pixelLabel,
                  value: 1_425,
                  tone: 'ok',
                  scope: 'account',
                  fmt: 'number',
                },
              ],
            },
          ],
        },
        {
          id: 'empire-kpi',
          title: copy.empireTitle,
          tone: 'ok',
          blocks: [
            {
              type: 'stat',
              items: [
                {label: copy.energyNet, value: '+210', delta: '+12%', tone: 'ok', room: 'E23S11'},
                {label: copy.creepTotal, value: 58, delta: '+2', tone: 'info', agg: 'sum'},
                {
                  label: copy.storedEnergyTotal,
                  value: 1_230_000,
                  tone: 'info',
                  agg: 'sum',
                  fmt: 'compact',
                },
                {
                  label: copy.storageFill,
                  value: 72.5,
                  tone: 'ok',
                  agg: 'avg',
                  fmt: 'percent',
                },
              ],
            },
            {
              type: 'bar',
              label: copy.storageRoomShard1,
              value: 810_000,
              max: 1_000_000,
              tone: 'ok',
              room: 'E23S11',
            },
          ],
        },
        {
          id: 'room-table',
          title: copy.ownedRoomsTitle,
          blocks: [
            {
              type: 'table',
              cols: [copy.colRoom, copy.colRcl, copy.colStorage, copy.colSpawn, copy.colSafe],
              rows: [
                ['W1N1', 7, 420_000, '1/3', true],
                ['E23S11', 8, 810_000, '3/3', true],
              ],
              roomCol: 0,
            },
          ],
        },
        {
          id: 'logistics-notes',
          title: copy.logisticsTitle,
          tone: 'ok',
          blocks: [
            {
              type: 'list',
              items: [
                {label: copy.terminalQueue, value: 2, tone: 'info', room: 'E23S11', agg: 'sum'},
                {label: copy.labReaction, value: 'XUHO2', tone: 'ok', room: 'E23S11'},
              ],
            },
            {
              type: 'text',
              text: copy.logisticsTextShard1,
              tone: 'ok',
              room: 'E23S11',
            },
          ],
        },
      ],
    };
    return JSON.stringify(payload);
  }

  if (shard === 'shard2') {
    const payload: SppPayload = {
      v: 1,
      t: tick - 1,
      sys: {
        cpu: 11.2,
        limit: 30,
        bucket: 10_000,
        gcl: 14.36,
        gpl: 4.12,
      },
      alerts: [{tone: 'warn', text: copy.alertShard2Warn, room: 'W8S4'}],
      cards: [
        {
          id: 'empire-kpi',
          title: copy.empireTitle,
          tone: 'info',
          blocks: [
            {
              type: 'stat',
              items: [
                {label: copy.energyNet, value: '+88', tone: 'info', room: 'W8S4'},
                {label: copy.creepTotal, value: 19, tone: 'info', agg: 'sum'},
                {
                  label: copy.storedEnergyTotal,
                  value: 205_000,
                  tone: 'info',
                  agg: 'sum',
                  fmt: 'compact',
                },
                {
                  label: copy.storageFill,
                  value: 68.5,
                  tone: 'ok',
                  agg: 'avg',
                  fmt: 'percent',
                },
              ],
            },
          ],
        },
        {
          id: 'room-table',
          title: copy.ownedRoomsTitle,
          blocks: [
            {
              type: 'table',
              cols: [copy.colRoom, copy.colRcl, copy.colStorage, copy.colSpawn, copy.colSafe],
              rows: [['W8S4', 6, 205_000, '1/2', true]],
              roomCol: 0,
            },
          ],
        },
        {
          id: 'power-ops',
          title: copy.powerHarvestTitle,
          tone: 'info',
          blocks: [
            {
              type: 'list',
              items: [
                {
                  label: copy.powerMined,
                  value: 1_250_000,
                  tone: 'info',
                  room: 'W8S4',
                  fmt: 'compact',
                },
                {
                  label: copy.opsStored,
                  value: 48_500,
                  tone: 'ok',
                  room: 'W8S4',
                  fmt: 'number',
                },
              ],
            },
          ],
        },
      ],
    };
    return JSON.stringify(payload);
  }

  return JSON.stringify(createDemoSppPayload(shard, tick, locale));
}
