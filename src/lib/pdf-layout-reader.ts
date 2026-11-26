import {
  extractSheetNotesFromText,
  parseMonthYearFromText,
} from "./schedule-parser";

export interface PdfTextItemBox {
  str: string;
  x: number; // left pixel in viewport
  y: number; // top pixel in viewport
  width: number;
  height: number;
}

export interface PdfStructuredLayout {
  hasTextLayout: boolean;
  detectedYear?: number;
  detectedMonth?: number;
  rowCount: number;
  rowLabels: string[];
  /** Normalized [0..1] row vertical boundaries (length = rowCount + 1) */
  rowEdges: number[];
  /** Normalized [0..1] day column horizontal boundaries (length = daysInMonth + 1) */
  colEdges: number[];
  nameLeft: number;
  gridBounds: {
    left: number;
    right: number;
    top: number;
    bottom: number;
  };
  /** Cell annotations keyed by `${rowIndex}:${dayNumber}` */
  cellAnnotations: Record<string, string>;
  weekly37hRuleNote?: string | null;
  generalNotes: string[];
}

function isNonCollaboratorLabel(str: string): boolean {
  const s = str.trim();
  if (s.length < 3 || s.length > 42) return true;
  if (/^\d+$/.test(s) || /^\*+$/.test(s)) return true;
  if (/^[2-6][ªa]f$/i.test(s) || /(^|\s)(sab|dom)(\s|$)/i.test(s)) return true;
  if (/\d{1,2}[:/]\d{2}/.test(s)) return true;
  if (/^colaboradora?$/i.test(s)) return true;
  if (
    /(associa[çc][ãa]o|centro de dia|servi[çc]o|dezembro|janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|legenda|hor[áa]rios|descanso|f[ée]rias|recurso|acertarem|ajudantes|minutos|inf\.|at[ée] dia|dia \d)/i.test(
      s
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Extracts exact row boundaries, 1..N day column boundaries, collaborator names,
 * cell annotations (**, 1, 3) and notes from PDF text items with viewport coordinates.
 */
export function extractPdfLayoutFromTextBoxes(
  boxes: PdfTextItemBox[],
  viewportWidth: number,
  viewportHeight: number,
  daysInMonth: number
): PdfStructuredLayout | null {
  if (boxes.length < 20 || viewportWidth <= 0 || viewportHeight <= 0) {
    return null;
  }

  const fullText = boxes.map((b) => b.str).join("\n");
  const dateInfo = parseMonthYearFromText(fullText);
  const notes = extractSheetNotesFromText(fullText);

  // 1. Locate header row containing day numbers 1..daysInMonth
  const numericBoxes = boxes
    .map((b) => ({ ...b, num: /^\d{1,2}$/.test(b.str.trim()) ? Number(b.str.trim()) : NaN }))
    .filter((b) => !Number.isNaN(b.num) && b.num >= 1 && b.num <= daysInMonth);

  // Group numeric boxes by similar Y (within 10px) to find the day header row
  const yGroups: Array<{ y: number; items: typeof numericBoxes }> = [];
  for (const nb of numericBoxes) {
    const grp = yGroups.find((g) => Math.abs(g.y - nb.y) < 12);
    if (grp) {
      grp.items.push(nb);
    } else {
      yGroups.push({ y: nb.y, items: [nb] });
    }
  }

  yGroups.sort((a, b) => b.items.length - a.items.length);
  const headerGroup = yGroups[0];
  if (!headerGroup || headerGroup.items.length < Math.min(20, daysInMonth - 4)) {
    return null;
  }

  // Deduplicate by day number, sorted left-to-right
  const dayCenterByNum = new Map<number, { cx: number; x: number; w: number }>();
  for (const item of headerGroup.items) {
    const cx = item.x + item.width / 2;
    if (!dayCenterByNum.has(item.num)) {
      dayCenterByNum.set(item.num, { cx, x: item.x, w: item.width });
    }
  }

  const sortedDays = Array.from(dayCenterByNum.entries()).sort((a, b) => a[0] - b[0]);
  if (sortedDays.length < 15) return null;

  // Estimate column width from median spacing between consecutive day centers
  const spacings: number[] = [];
  for (let i = 1; i < sortedDays.length; i++) {
    const dDiff = sortedDays[i][0] - sortedDays[i - 1][0];
    if (dDiff === 1) {
      spacings.push(sortedDays[i][1].cx - sortedDays[i - 1][1].cx);
    }
  }
  spacings.sort((a, b) => a - b);
  const colW =
    spacings[Math.floor(spacings.length / 2)] ||
    (sortedDays[sortedDays.length - 1][1].cx - sortedDays[0][1].cx) /
      Math.max(1, sortedDays[sortedDays.length - 1][0] - sortedDays[0][0]);

  const firstDayCenter =
    dayCenterByNum.get(1)?.cx ??
    sortedDays[0][1].cx - (sortedDays[0][0] - 1) * colW;
  const lastDayCenter =
    dayCenterByNum.get(daysInMonth)?.cx ??
    firstDayCenter + (daysInMonth - 1) * colW;

  // Build exact normalized column edges [0..1] for days 1..daysInMonth
  const colEdges: number[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const cur = dayCenterByNum.get(d)?.cx ?? firstDayCenter + (d - 1) * colW;
    if (d === 1) {
      colEdges.push(Math.max(0, (cur - colW / 2) / viewportWidth));
    } else {
      const prev = dayCenterByNum.get(d - 1)?.cx ?? firstDayCenter + (d - 2) * colW;
      colEdges.push(Math.max(0, ((prev + cur) / 2) / viewportWidth));
    }
  }
  colEdges.push(Math.min(1, (lastDayCenter + colW / 2) / viewportWidth));

  const gridLeftPx = colEdges[0] * viewportWidth;
  const gridRightPx = colEdges[colEdges.length - 1] * viewportWidth;

  // 2. Locate "Legenda" Y boundary so we stop before the legend
  const legendBox = boxes.find((b) => /legenda/i.test(b.str));
  const legendTopPx = legendBox ? legendBox.y - 6 : viewportHeight * 0.85;

  // 3. Locate collaborator names in the left column (x < gridLeftPx, y below header + weekday row)
  const headerBottomPx = headerGroup.y + Math.max(18, headerGroup.items[0].height * 2.1);
  const leftNameItems = boxes
    .filter(
      (b) =>
        b.x < gridLeftPx - 4 &&
        b.y > headerBottomPx &&
        b.y < legendTopPx &&
        !isNonCollaboratorLabel(b.str)
    )
    .sort((a, b) => a.y - b.y);

  // Merge multi-span text items on the same horizontal line (within 6px Y)
  const nameRows: Array<{ label: string; cy: number; minX: number; h: number }> = [];
  for (const item of leftNameItems) {
    const cy = item.y + item.height / 2;
    const prev = nameRows[nameRows.length - 1];
    if (prev && Math.abs(prev.cy - cy) < 7) {
      prev.label = `${prev.label} ${item.str.trim()}`.replace(/\s+/g, " ");
      prev.minX = Math.min(prev.minX, item.x);
    } else {
      nameRows.push({
        label: item.str.trim(),
        cy,
        minX: item.x,
        h: Math.max(12, item.height),
      });
    }
  }

  if (nameRows.length === 0) return null;

  // Estimate row height from median spacing between consecutive collaborator name rows
  const rowGaps: number[] = [];
  for (let i = 1; i < nameRows.length; i++) {
    rowGaps.push(nameRows[i].cy - nameRows[i - 1].cy);
  }
  rowGaps.sort((a, b) => a - b);
  const medianRowH = rowGaps[Math.floor(rowGaps.length / 2)] || 22;

  const rowEdges: number[] = [];
  for (let r = 0; r < nameRows.length; r++) {
    if (r === 0) {
      rowEdges.push(Math.max(0, (nameRows[0].cy - medianRowH / 2) / viewportHeight));
    } else {
      rowEdges.push(
        Math.max(0, ((nameRows[r - 1].cy + nameRows[r].cy) / 2) / viewportHeight)
      );
    }
  }
  rowEdges.push(
    Math.min(1, (nameRows[nameRows.length - 1].cy + medianRowH / 2) / viewportHeight)
  );

  const nameLeftPx = Math.max(4, Math.min(...nameRows.map((r) => r.minX)) - 8);

  // 4. Extract cell annotations (**, 1, 3) directly from PDF text coordinates inside the grid!
  const cellAnnotations: Record<string, string> = {};
  for (const b of boxes) {
    const t = b.str.trim();
    if (!/^(\*{1,2}|[13])$/.test(t)) continue;
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    if (cx < gridLeftPx || cx > gridRightPx) continue;
    const uX = cx / viewportWidth;
    const uY = cy / viewportHeight;
    if (uY < rowEdges[0] || uY > rowEdges[rowEdges.length - 1]) continue;

    const rIdx = rowEdges.findIndex((_, idx) => idx < nameRows.length && uY >= rowEdges[idx] && uY <= rowEdges[idx + 1]);
    const dIdx = colEdges.findIndex((_, idx) => idx < daysInMonth && uX >= colEdges[idx] && uX <= colEdges[idx + 1]);
    if (rIdx >= 0 && dIdx >= 0) {
      const key = `${rIdx}:${dIdx + 1}`;
      cellAnnotations[key] = cellAnnotations[key] ? `${cellAnnotations[key]} ${t}` : t;
    }
  }

  return {
    hasTextLayout: true,
    detectedYear: dateInfo?.year,
    detectedMonth: dateInfo?.month,
    rowCount: nameRows.length,
    rowLabels: nameRows.map((r) => r.label),
    rowEdges,
    colEdges,
    nameLeft: nameLeftPx / viewportWidth,
    gridBounds: {
      left: colEdges[0],
      right: colEdges[colEdges.length - 1],
      top: rowEdges[0],
      bottom: rowEdges[rowEdges.length - 1],
    },
    cellAnnotations,
    weekly37hRuleNote: notes.weekly37hRuleNote,
    generalNotes: notes.generalNotes,
  };
}
