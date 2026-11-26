import { and, asc, desc, eq, gt, inArray, lte } from "drizzle-orm";
import { getDb } from "@/db";
import {
  absenceRequests,
  scheduleDays,
  shiftSwapRequests,
  users,
  type ShiftBlock,
  type ShiftSnapshot,
} from "@/db/schema";
import { createNotification, logAudit, notifyAllHrUsers } from "./notifications-service";
import { buildWorkDate, formatDatePt, getDaysInMonth, getTodayLisbon } from "./timezone";

/**
 * Lists eligible compensation rest days:
 * - Strictly AFTER `requestedWorkDate`
 * - Still in the future (`> todayLisbon`)
 * - Within the SAME month
 * - Currently `descanso` (excluding férias, absences, or pending swaps)
 */
export async function listEligibleCompensationDates(
  userId: string,
  requestedWorkDate: string,
  now: Date = new Date()
): Promise<string[]> {
  const db = await getDb();
  const todayLisbon = getTodayLisbon(now);
  const minDate = requestedWorkDate > todayLisbon ? requestedWorkDate : todayLisbon;
  const [y, m] = requestedWorkDate.split("-").map(Number);
  const monthEnd = buildWorkDate(y, m, getDaysInMonth(y, m));

  const restDays = await db
    .select()
    .from(scheduleDays)
    .where(
      and(
        eq(scheduleDays.userId, userId),
        eq(scheduleDays.dayStatus, "descanso"),
        gt(scheduleDays.workDate, minDate),
        lte(scheduleDays.workDate, monthEnd)
      )
    )
    .orderBy(asc(scheduleDays.workDate));

  // Exclude dates already targeted by open swaps or other absence requests
  const openSwaps = await db
    .select()
    .from(shiftSwapRequests)
    .where(
      inArray(shiftSwapRequests.status, [
        "aguarda_colega",
        "aguarda_confirmacao_contraproposta",
      ])
    );
  const busyDates = new Set<string>();
  for (const sw of openSwaps) {
    if (sw.requesterUserId === userId || sw.targetUserId === userId) {
      busyDates.add(sw.requesterWorkDate);
      if (sw.counterWorkDate) busyDates.add(sw.counterWorkDate);
    }
  }

  return restDays
    .filter(
      (d) =>
        !d.absenceType &&
        !d.pendingRequestType &&
        !busyDates.has(d.workDate)
    )
    .map((d) => d.workDate);
}

/**
 * Submits a 'folga' or 'ausencia' request.
 * Note: Absence ('ausencia') CAN be communicated on the same day!
 */
export async function createAbsenceRequest(
  userId: string,
  input: {
    requestType: "folga" | "ausencia";
    workDate: string;
    reason: string;
    proposedCompensationDate?: string | null;
    noEligibleCompensation?: boolean;
  },
  now: Date = new Date()
) {
  const reason = input.reason.trim();
  if (reason.length < 3) {
    throw new Error("O motivo é obrigatório (mínimo 3 caracteres).");
  }

  const todayLisbon = getTodayLisbon(now);
  if (input.requestType === "folga" && input.workDate < todayLisbon) {
    throw new Error("Não é possível pedir folga para uma data passada.");
  }

  const db = await getDb();
  const [day] = await db
    .select()
    .from(scheduleDays)
    .where(
      and(eq(scheduleDays.userId, userId), eq(scheduleDays.workDate, input.workDate))
    )
    .limit(1);

  if (!day || day.dayStatus !== "trabalho") {
    throw new Error("Apenas pode submeter pedido para um dia com turno de trabalho.");
  }

  const eligibleCompDates = await listEligibleCompensationDates(
    userId,
    input.workDate,
    now
  );

  let chosenCompDate: string | null = input.proposedCompensationDate ?? null;
  let noEligible = Boolean(input.noEligibleCompensation);

  if (eligibleCompDates.length === 0) {
    chosenCompDate = null;
    noEligible = true;
  } else if (chosenCompDate) {
    if (!eligibleCompDates.includes(chosenCompDate)) {
      throw new Error(
        "A data de compensação escolhida não é elegível (deve ser descanso posterior e futuro no mesmo mês)."
      );
    }
    noEligible = false;
  } else if (!noEligible) {
    throw new Error("Escolha uma data de compensação antes de enviar o pedido.");
  }

  const snapshot: ShiftSnapshot = {
    shiftCode: day.shiftCode,
    dayStatus: day.dayStatus,
    blocks: day.blocksJson,
  };

  const [created] = await db
    .insert(absenceRequests)
    .values({
      userId,
      requestType: input.requestType,
      workDate: input.workDate,
      shiftSnapshot: snapshot,
      reason,
      proposedCompensationDate: chosenCompDate,
      noEligibleCompensation: noEligible,
      status: "pendente",
    })
    .returning();

  // Keep schedule intact while marking "Pedido pendente"
  await db
    .update(scheduleDays)
    .set({
      pendingRequestType: input.requestType,
      updatedAt: now,
    })
    .where(eq(scheduleDays.id, day.id));

  const [requester] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const label = input.requestType === "folga" ? "Pedido de folga" : "Registo de ausência";
  await notifyAllHrUsers({
    category: "ausencia",
    title: `${label} pendente`,
    body: `${requester?.name ?? "Colaborador"} submeteu um ${label.toLowerCase()} para ${formatDatePt(input.workDate)}${chosenCompDate ? ` com compensação proposta em ${formatDatePt(chosenCompDate)}` : " (sem data de compensação elegível — definir em RH)"}.`,
    // Lock-screen safe push body: NEVER includes private reason!
    pushSafeBody: `Novo ${label.toLowerCase()} pendente de revisão em RH.`,
    targetUrl: "/rh",
  });

  await logAudit({
    actorUserId: userId,
    targetUserId: userId,
    entityType: "absence",
    entityId: created.id,
    action: "create_absence_request",
    details: {
      requestType: input.requestType,
      workDate: input.workDate,
      proposedCompensationDate: chosenCompDate,
      noEligibleCompensation: noEligible,
    },
  });

  return created;
}

/**
 * HR approves or refuses a folga/ausencia request.
 */
export async function decideAbsenceRequestByHr(
  hrUserId: string,
  requestId: string,
  input: {
    approve: boolean;
    approvedCompensationDate?: string | null;
    approvedCompensationBlocks?: ShiftBlock[] | null;
    hrDecisionNote?: string;
  },
  now: Date = new Date()
) {
  const db = await getDb();
  const [reqRow] = await db
    .select()
    .from(absenceRequests)
    .where(eq(absenceRequests.id, requestId))
    .limit(1);

  if (!reqRow) throw new Error("Pedido não encontrado.");
  if (reqRow.status !== "pendente") {
    throw new Error(`Este pedido já foi decidido (${reqRow.status}).`);
  }

  if (!input.approve) {
    const note = input.hrDecisionNote?.trim() ?? "";
    if (note.length < 3) {
      throw new Error("Ao recusar um pedido, a justificação de RH é obrigatória.");
    }

    const [refused] = await db
      .update(absenceRequests)
      .set({
        status: "recusado",
        hrDecisionNote: note,
        decidedBy: hrUserId,
        decidedAt: now,
        updatedAt: now,
      })
      .where(
        and(eq(absenceRequests.id, requestId), eq(absenceRequests.status, "pendente"))
      )
      .returning();

    // Clear pending flag; keep original shift unchanged
    await db
      .update(scheduleDays)
      .set({ pendingRequestType: null, updatedAt: now })
      .where(
        and(
          eq(scheduleDays.userId, reqRow.userId),
          eq(scheduleDays.workDate, reqRow.workDate)
        )
      );

    await createNotification({
      userId: reqRow.userId,
      category: "ausencia",
      title: "Pedido recusado por RH",
      body: `O seu pedido de ${reqRow.requestType} para ${formatDatePt(reqRow.workDate)} foi recusado. Justificação: ${note}`,
      pushSafeBody: "Tem uma decisão de RH sobre o seu pedido na app.",
      targetUrl: "/agenda",
    });

    await logAudit({
      actorUserId: hrUserId,
      targetUserId: reqRow.userId,
      entityType: "absence",
      entityId: requestId,
      action: "refuse_absence_request",
      details: { workDate: reqRow.workDate, note },
    });

    return refused;
  }

  // APPROVE: check if removing this worker leaves the shift uncovered
  const othersWorkingSameShift = await db
    .select({ id: scheduleDays.id })
    .from(scheduleDays)
    .where(
      and(
        eq(scheduleDays.workDate, reqRow.workDate),
        eq(scheduleDays.dayStatus, "trabalho"),
        eq(scheduleDays.shiftCode, reqRow.shiftSnapshot.shiftCode)
      )
    );
  const leavesUncoveredShift = othersWorkingSameShift.length <= 1;

  const compDate =
    input.approvedCompensationDate !== undefined
      ? input.approvedCompensationDate
      : reqRow.proposedCompensationDate;
  const compBlocks =
    input.approvedCompensationBlocks && input.approvedCompensationBlocks.length > 0
      ? input.approvedCompensationBlocks
      : reqRow.shiftSnapshot.blocks;

  const approved = await db.transaction(async (tx) => {
    const [updatedReq] = await tx
      .update(absenceRequests)
      .set({
        status: "aprovado",
        approvedCompensationDate: compDate ?? null,
        approvedCompensationBlocks: compDate ? compBlocks : null,
        hrDecisionNote: input.hrDecisionNote?.trim() || null,
        leavesUncoveredShift,
        decidedBy: hrUserId,
        decidedAt: now,
        updatedAt: now,
      })
      .where(
        and(eq(absenceRequests.id, requestId), eq(absenceRequests.status, "pendente"))
      )
      .returning();

    if (!updatedReq) {
      throw new Error("Este pedido já foi processado.");
    }

    // 1. Requested date becomes approved folga / ausência (preserving existing punches!)
    await tx
      .update(scheduleDays)
      .set({
        shiftCode: "descanso",
        dayStatus: "descanso",
        blocksJson: [],
        absenceType:
          reqRow.requestType === "folga" ? "folga_aprovada" : "ausencia_aprovada",
        pendingRequestType: null,
        confirmed: true,
        updatedBy: hrUserId,
        updatedAt: now,
      })
      .where(
        and(
          eq(scheduleDays.userId, reqRow.userId),
          eq(scheduleDays.workDate, reqRow.workDate)
        )
      );

    // 2. Compensation date (when defined) becomes a work shift
    if (compDate) {
      await tx
        .update(scheduleDays)
        .set({
          shiftCode: reqRow.shiftSnapshot.shiftCode,
          dayStatus: "trabalho",
          blocksJson: compBlocks,
          absenceType: "compensacao",
          pendingRequestType: null,
          confirmed: true,
          updatedBy: hrUserId,
          updatedAt: now,
        })
        .where(
          and(
            eq(scheduleDays.userId, reqRow.userId),
            eq(scheduleDays.workDate, compDate)
          )
        );
    }

    return updatedReq;
  });

  await createNotification({
    userId: reqRow.userId,
    category: "ausencia",
    title: "Pedido aprovado por RH",
    body: `O seu pedido de ${reqRow.requestType} para ${formatDatePt(reqRow.workDate)} foi aprovado.${compDate ? ` Dia de compensação confirmado: ${formatDatePt(compDate)}.` : ""}`,
    pushSafeBody: "O seu pedido foi aprovado pelos Recursos Humanos.",
    targetUrl: "/agenda",
  });

  await logAudit({
    actorUserId: hrUserId,
    targetUserId: reqRow.userId,
    entityType: "absence",
    entityId: requestId,
    action: "approve_absence_request",
    details: {
      workDate: reqRow.workDate,
      approvedCompensationDate: compDate,
      leavesUncoveredShift,
    },
  });

  return approved;
}

export async function listAbsenceRequestsForUser(userId: string) {
  const db = await getDb();
  return db
    .select()
    .from(absenceRequests)
    .where(eq(absenceRequests.userId, userId))
    .orderBy(desc(absenceRequests.createdAt));
}

export async function listAllAbsenceRequestsForHr() {
  const db = await getDb();
  const rows = await db
    .select()
    .from(absenceRequests)
    .orderBy(desc(absenceRequests.createdAt))
    .limit(100);

  const userIds = Array.from(new Set(rows.map((r) => r.userId)));
  const userList =
    userIds.length > 0
      ? await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, userIds))
      : [];
  const nameMap = new Map(userList.map((u) => [u.id, u.name]));

  return rows.map((r) => ({
    ...r,
    employeeName: nameMap.get(r.userId) ?? "Colaborador",
  }));
}
