import { NextResponse } from "next/server";
import { z } from "zod";
import { changePasswordForUser, getCurrentUser } from "@/lib/auth";

const schema = z.object({
  newPassword: z
    .string()
    .min(4, "A nova palavra-passe deve ter pelo menos 4 caracteres.")
    .max(128),
});

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }
  const body = await req.json();
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Palavra-passe inválida." },
      { status: 400 }
    );
  }
  await changePasswordForUser(user.id, parsed.data.newPassword);
  return NextResponse.json({ ok: true });
}
