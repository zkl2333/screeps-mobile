const NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  silver: '#c0c0c0',
  gray: '#808080',
  grey: '#808080',
  white: '#ffffff',
  maroon: '#800000',
  red: '#ff0000',
  purple: '#800080',
  fuchsia: '#ff00ff',
  magenta: '#ff00ff',
  green: '#008000',
  lime: '#00ff00',
  olive: '#808000',
  yellow: '#ffff00',
  navy: '#000080',
  blue: '#0000ff',
  teal: '#008080',
  aqua: '#00ffff',
  cyan: '#00ffff',
  orange: '#ffa500',
  pink: '#ffc0cb',
  coral: '#ff7f50',
  crimson: '#dc143c',
  gold: '#ffd700',
  indigo: '#4b0082',
  violet: '#ee82ee',
  skyblue: '#87ceeb',
  deepskyblue: '#00bfff',
  limegreen: '#32cd32',
  darkgray: '#a9a9a9',
  darkgrey: '#a9a9a9',
  darkred: '#8b0000',
  darkgreen: '#006400',
  darkblue: '#00008b',
  lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3',
};

const HTML_ENTITY_MAP: Record<string, string> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
  '#39': "'",
  nbsp: ' ',
};

const ROOM_HREF_RE =
  /^(?:https?:\/\/[^/\s]+)?(?:\/[a-z0-9_-]+)*\/?(?:#!?)?\/room\/(?:(shard(?:[0-3]|X|Season))\/)?([EW]\d{1,3}[NS]\d{1,3})(?:[/?#].*)?$/i;
const PLAIN_ROOM_RE =
  /(shard(?:[0-3]|X|Season))\/([EW]\d{1,3}[NS]\d{1,3})\b|(?<![A-Za-z0-9_])([EW]\d{1,3}[NS]\d{1,3})(?![A-Za-z0-9_])/gi;
const CHANNEL_TAG_RE = /^\[\s*([A-Za-z0-9_\-\u4e00-\u9fff·.+]{1,24})\s*\]/;

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface ConsoleToken {
  type: 'text' | 'room_anchor' | 'break';
  text?: string;
  color?: string | null;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  roomLink?: {shard: string | null; roomName: string} | null;
}

export type ConsoleSegment =
  | {type: 'break'}
  | {
      type: 'text';
      text: string;
      color: string | null;
      bold: boolean;
      italic: boolean;
      underline: boolean;
    }
  | {
      type: 'room';
      roomName: string;
      shard: string | null;
      label: string;
      color: string | null;
      bold: boolean;
      italic: boolean;
      underline: boolean;
    };

export interface ParsedConsoleMessage {
  channel: string | null;
  channelColor: string | null;
  channels: string[];
  segments: ConsoleSegment[];
  bodyText: string;
  plainText: string;
}

export type ChannelTone = 'amber' | 'rose' | 'sky' | 'teal' | 'emerald' | 'violet' | 'neutral';

export function decodeHtmlEntities(input: unknown): string {
  const str = String(input ?? '');
  if (!str.includes('&')) return str;
  return str.replace(/&([a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);/g, (full, entity: string) => {
    const key = entity.toLowerCase();
    if (key in HTML_ENTITY_MAP) return HTML_ENTITY_MAP[key];
    if (key.startsWith('#x')) {
      const cp = Number.parseInt(key.slice(2), 16);
      return Number.isFinite(cp) && cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    if (key.startsWith('#')) {
      const cp = Number.parseInt(key.slice(1), 10);
      return Number.isFinite(cp) && cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    return full;
  });
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

export function parseSafeCssColor(rawColor: unknown): RgbColor | null {
  if (typeof rawColor !== 'string') return null;
  const trimmed = rawColor.trim().toLowerCase();
  if (!trimmed) return null;

  const hex = NAMED_COLORS[trimmed] || trimmed;
  const shortHex = /^#([0-9a-f]{3})$/i.exec(hex);
  if (shortHex) {
    const [r, g, b] = shortHex[1].split('').map(c => Number.parseInt(c + c, 16));
    return {r, g, b};
  }
  const fullHex = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(hex);
  if (fullHex) {
    const h = fullHex[1];
    return {
      r: Number.parseInt(h.slice(0, 2), 16),
      g: Number.parseInt(h.slice(2, 4), 16),
      b: Number.parseInt(h.slice(4, 6), 16),
    };
  }

  const rgbMatch = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.exec(trimmed);
  if (rgbMatch) {
    return {
      r: clampByte(Number(rgbMatch[1])),
      g: clampByte(Number(rgbMatch[2])),
      b: clampByte(Number(rgbMatch[3])),
    };
  }

  return null;
}

function toHex({r, g, b}: RgbColor): string {
  const part = (n: number) => clampByte(n).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

function relativeLuminance({r, g, b}: RgbColor): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function rgbToHsl({r, g, b}: RgbColor): {h: number; s: number; l: number} {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return {h: 0, s: 0, l};
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return {h: h / 6, s, l};
}

function hslToRgb({h, s, l}: {h: number; s: number; l: number}): RgbColor {
  if (s === 0) {
    const v = clampByte(l * 255);
    return {r: v, g: v, b: v};
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: clampByte(hue2rgb(p, q, h + 1 / 3) * 255),
    g: clampByte(hue2rgb(p, q, h) * 255),
    b: clampByte(hue2rgb(p, q, h - 1 / 3) * 255),
  };
}

export function ensureBgContrast(rawColor: unknown, bgHex = '#141416', minContrast = 4.5): string | null {
  const rgb = parseSafeCssColor(rawColor);
  if (!rgb) return null;
  const bgRgb = parseSafeCssColor(bgHex) || {r: 20, g: 20, b: 22};
  const bgLum = relativeLuminance(bgRgb);
  const curLum = relativeLuminance(rgb);
  const curRatio = (Math.max(curLum, bgLum) + 0.05) / (Math.min(curLum, bgLum) + 0.05);
  if (curRatio >= minContrast) return toHex(rgb);

  const hsl = rgbToHsl(rgb);
  const isLightBg = bgLum > 0.4;
  if (isLightBg) {
    let low = 0.08;
    let high = hsl.l;
    for (let i = 0; i < 16; i++) {
      const mid = (low + high) / 2;
      const candidate = hslToRgb({h: hsl.h, s: hsl.s, l: mid});
      const lum = relativeLuminance(candidate);
      const ratio = (bgLum + 0.05) / (lum + 0.05);
      if (ratio >= minContrast) {
        low = mid;
      } else {
        high = mid;
      }
    }
    return toHex(hslToRgb({h: hsl.h, s: hsl.s, l: low}));
  }

  let low = hsl.l;
  let high = 0.92;
  for (let i = 0; i < 16; i++) {
    const mid = (low + high) / 2;
    const candidate = hslToRgb({h: hsl.h, s: hsl.s, l: mid});
    const lum = relativeLuminance(candidate);
    const ratio = (lum + 0.05) / (bgLum + 0.05);
    if (ratio >= minContrast) {
      high = mid;
    } else {
      low = mid;
    }
  }
  return toHex(hslToRgb({h: hsl.h, s: hsl.s, l: high}));
}

export function ensureDarkBgContrast(rawColor: unknown, bgHex = '#141416', minContrast = 4.5): string | null {
  return ensureBgContrast(rawColor, bgHex, minContrast);
}

function readAttr(attrText: string, attrName: string): string | null {
  const re = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
  const m = re.exec(attrText);
  if (!m) return null;
  return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '').trim();
}

function extractStyleColor(styleText: string | null, bgHex: string): string | null {
  if (!styleText) return null;
  const m = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(styleText);
  if (!m) return null;
  return ensureBgContrast(m[1].trim(), bgHex);
}

function parseRoomHref(href: string | null): {shard: string | null; roomName: string} | null {
  if (!href) return null;
  const m = ROOM_HREF_RE.exec(href.trim());
  if (!m) return null;
  return {
    shard: m[1] || null,
    roomName: m[2].toUpperCase(),
  };
}

interface StackEntry {
  tag: string | null;
  color: string | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  roomLink: {shard: string | null; roomName: string} | null;
}

interface InternalToken {
  type: 'text' | 'room_anchor' | 'break';
  text: string;
  color: string | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  roomLink: {shard: string | null; roomName: string} | null;
}

function tokenizeHtmlNodes(raw: unknown, bgHex: string): InternalToken[] {
  const cleaned = String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  const stack: StackEntry[] = [
    {
      tag: null,
      color: null,
      bold: false,
      italic: false,
      underline: false,
      roomLink: null,
    },
  ];
  const tokens: InternalToken[] = [];
  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g;
  let lastIndex = 0;

  const pushText = (rawSlice: string) => {
    if (!rawSlice) return;
    const decoded = decodeHtmlEntities(rawSlice);
    if (!decoded) return;
    const top = stack[stack.length - 1];
    tokens.push({
      type: top.roomLink ? 'room_anchor' : 'text',
      text: decoded,
      color: top.color,
      bold: top.bold,
      italic: top.italic,
      underline: top.underline,
      roomLink: top.roomLink,
    });
  };

  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      pushText(cleaned.slice(lastIndex, match.index));
    }
    lastIndex = tagRe.lastIndex;

    const fullTag = match[0];
    const tagName = match[1].toLowerCase();
    const attrText = match[2] || '';
    const isClosing = fullTag.startsWith('</');
    const isSelfClosing = fullTag.endsWith('/>');

    if (tagName === 'br') {
      if (!isClosing) {
        tokens.push({
          type: 'break',
          text: '\n',
          color: null,
          bold: false,
          italic: false,
          underline: false,
          roomLink: null,
        });
      }
      continue;
    }

    if (isClosing) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === tagName) {
          stack.splice(i, 1);
          break;
        }
      }
      continue;
    }

    if (isSelfClosing) continue;

    const prev = stack[stack.length - 1];
    if (tagName === 'font') {
      const nextColor = ensureBgContrast(readAttr(attrText, 'color'), bgHex) || prev.color;
      stack.push({...prev, tag: 'font', color: nextColor});
    } else if (tagName === 'span') {
      const nextColor = extractStyleColor(readAttr(attrText, 'style'), bgHex) || prev.color;
      stack.push({...prev, tag: 'span', color: nextColor});
    } else if (tagName === 'b' || tagName === 'strong') {
      stack.push({...prev, tag: tagName, bold: true});
    } else if (tagName === 'i' || tagName === 'em') {
      stack.push({...prev, tag: tagName, italic: true});
    } else if (tagName === 'u') {
      stack.push({...prev, tag: 'u', underline: true});
    } else if (tagName === 'a') {
      const parsedLink = parseRoomHref(readAttr(attrText, 'href'));
      stack.push({...prev, tag: 'a', roomLink: parsedLink || prev.roomLink});
    }
  }

  if (lastIndex < cleaned.length) {
    pushText(cleaned.slice(lastIndex));
  }

  return tokens;
}

function extractLeadingChannels(tokens: InternalToken[]) {
  const list = tokens.map(t => ({...t}));
  let primaryChannel: string | null = null;
  let primaryColor: string | null = null;
  const channels: string[] = [];

  let idx = 0;
  while (idx < list.length) {
    const tok = list[idx];
    if (tok.type === 'break') break;
    if (tok.type === 'room_anchor') break;

    if (!tok.text.trim()) {
      idx++;
      continue;
    }

    const leadingWsMatch = /^(\s*)(.*)$/s.exec(tok.text);
    const bodyStart = leadingWsMatch ? leadingWsMatch[2] : tok.text;
    const tagMatch = CHANNEL_TAG_RE.exec(bodyStart);
    if (!tagMatch) break;

    const tagName = tagMatch[1].trim();
    if (!tagName) break;

    if (!primaryChannel) {
      primaryChannel = tagName;
      primaryColor = tok.color || null;
      channels.push(tagName);

      const rest = bodyStart.slice(tagMatch[0].length).replace(/^[ \t]+/, '');
      if (rest) {
        tok.text = rest;
      } else {
        list.splice(idx, 1);
        while (idx < list.length && list[idx].type === 'text' && !list[idx].text.trim()) {
          list.splice(idx, 1);
        }
        continue;
      }
    } else {
      channels.push(tagName);
      tok.text = `[${tagName}]${bodyStart.slice(tagMatch[0].length)}`;
      break;
    }
  }

  if (primaryChannel) {
    while (list.length > 0 && list[0].type === 'text' && !list[0].text.trim()) {
      list.shift();
    }
    if (list.length > 0 && list[0].type === 'text') {
      list[0].text = list[0].text.replace(/^[ \t]+/, '');
      if (!list[0].text) list.shift();
    }
  }

  return {channel: primaryChannel, channelColor: primaryColor, channels, tokens: list};
}

function normalizeTokenWhitespace(tokens: InternalToken[]): InternalToken[] {
  let atLineStart = true;
  const out: InternalToken[] = [];

  for (const tok of tokens) {
    if (tok.type === 'break') {
      out.push(tok);
      atLineStart = true;
      continue;
    }

    const lines = tok.text.split('\n');
    const normalizedLines = lines.map((line, lineIdx) => {
      if (lineIdx > 0) atLineStart = true;
      const expanded = line.replace(/\t/g, '  ');
      if (atLineStart) {
        const leadMatch = /^( *)([\s\S]*)$/.exec(expanded);
        const leadCount = leadMatch ? Math.min(leadMatch[1].length, 4) : 0;
        const body = (leadMatch ? leadMatch[2] : expanded).replace(/ {2,}/g, ' ');
        if (body.length > 0) atLineStart = false;
        return `${' '.repeat(leadCount)}${body}`;
      }
      const collapsed = expanded.replace(/ {2,}/g, ' ');
      if (collapsed.length > 0) atLineStart = false;
      return collapsed;
    });

    const nextText = normalizedLines.join('\n');
    if (nextText) {
      out.push({...tok, text: nextText});
    }
  }

  return out;
}

function expandRoomSegments(tokens: InternalToken[]): ConsoleSegment[] {
  const segments: ConsoleSegment[] = [];
  for (const tok of tokens) {
    if (tok.type === 'break') {
      segments.push({type: 'break'});
      continue;
    }

    if (tok.type === 'room_anchor' && tok.roomLink) {
      segments.push({
        type: 'room',
        roomName: tok.roomLink.roomName,
        shard: tok.roomLink.shard || null,
        label: tok.text.trim() || tok.roomLink.roomName,
        color: tok.color || null,
        bold: tok.bold,
        italic: tok.italic,
        underline: tok.underline,
      });
      continue;
    }

    PLAIN_ROOM_RE.lastIndex = 0;
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    while ((match = PLAIN_ROOM_RE.exec(tok.text)) !== null) {
      if (match.index > lastIdx) {
        segments.push({
          type: 'text',
          text: tok.text.slice(lastIdx, match.index),
          color: tok.color || null,
          bold: tok.bold,
          italic: tok.italic,
          underline: tok.underline,
        });
      }
      const shard = match[1] || null;
      const roomName = (match[2] || match[3]).toUpperCase();
      segments.push({
        type: 'room',
        roomName,
        shard,
        label: match[0],
        color: tok.color || null,
        bold: tok.bold,
        italic: tok.italic,
        underline: tok.underline,
      });
      lastIdx = PLAIN_ROOM_RE.lastIndex;
    }
    if (lastIdx < tok.text.length) {
      segments.push({
        type: 'text',
        text: tok.text.slice(lastIdx),
        color: tok.color || null,
        bold: tok.bold,
        italic: tok.italic,
        underline: tok.underline,
      });
    }
  }
  return segments;
}

export function stripConsoleHtml(raw: unknown): string {
  const tokens = tokenizeHtmlNodes(raw, '#141416');
  const text = tokens.map(tok => (tok.type === 'break' ? '\n' : tok.text)).join('');
  return text.trim();
}

export function parseConsoleMessage(
  raw: unknown,
  {beautify = true, bgHex = '#141416'}: {beautify?: boolean; bgHex?: string} = {},
): ParsedConsoleMessage {
  const rawStr = String(raw ?? '');
  const tokens = tokenizeHtmlNodes(rawStr, bgHex);
  const {channel, channelColor, channels, tokens: withoutChannel} = extractLeadingChannels(tokens);
  const finalTokens = beautify ? normalizeTokenWhitespace(withoutChannel) : withoutChannel;
  const segments = expandRoomSegments(finalTokens);

  const bodyText = segments
    .map(seg => (seg.type === 'break' ? '\n' : seg.type === 'room' ? seg.label : seg.text))
    .join('')
    .trim();

  const plainText = channel ? (bodyText ? `[${channel}] ${bodyText}` : `[${channel}]`) : bodyText;

  return {
    channel,
    channelColor,
    channels,
    segments,
    bodyText,
    plainText,
  };
}

export function getChannelBadgeTone(channel: string | null | undefined): ChannelTone {
  const key = String(channel || '').trim().toLowerCase();
  if (!key) return 'neutral';
  if (/cpu|性能|perf|bucket|tick/.test(key)) return 'amber';
  if (/防御|作战|安全|防卫|警报|defen|combat|war|attack|threat|nuke|alert/.test(key)) return 'rose';
  if (/单位|孵化|creep|spawn|boost|lab/.test(key)) return 'sky';
  if (/主循环|情报|侦察|观测|main|loop|intel|scout|stats/.test(key)) return 'teal';
  if (/经济|市场|资源|矿|采|econ|market|resource|energy|trade|mining|remote/.test(key)) return 'emerald';
  if (/战略|规划|扩张|strategy|plan|expan|claim/.test(key)) return 'violet';
  return 'neutral';
}

export function formatCompactShardLabel(shard: string | null | undefined): string {
  const raw = String(shard ?? '').trim();
  if (!raw) return '';
  if (/^shardseason$/i.test(raw)) return 'Season';
  const match = /^shard([a-z0-9]+)$/i.exec(raw);
  if (match) return `S${match[1].toUpperCase()}`;
  return raw.length > 8 ? raw.slice(0, 8) : raw;
}
