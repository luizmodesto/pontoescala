"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Clock, Eye, EyeOff, Lock, ShieldCheck } from "lucide-react";
import { Alert, Button } from "@/components/ui/DesignSystem";

export default function EntrarPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register" | "pin">("login");
  const [name, setName] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pin, setPin] = useState("");
  const [lockedUserName, setLockedUserName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.user?.pinLocked) {
          setLockedUserName(d.user.name);
          setMode("pin");
        }
      })
      .catch(() => {});
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === "pin") {
        const res = await fetch("/api/auth/pin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "unlock", pin }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error ?? "PIN incorreto.");
          setPin("");
          if (data.requireFullLogin) {
            setMode("login");
            setLockedUserName(null);
          }
          return;
        }
        router.push("/hoje");
        router.refresh();
        return;
      }

      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload =
        mode === "login"
          ? { identifier, password }
          : { name, email, username: username.trim() || undefined, password };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Não foi possível autenticar.");
        return;
      }
      if (data.user?.mustChangePassword) {
        router.push("/perfil?alterarSenha=1");
      } else {
        router.push("/hoje");
      }
      router.refresh();
    } catch {
      setError("Erro de ligação ao servidor. Verifique a rede e tente novamente.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[#15354A] px-4 py-8">
      <div className="w-full max-w-md bg-white rounded-[12px] border border-[#D8E2E8] shadow-xl p-6 sm:p-8 space-y-6">
        {/* Marca discreta "Ponto Escala" no canto superior direito */}
        <div className="flex justify-end">
          <div className="inline-flex items-center gap-2">
            <span className="h-7 w-7 rounded-[8px] bg-[#15354A] text-white flex items-center justify-center shadow-xs">
              {mode === "pin" ? (
                <Lock className="h-4 w-4" />
              ) : (
                <Clock className="h-4 w-4" />
              )}
            </span>
            <span className="text-sm font-bold text-[#15354A] tracking-tight">
              Ponto Escala
            </span>
          </div>
        </div>

        {/* Logótipo centrado da associação e identificação institucional */}
        <div className="flex flex-col items-center text-center space-y-3 -mt-2">
          <img
            src="/logo-assl.png"
            alt="Logótipo da Associação de Solidariedade Social de Loureiro"
            className="h-24 w-auto object-contain"
          />

          <div className="space-y-0.5">
            <h1 className="text-[15px] font-bold text-[#172D3B] leading-snug">
              Associação de Solidariedade Social de Loureiro
            </h1>
            <p className="text-xs font-semibold text-[#172D3B]">
              Centro de Dia e Serviço de Apoio Domiciliário
            </p>
          </div>

          <p className="text-sm text-[#4D6371] pt-1">
            {mode === "pin"
              ? `Sessão bloqueada${lockedUserName ? ` (${lockedUserName})` : ""}. Introduza o seu PIN de 4 dígitos.`
              : "Acompanhe a sua escala mensal e registe o seu ponto."}
          </p>
        </div>

        {mode !== "pin" && (
          <div className="grid grid-cols-2 rounded-[12px] bg-[#F4F7F8] border border-[#D8E2E8] p-1">
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
              }}
              className={`min-h-[44px] text-sm font-semibold rounded-[10px] transition ${
                mode === "login"
                  ? "bg-white text-[#15354A] shadow-sm border border-[#D8E2E8]"
                  : "text-[#4D6371] hover:text-[#15354A]"
              }`}
            >
              Iniciar sessão
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setError(null);
              }}
              className={`min-h-[44px] text-sm font-semibold rounded-[10px] transition ${
                mode === "register"
                  ? "bg-white text-[#15354A] shadow-sm border border-[#D8E2E8]"
                  : "text-[#4D6371] hover:text-[#15354A]"
              }`}
            >
              Criar conta
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "pin" ? (
            <div className="space-y-3">
              <label
                htmlFor="pin"
                className="block text-sm font-semibold text-[#172D3B]"
              >
                PIN de 4 dígitos
              </label>
              <input
                id="pin"
                type="password"
                inputMode="numeric"
                pattern="\d{4}"
                maxLength={4}
                required
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="••••"
                className="ds-input text-center tracking-[0.6em] text-2xl font-bold tabular-nums"
              />
              <button
                type="button"
                onClick={async () => {
                  await fetch("/api/auth/logout", { method: "POST" });
                  setMode("login");
                  setLockedUserName(null);
                  setError(null);
                }}
                className="min-h-[44px] text-sm font-semibold text-[#08736B] hover:underline"
              >
                Entrar com e-mail/utilizador e palavra-passe
              </button>
            </div>
          ) : (
            <>
              {mode === "register" && (
                <>
                  <div>
                    <label
                      htmlFor="name"
                      className="block text-sm font-semibold text-[#172D3B] mb-1.5"
                    >
                      Nome completo
                    </label>
                    <input
                      id="name"
                      type="text"
                      required
                      minLength={2}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ex.: Sofia Almeida"
                      className="ds-input"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="email"
                      className="block text-sm font-semibold text-[#172D3B] mb-1.5"
                    >
                      E-mail
                    </label>
                    <input
                      id="email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="nome@exemplo.pt"
                      className="ds-input"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="username"
                      className="block text-sm font-semibold text-[#172D3B] mb-1.5"
                    >
                      Nome de utilizador (opcional)
                    </label>
                    <input
                      id="username"
                      type="text"
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Ex.: sofia.almeida"
                      className="ds-input"
                    />
                  </div>
                </>
              )}

              {mode === "login" && (
                <div>
                  <label
                    htmlFor="identifier"
                    className="block text-sm font-semibold text-[#172D3B] mb-1.5"
                  >
                    E-mail ou nome de utilizador
                  </label>
                  <input
                    id="identifier"
                    type="text"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="nome@exemplo.pt ou apelido"
                    className="ds-input"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="password"
                  className="block text-sm font-semibold text-[#172D3B] mb-1.5"
                >
                  Palavra-passe
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={4}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mínimo 4 caracteres"
                    className="ds-input pr-12"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={
                      showPassword ? "Ocultar palavra-passe" : "Mostrar palavra-passe"
                    }
                    title={
                      showPassword ? "Ocultar palavra-passe" : "Mostrar palavra-passe"
                    }
                    className="absolute inset-y-0 right-0 min-w-[44px] flex items-center justify-center text-[#4D6371] hover:text-[#15354A]"
                  >
                    {showPassword ? (
                      <EyeOff className="h-5 w-5" />
                    ) : (
                      <Eye className="h-5 w-5" />
                    )}
                  </button>
                </div>
              </div>
            </>
          )}

          {error && <Alert variant="error">{error}</Alert>}

          <Button type="submit" loading={loading} className="w-full">
            {mode === "pin"
              ? "Desbloquear com PIN"
              : mode === "login"
                ? "Entrar"
                : "Criar conta de colaborador"}
          </Button>
        </form>

        <div className="pt-4 border-t border-[#D8E2E8] flex items-start gap-2.5 text-xs text-[#4D6371]">
          <ShieldCheck className="h-4 w-4 text-[#08736B] shrink-0 mt-0.5" />
          <p>
            Conta individual e privada. Contas existentes continuam a entrar pelo e-mail e
            podem definir um nome de utilizador e PIN no perfil. Fuso horário: Europe/Lisbon.
          </p>
        </div>
      </div>
    </div>
  );
}
