const standardFormatter = new Intl.NumberFormat('zh-CN');

export const STRUCTURE_LABELS: Record<string, string> = {
  spawn: '母巢',
  extension: '扩展',
  road: '道路',
  container: '容器',
  storage: '仓库',
  tower: '塔',
  rampart: '城墙',
  constructedWall: '建筑墙壁',
  link: 'Link',
  extractor: '矿机',
  lab: '实验室',
  terminal: '终端',
  observer: '观察者',
  factory: '工厂',
  powerSpawn: '超能母巢',
  nuker: '核弹发射井',
  controller: '控制器',
  constructionSite: '建筑工地',
};

export const OFFICIAL_STAT_LABELS: Record<string, string> = {
  energyHarvested: '能量采集',
  energyConstruction: '建造投入',
  energyControl: '控制器升级',
  energyCreeps: '孵化与维护',
  creepsProduced: '孵化数量',
  creepsLost: '损耗单位',
  powerProcessed: '超能处理',
};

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

function formatCompactNumber(num: number): string {
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';

  if (abs < 10_000) {
    const rounded = Math.round(abs * 10) / 10;
    if (rounded === 0) return '0';
    if (rounded >= 10_000) {
      return `${sign}1万`;
    }
    return `${sign}${formatGroupedDecimal(rounded, 1)}`;
  }

  if (abs < 100_000_000) {
    const roundedWan = Math.round((abs / 10_000) * 10) / 10;
    if (roundedWan >= 10_000) {
      return `${sign}1亿`;
    }
    return `${sign}${trimTrailingZeros(roundedWan.toFixed(1))}万`;
  }

  const roundedYi = Math.round((abs / 100_000_000) * 10) / 10;
  return `${sign}${trimTrailingZeros(roundedYi.toFixed(1))}亿`;
}

export function formatNumber(value: unknown, mode: 'compact' | 'full' = 'compact'): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  const normalized = num === 0 ? 0 : num;
  if (mode === 'full') {
    return standardFormatter.format(normalized);
  }
  return formatCompactNumber(normalized);
}

export function formatHits(value: unknown): string {
  if (value === null || value === undefined) return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  if (num >= 1_000_000) {
    return `${trimTrailingZeros((num / 1_000_000).toFixed(2))}M`;
  }
  if (num >= 100_000) {
    return `${trimTrailingZeros((num / 1_000).toFixed(1))}k`;
  }
  return standardFormatter.format(Math.round(num));
}

export function formatPercent(value: unknown): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return '0.0%';
  return `${num.toFixed(num >= 10 ? 1 : 2)}%`;
}

export function formatTicks(ticks: unknown): string {
  if (ticks === null || ticks === undefined) return '—';
  const n = Math.max(0, Math.round(Number(ticks) || 0));
  return `${standardFormatter.format(n)} tick`;
}

export function formatUpdated(iso: string | null | undefined): string {
  if (!iso) return '尚未采样';
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return '—';
  const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (seconds < 5) return '刚刚';
  if (seconds < 60) return `${seconds} 秒前`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} 小时前`;
  return `${Math.floor(seconds / 86_400)} 天前`;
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

export function formatStructureLabel(key: string): string {
  return STRUCTURE_LABELS[key] || key;
}

export function formatOfficialStatLabel(key: string): string {
  return OFFICIAL_STAT_LABELS[key] || key;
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
