-- Ponto Escala — Migração v4: Central de Mensagens diretas (Colaboradores <-> Colaboradores e RH -> Colaboradores)

CREATE TABLE IF NOT EXISTS "direct_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "sender_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "recipient_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "body" text NOT NULL,
  "is_hr_announcement" boolean DEFAULT false NOT NULL,
  "read_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "direct_messages_recipient_read_idx"
  ON "direct_messages" ("recipient_user_id", "read_at");

CREATE INDEX IF NOT EXISTS "direct_messages_thread_idx"
  ON "direct_messages" ("sender_user_id", "recipient_user_id", "created_at");
