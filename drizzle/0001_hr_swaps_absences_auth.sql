-- Ponto Escala — Migração v2: Papéis RH, Username, PIN, Perfis, Horas Extra, Trocas, Ausências, Notificações e Auditoria
-- 100% compatível com contas, escalas e marcações existentes.

-- 1. Evolução da tabela users
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "username" varchar(64);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "role" varchar(24) DEFAULT 'colaborador' NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "job_title" varchar(120);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "active" boolean DEFAULT true NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "employee_code" varchar(40);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "pin_hash" text;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "pin_failed_attempts" integer DEFAULT 0 NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "pin_locked_until" timestamptz;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "login_failed_attempts" integer DEFAULT 0 NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "login_locked_until" timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS "users_username_lower_uidx"
  ON "users" (LOWER("username")) WHERE "username" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "users_employee_code_uidx"
  ON "users" (LOWER("employee_code")) WHERE "employee_code" IS NOT NULL;

-- 2. Evolução de schedule_days para suportar folgas/ausências aprovadas, trocas e auditoria
ALTER TABLE "schedule_days" ADD COLUMN IF NOT EXISTS "absence_type" varchar(32);
ALTER TABLE "schedule_days" ADD COLUMN IF NOT EXISTS "pending_request_type" varchar(24);
ALTER TABLE "schedule_days" ADD COLUMN IF NOT EXISTS "updated_by" uuid;

-- 3. Perfis de RH (permitem preparar escalas antes da ligação à conta e confirmar associação)
CREATE TABLE IF NOT EXISTS "employee_profiles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid UNIQUE REFERENCES "users"("id") ON DELETE SET NULL,
  "name" varchar(120) NOT NULL,
  "job_title" varchar(120),
  "employee_code" varchar(40),
  "active" boolean DEFAULT true NOT NULL,
  "pending_schedule_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "employee_profiles_code_uidx"
  ON "employee_profiles" (LOWER("employee_code")) WHERE "employee_code" IS NOT NULL;

-- 4. Horas extraordinárias lançadas por RH
CREATE TABLE IF NOT EXISTS "overtime_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "work_date" varchar(10) NOT NULL,
  "start_time" varchar(5),
  "end_time" varchar(5),
  "duration_minutes" integer NOT NULL,
  "notes" text NOT NULL,
  "created_by" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "overtime_entries_user_date_idx"
  ON "overtime_entries" ("user_id", "work_date");

-- 5. Pedidos de troca de escala (3 passos)
CREATE TABLE IF NOT EXISTS "shift_swap_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "requester_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "target_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "requester_work_date" varchar(10) NOT NULL,
  "requester_shift_snapshot" jsonb NOT NULL,
  "counter_work_date" varchar(10),
  "counter_shift_snapshot" jsonb,
  "status" varchar(40) NOT NULL,
  "decision_note" text,
  "responded_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "confirmed_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "shift_swap_requester_idx" ON "shift_swap_requests" ("requester_user_id", "status");
CREATE INDEX IF NOT EXISTS "shift_swap_target_idx" ON "shift_swap_requests" ("target_user_id", "status");

-- 6. Pedidos de folga ou registo de ausência com compensação
CREATE TABLE IF NOT EXISTS "absence_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "request_type" varchar(24) NOT NULL,
  "work_date" varchar(10) NOT NULL,
  "shift_snapshot" jsonb NOT NULL,
  "reason" text NOT NULL,
  "proposed_compensation_date" varchar(10),
  "no_eligible_compensation" boolean DEFAULT false NOT NULL,
  "approved_compensation_date" varchar(10),
  "approved_compensation_blocks" jsonb,
  "hr_decision_note" text,
  "leaves_uncovered_shift" boolean DEFAULT false NOT NULL,
  "status" varchar(24) NOT NULL,
  "decided_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "decided_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "absence_requests_user_idx" ON "absence_requests" ("user_id", "status");
CREATE INDEX IF NOT EXISTS "absence_requests_status_idx" ON "absence_requests" ("status", "work_date");

-- 7. Caixa de notificações na aplicação
CREATE TABLE IF NOT EXISTS "notifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "category" varchar(32) NOT NULL,
  "title" varchar(160) NOT NULL,
  "body" text NOT NULL,
  "push_safe_body" text NOT NULL,
  "target_url" varchar(255),
  "read_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "notifications_user_read_idx" ON "notifications" ("user_id", "read_at");

-- 8. Registo de auditoria
CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "target_user_id" uuid,
  "entity_type" varchar(40) NOT NULL,
  "entity_id" varchar(80),
  "action" varchar(60) NOT NULL,
  "details_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "audit_logs_entity_idx" ON "audit_logs" ("entity_type", "created_at");
