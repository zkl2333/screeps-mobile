import {resources as glossaryResources} from 'screeps-glossary';
import {parseRoomName as parseRoomCoords} from './world-coords.ts';
import {isValidRoomName} from './screeps-routing.ts';
import type {RoomTerminalSummary} from './overview.ts';
import {
  formatCompactMagnitude,
  resolveCompactNumberStyle,
  type CompactNumberStylePreference,
} from './format.ts';
import {
  en,
  getActiveLocale,
  getIntlLocale,
  t,
  tDynamic,
  type SupportedLocale,
} from './i18n/index.ts';
import type {
  ScreepsMarketOrderIndexItem,
  ScreepsMarketOrderRaw,
  ScreepsMarketOrdersIndexResponse,
  ScreepsMarketOrdersResponse,
  ScreepsMarketStatsResponse,
  ScreepsMoneyHistoryItemRaw,
  ScreepsMoneyHistoryResponse,
  ScreepsMyMarketOrdersResponse,
} from './screeps-api.ts';
import {buildChartPaths, type ChartPaths} from './stats-chart.ts';

export type MarketResourceCategory = 'all' | 'base' | 'compound' | 'commodity' | 'account';
export type MarketResourceGroup = Exclude<MarketResourceCategory, 'all'>;

export interface MarketResourceInfo {
  code: string;
  name: string;
  shortName: string;
  category: MarketResourceGroup;
  isAccountItem: boolean;
}

export interface MarketResourceVisualBadge {
  symbol: string;
  tint: string;
  softBg: string;
  tierLabel: string;
}

export type MarketIndexSource = 'mmo' | 'pserver' | 'count' | 'none';

export interface MarketResourceIndexItem extends MarketResourceInfo {
  orderCount: number;
  indexSource: MarketIndexSource;
  volume14d: number | null;
  avgPrice: number | null;
  stddevPrice: number | null;
  buyingCount: number | null;
  sellingCount: number | null;
  shard: string;
}

export interface MarketOrderEntry {
  id: string;
  type: 'buy' | 'sell';
  resourceType: string;
  price: number;
  amount: number;
  remainingAmount: number;
  totalAmount: number;
  roomName: string | null;
  isNpc: boolean;
  shard: string;
  active: boolean;
  created: number | null;
  createdTimestamp: number | null;
}

export interface MarketOrderBookSummary {
  resourceType: string;
  shard: string;
  sellOrders: MarketOrderEntry[];
  buyOrders: MarketOrderEntry[];
  bestSell: number | null;
  bestBuy: number | null;
  spread: number | null;
  spreadPercent: number | null;
  totalSellVolume: number;
  totalBuyVolume: number;
}

export interface MyMarketOrderGroup {
  shard: string;
  orders: MarketOrderEntry[];
}

export interface MarketPricePoint {
  date: string;
  endTime: number;
  avgPrice: number;
  stddevPrice: number;
  volume: number;
  transactions: number;
}

export interface NormalizedMarketHistory {
  resourceType: string;
  shard: string;
  points: MarketPricePoint[];
  latestPrice: number | null;
  prevPrice: number | null;
  changePercent: number | null;
  periodChangePercent: number | null;
  highPrice: number;
  lowPrice: number;
  totalVolume: number;
}

export type MoneyHistoryFeeKind = 'create' | 'extend' | 'change_price' | 'refund';

export interface MoneyHistoryEntry {
  id: string;
  date: string;
  timestamp: number;
  tick: number | null;
  type: string;
  typeLabel: string;
  change: number;
  balance: number;
  direction: 'in' | 'out' | 'neutral';
  formattedChange: string;
  formattedBalance: string;
  detail: string | null;
  shard: string | null;
  resourceType: string | null;
  amount: number | null;
  price: number | null;
  oldPrice: number | null;
  roomName: string | null;
  targetRoomName: string | null;
  owner: string | null;
  dealer: string | null;
  npc: boolean;
  orderId: string | null;
  feeKind: MoneyHistoryFeeKind | null;
  orderSide: 'buy' | 'sell' | null;
}

const MARKET_CATEGORY_VALUES: readonly MarketResourceCategory[] = [
  'all',
  'base',
  'compound',
  'commodity',
  'account',
] as const;

export function getMarketCategoryOptions(
  locale?: SupportedLocale,
): Array<{value: MarketResourceCategory; label: string}> {
  const opts = locale ? {lng: locale} : undefined;
  return MARKET_CATEGORY_VALUES.map(value => ({
    value,
    label: tDynamic(`market.categories.${value}`, opts),
  }));
}

export const MARKET_CATEGORY_OPTIONS: ReadonlyArray<{value: MarketResourceCategory; label: string}> =
  MARKET_CATEGORY_VALUES.map(value => ({
    value,
    get label() {
      return tDynamic(`market.categories.${value}`);
    },
  }));

export const OFFICIAL_ACCOUNT_CATALOG: readonly string[] = [
  'cpuUnlock',
  'pixel',
  'accessKey',
];

export const OFFICIAL_BASE_CATALOG: readonly string[] = [
  'energy',
  'power',
  'ops',
  'H',
  'O',
  'U',
  'L',
  'K',
  'Z',
  'X',
  'G',
];

export const OFFICIAL_COMMODITY_CATALOG: readonly string[] = [
  // 沉积物
  'metal',
  'biomass',
  'silicon',
  'mist',
  // 压缩资源
  'battery',
  'utrium_bar',
  'lemergium_bar',
  'zynthium_bar',
  'keanium_bar',
  'ghodium_melt',
  'oxidant',
  'reductant',
  'purifier',
  // 中性商品
  'composite',
  'crystal',
  'liquid',
  // 金属链
  'alloy',
  'tube',
  'fixtures',
  'frame',
  'hydraulics',
  'machine',
  // 生物链
  'cell',
  'phlegm',
  'tissue',
  'muscle',
  'organoid',
  'organism',
  // 硅链
  'wire',
  'switch',
  'transistor',
  'microchip',
  'circuit',
  'device',
  // 雾链
  'condensate',
  'concentrate',
  'extract',
  'spirit',
  'emanation',
  'essence',
];

export const OFFICIAL_COMPOUND_CATALOG: readonly string[] = [
  // 基础合剂
  'OH',
  'ZK',
  'UL',
  // 强化化合物
  'UH',
  'UH2O',
  'XUH2O',
  'UO',
  'UHO2',
  'XUHO2',
  'KH',
  'KH2O',
  'XKH2O',
  'KO',
  'KHO2',
  'XKHO2',
  'LH',
  'LH2O',
  'XLH2O',
  'LO',
  'LHO2',
  'XLHO2',
  'ZH',
  'ZH2O',
  'XZH2O',
  'ZO',
  'ZHO2',
  'XZHO2',
  'GH',
  'GH2O',
  'XGH2O',
  'GO',
  'GHO2',
  'XGHO2',
];

const ACCOUNT_RESOURCES = new Set([...OFFICIAL_ACCOUNT_CATALOG, 'token']);

const BASE_RESOURCES = new Set(OFFICIAL_BASE_CATALOG);

const KNOWN_RESOURCE_LABEL_CODES = new Set<string>(Object.keys(glossaryResources));
const KNOWN_MONEY_TYPE_KEYS = new Set<string>(Object.keys(en.market.moneyTypes));

const marketNumberFormatters = new Map<SupportedLocale, Intl.NumberFormat>();

function getMarketNumberFormatter(locale?: SupportedLocale): Intl.NumberFormat {
  const active = locale ?? getActiveLocale();
  let fmt = marketNumberFormatters.get(active);
  if (!fmt) {
    fmt = new Intl.NumberFormat(getIntlLocale(active), {minimumFractionDigits: 0, maximumFractionDigits: 3});
    marketNumberFormatters.set(active, fmt);
  }
  return fmt;
}

const POPULAR_PRIORITY = [
  'energy',
  'pixel',
  'cpuUnlock',
  'accessKey',
  'token',
  'power',
  'ops',
  'H',
  'O',
  'U',
  'L',
  'K',
  'Z',
  'X',
  'G',
  'XUH2O',
  'XUHO2',
  'XKH2O',
  'XKHO2',
  'XLH2O',
  'XLHO2',
  'XZH2O',
  'XZHO2',
  'XGH2O',
  'XGHO2',
];

const COMMODITY_RESOURCES = new Set(OFFICIAL_COMMODITY_CATALOG);

const NPC_MARKET_ROOM_RE = /^[WE](?:0|[1-9]\d*0)[NS](?:0|[1-9]\d*0)$/;
const DIRTY_ROOM_NAME_PLACEHOLDER_RE = /^(?:undefined|null|nan)$/i;

export function sanitizeMarketRoomName(
  rawRoomName: unknown,
  resourceType?: string | null,
): string | null {
  if (typeof resourceType === 'string' && isAccountMarketResource(resourceType)) {
    return null;
  }
  if (typeof rawRoomName !== 'string') {
    return null;
  }
  const trimmed = rawRoomName.trim();
  if (!trimmed || DIRTY_ROOM_NAME_PLACEHOLDER_RE.test(trimmed)) {
    return null;
  }
  const normalized = trimmed.toUpperCase();
  return isValidRoomName(normalized) ? normalized : null;
}

export function isSeasonShard(shard: string | null | undefined): boolean {
  return /season/i.test(String(shard ?? ''));
}

export function getOfficialMarketCatalog(shard?: string): string[] {
  return [
    ...OFFICIAL_BASE_CATALOG,
    ...(isSeasonShard(shard) ? [] : OFFICIAL_ACCOUNT_CATALOG),
    ...OFFICIAL_COMPOUND_CATALOG,
    ...OFFICIAL_COMMODITY_CATALOG,
  ];
}

export function isNpcMarketRoom(roomName: string | null | undefined): boolean {
  if (!roomName) return false;
  const normalized = String(roomName).trim().toUpperCase();
  if (!normalized) return false;
  return NPC_MARKET_ROOM_RE.test(normalized);
}

export function classifyMarketResource(resourceType: string): MarketResourceGroup {
  if (ACCOUNT_RESOURCES.has(resourceType)) return 'account';
  if (BASE_RESOURCES.has(resourceType)) return 'base';
  if (COMMODITY_RESOURCES.has(resourceType) || resourceType.includes('_')) return 'commodity';
  if (/^[ULKZXGOH2]+$/.test(resourceType)) return 'compound';
  return 'commodity';
}

export function getMarketResourceInfo(
  resourceType: string,
  locale?: SupportedLocale,
): MarketResourceInfo {
  const code = String(resourceType || '').trim();
  const category = classifyMarketResource(code);
  const opts = locale ? {lng: locale} : undefined;
  const hasLabel = KNOWN_RESOURCE_LABEL_CODES.has(code);
  return {
    code,
    name: hasLabel ? tDynamic(`market.resources.${code}.name`, opts) : code,
    shortName: hasLabel ? tDynamic(`market.resources.${code}.shortName`, opts) : code,
    category,
    isAccountItem: ACCOUNT_RESOURCES.has(code),
  };
}

/** Whether inline raw resource code should be shown alongside a localized shortName. */
export function shouldShowMarketCodeInline(shortName: string, code: string): boolean {
  const normalize = (value: string): string => value.replace(/[\s_-]+/g, '').toLowerCase();
  const normalizedCode = normalize(code);
  if (!normalizedCode) return false;
  return normalize(shortName) !== normalizedCode;
}

/** Match a market resource against user search across code, active locale labels, and English labels. */
export function matchesMarketResourceSearch(
  resourceType: string,
  query: string,
  locale?: SupportedLocale,
  fallbackName?: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const code = String(resourceType || '').trim();
  const localized = getMarketResourceInfo(code, locale);
  if (
    code.toLowerCase().includes(q) ||
    localized.name.toLowerCase().includes(q) ||
    localized.shortName.toLowerCase().includes(q) ||
    (fallbackName ? fallbackName.toLowerCase().includes(q) : false)
  ) {
    return true;
  }
  const enInfo = getMarketResourceInfo(code, 'en');
  return enInfo.name.toLowerCase().includes(q) || enInfo.shortName.toLowerCase().includes(q);
}

const RESOURCE_BADGE_SYMBOLS: Record<string, string> = {
  energy: 'E',
  power: 'P',
  ops: 'OPS',
  pixel: 'PX',
  cpuUnlock: 'CPU',
  accessKey: 'KEY',
  token: 'TKN',
  battery: 'BAT',
  utrium_bar: 'UB',
  lemergium_bar: 'LB',
  zynthium_bar: 'ZB',
  keanium_bar: 'KB',
  ghodium_melt: 'GM',
  oxidant: 'OX',
  reductant: 'RED',
  purifier: 'PUR',
  composite: 'CMP',
  crystal: 'CRY',
  liquid: 'LIQ',
  metal: 'MTL',
  biomass: 'BIO',
  silicon: 'SIL',
  mist: 'MST',
  wire: 'WIR',
  switch: 'SW',
  transistor: 'TRN',
  microchip: 'CHP',
  circuit: 'CRC',
  device: 'DEV',
  alloy: 'ALY',
  tube: 'TUB',
  fixtures: 'FIX',
  frame: 'FRM',
  hydraulics: 'HYD',
  machine: 'MCH',
  cell: 'CEL',
  phlegm: 'PHL',
  tissue: 'TIS',
  muscle: 'MSC',
  organoid: 'ORG',
  organism: 'OSM',
  condensate: 'CND',
  concentrate: 'CNC',
  extract: 'EXT',
  spirit: 'SPR',
  emanation: 'EMN',
  essence: 'ESS',
};

function resolveBadgeSymbol(code: string): string {
  if (!code) return '?';
  const mapped = RESOURCE_BADGE_SYMBOLS[code];
  if (mapped) return mapped;
  if (/^[A-Za-z0-9]{1,5}$/.test(code)) return code.toUpperCase();
  if (code.includes('_')) {
    const parts = code.split('_').filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0].slice(0, 2)}${parts[1][0]}`.toUpperCase().slice(0, 4);
    }
  }
  const compact = code.replace(/[^a-zA-Z0-9]/g, '');
  return (compact || code).slice(0, 3).toUpperCase();
}

function resolveTierLabel(
  code: string,
  category: MarketResourceGroup,
  locale?: SupportedLocale,
): string {
  const opts = locale ? {lng: locale} : undefined;
  const glossaryCategory = glossaryResources[code]?.category;
  if (category === 'account') return t('market.tiers.account', opts);
  if (code === 'energy') return t('market.tiers.base', opts);
  if (code === 'power' || code === 'ops') return t('market.tiers.power', opts);
  if (glossaryCategory === 'mineral' || BASE_RESOURCES.has(code)) return t('market.tiers.mineral', opts);
  if (category === 'compound') {
    if (code === 'OH' || code === 'ZK' || code === 'UL') return t('market.tiers.intermediary', opts);
    if (code.startsWith('X') && code.length >= 5) return 'T3';
    if (code.length === 4) return 'T2';
    if (code.length === 2) return 'T1';
    return t('market.tiers.compound', opts);
  }
  if (glossaryCategory === 'compressed') return t('market.tiers.compressed', opts);
  if (glossaryCategory === 'deposit') return t('market.tiers.deposit', opts);
  return t('market.tiers.commodity', opts);
}

export function getResourceVisualBadge(
  resourceType: string,
  appearance: 'dark' | 'light' = 'dark',
  locale?: SupportedLocale,
): MarketResourceVisualBadge {
  const code = String(resourceType || '').trim();
  const category = classifyMarketResource(code);
  const symbol = resolveBadgeSymbol(code);
  const tierLabel = resolveTierLabel(code, category, locale);
  const isLight = appearance === 'light';

  if (code === 'energy') {
    return {
      symbol,
      tint: isLight ? '#B45309' : '#F59E0B',
      softBg: isLight ? 'rgba(245, 158, 11, 0.15)' : 'rgba(245, 158, 11, 0.16)',
      tierLabel,
    };
  }
  if (code === 'power') {
    return {
      symbol,
      tint: isLight ? '#DC2626' : '#EF4444',
      softBg: isLight ? 'rgba(239, 68, 68, 0.13)' : 'rgba(239, 68, 68, 0.16)',
      tierLabel,
    };
  }
  if (code === 'ops') {
    return {
      symbol,
      tint: isLight ? '#0891B2' : '#06B6D4',
      softBg: isLight ? 'rgba(6, 182, 212, 0.14)' : 'rgba(6, 182, 212, 0.16)',
      tierLabel,
    };
  }
  if (ACCOUNT_RESOURCES.has(code)) {
    return {
      symbol,
      tint: isLight ? '#4F46E5' : '#6366F1',
      softBg: isLight ? 'rgba(99, 102, 241, 0.13)' : 'rgba(99, 102, 241, 0.18)',
      tierLabel,
    };
  }
  if (code === 'H' || code === 'O' || code === 'OH') {
    return {
      symbol,
      tint: isLight ? '#475569' : '#94A3B8',
      softBg: isLight ? 'rgba(100, 116, 139, 0.13)' : 'rgba(148, 163, 184, 0.16)',
      tierLabel,
    };
  }
  if (category === 'commodity') {
    return {
      symbol,
      tint: isLight ? '#C2410C' : '#EA580C',
      softBg: isLight ? 'rgba(234, 88, 12, 0.12)' : 'rgba(234, 88, 12, 0.17)',
      tierLabel,
    };
  }
  if (code === 'X' || code.startsWith('X')) {
    return {
      symbol,
      tint: isLight ? '#E11D48' : '#F43F5E',
      softBg: isLight ? 'rgba(244, 63, 94, 0.12)' : 'rgba(244, 63, 94, 0.17)',
      tierLabel,
    };
  }
  if (code === 'U' || code.startsWith('U')) {
    return {
      symbol,
      tint: isLight ? '#2563EB' : '#3B82F6',
      softBg: isLight ? 'rgba(59, 130, 246, 0.13)' : 'rgba(59, 130, 246, 0.17)',
      tierLabel,
    };
  }
  if (code === 'L' || code.startsWith('L')) {
    return {
      symbol,
      tint: isLight ? '#059669' : '#10B981',
      softBg: isLight ? 'rgba(16, 185, 129, 0.13)' : 'rgba(16, 185, 129, 0.16)',
      tierLabel,
    };
  }
  if (code === 'K' || code.startsWith('K')) {
    return {
      symbol,
      tint: isLight ? '#9333EA' : '#A855F7',
      softBg: isLight ? 'rgba(168, 85, 247, 0.13)' : 'rgba(168, 85, 247, 0.17)',
      tierLabel,
    };
  }
  if (code === 'Z' || code.startsWith('Z')) {
    return {
      symbol,
      tint: isLight ? '#A16207' : '#EAB308',
      softBg: isLight ? 'rgba(234, 179, 8, 0.15)' : 'rgba(234, 179, 8, 0.16)',
      tierLabel,
    };
  }
  if (code === 'G' || code.startsWith('G')) {
    return {
      symbol,
      tint: isLight ? '#B45309' : '#D4D4D8',
      softBg: isLight ? 'rgba(245, 158, 11, 0.14)' : 'rgba(212, 212, 216, 0.15)',
      tierLabel,
    };
  }

  return {
    symbol,
    tint: isLight ? '#C2410C' : '#EA580C',
    softBg: isLight ? 'rgba(234, 88, 12, 0.12)' : 'rgba(234, 88, 12, 0.17)',
    tierLabel,
  };
}

function toFiniteNonNegative(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

interface MergedIndexRecord {
  orderCount: number;
  indexSource: MarketIndexSource;
  volume14d: number | null;
  avgPrice: number | null;
  stddevPrice: number | null;
  buyingCount: number | null;
  sellingCount: number | null;
}

function createEmptyIndexRecord(): MergedIndexRecord {
  return {
    orderCount: 0,
    indexSource: 'none',
    volume14d: null,
    avgPrice: null,
    stddevPrice: null,
    buyingCount: null,
    sellingCount: null,
  };
}

export function normalizeMarketOrdersIndex(
  payload: ScreepsMarketOrdersIndexResponse | ScreepsMarketOrderIndexItem[] | null | undefined,
  shard: string,
  locale?: SupportedLocale,
): MarketResourceIndexItem[] {
  const rawList = Array.isArray(payload) ? payload : payload?.list ?? [];
  const baseCatalog = getOfficialMarketCatalog(shard);
  const merged = new Map<string, MergedIndexRecord>();

  for (const code of baseCatalog) {
    merged.set(code, createEmptyIndexRecord());
  }

  for (const item of rawList) {
    const code = String(item?.resourceType || item?._id || '').trim();
    if (!code) continue;

    const existing = merged.get(code) ?? createEmptyIndexRecord();
    const rawCount = toFiniteNonNegative(item?.count);
    const avgPrice = toFiniteNonNegative(item?.avgPrice);
    const stddevPrice = toFiniteNonNegative(item?.stddevPrice);
    const buying = toFiniteNonNegative(item?.buying);
    const selling = toFiniteNonNegative(item?.selling);

    const hasMmoFields = avgPrice !== null || stddevPrice !== null;
    const hasPserverFields = !hasMmoFields && (buying !== null || selling !== null);

    if (hasMmoFields) {
      // 官方客户端对同一 _id（如跨片账号物品 pixel/cpuUnlock/accessKey 的重复条目）采用后项覆盖前项。
      const nextVol = rawCount ?? existing.volume14d ?? 0;
      merged.set(code, {
        orderCount: nextVol,
        indexSource: 'mmo',
        volume14d: nextVol,
        avgPrice: avgPrice ?? existing.avgPrice,
        stddevPrice: stddevPrice ?? existing.stddevPrice,
        buyingCount: null,
        sellingCount: null,
      });
    } else if (hasPserverFields) {
      const incomingCount = rawCount ?? (buying ?? 0) + (selling ?? 0);
      const prevCount = existing.indexSource === 'pserver' || existing.indexSource === 'count'
        ? existing.orderCount
        : 0;
      const nextBuying =
        buying !== null ? (existing.buyingCount ?? 0) + buying : existing.buyingCount;
      const nextSelling =
        selling !== null ? (existing.sellingCount ?? 0) + selling : existing.sellingCount;
      if (existing.indexSource === 'mmo') {
        merged.set(code, {
          ...existing,
          buyingCount: nextBuying,
          sellingCount: nextSelling,
        });
      } else {
        merged.set(code, {
          orderCount: prevCount + incomingCount,
          indexSource: 'pserver',
          volume14d: null,
          avgPrice: null,
          stddevPrice: null,
          buyingCount: nextBuying,
          sellingCount: nextSelling,
        });
      }
    } else {
      const incomingCount = rawCount ?? 0;
      if (existing.indexSource === 'mmo') {
        const nextVol = (existing.volume14d ?? 0) + incomingCount;
        merged.set(code, {
          ...existing,
          orderCount: nextVol,
          volume14d: nextVol,
        });
      } else if (existing.indexSource === 'pserver') {
        merged.set(code, {
          ...existing,
          orderCount: existing.orderCount + incomingCount,
        });
      } else {
        merged.set(code, {
          orderCount: existing.orderCount + incomingCount,
          indexSource: 'count',
          volume14d: null,
          avgPrice: null,
          stddevPrice: null,
          buyingCount: null,
          sellingCount: null,
        });
      }
    }
  }

  const priorityIndex = new Map<string, number>(
    POPULAR_PRIORITY.map((code, idx) => [code, idx]),
  );
  const catalogIndex = new Map<string, number>(
    baseCatalog.map((code, idx) => [code, idx]),
  );

  return [...merged.entries()]
    .map(([code, record]) => {
      const info = getMarketResourceInfo(code, locale);
      return {
        ...info,
        orderCount: record.orderCount,
        indexSource: record.indexSource,
        volume14d: record.volume14d,
        avgPrice: record.avgPrice,
        stddevPrice: record.stddevPrice,
        buyingCount: record.buyingCount,
        sellingCount: record.sellingCount,
        shard,
      };
    })
    .sort((a, b) => {
      const aHasData = a.indexSource !== 'none';
      const bHasData = b.indexSource !== 'none';
      if (aHasData !== bHasData) return aHasData ? -1 : 1;

      if (aHasData && bHasData) {
        const pa = priorityIndex.get(a.code);
        const pb = priorityIndex.get(b.code);
        if (pa !== undefined && pb !== undefined) return pa - pb;
        if (pa !== undefined) return -1;
        if (pb !== undefined) return 1;
        if (b.orderCount !== a.orderCount) return b.orderCount - a.orderCount;
      }

      const ca = catalogIndex.get(a.code);
      const cb = catalogIndex.get(b.code);
      if (ca !== undefined && cb !== undefined) return ca - cb;
      if (ca !== undefined) return -1;
      if (cb !== undefined) return 1;
      return a.code.localeCompare(b.code);
    });
}

function normalizeMarketOrder(
  raw: ScreepsMarketOrderRaw,
  fallbackShard: string,
  fallbackResourceType?: string,
): MarketOrderEntry | null {
  const id = String(raw?._id || (raw as {id?: unknown})?.id || '').trim();
  const resourceType = String(raw?.resourceType || fallbackResourceType || '').trim();
  const price = Number(raw?.price);
  if (!id || !resourceType || !Number.isFinite(price) || price < 0) {
    return null;
  }

  const remaining = Math.max(0, Number(raw?.remainingAmount ?? raw?.amount ?? 0) || 0);
  const amount = Math.max(0, Number(raw?.amount ?? remaining) || 0);
  const totalAmount = Math.max(remaining, Number(raw?.totalAmount ?? remaining) || 0);
  const type = raw?.type === 'buy' ? 'buy' : 'sell';
  const roomName = sanitizeMarketRoomName(raw?.roomName, resourceType);

  return {
    id,
    type,
    resourceType,
    price,
    amount,
    remainingAmount: remaining,
    totalAmount,
    roomName,
    isNpc: isNpcMarketRoom(roomName),
    shard: raw?.shard ? String(raw.shard) : fallbackShard,
    active: raw?.active !== false,
    created: Number.isFinite(Number(raw?.created)) ? Number(raw.created) : null,
    createdTimestamp: Number.isFinite(Number(raw?.createdTimestamp)) ? Number(raw.createdTimestamp) : null,
  };
}

export function resolveDefaultOrderBookSide(
  orderBook: Pick<MarketOrderBookSummary, 'sellOrders' | 'buyOrders'> | null | undefined,
): 'sell' | 'buy' {
  if (orderBook && orderBook.sellOrders.length === 0 && orderBook.buyOrders.length > 0) {
    return 'buy';
  }
  return 'sell';
}

export function buildMarketOrderBook(
  payload: ScreepsMarketOrdersResponse | ScreepsMarketOrderRaw[] | null | undefined,
  resourceType: string,
  shard: string,
): MarketOrderBookSummary {
  const rawList = Array.isArray(payload) ? payload : payload?.list ?? [];
  const sellOrders: MarketOrderEntry[] = [];
  const buyOrders: MarketOrderEntry[] = [];

  for (const raw of rawList) {
    const normalized = normalizeMarketOrder(raw, shard, resourceType);
    if (!normalized) continue;
    if (resourceType && normalized.resourceType !== resourceType) continue;
    if (normalized.remainingAmount <= 0 && normalized.amount <= 0) continue;

    if (normalized.type === 'sell') {
      sellOrders.push(normalized);
    } else {
      buyOrders.push(normalized);
    }
  }

  return summarizeMarketBook(resourceType, shard, sellOrders, buyOrders);
}

export function summarizeMarketBook(
  resourceType: string, shard: string, sell: MarketOrderEntry[], buy: MarketOrderEntry[],
): MarketOrderBookSummary {
  const sellOrders = [...sell];
  const buyOrders = [...buy];
  sellOrders.sort((a, b) => {
    if (a.price !== b.price) return a.price - b.price;
    return b.remainingAmount - a.remainingAmount;
  });

  buyOrders.sort((a, b) => {
    if (b.price !== a.price) return b.price - a.price;
    return b.remainingAmount - a.remainingAmount;
  });

  const bestSell = sellOrders[0]?.price ?? null;
  const bestBuy = buyOrders[0]?.price ?? null;
  const spread =
    bestSell !== null && bestBuy !== null
      ? Math.round((bestSell - bestBuy) * 10_000) / 10_000
      : null;
  const spreadPercent =
    spread !== null && bestSell !== null && bestSell > 0
      ? Math.round((spread / bestSell) * 10_000) / 100
      : null;

  const totalSellVolume = sellOrders.reduce((acc, o) => acc + (o.remainingAmount || o.amount), 0);
  const totalBuyVolume = buyOrders.reduce((acc, o) => acc + (o.remainingAmount || o.amount), 0);

  return {
    resourceType,
    shard,
    sellOrders,
    buyOrders,
    bestSell,
    bestBuy,
    spread,
    spreadPercent,
    totalSellVolume,
    totalBuyVolume,
  };
}

export function normalizeMyMarketOrders(
  payload: ScreepsMyMarketOrdersResponse | ScreepsMarketOrderRaw[] | null | undefined,
  defaultShard = 'shard0',
): {
  groups: MyMarketOrderGroup[];
  allOrders: MarketOrderEntry[];
} {
  const byShard = new Map<string, MarketOrderEntry[]>();

  function collect(orders: unknown, shard: string) {
    if (!Array.isArray(orders)) return;
    for (const raw of orders) {
      const entry = normalizeMarketOrder(raw, shard);
      if (!entry) continue;
      const list = byShard.get(entry.shard) ?? [];
      list.push(entry);
      byShard.set(entry.shard, list);
    }
  }
  if (Array.isArray(payload)) {
    collect(payload, defaultShard);
  } else {
    for (const [shard, orders] of Object.entries(payload?.shards ?? {})) collect(orders, shard);
    collect(payload?.list, defaultShard);
    for (const [shard, orders] of Object.entries(payload ?? {})) {
      if (!['ok', 'error', 'list', 'shards'].includes(shard)) collect(orders, shard);
    }
  }

  const groups: MyMarketOrderGroup[] = [...byShard.entries()]
    .sort(([a], [b]) => Number(isIntershardOrderGroup(b)) - Number(isIntershardOrderGroup(a)) || a.localeCompare(b))
    .map(([shard, orders]) => ({
      shard,
      orders: [...orders].sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        return (b.createdTimestamp ?? b.created ?? 0) - (a.createdTimestamp ?? a.created ?? 0);
      }),
    }));

  const allOrders = groups.flatMap(g => g.orders);
  return {groups, allOrders};
}

export function normalizeMarketStats(
  payload: ScreepsMarketStatsResponse | ScreepsMarketStatsResponse['stats'] | null | undefined,
  resourceType: string,
  shard: string,
): NormalizedMarketHistory {
  const rawList = Array.isArray(payload) ? payload :
    Array.isArray(payload?.stats) ? payload.stats : Array.isArray(payload?.list) ? payload.list : [];
  const points: MarketPricePoint[] = [];

  for (const item of rawList) {
    const date = String(item?.date || item?._id || '').trim();
    if (!date) continue;
    const avgPrice = Number(item?.avgPrice);
    if (!Number.isFinite(avgPrice) || avgPrice < 0) continue;

    const parsedMs = Date.parse(date);
    const endTime = Number.isFinite(parsedMs) ? parsedMs : points.length;
    const stddevPrice = Math.max(0, Number(item?.stddevPrice ?? 0) || 0);
    const volume = Math.max(0, Number(item?.volume ?? item?.totalVolume ?? 0) || 0);
    const transactions = Math.max(0, Number(item?.transactions ?? 0) || 0);

    points.push({
      date,
      endTime,
      avgPrice,
      stddevPrice,
      volume,
      transactions,
    });
  }

  points.sort((a, b) => a.endTime - b.endTime || a.date.localeCompare(b.date));
  const recent = points.slice(-14);

  const prices = recent.map(p => p.avgPrice);
  const firstPrice = recent.length > 0 ? recent[0].avgPrice : null;
  const latestPrice = recent.length > 0 ? recent[recent.length - 1].avgPrice : null;
  const prevPrice = recent.length > 1 ? recent[recent.length - 2].avgPrice : null;
  const changePercent =
    latestPrice !== null && prevPrice !== null && prevPrice > 0
      ? Math.round(((latestPrice - prevPrice) / prevPrice) * 10_000) / 100
      : null;
  const periodChangePercent =
    recent.length > 1 && latestPrice !== null && firstPrice !== null && firstPrice > 0
      ? Math.round(((latestPrice - firstPrice) / firstPrice) * 10_000) / 100
      : null;

  return {
    resourceType,
    shard,
    points: recent,
    latestPrice,
    prevPrice,
    changePercent,
    periodChangePercent,
    highPrice: prices.length > 0 ? Math.max(...prices) : 0,
    lowPrice: prices.length > 0 ? Math.min(...prices) : 0,
    totalVolume: recent.reduce((acc, p) => acc + p.volume, 0),
  };
}

export function buildMarketPricePaths(
  points: MarketPricePoint[],
  width: number,
  height: number,
  padding = {top: 10, right: 8, bottom: 10, left: 8},
): ChartPaths {
  return buildChartPaths(
    points.map(pt => ({endTime: pt.endTime, value: pt.avgPrice})),
    width,
    height,
    padding,
  );
}

export function formatCreditPrice(
  price: number | null | undefined,
  locale?: SupportedLocale,
  compactStyle?: CompactNumberStylePreference,
): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '—';
  if (price === 0) return '0';
  if (price >= 1_000_000) {
    return formatCompactMagnitude(price, resolveCompactNumberStyle(compactStyle, locale), 'credits');
  }
  if (price >= 1_000) {
    return getMarketNumberFormatter(locale).format(Math.round(price * 100) / 100);
  }
  if (price >= 10) {
    return price.toFixed(2).replace(/\.?0+$/, '');
  }
  if (price >= 1) {
    return price.toFixed(3).replace(/\.?0+$/, '');
  }
  return price.toFixed(4).replace(/\.?0+$/, '');
}

export function formatCompactCredits(
  amount: number | null | undefined,
  locale?: SupportedLocale,
  compactStyle?: CompactNumberStylePreference,
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '0';
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (Math.round(abs) >= 10_000) {
    const style = resolveCompactNumberStyle(compactStyle, locale);
    return sign + formatCompactMagnitude(abs, style, 'balance');
  }
  return `${sign}${getMarketNumberFormatter(locale).format(Math.round(abs))}`;
}

export function formatCreditsDelta(change: number, locale?: SupportedLocale): string {
  if (!Number.isFinite(change) || change === 0) return '0';
  const sign = change > 0 ? '+' : '-';
  const abs = Math.abs(change);
  const formatted =
    abs >= 100
      ? getMarketNumberFormatter(locale).format(Math.round(abs * 100) / 100)
      : abs.toFixed(2).replace(/\.?0+$/, '');
  return `${sign}${formatted}`;
}

export function getMoneyHistoryTypeLabel(type: string, locale?: SupportedLocale): string {
  const normalizedKey = type.replace(/\./g, '_');
  if (KNOWN_MONEY_TYPE_KEYS.has(normalizedKey)) {
    return tDynamic(`market.moneyTypes.${normalizedKey}`, locale ? {lng: locale} : undefined);
  }
  return type;
}

export function formatMoneyHistoryUnitPrice(
  price: number | null | undefined,
  locale?: SupportedLocale,
): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '—';
  const active = locale ?? getActiveLocale();
  return new Intl.NumberFormat(getIntlLocale(active), {
    minimumFractionDigits: 0,
    maximumFractionDigits: 8,
  }).format(price);
}

/**
 * Format compact unit price for a money history row or summary without an `@` prefix.
 * Preserves `compactStyle` for large prices (e.g. `662.42万 Cr/个` / `6.62M Cr/u`).
 */
export function formatMoneyHistoryRowUnitPrice(
  item: Pick<MoneyHistoryEntry, 'feeKind' | 'oldPrice' | 'price'>,
  locale?: SupportedLocale,
  compactStyle?: CompactNumberStylePreference,
): string | null {
  if (item.feeKind === 'change_price' && item.oldPrice !== null && item.price !== null) {
    const fromPrice = formatCreditPrice(item.oldPrice, locale, compactStyle);
    const toPrice = formatCreditPrice(item.price, locale, compactStyle);
    return `${fromPrice} → ${toPrice} Cr`;
  }
  if (item.price !== null) {
    const activeLocale = locale ?? getActiveLocale();
    const formatted = formatCreditPrice(item.price, activeLocale, compactStyle);
    return t('screens.market.historyUnitPrice', {
      price: formatted,
      lng: activeLocale,
    });
  }
  return null;
}

export interface MoneyHistoryDateParts {
  year: number;
  month: number;
  day: number;
}

export type MoneyHistoryDateGroupKind =
  | 'today'
  | 'yesterday'
  | 'sameYear'
  | 'otherYear'
  | 'unknown';

export type MoneyHistoryListItem =
  | {
      kind: 'header';
      key: string;
      dateKey: string;
      label: string;
      groupKind: MoneyHistoryDateGroupKind;
    }
  | {
      kind: 'row';
      key: string;
      entry: MoneyHistoryEntry;
      isFirst: boolean;
      isLast: boolean;
    };

export interface GroupMoneyHistoryOptions {
  nowMs?: number;
  locale?: SupportedLocale;
  /** Optional local calendar extractor (defaults to JS local Date getters) for cross-timezone tests. */
  getDateParts?: (date: Date) => MoneyHistoryDateParts;
  /** Optional formatter override for section header labels. */
  formatHeaderLabel?: (info: {
    groupKind: MoneyHistoryDateGroupKind;
    parts: MoneyHistoryDateParts | null;
    locale: SupportedLocale;
  }) => string;
}

const EN_SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export function parseMoneyHistoryDate(
  entry: Pick<MoneyHistoryEntry, 'date' | 'timestamp'>,
): Date | null {
  const rawDate: unknown = entry.date;
  if (typeof rawDate === 'number' && Number.isFinite(rawDate)) {
    const d = new Date(rawDate);
    if (!Number.isNaN(d.getTime())) return d;
  } else if (typeof rawDate === 'string') {
    const trimmed = rawDate.trim();
    if (trimmed) {
      const parsed = /^\d+$/.test(trimmed) ? new Date(Number(trimmed)) : new Date(trimmed);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
  }
  if (typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp) && entry.timestamp > 0) {
    const fallback = new Date(entry.timestamp);
    if (!Number.isNaN(fallback.getTime())) return fallback;
  }
  return null;
}

export function formatMoneyHistoryTime(
  entry: Pick<MoneyHistoryEntry, 'date' | 'timestamp'>,
): string {
  const d = parseMoneyHistoryDate(entry);
  if (!d) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${min}`;
}

export function formatMoneyHistoryFullDateTime(
  entry: Pick<MoneyHistoryEntry, 'date' | 'timestamp'>,
): string {
  const d = parseMoneyHistoryDate(entry);
  if (!d) return '—';
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}

/**
 * Build the compact receipt-style hero subtitle: `typeLabel · NPC · shard · HH:mm`,
 * skipping empty parts and omitting NPC on fee/refund records.
 */
export function formatMoneyHistoryDetailMeta(
  item: Pick<MoneyHistoryEntry, 'type' | 'typeLabel' | 'feeKind' | 'npc' | 'shard' | 'date' | 'timestamp'>,
  locale?: SupportedLocale,
): string {
  const activeLocale = locale ?? getActiveLocale();
  const isFeeOrRefund = item.type === 'market.fee' || item.feeKind !== null;
  const typeLabel = item.typeLabel?.trim() || null;
  const npcLabel =
    !isFeeOrRefund && item.npc === true ? t('market.npc', {lng: activeLocale}) : null;
  const shard = item.shard?.trim() || null;
  const time = formatMoneyHistoryTime(item);
  const timeLabel = time !== '—' ? time : null;
  return [typeLabel, npcLabel, shard, timeLabel].filter((part): part is string => Boolean(part)).join(' · ');
}

function defaultLocalDateParts(date: Date): MoneyHistoryDateParts {
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
  };
}

function formatMoneyHistoryDateKey(parts: MoneyHistoryDateParts): string {
  const mm = String(parts.month).padStart(2, '0');
  const dd = String(parts.day).padStart(2, '0');
  return `${parts.year}-${mm}-${dd}`;
}

function defaultFormatMoneyHistoryHeader({
  groupKind,
  parts,
  locale,
}: {
  groupKind: MoneyHistoryDateGroupKind;
  parts: MoneyHistoryDateParts | null;
  locale: SupportedLocale;
}): string {
  if (groupKind === 'unknown' || !parts) return '—';
  const mm = String(parts.month).padStart(2, '0');
  const dd = String(parts.day).padStart(2, '0');
  const shortDate =
    locale === 'zh-Hans'
      ? `${mm}-${dd}`
      : `${EN_SHORT_MONTHS[parts.month - 1] ?? mm} ${parts.day}`;

  if (groupKind === 'today') {
    return t('screens.market.historyDateToday', {date: shortDate, lng: locale});
  }
  if (groupKind === 'yesterday') {
    return t('screens.market.historyDateYesterday', {date: shortDate, lng: locale});
  }
  if (groupKind === 'sameYear') {
    return shortDate;
  }
  return locale === 'zh-Hans'
    ? `${parts.year}-${mm}-${dd}`
    : `${shortDate}, ${parts.year}`;
}

/**
 * Flatten money history entries into alternating section headers and card rows
 * grouped by consecutive local calendar days without re-sorting.
 */
export function groupMoneyHistoryByDate(
  entries: readonly MoneyHistoryEntry[],
  options: GroupMoneyHistoryOptions = {},
): MoneyHistoryListItem[] {
  if (entries.length === 0) return [];
  const locale = options.locale ?? getActiveLocale();
  const extractParts = options.getDateParts ?? defaultLocalDateParts;
  const formatHeader = options.formatHeaderLabel ?? defaultFormatMoneyHistoryHeader;

  const nowParts = extractParts(new Date(options.nowMs ?? Date.now()));
  const todayKey = formatMoneyHistoryDateKey(nowParts);
  const yesterdayUtc = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day - 1));
  const yesterdayKey = formatMoneyHistoryDateKey({
    year: yesterdayUtc.getUTCFullYear(),
    month: yesterdayUtc.getUTCMonth() + 1,
    day: yesterdayUtc.getUTCDate(),
  });

  const result: MoneyHistoryListItem[] = [];
  const seenHeaderCounts = new Map<string, number>();
  let currentDateKey: string | null = null;
  let lastRowIndex = -1;

  for (const entry of entries) {
    const parsedDate = parseMoneyHistoryDate(entry);
    const parts = parsedDate ? extractParts(parsedDate) : null;
    const dateKey = parts ? formatMoneyHistoryDateKey(parts) : 'unknown';

    if (dateKey !== currentDateKey) {
      if (lastRowIndex >= 0) {
        const prev = result[lastRowIndex];
        if (prev.kind === 'row') {
          prev.isLast = true;
        }
      }

      let groupKind: MoneyHistoryDateGroupKind;
      if (!parts) {
        groupKind = 'unknown';
      } else if (dateKey === todayKey) {
        groupKind = 'today';
      } else if (dateKey === yesterdayKey) {
        groupKind = 'yesterday';
      } else if (parts.year === nowParts.year) {
        groupKind = 'sameYear';
      } else {
        groupKind = 'otherYear';
      }

      const occurrence = seenHeaderCounts.get(dateKey) ?? 0;
      seenHeaderCounts.set(dateKey, occurrence + 1);
      const headerKey = occurrence === 0 ? `header:${dateKey}` : `header:${dateKey}:${occurrence}`;

      result.push({
        kind: 'header',
        key: headerKey,
        dateKey,
        label: formatHeader({groupKind, parts, locale}),
        groupKind,
      });

      currentDateKey = dateKey;
      result.push({
        kind: 'row',
        key: entry.id,
        entry,
        isFirst: true,
        isLast: false,
      });
      lastRowIndex = result.length - 1;
    } else {
      result.push({
        kind: 'row',
        key: entry.id,
        entry,
        isFirst: false,
        isLast: false,
      });
      lastRowIndex = result.length - 1;
    }
  }

  if (lastRowIndex >= 0) {
    const last = result[lastRowIndex];
    if (last.kind === 'row') {
      last.isLast = true;
    }
  }

  return result;
}

export type MoneyHistoryCounterparty =
  | {kind: 'player'; userId: string}
  | {kind: 'npc'}
  | {kind: 'none'};

/**
 * Resolve the counterparty to display for a money history row.
 * Checks owner and dealer against currentUserId before falling back to npc,
 * so real NPC trades (where owner is empty and dealer is self) resolve to npc.
 */
export function resolveMoneyHistoryCounterparty(
  item: Pick<MoneyHistoryEntry, 'owner' | 'dealer' | 'npc'> & {
    type?: string | null;
    feeKind?: MoneyHistoryFeeKind | null;
  },
  currentUserId?: string | null,
): MoneyHistoryCounterparty {
  const selfId = currentUserId?.trim() || null;
  const owner = item.owner?.trim() || null;
  const dealer = item.dealer?.trim() || null;
  if (owner && owner !== selfId) {
    return {kind: 'player', userId: owner};
  }
  if (dealer && dealer !== selfId) {
    return {kind: 'player', userId: dealer};
  }
  const isFeeEntry =
    item.type === 'market.fee' || (item.feeKind !== null && item.feeKind !== undefined);
  if (!isFeeEntry && item.npc === true) {
    return {kind: 'npc'};
  }
  return {kind: 'none'};
}

export type MoneyHistoryDetailCounterparty =
  | {kind: 'player'; role: 'Owner' | 'Dealer'; userId: string; roomName: string | null}
  | {kind: 'npc'; role: 'Owner' | 'Dealer'; roomName: string | null}
  | {kind: 'room'; role: 'Owner' | 'Dealer'; roomName: string};

export interface MoneyHistoryDetailParties {
  counterparties: MoneyHistoryDetailCounterparty[];
  myRoomName: string | null;
  myRoomRole: 'trade' | 'fee' | 'refund';
}

/**
 * Resolve the Shard to display and jump to for rooms in a money history entry.
 * On multi-Shard servers without an explicit Shard on the entry, returns `null`
 * instead of silently falling back to the market tab's active Shard.
 */
export function resolveMoneyHistoryRoomShard(
  itemShard: string | null | undefined,
  options: {fallbackShard?: string | null; hasMultipleShards: boolean},
): string | null {
  const explicit = typeof itemShard === 'string' ? itemShard.trim() : '';
  if (explicit) return explicit;
  if (!options.hasMultipleShards) {
    const fallback = typeof options.fallbackShard === 'string' ? options.fallbackShard.trim() : '';
    return fallback || null;
  }
  return null;
}

/**
 * Resolve the counterparty list and current user's room for the receipt-style
 * detail sheet. Current user's owner/dealer entries are excluded from
 * counterparties and routed to `myRoomName` instead.
 */
export function resolveMoneyHistoryDetailParties(
  item: Pick<
    MoneyHistoryEntry,
    'type' | 'feeKind' | 'owner' | 'dealer' | 'npc' | 'roomName' | 'targetRoomName'
  >,
  currentUserId?: string | null,
): MoneyHistoryDetailParties {
  const selfId = currentUserId?.trim() || null;
  const owner = item.owner?.trim() || null;
  const dealer = item.dealer?.trim() || null;
  const roomName = item.roomName?.trim() || null;
  const targetRoomName = item.targetRoomName?.trim() || null;
  const isRefund = item.feeKind === 'refund';
  const isFee = item.type === 'market.fee' || (item.feeKind !== null && !isRefund);
  const isFeeOrRefund = isFee || isRefund;
  const myRoomRole: 'trade' | 'fee' | 'refund' = isRefund
    ? 'refund'
    : isFee
      ? 'fee'
      : 'trade';

  const ownerIsSelf = Boolean(selfId && owner && owner === selfId);
  const dealerIsSelf = Boolean(selfId && dealer && dealer === selfId);
  const ownerIsNpc = !isFeeOrRefund && item.npc === true && !owner;
  const dealerIsNpc = !isFeeOrRefund && item.npc === true && Boolean(owner) && !dealer;

  const counterparties: MoneyHistoryDetailCounterparty[] = [];
  let myRoomName: string | null = null;
  let ownerRoomUsedByCounterparty = false;
  let dealerRoomUsedByCounterparty = false;

  if (owner && !ownerIsSelf) {
    counterparties.push({kind: 'player', role: 'Owner', userId: owner, roomName});
    ownerRoomUsedByCounterparty = Boolean(roomName);
  } else if (ownerIsNpc) {
    counterparties.push({kind: 'npc', role: 'Owner', roomName});
    ownerRoomUsedByCounterparty = Boolean(roomName);
  } else if (ownerIsSelf && roomName) {
    myRoomName = roomName;
  }

  if (dealer && !dealerIsSelf) {
    counterparties.push({kind: 'player', role: 'Dealer', userId: dealer, roomName: targetRoomName});
    dealerRoomUsedByCounterparty = Boolean(targetRoomName);
  } else if (dealerIsNpc) {
    counterparties.push({kind: 'npc', role: 'Dealer', roomName: targetRoomName});
    dealerRoomUsedByCounterparty = Boolean(targetRoomName);
  } else if (dealerIsSelf && targetRoomName && !myRoomName) {
    myRoomName = targetRoomName;
  }

  if (!myRoomName) {
    if (roomName && !ownerRoomUsedByCounterparty && (isFeeOrRefund || !owner)) {
      myRoomName = roomName;
    } else if (targetRoomName && !dealerRoomUsedByCounterparty && !dealer) {
      myRoomName = targetRoomName;
    }
  }

  if (
    !isFeeOrRefund &&
    !owner &&
    !dealer &&
    !ownerIsNpc &&
    !dealerIsNpc &&
    targetRoomName &&
    !dealerRoomUsedByCounterparty &&
    targetRoomName !== myRoomName
  ) {
    counterparties.push({kind: 'room', role: 'Dealer', roomName: targetRoomName});
  }

  return {counterparties, myRoomName, myRoomRole};
}

export interface MoneyHistoryMoreInfoRow {
  key: 'recordId' | 'orderId' | 'owner' | 'dealer' | 'resourceCode';
  value: string;
  copyValue: string;
  mono: boolean;
}

/**
 * Build the collapsible "More info" rows for the receipt-style detail sheet.
 */
export function buildMoneyHistoryMoreInfoRows(
  item: Pick<MoneyHistoryEntry, 'id' | 'orderId' | 'owner' | 'dealer' | 'resourceType'>,
  options?: {ownerUsername?: string | null; dealerUsername?: string | null},
): MoneyHistoryMoreInfoRow[] {
  const rows: MoneyHistoryMoreInfoRow[] = [];
  const recordId = item.id?.trim();
  if (recordId) {
    rows.push({key: 'recordId', value: recordId, copyValue: recordId, mono: true});
  }
  const orderId = item.orderId?.trim();
  if (orderId) {
    rows.push({key: 'orderId', value: orderId, copyValue: orderId, mono: true});
  }
  const owner = item.owner?.trim();
  if (owner) {
    const ownerName = options?.ownerUsername?.trim() || null;
    rows.push({
      key: 'owner',
      value: ownerName ? `${ownerName} · ${owner}` : owner,
      copyValue: owner,
      mono: true,
    });
  }
  const dealer = item.dealer?.trim();
  if (dealer) {
    const dealerName = options?.dealerUsername?.trim() || null;
    rows.push({
      key: 'dealer',
      value: dealerName ? `${dealerName} · ${dealer}` : dealer,
      copyValue: dealer,
      mono: true,
    });
  }
  const resourceType = item.resourceType?.trim();
  if (resourceType) {
    rows.push({key: 'resourceCode', value: resourceType, copyValue: resourceType, mono: true});
  }
  return rows;
}

/**
 * Format the resource row value for money history detail without duplicating
 * parenthesized labels (e.g. `氧 (Oxygen)` stays as-is instead of `氧 (Oxygen) (O)`).
 */
export function formatMoneyHistoryDetailResourceName(
  resourceInfo: Pick<MarketResourceInfo, 'code' | 'name' | 'shortName'>,
  showCodeInline: boolean,
): string {
  const name = resourceInfo.name.trim();
  const code = resourceInfo.code.trim();
  if (!showCodeInline || !code) {
    return name || code;
  }
  const lowerName = name.toLowerCase();
  const lowerCodeSuffix = `(${code.toLowerCase()})`;
  if (/[()（）]/.test(name) || lowerName.endsWith(lowerCodeSuffix)) {
    return name;
  }
  return `${name} (${code})`;
}

/** Format a long opaque identifier into a compact `#xxxxxx` tail label. */
export function formatMoneyHistoryShortId(
  id: string | null | undefined,
  tailLength = 6,
): string | null {
  const trimmed = id?.trim();
  if (!trimmed) return null;
  const len = Math.max(1, Math.trunc(tailLength));
  return `#${trimmed.length > len ? trimmed.slice(-len) : trimmed}`;
}

interface ExtractedMoneyMarketFields {
  shard: string | null;
  resourceType: string | null;
  amount: number | null;
  price: number | null;
  oldPrice: number | null;
  roomName: string | null;
  targetRoomName: string | null;
  owner: string | null;
  dealer: string | null;
  npc: boolean;
  orderId: string | null;
  feeKind: MoneyHistoryFeeKind | null;
  orderSide: 'buy' | 'sell' | null;
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toOptionalTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed : null;
}

function toOptionalFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function normalizeMoneyOrderSide(value: unknown): 'buy' | 'sell' | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'buy' || normalized === 'sell') return normalized;
  return null;
}

function extractMoneyHistoryMarketFields(raw: ScreepsMoneyHistoryItemRaw): ExtractedMoneyMarketFields {
  const topShard = toOptionalTrimmedString(raw?.shard);
  const m = raw?.market;
  if (!isRecordObject(m)) {
    return {
      shard: topShard,
      resourceType: null,
      amount: null,
      price: null,
      oldPrice: null,
      roomName: null,
      targetRoomName: null,
      owner: null,
      dealer: null,
      npc: false,
      orderId: null,
      feeKind: null,
      orderSide: null,
    };
  }

  const orderObj = isRecordObject(m.order) ? m.order : null;
  const extendObj = isRecordObject(m.extendOrder) ? m.extendOrder : null;
  const changePriceObj = isRecordObject(m.changeOrderPrice) ? m.changeOrderPrice : null;

  const shard =
    topShard ??
    toOptionalTrimmedString(m.shard) ??
    toOptionalTrimmedString(orderObj?.shard) ??
    toOptionalTrimmedString(extendObj?.shard) ??
    toOptionalTrimmedString(changePriceObj?.shard);

  const hasRemainingAmount = toOptionalFiniteNumber(orderObj?.remainingAmount) !== null;
  const hasTotalAmount = toOptionalFiniteNumber(orderObj?.totalAmount) !== null;
  const feeKind: MoneyHistoryFeeKind | null = orderObj
    ? hasRemainingAmount && !hasTotalAmount
      ? 'refund'
      : 'create'
    : extendObj
      ? 'extend'
      : changePriceObj
        ? 'change_price'
        : null;

  const resourceType =
    toOptionalTrimmedString(m.resourceType) ??
    toOptionalTrimmedString(orderObj?.resourceType);

  const amount =
    toOptionalFiniteNumber(m.amount) ??
    toOptionalFiniteNumber(orderObj?.totalAmount) ??
    toOptionalFiniteNumber(orderObj?.remainingAmount) ??
    toOptionalFiniteNumber(extendObj?.addAmount);

  const price =
    toOptionalFiniteNumber(m.price) ??
    toOptionalFiniteNumber(orderObj?.price) ??
    toOptionalFiniteNumber(changePriceObj?.newPrice);

  const oldPrice = toOptionalFiniteNumber(changePriceObj?.oldPrice);

  const roomName =
    sanitizeMarketRoomName(m.roomName, resourceType) ??
    sanitizeMarketRoomName(orderObj?.roomName, resourceType);

  const targetRoomName = sanitizeMarketRoomName(m.targetRoomName, resourceType);
  const owner = toOptionalTrimmedString(m.owner);
  const dealer = toOptionalTrimmedString(m.dealer);
  const npc = m.npc === true;
  const orderId =
    toOptionalTrimmedString(m.orderId) ??
    toOptionalTrimmedString(orderObj?.orderId) ??
    toOptionalTrimmedString(extendObj?.orderId) ??
    toOptionalTrimmedString(changePriceObj?.orderId);
  const orderSide = normalizeMoneyOrderSide(orderObj?.type);

  return {
    shard,
    resourceType,
    amount,
    price,
    oldPrice,
    roomName,
    targetRoomName,
    owner,
    dealer,
    npc,
    orderId,
    feeKind,
    orderSide,
  };
}

function formatMoneyItemDetail(
  item: ScreepsMoneyHistoryItemRaw,
  locale?: SupportedLocale,
  compactStyle?: CompactNumberStylePreference,
): string | null {
  const fields = extractMoneyHistoryMarketFields(item);
  const parts: string[] = [];

  if (fields.shard) {
    parts.push(fields.shard);
  }

  if (fields.resourceType) {
    const amountStr =
      fields.amount !== null
        ? ` × ${getMarketNumberFormatter(locale).format(fields.amount)}`
        : '';
    parts.push(`${fields.resourceType}${amountStr}`);
  } else if (fields.feeKind === 'extend') {
    parts.push(
      fields.amount !== null
        ? t('market.moneyFeeActions.extendWithAmount', {
            amount: getMarketNumberFormatter(locale).format(fields.amount),
            ...(locale ? {lng: locale} : {}),
          })
        : t('market.moneyFeeActions.extend', locale ? {lng: locale} : undefined),
    );
  } else if (fields.feeKind === 'change_price') {
    parts.push(
      t('market.moneyFeeActions.change_price', locale ? {lng: locale} : undefined),
    );
  } else if (fields.feeKind === 'create') {
    parts.push(
      t('market.moneyFeeActions.create', locale ? {lng: locale} : undefined),
    );
  } else if (fields.feeKind === 'refund') {
    parts.push(
      t('market.moneyFeeActions.refund', locale ? {lng: locale} : undefined),
    );
  }

  if ((fields.feeKind === 'create' || fields.feeKind === 'refund') && fields.orderSide) {
    parts.push(
      t(`market.orderSides.${fields.orderSide}`, locale ? {lng: locale} : undefined),
    );
  }

  const formattedUnitPrice = formatMoneyHistoryRowUnitPrice(
    {feeKind: fields.feeKind, oldPrice: fields.oldPrice, price: fields.price},
    locale,
    compactStyle,
  );
  if (formattedUnitPrice) {
    parts.push(formattedUnitPrice);
  }

  const route = [fields.roomName, fields.targetRoomName]
    .filter((room): room is string => Boolean(room))
    .join(' → ');
  if (route) parts.push(route);

  if (fields.dealer) {
    parts.push(
      t('market.dealerPrefix', {
        dealer: fields.dealer,
        ...(locale ? {lng: locale} : {}),
      }),
    );
  }

  if (!fields.resourceType && fields.orderId) {
    parts.push(`#${fields.orderId.slice(-6)}`);
  }

  return parts.length > 0 ? parts.join(' · ') : null;
}

export function normalizeMoneyHistory(
  payload: ScreepsMoneyHistoryResponse | ScreepsMoneyHistoryItemRaw[] | null | undefined,
  locale?: SupportedLocale,
  compactStyle?: CompactNumberStylePreference,
): MoneyHistoryEntry[] {
  const rawList = Array.isArray(payload) ? payload : payload?.list ?? [];
  const items: MoneyHistoryEntry[] = [];

  for (const raw of rawList) {
    const id = String(raw?._id || '').trim();
    if (!id) continue;
    const date = String(raw?.date || '');
    const ts = Date.parse(date);
    const timestamp = Number.isFinite(ts) ? ts : 0;
    const change = Number(raw?.change ?? 0) || 0;
    const balance = Number(raw?.balance ?? 0) || 0;
    const type = String(raw?.type || 'market');
    const fields = extractMoneyHistoryMarketFields(raw);

    items.push({
      id,
      date,
      timestamp,
      tick: Number.isFinite(Number(raw?.tick)) ? Number(raw.tick) : null,
      type,
      typeLabel: getMoneyHistoryTypeLabel(type, locale),
      change,
      balance,
      direction: change > 0 ? 'in' : change < 0 ? 'out' : 'neutral',
      formattedChange: formatCreditsDelta(change, locale),
      formattedBalance: getMarketNumberFormatter(locale).format(Math.round(balance * 100) / 100),
      ...fields,
      // 分页结果会保留在 store 中，读取时才按当前偏好生成单价。
      get detail() {
        return formatMoneyItemDetail(raw, locale, compactStyle);
      },
    });
  }

  return items.sort((a, b) => b.timestamp - a.timestamp || (b.tick ?? 0) - (a.tick ?? 0));
}

export const MARKET_FEE_RATE = 0.05;
export const MARKET_MAX_ORDERS_PER_SHARD = 300;
export const TERMINAL_DEFAULT_CAPACITY = 300_000;

export function isAccountMarketResource(resourceType: string): boolean {
  return ACCOUNT_RESOURCES.has(resourceType.trim());
}

export function resolveAccountResourceOwnedCount({
  resourceType,
  accountResources,
  isSeason = false,
}: {
  resourceType: string | null | undefined;
  accountResources: Record<string, number | undefined> | null | undefined;
  isSeason?: boolean;
}): number | null {
  if (isSeason || !accountResources) return null;
  const code = String(resourceType ?? '').trim();
  if (!code || !isAccountMarketResource(code)) return null;
  const raw = accountResources[code];
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return raw;
  }
  return 0;
}

export function resolveResourceDetailHeldAmount({
  rawAmount,
  resourceType,
  accountResources,
  isSeason = false,
}: {
  rawAmount?: string | null;
  resourceType: string | null | undefined;
  accountResources: Record<string, number | undefined> | null | undefined;
  isSeason?: boolean;
}): number | null {
  const trimmed = typeof rawAmount === 'string' ? rawAmount.trim() : '';
  if (trimmed) {
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return resolveAccountResourceOwnedCount({resourceType, accountResources, isSeason});
}

export function formatMarketOwnedLabel(
  count: number,
  locale?: SupportedLocale,
  scope: 'market' | 'orderBook' = 'market',
): string {
  const normalized = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  const activeLocale = locale ?? getActiveLocale();
  const formattedCount = getMarketNumberFormatter(activeLocale).format(normalized);
  const key = scope === 'orderBook' ? 'components.orderBook.ownedCount' : 'screens.market.ownedCount';
  return t(key, {amount: formattedCount, lng: activeLocale});
}

export function formatMarketCatalogSubtitle({
  indexSource,
  categoryLabel,
  showCategory,
  volumeText,
  orderCount,
  buyingCount,
  sellingCount,
  ownedCount = null,
  locale,
}: {
  indexSource: MarketIndexSource;
  categoryLabel: string;
  showCategory: boolean;
  volumeText?: string;
  orderCount: number;
  buyingCount: number | null;
  sellingCount: number | null;
  ownedCount?: number | null;
  locale?: SupportedLocale;
}): string {
  const activeLocale = locale ?? getActiveLocale();
  const opts = {lng: activeLocale};
  const hasOwned = ownedCount !== null && Number.isFinite(ownedCount) && ownedCount >= 0;

  if (!hasOwned) {
    if (indexSource === 'mmo') {
      return showCategory
        ? t('screens.market.volume14d', {category: categoryLabel, volume: volumeText ?? '0', ...opts})
        : t('screens.market.volume14dOnly', {volume: volumeText ?? '0', ...opts});
    }
    if (indexSource === 'pserver') {
      const splitLabel =
        buyingCount !== null && sellingCount !== null
          ? t('screens.market.pserverSplit', {buy: buyingCount, sell: sellingCount, ...opts})
          : '';
      return showCategory
        ? t('screens.market.pserverSub', {category: categoryLabel, count: orderCount, split: splitLabel, ...opts})
        : t('screens.market.pserverSubOnly', {count: orderCount, split: splitLabel, ...opts});
    }
    if (indexSource === 'count') {
      return showCategory
        ? t('screens.market.countSub', {category: categoryLabel, count: orderCount, ...opts})
        : t('screens.market.countSubOnly', {count: orderCount, ...opts});
    }
    return showCategory
      ? t('screens.market.noRecentSub', {category: categoryLabel, ...opts})
      : t('screens.market.noRecentSubOnly', opts);
  }

  const parts: string[] = [];
  if (showCategory && categoryLabel) {
    parts.push(categoryLabel);
  }
  parts.push(formatMarketOwnedLabel(ownedCount, activeLocale, 'market'));
  if (indexSource === 'mmo') {
    parts.push(t('screens.market.volume14dOnly', {volume: volumeText ?? '0', ...opts}));
  } else if (indexSource === 'pserver') {
    const splitLabel =
      buyingCount !== null && sellingCount !== null
        ? t('screens.market.pserverSplit', {buy: buyingCount, sell: sellingCount, ...opts})
        : '';
    parts.push(t('screens.market.pserverSubOnly', {count: orderCount, split: splitLabel, ...opts}));
  } else if (indexSource === 'count') {
    parts.push(t('screens.market.countSubOnly', {count: orderCount, ...opts}));
  }
  return parts.join(' · ');
}

export function isIntershardOrderGroup(shard: string | null | undefined): boolean {
  return String(shard ?? '').trim().toLowerCase() === 'intershard';
}

// Shift the decimal exponent before rounding so e.g. 4.0005 lands exactly on 4000.5.
export function toMilliCredits(price: number): number {
  if (!Number.isFinite(price)) return NaN;
  const [digits, exponent = '0'] = String(price).split('e');
  return Math.round(Number(`${digits}e${Number(exponent) + 3}`));
}

export function normalizeCreditPrice(price: number): number {
  return toMilliCredits(price) / 1000;
}

export function formatExactCreditPrice(price: number | null | undefined, locale?: SupportedLocale): string {
  return price == null || !Number.isFinite(price) ? '—' : getMarketNumberFormatter(locale).format(price);
}

export function formatCompactOrExactCreditPrice(
  price: number | null | undefined,
  locale?: SupportedLocale,
  compactStyle?: CompactNumberStylePreference,
): string {
  if (price == null || !Number.isFinite(price)) return '—';
  const abs = Math.abs(price);
  if (abs >= 1_000_000) {
    const sign = price < 0 ? '-' : '';
    return sign + formatCompactMagnitude(abs, resolveCompactNumberStyle(compactStyle, locale), 'balance');
  }
  return formatExactCreditPrice(price, locale);
}

export function resolveHeroPriceFontSize(formattedPrice: string): number {
  const length = formattedPrice.length;
  if (length <= 10) return 30;
  if (length <= 13) return 27;
  if (length <= 16) return 24;
  return 21;
}

type WorldSize = {width: number; height: number} | number | null;
type RoomName = string | null | undefined;

/**
 * Compute flat Chebyshev distance between two Screeps rooms without world wraparound.
 * The optional `_worldSize` parameter is retained for caller signature compatibility.
 */
export function calcMarketRoomsDistance(
  room1: RoomName,
  room2: RoomName,
  _worldSize?: WorldSize,
): number | null {
  const a = parseRoomCoords(room1 ?? '');
  const b = parseRoomCoords(room2 ?? '');
  if (!a || !b) return null;
  return Math.max(Math.abs(a.wx - b.wx), Math.abs(a.wy - b.wy));
}

export type MarketTradeErrorKey =
  | 'stores.market.invalidTrade'
  | 'stores.market.terminalChainBroken'
  | 'stores.market.tradeFailed';

/**
 * Map a market trade submission exception to its localized store error key.
 */
export function resolveMarketTradeErrorKey(error: unknown): MarketTradeErrorKey {
  const candidates: string[] = [];
  if (error instanceof Error) {
    if (error.message === 'invalid args') return 'stores.market.invalidTrade';
    if (error.message) candidates.push(error.message);
  }
  if (error && typeof error === 'object') {
    const rec = error as Record<string, unknown>;
    if (rec.message !== undefined && rec.message !== null) candidates.push(String(rec.message));
    if (rec.error !== undefined && rec.error !== null) candidates.push(String(rec.error));
    if (rec.code !== undefined && rec.code !== null) candidates.push(String(rec.code));
  } else if (error !== undefined && error !== null) {
    candidates.push(String(error));
  }

  for (const raw of candidates) {
    const text = raw.trim();
    if (!text) continue;
    if (text === 'invalid args') return 'stores.market.invalidTrade';
    if (
      /\berr_no_path\b/i.test(text) ||
      /no[\s_-]+path/i.test(text) ||
      /not[\s_-]+connected/i.test(text) ||
      /(?:^|[^\w-])-2(?=$|[^\w-])/.test(text)
    ) {
      return 'stores.market.terminalChainBroken';
    }
  }
  return 'stores.market.tradeFailed';
}

function energyRatio(distance: number) {
  return 1 - Math.exp(-distance / 30);
}

export function calcMarketTransactionEnergyCost(
  amount: number, room1: RoomName, room2: RoomName, worldSize?: WorldSize,
): number | null {
  const distance = calcMarketRoomsDistance(room1, room2, worldSize);
  if (distance === null) return null;
  return amount <= 0 || distance === 0 ? 0 : Math.ceil(amount * energyRatio(distance));
}

function marketFee(milliPrice: number, amount: number) {
  const qty = Math.trunc(amount);
  if (!Number.isFinite(milliPrice) || !Number.isFinite(qty) || milliPrice <= 0 || qty <= 0) return 0;
  return Math.ceil(milliPrice * qty * MARKET_FEE_RATE) / 1000;
}

export function calcCreateOrderFee(price: number, totalAmount: number): number {
  return marketFee(toMilliCredits(price), totalAmount);
}

export function calcChangeOrderPriceFee(oldPrice: number, newPrice: number, remainingAmount: number): number {
  return marketFee(toMilliCredits(newPrice) - toMilliCredits(oldPrice), remainingAmount);
}

export function calcExtendOrderFee(price: number, addAmount: number): number {
  return marketFee(toMilliCredits(price), addAmount);
}

export type OrderBookSortMode = 'price_asc' | 'price_desc' | 'effective_price' | 'amount_desc' | 'distance_asc';

export interface MarketOrderBookRow {
  order: MarketOrderEntry;
  tradableAmount: number;
  isMine: boolean;
  distance: number | null;
  energyCostRatio: number | null;
  fullEnergyCost: number | null;
  effectivePrice: number;
  cumulativeAmount: number;
  cumulativeRatio: number;
  singleRatio: number;
}

export function tradable(order: MarketOrderEntry): number {
  if (!order.active) return 0;
  return Math.max(0, Math.min(order.amount, order.remainingAmount));
}

export function buildOrderBookRows({
  orders, side, sortMode = side === 'sell' ? 'price_asc' : 'price_desc', filterQuery,
  targetRoomName, energyUnitPrice, worldSize, myOrderIds, myRoomNames,
}: {
  orders: readonly MarketOrderEntry[];
  side: 'sell' | 'buy';
  sortMode?: OrderBookSortMode;
  filterQuery?: string;
  targetRoomName?: RoomName;
  energyUnitPrice?: number | null;
  worldSize?: WorldSize;
  myOrderIds?: ReadonlySet<string>;
  myRoomNames?: ReadonlySet<string>;
}): MarketOrderBookRow[] {
  const query = filterQuery?.trim().toLowerCase();
  const direction = side === 'sell' ? 1 : -1;
  const rows: MarketOrderBookRow[] = [];
  let total = 0;
  let largest = 0;
  for (const order of orders) {
    if (order.type !== side) continue;
    if (query && !order.id.toLowerCase().includes(query) && !order.roomName?.toLowerCase().includes(query)) continue;
    const account = isAccountMarketResource(order.resourceType);
    const distance = account ? null : calcMarketRoomsDistance(targetRoomName, order.roomName, worldSize);
    const ratio = distance === null ? null : energyRatio(distance);
    const amount = tradable(order);
    total += amount;
    largest = Math.max(largest, amount);
    rows.push({
      order, tradableAmount: amount, distance, energyCostRatio: ratio,
      isMine: !!myOrderIds?.has(order.id) ||
        !!(!account && !order.isNpc && order.roomName && myRoomNames?.has(order.roomName)),
      fullEnergyCost: ratio === null ? null : Math.ceil(amount * ratio),
      effectivePrice: order.price + direction * (ratio ?? 0) * (energyUnitPrice && energyUnitPrice > 0 ? energyUnitPrice : 0),
      cumulativeAmount: 0, cumulativeRatio: 0, singleRatio: 0,
    });
  }
  rows.sort((a, b) => {
    const price = a.order.price - b.order.price;
    const amount = b.tradableAmount - a.tradableAmount;
    switch (sortMode) {
      case 'price_asc': return price || amount;
      case 'price_desc': return -price || amount;
      case 'effective_price': return direction * (a.effectivePrice - b.effectivePrice) || amount;
      case 'amount_desc': return amount || direction * price;
      case 'distance_asc': return (a.distance ?? Infinity) - (b.distance ?? Infinity) || direction * price;
    }
  });
  let cumulative = 0;
  for (const row of rows) {
    cumulative += row.tradableAmount;
    row.cumulativeAmount = cumulative;
    row.cumulativeRatio = total ? cumulative / total : 0;
    row.singleRatio = largest ? row.tradableAmount / largest : 0;
  }
  return rows;
}

type DealBlock = 'invalid_amount' | 'exceeds_order' | 'missing_terminal' | 'terminal_cooldown' |
  'insufficient_credits' | 'insufficient_energy' | 'insufficient_resource' | 'insufficient_space';

export function evaluateMarketDeal({order, amount, availableCredits, accountResources, terminal, worldSize}: {
  order: MarketOrderEntry;
  amount: number;
  availableCredits: number;
  accountResources: Record<string, number | undefined>;
  terminal: (Pick<RoomTerminalSummary, 'store' | 'freeCapacity' | 'cooldownTicks'> &
    Partial<RoomTerminalSummary> & {roomName: string}) | null;
  worldSize?: WorldSize;
}) {
  const isAccountItem = isAccountMarketResource(order.resourceType);
  const normalizedAmount = Math.max(0, Math.trunc(amount || 0));
  const maxOrderAmount = tradable(order);
  const purchasing = order.type === 'sell';
  const distance = isAccountItem ? 0 : calcMarketRoomsDistance(terminal?.roomName, order.roomName, worldSize);
  const ratio = energyRatio(distance ?? 0);
  const cost = (qty: number) => Math.ceil(qty * ratio);
  const stock = (isAccountItem ? accountResources : terminal?.store)?.[order.resourceType] ?? 0;
  const energy = terminal?.store.energy ?? 0;
  const sendingEnergy = !purchasing && order.resourceType === 'energy';
  // Compare in milli-credits so decimal balances at the exact limit remain spendable.
  const milliPrice = toMilliCredits(order.price);
  const affordable = milliPrice > 0 && Number.isFinite(availableCredits)
    ? Math.floor(toMilliCredits(availableCredits) / milliPrice) : 0;

  function check(qty: number): DealBlock | null {
    if (!Number.isSafeInteger(qty) || qty <= 0) return 'invalid_amount';
    if (qty > maxOrderAmount) return 'exceeds_order';
    if (!isAccountItem && (!terminal || distance === null)) return 'missing_terminal';
    if (!isAccountItem && terminal?.cooldownTicks) return 'terminal_cooldown';
    if (purchasing && qty > affordable) return 'insufficient_credits';
    if (!isAccountItem && cost(qty) + (sendingEnergy ? qty : 0) > energy) return 'insufficient_energy';
    if (!purchasing && qty > stock) return 'insufficient_resource';
    if (!isAccountItem && purchasing && qty > (terminal?.freeCapacity ?? 0)) return 'insufficient_space';
    return null;
  }

  // All constraints are monotone, including rounded energy costs.
  let low = 0;
  let high = Math.min(Number.MAX_SAFE_INTEGER, Math.floor(maxOrderAmount));
  while (low < high) {
    const mid = low + Math.ceil((high - low) / 2);
    if (check(mid)) high = mid - 1;
    else low = mid;
  }
  const blockingReason = check(amount);
  return {
    isAccountItem, normalizedAmount, maxOrderAmount, maxFeasibleAmount: low,
    creditsTotal: (normalizedAmount * milliPrice) / 1000, energyCost: cost(normalizedAmount),
    canSubmit: blockingReason === null, blockingReason,
  };
}

type OrderBlock = 'invalid_price' | 'invalid_amount' | 'missing_room' | 'order_limit_reached' |
  'insufficient_credits_for_fee';

function feeCheck(fee: number, credits: number, reason: OrderBlock | null) {
  const blockingReason = reason ??
    (toMilliCredits(credits) >= toMilliCredits(fee) ? null : 'insufficient_credits_for_fee');
  return {fee, canSubmit: blockingReason === null, blockingReason};
}

export function evaluateCreateMarketOrder({
  resourceType, price, totalAmount, roomName, availableCredits, ownedTerminalRooms, activeOrderCountForShard,
}: {
  type: 'buy' | 'sell';
  resourceType: string;
  price: number;
  totalAmount: number;
  roomName?: RoomName;
  availableCredits: number;
  ownedTerminalRooms: ReadonlySet<string> | readonly string[];
  activeOrderCountForShard: number;
}) {
  const normalizedPrice = normalizeCreditPrice(price);
  const normalizedAmount = Math.max(0, Math.trunc(totalAmount || 0));
  const fee = calcCreateOrderFee(normalizedPrice, normalizedAmount);
  const room = roomName?.trim();
  let reason: OrderBlock | null = null;
  if (!Number.isFinite(normalizedPrice) || normalizedPrice <= 0) reason = 'invalid_price';
  else if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0) reason = 'invalid_amount';
  else if (!isAccountMarketResource(resourceType) && (!room || !new Set(ownedTerminalRooms).has(room))) reason = 'missing_room';
  else if (activeOrderCountForShard >= MARKET_MAX_ORDERS_PER_SHARD) reason = 'order_limit_reached';
  return {
    normalizedPrice, normalizedAmount, orderTotal: (toMilliCredits(normalizedPrice) * normalizedAmount) / 1000,
    ...feeCheck(fee, availableCredits, reason),
  };
}

export function evaluateChangeOrderPrice({oldPrice, newPrice, remainingAmount, availableCredits}: {
  oldPrice: number; newPrice: number; remainingAmount: number; availableCredits: number;
}) {
  const normalizedPrice = normalizeCreditPrice(newPrice);
  const fee = calcChangeOrderPriceFee(oldPrice, normalizedPrice, remainingAmount);
  return {normalizedPrice, ...feeCheck(fee, availableCredits,
    Number.isFinite(normalizedPrice) && normalizedPrice > 0 ? null : 'invalid_price')};
}

export function evaluateExtendOrder({price, addAmount, availableCredits}: {
  price: number; addAmount: number; availableCredits: number;
}) {
  const fee = calcExtendOrderFee(price, addAmount);
  return feeCheck(fee, availableCredits, Number.isSafeInteger(addAmount) && addAmount > 0 ? null : 'invalid_amount');
}

export function resolveGlobalMarketWriteShard(...candidates: Array<string | null | undefined>): string | undefined {
  for (const candidate of candidates) {
    const shard = candidate?.trim();
    if (shard && !isIntershardOrderGroup(shard) && !isSeasonShard(shard)) return shard;
  }
  return 'shard0';
}

export function isValidMarketOrdersPayload(payload: unknown): boolean {
  if (Array.isArray(payload)) return true;
  if (!payload || typeof payload !== 'object') return false;
  const {ok, list} = payload as Record<string, unknown>;
  return ok !== 0 && Array.isArray(list);
}

export function isValidMarketStatsPayload(payload: unknown): boolean {
  if (Array.isArray(payload)) return true;
  if (!payload || typeof payload !== 'object') return false;
  const {ok, stats, list} = payload as Record<string, unknown>;
  return ok !== 0 && (Array.isArray(stats) || Array.isArray(list));
}

export function isValidMyMarketOrdersPayload(payload: unknown): boolean {
  if (Array.isArray(payload)) return true;
  if (!payload || typeof payload !== 'object') return false;
  const {ok, list, shards} = payload as Record<string, unknown>;
  if (ok === 0 || (list !== undefined && !Array.isArray(list))) return false;
  if (shards !== undefined && (!shards || typeof shards !== 'object' || Array.isArray(shards) ||
      !Object.values(shards).every(Array.isArray))) return false;

  let hasExtraGroup = false;
  for (const [key, value] of Object.entries(payload)) {
    if (['ok', 'error', 'list', 'shards'].includes(key)) continue;
    if (!Array.isArray(value)) return false;
    hasExtraGroup = true;
  }
  return ok === 1 || list !== undefined || shards !== undefined || hasExtraGroup;
}

export function canApplyDemoOrderAction(
  action: 'deal' | 'cancel' | 'changePrice' | 'extend', orderId: string, ownIds: ReadonlySet<string>,
): boolean {
  return action === 'deal' ? !ownIds.has(orderId) : ownIds.has(orderId);
}

export function resolveMarketDetailShard(...candidates: Array<string | null | undefined>): string {
  for (const candidate of candidates) {
    if (candidate?.trim() && !isIntershardOrderGroup(candidate)) return candidate.trim();
  }
  return 'shard0';
}

export function withoutDemoMarketCache<T>(cache: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(cache).filter(([key]) =>
    !key.startsWith('["demo",') && !key.startsWith('demo:')));
}

export interface PendingMarketOrders {
  pendingOrderActions: Record<string, 'deal' | 'changePrice' | 'extend' | 'cancel'>;
  pendingDealBooks: Record<string, {key: string}>;
}

// A fill may remove the order from the book. Match its original book and submission
// identity so a delayed refresh cannot acknowledge a newer fill of the same order.
export function reconcileMarketDeals(
  state: PendingMarketOrders, atRequest: PendingMarketOrders['pendingDealBooks'], bookKey: string,
): PendingMarketOrders {
  const pendingOrderActions = {...state.pendingOrderActions};
  const pendingDealBooks = {...state.pendingDealBooks};
  for (const [id, submission] of Object.entries(atRequest)) {
    if (submission.key !== bookKey || pendingDealBooks[id] !== submission) continue;
    if (pendingOrderActions[id] === 'deal') delete pendingOrderActions[id];
    delete pendingDealBooks[id];
  }
  return {pendingOrderActions, pendingDealBooks};
}

export function formatOrdersCountLabel(count: number, locale?: SupportedLocale): string {
  const normalized = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  const activeLocale = locale ?? getActiveLocale();
  return t(
    normalized === 1 ? 'screens.market.ordersCountRightSingle' : 'screens.market.ordersCountRight',
    {count: normalized, lng: activeLocale},
  );
}

// Submission revisions distinguish consecutive operations of the same kind on one order.
export function reconcileMyMarketOrders(
  state: PendingMarketOrders & {pendingOwnRevisions: Record<string, number>},
  atRequest: Readonly<Record<string, number>>,
) {
  const pendingOrderActions = {...state.pendingOrderActions};
  const pendingOwnRevisions = {...state.pendingOwnRevisions};
  for (const [id, revision] of Object.entries(atRequest)) {
    if (pendingOwnRevisions[id] !== revision || pendingOrderActions[id] === 'deal') continue;
    delete pendingOrderActions[id];
    delete pendingOwnRevisions[id];
  }
  return {pendingOrderActions, pendingOwnRevisions, pendingDealBooks: state.pendingDealBooks};
}
