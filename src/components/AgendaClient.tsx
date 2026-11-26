"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  AlertTriangle,
  Clock,
  Check,
  ArrowLeftRight,
  CalendarOff,
} from "lucide-react";
import {
  LEGEND_ENTRIES,
  getLegendEntry,
  formatBlocksPt,
  type ShiftCode,
} from "@/lib/legend";
import {
  buildWorkDate,
  formatDatePt,
  formatMonthLabelPt,
  getDaysInMonth,
  getWeekdayIndex,
} from "@/lib/timezone";
import { Alert, Button, Card, Modal, StatusBadge } from "@/components/ui/DesignSystem";

interface ShiftBlock {
  start: string;
  end: string;
}

interface ScheduleDayRecord {
  id: string;
  workDate: string;
  shiftCode: string;
  dayStatus: "trabalho" | "descanso" | "ferias" | "pendente";
  blocksJson: ShiftBlock[];
  isResource: boolean;
  resourceNeedsConfirmation: boolean;
  annotationsJson: string[];
  needsReview: boolean;
  reviewReason: string | null;
  confirmed: boolean;
  notes: string | null;
  absenceType?: string | null;
  pendingRequestType?: string | null;
}

interface MonthlyScheduleRecord {
  id: string;
  year: number;
  month: number;
  label: string;
  sheetNotes: string | null;
  weekly37hRuleNote: string | null;
  weekly37hRuleConfirmed: boolean;
}

interface SwapItem {
  id: string;
  requesterUserId: string;
  targetUserId: string;
  requesterName: string;
  targetName: string;
  requesterWorkDate: string;
  counterWorkDate: string | null;
  status: string;
  statusLabel: string;
  decisionNote: string | null;
}

interface AbsenceItem {
  id: string;
  requestType: "folga" | "ausencia";
  workDate: string;
  reason: string;
  proposedCompensationDate: string | null;
  approvedCompensationDate: string | null;
  hrDecisionNote: string | null;
  status: string;
}

interface HrCollaboratorSchedule {
  id: string;
  userId: string | null;
  name: string;
  hasAccount: boolean;
  weekly37hRuleNote: string | null;
  sheetNotes: string | null;
  days: ScheduleDayRecord[];
}

const WEEK_HEADERS = ["2ªF", "3ªF", "4ªF", "5ªF", "6ªF", "Sáb", "Dom"];

export function AgendaClient({
  initialYear,
  initialMonth,
  currentUserId,
  hrResponsible = false,
  isHr = false,
}: {
  initialYear: number;
  initialMonth: number;
  currentUserId: string;
  hrResponsible?: boolean;
  isHr?: boolean;
}) {
  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth);
  const [schedule, setSchedule] = useState<MonthlyScheduleRecord | null>(null);
  const [days, setDays] = useState<ScheduleDayRecord[]>([]);
  const [hrCollaborators, setHrCollaborators] = useState<HrCollaboratorSchedule[]>([]);
  const [hrViewFilter, setHrViewFilter] = useState<string>(isHr ? "all" : "self");
  const [hrDayPopupDate, setHrDayPopupDate] = useState<string | null>(null);
  const [punchedDates, setPunchedDates] = useState<Set<string>>(new Set());
  const [swaps, setSwaps] = useState<SwapItem[]>([]);
  const [absences, setAbsences] = useState<AbsenceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [savingDay, setSavingDay] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  // Swap modal state
  const [swapModalDate, setSwapModalDate] = useState<string | null>(null);
  const [swapAllowed, setSwapAllowed] = useState(true);
  const [eligibleColleagues, setEligibleColleagues] = useState<
    Array<{ userId: string; name: string }>
  >([]);
  const [chosenColleagueId, setChosenColleagueId] = useState("");

  // Swap Step 2 counter-proposal modal
  const [counterSwapId, setCounterSwapId] = useState<string | null>(null);
  const [counterDates, setCounterDates] = useState<
    Array<{ workDate: string; shiftCode: string; blocks: ShiftBlock[] }>
  >([]);
  const [chosenCounterDate, setChosenCounterDate] = useState("");

  // Absence / Folga modal state
  const [absenceModalDate, setAbsenceModalDate] = useState<string | null>(null);
  const [absenceType, setAbsenceType] = useState<"folga" | "ausencia">("folga");
  const [absenceReason, setAbsenceReason] = useState("");
  const [absenceStep, setAbsenceStep] = useState<1 | 2>(1);
  const [eligibleCompDates, setEligibleCompDates] = useState<string[]>([]);
  const [chosenCompDate, setChosenCompDate] = useState("");

  const loadMonth = useCallback(async (y: number, m: number) => {
    setLoading(true);
    try {
      const requests: Array<Promise<Response>> = [
        fetch(`/api/schedules?year=${y}&month=${m}`, { cache: "no-store" }),
        fetch("/api/swaps", { cache: "no-store" }),
        fetch("/api/absences", { cache: "no-store" }),
      ];
      if (isHr) {
        requests.push(fetch(`/api/hr/schedules?year=${y}&month=${m}`, { cache: "no-store" }));
      }
      const [schedRes, swapRes, absRes, hrSchedRes] = await Promise.all(requests);
      if (schedRes.ok) {
        const data = await schedRes.json();
        setSchedule(data.schedule ?? null);
        setDays(data.days ?? []);
        setPunchedDates(
          new Set((data.punches ?? []).map((p: { workDate: string }) => p.workDate))
        );
      }
      if (swapRes.ok) {
        const sData = await swapRes.json();
        setSwaps(sData.swaps ?? []);
      }
      if (absRes.ok) {
        const aData = await absRes.json();
        setAbsences(aData.requests ?? []);
      }
      if (hrSchedRes?.ok) {
        const hrData = await hrSchedRes.json();
        setHrCollaborators(hrData.collaborators ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [isHr]);

  useEffect(() => {
    setYear(initialYear);
    setMonth(initialMonth);
  }, [initialYear, initialMonth]);

  useEffect(() => {
    loadMonth(year, month);
  }, [year, month, loadMonth]);

  function changeMonth(delta: number) {
    let m = month + delta;
    let y = year;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    setYear(y);
    setMonth(m);
    setSelectedDate(null);
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", `/agenda?mes=${ym}`);
    }
  }

  async function openSwapModal(workDate: string) {
    setFeedback(null);
    setSwapModalDate(workDate);
    setChosenColleagueId("");
    const res = await fetch(`/api/swaps?eligibleForDate=${workDate}`, {
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json();
      setSwapAllowed(Boolean(data.allowed));
      setEligibleColleagues(data.colleagues ?? []);
    }
  }

  async function submitSwapStep1() {
    if (!swapModalDate || !chosenColleagueId) return;
    setFeedback(null);
    const res = await fetch("/api/swaps", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requesterWorkDate: swapModalDate,
        targetUserId: chosenColleagueId,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: data.error || "Não foi possível enviar o pedido." });
      return;
    }
    setSwapModalDate(null);
    setFeedback({ type: "ok", text: "Pedido de troca enviado à colega selecionada." });
    await loadMonth(year, month);
  }

  async function openCounterModal(swapId: string) {
    setCounterSwapId(swapId);
    setChosenCounterDate("");
    const res = await fetch(`/api/swaps/${swapId}`, { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setCounterDates(data.counterDates ?? []);
    }
  }

  async function submitSwapStep2(swapId: string, accept: boolean, counterWorkDate?: string) {
    setFeedback(null);
    const res = await fetch(`/api/swaps/${swapId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ step: "respond", accept, counterWorkDate }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: data.error || "Erro ao responder à troca." });
      return;
    }
    setCounterSwapId(null);
    setFeedback({
      type: "ok",
      text: accept
        ? "Contraproposta enviada! A aguardar confirmação da colega."
        : "Pedido de troca recusado.",
    });
    await loadMonth(year, month);
  }

  async function submitSwapStep3(swapId: string, confirm: boolean) {
    setFeedback(null);
    const res = await fetch(`/api/swaps/${swapId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ step: "confirm", confirm }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: data.error || "Erro ao finalizar troca." });
      return;
    }
    setFeedback({
      type: "ok",
      text: confirm
        ? "Troca concluída! Ambas as agendas foram atualizadas e o RH foi notificado."
        : "Contraproposta recusada. As agendas mantêm-se inalteradas.",
    });
    await loadMonth(year, month);
  }

  async function openAbsenceModal(workDate: string) {
    setFeedback(null);
    setAbsenceModalDate(workDate);
    setAbsenceType("folga");
    setAbsenceReason("");
    setAbsenceStep(1);
    setChosenCompDate("");
    const res = await fetch(`/api/absences?compensationForDate=${workDate}`, {
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json();
      setEligibleCompDates(data.eligibleCompensationDates ?? []);
    }
  }

  async function submitAbsenceRequest() {
    if (!absenceModalDate) return;
    setFeedback(null);
    const noEligible = eligibleCompDates.length === 0;
    const res = await fetch("/api/absences", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestType: absenceType,
        workDate: absenceModalDate,
        reason: absenceReason,
        proposedCompensationDate: noEligible ? null : chosenCompDate || null,
        noEligibleCompensation: noEligible,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: data.error || "Erro ao enviar pedido." });
      return;
    }
    setAbsenceModalDate(null);
    setFeedback({
      type: "ok",
      text: "Pedido enviado ao RH. A agenda mantém o estado «Pedido pendente» até decisão.",
    });
    await loadMonth(year, month);
  }

  const isHrAllMode = isHr && hrViewFilter === "all";
  const selectedHrCollaborator =
    isHr && hrViewFilter !== "all" && hrViewFilter !== "self"
      ? hrCollaborators.find((c) => c.id === hrViewFilter) ?? null
      : null;

  const activeDays = selectedHrCollaborator ? selectedHrCollaborator.days : days;
  const activeWeeklyNote =
    selectedHrCollaborator?.weekly37hRuleNote ??
    (isHrAllMode
      ? hrCollaborators.find((c) => c.weekly37hRuleNote)?.weekly37hRuleNote ?? null
      : schedule?.weekly37hRuleNote ?? null);

  const hasAnyHrSchedule = hrCollaborators.some((c) => c.days.length > 0);
  const dayMap = new Map(activeDays.map((d) => [d.workDate, d]));

  // Map workDate -> list of collaborators scheduled on that day (for Admin/RH general view)
  const hrByDate = new Map<
    string,
    Array<{ collaborator: HrCollaboratorSchedule; day: ScheduleDayRecord }>
  >();
  if (isHr) {
    for (const collab of hrCollaborators) {
      for (const d of collab.days) {
        const list = hrByDate.get(d.workDate) ?? [];
        list.push({ collaborator: collab, day: d });
        hrByDate.set(d.workDate, list);
      }
    }
  }

  const totalDays = getDaysInMonth(year, month);
  const firstWeekdayJs = getWeekdayIndex(buildWorkDate(year, month, 1));
  const leadingEmpty = (firstWeekdayJs + 6) % 7;
  const selectedDay = selectedDate ? dayMap.get(selectedDate) ?? null : null;

  async function quickUpdateDay(workDate: string, code: ShiftCode, isResource: boolean) {
    setSavingDay(true);
    try {
      const entry = getLegendEntry(code);
      await fetch("/api/schedules/day", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workDate,
          shiftCode: entry.code,
          dayStatus: entry.dayStatus,
          blocks: entry.blocks,
          isResource,
          resourceNeedsConfirmation: isResource && entry.blocks.length === 0,
          needsReview: false,
          confirmed: true,
        }),
      });
      await loadMonth(year, month);
    } finally {
      setSavingDay(false);
    }
  }

  const ymParam = `${year}-${String(month).padStart(2, "0")}`;

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => changeMonth(-1)}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[12px] border border-[#D8E2E8] hover:bg-[#F4F7F8] text-[#15354A]"
              aria-label="Mês anterior"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <h1 className="text-[24px] font-bold text-[#15354A] min-w-[160px] text-center">
              {formatMonthLabelPt(year, month)}
            </h1>
            <button
              type="button"
              onClick={() => changeMonth(1)}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[12px] border border-[#D8E2E8] hover:bg-[#F4F7F8] text-[#15354A]"
              aria-label="Mês seguinte"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isHr && (
              <select
                aria-label="Selecionar visualização da agenda"
                value={hrViewFilter}
                onChange={(e) => {
                  setHrViewFilter(e.target.value);
                  setSelectedDate(null);
                  setHrDayPopupDate(null);
                }}
                className="min-h-[44px] rounded-[12px] border border-[#08736B] bg-white px-3 py-2 text-sm font-semibold text-[#15354A]"
              >
                <option value="all">
                  Agenda geral (todos os colaboradores — {hrCollaborators.length})
                </option>
                {hrCollaborators.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.days.length > 0 ? `${c.days.length} dias` : "sem escala"})
                  </option>
                ))}
                <option value="self">A minha agenda (RH)</option>
              </select>
            )}

            {activeDays.length > 0 && !isHrAllMode && (
              <a href={`/api/calendar/ics?month=${ymParam}`} className="ds-btn-secondary">
                <Download className="h-4 w-4" />
                Exportar .ics
              </a>
            )}
          </div>
        </div>
      </Card>

      {!loading &&
        ((isHrAllMode && !hasAnyHrSchedule) || (!isHrAllMode && activeDays.length === 0)) && (
          <Alert variant="info">
            {hrResponsible
              ? "A aguardar publicação da escala pelo RH. Se preferir carregar a sua própria folha, utilize a aba Importar."
              : "Ainda não existe escala para este mês. Use a aba Importar para carregar a folha."}
          </Alert>
        )}

      {feedback && (
        <Alert variant={feedback.type === "ok" ? "success" : "error"}>
          {feedback.text}
        </Alert>
      )}

      {activeWeeklyNote && (
        <Alert variant="info">
          <strong>Nota da folha (37h/semana):</strong> {activeWeeklyNote}{" "}
          {schedule?.weekly37hRuleConfirmed
            ? "(Confirmada pelo utilizador.)"
            : "(Visível apenas como referência — os horários não foram alterados automaticamente.)"}
        </Alert>
      )}

      {/* Calendário mensal com faixa de cor + texto/horário */}
      <Card className="p-3 sm:p-4">
        <div className="grid grid-cols-7 gap-1 mb-2">
          {WEEK_HEADERS.map((h) => (
            <div
              key={h}
              className="text-center text-xs font-bold text-[#4D6371] py-1"
            >
              {h}
            </div>
          ))}
        </div>

        {loading ? (
          <div className="py-12 text-center text-sm text-[#4D6371]">
            A carregar agenda...
          </div>
        ) : (
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {Array.from({ length: leadingEmpty }).map((_, i) => (
              <div key={`empty-${i}`} className="min-h-[82px]" />
            ))}

            {Array.from({ length: totalDays }).map((_, idx) => {
              const dayNum = idx + 1;
              const wd = buildWorkDate(year, month, dayNum);

              if (isHrAllMode) {
                const entries = hrByDate.get(wd) ?? [];
                const working = entries.filter((e) => e.day.dayStatus === "trabalho");
                const resting = entries.filter((e) => e.day.dayStatus === "descanso");
                const vacation = entries.filter((e) => e.day.dayStatus === "ferias");
                const withInfo = entries.filter(
                  (e) =>
                    e.day.isResource ||
                    (e.day.annotationsJson && e.day.annotationsJson.length > 0) ||
                    Boolean(e.day.notes)
                );
                const isPopupOpen = hrDayPopupDate === wd;

                return (
                  <button
                    key={wd}
                    type="button"
                    onClick={() => setHrDayPopupDate(wd)}
                    className={`min-h-[88px] rounded-[12px] border overflow-hidden text-left flex flex-col justify-between bg-white transition ${
                      isPopupOpen
                        ? "ring-2 ring-[#08736B] border-[#08736B] bg-[#E7F3EF]/30"
                        : "border-[#D8E2E8] hover:border-[#15354A]"
                    }`}
                  >
                    <div
                      className="h-2 w-full"
                      style={{
                        backgroundColor:
                          working.length > 0
                            ? "#08736B"
                            : entries.length > 0
                              ? "#94A3B8"
                              : "#E2E8F0",
                      }}
                    />
                    <div className="p-1.5 flex-1 flex flex-col justify-between">
                      <div className="flex items-center justify-between gap-0.5">
                        <span className="text-xs font-bold text-[#15354A] tabular-nums">
                          {dayNum}
                        </span>
                        {withInfo.length > 0 && (
                          <span
                            title="Existem informações/anotações neste dia"
                            className="rounded-full bg-sky-100 text-sky-900 border border-sky-300 px-1 text-[9px] font-bold"
                          >
                            Info ({withInfo.length})
                          </span>
                        )}
                      </div>
                      <div className="mt-1 space-y-0.5">
                        {entries.length > 0 ? (
                          <>
                            <p className="text-[11px] font-bold text-[#08736B] leading-tight truncate">
                              {working.length} a trabalhar
                            </p>
                            <p className="text-[10px] text-[#4D6371] leading-tight truncate">
                              {resting.length} desc.
                              {vacation.length > 0 ? ` · ${vacation.length} fér.` : ""}
                            </p>
                          </>
                        ) : (
                          <span className="text-[10px] text-[#4D6371]">Sem escala</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              }

              const rec = dayMap.get(wd);
              const legend = rec ? getLegendEntry(rec.shiftCode) : null;
              const isSelected = selectedDate === wd;
              const hasPunch = !selectedHrCollaborator && punchedDates.has(wd);

              return (
                <button
                  key={wd}
                  type="button"
                  onClick={() => {
                    if (selectedHrCollaborator) {
                      setHrDayPopupDate(wd);
                    } else {
                      setSelectedDate(wd);
                    }
                  }}
                  className={`min-h-[84px] rounded-[12px] border overflow-hidden text-left flex flex-col justify-between bg-white transition ${
                    isSelected
                      ? "ring-2 ring-[#08736B] border-[#08736B] bg-[#E7F3EF]/30"
                      : "border-[#D8E2E8] hover:border-[#15354A]"
                  }`}
                >
                  {/* Faixa de cor da folha no topo da célula */}
                  <div
                    className="h-2 w-full"
                    style={{ backgroundColor: legend ? legend.hex : "#E2E8F0" }}
                  />

                  <div className="p-1.5 flex-1 flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-0.5">
                      <span className="text-xs font-bold text-[#15354A] tabular-nums">
                        {dayNum}
                      </span>
                      <div className="flex items-center gap-0.5">
                        {rec?.isResource && (
                          <span
                            title="Colaborador de recurso (**)"
                            className="text-[10px] font-extrabold text-[#9C292D]"
                          >
                            **
                          </span>
                        )}
                        {rec?.needsReview && (
                          <AlertTriangle
                            aria-label="Rever"
                            className="h-3.5 w-3.5 text-[#6B4600]"
                          />
                        )}
                        {hasPunch && (
                          <Check
                            aria-label="Ponto registado"
                            className="h-3.5 w-3.5 text-[#08736B]"
                          />
                        )}
                      </div>
                    </div>

                    <div className="mt-1 space-y-0.5">
                      {rec ? (
                        <>
                          <p className="text-[11px] font-bold text-[#172D3B] leading-tight truncate">
                            {rec.dayStatus === "descanso"
                              ? rec.absenceType === "folga_aprovada"
                                ? "Folga"
                                : rec.absenceType === "ausencia_aprovada"
                                  ? "Ausência"
                                  : "Descanso"
                              : rec.dayStatus === "ferias"
                                ? "Férias"
                                : rec.dayStatus === "pendente"
                                  ? "Rever"
                                  : legend?.shortLabel}
                          </p>
                          {rec.isResource && (
                            <p className="text-[9px] font-semibold text-[#9C292D] truncate">
                              ** Recurso
                            </p>
                          )}
                          {rec.pendingRequestType && (
                            <span className="inline-block px-1 rounded bg-[#FFF1C2] text-[#6B4600] text-[9px] font-bold">
                              Pendente
                            </span>
                          )}
                          {rec.absenceType === "troca" && (
                            <span className="inline-block px-1 rounded bg-[#E7F3EF] text-[#08736B] text-[9px] font-bold">
                              Troca
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-[10px] text-[#4D6371]">Sem escala</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      {/* Painel do dia selecionado */}
      {selectedDate && (
        <Card className="border-[#08736B] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-[#15354A] tabular-nums">
                Dia {formatDatePt(selectedDate)}
              </h2>
              <p className="text-sm text-[#4D6371] tabular-nums">
                {selectedDay
                  ? `${getLegendEntry(selectedDay.shiftCode).name} · ${
                      selectedDay.dayStatus === "trabalho"
                        ? formatBlocksPt(selectedDay.blocksJson)
                        : selectedDay.dayStatus
                    }`
                  : "Sem turno definido para este dia."}
              </p>
            </div>
            <Link href={`/hoje?data=${selectedDate}`} className="ds-btn-primary">
              <Clock className="h-4 w-4" />
              Abrir ponto
            </Link>
          </div>

          {selectedDay?.pendingRequestType && (
            <StatusBadge variant="pendente">
              Pedido pendente ({selectedDay.pendingRequestType})
            </StatusBadge>
          )}

          {selectedDay?.dayStatus === "trabalho" && (
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => openSwapModal(selectedDate)}>
                <ArrowLeftRight className="h-4 w-4" />
                Trocar escala
              </Button>
              <Button variant="secondary" onClick={() => openAbsenceModal(selectedDate)}>
                <CalendarOff className="h-4 w-4" />
                Pedir folga ou registar ausência
              </Button>
            </div>
          )}

          <div className="pt-2 border-t border-[#D8E2E8]">
            <p className="text-xs font-semibold text-[#4D6371] mb-2">
              Alterar turno rapidamente pela legenda:
            </p>
            <div className="flex flex-wrap gap-2">
              {LEGEND_ENTRIES.map((entry) => (
                <button
                  key={entry.code}
                  type="button"
                  disabled={savingDay}
                  onClick={() =>
                    quickUpdateDay(
                      selectedDate,
                      entry.code,
                      selectedDay?.isResource ?? false
                    )
                  }
                  className="min-h-[38px] px-3 py-1.5 rounded-[10px] text-xs font-semibold border transition hover:opacity-90"
                  style={{
                    backgroundColor: entry.hex,
                    color: entry.textHex,
                    borderColor: entry.borderHex,
                  }}
                >
                  {entry.name}
                </button>
              ))}
            </div>
          </div>
        </Card>
      )}

      {/* Pedidos de Troca: duas datas lado a lado em desktop, empilhadas no telemóvel + quem age a seguir */}
      {swaps.length > 0 && (
        <Card className="space-y-3">
          <h2 className="text-lg font-bold text-[#15354A]">Pedidos de Troca de Escala</h2>
          {swaps.map((sw) => {
            const isTarget = sw.targetUserId === currentUserId;
            const isRequester = sw.requesterUserId === currentUserId;
            const badgeVariant =
              sw.status === "concluido"
                ? "confirmado"
                : sw.status === "recusado" || sw.status === "expirado" || sw.status === "cancelado"
                  ? "recusado"
                  : "pendente";

            const nextActor =
              sw.status === "aguarda_colega"
                ? isTarget
                  ? "Ação necessária: você precisa de aceitar ou recusar."
                  : `A aguardar resposta de ${sw.targetName}.`
                : sw.status === "aguarda_confirmacao_contraproposta"
                  ? isRequester
                    ? "Ação necessária: você precisa de confirmar ou recusar a contraproposta."
                    : `A aguardar confirmação final de ${sw.requesterName}.`
                  : null;

            return (
              <div
                key={sw.id}
                className="rounded-[12px] border border-[#D8E2E8] p-4 space-y-3 bg-[#F4F7F8]/50"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusBadge variant={badgeVariant}>{sw.statusLabel}</StatusBadge>
                  {nextActor && (
                    <span className="text-xs font-semibold text-[#15354A]">
                      {nextActor}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div className="rounded-[10px] bg-white border border-[#D8E2E8] p-3">
                    <p className="text-xs text-[#4D6371] font-semibold">
                      Turno proposto ({sw.requesterName})
                    </p>
                    <p className="font-bold text-[#15354A] tabular-nums mt-0.5">
                      {formatDatePt(sw.requesterWorkDate)}
                    </p>
                  </div>
                  <div className="rounded-[10px] bg-white border border-[#D8E2E8] p-3">
                    <p className="text-xs text-[#4D6371] font-semibold">
                      Contraproposta ({sw.targetName})
                    </p>
                    <p className="font-bold text-[#15354A] tabular-nums mt-0.5">
                      {sw.counterWorkDate ? formatDatePt(sw.counterWorkDate) : "A definir"}
                    </p>
                  </div>
                </div>

                {isTarget && sw.status === "aguarda_colega" && (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="primary" onClick={() => openCounterModal(sw.id)}>
                      Aceitar e escolher contraproposta
                    </Button>
                    <Button
                      variant="danger"
                      onClick={() => submitSwapStep2(sw.id, false)}
                    >
                      Recusar
                    </Button>
                  </div>
                )}

                {isRequester && sw.status === "aguarda_confirmacao_contraproposta" && (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="primary" onClick={() => submitSwapStep3(sw.id, true)}>
                      Confirmar troca final
                    </Button>
                    <Button
                      variant="danger"
                      onClick={() => submitSwapStep3(sw.id, false)}
                    >
                      Recusar contraproposta
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </Card>
      )}

      {/* Pedidos de Folga e Ausência (lado a lado em desktop, empilhados no telemóvel) */}
      {absences.length > 0 && (
        <Card className="space-y-3">
          <h2 className="text-lg font-bold text-[#15354A]">
            Os Meus Pedidos de Folga e Ausência
          </h2>
          {absences.map((a) => (
            <div
              key={a.id}
              className="rounded-[12px] border border-[#D8E2E8] p-4 space-y-2.5 bg-[#F4F7F8]/50"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[#15354A] text-sm">
                  {a.requestType === "folga" ? "Pedido de folga" : "Registo de ausência"}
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
                  {a.status === "pendente"
                    ? "A aguardar decisão de RH"
                    : a.status === "aprovado"
                      ? "Aprovado"
                      : "Recusado"}
                </StatusBadge>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div className="rounded-[10px] bg-white border border-[#D8E2E8] p-3">
                  <p className="text-xs text-[#4D6371] font-semibold">Data solicitada</p>
                  <p className="font-bold text-[#15354A] tabular-nums">
                    {formatDatePt(a.workDate)}
                  </p>
                </div>
                <div className="rounded-[10px] bg-white border border-[#D8E2E8] p-3">
                  <p className="text-xs text-[#4D6371] font-semibold">Compensação</p>
                  <p className="font-bold text-[#15354A] tabular-nums">
                    {a.approvedCompensationDate
                      ? `${formatDatePt(a.approvedCompensationDate)} (confirmada)`
                      : a.proposedCompensationDate
                        ? `${formatDatePt(a.proposedCompensationDate)} (proposta)`
                        : "A definir por RH"}
                  </p>
                </div>
              </div>

              {a.hrDecisionNote && (
                <p className="text-sm text-[#4D6371]">
                  <strong>Decisão RH:</strong> {a.hrDecisionNote}
                </p>
              )}
            </div>
          ))}
        </Card>
      )}

      {/* Modais */}
      {swapModalDate && (
        <Modal
          title={`Trocar escala — ${formatDatePt(swapModalDate)}`}
          onClose={() => setSwapModalDate(null)}
        >
          {!swapAllowed ? (
            <Alert variant="error">
              A troca de escala só pode ser pedida até às 23:59 do dia anterior (data local de
              Lisboa).
            </Alert>
          ) : eligibleColleagues.length === 0 ? (
            <Alert variant="info">
              Não existem colegas elegíveis (em descanso disponível) neste dia.
            </Alert>
          ) : (
            <div className="space-y-3">
              <label className="block text-sm font-semibold text-[#172D3B]">
                Escolha uma colega em descanso neste dia:
              </label>
              <select
                value={chosenColleagueId}
                onChange={(e) => setChosenColleagueId(e.target.value)}
                className="ds-input"
              >
                <option value="">Selecionar colega...</option>
                {eligibleColleagues.map((c) => (
                  <option key={c.userId} value={c.userId}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setSwapModalDate(null)}>
              Fechar
            </Button>
            {swapAllowed && eligibleColleagues.length > 0 && (
              <Button disabled={!chosenColleagueId} onClick={submitSwapStep1}>
                Enviar pedido à colega
              </Button>
            )}
          </div>
        </Modal>
      )}

      {counterSwapId && (
        <Modal
          title="Escolher turno de contraproposta"
          onClose={() => setCounterSwapId(null)}
        >
          {counterDates.length === 0 ? (
            <Alert variant="info">
              Não existem turnos futuros seus em que a colega esteja de descanso.
            </Alert>
          ) : (
            <select
              value={chosenCounterDate}
              onChange={(e) => setChosenCounterDate(e.target.value)}
              className="ds-input"
            >
              <option value="">Escolher o seu turno futuro...</option>
              {counterDates.map((d) => (
                <option key={d.workDate} value={d.workDate}>
                  {formatDatePt(d.workDate)} — {formatBlocksPt(d.blocks)}
                </option>
              ))}
            </select>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCounterSwapId(null)}>
              Cancelar
            </Button>
            {counterDates.length > 0 && (
              <Button
                disabled={!chosenCounterDate}
                onClick={() => submitSwapStep2(counterSwapId, true, chosenCounterDate)}
              >
                Enviar contraproposta
              </Button>
            )}
          </div>
        </Modal>
      )}

      {absenceModalDate && (
        <Modal
          title={`${absenceType === "folga" ? "Pedir folga" : "Registar ausência"} — ${formatDatePt(absenceModalDate)}`}
          onClose={() => setAbsenceModalDate(null)}
        >
          {absenceStep === 1 ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAbsenceType("folga")}
                  className={`min-h-[44px] rounded-[12px] border text-sm font-semibold ${
                    absenceType === "folga"
                      ? "bg-[#08736B] text-white border-[#08736B]"
                      : "border-[#D8E2E8] text-[#172D3B]"
                  }`}
                >
                  Pedir folga
                </button>
                <button
                  type="button"
                  onClick={() => setAbsenceType("ausencia")}
                  className={`min-h-[44px] rounded-[12px] border text-sm font-semibold ${
                    absenceType === "ausencia"
                      ? "bg-[#15354A] text-white border-[#15354A]"
                      : "border-[#D8E2E8] text-[#172D3B]"
                  }`}
                >
                  Registar ausência
                </button>
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#172D3B] mb-1.5">
                  Motivo (obrigatório — visível apenas para si e para RH)
                </label>
                <textarea
                  rows={3}
                  value={absenceReason}
                  onChange={(e) => setAbsenceReason(e.target.value)}
                  placeholder="Indique o motivo..."
                  className="ds-input"
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setAbsenceModalDate(null)}>
                  Cancelar
                </Button>
                <Button
                  disabled={absenceReason.trim().length < 3}
                  onClick={() => setAbsenceStep(2)}
                >
                  Seguinte: compensação
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {eligibleCompDates.length > 0 ? (
                <div>
                  <label className="block text-sm font-semibold text-[#172D3B] mb-1.5">
                    Dia de compensação (descanso futuro no mesmo mês):
                  </label>
                  <select
                    value={chosenCompDate}
                    onChange={(e) => setChosenCompDate(e.target.value)}
                    className="ds-input"
                  >
                    <option value="">Escolher data...</option>
                    {eligibleCompDates.map((d) => (
                      <option key={d} value={d}>
                        {formatDatePt(d)}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <Alert variant="warning">
                  Não existe nenhum dia de descanso posterior elegível neste mês. O pedido será
                  enviado sinalizado para o RH definir como tratar a compensação.
                </Alert>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setAbsenceStep(1)}>
                  Voltar
                </Button>
                <Button
                  disabled={eligibleCompDates.length > 0 && !chosenCompDate}
                  onClick={submitAbsenceRequest}
                >
                  Enviar pedido ao RH
                </Button>
              </div>
            </div>
          )}
        </Modal>
      )}

      {/* Modal Admin/RH: Quem está escalado neste dia */}
      {isHr && hrDayPopupDate && (() => {
        const allForDay = hrByDate.get(hrDayPopupDate) ?? [];
        const visibleForDay = selectedHrCollaborator
          ? allForDay.filter((e) => e.collaborator.id === selectedHrCollaborator.id)
          : allForDay;
        const working = visibleForDay.filter((e) => e.day.dayStatus === "trabalho");
        const vacation = visibleForDay.filter((e) => e.day.dayStatus === "ferias");
        const resting = visibleForDay.filter((e) => e.day.dayStatus === "descanso");
        const pending = visibleForDay.filter((e) => e.day.dayStatus === "pendente");

        return (
          <Modal
            title={
              selectedHrCollaborator
                ? `${selectedHrCollaborator.name} — ${formatDatePt(hrDayPopupDate)}`
                : `Escalados em ${formatDatePt(hrDayPopupDate)} (${allForDay.length})`
            }
            onClose={() => setHrDayPopupDate(null)}
          >
            <div className="space-y-4 max-h-[70vh] overflow-auto pr-1">
              {visibleForDay.length === 0 ? (
                <Alert variant="info">
                  Não existem turnos registados para este dia.
                </Alert>
              ) : (
                <>
                  {working.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-[#08736B]">
                        A trabalhar ({working.length})
                      </h3>
                      {working.map(({ collaborator, day }) => {
                        const entry = getLegendEntry(day.shiftCode);
                        const infoTokens = [
                          ...(day.isResource ? ["**"] : []),
                          ...(day.annotationsJson ?? []),
                        ];
                        return (
                          <div
                            key={collaborator.id}
                            className="rounded-[12px] border border-[#D8E2E8] p-3 bg-white flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span
                                  className="inline-block h-3.5 w-3.5 rounded-full border border-slate-400"
                                  style={{ backgroundColor: entry.hex }}
                                />
                                <strong className="text-sm text-[#15354A]">
                                  {collaborator.name}
                                </strong>
                                {infoTokens.length > 0 && (
                                  <span className="rounded-full bg-sky-100 text-sky-900 border border-sky-300 px-2 py-0.5 text-[10px] font-bold">
                                    Info: {infoTokens.join(", ")}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[#4D6371] tabular-nums">
                                {entry.name} · {formatBlocksPt(day.blocksJson)}
                              </p>
                              {day.notes && (
                                <p className="text-[11px] text-sky-900">
                                  Observação: {day.notes}
                                </p>
                              )}
                            </div>
                            {!selectedHrCollaborator && (
                              <button
                                type="button"
                                onClick={() => {
                                  setHrViewFilter(collaborator.id);
                                  setHrDayPopupDate(null);
                                }}
                                className="rounded-lg border border-[#D8E2E8] px-2.5 py-1 text-xs font-semibold text-[#15354A] hover:bg-[#F4F7F8]"
                              >
                                Ver mês
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {vacation.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-purple-800">
                        Férias ({vacation.length})
                      </h3>
                      {vacation.map(({ collaborator, day }) => (
                        <div
                          key={collaborator.id}
                          className="rounded-[12px] border border-purple-200 bg-purple-50/50 p-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <strong className="text-[#15354A]">{collaborator.name}</strong>
                            {day.notes && (
                              <span className="ml-2 text-purple-900">({day.notes})</span>
                            )}
                          </div>
                          {!selectedHrCollaborator && (
                            <button
                              type="button"
                              onClick={() => {
                                setHrViewFilter(collaborator.id);
                                setHrDayPopupDate(null);
                              }}
                              className="rounded-lg border border-purple-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#15354A]"
                            >
                              Ver mês
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {resting.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-[#4D6371]">
                        Descanso ({resting.length})
                      </h3>
                      {resting.map(({ collaborator, day }) => {
                        const infoTokens = [
                          ...(day.isResource ? ["**"] : []),
                          ...(day.annotationsJson ?? []),
                        ];
                        return (
                          <div
                            key={collaborator.id}
                            className="rounded-[12px] border border-[#D8E2E8] bg-[#F4F7F8]/60 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div className="flex items-center gap-2 flex-wrap">
                              <strong className="text-[#15354A]">{collaborator.name}</strong>
                              {infoTokens.length > 0 && (
                                <span className="rounded-full bg-sky-100 text-sky-900 border border-sky-300 px-2 py-0.5 text-[10px] font-bold">
                                  Info: {infoTokens.join(", ")}
                                </span>
                              )}
                              {day.notes && (
                                <span className="text-[11px] text-sky-900">· {day.notes}</span>
                              )}
                            </div>
                            {!selectedHrCollaborator && (
                              <button
                                type="button"
                                onClick={() => {
                                  setHrViewFilter(collaborator.id);
                                  setHrDayPopupDate(null);
                                }}
                                className="rounded-lg border border-[#D8E2E8] bg-white px-2.5 py-1 text-xs font-semibold text-[#15354A]"
                              >
                                Ver mês
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {pending.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-[#6B4600]">
                        Pendentes ({pending.length})
                      </h3>
                      {pending.map(({ collaborator }) => (
                        <div
                          key={collaborator.id}
                          className="rounded-[12px] border border-[#E5C66B] bg-[#FFF1C2]/40 p-2.5 text-xs font-semibold text-[#6B4600]"
                        >
                          {collaborator.name}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              <div className="flex justify-between items-center pt-2 border-t border-[#D8E2E8]">
                {selectedHrCollaborator ? (
                  <Button
                    variant="secondary"
                    onClick={() => setHrViewFilter("all")}
                  >
                    Ver todos neste dia
                  </Button>
                ) : (
                  <span />
                )}
                <Button variant="primary" onClick={() => setHrDayPopupDate(null)}>
                  Fechar
                </Button>
              </div>
            </div>
          </Modal>
        );
      })()}
    </div>
  );
}
