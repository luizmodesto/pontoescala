import type { ShiftBlock } from "@/db/schema";
import { getLegendEntry, getPlannedMinutesForBlocks, formatBlocksPt } from "./legend";
import { calculateDayWorkedMinutes, type StoredPunch } from "./punches";
import {
  formatDatePt,
  formatMinutesAsDurationPt,
  formatTimeLisbon,
  getTodayLisbon,
} from "./timezone";

export interface ReportDayRow {
  workDate: string;
  datePt: string;
  shiftCode: string;
  shiftName: string;
  dayStatus: string;
  isResource: boolean;
  annotations: string[];
  blocks: ShiftBlock[];
  plannedMinutes: number;
  workedMinutes: number;
  differenceMinutes: number;
  punchState: "completo" | "incompleto" | "sem_ponto" | "nao_aplicavel";
  incompleteReason?: string;
  punches: Array<{
    actionType: string;
    timeLisbon: string;
    corrected: boolean;
    correctionReason: string | null;
  }>;
}

export interface ReportSummary {
  from: string;
  to: string;
  plannedWorkDays: number;
  completePunchDays: number;
  incompletePunchDays: number;
  restDays: number;
  vacationDays: number;
  resourceDays: number;
  totalPlannedMinutes: number;
  totalWorkedMinutes: number;
  differenceMinutes: number;
  rows: ReportDayRow[];
}

export function buildReportSummary(
  from: string,
  to: string,
  days: Array<{
    workDate: string;
    shiftCode: string;
    dayStatus: string;
    blocksJson: ShiftBlock[];
    isResource: boolean;
    annotationsJson: string[];
  }>,
  allPunches: StoredPunch[],
  now: Date = new Date()
): ReportSummary {
  const today = getTodayLisbon(now);
  const punchesByDate = new Map<string, StoredPunch[]>();
  for (const p of allPunches) {
    const arr = punchesByDate.get(p.workDate) ?? [];
    arr.push(p);
    punchesByDate.set(p.workDate, arr);
  }

  let plannedWorkDays = 0;
  let completePunchDays = 0;
  let incompletePunchDays = 0;
  let restDays = 0;
  let vacationDays = 0;
  let resourceDays = 0;
  let totalPlannedMinutes = 0;
  let totalWorkedMinutes = 0;

  const sortedDays = [...days].sort((a, b) => a.workDate.localeCompare(b.workDate));
  const rows: ReportDayRow[] = [];

  for (const d of sortedDays) {
    const dayPunches = punchesByDate.get(d.workDate) ?? [];
    const legend = getLegendEntry(d.shiftCode);
    const plannedMinutes =
      d.dayStatus === "trabalho" ? getPlannedMinutesForBlocks(d.blocksJson ?? []) : 0;

    if (d.dayStatus === "trabalho") plannedWorkDays++;
    if (d.dayStatus === "descanso") restDays++;
    if (d.dayStatus === "ferias") vacationDays++;
    if (d.isResource) resourceDays++;

    const calc = calculateDayWorkedMinutes(d.blocksJson ?? [], dayPunches, d.dayStatus);

    let punchState: ReportDayRow["punchState"] = "nao_aplicavel";
    if (d.dayStatus === "trabalho" || dayPunches.length > 0) {
      if (calc.complete) {
        punchState = "completo";
        completePunchDays++;
      } else if (dayPunches.length > 0 || d.workDate <= today) {
        punchState = "incompleto";
        incompletePunchDays++;
      } else {
        punchState = "sem_ponto";
      }
    }

    totalPlannedMinutes += plannedMinutes;
    // Only add confirmed paired worked minutes (never unclosed punches)
    totalWorkedMinutes += calc.confirmedWorkedMinutes;

    rows.push({
      workDate: d.workDate,
      datePt: formatDatePt(d.workDate),
      shiftCode: d.shiftCode,
      shiftName: legend.name,
      dayStatus: d.dayStatus,
      isResource: d.isResource,
      annotations: d.annotationsJson ?? [],
      blocks: d.blocksJson ?? [],
      plannedMinutes,
      workedMinutes: calc.confirmedWorkedMinutes,
      differenceMinutes: calc.confirmedWorkedMinutes - plannedMinutes,
      punchState,
      incompleteReason: punchState === "incompleto" ? calc.reason : undefined,
      punches: dayPunches
        .sort(
          (a, b) =>
            new Date(a.recordedAtUtc).getTime() - new Date(b.recordedAtUtc).getTime()
        )
        .map((p) => ({
          actionType: p.actionType,
          timeLisbon: formatTimeLisbon(p.recordedAtUtc),
          corrected: Boolean(p.originalRecordedAtUtc),
          correctionReason: p.correctionReason,
        })),
    });
  }

  return {
    from,
    to,
    plannedWorkDays,
    completePunchDays,
    incompletePunchDays,
    restDays,
    vacationDays,
    resourceDays,
    totalPlannedMinutes,
    totalWorkedMinutes,
    differenceMinutes: totalWorkedMinutes - totalPlannedMinutes,
    rows,
  };
}

function escapeCsvCell(value: string): string {
  if (value.includes(";") || value.includes('"') || value.includes("\n")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function generateReportCsv(summary: ReportSummary): string {
  const header = [
    "Data",
    "Estado",
    "Turno",
    "Horário Previsto",
    "Recurso (**)",
    "Anotações",
    "Estado do Ponto",
    "Horas Previstas",
    "Horas Registadas",
    "Diferença",
    "Marcações (Europe/Lisbon)",
    "Observações",
  ];

  const lines = [header.map(escapeCsvCell).join(";")];

  for (const r of summary.rows) {
    const punchesStr = r.punches
      .map((p) => `${p.actionType}:${p.timeLisbon}${p.corrected ? " (corrigido)" : ""}`)
      .join(" | ");

    const cols = [
      r.datePt,
      r.dayStatus,
      r.shiftName,
      formatBlocksPt(r.blocks),
      r.isResource ? "Sim (**)" : "Não",
      r.annotations.join(", "),
      r.punchState,
      formatMinutesAsDurationPt(r.plannedMinutes),
      formatMinutesAsDurationPt(r.workedMinutes),
      formatMinutesAsDurationPt(r.differenceMinutes),
      punchesStr,
      r.incompleteReason ?? "",
    ];
    lines.push(cols.map(escapeCsvCell).join(";"));
  }

  // Summary footer
  lines.push("");
  lines.push(
    [
      "TOTAL",
      `Trabalho: ${summary.plannedWorkDays}d | Completos: ${summary.completePunchDays}d | Incompletos: ${summary.incompletePunchDays}d`,
      `Descanso: ${summary.restDays}d | Férias: ${summary.vacationDays}d`,
      "",
      `Recurso: ${summary.resourceDays}d`,
      "",
      "",
      formatMinutesAsDurationPt(summary.totalPlannedMinutes),
      formatMinutesAsDurationPt(summary.totalWorkedMinutes),
      formatMinutesAsDurationPt(summary.differenceMinutes),
      "",
      "",
    ]
      .map(escapeCsvCell)
      .join(";")
  );

  // UTF-8 BOM for Microsoft Excel compatibility in Portugal
  return "\uFEFF" + lines.join("\r\n");
}
