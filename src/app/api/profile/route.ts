import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { getCurrentUser, isUsernameTaken, isValidUsername } from "@/lib/auth";

const updateProfileSchema = z.object({
  name: z.string().min(2).max(120).optional(),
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

    const db = await getDb();
    const [updated] = await db
      .update(users)
      .set({
        name: parsed.data.name?.trim() ?? user.name,
        username: nextUsername,
      })
      .where(eq(users.id, user.id))
      .returning();

    return NextResponse.json({
      user: {
        ...user,
        name: updated.name,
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
