"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCheck, Inbox, ExternalLink } from "lucide-react";

interface NotificationItem {
  id: string;
  category: string;
  title: string;
  body: string;
  targetUrl: string | null;
  readAt: string | null;
  createdAt: string;
}

export function NotificacoesClient() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setItems(data.items ?? []);
        setUnreadCount(data.unreadCount ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function markRead(id: string) {
    const res = await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    if (res.ok) {
      const data = await res.json();
      setItems(data.items ?? []);
      setUnreadCount(data.unreadCount ?? 0);
    }
  }

  async function markAllRead() {
    const res = await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true }),
    });
    if (res.ok) {
      const data = await res.json();
      setItems(data.items ?? []);
      setUnreadCount(data.unreadCount ?? 0);
    }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Inbox className="h-5 w-5 text-teal-700" />
          <div>
            <h1 className="text-lg font-bold text-slate-900">Caixa de Notificações</h1>
            <p className="text-xs text-slate-500">
              {unreadCount > 0
                ? `${unreadCount} mensagem(ns) por ler`
                : "Todas as mensagens lidas"}
            </p>
          </div>
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={markAllRead}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
          >
            <CheckCheck className="h-4 w-4" />
            Marcar todas como lidas
          </button>
        )}
      </div>

      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          A carregar notificações...
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          Ainda não tem notificações.
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((n) => (
            <div
              key={n.id}
              className={`rounded-2xl border p-4 shadow-sm transition ${
                n.readAt
                  ? "bg-white border-slate-200"
                  : "bg-teal-50/60 border-teal-300"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    {!n.readAt && (
                      <span className="h-2 w-2 rounded-full bg-teal-600 shrink-0" />
                    )}
                    <h2 className="text-sm font-bold text-slate-900">{n.title}</h2>
                  </div>
                  <p className="text-xs text-slate-700">{n.body}</p>
                  <p className="text-[11px] text-slate-400">
                    {new Date(n.createdAt).toLocaleString("pt-PT", {
                      timeZone: "Europe/Lisbon",
                    })}
                  </p>
                </div>

                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  {n.targetUrl && (
                    <Link
                      href={n.targetUrl}
                      onClick={() => !n.readAt && markRead(n.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-2.5 py-1.5 text-[11px] font-semibold"
                    >
                      Abrir
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                  {!n.readAt && (
                    <button
                      type="button"
                      onClick={() => markRead(n.id)}
                      className="text-[11px] text-slate-500 hover:text-teal-700 underline"
                    >
                      Marcar lida
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
