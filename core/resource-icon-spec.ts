export type ResourceIconTheme = 'dark' | 'light';

export type ResourceIconCategory =
  | 'account'
  | 'base'
  | 'mineral'
  | 'compressed'
  | 'neutral_commodity'
  | 'factory_mechanical'
  | 'factory_biological'
  | 'factory_electronic'
  | 'factory_mystical'
  | 'compound'
  | 'fallback';

export type MineralCode = 'H' | 'O' | 'U' | 'L' | 'K' | 'Z' | 'X' | 'G';

export type CompressedBarCode =
  | 'utrium_bar'
  | 'lemergium_bar'
  | 'zynthium_bar'
  | 'keanium_bar'
  | 'ghodium_melt'
  | 'oxidant'
  | 'reductant'
  | 'purifier';

export type CustomIconGlyph =
  // Account items (4)
  | 'pixel'
  | 'cpuUnlock'
  | 'accessKey'
  | 'token'
  // Base resources (3)
  | 'energy'
  | 'power'
  | 'ops'
  // Compressed energy (1)
  | 'battery'
  // Neutral commodities (3)
  | 'composite'
  | 'crystal'
  | 'liquid'
  // Mechanical factory chain (7)
  | 'metal'
  | 'alloy'
  | 'tube'
  | 'fixtures'
  | 'frame'
  | 'hydraulics'
  | 'machine'
  // Biological factory chain (7)
  | 'biomass'
  | 'cell'
  | 'phlegm'
  | 'tissue'
  | 'muscle'
  | 'organoid'
  | 'organism'
  // Electronic factory chain (7)
  | 'silicon'
  | 'wire'
  | 'switch'
  | 'transistor'
  | 'microchip'
  | 'circuit'
  | 'device'
  // Mystical factory chain (7)
  | 'mist'
  | 'condensate'
  | 'concentrate'
  | 'extract'
  | 'spirit'
  | 'emanation'
  | 'essence';

export type CompoundTier = 'T0' | 'T1' | 'T2' | 'T3';
export type CompoundElementFamily = 'U' | 'L' | 'K' | 'Z' | 'G' | 'OH';
export type FactoryTier = 'raw' | 'T0' | 'T1' | 'T2' | 'T3' | 'T4' | 'T5';

export interface ResourceColorPair {
  dark: string;
  light: string;
}

export interface MineralIconSpec {
  kind: 'mineral';
  code: MineralCode;
  category: 'mineral';
  color: ResourceColorPair;
  ringGlow: ResourceColorPair;
  hasDashedInnerRing: boolean;
  tierBadge: null;
}

export interface CompressedBarIconSpec {
  kind: 'compressed_bar';
  code: CompressedBarCode;
  category: 'compressed';
  letter: MineralCode;
  darkTop: string;
  darkBot: string;
  darkStroke: string;
  lightTop: string;
  lightBot: string;
  lightStroke: string;
  engraveHex: string;
  whiteBar: boolean;
  tierBadge: null;
}

export interface CompoundIconSpec {
  kind: 'compound';
  code: string;
  category: 'compound';
  family: CompoundElementFamily;
  tier: CompoundTier;
  color: ResourceColorPair;
  tierBadge: CompoundTier;
}

export interface CustomGlyphIconSpec {
  kind: 'custom';
  code: CustomIconGlyph;
  glyph: CustomIconGlyph;
  category: Exclude<ResourceIconCategory, 'mineral' | 'compound' | 'fallback'>;
  color: ResourceColorPair;
  factoryTier: FactoryTier | null;
  tierBadge: Exclude<FactoryTier, 'raw'> | null;
}

export interface FallbackIconSpec {
  kind: 'fallback';
  code: string;
  symbol: string;
  category: 'fallback';
  color: ResourceColorPair;
  tierBadge: null;
}

export type ResourceIconSpec =
  | MineralIconSpec
  | CompressedBarIconSpec
  | CompoundIconSpec
  | CustomGlyphIconSpec
  | FallbackIconSpec;

const MINERAL_SPECS: Record<MineralCode, MineralIconSpec> = {
  H: {
    kind: 'mineral',
    code: 'H',
    category: 'mineral',
    color: {dark: '#CBD5E1', light: '#64748B'},
    ringGlow: {dark: '#CBD5E1', light: '#64748B'},
    hasDashedInnerRing: false,
    tierBadge: null,
  },
  O: {
    kind: 'mineral',
    code: 'O',
    category: 'mineral',
    color: {dark: '#E2F1FF', light: '#475569'},
    ringGlow: {dark: '#BAE6FD', light: '#475569'},
    hasDashedInnerRing: false,
    tierBadge: null,
  },
  U: {
    kind: 'mineral',
    code: 'U',
    category: 'mineral',
    color: {dark: '#38BDF8', light: '#0284C7'},
    ringGlow: {dark: '#38BDF8', light: '#0284C7'},
    hasDashedInnerRing: false,
    tierBadge: null,
  },
  L: {
    kind: 'mineral',
    code: 'L',
    category: 'mineral',
    color: {dark: '#2EE59D', light: '#059669'},
    ringGlow: {dark: '#2EE59D', light: '#059669'},
    hasDashedInnerRing: false,
    tierBadge: null,
  },
  K: {
    kind: 'mineral',
    code: 'K',
    category: 'mineral',
    color: {dark: '#A78BFA', light: '#7C3AED'},
    ringGlow: {dark: '#A78BFA', light: '#7C3AED'},
    hasDashedInnerRing: false,
    tierBadge: null,
  },
  Z: {
    kind: 'mineral',
    code: 'Z',
    category: 'mineral',
    color: {dark: '#FACC15', light: '#CA8A04'},
    ringGlow: {dark: '#FACC15', light: '#CA8A04'},
    hasDashedInnerRing: false,
    tierBadge: null,
  },
  X: {
    kind: 'mineral',
    code: 'X',
    category: 'mineral',
    color: {dark: '#FF6B81', light: '#E11D48'},
    ringGlow: {dark: '#FF6B81', light: '#E11D48'},
    hasDashedInnerRing: false,
    tierBadge: null,
  },
  G: {
    kind: 'mineral',
    code: 'G',
    category: 'mineral',
    color: {dark: '#FFFFFF', light: '#334155'},
    ringGlow: {dark: '#FFFFFF', light: '#334155'},
    hasDashedInnerRing: true,
    tierBadge: null,
  },
};

const COMPRESSED_BAR_SPECS: Record<CompressedBarCode, CompressedBarIconSpec> = {
  utrium_bar: {
    kind: 'compressed_bar',
    code: 'utrium_bar',
    category: 'compressed',
    letter: 'U',
    darkTop: '#56CCF2',
    darkBot: '#0EA5E9',
    darkStroke: '#7DD3FC',
    lightTop: '#38BDF8',
    lightBot: '#0284C7',
    lightStroke: '#0284C7',
    engraveHex: '#081521',
    whiteBar: false,
    tierBadge: null,
  },
  lemergium_bar: {
    kind: 'compressed_bar',
    code: 'lemergium_bar',
    category: 'compressed',
    letter: 'L',
    darkTop: '#4ADE80',
    darkBot: '#10B981',
    darkStroke: '#86EFAC',
    lightTop: '#34D399',
    lightBot: '#059669',
    lightStroke: '#047857',
    engraveHex: '#071B13',
    whiteBar: false,
    tierBadge: null,
  },
  zynthium_bar: {
    kind: 'compressed_bar',
    code: 'zynthium_bar',
    category: 'compressed',
    letter: 'Z',
    darkTop: '#FEF08A',
    darkBot: '#EAB308',
    darkStroke: '#FEF9C3',
    lightTop: '#FDE047',
    lightBot: '#CA8A04',
    lightStroke: '#A16207',
    engraveHex: '#1C1404',
    whiteBar: false,
    tierBadge: null,
  },
  keanium_bar: {
    kind: 'compressed_bar',
    code: 'keanium_bar',
    category: 'compressed',
    letter: 'K',
    darkTop: '#C4B5FD',
    darkBot: '#8B5CF6',
    darkStroke: '#DDD6FE',
    lightTop: '#A78BFA',
    lightBot: '#7C3AED',
    lightStroke: '#6D28D9',
    engraveHex: '#140B26',
    whiteBar: false,
    tierBadge: null,
  },
  ghodium_melt: {
    kind: 'compressed_bar',
    code: 'ghodium_melt',
    category: 'compressed',
    letter: 'G',
    darkTop: '#FFFFFF',
    darkBot: '#D8E2EE',
    darkStroke: '#FFFFFF',
    lightTop: '#F8FAFC',
    lightBot: '#CBD5E1',
    lightStroke: '#64748B',
    engraveHex: '#0F172A',
    whiteBar: true,
    tierBadge: null,
  },
  oxidant: {
    kind: 'compressed_bar',
    code: 'oxidant',
    category: 'compressed',
    letter: 'O',
    darkTop: '#D5E1EE',
    darkBot: '#94A3B8',
    darkStroke: '#E2E8F0',
    lightTop: '#CBD5E1',
    lightBot: '#94A3B8',
    lightStroke: '#475569',
    engraveHex: '#0F172A',
    whiteBar: false,
    tierBadge: null,
  },
  reductant: {
    kind: 'compressed_bar',
    code: 'reductant',
    category: 'compressed',
    letter: 'H',
    darkTop: '#ABB7C8',
    darkBot: '#707F96',
    darkStroke: '#CBD5E1',
    lightTop: '#94A3B8',
    lightBot: '#64748B',
    lightStroke: '#334155',
    engraveHex: '#0C1118',
    whiteBar: false,
    tierBadge: null,
  },
  purifier: {
    kind: 'compressed_bar',
    code: 'purifier',
    category: 'compressed',
    letter: 'X',
    darkTop: '#FF859D',
    darkBot: '#F43F5E',
    darkStroke: '#FDA4AF',
    lightTop: '#FB7185',
    lightBot: '#E11D48',
    lightStroke: '#BE123C',
    engraveHex: '#1E080E',
    whiteBar: false,
    tierBadge: null,
  },
};

const MECH_COLOR: ResourceColorPair = {dark: '#E07A5F', light: '#B84A2E'};
const BIO_COLOR: ResourceColorPair = {dark: '#A3E635', light: '#4D7C0F'};
const ELEC_COLOR: ResourceColorPair = {dark: '#5B9BFF', light: '#2563EB'};
const MYST_COLOR: ResourceColorPair = {dark: '#F472B6', light: '#BE185D'};

function makeCustomSpec(
  code: CustomIconGlyph,
  category: CustomGlyphIconSpec['category'],
  color: ResourceColorPair,
  factoryTier: FactoryTier | null = null,
): CustomGlyphIconSpec {
  return {
    kind: 'custom',
    code,
    glyph: code,
    category,
    color,
    factoryTier,
    tierBadge: factoryTier && factoryTier !== 'raw' ? factoryTier : null,
  };
}

const CUSTOM_GLYPH_SPECS: Record<CustomIconGlyph, CustomGlyphIconSpec> = {
  // Account items
  pixel: makeCustomSpec('pixel', 'account', {dark: '#818CF8', light: '#6366F1'}),
  cpuUnlock: makeCustomSpec('cpuUnlock', 'account', {dark: '#34D399', light: '#059669'}),
  accessKey: makeCustomSpec('accessKey', 'account', {dark: '#38BDF8', light: '#0284C7'}),
  token: makeCustomSpec('token', 'account', {dark: '#FACC15', light: '#B45309'}),

  // Base resources
  energy: makeCustomSpec('energy', 'base', {dark: '#FFE055', light: '#D97706'}),
  power: makeCustomSpec('power', 'base', {dark: '#FF3B4E', light: '#DC2626'}),
  ops: makeCustomSpec('ops', 'base', {dark: '#FF4557', light: '#DC2626'}),

  // Compressed energy
  battery: makeCustomSpec('battery', 'compressed', {dark: '#FFE055', light: '#D97706'}),

  // Neutral commodities
  composite: makeCustomSpec('composite', 'neutral_commodity', {dark: '#E2E8F0', light: '#475569'}),
  crystal: makeCustomSpec('crystal', 'neutral_commodity', {dark: '#E0F2FE', light: '#334155'}),
  liquid: makeCustomSpec('liquid', 'neutral_commodity', {dark: '#7DD3FC', light: '#0284C7'}),

  // Mechanical factory chain
  metal: makeCustomSpec('metal', 'factory_mechanical', MECH_COLOR, 'raw'),
  alloy: makeCustomSpec('alloy', 'factory_mechanical', MECH_COLOR, 'T0'),
  tube: makeCustomSpec('tube', 'factory_mechanical', MECH_COLOR, 'T1'),
  fixtures: makeCustomSpec('fixtures', 'factory_mechanical', MECH_COLOR, 'T2'),
  frame: makeCustomSpec('frame', 'factory_mechanical', MECH_COLOR, 'T3'),
  hydraulics: makeCustomSpec('hydraulics', 'factory_mechanical', MECH_COLOR, 'T4'),
  machine: makeCustomSpec('machine', 'factory_mechanical', {dark: '#F08A6C', light: '#B84A2E'}, 'T5'),

  // Biological factory chain
  biomass: makeCustomSpec('biomass', 'factory_biological', BIO_COLOR, 'raw'),
  cell: makeCustomSpec('cell', 'factory_biological', BIO_COLOR, 'T0'),
  phlegm: makeCustomSpec('phlegm', 'factory_biological', BIO_COLOR, 'T1'),
  tissue: makeCustomSpec('tissue', 'factory_biological', BIO_COLOR, 'T2'),
  muscle: makeCustomSpec('muscle', 'factory_biological', BIO_COLOR, 'T3'),
  organoid: makeCustomSpec('organoid', 'factory_biological', BIO_COLOR, 'T4'),
  organism: makeCustomSpec('organism', 'factory_biological', {dark: '#BEF264', light: '#3F6212'}, 'T5'),

  // Electronic factory chain
  silicon: makeCustomSpec('silicon', 'factory_electronic', ELEC_COLOR, 'raw'),
  wire: makeCustomSpec('wire', 'factory_electronic', ELEC_COLOR, 'T0'),
  switch: makeCustomSpec('switch', 'factory_electronic', ELEC_COLOR, 'T1'),
  transistor: makeCustomSpec('transistor', 'factory_electronic', ELEC_COLOR, 'T2'),
  microchip: makeCustomSpec('microchip', 'factory_electronic', ELEC_COLOR, 'T3'),
  circuit: makeCustomSpec('circuit', 'factory_electronic', ELEC_COLOR, 'T4'),
  device: makeCustomSpec('device', 'factory_electronic', {dark: '#78B0FF', light: '#1D4ED8'}, 'T5'),

  // Mystical factory chain
  mist: makeCustomSpec('mist', 'factory_mystical', MYST_COLOR, 'raw'),
  condensate: makeCustomSpec('condensate', 'factory_mystical', MYST_COLOR, 'T0'),
  concentrate: makeCustomSpec('concentrate', 'factory_mystical', MYST_COLOR, 'T1'),
  extract: makeCustomSpec('extract', 'factory_mystical', MYST_COLOR, 'T2'),
  spirit: makeCustomSpec('spirit', 'factory_mystical', MYST_COLOR, 'T3'),
  emanation: makeCustomSpec('emanation', 'factory_mystical', {dark: '#F9A8D4', light: '#BE185D'}, 'T4'),
  essence: makeCustomSpec('essence', 'factory_mystical', {dark: '#F9A8D4', light: '#BE185D'}, 'T5'),
};

export const COMPOUND_FAMILY_COLORS: Record<CompoundElementFamily, ResourceColorPair> = {
  U: {dark: '#38BDF8', light: '#0284C7'},
  L: {dark: '#2EE59D', light: '#059669'},
  K: {dark: '#A78BFA', light: '#7C3AED'},
  Z: {dark: '#FACC15', light: '#CA8A04'},
  G: {dark: '#E2E8F0', light: '#334155'},
  OH: {dark: '#94A3B8', light: '#475569'},
};

const T1_COMPOUND_RE = /^([ULKZG])[HO]$/;
const T2_COMPOUND_RE = /^([ULKZG])(?:H2O|HO2)$/;
const T3_COMPOUND_RE = /^X([ULKZG])(?:H2O|HO2)$/;

export const ALL_KNOWN_COMPOUNDS: readonly string[] = [
  'OH',
  'ZK',
  'UL',
  'UH',
  'UO',
  'KH',
  'KO',
  'LH',
  'LO',
  'ZH',
  'ZO',
  'GH',
  'GO',
  'UH2O',
  'UHO2',
  'KH2O',
  'KHO2',
  'LH2O',
  'LHO2',
  'ZH2O',
  'ZHO2',
  'GH2O',
  'GHO2',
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

export const ALL_KNOWN_RESOURCE_ICON_CODES: readonly string[] = [
  ...Object.keys(CUSTOM_GLYPH_SPECS),
  ...Object.keys(MINERAL_SPECS),
  ...Object.keys(COMPRESSED_BAR_SPECS),
  ...ALL_KNOWN_COMPOUNDS,
];

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map(ch => ch + ch)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return `rgba(148, 163, 184, ${alpha})`;
  }
  const n = Number.parseInt(full, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function resolveThemedColor(pair: ResourceColorPair, isDark: boolean): string {
  return isDark ? pair.dark : pair.light;
}

export function sanitizeSvgIdPrefix(rawId: string): string {
  const cleaned = String(rawId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.length > 0 ? `ri_${cleaned}` : 'ri_svg';
}

export function parseCompoundSpec(code: string): CompoundIconSpec | null {
  const normalized = String(code || '').trim();
  if (!normalized) return null;

  if (normalized === 'OH') {
    return {
      kind: 'compound',
      code: 'OH',
      category: 'compound',
      family: 'OH',
      tier: 'T0',
      color: COMPOUND_FAMILY_COLORS.OH,
      tierBadge: 'T0',
    };
  }
  if (normalized === 'ZK') {
    return {
      kind: 'compound',
      code: 'ZK',
      category: 'compound',
      family: 'Z',
      tier: 'T0',
      color: COMPOUND_FAMILY_COLORS.Z,
      tierBadge: 'T0',
    };
  }
  if (normalized === 'UL') {
    return {
      kind: 'compound',
      code: 'UL',
      category: 'compound',
      family: 'U',
      tier: 'T0',
      color: COMPOUND_FAMILY_COLORS.U,
      tierBadge: 'T0',
    };
  }

  const t1 = T1_COMPOUND_RE.exec(normalized);
  if (t1) {
    const family = t1[1] as Exclude<CompoundElementFamily, 'OH'>;
    return {
      kind: 'compound',
      code: normalized,
      category: 'compound',
      family,
      tier: 'T1',
      color: COMPOUND_FAMILY_COLORS[family],
      tierBadge: 'T1',
    };
  }

  const t2 = T2_COMPOUND_RE.exec(normalized);
  if (t2) {
    const family = t2[1] as Exclude<CompoundElementFamily, 'OH'>;
    return {
      kind: 'compound',
      code: normalized,
      category: 'compound',
      family,
      tier: 'T2',
      color: COMPOUND_FAMILY_COLORS[family],
      tierBadge: 'T2',
    };
  }

  const t3 = T3_COMPOUND_RE.exec(normalized);
  if (t3) {
    const family = t3[1] as Exclude<CompoundElementFamily, 'OH'>;
    return {
      kind: 'compound',
      code: normalized,
      category: 'compound',
      family,
      tier: 'T3',
      color: COMPOUND_FAMILY_COLORS[family],
      tierBadge: 'T3',
    };
  }

  return null;
}

function buildFallbackSymbol(code: string): string {
  if (!code) return '?';
  if (/^[A-Za-z0-9]{1,4}$/.test(code)) return code.toUpperCase();
  if (code.includes('_')) {
    const parts = code.split('_').filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0].slice(0, 2)}${parts[1][0]}`.toUpperCase().slice(0, 4);
    }
  }
  const compact = code.replace(/[^a-zA-Z0-9]/g, '');
  return (compact || code).slice(0, 3).toUpperCase();
}

export function getResourceIconSpec(resourceType: string): ResourceIconSpec {
  const code = String(resourceType ?? '').trim();

  if (Object.prototype.hasOwnProperty.call(CUSTOM_GLYPH_SPECS, code)) {
    return CUSTOM_GLYPH_SPECS[code as CustomIconGlyph];
  }
  if (Object.prototype.hasOwnProperty.call(MINERAL_SPECS, code)) {
    return MINERAL_SPECS[code as MineralCode];
  }
  if (Object.prototype.hasOwnProperty.call(COMPRESSED_BAR_SPECS, code)) {
    return COMPRESSED_BAR_SPECS[code as CompressedBarCode];
  }

  const compound = parseCompoundSpec(code);
  if (compound) {
    return compound;
  }

  return {
    kind: 'fallback',
    code,
    symbol: buildFallbackSymbol(code),
    category: 'fallback',
    color: {dark: '#94A3B8', light: '#475569'},
    tierBadge: null,
  };
}
