import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { getDaySnapshotForUser, recordPunchForUser } from "@/lib/services";
import { getTodayLisbon, lisbonLocalToUtc } from "@/lib/timezone";

const createPunchSchema = z.object({
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  actionType: z.enum([
    "clock_in",
    "break_start",
    "break_end",
    "clock_out",
    "extra_break_start",
    "extra_break_end",
  ]),
  sequence: z.number().int().min(1).max(20).optional(),
  plannedTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional(),
  customTimeHm: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  idempotencyKey: z.string().max(128).optional(),
});

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const workDate = searchParams.get("date") || getTodayLisbon();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) {
    return NextResponse.json({ error: "Data inválida." }, { status: 400 });
  }

  const snapshot = await getDaySnapshotForUser(user.id, workDate);
  return NextResponse.json(snapshot);
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = createPunchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados de marcação inválidos." },
        { status: 400 }
      );
    }

    const recordedAtUtc = parsed.data.customTimeHm
      ? lisbonLocalToUtc(parsed.data.workDate, parsed.data.customTimeHm)
      : new Date();

    const result = await recordPunchForUser(user.id, {
      workDate: parsed.data.workDate,
      actionType: parsed.data.actionType,
      sequence: parsed.data.sequence ?? 1,
      plannedTime: parsed.data.plannedTime ?? null,
      recordedAtUtc,
      idempotencyKey: parsed.data.idempotencyKey,
    });

    return NextResponse.json(result, { status: result.duplicate ? 200 : 201 });
  } catch (err) {
    console.error("[punches/POST]", err);
    return NextResponse.json(
      { error: "Falha ao registar o ponto. Tente novamente." },
      { status: 500 }
    );
  }
}
