import type { ShiftBlock } from "@/db/schema";
import { buildPlannedActionsForDay, ACTION_LABELS_PT } from "./punches";
import { getLegendEntry, formatBlocksPt } from "./legend";
import { lisbonLocalToUtc, formatDatePt } from "./timezone";

export interface ReminderPrefsConfig {
  enabled: boolean;
  remindClockIn: boolean;
  remindBreakStart: boolean;
  remindBreakEnd: boolean;
  remindClockOut: boolean;
  offsetMinutes: number;
  remindWorkDay: boolean;
  remindRestDay: boolean;
  remindVacationDay: boolean;
  remindResourceDay: boolean;
  dayReminderTime: string;
}

export interface ScheduledReminderEvent {
  workDate: string;
  reminderType: string;
  title: string;
  body: string;
  scheduledAtUtc: Date;
  targetUrl: string;
}

/**
 * Computes all reminder events for a single CONFIRMED schedule day.
 * Unconfirmed days NEVER trigger reminders.
 */
export function buildRemindersForConfirmedDay(
  day: {
    workDate: string;
    shiftCode: string;
    dayStatus: string;
    blocksJson: ShiftBlock[];
    isResource: boolean;
    confirmed: boolean;
  },
  prefs: ReminderPrefsConfig
): ScheduledReminderEvent[] {
  if (!prefs.enabled || !day.confirmed) return [];

  const events: ScheduledReminderEvent[] = [];
  const offsetMs = Math.max(0, prefs.offsetMinutes) * 60 * 1000;

  if (day.dayStatus === "trabalho" && day.blocksJson.length > 0) {
    const actions = buildPlannedActionsForDay(day.workDate, day.blocksJson);
    for (const act of actions) {
      const enabledForAction =
        (act.actionType === "clock_in" && prefs.remindClockIn) ||
        (act.actionType === "break_start" && prefs.remindBreakStart) ||
        (act.actionType === "break_end" && prefs.remindBreakEnd) ||
        (act.actionType === "clock_out" && prefs.remindClockOut);

      if (!enabledForAction) continue;

      const scheduledAtUtc = new Date(act.plannedAtUtc.getTime() - offsetMs);
      events.push({
        workDate: day.workDate,
        reminderType: `punch_${act.actionType}`,
        title: `Lembrete de ponto: ${ACTION_LABELS_PT[act.actionType]}`,
        body: `Hora prevista: ${act.plannedTime} (${formatDatePt(day.workDate)}). Toque para confirmar.`,
        scheduledAtUtc,
        targetUrl: `/hoje?data=${day.workDate}&acao=${act.actionType}`,
      });
    }

    if (prefs.remindWorkDay) {
      events.push({
        workDate: day.workDate,
        reminderType: "day_trabalho",
        title: "Dia de trabalho na escala",
        body: `${formatDatePt(day.workDate)}: ${getLegendEntry(day.shiftCode).name} (${formatBlocksPt(day.blocksJson)}).`,
        scheduledAtUtc: lisbonLocalToUtc(day.workDate, prefs.dayReminderTime),
        targetUrl: `/hoje?data=${day.workDate}`,
      });
    }
  }

  if (day.dayStatus === "descanso" && prefs.remindRestDay) {
    events.push({
      workDate: day.workDate,
      reminderType: "day_descanso",
      title: "Dia de descanso",
      body: `${formatDatePt(day.workDate)} está marcado como descanso na sua escala.`,
      scheduledAtUtc: lisbonLocalToUtc(day.workDate, prefs.dayReminderTime),
      targetUrl: `/agenda?data=${day.workDate}`,
    });
  }

  if (day.dayStatus === "ferias" && prefs.remindVacationDay) {
    events.push({
      workDate: day.workDate,
      reminderType: "day_ferias",
      title: "Dia de férias",
      body: `${formatDatePt(day.workDate)} está marcado como férias na sua escala.`,
      scheduledAtUtc: lisbonLocalToUtc(day.workDate, prefs.dayReminderTime),
      targetUrl: `/agenda?data=${day.workDate}`,
    });
  }

  if (day.isResource && prefs.remindResourceDay) {
    events.push({
      workDate: day.workDate,
      reminderType: "day_recurso",
      title: "Indicação de colaborador de recurso (**)",
      body: `${formatDatePt(day.workDate)} tem indicação de recurso (**). Verifique o horário na app.`,
      scheduledAtUtc: lisbonLocalToUtc(day.workDate, prefs.dayReminderTime),
      targetUrl: `/hoje?data=${day.workDate}`,
    });
  }

  return events;
}

function formatIcsUtc(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function escapeIcsText(str: string): string {
  return str
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/**
 * Exports confirmed schedule days and planned punch reminders as an RFC 5545 .ics calendar.
 */
export function generateIcsCalendar(
  days: Array<{
    workDate: string;
    shiftCode: string;
    dayStatus: string;
    blocksJson: ShiftBlock[];
    isResource: boolean;
    confirmed: boolean;
    notes?: string | null;
  }>,
  offsetMinutes = 5
): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Ponto Escala//Escala e Lembretes//PT",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Ponto Escala",
    "X-WR-TIMEZONE:Europe/Lisbon",
  ];

  const dtStamp = formatIcsUtc(new Date());

  for (const day of days) {
    if (!day.confirmed) continue;
    const legend = getLegendEntry(day.shiftCode);

    if (day.dayStatus === "trabalho" && day.blocksJson.length > 0) {
      day.blocksJson.forEach((blk, idx) => {
        const startUtc = lisbonLocalToUtc(day.workDate, blk.start);
        const endUtc = lisbonLocalToUtc(day.workDate, blk.end);
        const uid = `pontoescala-${day.workDate}-b${idx + 1}@pontoescala.local`;
        const summary = `Turno ${legend.name} (Bloco ${idx + 1})${day.isResource ? " [**]" : ""}`;
        const desc = `Horário previsto: ${blk.start}–${blk.end} (Europe/Lisbon).${day.isResource ? " Colaborador de recurso (**)." : ""}`;

        lines.push(
          "BEGIN:VEVENT",
          `UID:${uid}`,
          `DTSTAMP:${dtStamp}`,
          `DTSTART:${formatIcsUtc(startUtc)}`,
          `DTEND:${formatIcsUtc(endUtc)}`,
          `SUMMARY:${escapeIcsText(summary)}`,
          `DESCRIPTION:${escapeIcsText(desc)}`,
          "BEGIN:VALARM",
          `TRIGGER:-PT${Math.max(1, offsetMinutes)}M`,
          "ACTION:DISPLAY",
          `DESCRIPTION:${escapeIcsText(`Lembrete: ${idx === 0 ? "Entrada" : "Retorno"} às ${blk.start}`)}`,
          "END:VALARM",
          "END:VEVENT"
        );
      });
    } else if (day.dayStatus === "descanso" || day.dayStatus === "ferias" || day.isResource) {
      const ymd = day.workDate.replace(/-/g, "");
      const summary =
        day.dayStatus === "ferias"
          ? "Férias"
          : day.dayStatus === "descanso"
            ? `Descanso${day.isResource ? " — Recurso (**)" : ""}`
            : "Colaborador de recurso (**)";
      lines.push(
        "BEGIN:VEVENT",
        `UID:pontoescala-${day.workDate}-day@pontoescala.local`,
        `DTSTAMP:${dtStamp}`,
        `DTSTART;VALUE=DATE:${ymd}`,
        `SUMMARY:${escapeIcsText(summary)}`,
        `DESCRIPTION:${escapeIcsText(legend.description)}`,
        "END:VEVENT"
      );
    }
  }

  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

export function isWebPushConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY &&
      process.env.VAPID_PRIVATE_KEY &&
      process.env.VAPID_SUBJECT
  );
}
