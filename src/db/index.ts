import fs from "fs";
import path from "path";
import { Pool } from "pg";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { PGlite } from "@electric-sql/pglite";
import * as schema from "./schema";

export type AppDatabase = NodePgDatabase<typeof schema>;

interface GlobalDbState {
  dbPromise?: Promise<AppDatabase>;
  pglite?: PGlite;
  pool?: Pool;
  dbUrl?: string;
}

const globalForDb = globalThis as unknown as { __pontoescalaDb?: GlobalDbState };
if (!globalForDb.__pontoescalaDb) {
  globalForDb.__pontoescalaDb = {};
}

function getMigrationsDir(): string {
  return path.join(process.cwd(), "drizzle");
}

function listSqlMigrations(): Array<{ name: string; sql: string }> {
  const dir = getMigrationsDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((name) => ({
      name,
      sql: fs.readFileSync(path.join(dir, name), "utf8"),
    }));
}

async function applyMigrationsToPglite(client: PGlite): Promise<void> {
  await client.exec(`
    CREATE TABLE IF NOT EXISTS "_pontoescala_migrations" (
      "name" varchar(255) PRIMARY KEY,
      "applied_at" timestamptz DEFAULT now() NOT NULL
    );
  `);
  const existing = await client.query<{ name: string }>(
    `SELECT "name" FROM "_pontoescala_migrations"`
  );
  const applied = new Set(existing.rows.map((r) => r.name));
  for (const mig of listSqlMigrations()) {
    if (applied.has(mig.name)) continue;
    // PGlite does not ship pgcrypto extension by default; gen_random_uuid() is built into PG 13+
    const sanitizedSql = mig.sql.replace(
      /CREATE EXTENSION IF NOT EXISTS pgcrypto;/gi,
      ""
    );
    await client.exec(sanitizedSql);
    await client.query(
      `INSERT INTO "_pontoescala_migrations" ("name") VALUES ($1)`,
      [mig.name]
    );
  }
}

export async function applyMigrationsToPgPool(pool: Pool): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "_pontoescala_migrations" (
      "name" varchar(255) PRIMARY KEY,
      "applied_at" timestamptz DEFAULT now() NOT NULL
    );
  `);
  const existing = await pool.query<{ name: string }>(
    `SELECT "name" FROM "_pontoescala_migrations"`
  );
  const applied = new Set(existing.rows.map((r) => r.name));
  const newlyApplied: string[] = [];
  for (const mig of listSqlMigrations()) {
    if (applied.has(mig.name)) continue;
    await pool.query(mig.sql);
    await pool.query(
      `INSERT INTO "_pontoescala_migrations" ("name") VALUES ($1)`,
      [mig.name]
    );
    newlyApplied.push(mig.name);
  }
  return newlyApplied;
}

export function resolveDatabaseUrl(): string {
  const envUrl = process.env.DATABASE_URL?.trim();
  if (envUrl) return envUrl;
  if (process.env.NODE_ENV === "test") {
    return "pglite://memory";
  }
  return "pglite://.data/pontoescala";
}

export async function getDb(): Promise<AppDatabase> {
  const state = globalForDb.__pontoescalaDb!;
  const targetUrl = resolveDatabaseUrl();

  if (state.dbPromise && state.dbUrl === targetUrl) {
    return state.dbPromise;
  }

  state.dbUrl = targetUrl;
  state.dbPromise = (async () => {
    if (targetUrl.startsWith("pglite://")) {
      const targetPath = targetUrl.replace(/^pglite:\/\//, "");
      let client: PGlite;
      if (targetPath === "memory" || targetPath === "") {
        client = new PGlite();
      } else {
        const resolvedDir = path.resolve(process.cwd(), targetPath);
        fs.mkdirSync(resolvedDir, { recursive: true });
        const pidFile = path.join(resolvedDir, "postmaster.pid");
        if (fs.existsSync(pidFile)) {
          try {
            fs.unlinkSync(pidFile);
          } catch {
            // ignore if locked by another active process
          }
        }
        client = new PGlite(resolvedDir);
      }
      await applyMigrationsToPglite(client);
      state.pglite = client;
      return drizzlePglite(client, { schema }) as unknown as AppDatabase;
    }

    const pool = new Pool({
      connectionString: targetUrl,
      ssl:
        targetUrl.includes("sslmode=require") || targetUrl.includes("neon.tech")
          ? { rejectUnauthorized: false }
          : undefined,
    });
    state.pool = pool;
    return drizzlePg(pool, { schema });
  })();

  return state.dbPromise;
}

export async function resetTestDb(): Promise<AppDatabase> {
  const state = globalForDb.__pontoescalaDb!;
  if (state.pglite) {
    try {
      await state.pglite.close();
    } catch {
      // ignore
    }
    state.pglite = undefined;
  }
  if (state.pool) {
    try {
      await state.pool.end();
    } catch {
      // ignore
    }
    state.pool = undefined;
  }
  state.dbPromise = undefined;
  state.dbUrl = undefined;
  return getDb();
}
