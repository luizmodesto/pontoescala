import { describe, expect, it } from "vitest";
import { LEGEND_ENTRIES, type ShiftCode } from "@/lib/legend";
import {
  analyzeScheduleGridFromImage,
  deskewRgbaImage,
  detectTableGridFromImage,
  estimateTiltAngleDeg,
  evaluateParsedGridAgainstGroundTruth,
  rotateRgbaImage,
  type SimpleRgbaImage,
} from "@/lib/schedule-parser";

function renderSyntheticGridWithBorders(
  groundTruth: ShiftCode[][],
  options?: { dimLighting?: boolean; deskBorder?: boolean }
): SimpleRgbaImage {
  const rows = groundTruth.length;
  const cols = groundTruth[0].length;
  const width = 900;
  const height = 420;
  const data = new Uint8ClampedArray(width * height * 4);

  const scaleLight = options?.dimLighting ? 0.72 : 1.0;
  const bgR = Math.round(244 * scaleLight);
  const bgG = Math.round(242 * scaleLight);
  const bgB = Math.round(236 * scaleLight);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      // Optional dark wooden desk at top/bottom 4% edges
      const isDesk = options?.deskBorder && (y < height * 0.04 || y > height * 0.96);
      data[idx] = isDesk ? 110 : bgR;
      data[idx + 1] = isDesk ? 78 : bgG;
      data[idx + 2] = isDesk ? 55 : bgB;
      data[idx + 3] = 255;
    }
  }

  const nameLeft = 40;
  const gridLeft = 180;
  const gridRight = 862;
  const headerTop = 70;
  const dataTop = 120;
  const dataBottom = 340;
  const colW = (gridRight - gridLeft) / cols;
  const rowH = (dataBottom - dataTop) / rows;
  const palette = new Map(LEGEND_ENTRIES.map((e) => [e.code, e.refRgb]));

  const drawHLine = (y: number) => {
    for (let x = nameLeft; x <= gridRight; x++) {
      for (let dy = 0; dy <= 1; dy++) {
        const py = Math.min(height - 1, Math.max(0, Math.round(y) + dy));
        const idx = (py * width + x) * 4;
        data[idx] = 25;
        data[idx + 1] = 25;
        data[idx + 2] = 25;
      }
    }
  };
  const drawVLine = (x: number) => {
    for (let y = headerTop; y <= dataBottom; y++) {
      const px = Math.min(width - 1, Math.max(0, Math.round(x)));
      const idx = (y * width + px) * 4;
      data[idx] = 25;
      data[idx + 1] = 25;
      data[idx + 2] = 25;
    }
  };

  // Fill cells
  for (let r = 0; r < rows; r++) {
    const y0 = Math.round(dataTop + r * rowH);
    const y1 = Math.round(dataTop + (r + 1) * rowH);
    for (let c = 0; c < cols; c++) {
      const x0 = Math.round(gridLeft + c * colW);
      const x1 = Math.round(gridLeft + (c + 1) * colW);
      const rgb = palette.get(groundTruth[r][c]) ?? [200, 200, 200];
      const cr = Math.round(rgb[0] * scaleLight);
      const cg = Math.round(rgb[1] * scaleLight);
      const cb = Math.round(rgb[2] * scaleLight);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = (y * width + x) * 4;
          data[idx] = cr;
          data[idx + 1] = cg;
          data[idx + 2] = cb;
        }
      }
    }
  }

  // Draw borders (header + data rows + columns)
  drawHLine(headerTop);
  drawHLine((headerTop + dataTop) / 2);
  for (let r = 0; r <= rows; r++) drawHLine(dataTop + r * rowH);
  drawVLine(nameLeft);
  for (let c = 0; c <= cols; c++) drawVLine(gridLeft + c * colW);

  return { width, height, data };
}

describe("Benchmark do leitor contra grelha de referência (rodada, inclinada e pouca luz)", () => {
  const groundTruth: ShiftCode[][] = [
    Array.from({ length: 31 }, (_, i) =>
      (["bege", "verde", "azul_inf", "amarelo", "castanho", "descanso", "ferias"] as ShiftCode[])[
        i % 7
      ]
    ),
    Array.from({ length: 31 }, (_, i) =>
      (["verde", "descanso", "bege", "castanho", "amarelo", "azul_inf", "ferias"] as ShiftCode[])[
        i % 7
      ]
    ),
    Array.from({ length: 31 }, (_, i) =>
      (["castanho", "bege", "descanso", "verde", "ferias", "amarelo", "azul_inf"] as ShiftCode[])[
        i % 7
      ]
    ),
  ];

  it("deteta automaticamente linhas, colunas e 100% das células em foto rodada 90° com mesa escura e pouca luz", () => {
    const raw = renderSyntheticGridWithBorders(groundTruth, {
      dimLighting: true,
      deskBorder: true,
    });
    const rotated = rotateRgbaImage(raw, 90);
    const upright = rotateRgbaImage(rotated, 270);

    const grid = detectTableGridFromImage(upright, 31);
    expect(grid.found).toBe(true);
    expect(grid.rowCount).toBe(3);
    expect(grid.detectedDayColumns).toBe(31);

    const parsed = analyzeScheduleGridFromImage(upright, {
      year: 2026,
      month: 12,
      rowCount: grid.rowCount,
      gridBounds: grid.gridBounds,
      colEdges: grid.colEdges,
      rowEdges: grid.rowEdges,
    });

    const report = evaluateParsedGridAgainstGroundTruth(parsed, groundTruth);
    expect(report.detectedRows).toBe(3);
    expect(report.detectedCols).toBe(31);
    expect(report.correctCells).toBe(93);
    expect(report.wronglyClassifiedAsCertain).toBe(0);
    expect(report.accuracyPercent).toBe(100);
  });

  it("corrige inclinação (+2°) e mantém elevada precisão sem falsos positivos confiantes", () => {
    const raw = renderSyntheticGridWithBorders(groundTruth, { dimLighting: false });
    const tilted = deskewRgbaImage(raw, 2);
    const estAngle = estimateTiltAngleDeg(tilted);
    expect(Math.abs(estAngle + 2)).toBeLessThanOrEqual(1);

    const deskewed = deskewRgbaImage(tilted, estAngle);
    const grid = detectTableGridFromImage(deskewed, 31);
    expect(grid.found).toBe(true);
    expect(grid.rowCount).toBe(3);

    const parsed = analyzeScheduleGridFromImage(deskewed, {
      year: 2026,
      month: 12,
      rowCount: grid.rowCount,
      gridBounds: grid.gridBounds,
      colEdges: grid.colEdges,
      rowEdges: grid.rowEdges,
    });

    const report = evaluateParsedGridAgainstGroundTruth(parsed, groundTruth);
    expect(report.accuracyPercent).toBeGreaterThanOrEqual(95);
    expect(report.wronglyClassifiedAsCertain).toBe(0);
  });
});
