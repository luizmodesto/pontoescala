import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { listShiftTemplates, upsertShiftTemplateByHr } from "@/lib/hr-service";

const templateSchema = z.object({
  code: z.string().min(1).max(32),
  name: z.string().min(2).max(80),
  shortLabel: z.string().min(1).max(40),
  dayStatus: z.enum(["trabalho", "descanso", "ferias", "anotacao"]),
  blocks: z
    .array(
      z.object({
        start: z.string().regex(/^\d{2}:\d{2}$/),
        end: z.string().regex(/^\d{2}:\d{2}$/),
      })
    )
    .default([]),
  hex: z.string().min(4).max(16),
  textHex: z.string().min(4).max(16),
  borderHex: z.string().min(4).max(16),
  description: z.string().min(1).max(400),
});

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const templates = await listShiftTemplates();
  return NextResponse.json({ templates });
}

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
    const parsed = templateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Modelo de turno inválido." }, { status: 400 });
    }
    const saved = await upsertShiftTemplateByHr(user.id, parsed.data);
    return NextResponse.json({ template: saved }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao guardar modelo." },
      { status: 400 }
    );
  }
}
