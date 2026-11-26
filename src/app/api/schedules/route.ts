import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import {
  getMonthScheduleForUser,
  previewReimportDiffForUser,
  saveMonthScheduleForUser,
} from "@/lib/services";

const blockSchema = z.object({
  start: z.string().regex(/^\d{2}:\d{2}$/),
  end: z.string().regex(/^\d{2}:\d{2}$/),
});

const dayInputSchema = z.object({
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  shiftCode: z.string().min(1).max(32),
  dayStatus: z.enum(["trabalho", "descanso", "ferias", "pendente"]),
  blocks: z.array(blockSchema).default([]),
  isResource: z.boolean().default(false),
  resourceNeedsConfirmation: z.boolean().default(false),
  annotations: z.array(z.string()).default([]),
  needsReview: z.boolean().default(false),
  reviewReason: z.string().nullable().optional(),
  confirmed: z.boolean().default(true),
  notes: z.string().nullable().optional(),
});

const saveScheduleSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  sheetNotes: z.string().nullable().optional(),
  weekly37hRuleNote: z.string().nullable().optional(),
  weekly37hRuleConfirmed: z.boolean().optional(),
  weekly37hAdjustmentMinutes: z.number().int().min(-60).max(60).optional(),
  days: z.array(dayInputSchema).min(1).max(31),
});

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const year = Number(searchParams.get("year"));
  const month = Number(searchParams.get("month"));

  if (!year || !month || month < 1 || month > 12) {
    return NextResponse.json(
      { error: "Parâmetros year e month inválidos." },
      { status: 400 }
    );
  }

  const data = await getMonthScheduleForUser(user.id, year, month);
  return NextResponse.json(data);
}

/**
 * PUT /api/schedules — Preview re-import diff before saving
 */
export async function PUT(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = saveScheduleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados da escala inválidos." },
        { status: 400 }
      );
    }

    const preview = await previewReimportDiffForUser(
      user.id,
      parsed.data.year,
      parsed.data.month,
      parsed.data.days
    );
    return NextResponse.json(preview);
  } catch (err) {
    console.error("[schedules/PUT]", err);
    return NextResponse.json(
      { error: "Erro ao comparar alterações da escala." },
      { status: 500 }
    );
  }
}

/**
 * POST /api/schedules — Save only the user's approved monthly schedule
 */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = saveScheduleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados da escala inválidos." },
        { status: 400 }
      );
    }

    const saved = await saveMonthScheduleForUser(user.id, parsed.data);
    return NextResponse.json(saved, { status: 201 });
  } catch (err) {
    console.error("[schedules/POST]", err);
    return NextResponse.json(
      { error: "Não foi possível guardar a escala." },
      { status: 500 }
    );
  }
}
