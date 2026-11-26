export const LISBON_TZ = "Europe/Lisbon";

export const MONTH_NAMES_PT = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
] as const;

export const WEEKDAY_SHORT_PT = [
  "Dom",
  "2ªF",
  "3ªF",
  "4ªF",
  "5ªF",
  "6ªF",
  "Sáb",
] as const;

/**
 * Extracts Europe/Lisbon calendar components for a UTC Date.
 */
export function getLisbonParts(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: LISBON_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = Number(part.value);
    }
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour === 24 ? 0 : map.hour,
    minute: map.minute,
    second: map.second,
  };
}

/**
 * Returns YYYY-MM-DD in Europe/Lisbon for the given UTC Date (default now).
 */
export function getTodayLisbon(now: Date = new Date()): string {
  const p = getLisbonParts(now);
  return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/**
 * Returns HH:mm in Europe/Lisbon for a UTC Date.
 */
export function formatTimeLisbon(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const p = getLisbonParts(d);
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

/**
 * Formats YYYY-MM-DD as DD/MM/YYYY (Portuguese format).
 */
export function formatDatePt(workDate: string): string {
  const [y, m, d] = workDate.split("-");
  if (!y || !m || !d) return workDate;
  return `${d}/${m}/${y}`;
}

/**
 * Formats YYYY-MM-DD as e.g. "Quinta-feira, 26 de novembro de 2026".
 */
export function formatDateLongPt(workDate: string): string {
  const utcMidday = new Date(`${workDate}T12:00:00Z`);
  return new Intl.DateTimeFormat("pt-PT", {
    timeZone: LISBON_TZ,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(utcMidday);
}

/**
 * Converts a local date (YYYY-MM-DD) and local time (HH:mm) in Europe/Lisbon
 * into the exact UTC Date, correctly handling WET (UTC+0) and WEST (UTC+1) DST transitions.
 */
export function lisbonLocalToUtc(workDate: string, timeHm: string): Date {
  const [yearStr, monthStr, dayStr] = workDate.split("-");
  const [hourStr, minStr] = timeHm.split(":");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const hour = Number(hourStr);
  const minute = Number(minStr);

  // Initial guess: treat local time as UTC
  const targetLocalAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = new Date(targetLocalAsUtcMs);

  // Two-pass fixed-point iteration handles DST offset cleanly
  for (let i = 0; i < 3; i++) {
    const p = getLisbonParts(guess);
    const renderedLocalAsUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0, 0);
    const diffMs = targetLocalAsUtcMs - renderedLocalAsUtcMs;
    if (diffMs === 0) break;
    guess = new Date(guess.getTime() + diffMs);
  }

  return guess;
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function buildWorkDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function getWeekdayIndex(workDate: string): number {
  const [y, m, d] = workDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
}

export function getWeekdayShortPt(workDate: string): string {
  return WEEKDAY_SHORT_PT[getWeekdayIndex(workDate)];
}

export function formatMonthLabelPt(year: number, month: number): string {
  const name = MONTH_NAMES_PT[month - 1] ?? `Mês ${month}`;
  return `${name} ${year}`;
}

export function parseTimeToMinutes(timeHm: string): number {
  const [h, m] = timeHm.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

export function formatMinutesAsDurationPt(totalMinutes: number): string {
  const sign = totalMinutes < 0 ? "-" : "";
  const abs = Math.abs(Math.round(totalMinutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${h}h${String(m).padStart(2, "0")}`;
}
