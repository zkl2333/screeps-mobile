import {
  resources as glossaryResources,
  type ResourceCategory,
  type ResourceCode,
} from 'screeps-glossary';
import type {SupportedLocale} from './i18n/index.ts';
import {
  CREEP_BODY_BOOST_SPECS,
  CREEP_BODY_PART_COLORS,
  CREEP_BODY_PART_LABELS,
  getCreepBodyBoostHint,
  type CreepBodyBoostSpec,
} from './live-room-inspector.ts';
import {
  OFFICIAL_COMMODITY_CATALOG,
  OFFICIAL_COMPOUND_CATALOG,
} from './market.ts';

export const LAB_BOOST_COMPOUND_COST = 30;
export const LAB_BOOST_ENERGY_COST = 20;
export const LAB_REACTION_BATCH_AMOUNT = 5;

export interface LabRecipe {
  kind: 'lab';
  output: ResourceCode;
  inputs: readonly [ResourceCode, ResourceCode];
  cooldown: number;
  batchAmount: number;
}

export interface FactoryRecipeComponent {
  resource: ResourceCode;
  amount: number;
}

export interface FactoryRecipe {
  kind: 'factory';
  output: ResourceCode;
  level?: number;
  amount: number;
  cooldown: number;
  components: readonly FactoryRecipeComponent[];
  isDecompression?: boolean;
}

export type ResourceSourceType = 'base' | 'mineral' | 'deposit' | 'account';

export type ResourceRecipeResult =
  | (LabRecipe & {decompressRecipe?: FactoryRecipe})
  | FactoryRecipe
  | {
      kind: 'source';
      output: string;
      sourceType: ResourceSourceType;
      decompressRecipe?: FactoryRecipe;
    }
  | {
      kind: 'unknown';
      output: string;
    };

export type ResourceUsedInItem =
  | {
      kind: 'lab';
      output: ResourceCode;
      partner: ResourceCode;
      cooldown: number;
      tier: 0 | 1 | 2 | 3;
    }
  | {
      kind: 'factory';
      output: ResourceCode;
      level?: number;
      amount: number;
      cooldown: number;
      requiredAmount: number;
      isDecompression: boolean;
    };

export interface ResourceBoostDetail {
  code: ResourceCode;
  tier: 1 | 2 | 3;
  partType: CreepBodyBoostSpec['partType'];
  partLabel: string;
  partColor: string;
  effectKey: string;
  value: string;
  multiplier: number;
  effectText: string;
  mineralCost: number;
  energyCost: number;
}

export interface ResourceClassification {
  code: string;
  isKnown: boolean;
  glossaryCategory: ResourceCategory | null;
  boostTier: 1 | 2 | 3 | null;
  isLabIntermediary: boolean;
  factoryLevel: number | null;
  isPowerResource: boolean;
}

export interface ResourceRecipeTreeNode {
  id: string;
  code: string;
  amount: number;
  depth: number;
  recipe: LabRecipe | FactoryRecipe | null;
  children: ResourceRecipeTreeNode[];
}

export const LAB_RECIPES: readonly LabRecipe[] = [
  // Base intermediary compounds & Ghodium
  {kind: 'lab', output: 'OH', inputs: ['H', 'O'], cooldown: 20, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'ZK', inputs: ['Z', 'K'], cooldown: 5, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'UL', inputs: ['U', 'L'], cooldown: 5, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'G', inputs: ['ZK', 'UL'], cooldown: 5, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  // T1 compounds
  {kind: 'lab', output: 'UH', inputs: ['U', 'H'], cooldown: 10, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'UO', inputs: ['U', 'O'], cooldown: 10, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'KH', inputs: ['K', 'H'], cooldown: 10, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'KO', inputs: ['K', 'O'], cooldown: 10, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'LH', inputs: ['L', 'H'], cooldown: 15, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'LO', inputs: ['L', 'O'], cooldown: 10, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'ZH', inputs: ['Z', 'H'], cooldown: 20, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'ZO', inputs: ['Z', 'O'], cooldown: 10, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'GH', inputs: ['G', 'H'], cooldown: 10, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'GO', inputs: ['G', 'O'], cooldown: 10, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  // T2 compounds
  {kind: 'lab', output: 'UH2O', inputs: ['UH', 'OH'], cooldown: 5, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'UHO2', inputs: ['UO', 'OH'], cooldown: 5, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'KH2O', inputs: ['KH', 'OH'], cooldown: 5, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'KHO2', inputs: ['KO', 'OH'], cooldown: 5, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'LH2O', inputs: ['LH', 'OH'], cooldown: 10, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'LHO2', inputs: ['LO', 'OH'], cooldown: 5, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'ZH2O', inputs: ['ZH', 'OH'], cooldown: 40, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'ZHO2', inputs: ['ZO', 'OH'], cooldown: 5, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'GH2O', inputs: ['GH', 'OH'], cooldown: 15, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'GHO2', inputs: ['GO', 'OH'], cooldown: 30, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  // T3 compounds
  {kind: 'lab', output: 'XUH2O', inputs: ['UH2O', 'X'], cooldown: 60, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'XUHO2', inputs: ['UHO2', 'X'], cooldown: 60, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'XKH2O', inputs: ['KH2O', 'X'], cooldown: 60, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'XKHO2', inputs: ['KHO2', 'X'], cooldown: 60, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'XLH2O', inputs: ['LH2O', 'X'], cooldown: 65, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'XLHO2', inputs: ['LHO2', 'X'], cooldown: 60, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'XZH2O', inputs: ['ZH2O', 'X'], cooldown: 160, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'XZHO2', inputs: ['ZHO2', 'X'], cooldown: 60, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'XGH2O', inputs: ['GH2O', 'X'], cooldown: 80, batchAmount: LAB_REACTION_BATCH_AMOUNT},
  {kind: 'lab', output: 'XGHO2', inputs: ['GHO2', 'X'], cooldown: 150, batchAmount: LAB_REACTION_BATCH_AMOUNT},
];

export const FACTORY_PRODUCTION_RECIPES: readonly FactoryRecipe[] = [
  // Compressed resources
  {
    kind: 'factory',
    output: 'battery',
    amount: 50,
    cooldown: 10,
    components: [{resource: 'energy', amount: 600}],
  },
  {
    kind: 'factory',
    output: 'utrium_bar',
    amount: 100,
    cooldown: 20,
    components: [
      {resource: 'U', amount: 500},
      {resource: 'energy', amount: 200},
    ],
  },
  {
    kind: 'factory',
    output: 'lemergium_bar',
    amount: 100,
    cooldown: 20,
    components: [
      {resource: 'L', amount: 500},
      {resource: 'energy', amount: 200},
    ],
  },
  {
    kind: 'factory',
    output: 'zynthium_bar',
    amount: 100,
    cooldown: 20,
    components: [
      {resource: 'Z', amount: 500},
      {resource: 'energy', amount: 200},
    ],
  },
  {
    kind: 'factory',
    output: 'keanium_bar',
    amount: 100,
    cooldown: 20,
    components: [
      {resource: 'K', amount: 500},
      {resource: 'energy', amount: 200},
    ],
  },
  {
    kind: 'factory',
    output: 'ghodium_melt',
    amount: 100,
    cooldown: 20,
    components: [
      {resource: 'G', amount: 500},
      {resource: 'energy', amount: 200},
    ],
  },
  {
    kind: 'factory',
    output: 'oxidant',
    amount: 100,
    cooldown: 20,
    components: [
      {resource: 'O', amount: 500},
      {resource: 'energy', amount: 200},
    ],
  },
  {
    kind: 'factory',
    output: 'reductant',
    amount: 100,
    cooldown: 20,
    components: [
      {resource: 'H', amount: 500},
      {resource: 'energy', amount: 200},
    ],
  },
  {
    kind: 'factory',
    output: 'purifier',
    amount: 100,
    cooldown: 20,
    components: [
      {resource: 'X', amount: 500},
      {resource: 'energy', amount: 200},
    ],
  },
  // Neutral / regional composites
  {
    kind: 'factory',
    output: 'composite',
    level: 1,
    amount: 20,
    cooldown: 50,
    components: [
      {resource: 'utrium_bar', amount: 20},
      {resource: 'zynthium_bar', amount: 20},
      {resource: 'energy', amount: 20},
    ],
  },
  {
    kind: 'factory',
    output: 'crystal',
    level: 2,
    amount: 6,
    cooldown: 21,
    components: [
      {resource: 'lemergium_bar', amount: 6},
      {resource: 'keanium_bar', amount: 6},
      {resource: 'purifier', amount: 6},
      {resource: 'energy', amount: 45},
    ],
  },
  {
    kind: 'factory',
    output: 'liquid',
    level: 3,
    amount: 12,
    cooldown: 60,
    components: [
      {resource: 'oxidant', amount: 12},
      {resource: 'reductant', amount: 12},
      {resource: 'ghodium_melt', amount: 12},
      {resource: 'energy', amount: 90},
    ],
  },
  // Mechanics chain (metal)
  {
    kind: 'factory',
    output: 'alloy',
    amount: 20,
    cooldown: 8,
    components: [
      {resource: 'zynthium_bar', amount: 20},
      {resource: 'metal', amount: 100},
      {resource: 'energy', amount: 40},
    ],
  },
  {
    kind: 'factory',
    output: 'tube',
    level: 1,
    amount: 2,
    cooldown: 45,
    components: [
      {resource: 'alloy', amount: 40},
      {resource: 'zynthium_bar', amount: 16},
      {resource: 'energy', amount: 8},
    ],
  },
  {
    kind: 'factory',
    output: 'fixtures',
    level: 2,
    amount: 1,
    cooldown: 115,
    components: [
      {resource: 'composite', amount: 20},
      {resource: 'alloy', amount: 41},
      {resource: 'oxidant', amount: 161},
      {resource: 'energy', amount: 8},
    ],
  },
  {
    kind: 'factory',
    output: 'frame',
    level: 3,
    amount: 1,
    cooldown: 125,
    components: [
      {resource: 'fixtures', amount: 2},
      {resource: 'tube', amount: 4},
      {resource: 'reductant', amount: 330},
      {resource: 'zynthium_bar', amount: 31},
      {resource: 'energy', amount: 16},
    ],
  },
  {
    kind: 'factory',
    output: 'hydraulics',
    level: 4,
    amount: 1,
    cooldown: 800,
    components: [
      {resource: 'liquid', amount: 150},
      {resource: 'fixtures', amount: 3},
      {resource: 'tube', amount: 15},
      {resource: 'purifier', amount: 208},
      {resource: 'energy', amount: 32},
    ],
  },
  {
    kind: 'factory',
    output: 'machine',
    level: 5,
    amount: 1,
    cooldown: 600,
    components: [
      {resource: 'hydraulics', amount: 1},
      {resource: 'frame', amount: 2},
      {resource: 'fixtures', amount: 3},
      {resource: 'tube', amount: 12},
      {resource: 'energy', amount: 64},
    ],
  },
  // Biology chain (biomass)
  {
    kind: 'factory',
    output: 'cell',
    amount: 20,
    cooldown: 8,
    components: [
      {resource: 'lemergium_bar', amount: 20},
      {resource: 'biomass', amount: 100},
      {resource: 'energy', amount: 40},
    ],
  },
  {
    kind: 'factory',
    output: 'phlegm',
    level: 1,
    amount: 2,
    cooldown: 35,
    components: [
      {resource: 'cell', amount: 20},
      {resource: 'oxidant', amount: 36},
      {resource: 'lemergium_bar', amount: 16},
      {resource: 'energy', amount: 8},
    ],
  },
  {
    kind: 'factory',
    output: 'tissue',
    level: 2,
    amount: 2,
    cooldown: 164,
    components: [
      {resource: 'phlegm', amount: 10},
      {resource: 'cell', amount: 10},
      {resource: 'reductant', amount: 110},
      {resource: 'energy', amount: 16},
    ],
  },
  {
    kind: 'factory',
    output: 'muscle',
    level: 3,
    amount: 1,
    cooldown: 250,
    components: [
      {resource: 'tissue', amount: 3},
      {resource: 'phlegm', amount: 3},
      {resource: 'zynthium_bar', amount: 50},
      {resource: 'reductant', amount: 50},
      {resource: 'energy', amount: 16},
    ],
  },
  {
    kind: 'factory',
    output: 'organoid',
    level: 4,
    amount: 1,
    cooldown: 800,
    components: [
      {resource: 'muscle', amount: 1},
      {resource: 'tissue', amount: 5},
      {resource: 'purifier', amount: 208},
      {resource: 'oxidant', amount: 256},
      {resource: 'energy', amount: 32},
    ],
  },
  {
    kind: 'factory',
    output: 'organism',
    level: 5,
    amount: 1,
    cooldown: 600,
    components: [
      {resource: 'organoid', amount: 1},
      {resource: 'liquid', amount: 150},
      {resource: 'tissue', amount: 6},
      {resource: 'cell', amount: 310},
      {resource: 'energy', amount: 64},
    ],
  },
  // Electronics chain (silicon)
  {
    kind: 'factory',
    output: 'wire',
    amount: 20,
    cooldown: 8,
    components: [
      {resource: 'utrium_bar', amount: 20},
      {resource: 'silicon', amount: 100},
      {resource: 'energy', amount: 40},
    ],
  },
  {
    kind: 'factory',
    output: 'switch',
    level: 1,
    amount: 5,
    cooldown: 70,
    components: [
      {resource: 'wire', amount: 40},
      {resource: 'oxidant', amount: 95},
      {resource: 'utrium_bar', amount: 35},
      {resource: 'energy', amount: 20},
    ],
  },
  {
    kind: 'factory',
    output: 'transistor',
    level: 2,
    amount: 1,
    cooldown: 59,
    components: [
      {resource: 'switch', amount: 4},
      {resource: 'wire', amount: 15},
      {resource: 'reductant', amount: 85},
      {resource: 'energy', amount: 8},
    ],
  },
  {
    kind: 'factory',
    output: 'microchip',
    level: 3,
    amount: 1,
    cooldown: 250,
    components: [
      {resource: 'transistor', amount: 2},
      {resource: 'composite', amount: 50},
      {resource: 'wire', amount: 117},
      {resource: 'purifier', amount: 25},
      {resource: 'energy', amount: 16},
    ],
  },
  {
    kind: 'factory',
    output: 'circuit',
    level: 4,
    amount: 1,
    cooldown: 800,
    components: [
      {resource: 'microchip', amount: 1},
      {resource: 'transistor', amount: 5},
      {resource: 'switch', amount: 4},
      {resource: 'oxidant', amount: 115},
      {resource: 'energy', amount: 32},
    ],
  },
  {
    kind: 'factory',
    output: 'device',
    level: 5,
    amount: 1,
    cooldown: 600,
    components: [
      {resource: 'circuit', amount: 1},
      {resource: 'microchip', amount: 3},
      {resource: 'crystal', amount: 110},
      {resource: 'ghodium_melt', amount: 150},
      {resource: 'energy', amount: 64},
    ],
  },
  // Alchemy chain (mist)
  {
    kind: 'factory',
    output: 'condensate',
    amount: 20,
    cooldown: 8,
    components: [
      {resource: 'keanium_bar', amount: 20},
      {resource: 'mist', amount: 100},
      {resource: 'energy', amount: 40},
    ],
  },
  {
    kind: 'factory',
    output: 'concentrate',
    level: 1,
    amount: 3,
    cooldown: 41,
    components: [
      {resource: 'condensate', amount: 30},
      {resource: 'keanium_bar', amount: 15},
      {resource: 'reductant', amount: 54},
      {resource: 'energy', amount: 12},
    ],
  },
  {
    kind: 'factory',
    output: 'extract',
    level: 2,
    amount: 2,
    cooldown: 128,
    components: [
      {resource: 'concentrate', amount: 10},
      {resource: 'condensate', amount: 30},
      {resource: 'oxidant', amount: 60},
      {resource: 'energy', amount: 16},
    ],
  },
  {
    kind: 'factory',
    output: 'spirit',
    level: 3,
    amount: 1,
    cooldown: 200,
    components: [
      {resource: 'extract', amount: 2},
      {resource: 'concentrate', amount: 6},
      {resource: 'reductant', amount: 90},
      {resource: 'purifier', amount: 20},
      {resource: 'energy', amount: 16},
    ],
  },
  {
    kind: 'factory',
    output: 'emanation',
    level: 4,
    amount: 1,
    cooldown: 800,
    components: [
      {resource: 'spirit', amount: 2},
      {resource: 'extract', amount: 2},
      {resource: 'concentrate', amount: 3},
      {resource: 'keanium_bar', amount: 112},
      {resource: 'energy', amount: 32},
    ],
  },
  {
    kind: 'factory',
    output: 'essence',
    level: 5,
    amount: 1,
    cooldown: 600,
    components: [
      {resource: 'emanation', amount: 1},
      {resource: 'spirit', amount: 3},
      {resource: 'crystal', amount: 110},
      {resource: 'ghodium_melt', amount: 150},
      {resource: 'energy', amount: 64},
    ],
  },
];

export const FACTORY_DECOMPRESSION_RECIPES: readonly FactoryRecipe[] = [
  {
    kind: 'factory',
    output: 'energy',
    amount: 500,
    cooldown: 10,
    components: [{resource: 'battery', amount: 50}],
    isDecompression: true,
  },
  {
    kind: 'factory',
    output: 'H',
    amount: 500,
    cooldown: 20,
    components: [
      {resource: 'reductant', amount: 100},
      {resource: 'energy', amount: 200},
    ],
    isDecompression: true,
  },
  {
    kind: 'factory',
    output: 'O',
    amount: 500,
    cooldown: 20,
    components: [
      {resource: 'oxidant', amount: 100},
      {resource: 'energy', amount: 200},
    ],
    isDecompression: true,
  },
  {
    kind: 'factory',
    output: 'U',
    amount: 500,
    cooldown: 20,
    components: [
      {resource: 'utrium_bar', amount: 100},
      {resource: 'energy', amount: 200},
    ],
    isDecompression: true,
  },
  {
    kind: 'factory',
    output: 'L',
    amount: 500,
    cooldown: 20,
    components: [
      {resource: 'lemergium_bar', amount: 100},
      {resource: 'energy', amount: 200},
    ],
    isDecompression: true,
  },
  {
    kind: 'factory',
    output: 'K',
    amount: 500,
    cooldown: 20,
    components: [
      {resource: 'keanium_bar', amount: 100},
      {resource: 'energy', amount: 200},
    ],
    isDecompression: true,
  },
  {
    kind: 'factory',
    output: 'Z',
    amount: 500,
    cooldown: 20,
    components: [
      {resource: 'zynthium_bar', amount: 100},
      {resource: 'energy', amount: 200},
    ],
    isDecompression: true,
  },
  {
    kind: 'factory',
    output: 'X',
    amount: 500,
    cooldown: 20,
    components: [
      {resource: 'purifier', amount: 100},
      {resource: 'energy', amount: 200},
    ],
    isDecompression: true,
  },
  {
    kind: 'factory',
    output: 'G',
    amount: 500,
    cooldown: 20,
    components: [
      {resource: 'ghodium_melt', amount: 100},
      {resource: 'energy', amount: 200},
    ],
    isDecompression: true,
  },
];

export const FACTORY_RECIPES: readonly FactoryRecipe[] = [
  ...FACTORY_PRODUCTION_RECIPES,
  ...FACTORY_DECOMPRESSION_RECIPES,
];

const KNOWN_CODES = Object.keys(glossaryResources) as ResourceCode[];
const EXACT_CODE_SET = new Set<string>(KNOWN_CODES);
const LOWER_CODE_MAP = new Map<string, ResourceCode>(
  KNOWN_CODES.map(code => [code.toLowerCase(), code]),
);

const LAB_RECIPE_BY_OUTPUT = new Map<ResourceCode, LabRecipe>(
  LAB_RECIPES.map(recipe => [recipe.output, recipe]),
);
const FACTORY_PRODUCTION_BY_OUTPUT = new Map<ResourceCode, FactoryRecipe>(
  FACTORY_PRODUCTION_RECIPES.map(recipe => [recipe.output, recipe]),
);
const FACTORY_DECOMPRESS_BY_OUTPUT = new Map<ResourceCode, FactoryRecipe>(
  FACTORY_DECOMPRESSION_RECIPES.map(recipe => [recipe.output, recipe]),
);

const COMPOUND_ORDER = new Map<string, number>(
  OFFICIAL_COMPOUND_CATALOG.map((code, index) => [code, index]),
);
const COMMODITY_ORDER = new Map<string, number>(
  OFFICIAL_COMMODITY_CATALOG.map((code, index) => [code, index]),
);

function resolveLabTier(code: ResourceCode): 0 | 1 | 2 | 3 {
  const boost = CREEP_BODY_BOOST_SPECS[code];
  if (boost) return boost.tier;
  return 0;
}

function getCompoundOrderIndex(code: ResourceCode): number {
  if (code === 'G') return -1;
  return COMPOUND_ORDER.get(code) ?? Number.MAX_SAFE_INTEGER;
}

function getCommodityOrderIndex(code: ResourceCode): number {
  return COMMODITY_ORDER.get(code) ?? Number.MAX_SAFE_INTEGER;
}

/** Normalize a raw resource code (from route params or user data) to an official ResourceCode when known. */
export function normalizeResourceCode(rawCode: string | null | undefined): ResourceCode | null {
  if (typeof rawCode !== 'string') return null;
  const trimmed = rawCode.trim();
  if (!trimmed) return null;
  if (EXACT_CODE_SET.has(trimmed)) return trimmed as ResourceCode;
  return LOWER_CODE_MAP.get(trimmed.toLowerCase()) ?? null;
}

/** Return the primary Lab/Factory recipe or acquisition source for a resource. */
export function getResourceRecipe(rawCode: string): ResourceRecipeResult {
  const trimmed = typeof rawCode === 'string' ? rawCode.trim() : '';
  const code = normalizeResourceCode(trimmed);
  if (!code) {
    return {kind: 'unknown', output: trimmed};
  }

  const decompressRecipe = FACTORY_DECOMPRESS_BY_OUTPUT.get(code);
  const labRecipe = LAB_RECIPE_BY_OUTPUT.get(code);
  if (labRecipe) {
    return decompressRecipe ? {...labRecipe, decompressRecipe} : labRecipe;
  }

  const factoryRecipe = FACTORY_PRODUCTION_BY_OUTPUT.get(code);
  if (factoryRecipe) {
    return factoryRecipe;
  }

  const entry = glossaryResources[code];
  const category = entry?.category;
  if (
    category === 'base' ||
    category === 'mineral' ||
    category === 'deposit' ||
    category === 'account'
  ) {
    return {
      kind: 'source',
      output: code,
      sourceType: category,
      ...(decompressRecipe ? {decompressRecipe} : {}),
    };
  }

  return {kind: 'unknown', output: code};
}

/** Find all downstream Lab reactions and Factory recipes that consume `rawCode`, ordered by category and tier/level. */
export function getResourceUsedIn(rawCode: string): ResourceUsedInItem[] {
  const code = normalizeResourceCode(rawCode);
  if (!code) return [];

  const labItems: ResourceUsedInItem[] = [];
  for (const recipe of LAB_RECIPES) {
    if (recipe.inputs[0] === code || recipe.inputs[1] === code) {
      const partner = recipe.inputs[0] === code ? recipe.inputs[1] : recipe.inputs[0];
      labItems.push({
        kind: 'lab',
        output: recipe.output,
        partner,
        cooldown: recipe.cooldown,
        tier: resolveLabTier(recipe.output),
      });
    }
  }

  labItems.sort((a, b) => {
    if (a.kind !== 'lab' || b.kind !== 'lab') return 0;
    if (a.tier !== b.tier) return a.tier - b.tier;
    return getCompoundOrderIndex(a.output) - getCompoundOrderIndex(b.output);
  });

  const factoryItems: Extract<ResourceUsedInItem, {kind: 'factory'}>[] = [];
  for (const recipe of FACTORY_RECIPES) {
    const matched = recipe.components.find(component => component.resource === code);
    if (!matched) continue;
    factoryItems.push({
      kind: 'factory',
      output: recipe.output,
      ...(recipe.level !== undefined ? {level: recipe.level} : {}),
      amount: recipe.amount,
      cooldown: recipe.cooldown,
      requiredAmount: matched.amount,
      isDecompression: Boolean(recipe.isDecompression),
    });
  }

  factoryItems.sort((a, b) => {
    if (a.isDecompression !== b.isDecompression) {
      return Number(a.isDecompression) - Number(b.isDecompression);
    }
    const levelA = a.level ?? 0;
    const levelB = b.level ?? 0;
    if (levelA !== levelB) return levelA - levelB;

    const catA = glossaryResources[a.output]?.category === 'compressed' ? 0 : 1;
    const catB = glossaryResources[b.output]?.category === 'compressed' ? 0 : 1;
    if (catA !== catB) return catA - catB;

    return getCommodityOrderIndex(a.output) - getCommodityOrderIndex(b.output);
  });

  return [...labItems, ...factoryItems];
}

/** Return Creep body boost details for the 30 boost compounds, or null otherwise. */
export function getResourceBoostDetail(
  rawCode: string,
  locale?: SupportedLocale,
): ResourceBoostDetail | null {
  const code = normalizeResourceCode(rawCode);
  if (!code) return null;
  const spec = CREEP_BODY_BOOST_SPECS[code];
  if (!spec) return null;
  const effectText = getCreepBodyBoostHint(code, locale) ?? spec.value;
  return {
    code,
    tier: spec.tier,
    partType: spec.partType,
    partLabel: CREEP_BODY_PART_LABELS[spec.partType] ?? spec.partType.toUpperCase(),
    partColor: CREEP_BODY_PART_COLORS[spec.partType] ?? '#94A3B8',
    effectKey: spec.effectKey,
    value: spec.value,
    multiplier: spec.multiplier,
    effectText,
    mineralCost: LAB_BOOST_COMPOUND_COST,
    energyCost: LAB_BOOST_ENERGY_COST,
  };
}

/** Return structural classification metadata for badges and header tags. */
export function getResourceClassification(rawCode: string): ResourceClassification {
  const trimmed = typeof rawCode === 'string' ? rawCode.trim() : '';
  const code = normalizeResourceCode(trimmed);
  if (!code) {
    return {
      code: trimmed,
      isKnown: false,
      glossaryCategory: null,
      boostTier: null,
      isLabIntermediary: false,
      factoryLevel: null,
      isPowerResource: false,
    };
  }

  const entry = glossaryResources[code];
  const boostSpec = CREEP_BODY_BOOST_SPECS[code];
  const factoryRecipe = FACTORY_PRODUCTION_BY_OUTPUT.get(code);
  const glossaryCategory = entry?.category ?? null;
  const isLabIntermediary = code === 'OH' || code === 'ZK' || code === 'UL';
  const factoryLevel =
    factoryRecipe && glossaryCategory === 'commodity'
      ? (factoryRecipe.level ?? 0)
      : null;

  return {
    code,
    isKnown: true,
    glossaryCategory,
    boostTier: boostSpec ? boostSpec.tier : null,
    isLabIntermediary,
    factoryLevel,
    isPowerResource: code === 'power' || code === 'ops',
  };
}

function normalizeRecipeAmount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (Number.isInteger(value)) return value;
  return Math.round(value * 1e9) / 1e9;
}

function findProductionRecipe(code: string): LabRecipe | FactoryRecipe | null {
  const normalized = normalizeResourceCode(code);
  if (!normalized) return null;
  return (
    LAB_RECIPE_BY_OUTPUT.get(normalized) ??
    FACTORY_PRODUCTION_BY_OUTPUT.get(normalized) ??
    null
  );
}

function buildRecipeTreeNode(
  rawCode: string,
  amount: number,
  depth: number,
  id: string,
  visited: ReadonlySet<string>,
): ResourceRecipeTreeNode {
  const normalized = normalizeResourceCode(rawCode);
  const resolvedCode = normalized ?? rawCode.trim();
  const cleanAmount = normalizeRecipeAmount(amount);

  if (!resolvedCode || visited.has(resolvedCode)) {
    return {
      id,
      code: resolvedCode,
      amount: cleanAmount,
      depth,
      recipe: null,
      children: [],
    };
  }

  const recipe = findProductionRecipe(resolvedCode);
  if (!recipe) {
    return {
      id,
      code: resolvedCode,
      amount: cleanAmount,
      depth,
      recipe: null,
      children: [],
    };
  }

  const nextVisited = new Set(visited);
  nextVisited.add(resolvedCode);

  const children: ResourceRecipeTreeNode[] =
    recipe.kind === 'lab'
      ? recipe.inputs.map((inputCode, index) =>
          buildRecipeTreeNode(
            inputCode,
            (cleanAmount * recipe.batchAmount) / recipe.batchAmount,
            depth + 1,
            `${id}>${index}:${inputCode}`,
            nextVisited,
          ),
        )
      : recipe.components.map((component, index) =>
          buildRecipeTreeNode(
            component.resource,
            (cleanAmount * component.amount) / recipe.amount,
            depth + 1,
            `${id}>${index}:${component.resource}`,
            nextVisited,
          ),
        );

  return {
    id,
    code: resolvedCode,
    amount: cleanAmount,
    depth,
    recipe,
    children,
  };
}

/** Build a recursive synthesis tree for Lab and Factory production recipes (never expanding decompression). */
export function buildResourceRecipeTree(
  rawCode: string,
  targetAmount?: number,
): ResourceRecipeTreeNode {
  const normalized = normalizeResourceCode(rawCode);
  const resolvedCode = normalized ?? (typeof rawCode === 'string' ? rawCode.trim() : '');
  const rootRecipe = findProductionRecipe(resolvedCode);
  const defaultAmount = rootRecipe
    ? rootRecipe.kind === 'lab'
      ? rootRecipe.batchAmount
      : rootRecipe.amount
    : 1;
  const resolvedAmount =
    targetAmount !== undefined && Number.isFinite(targetAmount) && targetAmount > 0
      ? targetAmount
      : defaultAmount;

  return buildRecipeTreeNode(
    resolvedCode,
    resolvedAmount,
    0,
    `0:${resolvedCode}`,
    new Set<string>(),
  );
}

/** Aggregate leaf raw resource requirements across the recipe tree, sorted by descending amount then code. */
export function collectRecipeTreeRawTotals(
  root: ResourceRecipeTreeNode,
): Array<{code: string; amount: number}> {
  const totals = new Map<string, number>();

  const visit = (node: ResourceRecipeTreeNode) => {
    if (node.children.length === 0) {
      totals.set(
        node.code,
        normalizeRecipeAmount((totals.get(node.code) ?? 0) + node.amount),
      );
      return;
    }
    for (const child of node.children) {
      visit(child);
    }
  };

  visit(root);

  return [...totals.entries()]
    .map(([code, amount]) => ({code, amount}))
    .sort((a, b) => {
      if (b.amount !== a.amount) return b.amount - a.amount;
      return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
    });
}

/** Return the maximum depth (0-indexed from root) and total node count in a recipe tree. */
export function getRecipeTreeStats(
  root: ResourceRecipeTreeNode,
): {maxDepth: number; totalNodes: number} {
  let maxDepth = 0;
  let totalNodes = 0;

  const visit = (node: ResourceRecipeTreeNode) => {
    totalNodes += 1;
    if (node.depth > maxDepth) {
      maxDepth = node.depth;
    }
    for (const child of node.children) {
      visit(child);
    }
  };

  visit(root);
  return {maxDepth, totalNodes};
}

/** Return IDs of all nodes in the recipe tree that have child ingredients to expand. */
export function getAllExpandableRecipeNodeIds(root: ResourceRecipeTreeNode): string[] {
  const ids: string[] = [];

  const visit = (node: ResourceRecipeTreeNode) => {
    if (node.children.length > 0) {
      ids.push(node.id);
      for (const child of node.children) {
        visit(child);
      }
    }
  };

  visit(root);
  return ids;
}

/** Return default expanded node IDs: all expandable nodes if maxDepth <= 2, otherwise depth < maxOpenDepth (default 2). */
export function getDefaultExpandedRecipeNodeIds(
  root: ResourceRecipeTreeNode,
  maxOpenDepth?: number,
): string[] {
  const {maxDepth} = getRecipeTreeStats(root);
  if (maxOpenDepth === undefined && maxDepth <= 2) {
    return getAllExpandableRecipeNodeIds(root);
  }
  const limit = maxOpenDepth ?? 2;
  const ids: string[] = [];

  const visit = (node: ResourceRecipeTreeNode) => {
    if (node.children.length > 0 && node.depth < limit) {
      ids.push(node.id);
      for (const child of node.children) {
        visit(child);
      }
    }
  };

  visit(root);
  return ids;
}
