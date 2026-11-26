import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";

export default async function AuthenticatedAppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser({ allowPinLocked: true });
  if (!user) {
    redirect("/entrar");
  }
  if (user.pinLocked) {
    redirect("/entrar?pin=1");
  }
  return (
    <AppShell userName={user.name} userRole={user.role} hasPin={user.hasPin}>
      {children}
    </AppShell>
  );
}
