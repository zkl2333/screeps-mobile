export interface CameraState {
  tilePx: number;
  offsetX: number;
  offsetY: number;
}

export interface OverlayLayerOptions {
  visuals: boolean;
  effects: boolean;
  labels: boolean;
  grid: boolean;
}

export interface OverlayTileCoord {
  x: number;
  y: number;
}

export interface OverlayEntity {
  _id?: string;
  type?: string;
  x?: number;
  y?: number;
  name?: string;
  user?: string;
  color?: number;
  spawning?: unknown;
  say?: {message?: string; isPublic?: boolean} | null;
  actionLog?: {say?: {message?: string; isPublic?: boolean} | null} | null;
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
  objects: OverlayEntity[];
  users: Record<string, OverlayUser>;
  currentUserId: string | null;
  selectedTile: OverlayTileCoord | null;
  livePositions?: Map<string, OverlayTileCoord>;
  clipRect?: {x: number; y: number; width: number; height: number} | null;
}

const DEFAULT_FONT_SIZE = 0.7;
const DEFAULT_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", Roboto, Arial, sans-serif';
const MIN_RENDERABLE_FONT_PX = 1.5;
export const MAX_VISUAL_ITEMS = 2000;

const FONT_PREFIX_KEYWORD_RE = /^(italic|oblique|small-caps|bold|bolder|lighter|normal)\b\s*/i;
const FONT_NUMERIC_WEIGHT_RE = /^([1-9]00)\s+(?=\d)/;
const FONT_SIZE_AND_FAMILY_RE =
  /^(\d+(?:\.\d+)?)(px)?(?:\s*\/\s*\d+(?:\.\d+)?(?:px|%)?)?(?:\s+(.*))?$/i;

const FLAG_COLORS: Record<number, string> = {
  1: '#F44336',
  2: '#9C27B0',
  3: '#2196F3',
  4: '#00BCD4',
  5: '#4CAF50',
  6: '#FFEB3B',
  7: '#FF9800',
  8: '#795548',
  9: '#9E9E9E',
  10: '#FFFFFF',
};

function clampAlpha(value: unknown, fallback: number): number {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : fallback;
}

interface ParsedVisualFont {
  fontSizePx: number;
  ctxFont: string;
  skip: boolean;
}

function parseRoomVisualFont(font: unknown, tilePx: number): ParsedVisualFont {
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

  const formattedPx = Number(fontSizePx.toFixed(2));
  const ctxFont = [...prefixTokens, `${formattedPx}px`, fontFamily].join(' ');
  const skip = !Number.isFinite(fontSizePx) || fontSizePx < MIN_RENDERABLE_FONT_PX;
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
  const seenLines = new Set<string>();
  let rendered = 0;

  ctx.save();
  ctx.beginPath();
  ctx.rect(offsetX - tilePx * 2, offsetY - tilePx * 2, tilePx * 54, tilePx * 54);
  ctx.clip();

  for (let i = 0; i < lines.length && rendered < MAX_VISUAL_ITEMS; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (seenLines.has(trimmed)) continue;
    seenLines.add(trimmed);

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
        const shouldStroke =
          (s.stroke !== undefined && s.stroke !== null && s.stroke !== 'transparent') ||
          !s.fill ||
          s.fill === 'transparent';
        if (shouldStroke && s.stroke !== null && s.stroke !== 'transparent') {
          if (applyStrokeStyle(ctx, s, tilePx)) {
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
      const parsedFont = parseRoomVisualFont(s.font, tilePx);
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
          const pad =
            (Number.isFinite(Number(s.backgroundPadding)) ? Number(s.backgroundPadding) : 0.3) *
            tilePx;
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

function resolveLabelColor(
  userId: string | undefined,
  users: Record<string, OverlayUser>,
  currentUserId: string | null,
): string {
  if (!userId) return '#E2E8F0';
  if (userId === '2') return '#FF6B6B';
  if (userId === '3') return '#FDBA74';
  if (currentUserId && userId === currentUserId) return '#A7F3D0';
  const userColor = users[userId]?.color;
  if (typeof userColor === 'string' && userColor.startsWith('#')) return userColor;
  return '#FCA5A5';
}

function drawEntityLabels(
  ctx: CanvasRenderingContext2D,
  objects: OverlayEntity[],
  users: Record<string, OverlayUser>,
  currentUserId: string | null,
  camera: CameraState,
  width: number,
  height: number,
  livePositions?: Map<string, OverlayTileCoord>,
): void {
  const {offsetX, offsetY, tilePx} = camera;
  if (tilePx < 6) return;

  const nameFontPx = Math.max(8, Math.min(13, tilePx * 0.44));
  const sayFontPx = Math.max(9.5, Math.min(13.5, tilePx * 0.46));

  ctx.save();
  ctx.textAlign = 'center';

  const pendingBubbles: Array<{cx: number; cy: number; text: string}> = [];

  // Pass 1: Flag & creep names
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj) continue;
    const isCreep = obj.type === 'creep' || obj.type === 'powerCreep';
    const isFlag = obj.type === 'flag';
    if (!isCreep && !isFlag) continue;
    if (isCreep && obj.spawning === true) continue;

    const liveCoord = isCreep && obj._id && livePositions ? livePositions.get(obj._id) : undefined;
    const tileX = liveCoord ? liveCoord.x : obj.x;
    const tileY = liveCoord ? liveCoord.y : obj.y;
    if (typeof tileX !== 'number' || typeof tileY !== 'number') continue;

    const cx = offsetX + (tileX + 0.5) * tilePx;
    const cy = offsetY + (tileY + 0.5) * tilePx;
    if (cx < -100 || cx > width + 100 || cy < -60 || cy > height + 60) continue;

    if (isFlag && typeof obj.name === 'string' && obj.name.trim()) {
      const flagLabel = obj.name.trim().slice(0, 18);
      const flagColor = FLAG_COLORS[Number(obj.color) || 10] ?? '#FFFFFF';
      ctx.font = `600 ${nameFontPx.toFixed(1)}px ${DEFAULT_FONT_FAMILY}`;
      ctx.textBaseline = 'top';
      ctx.lineWidth = 2.8;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(13, 16, 23, 0.9)';
      ctx.strokeText(flagLabel, cx, cy + tilePx * 0.52);
      ctx.fillStyle = flagColor;
      ctx.fillText(flagLabel, cx, cy + tilePx * 0.52);
      continue;
    }

    if (isCreep) {
      if (tilePx >= 9 && typeof obj.name === 'string' && obj.name.trim()) {
        const label = obj.name.trim().slice(0, 16);
        const color = resolveLabelColor(obj.user, users, currentUserId);
        ctx.font = `600 ${nameFontPx.toFixed(1)}px ${DEFAULT_FONT_FAMILY}`;
        ctx.textBaseline = 'top';
        ctx.lineWidth = 3;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(13, 16, 23, 0.92)';
        ctx.strokeText(label, cx, cy + tilePx * 0.56);
        ctx.fillStyle = color;
        ctx.fillText(label, cx, cy + tilePx * 0.56);
      }

      const sayPayload = obj.actionLog?.say ?? obj.say;
      const sayMsg =
        sayPayload && typeof sayPayload.message === 'string' ? sayPayload.message.trim() : '';
      if (sayMsg) {
        pendingBubbles.push({cx, cy, text: sayMsg.slice(0, 16)});
      }
    }
  }

  // Pass 2: Speech bubbles always render cleanly above creep names
  for (let i = 0; i < pendingBubbles.length; i++) {
    const {cx, cy, text} = pendingBubbles[i];
    ctx.font = `600 ${sayFontPx.toFixed(1)}px ${DEFAULT_FONT_FAMILY}`;
    const textW = ctx.measureText(text).width;
    const padX = Math.max(5, sayFontPx * 0.45);
    const padY = Math.max(2.5, sayFontPx * 0.25);
    const boxW = textW + padX * 2;
    const boxH = sayFontPx + padY * 2;
    const bx = cx - boxW / 2;
    const by = cy - tilePx * 0.62 - boxH - 4;

    ctx.fillStyle = 'rgba(248, 250, 252, 0.95)';
    drawRoundedRectPath(ctx, bx, by, boxW, boxH, Math.min(6, boxH / 2));
    ctx.fill();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Small speech tail
    ctx.beginPath();
    ctx.moveTo(cx - 3.5, by + boxH - 0.5);
    ctx.lineTo(cx, by + boxH + 4);
    ctx.lineTo(cx + 3.5, by + boxH - 0.5);
    ctx.closePath();
    ctx.fillStyle = 'rgba(248, 250, 252, 0.95)';
    ctx.fill();

    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0F172A';
    ctx.fillText(text, cx, by + boxH / 2 + 0.5);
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

export function drawOverlayCanvas(
  ctx: CanvasRenderingContext2D,
  params: DrawOverlayParams,
): void {
  const {
    width,
    height,
    camera,
    layers,
    visualStr,
    objects,
    users,
    currentUserId,
    selectedTile,
    livePositions,
    clipRect,
  } = params;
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
  if (layers.labels) {
    drawEntityLabels(ctx, objects, users, currentUserId, camera, width, height, livePositions);
  }
  if (selectedTile) {
    drawSelectedTile(ctx, selectedTile, camera);
  }

  if (clipRect) {
    ctx.restore();
  }
}
