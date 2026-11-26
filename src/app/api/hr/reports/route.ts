import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getHrEmployeeReport } from "@/lib/hr-service";
import { buildWorkDate, getDaysInMonth, getTodayLisbon } from "@/lib/timezone";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  if (user.role !== "rh") {
    return NextResponse.json(
      { error: "Acesso reservado à Administração / RH." },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(req.url);
  const targetUserId = searchParams.get("userId");
  if (!targetUserId) {
    return NextResponse.json({ error: "Indique userId." }, { status: 400 });
  }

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

  const report = await getHrEmployeeReport(targetUserId, from, to);
  return NextResponse.json(report);
}
