import { and, desc, eq, gt, inArray, or } from "drizzle-orm";
import { getDb } from "@/db";
import {
  absenceRequests,
  scheduleDays,
  shiftSwapRequests,
  timePunches,
  users,
  type ShiftSnapshot,
} from "@/db/schema";
import { createNotification, logAudit, notifyAllHrUsers } from "./notifications-service";
import { formatDatePt, getTodayLisbon } from "./timezone";

export const SWAP_STATUS_LABELS_PT: Record<string, string> = {
  aguarda_colega: "A aguardar resposta da colega",
  aguarda_confirmacao_contraproposta: "A aguardar confirmação da contraproposta",
  concluido: "Concluído",
  recusado: "Recusado",
  cancelado: "Cancelado",
  expirado: "Expirado",
};

/**
 * Lisbon local-date cutoff rule:
 * A shift on `workDate` can ONLY enter or complete a swap strictly BEFORE `workDate`
 * (e.g., day 27 is allowed until 23:59 of day 26; blocked on day 27).
 */
export function isBeforeSwapCutoffLisbon(workDate: string, now: Date = new Date()): boolean {
  const todayLisbon = getTodayLisbon(now);
  return todayLisbon < workDate;
}

/**
 * Automatically expires pending swap requests once the earliest involved date arrives.
 */
export async function expireOverdueSwaps(now: Date = new Date()): Promise<number> {
  const db = await getDb();
  const todayLisbon = getTodayLisbon(now);

  const openSwaps = await db
    .select()
    .from(shiftSwapRequests)
    .where(
      inArray(shiftSwapRequests.status, [
        "aguarda_colega",
        "aguarda_confirmacao_contraproposta",
      ])
    );

  let expiredCount = 0;
  for (const sw of openSwaps) {
    const earliest =
      sw.counterWorkDate && sw.counterWorkDate < sw.requesterWorkDate
        ? sw.counterWorkDate
        : sw.requesterWorkDate;

    if (todayLisbon >= earliest) {
      await db
        .update(shiftSwapRequests)
        .set({ status: "expirado", updatedAt: now })
        .where(eq(shiftSwapRequests.id, sw.id));
      expiredCount++;
    }
  }
  return expiredCount;
}

/**
 * Step 1 helper: lists eligible active colleagues who are on `descanso` on `workDate`
 * (excluding férias, approved/pending absences, other pending swaps, or shifts).
 * Returns minimal info only: `{ userId, name }`.
 */
export async function listEligibleSwapColleagues(
  requesterUserId: string,
  workDate: string,
  now: Date = new Date()
): Promise<Array<{ userId: string; name: string }>> {
  if (!isBeforeSwapCutoffLisbon(workDate, now)) {
    return [];
  }
  await expireOverdueSwaps(now);
  const db = await getDb();

  // Active colleagues who have a 'descanso' day on workDate (not ferias, not approved absence)
  const candidates = await db
    .select({
      userId: users.id,
      name: users.name,
      dayStatus: scheduleDays.dayStatus,
      absenceType: scheduleDays.absenceType,
      pendingRequestType: scheduleDays.pendingRequestType,
    })
    .from(scheduleDays)
    .innerJoin(users, eq(scheduleDays.userId, users.id))
    .where(
      and(
        eq(scheduleDays.workDate, workDate),
        eq(scheduleDays.dayStatus, "descanso"),
        eq(users.active, true)
      )
    );

  // Exclude anyone with a pending/approved absence on workDate or open swap on workDate
  const busyAbsences = await db
    .select({ userId: absenceRequests.userId })
    .from(absenceRequests)
    .where(
      and(
        eq(absenceRequests.workDate, workDate),
        inArray(absenceRequests.status, ["pendente", "aprovado"])
      )
    );
  const busyAbsenceSet = new Set(busyAbsences.map((a) => a.userId));

  const openSwaps = await db
    .select()
    .from(shiftSwapRequests)
    .where(
      and(
        inArray(shiftSwapRequests.status, [
          "aguarda_colega",
          "aguarda_confirmacao_contraproposta",
        ]),
        or(
          eq(shiftSwapRequests.requesterWorkDate, workDate),
          eq(shiftSwapRequests.counterWorkDate, workDate)
        )
      )
    );
  const busySwapUsers = new Set<string>();
  for (const sw of openSwaps) {
    busySwapUsers.add(sw.requesterUserId);
    busySwapUsers.add(sw.targetUserId);
  }

  return candidates
    .filter(
      (c) =>
        c.userId !== requesterUserId &&
        !c.absenceType &&
        !c.pendingRequestType &&
        !busyAbsenceSet.has(c.userId) &&
        !busySwapUsers.has(c.userId)
    )
    .map((c) => ({ userId: c.userId, name: c.name }));
}

/**
 * Step 1: Requester initiates a swap for `requesterWorkDate` with `targetUserId`.
 */
export async function createSwapRequest(
  requesterUserId: string,
  input: { requesterWorkDate: string; targetUserId: string },
  now: Date = new Date()
) {
  if (!isBeforeSwapCutoffLisbon(input.requesterWorkDate, now)) {
    throw new Error(
      "A troca de escala só pode ser pedida até às 23:59 do dia anterior (hora de Lisboa)."
    );
  }
  await expireOverdueSwaps(now);
  const db = await getDb();

  const [reqDay] = await db
    .select()
    .from(scheduleDays)
    .where(
      and(
        eq(scheduleDays.userId, requesterUserId),
        eq(scheduleDays.workDate, input.requesterWorkDate)
      )
    )
    .limit(1);

  if (!reqDay || reqDay.dayStatus !== "trabalho" || reqDay.blocksJson.length === 0) {
    throw new Error("Apenas pode pedir troca para um dia em que tenha turno de trabalho.");
  }

  // Ensure no punches already exist on that date
  const existingPunches = await db
    .select({ id: timePunches.id })
    .from(timePunches)
    .where(
      and(
        eq(timePunches.userId, requesterUserId),
        eq(timePunches.workDate, input.requesterWorkDate)
      )
    )
    .limit(1);
  if (existingPunches.length > 0) {
    throw new Error("Este dia já tem marcações de ponto e não pode ser trocado.");
  }

  // Re-verify colleague eligibility on server
  const eligible = await listEligibleSwapColleagues(
    requesterUserId,
    input.requesterWorkDate,
    now
  );
  if (!eligible.some((c) => c.userId === input.targetUserId)) {
    throw new Error("A colega selecionada não está elegível (em descanso disponível) neste dia.");
  }

  const [requester] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, requesterUserId))
    .limit(1);

  const snapshot: ShiftSnapshot = {
    shiftCode: reqDay.shiftCode,
    dayStatus: reqDay.dayStatus,
    blocks: reqDay.blocksJson,
  };

  const [created] = await db
    .insert(shiftSwapRequests)
    .values({
      requesterUserId,
      targetUserId: input.targetUserId,
      requesterWorkDate: input.requesterWorkDate,
      requesterShiftSnapshot: snapshot,
      status: "aguarda_colega",
    })
    .returning();

  await createNotification({
    userId: input.targetUserId,
    category: "troca",
    title: "Novo pedido de troca de escala",
    body: `${requester?.name ?? "Uma colega"} propôs trocar o turno de ${formatDatePt(input.requesterWorkDate)}. Pode aceitar e escolher uma data de contraproposta ou recusar.`,
    pushSafeBody: "Recebeu um novo pedido de troca de escala.",
    targetUrl: "/agenda",
  });

  await logAudit({
    actorUserId: requesterUserId,
    targetUserId: input.targetUserId,
    entityType: "swap",
    entityId: created.id,
    action: "create_swap_request",
    details: { requesterWorkDate: input.requesterWorkDate },
  });

  return created;
}

/**
 * Step 2 helper: lists target colleague's own future work shifts where the requester is on `descanso`.
 */
export async function listEligibleCounterDates(
  swapId: string,
  targetUserId: string,
  now: Date = new Date()
) {
  await expireOverdueSwaps(now);
  const db = await getDb();
  const [swap] = await db
    .select()
    .from(shiftSwapRequests)
    .where(
      and(
        eq(shiftSwapRequests.id, swapId),
        eq(shiftSwapRequests.targetUserId, targetUserId)
      )
    )
    .limit(1);

  if (!swap || swap.status !== "aguarda_colega") return [];
  const todayLisbon = getTodayLisbon(now);

  // Target's future work shifts (strictly after today)
  const targetShifts = await db
    .select()
    .from(scheduleDays)
    .where(
      and(
        eq(scheduleDays.userId, targetUserId),
        eq(scheduleDays.dayStatus, "trabalho"),
        gt(scheduleDays.workDate, todayLisbon)
      )
    );

  // Requester's rest days (strictly after today)
  const requesterRestDays = await db
    .select()
    .from(scheduleDays)
    .where(
      and(
        eq(scheduleDays.userId, swap.requesterUserId),
        eq(scheduleDays.dayStatus, "descanso"),
        gt(scheduleDays.workDate, todayLisbon)
      )
    );

  const restMap = new Map(
    requesterRestDays
      .filter((d) => !d.absenceType && !d.pendingRequestType)
      .map((d) => [d.workDate, d])
  );

  return targetShifts
    .filter(
      (d) =>
        d.workDate !== swap.requesterWorkDate &&
        d.blocksJson.length > 0 &&
        restMap.has(d.workDate)
    )
    .map((d) => ({
      workDate: d.workDate,
      shiftCode: d.shiftCode,
      blocks: d.blocksJson,
    }));
}

/**
 * Step 2: Target colleague either refuses or accepts with a counter-proposal date.
 */
export async function respondToSwapRequest(
  targetUserId: string,
  swapId: string,
  input: { accept: boolean; counterWorkDate?: string; note?: string },
  now: Date = new Date()
) {
  await expireOverdueSwaps(now);
  const db = await getDb();

  const [swap] = await db
    .select()
    .from(shiftSwapRequests)
    .where(
      and(
        eq(shiftSwapRequests.id, swapId),
        eq(shiftSwapRequests.targetUserId, targetUserId)
      )
    )
    .limit(1);

  if (!swap) throw new Error("Pedido de troca não encontrado.");
  if (swap.status !== "aguarda_colega") {
    throw new Error(`Este pedido já não aguarda resposta (estado: ${swap.status}).`);
  }
  if (!isBeforeSwapCutoffLisbon(swap.requesterWorkDate, now)) {
    await db
      .update(shiftSwapRequests)
      .set({ status: "expirado", updatedAt: now })
      .where(eq(shiftSwapRequests.id, swap.id));
    throw new Error("O prazo para esta troca expirou.");
  }

  const [target] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, targetUserId))
    .limit(1);

  if (!input.accept) {
    const [refused] = await db
      .update(shiftSwapRequests)
      .set({
        status: "recusado",
        decisionNote: input.note?.trim() || null,
        respondedBy: targetUserId,
        updatedAt: now,
      })
      .where(
        and(
          eq(shiftSwapRequests.id, swap.id),
          eq(shiftSwapRequests.status, "aguarda_colega")
        )
      )
      .returning();

    await createNotification({
      userId: swap.requesterUserId,
      category: "troca",
      title: "Pedido de troca recusado",
      body: `${target?.name ?? "A colega"} recusou o pedido de troca para ${formatDatePt(swap.requesterWorkDate)}. A sua agenda não foi alterada.`,
      targetUrl: "/agenda",
    });

    await logAudit({
      actorUserId: targetUserId,
      targetUserId: swap.requesterUserId,
      entityType: "swap",
      entityId: swap.id,
      action: "refuse_swap_step2",
      details: { note: input.note ?? null },
    });

    return refused;
  }

  // Accept with counterWorkDate
  if (!input.counterWorkDate) {
    throw new Error("Escolha o turno futuro que propõe em troca.");
  }
  if (!isBeforeSwapCutoffLisbon(input.counterWorkDate, now)) {
    throw new Error("A data da contraproposta tem de ser futura (pelo menos amanhã em Lisboa).");
  }

  const eligibleDates = await listEligibleCounterDates(swap.id, targetUserId, now);
  const chosen = eligibleDates.find((d) => d.workDate === input.counterWorkDate);
  if (!chosen) {
    throw new Error("A data escolhida não é elegível para contraproposta.");
  }

  const counterSnapshot: ShiftSnapshot = {
    shiftCode: chosen.shiftCode,
    dayStatus: "trabalho",
    blocks: chosen.blocks,
  };

  const [updated] = await db
    .update(shiftSwapRequests)
    .set({
      counterWorkDate: chosen.workDate,
      counterShiftSnapshot: counterSnapshot,
      status: "aguarda_confirmacao_contraproposta",
      respondedBy: targetUserId,
      updatedAt: now,
    })
    .where(
      and(
        eq(shiftSwapRequests.id, swap.id),
        eq(shiftSwapRequests.status, "aguarda_colega")
      )
    )
    .returning();

  await createNotification({
    userId: swap.requesterUserId,
    category: "troca",
    title: "Contraproposta de troca recebida",
    body: `${target?.name ?? "A colega"} aceitou o dia ${formatDatePt(swap.requesterWorkDate)} e propôs em troca o dia ${formatDatePt(chosen.workDate)}. Confirme ou recuse na Agenda.`,
    targetUrl: "/agenda",
  });

  await logAudit({
    actorUserId: targetUserId,
    targetUserId: swap.requesterUserId,
    entityType: "swap",
    entityId: swap.id,
    action: "accept_swap_counterproposal",
    details: { counterWorkDate: chosen.workDate },
  });

  return updated;
}

/**
 * Step 3: Requester confirms or refuses the counter-proposal.
 * On confirm, atomically re-validates both dates, availability, unchanged shifts,
 * absence of punches, and executes the 2-way swap inside a single DB transaction!
 * Concurrent requests or double-clicks cannot apply the swap twice.
 */
export async function finalizeSwapRequest(
  requesterUserId: string,
  swapId: string,
  input: { confirm: boolean; note?: string },
  now: Date = new Date()
) {
  await expireOverdueSwaps(now);
  const db = await getDb();

  const [swap] = await db
    .select()
    .from(shiftSwapRequests)
    .where(
      and(
        eq(shiftSwapRequests.id, swapId),
        eq(shiftSwapRequests.requesterUserId, requesterUserId)
      )
    )
    .limit(1);

  if (!swap) throw new Error("Pedido de troca não encontrado.");
  if (swap.status !== "aguarda_confirmacao_contraproposta") {
    throw new Error(
      `Este pedido não pode ser finalizado neste estado (${SWAP_STATUS_LABELS_PT[swap.status] ?? swap.status}).`
    );
  }

  if (!input.confirm) {
    const [refused] = await db
      .update(shiftSwapRequests)
      .set({
        status: "recusado",
        decisionNote: input.note?.trim() || "Contraproposta recusada pelo requerente.",
        updatedAt: now,
      })
      .where(
        and(
          eq(shiftSwapRequests.id, swap.id),
          eq(shiftSwapRequests.status, "aguarda_confirmacao_contraproposta")
        )
      )
      .returning();

    await createNotification({
      userId: swap.targetUserId,
      category: "troca",
      title: "Contraproposta recusada",
      body: `A contraproposta de troca (${formatDatePt(swap.requesterWorkDate)} ↔ ${swap.counterWorkDate ? formatDatePt(swap.counterWorkDate) : ""}) foi recusada. As agendas mantêm-se inalteradas.`,
      targetUrl: "/agenda",
    });

    await logAudit({
      actorUserId: requesterUserId,
      targetUserId: swap.targetUserId,
      entityType: "swap",
      entityId: swap.id,
      action: "refuse_swap_step3",
    });

    return refused;
  }

  if (!swap.counterWorkDate || !swap.counterShiftSnapshot) {
    throw new Error("Falta a data de contraproposta.");
  }

  if (
    !isBeforeSwapCutoffLisbon(swap.requesterWorkDate, now) ||
    !isBeforeSwapCutoffLisbon(swap.counterWorkDate, now)
  ) {
    await db
      .update(shiftSwapRequests)
      .set({ status: "expirado", updatedAt: now })
      .where(eq(shiftSwapRequests.id, swap.id));
    throw new Error(
      "O prazo de troca expirou (uma das datas já chegou em Europe/Lisbon)."
    );
  }

  const dayA = swap.requesterWorkDate;
  const dayB = swap.counterWorkDate;

  // Execute atomic transaction with optimistic status guard
  const completed = await db.transaction(async (tx) => {
    // 1. Optimistic lock: only transition if STILL 'aguarda_confirmacao_contraproposta'
    const [claimed] = await tx
      .update(shiftSwapRequests)
      .set({
        status: "concluido",
        confirmedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(shiftSwapRequests.id, swap.id),
          eq(shiftSwapRequests.status, "aguarda_confirmacao_contraproposta")
        )
      )
      .returning();

    if (!claimed) {
      throw new Error("Esta troca já foi processada anteriormente.");
    }

    // 2. Re-validate all 4 schedule cells inside the transaction
    const [reqDayA] = await tx
      .select()
      .from(scheduleDays)
      .where(
        and(eq(scheduleDays.userId, swap.requesterUserId), eq(scheduleDays.workDate, dayA))
      )
      .limit(1);
    const [tgtDayA] = await tx
      .select()
      .from(scheduleDays)
      .where(
        and(eq(scheduleDays.userId, swap.targetUserId), eq(scheduleDays.workDate, dayA))
      )
      .limit(1);
    const [reqDayB] = await tx
      .select()
      .from(scheduleDays)
      .where(
        and(eq(scheduleDays.userId, swap.requesterUserId), eq(scheduleDays.workDate, dayB))
      )
      .limit(1);
    const [tgtDayB] = await tx
      .select()
      .from(scheduleDays)
      .where(
        and(eq(scheduleDays.userId, swap.targetUserId), eq(scheduleDays.workDate, dayB))
      )
      .limit(1);

    if (!reqDayA || !tgtDayA || !reqDayB || !tgtDayB) {
      throw new Error("A escala de uma das datas mudou entretanto. As agendas foram preservadas.");
    }

    if (
      reqDayA.dayStatus !== "trabalho" ||
      reqDayA.shiftCode !== swap.requesterShiftSnapshot.shiftCode ||
      tgtDayA.dayStatus !== "descanso" ||
      tgtDayB.dayStatus !== "trabalho" ||
      tgtDayB.shiftCode !== swap.counterShiftSnapshot!.shiftCode ||
      reqDayB.dayStatus !== "descanso"
    ) {
      throw new Error(
        "Conflito detetado: um dos turnos ou dias de descanso foi alterado entretanto. As agendas foram preservadas."
      );
    }

    // 3. Re-validate zero punches on involved days
    const punches = await tx
      .select({ id: timePunches.id })
      .from(timePunches)
      .where(
        and(
          inArray(timePunches.userId, [swap.requesterUserId, swap.targetUserId]),
          inArray(timePunches.workDate, [dayA, dayB])
        )
      )
      .limit(1);
    if (punches.length > 0) {
      throw new Error("Existem marcações de ponto numa das datas. A troca foi cancelada.");
    }

    // 4. Perform the atomic 4-cell swap!
    // Day A: Requester -> Descanso, Target -> Requester's shift
    await tx
      .update(scheduleDays)
      .set({
        shiftCode: "descanso",
        dayStatus: "descanso",
        blocksJson: [],
        absenceType: "troca",
        confirmed: true,
        updatedBy: requesterUserId,
        updatedAt: now,
      })
      .where(eq(scheduleDays.id, reqDayA.id));

    await tx
      .update(scheduleDays)
      .set({
        shiftCode: swap.requesterShiftSnapshot.shiftCode,
        dayStatus: "trabalho",
        blocksJson: swap.requesterShiftSnapshot.blocks,
        absenceType: "troca",
        confirmed: true,
        updatedBy: requesterUserId,
        updatedAt: now,
      })
      .where(eq(scheduleDays.id, tgtDayA.id));

    // Day B: Target -> Descanso, Requester -> Target's shift
    await tx
      .update(scheduleDays)
      .set({
        shiftCode: "descanso",
        dayStatus: "descanso",
        blocksJson: [],
        absenceType: "troca",
        confirmed: true,
        updatedBy: requesterUserId,
        updatedAt: now,
      })
      .where(eq(scheduleDays.id, tgtDayB.id));

    await tx
      .update(scheduleDays)
      .set({
        shiftCode: swap.counterShiftSnapshot!.shiftCode,
        dayStatus: "trabalho",
        blocksJson: swap.counterShiftSnapshot!.blocks,
        absenceType: "troca",
        confirmed: true,
        updatedBy: requesterUserId,
        updatedAt: now,
      })
      .where(eq(scheduleDays.id, reqDayB.id));

    // 5. Cancel any other open conflicting swaps touching these users+dates
    await tx
      .update(shiftSwapRequests)
      .set({
        status: "cancelado",
        decisionNote: "Cancelado automaticamente devido a conflito com outra troca concluída.",
        updatedAt: now,
      })
      .where(
        and(
          inArray(shiftSwapRequests.status, [
            "aguarda_colega",
            "aguarda_confirmacao_contraproposta",
          ]),
          or(
            eq(shiftSwapRequests.requesterWorkDate, dayA),
            eq(shiftSwapRequests.requesterWorkDate, dayB),
            eq(shiftSwapRequests.counterWorkDate, dayA),
            eq(shiftSwapRequests.counterWorkDate, dayB)
          )
        )
      );

    return claimed;
  });

  // Notify both colleagues + RH
  const [reqUser] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, swap.requesterUserId))
    .limit(1);
  const [tgtUser] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, swap.targetUserId))
    .limit(1);

  const summaryMsg = `Troca concluída entre ${reqUser?.name ?? "Colaborador"} (${formatDatePt(dayA)}) e ${tgtUser?.name ?? "Colega"} (${formatDatePt(dayB)}). Ambas as agendas foram atualizadas.`;

  await createNotification({
    userId: swap.requesterUserId,
    category: "troca",
    title: "Troca de escala concluída",
    body: summaryMsg,
    targetUrl: "/agenda",
  });
  await createNotification({
    userId: swap.targetUserId,
    category: "troca",
    title: "Troca de escala concluída",
    body: summaryMsg,
    targetUrl: "/agenda",
  });
  await notifyAllHrUsers({
    category: "troca",
    title: "Troca de escala concluída",
    body: summaryMsg,
    targetUrl: "/rh",
  });

  await logAudit({
    actorUserId: requesterUserId,
    targetUserId: swap.targetUserId,
    entityType: "swap",
    entityId: swap.id,
    action: "complete_swap_atomic",
    details: { dayA, dayB },
  });

  return completed;
}

export async function listSwapsForUser(userId: string, now: Date = new Date()) {
  await expireOverdueSwaps(now);
  const db = await getDb();
  const rows = await db
    .select()
    .from(shiftSwapRequests)
    .where(
      or(
        eq(shiftSwapRequests.requesterUserId, userId),
        eq(shiftSwapRequests.targetUserId, userId)
      )
    )
    .orderBy(desc(shiftSwapRequests.createdAt));

  const userIds = Array.from(
    new Set(rows.flatMap((r) => [r.requesterUserId, r.targetUserId]))
  );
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
    requesterName: nameMap.get(r.requesterUserId) ?? "Colaborador",
    targetName: nameMap.get(r.targetUserId) ?? "Colega",
    statusLabel: SWAP_STATUS_LABELS_PT[r.status] ?? r.status,
  }));
}

export async function listAllSwapsForHr(now: Date = new Date()) {
  await expireOverdueSwaps(now);
  const db = await getDb();
  const rows = await db
    .select()
    .from(shiftSwapRequests)
    .orderBy(desc(shiftSwapRequests.createdAt))
    .limit(100);

  const userIds = Array.from(
    new Set(rows.flatMap((r) => [r.requesterUserId, r.targetUserId]))
  );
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
    requesterName: nameMap.get(r.requesterUserId) ?? "Colaborador",
    targetName: nameMap.get(r.targetUserId) ?? "Colega",
    statusLabel: SWAP_STATUS_LABELS_PT[r.status] ?? r.status,
  }));
}
