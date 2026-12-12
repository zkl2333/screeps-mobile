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
