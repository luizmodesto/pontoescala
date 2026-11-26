-- Ponto Escala — Migração v3: Legenda de turnos em BD, credenciais temporárias, aliases de folha, e-mail opcional e deduplicação de notificações
-- 100% compatível com contas, escalas e marcações existentes.

-- 1. E-mail opcional (permite login só por nome de utilizador) + alteração obrigatória no primeiro acesso
ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "must_change_password" boolean DEFAULT false NOT NULL;

-- 2. Username proposto e aliases de grafia na folha (ex.: "SofiaSilva" -> "Sofia Silva") nos perfis de RH
ALTER TABLE "employee_profiles" ADD COLUMN IF NOT EXISTS "username" varchar(64);
ALTER TABLE "employee_profiles" ADD COLUMN IF NOT EXISTS "sheet_aliases_json" jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE "employee_profiles" ADD COLUMN IF NOT EXISTS "proposed_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "employee_profiles_username_lower_uidx"
  ON "employee_profiles" (LOWER("username")) WHERE "username" IS NOT NULL;

-- 3. Modelos de legenda e horários geridos por RH (Administração/RH -> Escalas -> Legenda e horários)
CREATE TABLE IF NOT EXISTS "shift_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code" varchar(32) NOT NULL UNIQUE,
  "name" varchar(80) NOT NULL,
  "short_label" varchar(40) NOT NULL,
  "day_status" varchar(24) NOT NULL,
  "blocks_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "hex" varchar(16) NOT NULL,
  "text_hex" varchar(16) NOT NULL,
  "border_hex" varchar(16) NOT NULL,
  "description" text NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

-- 4. Deduplicação opcional de notificações (impede duplicar alerta ao repetir a mesma publicação)
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "dedup_key" varchar(120);
CREATE UNIQUE INDEX IF NOT EXISTS "notifications_user_dedup_uidx"
  ON "notifications" ("user_id", "dedup_key") WHERE "dedup_key" IS NOT NULL;
