import JSZip from "jszip";
import {
  classifyCellRgb,
  DEFAULT_WEEKLY_37H_NOTE,
  getLegendEntry,
  type ShiftCode,
} from "./legend";
import {
  parseCellOverlayText,
  parseMonthYearFromText,
  type DetectedRow,
  type ParsedDayDraft,
} from "./schedule-parser";
import { buildWorkDate, getDaysInMonth } from "./timezone";

export interface ExcelImportResult {
  sheetNames: string[];
  activeSheetName: string;
  detectedYear: number | null;
  detectedMonth: number | null;
  rows: DetectedRow[];
  daysInMonth: number;
  detectedDayNumbers: number[];
  weekly37hRuleNote: string | null;
  generalNotes: string[];
  legendHexMap: Record<string, ShiftCode>;
}

interface ParsedCell {
  row: number;
  col: number;
  text: string;
  fillHex: string | null;
}

function argbToRgb(argb: string | undefined | null): [number, number, number] | null {
  if (!argb) return null;
  const clean = argb.replace(/^#/, "").trim().toUpperCase();
  const hex = clean.length === 8 ? clean.slice(2) : clean.length === 6 ? clean : null;
  if (!hex || !/^[0-9A-F]{6}$/.test(hex)) return null;
  if (hex === "FFFFFF" || hex === "000000") return null;
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}

function normalizeFillHex(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const clean = raw.replace(/^#/, "").trim().toUpperCase();
  const hex = clean.length === 8 ? clean.slice(2) : clean.length === 6 ? clean : null;
  if (!hex || !/^[0-9A-F]{6}$/.test(hex)) return null;
  if (hex === "FFFFFF" || hex === "000000") return null;
  return hex;
}

function colLettersToIndex(letters: string): number {
  let num = 0;
  for (let i = 0; i < letters.length; i++) {
    num = num * 26 + (letters.charCodeAt(i) - 64);
  }
  return num;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function inferLegendCodeFromDescription(text: string): ShiftCode | null {
  const s = text.toLowerCase();
  if (s.includes("8:30") && s.includes("17:30")) return "bege";
  if (s.includes("8:00") && s.includes("15:30")) return "verde";
  if ((s.includes("14:30") || s.includes("inf")) && s.includes("17:00")) return "azul_inf";
  if (s.includes("13:30") && s.includes("15:30")) return "amarelo";
  if (s.includes("13:30") && s.includes("17:00")) return "castanho";
  if (s.includes("descanso")) return "descanso";
  if (s.includes("férias") || s.includes("ferias")) return "ferias";
  return null;
}

async function readXlsxViaZip(
  buffer: ArrayBuffer | Uint8Array,
  requestedSheetName?: string
): Promise<{
  sheetNames: string[];
  activeSheetName: string;
  cells: ParsedCell[];
  maxRow: number;
  maxCol: number;
}> {
  const zip = await JSZip.loadAsync(buffer);

  // 1. Parse sheet names from xl/workbook.xml
  const wbXml = (await zip.file("xl/workbook.xml")?.async("string")) ?? "";
  const sheetEntries: Array<{ name: string; index: number }> = [];
  const sheetRegex = /<(?:\w+:)?sheet\b[^>]*\bname="([^"]+)"[^>]*>/gi;
  let m: RegExpExecArray | null;
  let idx = 1;
  while ((m = sheetRegex.exec(wbXml)) !== null) {
    sheetEntries.push({ name: decodeXmlEntities(m[1]), index: idx++ });
  }
  if (sheetEntries.length === 0) {
    sheetEntries.push({ name: "Folha1", index: 1 });
  }

  const chosen =
    (requestedSheetName
      ? sheetEntries.find((s) => s.name === requestedSheetName)
      : undefined) ?? sheetEntries[0];

  // 2. Parse sharedStrings.xml
  const sharedStrings: string[] = [];
  const ssXml = (await zip.file("xl/sharedStrings.xml")?.async("string")) ?? "";
  const siRegex = /<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/gi;
  while ((m = siRegex.exec(ssXml)) !== null) {
    const inner = m[1];
    let combined = "";
    const tRegex = /<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/gi;
    let tm: RegExpExecArray | null;
    while ((tm = tRegex.exec(inner)) !== null) {
      combined += decodeXmlEntities(tm[1]);
    }
    sharedStrings.push(combined);
  }

  // 3. Parse styles.xml -> fills[] and cellXfs[] -> styleIndex -> fillHex
  const stylesXml = (await zip.file("xl/styles.xml")?.async("string")) ?? "";
  const fills: Array<string | null> = [];
  const fillsSection = stylesXml.match(
    /<(?:\w+:)?fills\b[^>]*>([\s\S]*?)<\/(?:\w+:)?fills>/i
  )?.[1];
  if (fillsSection) {
    const fillRegex = /<(?:\w+:)?fill\b[^>]*>([\s\S]*?)<\/(?:\w+:)?fill>/gi;
    while ((m = fillRegex.exec(fillsSection)) !== null) {
      const fBody = m[1];
      const patternMatch = fBody.match(/patternType="([^"]+)"/i);
      if (patternMatch && patternMatch[1].toLowerCase() === "none") {
        fills.push(null);
        continue;
      }
      const fgRgb = fBody.match(/<(?:\w+:)?fgColor\b[^>]*\brgb="([^"]+)"/i)?.[1];
      const bgRgb = fBody.match(/<(?:\w+:)?bgColor\b[^>]*\brgb="([^"]+)"/i)?.[1];
      fills.push(normalizeFillHex(fgRgb ?? bgRgb));
    }
  }

  const styleFillHex: Array<string | null> = [];
  const xfsSection = stylesXml.match(
    /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/i
  )?.[1];
  if (xfsSection) {
    const xfRegex = /<(?:\w+:)?xf\b([^>/]*)(?:\/>|>[\s\S]*?<\/(?:\w+:)?xf>)/gi;
    while ((m = xfRegex.exec(xfsSection)) !== null) {
      const attrs = m[1];
      const fillIdMatch = attrs.match(/\bfillId="(\d+)"/i);
      const fillId = fillIdMatch ? Number(fillIdMatch[1]) : 0;
      styleFillHex.push(fills[fillId] ?? null);
    }
  }

  // 4. Parse chosen worksheet XML
  const sheetXml =
    (await zip.file(`xl/worksheets/sheet${chosen.index}.xml`)?.async("string")) ??
    (await zip.file("xl/worksheets/sheet1.xml")?.async("string")) ??
    "";

  const cells: ParsedCell[] = [];
  let maxRow = 0;
  let maxCol = 0;

  const cellRegex =
    /<(?:\w+:)?c\b([^>/]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/gi;
  while ((m = cellRegex.exec(sheetXml)) !== null) {
    const attrs = m[1];
    const body = m[2] ?? "";
    const refMatch = attrs.match(/\br="([A-Z]+)(\d+)"/i);
    if (!refMatch) continue;
    const col = colLettersToIndex(refMatch[1].toUpperCase());
    const row = Number(refMatch[2]);
    if (row > maxRow) maxRow = row;
    if (col > maxCol) maxCol = col;

    const styleMatch = attrs.match(/\bs="(\d+)"/i);
    const styleIdx = styleMatch ? Number(styleMatch[1]) : -1;
    const fillHex = styleIdx >= 0 ? styleFillHex[styleIdx] ?? null : null;

    const typeMatch = attrs.match(/\bt="([^"]+)"/i);
    const cellType = typeMatch ? typeMatch[1] : "";

    let text = "";
    if (cellType === "s") {
      const vMatch = body.match(/<(?:\w+:)?v\b[^>]*>(\d+)<\/(?:\w+:)?v>/i);
      if (vMatch) text = sharedStrings[Number(vMatch[1])] ?? "";
    } else if (cellType === "inlineStr") {
      const tRegex = /<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/gi;
      let tm: RegExpExecArray | null;
      while ((tm = tRegex.exec(body)) !== null) {
        text += decodeXmlEntities(tm[1]);
      }
    } else {
      const vMatch = body.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/i);
      if (vMatch) text = decodeXmlEntities(vMatch[1]);
    }

    text = text.trim();
    if (text || fillHex) {
      cells.push({ row, col, text, fillHex });
    }
  }

  return {
    sheetNames: sheetEntries.map((s) => s.name),
    activeSheetName: chosen.name,
    cells,
    maxRow,
    maxCol,
  };
}

/**
 * Parses an Excel (.xlsx) schedule workbook directly in the browser or Node.js,
 * reading real cell fill colors, file legend colors, header day numbers (1..31),
 * collaborator names, and annotations (**, 1, 3) without OCR or manual 4-corner adjustment!
 */
export async function parseExcelScheduleBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options?: {
    sheetName?: string;
    fallbackYear?: number;
    fallbackMonth?: number;
  }
): Promise<ExcelImportResult> {
  const { sheetNames, activeSheetName, cells, maxRow, maxCol } =
    await readXlsxViaZip(buffer, options?.sheetName);

  // Organize cells by row and (row, col)
  const rowMap = new Map<number, Map<number, ParsedCell>>();
  for (const c of cells) {
    let r = rowMap.get(c.row);
    if (!r) {
      r = new Map();
      rowMap.set(c.row, r);
    }
    r.set(c.col, c);
  }

  // 1. Scan title rows for Month & Year + locate day header row (1..31)
  let detectedYear: number | null = null;
  let detectedMonth: number | null = null;
  let headerRowNum = -1;
  let nameColNum = 1;
  const dayColMap = new Map<number, number>();

  for (let r = 1; r <= Math.min(12, maxRow); r++) {
    const cols = rowMap.get(r);
    if (!cols) continue;
    const rowTexts: string[] = [];
    const foundDays = new Map<number, number>();

    for (const [colIdx, cell] of cols.entries()) {
      const txt = cell.text;
      if (!txt) continue;
      rowTexts.push(txt);
      if (/^colaboradora?$/i.test(txt)) {
        nameColNum = colIdx;
      }
      if (/^\d{1,2}$/.test(txt)) {
        const n = Number(txt);
        if (n >= 1 && n <= 31 && !foundDays.has(n)) {
          foundDays.set(n, colIdx);
        }
      }
    }

    if (!detectedYear || !detectedMonth) {
      const parsedDate = parseMonthYearFromText(rowTexts.join(" "));
      if (parsedDate) {
        detectedYear = parsedDate.year;
        detectedMonth = parsedDate.month;
      }
    }

    if (foundDays.size >= 25 && headerRowNum === -1) {
      headerRowNum = r;
      for (const [dayNum, colIdx] of foundDays.entries()) {
        dayColMap.set(dayNum, colIdx);
      }
    }
  }

  if (headerRowNum === -1 || dayColMap.size === 0) {
    throw new Error(
      "Não foi possível encontrar a linha de cabeçalho com os números dos dias (1 a 31) na folha Excel."
    );
  }

  const year = detectedYear ?? options?.fallbackYear ?? 2026;
  const month = detectedMonth ?? options?.fallbackMonth ?? 12;
  const daysInMonth = getDaysInMonth(year, month);

  // 2. Skip weekday sub-header row (e.g., 3ªF..DOM) if immediately below headerRowNum
  let dataStartRow = headerRowNum + 1;
  const subCols = rowMap.get(dataStartRow);
  if (subCols) {
    let wkHits = 0;
    for (const cell of subCols.values()) {
      if (/^[2-6][ªa]f$/i.test(cell.text) || /^(sab|dom)$/i.test(cell.text)) {
        wkHits++;
      }
    }
    if (wkHits >= 5) dataStartRow++;
  }

  // 3. Locate Legend / Footer & build exact Legend HEX -> ShiftCode map from the file itself!
  let legendStartRow = maxRow + 1;
  let weekly37hRuleNote: string | null = null;
  const generalNotes: string[] = [];
  const legendHexMap: Record<string, ShiftCode> = {};

  for (let r = dataStartRow; r <= maxRow; r++) {
    const cols = rowMap.get(r);
    if (!cols) continue;
    const uniqueRowTexts = Array.from(
      new Set(
        Array.from(cols.values())
          .map((c) => c.text.trim())
          .filter(Boolean)
      )
    );
    const rowTextAll = uniqueRowTexts.join(" ");

    if (/legenda/i.test(rowTextAll) && legendStartRow > maxRow) {
      legendStartRow = r;
    }

    for (const cellText of uniqueRowTexts) {
      if (/37\s*h/i.test(cellText) || /6\s*min/i.test(cellText)) {
        weekly37hRuleNote = cellText;
        continue;
      }
      if (
        r >= legendStartRow &&
        !(/\d{1,2}:\d{2}/.test(cellText)) &&
        /(f[ée]rias:|at[ée]\s+dia\s+\d{1,2}|\bdia\s+\d{1,2}\b)/i.test(cellText)
      ) {
        if (!generalNotes.includes(cellText)) {
          generalNotes.push(cellText);
        }
      }
    }

    if (r >= legendStartRow) {
      for (let c = 1; c <= maxCol; c++) {
        const swatchHex = cols.get(c)?.fillHex;
        if (!swatchHex) continue;
        let desc = cols.get(c)?.text ?? "";
        for (let offset = 1; offset <= 4 && !desc; offset++) {
          desc = cols.get(c + offset)?.text ?? "";
        }
        const inferred = inferLegendCodeFromDescription(desc);
        if (inferred) {
          legendHexMap[swatchHex] = inferred;
        }
      }
    }
  }

  const customPalette: Array<{ code: ShiftCode; refRgb: [number, number, number] }> = [];
  for (const [hex, code] of Object.entries(legendHexMap)) {
    const rgb = argbToRgb(hex);
    if (rgb) customPalette.push({ code, refRgb: rgb });
  }

  // 4. Read collaborator rows strictly between dataStartRow and legendStartRow
  const detectedDayNumbers = Array.from(dayColMap.keys()).sort((a, b) => a - b);
  const rows: DetectedRow[] = [];

  for (let r = dataStartRow; r < legendStartRow; r++) {
    const cols = rowMap.get(r);
    if (!cols) continue;
    const rawName = cols.get(nameColNum)?.text ?? "";
    if (!rawName || /^legenda/i.test(rawName)) continue;

    const displayName = rawName.replace(/([a-zà-ÿ])([A-ZÀ-Ý])/g, "$1 $2");
    const days: ParsedDayDraft[] = [];

    for (const dayNum of detectedDayNumbers) {
      if (dayNum > daysInMonth) continue;
      const colIdx = dayColMap.get(dayNum)!;
      const cell = cols.get(colIdx);
      const hex = cell?.fillHex ?? null;
      const cellText = cell?.text ?? "";
      const overlay = parseCellOverlayText(cellText);
      const rgb = argbToRgb(hex);

      let shiftCode: ShiftCode = "pendente";
      let dayStatus: ParsedDayDraft["dayStatus"] = "pendente";
      let blocks = [] as ParsedDayDraft["blocks"];
      let needsReview = false;
      const reasons: string[] = [];
      let confidence = 1;

      if (!hex && !cellText) {
        shiftCode = "pendente";
        dayStatus = "pendente";
        needsReview = true;
        reasons.push("Célula sem cor nem texto (Sem escala).");
        confidence = 0;
      } else if (hex && legendHexMap[hex]) {
        const entry = getLegendEntry(legendHexMap[hex]);
        shiftCode = entry.code;
        dayStatus = entry.dayStatus;
        blocks = entry.blocks.map((b) => ({ ...b }));
      } else if (rgb) {
        const cls = classifyCellRgb(
          rgb,
          [245, 245, 245],
          customPalette.length >= 4 ? customPalette : undefined
        );
        shiftCode = cls.shiftCode;
        dayStatus = cls.dayStatus;
        blocks = cls.blocks;
        confidence = cls.confidence;
        if (cls.ambiguous) {
          needsReview = true;
          if (cls.reason) reasons.push(cls.reason);
        }
      } else {
        needsReview = true;
        reasons.push("Cor não reconhecida na legenda — rever.");
        confidence = 0.2;
      }

      // Annotations (**, 1, 3 or any other text characters) are treated as
      // informational badges (confirmed via guided pop-up on save), NOT as read errors.
      const resourceNeedsConfirmation = overlay.isResource && blocks.length === 0;
      const infoParts: string[] = [];
      if (overlay.isResource) infoParts.push("** (Colaborador de recurso)");
      if (overlay.annotations.length > 0) {
        infoParts.push(overlay.annotations.join(", "));
      }

      days.push({
        day: dayNum,
        workDate: buildWorkDate(year, month, dayNum),
        shiftCode,
        dayStatus,
        blocks,
        isResource: overlay.isResource,
        resourceNeedsConfirmation,
        annotations: overlay.annotations,
        needsReview,
        reviewReason: reasons.length > 0 ? reasons.join(" ") : undefined,
        confirmed: !needsReview,
        confidence,
        sampledRgb: rgb ?? undefined,
        notes: infoParts.length > 0 ? infoParts.join(" · ") : undefined,
      });
    }

    rows.push({
      rowIndex: rows.length,
      label: displayName,
      yStartRatio: 0,
      yEndRatio: 0,
      days,
    });
  }

  return {
    sheetNames,
    activeSheetName,
    detectedYear,
    detectedMonth,
    rows,
    daysInMonth,
    detectedDayNumbers,
    weekly37hRuleNote: weekly37hRuleNote ?? DEFAULT_WEEKLY_37H_NOTE,
    generalNotes,
    legendHexMap,
  };
}
