"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Printer } from "lucide-react";
import type { ReportSummary } from "@/lib/reports";
import { formatBlocksPt } from "@/lib/legend";
import { formatDatePt, formatMinutesAsDurationPt } from "@/lib/timezone";
import {
  Alert,
  Button,
  Card,
  InstitutionalMark,
  StatusBadge,
} from "@/components/ui/DesignSystem";

export function RelatoriosClient({
  initialMonth,
  collaboratorName,
}: {
  initialMonth: string;
  collaboratorName: string;
}) {
  const [filterMode, setFilterMode] = useState<"month" | "range">("month");
  const [month, setMonth] = useState(initialMonth);
  const [from, setFrom] = useState(`${initialMonth}-01`);
  const [to, setTo] = useState(`${initialMonth}-28`);
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const qs =
        filterMode === "month" ? `month=${month}` : `from=${from}&to=${to}`;
      const res = await fetch(`/api/reports?${qs}`, { cache: "no-store" });
      if (res.ok) {
        setReport(await res.json());
      }
    } finally {
      setLoading(false);
    }
  }, [filterMode, month, from, to]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const exportQuery =
    filterMode === "month" ? `month=${month}` : `from=${from}&to=${to}`;

  return (
    <div className="space-y-4">
      <Card className="no-print space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[24px] font-bold text-[#15354A]">Relatórios de Ponto</h1>
          <div className="flex flex-wrap gap-2">
            <a
              href={`/api/reports/export?format=csv&${exportQuery}`}
              className="ds-btn-secondary"
            >
              <Download className="h-4 w-4" />
              Exportar CSV
            </a>
            <Button variant="primary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" />
              Imprimir / PDF
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3 text-sm">
          <div className="flex rounded-[12px] bg-[#F4F7F8] border border-[#D8E2E8] p-1">
            <button
              type="button"
              onClick={() => setFilterMode("month")}
              className={`min-h-[40px] px-3.5 rounded-[10px] font-semibold ${
                filterMode === "month"
                  ? "bg-white shadow-sm text-[#15354A]"
                  : "text-[#4D6371]"
              }`}
            >
              Por mês
            </button>
            <button
              type="button"
              onClick={() => setFilterMode("range")}
              className={`min-h-[40px] px-3.5 rounded-[10px] font-semibold ${
                filterMode === "range"
                  ? "bg-white shadow-sm text-[#15354A]"
                  : "text-[#4D6371]"
              }`}
            >
              Intervalo
            </button>
          </div>

          {filterMode === "month" ? (
            <label className="space-y-1">
              <span className="block text-xs font-semibold text-[#4D6371]">Mês</span>
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="ds-input w-auto"
              />
            </label>
          ) : (
            <>
              <label className="space-y-1">
                <span className="block text-xs font-semibold text-[#4D6371]">De</span>
                <input
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  className="ds-input w-auto"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-xs font-semibold text-[#4D6371]">Até</span>
                <input
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  className="ds-input w-auto"
                />
              </label>
            </>
          )}
        </div>
      </Card>

      {loading || !report ? (
        <Card className="py-10 text-center text-sm text-[#4D6371]">
          A calcular relatório...
        </Card>
      ) : (
        <>
          {/* Cabeçalho institucional para impressão / PDF (legível a preto e branco) */}
          <div className="hidden print:block mb-4 pb-3 border-b-2 border-black space-y-2">
            <InstitutionalMark compact />
            <h1 className="text-xl font-bold text-black">
              Ponto Escala — Relatório de Ponto
            </h1>
            <p className="text-xs text-black tabular-nums">
              <strong>Colaborador:</strong> {collaboratorName} ·{" "}
              <strong>Período:</strong> {formatDatePt(report.from)} a{" "}
              {formatDatePt(report.to)} · <strong>Fuso horário:</strong> Europe/Lisbon
            </p>
          </div>

          {/* KPIs principais com algarismos tabulares */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Card>
              <p className="text-sm font-medium text-[#4D6371]">Horas previstas</p>
              <p className="text-[28px] font-bold text-[#15354A] tabular-nums mt-1">
                {formatMinutesAsDurationPt(report.totalPlannedMinutes)}
              </p>
            </Card>
            <Card className="bg-[#E7F3EF]/60 border-[#B7DBD0]">
              <p className="text-sm font-semibold text-[#08736B]">Horas registadas</p>
              <p className="text-[28px] font-bold text-[#15354A] tabular-nums mt-1">
                {formatMinutesAsDurationPt(report.totalWorkedMinutes)}
              </p>
            </Card>
            <Card>
              <p className="text-sm font-medium text-[#4D6371]">Diferença</p>
              <p
                className={`text-[28px] font-bold tabular-nums mt-1 ${
                  report.differenceMinutes < 0 ? "text-[#9C292D]" : "text-[#08736B]"
                }`}
              >
                {report.differenceMinutes > 0 ? "+" : ""}
                {formatMinutesAsDurationPt(report.differenceMinutes)}
              </p>
            </Card>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3.5">
              <p className="text-xs font-semibold text-[#4D6371]">Trabalho previsto</p>
              <p className="text-xl font-bold text-[#15354A] tabular-nums mt-0.5">
                {report.plannedWorkDays} dias
              </p>
            </Card>
            <Card className="p-3.5 border-[#B7DBD0]">
              <p className="text-xs font-semibold text-[#08736B]">Ponto completo</p>
              <p className="text-xl font-bold text-[#08736B] tabular-nums mt-0.5">
                {report.completePunchDays} dias
              </p>
            </Card>
            <Card className="p-3.5 bg-[#FFF1C2]/60 border-[#E5C66B]">
              <p className="text-xs font-semibold text-[#6B4600]">Ponto incompleto</p>
              <p className="text-xl font-bold text-[#6B4600] tabular-nums mt-0.5">
                {report.incompletePunchDays} dias
              </p>
            </Card>
            <Card className="p-3.5">
              <p className="text-xs font-semibold text-[#4D6371]">Descanso / Férias</p>
              <p className="text-xl font-bold text-[#15354A] tabular-nums mt-0.5">
                {report.restDays} / {report.vacationDays}
              </p>
            </Card>
          </div>

          {report.incompletePunchDays > 0 && (
            <Alert variant="warning">
              Os dias com <strong>ponto incompleto</strong> estão destacados abaixo e as
              marcações sem par válido não entram nas horas confirmadas trabalhadas. Os
              intervalos de almoço são excluídos do cálculo.
            </Alert>
          )}

          {/* Tabela detalhada */}
          <Card className="p-0 overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-[#D8E2E8] bg-[#F4F7F8] text-[#15354A]">
                  <th className="py-3 px-3.5 font-bold">Data</th>
                  <th className="py-3 px-3.5 font-bold">Turno</th>
                  <th className="py-3 px-3.5 font-bold">Estado do ponto</th>
                  <th className="py-3 px-3.5 font-bold text-right">Previsto</th>
                  <th className="py-3 px-3.5 font-bold text-right">Registado</th>
                  <th className="py-3 px-3.5 font-bold text-right">Diferença</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D8E2E8]">
                {report.rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#4D6371]">
                      Sem registos de escala neste período.
                    </td>
                  </tr>
                ) : (
                  report.rows.map((r) => (
                    <tr
                      key={r.workDate}
                      className={`print-break-avoid ${
                        r.punchState === "incompleto" ? "bg-[#FFF1C2]/35" : ""
                      }`}
                    >
                      <td className="py-3 px-3.5 font-semibold whitespace-nowrap tabular-nums">
                        {r.datePt}
                        {r.isResource && (
                          <span className="ml-1 text-[#9C292D] font-bold">**</span>
                        )}
                      </td>
                      <td className="py-3 px-3.5">
                        <div className="font-semibold text-[#172D3B]">{r.shiftName}</div>
                        <div className="text-xs text-[#4D6371] tabular-nums">
                          {r.dayStatus === "trabalho"
                            ? formatBlocksPt(r.blocks)
                            : r.dayStatus}
                        </div>
                      </td>
                      <td className="py-3 px-3.5">
                        {r.punchState === "completo" && (
                          <StatusBadge variant="confirmado">Completo</StatusBadge>
                        )}
                        {r.punchState === "incompleto" && (
                          <div className="space-y-1">
                            <StatusBadge variant="pendente">Incompleto</StatusBadge>
                            {r.incompleteReason && (
                              <p className="text-xs text-[#6B4600]">
                                {r.incompleteReason}
                              </p>
                            )}
                          </div>
                        )}
                        {r.punchState === "sem_ponto" && (
                          <span className="text-xs text-[#4D6371]">Futuro</span>
                        )}
                        {r.punchState === "nao_aplicavel" && (
                          <span className="text-xs text-[#4D6371]">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3.5 text-right whitespace-nowrap tabular-nums">
                        {formatMinutesAsDurationPt(r.plannedMinutes)}
                      </td>
                      <td className="py-3 px-3.5 text-right font-bold whitespace-nowrap tabular-nums">
                        {formatMinutesAsDurationPt(r.workedMinutes)}
                      </td>
                      <td
                        className={`py-3 px-3.5 text-right font-semibold whitespace-nowrap tabular-nums ${
                          r.differenceMinutes < 0 ? "text-[#9C292D]" : "text-[#08736B]"
                        }`}
                      >
                        {r.differenceMinutes > 0 ? "+" : ""}
                        {formatMinutesAsDurationPt(r.differenceMinutes)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}
