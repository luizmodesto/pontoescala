import { getTodayLisbon } from "@/lib/timezone";
import { getCurrentUser } from "@/lib/auth";
import { RelatoriosClient } from "@/components/RelatoriosClient";

export default async function RelatoriosPage() {
  const user = await getCurrentUser();
  const today = getTodayLisbon();
  const initialMonth = today.slice(0, 7);
  return (
    <RelatoriosClient
      initialMonth={initialMonth}
      collaboratorName={user?.name ?? "Colaborador"}
    />
  );
}
