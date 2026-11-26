"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Save, ShieldCheck, User } from "lucide-react";

interface ProfileUser {
  id: string;
  name: string;
  email: string | null;
  username: string | null;
  role: "colaborador" | "rh";
  jobTitle: string | null;
  employeeCode: string | null;
  hasPin: boolean;
  mustChangePassword?: boolean;
}

export function PerfilClient() {
  const router = useRouter();
  const [user, setUser] = useState<ProfileUser | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const res = await fetch("/api/profile", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setUser(data.user);
      setName(data.user.name ?? "");
      setEmail(data.user.email ?? "");
      setUsername(data.user.username ?? "");
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email: email.trim() || null,
          username: username.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao guardar perfil.");
      setUser(data.user);
      setEmail(data.user.email ?? "");
      setMsg({ type: "ok", text: "Perfil atualizado com sucesso." });
      router.refresh();
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Erro." });
    } finally {
      setBusy(false);
    }
  }

  async function handleSetPin(newPin: string | null) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/auth/pin", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: newPin }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao atualizar PIN.");
      setPin("");
      await load();
      setMsg({
        type: "ok",
        text: newPin ? "PIN de 4 dígitos configurado neste perfil." : "PIN removido.",
      });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Erro." });
    } finally {
      setBusy(false);
    }
  }

  async function handleLockNow() {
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

  if (!user) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
        A carregar perfil...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
        <div className="flex items-center gap-2">
          <User className="h-5 w-5 text-teal-700" />
          <h1 className="text-lg font-bold text-slate-900">O Meu Perfil</h1>
        </div>
        <p className="text-xs text-slate-600 mt-1">
          Papel: <strong>{user.role === "rh" ? "Administração / RH" : "Colaborador"}</strong>
          {user.jobTitle ? ` · Função: ${user.jobTitle}` : ""}
          {user.employeeCode ? ` · N.º interno: ${user.employeeCode}` : ""}
        </p>
      </div>

      {msg && (
        <div
          className={`rounded-2xl p-3.5 text-xs ${
            msg.type === "ok"
              ? "bg-emerald-50 border border-emerald-200 text-emerald-900"
              : "bg-red-50 border border-red-200 text-red-800"
          }`}
        >
          {msg.text}
        </div>
      )}

      {user.mustChangePassword && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setMsg(null);
            try {
              const res = await fetch("/api/auth/change-password", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ newPassword }),
              });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || "Erro ao alterar palavra-passe.");
              setNewPassword("");
              setMsg({ type: "ok", text: "Nova palavra-passe definida com sucesso!" });
              await load();
            } catch (err) {
              setMsg({ type: "err", text: err instanceof Error ? err.message : "Erro." });
            } finally {
              setBusy(false);
            }
          }}
          className="rounded-[12px] bg-[#FFF1C2] border border-[#E5C66B] p-4 space-y-3"
        >
          <h2 className="text-sm font-bold text-[#6B4600]">
            Alteração obrigatória da palavra-passe temporária
          </h2>
          <p className="text-xs text-[#6B4600]">
            Entrou com uma credencial temporária emitida pelos Recursos Humanos. Defina
            agora a sua palavra-passe pessoal (mínimo 4 caracteres).
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="password"
              required
              minLength={4}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Nova palavra-passe (mín. 4 caracteres)"
              className="ds-input flex-1 min-w-[200px]"
            />
            <button type="submit" disabled={busy} className="ds-btn-primary text-xs">
              Guardar nova palavra-passe
            </button>
          </div>
        </form>
      )}

      <form
        onSubmit={handleSaveProfile}
        className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3"
      >
        <h2 className="text-sm font-bold text-slate-900">Dados de acesso</h2>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">
            E-mail (opcional — pode adicionar ou alterar a qualquer momento)
          </label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nome@exemplo.pt (opcional)"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Nome</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">
            Nome de utilizador (apelido curto único para login)
          </label>
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Ex.: sofia.almeida"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 text-xs font-semibold"
        >
          <Save className="h-4 w-4" />
          Guardar perfil
        </button>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-teal-700" />
          <h2 className="text-sm font-bold text-slate-900">
            Desbloqueio rápido por PIN (4 dígitos)
          </h2>
        </div>
        <p className="text-xs text-slate-600">
          Permite bloquear e desbloquear rapidamente este dispositivo já autenticado. A
          palavra-passe principal continua a ser obrigatória ao terminar sessão, ao mudar de
          dispositivo ou após 5 tentativas falhadas.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            placeholder="Novo PIN (4 dígitos)"
            className="w-44 rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="button"
            disabled={busy || pin.length !== 4}
            onClick={() => handleSetPin(pin)}
            className="rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white px-3.5 py-2 text-xs font-semibold"
          >
            {user.hasPin ? "Alterar PIN" : "Ativar PIN"}
          </button>
          {user.hasPin && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={handleLockNow}
                className="rounded-xl border border-teal-700 text-teal-800 hover:bg-teal-50 px-3.5 py-2 text-xs font-semibold"
              >
                Bloquear ecrã agora
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSetPin(null)}
                className="rounded-xl border border-red-300 text-red-700 hover:bg-red-50 px-3.5 py-2 text-xs font-semibold"
              >
                Remover PIN
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 pt-1">
          <ShieldCheck className="h-3.5 w-3.5 text-teal-700" />
          <span>
            Estado do PIN: {user.hasPin ? "Ativo (4 dígitos)" : "Não configurado"}
          </span>
        </div>
      </div>
    </div>
  );
}
