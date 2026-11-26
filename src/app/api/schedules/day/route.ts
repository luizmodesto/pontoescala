import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { updateSingleScheduleDayForUser } from "@/lib/services";

const patchDaySchema = z.object({
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  shiftCode: z.string().min(1).max(32).optional(),
  dayStatus: z.enum(["trabalho", "descanso", "ferias", "pendente"]).optional(),
  blocks: z
    .array(
      z.object({
        start: z.string().regex(/^\d{2}:\d{2}$/),
        end: z.string().regex(/^\d{2}:\d{2}$/),
      })
    )
    .optional(),
  isResource: z.boolean().optional(),
  resourceNeedsConfirmation: z.boolean().optional(),
  annotations: z.array(z.string()).optional(),
  needsReview: z.boolean().optional(),
  reviewReason: z.string().nullable().optional(),
  confirmed: z.boolean().optional(),
  notes: z.string().nullable().optional(),
});

export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = patchDaySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
        { status: 400 }
      );
    }

    const { workDate, ...patch } = parsed.data;
    const updated = await updateSingleScheduleDayForUser(user.id, workDate, patch);
    return NextResponse.json({ day: updated });
  } catch (err) {
    console.error("[schedules/day/PATCH]", err);
    return NextResponse.json(
      { error: "Não foi possível atualizar o dia." },
      { status: 500 }
    );
  }
}
