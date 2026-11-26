"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Shield,
  Users,
  CalendarDays,
  ClipboardList,
  FileBarChart2,
  Plus,
  Link2,
  KeyRound,
  CheckCircle2,
  XCircle,
  Edit3,
  Upload,
} from "lucide-react";
import { DEFAULT_WEEKLY_37H_NOTE, formatBlocksPt } from "@/lib/legend";
import { formatDatePt, formatMinutesAsDurationPt, getTodayLisbon } from "@/lib/timezone";
import { Alert, Button, Card, Modal, StatusBadge } from "@/components/ui/DesignSystem";

type Tab = "colaboradores" | "escalas" | "pedidos" | "relatorios";

interface LinkedUser {
  id: string;
  email: string | null;
  username: string | null;
  name: string;
  role: string;
  active: boolean;
}

interface HrProfile {
  id: string;
  userId: string | null;
  proposedUserId: string | null;
  name: string;
  username: string | null;
  sheetAliasesJson: string[];
  jobTitle: string | null;
  employeeCode: string | null;
  active: boolean;
  linkedUser: LinkedUser | null;
  proposedUser: LinkedUser | null;
}

interface ShiftTemplateItem {
  id: string;
  code: string;
  name: string;
  shortLabel: string;
  dayStatus: string;
  blocksJson: Array<{ start: string; end: string }>;
  hex: string;
  textHex: string;
  borderHex: string;
  description: string;
}

interface HrAbsence {
  id: string;
  userId: string;
  employeeName: string;
  requestType: "folga" | "ausencia";
  workDate: string;
  reason: string;
  proposedCompensationDate: string | null;
  noEligibleCompensation: boolean;
  approvedCompensationDate: string | null;
  hrDecisionNote: string | null;
  leavesUncoveredShift: boolean;
  status: string;
}

interface HrSwap {
  id: string;
  requesterName: string;
  targetName: string;
  requesterWorkDate: string;
  counterWorkDate: string | null;
  status: string;
  statusLabel: string;
}

interface HrReport {
  plannedWorkDays: number;
  completePunchDays: number;
  incompletePunchDays: number;
  totalPlannedMinutes: number;
  totalWorkedMinutes: number;
  totalOvertimeMinutes: number;
  totalNonOverlappingOvertimeMinutes: number;
  overlapWarningCount: number;
  combinedTotalMinutes: number;
  overtimeEntries: Array<{
    id: string;
    workDate: string;
    startTime: string | null;
    endTime: string | null;
    durationMinutes: number;
    overlapMinutes: number;
    notes: string;
  }>;
}

export function RhClient() {
  const [tab, setTab] = useState<Tab>("colaboradores");
  const [profiles, setProfiles] = useState<HrProfile[]>([]);
  const [allUsers, setAllUsers] = useState<LinkedUser[]>([]);
  const [templates, setTemplates] = useState<ShiftTemplateItem[]>([]);
  const [absences, setAbsences] = useState<HrAbsence[]>([]);
  const [swaps, setSwaps] = useState<HrSwap[]>([]);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // One-time temporary credential display
  const [issuedCred, setIssuedCred] = useState<{
    profileName: string;
    username: string;
    temporaryPassword: string;
  } | null>(null);

  // Create / edit profile state
  const [newName, setNewName] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newJobTitle, setNewJobTitle] = useState("");
  const [newCode, setNewCode] = useState("");
  const [editingProfile, setEditingProfile] = useState<HrProfile | null>(null);

  // Reports & Overtime state
  const [selectedUserId, setSelectedUserId] = useState("");
  const [reportMonth, setReportMonth] = useState(getTodayLisbon().slice(0, 7));
  const [hrReport, setHrReport] = useState<HrReport | null>(null);
  const [otDate, setOtDate] = useState(getTodayLisbon());
  const [otStart, setOtStart] = useState("");
  const [otEnd, setOtEnd] = useState("");
  const [otDuration, setOtDuration] = useState("60");
  const [otNotes, setOtNotes] = useState("");

  // Decision inputs for absence requests
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [decisionCompDates, setDecisionCompDates] = useState<Record<string, string>>({});

  const loadProfiles = useCallback(async () => {
    const res = await fetch("/api/hr/profiles", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setProfiles(data.profiles ?? []);
      setAllUsers(data.allUsers ?? []);
      if (!selectedUserId && data.allUsers?.length > 0) {
        setSelectedUserId(data.allUsers[0].id);
      }
    }
  }, [selectedUserId]);

  const loadTemplates = useCallback(async () => {
    const res = await fetch("/api/hr/templates", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setTemplates(data.templates ?? []);
    }
  }, []);

  const loadRequests = useCallback(async () => {
    const res = await fetch("/api/hr/requests", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setAbsences(data.absences ?? []);
      setSwaps(data.swaps ?? []);
    }
  }, []);

  const loadHrReport = useCallback(async () => {
    if (!selectedUserId) return;
    const res = await fetch(
      `/api/hr/reports?userId=${selectedUserId}&month=${reportMonth}`,
      { cache: "no-store" }
    );
    if (res.ok) {
      setHrReport(await res.json());
    }
  }, [selectedUserId, reportMonth]);

  useEffect(() => {
    loadProfiles();
    loadTemplates();
    loadRequests();
  }, [loadProfiles, loadTemplates, loadRequests]);

  useEffect(() => {
    if (tab === "relatorios" && selectedUserId) {
      loadHrReport();
    }
  }, [tab, selectedUserId, reportMonth, loadHrReport]);

  async function handleCreateProfile(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch("/api/hr/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newName,
        username: newUsername.trim() || null,
        jobTitle: newJobTitle.trim() || null,
        employeeCode: newCode.trim() || null,
        active: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error || "Erro ao criar perfil." });
      return;
    }
    setNewName("");
    setNewUsername("");
    setNewJobTitle("");
    setNewCode("");
    setMsg({
      type: "ok",
      text: "Perfil criado. Pode emitir credencial temporária ou associar a uma conta existente.",
    });
    await loadProfiles();
  }

  async function handleUpdateProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProfile) return;
    setMsg(null);
    const res = await fetch("/api/hr/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: editingProfile.id,
        name: editingProfile.name,
        email: editingProfile.linkedUser?.email ?? undefined,
        username: editingProfile.username,
        jobTitle: editingProfile.jobTitle,
        employeeCode: editingProfile.employeeCode,
        active: editingProfile.active,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error || "Erro ao atualizar perfil." });
      return;
    }
    setEditingProfile(null);
    setMsg({ type: "ok", text: "Perfil atualizado." });
    await loadProfiles();
  }

  async function handleLinkUser(profileId: string, targetUserId: string) {
    if (!targetUserId) return;
    setMsg(null);
    const res = await fetch("/api/hr/profiles", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId, targetUserId }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error || "Erro ao associar conta." });
      return;
    }
    setMsg({
      type: "ok",
      text: `Associação confirmada (${data.materializedMonths ?? 0} mês(es) preparados distribuídos).`,
    });
    await loadProfiles();
  }

  async function handleIssueCredential(profile: HrProfile) {
    setMsg(null);
    setIssuedCred(null);
    const res = await fetch("/api/hr/profiles/credentials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId: profile.id }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error || "Erro ao emitir credencial temporária." });
      return;
    }
    setIssuedCred({
      profileName: profile.name,
      username: data.username,
      temporaryPassword: data.temporaryPassword,
    });
    await loadProfiles();
  }

  async function handleDecideAbsence(reqItem: HrAbsence, approve: boolean) {
    setMsg(null);
    const note = decisionNotes[reqItem.id] ?? "";
    const compDate =
      decisionCompDates[reqItem.id] !== undefined
        ? decisionCompDates[reqItem.id] || null
        : reqItem.proposedCompensationDate;

    const res = await fetch("/api/hr/requests", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestId: reqItem.id,
        approve,
        approvedCompensationDate: approve ? compDate : undefined,
        hrDecisionNote: note || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error || "Erro ao decidir pedido." });
      return;
    }
    setMsg({
      type: "ok",
      text: approve
        ? `Pedido aprovado.${data.request?.leavesUncoveredShift ? " Atenção: este turno ficou sem outra cobertura." : ""}`
        : "Pedido recusado e colaborador notificado.",
    });
    await loadRequests();
  }

  async function handleRecordOvertime(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUserId) return;
    setMsg(null);
    const res = await fetch("/api/hr/overtime", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: selectedUserId,
        workDate: otDate,
        startTime: otStart || null,
        endTime: otEnd || null,
        durationMinutes: otStart && otEnd ? undefined : Number(otDuration),
        notes: otNotes,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error || "Erro ao lançar horas extraordinárias." });
      return;
    }
    setOtNotes("");
    setOtStart("");
    setOtEnd("");
    setMsg({ type: "ok", text: "Horas extraordinárias lançadas e registadas na auditoria." });
    await loadHrReport();
  }

  return (
    <div className="space-y-4">
      <div className="ds-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="h-10 w-10 rounded-[10px] bg-[#15354A] text-white flex items-center justify-center shrink-0">
            <Shield className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-[24px] font-bold text-[#15354A]">
              Área de RH — Administração
            </h1>
            <p className="text-sm text-[#4D6371]">
              Colaboradores, Escalas, Pedidos e Relatórios — Associação de Solidariedade Social de Loureiro.
            </p>
          </div>
        </div>
      </div>

      {/* 4 Tabs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 rounded-[12px] bg-white border border-[#D8E2E8] p-1 text-sm font-semibold">
        <button
          type="button"
          onClick={() => setTab("colaboradores")}
          className={`min-h-[44px] rounded-[10px] flex items-center justify-center gap-1.5 ${
            tab === "colaboradores" ? "bg-[#15354A] text-white" : "text-[#4D6371]"
          }`}
        >
          <Users className="h-4 w-4" />
          Colaboradores ({profiles.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("escalas")}
          className={`min-h-[44px] rounded-[10px] flex items-center justify-center gap-1.5 ${
            tab === "escalas" ? "bg-[#15354A] text-white" : "text-[#4D6371]"
          }`}
        >
          <CalendarDays className="h-4 w-4" />
          Escalas
        </button>
        <button
          type="button"
          onClick={() => setTab("pedidos")}
          className={`min-h-[44px] rounded-[10px] flex items-center justify-center gap-1.5 ${
            tab === "pedidos" ? "bg-[#15354A] text-white" : "text-[#4D6371]"
          }`}
        >
          <ClipboardList className="h-4 w-4" />
          Pedidos ({absences.filter((a) => a.status === "pendente").length})
        </button>
        <button
          type="button"
          onClick={() => setTab("relatorios")}
          className={`min-h-[44px] rounded-[10px] flex items-center justify-center gap-1.5 ${
            tab === "relatorios" ? "bg-[#15354A] text-white" : "text-[#4D6371]"
          }`}
        >
          <FileBarChart2 className="h-4 w-4" />
          Relatórios
        </button>
      </div>

      {msg && (
        <Alert variant={msg.type === "ok" ? "success" : "error"}>{msg.text}</Alert>
      )}

      {/* One-time temporary credential pop-up modal */}
      {issuedCred && (
        <Modal
          title={`Credencial temporária — ${issuedCred.profileName}`}
          onClose={() => setIssuedCred(null)}
        >
          <div className="space-y-4 text-sm">
            <Alert variant="warning">
              Mostrada apenas uma vez. Envie estas credenciais à colaboradora — no primeiro
              início de sessão ela terá de escolher a sua própria palavra-passe.
            </Alert>
            <div className="rounded-[12px] border border-[#D8E2E8] bg-[#F4F7F8] p-4 space-y-2 tabular-nums">
              <p>
                <span className="text-xs font-semibold text-[#4D6371] block">
                  Utilizador
                </span>
                <code className="text-base font-bold text-[#15354A]">
                  {issuedCred.username}
                </code>
              </p>
              <p>
                <span className="text-xs font-semibold text-[#4D6371] block">
                  Palavra-passe temporária
                </span>
                <code className="inline-block mt-0.5 px-2.5 py-1 rounded-lg bg-white border border-[#08736B] text-base font-bold text-[#08736B] select-all">
                  {issuedCred.temporaryPassword}
                </code>
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                type="button"
                onClick={async () => {
                  const text = `Ponto Escala\nUtilizador: ${issuedCred.username}\nPalavra-passe temporária: ${issuedCred.temporaryPassword}`;
                  try {
                    await navigator.clipboard.writeText(text);
                    setMsg({
                      type: "ok",
                      text: `Credenciais de ${issuedCred.profileName} copiadas para a área de transferência.`,
                    });
                  } catch {
                    // ignore clipboard fallback
                  }
                }}
              >
                Copiar utilizador e senha
              </Button>
              <Button
                variant="primary"
                type="button"
                onClick={() => setIssuedCred(null)}
              >
                Concluir
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* TAB 1: Colaboradores */}
      {tab === "colaboradores" && (
        <div className="space-y-4">
          <Card>
            <form onSubmit={handleCreateProfile} className="space-y-3">
              <h2 className="text-base font-bold text-[#15354A]">
                Novo perfil de colaboradora
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-sm">
                <input
                  type="text"
                  required
                  placeholder="Nome completo"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="ds-input"
                />
                <input
                  type="text"
                  placeholder="Nome de utilizador"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  className="ds-input"
                />
                <input
                  type="text"
                  placeholder="Função (opcional)"
                  value={newJobTitle}
                  onChange={(e) => setNewJobTitle(e.target.value)}
                  className="ds-input"
                />
                <input
                  type="text"
                  placeholder="N.º interno (opc.)"
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  className="ds-input"
                />
              </div>
              <Button type="submit">
                <Plus className="h-4 w-4" />
                Criar perfil
              </Button>
            </form>
          </Card>

          <Card className="space-y-3">
            <h2 className="text-base font-bold text-[#15354A]">
              Colaboradoras cadastradas ({profiles.length})
            </h2>
            <div className="space-y-2.5">
              {profiles.map((p) => (
                <div
                  key={p.id}
                  className="rounded-[12px] border border-[#D8E2E8] p-3.5 space-y-2.5 bg-[#F4F7F8]/40"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-[#15354A] text-base">
                          {p.name}
                        </span>
                        {p.username && (
                          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-white border border-[#D8E2E8] text-[#15354A]">
                            @{p.username}
                          </span>
                        )}
                        {p.sheetAliasesJson?.length > 0 && (
                          <span className="text-[11px] text-[#4D6371]">
                            (folha: {p.sheetAliasesJson.join(", ")})
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#4D6371] mt-0.5">
                        Função: {p.jobTitle || "Por preencher"} ·{" "}
                        {p.linkedUser?.email
                          ? `E-mail: ${p.linkedUser.email}`
                          : "Sem e-mail (acesso por utilizador)"}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {p.linkedUser ? (
                        <StatusBadge variant="confirmado">Conta ativa</StatusBadge>
                      ) : p.proposedUser ? (
                        <StatusBadge variant="pendente">Associação proposta</StatusBadge>
                      ) : (
                        <StatusBadge variant="neutro">Aguarda ativação</StatusBadge>
                      )}
                    </div>
                  </div>

                  {!p.linkedUser && p.proposedUser && (
                    <Alert variant="warning">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs">
                          Conta existente encontrada:{" "}
                          <strong>
                            {p.proposedUser.name} ({p.proposedUser.email ?? p.proposedUser.username})
                          </strong>
                          . Confirme para associar sem duplicar perfil nem perder marcações.
                        </span>
                        <Button
                          variant="primary"
                          onClick={() => handleLinkUser(p.id, p.proposedUser!.id)}
                          className="min-h-[36px] text-xs px-3"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          Confirmar associação
                        </Button>
                      </div>
                    </Alert>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      variant="secondary"
                      onClick={() => setEditingProfile(p)}
                      className="min-h-[38px] text-xs px-3"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Editar perfil
                    </Button>

                    <Button
                      variant="secondary"
                      onClick={() => handleIssueCredential(p)}
                      className="min-h-[38px] text-xs px-3"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Emitir credencial temporária
                    </Button>

                    {!p.linkedUser && (
                      <select
                        defaultValue=""
                        onChange={(e) => handleLinkUser(p.id, e.target.value)}
                        className="min-h-[38px] rounded-[10px] border border-[#D8E2E8] bg-white px-2.5 text-xs text-[#172D3B]"
                      >
                        <option value="">Associar conta existente...</option>
                        {allUsers.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name} ({u.email ?? u.username})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* TAB 2: Escalas — Legenda e horários + Publicação mensal */}
      {tab === "escalas" && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#15354A]">
                  Importar e publicar folha mensal completa (RH)
                </h2>
                <p className="text-sm text-[#4D6371]">
                  Carregue a folha mensal em <strong>Excel (.xlsx), PDF ou fotografia</strong>,
                  reveja as linhas associadas às colaboradoras e publique em lote para todas as Agendas.
                </p>
              </div>
              <Link href="/importar?modo=rh" className="ds-btn-primary">
                <Upload className="h-4 w-4" />
                Importar Excel / PDF (RH)
              </Link>
            </div>
          </Card>

          <Card className="space-y-3">
            <h2 className="text-lg font-bold text-[#15354A]">
              Legenda e horários cadastrados ({templates.length} modelos)
            </h2>
            <p className="text-sm text-[#4D6371]">
              Os dois blocos de trabalho são mantidos separados para preparar Entrada, Início
              do intervalo, Retorno e Saída.
            </p>

            <Alert variant="warning">
              <strong>Nota da folha (37h/semana):</strong> {DEFAULT_WEEKLY_37H_NOTE} —
              mantida visível para revisão do RH antes de qualquer ajuste manual aos horários.
            </Alert>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {templates.map((t) => (
                <div
                  key={t.code}
                  className="rounded-[12px] border border-[#D8E2E8] p-3 flex items-start gap-3 bg-white"
                >
                  <span
                    className="h-8 w-8 rounded-[8px] border shrink-0 mt-0.5 flex items-center justify-center text-xs font-bold"
                    style={{
                      backgroundColor: t.hex,
                      color: t.textHex,
                      borderColor: t.borderHex,
                    }}
                  >
                    {t.dayStatus === "anotacao" ? t.shortLabel.slice(0, 2) : ""}
                  </span>
                  <div className="min-w-0">
                    <p className="font-bold text-[#15354A] text-sm">{t.name}</p>
                    <p className="text-xs font-semibold text-[#08736B] tabular-nums">
                      {t.blocksJson.length > 0
                        ? formatBlocksPt(t.blocksJson)
                        : t.shortLabel}
                    </p>
                    <p className="text-xs text-[#4D6371] mt-0.5">{t.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* TAB 3: Pedidos */}
      {tab === "pedidos" && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <h2 className="text-base font-bold text-[#15354A]">
              Pedidos de Folga e Registos de Ausência
            </h2>
            {absences.length === 0 ? (
              <p className="text-sm text-[#4D6371]">Sem pedidos registados.</p>
            ) : (
              absences.map((a) => (
                <div
                  key={a.id}
                  className="rounded-[12px] border border-[#D8E2E8] p-3.5 space-y-2.5 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[#15354A]">
                      {a.employeeName} —{" "}
                      {a.requestType === "folga" ? "Pedido de folga" : "Ausência"} (
                      {formatDatePt(a.workDate)})
                    </span>
                    <StatusBadge
                      variant={
                        a.status === "aprovado"
                          ? "confirmado"
                          : a.status === "recusado"
                            ? "recusado"
                            : "pendente"
                      }
                    >
                      {a.status}
                    </StatusBadge>
                  </div>
                  <p className="text-xs text-[#172D3B]">
                    <strong>Motivo (privado RH):</strong> {a.reason}
                  </p>
                  <p className="text-xs text-[#4D6371]">
                    <strong>Compensação proposta:</strong>{" "}
                    {a.proposedCompensationDate
                      ? formatDatePt(a.proposedCompensationDate)
                      : "Sem data elegível no mês — RH define tratamento"}
                  </p>

                  {a.leavesUncoveredShift && a.status === "aprovado" && (
                    <Alert variant="warning">
                      Atenção: esta aprovação deixou o turno sem outra cobertura registada.
                    </Alert>
                  )}

                  {a.status === "pendente" && (
                    <div className="pt-2 border-t border-[#D8E2E8] space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="space-y-1 text-xs">
                          <span className="block text-[#4D6371] font-semibold">
                            Dia de compensação (confirmar/alterar)
                          </span>
                          <input
                            type="date"
                            defaultValue={a.proposedCompensationDate ?? ""}
                            onChange={(e) =>
                              setDecisionCompDates((prev) => ({
                                ...prev,
                                [a.id]: e.target.value,
                              }))
                            }
                            className="ds-input min-h-[40px] py-1 text-xs"
                          />
                        </label>
                        <label className="space-y-1 text-xs">
                          <span className="block text-[#4D6371] font-semibold">
                            Justificação (obrigatória ao recusar)
                          </span>
                          <input
                            type="text"
                            value={decisionNotes[a.id] ?? ""}
                            onChange={(e) =>
                              setDecisionNotes((prev) => ({
                                ...prev,
                                [a.id]: e.target.value,
                              }))
                            }
                            placeholder="Justificação da decisão..."
                            className="ds-input min-h-[40px] py-1 text-xs"
                          />
                        </label>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="primary"
                          onClick={() => handleDecideAbsence(a, true)}
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          Aprovar
                        </Button>
                        <Button
                          variant="danger"
                          onClick={() => handleDecideAbsence(a, false)}
                        >
                          <XCircle className="h-4 w-4" />
                          Recusar
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </Card>

          <Card className="space-y-2.5">
            <h2 className="text-base font-bold text-[#15354A]">
              Acompanhamento de Trocas de Escala ({swaps.length})
            </h2>
            {swaps.length === 0 ? (
              <p className="text-sm text-[#4D6371]">Sem pedidos de troca registados.</p>
            ) : (
              swaps.map((sw) => (
                <div
                  key={sw.id}
                  className="rounded-[12px] border border-[#D8E2E8] p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <span className="font-semibold text-[#15354A] tabular-nums">
                    {sw.requesterName} ({formatDatePt(sw.requesterWorkDate)}) ↔{" "}
                    {sw.targetName} (
                    {sw.counterWorkDate ? formatDatePt(sw.counterWorkDate) : "a escolher"})
                  </span>
                  <StatusBadge variant="neutro">{sw.statusLabel}</StatusBadge>
                </div>
              ))
            )}
          </Card>
        </div>
      )}

      {/* TAB 4: Relatórios & Horas Extraordinárias */}
      {tab === "relatorios" && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <h2 className="text-base font-bold text-[#15354A]">
              Consultar relatório e ponto por colaboradora
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <label className="space-y-1">
                <span className="text-xs font-semibold text-[#4D6371]">Colaboradora</span>
                <select
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  className="ds-input"
                >
                  {allUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.email ?? u.username})
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-xs font-semibold text-[#4D6371]">Mês</span>
                <input
                  type="month"
                  value={reportMonth}
                  onChange={(e) => setReportMonth(e.target.value)}
                  className="ds-input"
                />
              </label>
            </div>

            {hrReport && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 text-xs">
                <div className="rounded-[12px] bg-[#F4F7F8] border border-[#D8E2E8] p-3">
                  <p className="text-[#4D6371]">Previstas</p>
                  <p className="text-lg font-bold text-[#15354A] tabular-nums">
                    {formatMinutesAsDurationPt(hrReport.totalPlannedMinutes)}
                  </p>
                </div>
                <div className="rounded-[12px] bg-[#E7F3EF] border border-[#B7DBD0] p-3">
                  <p className="text-[#08736B]">Ponto real</p>
                  <p className="text-lg font-bold text-[#15354A] tabular-nums">
                    {formatMinutesAsDurationPt(hrReport.totalWorkedMinutes)}
                  </p>
                </div>
                <div className="rounded-[12px] bg-white border border-[#D8E2E8] p-3">
                  <p className="text-[#4D6371]">Extra RH (sem duplicar)</p>
                  <p className="text-lg font-bold text-[#15354A] tabular-nums">
                    {formatMinutesAsDurationPt(hrReport.totalNonOverlappingOvertimeMinutes)}
                  </p>
                </div>
                <div className="rounded-[12px] bg-[#FFF1C2] border border-[#E5C66B] p-3">
                  <p className="text-[#6B4600]">Dias incompletos</p>
                  <p className="text-lg font-bold text-[#6B4600] tabular-nums">
                    {hrReport.incompletePunchDays}
                  </p>
                </div>
              </div>
            )}
          </Card>

          <Card>
            <form onSubmit={handleRecordOvertime} className="space-y-3 text-sm">
              <h2 className="text-base font-bold text-[#15354A]">
                Lançar horas extraordinárias (RH)
              </h2>
              <p className="text-xs text-[#4D6371]">
                As horas lançadas por RH ficam separadas das marcações de ponto e sobreposições
                com o ponto real não são contadas em duplicado.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="font-semibold text-[#4D6371]">Data</span>
                  <input
                    type="date"
                    required
                    value={otDate}
                    onChange={(e) => setOtDate(e.target.value)}
                    className="ds-input min-h-[40px] py-1 text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-[#4D6371]">Início (opc.)</span>
                  <input
                    type="time"
                    value={otStart}
                    onChange={(e) => setOtStart(e.target.value)}
                    className="ds-input min-h-[40px] py-1 text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-[#4D6371]">Fim (opc.)</span>
                  <input
                    type="time"
                    value={otEnd}
                    onChange={(e) => setOtEnd(e.target.value)}
                    className="ds-input min-h-[40px] py-1 text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-[#4D6371]">Duração (min)</span>
                  <input
                    type="number"
                    min={1}
                    disabled={Boolean(otStart && otEnd)}
                    value={otDuration}
                    onChange={(e) => setOtDuration(e.target.value)}
                    className="ds-input min-h-[40px] py-1 text-xs disabled:bg-slate-100"
                  />
                </label>
              </div>
              <input
                type="text"
                required
                minLength={2}
                value={otNotes}
                onChange={(e) => setOtNotes(e.target.value)}
                placeholder="Observação / motivo das horas extraordinárias"
                className="ds-input"
              />
              <Button type="submit">Registar horas extraordinárias</Button>
            </form>
          </Card>
        </div>
      )}

      {/* Modal de edição de perfil */}
      {editingProfile && (
        <Modal
          title={`Editar perfil — ${editingProfile.name}`}
          onClose={() => setEditingProfile(null)}
        >
          <form onSubmit={handleUpdateProfile} className="space-y-3 text-sm">
            <div>
              <label className="block text-xs font-semibold text-[#4D6371] mb-1">
                Nome completo
              </label>
              <input
                type="text"
                required
                value={editingProfile.name}
                onChange={(e) =>
                  setEditingProfile({ ...editingProfile, name: e.target.value })
                }
                className="ds-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#4D6371] mb-1">
                Nome de utilizador
              </label>
              <input
                type="text"
                value={editingProfile.username ?? ""}
                onChange={(e) =>
                  setEditingProfile({ ...editingProfile, username: e.target.value })
                }
                className="ds-input"
              />
            </div>
            {editingProfile.linkedUser && (
              <div>
                <label className="block text-xs font-semibold text-[#4D6371] mb-1">
                  E-mail (opcional)
                </label>
                <input
                  type="email"
                  value={editingProfile.linkedUser.email ?? ""}
                  onChange={(e) =>
                    setEditingProfile({
                      ...editingProfile,
                      linkedUser: {
                        ...editingProfile.linkedUser!,
                        email: e.target.value,
                      },
                    })
                  }
                  placeholder="nome@exemplo.pt (opcional)"
                  className="ds-input"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-[#4D6371] mb-1">
                Função
              </label>
              <input
                type="text"
                value={editingProfile.jobTitle ?? ""}
                onChange={(e) =>
                  setEditingProfile({ ...editingProfile, jobTitle: e.target.value })
                }
                className="ds-input"
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold text-[#172D3B]">
              <input
                type="checkbox"
                checked={editingProfile.active}
                onChange={(e) =>
                  setEditingProfile({ ...editingProfile, active: e.target.checked })
                }
              />
              <span>Perfil ativo</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="secondary"
                type="button"
                onClick={() => setEditingProfile(null)}
              >
                Cancelar
              </Button>
              <Button type="submit">Guardar alterações</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
