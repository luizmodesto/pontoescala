import {
  pgTable,
  uuid,
  text,
  varchar,
  integer,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

export interface ShiftBlock {
  start: string; // HH:mm in Europe/Lisbon
  end: string; // HH:mm in Europe/Lisbon
}

export interface ShiftSnapshot {
  shiftCode: string;
  dayStatus: string;
  blocks: ShiftBlock[];
}

export type UserRole = "colaborador" | "rh";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: varchar("email", { length: 255 }).unique(),
  username: varchar("username", { length: 64 }),
  name: varchar("name", { length: 120 }).notNull(),
  passwordHash: text("password_hash").notNull(),
  mustChangePassword: boolean("must_change_password").default(false).notNull(),
  role: varchar("role", { length: 24 }).default("colaborador").notNull(),
  jobTitle: varchar("job_title", { length: 120 }),
  active: boolean("active").default(true).notNull(),
  employeeCode: varchar("employee_code", { length: 40 }),
  pinHash: text("pin_hash"),
  pinFailedAttempts: integer("pin_failed_attempts").default(0).notNull(),
  pinLockedUntil: timestamp("pin_locked_until", { withTimezone: true }),
  loginFailedAttempts: integer("login_failed_attempts").default(0).notNull(),
  loginLockedUntil: timestamp("login_locked_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: varchar("token_hash", { length: 128 }).notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)]
);

export const employeeProfiles = pgTable("employee_profiles", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .unique()
    .references(() => users.id, { onDelete: "set null" }),
  proposedUserId: uuid("proposed_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  name: varchar("name", { length: 120 }).notNull(),
  username: varchar("username", { length: 64 }),
  sheetAliasesJson: jsonb("sheet_aliases_json").$type<string[]>().default([]).notNull(),
  jobTitle: varchar("job_title", { length: 120 }),
  employeeCode: varchar("employee_code", { length: 40 }),
  active: boolean("active").default(true).notNull(),
  pendingScheduleJson: jsonb("pending_schedule_json")
    .$type<Record<string, unknown>>()
    .default({})
    .notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const shiftTemplates = pgTable("shift_templates", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: varchar("code", { length: 32 }).notNull().unique(),
  name: varchar("name", { length: 80 }).notNull(),
  shortLabel: varchar("short_label", { length: 40 }).notNull(),
  dayStatus: varchar("day_status", { length: 24 }).notNull(),
  blocksJson: jsonb("blocks_json").$type<ShiftBlock[]>().default([]).notNull(),
  hex: varchar("hex", { length: 16 }).notNull(),
  textHex: varchar("text_hex", { length: 16 }).notNull(),
  borderHex: varchar("border_hex", { length: 16 }).notNull(),
  description: text("description").notNull(),
  sortOrder: integer("sort_order").default(0).notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const monthlySchedules = pgTable(
  "monthly_schedules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    year: integer("year").notNull(),
    month: integer("month").notNull(), // 1..12
    label: varchar("label", { length: 80 }).notNull(),
    sheetNotes: text("sheet_notes"),
    weekly37hRuleNote: text("weekly_37h_rule_note"),
    weekly37hRuleConfirmed: boolean("weekly_37h_rule_confirmed").default(false).notNull(),
    weekly37hAdjustmentMinutes: integer("weekly_37h_adjustment_minutes").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("monthly_schedules_user_year_month_uidx").on(
      table.userId,
      table.year,
      table.month
    ),
  ]
);

export const scheduleDays = pgTable(
  "schedule_days",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    monthlyScheduleId: uuid("monthly_schedule_id")
      .notNull()
      .references(() => monthlySchedules.id, { onDelete: "cascade" }),
    workDate: varchar("work_date", { length: 10 }).notNull(), // YYYY-MM-DD (Europe/Lisbon)
    shiftCode: varchar("shift_code", { length: 32 }).notNull(),
    dayStatus: varchar("day_status", { length: 24 }).notNull(), // trabalho | descanso | ferias | pendente
    blocksJson: jsonb("blocks_json").$type<ShiftBlock[]>().default([]).notNull(),
    isResource: boolean("is_resource").default(false).notNull(), // **
    resourceNeedsConfirmation: boolean("resource_needs_confirmation").default(false).notNull(),
    annotationsJson: jsonb("annotations_json").$type<string[]>().default([]).notNull(), // e.g. ["1"], ["3"]
    needsReview: boolean("needs_review").default(false).notNull(),
    reviewReason: text("review_reason"),
    confirmed: boolean("confirmed").default(false).notNull(),
    notes: text("notes"),
    absenceType: varchar("absence_type", { length: 32 }), // folga_aprovada | ausencia_aprovada | compensacao | troca
    pendingRequestType: varchar("pending_request_type", { length: 24 }), // troca | folga | ausencia
    updatedBy: uuid("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("schedule_days_user_work_date_uidx").on(table.userId, table.workDate),
    index("schedule_days_monthly_schedule_idx").on(table.monthlyScheduleId),
  ]
);

export const timePunches = pgTable(
  "time_punches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workDate: varchar("work_date", { length: 10 }).notNull(), // YYYY-MM-DD (Europe/Lisbon)
    actionType: varchar("action_type", { length: 32 }).notNull(),
    sequence: integer("sequence").default(1).notNull(),
    plannedTime: varchar("planned_time", { length: 5 }), // HH:mm
    plannedAtUtc: timestamp("planned_at_utc", { withTimezone: true }),
    recordedAtUtc: timestamp("recorded_at_utc", { withTimezone: true }).notNull(),
    originalRecordedAtUtc: timestamp("original_recorded_at_utc", { withTimezone: true }),
    correctionReason: text("correction_reason"),
    idempotencyKey: varchar("idempotency_key", { length: 128 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("time_punches_user_date_action_seq_uidx").on(
      table.userId,
      table.workDate,
      table.actionType,
      table.sequence
    ),
    index("time_punches_user_date_idx").on(table.userId, table.workDate),
  ]
);

export const overtimeEntries = pgTable(
  "overtime_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workDate: varchar("work_date", { length: 10 }).notNull(),
    startTime: varchar("start_time", { length: 5 }),
    endTime: varchar("end_time", { length: 5 }),
    durationMinutes: integer("duration_minutes").notNull(),
    notes: text("notes").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("overtime_entries_user_date_idx").on(table.userId, table.workDate)]
);

export const shiftSwapRequests = pgTable(
  "shift_swap_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    requesterUserId: uuid("requester_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetUserId: uuid("target_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    requesterWorkDate: varchar("requester_work_date", { length: 10 }).notNull(),
    requesterShiftSnapshot: jsonb("requester_shift_snapshot")
      .$type<ShiftSnapshot>()
      .notNull(),
    counterWorkDate: varchar("counter_work_date", { length: 10 }),
    counterShiftSnapshot: jsonb("counter_shift_snapshot").$type<ShiftSnapshot | null>(),
    status: varchar("status", { length: 40 }).notNull(),
    decisionNote: text("decision_note"),
    respondedBy: uuid("responded_by").references(() => users.id, { onDelete: "set null" }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("shift_swap_requester_idx").on(table.requesterUserId, table.status),
    index("shift_swap_target_idx").on(table.targetUserId, table.status),
  ]
);

export const absenceRequests = pgTable(
  "absence_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    requestType: varchar("request_type", { length: 24 }).notNull(), // folga | ausencia
    workDate: varchar("work_date", { length: 10 }).notNull(),
    shiftSnapshot: jsonb("shift_snapshot").$type<ShiftSnapshot>().notNull(),
    reason: text("reason").notNull(),
    proposedCompensationDate: varchar("proposed_compensation_date", { length: 10 }),
    noEligibleCompensation: boolean("no_eligible_compensation").default(false).notNull(),
    approvedCompensationDate: varchar("approved_compensation_date", { length: 10 }),
    approvedCompensationBlocks: jsonb("approved_compensation_blocks").$type<ShiftBlock[] | null>(),
    hrDecisionNote: text("hr_decision_note"),
    leavesUncoveredShift: boolean("leaves_uncovered_shift").default(false).notNull(),
    status: varchar("status", { length: 24 }).notNull(), // pendente | aprovado | recusado | cancelado
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("absence_requests_user_idx").on(table.userId, table.status),
    index("absence_requests_status_idx").on(table.status, table.workDate),
  ]
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    category: varchar("category", { length: 32 }).notNull(),
    title: varchar("title", { length: 160 }).notNull(),
    body: text("body").notNull(),
    pushSafeBody: text("push_safe_body").notNull(),
    targetUrl: varchar("target_url", { length: 255 }),
    dedupKey: varchar("dedup_key", { length: 120 }),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("notifications_user_read_idx").on(table.userId, table.readAt)]
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    targetUserId: uuid("target_user_id"),
    entityType: varchar("entity_type", { length: 40 }).notNull(),
    entityId: varchar("entity_id", { length: 80 }),
    action: varchar("action", { length: 60 }).notNull(),
    detailsJson: jsonb("details_json")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("audit_logs_entity_idx").on(table.entityType, table.createdAt)]
);

export const reminderPreferences = pgTable("reminder_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").default(true).notNull(),
  remindClockIn: boolean("remind_clock_in").default(true).notNull(),
  remindBreakStart: boolean("remind_break_start").default(true).notNull(),
  remindBreakEnd: boolean("remind_break_end").default(true).notNull(),
  remindClockOut: boolean("remind_clock_out").default(true).notNull(),
  offsetMinutes: integer("offset_minutes").default(5).notNull(),
  remindWorkDay: boolean("remind_work_day").default(false).notNull(),
  remindRestDay: boolean("remind_rest_day").default(false).notNull(),
  remindVacationDay: boolean("remind_vacation_day").default(false).notNull(),
  remindResourceDay: boolean("remind_resource_day").default(true).notNull(),
  dayReminderTime: varchar("day_reminder_time", { length: 5 }).default("08:00").notNull(),
  extraBreaksEnabled: boolean("extra_breaks_enabled").default(false).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("push_subscriptions_user_id_idx").on(table.userId)]
);

export const reminderDeliveries = pgTable(
  "reminder_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workDate: varchar("work_date", { length: 10 }).notNull(),
    reminderType: varchar("reminder_type", { length: 48 }).notNull(),
    scheduledAtUtc: timestamp("scheduled_at_utc", { withTimezone: true }).notNull(),
    sentAtUtc: timestamp("sent_at_utc", { withTimezone: true }).defaultNow().notNull(),
    status: varchar("status", { length: 24 }).notNull(), // sent | failed | skipped
    errorMessage: text("error_message"),
  },
  (table) => [
    uniqueIndex("reminder_deliveries_dedup_uidx").on(
      table.userId,
      table.workDate,
      table.reminderType,
      table.scheduledAtUtc
    ),
  ]
);

export const directMessages = pgTable(
  "direct_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    senderUserId: uuid("sender_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    recipientUserId: uuid("recipient_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    isHrAnnouncement: boolean("is_hr_announcement").notNull().default(false),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("direct_messages_recipient_read_idx").on(table.recipientUserId, table.readAt),
    index("direct_messages_thread_idx").on(
      table.senderUserId,
      table.recipientUserId,
      table.createdAt
    ),
  ]
);
