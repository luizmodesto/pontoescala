import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getReportForUser } from "@/lib/services";
import { buildWorkDate, getDaysInMonth, getTodayLisbon } from "@/lib/timezone";

function resolveRange(searchParams: URLSearchParams): { from: string; to: string } | null {
  const monthParam = searchParams.get("month");
  if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
    const [y, m] = monthParam.split("-").map(Number);
    return {
      from: buildWorkDate(y, m, 1),
      to: buildWorkDate(y, m, getDaysInMonth(y, m)),
    };
  }
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  if (
    from &&
    to &&
    /^\d{4}-\d{2}-\d{2}$/.test(from) &&
    /^\d{4}-\d{2}-\d{2}$/.test(to) &&
    from <= to
  ) {
    return { from, to };
  }
  const today = getTodayLisbon();
  const [y, m] = today.split("-").map(Number);
  return {
    from: buildWorkDate(y, m, 1),
    to: buildWorkDate(y, m, getDaysInMonth(y, m)),
  };
}

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const range = resolveRange(searchParams);
  if (!range) {
    return NextResponse.json({ error: "Intervalo de datas inválido." }, { status: 400 });
  }

  const summary = await getReportForUser(user.id, range.from, range.to);
  return NextResponse.json(summary);
}
