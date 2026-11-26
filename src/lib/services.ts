import { and, eq, gte, lte, asc } from "drizzle-orm";
import webpush from "web-push";
import { getDb } from "@/db";
import {
  monthlySchedules,
  scheduleDays,
  timePunches,
  reminderPreferences,
  pushSubscriptions,
  reminderDeliveries,
  type ShiftBlock,
} from "@/db/schema";
import {
  buildWorkDate,
  formatMonthLabelPt,
  getDaysInMonth,
  getTodayLisbon,
  lisbonLocalToUtc,
} from "./timezone";
import {
  computeScheduleDiff,
  type DayDiffItem,
} from "./schedule-parser";
import {
  evaluateDayActions,
  type PunchActionType,
  type StoredPunch,
} from "./punches";
import { buildReportSummary, type ReportSummary } from "./reports";
import {
  buildRemindersForConfirmedDay,
  isWebPushConfigured,
  type ReminderPrefsConfig,
} from "./reminders";

export interface SaveMonthDayInput {
  workDate: string;
  shiftCode: string;
  dayStatus: "trabalho" | "descanso" | "ferias" | "pendente";
  blocks: ShiftBlock[];
  isResource: boolean;
  resourceNeedsConfirmation: boolean;
  annotations: string[];
  needsReview: boolean;
  reviewReason?: string | null;
  confirmed: boolean;
  notes?: string | null;
}

export interface SaveMonthScheduleInput {
  year: number;
  month: number;
  sheetNotes?: string | null;
  weekly37hRuleNote?: string | null;
  weekly37hRuleConfirmed?: boolean;
  weekly37hAdjustmentMinutes?: number;
  days: SaveMonthDayInput[];
}

export async function getMonthScheduleForUser(
  userId: string,
  year: number,
  month: number
) {
  const db = await getDb();
  const [schedule] = await db
    .select()
    .from(monthlySchedules)
    .where(
      and(
        eq(monthlySchedules.userId, userId),
        eq(monthlySchedules.year, year),
        eq(monthlySchedules.month, month)
      )
    )
    .limit(1);

  const from = buildWorkDate(year, month, 1);
  const to = buildWorkDate(year, month, getDaysInMonth(year, month));

  const days = await db
    .select()
    .from(scheduleDays)
    .where(
      and(
        eq(scheduleDays.userId, userId),
        gte(scheduleDays.workDate, from),
        lte(scheduleDays.workDate, to)
      )
    )
    .orderBy(asc(scheduleDays.workDate));

  const punches = await db
    .select()
    .from(timePunches)
    .where(
      and(
        eq(timePunches.userId, userId),
        gte(timePunches.workDate, from),
        lte(timePunches.workDate, to)
      )
    )
    .orderBy(asc(timePunches.recordedAtUtc));

  return { schedule: schedule ?? null, days, punches };
}

export async function previewReimportDiffForUser(
  userId: string,
  year: number,
  month: number,
  incomingDays: SaveMonthDayInput[]
): Promise<{
  alreadyExists: boolean;
  diffs: DayDiffItem[];
  preservedPunchesCount: number;
}> {
  const existing = await getMonthScheduleForUser(userId, year, month);
  if (!existing.schedule && existing.days.length === 0) {
    return { alreadyExists: false, diffs: [], preservedPunchesCount: 0 };
  }
  const datesWithPunches = new Set(existing.punches.map((p) => p.workDate));
  const diffs = computeScheduleDiff(existing.days, incomingDays, datesWithPunches);
  return {
    alreadyExists: true,
    diffs,
    preservedPunchesCount: existing.punches.length,
  };
}

/**
 * Saves ONLY the authenticated user's approved monthly schedule.
 * Preserves all existing time_punches on re-import!
 */
export async function saveMonthScheduleForUser(
  userId: string,
  input: SaveMonthScheduleInput
) {
  const db = await getDb();
  const label = formatMonthLabelPt(input.year, input.month);
  const now = new Date();

  const [existing] = await db
    .select()
    .from(monthlySchedules)
    .where(
      and(
        eq(monthlySchedules.userId, userId),
        eq(monthlySchedules.year, input.year),
        eq(monthlySchedules.month, input.month)
      )
    )
    .limit(1);

  let scheduleId: string;
  if (existing) {
    scheduleId = existing.id;
    await db
      .update(monthlySchedules)
      .set({
        label,
        sheetNotes: input.sheetNotes ?? null,
        weekly37hRuleNote: input.weekly37hRuleNote ?? null,
        weekly37hRuleConfirmed: Boolean(input.weekly37hRuleConfirmed),
        weekly37hAdjustmentMinutes: input.weekly37hAdjustmentMinutes ?? 0,
        updatedAt: now,
      })
      .where(
        and(eq(monthlySchedules.id, existing.id), eq(monthlySchedules.userId, userId))
      );
  } else {
    const [created] = await db
      .insert(monthlySchedules)
      .values({
        userId,
        year: input.year,
        month: input.month,
        label,
        sheetNotes: input.sheetNotes ?? null,
        weekly37hRuleNote: input.weekly37hRuleNote ?? null,
        weekly37hRuleConfirmed: Boolean(input.weekly37hRuleConfirmed),
        weekly37hAdjustmentMinutes: input.weekly37hAdjustmentMinutes ?? 0,
      })
      .returning({ id: monthlySchedules.id });
    scheduleId = created.id;
  }

  for (const day of input.days) {
    const [existingDay] = await db
      .select({ id: scheduleDays.id })
      .from(scheduleDays)
      .where(
        and(
          eq(scheduleDays.userId, userId),
          eq(scheduleDays.workDate, day.workDate)
        )
      )
      .limit(1);

    if (existingDay) {
      await db
        .update(scheduleDays)
        .set({
          monthlyScheduleId: scheduleId,
          shiftCode: day.shiftCode,
          dayStatus: day.dayStatus,
          blocksJson: day.blocks,
          isResource: day.isResource,
          resourceNeedsConfirmation: day.resourceNeedsConfirmation,
          annotationsJson: day.annotations,
          needsReview: day.needsReview,
          reviewReason: day.reviewReason ?? null,
          confirmed: day.confirmed,
          notes: day.notes ?? null,
          updatedAt: now,
        })
        .where(
          and(eq(scheduleDays.id, existingDay.id), eq(scheduleDays.userId, userId))
        );
    } else {
      await db.insert(scheduleDays).values({
        userId,
        monthlyScheduleId: scheduleId,
        workDate: day.workDate,
        shiftCode: day.shiftCode,
        dayStatus: day.dayStatus,
        blocksJson: day.blocks,
        isResource: day.isResource,
        resourceNeedsConfirmation: day.resourceNeedsConfirmation,
        annotationsJson: day.annotations,
        needsReview: day.needsReview,
        reviewReason: day.reviewReason ?? null,
        confirmed: day.confirmed,
        notes: day.notes ?? null,
      });
    }
  }

  return getMonthScheduleForUser(userId, input.year, input.month);
}

export async function updateSingleScheduleDayForUser(
  userId: string,
  workDate: string,
  patch: Partial<SaveMonthDayInput>
) {
  const db = await getDb();
  const [existing] = await db
    .select()
    .from(scheduleDays)
    .where(
      and(eq(scheduleDays.userId, userId), eq(scheduleDays.workDate, workDate))
    )
    .limit(1);

  if (!existing) {
    // Ensure a monthly schedule exists for that date
    const [yearStr, monthStr] = workDate.split("-");
    const year = Number(yearStr);
    const month = Number(monthStr);
    const label = formatMonthLabelPt(year, month);
    const [sched] = await db
      .select()
      .from(monthlySchedules)
      .where(
        and(
          eq(monthlySchedules.userId, userId),
          eq(monthlySchedules.year, year),
          eq(monthlySchedules.month, month)
        )
      )
      .limit(1);

    let scheduleId = sched?.id;
    if (!scheduleId) {
      const [createdSched] = await db
        .insert(monthlySchedules)
        .values({ userId, year, month, label })
        .returning({ id: monthlySchedules.id });
      scheduleId = createdSched.id;
    }

    const [createdDay] = await db
      .insert(scheduleDays)
      .values({
        userId,
        monthlyScheduleId: scheduleId,
        workDate,
        shiftCode: patch.shiftCode ?? "descanso",
        dayStatus: patch.dayStatus ?? "descanso",
        blocksJson: patch.blocks ?? [],
        isResource: patch.isResource ?? false,
        resourceNeedsConfirmation: patch.resourceNeedsConfirmation ?? false,
        annotationsJson: patch.annotations ?? [],
        needsReview: patch.needsReview ?? false,
        reviewReason: patch.reviewReason ?? null,
        confirmed: patch.confirmed ?? true,
        notes: patch.notes ?? null,
      })
      .returning();
    return createdDay;
  }

  const [updated] = await db
    .update(scheduleDays)
    .set({
      shiftCode: patch.shiftCode ?? existing.shiftCode,
      dayStatus: patch.dayStatus ?? existing.dayStatus,
      blocksJson: patch.blocks ?? existing.blocksJson,
      isResource: patch.isResource ?? existing.isResource,
      resourceNeedsConfirmation:
        patch.resourceNeedsConfirmation ?? existing.resourceNeedsConfirmation,
      annotationsJson: patch.annotations ?? existing.annotationsJson,
      needsReview: patch.needsReview ?? existing.needsReview,
      reviewReason:
        patch.reviewReason !== undefined ? patch.reviewReason : existing.reviewReason,
      confirmed: patch.confirmed ?? existing.confirmed,
      notes: patch.notes !== undefined ? patch.notes : existing.notes,
      updatedAt: new Date(),
    })
    .where(and(eq(scheduleDays.id, existing.id), eq(scheduleDays.userId, userId)))
    .returning();

  return updated;
}

export async function getDaySnapshotForUser(
  userId: string,
  workDate: string,
  now: Date = new Date()
) {
  const db = await getDb();
  const [day] = await db
    .select()
    .from(scheduleDays)
    .where(
      and(eq(scheduleDays.userId, userId), eq(scheduleDays.workDate, workDate))
    )
    .limit(1);

  const punches = await db
    .select()
    .from(timePunches)
    .where(
      and(eq(timePunches.userId, userId), eq(timePunches.workDate, workDate))
    )
    .orderBy(asc(timePunches.recordedAtUtc));

  const prefs = await getReminderPreferencesForUser(userId);
  const actions = evaluateDayActions(
    workDate,
    day?.blocksJson ?? [],
    punches as StoredPunch[],
    now
  );

  return {
    workDate,
    day: day ?? null,
    punches,
    actions,
    extraBreaksEnabled: prefs.extraBreaksEnabled,
  };
}

/**
 * Records a time punch idempotently.
 * Double-tap or repeated confirmation for the same (userId, workDate, actionType, sequence)
 * returns the existing punch without creating a duplicate.
 */
export async function recordPunchForUser(
  userId: string,
  input: {
    workDate: string;
    actionType: PunchActionType;
    sequence?: number;
    plannedTime?: string | null;
    recordedAtUtc?: Date;
    idempotencyKey?: string;
  }
) {
  const db = await getDb();
  const sequence = input.sequence ?? 1;
  const recordedAt = input.recordedAtUtc ?? new Date();
  const plannedAtUtc = input.plannedTime
    ? lisbonLocalToUtc(input.workDate, input.plannedTime)
    : null;

  const inserted = await db
    .insert(timePunches)
    .values({
      userId,
      workDate: input.workDate,
      actionType: input.actionType,
      sequence,
      plannedTime: input.plannedTime ?? null,
      plannedAtUtc,
      recordedAtUtc: recordedAt,
      idempotencyKey: input.idempotencyKey ?? null,
    })
    .onConflictDoNothing({
      target: [
        timePunches.userId,
        timePunches.workDate,
        timePunches.actionType,
        timePunches.sequence,
      ],
    })
    .returning();

  if (inserted.length > 0) {
    return { punch: inserted[0], duplicate: false };
  }

  const [existing] = await db
    .select()
    .from(timePunches)
    .where(
      and(
        eq(timePunches.userId, userId),
        eq(timePunches.workDate, input.workDate),
        eq(timePunches.actionType, input.actionType),
        eq(timePunches.sequence, sequence)
      )
    )
    .limit(1);

  return { punch: existing, duplicate: true };
}

/**
 * Corrects a punch while strictly preserving originalRecordedAtUtc and storing correctionReason.
 * Enforces ownership: only the owner userId can correct their own punch.
 */
export async function correctPunchForUser(
  userId: string,
  punchId: string,
  newTimeHm: string,
  reason: string
) {
  const db = await getDb();
  const [existing] = await db
    .select()
    .from(timePunches)
    .where(and(eq(timePunches.id, punchId), eq(timePunches.userId, userId)))
    .limit(1);

  if (!existing) {
    return null;
  }

  const newRecordedAtUtc = lisbonLocalToUtc(existing.workDate, newTimeHm);
  const originalRecordedAtUtc =
    existing.originalRecordedAtUtc ?? existing.recordedAtUtc;

  const [updated] = await db
    .update(timePunches)
    .set({
      recordedAtUtc: newRecordedAtUtc,
      originalRecordedAtUtc,
      correctionReason: reason.trim(),
      updatedAt: new Date(),
    })
    .where(and(eq(timePunches.id, punchId), eq(timePunches.userId, userId)))
    .returning();

  return updated;
}

export async function getReportForUser(
  userId: string,
  from: string,
  to: string,
  now: Date = new Date()
): Promise<ReportSummary> {
  const db = await getDb();
  const days = await db
    .select()
    .from(scheduleDays)
    .where(
      and(
        eq(scheduleDays.userId, userId),
        gte(scheduleDays.workDate, from),
        lte(scheduleDays.workDate, to)
      )
    )
    .orderBy(asc(scheduleDays.workDate));

  const punches = await db
    .select()
    .from(timePunches)
    .where(
      and(
        eq(timePunches.userId, userId),
        gte(timePunches.workDate, from),
        lte(timePunches.workDate, to)
      )
    )
    .orderBy(asc(timePunches.recordedAtUtc));

  return buildReportSummary(from, to, days, punches as StoredPunch[], now);
}

export async function getReminderPreferencesForUser(userId: string) {
  const db = await getDb();
  const [prefs] = await db
    .select()
    .from(reminderPreferences)
    .where(eq(reminderPreferences.userId, userId))
    .limit(1);

  if (prefs) return prefs;

  const [created] = await db
    .insert(reminderPreferences)
    .values({ userId })
    .onConflictDoNothing()
    .returning();

  if (created) return created;

  const [refetched] = await db
    .select()
    .from(reminderPreferences)
    .where(eq(reminderPreferences.userId, userId))
    .limit(1);
  return refetched;
}

export async function updateReminderPreferencesForUser(
  userId: string,
  patch: Partial<ReminderPrefsConfig & { extraBreaksEnabled: boolean }>
) {
  const db = await getDb();
  await getReminderPreferencesForUser(userId);
  const [updated] = await db
    .update(reminderPreferences)
    .set({
      ...patch,
      updatedAt: new Date(),
    })
    .where(eq(reminderPreferences.userId, userId))
    .returning();
  return updated;
}

export async function savePushSubscriptionForUser(
  userId: string,
  sub: { endpoint: string; p256dh: string; auth: string; userAgent?: string }
) {
  const db = await getDb();
  await db
    .insert(pushSubscriptions)
    .values({
      userId,
      endpoint: sub.endpoint,
      p256dh: sub.p256dh,
      auth: sub.auth,
      userAgent: sub.userAgent ?? null,
    })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: {
        userId,
        p256dh: sub.p256dh,
        auth: sub.auth,
        userAgent: sub.userAgent ?? null,
      },
    });
}

export async function deletePushSubscriptionForUser(
  userId: string,
  endpoint: string
) {
  const db = await getDb();
  await db
    .delete(pushSubscriptions)
    .where(
      and(
        eq(pushSubscriptions.userId, userId),
        eq(pushSubscriptions.endpoint, endpoint)
      )
    );
}

export async function listPushSubscriptionsForUser(userId: string) {
  const db = await getDb();
  return db
    .select()
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));
}

function configureWebPush() {
  if (!isWebPushConfigured()) return false;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT!,
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!
  );
  return true;
}

export async function sendTestPushToUser(userId: string) {
  if (!configureWebPush()) {
    return {
      ok: false,
      reason: "VAPID_NOT_CONFIGURED",
      sent: 0,
    };
  }
  const subs = await listPushSubscriptionsForUser(userId);
  if (subs.length === 0) {
    return {
      ok: false,
      reason: "NO_SUBSCRIPTIONS",
      sent: 0,
    };
  }

  let sent = 0;
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        JSON.stringify({
          title: "Ponto Escala — Notificação de teste",
          body: "Os lembretes de ponto estão ativos neste dispositivo.",
          url: "/hoje",
        })
      );
      sent++;
    } catch (err: unknown) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await deletePushSubscriptionForUser(userId, sub.endpoint);
      }
    }
  }
  return { ok: sent > 0, sent };
}

/**
 * Dispatches due reminders across all users with deduplication via reminder_deliveries.
 * Safe against retries / overlapping cron runs.
 */
export async function dispatchDueReminders(
  now: Date = new Date(),
  windowMinutes = 10
) {
  const db = await getDb();
  const pushReady = configureWebPush();
  const todayStr = getTodayLisbon(now);

  // Fetch confirmed schedule days for today (in Europe/Lisbon)
  const confirmedDays = await db
    .select()
    .from(scheduleDays)
    .where(
      and(eq(scheduleDays.workDate, todayStr), eq(scheduleDays.confirmed, true))
    );

  const windowStartMs = now.getTime() - windowMinutes * 60 * 1000;
  const windowEndMs = now.getTime() + 60 * 1000;

  let evaluated = 0;
  let sentCount = 0;
  let deduplicatedCount = 0;
  let skippedNoPush = 0;

  for (const day of confirmedDays) {
    const prefs = await getReminderPreferencesForUser(day.userId);
    const events = buildRemindersForConfirmedDay(day, prefs);

    for (const ev of events) {
      const schedMs = ev.scheduledAtUtc.getTime();
      if (schedMs < windowStartMs || schedMs > windowEndMs) continue;
      evaluated++;

      // Deduplicate atomically via unique index on reminder_deliveries
      const claimed = await db
        .insert(reminderDeliveries)
        .values({
          userId: day.userId,
          workDate: ev.workDate,
          reminderType: ev.reminderType,
          scheduledAtUtc: ev.scheduledAtUtc,
          status: pushReady ? "sent" : "skipped",
          errorMessage: pushReady ? null : "VAPID não configurado",
        })
        .onConflictDoNothing({
          target: [
            reminderDeliveries.userId,
            reminderDeliveries.workDate,
            reminderDeliveries.reminderType,
            reminderDeliveries.scheduledAtUtc,
          ],
        })
        .returning({ id: reminderDeliveries.id });

      if (claimed.length === 0) {
        deduplicatedCount++;
        continue;
      }

      if (!pushReady) {
        skippedNoPush++;
        continue;
      }

      const subs = await listPushSubscriptionsForUser(day.userId);
      if (subs.length === 0) {
        skippedNoPush++;
        continue;
      }

      for (const sub of subs) {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            JSON.stringify({
              title: ev.title,
              body: ev.body,
              url: ev.targetUrl,
            })
          );
          sentCount++;
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            await deletePushSubscriptionForUser(day.userId, sub.endpoint);
          }
        }
      }
    }
  }

  return {
    evaluated,
    sentCount,
    deduplicatedCount,
    skippedNoPush,
    pushReady,
    checkedDateLisbon: todayStr,
  };
}
