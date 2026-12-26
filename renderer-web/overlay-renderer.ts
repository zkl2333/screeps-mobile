export interface CameraState {
  tilePx: number;
  offsetX: number;
  offsetY: number;
}

export interface OverlayLayerOptions {
  visuals: boolean;
  grid: boolean;
  effects?: boolean;
  showCombatNumbers?: boolean;
  labels?: boolean;
}

export interface RenderedCombatNumber {
  x: number;
  y: number;
  kind: 'damage' | 'heal' | 'structureDamage';
  amount: number;
  slot: number;
  /** Vertical float progress in [0, 1]. 0 = resting above tile (paused/start). */
  progress: number;
  /** Opacity in [0, 1]. */
  alpha: number;
}

export interface OverlayTileCoord {
  x: number;
  y: number;
}

export interface OverlayUser {
  _id?: string;
  username?: string;
  color?: string;
}

export interface DrawOverlayParams {
  width: number;
  height: number;
  camera: CameraState;
  layers: OverlayLayerOptions;
  visualStr: string;
  selectedTile: OverlayTileCoord | null;
  combatNumbers?: RenderedCombatNumber[];
  clipRect?: {x: number; y: number; width: number; height: number} | null;
  /** @deprecated Native `@screeps/renderer` renders entity labels and speech bubbles directly. */
  objects?: unknown[];
  /** @deprecated Native `@screeps/renderer` renders entity labels directly. */
  users?: Record<string, OverlayUser>;
  /** @deprecated Native `@screeps/renderer` renders entity labels directly. */
  currentUserId?: string | null;
}

const DEFAULT_FONT_SIZE = 0.7;
const DEFAULT_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", Roboto, Arial, sans-serif';
export const MAX_VISUAL_ITEMS = 2000;

const FONT_PREFIX_KEYWORD_RE = /^(italic|oblique|small-caps|bold|bolder|lighter|normal)\b\s*/i;
const FONT_NUMERIC_WEIGHT_RE = /^([1-9]00)\s+(?=\d)/;
const FONT_SIZE_AND_FAMILY_RE =
  /^(\d+(?:\.\d+)?)(px)?(?:\s*\/\s*\d+(?:\.\d+)?(?:px|%)?)?(?:\s+(.*))?$/i;

function clampAlpha(value: unknown, fallback: number): number {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : fallback;
}

interface ParsedVisualFont {
  fontSizePx: number;
  ctxFont: string;
  skip: boolean;
}

function parseRoomVisualFont(font: unknown, tilePx: number, size: unknown): ParsedVisualFont {
  if (font === undefined && typeof size === 'number' && Number.isFinite(size) && size > 0) {
    font = size;
  }
  const safeTilePx = Number.isFinite(tilePx) && tilePx > 0 ? tilePx : 1;
  const prefixTokens: string[] = [];
  let fontSizePx = DEFAULT_FONT_SIZE * safeTilePx;
  let fontFamily = DEFAULT_FONT_FAMILY;

  if (typeof font === 'number') {
    if (Number.isFinite(font) && font > 0) {
      fontSizePx = font * safeTilePx;
    }
  } else if (typeof font === 'string') {
    const trimmed = font.trim();
    if (trimmed) {
      if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
        const parsedNum = Number(trimmed);
        if (Number.isFinite(parsedNum) && parsedNum > 0) {
          fontSizePx = parsedNum * safeTilePx;
        }
      } else {
        let rest = trimmed;
        while (rest) {
          const kwMatch = FONT_PREFIX_KEYWORD_RE.exec(rest);
          if (kwMatch) {
            const token = kwMatch[1].toLowerCase();
            if (token !== 'normal') prefixTokens.push(token);
            rest = rest.slice(kwMatch[0].length);
            continue;
          }
          const wtMatch = FONT_NUMERIC_WEIGHT_RE.exec(rest);
          if (wtMatch) {
            prefixTokens.push(wtMatch[1]);
            rest = rest.slice(wtMatch[0].length);
            continue;
          }
          break;
        }

        const sizeMatch = FONT_SIZE_AND_FAMILY_RE.exec(rest);
        if (sizeMatch) {
          const num = Number(sizeMatch[1]);
          const hasPx = Boolean(sizeMatch[2]);
          const fam = (sizeMatch[3] || '').trim();
          if (fam) fontFamily = fam;
          if (Number.isFinite(num) && num > 0) {
            fontSizePx = hasPx ? num : num * safeTilePx;
          }
        } else if (rest.trim()) {
          fontFamily = rest.trim();
        }
      }
    }
  }

  const formattedPx = Math.max(0.01, Number(fontSizePx.toFixed(2)));
  const ctxFont = [...prefixTokens, `${formattedPx}px`, fontFamily].join(' ');
  const skip = !Number.isFinite(fontSizePx) || fontSizePx <= 0;
  return {fontSizePx: formattedPx, ctxFont, skip};
}

export interface ResolvedStrokeDashStyle {
  lineWidthPx: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  lineDash: number[];
}

export function resolveStrokeDashStyle(
  lineStyle: unknown,
  widthVal: number,
  tilePx: number,
): ResolvedStrokeDashStyle {
  const lineWidthPx = Math.max(0.5, tilePx * widthVal);
  if (lineStyle === 'dashed') {
    return {
      lineWidthPx,
      lineCap: 'butt',
      lineJoin: 'miter',
      lineDash: [
        Math.max(3, tilePx * 0.22),
        Math.max(2.5, lineWidthPx * 1.25, tilePx * 0.16),
      ],
    };
  }
  if (lineStyle === 'dotted') {
    return {
      lineWidthPx,
      lineCap: 'round',
      lineJoin: 'round',
      lineDash: [
        Math.max(0.8, lineWidthPx * 0.15),
        Math.max(2.5, lineWidthPx * 1.8, tilePx * 0.16),
      ],
    };
  }
  return {
    lineWidthPx,
    lineCap: 'round',
    lineJoin: 'round',
    lineDash: [],
  };
}

function applyStrokeStyle(
  ctx: CanvasRenderingContext2D,
  style: Record<string, unknown>,
  tilePx: number,
): boolean {
  const sw = Number(style.strokeWidth);
  const w = Number(style.width);
  const widthVal = Number.isFinite(sw) ? sw : Number.isFinite(w) ? w : 0.1;
  if (widthVal <= 0) return false;
  const resolved = resolveStrokeDashStyle(style.lineStyle, widthVal, tilePx);
  ctx.lineWidth = resolved.lineWidthPx;
  ctx.lineJoin = resolved.lineJoin;
  ctx.lineCap = resolved.lineCap;
  ctx.strokeStyle =
    (typeof style.stroke === 'string' && style.stroke) ||
    (typeof style.color === 'string' && style.color) ||
    '#ffffff';
  ctx.setLineDash(resolved.lineDash);
  return true;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawGridLayer(
  ctx: CanvasRenderingContext2D,
  camera: CameraState,
): void {
  const {offsetX, offsetY, tilePx} = camera;
  const boardPx = tilePx * 50;

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.11)';
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  for (let i = 1; i < 50; i++) {
    const x = offsetX + i * tilePx;
    const y = offsetY + i * tilePx;
    ctx.moveTo(x, offsetY);
    ctx.lineTo(x, offsetY + boardPx);
    ctx.moveTo(offsetX, y);
    ctx.lineTo(offsetX + boardPx, y);
  }
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.20)';
  ctx.lineWidth = 1;
  ctx.strokeRect(offsetX + 0.5, offsetY + 0.5, Math.max(1, boardPx - 1), Math.max(1, boardPx - 1));
  ctx.restore();
}

function drawRoomVisuals(
  ctx: CanvasRenderingContext2D,
  visualStr: string,
  camera: CameraState,
): void {
  if (!visualStr || !visualStr.trim()) return;
  const {offsetX, offsetY, tilePx} = camera;
  const lines = visualStr.split('\n');
  let rendered = 0;

  ctx.save();
  ctx.beginPath();
  ctx.rect(offsetX - tilePx * 2, offsetY - tilePx * 2, tilePx * 54, tilePx * 54);
  ctx.clip();

  for (let i = 0; i < lines.length && rendered < MAX_VISUAL_ITEMS; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    let item: Record<string, any>;
    try {
      item = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!item || typeof item !== 'object' || typeof item.t !== 'string') continue;
    rendered += 1;

    const s: Record<string, any> = item.s && typeof item.s === 'object' ? item.s : {};
    const defaultOpacity = item.t === 't' ? 1 : 0.5;
    const baseAlpha = clampAlpha(s.opacity, defaultOpacity);
    if (baseAlpha <= 0) continue;

    ctx.save();
    ctx.globalAlpha = baseAlpha;

    if (item.t === 'c' && Number.isFinite(Number(item.x)) && Number.isFinite(Number(item.y))) {
      const cx = offsetX + (Number(item.x) + 0.5) * tilePx;
      const cy = offsetY + (Number(item.y) + 0.5) * tilePx;
      const rawR = Number(s.radius);
      const relRadius = Number.isFinite(rawR) && rawR > 0 ? rawR : 0.15;
      const r = Math.max(0.5, relRadius * tilePx);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      if (s.fill !== null && s.fill !== 'transparent' && s.fill !== '') {
        ctx.fillStyle = typeof s.fill === 'string' ? s.fill : '#ffffff';
        ctx.fill();
      }
      if (typeof s.stroke === 'string' && s.stroke && s.stroke !== 'transparent') {
        if (applyStrokeStyle(ctx, s, tilePx)) {
          ctx.stroke();
        }
      }
    } else if (
      item.t === 'r' &&
      Number.isFinite(Number(item.x)) &&
      Number.isFinite(Number(item.y))
    ) {
      const rawX = Number(item.x);
      const rawY = Number(item.y);
      const rawW = Number.isFinite(Number(item.w)) ? Number(item.w) : 1;
      const rawH = Number.isFinite(Number(item.h)) ? Number(item.h) : 1;
      const rx = offsetX + ((rawW < 0 ? rawX + rawW : rawX) + 0.5) * tilePx;
      const ry = offsetY + ((rawH < 0 ? rawY + rawH : rawY) + 0.5) * tilePx;
      const rw = Math.abs(rawW) * tilePx;
      const rh = Math.abs(rawH) * tilePx;
      if (rw > 0 && rh > 0) {
        if (s.fill !== null && s.fill !== 'transparent' && s.fill !== '') {
          ctx.fillStyle = typeof s.fill === 'string' ? s.fill : '#ffffff';
          ctx.fillRect(rx, ry, rw, rh);
        }
        if (typeof s.stroke === 'string' && s.stroke && s.stroke !== 'transparent') {
          if (applyStrokeStyle(ctx, {...s, strokeWidth: s.strokeWidth ?? 0.1}, tilePx)) {
            ctx.strokeRect(rx, ry, rw, rh);
          }
        }
      }
    } else if (
      item.t === 'l' &&
      Number.isFinite(Number(item.x1)) &&
      Number.isFinite(Number(item.y1)) &&
      Number.isFinite(Number(item.x2)) &&
      Number.isFinite(Number(item.y2))
    ) {
      if (
        applyStrokeStyle(
          ctx,
          {...s, stroke: s.color || '#ffffff', strokeWidth: s.width ?? 0.1},
          tilePx,
        )
      ) {
        ctx.beginPath();
        ctx.moveTo(offsetX + (Number(item.x1) + 0.5) * tilePx, offsetY + (Number(item.y1) + 0.5) * tilePx);
        ctx.lineTo(offsetX + (Number(item.x2) + 0.5) * tilePx, offsetY + (Number(item.y2) + 0.5) * tilePx);
        ctx.stroke();
      }
    } else if (item.t === 'p' && Array.isArray(item.points) && item.points.length >= 2) {
      ctx.beginPath();
      let moved = false;
      for (const pt of item.points) {
        let pxVal = NaN;
        let pyVal = NaN;
        if (Array.isArray(pt) && pt.length >= 2) {
          pxVal = Number(pt[0]);
          pyVal = Number(pt[1]);
        } else if (pt && typeof pt === 'object') {
          pxVal = Number((pt as {x?: unknown}).x);
          pyVal = Number((pt as {y?: unknown}).y);
        }
        if (!Number.isFinite(pxVal) || !Number.isFinite(pyVal)) continue;
        const px = offsetX + (pxVal + 0.5) * tilePx;
        const py = offsetY + (pyVal + 0.5) * tilePx;
        if (!moved) {
          ctx.moveTo(px, py);
          moved = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      if (moved) {
        if (typeof s.fill === 'string' && s.fill && s.fill !== 'transparent') {
          ctx.fillStyle = s.fill;
          ctx.fill();
        }
        if (s.stroke !== null && s.stroke !== 'transparent') {
          if (applyStrokeStyle(ctx, {...s, stroke: s.stroke || '#ffffff'}, tilePx)) {
            ctx.stroke();
          }
        }
      }
    } else if (
      item.t === 't' &&
      typeof item.text === 'string' &&
      Number.isFinite(Number(item.x)) &&
      Number.isFinite(Number(item.y))
    ) {
      const parsedFont = parseRoomVisualFont(s.font, tilePx, s.size);
      if (!parsedFont.skip) {
        const tx = offsetX + (Number(item.x) + 0.5) * tilePx;
        const ty = offsetY + (Number(item.y) + 0.5) * tilePx;
        const hasBg = Boolean(typeof s.backgroundColor === 'string' && s.backgroundColor && s.backgroundColor !== 'transparent');
        ctx.font = parsedFont.ctxFont;
        ctx.textAlign = s.align === 'left' || s.align === 'right' ? s.align : 'center';
        ctx.textBaseline = hasBg ? 'middle' : 'alphabetic';
        if (hasBg) {
          const metrics = ctx.measureText(item.text);
          const tw = metrics.width;
          const pad = Number.isFinite(s.backgroundPadding)
            ? Math.max(0, s.backgroundPadding) * tilePx
            : 0.3 * tilePx;
          const ascent = Number.isFinite(metrics.actualBoundingBoxAscent)
            ? metrics.actualBoundingBoxAscent
            : parsedFont.fontSizePx * 0.55;
          const descent = Number.isFinite(metrics.actualBoundingBoxDescent)
            ? metrics.actualBoundingBoxDescent
            : parsedFont.fontSizePx * 0.35;
          const bx =
            ctx.textAlign === 'center'
              ? tx - tw / 2 - pad
              : ctx.textAlign === 'right'
                ? tx - tw - pad
                : tx - pad;
          const by = ty - ascent - pad;
          ctx.fillStyle = s.backgroundColor;
          drawRoundedRectPath(ctx, bx, by, tw + pad * 2, ascent + descent + pad * 2, Math.max(2, tilePx * 0.14));
          ctx.fill();
        }
        if (typeof s.stroke === 'string' && s.stroke && s.stroke !== 'transparent') {
          ctx.strokeStyle = s.stroke;
          ctx.lineJoin = 'round';
          const strokeW = Number.isFinite(Number(s.strokeWidth)) ? Number(s.strokeWidth) : 0.15;
          ctx.lineWidth = Math.max(0.5, strokeW * tilePx);
          ctx.strokeText(item.text, tx, ty);
        }
        ctx.fillStyle = typeof s.color === 'string' && s.color ? s.color : '#ffffff';
        ctx.fillText(item.text, tx, ty);
      }
    }

    ctx.restore();
  }
  ctx.restore();
}

function drawSelectedTile(
  ctx: CanvasRenderingContext2D,
  selectedTile: OverlayTileCoord,
  camera: CameraState,
): void {
  if (
    selectedTile.x < 0 ||
    selectedTile.x > 49 ||
    selectedTile.y < 0 ||
    selectedTile.y > 49
  ) {
    return;
  }
  const {offsetX, offsetY, tilePx} = camera;
  const x0 = offsetX + selectedTile.x * tilePx;
  const y0 = offsetY + selectedTile.y * tilePx;
  const x1 = x0 + tilePx;
  const y1 = y0 + tilePx;
  const arm = Math.max(3, Math.min(tilePx * 0.32, 12));

  ctx.save();
  ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.fillRect(x0, y0, tilePx, tilePx);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(1, tilePx - 1), Math.max(1, tilePx - 1));

  ctx.strokeStyle = '#38BDF8';
  ctx.lineWidth = Math.max(2, Math.min(3.2, tilePx * 0.12));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y0 + arm);
  ctx.lineTo(x0, y0);
  ctx.lineTo(x0 + arm, y0);

  ctx.moveTo(x1 - arm, y0);
  ctx.lineTo(x1, y0);
  ctx.lineTo(x1, y0 + arm);

  ctx.moveTo(x1, y1 - arm);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x1 - arm, y1);

  ctx.moveTo(x0 + arm, y1);
  ctx.lineTo(x0, y1);
  ctx.lineTo(x0, y1 - arm);
  ctx.stroke();
  ctx.restore();
}

const COMBAT_MIN_TILE_PX = 10;
const COMBAT_FLOAT_TILES = 0.55;
const COMBAT_COLOR_DAMAGE = '#FF4D4F';
const COMBAT_COLOR_HEAL = '#4ADE80';
const COMBAT_COLOR_STRUCTURE = '#FB923C';
const COMBAT_STROKE_COLOR = 'rgba(0, 0, 0, 0.85)';

function drawTinyShieldBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  fillColor: string,
): void {
  const halfW = size * 0.42;
  const topY = y - size * 0.44;
  const midY = y + size * 0.04;
  const botY = y + size * 0.48;

  ctx.beginPath();
  ctx.moveTo(x, topY);
  ctx.lineTo(x + halfW, topY + size * 0.14);
  ctx.lineTo(x + halfW, midY);
  ctx.quadraticCurveTo(x + halfW * 0.72, botY - size * 0.06, x, botY);
  ctx.quadraticCurveTo(x - halfW * 0.72, botY - size * 0.06, x - halfW, midY);
  ctx.lineTo(x - halfW, topY + size * 0.14);
  ctx.closePath();

  ctx.strokeStyle = COMBAT_STROKE_COLOR;
  ctx.lineWidth = Math.max(1.8, size * 0.18);
  ctx.lineJoin = 'round';
  ctx.stroke();

  ctx.fillStyle = fillColor;
  ctx.fill();
}

function drawCombatNumbers(
  ctx: CanvasRenderingContext2D,
  items: RenderedCombatNumber[],
  camera: CameraState,
): void {
  const {offsetX, offsetY, tilePx} = camera;
  if (tilePx < COMBAT_MIN_TILE_PX) return;

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const unitFontPx = Math.max(10, Math.min(22, Math.round(tilePx * 0.42)));
  const structureFontPx = Math.max(9, Math.min(18, Math.round(tilePx * 0.34)));
  const slotStep = Math.max(unitFontPx * 1.18, tilePx * 0.48);

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
    if (!Number.isFinite(item.amount) || item.amount === 0) continue;
    const alpha = Math.max(0, Math.min(1, Number.isFinite(item.alpha) ? item.alpha : 0));
    if (alpha <= 0.01) continue;

    const progress = Math.max(0, Math.min(1, Number.isFinite(item.progress) ? item.progress : 0));
    const slot = Number.isFinite(item.slot) && item.slot > 0 ? item.slot : 0;
    const isStructure = item.kind === 'structureDamage';
    const fontPx = isStructure ? structureFontPx : unitFontPx;
    const text =
      item.kind === 'heal'
        ? `+${Math.round(Math.abs(item.amount))}`
        : `-${Math.round(Math.abs(item.amount))}`;
    const fillColor =
      item.kind === 'heal'
        ? COMBAT_COLOR_HEAL
        : isStructure
          ? COMBAT_COLOR_STRUCTURE
          : COMBAT_COLOR_DAMAGE;

    const cx = offsetX + (item.x + 0.5) * tilePx;
    const baseY = offsetY + (item.y - 0.05) * tilePx;
    const cy = baseY - slot * slotStep - progress * (COMBAT_FLOAT_TILES * tilePx);

    ctx.globalAlpha = alpha;
    ctx.font = `800 ${fontPx}px ${DEFAULT_FONT_FAMILY}`;
    ctx.strokeStyle = COMBAT_STROKE_COLOR;
    ctx.lineWidth = Math.max(2.4, fontPx * 0.24);
    ctx.fillStyle = fillColor;

    if (isStructure) {
      const textWidth = ctx.measureText(text).width;
      const badgeSize = Math.max(7, fontPx * 0.68);
      const gap = Math.max(2, fontPx * 0.2);
      const totalWidth = badgeSize + gap + textWidth;
      const startX = cx - totalWidth / 2;
      drawTinyShieldBadge(ctx, startX + badgeSize / 2, cy, badgeSize, fillColor);
      ctx.textAlign = 'left';
      const textX = startX + badgeSize + gap;
      ctx.strokeText(text, textX, cy);
      ctx.fillText(text, textX, cy);
    } else {
      ctx.textAlign = 'center';
      ctx.strokeText(text, cx, cy);
      ctx.fillText(text, cx, cy);
    }
  }

  ctx.restore();
}

export function drawOverlayCanvas(
  ctx: CanvasRenderingContext2D,
  params: DrawOverlayParams,
): void {
  const {width, height, camera, layers, visualStr, selectedTile, combatNumbers, clipRect} = params;
  ctx.clearRect(0, 0, width, height);
  if (!Number.isFinite(camera.tilePx) || camera.tilePx <= 0) return;

  if (clipRect) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipRect.x, clipRect.y, clipRect.width, clipRect.height);
    ctx.clip();
  }

  if (layers.grid) {
    drawGridLayer(ctx, camera);
  }
  if (layers.visuals) {
    drawRoomVisuals(ctx, visualStr, camera);
  }
  if (selectedTile) {
    drawSelectedTile(ctx, selectedTile, camera);
  }
  if (layers.showCombatNumbers !== false && combatNumbers && combatNumbers.length > 0) {
    drawCombatNumbers(ctx, combatNumbers, camera);
  }

  if (clipRect) {
    ctx.restore();
  }
}
