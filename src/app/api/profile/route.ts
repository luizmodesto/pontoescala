import { NextResponse } from "next/server";
import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { getCurrentUser, isUsernameTaken, isValidUsername } from "@/lib/auth";

const updateProfileSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  email: z.string().max(180).nullable().optional(),
  username: z.string().max(32).nullable().optional(),
});

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }
  return NextResponse.json({ user });
}

export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = updateProfileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
        { status: 400 }
      );
    }

    const nextUsername =
      parsed.data.username === undefined
        ? user.username
        : parsed.data.username?.trim() || null;

    if (nextUsername) {
      if (!isValidUsername(nextUsername)) {
        return NextResponse.json(
          {
            error:
              "Nome de utilizador inválido (use 3 a 32 caracteres: letras, números, ponto, traço ou sublinhado).",
          },
          { status: 400 }
        );
      }
      if (await isUsernameTaken(nextUsername, user.id)) {
        return NextResponse.json(
          { error: "Este nome de utilizador já está a ser utilizado." },
          { status: 409 }
        );
      }
    }

    const nextEmail =
      parsed.data.email === undefined
        ? user.email
        : parsed.data.email?.trim().toLowerCase() || null;

    const db = await getDb();

    if (nextEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        return NextResponse.json(
          { error: "Endereço de e-mail inválido." },
          { status: 400 }
        );
      }
      const existingEmail = await db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            sql`LOWER(${users.email}) = LOWER(${nextEmail})`,
            ne(users.id, user.id)
          )
        )
        .limit(1);
      if (existingEmail.length > 0) {
        return NextResponse.json(
          { error: "Este endereço de e-mail já está associado a outra conta." },
          { status: 409 }
        );
      }
    }

    if (!nextEmail && !nextUsername) {
      return NextResponse.json(
        { error: "Mantenha pelo menos um e-mail ou um nome de utilizador para iniciar sessão." },
        { status: 400 }
      );
    }

    const [updated] = await db
      .update(users)
      .set({
        name: parsed.data.name?.trim() ?? user.name,
        email: nextEmail,
        username: nextUsername,
      })
      .where(eq(users.id, user.id))
      .returning();

    return NextResponse.json({
      user: {
        ...user,
        name: updated.name,
        email: updated.email,
        username: updated.username,
      },
    });
  } catch (err) {
    console.error("[profile/PATCH]", err);
    return NextResponse.json(
      { error: "Não foi possível atualizar o perfil." },
      { status: 500 }
    );
  }
}
