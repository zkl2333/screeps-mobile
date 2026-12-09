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

export interface MarketResourceIndexItem extends MarketResourceInfo {
  orderCount: number;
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
  {value: 'base', label: '能量与基础矿'},
  {value: 'compound', label: '强化化合物'},
  {value: 'commodity', label: '商品与压缩'},
  {value: 'account', label: '账号物品'},
];

const ACCOUNT_RESOURCES = new Set(['token', 'pixel', 'cpuUnlock', 'accessKey']);

const BASE_RESOURCES = new Set(['energy', 'power', 'ops', 'H', 'O', 'U', 'L', 'K', 'Z', 'X', 'G']);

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

const COMMODITY_RESOURCES = new Set([
  'utrium_bar',
  'lemergium_bar',
  'zynthium_bar',
  'keanium_bar',
  'ghodium_melt',
  'oxidant',
  'reductant',
  'purifier',
  'battery',
  'composite',
  'crystal',
  'liquid',
  'wire',
  'switch',
  'transistor',
  'microchip',
  'circuit',
  'device',
  'cell',
  'phlegm',
  'tissue',
  'muscle',
  'organoid',
  'organism',
  'alloy',
  'tube',
  'fixtures',
  'frame',
  'hydraulics',
  'machine',
  'condensate',
  'concentrate',
  'extract',
  'spirit',
  'emanation',
  'essence',
  'metal',
  'biomass',
  'silicon',
  'mist',
]);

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

export function normalizeMarketOrdersIndex(
  payload: ScreepsMarketOrdersIndexResponse | ScreepsMarketOrderIndexItem[] | null | undefined,
  shard: string,
): MarketResourceIndexItem[] {
  const rawList = Array.isArray(payload) ? payload : payload?.list ?? [];
  const merged = new Map<string, number>();

  for (const item of rawList) {
    const code = String(item?.resourceType || item?._id || '').trim();
    if (!code) continue;
    const count = Math.max(0, Number(item?.count) || 0);
    merged.set(code, (merged.get(code) ?? 0) + count);
  }

  const priorityIndex = new Map<string, number>(
    POPULAR_PRIORITY.map((code, idx) => [code, idx]),
  );

  return [...merged.entries()]
    .map(([code, orderCount]) => {
      const info = getMarketResourceInfo(code);
      return {
        ...info,
        orderCount,
        shard,
      };
    })
    .sort((a, b) => {
      const pa = priorityIndex.get(a.code);
      const pb = priorityIndex.get(b.code);
      if (pa !== undefined && pb !== undefined) return pa - pb;
      if (pa !== undefined) return -1;
      if (pb !== undefined) return 1;
      if (b.orderCount !== a.orderCount) return b.orderCount - a.orderCount;
      return a.code.localeCompare(b.code);
    });
}

function normalizeMarketOrder(raw: ScreepsMarketOrderRaw, fallbackShard: string): MarketOrderEntry | null {
  const id = String(raw?._id || '').trim();
  const resourceType = String(raw?.resourceType || '').trim();
  const price = Number(raw?.price);
  if (!id || !resourceType || !Number.isFinite(price) || price < 0) {
    return null;
  }

  const remaining = Math.max(0, Number(raw?.remainingAmount ?? raw?.amount ?? 0) || 0);
  const amount = Math.max(0, Number(raw?.amount ?? remaining) || 0);
  const totalAmount = Math.max(remaining, Number(raw?.totalAmount ?? remaining) || 0);
  const type = raw?.type === 'buy' ? 'buy' : 'sell';

  return {
    id,
    type,
    resourceType,
    price,
    amount,
    remainingAmount: remaining,
    totalAmount,
    roomName: raw?.roomName ? String(raw.roomName) : null,
    shard: raw?.shard ? String(raw.shard) : fallbackShard,
    active: raw?.active !== false,
    created: Number.isFinite(Number(raw?.created)) ? Number(raw.created) : null,
    createdTimestamp: Number.isFinite(Number(raw?.createdTimestamp)) ? Number(raw.createdTimestamp) : null,
  };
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
    const normalized = normalizeMarketOrder(raw, shard);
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
  payload: ScreepsMyMarketOrdersResponse | null | undefined,
  defaultShard = 'shard0',
): {
  groups: MyMarketOrderGroup[];
  allOrders: MarketOrderEntry[];
} {
  const byShard = new Map<string, MarketOrderEntry[]>();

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
  payload: ScreepsMarketStatsResponse | null | undefined,
  resourceType: string,
  shard: string,
): NormalizedMarketHistory {
  const rawList = payload?.stats ?? payload?.list ?? [];
  const points: MarketPricePoint[] = [];

  for (const item of rawList) {
    const date = String(item?.date || '').trim();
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
  const latestPrice = recent.length > 0 ? recent[recent.length - 1].avgPrice : null;
  const prevPrice = recent.length > 1 ? recent[recent.length - 2].avgPrice : null;
  const changePercent =
    latestPrice !== null && prevPrice !== null && prevPrice > 0
      ? Math.round(((latestPrice - prevPrice) / prevPrice) * 10_000) / 100
      : null;

  return {
    resourceType,
    shard,
    points: recent,
    latestPrice,
    prevPrice,
    changePercent,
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
