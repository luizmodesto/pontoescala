import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { getTodayLisbon } from "@/lib/timezone";
import { getCurrentUser } from "@/lib/auth";
import { AgendaClient } from "@/components/AgendaClient";

export default async function AgendaPage({
  searchParams,
}: {
  searchParams: Promise<{ mes?: string }>;
}) {
  const params = await searchParams;
  const user = await getCurrentUser();
  const today = getTodayLisbon();
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7));

  if (params.mes && /^\d{4}-\d{2}$/.test(params.mes)) {
    const [y, m] = params.mes.split("-").map(Number);
    if (y >= 2020 && y <= 2100 && m >= 1 && m <= 12) {
      year = y;
      month = m;
    }
  }

  // Check if RH accounts exist in the system
  const db = await getDb();
  const hrRows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "rh"), eq(users.active, true)))
    .limit(1);
  const hrResponsible = user?.role === "colaborador" && hrRows.length > 0;

  return (
    <AgendaClient
      initialYear={year}
      initialMonth={month}
      currentUserId={user?.id ?? ""}
      hrResponsible={hrResponsible}
      isHr={user?.role === "rh"}
    />
  );
}
