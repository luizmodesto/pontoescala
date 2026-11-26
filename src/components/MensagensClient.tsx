"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Megaphone,
  MessageSquare,
  Send,
  Shield,
  User,
} from "lucide-react";
import { Alert, Button, Card, Modal } from "@/components/ui/DesignSystem";

interface ContactItem {
  id: string;
  name: string;
  username: string | null;
  role: "colaborador" | "rh";
  jobTitle: string | null;
  unreadCount: number;
  lastMessage: string | null;
  lastMessageAt: string | null;
  lastFromMe: boolean;
}

interface DirectMessageItem {
  id: string;
  senderUserId: string;
  recipientUserId: string;
  body: string;
  isHrAnnouncement: boolean;
  readAt: string | null;
  createdAt: string;
}

function formatMsgTimePt(iso: string): string {
  try {
    return new Intl.DateTimeFormat("pt-PT", {
      timeZone: "Europe/Lisbon",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

export function MensagensClient({
  currentUserId,
  currentUserRole,
  initialContactId,
}: {
  currentUserId: string;
  currentUserRole: "colaborador" | "rh";
  initialContactId: string | null;
}) {
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [selectedContactId, setSelectedContactId] = useState<string | null>(
    initialContactId
  );
  const [messages, setMessages] = useState<DirectMessageItem[]>([]);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  // RH broadcast modal
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastBody, setBroadcastBody] = useState("");

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const loadData = useCallback(
    async (withId: string | null, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const qs = withId ? `?withUserId=${encodeURIComponent(withId)}` : "";
        const res = await fetch(`/api/messages${qs}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          setContacts(data.contacts ?? []);
          if (withId) {
            setMessages(data.messages ?? []);
          }
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    loadData(selectedContactId);
  }, [selectedContactId, loadData]);

  // Auto-refresh thread & unread counts every 8s
  useEffect(() => {
    const timer = setInterval(() => {
      loadData(selectedContactId, true);
    }, 8000);
    return () => clearInterval(timer);
  }, [selectedContactId, loadData]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  async function handleSendDirect(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedContactId || !draft.trim()) return;
    setSending(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientUserId: selectedContactId,
          body: draft.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Não foi possível enviar a mensagem.");
      }
      setDraft("");
      await loadData(selectedContactId, true);
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "Erro ao enviar mensagem.",
      });
    } finally {
      setSending(false);
    }
  }

  async function handleSendBroadcast(e: React.FormEvent) {
    e.preventDefault();
    if (!broadcastBody.trim()) return;
    setSending(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipientUserId: "ALL",
          body: broadcastBody.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Não foi possível enviar o aviso.");
      }
      setBroadcastBody("");
      setBroadcastOpen(false);
      setFeedback({
        type: "ok",
        text: `Mensagem enviada para ${data.sentCount} colaborador(es) ativo(s).`,
      });
      await loadData(selectedContactId, true);
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "Erro ao enviar aviso.",
      });
    } finally {
      setSending(false);
    }
  }

  const filteredContacts = contacts.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      (c.username ?? "").toLowerCase().includes(q) ||
      (c.jobTitle ?? "").toLowerCase().includes(q)
    );
  });

  const activeContact = contacts.find((c) => c.id === selectedContactId) ?? null;

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[#15354A] flex items-center gap-2">
              <MessageSquare className="h-5 w-5 text-[#08736B]" />
              Central de Mensagens
            </h1>
            <p className="text-xs text-[#4D6371] mt-1">
              {currentUserRole === "rh"
                ? "Envie mensagens diretas a qualquer colaboradora ou um aviso geral para toda a equipa."
                : "Troque mensagens diretas com colegas ou fale diretamente com a Administração / RH."}
            </p>
          </div>

          {currentUserRole === "rh" && (
            <Button
              variant="primary"
              type="button"
              onClick={() => setBroadcastOpen(true)}
            >
              <Megaphone className="h-4 w-4" />
              Enviar aviso a todos
            </Button>
          )}
        </div>
      </Card>

      {feedback && (
        <Alert variant={feedback.type === "ok" ? "success" : "error"}>
          {feedback.text}
        </Alert>
      )}

      <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
        {/* Lista de contactos */}
        <Card
          className={`md:col-span-5 p-3 space-y-3 ${
            selectedContactId ? "hidden md:block" : "block"
          }`}
        >
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar colega ou RH..."
            className="ds-input text-sm"
          />

          {loading && contacts.length === 0 ? (
            <p className="text-xs text-[#4D6371] py-6 text-center">
              A carregar contactos...
            </p>
          ) : filteredContacts.length === 0 ? (
            <p className="text-xs text-[#4D6371] py-6 text-center">
              Nenhum contacto ativo encontrado.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-[60vh] overflow-auto pr-1">
              {filteredContacts.map((c) => {
                const isActive = c.id === selectedContactId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedContactId(c.id)}
                    className={`w-full text-left rounded-[12px] border p-3 transition flex items-start justify-between gap-2 ${
                      isActive
                        ? "border-[#08736B] bg-[#E7F3EF]/60"
                        : "border-[#D8E2E8] bg-white hover:bg-[#F4F7F8]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <strong className="text-sm text-[#15354A] truncate">
                          {c.name}
                        </strong>
                        {c.role === "rh" && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-[#15354A] text-white px-2 py-0.5 text-[10px] font-bold">
                            <Shield className="h-2.5 w-2.5" />
                            RH
                          </span>
                        )}
                      </div>
                      {c.lastMessage ? (
                        <p className="text-xs text-[#4D6371] truncate mt-0.5">
                          {c.lastFromMe ? "Você: " : ""}
                          {c.lastMessage}
                        </p>
                      ) : (
                        <p className="text-xs text-slate-400 mt-0.5">
                          {c.jobTitle || "Iniciar conversa"}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {c.lastMessageAt && (
                        <span className="text-[10px] text-[#4D6371] tabular-nums">
                          {formatMsgTimePt(c.lastMessageAt)}
                        </span>
                      )}
                      {c.unreadCount > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#08736B] text-white text-[11px] font-bold flex items-center justify-center tabular-nums">
                          {c.unreadCount}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        {/* Conversa ativa */}
        <Card
          className={`md:col-span-7 p-0 overflow-hidden flex flex-col min-h-[460px] max-h-[70vh] ${
            selectedContactId ? "flex" : "hidden md:flex"
          }`}
        >
          {activeContact ? (
            <>
              <div className="px-4 py-3 border-b border-[#D8E2E8] bg-[#F4F7F8] flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedContactId(null)}
                  className="md:hidden inline-flex items-center justify-center h-9 w-9 rounded-lg border border-[#D8E2E8] bg-white text-[#15354A]"
                  aria-label="Voltar aos contactos"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div className="h-9 w-9 rounded-full bg-[#15354A] text-white flex items-center justify-center shrink-0">
                  {activeContact.role === "rh" ? (
                    <Shield className="h-4 w-4" />
                  ) : (
                    <User className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-[#15354A] truncate">
                    {activeContact.name}
                  </h2>
                  <p className="text-[11px] text-[#4D6371] truncate">
                    {activeContact.role === "rh"
                      ? "Administração / Recursos Humanos"
                      : activeContact.jobTitle || "Colaborador"}
                  </p>
                </div>
              </div>

              <div className="flex-1 overflow-auto p-4 space-y-2.5 bg-white">
                {messages.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-12">
                    Ainda não existem mensagens nesta conversa. Escreva abaixo para iniciar.
                  </p>
                ) : (
                  messages.map((m) => {
                    const mine = m.senderUserId === currentUserId;
                    return (
                      <div
                        key={m.id}
                        className={`flex ${mine ? "justify-end" : "justify-start"}`}
                      >
                        <div
                          className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm shadow-xs ${
                            mine
                              ? "bg-[#08736B] text-white rounded-br-sm"
                              : m.isHrAnnouncement
                                ? "bg-[#FFF1C2] text-[#172D3B] border border-[#E5C66B] rounded-bl-sm"
                                : "bg-[#F4F7F8] text-[#172D3B] border border-[#D8E2E8] rounded-bl-sm"
                          }`}
                        >
                          {!mine && m.isHrAnnouncement && (
                            <span className="block text-[10px] font-bold uppercase tracking-wide text-[#6B4600] mb-0.5">
                              Mensagem do RH
                            </span>
                          )}
                          <p className="whitespace-pre-wrap break-words">{m.body}</p>
                          <span
                            className={`block text-[10px] mt-1 tabular-nums ${
                              mine ? "text-[#E7F3EF] text-right" : "text-[#4D6371]"
                            }`}
                          >
                            {formatMsgTimePt(m.createdAt)}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              <form
                onSubmit={handleSendDirect}
                className="p-3 border-t border-[#D8E2E8] bg-[#F4F7F8] flex items-center gap-2"
              >
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={`Escrever mensagem para ${activeContact.name}...`}
                  maxLength={2000}
                  className="ds-input flex-1 bg-white text-sm"
                />
                <Button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  className="shrink-0"
                >
                  <Send className="h-4 w-4" />
                  <span className="hidden sm:inline">Enviar</span>
                </Button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[#4D6371] space-y-2">
              <MessageSquare className="h-10 w-10 text-[#08736B]/50" />
              <p className="text-sm font-semibold text-[#15354A]">
                Selecione um contacto à esquerda
              </p>
              <p className="text-xs max-w-xs">
                Escolha uma colega ou a Administração/RH para ver a conversa e enviar mensagens
                diretas.
              </p>
            </div>
          )}
        </Card>
      </div>

      {/* Modal de aviso geral do RH para todos os colaboradores */}
      {broadcastOpen && (
        <Modal
          title="Enviar mensagem para todos os colaboradores"
          onClose={() => setBroadcastOpen(false)}
        >
          <form onSubmit={handleSendBroadcast} className="space-y-3">
            <p className="text-xs text-[#4D6371]">
              Esta mensagem será entregue na Central de Mensagens e nas Notificações de{" "}
              <strong>todos os colaboradores com conta ativa</strong>.
            </p>
            <textarea
              required
              rows={4}
              maxLength={2000}
              value={broadcastBody}
              onChange={(e) => setBroadcastBody(e.target.value)}
              placeholder="Escreva o aviso ou informação para toda a equipa..."
              className="ds-input w-full text-sm"
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setBroadcastOpen(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={sending || !broadcastBody.trim()}>
                <Megaphone className="h-4 w-4" />
                {sending ? "A enviar..." : "Enviar a todos"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
