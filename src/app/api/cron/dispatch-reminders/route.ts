import { NextResponse } from "next/server";
import { dispatchDueReminders } from "@/lib/services";

function isAuthorizedCron(req: Request): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) return false;
  const auth = req.headers.get("authorization") ?? "";
  return auth === `Bearer ${expected}`;
}

export async function POST(req: Request) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json(
      { error: "Não autorizado. Envie Authorization: Bearer <CRON_SECRET>." },
      { status: 401 }
    );
  }

  const result = await dispatchDueReminders(new Date(), 10);
  return NextResponse.json(result);
}

export async function GET(req: Request) {
  return POST(req);
}
