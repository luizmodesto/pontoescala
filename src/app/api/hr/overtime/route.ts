import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { recordOvertimeByHr } from "@/lib/hr-service";

const overtimeSchema = z.object({
  userId: z.string().uuid(),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  durationMinutes: z.number().int().min(1).max(1440).optional(),
  notes: z.string().min(2, "Indique uma observação.").max(400),
});

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  if (user.role !== "rh") {
    return NextResponse.json(
      { error: "Acesso reservado à Administração / RH." },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const parsed = overtimeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
        { status: 400 }
      );
    }
    const created = await recordOvertimeByHr(user.id, parsed.data);
    return NextResponse.json({ overtime: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao lançar horas extraordinárias." },
      { status: 400 }
    );
  }
}
