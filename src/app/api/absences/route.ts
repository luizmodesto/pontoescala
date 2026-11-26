import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import {
  createAbsenceRequest,
  listAbsenceRequestsForUser,
  listEligibleCompensationDates,
} from "@/lib/absences-service";

const createAbsenceSchema = z.object({
  requestType: z.enum(["folga", "ausencia"]),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().min(3, "O motivo é obrigatório (mínimo 3 caracteres).").max(600),
  proposedCompensationDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  noEligibleCompensation: z.boolean().optional(),
});

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const compForDate = searchParams.get("compensationForDate");
  if (compForDate && /^\d{4}-\d{2}-\d{2}$/.test(compForDate)) {
    const dates = await listEligibleCompensationDates(user.id, compForDate);
    return NextResponse.json({ eligibleCompensationDates: dates });
  }

  const requests = await listAbsenceRequestsForUser(user.id);
  return NextResponse.json({ requests });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = createAbsenceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados do pedido inválidos." },
        { status: 400 }
      );
    }

    const created = await createAbsenceRequest(user.id, parsed.data);
    return NextResponse.json({ request: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao submeter pedido." },
      { status: 400 }
    );
  }
}
