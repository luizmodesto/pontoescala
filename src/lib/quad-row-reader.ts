import { classifyCellRgb } from "./legend";
import {
  estimatePaperWhiteRgb,
  parseCellOverlayText,
  type ParsedDayDraft,
  type SimpleRgbaImage,
} from "./schedule-parser";
import { buildWorkDate, getDaysInMonth } from "./timezone";

export interface QuadPoint {
  x: number; // normalized [0..1] in upright image coordinates
  y: number; // normalized [0..1] in upright image coordinates
}

export interface RowSelectionQuad {
  tl: QuadPoint;
  tr: QuadPoint;
  br: QuadPoint;
  bl: QuadPoint;
}

export type QuadCornerKey = "tl" | "tr" | "br" | "bl";

const MIN_QUAD_WIDTH = 0.04;
const MIN_QUAD_HEIGHT = 0.012;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Updates a single corner of the quad while preventing corners from crossing
 * or leaving the [0..1] image bounds.
 */
export function updateQuadCorner(
  quad: RowSelectionQuad,
  corner: QuadCornerKey,
  target: QuadPoint
): RowSelectionQuad {
  const next: RowSelectionQuad = {
    tl: { ...quad.tl },
    tr: { ...quad.tr },
    br: { ...quad.br },
    bl: { ...quad.bl },
  };
  let x = clamp01(target.x);
  let y = clamp01(target.y);

  if (corner === "tl") {
    x = Math.min(x, quad.tr.x - MIN_QUAD_WIDTH);
    y = Math.min(y, quad.bl.y - MIN_QUAD_HEIGHT);
    next.tl = { x, y };
  } else if (corner === "tr") {
    x = Math.max(x, quad.tl.x + MIN_QUAD_WIDTH);
    y = Math.min(y, quad.br.y - MIN_QUAD_HEIGHT);
    next.tr = { x, y };
  } else if (corner === "bl") {
    x = Math.min(x, quad.br.x - MIN_QUAD_WIDTH);
    y = Math.max(y, quad.tl.y + MIN_QUAD_HEIGHT);
    next.bl = { x, y };
  } else if (corner === "br") {
    x = Math.max(x, quad.bl.x + MIN_QUAD_WIDTH);
    y = Math.max(y, quad.tr.y + MIN_QUAD_HEIGHT);
    next.br = { x, y };
  }

  return next;
}

/**
 * Translates all four corners together while preserving exact shape and staying within [0..1].
 */
export function moveWholeQuad(
  quad: RowSelectionQuad,
  dx: number,
  dy: number
): RowSelectionQuad {
  const xs = [quad.tl.x, quad.tr.x, quad.br.x, quad.bl.x];
  const ys = [quad.tl.y, quad.tr.y, quad.br.y, quad.bl.y];
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const clampedDx = Math.max(-minX, Math.min(1 - maxX, dx));
  const clampedDy = Math.max(-minY, Math.min(1 - maxY, dy));

  return {
    tl: { x: quad.tl.x + clampedDx, y: quad.tl.y + clampedDy },
    tr: { x: quad.tr.x + clampedDx, y: quad.tr.y + clampedDy },
    br: { x: quad.br.x + clampedDx, y: quad.br.y + clampedDy },
    bl: { x: quad.bl.x + clampedDx, y: quad.bl.y + clampedDy },
  };
}

/**
 * Maps normalized strip coordinates (u, v) in [0..1] to normalized image coordinates (x, y).
 */
export function quadPointAt(quad: RowSelectionQuad, u: number, v: number): QuadPoint {
  const topX = quad.tl.x + (quad.tr.x - quad.tl.x) * u;
  const topY = quad.tl.y + (quad.tr.y - quad.tl.y) * u;
  const botX = quad.bl.x + (quad.br.x - quad.bl.x) * u;
  const botY = quad.bl.y + (quad.br.y - quad.bl.y) * u;
  return {
    x: topX + (botX - topX) * v,
    y: topY + (botY - topY) * v,
  };
}

/**
 * Point-in-quad test (for dragging the interior of the blue band).
 */
export function isPointInsideQuad(quad: RowSelectionQuad, pt: QuadPoint): boolean {
  const poly = [quad.tl, quad.tr, quad.br, quad.bl];
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Builds an initial quad from the auto-detected row bounds (including the name column on the left).
 */
export function createQuadFromAutoRow(params: {
  nameLeft: number;
  gridRight: number;
  rowTop: number;
  rowBottom: number;
}): RowSelectionQuad {
  return {
    tl: { x: clamp01(params.nameLeft), y: clamp01(params.rowTop) },
    tr: { x: clamp01(params.gridRight), y: clamp01(params.rowTop) },
    br: { x: clamp01(params.gridRight), y: clamp01(params.rowBottom) },
    bl: { x: clamp01(params.nameLeft), y: clamp01(params.rowBottom) },
  };
}

/**
 * Extracts a straightened rectangular RGBA strip from the ORIGINAL clean image
 * using bilinear interpolation across the 4-corner quad.
 * Zero pixels from neighboring rows or overlay graphics enter the strip.
 */
export function extractWarpedQuadStrip(
  img: SimpleRgbaImage,
  quad: RowSelectionQuad,
  stripWidth = 1000,
  stripHeight = 48
): SimpleRgbaImage {
  const out = new Uint8ClampedArray(stripWidth * stripHeight * 4);
  const { width, height, data } = img;

  for (let sy = 0; sy < stripHeight; sy++) {
    const v = stripHeight > 1 ? sy / (stripHeight - 1) : 0.5;
    for (let sx = 0; sx < stripWidth; sx++) {
      const u = stripWidth > 1 ? sx / (stripWidth - 1) : 0.5;
      const p = quadPointAt(quad, u, v);
      const fx = Math.max(0, Math.min(width - 1.001, p.x * (width - 1)));
      const fy = Math.max(0, Math.min(height - 1.001, p.y * (height - 1)));

      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(width - 1, x0 + 1);
      const y1 = Math.min(height - 1, y0 + 1);
      const wx = fx - x0;
      const wy = fy - y0;

      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;

      const dst = (sy * stripWidth + sx) * 4;
      for (let c = 0; c < 3; c++) {
        const top = data[i00 + c] * (1 - wx) + data[i10 + c] * wx;
        const bot = data[i01 + c] * (1 - wx) + data[i11 + c] * wx;
        out[dst + c] = Math.round(top * (1 - wy) + bot * wy);
      }
      out[dst + 3] = 255;
    }
  }

  return { width: stripWidth, height: stripHeight, data: out };
}

/**
 * Infers startDay and endDay from where the quad's days region sits horizontally
 * relative to the full table's day grid [tableGridLeft..tableGridRight].
 */
export function inferDayRangeFromQuad(params: {
  quad: RowSelectionQuad;
  daysStartU: number;
  daysEndU: number;
  tableGridLeft: number;
  tableGridRight: number;
  daysInMonth: number;
}): { startDay: number; endDay: number } {
  const { quad, daysStartU, daysEndU, tableGridLeft, tableGridRight, daysInMonth } =
    params;
  const tableW = Math.max(0.05, tableGridRight - tableGridLeft);
  const pStart = quadPointAt(quad, daysStartU, 0.5);
  const pEnd = quadPointAt(quad, daysEndU, 0.5);

  const rawStart = ((pStart.x - tableGridLeft) / tableW) * daysInMonth + 1;
  const rawEnd = ((pEnd.x - tableGridLeft) / tableW) * daysInMonth;

  const startDay = Math.max(1, Math.min(daysInMonth, Math.round(rawStart)));
  const endDay = Math.max(startDay, Math.min(daysInMonth, Math.round(rawEnd)));
  return { startDay, endDay };
}

/**
 * Detects real vertical dark grid dividers inside the straightened strip's days area.
 */
export function detectVerticalDividersInStrip(
  strip: SimpleRgbaImage,
  daysStartU: number,
  daysEndU: number,
  expectedDayCount: number,
  paperWhiteRgb: [number, number, number]
): { dividersU: number[]; detectedByGrid: boolean } {
  const { width, height, data } = strip;
  const paperLum =
    0.299 * paperWhiteRgb[0] + 0.587 * paperWhiteRgb[1] + 0.114 * paperWhiteRgb[2];
  const darkThresh = paperLum * 0.52;

  const xStart = Math.max(0, Math.floor(daysStartU * width));
  const xEnd = Math.min(width - 1, Math.ceil(daysEndU * width));
  const y0 = Math.floor(height * 0.12);
  const y1 = Math.ceil(height * 0.88);
  const spanY = Math.max(1, y1 - y0);

  const vProj = new Float32Array(width);
  for (let x = xStart; x <= xEnd; x++) {
    let dark = 0;
    for (let y = y0; y < y1; y++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum < darkThresh && chroma < 48) dark++;
    }
    vProj[x] = dark / spanY;
  }

  // Sequential local snap: handles perspective foreshortening where columns narrow slightly left->right
  const totalU = Math.max(0.01, daysEndU - daysStartU);
  const avgStepU = totalU / expectedDayCount;
  const searchRadiusPx = Math.max(3, Math.floor(avgStepU * width * 0.36));

  const dividersU: number[] = [];
  let snappedCount = 0;

  for (let i = 0; i <= expectedDayCount; i++) {
    let nominalU: number;
    if (i === 0) {
      nominalU = daysStartU;
    } else if (i === expectedDayCount) {
      nominalU = daysEndU;
    } else {
      // Blend previous snapped position + remaining average step for smooth perspective tracking
      const prevU = dividersU[i - 1];
      const remainingSteps = expectedDayCount - (i - 1);
      const localStep = (daysEndU - prevU) / remainingSteps;
      nominalU = prevU + localStep;
    }

    const nominalPx = Math.round(nominalU * width);
    const lo = Math.max(0, nominalPx - searchRadiusPx);
    const hi = Math.min(width - 1, nominalPx + searchRadiusPx);

    let bestPx = nominalPx;
    let bestScore = 0;
    for (let x = lo; x <= hi; x++) {
      // Slight preference for peaks closer to nominalPx when scores tie
      const distPenalty = 1 - (Math.abs(x - nominalPx) / (searchRadiusPx + 1)) * 0.12;
      const weighted = vProj[x] * distPenalty;
      if (weighted > bestScore && vProj[x] >= 0.25) {
        bestScore = weighted;
        bestPx = x;
      }
    }

    if (bestScore > 0) {
      dividersU.push(bestPx / width);
      snappedCount++;
    } else {
      dividersU.push(nominalU);
    }
  }

  // Ensure strictly monotonic dividers
  for (let i = 1; i < dividersU.length; i++) {
    if (dividersU[i] <= dividersU[i - 1] + 0.002) {
      dividersU[i] = daysStartU + i * avgStepU;
    }
  }

  return {
    dividersU,
    detectedByGrid: snappedCount >= Math.max(2, Math.floor(expectedDayCount * 0.45)),
  };
}

/**
 * Magnetically snaps a single corner point (x, y) in [0..1] to the nearest
 * dark neutral horizontal & vertical printed grid border lines within `radiusPx`.
 */
export function snapCornerToBlackLines(
  img: SimpleRgbaImage,
  pt: QuadPoint,
  radiusPx = 12
): QuadPoint {
  const { width, height, data } = img;
  const paper = estimatePaperWhiteRgb(img);
  const paperLum = 0.299 * paper[0] + 0.587 * paper[1] + 0.114 * paper[2];
  const darkThresh = paperLum * 0.55;

  const isInk = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    return lum < darkThresh && chroma < 50;
  };

  const cx = Math.round(pt.x * (width - 1));
  const cy = Math.round(pt.y * (height - 1));

  // Search horizontal black line (varying y) across a horizontal segment of +-24px
  let bestY = cy;
  let bestHScore = 0;
  const hx0 = Math.max(0, cx - 24);
  const hx1 = Math.min(width - 1, cx + 24);
  for (let y = Math.max(0, cy - radiusPx); y <= Math.min(height - 1, cy + radiusPx); y++) {
    let hits = 0;
    for (let x = hx0; x <= hx1; x++) {
      if (isInk(x, y)) hits++;
    }
    const ratio = hits / Math.max(1, hx1 - hx0 + 1);
    const weighted = ratio * (1 - (Math.abs(y - cy) / (radiusPx + 1)) * 0.15);
    if (ratio >= 0.35 && weighted > bestHScore) {
      bestHScore = weighted;
      bestY = y;
    }
  }

  // Search vertical black line (varying x) across a vertical segment of +-18px
  let bestX = cx;
  let bestVScore = 0;
  const vy0 = Math.max(0, cy - 18);
  const vy1 = Math.min(height - 1, cy + 18);
  for (let x = Math.max(0, cx - radiusPx); x <= Math.min(width - 1, cx + radiusPx); x++) {
    let hits = 0;
    for (let y = vy0; y <= vy1; y++) {
      if (isInk(x, y)) hits++;
    }
    const ratio = hits / Math.max(1, vy1 - vy0 + 1);
    const weighted = ratio * (1 - (Math.abs(x - cx) / (radiusPx + 1)) * 0.15);
    if (ratio >= 0.35 && weighted > bestVScore) {
      bestVScore = weighted;
      bestX = x;
    }
  }

  return {
    x: bestX / Math.max(1, width - 1),
    y: bestY / Math.max(1, height - 1),
  };
}

export interface QuadRowAnalysisConfig {
  year: number;
  month: number;
  quad: RowSelectionQuad;
  /** Where the day columns start inside the quad (0..1). Everything left of this is the Name cell! */
  daysStartU: number;
  /** Where the day columns end inside the quad (0..1, usually 1). */
  daysEndU: number;
  /** First day number covered by [daysStartU..daysEndU] (e.g. 1 or 10). */
  startDay: number;
  /** Last day number covered by [daysStartU..daysEndU] (e.g. 31 or 20). */
  endDay: number;
  /** Optional manually adjusted divider positions in [0..1] (length = endDay - startDay + 2) */
  customDividersU?: number[];
  /** Optional OCR hints keyed by day number (e.g. { 19: "**", 24: "3" }) */
  cellOcrHints?: Record<number, string>;
}

export interface QuadRowAnalysisResult {
  days: Array<ParsedDayDraft & { cellBoundsInStrip: { x0: number; x1: number } }>;
  dividersU: number[];
  detectedByGrid: boolean;
  strip: SimpleRgbaImage;
  startDay: number;
  endDay: number;
}

/**
 * Analyzes ONLY the manually selected 4-corner row quad and day range [startDay..endDay]
 * directly on the ORIGINAL clean image (without blue overlay or neighbor row pixels).
 */
export function analyzeQuadSelection(
  originalImg: SimpleRgbaImage,
  config: QuadRowAnalysisConfig
): QuadRowAnalysisResult {
  const daysInMonth = getDaysInMonth(config.year, config.month);
  const startDay = Math.max(1, Math.min(daysInMonth, config.startDay));
  const endDay = Math.max(startDay, Math.min(daysInMonth, config.endDay));
  const dayCount = endDay - startDay + 1;

  const paperWhite = estimatePaperWhiteRgb(originalImg);
  const strip = extractWarpedQuadStrip(originalImg, config.quad, 1000, 48);

  const detected =
    config.customDividersU && config.customDividersU.length === dayCount + 1
      ? { dividersU: config.customDividersU, detectedByGrid: true }
      : detectVerticalDividersInStrip(
          strip,
          config.daysStartU,
          config.daysEndU,
          dayCount,
          paperWhite
        );

  const days: Array<ParsedDayDraft & { cellBoundsInStrip: { x0: number; x1: number } }> = [];

  for (let i = 0; i < dayCount; i++) {
    const dayNum = startDay + i;
    const u0 = detected.dividersU[i];
    const u1 = detected.dividersU[i + 1];
    const x0 = Math.max(0, Math.floor(u0 * strip.width));
    const x1 = Math.min(strip.width - 1, Math.ceil(u1 * strip.width));

    // Sample inner safe core of the cell (strictly avoiding borders & neighbor rows!)
    const padX = Math.max(2, Math.floor((x1 - x0) * 0.22));
    const sy0 = Math.floor(strip.height * 0.22);
    const sy1 = Math.ceil(strip.height * 0.78);
    const sx0 = Math.min(x1, x0 + padX);
    const sx1 = Math.max(sx0, x1 - padX);

    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    let totalPixels = 0;
    let redInk = 0;
    let darkInk = 0;

    for (let y = sy0; y <= sy1; y++) {
      for (let x = sx0; x <= sx1; x++) {
        const idx = (y * strip.width + x) * 4;
        const r = strip.data[idx];
        const g = strip.data[idx + 1];
        const b = strip.data[idx + 2];
        totalPixels++;
        if (r > 150 && r - g > 65 && r - b > 65) {
          redInk++;
          continue;
        }
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum < 45) {
          darkInk++;
          continue;
        }
        rs.push(r);
        gs.push(g);
        bs.push(b);
      }
    }

    rs.sort((a, b) => a - b);
    gs.sort((a, b) => a - b);
    bs.sort((a, b) => a - b);
    const mid = Math.floor(rs.length / 2);
    const medianRgb: [number, number, number] =
      rs.length > 0 ? [rs[mid], gs[mid], bs[mid]] : [128, 128, 128];

    const cls = classifyCellRgb(medianRgb, paperWhite);
    const hint = parseCellOverlayText(config.cellOcrHints?.[dayNum] ?? "");
    const hasRed = totalPixels > 0 && redInk / totalPixels >= 0.015;
    const hasDark = totalPixels > 0 && darkInk / totalPixels >= 0.015;

    const isResource = hint.isResource || hasRed;
    const annotations = [...hint.annotations];
    const reasons: string[] = [];

    if (cls.ambiguous && cls.reason) reasons.push(cls.reason);
    const resourceNeedsConfirmation = isResource && cls.blocks.length === 0;
    if (resourceNeedsConfirmation) {
      reasons.push(
        "Colaborador de recurso (**) sem horário definido — confirme o turno."
      );
    }
    if (annotations.length > 0) {
      reasons.push(`Anotação "${annotations.join(", ")}" sem legenda — rever.`);
    } else if (hasDark && cls.shiftCode === "amarelo") {
      reasons.push("Detetado número sobre a célula — confirme anotação (1 ou 3).");
    }

    const needsReview = reasons.length > 0 || cls.ambiguous;

    days.push({
      day: dayNum,
      workDate: buildWorkDate(config.year, config.month, dayNum),
      shiftCode: cls.shiftCode,
      dayStatus: cls.dayStatus,
      blocks: cls.blocks,
      isResource,
      resourceNeedsConfirmation,
      annotations,
      needsReview,
      reviewReason: reasons.length > 0 ? reasons.join(" ") : undefined,
      confirmed: !needsReview,
      confidence: cls.confidence,
      sampledRgb: medianRgb,
      cellBoundsInStrip: { x0, x1 },
    });
  }

  return {
    days,
    dividersU: detected.dividersU,
    detectedByGrid: detected.detectedByGrid,
    strip,
    startDay,
    endDay,
  };
}
