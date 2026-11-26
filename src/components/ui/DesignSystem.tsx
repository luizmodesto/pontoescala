"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";

export type StatusVariant = "confirmado" | "pendente" | "rever" | "recusado" | "neutro";

const BADGE_STYLES: Record<StatusVariant, string> = {
  confirmado:
    "bg-[#E7F3EF] text-[#085A54] border border-[#B7DBD0]",
  pendente:
    "bg-[#FFF1C2] text-[#6B4600] border border-[#E5C66B]",
  rever:
    "bg-[#FFF1C2] text-[#6B4600] border border-[#E5C66B]",
  recusado:
    "bg-[#FCEBEC] text-[#9C292D] border border-[#E4B4B6]",
  neutro:
    "bg-[#F4F7F8] text-[#172D3B] border border-[#D8E2E8]",
};

export function StatusBadge({
  variant,
  children,
  className = "",
}: {
  variant: StatusVariant;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold leading-tight ${BADGE_STYLES[variant]} ${className}`}
    >
      {children}
    </span>
  );
}

export function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={`ds-card p-4 sm:p-5 ${className}`}>{children}</div>;
}

export function Button({
  variant = "primary",
  loading = false,
  className = "",
  disabled,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  loading?: boolean;
}) {
  const variantClasses =
    variant === "primary"
      ? "ds-btn-primary"
      : variant === "secondary"
        ? "ds-btn-secondary"
        : variant === "danger"
          ? "inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-[12px] bg-[#9C292D] hover:bg-[#7E1F22] text-white text-sm font-semibold transition disabled:opacity-55"
          : "inline-flex items-center justify-center gap-2 min-h-[44px] px-3 py-2 rounded-[12px] text-[#15354A] hover:bg-[#E7F3EF] text-sm font-semibold transition disabled:opacity-55";

  return (
    <button
      {...props}
      disabled={disabled || loading}
      className={`${variantClasses} ${className}`}
    >
      {loading ? "A processar..." : children}
    </button>
  );
}

export function Alert({
  variant = "info",
  children,
  className = "",
}: {
  variant?: "info" | "success" | "warning" | "error";
  children: React.ReactNode;
  className?: string;
}) {
  const styles =
    variant === "success"
      ? "bg-[#E7F3EF] border-[#B7DBD0] text-[#172D3B]"
      : variant === "warning"
        ? "bg-[#FFF1C2] border-[#E5C66B] text-[#6B4600]"
        : variant === "error"
          ? "bg-[#FCEBEC] border-[#E4B4B6] text-[#9C292D]"
          : "bg-[#F4F7F8] border-[#D8E2E8] text-[#172D3B]";

  const Icon =
    variant === "success"
      ? CheckCircle2
      : variant === "warning"
        ? AlertTriangle
        : variant === "error"
          ? XCircle
          : Info;

  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      className={`rounded-[12px] border p-3.5 text-sm flex items-start gap-2.5 ${styles} ${className}`}
    >
      <Icon className="h-5 w-5 shrink-0 mt-0.5" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 bg-[#15354A]/50 flex items-end sm:items-center justify-center p-4"
    >
      <div className="w-full max-w-lg bg-white rounded-[12px] border border-[#D8E2E8] p-5 shadow-xl space-y-4 max-h-[90vh] overflow-auto">
        <div className="flex items-center justify-between gap-2 border-b border-[#D8E2E8] pb-3">
          <h3 className="text-lg font-bold text-[#15354A]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[12px] text-sm font-semibold text-[#4D6371] hover:bg-[#F4F7F8]"
            aria-label="Fechar janela"
          >
            Fechar
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function InstitutionalMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`flex items-center gap-2.5 ${compact ? "" : "justify-center"}`}>
      <img
        src="/logo-assl.png"
        alt="Logótipo da Associação de Solidariedade Social de Loureiro"
        className={compact ? "h-8 w-auto object-contain" : "h-12 w-auto object-contain"}
      />
      <div className="text-left leading-tight">
        <p className="text-xs font-semibold text-[#15354A]">
          Associação de Solidariedade Social de Loureiro
        </p>
        <p className="text-[11px] text-[#4D6371]">
          Centro de Dia e Serviço de Apoio Domiciliário
        </p>
      </div>
    </div>
  );
}
