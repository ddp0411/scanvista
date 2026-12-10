/** Shared export plumbing: plan (device, channels, range) and a row iterator. */
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, sql } from "@/db/client";
import { channels, devices, organizations, sites } from "@/db/schema";
import { STATUS, statusLabel } from "@/lib/status";
import { localDateISO } from "@/lib/time";

export type ExportInterval = "raw" | "1m" | "5m" | "1h";
const IV_SECONDS: Record<Exclude<ExportInterval, "raw">, number> = { "1m": 60, "5m": 300, "1h": 3600 };

export const XLSX_MAX_ROWS = 1_048_576 - 10;

export interface ExportChannel {
  chNo: number;
  name: string;
  unit: string;
  decimals: number;
}

export interface ExportPlan {
  deviceId: string;
  deviceName: string;
  siteName: string;
  orgName: string;
  logoDataUrl: string | null;
  tz: string;
  from: Date;
  to: Date;
  interval: ExportInterval;
  channels: ExportChannel[];
  runName?: string | null;
}

export async function buildPlan(p: {
  orgId: string;
  deviceId: string;
  from: Date;
  to: Date;
  chs?: number[];
  interval: ExportInterval;
  runName?: string | null;
}): Promise<ExportPlan | null> {
  const [row] = await db
    .select({ device: devices, site: sites, org: organizations })
    .from(devices)
    .innerJoin(sites, eq(sites.id, devices.siteId))
    .innerJoin(organizations, eq(organizations.id, devices.orgId))
    .where(and(eq(devices.id, p.deviceId), eq(devices.orgId, p.orgId)))
    .limit(1);
  if (!row) return null;
  const where = p.chs?.length
    ? and(eq(channels.deviceId, p.deviceId), inArray(channels.chNo, p.chs))
    : and(eq(channels.deviceId, p.deviceId), eq(channels.enabled, true));
  const chRows = await db.select().from(channels).where(where).orderBy(asc(channels.chNo));
  return {
    deviceId: p.deviceId,
    deviceName: row.device.name,
    siteName: row.site.name,
    orgName: row.org.name,
    logoDataUrl: row.org.logoDataUrl,
    tz: row.site.timezone,
    from: p.from,
    to: p.to,
    interval: p.interval,
    channels: chRows
      .filter((c) => c.chNo <= row.device.channelCount)
      .map((c) => ({ chNo: c.chNo, name: c.name, unit: c.unit, decimals: c.decimals })),
    runName: p.runName ?? null,
  };
}

export async function estimateRows(plan: ExportPlan): Promise<number> {
  if (plan.interval === "raw") {
    const [r] = await sql<{ n: number }[]>`
      select count(*)::int as n from readings
      where device_id = ${plan.deviceId}::uuid and ts >= ${plan.from.toISOString()}::timestamptz and ts < ${plan.to.toISOString()}::timestamptz`;
    return r.n;
  }
  const iv = `${IV_SECONDS[plan.interval]} seconds`;
  const [r] = await sql<{ n: number }[]>`
    select count(distinct time_bucket(${iv}::interval, bucket))::int as n from readings_1m
    where device_id = ${plan.deviceId}::uuid and bucket >= ${plan.from.toISOString()}::timestamptz and bucket < ${plan.to.toISOString()}::timestamptz`;
  return r.n;
}

/** A cell is a number, a fault text (e.g. "OPEN") or null (blank). */
export type Cell = number | string | null;
export interface ExportRow {
  ts: Date;
  cells: Cell[];
  ambient: number | null;
}

const roundTo = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/** Stream rows in time order (cursor-based, constant memory). */
export async function* exportRows(plan: ExportPlan, batch = 2000): AsyncGenerator<ExportRow[]> {
  const chs = plan.channels;
  if (plan.interval === "raw") {
    const cursor = sql<{ ts: Date; ambient: number | null; vals: (number | null)[]; status: number[] }[]>`
      select ts, ambient, vals, status from readings
      where device_id = ${plan.deviceId}::uuid and ts >= ${plan.from.toISOString()}::timestamptz and ts < ${plan.to.toISOString()}::timestamptz
      order by ts`.cursor(batch);
    for await (const rows of cursor) {
      yield rows.map((r) => ({
        ts: new Date(r.ts),
        ambient: r.ambient,
        cells: chs.map((c) => {
          const code = r.status[c.chNo - 1] ?? STATUS.DISABLED;
          const v = r.vals[c.chNo - 1];
          if (code === STATUS.OK && v != null) return roundTo(v, c.decimals);
          if (code === STATUS.DISABLED) return null;
          return statusLabel(code);
        }),
      }));
    }
    return;
  }
  const iv = `${IV_SECONDS[plan.interval]} seconds`;
  const cursor = sql<{ b: Date; avs: (number | null)[]; ns: number[]; amb: number | null }[]>`
    with per as (
      select time_bucket(${iv}::interval, r.bucket) as b, e.ch,
        (sum(e.av * e.n) / nullif(sum(e.n), 0))::real as av, coalesce(sum(e.n), 0)::int as n
      from readings_1m r, unnest(r.vavg, r.cnt) with ordinality as e(av, n, ch)
      where r.device_id = ${plan.deviceId}::uuid and r.bucket >= ${plan.from.toISOString()}::timestamptz and r.bucket < ${plan.to.toISOString()}::timestamptz
      group by 1, 2
    ), amb as (
      select time_bucket(${iv}::interval, bucket) as b, avg(ambient)::real as amb
      from readings_1m where device_id = ${plan.deviceId}::uuid and bucket >= ${plan.from.toISOString()}::timestamptz and bucket < ${plan.to.toISOString()}::timestamptz
      group by 1
    )
    select per.b, array_agg(per.av order by per.ch) as avs, array_agg(per.n order by per.ch) as ns, amb.amb
    from per join amb on amb.b = per.b
    group by per.b, amb.amb
    order by per.b`.cursor(batch);
  for await (const rows of cursor) {
    yield rows.map((r) => ({
      ts: new Date(r.b),
      ambient: r.amb == null ? null : roundTo(r.amb, 1),
      cells: chs.map((c) => {
        const v = r.avs[c.chNo - 1];
        const n = r.ns[c.chNo - 1] ?? 0;
        if (n > 0 && v != null) return roundTo(v, c.decimals);
        return "FAULT"; // no valid reading in this interval
      }),
    }));
  }
}

export function channelHeader(c: ExportChannel): string {
  return c.unit ? `${c.name} (${c.unit})` : c.name;
}

export function exportFileName(plan: ExportPlan, ext: "csv" | "xlsx"): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/(^-|-$)/g, "") || "device";
  const a = localDateISO(plan.from, plan.tz);
  const b = localDateISO(new Date(plan.to.getTime() - 1000), plan.tz);
  const run = plan.runName ? `_${safe(plan.runName)}` : "";
  return `ScanVista_${safe(plan.deviceName)}${run}_${a}_to_${b}.${ext}`;
}
