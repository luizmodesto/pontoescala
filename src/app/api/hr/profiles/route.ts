import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import {
  createOrUpdateEmployeeProfileByHr,
  linkProfileToUserByHr,
  listEmployeeProfilesForHr,
} from "@/lib/hr-service";

const upsertProfileSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(2).max(120),
  email: z.string().max(180).nullable().optional(),
  username: z.string().max(64).nullable().optional(),
  sheetAliases: z.array(z.string()).optional(),
  jobTitle: z.string().max(120).nullable().optional(),
  employeeCode: z.string().max(40).nullable().optional(),
  active: z.boolean().optional(),
});

const linkSchema = z.object({
  profileId: z.string().uuid(),
  targetUserId: z.string().uuid(),
});

async function guardHr() {
  const user = await getCurrentUser();
  if (!user) return { error: NextResponse.json({ error: "Não autenticado." }, { status: 401 }) };
  if (user.role !== "rh") {
    return {
      error: NextResponse.json(
        { error: "Acesso reservado à Administração / Recursos Humanos." },
        { status: 403 }
      ),
    };
  }
  return { user };
}

export async function GET() {
  const g = await guardHr();
  if (g.error) return g.error;
  const data = await listEmployeeProfilesForHr();
  return NextResponse.json(data);
}

export async function POST(req: Request) {
  const g = await guardHr();
  if (g.error) return g.error;

  try {
    const body = await req.json();
    const parsed = upsertProfileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados do perfil inválidos." }, { status: 400 });
    }
    const profile = await createOrUpdateEmployeeProfileByHr(g.user!.id, parsed.data);
    return NextResponse.json({ profile }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao guardar perfil." },
      { status: 400 }
    );
  }
}

export async function PATCH(req: Request) {
  const g = await guardHr();
  if (g.error) return g.error;

  try {
    const body = await req.json();
    const parsed = linkSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados de associação inválidos." }, { status: 400 });
    }
    const result = await linkProfileToUserByHr(
      g.user!.id,
      parsed.data.profileId,
      parsed.data.targetUserId
    );
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Erro ao associar conta." },
      { status: 400 }
    );
  }
}
