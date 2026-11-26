import crypto from "crypto";
import { cookies } from "next/headers";
import { and, eq, gt, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  sessions,
  users,
  reminderPreferences,
  employeeProfiles,
  type UserRole,
} from "@/db/schema";

export const SESSION_COOKIE_NAME = "pontoescala_session";
export const PIN_LOCKED_COOKIE_NAME = "pontoescala_pin_locked";
const SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000; // 15 min
const MAX_PIN_ATTEMPTS = 5;

function getSessionSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    "dev-only-pontoescala-session-secret-change-in-production-32chars"
  );
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function hashSessionToken(rawToken: string): string {
  return crypto
    .createHmac("sha256", getSessionSecret())
    .update(rawToken)
    .digest("hex");
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidUsername(raw: string): boolean {
  return /^[a-zA-Z0-9._-]{3,32}$/.test(raw.trim());
}

export function isValidPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

export interface AuthUser {
  id: string;
  email: string | null;
  username: string | null;
  name: string;
  role: UserRole;
  jobTitle: string | null;
  active: boolean;
  employeeCode: string | null;
  hasPin: boolean;
  mustChangePassword: boolean;
  pinLocked?: boolean;
}

export function generateTemporaryPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(6);
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return `PE-${code}`;
}

export async function changePasswordForUser(
  userId: string,
  newPassword: string
): Promise<void> {
  if (newPassword.length < 4) {
    throw new Error("A nova palavra-passe deve ter pelo menos 4 caracteres.");
  }
  const db = await getDb();
  await db
    .update(users)
    .set({
      passwordHash: hashPassword(newPassword),
      mustChangePassword: false,
      loginFailedAttempts: 0,
      loginLockedUntil: null,
    })
    .where(eq(users.id, userId));
}

export async function isUsernameTaken(
  username: string,
  excludeUserId?: string
): Promise<boolean> {
  const db = await getDb();
  const norm = normalizeUsername(username);
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`LOWER(${users.username}) = ${norm}`)
    .limit(1);
  if (rows.length === 0) return false;
  if (excludeUserId && rows[0].id === excludeUserId) return false;
  return true;
}

export async function createUserAccount(params: {
  email?: string | null;
  name: string;
  password: string;
  username?: string | null;
  role?: UserRole;
  jobTitle?: string | null;
  employeeCode?: string | null;
  mustChangePassword?: boolean;
  skipProfileCreate?: boolean;
}): Promise<AuthUser> {
  const db = await getDb();
  const normalizedEmail = params.email?.trim()
    ? params.email.trim().toLowerCase()
    : null;
  const cleanUsername = params.username?.trim() ? params.username.trim() : null;
  if (!normalizedEmail && !cleanUsername) {
    throw new Error("Indique um e-mail ou um nome de utilizador.");
  }
  const passwordHash = hashPassword(params.password);

  if (cleanUsername) {
    if (!isValidUsername(cleanUsername)) {
      throw new Error(
        "Nome de utilizador inválido (use 3 a 32 caracteres: letras, números, ponto, traço ou sublinhado)."
      );
    }
    if (await isUsernameTaken(cleanUsername)) {
      throw new Error("Este nome de utilizador já está a ser utilizado.");
    }
  }

  const [created] = await db
    .insert(users)
    .values({
      email: normalizedEmail,
      username: cleanUsername,
      name: params.name.trim(),
      passwordHash,
      mustChangePassword: Boolean(params.mustChangePassword),
      role: params.role ?? "colaborador",
      jobTitle: params.jobTitle ?? null,
      employeeCode: params.employeeCode ?? null,
      active: true,
    })
    .returning();

  await db
    .insert(reminderPreferences)
    .values({ userId: created.id })
    .onConflictDoNothing();

  if (!params.skipProfileCreate) {
    await db
      .insert(employeeProfiles)
      .values({
        userId: created.id,
        name: created.name,
        username: created.username,
        jobTitle: created.jobTitle,
        employeeCode: created.employeeCode,
        active: true,
      })
      .onConflictDoNothing();
  }

  return {
    id: created.id,
    email: created.email,
    username: created.username,
    name: created.name,
    role: created.role as UserRole,
    jobTitle: created.jobTitle,
    active: created.active,
    employeeCode: created.employeeCode,
    hasPin: Boolean(created.pinHash),
    mustChangePassword: created.mustChangePassword,
  };
}

export async function authenticateByIdentifier(
  identifier: string,
  password: string,
  now: Date = new Date()
): Promise<
  | { ok: true; user: AuthUser }
  | { ok: false; code: "INVALID" | "LOCKED" | "INACTIVE"; error: string }
> {
  const db = await getDb();
  const norm = identifier.trim().toLowerCase();

  const [user] = await db
    .select()
    .from(users)
    .where(or(eq(users.email, norm), sql`LOWER(${users.username}) = ${norm}`))
    .limit(1);

  if (!user) {
    return {
      ok: false,
      code: "INVALID",
      error: "Credenciais inválidas. Verifique o e-mail/nome de utilizador e a palavra-passe.",
    };
  }

  if (!user.active) {
    return {
      ok: false,
      code: "INACTIVE",
      error: "Esta conta encontra-se inativa. Contacte os Recursos Humanos.",
    };
  }

  if (user.loginLockedUntil && user.loginLockedUntil.getTime() > now.getTime()) {
    const mins = Math.ceil((user.loginLockedUntil.getTime() - now.getTime()) / 60000);
    return {
      ok: false,
      code: "LOCKED",
      error: `Demasiadas tentativas falhadas. Tente novamente dentro de ${mins} minuto(s).`,
    };
  }

  const valid = verifyPassword(password, user.passwordHash);
  if (!valid) {
    const nextAttempts = user.loginFailedAttempts + 1;
    const lockedUntil =
      nextAttempts >= MAX_LOGIN_ATTEMPTS
        ? new Date(now.getTime() + LOGIN_LOCK_MS)
        : null;
    await db
      .update(users)
      .set({
        loginFailedAttempts: nextAttempts,
        loginLockedUntil: lockedUntil,
      })
      .where(eq(users.id, user.id));

    return {
      ok: false,
      code: lockedUntil ? "LOCKED" : "INVALID",
      error: lockedUntil
        ? "Conta temporariamente bloqueada por 15 minutos devido a demasiadas tentativas falhadas."
        : "Credenciais inválidas. Verifique o e-mail/nome de utilizador e a palavra-passe.",
    };
  }

  // Reset failed attempts on successful login
  if (user.loginFailedAttempts > 0 || user.loginLockedUntil || user.pinFailedAttempts > 0) {
    await db
      .update(users)
      .set({
        loginFailedAttempts: 0,
        loginLockedUntil: null,
        pinFailedAttempts: 0,
        pinLockedUntil: null,
      })
      .where(eq(users.id, user.id));
  }

  return {
    ok: true,
    user: {
      id: user.id,
      email: user.email,
      username: user.username,
      name: user.name,
      role: user.role as UserRole,
      jobTitle: user.jobTitle,
      active: user.active,
      employeeCode: user.employeeCode,
      hasPin: Boolean(user.pinHash),
      mustChangePassword: user.mustChangePassword,
    },
  };
}

export async function setPinForUser(userId: string, pin: string | null): Promise<void> {
  const db = await getDb();
  if (pin === null) {
    await db
      .update(users)
      .set({ pinHash: null, pinFailedAttempts: 0, pinLockedUntil: null })
      .where(eq(users.id, userId));
    return;
  }
  if (!isValidPin(pin)) {
    throw new Error("O PIN deve ter exatamente 4 dígitos numéricos.");
  }
  await db
    .update(users)
    .set({
      pinHash: hashPassword(pin),
      pinFailedAttempts: 0,
      pinLockedUntil: null,
    })
    .where(eq(users.id, userId));
}

export async function verifyPinForUser(
  userId: string,
  pin: string,
  now: Date = new Date()
): Promise<{ ok: true } | { ok: false; requireFullLogin: boolean; error: string }> {
  if (!isValidPin(pin)) {
    return {
      ok: false,
      requireFullLogin: false,
      error: "Introduza exatamente 4 dígitos.",
    };
  }
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || !user.pinHash) {
    return {
      ok: false,
      requireFullLogin: true,
      error: "PIN não configurado. Inicie sessão com a palavra-passe principal.",
    };
  }

  if (user.pinLockedUntil && user.pinLockedUntil.getTime() > now.getTime()) {
    return {
      ok: false,
      requireFullLogin: true,
      error: "Limite de tentativas de PIN atingido. Inicie sessão com a palavra-passe principal.",
    };
  }

  if (!verifyPassword(pin, user.pinHash)) {
    const nextAttempts = user.pinFailedAttempts + 1;
    const exceeded = nextAttempts >= MAX_PIN_ATTEMPTS;
    await db
      .update(users)
      .set({
        pinFailedAttempts: nextAttempts,
        pinLockedUntil: exceeded ? new Date(now.getTime() + LOGIN_LOCK_MS) : null,
      })
      .where(eq(users.id, user.id));

    return {
      ok: false,
      requireFullLogin: exceeded,
      error: exceeded
        ? "Demasiadas tentativas de PIN. A sessão foi terminada — entre com a palavra-passe principal."
        : `PIN incorreto (${MAX_PIN_ATTEMPTS - nextAttempts} tentativa(s) restante(s)).`,
    };
  }

  await db
    .update(users)
    .set({ pinFailedAttempts: 0, pinLockedUntil: null })
    .where(eq(users.id, user.id));

  return { ok: true };
}

export async function createSessionForUser(userId: string): Promise<{
  rawToken: string;
  expiresAt: Date;
}> {
  const db = await getDb();
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  await db.insert(sessions).values({
    userId,
    tokenHash,
    expiresAt,
  });

  return { rawToken, expiresAt };
}

export async function setSessionCookie(rawToken: string, expiresAt: Date): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
  cookieStore.delete(PIN_LOCKED_COOKIE_NAME);
}

export async function setPinLockedCookie(locked: boolean): Promise<void> {
  const cookieStore = await cookies();
  if (locked) {
    cookieStore.set(PIN_LOCKED_COOKIE_NAME, "1", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
    });
  } else {
    cookieStore.delete(PIN_LOCKED_COOKIE_NAME);
  }
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
  cookieStore.delete(PIN_LOCKED_COOKIE_NAME);
}

export async function revokeSessionToken(rawToken: string): Promise<void> {
  const db = await getDb();
  const tokenHash = hashSessionToken(rawToken);
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}

export async function getUserFromToken(rawToken: string | undefined): Promise<AuthUser | null> {
  if (!rawToken) return null;
  const db = await getDb();
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      username: users.username,
      name: users.name,
      role: users.role,
      jobTitle: users.jobTitle,
      active: users.active,
      employeeCode: users.employeeCode,
      pinHash: users.pinHash,
      mustChangePassword: users.mustChangePassword,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  const r = rows[0];
  if (!r || !r.active) return null;

  return {
    id: r.id,
    email: r.email,
    username: r.username,
    name: r.name,
    role: r.role as UserRole,
    jobTitle: r.jobTitle,
    active: r.active,
    employeeCode: r.employeeCode,
    hasPin: Boolean(r.pinHash),
    mustChangePassword: r.mustChangePassword,
  };
}

export async function getCurrentUser(options?: { allowPinLocked?: boolean }): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const pinLocked = cookieStore.get(PIN_LOCKED_COOKIE_NAME)?.value === "1";
  const user = await getUserFromToken(token);
  if (!user) return null;
  if (pinLocked && !options?.allowPinLocked) {
    return null;
  }
  return { ...user, pinLocked };
}

export async function requireUser(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) {
    throw new Error("UNAUTHORIZED");
  }
  return user;
}

export async function requireHrUser(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) {
    throw new Error("UNAUTHORIZED");
  }
  if (user.role !== "rh") {
    throw new Error("FORBIDDEN");
  }
  return user;
}
