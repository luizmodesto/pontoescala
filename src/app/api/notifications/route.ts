import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  listNotificationsForUser,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/lib/notifications-service";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }
  const data = await listNotificationsForUser(user.id);
  return NextResponse.json(data);
}

export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  if (body.markAll) {
    await markAllNotificationsRead(user.id);
  } else if (typeof body.id === "string") {
    await markNotificationRead(user.id, body.id);
  }
  const data = await listNotificationsForUser(user.id);
  return NextResponse.json(data);
}
