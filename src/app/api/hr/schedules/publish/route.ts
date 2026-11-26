import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import {
  previewFullSheetPublishByHr,
  publishFullSheetByHr,
} from "@/lib/hr-service";

const blockSchema = z.object({
  start: z.string().regex(/^\d{2}:\d{2}$/),
  end: z.string().regex(/^\d{2}:\d{2}$/),
});

const daySchema = z.object({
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

const publishSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  sheetNotes: z.string().nullable().optional(),
  weekly37hRuleNote: z.string().nullable().optional(),
  weekly37hRuleConfirmed: z.boolean().optional(),
  preserveApprovedExceptions: z.boolean().optional(),
  rows: z.array(
    z.object({
      rowIndex: z.number().int().min(0),
      detectedName: z.string(),
      profileId: z.string().uuid().nullable().optional(),
      userId: z.string().uuid().nullable().optional(),
      days: z.array(daySchema),
    })
  ),
});

async function guardHr() {
  const user = await getCurrentUser();
  if (!user) return { error: NextResponse.json({ error: "Não autenticado." }, { status: 401 }) };
  if (user.role !== "rh") {
    return {
      error: NextResponse.json(
        { error: "Acesso reservado à Administração / RH." },
        { status: 403 }
      ),
    };
  }
  return { user };
}

export async function PUT(req: Request) {
  const g = await guardHr();
  if (g.error) return g.error;
  const body = await req.json();
  const parsed = publishSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados da folha inválidos." }, { status: 400 });
  }
  const preview = await previewFullSheetPublishByHr(
    parsed.data.year,
    parsed.data.month,
    parsed.data.rows
  );
  return NextResponse.json(preview);
}

export async function POST(req: Request) {
  const g = await guardHr();
  if (g.error) return g.error;
  const body = await req.json();
  const parsed = publishSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados da folha inválidos." }, { status: 400 });
  }
  const result = await publishFullSheetByHr(g.user!.id, parsed.data);
  return NextResponse.json(result, { status: 201 });
}
