import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { sendTestPushToUser } from "@/lib/services";

export async function POST() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  const result = await sendTestPushToUser(user.id);
  if (!result.ok) {
    const msg =
      result.reason === "VAPID_NOT_CONFIGURED"
        ? "Chaves VAPID não configuradas no servidor. Veja a secção de configuração."
        : "Não existe nenhuma subscrição ativa neste dispositivo. Clique primeiro em Ativar notificações.";
    return NextResponse.json({ error: msg, reason: result.reason }, { status: 400 });
  }

  return NextResponse.json({ ok: true, sent: result.sent });
}
