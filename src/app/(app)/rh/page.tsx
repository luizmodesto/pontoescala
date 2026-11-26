import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { RhClient } from "@/components/RhClient";

export default async function RhPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/entrar");
  if (user.role !== "rh") redirect("/hoje");

  return <RhClient />;
}
