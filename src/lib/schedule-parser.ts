import type { ShiftBlock } from "@/db/schema";
import {
  classifyCellRgb,
  DEFAULT_WEEKLY_37H_NOTE,
  getLegendEntry,
  type DayStatus,
  type ShiftCode,
} from "./legend";
import { buildWorkDate, getDaysInMonth } from "./timezone";

export interface ParsedDayDraft {
  day: number;
  workDate: string;
  shiftCode: ShiftCode;
  dayStatus: DayStatus;
  blocks: ShiftBlock[];
  isResource: boolean; // **
  resourceNeedsConfirmation: boolean;
  annotations: string[]; // e.g. ["1"], ["3"]
  needsReview: boolean;
  reviewReason?: string;
  confirmed: boolean;
  confidence: number;
  sampledRgb?: [number, number, number];
  notes?: string;
}

export interface DetectedRow {
  rowIndex: number;
  label: string; // Temporary in-memory label (never saved to DB!)
  yStartRatio: number;
  yEndRatio: number;
  days: ParsedDayDraft[];
}

export interface GridAnalysisConfig {
  year: number;
  month: number;
  rowCount: number;
  /** Normalized region [0..1] of the day cells grid (excluding name column & headers) */
  gridBounds: {
    left: number;
    right: number;
    top: number;
    bottom: number;
  };
  /** Optional detected exact column/row boundaries in normalized [0..1] coordinates */
  colEdges?: number[];
  rowEdges?: number[];
  paperWhiteRgb?: [number, number, number];
}

export interface AutoDetectedGrid {
  found: boolean;
  rowCount: number;
  detectedDayColumns: number;
  columnValidationWarning?: string;
  tiltAngleDeg?: number;
  gridBounds: {
    left: number;
    right: number;
    top: number;
    bottom: number;
  };
  colEdges?: number[];
  rowEdges?: number[];
}

export interface SimpleRgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/**
 * Rotates an RGBA image buffer by 0, 90, 180, or 270 degrees clockwise.
 * Useful for both browser offscreen processing and Node.js automated tests.
 */
export function rotateRgbaImage(
  img: SimpleRgbaImage,
  degreesClockwise: 0 | 90 | 180 | 270
): SimpleRgbaImage {
  if (degreesClockwise === 0) return img;
  const { width, height, data } = img;
  const newWidth = degreesClockwise === 180 ? width : height;
  const newHeight = degreesClockwise === 180 ? height : width;
  const out = new Uint8ClampedArray(newWidth * newHeight * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let nx = x;
      let ny = y;
      if (degreesClockwise === 90) {
        nx = height - 1 - y;
        ny = x;
      } else if (degreesClockwise === 180) {
        nx = width - 1 - x;
        ny = height - 1 - y;
      } else if (degreesClockwise === 270) {
        nx = y;
        ny = width - 1 - x;
      }
      const srcIdx = (y * width + x) * 4;
      const dstIdx = (ny * newWidth + nx) * 4;
      out[dstIdx] = data[srcIdx];
      out[dstIdx + 1] = data[srcIdx + 1];
      out[dstIdx + 2] = data[srcIdx + 2];
      out[dstIdx + 3] = data[srcIdx + 3];
    }
  }
  return { width: newWidth, height: newHeight, data: out };
}

/**
 * Estimates paper white RGB from bright, low-saturation pixels across the
 * interior of the image (avoids dark desks/tables at photo borders!).
 */
export function estimatePaperWhiteRgb(img: SimpleRgbaImage): [number, number, number] {
  const samples: Array<{ lum: number; r: number; g: number; b: number }> = [];
  const stepX = Math.max(1, Math.floor(img.width / 60));
  const stepY = Math.max(1, Math.floor(img.height / 60));

  for (let y = Math.floor(img.height * 0.05); y < img.height * 0.95; y += stepY) {
    for (let x = Math.floor(img.width * 0.05); x < img.width * 0.95; x += stepX) {
      const idx = (y * img.width + x) * 4;
      const r = img.data[idx];
      const g = img.data[idx + 1];
      const b = img.data[idx + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const saturation = maxC > 0 ? (maxC - minC) / maxC : 0;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > 145 && saturation < 0.22) {
        samples.push({ lum, r, g, b });
      }
    }
  }

  if (samples.length < 10) return [245, 245, 245];
  samples.sort((a, b) => b.lum - a.lum);
  const start = Math.floor(samples.length * 0.03);
  const end = Math.max(start + 5, Math.floor(samples.length * 0.2));
  const slice = samples.slice(start, end);
  const avgR = Math.round(slice.reduce((s, p) => s + p.r, 0) / slice.length);
  const avgG = Math.round(slice.reduce((s, p) => s + p.g, 0) / slice.length);
  const avgB = Math.round(slice.reduce((s, p) => s + p.b, 0) / slice.length);
  return [avgR, avgG, avgB];
}

function findLinePeaks(profile: Float32Array, threshold: number, minGap: number): number[] {
  const peaks: number[] = [];
  let i = 0;
  while (i < profile.length) {
    if (profile[i] >= threshold) {
      let bestIdx = i;
      let bestVal = profile[i];
      let j = i + 1;
      while (j < profile.length && j - bestIdx < minGap) {
        if (profile[j] > bestVal) {
          bestVal = profile[j];
          bestIdx = j;
        }
        j++;
      }
      peaks.push(bestIdx);
      i = bestIdx + minGap;
    } else {
      i++;
    }
  }
  return peaks;
}

/**
 * Automatically detects the printed schedule table grid lines (rows and day columns)
 * from an upright RGBA image of a schedule sheet.
 */
export function detectTableGridFromImage(
  img: SimpleRgbaImage,
  daysInMonth: number
): AutoDetectedGrid {
  const { width, height, data } = img;
  const paper = estimatePaperWhiteRgb(img);
  const paperLum = 0.299 * paper[0] + 0.587 * paper[1] + 0.114 * paper[2];
  // Printed grid borders are dark AND near-neutral (low chroma), never colored shift fills!
  const darkThresh = paperLum * 0.48;

  const isBorderInk = (r: number, g: number, b: number) => {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    return lum < darkThresh && chroma < 42;
  };

  // 1. Horizontal dark-line projection across central 75% of width
  const xScanStart = Math.floor(width * 0.12);
  const xScanEnd = Math.floor(width * 0.94);
  const scanW = Math.max(1, xScanEnd - xScanStart);
  const hProj = new Float32Array(height);

  for (let y = 0; y < height; y++) {
    let dark = 0;
    for (let x = xScanStart; x < xScanEnd; x++) {
      const idx = (y * width + x) * 4;
      if (isBorderInk(data[idx], data[idx + 1], data[idx + 2])) dark++;
    }
    hProj[y] = dark / scanW;
  }

  const hLines = findLinePeaks(hProj, 0.35, Math.max(6, Math.floor(height * 0.015)));
  if (hLines.length < 4) {
    return {
      found: false,
      rowCount: 13,
      detectedDayColumns: 0,
      columnValidationWarning:
        "Não foi possível detetar automaticamente as linhas da tabela. Ajuste manualmente as margens.",
      gridBounds: { left: 0.2, right: 0.96, top: 0.24, bottom: 0.72 },
    };
  }

  let bestCluster: number[] = [];
  let current: number[] = [hLines[0]];
  for (let i = 1; i < hLines.length; i++) {
    if (hLines[i] - hLines[i - 1] < height * 0.28) {
      current.push(hLines[i]);
    } else {
      if (current.length > bestCluster.length) bestCluster = current;
      current = [hLines[i]];
    }
  }
  if (current.length > bestCluster.length) bestCluster = current;

  if (bestCluster.length < 4) {
    return {
      found: false,
      rowCount: 13,
      detectedDayColumns: 0,
      columnValidationWarning:
        "Grelha insuficiente para deteção automática. Ajuste as margens manualmente.",
      gridBounds: { left: 0.2, right: 0.96, top: 0.24, bottom: 0.72 },
    };
  }

  const tableTopPx = bestCluster[0];
  const tableBottomPx = bestCluster[bestCluster.length - 1];
  const tableH = Math.max(1, tableBottomPx - tableTopPx);

  // 2. Vertical dark-line projection inside [tableTopPx..tableBottomPx]
  const vProj = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    let dark = 0;
    for (let y = tableTopPx; y <= tableBottomPx; y++) {
      const idx = (y * width + x) * 4;
      if (isBorderInk(data[idx], data[idx + 1], data[idx + 2])) dark++;
    }
    vProj[x] = dark / tableH;
  }

  const vLines = findLinePeaks(vProj, 0.35, Math.max(4, Math.floor(width * 0.012)));

  let gridLeftPx = vLines[0] ?? Math.floor(width * 0.2);
  const gridRightPx = vLines[vLines.length - 1] ?? Math.floor(width * 0.96);

  if (vLines.length >= 6) {
    const gaps: number[] = [];
    for (let i = 1; i < vLines.length; i++) {
      gaps.push(vLines[i] - vLines[i - 1]);
    }
    const sortedGaps = [...gaps].sort((a, b) => a - b);
    const medianGap = sortedGaps[Math.floor(sortedGaps.length / 2)] || width / (daysInMonth + 4);

    for (let i = 0; i < Math.min(4, gaps.length); i++) {
      if (gaps[i] > medianGap * 2.1) {
        gridLeftPx = vLines[i + 1];
        break;
      }
    }
  }

  // 3. Skip uncolored header rows (day numbers & weekdays) to start at first colored collaborator row
  let firstDataRowIdx = 0;
  for (let r = 0; r < Math.min(3, bestCluster.length - 1); r++) {
    const ry0 = bestCluster[r] + 2;
    const ry1 = bestCluster[r + 1] - 2;
    if (ry1 <= ry0) continue;
    let coloredPixels = 0;
    let total = 0;
    for (let y = ry0; y <= ry1; y += 2) {
      for (let x = gridLeftPx + 2; x < gridRightPx - 2; x += 3) {
        const idx = (y * width + x) * 4;
        const rv = data[idx];
        const gv = data[idx + 1];
        const bv = data[idx + 2];
        const sat = Math.max(rv, gv, bv) - Math.min(rv, gv, bv);
        total++;
        if (sat > 22) coloredPixels++;
      }
    }
    const colorRatio = total > 0 ? coloredPixels / total : 0;
    if (colorRatio > 0.22) {
      firstDataRowIdx = r;
      break;
    }
    firstDataRowIdx = r + 1;
  }

  const dataRowLines = bestCluster.slice(firstDataRowIdx);
  const rowCount = Math.max(1, dataRowLines.length - 1);
  const rowEdges = dataRowLines.map((y) => y / height);

  // Extract day column vertical edges inside [gridLeftPx..gridRightPx]
  const dayVLines = vLines.filter((x) => x >= gridLeftPx - 2 && x <= gridRightPx + 2);
  const detectedDayColumns = Math.max(0, dayVLines.length - 1);
  let columnValidationWarning: string | undefined;
  let colEdges: number[] | undefined;

  if (detectedDayColumns === daysInMonth) {
    colEdges = dayVLines.map((x) => x / width);
  } else if (detectedDayColumns > 0 && Math.abs(detectedDayColumns - daysInMonth) >= 2) {
    columnValidationWarning = `Detetadas ${detectedDayColumns} colunas de dias, mas o mês tem ${daysInMonth} dias. Confirme as margens esquerda/direita antes de publicar.`;
  }

  return {
    found: true,
    rowCount,
    detectedDayColumns,
    columnValidationWarning,
    gridBounds: {
      left: gridLeftPx / width,
      right: gridRightPx / width,
      top: dataRowLines[0] / height,
      bottom: dataRowLines[dataRowLines.length - 1] / height,
    },
    colEdges,
    rowEdges,
  };
}

/**
 * Rotates an RGBA image by an arbitrary small angle (degrees) for deskew / perspective correction.
 */
export function deskewRgbaImage(
  img: SimpleRgbaImage,
  angleDeg: number
): SimpleRgbaImage {
  if (Math.abs(angleDeg) < 0.15) return img;
  const { width, height, data } = img;
  const out = new Uint8ClampedArray(width * height * 4);
  const rad = (-angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = width / 2;
  const cy = height / 2;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const sx = Math.round(cx + dx * cos - dy * sin);
      const sy = Math.round(cy + dx * sin + dy * cos);
      const dstIdx = (y * width + x) * 4;
      if (sx >= 0 && sx < width && sy >= 0 && sy < height) {
        const srcIdx = (sy * width + sx) * 4;
        out[dstIdx] = data[srcIdx];
        out[dstIdx + 1] = data[srcIdx + 1];
        out[dstIdx + 2] = data[srcIdx + 2];
        out[dstIdx + 3] = data[srcIdx + 3];
      } else {
        out[dstIdx] = 245;
        out[dstIdx + 1] = 245;
        out[dstIdx + 2] = 245;
        out[dstIdx + 3] = 255;
      }
    }
  }
  return { width, height, data: out };
}

/**
 * Estimates slight tilt angle (between -4° and +4°) by maximizing horizontal
 * line projection sharpness (variance) across candidate deskew angles.
 */
export function estimateTiltAngleDeg(img: SimpleRgbaImage): number {
  const candidates = [-3, -2, -1, 0, 1, 2, 3];
  let bestAngle = 0;
  let bestScore = -1;

  for (const ang of candidates) {
    const rotated = ang === 0 ? img : deskewRgbaImage(img, ang);
    const { width, height, data } = rotated;
    let score = 0;
    const stepX = Math.max(2, Math.floor(width / 120));
    for (let y = Math.floor(height * 0.15); y < height * 0.85; y += 2) {
      let dark = 0;
      for (let x = Math.floor(width * 0.15); x < width * 0.9; x += stepX) {
        const idx = (y * width + x) * 4;
        const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        if (lum < 110) dark++;
      }
      score += dark * dark;
    }
    if (score > bestScore) {
      bestScore = score;
      bestAngle = ang;
    }
  }
  return bestAngle;
}

export interface ProfileMatchCandidate {
  profileId: string;
  userId: string | null;
  name: string;
  employeeCode: string | null;
  sheetAliases?: string[];
}

export interface RowProfileMatchResult {
  rowIndex: number;
  detectedName: string;
  status: "sugerido_codigo" | "sugerido_nome" | "pendente";
  matchedProfileId: string | null;
  matchedUserId: string | null;
  confidence: number;
  reason: string;
}

function normalizePersonName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Matches parsed sheet rows to HR employee profiles safely:
 * - Exact employeeCode match -> high confidence suggestion
 * - Unambiguous normalized full-name match -> suggestion
 * - Similar, duplicate, or unknown names -> ALWAYS 'pendente' for manual HR confirmation!
 */
export function matchRowsToProfiles(
  rows: Array<{ rowIndex: number; detectedName: string; detectedCode?: string | null }>,
  profiles: ProfileMatchCandidate[]
): RowProfileMatchResult[] {
  const normProfiles = profiles.map((p) => ({
    ...p,
    normName: normalizePersonName(p.name),
    normCompact: normalizePersonName(p.name).replace(/\s+/g, ""),
    normAliases: (p.sheetAliases ?? []).map((a) =>
      normalizePersonName(a).replace(/\s+/g, "")
    ),
    normCode: p.employeeCode?.trim().toLowerCase() || null,
  }));

  return rows.map((row) => {
    const code = row.detectedCode?.trim().toLowerCase() || null;
    if (code) {
      const codeMatches = normProfiles.filter((p) => p.normCode === code);
      if (codeMatches.length === 1) {
        return {
          rowIndex: row.rowIndex,
          detectedName: row.detectedName,
          status: "sugerido_codigo",
          matchedProfileId: codeMatches[0].profileId,
          matchedUserId: codeMatches[0].userId,
          confidence: 0.99,
          reason: `Correspondência inequívoca pelo n.º interno (${codeMatches[0].employeeCode}).`,
        };
      }
    }

    const normRowName = normalizePersonName(row.detectedName);
    if (!normRowName || normRowName.startsWith("linha ")) {
      return {
        rowIndex: row.rowIndex,
        detectedName: row.detectedName,
        status: "pendente",
        matchedProfileId: null,
        matchedUserId: null,
        confidence: 0,
        reason: "Nome não reconhecido — associe manualmente.",
      };
    }

    const normRowCompact = normRowName.replace(/\s+/g, "");
    const exactMatches = normProfiles.filter(
      (p) =>
        p.normName === normRowName ||
        p.normCompact === normRowCompact ||
        p.normAliases.includes(normRowCompact)
    );
    if (exactMatches.length === 1) {
      return {
        rowIndex: row.rowIndex,
        detectedName: row.detectedName,
        status: "sugerido_nome",
        matchedProfileId: exactMatches[0].profileId,
        matchedUserId: exactMatches[0].userId,
        confidence: 0.95,
        reason: `Correspondência exata de nome (${exactMatches[0].name}).`,
      };
    }

    if (exactMatches.length > 1) {
      return {
        rowIndex: row.rowIndex,
        detectedName: row.detectedName,
        status: "pendente",
        matchedProfileId: null,
        matchedUserId: null,
        confidence: 0.3,
        reason: "Nome repetido em vários perfis — seleção manual obrigatória.",
      };
    }

    // Check if there are similar names (shared first or last token) — NEVER auto-assign!
    const tokens = normRowName.split(" ").filter((t) => t.length >= 3);
    const similar = normProfiles.filter((p) =>
      tokens.some((t) => p.normName.includes(t))
    );

    return {
      rowIndex: row.rowIndex,
      detectedName: row.detectedName,
      status: "pendente",
      matchedProfileId: null,
      matchedUserId: null,
      confidence: similar.length > 0 ? 0.45 : 0.1,
      reason:
        similar.length > 0
          ? `Nome parecido com ${similar.map((s) => s.name).join(", ")} — requer associação manual.`
          : "Nome desconhecido — associe manualmente ou crie perfil em RH.",
    };
  });
}

export interface GridBenchmarkReport {
  expectedRows: number;
  detectedRows: number;
  expectedCols: number;
  detectedCols: number;
  totalCells: number;
  correctCells: number;
  flaggedForReview: number;
  wronglyClassifiedAsCertain: number;
  accuracyPercent: number;
}

/**
 * Benchmarks parsed rows against a manually verified ground-truth grid.
 */
export function evaluateParsedGridAgainstGroundTruth(
  detectedRows: DetectedRow[],
  groundTruth: ShiftCode[][]
): GridBenchmarkReport {
  const expectedRows = groundTruth.length;
  const expectedCols = groundTruth[0]?.length ?? 0;
  let totalCells = 0;
  let correctCells = 0;
  let flaggedForReview = 0;
  let wronglyClassifiedAsCertain = 0;

  for (let r = 0; r < expectedRows; r++) {
    const detRow = detectedRows[r];
    for (let c = 0; c < expectedCols; c++) {
      totalCells++;
      const expected = groundTruth[r][c];
      const cell = detRow?.days[c];
      if (!cell) continue;
      if (cell.needsReview) {
        flaggedForReview++;
      }
      if (cell.shiftCode === expected) {
        correctCells++;
      } else if (!cell.needsReview) {
        wronglyClassifiedAsCertain++;
      }
    }
  }

  return {
    expectedRows,
    detectedRows: detectedRows.length,
    expectedCols,
    detectedCols: detectedRows[0]?.days.length ?? 0,
    totalCells,
    correctCells,
    flaggedForReview,
    wronglyClassifiedAsCertain,
    accuracyPercent:
      totalCells > 0 ? Math.round((correctCells / totalCells) * 1000) / 10 : 0,
  };
}

/**
 * Samples the median background RGB inside a cell (ignoring border lines and
 * dark text/symbols like "**", "1", "3") AND detects whether dark/red overlay
 * ink is present inside the cell.
 */
function sampleCellPixels(
  img: SimpleRgbaImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): {
  medianRgb: [number, number, number];
  hasRedSymbolInk: boolean;
  hasDarkDigitInk: boolean;
} {
  const padX = Math.max(1, Math.floor((x1 - x0) * 0.18));
  const padY = Math.max(1, Math.floor((y1 - y0) * 0.18));
  const sx0 = Math.max(0, Math.floor(x0 + padX));
  const sy0 = Math.max(0, Math.floor(y0 + padY));
  const sx1 = Math.min(img.width - 1, Math.ceil(x1 - padX));
  const sy1 = Math.min(img.height - 1, Math.ceil(y1 - padY));

  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  let totalPixels = 0;
  let redInkPixels = 0;
  let darkInkPixels = 0;

  for (let y = sy0; y <= sy1; y++) {
    for (let x = sx0; x <= sx1; x++) {
      const idx = (y * img.width + x) * 4;
      const r = img.data[idx];
      const g = img.data[idx + 1];
      const b = img.data[idx + 2];
      totalPixels++;

      // Detect red/orange "**" ink
      if (r > 150 && r - g > 65 && r - b > 65) {
        redInkPixels++;
        continue;
      }
      // Detect very dark ink (e.g. black digits "1" or "3")
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < 45) {
        darkInkPixels++;
        continue;
      }
      rs.push(r);
      gs.push(g);
      bs.push(b);
    }
  }

  if (rs.length === 0) {
    return {
      medianRgb: [128, 128, 128],
      hasRedSymbolInk: false,
      hasDarkDigitInk: false,
    };
  }

  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = Math.floor(rs.length / 2);

  return {
    medianRgb: [rs[mid], gs[mid], bs[mid]],
    hasRedSymbolInk: totalPixels > 0 && redInkPixels / totalPixels >= 0.015,
    hasDarkDigitInk: totalPixels > 0 && darkInkPixels / totalPixels >= 0.015,
  };
}

/**
 * Analyzes a grid region in an RGBA image into rows and day cells using
 * white-balanced CIE Lab color classification + overlay ink detection.
 */
export function analyzeScheduleGridFromImage(
  img: SimpleRgbaImage,
  config: GridAnalysisConfig,
  rowLabels?: string[],
  cellOcrHints?: Record<string, string> // key: `${rowIndex}:${day}` -> recognized text
): DetectedRow[] {
  const daysInMonth = getDaysInMonth(config.year, config.month);
  const paperWhite = config.paperWhiteRgb ?? estimatePaperWhiteRgb(img);

  const gridLeftPx = config.gridBounds.left * img.width;
  const gridRightPx = config.gridBounds.right * img.width;
  const gridTopPx = config.gridBounds.top * img.height;
  const gridBottomPx = config.gridBounds.bottom * img.height;

  const colWidth = (gridRightPx - gridLeftPx) / daysInMonth;
  const rowHeight = (gridBottomPx - gridTopPx) / config.rowCount;

  const rows: DetectedRow[] = [];

  for (let r = 0; r < config.rowCount; r++) {
    const y0 =
      config.rowEdges && config.rowEdges.length > r + 1
        ? config.rowEdges[r] * img.height
        : gridTopPx + r * rowHeight;
    const y1 =
      config.rowEdges && config.rowEdges.length > r + 1
        ? config.rowEdges[r + 1] * img.height
        : y0 + rowHeight;
    const days: ParsedDayDraft[] = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const x0 =
        config.colEdges && config.colEdges.length > d
          ? config.colEdges[d - 1] * img.width
          : gridLeftPx + (d - 1) * colWidth;
      const x1 =
        config.colEdges && config.colEdges.length > d
          ? config.colEdges[d] * img.width
          : x0 + colWidth;
      const sample = sampleCellPixels(img, x0, y0, x1, y1);
      const cls = classifyCellRgb(sample.medianRgb, paperWhite);

      const hintText = cellOcrHints?.[`${r}:${d}`] ?? "";
      const parsedOverlay = parseCellOverlayText(hintText);

      const isResource = parsedOverlay.isResource || sample.hasRedSymbolInk;
      const annotations = [...parsedOverlay.annotations];

      const reviewReasons: string[] = [];
      if (cls.ambiguous && cls.reason) {
        reviewReasons.push(cls.reason);
      }

      // If "**" coexists with rest/pendente (no work shift blocks), ask user to confirm hours
      const resourceNeedsConfirmation = isResource && cls.blocks.length === 0;
      if (resourceNeedsConfirmation) {
        reviewReasons.push(
          "Assinalado como colaborador de recurso (**) sem horário definido — confirme o horário ou estado."
        );
      }

      if (annotations.length > 0) {
        reviewReasons.push(
          `Anotação "${annotations.join(", ")}" sem explicação na legenda visível — rever manualmente.`
        );
      } else if (sample.hasDarkDigitInk && cls.shiftCode === "amarelo") {
        // Yellow cells in the reference sheet sometimes carry digits 1 or 3
        reviewReasons.push(
          "Detetada marcação/número sobre a célula — confirme se corresponde a anotação (ex.: 1 ou 3)."
        );
      }

      const needsReview =
        cls.ambiguous ||
        resourceNeedsConfirmation ||
        annotations.length > 0 ||
        reviewReasons.length > 0;

      days.push({
        day: d,
        workDate: buildWorkDate(config.year, config.month, d),
        shiftCode: cls.shiftCode,
        dayStatus: cls.dayStatus,
        blocks: cls.blocks,
        isResource,
        resourceNeedsConfirmation,
        annotations,
        needsReview,
        reviewReason: reviewReasons.length > 0 ? reviewReasons.join(" ") : undefined,
        confirmed: !needsReview,
        confidence: cls.confidence,
        sampledRgb: sample.medianRgb,
      });
    }

    rows.push({
      rowIndex: r,
      label: rowLabels?.[r] || `Linha ${r + 1}`,
      yStartRatio: y0 / img.height,
      yEndRatio: y1 / img.height,
      days,
    });
  }

  return rows;
}

/**
 * Parses cell overlay text (from Excel, PDF, OCR or manual hints) to extract "**" (resource)
 * and any other annotations/characters (e.g. "1", "3", "F", "X") as informational data.
 */
export function parseCellOverlayText(rawText: string): {
  isResource: boolean;
  annotations: string[];
} {
  const cleaned = rawText.trim();
  const isResource = /\*{1,2}/.test(cleaned);
  const annotations: string[] = [];

  const withoutStars = cleaned.replace(/\*+/g, " ").trim();
  if (withoutStars) {
    const tokens = withoutStars
      .split(/[\s,;]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    for (const token of tokens) {
      if (!annotations.includes(token)) {
        annotations.push(token);
      }
    }
  }
  return { isResource, annotations };
}

const PT_MONTH_MAP: Record<string, number> = {
  JANEIRO: 1,
  JAN: 1,
  FEVEREIRO: 2,
  FEV: 2,
  MARCO: 3,
  MARÇO: 3,
  MAR: 3,
  ABRIL: 4,
  ABR: 4,
  MAIO: 5,
  MAI: 5,
  JUNHO: 6,
  JUN: 6,
  JULHO: 7,
  JUL: 7,
  AGOSTO: 8,
  AGO: 8,
  SETEMBRO: 9,
  SET: 9,
  OUTUBRO: 10,
  OUT: 10,
  NOVEMBRO: 11,
  NOV: 11,
  DEZEMBRO: 12,
  DEZ: 12,
};

/**
 * Parses Portuguese month & year headers such as "DEZEMBRO.26", "DEZEMBRO 2026", "12/2026".
 */
export function parseMonthYearFromText(text: string): { year: number; month: number } | null {
  const upper = text
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  for (const [name, monthNum] of Object.entries(PT_MONTH_MAP)) {
    const normalizedKey = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const regex = new RegExp(`\\b${normalizedKey}[.\\s/\\-]*(\\d{2,4})\\b`);
    const match = upper.match(regex);
    if (match) {
      let yr = Number(match[1]);
      if (yr < 100) yr += 2000;
      if (yr >= 2020 && yr <= 2100) {
        return { year: yr, month: monthNum };
      }
    }
  }

  const numericMatch = upper.match(/\b(0?[1-9]|1[0-2])[/\-](20\d{2})\b/);
  if (numericMatch) {
    return {
      month: Number(numericMatch[1]),
      year: Number(numericMatch[2]),
    };
  }

  return null;
}

/**
 * Detects general notes from sheet OCR text (e.g., 37h/semana -6 min/dia).
 */
export function extractSheetNotesFromText(text: string): {
  weekly37hRuleNote: string | null;
  generalNotes: string[];
} {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 3);

  let weekly37hRuleNote: string | null = null;
  const generalNotes: string[] = [];

  for (const line of lines) {
    if (/37\s*h/i.test(line) || /6\s*min/i.test(line)) {
      weekly37hRuleNote = line;
    } else if (/f[eé]rias:/i.test(line) || /observa[çc][ãa]o/i.test(line)) {
      generalNotes.push(line);
    }
  }

  return {
    weekly37hRuleNote: weekly37hRuleNote ?? (lines.length === 0 ? DEFAULT_WEEKLY_37H_NOTE : null),
    generalNotes,
  };
}

/**
 * Generates an empty manual-fill month draft using the legend.
 */
export function createBlankMonthDraft(year: number, month: number): ParsedDayDraft[] {
  const daysCount = getDaysInMonth(year, month);
  const days: ParsedDayDraft[] = [];
  const descanso = getLegendEntry("descanso");
  for (let d = 1; d <= daysCount; d++) {
    const workDate = buildWorkDate(year, month, d);
    days.push({
      day: d,
      workDate,
      shiftCode: descanso.code,
      dayStatus: descanso.dayStatus,
      blocks: [],
      isResource: false,
      resourceNeedsConfirmation: false,
      annotations: [],
      needsReview: false,
      confirmed: true,
      confidence: 1,
    });
  }
  return days;
}

export interface DayDiffItem {
  workDate: string;
  previous: {
    shiftCode: string;
    dayStatus: string;
    blocks: ShiftBlock[];
    isResource: boolean;
    annotations: string[];
  };
  next: {
    shiftCode: string;
    dayStatus: string;
    blocks: ShiftBlock[];
    isResource: boolean;
    annotations: string[];
  };
  hasExistingPunches: boolean;
}

/**
 * Computes day-by-day differences when re-importing an existing month.
 */
export function computeScheduleDiff(
  existingDays: Array<{
    workDate: string;
    shiftCode: string;
    dayStatus: string;
    blocksJson: ShiftBlock[];
    isResource: boolean;
    annotationsJson: string[];
  }>,
  incomingDays: Array<{
    workDate: string;
    shiftCode: string;
    dayStatus: string;
    blocks: ShiftBlock[];
    isResource: boolean;
    annotations: string[];
  }>,
  datesWithPunches: Set<string>
): DayDiffItem[] {
  const existingMap = new Map(existingDays.map((d) => [d.workDate, d]));
  const diffs: DayDiffItem[] = [];

  for (const inc of incomingDays) {
    const prev = existingMap.get(inc.workDate);
    if (!prev) continue;

    const normalizeBlocks = (blks: ShiftBlock[] | undefined) =>
      (blks ?? []).map((b) => `${b.start}-${b.end}`).join("|");
    const prevBlocks = normalizeBlocks(prev.blocksJson);
    const nextBlocks = normalizeBlocks(inc.blocks);
    const prevAnn = (prev.annotationsJson ?? []).join(",");
    const nextAnn = (inc.annotations ?? []).join(",");

    const changed =
      prev.shiftCode !== inc.shiftCode ||
      prev.dayStatus !== inc.dayStatus ||
      prevBlocks !== nextBlocks ||
      prev.isResource !== inc.isResource ||
      prevAnn !== nextAnn;

    if (changed) {
      diffs.push({
        workDate: inc.workDate,
        previous: {
          shiftCode: prev.shiftCode,
          dayStatus: prev.dayStatus,
          blocks: prev.blocksJson ?? [],
          isResource: prev.isResource,
          annotations: prev.annotationsJson ?? [],
        },
        next: {
          shiftCode: inc.shiftCode,
          dayStatus: inc.dayStatus,
          blocks: inc.blocks ?? [],
          isResource: inc.isResource,
          annotations: inc.annotations ?? [],
        },
        hasExistingPunches: datesWithPunches.has(inc.workDate),
      });
    }
  }

  return diffs;
}
