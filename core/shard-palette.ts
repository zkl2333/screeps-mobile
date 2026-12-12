export type ShardThemeAppearance = 'dark' | 'light';

export interface ShardColorSwatch {
  dark: string;
  light: string;
  darkSoft: string;
  lightSoft: string;
}

const SHARD_SWATCHES: readonly ShardColorSwatch[] = [
  // 0: Blue (shard2 primary)
  {
    dark: '#0A84FF',
    light: '#007AFF',
    darkSoft: 'rgba(10, 132, 255, 0.16)',
    lightSoft: 'rgba(0, 122, 255, 0.14)',
  },
  // 1: Green (shardX primary)
  {
    dark: '#30D158',
    light: '#34C759',
    darkSoft: 'rgba(48, 209, 88, 0.16)',
    lightSoft: 'rgba(52, 199, 89, 0.14)',
  },
  // 2: Orange (shard3 primary)
  {
    dark: '#FF9F0A',
    light: '#FF9500',
    darkSoft: 'rgba(255, 159, 10, 0.16)',
    lightSoft: 'rgba(255, 149, 0, 0.14)',
  },
  // 3: Purple (shard0 primary)
  {
    dark: '#BF5AF2',
    light: '#AF52DE',
    darkSoft: 'rgba(191, 90, 242, 0.18)',
    lightSoft: 'rgba(175, 82, 222, 0.14)',
  },
  // 4: Teal / Cyan (shard1 primary)
  {
    dark: '#40C8E0',
    light: '#0099B8',
    darkSoft: 'rgba(64, 200, 224, 0.16)',
    lightSoft: 'rgba(0, 153, 184, 0.14)',
  },
  // 5: Pink / Rose (additional / seasonal shards)
  {
    dark: '#FF375F',
    light: '#E52B50',
    darkSoft: 'rgba(255, 55, 95, 0.16)',
    lightSoft: 'rgba(229, 43, 80, 0.14)',
  },
];

const NAMED_SHARD_SLOTS: Record<string, number> = {
  shard2: 0,
  shardx: 1,
  shard3: 2,
  shard0: 3,
  shard1: 4,
};

function hashShardName(name: string): number {
  let hash = 2166136261;
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function normalizeShardKey(shard: string): string {
  return shard.trim().toLowerCase();
}

export function compareShardName(a: string, b: string): number {
  const ma = /^shard(\d+)$/i.exec(a);
  const mb = /^shard(\d+)$/i.exec(b);
  if (ma && mb) return Number(ma[1]) - Number(mb[1]);
  if (ma) return -1;
  if (mb) return 1;
  return a.localeCompare(b);
}

function resolveDefaultSlot(shard: string): number {
  const key = normalizeShardKey(shard);
  if (key in NAMED_SHARD_SLOTS) {
    return NAMED_SHARD_SLOTS[key];
  }
  if (!key) return 0;
  return hashShardName(key) % SHARD_SWATCHES.length;
}

export function resolveShardSwatch(
  shard: string,
  orderedShards?: readonly string[],
): ShardColorSwatch {
  if (!orderedShards || orderedShards.length === 0) {
    return SHARD_SWATCHES[resolveDefaultSlot(shard)];
  }
  const slotMap = buildShardSlotMap(orderedShards);
  const key = normalizeShardKey(shard);
  const slot = slotMap[key] ?? resolveDefaultSlot(shard);
  return SHARD_SWATCHES[slot % SHARD_SWATCHES.length];
}

function buildShardSlotMap(orderedShards: readonly string[]): Record<string, number> {
  const slotMap: Record<string, number> = {};
  const usedSlots = new Set<number>();
  const uniqueShards: string[] = [];
  const seenKeys = new Set<string>();

  for (const raw of orderedShards) {
    const key = normalizeShardKey(raw);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    uniqueShards.push(key);
  }

  // Pass 1: reserve explicit slots for known shard names so standard shards stay consistent everywhere
  for (const key of uniqueShards) {
    if (key in NAMED_SHARD_SLOTS) {
      const slot = NAMED_SHARD_SLOTS[key];
      slotMap[key] = slot;
      usedSlots.add(slot);
    }
  }

  // Pass 2: assign remaining shards deterministically, preferring unused slots first to avoid collisions
  for (const key of uniqueShards) {
    if (key in slotMap) continue;
    const preferred = hashShardName(key) % SHARD_SWATCHES.length;
    if (!usedSlots.has(preferred)) {
      slotMap[key] = preferred;
      usedSlots.add(preferred);
      continue;
    }
    let chosen = preferred;
    for (let offset = 1; offset < SHARD_SWATCHES.length; offset++) {
      const candidate = (preferred + offset) % SHARD_SWATCHES.length;
      if (!usedSlots.has(candidate)) {
        chosen = candidate;
        break;
      }
    }
    slotMap[key] = chosen;
    usedSlots.add(chosen);
  }

  return slotMap;
}

export function buildShardColorMap(
  shards: readonly string[],
  appearance: ShardThemeAppearance,
): Record<string, string> {
  const slotMap = buildShardSlotMap(shards);
  const out: Record<string, string> = {};
  for (const raw of shards) {
    const key = normalizeShardKey(raw);
    if (!key) continue;
    const swatch = SHARD_SWATCHES[(slotMap[key] ?? resolveDefaultSlot(raw)) % SHARD_SWATCHES.length];
    out[raw] = appearance === 'light' ? swatch.light : swatch.dark;
  }
  return out;
}

export function getShardColor(
  shard: string,
  appearance: ShardThemeAppearance,
  colorMap?: Readonly<Record<string, string>>,
): string {
  if (colorMap && shard in colorMap) {
    return colorMap[shard];
  }
  const swatch = resolveShardSwatch(shard);
  return appearance === 'light' ? swatch.light : swatch.dark;
}

export function getShardSoftColor(
  shard: string,
  appearance: ShardThemeAppearance,
  orderedShards?: readonly string[],
): string {
  const swatch = resolveShardSwatch(shard, orderedShards);
  return appearance === 'light' ? swatch.lightSoft : swatch.darkSoft;
}
