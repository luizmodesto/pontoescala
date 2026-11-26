import { beforeEach, describe, expect, it } from "vitest";
import { LEGEND_ENTRIES, getLegendEntry, type ShiftCode } from "@/lib/legend";
import {
  analyzeQuadSelection,
  createQuadFromAutoRow,
  inferDayRangeFromQuad,
  moveWholeQuad,
  quadPointAt,
  updateQuadCorner,
  type RowSelectionQuad,
} from "@/lib/quad-row-reader";
import { deskewRgbaImage, type SimpleRgbaImage } from "@/lib/schedule-parser";
import { resetTestDb } from "@/db";
import { createUserAccount } from "@/lib/auth";
import {
  getMonthScheduleForUser,
  recordPunchForUser,
  saveMonthScheduleForUser,
} from "@/lib/services";
import { lisbonLocalToUtc } from "@/lib/timezone";

/**
 * Generates an anonymized copy of the reference sheet with a tilted target row
 * sandwiched between two neighboring rows of completely different colors!
 * - Row 0 (above): ALL Amarelo (yellow)
 * - Row 1 (target): Mix of Castanho, Bege, Descanso, Verde, Roxo
 * - Row 2 (below): ALL Azul (INF.) (blue)
 * - Name column on the left: white paper with dark text (must NOT be counted as Day 1!)
 */
function renderAnonymizedTiltedSheet(targetPattern: ShiftCode[], tiltDeg: number): {
  img: SimpleRgbaImage;
  targetQuad: RowSelectionQuad;
  daysStartU: number;
  tableGridLeft: number;
  tableGridRight: number;
} {
  const width = 960;
  const height = 400;
  const data = new Uint8ClampedArray(width * height * 4);

  // White paper background
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 246;
    data[i * 4 + 1] = 245;
    data[i * 4 + 2] = 242;
    data[i * 4 + 3] = 255;
  }

  const nameLeft = 50;
  const gridLeft = 190;
  const gridRight = 903;
  const row0Top = 120;
  const rowH = 38;
  const cols = 31;
  const colW = (gridRight - gridLeft) / cols;
  const palette = new Map(LEGEND_ENTRIES.map((e) => [e.code, e.refRgb]));

  const rows: ShiftCode[][] = [
    Array.from({ length: cols }, () => "amarelo"),
    targetPattern,
    Array.from({ length: cols }, () => "azul_inf"),
  ];

  // Fill cells
  for (let r = 0; r < 3; r++) {
    const y0 = row0Top + r * rowH;
    const y1 = y0 + rowH;
    // Name cell (white with dark text bar inside)
    for (let y = y0 + 14; y < y0 + 22; y++) {
      for (let x = nameLeft + 12; x < gridLeft - 18; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = 30;
        data[idx + 1] = 30;
        data[idx + 2] = 30;
      }
    }
    // Day cells
    for (let c = 0; c < cols; c++) {
      const x0 = Math.round(gridLeft + c * colW);
      const x1 = Math.round(gridLeft + (c + 1) * colW);
      const rgb = palette.get(rows[r][c]) ?? [200, 200, 200];
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = (y * width + x) * 4;
          data[idx] = rgb[0];
          data[idx + 1] = rgb[1];
          data[idx + 2] = rgb[2];
        }
      }
    }
  }

  // Draw crisp black borders
  const drawH = (y: number) => {
    for (let x = nameLeft; x <= gridRight; x++) {
      const idx = (Math.round(y) * width + x) * 4;
      data[idx] = 20;
      data[idx + 1] = 20;
      data[idx + 2] = 20;
    }
  };
  const drawV = (x: number) => {
    for (let y = row0Top; y <= row0Top + 3 * rowH; y++) {
      const idx = (y * width + Math.round(x)) * 4;
      data[idx] = 20;
      data[idx + 1] = 20;
      data[idx + 2] = 20;
    }
  };
  for (let r = 0; r <= 3; r++) drawH(row0Top + r * rowH);
  drawV(nameLeft);
  for (let c = 0; c <= cols; c++) drawV(gridLeft + c * colW);

  // Tilt the image by tiltDeg (simulating tilted smartphone photo)
  const tilted = deskewRgbaImage({ width, height, data }, tiltDeg);

  // Compute exact transformed 4 corners of Row 1 (target row) in the tilted image!
  const rad = (tiltDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = width / 2;
  const cy = height / 2;
  const mapPt = (px: number, py: number) => {
    const dx = px - cx;
    const dy = py - cy;
    return {
      x: (cx + dx * cos - dy * sin) / width,
      y: (cy + dx * sin + dy * cos) / height,
    };
  };

  const r1Top = row0Top + rowH;
  const r1Bot = r1Top + rowH;
  const targetQuad: RowSelectionQuad = {
    tl: mapPt(nameLeft, r1Top),
    tr: mapPt(gridRight, r1Top),
    br: mapPt(gridRight, r1Bot),
    bl: mapPt(nameLeft, r1Bot),
  };
  const daysStartU = (gridLeft - nameLeft) / (gridRight - nameLeft);

  return {
    img: tilted,
    targetQuad,
    daysStartU,
    tableGridLeft: gridLeft / width,
    tableGridRight: gridRight / width,
  };
}

describe("Teste de aceitação — Seleção manual com 4 cantos (linha inclinada, nome separado, dias 10..20)", () => {
  beforeEach(async () => {
    process.env.DATABASE_URL = "pglite://memory";
    await resetTestDb();
  });

  it("impede cruzamento de cantos, mantém limites da imagem e move a seleção inteira preservando formato", () => {
    const base = createQuadFromAutoRow({
      nameLeft: 0.1,
      gridRight: 0.9,
      rowTop: 0.4,
      rowBottom: 0.5,
    });

    // Attempting to drag TL past TR or BL is safely clamped
    const clamped = updateQuadCorner(base, "tl", { x: 0.99, y: 0.99 });
    expect(clamped.tl.x).toBeLessThan(clamped.tr.x);
    expect(clamped.tl.y).toBeLessThan(clamped.bl.y);

    // Moving whole quad preserves width & height and stays inside [0..1]
    const moved = moveWholeQuad(base, 0.25, -0.05);
    expect(moved.tr.x).toBeLessThanOrEqual(1);
    expect(moved.tr.x - moved.tl.x).toBeCloseTo(base.tr.x - base.tl.x, 5);
    expect(moved.bl.y - moved.tl.y).toBeCloseTo(base.bl.y - base.tl.y, 5);
  });

  it("lê linha inclinada (+2.2°) sem incluir nome como Dia 1 e sem contaminar com linhas vizinhas (Amarelo acima, Azul abaixo)", () => {
    const targetPattern: ShiftCode[] = Array.from({ length: 31 }, (_, i) => {
      const d = i + 1;
      if (d <= 6) return "castanho";
      if (d === 7 || d === 8) return "descanso";
      if (d <= 15) return "bege";
      if (d <= 20) return "verde";
      if (d <= 23) return "ferias";
      return "castanho";
    });

    const { img, targetQuad, daysStartU } = renderAnonymizedTiltedSheet(
      targetPattern,
      2.2
    );

    const res = analyzeQuadSelection(img, {
      year: 2026,
      month: 12,
      quad: targetQuad,
      daysStartU,
      daysEndU: 1,
      startDay: 1,
      endDay: 31,
    });

    expect(res.days).toHaveLength(31);
    // Day 1 MUST be castanho (NOT white/pendente from Name cell, NOT amarelo/azul_inf from neighbor rows!)
    expect(res.days[0].day).toBe(1);
    expect(res.days[0].shiftCode).toBe("castanho");

    for (let i = 0; i < 31; i++) {
      expect(res.days[i].day).toBe(i + 1);
      expect(res.days[i].shiftCode).toBe(targetPattern[i]);
      expect(res.days[i].shiftCode).not.toBe("amarelo");
      expect(res.days[i].shiftCode).not.toBe("azul_inf");
    }
  });

  it("selecionar apenas os dias 10 a 20 devolve dias 10..20 sem deslocar horários e preserva os outros dias e pontos guardados", async () => {
    const targetPattern: ShiftCode[] = Array.from({ length: 31 }, (_, i) => {
      const d = i + 1;
      if (d >= 10 && d <= 14) return "bege";
      if (d >= 15 && d <= 20) return "verde";
      return "castanho";
    });

    const { img, targetQuad, daysStartU, tableGridLeft, tableGridRight } =
      renderAnonymizedTiltedSheet(targetPattern, 2.0);

    // Construct a sub-quad covering ONLY days 10..20 along the tilted row!
    const uDay10 = daysStartU + ((10 - 1) / 31) * (1 - daysStartU);
    const uDay20End = daysStartU + (20 / 31) * (1 - daysStartU);
    const subQuad: RowSelectionQuad = {
      tl: quadPointAt(targetQuad, uDay10, 0),
      tr: quadPointAt(targetQuad, uDay20End, 0),
      br: quadPointAt(targetQuad, uDay20End, 1),
      bl: quadPointAt(targetQuad, uDay10, 1),
    };

    const inferred = inferDayRangeFromQuad({
      quad: subQuad,
      daysStartU: 0,
      daysEndU: 1,
      tableGridLeft,
      tableGridRight,
      daysInMonth: 31,
    });
    expect(inferred).toEqual({ startDay: 10, endDay: 20 });

    const partial = analyzeQuadSelection(img, {
      year: 2026,
      month: 12,
      quad: subQuad,
      daysStartU: 0,
      daysEndU: 1,
      startDay: inferred.startDay,
      endDay: inferred.endDay,
    });

    expect(partial.days).toHaveLength(11);
    expect(partial.days[0].day).toBe(10);
    expect(partial.days[0].workDate).toBe("2026-12-10");
    expect(partial.days[0].shiftCode).toBe("bege");
    expect(partial.days[5].day).toBe(15);
    expect(partial.days[5].shiftCode).toBe("verde");
    expect(partial.days[10].day).toBe(20);
    expect(partial.days[10].workDate).toBe("2026-12-20");
    expect(partial.days[10].shiftCode).toBe("verde");

    // Persist initial full month + punch on day 5, then save ONLY days 10..20!
    const user = await createUserAccount({
      name: "Colaboradora Teste",
      email: "colab.quad@exemplo.pt",
      password: "Password123",
    });
    const ferias = getLegendEntry("ferias");
    const descanso = getLegendEntry("descanso");

    await saveMonthScheduleForUser(user.id, {
      year: 2026,
      month: 12,
      days: [
        {
          workDate: "2026-12-05",
          shiftCode: ferias.code,
          dayStatus: "ferias",
          blocks: [],
          isResource: false,
          resourceNeedsConfirmation: false,
          annotations: [],
          needsReview: false,
          confirmed: true,
        },
        {
          workDate: "2026-12-10",
          shiftCode: descanso.code,
          dayStatus: "descanso",
          blocks: [],
          isResource: false,
          resourceNeedsConfirmation: false,
          annotations: [],
          needsReview: false,
          confirmed: true,
        },
        {
          workDate: "2026-12-25",
          shiftCode: descanso.code,
          dayStatus: "descanso",
          blocks: [],
          isResource: false,
          resourceNeedsConfirmation: false,
          annotations: [],
          needsReview: false,
          confirmed: true,
        },
      ],
    });

    await recordPunchForUser(user.id, {
      workDate: "2026-12-05",
      actionType: "clock_in",
      recordedAtUtc: lisbonLocalToUtc("2026-12-05", "08:30"),
    });

    // Save ONLY the analyzed partial range (days 10..20)
    await saveMonthScheduleForUser(user.id, {
      year: 2026,
      month: 12,
      days: partial.days.map((d) => ({
        workDate: d.workDate,
        shiftCode: d.shiftCode,
        dayStatus: d.dayStatus,
        blocks: d.blocks,
        isResource: d.isResource,
        resourceNeedsConfirmation: d.resourceNeedsConfirmation,
        annotations: d.annotations,
        needsReview: d.needsReview,
        reviewReason: d.reviewReason ?? null,
        confirmed: d.confirmed,
      })),
    });

    const finalMonth = await getMonthScheduleForUser(user.id, 2026, 12);
    // Day 5 (outside 10..20) stays Férias AND its punch is preserved!
    expect(finalMonth.days.find((d) => d.workDate === "2026-12-05")?.shiftCode).toBe("ferias");
    expect(finalMonth.days.find((d) => d.workDate === "2026-12-25")?.shiftCode).toBe("descanso");
    // Day 10 & Day 20 updated from partial quad selection!
    expect(finalMonth.days.find((d) => d.workDate === "2026-12-10")?.shiftCode).toBe("bege");
    expect(finalMonth.days.find((d) => d.workDate === "2026-12-20")?.shiftCode).toBe("verde");
    expect(finalMonth.punches).toHaveLength(1);
  });
});
