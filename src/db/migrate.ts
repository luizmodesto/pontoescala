import fs from "fs";
import path from "path";
import { Pool } from "pg";
import { applyMigrationsToPgPool, getDb, resolveDatabaseUrl } from "./index";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envLocalPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envLocalPath);
}

async function main() {
  const url = resolveDatabaseUrl();
  console.log(`[db:migrate] A aplicar migrações em: ${url.startsWith("pglite://") ? url : "PostgreSQL (DATABASE_URL)"}`);

  if (url.startsWith("pglite://")) {
    await getDb();
    console.log("[db:migrate] Migrações PGlite aplicadas com sucesso.");
    process.exit(0);
  }

  const pool = new Pool({
    connectionString: url,
    ssl:
      url.includes("sslmode=require") || url.includes("neon.tech")
        ? { rejectUnauthorized: false }
        : undefined,
  });

  try {
    const applied = await applyMigrationsToPgPool(pool);
    if (applied.length === 0) {
      console.log("[db:migrate] Base de dados já atualizada (sem novas migrações).");
    } else {
      console.log(`[db:migrate] Migrações aplicadas: ${applied.join(", ")}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("[db:migrate] Erro ao aplicar migrações:", err);
  process.exit(1);
});
