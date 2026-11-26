import { getTodayLisbon } from "@/lib/timezone";
import { LembretesClient } from "@/components/LembretesClient";

export default function LembretesPage() {
  const ym = getTodayLisbon().slice(0, 7);
  return <LembretesClient initialMonth={ym} />;
}
