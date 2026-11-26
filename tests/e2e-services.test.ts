import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDb } from "@/db";
import { createUserAccount } from "@/lib/auth";
import { getLegendEntry } from "@/lib/legend";
import {
  correctPunchForUser,
  dispatchDueReminders,
  getMonthScheduleForUser,
  getReportForUser,
  previewReimportDiffForUser,
  recordPunchForUser,
  saveMonthScheduleForUser,
} from "@/lib/services";
import { generateReportCsv } from "@/lib/reports";
import { generateIcsCalendar } from "@/lib/reminders";
import { lisbonLocalToUtc } from "@/lib/timezone";

describe("Fluxo completo E2E (isolamento, duplo toque, almoço, correção, reimportação, lembretes)", () => {
  beforeEach(async () => {
    process.env.DATABASE_URL = "pglite://memory";
    await resetTestDb();
  });

  it("garante isolamento estrito entre duas contas, duplo toque idempotente, cálculo com almoço, correções e reimportação com preservação de pontos", async () => {
    const contaA = await createUserAccount({
      name: "Sofia Almeida",
      email: "sofia.teste@exemplo.pt",
      password: "PasswordSegura123",
    });
    const contaB = await createUserAccount({
      name: "Miguel Ferreira",
      email: "miguel.teste@exemplo.pt",
      password: "OutraPassword123",
    });

    const bege = getLegendEntry("bege"); // 08:30-12:30 e 14:00-17:30 (7h30 = 450 min)
    const descanso = getLegendEntry("descanso");
    const ferias = getLegendEntry("ferias");

    // 1. Guardar escala mensal aprovada da Conta A (Dezembro 2026)
    await saveMonthScheduleForUser(contaA.id, {
      year: 2026,
      month: 12,
      weekly37hRuleNote:
        "Para acertarem as 37h/semana, as ajudantes de ação direta, fazem menos 6 minutos cada dia.",
      weekly37hRuleConfirmed: false,
      days: [
        {
          workDate: "2026-12-01",
          shiftCode: bege.code,
          dayStatus: "trabalho",
          blocks: bege.blocks,
          isResource: false,
          resourceNeedsConfirmation: false,
          annotations: [],
          needsReview: false,
          confirmed: true,
        },
        {
          workDate: "2026-12-02",
          shiftCode: bege.code,
          dayStatus: "trabalho",
          blocks: bege.blocks,
          isResource: false,
          resourceNeedsConfirmation: false,
          annotations: [],
          needsReview: false,
          confirmed: true,
        },
        {
          workDate: "2026-12-05",
          shiftCode: descanso.code,
          dayStatus: "descanso",
          blocks: [],
          isResource: true,
          resourceNeedsConfirmation: true,
          annotations: [],
          needsReview: true,
          confirmed: false, // Unconfirmed -> must NOT trigger reminders or ICS!
        },
        {
          workDate: "2026-12-28",
          shiftCode: ferias.code,
          dayStatus: "ferias",
          blocks: [],
          isResource: false,
          resourceNeedsConfirmation: false,
          annotations: [],
          needsReview: false,
          confirmed: true,
        },
      ],
    });

    // 2. Isolamento: Conta B não vê nada da Conta A
    const scheduleB = await getMonthScheduleForUser(contaB.id, 2026, 12);
    expect(scheduleB.schedule).toBeNull();
    expect(scheduleB.days).toHaveLength(0);

    // 3. Duplo toque em Confirmar: só cria UMA marcação
    const firstTap = await recordPunchForUser(contaA.id, {
      workDate: "2026-12-01",
      actionType: "clock_in",
      plannedTime: "08:30",
      recordedAtUtc: lisbonLocalToUtc("2026-12-01", "08:30"),
      idempotencyKey: "2026-12-01:clock_in:1",
    });
    const doubleTap = await recordPunchForUser(contaA.id, {
      workDate: "2026-12-01",
      actionType: "clock_in",
      plannedTime: "08:30",
      recordedAtUtc: lisbonLocalToUtc("2026-12-01", "08:31"),
      idempotencyKey: "2026-12-01:clock_in:1",
    });
    expect(firstTap.duplicate).toBe(false);
    expect(doubleTap.duplicate).toBe(true);
    expect(doubleTap.punch.id).toBe(firstTap.punch.id);

    // Completar as 4 marcações do dia 2026-12-01 (com 1h30 de almoço excluído)
    await recordPunchForUser(contaA.id, {
      workDate: "2026-12-01",
      actionType: "break_start",
      plannedTime: "12:30",
      recordedAtUtc: lisbonLocalToUtc("2026-12-01", "12:30"),
    });
    await recordPunchForUser(contaA.id, {
      workDate: "2026-12-01",
      actionType: "break_end",
      plannedTime: "14:00",
      recordedAtUtc: lisbonLocalToUtc("2026-12-01", "14:00"),
    });
    const clockOut = await recordPunchForUser(contaA.id, {
      workDate: "2026-12-01",
      actionType: "clock_out",
      plannedTime: "17:30",
      recordedAtUtc: lisbonLocalToUtc("2026-12-01", "17:45"),
    });

    // 4. Correção de marcação: Conta B não pode corrigir ponto da Conta A!
    const forbiddenCorrection = await correctPunchForUser(
      contaB.id,
      clockOut.punch.id,
      "17:30",
      "Tentativa indevida"
    );
    expect(forbiddenCorrection).toBeNull();

    // Conta A corrige saída de 17:45 para 17:30 preservando original e motivo
    const corrected = await correctPunchForUser(
      contaA.id,
      clockOut.punch.id,
      "17:30",
      "Esqueci-me de confirmar logo à saída"
    );
    expect(corrected).not.toBeNull();
    expect(corrected!.originalRecordedAtUtc).not.toBeNull();
    expect(corrected!.correctionReason).toBe("Esqueci-me de confirmar logo à saída");

    // Dia 2026-12-02 com ponto INCOMPLETO (só Entrada -> não conta como horas confirmadas!)
    await recordPunchForUser(contaA.id, {
      workDate: "2026-12-02",
      actionType: "clock_in",
      plannedTime: "08:30",
      recordedAtUtc: lisbonLocalToUtc("2026-12-02", "08:30"),
    });

    // 5. Relatório: valida cálculo com almoço excluído e destaque de dia incompleto
    const reportA = await getReportForUser(
      contaA.id,
      "2026-12-01",
      "2026-12-31",
      new Date("2026-12-10T12:00:00Z")
    );
    expect(reportA.plannedWorkDays).toBe(2);
    expect(reportA.completePunchDays).toBe(1);
    expect(reportA.incompletePunchDays).toBe(1);
    expect(reportA.restDays).toBe(1);
    expect(reportA.vacationDays).toBe(1);
    expect(reportA.totalPlannedMinutes).toBe(900); // 2 * 450 min
    expect(reportA.totalWorkedMinutes).toBe(450); // Apenas o dia completo (almoço excluído!)

    const csv = generateReportCsv(reportA);
    expect(csv).toContain("01/12/2026");
    expect(csv).toContain("7h30");
    expect(csv).toContain("incompleto");

    // Relatório da Conta B continua vazio
    const reportB = await getReportForUser(contaB.id, "2026-12-01", "2026-12-31");
    expect(reportB.rows).toHaveLength(0);

    // 6. Reimportação do mesmo mês: mostra diferenças e PRESERVA todos os pontos já marcados!
    const verde = getLegendEntry("verde");
    const incomingDays = [
      {
        workDate: "2026-12-01",
        shiftCode: verde.code, // alterado de Bege -> Verde
        dayStatus: "trabalho" as const,
        blocks: verde.blocks,
        isResource: false,
        resourceNeedsConfirmation: false,
        annotations: [],
        needsReview: false,
        confirmed: true,
      },
      {
        workDate: "2026-12-02",
        shiftCode: bege.code,
        dayStatus: "trabalho" as const,
        blocks: bege.blocks,
        isResource: false,
        resourceNeedsConfirmation: false,
        annotations: [],
        needsReview: false,
        confirmed: true,
      },
    ];

    const diffPreview = await previewReimportDiffForUser(
      contaA.id,
      2026,
      12,
      incomingDays
    );
    expect(diffPreview.alreadyExists).toBe(true);
    expect(diffPreview.diffs).toHaveLength(1);
    expect(diffPreview.diffs[0].workDate).toBe("2026-12-01");
    expect(diffPreview.diffs[0].hasExistingPunches).toBe(true);
    expect(diffPreview.preservedPunchesCount).toBe(5);

    await saveMonthScheduleForUser(contaA.id, {
      year: 2026,
      month: 12,
      days: incomingDays,
    });

    const afterReimport = await getMonthScheduleForUser(contaA.id, 2026, 12);
    // All 5 punches preserved!
    expect(afterReimport.punches).toHaveLength(5);

    // 7. ICS export includes confirmed days and excludes unconfirmed day 2026-12-05
    const ics = generateIcsCalendar(afterReimport.days, 5);
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("BEGIN:VALARM");
    expect(ics).not.toContain("20261205");

    // 8. Dispatch deduplication: calling twice at 07:55 UTC (5 min before 08:00 Verde clock_in)
    const run1 = await dispatchDueReminders(new Date("2026-12-01T07:56:00Z"), 10);
    const run2 = await dispatchDueReminders(new Date("2026-12-01T07:57:00Z"), 10);
    expect(run1.evaluated).toBeGreaterThanOrEqual(1);
    expect(run2.deduplicatedCount).toBeGreaterThanOrEqual(1);
  });
});
