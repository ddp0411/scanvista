/**
 * Zod schemas for every API input. Route handlers must parse input with these.
 */
import { z } from "zod";
import { hasOffset, isValidTimeZone } from "./time";

/* ------------------------------ Ingest ------------------------------ */
export const INGEST_STATUSES = ["OK", "OPEN", "OVER", "UNDER", "SKIP", "BAD", "DISABLED"] as const;

const tsWithOffset = z
  .string()
  .max(40)
  .refine((s) => hasOffset(s), { message: "ts must include a UTC offset, e.g. 2026-12-10T10:15:00+05:30" })
  .refine((s) => !Number.isNaN(Date.parse(s)), { message: "ts is not a valid date-time" });

const ingestChannel = z
  .object({
    ch: z.number().int().min(1).max(24),
    value: z.number().finite().nullable(),
    status: z.enum(INGEST_STATUSES),
    name: z.unknown().optional(), // tolerated, ignored
    unit: z.unknown().optional(),
  })
  .refine((c) => (c.status === "OK" ? c.value !== null : c.value === null), {
    message: "value must be a number when status is OK and null otherwise",
  });

export const ingestReadingV1 = z.object({
  ts: tsWithOffset,
  ambient: z.number().finite().nullable().optional(),
  channels: z.array(ingestChannel).max(24),
});

export const ingestV1 = z.object({
  schema: z.literal(1),
  logger: z
    .object({ version: z.string().max(40).optional(), hostname: z.string().max(100).optional() })
    .optional(),
  device: z
    .object({
      channel_count: z.number().int().optional(),
      slave_id: z.number().int().optional(),
    })
    .optional(),
  readings: z.array(ingestReadingV1).min(1).max(500),
});
export type IngestV1 = z.infer<typeof ingestV1>;

/** Current (v1.x) logger: single reading, naive local timestamp allowed. */
export const ingestLegacy = z.object({
  device: z.string().max(200).optional(),
  timestamp: z
    .string()
    .max(40)
    .refine((s) => !Number.isNaN(Date.parse(s)) || /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s), {
      message: "invalid timestamp",
    }),
  ambient: z.number().finite().nullable().optional(),
  channels: z
    .array(
      z.object({
        ch: z.number().int().min(1).max(24),
        name: z.unknown().optional(),
        unit: z.unknown().optional(),
        value: z.number().nullable().optional(),
        status: z.string().max(20).default("OK"),
      }),
    )
    .max(24),
});
export type IngestLegacy = z.infer<typeof ingestLegacy>;

/* ------------------------------ Queries ------------------------------ */
const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), { message: "invalid date" });

export const chList = z
  .string()
  .optional()
  .transform((s, ctx) => {
    if (!s) return undefined;
    const out = s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean)
      .map(Number);
    if (out.some((n) => !Number.isInteger(n) || n < 1 || n > 24)) {
      ctx.addIssue({ code: "custom", message: "ch must be a comma separated list of 1..24" });
      return z.NEVER;
    }
    return [...new Set(out)].sort((a, b) => a - b);
  });

export const BUCKETS = ["raw", "1m", "5m", "15m", "1h", "6h", "1d"] as const;
export type Bucket = (typeof BUCKETS)[number];

export const seriesQuery = z.object({
  from: isoDate,
  to: isoDate,
  ch: chList,
  bucket: z.enum([...BUCKETS, "auto"]).default("auto"),
});

export const EXPORT_INTERVALS = ["raw", "1m", "5m", "1h"] as const;
export const exportQuery = z.object({
  from: isoDate,
  to: isoDate,
  ch: chList,
  format: z.enum(["csv", "xlsx"]).default("csv"),
  interval: z.enum(EXPORT_INTERVALS).default("raw"),
  estimate: z.enum(["1", "true"]).optional(),
  run: z.string().uuid().optional(),
});

export const alarmsQuery = z.object({
  device: z.string().uuid().optional(),
  ch: z.coerce.number().int().min(1).max(24).optional(),
  type: z.enum(["HIGH", "LOW", "FAULT", "OFFLINE"]).optional(),
  active: z.enum(["1", "0", "true", "false"]).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(500),
  format: z.enum(["json", "csv"]).default("json"),
});

export const auditQuery = z.object({
  entity: z.string().max(50).optional(),
  user: z.string().max(200).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(300),
});

export const runsQuery = z.object({
  device: z.string().uuid().optional(),
  active: z.enum(["1", "0", "true", "false"]).optional(),
});

/* ------------------------------ Settings ------------------------------ */
const tz = z.string().refine(isValidTimeZone, { message: "unknown time zone" });
const name = z.string().trim().min(1).max(100);

export const siteBody = z.object({
  name,
  location: z.string().trim().max(200).nullable().optional(),
  timezone: tz.default("Asia/Kolkata"),
});
export const sitePatch = siteBody.partial();

export const deviceBody = z.object({
  siteId: z.string().uuid(),
  name,
  model: z.string().trim().max(100).default("Masibus 85XX+"),
  serialNo: z.string().trim().max(100).nullable().optional(),
  slaveId: z.number().int().min(1).max(247).default(1),
  channelCount: z.union([z.literal(16), z.literal(24)]).default(24),
  intervalS: z.number().int().min(1).max(3600).default(5),
  firmwareNote: z.string().trim().max(500).nullable().optional(),
  isActive: z.boolean().default(true),
});
export const devicePatch = deviceBody.partial();

const limit = z.number().finite().nullable();
export const channelRow = z
  .object({
    chNo: z.number().int().min(1).max(24),
    name: z.string().trim().min(1).max(60),
    unit: z.string().trim().max(16).default("°C"),
    decimals: z.number().int().min(0).max(4).default(1),
    enabled: z.boolean().default(true),
    lowLimit: limit.default(null),
    highLimit: limit.default(null),
    hysteresis: z.number().finite().min(0).max(1000).default(0.5),
    sortOrder: z.number().int().min(0).max(1000).optional(),
  })
  .refine((c) => c.lowLimit == null || c.highLimit == null || c.lowLimit < c.highLimit, {
    message: "low limit must be below high limit",
  });
export const channelsBody = z.object({ channels: z.array(channelRow).min(1).max(24) });

export const keyBody = z.object({ label: z.string().trim().max(100).optional() });

export const userCreateBody = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name,
  role: z.enum(["viewer", "operator", "admin"]),
  password: z.string().min(8).max(128),
});
export const userPatchBody = z.object({
  userId: z.string().min(1).max(100),
  role: z.enum(["viewer", "operator", "admin"]).optional(),
  disabled: z.boolean().optional(),
  name: name.optional(),
  password: z.string().min(8).max(128).optional(),
});

export const ackBody = z.object({ note: z.string().trim().max(1000).optional() });

export const runStartBody = z.object({
  name: z.string().trim().min(1).max(120),
  notes: z.string().trim().max(2000).optional(),
});
export const runPatchBody = z.object({
  action: z.enum(["stop"]).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

export const smtpBody = z.object({
  host: z.string().trim().min(1).max(200),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
  username: z.string().trim().max(200).nullable().optional(),
  /** omit or null to keep the stored password; "" to clear */
  password: z.string().max(500).nullable().optional(),
  fromAddress: z.string().trim().min(3).max(200),
});
export const smtpTestBody = z.object({ to: z.string().trim().email() });

export const notificationsBody = z.object({
  alarmEmail: z.boolean(),
  dailyReport: z.boolean(),
});

export const reportScheduleBody = z.object({
  timeLocal: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:mm"),
  recipients: z.array(z.string().trim().email()).max(50),
  enabled: z.boolean(),
});

export const orgBody = z.object({
  name: name.optional(),
  timezone: tz.optional(),
  logoDataUrl: z
    .string()
    .max(400_000)
    .regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/, "logo must be a PNG or JPEG")
    .nullable()
    .optional(),
});
