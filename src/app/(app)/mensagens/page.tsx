import { getCurrentUser } from "@/lib/auth";
import { MensagensClient } from "@/components/MensagensClient";

export default async function MensagensPage({
  searchParams,
}: {
  searchParams: Promise<{ com?: string }>;
}) {
  const user = await getCurrentUser();
  const params = await searchParams;
  return (
    <MensagensClient
      currentUserId={user?.id ?? ""}
      currentUserRole={user?.role === "rh" ? "rh" : "colaborador"}
      initialContactId={params.com ?? null}
    />
  );
}
