import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import {
  finalizeSwapRequest,
  listEligibleCounterDates,
  respondToSwapRequest,
} from "@/lib/swaps-service";

const patchSwapSchema = z.object({
  step: z.enum(["respond", "confirm"]),
  accept: z.boolean().optional(),
  confirm: z.boolean().optional(),
  counterWorkDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  note: z.string().max(300).optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }
  const { id } = await context.params;
  const counterDates = await listEligibleCounterDates(id, user.id);
  return NextResponse.json({ counterDates });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const { id } = await context.params;
  try {
    const body = await req.json();
    const parsed = patchSwapSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
    }

    if (parsed.data.step === "respond") {
      const updated = await respondToSwapRequest(user.id, id, {
        accept: Boolean(parsed.data.accept),
        counterWorkDate: parsed.data.counterWorkDate,
        note: parsed.data.note,
      });
      return NextResponse.json({ swap: updated });
    }

    const finalized = await finalizeSwapRequest(user.id, id, {
      confirm: Boolean(parsed.data.confirm),
      note: parsed.data.note,
    });
    return NextResponse.json({ swap: finalized });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao processar troca." },
      { status: 400 }
    );
  }
}
