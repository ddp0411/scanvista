/**
 * ScanVista database schema (Drizzle ORM).
 *
 * Rules:
 * - Every business table carries org_id (multi-customer ready).
 * - All timestamps are timestamptz (stored UTC).
 * - `readings` is turned into a TimescaleDB hypertable by a raw SQL migration.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  date,
  bigserial,
} from "drizzle-orm/pg-core";

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => tstz("created_at").notNull().defaultNow();
const updatedAt = () =>
  tstz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/* ------------------------------------------------------------------ */
/* Better Auth tables (names/fields must match Better Auth core schema) */
/* ------------------------------------------------------------------ */
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: tstz("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: tstz("access_token_expires_at"),
    refreshTokenExpiresAt: tstz("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: tstz("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

/* ------------------------------------------------------------------ */
/* Organisation, membership                                            */
/* ------------------------------------------------------------------ */
export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  timezone: text("timezone").notNull().default("Asia/Kolkata"),
  /** data: URL of a small PNG/JPEG logo, shown on exports */
  logoDataUrl: text("logo_data_url"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const ROLES = ["viewer", "operator", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").$type<Role>().notNull().default("viewer"),
    disabledAt: tstz("disabled_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("memberships_org_user_uq").on(t.orgId, t.userId)],
);

/* ------------------------------------------------------------------ */
/* Sites, devices, keys, channels                                      */
/* ------------------------------------------------------------------ */
export const sites = pgTable(
  "sites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    location: text("location"),
    timezone: text("timezone").notNull().default("Asia/Kolkata"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("sites_org_idx").on(t.orgId)],
);

export const devices = pgTable(
  "devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    model: text("model").notNull().default("Masibus 85XX+"),
    serialNo: text("serial_no"),
    slaveId: integer("slave_id").notNull().default(1),
    channelCount: integer("channel_count").notNull().default(24),
    intervalS: integer("interval_s").notNull().default(5),
    /** When the platform last received anything from the logger (server clock). */
    lastSeenAt: tstz("last_seen_at"),
    /** Newest reading timestamp stored for this device. */
    lastReadingAt: tstz("last_reading_at"),
    lastIp: text("last_ip"),
    loggerVersion: text("logger_version"),
    loggerHostname: text("logger_hostname"),
    firmwareNote: text("firmware_note"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("devices_org_idx").on(t.orgId), index("devices_site_idx").on(t.siteId)],
);

export const deviceKeys = pgTable(
  "device_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull().unique(),
    label: text("label"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    lastUsedAt: tstz("last_used_at"),
    revokedAt: tstz("revoked_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("device_keys_device_idx").on(t.deviceId)],
);

export const channels = pgTable(
  "channels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    chNo: integer("ch_no").notNull(),
    name: text("name").notNull(),
    unit: text("unit").notNull().default("°C"),
    decimals: integer("decimals").notNull().default(1),
    enabled: boolean("enabled").notNull().default(true),
    lowLimit: real("low_limit"),
    highLimit: real("high_limit"),
    hysteresis: real("hysteresis").notNull().default(0.5),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("channels_device_ch_uq").on(t.deviceId, t.chNo)],
);

/* ------------------------------------------------------------------ */
/* Time-series                                                         */
/* ------------------------------------------------------------------ */
/**
 * One row per reading. `vals`/`status` always hold 24 slots (index 1..24).
 * vals[i] is NULL when the channel is faulted or disabled.
 * status: 0=OK 1=OPEN 2=OVER 3=UNDER 4=SKIP 5=BAD 6=DISABLED
 * Hypertable on ts (7-day chunks, compressed after 7 days) - see migration 0001.
 */
export const readings = pgTable(
  "readings",
  {
    deviceId: uuid("device_id").notNull(),
    ts: tstz("ts").notNull(),
    receivedAt: tstz("received_at").notNull().defaultNow(),
    ambient: real("ambient"),
    vals: real("vals").array().notNull(),
    status: smallint("status").array().notNull(),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.ts] })],
);

/**
 * Per-minute rollup (min/avg/max/count per channel as 24-slot arrays).
 * Maintained by the ingest path for every minute touched by an upload, so
 * late/backfilled data is always rolled up. Used for long-range charts,
 * averaged exports and daily reports.
 */
export const readings1m = pgTable(
  "readings_1m",
  {
    deviceId: uuid("device_id").notNull(),
    bucket: tstz("bucket").notNull(),
    vmin: real("vmin").array().notNull(),
    vavg: real("vavg").array().notNull(),
    vmax: real("vmax").array().notNull(),
    cnt: integer("cnt").array().notNull(),
    ambient: real("ambient"),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.bucket] })],
);

/* ------------------------------------------------------------------ */
/* Runs                                                                */
/* ------------------------------------------------------------------ */
export const runs = pgTable(
  "runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    startedAt: tstz("started_at").notNull().defaultNow(),
    endedAt: tstz("ended_at"),
    startedBy: text("started_by").references(() => user.id, { onDelete: "set null" }),
    endedBy: text("ended_by").references(() => user.id, { onDelete: "set null" }),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("runs_device_idx").on(t.deviceId, t.startedAt),
    uniqueIndex("runs_one_active_per_device")
      .on(t.deviceId)
      .where(sql`ended_at is null`),
  ],
);

/* ------------------------------------------------------------------ */
/* Alarms                                                              */
/* ------------------------------------------------------------------ */
export const ALARM_TYPES = ["HIGH", "LOW", "FAULT", "OFFLINE"] as const;
export type AlarmType = (typeof ALARM_TYPES)[number];

export const alarms = pgTable(
  "alarms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    chNo: integer("ch_no"),
    type: text("type").$type<AlarmType>().notNull(),
    startedAt: tstz("started_at").notNull(),
    endedAt: tstz("ended_at"),
    peakValue: real("peak_value"),
    lastValue: real("last_value"),
    limitValue: real("limit_value"),
    faultCode: text("fault_code"),
    acknowledgedBy: text("acknowledged_by").references(() => user.id, { onDelete: "set null" }),
    acknowledgedAt: tstz("acknowledged_at"),
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("alarms_device_active_idx").on(t.deviceId, t.endedAt),
    index("alarms_org_started_idx").on(t.orgId, t.startedAt),
    uniqueIndex("alarms_one_open_uq")
      .on(t.deviceId, sql`coalesce(${t.chNo}, 0)`, t.type)
      .where(sql`ended_at is null`),
  ],
);

/* ------------------------------------------------------------------ */
/* Email                                                               */
/* ------------------------------------------------------------------ */
export const emailOutbox = pgTable(
  "email_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").references(() => organizations.id, { onDelete: "cascade" }),
    to: text("to").notNull(),
    subject: text("subject").notNull(),
    html: text("html").notNull(),
    attachmentPath: text("attachment_path"),
    attachmentName: text("attachment_name"),
    /** Used for 15-minute repeat suppression of alarm mails. */
    dedupeKey: text("dedupe_key"),
    status: text("status").$type<"queued" | "sent" | "failed">().notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: tstz("next_attempt_at").notNull().defaultNow(),
    lastError: text("last_error"),
    createdAt: createdAt(),
    sentAt: tstz("sent_at"),
  },
  (t) => [
    index("email_outbox_queue_idx").on(t.status, t.nextAttemptAt),
    index("email_outbox_dedupe_idx").on(t.dedupeKey, t.createdAt),
  ],
);

export const notificationPrefs = pgTable(
  "notification_prefs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** null = applies to all devices */
    deviceId: uuid("device_id").references(() => devices.id, { onDelete: "cascade" }),
    alarmEmail: boolean("alarm_email").notNull().default(true),
    dailyReport: boolean("daily_report").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("notification_prefs_uq").on(
      t.userId,
      t.orgId,
      sql`coalesce(${t.deviceId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
    ),
  ],
);

export const reportSchedules = pgTable("report_schedules", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  deviceId: uuid("device_id")
    .notNull()
    .unique()
    .references(() => devices.id, { onDelete: "cascade" }),
  timeLocal: text("time_local").notNull().default("08:00"),
  recipients: text("recipients").array().notNull().default(sql`'{}'::text[]`),
  enabled: boolean("enabled").notNull().default(false),
  /** Local date (site tz) of the last report generated, to send once per day. */
  lastSentOn: date("last_sent_on", { mode: "string" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const smtpSettings = pgTable("smtp_settings", {
  orgId: uuid("org_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  host: text("host").notNull(),
  port: integer("port").notNull().default(587),
  secure: boolean("secure").notNull().default(false),
  username: text("username"),
  passwordEncrypted: text("password_encrypted"),
  fromAddress: text("from_address").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------------------ */
/* Audit                                                               */
/* ------------------------------------------------------------------ */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    userEmail: text("user_email"),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    at: tstz("at").notNull().defaultNow(),
  },
  (t) => [index("audit_org_at_idx").on(t.orgId, t.at)],
);
