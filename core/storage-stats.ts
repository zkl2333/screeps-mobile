import {t, tDynamic, type SupportedLocale} from './i18n/index.ts';

export type StorageCategoryId = 'terrain' | 'tiles' | 'badges' | 'profiles' | 'snapshots';

export interface StorageCategorySummary {
  id: StorageCategoryId;
  label: string;
  color: string;
  bytes: number;
  entryCount: number;
  measured: boolean;
  subtitle: string;
}

export interface StorageSegment {
  id: StorageCategoryId;
  label: string;
  color: string;
  bytes: number;
  percent: number;
}

const KB = 1024;
const MB = 1024 * 1024;
const GB = 1024 * 1024 * 1024;

/**
 * Formats a byte size into a concise human-readable label:
 * - Non-finite or <= 0 -> '0 B'
 * - < 1024 B -> integer bytes with NO decimal places (e.g. '512 B', '1023 B')
 * - 1 KB <= bytes < 1 MB -> rounded integer KB (e.g. '285 KB')
 * - 1 MB <= bytes < 1 GB -> 1 decimal place MB (e.g. '3.0 MB', '791.8 MB')
 * - >= 1 GB -> 1 decimal place GB (e.g. '1.2 GB')
 */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }

  if (bytes < KB) {
    const roundedBytes = Math.round(bytes);
    if (roundedBytes < KB) {
      return `${roundedBytes} B`;
    }
    return '1 KB';
  }

  if (bytes < MB) {
    const roundedKb = Math.round(bytes / KB);
    if (roundedKb >= KB) {
      return '1.0 MB';
    }
    return `${roundedKb} KB`;
  }

  if (bytes < GB) {
    const mb = bytes / MB;
    const roundedMb = Number(mb.toFixed(1));
    if (roundedMb >= KB) {
      return '1.0 GB';
    }
    return `${mb.toFixed(1)} MB`;
  }

  const gb = bytes / GB;
  return `${gb.toFixed(1)} GB`;
}

/**
 * Computes normalized percentage widths for the multi-color segmented bar:
 * - Drops zero / non-positive categories
 * - Guarantees a minimum visible width for tiny non-zero items
 * - Normalizes the sum of percentages to exactly 100
 * - Returns [] when all categories are 0
 */
export function computeStorageSegments(
  categories: readonly Pick<StorageCategorySummary, 'id' | 'label' | 'color' | 'bytes'>[],
  options?: {minVisiblePercent?: number},
): StorageSegment[] {
  const nonEmpty = categories.filter(item => Number.isFinite(item.bytes) && item.bytes > 0);
  if (nonEmpty.length === 0) {
    return [];
  }

  if (nonEmpty.length === 1) {
    const only = nonEmpty[0];
    return [
      {
        id: only.id,
        label: only.label,
        color: only.color,
        bytes: only.bytes,
        percent: 100,
      },
    ];
  }

  const requestedMin = options?.minVisiblePercent ?? 2.5;
  const minVisible = Math.max(
    0,
    Math.min(requestedMin, 100 / nonEmpty.length),
  );

  const locked = new Map<number, number>();
  let changed = true;

  while (changed) {
    changed = false;
    let lockedTotal = 0;
    for (const val of locked.values()) {
      lockedTotal += val;
    }
    const remainingPercent = Math.max(0, 100 - lockedTotal);

    let unlockedBytes = 0;
    for (let i = 0; i < nonEmpty.length; i += 1) {
      if (!locked.has(i)) {
        unlockedBytes += nonEmpty[i].bytes;
      }
    }

    if (unlockedBytes <= 0) break;

    for (let i = 0; i < nonEmpty.length; i += 1) {
      if (locked.has(i)) continue;
      const share = (nonEmpty[i].bytes / unlockedBytes) * remainingPercent;
      if (share < minVisible) {
        locked.set(i, minVisible);
        changed = true;
      }
    }
  }

  let lockedTotal = 0;
  for (const val of locked.values()) {
    lockedTotal += val;
  }
  const remainingPercent = Math.max(0, 100 - lockedTotal);

  let unlockedBytes = 0;
  for (let i = 0; i < nonEmpty.length; i += 1) {
    if (!locked.has(i)) {
      unlockedBytes += nonEmpty[i].bytes;
    }
  }

  const percents: number[] = new Array(nonEmpty.length).fill(0);
  for (let i = 0; i < nonEmpty.length; i += 1) {
    const fixed = locked.get(i);
    if (fixed !== undefined) {
      percents[i] = fixed;
    } else if (unlockedBytes > 0) {
      percents[i] = (nonEmpty[i].bytes / unlockedBytes) * remainingPercent;
    } else {
      percents[i] = remainingPercent / Math.max(1, nonEmpty.length - locked.size);
    }
  }

  // Eliminate floating-point drift so the total is strictly 100
  const sum = percents.reduce((acc, v) => acc + v, 0);
  const diff = 100 - sum;
  if (Math.abs(diff) > 0) {
    let largestIdx = 0;
    for (let i = 1; i < percents.length; i += 1) {
      if (percents[i] > percents[largestIdx]) {
        largestIdx = i;
      }
    }
    percents[largestIdx] = Math.max(0, percents[largestIdx] + diff);
  }

  return nonEmpty.map((item, idx) => ({
    id: item.id,
    label: item.label,
    color: item.color,
    bytes: item.bytes,
    percent: percents[idx],
  }));
}

/**
 * Builds the concise subtitle below the hero storage figure, e.g.
 * '128 个房间地形 · 45 枚徽章 · 12 份玩家资料'.
 */
export function buildStorageOverviewSummary(
  categories: readonly Pick<StorageCategorySummary, 'id' | 'bytes' | 'entryCount' | 'measured'>[],
  locale?: SupportedLocale,
): string {
  const opts = locale ? {lng: locale} : undefined;
  const parts: string[] = [];
  let hasMeasuredBytes = false;

  for (const cat of categories) {
    if (Number.isFinite(cat.bytes) && cat.bytes > 0) {
      hasMeasuredBytes = true;
    }
    const count = Number.isFinite(cat.entryCount) ? Math.max(0, Math.floor(cat.entryCount)) : 0;
    if (count > 0) {
      parts.push(tDynamic(`tools.storage.units.${cat.id}`, {count, ...opts}));
    }
  }

  if (parts.length > 0) {
    return parts.join(' · ');
  }

  if (hasMeasuredBytes) {
    return t('tools.storage.cachedOfflineData', opts);
  }

  return t('tools.storage.noLocalCache', opts);
}

/**
 * Resolves a managed cache domain's byte size lazily:
 * - Returns `0` immediately when `entryCount <= 0` without invoking fallback serialization.
 * - Returns positive `diskBytes` directly without invoking fallback serialization.
 * - Calls `getFallbackMemoryBytes()` only when entries exist in memory and no positive disk size is available.
 */
export function resolveManagedBytes(
  entryCount: number,
  diskBytes: number | null,
  getFallbackMemoryBytes: () => number,
): number {
  if (!Number.isFinite(entryCount) || entryCount <= 0) {
    return 0;
  }
  if (diskBytes !== null && Number.isFinite(diskBytes) && diskBytes > 0) {
    return diskBytes;
  }
  const fallback = getFallbackMemoryBytes();
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
}

/**
 * Resolves a managed cache domain's byte size without forcing hydration or flush:
 * - When not hydrated and a positive disk file size is available, returns `diskBytes` immediately
 *   without touching entry counts or serialization.
 * - Otherwise delegates to lazy `resolveManagedBytes(...)` using the current in-memory count.
 */
export function resolveFastManagedBytes(params: {
  hydrated: boolean;
  diskBytes: number | null;
  getEntryCount: () => number;
  getFallbackMemoryBytes: () => number;
}): number {
  const safeDisk =
    params.diskBytes !== null && Number.isFinite(params.diskBytes) && params.diskBytes > 0
      ? params.diskBytes
      : null;
  if (!params.hydrated && safeDisk !== null) {
    return safeDisk;
  }
  return resolveManagedBytes(params.getEntryCount(), safeDisk, params.getFallbackMemoryBytes);
}
