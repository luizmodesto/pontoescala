import { NextResponse } from "next/server";
import { and, asc, desc, eq, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { directMessages, users } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { createNotification } from "@/lib/notifications-service";

let tableEnsured = false;

async function ensureDirectMessagesTable() {
  if (tableEnsured) return;
  const db = await getDb();
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "direct_messages" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "sender_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "recipient_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "body" text NOT NULL,
      "is_hr_announcement" boolean DEFAULT false NOT NULL,
      "read_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )
  `);
  tableEnsured = true;
}

const sendMessageSchema = z.object({
  recipientUserId: z.union([z.literal("ALL"), z.string().uuid()]),
  body: z.string().trim().min(1, "Escreva uma mensagem.").max(2000),
});

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  try {
    await ensureDirectMessagesTable();
    const db = await getDb();
    const url = new URL(req.url);
    const withUserId = url.searchParams.get("withUserId");
    const summaryOnly = url.searchParams.get("summary") === "1";

    const unreadRows = await db
      .select({
        senderUserId: directMessages.senderUserId,
      })
      .from(directMessages)
      .where(
        and(
          eq(directMessages.recipientUserId, user.id),
          isNull(directMessages.readAt)
        )
      );

    if (summaryOnly) {
      return NextResponse.json({ totalUnread: unreadRows.length });
    }

    const unreadBySender = new Map<string, number>();
    for (const r of unreadRows) {
      unreadBySender.set(r.senderUserId, (unreadBySender.get(r.senderUserId) ?? 0) + 1);
    }

    // All active users (excluding self) as contacts
    const allContacts = await db
      .select({
        id: users.id,
        name: users.name,
        username: users.username,
        role: users.role,
        jobTitle: users.jobTitle,
      })
      .from(users)
      .where(and(eq(users.active, true), ne(users.id, user.id)))
      .orderBy(asc(users.name));

    // Recent messages involving current user to compute last message preview per contact
    const recentMsgs = await db
      .select()
      .from(directMessages)
      .where(
        or(
          eq(directMessages.senderUserId, user.id),
          eq(directMessages.recipientUserId, user.id)
        )
      )
      .orderBy(desc(directMessages.createdAt))
      .limit(300);

    const lastByContact = new Map<
      string,
      { body: string; createdAt: string; fromMe: boolean }
    >();
    for (const m of recentMsgs) {
      const otherId = m.senderUserId === user.id ? m.recipientUserId : m.senderUserId;
      if (!lastByContact.has(otherId)) {
        lastByContact.set(otherId, {
          body: m.body,
          createdAt: m.createdAt.toISOString(),
          fromMe: m.senderUserId === user.id,
        });
      }
    }

    const contacts = allContacts
      .map((c) => {
        const last = lastByContact.get(c.id);
        return {
          id: c.id,
          name: c.name,
          username: c.username,
          role: c.role as "colaborador" | "rh",
          jobTitle: c.jobTitle,
          unreadCount: unreadBySender.get(c.id) ?? 0,
          lastMessage: last?.body ?? null,
          lastMessageAt: last?.createdAt ?? null,
          lastFromMe: last?.fromMe ?? false,
        };
      })
      .sort((a, b) => {
        if (b.unreadCount !== a.unreadCount) return b.unreadCount - a.unreadCount;
        if (a.lastMessageAt && b.lastMessageAt) {
          return b.lastMessageAt.localeCompare(a.lastMessageAt);
        }
        if (a.lastMessageAt) return -1;
        if (b.lastMessageAt) return 1;
        if (a.role !== b.role) return a.role === "rh" ? -1 : 1;
        return a.name.localeCompare(b.name, "pt");
      });

    let messages: Array<{
      id: string;
      senderUserId: string;
      recipientUserId: string;
      body: string;
      isHrAnnouncement: boolean;
      readAt: string | null;
      createdAt: string;
    }> = [];

    if (withUserId && /^[0-9a-f-]{36}$/i.test(withUserId)) {
      // Mark incoming messages from withUserId as read
      await db
        .update(directMessages)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(directMessages.senderUserId, withUserId),
            eq(directMessages.recipientUserId, user.id),
            isNull(directMessages.readAt)
          )
        );

      const threadRows = await db
        .select()
        .from(directMessages)
        .where(
          or(
            and(
              eq(directMessages.senderUserId, user.id),
              eq(directMessages.recipientUserId, withUserId)
            ),
            and(
              eq(directMessages.senderUserId, withUserId),
              eq(directMessages.recipientUserId, user.id)
            )
          )
        )
        .orderBy(asc(directMessages.createdAt))
        .limit(200);

      messages = threadRows.map((m) => ({
        id: m.id,
        senderUserId: m.senderUserId,
        recipientUserId: m.recipientUserId,
        body: m.body,
        isHrAnnouncement: m.isHrAnnouncement,
        readAt: m.readAt ? m.readAt.toISOString() : null,
        createdAt: m.createdAt.toISOString(),
      }));
    }

    return NextResponse.json({
      currentUserId: user.id,
      currentUserRole: user.role,
      totalUnread: unreadRows.length,
      contacts,
      messages,
    });
  } catch (err) {
    console.error("[messages/GET]", err);
    return NextResponse.json(
      { error: "Não foi possível carregar as mensagens." },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  try {
    await ensureDirectMessagesTable();
    const json = await req.json();
    const parsed = sendMessageSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Mensagem inválida." },
        { status: 400 }
      );
    }

    const db = await getDb();
    const { recipientUserId, body } = parsed.data;

    if (recipientUserId === "ALL") {
      if (user.role !== "rh") {
        return NextResponse.json(
          { error: "Apenas a Administração / RH pode enviar avisos a todos os colaboradores." },
          { status: 403 }
        );
      }

      const targets = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.active, true), ne(users.id, user.id)));

      if (targets.length === 0) {
        return NextResponse.json(
          { error: "Não existem colaboradores ativos para enviar." },
          { status: 400 }
        );
      }

      await db.insert(directMessages).values(
        targets.map((t) => ({
          senderUserId: user.id,
          recipientUserId: t.id,
          body,
          isHrAnnouncement: true,
        }))
      );

      for (const t of targets) {
        await createNotification({
          userId: t.id,
          category: "sistema",
          title: `Mensagem de ${user.name} (RH)`,
          body: body.slice(0, 140),
          targetUrl: `/mensagens?com=${user.id}`,
        });
      }

      return NextResponse.json({ sentCount: targets.length }, { status: 201 });
    }

    if (recipientUserId === user.id) {
      return NextResponse.json(
        { error: "Não pode enviar mensagens para si próprio." },
        { status: 400 }
      );
    }

    const [recipient] = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.id, recipientUserId), eq(users.active, true)))
      .limit(1);

    if (!recipient) {
      return NextResponse.json(
        { error: "Destinatário não encontrado ou inativo." },
        { status: 404 }
      );
    }

    const [created] = await db
      .insert(directMessages)
      .values({
        senderUserId: user.id,
        recipientUserId: recipient.id,
        body,
        isHrAnnouncement: user.role === "rh",
      })
      .returning();

    await createNotification({
      userId: recipient.id,
      category: "sistema",
      title:
        user.role === "rh"
          ? `Mensagem direta do RH (${user.name})`
          : `Nova mensagem de ${user.name}`,
      body: body.slice(0, 140),
      targetUrl: `/mensagens?com=${user.id}`,
    });

    return NextResponse.json(
      {
        message: {
          id: created.id,
          senderUserId: created.senderUserId,
          recipientUserId: created.recipientUserId,
          body: created.body,
          isHrAnnouncement: created.isHrAnnouncement,
          readAt: null,
          createdAt: created.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("[messages/POST]", err);
    return NextResponse.json(
      { error: "Não foi possível enviar a mensagem." },
      { status: 500 }
    );
  }
}
