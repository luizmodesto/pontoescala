import fs from "fs";
import path from "path";
import { eq } from "drizzle-orm";
import { getDb } from "./index";
import { auditLogs, users } from "./schema";
import { createUserAccount } from "../lib/auth";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envLocalPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envLocalPath);
}

/**
 * CLI script to configure the first Administração/RH account safely.
 * Usage:
 *   npm run hr:bootstrap -- --email=rh@exemplo.pt [--name="Nome RH"] [--username=rh] [--password=SenhaSegura123]
 */
async function main() {
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const found = args.find((a) => a.startsWith(`--${flag}=`));
    return found ? found.slice(flag.length + 3).trim() : undefined;
  };

  const email = (getArg("email") ?? process.env.INITIAL_RH_EMAIL ?? "").toLowerCase();
  const name = getArg("name") ?? "Administração RH";
  const username = getArg("username");
  const password = getArg("password");

  if (!email) {
    console.error(
      "Indique o e-mail da conta de RH: npm run hr:bootstrap -- --email=rh@exemplo.pt"
    );
    process.exit(1);
  }

  const db = await getDb();
  const [existing] = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existing) {
    await db
      .update(users)
      .set({ role: "rh", active: true })
      .where(eq(users.id, existing.id));

    await db.insert(auditLogs).values({
      actorUserId: existing.id,
      targetUserId: existing.id,
      entityType: "auth",
      entityId: existing.id,
      action: "promote_rh_bootstrap",
      detailsJson: { email },
    });

    console.log(`[hr:bootstrap] Conta existente ${email} promovida a Administração/RH.`);
    process.exit(0);
  }

  if (!password || password.length < 4) {
    console.error(
      "Conta não encontrada. Para criar nova conta de RH, indique também --password=<min 4 caracteres>."
    );
    process.exit(1);
  }

  const created = await createUserAccount({
    email,
    name,
    password,
    username,
    role: "rh",
  });

  await db.insert(auditLogs).values({
    actorUserId: created.id,
    targetUserId: created.id,
    entityType: "auth",
    entityId: created.id,
    action: "create_rh_bootstrap",
    detailsJson: { email, username: username ?? null },
  });

  console.log(`[hr:bootstrap] Conta de Administração/RH criada com sucesso: ${email}`);
  process.exit(0);
}

main().catch((err) => {
  console.error("[hr:bootstrap] Erro:", err);
  process.exit(1);
});
