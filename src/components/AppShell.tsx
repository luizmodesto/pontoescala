"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Clock,
  CalendarDays,
  Camera,
  FileBarChart2,
  Bell,
  Inbox,
  MessageSquare,
  LogOut,
  Shield,
  User,
  Lock,
} from "lucide-react";

interface AppShellProps {
  userName: string;
  userRole: "colaborador" | "rh";
  hasPin: boolean;
  children: React.ReactNode;
}

const BASE_NAV_ITEMS = [
  { href: "/hoje", label: "Hoje", icon: Clock },
  { href: "/importar", label: "Importar", icon: Camera },
  { href: "/agenda", label: "Agenda", icon: CalendarDays },
  { href: "/relatorios", label: "Relatórios", icon: FileBarChart2 },
  { href: "/lembretes", label: "Lembretes", icon: Bell },
];

export function AppShell({
  userName,
  userRole,
  hasPin,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  useEffect(() => {
    fetch("/api/notifications", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (typeof d?.unreadCount === "number") setUnreadCount(d.unreadCount);
      })
      .catch(() => {});

    fetch("/api/messages?summary=1", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (typeof d?.totalUnread === "number") setUnreadMessages(d.totalUnread);
      })
      .catch(() => {});
  }, [pathname]);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/entrar");
    router.refresh();
  }

  async function handlePinLock() {
    const res = await fetch("/api/auth/pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "lock" }),
    });
    if (res.ok) {
      router.push("/entrar?pin=1");
      router.refresh();
    }
  }

  const desktopNav =
    userRole === "rh"
      ? [
          ...BASE_NAV_ITEMS,
          { href: "/mensagens", label: "Mensagens", icon: MessageSquare },
          { href: "/rh", label: "Área de RH", icon: Shield },
        ]
      : [
          ...BASE_NAV_ITEMS,
          { href: "/mensagens", label: "Mensagens", icon: MessageSquare },
        ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7F8] pb-24 md:pb-10">
      <header className="no-print sticky top-0 z-30 bg-[#15354A] text-white shadow-sm">
        <div className="max-w-4xl mx-auto px-4 min-h-[60px] flex items-center justify-between gap-2">
          <Link
            href="/hoje"
            className="flex items-center gap-2.5 min-h-[44px] py-1 shrink-0"
          >
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#08736B] text-white">
              <Clock className="h-5 w-5" />
            </span>
            <div className="leading-tight">
              <span className="block font-bold text-base tracking-tight">
                Ponto Escala
              </span>
              <span className="hidden sm:block text-[11px] text-slate-300">
                Associação de Solidariedade Social de Loureiro
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-1.5 text-sm">
            {userRole === "rh" && (
              <Link
                href="/rh"
                className="md:hidden inline-flex items-center gap-1 min-h-[44px] rounded-[12px] bg-[#FFF1C2] text-[#6B4600] px-2.5 text-xs font-bold"
              >
                <Shield className="h-4 w-4" />
                <span>Área de RH</span>
              </Link>
            )}

            <Link
              href="/mensagens"
              className="relative inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-[12px] bg-white/10 hover:bg-white/20 transition"
              title="Central de Mensagens"
              aria-label={`Mensagens (${unreadMessages} por ler)`}
            >
              <MessageSquare className="h-5 w-5" />
              {unreadMessages > 0 && (
                <span className="absolute top-1 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#08736B] text-white text-[11px] font-bold tabular-nums flex items-center justify-center">
                  {unreadMessages > 99 ? "99+" : unreadMessages}
                </span>
              )}
            </Link>

            <Link
              href="/notificacoes"
              className="relative inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-[12px] bg-white/10 hover:bg-white/20 transition"
              title="Notificações"
              aria-label={`Notificações (${unreadCount} por ler)`}
            >
              <Inbox className="h-5 w-5" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FFF1C2] text-[#6B4600] text-[11px] font-bold tabular-nums flex items-center justify-center">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </Link>

            <Link
              href="/perfil"
              className="inline-flex items-center gap-1.5 min-h-[44px] rounded-[12px] bg-white/10 hover:bg-white/20 px-3 text-sm font-medium transition"
              title="Perfil e PIN"
            >
              <User className="h-4 w-4" />
              <span className="hidden sm:inline truncate max-w-[120px]">
                {userName}
              </span>
            </Link>

            {hasPin && (
              <button
                type="button"
                onClick={handlePinLock}
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-[12px] bg-white/10 hover:bg-white/20 transition"
                title="Bloquear com PIN"
                aria-label="Bloquear com PIN"
              >
                <Lock className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 min-h-[44px] rounded-[12px] bg-white/10 hover:bg-white/20 px-3 text-sm font-medium transition"
              title="Terminar sessão"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </div>

        {/* Navegação horizontal em ecrãs largos */}
        <nav
          aria-label="Navegação principal"
          className="hidden md:block bg-[#0F2737] border-t border-white/10"
        >
          <div className="max-w-4xl mx-auto px-4 flex gap-1">
            {desktopNav.map((item) => {
              const Icon = item.icon;
              const active =
                pathname === item.href || pathname.startsWith(item.href + "/");
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-2 min-h-[44px] px-3.5 text-sm font-semibold border-b-2 transition ${
                    active
                      ? "border-[#08736B] bg-white/10 text-white"
                      : "border-transparent text-slate-200 hover:text-white hover:bg-white/5"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 py-5">
        {children}
      </main>

      {/* Navegação móvel ao alcance do polegar (alvos >= 44px) */}
      <nav
        aria-label="Navegação principal móvel"
        className="no-print md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-[#D8E2E8] shadow-lg"
      >
        <div className="grid grid-cols-5 min-h-[64px]">
          {BASE_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex flex-col items-center justify-center gap-1 py-2 text-xs font-semibold transition ${
                  active
                    ? "text-[#08736B] bg-[#E7F3EF]/60"
                    : "text-[#4D6371] hover:text-[#15354A]"
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? "stroke-[2.4]" : ""}`} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
