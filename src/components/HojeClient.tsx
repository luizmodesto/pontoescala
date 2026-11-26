"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Coffee,
  Edit3,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  CalendarPlus,
} from "lucide-react";
import { getLegendEntry, formatBlocksPt } from "@/lib/legend";
import { ACTION_LABELS_PT, type PunchActionType } from "@/lib/punches";
import {
  formatDateLongPt,
  formatDatePt,
  formatTimeLisbon,
} from "@/lib/timezone";
import { Alert, Button, Card, Modal, StatusBadge } from "@/components/ui/DesignSystem";

interface ShiftBlock {
  start: string;
  end: string;
}

interface DayData {
  id: string;
  workDate: string;
  shiftCode: string;
  dayStatus: string;
  blocksJson: ShiftBlock[];
  isResource: boolean;
  resourceNeedsConfirmation: boolean;
  annotationsJson: string[];
  needsReview: boolean;
  reviewReason: string | null;
  confirmed: boolean;
  notes: string | null;
}

interface PunchRecord {
  id: string;
  workDate: string;
  actionType: string;
  sequence: number;
  plannedTime: string | null;
  plannedAtUtc: string | null;
  recordedAtUtc: string;
  originalRecordedAtUtc: string | null;
  correctionReason: string | null;
}

interface EvaluatedActionItem {
  planned: {
    actionType: PunchActionType;
    sequence: number;
    label: string;
    plannedTime: string;
    plannedAtUtc: string;
  };
  punch: PunchRecord | null;
  status: "confirmado" | "em_falta" | "proximo" | "pendente";
}

interface SnapshotResponse {
  workDate: string;
  day: DayData | null;
  punches: PunchRecord[];
  actions: EvaluatedActionItem[];
  extraBreaksEnabled: boolean;
}

const CONFIRM_CTA_PT: Record<PunchActionType, string> = {
  clock_in: "Confirmar entrada",
  break_start: "Confirmar início do almoço",
  break_end: "Confirmar retorno",
  clock_out: "Confirmar saída",
  extra_break_start: "Iniciar pausa adicional",
  extra_break_end: "Terminar pausa adicional",
};

function shiftDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function HojeClient({
  initialDate,
  highlightedAction,
}: {
  initialDate: string;
  highlightedAction: string | null;
}) {
  const [workDate, setWorkDate] = useState(initialDate);
  const [snapshot, setSnapshot] = useState<SnapshotResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);
  const [lastFailedAction, setLastFailedAction] = useState<{
    actionType: PunchActionType;
    sequence: number;
    plannedTime: string | null;
    customTimeHm?: string;
  } | null>(null);

  const [correctingPunch, setCorrectingPunch] = useState<PunchRecord | null>(null);
  const [correctionTime, setCorrectionTime] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");

  const [manualAction, setManualAction] = useState<EvaluatedActionItem | null>(null);
  const [manualTime, setManualTime] = useState("");

  const loadSnapshot = useCallback(async (targetDate: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/punches?date=${targetDate}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Não foi possível carregar o dia.");
      }
      const data: SnapshotResponse = await res.json();
      setSnapshot(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar dados.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSnapshot(workDate);
  }, [workDate, loadSnapshot]);

  async function confirmPunch(params: {
    actionType: PunchActionType;
    sequence: number;
    plannedTime: string | null;
    customTimeHm?: string;
  }) {
    const key = `${params.actionType}:${params.sequence}`;
    if (submittingKey) return;
    setSubmittingKey(key);
    setError(null);
    setLastFailedAction(null);

    try {
      const res = await fetch("/api/punches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workDate,
          actionType: params.actionType,
          sequence: params.sequence,
          plannedTime: params.plannedTime,
          customTimeHm: params.customTimeHm,
          idempotencyKey: `${workDate}:${key}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Falha ao confirmar marcação.");
      }
      setManualAction(null);
      await loadSnapshot(workDate);
    } catch (err) {
      setLastFailedAction(params);
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível registar o ponto. Tente novamente."
      );
    } finally {
      setSubmittingKey(null);
    }
  }

  async function handleSaveCorrection(e: React.FormEvent) {
    e.preventDefault();
    if (!correctingPunch) return;
    setSubmittingKey("correct");
    setError(null);
    try {
      const res = await fetch(`/api/punches/${correctingPunch.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          newTimeHm: correctionTime,
          reason: correctionReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Não foi possível corrigir a marcação.");
      }
      setCorrectingPunch(null);
      setCorrectionReason("");
      await loadSnapshot(workDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao corrigir marcação.");
    } finally {
      setSubmittingKey(null);
    }
  }

  const day = snapshot?.day ?? null;
  const legend = day ? getLegendEntry(day.shiftCode) : null;
  const nextAction =
    snapshot?.actions.find((a) => a.status === "em_falta" || a.status === "proximo") ??
    snapshot?.actions.find((a) => a.status === "pendente") ??
    null;

  const extraStarts =
    snapshot?.punches.filter((p) => p.actionType === "extra_break_start") ?? [];
  const extraEnds =
    snapshot?.punches.filter((p) => p.actionType === "extra_break_end") ?? [];
  const openExtraBreak = extraStarts.find(
    (s) => !extraEnds.some((e) => e.sequence === s.sequence)
  );
  const nextExtraSeq =
    extraStarts.reduce((m, p) => Math.max(m, p.sequence), 0) + 1;

  return (
    <div className="space-y-4">
      {/* Cabeçalho da data */}
      <Card>
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setWorkDate((d) => shiftDate(d, -1))}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[12px] border border-[#D8E2E8] hover:bg-[#F4F7F8] text-[#15354A]"
            aria-label="Dia anterior"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <div className="text-center">
            <p className="text-sm font-semibold text-[#08736B] tabular-nums">
              {formatDatePt(workDate)} · Europe/Lisbon
            </p>
            <h1 className="text-[24px] sm:text-[26px] font-bold text-[#15354A] capitalize leading-snug">
              {formatDateLongPt(workDate)}
            </h1>
          </div>

          <button
            type="button"
            onClick={() => setWorkDate((d) => shiftDate(d, 1))}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[12px] border border-[#D8E2E8] hover:bg-[#F4F7F8] text-[#15354A]"
            aria-label="Dia seguinte"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      </Card>

      {error && (
        <Alert variant="error">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span>{error}</span>
            {lastFailedAction && (
              <Button
                variant="danger"
                onClick={() => confirmPunch(lastFailedAction)}
              >
                <RefreshCw className="h-4 w-4" />
                Repetir tentativa
              </Button>
            )}
          </div>
        </Alert>
      )}

      {loading ? (
        <Card className="text-center py-10 text-sm text-[#4D6371]">
          A carregar escala e marcações...
        </Card>
      ) : !day ? (
        <Card className="text-center py-8 space-y-4">
          <p className="text-base font-semibold text-[#15354A]">
            Ainda não existe escala guardada para {formatDatePt(workDate)}.
          </p>
          <p className="text-sm text-[#4D6371]">
            Importe a fotografia/PDF da sua escala mensal ou preencha manualmente com a legenda.
          </p>
          <Link href="/importar" className="ds-btn-primary">
            <CalendarPlus className="h-5 w-5" />
            Importar ou criar escala
          </Link>
        </Card>
      ) : (
        <>
          {/* Destaque da próxima marcação ou estado direto de descanso/férias */}
          {day.dayStatus === "trabalho" && nextAction ? (
            <div className="rounded-[12px] bg-[#E7F3EF] border-2 border-[#08736B] p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-[#08736B]">
                    Próxima marcação
                  </p>
                  <p className="text-lg font-bold text-[#15354A]">
                    {nextAction.planned.label}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#4D6371]">
                    Hora prevista
                  </p>
                  <p className="text-[32px] sm:text-[36px] font-bold leading-none text-[#15354A] tabular-nums">
                    {nextAction.planned.plannedTime}
                  </p>
                </div>
              </div>

              <Button
                variant="primary"
                loading={
                  submittingKey ===
                  `${nextAction.planned.actionType}:${nextAction.planned.sequence}`
                }
                disabled={submittingKey !== null}
                onClick={() =>
                  confirmPunch({
                    actionType: nextAction.planned.actionType,
                    sequence: nextAction.planned.sequence,
                    plannedTime: nextAction.planned.plannedTime,
                  })
                }
                className="w-full text-base"
              >
                <CheckCircle2 className="h-5 w-5" />
                {CONFIRM_CTA_PT[nextAction.planned.actionType]}
              </Button>
            </div>
          ) : day.dayStatus === "descanso" || day.dayStatus === "ferias" ? (
            <Card className="bg-[#E7F3EF] border-[#B7DBD0] space-y-2">
              <StatusBadge variant="confirmado">
                {day.dayStatus === "ferias" ? "Férias" : "Dia de descanso"}
              </StatusBadge>
              <h2 className="text-xl font-bold text-[#15354A]">
                {day.dayStatus === "ferias"
                  ? "Hoje está em período de férias."
                  : "Hoje é o seu dia de descanso semanal."}
              </h2>
              <p className="text-sm text-[#4D6371]">
                Não existem marcações de ponto previstas para este dia.
              </p>
            </Card>
          ) : null}

          {/* Resumo do turno previsto */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-[#4D6371]">Turno previsto</p>
                <div className="flex flex-wrap items-center gap-2 mt-1.5">
                  {legend && (
                    <span
                      className="inline-flex items-center px-3 py-1 rounded-[10px] text-xs font-bold border"
                      style={{
                        backgroundColor: legend.hex,
                        color: legend.textHex,
                        borderColor: legend.borderHex,
                      }}
                    >
                      {legend.name}
                    </span>
                  )}
                  <span className="text-base font-semibold text-[#172D3B] tabular-nums">
                    {day.dayStatus === "trabalho"
                      ? formatBlocksPt(day.blocksJson)
                      : day.dayStatus === "descanso"
                        ? "Dia de descanso semanal"
                        : day.dayStatus === "ferias"
                          ? "Férias"
                          : "Por confirmar"}
                  </span>
                </div>
              </div>
              {!day.confirmed && <StatusBadge variant="rever">Rever</StatusBadge>}
            </div>

            {day.isResource && (
              <Alert variant="warning">
                <strong>Colaborador de recurso (**):</strong>{" "}
                {day.resourceNeedsConfirmation
                  ? "A folha não indicou horário para este dia — confirme ou edite na Agenda."
                  : "Indicação de recurso ativa neste dia."}
              </Alert>
            )}

            {day.annotationsJson.length > 0 && (
              <Alert variant="info">
                <strong>Anotações da folha:</strong> {day.annotationsJson.join(", ")} (sem
                significado automático na legenda).
              </Alert>
            )}
          </Card>

          {/* Lista completa das marcações do turno */}
          {snapshot && snapshot.actions.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-base font-bold text-[#15354A] px-1">
                Marcações do turno
              </h2>

              {snapshot.actions.map((item) => {
                const key = `${item.planned.actionType}:${item.planned.sequence}`;
                const isHighlighted = highlightedAction === item.planned.actionType;

                return (
                  <Card
                    key={key}
                    className={`transition ${
                      isHighlighted
                        ? "border-[#08736B] ring-2 ring-[#08736B]/25"
                        : item.status === "em_falta"
                          ? "border-[#E4B4B6] bg-[#FCEBEC]/40"
                          : ""
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-[#15354A] text-base">
                            {item.planned.label}
                          </span>
                          {item.status === "confirmado" && (
                            <StatusBadge variant="confirmado">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Confirmado
                            </StatusBadge>
                          )}
                          {item.status === "em_falta" && (
                            <StatusBadge variant="recusado">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              Em falta
                            </StatusBadge>
                          )}
                        </div>

                        <p className="text-sm text-[#4D6371] flex items-center gap-1.5 tabular-nums">
                          <Clock className="h-4 w-4" />
                          Previsto: <strong className="text-[#172D3B]">{item.planned.plannedTime}</strong>
                        </p>

                        {item.punch && (
                          <div className="text-sm text-[#172D3B] space-y-0.5 tabular-nums">
                            <p>
                              Hora efetivamente registada:{" "}
                              <strong className="text-[#08736B] text-base">
                                {formatTimeLisbon(item.punch.recordedAtUtc)}
                              </strong>
                            </p>
                            {item.punch.originalRecordedAtUtc && (
                              <p className="text-xs text-[#6B4600]">
                                Corrigido (original:{" "}
                                {formatTimeLisbon(item.punch.originalRecordedAtUtc)}) —{" "}
                                {item.punch.correctionReason}
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap sm:flex-col items-stretch sm:items-end gap-2 shrink-0">
                        {!item.punch ? (
                          <>
                            <Button
                              variant="primary"
                              loading={submittingKey === key}
                              disabled={submittingKey !== null}
                              onClick={() =>
                                confirmPunch({
                                  actionType: item.planned.actionType,
                                  sequence: item.planned.sequence,
                                  plannedTime: item.planned.plannedTime,
                                })
                              }
                            >
                              {CONFIRM_CTA_PT[item.planned.actionType]}
                            </Button>
                            <button
                              type="button"
                              onClick={() => {
                                setManualAction(item);
                                setManualTime(item.planned.plannedTime);
                              }}
                              className="min-h-[44px] px-2 text-sm font-semibold text-[#08736B] hover:underline"
                            >
                              Registar outra hora
                            </button>
                          </>
                        ) : (
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setCorrectingPunch(item.punch);
                              setCorrectionTime(formatTimeLisbon(item.punch!.recordedAtUtc));
                              setCorrectionReason(item.punch!.correctionReason ?? "");
                            }}
                          >
                            <Edit3 className="h-4 w-4" />
                            Corrigir
                          </Button>
                        )}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </section>
          )}

          {/* Pausas adicionais no turno */}
          {day.dayStatus === "trabalho" && snapshot?.extraBreaksEnabled && (
            <Card className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Coffee className="h-5 w-5 text-[#08736B]" />
                  <h2 className="text-base font-bold text-[#15354A]">
                    Pausas adicionais no turno
                  </h2>
                </div>
                {openExtraBreak ? (
                  <Button
                    variant="danger"
                    disabled={submittingKey !== null}
                    onClick={() =>
                      confirmPunch({
                        actionType: "extra_break_end",
                        sequence: openExtraBreak.sequence,
                        plannedTime: null,
                      })
                    }
                  >
                    Terminar pausa #{openExtraBreak.sequence}
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={submittingKey !== null}
                    onClick={() =>
                      confirmPunch({
                        actionType: "extra_break_start",
                        sequence: nextExtraSeq,
                        plannedTime: null,
                      })
                    }
                  >
                    Iniciar pausa adicional
                  </Button>
                )}
              </div>

              {extraStarts.length > 0 && (
                <ul className="text-sm text-[#4D6371] space-y-1 tabular-nums">
                  {extraStarts.map((st) => {
                    const end = extraEnds.find((e) => e.sequence === st.sequence);
                    return (
                      <li key={st.id}>
                        Pausa #{st.sequence}: início às{" "}
                        <strong className="text-[#172D3B]">
                          {formatTimeLisbon(st.recordedAtUtc)}
                        </strong>
                        {end
                          ? ` · fim às ${formatTimeLisbon(end.recordedAtUtc)}`
                          : " · em curso"}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          )}
        </>
      )}

      {manualAction && (
        <Modal
          title={`Registar hora manual — ${manualAction.planned.label}`}
          onClose={() => setManualAction(null)}
        >
          <p className="text-sm text-[#4D6371]">
            Use esta opção para marcar antes ou depois da hora prevista ou registar um
            esquecimento.
          </p>
          <div>
            <label className="block text-sm font-semibold text-[#172D3B] mb-1.5">
              Hora real (Europe/Lisbon)
            </label>
            <input
              type="time"
              value={manualTime}
              onChange={(e) => setManualTime(e.target.value)}
              className="ds-input tabular-nums"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setManualAction(null)}>
              Cancelar
            </Button>
            <Button
              disabled={!manualTime || submittingKey !== null}
              onClick={() =>
                confirmPunch({
                  actionType: manualAction.planned.actionType,
                  sequence: manualAction.planned.sequence,
                  plannedTime: manualAction.planned.plannedTime,
                  customTimeHm: manualTime,
                })
              }
            >
              Guardar marcação
            </Button>
          </div>
        </Modal>
      )}

      {correctingPunch && (
        <Modal
          title={`Corrigir marcação (${ACTION_LABELS_PT[correctingPunch.actionType as PunchActionType] ?? correctingPunch.actionType})`}
          onClose={() => setCorrectingPunch(null)}
        >
          <form onSubmit={handleSaveCorrection} className="space-y-4">
            <p className="text-sm text-[#4D6371]">
              A marcação original (
              <strong className="tabular-nums">
                {formatTimeLisbon(
                  correctingPunch.originalRecordedAtUtc ?? correctingPunch.recordedAtUtc
                )}
              </strong>
              ) será conservada no histórico juntamente com o motivo.
            </p>
            <div>
              <label className="block text-sm font-semibold text-[#172D3B] mb-1.5">
                Nova hora (Europe/Lisbon)
              </label>
              <input
                type="time"
                required
                value={correctionTime}
                onChange={(e) => setCorrectionTime(e.target.value)}
                className="ds-input tabular-nums"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-[#172D3B] mb-1.5">
                Motivo da correção
              </label>
              <textarea
                required
                minLength={3}
                rows={3}
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                placeholder="Ex.: Esqueci-me de confirmar à saída."
                className="ds-input"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" type="button" onClick={() => setCorrectingPunch(null)}>
                Cancelar
              </Button>
              <Button type="submit" loading={submittingKey === "correct"}>
                Guardar correção
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
