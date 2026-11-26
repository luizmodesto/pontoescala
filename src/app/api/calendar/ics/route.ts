import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  getMonthScheduleForUser,
  getReminderPreferencesForUser,
} from "@/lib/services";
import { generateIcsCalendar } from "@/lib/reminders";
import { getTodayLisbon } from "@/lib/timezone";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const monthParam = searchParams.get("month");
  let year: number;
  let month: number;

  if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
    [year, month] = monthParam.split("-").map(Number);
  } else {
    const today = getTodayLisbon();
    [year, month] = today.split("-").map(Number);
  }

  const [scheduleData, prefs] = await Promise.all([
    getMonthScheduleForUser(user.id, year, month),
    getReminderPreferencesForUser(user.id),
  ]);

  const ics = generateIcsCalendar(scheduleData.days, prefs.offsetMinutes);
  const ym = `${year}-${String(month).padStart(2, "0")}`;

  return new NextResponse(ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="pontoescala-${ym}.ics"`,
      "Cache-Control": "no-store",
    },
  });
}
