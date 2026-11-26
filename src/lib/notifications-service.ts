import { and, desc, eq, isNull } from "drizzle-orm";
import webpush from "web-push";
import { getDb } from "@/db";
import { auditLogs, notifications, pushSubscriptions, users } from "@/db/schema";
import { isWebPushConfigured } from "./reminders";

export async function logAudit(params: {
  actorUserId: string | null;
  targetUserId?: string | null;
  entityType: "schedule" | "profile" | "overtime" | "swap" | "absence" | "auth";
  entityId?: string | null;
  action: string;
  details?: Record<string, unknown>;
}) {
  const db = await getDb();
  await db.insert(auditLogs).values({
    actorUserId: params.actorUserId,
    targetUserId: params.targetUserId ?? null,
    entityType: params.entityType,
    entityId: params.entityId ?? null,
    action: params.action,
    detailsJson: params.details ?? {},
  });
}

async function trySendPushSafe(
  userId: string,
  title: string,
  pushSafeBody: string,
  targetUrl?: string | null
) {
  if (!isWebPushConfigured()) return;
  try {
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT!,
      process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
      process.env.VAPID_PRIVATE_KEY!
    );
    const db = await getDb();
    const subs = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId));
    for (const sub of subs) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify({
            title,
            body: pushSafeBody, // Never contains private absence reasons!
            url: targetUrl || "/notificacoes",
          })
        );
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await db
            .delete(pushSubscriptions)
            .where(eq(pushSubscriptions.endpoint, sub.endpoint));
        }
      }
    }
  } catch {
    // Non-fatal: in-app inbox always succeeds
  }
}

export async function createNotification(params: {
  userId: string;
  category: "escala_publicada" | "troca" | "ausencia" | "rh" | "sistema";
  title: string;
  body: string;
  /** Generic body without private reasons for lock-screen Web Push */
  pushSafeBody?: string;
  targetUrl?: string;
  dedupKey?: string;
}) {
  const db = await getDb();
  const safeBody = params.pushSafeBody ?? params.body;

  if (params.dedupKey) {
    const existing = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, params.userId),
          eq(notifications.dedupKey, params.dedupKey)
        )
      )
      .limit(1);
    if (existing.length > 0) {
      return existing[0];
    }
  }

  const [created] = await db
    .insert(notifications)
    .values({
      userId: params.userId,
      category: params.category,
      title: params.title,
      body: params.body,
      pushSafeBody: safeBody,
      targetUrl: params.targetUrl ?? null,
      dedupKey: params.dedupKey ?? null,
    })
    .returning();

  await trySendPushSafe(params.userId, params.title, safeBody, params.targetUrl);
  return created;
}

export async function notifyAllHrUsers(params: {
  category: "escala_publicada" | "troca" | "ausencia" | "rh" | "sistema";
  title: string;
  body: string;
  pushSafeBody?: string;
  targetUrl?: string;
  excludeUserId?: string;
}) {
  const db = await getDb();
  const hrUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "rh"), eq(users.active, true)));

  for (const hr of hrUsers) {
    if (params.excludeUserId && hr.id === params.excludeUserId) continue;
    await createNotification({
      userId: hr.id,
      category: params.category,
      title: params.title,
      body: params.body,
      pushSafeBody: params.pushSafeBody ?? params.title,
      targetUrl: params.targetUrl ?? "/rh",
    });
  }
}

export async function listNotificationsForUser(userId: string, limit = 50) {
  const db = await getDb();
  const items = await db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);

  const unreadCount = items.filter((n) => !n.readAt).length;
  return { items, unreadCount };
}

export async function getUnreadNotificationCount(userId: string): Promise<number> {
  const db = await getDb();
  const rows = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return rows.length;
}

export async function markNotificationRead(userId: string, notificationId: string) {
  const db = await getDb();
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(eq(notifications.id, notificationId), eq(notifications.userId, userId))
    );
}

export async function markAllNotificationsRead(userId: string) {
  const db = await getDb();
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
}
