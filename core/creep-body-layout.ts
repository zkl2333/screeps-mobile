export const BODY_MATRIX_COLS = 10;

// Standard 10-column body matrix proportions:
// base dot diameter : spacing : boost border = 13 : 5 : 2 (center-to-center step = 18).
export const BODY_DOT_UNITS = 13;
export const BODY_GAP_UNITS = 5;
export const BODY_BOOST_BORDER_UNITS = 2;
export const BODY_DEAD_INSET_UNITS = 1;
export const BODY_STEP_UNITS = BODY_DOT_UNITS + BODY_GAP_UNITS;

const CARD_MIN_BASE_DOT = 12;
const CARD_MAX_BASE_DOT = 24;
const CARD_DEFAULT_WIDTH = 316;

const EMBEDDED_MIN_BASE_DOT = 11;
const EMBEDDED_MAX_BASE_DOT = 20;
const EMBEDDED_DEFAULT_WIDTH = 280;

const MIN_BOOST_BORDER = 1.5;
const MIN_BOOST_CLEARANCE = 1;

export interface CreepBodyMatrixMetrics {
  cols: number;
  baseDotSize: number;
  boostBorderWidth: number;
  boostDotSize: number;
  dotGap: number;
  step: number;
  cellSize: number;
  cellGap: number;
  rowGap: number;
  totalWidth: number;
  deadOverlayInset: number;
  deadOverlayRadius: number;
}

export interface CreepBodyMatrixLayoutOptions {
  cols?: number;
  embedded?: boolean;
}

function roundHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

export function getBodyMatrixTotalUnits(cols: number): number {
  const safeCols = Math.max(1, Math.floor(cols));
  return (
    (safeCols - 1) * BODY_STEP_UNITS +
    BODY_DOT_UNITS +
    BODY_BOOST_BORDER_UNITS * 2
  );
}

/**
 * Compute proportional dot, spacing, and boost-ring metrics for the creep body matrix
 * so the dot-to-gap ratio stays consistent across mobile and tablet widths without
 * stretching inter-dot spacing.
 */
export function computeCreepBodyMatrixMetrics(
  containerWidth?: number,
  options: CreepBodyMatrixLayoutOptions = {},
): CreepBodyMatrixMetrics {
  const cols = Math.max(1, Math.floor(options.cols ?? BODY_MATRIX_COLS));
  const embedded = Boolean(options.embedded);
  const minBaseDot = embedded ? EMBEDDED_MIN_BASE_DOT : CARD_MIN_BASE_DOT;
  const maxBaseDot = embedded ? EMBEDDED_MAX_BASE_DOT : CARD_MAX_BASE_DOT;
  const fallbackWidth = embedded ? EMBEDDED_DEFAULT_WIDTH : CARD_DEFAULT_WIDTH;

  const hasExplicitWidth =
    typeof containerWidth === 'number' &&
    Number.isFinite(containerWidth) &&
    containerWidth > 0;
  const effectiveWidth = hasExplicitWidth ? containerWidth : fallbackWidth;

  const totalUnits = getBodyMatrixTotalUnits(cols);
  const minScale = minBaseDot / BODY_DOT_UNITS;
  const maxScale = maxBaseDot / BODY_DOT_UNITS;
  const rawScale = effectiveWidth / totalUnits;
  const scale = Math.min(maxScale, Math.max(minScale, rawScale));

  let baseDotSize = Math.max(
    minBaseDot,
    Math.min(maxBaseDot, roundHalf(BODY_DOT_UNITS * scale)),
  );
  let boostBorderWidth = Math.max(
    MIN_BOOST_BORDER,
    roundHalf(BODY_BOOST_BORDER_UNITS * scale),
  );
  let dotGap = Math.max(
    boostBorderWidth * 2 + MIN_BOOST_CLEARANCE,
    roundHalf(BODY_GAP_UNITS * scale),
  );

  // Prevent half-point rounding from overflowing measured narrow containers.
  if (hasExplicitWidth) {
    const calcTotalWidth = (dot: number, gap: number, border: number) =>
      (cols - 1) * (dot + gap) + (dot + border * 2);

    while (
      calcTotalWidth(baseDotSize, dotGap, boostBorderWidth) > effectiveWidth &&
      baseDotSize > minBaseDot
    ) {
      baseDotSize = roundHalf(baseDotSize - 0.5);
      const adjustedScale = baseDotSize / BODY_DOT_UNITS;
      boostBorderWidth = Math.max(
        MIN_BOOST_BORDER,
        roundHalf(BODY_BOOST_BORDER_UNITS * adjustedScale),
      );
      dotGap = Math.max(
        boostBorderWidth * 2 + MIN_BOOST_CLEARANCE,
        roundHalf(BODY_GAP_UNITS * adjustedScale),
      );
    }
  }

  const boostDotSize = baseDotSize + boostBorderWidth * 2;
  const step = baseDotSize + dotGap;
  const cellSize = boostDotSize;
  const cellGap = Math.max(MIN_BOOST_CLEARANCE, roundHalf(step - cellSize));
  const rowGap = cellGap;
  const totalWidth = roundHalf((cols - 1) * (cellSize + cellGap) + cellSize);

  const deadOverlayInset = Math.max(
    1,
    roundHalf((BODY_DEAD_INSET_UNITS * baseDotSize) / BODY_DOT_UNITS),
  );
  const deadOverlayRadius = Math.max(0, (baseDotSize - deadOverlayInset * 2) / 2);

  return {
    cols,
    baseDotSize,
    boostBorderWidth,
    boostDotSize,
    dotGap: roundHalf(cellGap + boostBorderWidth * 2),
    step: roundHalf(cellSize + cellGap),
    cellSize,
    cellGap,
    rowGap,
    totalWidth,
    deadOverlayInset,
    deadOverlayRadius,
  };
}

export interface CreepBodyDotCanvasMetrics {
  canvasSize: number;
  center: number;
  outerRadius: number;
  bleed: number;
}

/**
 * Compute an integer-sized SVG canvas with symmetric anti-aliasing bleed around
 * a circular body-part dot so half-point diameters do not clip along the right
 * or bottom edges on iOS CoreGraphics.
 */
export function computeCreepBodyDotCanvasMetrics(
  outerSize: number,
  bleedPx = 1,
): CreepBodyDotCanvasMetrics {
  if (!Number.isFinite(outerSize) || outerSize <= 0) {
    return {canvasSize: 0, center: 0, outerRadius: 0, bleed: 0};
  }
  const safeBleed = Number.isFinite(bleedPx) && bleedPx >= 0 ? bleedPx : 1;
  const canvasSize = Math.ceil(outerSize + safeBleed * 2);
  const center = canvasSize / 2;
  const outerRadius = outerSize / 2;
  const bleed = (canvasSize - outerSize) / 2;
  return {canvasSize, center, outerRadius, bleed};
}

export interface CreepBodyDamageOverlay {
  visible: boolean;
  deadRatio: number;
  coverHeight: number;
}

/**
 * Compute inner dark overlay geometry for a damaged or destroyed body-part dot
 * using the standard 1/13-inset inner radius and exact missing-HP proportion.
 */
export function computeCreepBodyDamageOverlay(
  deadOverlayRadius: number,
  hits: number,
  maxHits: number,
): CreepBodyDamageOverlay {
  if (
    !Number.isFinite(deadOverlayRadius) ||
    deadOverlayRadius <= 0 ||
    !Number.isFinite(maxHits) ||
    maxHits <= 0 ||
    !Number.isFinite(hits) ||
    hits >= maxHits
  ) {
    return {visible: false, deadRatio: 0, coverHeight: 0};
  }
  if (hits <= 0) {
    return {
      visible: true,
      deadRatio: 1,
      coverHeight: deadOverlayRadius * 2,
    };
  }
  const deadRatio = Math.max(0, Math.min(1, 1 - hits / maxHits));
  return {
    visible: true,
    deadRatio,
    coverHeight: deadOverlayRadius * 2 * deadRatio,
  };
}

export interface CreepBodySlotLike {
  index: number;
  type: string;
  status: 'intact' | 'damaged' | 'destroyed';
}

/**
 * Toggle selection of a body-part dot index with strict bounds checking.
 * Tapping the currently selected dot clears selection; out-of-range indices return null.
 */
export function toggleSelectedBodySlotIndex(
  currentIndex: number | null,
  tappedIndex: number,
  totalParts: number,
): number | null {
  if (
    !Number.isInteger(tappedIndex) ||
    !Number.isInteger(totalParts) ||
    totalParts <= 0 ||
    tappedIndex < 0 ||
    tappedIndex >= totalParts
  ) {
    return null;
  }
  return currentIndex === tappedIndex ? null : tappedIndex;
}

/**
 * Build a structural signature for a creep body's part sequence (ignoring hits)
 * so switching to a different body layout automatically resets slot selection,
 * while live HP ticks on the same creep preserve the inspected slot.
 */
export function getCreepBodyLayoutSignature(
  orderedParts: readonly Pick<CreepBodySlotLike, 'type'>[],
): string {
  if (!Array.isArray(orderedParts) || orderedParts.length === 0) return '';
  return orderedParts.map(part => part.type).join(',');
}

/**
 * Clamp or clear an existing selected dot index when `orderedParts` changes.
 */
export function reconcileSelectedBodySlotIndex(
  currentIndex: number | null,
  orderedParts: readonly Pick<CreepBodySlotLike, 'type'>[],
  previousSignature?: string,
): number | null {
  if (
    currentIndex === null ||
    !Number.isInteger(currentIndex) ||
    !Array.isArray(orderedParts) ||
    currentIndex < 0 ||
    currentIndex >= orderedParts.length
  ) {
    return null;
  }
  if (
    previousSignature !== undefined &&
    previousSignature !== getCreepBodyLayoutSignature(orderedParts)
  ) {
    return null;
  }
  return currentIndex;
}

/**
 * Pick a representative slot index when tapping a category row (preferring damaged,
 * then destroyed, then first slot of that type; tapping again while already inside
 * that category advances through its slots or deselects when only one exists).
 */
export function selectBodySlotForCategory(
  orderedParts: readonly CreepBodySlotLike[],
  categoryType: string,
  currentIndex: number | null,
): number | null {
  const matching = orderedParts.filter(slot => slot.type === categoryType);
  if (matching.length === 0) return null;

  const currentSlot =
    currentIndex !== null && currentIndex >= 0 && currentIndex < orderedParts.length
      ? orderedParts[currentIndex]
      : null;

  if (currentSlot && currentSlot.type === categoryType) {
    if (matching.length === 1) return null;
    const pos = matching.findIndex(slot => slot.index === currentSlot.index);
    const nextPos = pos >= 0 ? (pos + 1) % matching.length : 0;
    return matching[nextPos].index;
  }

  const firstDamaged = matching.find(slot => slot.status === 'damaged');
  if (firstDamaged) return firstDamaged.index;

  const firstDestroyed = matching.find(slot => slot.status === 'destroyed');
  if (firstDestroyed) return firstDestroyed.index;

  return matching[0].index;
}
