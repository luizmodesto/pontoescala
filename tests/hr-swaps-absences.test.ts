import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDb } from "@/db";
import {
  authenticateByIdentifier,
  createUserAccount,
  setPinForUser,
  verifyPinForUser,
} from "@/lib/auth";
import { getLegendEntry } from "@/lib/legend";
import {
  createOrUpdateEmployeeProfileByHr,
  getHrEmployeeReport,
  linkProfileToUserByHr,
  previewFullSheetPublishByHr,
  publishFullSheetByHr,
  recordOvertimeByHr,
} from "@/lib/hr-service";
import {
  createSwapRequest,
  finalizeSwapRequest,
  listEligibleCounterDates,
  listEligibleSwapColleagues,
  respondToSwapRequest,
} from "@/lib/swaps-service";
import {
  createAbsenceRequest,
  decideAbsenceRequestByHr,
  listEligibleCompensationDates,
} from "@/lib/absences-service";
import { listNotificationsForUser } from "@/lib/notifications-service";
import { getMonthScheduleForUser, recordPunchForUser } from "@/lib/services";
import { matchRowsToProfiles } from "@/lib/schedule-parser";
import { lisbonLocalToUtc } from "@/lib/timezone";

describe("RH, Login/Username/PIN, Publicação, Trocas (3 passos + concorrência), Ausências e Horas Extra", () => {
  beforeEach(async () => {
    process.env.DATABASE_URL = "pglite://memory";
    await resetTestDb();
  });

  it("valida login por e-mail ou username (case-insensitive), bloqueio após tentativas e PIN de 4 dígitos", async () => {
    const user = await createUserAccount({
      name: "Sofia Almeida",
      email: "sofia@exemplo.pt",
      username: "Sofia.A",
      password: "PasswordSegura123",
    });

    // Login by username ignoring case
    const byUser = await authenticateByIdentifier("sofia.a", "PasswordSegura123");
    expect(byUser.ok).toBe(true);

    // Login by email still works
    const byEmail = await authenticateByIdentifier("SOFIA@exemplo.pt", "PasswordSegura123");
    expect(byEmail.ok).toBe(true);

    // 4-digit PIN setup, validation and lockout after 5 wrong attempts
    await setPinForUser(user.id, "4829");
    expect((await verifyPinForUser(user.id, "4829")).ok).toBe(true);

    for (let i = 0; i < 4; i++) {
      const bad = await verifyPinForUser(user.id, "0000");
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.requireFullLogin).toBe(false);
    }
    const fifth = await verifyPinForUser(user.id, "0000");
    expect(fifth.ok).toBe(false);
    if (!fifth.ok) expect(fifth.requireFullLogin).toBe(true);
  });

  it("executa fluxo completo: RH publica folha fictícia, troca dia 27 pedida no dia 26, bloqueio dia 27, recusa, concorrência, ausência com compensação, horas extra e reimportação", async () => {
    // 1. Criar 1 conta RH e 2 contas de colaborador
    const rh = await createUserAccount({
      name: "Helena RH",
      email: "rh@exemplo.pt",
      username: "helena.rh",
      password: "PasswordRH123",
      role: "rh",
    });
    const colabA = await createUserAccount({
      name: "Sofia Almeida",
      email: "sofia.a@exemplo.pt",
      username: "sofia",
      password: "Password123",
      role: "colaborador",
      employeeCode: "C001",
    });
    const colabB = await createUserAccount({
      name: "Beatriz Nogueira",
      email: "beatriz.n@exemplo.pt",
      username: "beatriz",
      password: "Password123",
      role: "colaborador",
      employeeCode: "C002",
    });

    // Perfil sem conta ainda (preparação de escala por RH + ligação confirmada)
    const unlinkedProfile = await createOrUpdateEmployeeProfileByHr(rh.id, {
      name: "Carla Mendes",
      jobTitle: "Ajudante de Ação Direta",
      employeeCode: "C003",
    });

    // Test safe profile matching (exact code, exact name, similar name stays pendente!)
    const matches = matchRowsToProfiles(
      [
        { rowIndex: 0, detectedName: "Sofia Almeida", detectedCode: "C001" },
        { rowIndex: 1, detectedName: "Beatriz Nogueira" },
        { rowIndex: 2, detectedName: "Sofia Almeid" }, // Similar/typo -> MUST stay pendente!
      ],
      [
        { profileId: "p1", userId: colabA.id, name: "Sofia Almeida", employeeCode: "C001" },
        { profileId: "p2", userId: colabB.id, name: "Beatriz Nogueira", employeeCode: "C002" },
      ]
    );
    expect(matches[0].status).toBe("sugerido_codigo");
    expect(matches[1].status).toBe("sugerido_nome");
    expect(matches[2].status).toBe("pendente");
    expect(matches[2].matchedUserId).toBeNull();

    const bege = getLegendEntry("bege");
    const verde = getLegendEntry("verde");
    const descanso = getLegendEntry("descanso");

    // 2. RH publica folha fictícia de Dezembro 2026 para Colab A, Colab B e perfil ainda sem conta
    const buildDay = (workDate: string, entry: ReturnType<typeof getLegendEntry>) => ({
      workDate,
      shiftCode: entry.code,
      dayStatus: entry.dayStatus,
      blocks: entry.blocks,
      isResource: false,
      resourceNeedsConfirmation: false,
      annotations: [],
      needsReview: false,
      confirmed: true,
    });

    const publishRes = await publishFullSheetByHr(rh.id, {
      year: 2026,
      month: 12,
      rows: [
        {
          rowIndex: 0,
          detectedName: "Sofia Almeida",
          userId: colabA.id,
          days: [
            buildDay("2026-12-15", bege), // para teste de ausência no próprio dia
            buildDay("2026-12-18", descanso), // compensação elegível
            buildDay("2026-12-27", bege), // turno para troca
            buildDay("2026-12-29", descanso), // descanso para contraproposta da Colab B
          ],
        },
        {
          rowIndex: 1,
          detectedName: "Beatriz Nogueira",
          userId: colabB.id,
          days: [
            buildDay("2026-12-15", descanso),
            buildDay("2026-12-27", descanso), // elegível para cobrir dia 27 da Sofia
            buildDay("2026-12-29", verde), // turno futuro da Beatriz para contraproposta
          ],
        },
        {
          rowIndex: 2,
          detectedName: "Carla Mendes",
          profileId: unlinkedProfile.id,
          userId: null, // perfil ainda sem conta -> guardado em pendingScheduleJson!
          days: [buildDay("2026-12-27", verde)],
        },
      ],
    });
    expect(publishRes.published).toHaveLength(2);
    expect(publishRes.pending).toHaveLength(1);

    // Colab A recebeu notificação de escala publicada na caixa in-app
    const notifA = await listNotificationsForUser(colabA.id);
    expect(notifA.unreadCount).toBeGreaterThanOrEqual(1);

    // Quando Carla cria conta e RH confirma ligação, escala preparada é materializada
    const colabC = await createUserAccount({
      name: "Carla Mendes",
      email: "carla.m@exemplo.pt",
      password: "Password123",
    });
    const linked = await linkProfileToUserByHr(rh.id, unlinkedProfile.id, colabC.id);
    expect(linked.materializedMonths).toBe(1);

    // 3. Bloqueio de troca no próprio dia 27 (hora de Lisboa: 2026-12-27 00:05)
    const onDay27 = new Date("2026-12-27T00:05:00Z");
    await expect(
      createSwapRequest(
        colabA.id,
        { requesterWorkDate: "2026-12-27", targetUserId: colabB.id },
        onDay27
      )
    ).rejects.toThrow(/23:59 do dia anterior/);

    // 4. Recusa de troca sem alteração de agenda (no dia 26 às 22:00 Lisboa)
    const onDay26 = new Date("2026-12-26T22:00:00Z");
    const eligible = await listEligibleSwapColleagues(colabA.id, "2026-12-27", onDay26);
    expect(eligible.some((e) => e.userId === colabB.id)).toBe(true);

    const swapToRefuse = await createSwapRequest(
      colabA.id,
      { requesterWorkDate: "2026-12-27", targetUserId: colabB.id },
      onDay26
    );
    const refused = await respondToSwapRequest(
      colabB.id,
      swapToRefuse.id,
      { accept: false, note: "Indisponível" },
      onDay26
    );
    expect(refused.status).toBe("recusado");
    // Agenda da Sofia dia 27 mantém-se Bege
    const afterRefuseA = await getMonthScheduleForUser(colabA.id, 2026, 12);
    expect(afterRefuseA.days.find((d) => d.workDate === "2026-12-27")?.shiftCode).toBe("bege");

    // 5. Troca do dia 27 pedida no dia 26 + Contraproposta dia 29 + Duas confirmações concorrentes!
    const swap2 = await createSwapRequest(
      colabA.id,
      { requesterWorkDate: "2026-12-27", targetUserId: colabB.id },
      onDay26
    );
    const counterOptions = await listEligibleCounterDates(swap2.id, colabB.id, onDay26);
    expect(counterOptions.some((c) => c.workDate === "2026-12-29")).toBe(true);

    const acceptedStep2 = await respondToSwapRequest(
      colabB.id,
      swap2.id,
      { accept: true, counterWorkDate: "2026-12-29" },
      onDay26
    );
    expect(acceptedStep2.status).toBe("aguarda_confirmacao_contraproposta");

    // Dois cliques / pedidos concorrentes em Step 3: apenas UM pode concluir!
    const results = await Promise.allSettled([
      finalizeSwapRequest(colabA.id, swap2.id, { confirm: true }, onDay26),
      finalizeSwapRequest(colabA.id, swap2.id, { confirm: true }, onDay26),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // Verificar troca aplicada nas duas agendas
    const afterSwapA = await getMonthScheduleForUser(colabA.id, 2026, 12);
    const afterSwapB = await getMonthScheduleForUser(colabB.id, 2026, 12);
    expect(afterSwapA.days.find((d) => d.workDate === "2026-12-27")?.dayStatus).toBe("descanso");
    expect(afterSwapA.days.find((d) => d.workDate === "2026-12-29")?.shiftCode).toBe("verde");
    expect(afterSwapB.days.find((d) => d.workDate === "2026-12-27")?.shiftCode).toBe("bege");
    expect(afterSwapB.days.find((d) => d.workDate === "2026-12-29")?.dayStatus).toBe("descanso");

    // 6. Reimportação depois da troca: deteta conflito 'troca_aprovada' e preserva exceção aprovada!
    const reimportPreview = await previewFullSheetPublishByHr(2026, 12, [
      {
        rowIndex: 0,
        detectedName: "Sofia Almeida",
        userId: colabA.id,
        days: [buildDay("2026-12-27", bege)], // folha original tinha Bege no dia 27
      },
    ]);
    expect(reimportPreview.conflicts.some((c) => c.conflictType === "troca_aprovada")).toBe(
      true
    );
    await publishFullSheetByHr(rh.id, {
      year: 2026,
      month: 12,
      preserveApprovedExceptions: true,
      rows: [
        {
          rowIndex: 0,
          detectedName: "Sofia Almeida",
          userId: colabA.id,
          days: [buildDay("2026-12-27", bege)],
        },
      ],
    });
    const afterReimportA = await getMonthScheduleForUser(colabA.id, 2026, 12);
    expect(afterReimportA.days.find((d) => d.workDate === "2026-12-27")?.dayStatus).toBe(
      "descanso"
    );

    // 7. Ausência comunicada NO PRÓPRIO DIA (2026-12-15) com compensação (2026-12-18) + aprovação RH
    const onDay15 = new Date("2026-12-15T07:30:00Z");
    const compDates = await listEligibleCompensationDates(colabA.id, "2026-12-15", onDay15);
    expect(compDates).toContain("2026-12-18");

    const absReq = await createAbsenceRequest(
      colabA.id,
      {
        requestType: "ausencia",
        workDate: "2026-12-15",
        reason: "Consulta médica urgente (motivo privado)",
        proposedCompensationDate: "2026-12-18",
      },
      onDay15
    );
    // Lock-screen safe push body for RH MUST NOT contain the private medical reason!
    const rhNotifs = await listNotificationsForUser(rh.id);
    const absNotif = rhNotifs.items.find((n) => n.category === "ausencia");
    expect(absNotif?.pushSafeBody).not.toContain("Consulta médica");

    const approvedAbs = await decideAbsenceRequestByHr(
      rh.id,
      absReq.id,
      { approve: true, approvedCompensationDate: "2026-12-18" },
      onDay15
    );
    expect(approvedAbs.status).toBe("aprovado");
    expect(approvedAbs.leavesUncoveredShift).toBe(true);

    const afterAbsA = await getMonthScheduleForUser(colabA.id, 2026, 12);
    expect(afterAbsA.days.find((d) => d.workDate === "2026-12-15")?.absenceType).toBe(
      "ausencia_aprovada"
    );
    expect(afterAbsA.days.find((d) => d.workDate === "2026-12-18")?.dayStatus).toBe(
      "trabalho"
    );
    expect(afterAbsA.days.find((d) => d.workDate === "2026-12-18")?.absenceType).toBe(
      "compensacao"
    );

    // 8. Horas extraordinárias lançadas por RH sem dupla contagem com marcações reais
    await recordPunchForUser(colabA.id, {
      workDate: "2026-12-18",
      actionType: "clock_in",
      recordedAtUtc: lisbonLocalToUtc("2026-12-18", "08:30"),
    });
    await recordPunchForUser(colabA.id, {
      workDate: "2026-12-18",
      actionType: "break_start",
      recordedAtUtc: lisbonLocalToUtc("2026-12-18", "12:30"),
    });
    await recordPunchForUser(colabA.id, {
      workDate: "2026-12-18",
      actionType: "break_end",
      recordedAtUtc: lisbonLocalToUtc("2026-12-18", "14:00"),
    });
    await recordPunchForUser(colabA.id, {
      workDate: "2026-12-18",
      actionType: "clock_out",
      recordedAtUtc: lisbonLocalToUtc("2026-12-18", "18:00"), // 30 min além das 17:30 já no ponto
    });

    // RH lança extra 17:30-18:30 (60 min), mas 17:30-18:00 já está no ponto real -> só +30 min não sobrepostos!
    await recordOvertimeByHr(rh.id, {
      userId: colabA.id,
      workDate: "2026-12-18",
      startTime: "17:30",
      endTime: "18:30",
      notes: "Apoio extraordinário no fecho",
    });

    const hrRep = await getHrEmployeeReport(
      colabA.id,
      "2026-12-01",
      "2026-12-31",
      new Date("2026-12-20T12:00:00Z")
    );
    expect(hrRep.totalWorkedMinutes).toBe(480); // 4h + 4h
    expect(hrRep.totalOvertimeMinutes).toBe(60);
    expect(hrRep.totalNonOverlappingOvertimeMinutes).toBe(30);
    expect(hrRep.overlapWarningCount).toBe(1);
    expect(hrRep.combinedTotalMinutes).toBe(510); // 480 + 30 (sem duplicar 17:30-18:00!)
  });
});
