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
}

export const MARKET_CATEGORY_OPTIONS: ReadonlyArray<{value: MarketResourceCategory; label: string}> = [
  {value: 'all', label: '全部'},
  {value: 'base', label: '常用'},
  {value: 'compound', label: '化合物'},
  {value: 'commodity', label: '商品'},
  {value: 'account', label: '账号'},
];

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

const RESOURCE_LABELS: Record<string, {name: string; shortName?: string}> = {
  energy: {name: '能量', shortName: '能量'},
  power: {name: '超能 (Power)', shortName: 'Power'},
  ops: {name: 'Ops', shortName: 'Ops'},
  H: {name: '氢 (Hydrogen)', shortName: '氢'},
  O: {name: '氧 (Oxygen)', shortName: '氧'},
  U: {name: '铀 (Utrium)', shortName: '铀'},
  L: {name: '莱姆 (Lemergium)', shortName: '莱姆'},
  K: {name: '钾 (Keanium)', shortName: '钾'},
  Z: {name: '锌 (Zynthium)', shortName: '锌'},
  X: {name: '催化剂 (Catalyst)', shortName: '催化剂'},
  G: {name: '幽灵矿 (Ghodium)', shortName: 'Ghodium'},
  token: {name: '订阅令牌 (Token)', shortName: 'Token'},
  pixel: {name: '像素 (Pixel)', shortName: 'Pixel'},
  cpuUnlock: {name: 'CPU 解锁卡', shortName: 'CPU 解锁'},
  accessKey: {name: '通行密钥', shortName: 'Access Key'},
  OH: {name: '氢氧根 (OH)', shortName: 'OH'},
  ZK: {name: '锌钾合剂 (ZK)', shortName: 'ZK'},
  UL: {name: '铀莱合剂 (UL)', shortName: 'UL'},
  UH: {name: 'T1 攻击强化', shortName: 'T1 攻击'},
  UO: {name: 'T1 采集强化', shortName: 'T1 采集'},
  KH: {name: 'T1 运载强化', shortName: 'T1 运载'},
  KO: {name: 'T1 远程强化', shortName: 'T1 远程'},
  LH: {name: 'T1 建造/维修强化', shortName: 'T1 建造'},
  LO: {name: 'T1 治疗强化', shortName: 'T1 治疗'},
  ZH: {name: 'T1 拆除强化', shortName: 'T1 拆除'},
  ZO: {name: 'T1 移动强化', shortName: 'T1 移动'},
  GH: {name: 'T1 升级强化', shortName: 'T1 升级'},
  GO: {name: 'T1 减伤强化', shortName: 'T1 减伤'},
  UH2O: {name: 'T2 攻击强化', shortName: 'T2 攻击'},
  UHO2: {name: 'T2 采集强化', shortName: 'T2 采集'},
  KH2O: {name: 'T2 运载强化', shortName: 'T2 运载'},
  KHO2: {name: 'T2 远程强化', shortName: 'T2 远程'},
  LH2O: {name: 'T2 建造/维修强化', shortName: 'T2 建造'},
  LHO2: {name: 'T2 治疗强化', shortName: 'T2 治疗'},
  ZH2O: {name: 'T2 拆除强化', shortName: 'T2 拆除'},
  ZHO2: {name: 'T2 移动强化', shortName: 'T2 移动'},
  GH2O: {name: 'T2 升级强化', shortName: 'T2 升级'},
  GHO2: {name: 'T2 减伤强化', shortName: 'T2 减伤'},
  XUH2O: {name: 'T3 攻击强化', shortName: 'T3 攻击'},
  XUHO2: {name: 'T3 采集强化', shortName: 'T3 采集'},
  XKH2O: {name: 'T3 运载强化', shortName: 'T3 运载'},
  XKHO2: {name: 'T3 远程强化', shortName: 'T3 远程'},
  XLH2O: {name: 'T3 建造/维修强化', shortName: 'T3 建造'},
  XLHO2: {name: 'T3 治疗强化', shortName: 'T3 治疗'},
  XZH2O: {name: 'T3 拆除强化', shortName: 'T3 拆除'},
  XZHO2: {name: 'T3 移动强化', shortName: 'T3 移动'},
  XGH2O: {name: 'T3 升级强化', shortName: 'T3 升级'},
  XGHO2: {name: 'T3 减伤强化', shortName: 'T3 减伤'},
  utrium_bar: {name: '压缩铀棒', shortName: '压缩铀'},
  lemergium_bar: {name: '压缩莱姆棒', shortName: '压缩莱姆'},
  zynthium_bar: {name: '压缩锌棒', shortName: '压缩锌'},
  keanium_bar: {name: '压缩钾棒', shortName: '压缩钾'},
  ghodium_melt: {name: '熔融幽灵矿', shortName: '熔融 G'},
  oxidant: {name: '氧化剂', shortName: '氧化剂'},
  reductant: {name: '还原剂', shortName: '还原剂'},
  purifier: {name: '提纯剂', shortName: '提纯剂'},
  battery: {name: '电池', shortName: '电池'},
  metal: {name: '金属 (Metal)', shortName: 'Metal'},
  biomass: {name: '生物质 (Biomass)', shortName: 'Biomass'},
  silicon: {name: '硅 (Silicon)', shortName: 'Silicon'},
  mist: {name: '薄雾 (Mist)', shortName: 'Mist'},
  composite: {name: '复合材料', shortName: '复合材料'},
  crystal: {name: '晶体', shortName: '晶体'},
  liquid: {name: '液态核心', shortName: '液态核心'},
  wire: {name: '导线 (Wire)', shortName: 'Wire'},
  switch: {name: '开关 (Switch)', shortName: 'Switch'},
  transistor: {name: '晶体管', shortName: '晶体管'},
  microchip: {name: '微芯片', shortName: '微芯片'},
  circuit: {name: '电路板', shortName: '电路板'},
  device: {name: '精密设备', shortName: '精密设备'},
  alloy: {name: '合金 (Alloy)', shortName: '合金'},
  tube: {name: '导管 (Tube)', shortName: '导管'},
  fixtures: {name: '固定件 (Fixtures)', shortName: '固定件'},
  frame: {name: '框架 (Frame)', shortName: '框架'},
  hydraulics: {name: '液压件', shortName: '液压件'},
  machine: {name: '机械装置', shortName: '机械装置'},
  cell: {name: '细胞 (Cell)', shortName: '细胞'},
  phlegm: {name: '黏液 (Phlegm)', shortName: '黏液'},
  tissue: {name: '组织 (Tissue)', shortName: '组织'},
  muscle: {name: '肌肉 (Muscle)', shortName: '肌肉'},
  organoid: {name: '类器官', shortName: '类器官'},
  organism: {name: '有机体', shortName: '有机体'},
  condensate: {name: '冷凝液', shortName: '冷凝液'},
  concentrate: {name: '浓缩液', shortName: '浓缩液'},
  extract: {name: '萃取液', shortName: '萃取液'},
  spirit: {name: '精粹 (Spirit)', shortName: '精粹'},
  emanation: {name: '流溢 (Emanation)', shortName: '流溢'},
  essence: {name: '本源 (Essence)', shortName: '本源'},
};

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

const MONEY_TYPE_LABELS: Record<string, string> = {
  'market.sell': '市场卖出',
  'market.buy': '市场买入',
  'market.fee': '挂单手续费',
  market: '市场交易',
  'pixel.generate': '像素生成',
  'cpu.unlock': 'CPU 解锁',
};

const numberFormatter = new Intl.NumberFormat('zh-CN');

export function classifyMarketResource(resourceType: string): MarketResourceGroup {
  if (ACCOUNT_RESOURCES.has(resourceType)) return 'account';
  if (BASE_RESOURCES.has(resourceType)) return 'base';
  if (COMMODITY_RESOURCES.has(resourceType) || resourceType.includes('_')) return 'commodity';
  if (/^[ULKZXGOH2]+$/.test(resourceType)) return 'compound';
  return 'commodity';
}

export function getMarketResourceInfo(resourceType: string): MarketResourceInfo {
  const code = String(resourceType || '').trim();
  const mapped = RESOURCE_LABELS[code];
  const category = classifyMarketResource(code);
  return {
    code,
    name: mapped?.name ?? code,
    shortName: mapped?.shortName ?? code,
    category,
    isAccountItem: ACCOUNT_RESOURCES.has(code),
  };
}

const COMPRESSED_COMMODITIES = new Set([
  'utrium_bar',
  'lemergium_bar',
  'zynthium_bar',
  'keanium_bar',
  'ghodium_melt',
  'oxidant',
  'reductant',
  'purifier',
  'battery',
]);

const DEPOSIT_COMMODITIES = new Set(['metal', 'biomass', 'silicon', 'mist']);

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

function resolveTierLabel(code: string, category: MarketResourceGroup): string {
  if (category === 'account') return '账号';
  if (code === 'energy') return '基础';
  if (code === 'power' || code === 'ops') return '超能';
  if (BASE_RESOURCES.has(code)) return '原矿';
  if (category === 'compound') {
    if (code === 'OH' || code === 'ZK' || code === 'UL') return '合剂';
    if (code.startsWith('X') && code.length >= 5) return 'T3';
    if (code.length === 4) return 'T2';
    if (code.length === 2) return 'T1';
    return '化合物';
  }
  if (COMPRESSED_COMMODITIES.has(code)) return '压缩';
  if (DEPOSIT_COMMODITIES.has(code)) return '沉积';
  return '商品';
}

export function getResourceVisualBadge(
  resourceType: string,
  appearance: 'dark' | 'light' = 'dark',
): MarketResourceVisualBadge {
  const code = String(resourceType || '').trim();
  const category = classifyMarketResource(code);
  const symbol = resolveBadgeSymbol(code);
  const tierLabel = resolveTierLabel(code, category);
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
      const info = getMarketResourceInfo(code);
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
  const roomName = raw?.roomName ? String(raw.roomName) : null;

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

  if (Array.isArray(payload)) {
    for (const raw of payload) {
      const entry = normalizeMarketOrder(raw, raw?.shard || defaultShard);
      if (!entry) continue;
      const list = byShard.get(entry.shard) ?? [];
      list.push(entry);
      byShard.set(entry.shard, list);
    }
  } else {
    if (payload?.shards && typeof payload.shards === 'object') {
      for (const [shard, orders] of Object.entries(payload.shards)) {
        if (!Array.isArray(orders)) continue;
        for (const raw of orders) {
          const entry = normalizeMarketOrder(raw, shard);
          if (!entry) continue;
          const list = byShard.get(entry.shard) ?? [];
          list.push(entry);
          byShard.set(entry.shard, list);
        }
      }
    }

    if (Array.isArray(payload?.list)) {
      for (const raw of payload.list) {
        const entry = normalizeMarketOrder(raw, raw?.shard || defaultShard);
        if (!entry) continue;
        const list = byShard.get(entry.shard) ?? [];
        list.push(entry);
        byShard.set(entry.shard, list);
      }
    }
  }

  const groups: MyMarketOrderGroup[] = [...byShard.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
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
  const rawList = Array.isArray(payload) ? payload : payload?.stats ?? payload?.list ?? [];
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

export function formatCreditPrice(price: number | null | undefined): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '—';
  if (price === 0) return '0';
  if (price >= 1_000_000) {
    return `${(price / 1_000_000).toFixed(2)}M`;
  }
  if (price >= 1_000) {
    return numberFormatter.format(Math.round(price * 100) / 100);
  }
  if (price >= 10) {
    return price.toFixed(2).replace(/\.?0+$/, '');
  }
  if (price >= 1) {
    return price.toFixed(3).replace(/\.?0+$/, '');
  }
  return price.toFixed(4).replace(/\.?0+$/, '');
}

export function formatCompactCredits(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '0';
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 10_000) {
    return `${sign}${(abs / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  }
  return `${sign}${numberFormatter.format(Math.round(abs))}`;
}

export function formatCreditsDelta(change: number): string {
  if (!Number.isFinite(change) || change === 0) return '0';
  const sign = change > 0 ? '+' : '-';
  const abs = Math.abs(change);
  const formatted =
    abs >= 100
      ? numberFormatter.format(Math.round(abs * 100) / 100)
      : abs.toFixed(2).replace(/\.?0+$/, '');
  return `${sign}${formatted}`;
}

function formatMoneyItemDetail(item: ScreepsMoneyHistoryItemRaw): string | null {
  const m = item.market;
  if (!m || typeof m !== 'object') return null;
  const parts: string[] = [];
  if (m.resourceType) {
    const amountStr = Number.isFinite(Number(m.amount))
      ? ` × ${numberFormatter.format(Number(m.amount))}`
      : '';
    parts.push(`${String(m.resourceType)}${amountStr}`);
  }
  if (Number.isFinite(Number(m.price))) {
    parts.push(`@ ${formatCreditPrice(Number(m.price))}`);
  }
  const route = [m.roomName, m.targetRoomName].filter(Boolean).join(' → ');
  if (route) parts.push(route);
  if (m.dealer) parts.push(`对手 ${String(m.dealer)}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function normalizeMoneyHistory(
  payload: ScreepsMoneyHistoryResponse | ScreepsMoneyHistoryItemRaw[] | null | undefined,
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

    items.push({
      id,
      date,
      timestamp,
      tick: Number.isFinite(Number(raw?.tick)) ? Number(raw.tick) : null,
      type,
      typeLabel: MONEY_TYPE_LABELS[type] ?? type,
      change,
      balance,
      direction: change > 0 ? 'in' : change < 0 ? 'out' : 'neutral',
      formattedChange: formatCreditsDelta(change),
      formattedBalance: numberFormatter.format(Math.round(balance * 100) / 100),
      detail: formatMoneyItemDetail(raw),
    });
  }

  return items.sort((a, b) => b.timestamp - a.timestamp || (b.tick ?? 0) - (a.tick ?? 0));
}
