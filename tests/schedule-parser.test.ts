import { describe, expect, it } from "vitest";
import { classifyCellRgb, LEGEND_ENTRIES, type ShiftCode } from "@/lib/legend";
import {
  analyzeScheduleGridFromImage,
  extractSheetNotesFromText,
  parseCellOverlayText,
  parseMonthYearFromText,
  rotateRgbaImage,
  type SimpleRgbaImage,
} from "@/lib/schedule-parser";

function createSyntheticScheduleImage(
  rows: ShiftCode[][],
  options?: {
    warmTint?: boolean;
    redMarkCells?: Array<{ row: number; day: number }>;
  }
): SimpleRgbaImage {
  const days = 31;
  const width = 620;
  const height = 250;
  const data = new Uint8ClampedArray(width * height * 4);

  // Fill paper background
  const bgR = options?.warmTint ? 236 : 246;
  const bgG = options?.warmTint ? 226 : 246;
  const bgB = options?.warmTint ? 204 : 244;
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bgR;
    data[i * 4 + 1] = bgG;
    data[i * 4 + 2] = bgB;
    data[i * 4 + 3] = 255;
  }

  const gLeft = Math.round(width * 0.2);
  const gRight = Math.round(width * 0.96);
  const gTop = Math.round(height * 0.2);
  const gBottom = Math.round(height * 0.8);
  const colW = (gRight - gLeft) / days;
  const rowH = (gBottom - gTop) / rows.length;

  const palette = new Map(LEGEND_ENTRIES.map((e) => [e.code, e.refRgb]));

  for (let r = 0; r < rows.length; r++) {
    for (let d = 1; d <= days; d++) {
      const code = rows[r][d - 1];
      const baseRgb = palette.get(code) ?? [200, 200, 200];
      const cr = options?.warmTint ? Math.round((baseRgb[0] * bgR) / 245) : baseRgb[0];
      const cg = options?.warmTint ? Math.round((baseRgb[1] * bgG) / 245) : baseRgb[1];
      const cb = options?.warmTint ? Math.round((baseRgb[2] * bgB) / 245) : baseRgb[2];

      const x0 = Math.floor(gLeft + (d - 1) * colW);
      const x1 = Math.floor(gLeft + d * colW);
      const y0 = Math.floor(gTop + r * rowH);
      const y1 = Math.floor(gTop + (r + 1) * rowH);

      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = (y * width + x) * 4;
          data[idx] = cr;
          data[idx + 1] = cg;
          data[idx + 2] = cb;
          data[idx + 3] = 255;
        }
      }

      // Draw red "**" mark if configured
      if (options?.redMarkCells?.some((c) => c.row === r && c.day === d)) {
        const cx = Math.floor((x0 + x1) / 2);
        const cy = Math.floor((y0 + y1) / 2);
        for (let y = cy - 2; y <= cy + 2; y++) {
          for (let x = cx - 2; x <= cx + 2; x++) {
            const idx = (y * width + x) * 4;
            data[idx] = 200;
            data[idx + 1] = 35;
            data[idx + 2] = 25;
            data[idx + 3] = 255;
          }
        }
      }
    }
  }

  return { width, height, data };
}

describe("Leitura local da folha fictícia (rotação, cores, **, 1 e 3)", () => {
  it("reconhece mês e ano em formatos portugueses (ex.: DEZEMBRO.26)", () => {
    expect(parseMonthYearFromText("Centro de Dia\nDEZEMBRO.26")).toEqual({
      year: 2026,
      month: 12,
    });
    expect(parseMonthYearFromText("Escala Janeiro 2027")).toEqual({
      year: 2027,
      month: 1,
    });
  });

  it("extrai a nota geral das 37h/semana sem alterar horários automaticamente", () => {
    const notes = extractSheetNotesFromText(
      "Para acertarem as 37h/semana, as ajudantes de ação direta, fazem menos 6 minutos cada dia\nFérias: Colaborador X até dia 4"
    );
    expect(notes.weekly37hRuleNote).toContain("37h/semana");
    expect(notes.generalNotes.length).toBeGreaterThan(0);
  });

  it("lê folha fictícia rodada 90° após rotação de correção, com iluminação quente, ** e anotações 1 e 3", () => {
    const row0: ShiftCode[] = Array.from({ length: 31 }, (_, i) => {
      const d = i + 1;
      if (d === 1) return "bege";
      if (d === 2) return "verde";
      if (d === 3) return "azul_inf";
      if (d === 4) return "amarelo";
      if (d === 5) return "castanho";
      if (d === 6) return "descanso";
      if (d === 7) return "ferias";
      if (d === 19) return "descanso"; // with **
      if (d === 24 || d === 31) return "amarelo"; // with 3 and 1
      return "verde";
    });
    const row1: ShiftCode[] = Array.from({ length: 31 }, () => "bege");

    // Simulate photo taken rotated 90° clockwise with warm indoor lighting
    const upright = createSyntheticScheduleImage([row0, row1], {
      warmTint: true,
      redMarkCells: [{ row: 0, day: 19 }],
    });
    const rotatedPhoto = rotateRgbaImage(upright, 90);
    // User rotates 270° (90° left) to straighten it
    const corrected = rotateRgbaImage(rotatedPhoto, 270);

    const detected = analyzeScheduleGridFromImage(
      corrected,
      {
        year: 2026,
        month: 12,
        rowCount: 2,
        gridBounds: { left: 0.2, right: 0.96, top: 0.2, bottom: 0.8 },
      },
      ["Sofia Almeida", "Beatriz Nogueira"],
      { "0:19": "**", "0:24": "3", "0:31": "1" }
    );

    expect(detected).toHaveLength(2);
    const days = detected[0].days;

    expect(days[0].shiftCode).toBe("bege");
    expect(days[1].shiftCode).toBe("verde");
    expect(days[2].shiftCode).toBe("azul_inf");
    expect(days[3].shiftCode).toBe("amarelo");
    expect(days[4].shiftCode).toBe("castanho");
    expect(days[5].shiftCode).toBe("descanso");
    expect(days[6].shiftCode).toBe("ferias");

    // Day 19: "**" on a rest day -> coexists and requires confirmation!
    const day19 = days[18];
    expect(day19.shiftCode).toBe("descanso");
    expect(day19.isResource).toBe(true);
    expect(day19.resourceNeedsConfirmation).toBe(true);
    expect(day19.needsReview).toBe(true);
    expect(day19.confirmed).toBe(false);

    // Day 24 and 31: annotations 3 and 1 preserved for manual review
    expect(days[23].annotations).toEqual(["3"]);
    expect(days[23].needsReview).toBe(true);
    expect(days[30].annotations).toEqual(["1"]);
    expect(days[30].needsReview).toBe(true);
  });

  it("assinala cores ambíguas ou ilegíveis para revisão manual", () => {
    // Midpoint between Bege and Verde-claro under dim lighting
    const ambiguous = classifyCellRgb([195, 190, 175], [240, 240, 240]);
    expect(ambiguous.ambiguous).toBe(true);

    // Completely unreadable dark/magenta smudge outside legend
    const unreadable = classifyCellRgb([250, 20, 180], [245, 245, 245]);
    expect(unreadable.shiftCode).toBe("pendente");
    expect(unreadable.ambiguous).toBe(true);
  });

  it("interpreta sobreposições **, 1 e 3 sem descartar dados", () => {
    expect(parseCellOverlayText("**")).toEqual({ isResource: true, annotations: [] });
    expect(parseCellOverlayText("1")).toEqual({ isResource: false, annotations: ["1"] });
    expect(parseCellOverlayText("** 3")).toEqual({ isResource: true, annotations: ["3"] });
  });
});
