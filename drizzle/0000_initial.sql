-- Ponto Escala — Migração inicial (PostgreSQL / Neon)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS "users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" varchar(255) NOT NULL UNIQUE,
  "name" varchar(120) NOT NULL,
  "password_hash" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" varchar(128) NOT NULL UNIQUE,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "sessions_user_id_idx" ON "sessions" ("user_id");

CREATE TABLE IF NOT EXISTS "monthly_schedules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "year" integer NOT NULL,
  "month" integer NOT NULL,
  "label" varchar(80) NOT NULL,
  "sheet_notes" text,
  "weekly_37h_rule_note" text,
  "weekly_37h_rule_confirmed" boolean DEFAULT false NOT NULL,
  "weekly_37h_adjustment_minutes" integer DEFAULT 0 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "monthly_schedules_user_year_month_uidx"
  ON "monthly_schedules" ("user_id", "year", "month");

CREATE TABLE IF NOT EXISTS "schedule_days" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "monthly_schedule_id" uuid NOT NULL REFERENCES "monthly_schedules"("id") ON DELETE CASCADE,
  "work_date" varchar(10) NOT NULL,
  "shift_code" varchar(32) NOT NULL,
  "day_status" varchar(24) NOT NULL,
  "blocks_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "is_resource" boolean DEFAULT false NOT NULL,
  "resource_needs_confirmation" boolean DEFAULT false NOT NULL,
  "annotations_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "needs_review" boolean DEFAULT false NOT NULL,
  "review_reason" text,
  "confirmed" boolean DEFAULT false NOT NULL,
  "notes" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "schedule_days_user_work_date_uidx"
  ON "schedule_days" ("user_id", "work_date");
CREATE INDEX IF NOT EXISTS "schedule_days_monthly_schedule_idx"
  ON "schedule_days" ("monthly_schedule_id");

CREATE TABLE IF NOT EXISTS "time_punches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "work_date" varchar(10) NOT NULL,
  "action_type" varchar(32) NOT NULL,
  "sequence" integer DEFAULT 1 NOT NULL,
  "planned_time" varchar(5),
  "planned_at_utc" timestamptz,
  "recorded_at_utc" timestamptz NOT NULL,
  "original_recorded_at_utc" timestamptz,
  "correction_reason" text,
  "idempotency_key" varchar(128),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "time_punches_user_date_action_seq_uidx"
  ON "time_punches" ("user_id", "work_date", "action_type", "sequence");
CREATE INDEX IF NOT EXISTS "time_punches_user_date_idx"
  ON "time_punches" ("user_id", "work_date");

CREATE TABLE IF NOT EXISTS "reminder_preferences" (
  "user_id" uuid PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "enabled" boolean DEFAULT true NOT NULL,
  "remind_clock_in" boolean DEFAULT true NOT NULL,
  "remind_break_start" boolean DEFAULT true NOT NULL,
  "remind_break_end" boolean DEFAULT true NOT NULL,
  "remind_clock_out" boolean DEFAULT true NOT NULL,
  "offset_minutes" integer DEFAULT 5 NOT NULL,
  "remind_work_day" boolean DEFAULT false NOT NULL,
  "remind_rest_day" boolean DEFAULT false NOT NULL,
  "remind_vacation_day" boolean DEFAULT false NOT NULL,
  "remind_resource_day" boolean DEFAULT true NOT NULL,
  "day_reminder_time" varchar(5) DEFAULT '08:00' NOT NULL,
  "extra_breaks_enabled" boolean DEFAULT false NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "push_subscriptions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "endpoint" text NOT NULL UNIQUE,
  "p256dh" text NOT NULL,
  "auth" text NOT NULL,
  "user_agent" text,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "push_subscriptions_user_id_idx"
  ON "push_subscriptions" ("user_id");

CREATE TABLE IF NOT EXISTS "reminder_deliveries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "work_date" varchar(10) NOT NULL,
  "reminder_type" varchar(48) NOT NULL,
  "scheduled_at_utc" timestamptz NOT NULL,
  "sent_at_utc" timestamptz DEFAULT now() NOT NULL,
  "status" varchar(24) NOT NULL,
  "error_message" text
);
CREATE UNIQUE INDEX IF NOT EXISTS "reminder_deliveries_dedup_uidx"
  ON "reminder_deliveries" ("user_id", "work_date", "reminder_type", "scheduled_at_utc");
