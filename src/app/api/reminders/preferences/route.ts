import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import {
  getReminderPreferencesForUser,
  listPushSubscriptionsForUser,
  updateReminderPreferencesForUser,
} from "@/lib/services";
import { isWebPushConfigured } from "@/lib/reminders";

const prefsSchema = z.object({
  enabled: z.boolean().optional(),
  remindClockIn: z.boolean().optional(),
  remindBreakStart: z.boolean().optional(),
  remindBreakEnd: z.boolean().optional(),
  remindClockOut: z.boolean().optional(),
  offsetMinutes: z.number().int().min(0).max(60).optional(),
  remindWorkDay: z.boolean().optional(),
  remindRestDay: z.boolean().optional(),
  remindVacationDay: z.boolean().optional(),
  remindResourceDay: z.boolean().optional(),
  dayReminderTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  extraBreaksEnabled: z.boolean().optional(),
});

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  const [preferences, subscriptions] = await Promise.all([
    getReminderPreferencesForUser(user.id),
    listPushSubscriptionsForUser(user.id),
  ]);

  return NextResponse.json({
    preferences,
    subscriptionsCount: subscriptions.length,
    webPushConfigured: isWebPushConfigured(),
    vapidPublicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "",
    cronConfigured: Boolean(process.env.CRON_SECRET),
  });
}

export async function PUT(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sessão expirada ou inválida." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = prefsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Preferências inválidas." },
        { status: 400 }
      );
    }

    const updated = await updateReminderPreferencesForUser(user.id, parsed.data);
    return NextResponse.json({ preferences: updated });
  } catch (err) {
    console.error("[reminders/preferences/PUT]", err);
    return NextResponse.json(
      { error: "Erro ao guardar preferências de lembretes." },
      { status: 500 }
    );
  }
}
