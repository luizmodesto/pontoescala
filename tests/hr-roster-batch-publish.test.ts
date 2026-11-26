import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDb } from "@/db";
import {
  authenticateByIdentifier,
  changePasswordForUser,
  createUserAccount,
} from "@/lib/auth";
import { getLegendEntry } from "@/lib/legend";
import {
  createOrUpdateEmployeeProfileByHr,
  ensureDefaultShiftTemplates,
  issueTemporaryCredentialByHr,
  publishFullSheetByHr,
} from "@/lib/hr-service";
import { listNotificationsForUser } from "@/lib/notifications-service";
import { matchRowsToProfiles } from "@/lib/schedule-parser";
import {
  getDaySnapshotForUser,
  getMonthScheduleForUser,
  getReportForUser,
} from "@/lib/services";

describe("Cadastro RH, credencial temporária, legenda DB e publicação mensal em lote", () => {
  beforeEach(async () => {
    process.env.DATABASE_URL = "pglite://memory";
    await resetTestDb();
  });

  it("cria modelos de legenda idempotentes, emite credencial temporária com alteração obrigatória, aceita alias sem espaço e publica folha em lote sem duplicar notificações", async () => {
    // 1. Conta RH
    const rh = await createUserAccount({
      name: "Gestora RH",
      email: "rh.teste@exemplo.pt",
      username: "gestora.rh",
      password: "PasswordRH123",
      role: "rh",
    });

    // 2. Modelos de legenda idempotentes (repetir não duplica)
    const t1 = await ensureDefaultShiftTemplates(rh.id);
    const t2 = await ensureDefaultShiftTemplates(rh.id);
    expect(t1.length).toBe(9);
    expect(t2.length).toBe(9);
    expect(t1.some((t) => t.code === "bege")).toBe(true);
    expect(t1.some((t) => t.code === "recurso")).toBe(true);
    expect(t1.some((t) => t.code === "anotacao_1_3")).toBe(true);

    // 3. Criar 2 perfis fictícios (sem e-mail!) + alias sem espaço ("ZeliaFaria")
    const prof1 = await createOrUpdateEmployeeProfileByHr(rh.id, {
      name: "Ana Filomena",
      username: "anafilomena",
    });
    const prof2 = await createOrUpdateEmployeeProfileByHr(rh.id, {
      name: "Zelia Faria",
      username: "zelia",
      sheetAliases: ["ZeliaFaria"],
    });

    // 4. Emitir credencial temporária para Ana Filomena (acesso só por username, sem e-mail!)
    const cred1 = await issueTemporaryCredentialByHr(rh.id, prof1.id);
    expect(cred1.username).toBe("anafilomena");
    expect(cred1.newlyActivated).toBe(true);

    const cred2 = await issueTemporaryCredentialByHr(rh.id, prof2.id);
    expect(cred2.username).toBe("zelia");

    // Login com credencial temporária exige alteração no primeiro acesso
    const firstLogin = await authenticateByIdentifier("ANAFILOMENA", cred1.temporaryPassword);
    expect(firstLogin.ok).toBe(true);
    if (firstLogin.ok) {
      expect(firstLogin.user.mustChangePassword).toBe(true);
      expect(firstLogin.user.email).toBeNull();
    }

    // Colaboradora define a sua palavra-passe definitiva
    await changePasswordForUser(cred1.userId, "MinhaSenha2026");
    const secondLogin = await authenticateByIdentifier("anafilomena", "MinhaSenha2026");
    expect(secondLogin.ok).toBe(true);
    if (secondLogin.ok) {
      expect(secondLogin.user.mustChangePassword).toBe(false);
    }

    // 5. Associação automática aceita "ZeliaFaria" sem espaço para "Zelia Faria"
    const matched = matchRowsToProfiles(
      [
        { rowIndex: 0, detectedName: "Ana Filomena" },
        { rowIndex: 1, detectedName: "ZeliaFaria" },
      ],
      [
        { profileId: prof1.id, userId: cred1.userId, name: "Ana Filomena", employeeCode: null },
        {
          profileId: prof2.id,
          userId: cred2.userId,
          name: "Zelia Faria",
          employeeCode: null,
          sheetAliases: ["ZeliaFaria"],
        },
      ]
    );
    expect(matched[0].matchedUserId).toBe(cred1.userId);
    expect(matched[1].matchedUserId).toBe(cred2.userId);

    // 6. Publicar folha completa de Dezembro 2026 em lote para as duas colaboradoras
    const bege = getLegendEntry("bege"); // 08:30-12:30 e 14:00-17:30
    const verde = getLegendEntry("verde"); // 08:00-12:30 e 15:30-18:30
    const descanso = getLegendEntry("descanso");

    const publishPayload = {
      year: 2026,
      month: 12,
      rows: [
        {
          rowIndex: 0,
          detectedName: "Ana Filomena",
          userId: cred1.userId,
          days: [
            {
              workDate: "2026-12-01",
              shiftCode: bege.code,
              dayStatus: "trabalho" as const,
              blocks: bege.blocks,
              isResource: false,
              resourceNeedsConfirmation: false,
              annotations: [],
              needsReview: false,
              confirmed: true,
            },
            {
              workDate: "2026-12-02",
              shiftCode: descanso.code,
              dayStatus: "descanso" as const,
              blocks: [],
              isResource: false,
              resourceNeedsConfirmation: false,
              annotations: [],
              needsReview: false,
              confirmed: true,
            },
          ],
        },
        {
          rowIndex: 1,
          detectedName: "ZeliaFaria",
          userId: cred2.userId,
          days: [
            {
              workDate: "2026-12-01",
              shiftCode: verde.code,
              dayStatus: "trabalho" as const,
              blocks: verde.blocks,
              isResource: true,
              resourceNeedsConfirmation: false,
              annotations: ["3"],
              needsReview: false,
              confirmed: true,
            },
          ],
        },
      ],
    };

    const pub1 = await publishFullSheetByHr(rh.id, publishPayload);
    expect(pub1.published).toHaveLength(2);

    // Repetir a mesma publicação NÃO duplica notificações nem turnos!
    await publishFullSheetByHr(rh.id, publishPayload);

    const notifs1 = await listNotificationsForUser(cred1.userId);
    const notifs2 = await listNotificationsForUser(cred2.userId);
    expect(notifs1.items.filter((n) => n.category === "escala_publicada")).toHaveLength(1);
    expect(notifs2.items.filter((n) => n.category === "escala_publicada")).toHaveLength(1);
    expect(notifs1.items[0].title).toContain("dezembro 2026");
    expect(notifs1.items[0].targetUrl).toBe("/agenda?mes=2026-12");

    // Cada colaboradora vê apenas os seus próprios turnos
    const sched1 = await getMonthScheduleForUser(cred1.userId, 2026, 12);
    const sched2 = await getMonthScheduleForUser(cred2.userId, 2026, 12);
    expect(sched1.days).toHaveLength(2);
    expect(sched1.days[0].shiftCode).toBe("bege");
    expect(sched2.days).toHaveLength(1);
    expect(sched2.days[0].shiftCode).toBe("verde");

    // Hoje usa o turno publicado para preparar as 4 ações (turno com intervalo)
    const snap1 = await getDaySnapshotForUser(
      cred1.userId,
      "2026-12-01",
      new Date("2026-12-01T08:00:00Z")
    );
    expect(snap1.actions).toHaveLength(4);
    expect(snap1.actions.map((a) => a.planned.actionType)).toEqual([
      "clock_in",
      "break_start",
      "break_end",
      "clock_out",
    ]);

    // Relatórios refletem imediatamente dias e horas previstos
    const rep1 = await getReportForUser(cred1.userId, "2026-12-01", "2026-12-31");
    expect(rep1.plannedWorkDays).toBe(1);
    expect(rep1.totalPlannedMinutes).toBe(450); // 7h30
  });
});
