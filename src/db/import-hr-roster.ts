import fs from "fs";
import path from "path";
import { eq, sql } from "drizzle-orm";
import { getDb } from "./index";
import { employeeProfiles, users } from "./schema";
import { ensureDefaultShiftTemplates } from "../lib/hr-service";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envLocalPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envLocalPath);
}

function stripAccents(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * Splits concatenated CamelCase names like "FirstLast" into "First Last".
 */
function normalizeDisplayName(raw: string): { displayName: string; alias?: string } {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  const spaced = trimmed.replace(/([a-zà-ÿ])([A-ZÀ-Ý])/g, "$1 $2");
  if (spaced !== trimmed) {
    return { displayName: spaced, alias: trimmed };
  }
  return { displayName: trimmed };
}

function generateUniqueUsernames(names: string[]): string[] {
  const tokenized = names.map((n) =>
    stripAccents(n)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
  );

  // Count first-name collisions so two people with the same first name get distinct usernames
  const firstCounts = new Map<string, number>();
  for (const tokens of tokenized) {
    const first = tokens[0] ?? "colab";
    firstCounts.set(first, (firstCounts.get(first) ?? 0) + 1);
  }

  const used = new Set<string>();
  return tokenized.map((tokens, idx) => {
    const first = tokens[0] ?? `colab${idx + 1}`;
    let candidate =
      (firstCounts.get(first) ?? 0) > 1 && tokens.length >= 2
        ? `${first}${tokens[1]}`
        : first;

    if (used.has(candidate) && tokens.length >= 3) {
      candidate = `${first}${tokens[tokens.length - 1]}`;
    }
    let suffix = 2;
    while (used.has(candidate)) {
      candidate = `${first}${suffix++}`;
    }
    used.add(candidate);
    return candidate;
  });
}

function isLikelyCollaboratorName(text: string): boolean {
  const s = text.trim();
  if (s.length < 4 || s.length > 42) return false;
  if (/^\d+$/.test(s)) return false;
  if (/^\*+$/.test(s)) return false;
  if (/^[2-6][ªa]f$/i.test(s) || /(^|\s)(sab|dom)(\s|$)/i.test(s)) return false;
  if (/\d{1,2}[:/]\d{2}/.test(s)) return false;
  if (/(associa[çc][ãa]o|centro de dia|servi[çc]o|dezembro|janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|legenda|hor[áa]rios|descanso|f[ée]rias|colaborador|recurso|acertarem|ajudantes|minutos|inf\.|dia \d|at[ée] dia)/i.test(s)) {
    return false;
  }
  // Must have either 2 words or a CamelCase pair of capitalized letters
  const words = s.split(/\s+/);
  const hasCamelCase = /[a-zà-ÿ][A-ZÀ-Ý]/.test(s);
  if (words.length < 2 && !hasCamelCase) return false;
  if (words.length > 4) return false;
  return /^[A-ZÀ-Ý]/.test(s);
}

async function extractRosterFromPdf(pdfPath: string): Promise<{
  names: string[];
  vacationNotes: string[];
}> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const rawBytes = new Uint8Array(fs.readFileSync(pdfPath));
  const doc = await pdfjs.getDocument({ data: rawBytes, useSystemFonts: true }).promise;

  const candidateNames: string[] = [];
  const vacationNotes: string[] = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();

    // Group text items by approximate line (either Y or X depending on page rotation)
    const strings = content.items
      .map((it) => ("str" in it ? it.str.trim() : ""))
      .filter(Boolean);

    for (const str of strings) {
      if (/(at[ée] dia \d+|dia \d+)/i.test(str)) {
        vacationNotes.push(str);
        continue;
      }
      if (isLikelyCollaboratorName(str) && !candidateNames.includes(str)) {
        candidateNames.push(str);
      }
    }
  }

  return { names: candidateNames, vacationNotes };
}

async function main() {
  const args = process.argv.slice(2);
  const fileArg = args.find((a) => a.startsWith("--file="))?.slice(7)?.trim();
  if (!fileArg || !fs.existsSync(fileArg)) {
    console.error(
      "Indique o caminho do PDF externo: npm run hr:import-roster -- --file=\"C:\\caminho\\escala.pdf\""
    );
    process.exit(1);
  }

  const db = await getDb();

  // 1. Seed shift legend templates idempotently
  const templates = await ensureDefaultShiftTemplates();
  console.log(`[hr:import-roster] Modelos de legenda disponíveis: ${templates.length}`);

  // 2. Read names & notes from external PDF (never persisted in Git!)
  const { names: rawNames, vacationNotes } = await extractRosterFromPdf(fileArg);
  if (rawNames.length === 0) {
    console.log(
      "[hr:import-roster] O PDF não contém camada de texto selecionável (PDF digitalizado como imagem). Use a importação visual em Administração/RH -> Escalas."
    );
    process.exit(0);
  }

  const normalizedEntries = rawNames.map((raw) => normalizeDisplayName(raw));
  const usernames = generateUniqueUsernames(
    normalizedEntries.map((e) => e.displayName)
  );

  // Load existing accounts to detect safe association proposals (e.g. matching first + last token)
  const existingUsers = await db.select().from(users);

  let createdCount = 0;
  let updatedCount = 0;
  let proposedLinks = 0;

  for (let i = 0; i < normalizedEntries.length; i++) {
    const { displayName, alias } = normalizedEntries[i];
    const username = usernames[i];
    const aliases = alias ? [alias] : [];

    // Check if profile already exists (by username OR normalized name) -> idempotent!
    const existingProfiles = await db
      .select()
      .from(employeeProfiles)
      .where(
        sql`LOWER(${employeeProfiles.username}) = ${username} OR LOWER(${employeeProfiles.name}) = ${displayName.toLowerCase()}`
      )
      .limit(1);

    // Check if an existing user account matches first & last name (proposal for RH confirmation!)
    const nameTokens = stripAccents(displayName).toLowerCase().split(/\s+/);
    const firstTok = nameTokens[0];
    const lastTok = nameTokens[nameTokens.length - 1];
    const matchedUser = existingUsers.find((u) => {
      const uTokens = stripAccents(u.name).toLowerCase().split(/\s+/);
      return (
        u.role === "colaborador" &&
        uTokens.includes(firstTok) &&
        uTokens.includes(lastTok)
      );
    });

    if (existingProfiles.length > 0) {
      const prev = existingProfiles[0];
      const mergedAliases = Array.from(
        new Set([...(prev.sheetAliasesJson ?? []), ...aliases])
      );
      await db
        .update(employeeProfiles)
        .set({
          name: displayName,
          username: prev.username ?? username,
          sheetAliasesJson: mergedAliases,
          proposedUserId:
            !prev.userId && matchedUser ? matchedUser.id : prev.proposedUserId,
          updatedAt: new Date(),
        })
        .where(eq(employeeProfiles.id, prev.id));
      updatedCount++;
      if (!prev.userId && matchedUser) proposedLinks++;
    } else {
      await db.insert(employeeProfiles).values({
        name: displayName,
        username,
        sheetAliasesJson: aliases,
        proposedUserId: matchedUser ? matchedUser.id : null,
        active: true,
      });
      createdCount++;
      if (matchedUser) proposedLinks++;
    }
  }

  console.log(
    `[hr:import-roster] Concluído: ${createdCount} perfis criados, ${updatedCount} atualizados (idempotente), ${proposedLinks} proposta(s) de associação a conta existente.`
  );
  if (vacationNotes.length > 0) {
    console.log(
      `[hr:import-roster] Notas de férias preservadas para revisão de RH (${vacationNotes.length} nota(s) — perfis não criados automaticamente).`
    );
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("[hr:import-roster] Erro:", err);
  process.exit(1);
});
