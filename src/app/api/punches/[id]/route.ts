import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { correctPunchForUser } from "@/lib/services";

const correctSchema = z.object({
  newTimeHm: z.string().regex(/^\d{2}:\d{2}$/, "Indique a hora no formato HH:MM."),
  reason: z
    .string()
    .min(3, "Indique o motivo da correção (mínimo 3 caracteres).")
    .max(300),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  const { id } = await context.params;

  try {
    const body = await req.json();
    const parsed = correctSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
        { status: 400 }
      );
    }

    const updated = await correctPunchForUser(
      user.id,
      id,
      parsed.data.newTimeHm,
      parsed.data.reason
    );

    if (!updated) {
      return NextResponse.json(
        { error: "Marcação não encontrada ou sem permissão." },
        { status: 404 }
      );
    }

    return NextResponse.json({ punch: updated });
  } catch (err) {
    console.error("[punches/PATCH]", err);
    return NextResponse.json(
      { error: "Não foi possível corrigir a marcação." },
      { status: 500 }
    );
  }
}
