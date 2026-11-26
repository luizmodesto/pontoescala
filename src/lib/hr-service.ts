import crypto from "crypto";
import { and, asc, desc, eq, gte, lte, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  auditLogs,
  employeeProfiles,
  overtimeEntries,
  scheduleDays,
  shiftTemplates,
  timePunches,
  users,
  type ShiftBlock,
} from "@/db/schema";
import {
  createUserAccount,
  generateTemporaryPassword,
  hashPassword,
} from "./auth";
import { LEGEND_ENTRIES } from "./legend";
import {
  getMonthScheduleForUser,
  getReportForUser,
  saveMonthScheduleForUser,
  type SaveMonthDayInput,
} from "./services";
import { createNotification, logAudit } from "./notifications-service";
import {
  formatDatePt,
  formatMonthLabelPt,
  lisbonLocalToUtc,
  parseTimeToMinutes,
} from "./timezone";

export async function listEmployeeProfilesForHr() {
  const db = await getDb();
  const profiles = await db
    .select()
    .from(employeeProfiles)
    .orderBy(asc(employeeProfiles.name));

  const allUsers = await db
    .select({
      id: users.id,
      email: users.email,
      username: users.username,
      name: users.name,
      role: users.role,
      active: users.active,
      jobTitle: users.jobTitle,
      employeeCode: users.employeeCode,
    })
    .from(users)
    .orderBy(asc(users.name));

  const userMap = new Map(allUsers.map((u) => [u.id, u]));

  return {
    profiles: profiles.map((p) => ({
      ...p,
      linkedUser: p.userId ? userMap.get(p.userId) ?? null : null,
      proposedUser: p.proposedUserId ? userMap.get(p.proposedUserId) ?? null : null,
    })),
    unlinkedUsers: allUsers.filter(
      (u) => !profiles.some((p) => p.userId === u.id)
    ),
    allUsers,
  };
}

export async function createOrUpdateEmployeeProfileByHr(
  actorHrId: string,
  input: {
    id?: string;
    name: string;
    email?: string | null;
    username?: string | null;
    sheetAliases?: string[];
    jobTitle?: string | null;
    employeeCode?: string | null;
    active?: boolean;
  }
) {
  const db = await getDb();
  const cleanCode = input.employeeCode?.trim() || null;
  const cleanUsername = input.username?.trim().toLowerCase() || null;
  const cleanEmail =
    input.email === undefined ? undefined : input.email?.trim().toLowerCase() || null;

  if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error("Endereço de e-mail inválido.");
  }

  if (input.id) {
    const [updated] = await db
      .update(employeeProfiles)
      .set({
        name: input.name.trim(),
        username: cleanUsername ?? undefined,
        sheetAliasesJson: input.sheetAliases ?? undefined,
        jobTitle: input.jobTitle?.trim() || null,
        employeeCode: cleanCode,
        active: input.active ?? true,
        updatedBy: actorHrId,
        updatedAt: new Date(),
      })
      .where(eq(employeeProfiles.id, input.id))
      .returning();

    if (updated?.userId) {
      if (cleanEmail) {
        const dup = await db
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              sql`LOWER(${users.email}) = LOWER(${cleanEmail})`,
              ne(users.id, updated.userId)
            )
          )
          .limit(1);
        if (dup.length > 0) {
          throw new Error("Este e-mail já está associado a outra conta.");
        }
      }
      await db
        .update(users)
        .set({
          name: updated.name,
          email: cleanEmail !== undefined ? cleanEmail : undefined,
          username: updated.username ?? undefined,
          jobTitle: updated.jobTitle,
          employeeCode: updated.employeeCode,
          active: updated.active,
        })
        .where(eq(users.id, updated.userId));
    }

    await logAudit({
      actorUserId: actorHrId,
      targetUserId: updated?.userId ?? null,
      entityType: "profile",
      entityId: updated?.id,
      action: "update_profile",
      details: { name: updated?.name, active: updated?.active, employeeCode: cleanCode },
    });
    return updated;
  }

  const [created] = await db
    .insert(employeeProfiles)
    .values({
      name: input.name.trim(),
      username: cleanUsername,
      sheetAliasesJson: input.sheetAliases ?? [],
      jobTitle: input.jobTitle?.trim() || null,
      employeeCode: cleanCode,
      active: input.active ?? true,
      createdBy: actorHrId,
      updatedBy: actorHrId,
    })
    .returning();

  await logAudit({
    actorUserId: actorHrId,
    entityType: "profile",
    entityId: created.id,
    action: "create_profile",
    details: { name: created.name, username: cleanUsername, employeeCode: cleanCode },
  });
  return created;
}

/**
 * Issues a one-time random temporary password for an employee profile (requires change on first login).
 * - If the profile is not yet linked to a user account, creates & activates the account with its username
 *   (e-mail nullable!) and materializes any prepared pending schedule.
 * - If already linked, sets a new temporary password on the linked account ONLY when explicitly invoked by RH.
 */
export async function issueTemporaryCredentialByHr(
  actorHrId: string,
  profileId: string
): Promise<{
  username: string;
  temporaryPassword: string;
  userId: string;
  newlyActivated: boolean;
}> {
  const db = await getDb();
  const [profile] = await db
    .select()
    .from(employeeProfiles)
    .where(eq(employeeProfiles.id, profileId))
    .limit(1);

  if (!profile) throw new Error("Perfil não encontrado.");
  const tempPassword = generateTemporaryPassword();

  if (profile.userId) {
    const [existingUser] = await db
      .select()
      .from(users)
      .where(eq(users.id, profile.userId))
      .limit(1);
    if (!existingUser) throw new Error("Conta associada não encontrada.");

    await db
      .update(users)
      .set({
        passwordHash: hashPassword(tempPassword),
        mustChangePassword: true,
        loginFailedAttempts: 0,
        loginLockedUntil: null,
        active: true,
      })
      .where(eq(users.id, existingUser.id));

    await logAudit({
      actorUserId: actorHrId,
      targetUserId: existingUser.id,
      entityType: "auth",
      entityId: profile.id,
      action: "issue_temp_credential_existing",
      details: { username: existingUser.username ?? existingUser.email },
    });

    return {
      username: existingUser.username ?? existingUser.email ?? profile.name,
      temporaryPassword: tempPassword,
      userId: existingUser.id,
      newlyActivated: false,
    };
  }

  const username = profile.username?.trim().toLowerCase();
  if (!username) {
    throw new Error(
      "Defina primeiro um nome de utilizador no perfil antes de emitir uma credencial temporária."
    );
  }

  const created = await createUserAccount({
    email: null,
    username,
    name: profile.name,
    password: tempPassword,
    role: "colaborador",
    jobTitle: profile.jobTitle,
    employeeCode: profile.employeeCode,
    mustChangePassword: true,
    skipProfileCreate: true,
  });

  await linkProfileToUserByHr(actorHrId, profile.id, created.id);

  await logAudit({
    actorUserId: actorHrId,
    targetUserId: created.id,
    entityType: "auth",
    entityId: profile.id,
    action: "issue_temp_credential_new",
    details: { username },
  });

  return {
    username,
    temporaryPassword: tempPassword,
    userId: created.id,
    newlyActivated: true,
  };
}

/**
 * Idempotently ensures all default shift legend templates (7 colors + ** recurso + 1 e 3 anotações)
 * exist in the `shift_templates` table for Administração/RH -> Escalas -> Legenda e horários.
 */
export async function ensureDefaultShiftTemplates(actorHrId?: string | null) {
  const db = await getDb();
  const defaults: Array<{
    code: string;
    name: string;
    shortLabel: string;
    dayStatus: string;
    blocksJson: ShiftBlock[];
    hex: string;
    textHex: string;
    borderHex: string;
    description: string;
    sortOrder: number;
  }> = [
    ...LEGEND_ENTRIES.map((e, idx) => ({
      code: e.code,
      name: e.name,
      shortLabel: e.shortLabel,
      dayStatus: e.dayStatus,
      blocksJson: e.blocks,
      hex: e.hex,
      textHex: e.textHex,
      borderHex: e.borderHex,
      description: e.description,
      sortOrder: idx + 1,
    })),
    {
      code: "recurso",
      name: "** — Colaborador de recurso",
      shortLabel: "** Recurso",
      dayStatus: "anotacao",
      blocksJson: [],
      hex: "#FFF1C2",
      textHex: "#9C292D",
      borderHex: "#E5C66B",
      description:
        "Indicação de célula que pode coexistir com turno ou descanso. Se a folha não indicar horário, fica pendente de confirmação do RH.",
      sortOrder: 8,
    },
    {
      code: "anotacao_1_3",
      name: "1 e 3 — Anotações a rever",
      shortLabel: "1 / 3",
      dayStatus: "anotacao",
      blocksJson: [],
      hex: "#F4F7F8",
      textHex: "#15354A",
      borderHex: "#D8E2E8",
      description:
        "Anotações preservadas para revisão manual — a legenda visível da folha não explica o seu significado.",
      sortOrder: 9,
    },
  ];

  for (const tpl of defaults) {
    await db
      .insert(shiftTemplates)
      .values({
        ...tpl,
        updatedBy: actorHrId ?? null,
      })
      .onConflictDoNothing({ target: shiftTemplates.code });
  }

  return db.select().from(shiftTemplates).orderBy(asc(shiftTemplates.sortOrder));
}

export async function listShiftTemplates() {
  return ensureDefaultShiftTemplates();
}

export async function upsertShiftTemplateByHr(
  actorHrId: string,
  input: {
    code: string;
    name: string;
    shortLabel: string;
    dayStatus: string;
    blocks: ShiftBlock[];
    hex: string;
    textHex: string;
    borderHex: string;
    description: string;
  }
) {
  const db = await getDb();
  const [saved] = await db
    .insert(shiftTemplates)
    .values({
      code: input.code.trim().toLowerCase(),
      name: input.name.trim(),
      shortLabel: input.shortLabel.trim(),
      dayStatus: input.dayStatus,
      blocksJson: input.blocks,
      hex: input.hex,
      textHex: input.textHex,
      borderHex: input.borderHex,
      description: input.description.trim(),
      updatedBy: actorHrId,
    })
    .onConflictDoUpdate({
      target: shiftTemplates.code,
      set: {
        name: input.name.trim(),
        shortLabel: input.shortLabel.trim(),
        dayStatus: input.dayStatus,
        blocksJson: input.blocks,
        hex: input.hex,
        textHex: input.textHex,
        borderHex: input.borderHex,
        description: input.description.trim(),
        updatedBy: actorHrId,
        updatedAt: new Date(),
      },
    })
    .returning();

  await logAudit({
    actorUserId: actorHrId,
    entityType: "schedule",
    entityId: saved.code,
    action: "upsert_shift_template",
    details: { name: saved.name, blocks: saved.blocksJson },
  });

  return saved;
}

/**
 * Links an HR employee profile to an existing user account (strictly confirmed by HR).
 * Materializes any prepared pending schedules into the linked user's agenda!
 */
export async function linkProfileToUserByHr(
  actorHrId: string,
  profileId: string,
  targetUserId: string
) {
  const db = await getDb();
  const [profile] = await db
    .select()
    .from(employeeProfiles)
    .where(eq(employeeProfiles.id, profileId))
    .limit(1);

  if (!profile) throw new Error("Perfil não encontrado.");

  const [targetUser] = await db
    .select()
    .from(users)
    .where(eq(users.id, targetUserId))
    .limit(1);

  if (!targetUser) throw new Error("Conta de utilizador não encontrada.");

  // If the target user already had an auto-created profile, remove the empty duplicate first
  const [existingAuto] = await db
    .select()
    .from(employeeProfiles)
    .where(eq(employeeProfiles.userId, targetUserId))
    .limit(1);
  if (existingAuto && existingAuto.id !== profile.id) {
    await db.delete(employeeProfiles).where(eq(employeeProfiles.id, existingAuto.id));
  }

  const [updated] = await db
    .update(employeeProfiles)
    .set({
      userId: targetUserId,
      updatedBy: actorHrId,
      updatedAt: new Date(),
    })
    .where(eq(employeeProfiles.id, profileId))
    .returning();

  await db
    .update(users)
    .set({
      jobTitle: profile.jobTitle ?? targetUser.jobTitle,
      employeeCode: profile.employeeCode ?? targetUser.employeeCode,
      active: profile.active,
    })
    .where(eq(users.id, targetUserId));

  // Materialize any prepared monthly schedules saved before linking
  const pending = (profile.pendingScheduleJson ?? {}) as Record<
    string,
    { year: number; month: number; days: SaveMonthDayInput[]; weekly37hRuleNote?: string | null }
  >;
  let materializedMonths = 0;
  for (const key of Object.keys(pending)) {
    const entry = pending[key];
    if (entry?.year && entry?.month && Array.isArray(entry.days) && entry.days.length > 0) {
      await saveMonthScheduleForUser(targetUserId, {
        year: entry.year,
        month: entry.month,
        weekly37hRuleNote: entry.weekly37hRuleNote ?? null,
        days: entry.days,
      });
      materializedMonths++;
    }
  }

  if (materializedMonths > 0) {
    await db
      .update(employeeProfiles)
      .set({ pendingScheduleJson: {} })
      .where(eq(employeeProfiles.id, profileId));

    await createNotification({
      userId: targetUserId,
      category: "escala_publicada",
      title: "Perfil associado e escala disponível",
      body: `Os Recursos Humanos associaram a sua conta e disponibilizaram ${materializedMonths} mês(es) de escala na sua Agenda.`,
      targetUrl: "/agenda",
    });
  }

  await logAudit({
    actorUserId: actorHrId,
    targetUserId,
    entityType: "profile",
    entityId: profileId,
    action: "link_profile_user",
    details: { materializedMonths },
  });

  return { profile: updated, materializedMonths };
}

/**
 * Records HR-approved overtime distinct from real punches, with audit logging.
 */
export async function recordOvertimeByHr(
  actorHrId: string,
  input: {
    userId: string;
    workDate: string;
    startTime?: string | null;
    endTime?: string | null;
    durationMinutes?: number;
    notes: string;
  }
) {
  let duration = input.durationMinutes ?? 0;
  if (input.startTime && input.endTime) {
    const diff =
      parseTimeToMinutes(input.endTime) - parseTimeToMinutes(input.startTime);
    if (diff <= 0) {
      throw new Error("A hora de fim das horas extraordinárias deve ser posterior à hora de início.");
    }
    duration = diff;
  }
  if (duration <= 0) {
    throw new Error("Indique uma duração válida (em minutos) ou um intervalo de horas.");
  }

  const db = await getDb();
  const [created] = await db
    .insert(overtimeEntries)
    .values({
      userId: input.userId,
      workDate: input.workDate,
      startTime: input.startTime ?? null,
      endTime: input.endTime ?? null,
      durationMinutes: Math.round(duration),
      notes: input.notes.trim(),
      createdBy: actorHrId,
    })
    .returning();

  await logAudit({
    actorUserId: actorHrId,
    targetUserId: input.userId,
    entityType: "overtime",
    entityId: created.id,
    action: "create_overtime",
    details: {
      workDate: input.workDate,
      durationMinutes: created.durationMinutes,
      startTime: created.startTime,
      endTime: created.endTime,
    },
  });

  await createNotification({
    userId: input.userId,
    category: "rh",
    title: "Horas extraordinárias registadas por RH",
    body: `Foram registados ${created.durationMinutes} minutos de horas extraordinárias no dia ${formatDatePt(input.workDate)}.`,
    targetUrl: "/relatorios",
  });

  return created;
}

/**
 * Computes how many minutes of an HR overtime entry overlap with real punch intervals
 * on the same day, preventing double-counting when calculating combined hours.
 */
export function computeOvertimeOverlapMinutes(
  workDate: string,
  overtime: { startTime: string | null; endTime: string | null; durationMinutes: number },
  dayPunches: Array<{ actionType: string; recordedAtUtc: Date | string }>
): { overlapMinutes: number; nonOverlappingMinutes: number } {
  if (!overtime.startTime || !overtime.endTime) {
    return { overlapMinutes: 0, nonOverlappingMinutes: overtime.durationMinutes };
  }

  const otStart = lisbonLocalToUtc(workDate, overtime.startTime).getTime();
  const otEnd = lisbonLocalToUtc(workDate, overtime.endTime).getTime();

  const getMs = (t: string) => {
    const found = dayPunches.find((p) => p.actionType === t);
    return found ? new Date(found.recordedAtUtc).getTime() : null;
  };

  const intervals: Array<[number, number]> = [];
  const ci = getMs("clock_in");
  const bs = getMs("break_start");
  const be = getMs("break_end");
  const co = getMs("clock_out");

  if (ci !== null && bs !== null && bs > ci) intervals.push([ci, bs]);
  if (be !== null && co !== null && co > be) intervals.push([be, co]);
  if (intervals.length === 0 && ci !== null && co !== null && co > ci) {
    intervals.push([ci, co]);
  }

  let overlapMs = 0;
  for (const [s, e] of intervals) {
    const os = Math.max(otStart, s);
    const oe = Math.min(otEnd, e);
    if (oe > os) overlapMs += oe - os;
  }

  const overlapMinutes = Math.round(overlapMs / 60000);
  return {
    overlapMinutes,
    nonOverlappingMinutes: Math.max(0, overtime.durationMinutes - overlapMinutes),
  };
}

export async function getHrEmployeeReport(
  userId: string,
  from: string,
  to: string,
  now: Date = new Date()
) {
  const db = await getDb();
  const baseReport = await getReportForUser(userId, from, to, now);

  const overtimeList = await db
    .select()
    .from(overtimeEntries)
    .where(
      and(
        eq(overtimeEntries.userId, userId),
        gte(overtimeEntries.workDate, from),
        lte(overtimeEntries.workDate, to)
      )
    )
    .orderBy(asc(overtimeEntries.workDate));

  const punches = await db
    .select()
    .from(timePunches)
    .where(
      and(
        eq(timePunches.userId, userId),
        gte(timePunches.workDate, from),
        lte(timePunches.workDate, to)
      )
    );

  let totalOvertimeMinutes = 0;
  let totalNonOverlappingOvertimeMinutes = 0;
  let overlapWarningCount = 0;

  const enrichedOvertime = overtimeList.map((ot) => {
    const dayPunches = punches.filter((p) => p.workDate === ot.workDate);
    const { overlapMinutes, nonOverlappingMinutes } = computeOvertimeOverlapMinutes(
      ot.workDate,
      ot,
      dayPunches
    );
    totalOvertimeMinutes += ot.durationMinutes;
    totalNonOverlappingOvertimeMinutes += nonOverlappingMinutes;
    if (overlapMinutes > 0) overlapWarningCount++;
    return {
      ...ot,
      overlapMinutes,
      nonOverlappingMinutes,
    };
  });

  return {
    ...baseReport,
    overtimeEntries: enrichedOvertime,
    totalOvertimeMinutes,
    totalNonOverlappingOvertimeMinutes,
    overlapWarningCount,
    combinedTotalMinutes:
      baseReport.totalWorkedMinutes + totalNonOverlappingOvertimeMinutes,
  };
}

export interface FullSheetPublishRow {
  rowIndex: number;
  detectedName: string;
  profileId?: string | null;
  userId?: string | null;
  days: SaveMonthDayInput[];
}

export interface ReimportConflictItem {
  userId: string;
  employeeName: string;
  workDate: string;
  conflictType: "troca_aprovada" | "ausencia_ou_folga_aprovada" | "alteracao_turno";
  previousShiftCode: string;
  incomingShiftCode: string;
  hasExistingPunches: boolean;
}

/**
 * Checks for diffs and conflicts with approved swaps or approved absences/folgas
 * before HR publishes a full-sheet re-import.
 */
export async function previewFullSheetPublishByHr(
  year: number,
  month: number,
  rows: FullSheetPublishRow[]
) {
  const conflicts: ReimportConflictItem[] = [];
  let linkedCount = 0;
  let pendingAssociationCount = 0;

  for (const row of rows) {
    if (!row.userId) {
      pendingAssociationCount++;
      continue;
    }
    linkedCount++;
    const existing = await getMonthScheduleForUser(row.userId, year, month);
    const existingMap = new Map(existing.days.map((d) => [d.workDate, d]));
    const punchDates = new Set(existing.punches.map((p) => p.workDate));

    for (const inc of row.days) {
      const prev = existingMap.get(inc.workDate);
      if (!prev) continue;
      const changed =
        prev.shiftCode !== inc.shiftCode ||
        prev.dayStatus !== inc.dayStatus ||
        prev.isResource !== inc.isResource;

      if (prev.absenceType === "troca" && changed) {
        conflicts.push({
          userId: row.userId,
          employeeName: row.detectedName,
          workDate: inc.workDate,
          conflictType: "troca_aprovada",
          previousShiftCode: prev.shiftCode,
          incomingShiftCode: inc.shiftCode,
          hasExistingPunches: punchDates.has(inc.workDate),
        });
      } else if (
        (prev.absenceType === "folga_aprovada" ||
          prev.absenceType === "ausencia_aprovada" ||
          prev.absenceType === "compensacao") &&
        changed
      ) {
        conflicts.push({
          userId: row.userId,
          employeeName: row.detectedName,
          workDate: inc.workDate,
          conflictType: "ausencia_ou_folga_aprovada",
          previousShiftCode: prev.shiftCode,
          incomingShiftCode: inc.shiftCode,
          hasExistingPunches: punchDates.has(inc.workDate),
        });
      } else if (changed) {
        conflicts.push({
          userId: row.userId,
          employeeName: row.detectedName,
          workDate: inc.workDate,
          conflictType: "alteracao_turno",
          previousShiftCode: prev.shiftCode,
          incomingShiftCode: inc.shiftCode,
          hasExistingPunches: punchDates.has(inc.workDate),
        });
      }
    }
  }

  return { linkedCount, pendingAssociationCount, conflicts };
}

/**
 * Publishes a validated full monthly schedule by HR:
 * - Distributes shifts to linked user accounts & notifies each collaborator
 * - Preserves approved swaps/absences if preserveApprovedExceptions is true (default)
 * - Preserves all existing punches
 * - Saves prepared shifts on unlinked HR profiles (never publishes to wrong account!)
 */
export async function publishFullSheetByHr(
  actorHrId: string,
  input: {
    year: number;
    month: number;
    sheetNotes?: string | null;
    weekly37hRuleNote?: string | null;
    weekly37hRuleConfirmed?: boolean;
    preserveApprovedExceptions?: boolean;
    rows: FullSheetPublishRow[];
  }
) {
  const db = await getDb();
  const preserveExceptions = input.preserveApprovedExceptions ?? true;
  const published: Array<{ userId: string; name: string; daysCount: number; preservedExceptions: number }> = [];
  const pending: Array<{ rowIndex: number; detectedName: string; profileId?: string | null; reason: string }> = [];

  for (const row of rowsOrEmpty(input.rows)) {
    if (!row.userId) {
      // If linked to an HR profile without user account, store prepared schedule there
      if (row.profileId) {
        const [prof] = await db
          .select()
          .from(employeeProfiles)
          .where(eq(employeeProfiles.id, row.profileId))
          .limit(1);
        if (prof) {
          const ymKey = `${input.year}-${String(input.month).padStart(2, "0")}`;
          const nextPending = {
            ...(prof.pendingScheduleJson ?? {}),
            [ymKey]: {
              year: input.year,
              month: input.month,
              weekly37hRuleNote: input.weekly37hRuleNote ?? null,
              days: row.days,
            },
          };
          await db
            .update(employeeProfiles)
            .set({ pendingScheduleJson: nextPending, updatedBy: actorHrId, updatedAt: new Date() })
            .where(eq(employeeProfiles.id, prof.id));
          pending.push({
            rowIndex: row.rowIndex,
            detectedName: row.detectedName,
            profileId: prof.id,
            reason: "Perfil preparado — aguarda ligação confirmada por RH a uma conta.",
          });
          continue;
        }
      }
      pending.push({
        rowIndex: row.rowIndex,
        detectedName: row.detectedName,
        reason: "Linha pendente de associação manual (não publicada para evitar erro de conta).",
      });
      continue;
    }

    const existing = await getMonthScheduleForUser(row.userId, input.year, input.month);
    const existingMap = new Map(existing.days.map((d) => [d.workDate, d]));

    let preservedExceptions = 0;
    const finalDays = row.days.map((inc) => {
      const prev = existingMap.get(inc.workDate);
      if (
        preserveExceptions &&
        prev &&
        (prev.absenceType === "troca" ||
          prev.absenceType === "folga_aprovada" ||
          prev.absenceType === "ausencia_aprovada" ||
          prev.absenceType === "compensacao")
      ) {
        preservedExceptions++;
        return {
          workDate: prev.workDate,
          shiftCode: prev.shiftCode,
          dayStatus: prev.dayStatus as SaveMonthDayInput["dayStatus"],
          blocks: prev.blocksJson,
          isResource: prev.isResource,
          resourceNeedsConfirmation: prev.resourceNeedsConfirmation,
          annotations: prev.annotationsJson,
          needsReview: prev.needsReview,
          reviewReason: prev.reviewReason,
          confirmed: prev.confirmed,
          notes: prev.notes,
        };
      }
      return inc;
    });

    await saveMonthScheduleForUser(row.userId, {
      year: input.year,
      month: input.month,
      sheetNotes: input.sheetNotes ?? null,
      weekly37hRuleNote: input.weekly37hRuleNote ?? null,
      weekly37hRuleConfirmed: input.weekly37hRuleConfirmed ?? false,
      days: finalDays,
    });

    // Stamp updatedBy on published days
    const ymPrefix = `${input.year}-${String(input.month).padStart(2, "0")}`;
    await db
      .update(scheduleDays)
      .set({ updatedBy: actorHrId })
      .where(
        and(
          eq(scheduleDays.userId, row.userId),
          gte(scheduleDays.workDate, `${ymPrefix}-01`),
          lte(scheduleDays.workDate, `${ymPrefix}-31`)
        )
      );

    const monthLabel = formatMonthLabelPt(input.year, input.month).toLowerCase();
    const sig = crypto
      .createHash("sha256")
      .update(
        JSON.stringify(
          finalDays.map((d) => [d.workDate, d.shiftCode, d.dayStatus, d.isResource])
        )
      )
      .digest("hex")
      .slice(0, 12);

    await createNotification({
      userId: row.userId,
      category: "escala_publicada",
      title: `A sua escala de ${monthLabel} já está disponível`,
      body: `Os Recursos Humanos publicaram a sua escala de ${monthLabel}. Toque para consultar os seus turnos na Agenda.`,
      pushSafeBody: `A sua escala de ${monthLabel} já está disponível.`,
      targetUrl: `/agenda?mes=${ymPrefix}`,
      dedupKey: `escala_pub:${ymPrefix}:${sig}`,
    });

    await logAudit({
      actorUserId: actorHrId,
      targetUserId: row.userId,
      entityType: "schedule",
      entityId: ymPrefix,
      action: "publish_full_sheet_row",
      details: {
        year: input.year,
        month: input.month,
        daysCount: finalDays.length,
        preservedExceptions,
      },
    });

    published.push({
      userId: row.userId,
      name: row.detectedName,
      daysCount: finalDays.length,
      preservedExceptions,
    });
  }

  return { published, pending };
}

function rowsOrEmpty(rows: FullSheetPublishRow[]): FullSheetPublishRow[] {
  return Array.isArray(rows) ? rows : [];
}

export async function listRecentAuditLogs(limit = 50) {
  const db = await getDb();
  return db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(limit);
}
