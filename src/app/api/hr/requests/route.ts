import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import {
  decideAbsenceRequestByHr,
  listAllAbsenceRequestsForHr,
} from "@/lib/absences-service";
import { listAllSwapsForHr } from "@/lib/swaps-service";
import { listRecentAuditLogs } from "@/lib/hr-service";

const decideAbsenceSchema = z.object({
  requestId: z.string().uuid(),
  approve: z.boolean(),
  approvedCompensationDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  approvedCompensationBlocks: z
    .array(
      z.object({
        start: z.string().regex(/^\d{2}:\d{2}$/),
        end: z.string().regex(/^\d{2}:\d{2}$/),
      })
    )
    .nullable()
    .optional(),
  hrDecisionNote: z.string().max(500).optional(),
});

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  if (user.role !== "rh") {
    return NextResponse.json(
      { error: "Acesso reservado à Administração / RH." },
      { status: 403 }
    );
  }

  const [absences, swaps, auditLogs] = await Promise.all([
    listAllAbsenceRequestsForHr(),
    listAllSwapsForHr(),
    listRecentAuditLogs(40),
  ]);

  return NextResponse.json({ absences, swaps, auditLogs });
}

export async function PATCH(req: Request) {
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
    const parsed = decideAbsenceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados de decisão inválidos." }, { status: 400 });
    }
    const decided = await decideAbsenceRequestByHr(user.id, parsed.data.requestId, {
      approve: parsed.data.approve,
      approvedCompensationDate: parsed.data.approvedCompensationDate,
      approvedCompensationBlocks: parsed.data.approvedCompensationBlocks,
      hrDecisionNote: parsed.data.hrDecisionNote,
    });
    return NextResponse.json({ request: decided });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao decidir pedido." },
      { status: 400 }
    );
  }
}
