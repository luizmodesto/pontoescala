import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import {
  createSessionForUser,
  createUserAccount,
  isUsernameTaken,
  isValidUsername,
  setSessionCookie,
} from "@/lib/auth";

const registerSchema = z.object({
  name: z.string().min(2, "Indique o seu nome (mínimo 2 caracteres).").max(120),
  email: z.string().email("Indique um endereço de e-mail válido."),
  username: z.string().max(32).optional(),
  password: z
    .string()
    .min(4, "A palavra-passe deve ter pelo menos 4 caracteres.")
    .max(128),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
        { status: 400 }
      );
    }

    const db = await getDb();
    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (existing) {
      return NextResponse.json(
        { error: "Já existe uma conta registada com este e-mail." },
        { status: 409 }
      );
    }

    const cleanUsername = parsed.data.username?.trim() || null;
    if (cleanUsername) {
      if (!isValidUsername(cleanUsername)) {
        return NextResponse.json(
          {
            error:
              "Nome de utilizador inválido (use 3 a 32 caracteres: letras, números, ponto, traço ou sublinhado).",
          },
          { status: 400 }
        );
      }
      if (await isUsernameTaken(cleanUsername)) {
        return NextResponse.json(
          { error: "Este nome de utilizador já está a ser utilizado." },
          { status: 409 }
        );
      }
    }

    // Public registration ALWAYS creates a 'colaborador' account
    const user = await createUserAccount({
      name: parsed.data.name,
      email: normalizedEmail,
      username: cleanUsername,
      password: parsed.data.password,
      role: "colaborador",
    });
    const session = await createSessionForUser(user.id);
    await setSessionCookie(session.rawToken, session.expiresAt);

    return NextResponse.json({ user }, { status: 201 });
  } catch (err) {
    console.error("[auth/register]", err);
    return NextResponse.json(
      { error: "Não foi possível criar a conta." },
      { status: 500 }
    );
  }
}
