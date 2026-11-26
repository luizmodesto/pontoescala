"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Camera,
  Upload,
  RotateCcw,
  RotateCw,
  CheckCircle2,
  AlertTriangle,
  FileText,
  Sparkles,
  Edit3,
  ShieldCheck,
  ArrowRight,
} from "lucide-react";
import {
  DEFAULT_WEEKLY_37H_NOTE,
  LEGEND_ENTRIES,
  getLegendEntry,
  formatBlocksPt,
  type ShiftCode,
} from "@/lib/legend";
import {
  analyzeScheduleGridFromImage,
  createBlankMonthDraft,
  detectTableGridFromImage,
  extractSheetNotesFromText,
  matchRowsToProfiles,
  parseMonthYearFromText,
  type DayDiffItem,
  type DetectedRow,
  type ParsedDayDraft,
  type ProfileMatchCandidate,
} from "@/lib/schedule-parser";
import {
  extractPdfLayoutFromTextBoxes,
  type PdfTextItemBox,
} from "@/lib/pdf-layout-reader";
import {
  parseExcelScheduleBuffer,
  type ExcelImportResult,
} from "@/lib/excel-schedule-reader";
import {
  analyzeQuadSelection,
  createQuadFromAutoRow,
  inferDayRangeFromQuad,
  type RowSelectionQuad,
} from "@/lib/quad-row-reader";
import { ManualQuadPreview } from "@/components/ManualQuadPreview";
import { formatDatePt, formatMonthLabelPt, getDaysInMonth } from "@/lib/timezone";

type Step = "upload" | "adjust" | "review" | "diff";

type SaveWizardState =
  | { stage: "closed" }
  | {
      stage: "annotations";
      mode: "batch" | "single";
      queueRowIndices: number[];
      currentQueuePos: number;
    }
  | {
      stage: "summary";
      mode: "batch" | "single";
    };

function hasDayAnnotation(d: ParsedDayDraft): boolean {
  return d.isResource || d.annotations.length > 0;
}

function formatDayInfoLabel(d: ParsedDayDraft): string {
  const parts: string[] = [];
  if (d.isResource) parts.push("**");
  if (d.annotations.length > 0) parts.push(...d.annotations);
  return parts.join(", ");
}

export function ImportarClient() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceImageRef = useRef<HTMLImageElement | HTMLCanvasElement | null>(null);
  const snappedDividersRef = useRef<number[] | undefined>(undefined);

  const [step, setStep] = useState<Step>("upload");
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Target month/year
  const [year, setYear] = useState(2026);
  const [month, setMonth] = useState(12);

  // PDF multi-page state
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfPageCount, setPdfPageCount] = useState(1);
  const [pdfPage, setPdfPage] = useState(1);

  // Transform & grid calibration
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [rowCount, setRowCount] = useState(12);
  const [gridLeft, setGridLeft] = useState(0.2);
  const [gridRight, setGridRight] = useState(0.96);
  const [gridTop, setGridTop] = useState(0.24);
  const [gridBottom, setGridBottom] = useState(0.74);
  const [detectedRowEdges, setDetectedRowEdges] = useState<number[] | undefined>(undefined);
  const [detectedColEdges, setDetectedColEdges] = useState<number[] | undefined>(undefined);
  const [alignmentBlockedReason, setAlignmentBlockedReason] = useState<string | null>(null);
  const [alignmentConfirmed, setAlignmentConfirmed] = useState(false);

  // Selection mode: single row vs full table (RH)
  const [selectionMode, setSelectionMode] = useState<"linha" | "tabela">("linha");

  // Excel (.xlsx) state
  const [excelBuffer, setExcelBuffer] = useState<ArrayBuffer | null>(null);
  const [excelResult, setExcelResult] = useState<ExcelImportResult | null>(null);
  const [monthMismatchConfirm, setMonthMismatchConfirm] = useState<{
    detectedYear: number;
    detectedMonth: number;
  } | null>(null);

  // RH profiles for batch publish
  const [isHrUser, setIsHrUser] = useState(false);
  const [hrProfiles, setHrProfiles] = useState<ProfileMatchCandidate[]>([]);
  const [rowProfileAssignments, setRowProfileAssignments] = useState<Record<number, string>>({});
  const [publishSummary, setPublishSummary] = useState<{
    published: Array<{ name: string; daysCount: number }>;
    pending: Array<{ detectedName: string; reason: string }>;
  } | null>(null);

  // Manual 4-corner quad selection state
  const [manualQuadMode, setManualQuadMode] = useState(false);
  const [cleanUprightCanvas, setCleanUprightCanvas] = useState<HTMLCanvasElement | null>(null);
  const [manualQuad, setManualQuad] = useState<RowSelectionQuad | null>(null);
  const [manualDaysStartU, setManualDaysStartU] = useState(0.16);
  const [manualDaysEndU, setManualDaysEndU] = useState(1);
  const [manualStartDay, setManualStartDay] = useState(1);
  const [manualEndDay, setManualEndDay] = useState(31);
  const [cellCrops, setCellCrops] = useState<Record<number, string>>({});

  // Analysis results
  const [detectedRows, setDetectedRows] = useState<DetectedRow[]>([]);
  const [selectedRowIndex, setSelectedRowIndex] = useState<number>(0);
  const [draftDays, setDraftDays] = useState<ParsedDayDraft[]>([]);
  const [editingDayNum, setEditingDayNum] = useState<number | null>(null);

  // Sheet notes & 37h rule
  const [sheetNotes, setSheetNotes] = useState<string>("");
  const [weekly37hNote, setWeekly37hNote] = useState<string>(DEFAULT_WEEKLY_37H_NOTE);
  const [weekly37hConfirmed, setWeekly37hConfirmed] = useState<boolean>(false);

  // Re-import diff
  const [reimportDiffs, setReimportDiffs] = useState<DayDiffItem[]>([]);
  const [preservedPunchesCount, setPreservedPunchesCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const [ocrRunning, setOcrRunning] = useState(false);

  // Guided Save Wizard (per-employee annotation confirmation -> final summary confirmation)
  const [saveWizard, setSaveWizard] = useState<SaveWizardState>({ stage: "closed" });

  // Demo hints for fictitious demo sheet
  const [demoLabels, setDemoLabels] = useState<string[] | undefined>(undefined);
  const [demoCellHints, setDemoCellHints] = useState<Record<string, string> | undefined>(undefined);

  function renderCleanRotatedCanvas(rot: 0 | 90 | 180 | 270): HTMLCanvasElement | null {
    const src = sourceImageRef.current;
    if (!src) return null;
    const srcW = src instanceof HTMLImageElement ? src.naturalWidth : src.width;
    const srcH = src instanceof HTMLImageElement ? src.naturalHeight : src.height;
    if (!srcW || !srcH) return null;

    const maxDim = 1200;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const drawW = Math.round(srcW * scale);
    const drawH = Math.round(srcH * scale);
    const swapped = rot === 90 || rot === 270;

    const clean = document.createElement("canvas");
    clean.width = swapped ? drawH : drawW;
    clean.height = swapped ? drawW : drawH;
    const ctx = clean.getContext("2d");
    if (!ctx) return null;

    ctx.translate(clean.width / 2, clean.height / 2);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.drawImage(src, -drawW / 2, -drawH / 2, drawW, drawH);
    return clean;
  }

  function autoDetectGrid(rot: 0 | 90 | 180 | 270 = rotation) {
    const clean = renderCleanRotatedCanvas(rot);
    if (!clean) return;
    setCleanUprightCanvas(clean);
    const ctx = clean.getContext("2d");
    if (!ctx) return;
    const imgData = ctx.getImageData(0, 0, clean.width, clean.height);
    const detected = detectTableGridFromImage(
      { width: clean.width, height: clean.height, data: imgData.data },
      getDaysInMonth(year, month)
    );
    let rCount = rowCount;
    let gLeft = gridLeft;
    let gRight = gridRight;
    let gTop = gridTop;
    let gBottom = gridBottom;
    let rEdges: number[] | undefined = undefined;

    if (detected.found) {
      rCount = detected.rowCount;
      gLeft = detected.gridBounds.left;
      gRight = detected.gridBounds.right;
      gTop = detected.gridBounds.top;
      gBottom = detected.gridBounds.bottom;
      rEdges = detected.rowEdges;
      setRowCount(rCount);
      setGridLeft(gLeft);
      setGridRight(gRight);
      setGridTop(gTop);
      setGridBottom(gBottom);
      setDetectedRowEdges(rEdges);
      setDetectedColEdges(detected.colEdges);
      setSelectedRowIndex((prev) => Math.min(prev, Math.max(0, rCount - 1)));

      const expectedDays = getDaysInMonth(year, month);
      if (
        detected.detectedDayColumns > 0 &&
        Math.abs(detected.detectedDayColumns - expectedDays) >= 2
      ) {
        setAlignmentBlockedReason(
          `Não foi possível alinhar as ${expectedDays} colunas (detetadas ${detected.detectedDayColumns}). Reveja a grelha e confirme o alinhamento antes de analisar.`
        );
        setAlignmentConfirmed(false);
      } else {
        setAlignmentBlockedReason(null);
        setAlignmentConfirmed(true);
      }

      setStatusMessage(
        detected.columnValidationWarning
          ? detected.columnValidationWarning
          : `Grelha detetada (${rCount} linhas). Pode arrastar livremente as 4 pontas azuis para encaixar na sua linha.`
      );
    } else {
      setDetectedRowEdges(undefined);
      setDetectedColEdges(undefined);
      setAlignmentBlockedReason(
        `Não foi possível alinhar as ${getDaysInMonth(year, month)} colunas automaticamente. Reveja a grelha e confirme o alinhamento.`
      );
      setAlignmentConfirmed(false);
      setStatusMessage(
        "Arraste livremente as 4 pontas azuis (como um vetor) para encaixar exatamente na sua linha."
      );
    }

    // Activate 4-corner vector selection immediately so user can drag corners right away!
    const safeRow = Math.min(selectedRowIndex, Math.max(0, rCount - 1));
    const rowH = (gBottom - gTop) / Math.max(1, rCount);
    const rTop = rEdges && rEdges.length > safeRow + 1 ? rEdges[safeRow] : gTop + safeRow * rowH;
    const rBot = rEdges && rEdges.length > safeRow + 1 ? rEdges[safeRow + 1] : rTop + rowH;
    const nameLeft = Math.max(0.02, gLeft - 0.16);
    setManualQuad(
      createQuadFromAutoRow({
        nameLeft,
        gridRight: gRight,
        rowTop: rTop,
        rowBottom: rBot,
      })
    );
    setManualDaysStartU(
      Math.max(0, Math.min(0.45, (gLeft - nameLeft) / Math.max(0.1, gRight - nameLeft)))
    );
    setManualDaysEndU(1);
    setManualStartDay(1);
    setManualEndDay(getDaysInMonth(year, month));
    setManualQuadMode(true);
  }

  function drawPreview() {
    const canvas = canvasRef.current;
    const src = sourceImageRef.current;
    if (!canvas || !src) return;

    const srcW = src instanceof HTMLImageElement ? src.naturalWidth : src.width;
    const srcH = src instanceof HTMLImageElement ? src.naturalHeight : src.height;
    if (!srcW || !srcH) return;

    const maxDim = 1200;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const drawW = Math.round(srcW * scale);
    const drawH = Math.round(srcH * scale);

    const swapped = rotation === 90 || rotation === 270;
    canvas.width = swapped ? drawH : drawW;
    canvas.height = swapped ? drawW : drawH;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(src, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    // Overlay grid box, vertical day guides & row guides
    const x0 = gridLeft * canvas.width;
    const x1 = gridRight * canvas.width;
    const y0 = gridTop * canvas.height;
    const y1 = gridBottom * canvas.height;
    const daysCount = getDaysInMonth(year, month);
    const colW = (x1 - x0) / daysCount;
    const rowH = (y1 - y0) / Math.max(1, rowCount);

    ctx.save();
    ctx.strokeStyle = "#0f766e";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);

    // Vertical day column guides
    ctx.strokeStyle = "rgba(15, 118, 110, 0.35)";
    ctx.lineWidth = 1;
    for (let d = 1; d < daysCount; d++) {
      const dx = x0 + d * colW;
      ctx.beginPath();
      ctx.moveTo(dx, y0);
      ctx.lineTo(dx, y1);
      ctx.stroke();
    }

    // Horizontal row guides
    for (let r = 0; r < rowCount; r++) {
      const ry0 =
        detectedRowEdges && detectedRowEdges.length > r + 1
          ? detectedRowEdges[r] * canvas.height
          : y0 + r * rowH;
      const ry1 =
        detectedRowEdges && detectedRowEdges.length > r + 1
          ? detectedRowEdges[r + 1] * canvas.height
          : ry0 + rowH;

      if (r === selectedRowIndex) {
        ctx.fillStyle = "rgba(15, 118, 110, 0.25)";
        ctx.fillRect(0, ry0, canvas.width, ry1 - ry0);
        ctx.strokeStyle = "#0f766e";
        ctx.lineWidth = 2;
        ctx.strokeRect(0, ry0, canvas.width, ry1 - ry0);
      }
      ctx.strokeStyle = "rgba(15, 118, 110, 0.55)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, ry0);
      ctx.lineTo(x1, ry0);
      ctx.stroke();
    }
    ctx.restore();
  }

  useEffect(() => {
    // Check if logged in as RH to enable full-sheet batch publishing
    fetch("/api/hr/profiles", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.profiles) {
          setIsHrUser(true);
          setHrProfiles(
            d.profiles.map(
              (p: {
                id: string;
                userId: string | null;
                name: string;
                employeeCode: string | null;
                sheetAliasesJson?: string[];
              }) => ({
                profileId: p.id,
                userId: p.userId,
                name: p.name,
                employeeCode: p.employeeCode,
                sheetAliases: p.sheetAliasesJson ?? [],
              })
            )
          );
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (step === "adjust") {
      drawPreview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, rotation, gridLeft, gridRight, gridTop, gridBottom, rowCount, selectedRowIndex]);

  async function renderPdfPageToCanvas(file: File, pageNum: number) {
    setError(null);
    setStatusMessage("A renderizar página do PDF localmente...");
    try {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
      const buffer = await file.arrayBuffer();
      const doc = await pdfjs.getDocument({ data: buffer }).promise;
      setPdfPageCount(doc.numPages);
      const safePage = Math.min(Math.max(1, pageNum), doc.numPages);
      setPdfPage(safePage);
      const page = await doc.getPage(safePage);
      const viewport = page.getViewport({ scale: 1.6 });
      const off = document.createElement("canvas");
      off.width = Math.round(viewport.width);
      off.height = Math.round(viewport.height);
      const ctx = off.getContext("2d");
      if (!ctx) throw new Error("Canvas indisponível.");
      await page.render({ canvasContext: ctx, viewport }).promise;
      sourceImageRef.current = off;
      setCleanUprightCanvas(off);
      setRotation(0);

      // Extract exact PDF text coordinates (days 1..31, 12 rows, names & ** / 1 / 3 annotations!)
      const textContent = await page.getTextContent();
      const boxes: PdfTextItemBox[] = [];
      for (const item of textContent.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const tx = pdfjs.Util.transform(viewport.transform, item.transform);
        const fontHeight = Math.max(8, Math.hypot(tx[2], tx[3]));
        const x = tx[4];
        const y = tx[5] - fontHeight;
        const width = Math.max(4, (item.width || 6) * viewport.scale);
        boxes.push({ str: item.str, x, y, width, height: fontHeight });
      }

      const targetYear = year;
      const targetMonth = month;
      const layout = extractPdfLayoutFromTextBoxes(
        boxes,
        off.width,
        off.height,
        getDaysInMonth(targetYear, targetMonth)
      );

      if (layout?.hasTextLayout) {
        const useY = layout.detectedYear ?? targetYear;
        const useM = layout.detectedMonth ?? targetMonth;
        if (layout.detectedYear) setYear(layout.detectedYear);
        if (layout.detectedMonth) setMonth(layout.detectedMonth);
        setRowCount(layout.rowCount);
        setGridLeft(layout.gridBounds.left);
        setGridRight(layout.gridBounds.right);
        setGridTop(layout.gridBounds.top);
        setGridBottom(layout.gridBounds.bottom);
        setDetectedRowEdges(layout.rowEdges);
        setDetectedColEdges(layout.colEdges);
        setDemoLabels(layout.rowLabels);
        setDemoCellHints(layout.cellAnnotations);
        if (layout.weekly37hRuleNote) setWeekly37hNote(layout.weekly37hRuleNote);
        if (layout.generalNotes.length > 0) setSheetNotes(layout.generalNotes.join(" | "));
        setAlignmentBlockedReason(null);
        setAlignmentConfirmed(true);
        setSelectedRowIndex(0);

        // Set initial 4-corner quad strictly on Row 1 (index 0), NEVER covering the header or all 12 rows!
        const rTop = layout.rowEdges[0];
        const rBot = layout.rowEdges[1];
        const quad = createQuadFromAutoRow({
          nameLeft: layout.nameLeft,
          gridRight: layout.gridBounds.right,
          rowTop: rTop,
          rowBottom: rBot,
        });
        const daysStartU = Math.max(
          0,
          Math.min(
            0.45,
            (layout.gridBounds.left - layout.nameLeft) /
              Math.max(0.1, layout.gridBounds.right - layout.nameLeft)
          )
        );
        setManualQuad(quad);
        setManualDaysStartU(daysStartU);
        setManualDaysEndU(1);
        setManualStartDay(1);
        setManualEndDay(getDaysInMonth(useY, useM));
        setManualQuadMode(true);
        setStatusMessage(
          `PDF lido com precisão pelo cabeçalho: ${layout.rowCount} colaboradoras e ${getDaysInMonth(useY, useM)} colunas (Dia 1 a Dia ${getDaysInMonth(useY, useM)}).`
        );
        setStep("adjust");
        return;
      }

      setStep("adjust");
      setTimeout(() => autoDetectGrid(0), 30);
      setStatusMessage(null);
    } catch {
      setError(
        "Não foi possível renderizar o PDF no navegador. Pode usar uma fotografia JPG/PNG ou o preenchimento manual com a legenda."
      );
      setStatusMessage(null);
    }
  }

  async function loadExcelSheet(buf: ArrayBuffer, sheetName?: string) {
    setError(null);
    setStatusMessage("A ler ficheiro Excel (.xlsx) localmente no navegador...");
    try {
      const parsed = await parseExcelScheduleBuffer(buf, {
        sheetName,
        fallbackYear: year,
        fallbackMonth: month,
      });
      setExcelResult(parsed);
      setDetectedRows(parsed.rows);
      setDemoLabels(parsed.rows.map((r) => r.label));
      if (parsed.weekly37hRuleNote) setWeekly37hNote(parsed.weekly37hRuleNote);
      if (parsed.generalNotes.length > 0) setSheetNotes(parsed.generalNotes.join(" | "));
      setAlignmentBlockedReason(null);
      setAlignmentConfirmed(true);
      setCellCrops({});

      // Auto-match HR profiles when RH user is logged in
      if (hrProfiles.length > 0) {
        const matches = matchRowsToProfiles(
          parsed.rows.map((r) => ({ rowIndex: r.rowIndex, detectedName: r.label })),
          hrProfiles
        );
        const map: Record<number, string> = {};
        for (const m of matches) {
          if (m.matchedProfileId) map[m.rowIndex] = m.matchedProfileId;
        }
        setRowProfileAssignments(map);
      }

      // Check month/year mismatch against selected UI month/year
      if (
        parsed.detectedYear &&
        parsed.detectedMonth &&
        (parsed.detectedYear !== year || parsed.detectedMonth !== month)
      ) {
        setMonthMismatchConfirm({
          detectedYear: parsed.detectedYear,
          detectedMonth: parsed.detectedMonth,
        });
      } else {
        setMonthMismatchConfirm(null);
        if (parsed.detectedYear) setYear(parsed.detectedYear);
        if (parsed.detectedMonth) setMonth(parsed.detectedMonth);
      }

      setSelectedRowIndex(0);
      setDraftDays(parsed.rows[0]?.days ?? createBlankMonthDraft(year, month));
      setStatusMessage(
        `Excel lido diretamente: ${parsed.rows.length} colaboradoras e ${parsed.detectedDayNumbers.length} dias (${parsed.detectedDayNumbers[0]} a ${parsed.detectedDayNumbers[parsed.detectedDayNumbers.length - 1]}).`
      );
      setStep("review");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível ler o ficheiro Excel (.xlsx)."
      );
      setStatusMessage(null);
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setDemoLabels(undefined);
    setDemoCellHints(undefined);
    setExcelResult(null);
    setExcelBuffer(null);
    setPublishSummary(null);

    if (
      file.name.toLowerCase().endsWith(".xlsx") ||
      file.type ===
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ) {
      const buf = await file.arrayBuffer();
      setExcelBuffer(buf);
      await loadExcelSheet(buf);
      return;
    }

    if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
      setPdfFile(file);
      await renderPdfPageToCanvas(file, 1);
      return;
    }

    setPdfFile(null);
    setPdfPageCount(1);
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        sourceImageRef.current = img;
        // If portrait photo of a landscape table, suggest 270 deg rotation
        const initialRot: 0 | 90 | 180 | 270 =
          img.naturalHeight > img.naturalWidth ? 270 : 0;
        setRotation(initialRot);
        setStep("adjust");
        setTimeout(() => autoDetectGrid(initialRot), 30);
      };
      img.onerror = () => {
        setError("Não foi possível ler a imagem selecionada.");
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }

  /**
   * Generates a fictitious demo schedule image (Dezembro 2026) directly in the browser
   * with the same visual structure as the reference sheet, using fictitious names only.
   */
  function loadFictitiousDemoSheet() {
    setError(null);
    setPdfFile(null);
    setYear(2026);
    setMonth(12);
    const names = [
      "Sofia Almeida",
      "Beatriz Nogueira",
      "Carla Mendes",
      "Diana Figueiredo",
      "Helena Tavares",
    ];
    const daysCount = getDaysInMonth(2026, 12);
    const patterns: ShiftCode[][] = [
      // Row 0: Verde, Amarelo (with 1/3 on 24 & 31), Descanso (with ** on 19), Roxo on 28-30
      Array.from({ length: daysCount }, (_, i) => {
        const d = i + 1;
        if (d >= 28 && d <= 30) return "ferias";
        if (d === 24 || d === 31) return "amarelo";
        if (d % 7 === 5 || d % 7 === 6) return "descanso";
        return d % 2 === 0 ? "verde" : "amarelo";
      }),
      // Row 1: Bege, Azul (INF.), Descanso with **
      Array.from({ length: daysCount }, (_, i) => {
        const d = i + 1;
        if (d === 7 || d === 8 || d === 22 || d === 23) return "azul_inf";
        if (d % 7 === 0 || d % 7 === 6) return "descanso";
        return "bege";
      }),
      // Row 2: Castanho, Roxo on 21-23, Descanso
      Array.from({ length: daysCount }, (_, i) => {
        const d = i + 1;
        if (d >= 21 && d <= 23) return "ferias";
        if (d % 7 === 1 || d % 7 === 2) return "descanso";
        return "castanho";
      }),
      Array.from({ length: daysCount }, (_, i) =>
        (i + 1) % 7 === 3 || (i + 1) % 7 === 4 ? "descanso" : "verde"
      ),
      Array.from({ length: daysCount }, (_, i) =>
        (i + 1) % 7 === 5 || (i + 1) % 7 === 6 ? "descanso" : "bege"
      ),
    ];

    const off = document.createElement("canvas");
    off.width = 1100;
    off.height = 680;
    const ctx = off.getContext("2d");
    if (!ctx) return;

    // Paper background (slightly warm daylight tint)
    ctx.fillStyle = "#f4f2ec";
    ctx.fillRect(0, 0, off.width, off.height);

    // Header
    ctx.fillStyle = "#1e293b";
    ctx.font = "bold 20px sans-serif";
    ctx.fillText("Centro de Dia e Apoio Domiciliário (Demonstração Fictícia)", 220, 45);
    ctx.font = "bold 16px sans-serif";
    ctx.fillText("DEZEMBRO.26", 490, 75);

    const gLeft = Math.round(off.width * 0.22);
    const gRight = Math.round(off.width * 0.97);
    const gTop = Math.round(off.height * 0.22);
    const gBottom = Math.round(off.height * 0.76);
    const colW = (gRight - gLeft) / daysCount;
    const rowH = (gBottom - gTop) / names.length;

    // Day numbers header
    ctx.font = "bold 11px sans-serif";
    for (let d = 1; d <= daysCount; d++) {
      const x = gLeft + (d - 1) * colW;
      ctx.strokeStyle = "#334155";
      ctx.strokeRect(x, gTop - 28, colW, 28);
      ctx.fillStyle = "#0f172a";
      ctx.fillText(String(d), x + 5, gTop - 10);
    }

    // Rows
    const hints: Record<string, string> = {
      "0:19": "**",
      "0:24": "3",
      "0:31": "1",
      "1:5": "**",
      "1:12": "**",
    };

    names.forEach((nm, r) => {
      const y = gTop + r * rowH;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(28, y, gLeft - 28, rowH);
      ctx.strokeStyle = "#334155";
      ctx.strokeRect(28, y, gLeft - 28, rowH);
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 14px sans-serif";
      ctx.fillText(nm, 38, y + rowH / 2 + 5);

      for (let d = 1; d <= daysCount; d++) {
        const x = gLeft + (d - 1) * colW;
        const code = patterns[r][d - 1];
        const entry = getLegendEntry(code);
        ctx.fillStyle = entry.hex;
        ctx.fillRect(x, y, colW, rowH);
        ctx.strokeStyle = "#334155";
        ctx.strokeRect(x, y, colW, rowH);

        const hint = hints[`${r}:${d}`];
        if (hint === "**") {
          ctx.fillStyle = "#b91c1c";
          ctx.font = "bold 13px sans-serif";
          ctx.fillText("**", x + 5, y + rowH / 2 + 4);
        } else if (hint === "1" || hint === "3") {
          ctx.fillStyle = "#111827";
          ctx.font = "bold 13px sans-serif";
          ctx.fillText(hint, x + 8, y + rowH / 2 + 5);
        }
      }
    });

    // Bottom note
    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 13px sans-serif";
    ctx.fillText(DEFAULT_WEEKLY_37H_NOTE, 32, gBottom + 48);

    sourceImageRef.current = off;
    setRowCount(names.length);
    setGridLeft(0.22);
    setGridRight(0.97);
    setGridTop(0.22);
    setGridBottom(0.76);
    setRotation(0);
    setDemoLabels(names);
    setDemoCellHints(hints);
    setSelectedRowIndex(0);
    setWeekly37hNote(DEFAULT_WEEKLY_37H_NOTE);
    setStep("adjust");
    setTimeout(() => autoDetectGrid(0), 30);
  }

  function buildAutoQuadForSelectedRow(): {
    quad: RowSelectionQuad;
    daysStartU: number;
    startDay: number;
    endDay: number;
  } {
    const rowH = (gridBottom - gridTop) / Math.max(1, rowCount);
    const rTop =
      detectedRowEdges && detectedRowEdges.length > selectedRowIndex + 1
        ? detectedRowEdges[selectedRowIndex]
        : gridTop + selectedRowIndex * rowH;
    const rBot =
      detectedRowEdges && detectedRowEdges.length > selectedRowIndex + 1
        ? detectedRowEdges[selectedRowIndex + 1]
        : rTop + rowH;

    const nameLeft = Math.max(0.02, gridLeft - 0.16);
    const quad = createQuadFromAutoRow({
      nameLeft,
      gridRight,
      rowTop: rTop,
      rowBottom: rBot,
    });
    const daysStartU = Math.max(
      0,
      Math.min(0.45, (gridLeft - nameLeft) / Math.max(0.1, gridRight - nameLeft))
    );
    return {
      quad,
      daysStartU,
      startDay: 1,
      endDay: getDaysInMonth(year, month),
    };
  }

  function enterManualQuadMode() {
    const clean = renderCleanRotatedCanvas(rotation);
    if (!clean) return;
    setCleanUprightCanvas(clean);
    const auto = buildAutoQuadForSelectedRow();
    setManualQuad(auto.quad);
    setManualDaysStartU(auto.daysStartU);
    setManualDaysEndU(1);
    setManualStartDay(auto.startDay);
    setManualEndDay(auto.endDay);
    setManualQuadMode(true);
  }

  function runManualQuadAnalysis() {
    const clean = cleanUprightCanvas ?? renderCleanRotatedCanvas(rotation);
    if (!clean || !manualQuad) return;

    if (alignmentBlockedReason && !alignmentConfirmed) {
      setError(alignmentBlockedReason);
      return;
    }

    // Guard: in single-row mode, prevent analyzing if the blue band covers multiple rows!
    const quadHeight =
      ((manualQuad.bl.y - manualQuad.tl.y) + (manualQuad.br.y - manualQuad.tr.y)) / 2;
    const expectedSingleRowH =
      detectedRowEdges && detectedRowEdges.length > 1
        ? (detectedRowEdges[detectedRowEdges.length - 1] - detectedRowEdges[0]) /
          Math.max(1, rowCount)
        : (gridBottom - gridTop) / Math.max(1, rowCount);

    if (selectionMode === "linha" && rowCount > 1 && quadHeight > expectedSingleRowH * 1.85) {
      setError(
        "A faixa azul cobre várias linhas no modo «Linha selecionada». Ajuste os 4 cantos para envolver apenas uma colaboradora ou mude para «Tabela completa (RH)»."
      );
      return;
    }

    setError(null);
    const ctx = clean.getContext("2d");
    if (!ctx) return;
    const imgData = ctx.getImageData(0, 0, clean.width, clean.height);

    // Map optional hints for the selected row
    const rowHints: Record<number, string> = {};
    if (demoCellHints) {
      for (const [k, v] of Object.entries(demoCellHints)) {
        const [rStr, dStr] = k.split(":");
        if (Number(rStr) === selectedRowIndex) {
          rowHints[Number(dStr)] = v;
        }
      }
    }

    // If PDF provided exact colEdges and user didn't drag custom dividers, map them to quad U space
    let customDivs = snappedDividersRef.current;
    if (
      detectedColEdges &&
      detectedColEdges.length === getDaysInMonth(year, month) + 1 &&
      manualStartDay === 1 &&
      manualEndDay === getDaysInMonth(year, month)
    ) {
      const qLeftX = (manualQuad.tl.x + manualQuad.bl.x) / 2;
      const qRightX = (manualQuad.tr.x + manualQuad.br.x) / 2;
      const qSpan = Math.max(0.05, qRightX - qLeftX);
      const mapped = detectedColEdges.map((cx) =>
        Math.max(0, Math.min(1, (cx - qLeftX) / qSpan))
      );
      if (mapped[0] >= 0 && mapped[mapped.length - 1] <= 1.01) {
        customDivs = mapped;
      }
    }

    const result = analyzeQuadSelection(
      { width: clean.width, height: clean.height, data: imgData.data },
      {
        year,
        month,
        quad: manualQuad,
        daysStartU: manualDaysStartU,
        daysEndU: manualDaysEndU,
        startDay: manualStartDay,
        endDay: manualEndDay,
        customDividersU: customDivs,
        cellOcrHints: rowHints,
      }
    );

    // Render crisp cell crop thumbnails from the straightened strip (no blue overlay!)
    const stripCanvas = document.createElement("canvas");
    stripCanvas.width = result.strip.width;
    stripCanvas.height = result.strip.height;
    const sCtx = stripCanvas.getContext("2d");
    const crops: Record<number, string> = {};
    if (sCtx) {
      const stripImgData = sCtx.createImageData(result.strip.width, result.strip.height);
      stripImgData.data.set(result.strip.data);
      sCtx.putImageData(stripImgData, 0, 0);

      for (const d of result.days) {
        const cw = Math.max(8, d.cellBoundsInStrip.x1 - d.cellBoundsInStrip.x0);
        const cCanvas = document.createElement("canvas");
        cCanvas.width = cw;
        cCanvas.height = result.strip.height;
        const cCtx = cCanvas.getContext("2d");
        if (cCtx) {
          cCtx.drawImage(
            stripCanvas,
            d.cellBoundsInStrip.x0,
            0,
            cw,
            result.strip.height,
            0,
            0,
            cw,
            result.strip.height
          );
          crops[d.day] = cCanvas.toDataURL("image/png");
        }
      }
    }

    setCellCrops(crops);
    setDraftDays(result.days);
    setStep("review");
  }

  function runGridColorAnalysis(rowLabels?: string[], cellHints?: Record<string, string>) {
    const src = sourceImageRef.current;
    if (!src) return;

    const clean = renderCleanRotatedCanvas(rotation);
    if (!clean) return;
    const ctx = clean.getContext("2d");
    if (!ctx) return;

    const imgData = ctx.getImageData(0, 0, clean.width, clean.height);
    const rows = analyzeScheduleGridFromImage(
      { width: clean.width, height: clean.height, data: imgData.data },
      {
        year,
        month,
        rowCount,
        gridBounds: {
          left: gridLeft,
          right: gridRight,
          top: gridTop,
          bottom: gridBottom,
        },
        rowEdges: detectedRowEdges,
      },
      rowLabels ?? demoLabels,
      cellHints ?? demoCellHints
    );

    setDetectedRows(rows);
    const safeIdx = Math.min(selectedRowIndex, Math.max(0, rows.length - 1));
    setSelectedRowIndex(safeIdx);
    setDraftDays(rows[safeIdx]?.days ?? createBlankMonthDraft(year, month));
    setStep("review");
  }

  async function runLocalOcrAssist() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setOcrRunning(true);
    setStatusMessage("A executar leitura local (OCR) no navegador...");
    try {
      const Tesseract = await import("tesseract.js");
      const result = await Tesseract.recognize(canvas, "por");
      const fullText = result.data.text || "";
      const detectedDate = parseMonthYearFromText(fullText);
      if (detectedDate) {
        setYear(detectedDate.year);
        setMonth(detectedDate.month);
      }
      const notes = extractSheetNotesFromText(fullText);
      if (notes.weekly37hRuleNote) {
        setWeekly37hNote(notes.weekly37hRuleNote);
      }
      if (notes.generalNotes.length > 0) {
        setSheetNotes(notes.generalNotes.join(" | "));
      }
      setStatusMessage("Leitura local concluída. Verifique a grelha e avance.");
    } catch {
      setStatusMessage(
        "OCR local indisponível neste dispositivo — a deteção por grelha e cores continua funcional."
      );
    } finally {
      setOcrRunning(false);
    }
  }

  function handleCanvasClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickYRatio = (e.clientY - rect.top) / rect.height;
    if (clickYRatio >= gridTop && clickYRatio <= gridBottom) {
      const idx = Math.floor(
        ((clickYRatio - gridTop) / (gridBottom - gridTop)) * rowCount
      );
      setSelectedRowIndex(Math.max(0, Math.min(rowCount - 1, idx)));
    }
  }

  function startManualFill() {
    setDraftDays(createBlankMonthDraft(year, month));
    setDetectedRows([]);
    setStep("review");
  }

  function updateDraftDay(dayNum: number, patch: Partial<ParsedDayDraft>) {
    setDraftDays((prev) =>
      prev.map((d) => (d.day === dayNum ? { ...d, ...patch } : d))
    );
    setDetectedRows((prev) =>
      prev.map((row) =>
        row.rowIndex === selectedRowIndex
          ? {
              ...row,
              days: row.days.map((d) => (d.day === dayNum ? { ...d, ...patch } : d)),
            }
          : row
      )
    );
  }

  function updateRowDay(rowIndex: number, dayNum: number, patch: Partial<ParsedDayDraft>) {
    setDetectedRows((prev) =>
      prev.map((row) =>
        row.rowIndex === rowIndex
          ? {
              ...row,
              days: row.days.map((d) => (d.day === dayNum ? { ...d, ...patch } : d)),
            }
          : row
      )
    );
    if (rowIndex === selectedRowIndex) {
      setDraftDays((prev) =>
        prev.map((d) => (d.day === dayNum ? { ...d, ...patch } : d))
      );
    }
  }

  function startSaveWizard(mode: "batch" | "single") {
    setError(null);
    if (mode === "batch" && detectedRows.length > 0) {
      const queue = detectedRows
        .filter((r) => r.days.some((d) => hasDayAnnotation(d)))
        .map((r) => r.rowIndex);
      if (queue.length > 0) {
        setSaveWizard({
          stage: "annotations",
          mode: "batch",
          queueRowIndices: queue,
          currentQueuePos: 0,
        });
      } else {
        setSaveWizard({ stage: "summary", mode: "batch" });
      }
      return;
    }

    const hasAnySingle = draftDays.some((d) => hasDayAnnotation(d));
    if (hasAnySingle) {
      setSaveWizard({
        stage: "annotations",
        mode: "single",
        queueRowIndices: [selectedRowIndex],
        currentQueuePos: 0,
      });
    } else {
      setSaveWizard({ stage: "summary", mode: "single" });
    }
  }

  function confirmCurrentWizardEmployee() {
    if (saveWizard.stage !== "annotations") return;
    const currentRowIdx = saveWizard.queueRowIndices[saveWizard.currentQueuePos];

    // Mark all annotated days of this employee as confirmed
    if (saveWizard.mode === "batch") {
      setDetectedRows((prev) =>
        prev.map((row) =>
          row.rowIndex === currentRowIdx
            ? {
                ...row,
                days: row.days.map((d) =>
                  hasDayAnnotation(d)
                    ? {
                        ...d,
                        confirmed: true,
                        needsReview: false,
                        resourceNeedsConfirmation: false,
                      }
                    : d
                ),
              }
            : row
        )
      );
      if (currentRowIdx === selectedRowIndex) {
        setDraftDays((prev) =>
          prev.map((d) =>
            hasDayAnnotation(d)
              ? {
                  ...d,
                  confirmed: true,
                  needsReview: false,
                  resourceNeedsConfirmation: false,
                }
              : d
          )
        );
      }
    } else {
      setDraftDays((prev) =>
        prev.map((d) =>
          hasDayAnnotation(d)
            ? {
                ...d,
                confirmed: true,
                needsReview: false,
                resourceNeedsConfirmation: false,
              }
            : d
        )
      );
    }

    const nextPos = saveWizard.currentQueuePos + 1;
    if (nextPos < saveWizard.queueRowIndices.length) {
      setSaveWizard({
        ...saveWizard,
        currentQueuePos: nextPos,
      });
    } else {
      setSaveWizard({ stage: "summary", mode: saveWizard.mode });
    }
  }

  async function executeBatchPublish() {
    setSaving(true);
    setError(null);
    try {
      const rowsPayload = detectedRows.map((r) => {
        const profId = rowProfileAssignments[r.rowIndex] || null;
        const prof = hrProfiles.find((p) => p.profileId === profId);
        return {
          rowIndex: r.rowIndex,
          detectedName: r.label,
          profileId: profId,
          userId: prof?.userId ?? null,
          days: r.days.map((d) => ({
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
            notes: d.notes ?? null,
          })),
        };
      });
      const res = await fetch("/api/hr/schedules/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          year,
          month,
          sheetNotes: sheetNotes || null,
          weekly37hRuleNote: weekly37hNote || null,
          weekly37hRuleConfirmed: weekly37hConfirmed,
          preserveApprovedExceptions: true,
          rows: rowsPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao publicar escalas.");
      setPublishSummary({
        published: data.published ?? [],
        pending: data.pending ?? [],
      });
      setSaveWizard({ stage: "closed" });
      const ymTarget = `${year}-${String(month).padStart(2, "0")}`;
      router.push(`/agenda?mes=${ymTarget}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao publicar escalas.");
    } finally {
      setSaving(false);
    }
  }

  async function checkDiffAndSave() {
    setSaving(true);
    setError(null);
    const payload = {
      year,
      month,
      sheetNotes: sheetNotes || null,
      weekly37hRuleNote: weekly37hNote || null,
      weekly37hRuleConfirmed: weekly37hConfirmed,
      weekly37hAdjustmentMinutes: 0,
      days: draftDays.map((d) => ({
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
        notes: d.notes ?? null,
      })),
    };

    try {
      // Check if month already exists -> show diff before applying!
      const previewRes = await fetch("/api/schedules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (previewRes.ok) {
        const preview = await previewRes.json();
        if (preview.alreadyExists && preview.diffs.length > 0 && step !== "diff") {
          setReimportDiffs(preview.diffs);
          setPreservedPunchesCount(preview.preservedPunchesCount ?? 0);
          setStep("diff");
          setSaving(false);
          return;
        }
      }

      const saveRes = await fetch("/api/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const savedData = await saveRes.json();
      if (!saveRes.ok) {
        throw new Error(savedData.error || "Não foi possível guardar a escala.");
      }

      const ymTarget = `${year}-${String(month).padStart(2, "0")}`;
      router.push(`/agenda?mes=${ymTarget}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao guardar escala.");
    } finally {
      setSaving(false);
    }
  }

  const pendingReviewCount = draftDays.filter((d) => d.needsReview).length;
  const editingDay = editingDayNum
    ? draftDays.find((d) => d.day === editingDayNum) ?? null
    : null;

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
        <h1 className="text-lg font-bold text-slate-900">Importar Escala Mensal</h1>
        <p className="text-xs text-slate-600 mt-1">
          Processamento local no navegador. Apenas a sua linha aprovada é guardada — a
          fotografia e os nomes dos colegas não são enviados nem guardados na base de dados.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800 flex items-start gap-2"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {statusMessage && (
        <div className="rounded-2xl bg-teal-50 border border-teal-200 p-3 text-xs text-teal-900">
          {statusMessage}
        </div>
      )}

      {/* STEP 1: Upload / Camera / Manual */}
      {step === "upload" && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
            <h2 className="text-sm font-semibold text-slate-800">
              1. Selecione o mês e ano da folha
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Mês
                </label>
                <select
                  value={month}
                  onChange={(e) => setMonth(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {Array.from({ length: 12 }).map((_, i) => (
                    <option key={i + 1} value={i + 1}>
                      {formatMonthLabelPt(year, i + 1).split(" ")[0]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Ano
                </label>
                <input
                  type="number"
                  min={2024}
                  max={2035}
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="cursor-pointer bg-[#08736B] hover:bg-[#065E57] text-white rounded-[12px] p-5 min-h-[120px] flex flex-col items-center justify-center gap-2 text-center shadow-sm transition">
              <Camera className="h-7 w-7" />
              <span className="font-bold text-base">Fotografar escala</span>
              <span className="text-xs text-[#E7F3EF]">Abrir câmara do telemóvel</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>

            <label className="cursor-pointer bg-white hover:bg-[#F4F7F8] border-2 border-dashed border-[#15354A]/40 rounded-[12px] p-5 min-h-[120px] flex flex-col items-center justify-center gap-2 text-center transition">
              <Upload className="h-7 w-7 text-[#15354A]" />
              <span className="font-bold text-base text-[#15354A]">
                Carregar ficheiro
              </span>
              <span className="text-xs text-[#4D6371]">
                Excel (.xlsx), JPG, PNG ou PDF
              </span>
              <input
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,image/jpeg,image/png,image/webp,application/pdf"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={loadFictitiousDemoSheet}
              className="rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-300 p-4 text-left flex items-start gap-3 transition"
            >
              <Sparkles className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-amber-950">
                  Testar com folha fictícia (Dezembro 2026)
                </p>
                <p className="text-xs text-amber-800 mt-0.5">
                  Usa dados fictícios com a mesma grelha, cores, ** e anotações 1/3.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={startManualFill}
              className="rounded-2xl bg-white hover:bg-slate-50 border border-slate-200 p-4 text-left flex items-start gap-3 transition"
            >
              <Edit3 className="h-5 w-5 text-slate-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Preenchimento manual com a legenda
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Crie o mês diretamente usando as cores e horários da legenda.
                </p>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: Rotate, Crop, Choose PDF Page & Pick Row */}
      {step === "adjust" && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                2. Rodar, alinhar grelha e escolher a sua linha
              </h2>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => autoDetectGrid(rotation)}
                  className="inline-flex items-center gap-1 rounded-xl bg-teal-50 border border-teal-300 text-teal-800 px-2.5 py-1.5 text-xs font-semibold hover:bg-teal-100"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Auto-alinhar grelha
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextRot = ((rotation + 270) % 360) as 0 | 90 | 180 | 270;
                    setRotation(nextRot);
                    setTimeout(() => autoDetectGrid(nextRot), 30);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Rodar Esq.
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextRot = ((rotation + 90) % 360) as 0 | 90 | 180 | 270;
                    setRotation(nextRot);
                    setTimeout(() => autoDetectGrid(nextRot), 30);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Rodar Dir.
                </button>
              </div>
            </div>

            {pdfFile && pdfPageCount > 1 && (
              <div className="flex items-center gap-2 text-xs bg-slate-50 p-2.5 rounded-xl">
                <FileText className="h-4 w-4 text-teal-700" />
                <span>Página do PDF:</span>
                <select
                  value={pdfPage}
                  onChange={(e) =>
                    renderPdfPageToCanvas(pdfFile, Number(e.target.value))
                  }
                  className="rounded-lg border border-slate-300 px-2 py-1 bg-white"
                >
                  {Array.from({ length: pdfPageCount }).map((_, i) => (
                    <option key={i + 1} value={i + 1}>
                      Página {i + 1} de {pdfPageCount}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {isHrUser && (
              <div className="flex flex-wrap items-center gap-2 text-xs bg-[#F4F7F8] border border-[#D8E2E8] rounded-[12px] p-2">
                <span className="font-bold text-[#15354A] px-1">Modo de seleção:</span>
                <button
                  type="button"
                  onClick={() => setSelectionMode("linha")}
                  className={`min-h-[36px] px-3 rounded-[10px] font-semibold ${
                    selectionMode === "linha"
                      ? "bg-[#15354A] text-white"
                      : "bg-white text-[#4D6371] border border-[#D8E2E8]"
                  }`}
                >
                  Linha selecionada
                </button>
                <button
                  type="button"
                  onClick={() => setSelectionMode("tabela")}
                  className={`min-h-[36px] px-3 rounded-[10px] font-semibold ${
                    selectionMode === "tabela"
                      ? "bg-[#15354A] text-white"
                      : "bg-white text-[#4D6371] border border-[#D8E2E8]"
                  }`}
                >
                  Tabela completa (RH)
                </button>
              </div>
            )}

            {alignmentBlockedReason && !alignmentConfirmed && (
              <div className="rounded-[12px] bg-[#FCEBEC] border border-[#E4B4B6] p-3 text-xs text-[#9C292D] space-y-2">
                <p className="font-bold">{alignmentBlockedReason}</p>
                <label className="flex items-center gap-2 cursor-pointer text-[#172D3B] font-semibold">
                  <input
                    type="checkbox"
                    checked={alignmentConfirmed}
                    onChange={(e) => setAlignmentConfirmed(e.target.checked)}
                  />
                  <span>Confirmo que ajustei manualmente a grelha e os limites dos dias</span>
                </label>
              </div>
            )}

            <p className="text-xs text-[#4D6371]">
              {manualQuadMode
                ? "Modo de ajuste manual com 4 cantos ativo (apenas uma seleção ativa)."
                : `Toque diretamente na sua linha na imagem para a destacar (linha selecionada: ${demoLabels?.[selectedRowIndex] ?? `Linha ${selectedRowIndex + 1}`}).`}
            </p>

            {manualQuadMode && manualQuad ? (
              <ManualQuadPreview
                sourceCanvas={cleanUprightCanvas}
                quad={manualQuad}
                onChangeQuad={(nextQuad) => {
                  setManualQuad(nextQuad);
                  const inferred = inferDayRangeFromQuad({
                    quad: nextQuad,
                    daysStartU: manualDaysStartU,
                    daysEndU: manualDaysEndU,
                    tableGridLeft: gridLeft,
                    tableGridRight: gridRight,
                    daysInMonth: getDaysInMonth(year, month),
                  });
                  setManualStartDay(inferred.startDay);
                  setManualEndDay(inferred.endDay);
                }}
                daysStartU={manualDaysStartU}
                onChangeDaysStartU={(u) => {
                  setManualDaysStartU(u);
                  const inferred = inferDayRangeFromQuad({
                    quad: manualQuad,
                    daysStartU: u,
                    daysEndU: manualDaysEndU,
                    tableGridLeft: gridLeft,
                    tableGridRight: gridRight,
                    daysInMonth: getDaysInMonth(year, month),
                  });
                  setManualStartDay(inferred.startDay);
                  setManualEndDay(inferred.endDay);
                }}
                daysEndU={manualDaysEndU}
                onChangeDaysEndU={(u) => {
                  setManualDaysEndU(u);
                  const inferred = inferDayRangeFromQuad({
                    quad: manualQuad,
                    daysStartU: manualDaysStartU,
                    daysEndU: u,
                    tableGridLeft: gridLeft,
                    tableGridRight: gridRight,
                    daysInMonth: getDaysInMonth(year, month),
                  });
                  setManualStartDay(inferred.startDay);
                  setManualEndDay(inferred.endDay);
                }}
                startDay={manualStartDay}
                endDay={manualEndDay}
                onChangeStartDay={setManualStartDay}
                onChangeEndDay={setManualEndDay}
                daysInMonth={getDaysInMonth(year, month)}
                onDividersComputed={(divs) => {
                  snappedDividersRef.current = divs;
                }}
                onResetAuto={() => {
                  const auto = buildAutoQuadForSelectedRow();
                  setManualQuad(auto.quad);
                  setManualDaysStartU(auto.daysStartU);
                  setManualDaysEndU(1);
                  setManualStartDay(auto.startDay);
                  setManualEndDay(auto.endDay);
                }}
              />
            ) : (
              <>
                <div className="overflow-auto border border-slate-200 rounded-xl bg-slate-100">
                  <canvas
                    ref={canvasRef}
                    onClick={handleCanvasClick}
                    className="w-full h-auto block cursor-pointer"
                  />
                </div>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={enterManualQuadMode}
                    className="ds-btn-secondary border-[#0284C7] text-[#15354A] bg-[#E7F3EF]/60 hover:bg-[#E7F3EF]"
                  >
                    Ajustar linha manualmente (4 cantos)
                  </button>
                </div>
              </>
            )}

            {/* Grid crop & row count controls */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs pt-2">
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">
                  N.º de linhas na tabela ({rowCount})
                </span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={rowCount}
                  onChange={(e) => {
                    setDetectedRowEdges(undefined);
                    setRowCount(Math.max(1, Math.min(30, Number(e.target.value))));
                  }}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </label>

              <label className="space-y-1">
                <span className="text-slate-600 font-medium">
                  Linha escolhida
                </span>
                <select
                  value={selectedRowIndex}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    setSelectedRowIndex(idx);
                    if (manualQuadMode) {
                      const rowH = (gridBottom - gridTop) / Math.max(1, rowCount);
                      const rTop =
                        detectedRowEdges && detectedRowEdges.length > idx + 1
                          ? detectedRowEdges[idx]
                          : gridTop + idx * rowH;
                      const rBot =
                        detectedRowEdges && detectedRowEdges.length > idx + 1
                          ? detectedRowEdges[idx + 1]
                          : rTop + rowH;
                      const nameLeft = Math.max(0.02, gridLeft - 0.16);
                      setManualQuad(
                        createQuadFromAutoRow({
                          nameLeft,
                          gridRight,
                          rowTop: rTop,
                          rowBottom: rBot,
                        })
                      );
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
                >
                  {Array.from({ length: rowCount }).map((_, i) => (
                    <option key={i} value={i}>
                      {demoLabels?.[i] ?? `Linha ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-slate-600 font-medium">
                  Margem esq. ({Math.round(gridLeft * 100)}%)
                </span>
                <input
                  type="range"
                  min={5}
                  max={50}
                  value={Math.round(gridLeft * 100)}
                  onChange={(e) => setGridLeft(Number(e.target.value) / 100)}
                  className="w-full"
                />
              </label>

              <label className="space-y-1">
                <span className="text-slate-600 font-medium">
                  Margem dir. ({Math.round(gridRight * 100)}%)
                </span>
                <input
                  type="range"
                  min={60}
                  max={100}
                  value={Math.round(gridRight * 100)}
                  onChange={(e) => setGridRight(Number(e.target.value) / 100)}
                  className="w-full"
                />
              </label>

              <label className="space-y-1">
                <span className="text-slate-600 font-medium">
                  Topo ({Math.round(gridTop * 100)}%)
                </span>
                <input
                  type="range"
                  min={5}
                  max={60}
                  value={Math.round(gridTop * 100)}
                  onChange={(e) => {
                    setDetectedRowEdges(undefined);
                    setGridTop(Number(e.target.value) / 100);
                  }}
                  className="w-full"
                />
              </label>

              <label className="space-y-1">
                <span className="text-slate-600 font-medium">
                  Base ({Math.round(gridBottom * 100)}%)
                </span>
                <input
                  type="range"
                  min={40}
                  max={98}
                  value={Math.round(gridBottom * 100)}
                  onChange={(e) => {
                    setDetectedRowEdges(undefined);
                    setGridBottom(Number(e.target.value) / 100);
                  }}
                  className="w-full"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={runLocalOcrAssist}
                disabled={ocrRunning}
                className="rounded-xl border border-slate-300 hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700"
              >
                {ocrRunning ? "A ler texto (OCR)..." : "Ler mês e notas (OCR local)"}
              </button>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setStep("upload")}
                  className="rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700"
                >
                  Voltar
                </button>
                <button
                  type="button"
                  disabled={Boolean(alignmentBlockedReason && !alignmentConfirmed)}
                  onClick={() =>
                    selectionMode === "tabela"
                      ? runGridColorAnalysis()
                      : manualQuadMode
                        ? runManualQuadAnalysis()
                        : runGridColorAnalysis()
                  }
                  className="ds-btn-primary text-xs"
                >
                  {selectionMode === "tabela"
                    ? "Analisar tabela completa"
                    : "Analisar linha selecionada"}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: Editable Calendar Review */}
      {step === "review" && (
        <div className="space-y-4">
          {excelResult && excelResult.sheetNames.length > 1 && excelBuffer && (
            <div className="ds-card p-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-[#15354A]">Folha do Excel:</span>
              <select
                value={excelResult.activeSheetName}
                onChange={(e) => loadExcelSheet(excelBuffer, e.target.value)}
                className="rounded-lg border border-[#D8E2E8] px-2.5 py-1.5 bg-white"
              >
                {excelResult.sheetNames.map((sn) => (
                  <option key={sn} value={sn}>
                    {sn}
                  </option>
                ))}
              </select>
            </div>
          )}

          {monthMismatchConfirm && (
            <div className="rounded-[12px] bg-[#FFF1C2] border border-[#E5C66B] p-3.5 text-xs text-[#6B4600] flex flex-wrap items-center justify-between gap-2">
              <span>
                O ficheiro indica{" "}
                <strong>
                  {formatMonthLabelPt(
                    monthMismatchConfirm.detectedYear,
                    monthMismatchConfirm.detectedMonth
                  )}
                </strong>
                , diferente do mês selecionado ({formatMonthLabelPt(year, month)}). Confirme qual usar:
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setYear(monthMismatchConfirm.detectedYear);
                    setMonth(monthMismatchConfirm.detectedMonth);
                    setMonthMismatchConfirm(null);
                  }}
                  className="rounded-lg bg-[#08736B] text-white px-3 py-1.5 font-semibold"
                >
                  Usar {formatMonthLabelPt(monthMismatchConfirm.detectedYear, monthMismatchConfirm.detectedMonth)}
                </button>
                <button
                  type="button"
                  onClick={() => setMonthMismatchConfirm(null)}
                  className="rounded-lg bg-white border border-[#E5C66B] px-3 py-1.5 font-semibold"
                >
                  Manter {formatMonthLabelPt(year, month)}
                </button>
              </div>
            </div>
          )}

          {isHrUser && detectedRows.length > 1 && (
            <div className="ds-card p-4 space-y-3 border-[#08736B]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#15354A]">
                    Publicação em lote (Administração/RH) — {detectedRows.length} colaboradoras
                  </h2>
                  <p className="text-xs text-[#4D6371]">
                    Confirme a associação de cada linha antes de publicar. Linhas sem conta associada ficam pendentes.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => startSaveWizard("batch")}
                  className="ds-btn-primary text-xs"
                >
                  {saving ? "A publicar..." : "Publicar escalas (RH)"}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs max-h-56 overflow-auto">
                {detectedRows.map((r) => (
                  <div
                    key={r.rowIndex}
                    className="rounded-lg border border-[#D8E2E8] p-2 flex items-center justify-between gap-2 bg-[#F4F7F8]/50"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRowIndex(r.rowIndex);
                        setDraftDays(r.days);
                      }}
                      className="font-semibold text-[#15354A] hover:underline truncate text-left"
                    >
                      {r.label}
                    </button>
                    <select
                      value={rowProfileAssignments[r.rowIndex] ?? ""}
                      onChange={(e) =>
                        setRowProfileAssignments((prev) => ({
                          ...prev,
                          [r.rowIndex]: e.target.value,
                        }))
                      }
                      className="rounded border border-[#D8E2E8] bg-white px-2 py-1 text-[11px] max-w-[170px]"
                    >
                      <option value="">Pendente (não associada)</option>
                      {hrProfiles.map((p) => (
                        <option key={p.profileId} value={p.profileId}>
                          {p.name} {p.userId ? "✓" : "(sem conta)"}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              {publishSummary && (
                <div className="rounded-xl bg-[#E7F3EF] border border-[#B7DBD0] p-3 text-xs text-[#172D3B] space-y-1">
                  <p className="font-bold text-[#08736B]">
                    Publicação concluída: {publishSummary.published.length} agenda(s) publicada(s) e {publishSummary.pending.length} pendente(s).
                  </p>
                  {publishSummary.pending.length > 0 && (
                    <p className="text-[#6B4600]">
                      Pendentes: {publishSummary.pending.map((p) => p.detectedName).join(", ")}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  3. Rever escala — {formatMonthLabelPt(year, month)}
                </h2>
                <p className="text-xs text-slate-600">
                  Toque em qualquer dia para corrigir cor, horário, recurso (**) ou anotações.
                </p>
              </div>

              {detectedRows.length > 1 && (
                <select
                  value={selectedRowIndex}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    setSelectedRowIndex(idx);
                    if (detectedRows[idx]) {
                      setDraftDays(detectedRows[idx].days);
                    }
                  }}
                  className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  {detectedRows.map((r) => (
                    <option key={r.rowIndex} value={r.rowIndex}>
                      {r.label}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {pendingReviewCount > 0 && (
              <div className="rounded-xl bg-amber-50 border border-amber-300 p-3 text-xs text-amber-950 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Existem <strong>{pendingReviewCount} dia(s)</strong> assinalados para
                  revisão (célula ambígua, recurso ** sem horário ou anotação 1/3). Apenas
                  dias confirmados ativam lembretes.
                </span>
              </div>
            )}

            {/* 37h/semana rule visible without auto-altering shifts */}
            <div className="rounded-xl bg-blue-50 border border-blue-200 p-3 text-xs text-blue-950 space-y-2">
              <p>
                <strong>Nota geral da folha:</strong> {weekly37hNote}
              </p>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={weekly37hConfirmed}
                  onChange={(e) => setWeekly37hConfirmed(e.target.checked)}
                  className="mt-0.5 rounded"
                />
                <span>
                  Confirmei esta observação (os horários dos turnos não são alterados
                  automaticamente; edite manualmente se desejar ajustar).
                </span>
              </label>
            </div>

            {/* Editable days list */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {draftDays.map((d) => {
                const entry = getLegendEntry(d.shiftCode);
                return (
                  <button
                    key={d.workDate}
                    type="button"
                    onClick={() => setEditingDayNum(d.day)}
                    className={`rounded-xl border p-2.5 text-left transition ${
                      d.needsReview
                        ? "border-amber-500 ring-1 ring-amber-400"
                        : "border-slate-200 hover:border-teal-500"
                    }`}
                    style={{ backgroundColor: entry.hex + "40" }}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-900">
                          Dia {d.day}
                        </span>
                        {d.sampledRgb && (
                          <span
                            title={`Cor lida da foto: rgb(${d.sampledRgb.join(",")})`}
                            className="inline-block h-3 w-3 rounded-full border border-slate-500/60"
                            style={{
                              backgroundColor: `rgb(${d.sampledRgb[0]},${d.sampledRgb[1]},${d.sampledRgb[2]})`,
                            }}
                          />
                        )}
                      </div>
                      <div className="flex items-center gap-1 flex-wrap justify-end">
                        {hasDayAnnotation(d) && (
                          <span
                            title="Informação da folha (será confirmada ao guardar)"
                            className="inline-flex items-center rounded-full bg-sky-100 text-sky-900 border border-sky-300 px-1.5 py-0.5 text-[10px] font-bold"
                          >
                            Info: {formatDayInfoLabel(d)}
                          </span>
                        )}
                        {d.needsReview ? (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-[#FFF1C2] text-[#6B4600] border border-[#E5C66B] px-1.5 py-0.5 text-[10px] font-bold">
                            <AlertTriangle className="h-3 w-3" />
                            Rever
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-[#E7F3EF] text-[#08736B] border border-[#B7DBD0] px-1.5 py-0.5 text-[10px] font-bold">
                            <CheckCircle2 className="h-3 w-3" />
                            Confirmado
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="text-xs font-semibold text-slate-800 mt-1 truncate">
                      {entry.name}
                    </p>
                    <p className="text-[11px] text-slate-600 truncate">
                      {d.dayStatus === "trabalho"
                        ? formatBlocksPt(d.blocks)
                        : d.dayStatus}
                    </p>
                    {cellCrops[d.day] && (
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <img
                          src={cellCrops[d.day]}
                          alt={`Recorte da célula do dia ${d.day}`}
                          className="h-6 w-10 object-cover rounded border border-[#15354A]/40"
                        />
                        <span className="text-[10px] text-[#4D6371]">Recorte real</span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <ShieldCheck className="h-4 w-4 text-teal-700" />
                <span>Guarda apenas a sua escala aprovada.</span>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setStep("upload")}
                  className="rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700"
                >
                  Recomeçar
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() =>
                    startSaveWizard(isHrUser && detectedRows.length > 1 ? "batch" : "single")
                  }
                  className="rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white px-4 py-2 text-xs font-semibold"
                >
                  {saving ? "A verificar..." : "Guardar agenda"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 4: Re-import Diff before applying */}
      {step === "diff" && (
        <div className="bg-white rounded-2xl border border-amber-300 p-4 shadow-sm space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Diferenças detetadas ao reimportar {formatMonthLabelPt(year, month)}
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Já existe uma escala guardada para este mês. Reveja as alterações antes de
              aplicar. <strong>Todas as {preservedPunchesCount} marcações de ponto já efetuadas serão preservadas.</strong>
            </p>
          </div>

          <div className="space-y-2 max-h-80 overflow-auto">
            {reimportDiffs.map((diff) => (
              <div
                key={diff.workDate}
                className="rounded-xl border border-slate-200 p-3 text-xs space-y-1"
              >
                <div className="flex items-center justify-between">
                  <strong>{formatDatePt(diff.workDate)}</strong>
                  {diff.hasExistingPunches && (
                    <span className="rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-semibold">
                      Ponto já marcado (será mantido)
                    </span>
                  )}
                </div>
                <p className="text-slate-500">
                  Antes: {getLegendEntry(diff.previous.shiftCode).name}{" "}
                  {diff.previous.isResource ? "(**)" : ""}
                </p>
                <p className="text-teal-800 font-semibold">
                  Depois: {getLegendEntry(diff.next.shiftCode).name}{" "}
                  {diff.next.isResource ? "(**)" : ""}
                </p>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setStep("review")}
              className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
            >
              Voltar à revisão
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={checkDiffAndSave}
              className="rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 text-xs font-semibold"
            >
              {saving ? "A guardar..." : "Aplicar alterações e preservar pontos"}
            </button>
          </div>
        </div>
      )}

      {/* Day Editor Modal */}
      {editingDay && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl p-5 shadow-xl space-y-4 max-h-[90vh] overflow-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Editar Dia {editingDay.day} ({formatDatePt(editingDay.workDate)})
              </h3>
              <button
                type="button"
                onClick={() => setEditingDayNum(null)}
                className="text-xs text-slate-500 hover:text-slate-800"
              >
                Fechar
              </button>
            </div>

            {editingDay.reviewReason && (
              <p className="text-xs bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-amber-900">
                {editingDay.reviewReason}
              </p>
            )}

            <div>
              <p className="text-xs font-semibold text-slate-700 mb-2">
                Escolher turno pela legenda:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {LEGEND_ENTRIES.map((e) => (
                  <button
                    key={e.code}
                    type="button"
                    onClick={() =>
                      updateDraftDay(editingDay.day, {
                        shiftCode: e.code,
                        dayStatus: e.dayStatus,
                        blocks: e.blocks.map((b) => ({ ...b })),
                        resourceNeedsConfirmation:
                          editingDay.isResource && e.blocks.length === 0,
                        needsReview: false,
                        confirmed: true,
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border"
                    style={{
                      backgroundColor: e.hex,
                      color: e.textHex,
                      borderColor: e.borderHex,
                    }}
                  >
                    {e.name}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={editingDay.isResource}
                onChange={(e) =>
                  updateDraftDay(editingDay.day, {
                    isResource: e.target.checked,
                    resourceNeedsConfirmation:
                      e.target.checked && editingDay.blocks.length === 0,
                  })
                }
              />
              <span>Colaborador de recurso (**)</span>
            </label>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Anotações da folha (ex.: 1, 3)
              </label>
              <input
                type="text"
                value={editingDay.annotations.join(", ")}
                onChange={(e) =>
                  updateDraftDay(editingDay.day, {
                    annotations: e.target.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="Ex.: 1, 3"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={editingDay.confirmed}
                onChange={(e) =>
                  updateDraftDay(editingDay.day, {
                    confirmed: e.target.checked,
                    needsReview: !e.target.checked,
                  })
                }
              />
              <span>Dia confirmado (ativa lembretes se aplicável)</span>
            </label>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setEditingDayNum(null)}
                className="rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 text-xs font-semibold"
              >
                Concluir edição
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Guided Save Wizard Modal — Step 1: Per-employee annotations confirmation */}
      {saveWizard.stage === "annotations" && (() => {
        const currentRowIdx = saveWizard.queueRowIndices[saveWizard.currentQueuePos];
        const targetRow =
          saveWizard.mode === "batch"
            ? detectedRows.find((r) => r.rowIndex === currentRowIdx)
            : {
                rowIndex: selectedRowIndex,
                label: detectedRows[selectedRowIndex]?.label || "A minha escala",
                days: draftDays,
              };
        if (!targetRow) return null;
        const annotatedDays = targetRow.days.filter((d) => hasDayAnnotation(d));
        const isLast = saveWizard.currentQueuePos >= saveWizard.queueRowIndices.length - 1;

        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-4">
            <div className="w-full max-w-xl bg-white rounded-2xl p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-auto">
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <span className="inline-flex items-center rounded-full bg-sky-100 text-sky-900 px-2.5 py-0.5 text-[11px] font-bold mb-1">
                    Informações da folha · Funcionário {saveWizard.currentQueuePos + 1} de{" "}
                    {saveWizard.queueRowIndices.length}
                  </span>
                  <h3 className="text-base font-bold text-[#15354A]">
                    {targetRow.label}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Confirme as informações (**, 1, 3 ou outros caracteres) nos dias assinalados
                    antes de avançar.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSaveWizard({ stage: "closed" })}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Fechar
                </button>
              </div>

              <div className="space-y-3">
                {annotatedDays.map((d) => {
                  const entry = getLegendEntry(d.shiftCode);
                  return (
                    <div
                      key={d.workDate}
                      className="rounded-xl border border-sky-200 bg-sky-50/40 p-3 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="inline-block h-3.5 w-3.5 rounded-full border border-slate-400"
                            style={{ backgroundColor: entry.hex }}
                          />
                          <strong className="text-xs text-[#15354A]">
                            Dia {d.day} ({formatDatePt(d.workDate)})
                          </strong>
                          <span className="rounded-full bg-sky-100 text-sky-900 border border-sky-300 px-2 py-0.5 text-[10px] font-bold">
                            Info: {formatDayInfoLabel(d)}
                          </span>
                        </div>
                        <span className="text-[11px] font-medium text-slate-600">
                          {entry.name} ·{" "}
                          {d.dayStatus === "trabalho"
                            ? formatBlocksPt(d.blocks)
                            : d.dayStatus}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Turno / Horário
                          </label>
                          <select
                            value={d.shiftCode}
                            onChange={(e) => {
                              const nextEntry = getLegendEntry(e.target.value as ShiftCode);
                              const patch: Partial<ParsedDayDraft> = {
                                shiftCode: nextEntry.code,
                                dayStatus: nextEntry.dayStatus,
                                blocks: nextEntry.blocks.map((b) => ({ ...b })),
                                confirmed: true,
                                needsReview: false,
                              };
                              if (saveWizard.mode === "batch") {
                                updateRowDay(targetRow.rowIndex, d.day, patch);
                              } else {
                                updateDraftDay(d.day, patch);
                              }
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          >
                            {LEGEND_ENTRIES.map((le) => (
                              <option key={le.code} value={le.code}>
                                {le.name}
                                {le.blocks.length > 0
                                  ? ` (${formatBlocksPt(le.blocks)})`
                                  : ""}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Informação / Observação guardada
                          </label>
                          <input
                            type="text"
                            value={d.notes ?? formatDayInfoLabel(d)}
                            onChange={(e) => {
                              const patch: Partial<ParsedDayDraft> = {
                                notes: e.target.value,
                              };
                              if (saveWizard.mode === "batch") {
                                updateRowDay(targetRow.rowIndex, d.day, patch);
                              } else {
                                updateDraftDay(d.day, patch);
                              }
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setSaveWizard({ stage: "closed" })}
                    className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700"
                  >
                    Cancelar
                  </button>
                  {saveWizard.currentQueuePos > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSaveWizard({
                          ...saveWizard,
                          currentQueuePos: saveWizard.currentQueuePos - 1,
                        })
                      }
                      className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700"
                    >
                      Anterior
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={confirmCurrentWizardEmployee}
                  className="rounded-xl bg-[#08736B] hover:bg-[#065E57] text-white px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <span>
                    {isLast
                      ? "Confirmar e rever resumo final"
                      : "Guardar e próximo funcionário"}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Guided Save Wizard Modal — Step 2: Final Summary Confirmation of ALL Schedules */}
      {saveWizard.stage === "summary" && (() => {
        const rowsToConfirm =
          saveWizard.mode === "batch"
            ? detectedRows
            : [
                {
                  rowIndex: selectedRowIndex,
                  label: detectedRows[selectedRowIndex]?.label || "A minha escala",
                  days: draftDays,
                },
              ];

        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-4">
            <div className="w-full max-w-2xl bg-white rounded-2xl p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-auto">
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <span className="inline-flex items-center rounded-full bg-[#E7F3EF] text-[#08736B] px-2.5 py-0.5 text-[11px] font-bold mb-1">
                    Confirmação final · {formatMonthLabelPt(year, month)}
                  </span>
                  <h3 className="text-base font-bold text-[#15354A]">
                    Confirmar todos os horários ({rowsToConfirm.length}{" "}
                    {rowsToConfirm.length === 1 ? "colaboradora" : "colaboradoras"})
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Ao confirmar, cada colaboradora receberá a respetiva escala e informações
                    confirmadas na sua Agenda.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSaveWizard({ stage: "closed" })}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Fechar
                </button>
              </div>

              <div className="space-y-2 max-h-80 overflow-auto pr-1">
                {rowsToConfirm.map((r) => {
                  const workCount = r.days.filter((d) => d.dayStatus === "trabalho").length;
                  const restCount = r.days.filter((d) => d.dayStatus === "descanso").length;
                  const vacCount = r.days.filter((d) => d.dayStatus === "ferias").length;
                  const infoDays = r.days.filter((d) => hasDayAnnotation(d));
                  const profId = rowProfileAssignments[r.rowIndex];
                  const prof = hrProfiles.find((p) => p.profileId === profId);

                  return (
                    <div
                      key={r.rowIndex}
                      className="rounded-xl border border-slate-200 p-3 text-xs bg-slate-50/60 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-[#15354A]">{r.label}</strong>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="rounded-full bg-emerald-100 text-emerald-900 px-2 py-0.5 text-[10px] font-semibold">
                            {workCount} trabalho
                          </span>
                          <span className="rounded-full bg-slate-200 text-slate-800 px-2 py-0.5 text-[10px] font-semibold">
                            {restCount} descanso
                          </span>
                          {vacCount > 0 && (
                            <span className="rounded-full bg-purple-100 text-purple-900 px-2 py-0.5 text-[10px] font-semibold">
                              {vacCount} férias
                            </span>
                          )}
                          {saveWizard.mode === "batch" && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                prof?.userId
                                  ? "bg-[#E7F3EF] text-[#08736B]"
                                  : "bg-amber-100 text-amber-900"
                              }`}
                            >
                              {prof?.userId ? "Conta associada ✓" : "Pendente (sem conta)"}
                            </span>
                          )}
                        </div>
                      </div>
                      {infoDays.length > 0 && (
                        <p className="text-[11px] text-sky-900">
                          <strong>Informações confirmadas:</strong>{" "}
                          {infoDays
                            .map((d) => `Dia ${d.day} (${formatDayInfoLabel(d)})`)
                            .join(" · ")}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {sheetNotes && (
                <div className="rounded-xl bg-blue-50 border border-blue-200 p-2.5 text-[11px] text-blue-950">
                  <strong>Notas da folha:</strong> {sheetNotes}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setSaveWizard({ stage: "closed" })}
                  className="rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700"
                >
                  Voltar à revisão
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    if (saveWizard.mode === "batch") {
                      await executeBatchPublish();
                    } else {
                      setSaveWizard({ stage: "closed" });
                      await checkDiffAndSave();
                    }
                  }}
                  className="rounded-xl bg-[#08736B] hover:bg-[#065E57] disabled:opacity-50 text-white px-5 py-2 text-xs font-semibold"
                >
                  {saving
                    ? "A guardar escalas..."
                    : saveWizard.mode === "batch"
                      ? "Confirmar e alimentar agendas"
                      : "Confirmar e guardar agenda"}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
