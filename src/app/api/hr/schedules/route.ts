import { NextResponse } from "next/server";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { employeeProfiles, monthlySchedules, scheduleDays } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";

interface PendingScheduleDay {
  workDate: string;
  shiftCode: string;
  dayStatus: "trabalho" | "descanso" | "ferias" | "pendente";
  blocks?: Array<{ start: string; end: string }>;
  isResource?: boolean;
  resourceNeedsConfirmation?: boolean;
  annotations?: string[];
  needsReview?: boolean;
  reviewReason?: string | null;
  confirmed?: boolean;
  notes?: string | null;
}

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }
  if (user.role !== "rh") {
    return NextResponse.json(
      { error: "Acesso reservado à Administração / RH." },
      { status: 403 }
    );
  }

  const url = new URL(req.url);
  const year = Number(url.searchParams.get("year"));
  const month = Number(url.searchParams.get("month"));
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return NextResponse.json({ error: "Ano ou mês inválido." }, { status: 400 });
  }

  const db = await getDb();
  const profiles = await db
    .select()
    .from(employeeProfiles)
    .where(eq(employeeProfiles.active, true))
    .orderBy(asc(employeeProfiles.name));

  const linkedUserIds = profiles
    .map((p) => p.userId)
    .filter((id): id is string => Boolean(id));

  const schedulesByUser = new Map<
    string,
    {
      id: string;
      weekly37hRuleNote: string | null;
      sheetNotes: string | null;
    }
  >();
  const daysByUser = new Map<
    string,
    Array<{
      id: string;
      workDate: string;
      shiftCode: string;
      dayStatus: "trabalho" | "descanso" | "ferias" | "pendente";
      blocksJson: Array<{ start: string; end: string }>;
      isResource: boolean;
      resourceNeedsConfirmation: boolean;
      annotationsJson: string[];
      needsReview: boolean;
      reviewReason: string | null;
      confirmed: boolean;
      notes: string | null;
      absenceType?: string | null;
      pendingRequestType?: string | null;
    }>
  >();

  if (linkedUserIds.length > 0) {
    const monthRows = await db
      .select()
      .from(monthlySchedules)
      .where(
        and(
          inArray(monthlySchedules.userId, linkedUserIds),
          eq(monthlySchedules.year, year),
          eq(monthlySchedules.month, month)
        )
      );

    for (const ms of monthRows) {
      schedulesByUser.set(ms.userId, {
        id: ms.id,
        weekly37hRuleNote: ms.weekly37hRuleNote,
        sheetNotes: ms.sheetNotes,
      });
    }

    const scheduleIds = monthRows.map((m) => m.id);
    if (scheduleIds.length > 0) {
      const dayRows = await db
        .select()
        .from(scheduleDays)
        .where(inArray(scheduleDays.monthlyScheduleId, scheduleIds))
        .orderBy(asc(scheduleDays.workDate));

      for (const d of dayRows) {
        const list = daysByUser.get(d.userId) ?? [];
        list.push({
          id: d.id,
          workDate: d.workDate,
          shiftCode: d.shiftCode,
          dayStatus: d.dayStatus as "trabalho" | "descanso" | "ferias" | "pendente",
          blocksJson: (d.blocksJson ?? []) as Array<{ start: string; end: string }>,
          isResource: d.isResource,
          resourceNeedsConfirmation: d.resourceNeedsConfirmation,
          annotationsJson: (d.annotationsJson ?? []) as string[],
          needsReview: d.needsReview,
          reviewReason: d.reviewReason,
          confirmed: d.confirmed,
          notes: d.notes,
          absenceType: d.absenceType,
          pendingRequestType: d.pendingRequestType,
        });
        daysByUser.set(d.userId, list);
      }
    }
  }

  const ymKey = `${year}-${String(month).padStart(2, "0")}`;
  const collaborators = profiles.map((p) => {
    if (p.userId && daysByUser.has(p.userId)) {
      const sched = schedulesByUser.get(p.userId);
      return {
        id: p.id,
        userId: p.userId,
        name: p.name,
        hasAccount: true,
        weekly37hRuleNote: sched?.weekly37hRuleNote ?? null,
        sheetNotes: sched?.sheetNotes ?? null,
        days: daysByUser.get(p.userId) ?? [],
      };
    }

    const pendingMap = (p.pendingScheduleJson ?? {}) as Record<
      string,
      {
        year: number;
        month: number;
        weekly37hRuleNote?: string | null;
        days: PendingScheduleDay[];
      }
    >;
    const pendingEntry = pendingMap[ymKey];
    const pendingDays = (pendingEntry?.days ?? []).map((d, idx) => ({
      id: `pending-${p.id}-${d.workDate}-${idx}`,
      workDate: d.workDate,
      shiftCode: d.shiftCode,
      dayStatus: d.dayStatus as "trabalho" | "descanso" | "ferias" | "pendente",
      blocksJson: d.blocks ?? [],
      isResource: Boolean(d.isResource),
      resourceNeedsConfirmation: Boolean(d.resourceNeedsConfirmation),
      annotationsJson: d.annotations ?? [],
      needsReview: Boolean(d.needsReview),
      reviewReason: d.reviewReason ?? null,
      confirmed: d.confirmed ?? true,
      notes: d.notes ?? null,
      absenceType: null,
      pendingRequestType: null,
    }));

    return {
      id: p.id,
      userId: p.userId,
      name: p.name,
      hasAccount: Boolean(p.userId),
      weekly37hRuleNote: pendingEntry?.weekly37hRuleNote ?? null,
      sheetNotes: null,
      days: pendingDays,
    };
  });

  return NextResponse.json({
    year,
    month,
    collaborators,
  });
}
