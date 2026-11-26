import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getReportForUser } from "@/lib/services";
import { generateReportCsv } from "@/lib/reports";
import { buildWorkDate, getDaysInMonth, getTodayLisbon } from "@/lib/timezone";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  let from = searchParams.get("from");
  let to = searchParams.get("to");
  const monthParam = searchParams.get("month");

  if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
    const [y, m] = monthParam.split("-").map(Number);
    from = buildWorkDate(y, m, 1);
    to = buildWorkDate(y, m, getDaysInMonth(y, m));
  } else if (!from || !to) {
    const today = getTodayLisbon();
    const [y, m] = today.split("-").map(Number);
    from = buildWorkDate(y, m, 1);
    to = buildWorkDate(y, m, getDaysInMonth(y, m));
  }

  const summary = await getReportForUser(user.id, from, to);
  const csv = generateReportCsv(summary);
  const filename = `pontoescala-relatorio-${from}-a-${to}.csv`;

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
