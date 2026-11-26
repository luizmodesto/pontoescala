import { getTodayLisbon } from "@/lib/timezone";
import { HojeClient } from "@/components/HojeClient";

export default async function HojePage({
  searchParams,
}: {
  searchParams: Promise<{ data?: string; acao?: string }>;
}) {
  const params = await searchParams;
  const initialDate =
    params.data && /^\d{4}-\d{2}-\d{2}$/.test(params.data)
      ? params.data
      : getTodayLisbon();
  const highlightedAction = params.acao ?? null;

  return (
    <HojeClient
      initialDate={initialDate}
      highlightedAction={highlightedAction}
    />
  );
}
