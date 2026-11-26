"use client";

import { useEffect, useState } from "react";
import {
  Bell,
  BellRing,
  Calendar,
  Smartphone,
  AlertCircle,
  CheckCircle2,
  Save,
} from "lucide-react";

interface ReminderPrefs {
  enabled: boolean;
  remindClockIn: boolean;
  remindBreakStart: boolean;
  remindBreakEnd: boolean;
  remindClockOut: boolean;
  offsetMinutes: number;
  remindWorkDay: boolean;
  remindRestDay: boolean;
  remindVacationDay: boolean;
  remindResourceDay: boolean;
  dayReminderTime: string;
  extraBreaksEnabled: boolean;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function LembretesClient({ initialMonth }: { initialMonth: string }) {
  const [prefs, setPrefs] = useState<ReminderPrefs | null>(null);
  const [subscriptionsCount, setSubscriptionsCount] = useState(0);
  const [webPushConfigured, setWebPushConfigured] = useState(false);
  const [cronConfigured, setCronConfigured] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState("");
  const [icsMonth, setIcsMonth] = useState(initialMonth);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );
  const [busy, setBusy] = useState(false);

  async function loadConfig() {
    const res = await fetch("/api/reminders/preferences", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setPrefs(data.preferences);
      setSubscriptionsCount(data.subscriptionsCount ?? 0);
      setWebPushConfigured(Boolean(data.webPushConfigured));
      setCronConfigured(Boolean(data.cronConfigured));
      setVapidPublicKey(data.vapidPublicKey ?? "");
    }
  }

  useEffect(() => {
    loadConfig();
  }, []);

  async function handleEnableNotifications() {
    setMessage(null);
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      setMessage({
        type: "err",
        text: "Este navegador não suporta notificações Web Push. Pode usar a exportação .ics para o calendário.",
      });
      return;
    }

    if (!vapidPublicKey) {
      setMessage({
        type: "err",
        text: "As chaves VAPID ainda não estão configuradas no servidor. Veja o README para ativar Web Push.",
      });
      return;
    }

    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setMessage({
          type: "err",
          text: "Permissão de notificações recusada no dispositivo.",
        });
        return;
      }

      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
      });

      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });

      if (!res.ok) throw new Error("Não foi possível registar o dispositivo.");
      setMessage({
        type: "ok",
        text: "Notificações ativadas neste dispositivo!",
      });
      await loadConfig();
    } catch (err) {
      setMessage({
        type: "err",
        text:
          err instanceof Error
            ? err.message
            : "Erro ao ativar notificações push.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleSendTest() {
    setMessage(null);
    setBusy(true);
    try {
      const res = await fetch("/api/push/test", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setMessage({
          type: "err",
          text: data.error || "Não foi possível enviar a notificação de teste.",
        });
        return;
      }
      setMessage({
        type: "ok",
        text: "Notificação de teste enviada! Deverá aparecer no dispositivo dentro de segundos.",
      });
    } catch {
      setMessage({ type: "err", text: "Erro ao contactar o servidor." });
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePrefs(e: React.FormEvent) {
    e.preventDefault();
    if (!prefs) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/reminders/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prefs),
      });
      if (!res.ok) throw new Error("Erro ao guardar preferências.");
      setMessage({
        type: "ok",
        text: "Preferências de lembretes guardadas com sucesso.",
      });
    } catch {
      setMessage({ type: "err", text: "Não foi possível guardar as preferências." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <Bell className="h-5 w-5 text-teal-700" />
          <h1 className="text-lg font-bold text-slate-900">Lembretes no Telemóvel</h1>
        </div>
        <p className="text-xs text-slate-600">
          As notificações funcionam como <strong>lembretes</strong> para facilitar o registo
          do ponto. A precisão e a entrega dependem do dispositivo, da poupança de bateria e do
          serviço de push.
        </p>

        {/* External config status */}
        {(!webPushConfigured || !cronConfigured) && (
          <div className="rounded-xl bg-amber-50 border border-amber-300 p-3 text-xs text-amber-950 flex items-start gap-2">
            <AlertCircle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong>Configuração externa pendente:</strong>{" "}
              {!webPushConfigured &&
                "Faltam as chaves VAPID (NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT). "}
              {!cronConfigured &&
                "Falta configurar CRON_SECRET e o agendador externo para chamar /api/cron/dispatch-reminders a cada 1–5 minutos."}
              {" "}Enquanto isso, pode usar a exportação <strong>.ics</strong> abaixo para o
              calendário do telemóvel.
            </div>
          </div>
        )}

        {message && (
          <div
            className={`rounded-xl p-3 text-xs flex items-center gap-2 ${
              message.type === "ok"
                ? "bg-emerald-50 border border-emerald-200 text-emerald-900"
                : "bg-red-50 border border-red-200 text-red-800"
            }`}
          >
            {message.type === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{message.text}</span>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleEnableNotifications}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white px-4 py-2.5 text-xs font-semibold"
          >
            <BellRing className="h-4 w-4" />
            Ativar notificações
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleSendTest}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 hover:bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700"
          >
            Enviar notificação de teste
          </button>
        </div>

        <p className="text-[11px] text-slate-500">
          Dispositivos com subscrição ativa nesta conta: <strong>{subscriptionsCount}</strong>
        </p>
      </div>

      {/* iPhone / iOS install guide */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Smartphone className="h-4 w-4 text-teal-700" />
          <h2>Como instalar e ativar notificações no iPhone (iOS)</h2>
        </div>
        <ol className="list-decimal list-inside text-xs text-slate-700 space-y-1.5">
          <li>
            Abra o <strong>Ponto Escala</strong> no <strong>Safari</strong>.
          </li>
          <li>
            Toque no botão <strong>Partilhar</strong> (quadrado com seta para cima) e escolha{" "}
            <strong>Adicionar ao ecrã principal</strong>.
          </li>
          <li>
            Feche o Safari e abra a app a partir do ícone <strong>Ponto Escala</strong> no
            ecrã principal.
          </li>
          <li>
            Aceda a <strong>Lembretes</strong> e toque em{" "}
            <strong>Ativar notificações</strong> (requer iOS 16.4 ou superior).
          </li>
        </ol>
      </div>

      {/* Preferences form */}
      {prefs && (
        <form
          onSubmit={handleSavePrefs}
          className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-4"
        >
          <h2 className="text-sm font-bold text-slate-900">
            Configurar lembretes de ponto e de escala
          </h2>

          <label className="flex items-center justify-between text-xs font-medium text-slate-800">
            <span>Lembretes ativos (apenas para dias confirmados)</span>
            <input
              type="checkbox"
              checked={prefs.enabled}
              onChange={(e) => setPrefs({ ...prefs, enabled: e.target.checked })}
              className="h-4 w-4"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs border-t border-slate-100 pt-3">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={prefs.remindClockIn}
                onChange={(e) =>
                  setPrefs({ ...prefs, remindClockIn: e.target.checked })
                }
              />
              <span>Lembrete de Entrada</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={prefs.remindBreakStart}
                onChange={(e) =>
                  setPrefs({ ...prefs, remindBreakStart: e.target.checked })
                }
              />
              <span>Início do almoço / intervalo</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={prefs.remindBreakEnd}
                onChange={(e) =>
                  setPrefs({ ...prefs, remindBreakEnd: e.target.checked })
                }
              />
              <span>Retorno do intervalo</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={prefs.remindClockOut}
                onChange={(e) =>
                  setPrefs({ ...prefs, remindClockOut: e.target.checked })
                }
              />
              <span>Lembrete de Saída</span>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="block text-slate-600 font-medium">
                Antecedência (minutos)
              </span>
              <input
                type="number"
                min={0}
                max={60}
                value={prefs.offsetMinutes}
                onChange={(e) =>
                  setPrefs({ ...prefs, offsetMinutes: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-slate-600 font-medium">
                Hora para lembretes diários
              </span>
              <input
                type="time"
                value={prefs.dayReminderTime}
                onChange={(e) =>
                  setPrefs({ ...prefs, dayReminderTime: e.target.value })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </label>
          </div>

          <div className="border-t border-slate-100 pt-3 space-y-2 text-xs">
            <p className="font-semibold text-slate-700">Lembretes opcionais por tipo de dia:</p>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={prefs.remindWorkDay}
                  onChange={(e) =>
                    setPrefs({ ...prefs, remindWorkDay: e.target.checked })
                  }
                />
                <span>Dias de trabalho</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={prefs.remindRestDay}
                  onChange={(e) =>
                    setPrefs({ ...prefs, remindRestDay: e.target.checked })
                  }
                />
                <span>Dias de descanso</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={prefs.remindVacationDay}
                  onChange={(e) =>
                    setPrefs({ ...prefs, remindVacationDay: e.target.checked })
                  }
                />
                <span>Dias de férias</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={prefs.remindResourceDay}
                  onChange={(e) =>
                    setPrefs({ ...prefs, remindResourceDay: e.target.checked })
                  }
                />
                <span>Dias de recurso (**)</span>
              </label>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-3 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={prefs.extraBreaksEnabled}
                onChange={(e) =>
                  setPrefs({ ...prefs, extraBreaksEnabled: e.target.checked })
                }
              />
              <span>
                Ativar pausas adicionais dentro do turno na página Hoje (distintas do descanso semanal)
              </span>
            </label>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-4 py-2.5 text-xs font-semibold"
          >
            <Save className="h-4 w-4" />
            Guardar preferências
          </button>
        </form>
      )}

      {/* ICS Calendar export */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Calendar className="h-4 w-4 text-teal-700" />
          <h2>Exportar lembretes para o calendário (.ics)</h2>
        </div>
        <p className="text-xs text-slate-600">
          Alternativa imediata para receber alertas no Calendário do iPhone ou Google Calendar
          mesmo sem Web Push configurado.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={icsMonth}
            onChange={(e) => setIcsMonth(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
          />
          <a
            href={`/api/calendar/ics?month=${icsMonth}`}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-4 py-2 text-xs font-semibold"
          >
            <Calendar className="h-4 w-4" />
            Descarregar ficheiro .ics
          </a>
        </div>
      </div>
    </div>
  );
}
