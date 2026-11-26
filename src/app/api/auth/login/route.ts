import { NextResponse } from "next/server";
import { z } from "zod";
import {
  authenticateByIdentifier,
  createSessionForUser,
  setSessionCookie,
} from "@/lib/auth";

const loginSchema = z.object({
  identifier: z.string().min(1, "Indique o e-mail ou nome de utilizador.").optional(),
  email: z.string().optional(),
  password: z.string().min(1, "Indique a palavra-passe."),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
        { status: 400 }
      );
    }

    const identifier = (parsed.data.identifier ?? parsed.data.email ?? "").trim();
    if (!identifier) {
      return NextResponse.json(
        { error: "Indique o e-mail ou nome de utilizador." },
        { status: 400 }
      );
    }

    const result = await authenticateByIdentifier(identifier, parsed.data.password);
    if (!result.ok) {
      const status = result.code === "LOCKED" ? 429 : result.code === "INACTIVE" ? 403 : 401;
      return NextResponse.json({ error: result.error }, { status });
    }

    const session = await createSessionForUser(result.user.id);
    await setSessionCookie(session.rawToken, session.expiresAt);

    return NextResponse.json({ user: result.user });
  } catch (err) {
    console.error("[auth/login]", err);
    return NextResponse.json(
      { error: "Não foi possível iniciar sessão." },
      { status: 500 }
    );
  }
}
