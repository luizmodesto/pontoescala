import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import {
  createSwapRequest,
  isBeforeSwapCutoffLisbon,
  listEligibleSwapColleagues,
  listSwapsForUser,
} from "@/lib/swaps-service";

const createSwapSchema = z.object({
  requesterWorkDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  targetUserId: z.string().uuid(),
});

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const eligibleForDate = searchParams.get("eligibleForDate");
  if (eligibleForDate && /^\d{4}-\d{2}-\d{2}$/.test(eligibleForDate)) {
    const allowed = isBeforeSwapCutoffLisbon(eligibleForDate);
    const colleagues = allowed
      ? await listEligibleSwapColleagues(user.id, eligibleForDate)
      : [];
    return NextResponse.json({ allowed, colleagues });
  }

  const swaps = await listSwapsForUser(user.id);
  return NextResponse.json({ swaps });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = createSwapSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados do pedido de troca inválidos." }, { status: 400 });
    }
    const created = await createSwapRequest(user.id, parsed.data);
    return NextResponse.json({ swap: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao criar pedido de troca." },
      { status: 400 }
    );
  }
}
