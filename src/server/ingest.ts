/**
 * Ingest: parse (new schema 1 or legacy single reading), normalise to 24-slot
 * arrays, insert idempotently, roll up per minute, evaluate alarms.
 */
import { eq, sql as dsql } from "drizzle-orm";
import { db, sql } from "@/db/client";
import { devices } from "@/db/schema";
import { ingestLegacy, ingestV1, type IngestLegacy, type IngestV1 } from "@/lib/schemas";
import { SLOTS, STATUS, statusCode } from "@/lib/status";
import { hasOffset, zonedLocalToUtc } from "@/lib/time";
import { evaluateAndApplyAlarms, closeOfflineAlarm } from "./alarms";
import type { DeviceAuth } from "./device-auth";
import { ApiError, badRequest } from "./http";

export interface NormalReading {
  ts: Date;
  ambient: number | null;
  vals: (number | null)[];
  status: number[];
}

const FUTURE_MS = 10 * 60_000;

function emptySlots() {
  return {
    vals: Array<number | null>(SLOTS).fill(null),
    status: Array<number>(SLOTS).fill(STATUS.DISABLED),
  };
}

export function normaliseV1(body: IngestV1, now = Date.now()): NormalReading[] {
  return body.readings.map((r) => {
    const ts = new Date(r.ts);
    if (ts.getTime() > now + FUTURE_MS) throw badRequest(`reading ts ${r.ts} is more than 10 minutes in the future`, "future_ts");
    const s = emptySlots();
    for (const c of r.channels) {
      s.status[c.ch - 1] = statusCode(c.status);
      s.vals[c.ch - 1] = c.status === "OK" ? c.value : null;
    }
    return { ts, ambient: r.ambient ?? null, ...s };
  });
}

export function normaliseLegacy(body: IngestLegacy, siteTz: string, now = Date.now()): NormalReading {
  const ts = hasOffset(body.timestamp) ? new Date(body.timestamp) : zonedLocalToUtc(body.timestamp, siteTz);
  if (Number.isNaN(ts.getTime())) throw badRequest("invalid timestamp");
  if (ts.getTime() > now + FUTURE_MS) throw badRequest("timestamp is more than 10 minutes in the future", "future_ts");
  const s = emptySlots();
  for (const c of body.channels) {
    let code: number = statusCode(c.status ?? "OK");
    let v = c.value ?? null;
    if (code === STATUS.OK && (v == null || !Number.isFinite(v))) code = STATUS.BAD;
    if (code !== STATUS.OK) v = null;
    s.status[c.ch - 1] = code;
    s.vals[c.ch - 1] = v;
  }
  const amb = body.ambient;
  return { ts, ambient: amb != null && Number.isFinite(amb) ? amb : null, ...s };
}

export type ParsedIngest =
  | { kind: "v1"; body: IngestV1 }
  | { kind: "legacy"; body: IngestLegacy };

export function detectAndParse(json: unknown): ParsedIngest {
  if (json && typeof json === "object" && "readings" in json) {
    return { kind: "v1", body: ingestV1.parse(json) };
  }
  if (json && typeof json === "object" && "timestamp" in json && "channels" in json) {
    return { kind: "legacy", body: ingestLegacy.parse(json) };
  }
  throw badRequest("Unknown payload: expected {schema:1, readings:[...]} or the legacy single-reading format");
}

/** Insert readings (idempotent). Returns accepted rows' timestamps. */
export async function insertReadings(deviceId: string, rows: NormalReading[]): Promise<Date[]> {
  if (!rows.length) return [];
  const payload = JSON.stringify(
    rows.map((r) => ({ ts: r.ts.toISOString(), ambient: r.ambient, vals: r.vals, status: r.status })),
  );
  const res = await sql<{ ts: Date }[]>`
    insert into readings (device_id, ts, ambient, vals, status)
    select ${deviceId}::uuid, t.ts, t.ambient, t.vals, t.status
    from json_to_recordset(${payload}::json) as t(ts timestamptz, ambient real, vals real[], status smallint[])
    on conflict (device_id, ts) do nothing
    returning ts`;
  return res.map((r) => r.ts);
}

/** Recompute readings_1m for every minute in [from, to]. */
export async function rollupRange(deviceId: string, from: Date, to: Date): Promise<void> {
  const start = new Date(Math.floor(from.getTime() / 60_000) * 60_000);
  const end = new Date(Math.floor(to.getTime() / 60_000) * 60_000 + 60_000);
  await sql`
    with u as (
      select time_bucket('1 minute', x.ts) as b, e.ch, e.v
      from readings x, unnest(x.vals) with ordinality as e(v, ch)
      where x.device_id = ${deviceId}::uuid and x.ts >= ${start.toISOString()}::timestamptz and x.ts < ${end.toISOString()}::timestamptz
    ), per as (
      select b, ch, min(v) as mn, avg(v)::real as av, max(v) as mx, count(v)::int as n
      from u group by b, ch
    ), amb as (
      select time_bucket('1 minute', ts) as b, avg(ambient)::real as a
      from readings where device_id = ${deviceId}::uuid and ts >= ${start.toISOString()}::timestamptz and ts < ${end.toISOString()}::timestamptz
      group by 1
    )
    insert into readings_1m (device_id, bucket, vmin, vavg, vmax, cnt, ambient)
    select ${deviceId}::uuid, per.b,
      array_agg(per.mn order by per.ch), array_agg(per.av order by per.ch),
      array_agg(per.mx order by per.ch), array_agg(per.n order by per.ch), amb.a
    from per join amb on amb.b = per.b
    group by per.b, amb.a
    on conflict (device_id, bucket) do update set
      vmin = excluded.vmin, vavg = excluded.vavg, vmax = excluded.vmax,
      cnt = excluded.cnt, ambient = excluded.ambient`;
}

export interface IngestResult {
  accepted: number;
  duplicates: number;
}

export async function ingest(
  dev: DeviceAuth,
  json: unknown,
  meta: { ip?: string | null } = {},
): Promise<IngestResult> {
  const parsed = detectAndParse(json);
  const rows =
    parsed.kind === "v1" ? normaliseV1(parsed.body) : [normaliseLegacy(parsed.body, dev.siteTz)];

  // De-duplicate inside the batch (same ts twice).
  const seen = new Set<number>();
  const unique = rows.filter((r) => {
    const k = r.ts.getTime();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const accepted = await insertReadings(dev.device.id, unique);
  const result = { accepted: accepted.length, duplicates: rows.length - accepted.length };

  // Roll up every minute the batch touches (also when all rows were duplicates,
  // so a retry after an interrupted request still completes the rollup).
  const prevLatest = dev.device.lastReadingAt?.getTime() ?? 0;
  let newest: NormalReading | null = null;
  if (unique.length) {
    const times = unique.map((r) => r.ts.getTime());
    const minT = Math.min(...times);
    const maxT = Math.max(...times);
    await rollupRange(dev.device.id, new Date(minT), new Date(maxT));
    if (maxT >= prevLatest) newest = unique.find((r) => r.ts.getTime() === maxT) ?? null;
  }

  const logger = parsed.kind === "v1" ? parsed.body.logger : undefined;
  await db
    .update(devices)
    .set({
      lastSeenAt: new Date(),
      lastIp: meta.ip ?? dev.device.lastIp,
      ...(newest ? { lastReadingAt: dsql`greatest(${devices.lastReadingAt}, ${newest.ts.toISOString()}::timestamptz)` } : {}),
      ...(logger?.version ? { loggerVersion: logger.version } : {}),
      ...(logger?.hostname ? { loggerHostname: logger.hostname } : {}),
    })
    .where(eq(devices.id, dev.device.id));

  await closeOfflineAlarm(dev.device.id);
  if (newest) await evaluateAndApplyAlarms(dev.device, newest);
  return result;
}

export async function readBody(req: Request, maxWire = 1_000_000, maxPlain = 8_000_000): Promise<unknown> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > maxWire) throw new ApiError(413, "too_large", "Body larger than 1 MB; send fewer readings per request");
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length > maxWire) throw new ApiError(413, "too_large", "Body larger than 1 MB; send fewer readings per request");
  let raw = buf;
  const enc = (req.headers.get("content-encoding") ?? "").toLowerCase();
  if (enc === "gzip" || (buf[0] === 0x1f && buf[1] === 0x8b)) {
    const { gunzipSync } = await import("node:zlib");
    try {
      raw = gunzipSync(buf, { maxOutputLength: maxPlain });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE")
        throw new ApiError(413, "too_large", "Decompressed body too large");
      throw badRequest("Body is not valid gzip", "invalid_gzip");
    }
  }
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw badRequest("Body is not valid JSON", "invalid_json");
  }
}

