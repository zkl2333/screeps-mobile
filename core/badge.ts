export interface OfficialBadgeParams {
  type?: number | string | {path1?: string; path2?: string};
  color1?: string | number;
  color2?: string | number;
  color3?: string | number;
  param?: number;
  flip?: boolean;
}

export function badgeServerScope(serverUrl: string): string {
  return /^https?:\/\/screeps\.com(?::(?:443|80))?(?:\/|$)/i.test(serverUrl)
    ? 'https://screeps.com'
    : serverUrl;
}

const INVADER_USER_ID = '2';
const SOURCE_KEEPER_USER_ID = '3';
const INVADER_CANONICAL_USERNAME = 'Invader';
const SVG_DRAWABLE_ELEMENT_RE =
  /<(path|circle|ellipse|rect|polygon|polyline|line|text|use|image)\b/i;

export function isNpcUserId(userId: string | null | undefined): boolean {
  if (typeof userId !== 'string') return false;
  const clean = userId.trim();
  return clean === INVADER_USER_ID || clean === SOURCE_KEEPER_USER_ID;
}

export function isInvaderUser(
  userId?: string | null,
  username?: string | null,
): boolean {
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  if (cleanId === INVADER_USER_ID) return true;
  const cleanName = typeof username === 'string' ? username.trim().toLowerCase() : '';
  return cleanName === 'invader';
}

export function isSourceKeeperUser(
  userId?: string | null,
  username?: string | null,
): boolean {
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  if (cleanId === SOURCE_KEEPER_USER_ID) return true;
  const cleanName = typeof username === 'string' ? username.trim().toLowerCase() : '';
  return cleanName === 'source keeper';
}

/**
 * Resolves the canonical username to query against `/api/user/badge-svg`.
 * Returns `'Invader'` for Invader (`userId === '2'` or username `'Invader'`),
 * `null` for Source Keeper or bare numeric `'2'`/`'3'` usernames without Invader userId.
 */
export function resolveOfficialBadgeUsername(
  userId?: string | null,
  username?: string | null,
): string | null {
  if (isSourceKeeperUser(userId, username)) {
    return null;
  }
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  const cleanName = typeof username === 'string' ? username.trim() : '';
  if (cleanId === INVADER_USER_ID || cleanName.toLowerCase() === 'invader') {
    return INVADER_CANONICAL_USERNAME;
  }
  if (!cleanName || cleanName === INVADER_USER_ID || cleanName === SOURCE_KEEPER_USER_ID) {
    return null;
  }
  return cleanName;
}

/**
 * Determines whether the app should fetch an official badge SVG for this user.
 * Normal players and Invader return `true`; Source Keeper and raw numeric `'2'`/`'3'` usernames return `false`.
 */
export function shouldFetchOfficialBadge(
  userId?: string | null,
  username?: string | null,
): boolean {
  if (isSourceKeeperUser(userId, username)) {
    return false;
  }
  const cleanName = typeof username === 'string' ? username.trim() : '';
  if (cleanName === INVADER_USER_ID || cleanName === SOURCE_KEEPER_USER_ID) {
    return false;
  }
  if (isInvaderUser(userId, username)) {
    return true;
  }
  return Boolean(cleanName);
}

/**
 * Built-in vector fallback badge for Invader (dark crimson serrated gear + glowing core eye)
 * used offline, in demo mode, or before the official `/api/user/badge-svg?username=Invader` SVG loads.
 */
export function buildInvaderFallbackBadgeSvg(): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">',
    '<defs><clipPath id="invader_badge_clip"><circle cx="50" cy="50" r="48" /></clipPath></defs>',
    '<circle cx="50" cy="50" r="48" fill="#1A060A" />',
    '<g clip-path="url(#invader_badge_clip)">',
    '<circle cx="50" cy="50" r="42" fill="#3B0A12" />',
    '<polygon points="50,6 57,21 72,11 71,27 89,26 80,41 94,50 80,59 89,74 71,73 72,89 57,79 50,94 43,79 28,89 29,73 11,74 20,59 6,50 20,41 11,26 29,27 28,11 43,21" fill="#991B1B" />',
    '<polygon points="50,15 56,28 69,21 67,35 81,35 73,47 85,50 73,53 81,65 67,65 69,79 56,72 50,85 44,72 31,79 33,65 19,65 27,53 15,50 27,47 19,35 33,35 31,21 44,28" fill="#DC2626" />',
    '<circle cx="50" cy="50" r="24" fill="#120508" stroke="#7F1D1D" stroke-width="3" />',
    '<path d="M31,50 Q50,33 69,50 Q50,67 31,50 Z" fill="#EF4444" />',
    '<circle cx="50" cy="50" r="9" fill="#1A060A" />',
    '<circle cx="50" cy="50" r="4.5" fill="#FCA5A5" />',
    '</g>',
    '<circle cx="50" cy="50" r="48" fill="none" stroke="rgba(248,113,113,0.45)" stroke-width="2" />',
    '</svg>',
  ].join('');
}

const OFFICIAL_COLOR_PALETTE = [
  '#2B2D42',
  '#8D99AE',
  '#EF233C',
  '#D90429',
  '#3A86FF',
  '#0077B6',
  '#00B4D8',
  '#2A9D8F',
  '#52B788',
  '#E9C46A',
  '#F4A261',
  '#E76F51',
  '#7209B7',
  '#B5179E',
  '#4CC9F0',
  '#6C757D',
] as const;

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function resolveBadgeColor(value: string | number | undefined, fallbackIdx: number): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) {
      return trimmed;
    }
    const asNum = Number(trimmed);
    if (Number.isInteger(asNum) && asNum >= 0) {
      return OFFICIAL_COLOR_PALETTE[asNum % OFFICIAL_COLOR_PALETTE.length];
    }
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const idx = Math.abs(Math.round(value)) % OFFICIAL_COLOR_PALETTE.length;
    return OFFICIAL_COLOR_PALETTE[idx];
  }
  return OFFICIAL_COLOR_PALETTE[Math.abs(fallbackIdx) % OFFICIAL_COLOR_PALETTE.length];
}

const PATH_ARITY: Record<string, number> = {
  M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0,
};

function validBadgePath(path: string): boolean {
  if (!/^[Mm]/.test(path)) return false;
  const token = /[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?/y;
  let command = '';
  let count = 0;
  let comma = false;
  const complete = () => !command || (count > 0 && count % PATH_ARITY[command] === 0);
  for (let i = 0; i < path.length;) {
    if (/[ \t\r\n]/.test(path[i])) {
      i++;
      continue;
    }
    if (path[i] === ',') {
      if (comma || !count) return false;
      comma = true;
      i++;
      continue;
    }
    token.lastIndex = i;
    const part = token.exec(path)?.[0];
    if (!part) return false;
    i = token.lastIndex;
    if (/[a-z]/i.test(part[0])) {
      if (comma || !complete()) return false;
      command = part.toUpperCase();
      if (command === 'Z') command = '';
      count = 0;
    } else {
      if (!command || !Number.isFinite(Number(part))) return false;
      if (command === 'A') {
        const pos = count % 7;
        if (pos < 2 && Number(part) < 0) return false;
        if ((pos === 3 || pos === 4) && part !== '0' && part !== '1') return false;
      }
      comma = false;
      count++;
    }
  }
  return !comma && complete();
}

function officialPaletteIndexToHex(index: number): string {
  // Four lightness bands, each starting with gray followed by 19 hues.
  const band = Math.floor(index / 20);
  const lightness = [0.8, 0.5, 0.3, 0.1][band];
  const slot = index % 20;
  const saturation = slot ? [0.6, 0.7, 0.4, 0.5][band] : 0;
  const amplitude = saturation * Math.min(lightness, 1 - lightness);
  const channels = [0, 8, 4].map(offset => {
    const k = (offset + (slot - 1) * 12 / 19) % 12;
    const channel = lightness - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(channel * 255).toString(16).padStart(2, '0');
  });
  return '#' + channels.join('');
}

/**
 * Resolve an official badge color value (0..79 palette index or `#hex` string)
 * to a normalized `#rrggbb` hex string, or `null` if invalid.
 */
export function resolveOfficialBadgeColorHex(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^#[\da-f]{3}$/i.test(trimmed)) {
      const r = trimmed[1];
      const g = trimmed[2];
      const b = trimmed[3];
      return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    if (/^#[\da-f]{6}$/i.test(trimmed)) {
      return trimmed.toLowerCase();
    }
    if (/^#[\da-f]{8}$/i.test(trimmed)) {
      return trimmed.slice(0, 7).toLowerCase();
    }
    if (/^\d+$/.test(trimmed)) {
      const idx = Number(trimmed);
      if (Number.isInteger(idx) && idx >= 0 && idx < 80) {
        return officialPaletteIndexToHex(idx);
      }
    }
    return null;
  }
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 80) {
    return officialPaletteIndexToHex(value);
  }
  return null;
}

function customBadgeColor(value: OfficialBadgeParams['color1']): string | null {
  if (value === undefined) return '#000000';
  if (typeof value === 'string') return /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value) ? value : null;
  if (!Number.isInteger(value) || value < 0 || value >= 80) return null;
  return officialPaletteIndexToHex(value);
}

export function buildCustomPathBadgeSvg(badge?: OfficialBadgeParams | null): string | null {
  const type = badge?.type;
  if (!badge || !type || typeof type !== 'object' || Array.isArray(type)) return null;
  const colors = [badge.color1, badge.color2, badge.color3].map(customBadgeColor);
  if (colors.includes(null)) return null;
  const paths: string[] = [];
  // Custom paths already contain final coordinates. Only numbered patterns use param and flip.
  for (const [index, raw] of [type.path1, type.path2].entries()) {
    if (raw === undefined) continue;
    if (typeof raw !== 'string' || raw.length > 30_000) return null;
    const path = raw.trim();
    if (!path) continue;
    if (!validBadgePath(path)) return null;
    paths.push(`<path d="${path}" fill="${colors[index + 1]}"/>`);
  }
  if (!paths.length) return null;
  return sanitizeSvgXml([
    '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 100 100" shape-rendering="geometricPrecision">',
    '<defs><clipPath id="clip"><circle cx="50" cy="50" r="52"/></clipPath></defs>',
    '<g clip-path="url(#clip)">',
    `<rect width="100" height="100" fill="${colors[0]}"/>`,
    ...paths,
    '</g></svg>',
  ].join('')) || null;
}

function resolvePatternIndex(type: OfficialBadgeParams['type'], seedHash: number): number {
  if (typeof type === 'number' && Number.isFinite(type)) {
    return Math.abs(Math.round(type)) % 8;
  }
  if (typeof type === 'string' && type.trim()) {
    const num = Number(type);
    if (Number.isFinite(num)) {
      return Math.abs(Math.round(num)) % 8;
    }
    return hashString(type) % 8;
  }
  return seedHash % 8;
}

function buildPatternShapes(pattern: number, color2: string, color3: string, param: number): string {
  const scaleShift = ((Math.abs(param) % 5) - 2) * 2;
  switch (pattern) {
    case 0:
      // Concentric shield + diamond core
      return [
        `<polygon points="50,12 84,36 72,82 28,82 16,36" fill="${color2}" opacity="0.92" />`,
        `<polygon points="50,${26 + scaleShift} 68,50 50,${74 - scaleShift} 32,50" fill="${color3}" />`,
      ].join('');
    case 1:
      // Twin chevron wings
      return [
        `<path d="M16,66 L50,${24 + scaleShift} L84,66 L72,76 L50,48 L28,76 Z" fill="${color2}" />`,
        `<circle cx="50" cy="64" r="${10 + Math.max(0, scaleShift)}" fill="${color3}" />`,
      ].join('');
    case 2:
      // Crossed prism blades
      return [
        `<polygon points="50,10 62,50 50,90 38,50" fill="${color2}" />`,
        `<polygon points="10,50 50,38 90,50 50,62" fill="${color2}" opacity="0.86" />`,
        `<circle cx="50" cy="50" r="${12 + scaleShift}" fill="${color3}" />`,
      ].join('');
    case 3:
      // Hexagonal fortress ring
      return [
        `<polygon points="50,14 81,32 81,68 50,86 19,68 19,32" fill="${color2}" />`,
        `<polygon points="50,28 69,39 69,61 50,72 31,61 31,39" fill="${color3}" />`,
      ].join('');
    case 4:
      // Orbital arcs + core
      return [
        `<path d="M18,50 A32,32 0 0,1 82,50 L68,50 A18,18 0 0,0 32,50 Z" fill="${color2}" />`,
        `<path d="M82,50 A32,32 0 0,1 18,50 L32,50 A18,18 0 0,0 68,50 Z" fill="${color3}" opacity="0.9" />`,
        `<circle cx="50" cy="50" r="10" fill="${color2}" />`,
      ].join('');
    case 5:
      // Crown trident
      return [
        `<polygon points="22,74 22,30 38,48 50,20 62,48 78,30 78,74" fill="${color2}" />`,
        `<rect x="24" y="68" width="52" height="10" rx="4" fill="${color3}" />`,
      ].join('');
    case 6:
      // Split hourglass
      return [
        `<polygon points="20,20 80,20 50,50" fill="${color2}" />`,
        `<polygon points="20,80 80,80 50,50" fill="${color3}" />`,
        `<circle cx="50" cy="50" r="8" fill="${color2}" />`,
      ].join('');
    default:
      // Four-point star crest
      return [
        `<path d="M50,12 L59,41 L88,50 L59,59 L50,88 L41,59 L12,50 L41,41 Z" fill="${color2}" />`,
        `<circle cx="50" cy="50" r="${11 + scaleShift}" fill="${color3}" />`,
      ].join('');
  }
}

export function buildFallbackBadgeSvg(badge?: OfficialBadgeParams | null, seed = 'Commander'): string {
  if (isInvaderUser(null, seed)) {
    return buildInvaderFallbackBadgeSvg();
  }
  const seedHash = hashString(seed || 'Commander');
  const bg = resolveBadgeColor(badge?.color1, seedHash);
  const c2 = resolveBadgeColor(badge?.color2, (seedHash >> 4) + 3);
  const c3 = resolveBadgeColor(badge?.color3, (seedHash >> 8) + 7);
  const pattern = resolvePatternIndex(badge?.type, seedHash);
  const param = typeof badge?.param === 'number' && Number.isFinite(badge.param) ? badge.param : seedHash % 10;
  const clipId = `badge_clip_${seedHash.toString(36)}`;
  const transformAttr = badge?.flip ? ' transform="translate(100 0) scale(-1 1)"' : '';

  const shapes = buildPatternShapes(pattern, c2, c3, param);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">`,
    `<defs><clipPath id="${clipId}"><circle cx="50" cy="50" r="48" /></clipPath></defs>`,
    `<circle cx="50" cy="50" r="48" fill="${bg}" />`,
    `<g clip-path="url(#${clipId})"${transformAttr}>`,
    shapes,
    `</g>`,
    `<circle cx="50" cy="50" r="48" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="2" />`,
    `</svg>`,
  ].join('');
}

export function sanitizeSvgXml(rawXml: string): string {
  if (typeof rawXml !== 'string') return '';
  let xml = rawXml.trim();
  if (!xml) return '';

  // Strip XML declaration and DOCTYPE
  xml = xml
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();

  // Extract the <svg ...>...</svg> fragment
  const svgStart = xml.search(/<svg[\s>]/i);
  const svgEnd = xml.toLowerCase().lastIndexOf('</svg>');
  if (svgStart === -1 || svgEnd === -1 || svgEnd <= svgStart) {
    return '';
  }
  xml = xml.slice(svgStart, svgEnd + 6);

  // Strip dangerous elements
  xml = xml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<script[^>]*\/>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[^>]*\/?>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');

  // Strip inline event handlers and javascript: URIs
  xml = xml
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(?:xlink:)?href\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '')
    .replace(/javascript:/gi, '');

  // Ensure root <svg> has viewBox if missing but width/height numeric exists
  const openTagMatch = xml.match(/^<svg\b([^>]*)>/i);
  if (!openTagMatch) return '';

  // Reject empty <svg></svg> documents with no drawable graphics (e.g. Source Keeper 46-byte response)
  const innerSvg = xml.slice(openTagMatch[0].length, xml.length - 6);
  if (!SVG_DRAWABLE_ELEMENT_RE.test(innerSvg)) {
    return '';
  }

  const attrs = openTagMatch[1] ?? '';
  if (!/\bviewBox\s*=/i.test(attrs)) {
    const wMatch = attrs.match(/\bwidth\s*=\s*["'](\d+(?:\.\d+)?)(?:px)?["']/i);
    const hMatch = attrs.match(/\bheight\s*=\s*["'](\d+(?:\.\d+)?)(?:px)?["']/i);
    const w = wMatch ? wMatch[1] : '100';
    const h = hMatch ? hMatch[1] : '100';
    xml = xml.replace(/^<svg\b/i, `<svg viewBox="0 0 ${w} ${h}"`);
  }

  return xml.trim();
}
