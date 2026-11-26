import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import {
  deletePushSubscriptionForUser,
  savePushSubscriptionForUser,
} from "@/lib/services";

const subscribeSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = subscribeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Subscrição Web Push inválida." },
        { status: 400 }
      );
    }

    await savePushSubscriptionForUser(user.id, {
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    console.error("[push/subscribe/POST]", err);
    return NextResponse.json(
      { error: "Erro ao guardar subscrição de notificações." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const endpoint = typeof body?.endpoint === "string" ? body.endpoint : "";
    if (!endpoint) {
      return NextResponse.json({ error: "Endpoint em falta." }, { status: 400 });
    }
    await deletePushSubscriptionForUser(user.id, endpoint);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[push/subscribe/DELETE]", err);
    return NextResponse.json(
      { error: "Erro ao remover subscrição." },
      { status: 500 }
    );
  }
}
