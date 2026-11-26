import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parseExcelScheduleBuffer } from "@/lib/excel-schedule-reader";
import { extractPdfLayoutFromTextBoxes, type PdfTextItemBox } from "@/lib/pdf-layout-reader";

async function buildSyntheticExcelWorkbook(): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Dezembro 2026");

  ws.getCell("A1").value = "Centro de Dia e Serviço de Apoio Domiciliário";
  ws.getCell("A2").value = "DEZEMBRO 2026";

  // Header row (Row 4): Colaboradora + days 1..31
  ws.getCell(4, 1).value = "Colaboradora";
  for (let d = 1; d <= 31; d++) {
    ws.getCell(4, d + 1).value = d;
  }
  // Weekday row (Row 5) — must be excluded from shifts!
  const wk = ["3ªF", "4ªF", "5ªF", "6ªF", "SAB", "DOM", "2ªF"];
  for (let d = 1; d <= 31; d++) {
    ws.getCell(5, d + 1).value = wk[(d - 1) % 7];
  }

  // 12 fictitious collaborator rows (Rows 6..17)
  const names = [
    "Colaboradora 01",
    "Colaboradora 02",
    "Colaboradora 03",
    "Colaboradora 04",
    "ZeliaFaria",
    "Colaboradora 06",
    "Colaboradora 07",
    "Colaboradora 08",
    "Colaboradora 09",
    "Colaboradora 10",
    "Colaboradora 11",
    "Colaboradora 12",
  ];

  const fillBege = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFE6C7B2" } };
  const fillVerde = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FF6F9F4E" } };
  const fillCastanho = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FF8A4624" } };
  const fillDescanso = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFC5D0BA" } };
  const fillAmarelo = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFF2E23C" } };

  names.forEach((nm, idx) => {
    const r = 6 + idx;
    ws.getCell(r, 1).value = nm;
    for (let d = 1; d <= 31; d++) {
      const cell = ws.getCell(r, d + 1);
      // Colored cell with NO text
      if (d === 1) cell.fill = fillDescanso;
      else if (d === 5) cell.fill = fillCastanho;
      else if (d === 15) cell.fill = fillBege;
      else if (d === 24) {
        cell.fill = fillAmarelo;
        cell.value = "3"; // annotation
      } else if (d === 31) {
        cell.fill = fillDescanso;
        cell.value = "**"; // resource annotation
      } else {
        cell.fill = fillVerde;
      }
    }
  });

  // Legend below table (Row 19..24)
  ws.getCell(19, 1).value = "Legenda / Horários";
  ws.getCell(20, 1).fill = fillBege;
  ws.getCell(20, 2).value = "08:30–12:30 e 14:00–17:30";
  ws.getCell(21, 1).fill = fillVerde;
  ws.getCell(21, 2).value = "08:00–12:30 e 15:30–18:30";
  ws.getCell(22, 1).fill = fillCastanho;
  ws.getCell(22, 2).value = "08:00–12:30 e 13:30–17:00";
  ws.getCell(23, 1).fill = fillAmarelo;
  ws.getCell(23, 2).value = "07:00–12:30 e 13:30–15:30";
  ws.getCell(24, 1).fill = fillDescanso;
  ws.getCell(24, 2).value = "descanso";
  ws.getCell(26, 1).value = "Para acertarem as 37h/semana, fazem menos 6 minutos cada dia.";

  // Second sheet to test multi-sheet detection
  wb.addWorksheet("Notas");

  const buf = await wb.xlsx.writeBuffer();
  return buf as ArrayBuffer;
}

describe("Leitor direto de Excel (.xlsx) e mapeamento de cabeçalho PDF", () => {
  it("lê Excel (.xlsx) com 12 linhas, 31 colunas (1..31), cores sem texto, anotações (** e 3) e múltiplas folhas", async () => {
    const buf = await buildSyntheticExcelWorkbook();
    const res = await parseExcelScheduleBuffer(buf);

    expect(res.sheetNames).toEqual(["Dezembro 2026", "Notas"]);
    expect(res.detectedYear).toBe(2026);
    expect(res.detectedMonth).toBe(12);
    expect(res.rows).toHaveLength(12);
    expect(res.detectedDayNumbers).toHaveLength(31);
    expect(res.detectedDayNumbers[0]).toBe(1);
    expect(res.detectedDayNumbers[30]).toBe(31);

    // CamelCase alias normalized for display
    expect(res.rows[4].label).toBe("Zelia Faria");

    const row10 = res.rows[9];
    // Colored cell WITHOUT text -> Descanso (day 1), Castanho (day 5), Bege (day 15)
    expect(row10.days[0].day).toBe(1);
    expect(row10.days[0].shiftCode).toBe("descanso");
    expect(row10.days[4].day).toBe(5);
    expect(row10.days[4].shiftCode).toBe("castanho");
    expect(row10.days[14].day).toBe(15);
    expect(row10.days[14].shiftCode).toBe("bege");

    // Cell with annotation "3" preserved as informational (not a read error)
    expect(row10.days[23].annotations).toEqual(["3"]);
    expect(row10.days[23].needsReview).toBe(false);
    expect(row10.days[23].confirmed).toBe(true);

    // Cell with "**" on descanso preserved as informational (confirmed in save pop-up)
    expect(row10.days[30].isResource).toBe(true);
    expect(row10.days[30].resourceNeedsConfirmation).toBe(true);
    expect(row10.days[30].needsReview).toBe(false);
    expect(row10.days[30].confirmed).toBe(true);
  });

  it("mapeia cabeçalho de PDF selecionável (1..31) e 12 linhas sem confundir Colaboradora com Dia 1", () => {
    const boxes: PdfTextItemBox[] = [
      { str: "DEZEMBRO 2026", x: 300, y: 20, width: 120, height: 14 },
      { str: "Colaboradora", x: 30, y: 60, width: 80, height: 12 },
    ];
    for (let d = 1; d <= 31; d++) {
      boxes.push({ str: String(d), x: 160 + (d - 1) * 24, y: 60, width: 14, height: 12 });
    }
    for (let r = 0; r < 12; r++) {
      boxes.push({
        str: `Colaboradora ${r + 1}`,
        x: 30,
        y: 100 + r * 24,
        width: 90,
        height: 12,
      });
    }
    // Annotation "**" on row 9, day 15
    boxes.push({ str: "**", x: 160 + 14 * 24 + 4, y: 100 + 9 * 24 + 4, width: 10, height: 10 });
    boxes.push({ str: "Legenda / Horários", x: 30, y: 410, width: 110, height: 12 });

    const layout = extractPdfLayoutFromTextBoxes(boxes, 1000, 600, 31);
    expect(layout).not.toBeNull();
    expect(layout!.rowCount).toBe(12);
    expect(layout!.colEdges).toHaveLength(32); // 31 columns -> 32 edges
    expect(layout!.gridBounds.left).toBeGreaterThan(0.14); // strictly AFTER Colaboradora!
    expect(layout!.cellAnnotations["9:15"]).toBe("**");
  });
});
