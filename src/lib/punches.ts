import type { ShiftBlock } from "@/db/schema";
import { lisbonLocalToUtc, getTodayLisbon } from "./timezone";

export type PunchActionType =
  | "clock_in"
  | "break_start"
  | "break_end"
  | "clock_out"
  | "extra_break_start"
  | "extra_break_end";

export const ACTION_LABELS_PT: Record<PunchActionType, string> = {
  clock_in: "Entrada",
  break_start: "Início do almoço / intervalo",
  break_end: "Retorno",
  clock_out: "Saída",
  extra_break_start: "Início de pausa adicional",
  extra_break_end: "Fim de pausa adicional",
};

export interface PlannedAction {
  actionType: PunchActionType;
  sequence: number;
  label: string;
  plannedTime: string; // HH:mm in Europe/Lisbon
  plannedAtUtc: Date;
}

export interface StoredPunch {
  id: string;
  workDate: string;
  actionType: string;
  sequence: number;
  plannedTime: string | null;
  plannedAtUtc: Date | string | null;
  recordedAtUtc: Date | string;
  originalRecordedAtUtc: Date | string | null;
  correctionReason: string | null;
}

/**
 * Generates the expected punch actions for a work day from its shift blocks.
 * - 2-block shift (e.g. 08:30-12:30 e 14:00-17:30): Entrada, Início do almoço/intervalo, Retorno, Saída
 * - 1-block shift: Entrada, Saída
 */
export function buildPlannedActionsForDay(
  workDate: string,
  blocks: ShiftBlock[]
): PlannedAction[] {
  if (!blocks || blocks.length === 0) return [];

  if (blocks.length === 1) {
    const b = blocks[0];
    return [
      {
        actionType: "clock_in",
        sequence: 1,
        label: ACTION_LABELS_PT.clock_in,
        plannedTime: b.start,
        plannedAtUtc: lisbonLocalToUtc(workDate, b.start),
      },
      {
        actionType: "clock_out",
        sequence: 1,
        label: ACTION_LABELS_PT.clock_out,
        plannedTime: b.end,
        plannedAtUtc: lisbonLocalToUtc(workDate, b.end),
      },
    ];
  }

  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  return [
    {
      actionType: "clock_in",
      sequence: 1,
      label: ACTION_LABELS_PT.clock_in,
      plannedTime: first.start,
      plannedAtUtc: lisbonLocalToUtc(workDate, first.start),
    },
    {
      actionType: "break_start",
      sequence: 1,
      label: ACTION_LABELS_PT.break_start,
      plannedTime: first.end,
      plannedAtUtc: lisbonLocalToUtc(workDate, first.end),
    },
    {
      actionType: "break_end",
      sequence: 1,
      label: ACTION_LABELS_PT.break_end,
      plannedTime: last.start,
      plannedAtUtc: lisbonLocalToUtc(workDate, last.start),
    },
    {
      actionType: "clock_out",
      sequence: 1,
      label: ACTION_LABELS_PT.clock_out,
      plannedTime: last.end,
      plannedAtUtc: lisbonLocalToUtc(workDate, last.end),
    },
  ];
}

export interface EvaluatedAction {
  planned: PlannedAction;
  punch: StoredPunch | null;
  status: "confirmado" | "em_falta" | "proximo" | "pendente";
}

export function evaluateDayActions(
  workDate: string,
  blocks: ShiftBlock[],
  punches: StoredPunch[],
  now: Date = new Date()
): EvaluatedAction[] {
  const plannedList = buildPlannedActionsForDay(workDate, blocks);
  const punchMap = new Map(
    punches.map((p) => [`${p.actionType}:${p.sequence}`, p])
  );

  let foundNext = false;
  return plannedList.map((planned) => {
    const key = `${planned.actionType}:${planned.sequence}`;
    const punch = punchMap.get(key) ?? null;
    if (punch) {
      return { planned, punch, status: "confirmado" as const };
    }
    if (now.getTime() > planned.plannedAtUtc.getTime()) {
      return { planned, punch: null, status: "em_falta" as const };
    }
    if (!foundNext) {
      foundNext = true;
      return { planned, punch: null, status: "proximo" as const };
    }
    return { planned, punch: null, status: "pendente" as const };
  });
}

export interface DayWorkedCalculation {
  complete: boolean;
  incomplete: boolean;
  confirmedWorkedMinutes: number;
  breakMinutes: number;
  extraPauseMinutes: number;
  missingActions: PunchActionType[];
  reason?: string;
}

/**
 * Computes worked hours strictly from valid paired work blocks:
 * - 2-block shift: (clock_in -> break_start) + (break_end -> clock_out), excluding lunch break
 * - 1-block shift: (clock_in -> clock_out)
 * - Subtracts valid paired extra pauses (extra_break_start -> extra_break_end)
 * - Flags incomplete days so unpaired punches are NEVER counted as confirmed worked hours!
 */
export function calculateDayWorkedMinutes(
  blocks: ShiftBlock[],
  punches: StoredPunch[],
  dayStatus: string
): DayWorkedCalculation {
  if (dayStatus !== "trabalho" && punches.length === 0) {
    return {
      complete: false,
      incomplete: false,
      confirmedWorkedMinutes: 0,
      breakMinutes: 0,
      extraPauseMinutes: 0,
      missingActions: [],
    };
  }

  const getTimeMs = (type: PunchActionType, seq = 1): number | null => {
    const p = punches.find((x) => x.actionType === type && x.sequence === seq);
    if (!p) return null;
    return new Date(p.recordedAtUtc).getTime();
  };

  // Compute extra pause pairs
  let extraPauseMinutes = 0;
  let hasOpenExtraPause = false;
  const extraStarts = punches
    .filter((p) => p.actionType === "extra_break_start")
    .sort((a, b) => a.sequence - b.sequence);
  for (const st of extraStarts) {
    const end = punches.find(
      (p) => p.actionType === "extra_break_end" && p.sequence === st.sequence
    );
    if (!end) {
      hasOpenExtraPause = true;
    } else {
      const diff =
        (new Date(end.recordedAtUtc).getTime() -
          new Date(st.recordedAtUtc).getTime()) /
        60000;
      if (diff > 0) extraPauseMinutes += diff;
    }
  }

  const isSplitShift = blocks.length >= 2;
  const clockIn = getTimeMs("clock_in");
  const breakStart = getTimeMs("break_start");
  const breakEnd = getTimeMs("break_end");
  const clockOut = getTimeMs("clock_out");

  if (isSplitShift) {
    const missing: PunchActionType[] = [];
    if (clockIn === null) missing.push("clock_in");
    if (breakStart === null) missing.push("break_start");
    if (breakEnd === null) missing.push("break_end");
    if (clockOut === null) missing.push("clock_out");

    let confirmedWorkedMinutes = 0;
    let validPairs = 0;

    if (clockIn !== null && breakStart !== null && breakStart >= clockIn) {
      confirmedWorkedMinutes += (breakStart - clockIn) / 60000;
      validPairs++;
    }
    if (breakEnd !== null && clockOut !== null && clockOut >= breakEnd) {
      confirmedWorkedMinutes += (clockOut - breakEnd) / 60000;
      validPairs++;
    }

    const breakMinutes =
      breakStart !== null && breakEnd !== null && breakEnd >= breakStart
        ? (breakEnd - breakStart) / 60000
        : 0;

    const complete = missing.length === 0 && validPairs === 2 && !hasOpenExtraPause;
    const incomplete =
      !complete && (punches.length > 0 || dayStatus === "trabalho");

    return {
      complete,
      incomplete,
      confirmedWorkedMinutes: Math.max(
        0,
        Math.round(confirmedWorkedMinutes - extraPauseMinutes)
      ),
      breakMinutes: Math.round(breakMinutes),
      extraPauseMinutes: Math.round(extraPauseMinutes),
      missingActions: missing,
      reason: hasOpenExtraPause
        ? "Pausa adicional sem hora de fim."
        : missing.length > 0
          ? `Faltam marcações: ${missing.map((m) => ACTION_LABELS_PT[m]).join(", ")}.`
          : validPairs < 2
            ? "Ordem horária inválida entre entrada, intervalo e saída."
            : undefined,
    };
  }

  // Single-block shift (or ad-hoc punches on a non-split day)
  const missing: PunchActionType[] = [];
  if (clockIn === null) missing.push("clock_in");
  if (clockOut === null) missing.push("clock_out");

  let confirmedWorkedMinutes = 0;
  let valid = false;
  if (clockIn !== null && clockOut !== null && clockOut >= clockIn) {
    confirmedWorkedMinutes = (clockOut - clockIn) / 60000;
    valid = true;
  }

  const complete = missing.length === 0 && valid && !hasOpenExtraPause;
  const incomplete = !complete && (punches.length > 0 || dayStatus === "trabalho");

  return {
    complete,
    incomplete,
    confirmedWorkedMinutes: Math.max(
      0,
      Math.round(confirmedWorkedMinutes - extraPauseMinutes)
    ),
    breakMinutes: 0,
    extraPauseMinutes: Math.round(extraPauseMinutes),
    missingActions: missing,
    reason: hasOpenExtraPause
      ? "Pausa adicional sem hora de fim."
      : missing.length > 0
        ? `Faltam marcações: ${missing.map((m) => ACTION_LABELS_PT[m]).join(", ")}.`
        : !valid
          ? "Hora de saída anterior à entrada."
          : undefined,
  };
}

export function isPastDateLisbon(workDate: string, now: Date = new Date()): boolean {
  return workDate < getTodayLisbon(now);
}
