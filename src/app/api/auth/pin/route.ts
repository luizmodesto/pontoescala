import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import {
  clearSessionCookie,
  getCurrentUser,
  revokeSessionToken,
  SESSION_COOKIE_NAME,
  setPinForUser,
  setPinLockedCookie,
  verifyPinForUser,
} from "@/lib/auth";

const pinActionSchema = z.object({
  action: z.enum(["lock", "unlock"]),
  pin: z.string().optional(),
});

const setPinSchema = z.object({
  pin: z.string().nullable(),
});

/**
 * POST /api/auth/pin — Lock device session with PIN or unlock with 4-digit PIN
 */
export async function POST(req: Request) {
  const user = await getCurrentUser({ allowPinLocked: true });
  if (!user) {
    return NextResponse.json(
      { error: "Sessão expirada. Inicie sessão com a palavra-passe principal." },
      { status: 401 }
    );
  }

  try {
    const body = await req.json();
    const parsed = pinActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
    }

    if (parsed.data.action === "lock") {
      if (!user.hasPin) {
        return NextResponse.json(
          { error: "Configure primeiro um PIN de 4 dígitos no seu perfil." },
          { status: 400 }
        );
      }
      await setPinLockedCookie(true);
      return NextResponse.json({ ok: true, pinLocked: true });
    }

    // Unlock
    const check = await verifyPinForUser(user.id, parsed.data.pin ?? "");
    if (!check.ok) {
      if (check.requireFullLogin) {
        const cookieStore = await cookies();
        const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
        if (token) await revokeSessionToken(token);
        await clearSessionCookie();
      }
      return NextResponse.json(
        { error: check.error, requireFullLogin: check.requireFullLogin },
        { status: check.requireFullLogin ? 401 : 400 }
      );
    }

    await setPinLockedCookie(false);
    return NextResponse.json({ ok: true, pinLocked: false });
  } catch (err) {
    console.error("[auth/pin/POST]", err);
    return NextResponse.json({ error: "Erro ao validar PIN." }, { status: 500 });
  }
}

/**
 * PUT /api/auth/pin — Set or remove 4-digit PIN for authenticated user
 */
export async function PUT(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou bloqueada." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = setPinSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }
    await setPinForUser(user.id, parsed.data.pin);
    return NextResponse.json({ ok: true, hasPin: parsed.data.pin !== null });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao guardar PIN." },
      { status: 400 }
    );
  }
}
