/** Daily report: yesterday's min/avg/max per channel + alarm count, XLSX attached. */
import { createWriteStream, mkdirSync } from "node:fs";
import path from "node:path";
import { and, eq, gte, lt, isNull } from "drizzle-orm";
import { db, sql } from "@/db/client";
import { alarms, devices, memberships, notificationPrefs, reportSchedules, sites, user } from "@/db/schema";
import { formatValue } from "@/lib/status";
import { addDaysISO, formatDate, localDateISO, startOfLocalDay, zonedParts } from "@/lib/time";
import { enqueueEmail } from "../email/outbox";
import { dailyReportEmail } from "../email/templates";
import { buildPlan } from "../export/common";
import { writeXlsx } from "../export/xlsx";

export function dataDir(): string {
  return path.resolve(process.env.DATA_DIR ?? "./data");
}

export interface DayStats {
  ch: number;
  min: number | null;
  avg: number | null;
  max: number | null;
}

export async function dayStats(deviceId: string, from: Date, to: Date): Promise<{ stats: DayStats[]; readings: number }> {
  const stats = await sql<DayStats[]>`
    select e.ch::int as ch, min(e.mn) as min, (sum(e.av * e.n) / nullif(sum(e.n), 0))::real as avg, max(e.mx) as max
    from readings_1m r, unnest(r.vmin, r.vavg, r.vmax, r.cnt) with ordinality as e(mn, av, mx, n, ch)
    where r.device_id = ${deviceId}::uuid and r.bucket >= ${from.toISOString()}::timestamptz and r.bucket < ${to.toISOString()}::timestamptz
    group by 1 order by 1`;
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from readings where device_id = ${deviceId}::uuid and ts >= ${from.toISOString()}::timestamptz and ts < ${to.toISOString()}::timestamptz`;
  return { stats, readings: n };
}

/** Generate and queue the report for one device and one local date (YYYY-MM-DD). */
export async function sendDailyReport(scheduleId: string, dateISO: string): Promise<{ recipients: number; file: string }> {
  const [row] = await db
    .select({ s: reportSchedules, d: devices, site: sites })
    .from(reportSchedules)
    .innerJoin(devices, eq(devices.id, reportSchedules.deviceId))
    .innerJoin(sites, eq(sites.id, devices.siteId))
    .where(eq(reportSchedules.id, scheduleId))
    .limit(1);
  if (!row) throw new Error("schedule not found");
  const tz = row.site.timezone;
  const from = startOfLocalDay(dateISO, tz);
  const to = startOfLocalDay(addDaysISO(dateISO, 1), tz);

  const plan = await buildPlan({ orgId: row.d.orgId, deviceId: row.d.id, from, to, interval: "raw" });
  if (!plan) throw new Error("device not found");
  const dir = path.join(dataDir(), "reports");
  mkdirSync(dir, { recursive: true });
  const fileName = `ScanVista_${row.d.name.replace(/[^A-Za-z0-9_-]+/g, "-")}_${dateISO}.xlsx`;
  const file = path.join(dir, `${row.d.id}_${dateISO}.xlsx`);
  await new Promise<void>((resolve, reject) => {
    const ws = createWriteStream(file);
    ws.on("finish", resolve);
    ws.on("error", reject);
    writeXlsx(plan, ws, { estimatedRows: Infinity }).catch(reject);
  });

  const { stats, readings } = await dayStats(row.d.id, from, to);
  const alarmRows = await db
    .select({ chNo: alarms.chNo })
    .from(alarms)
    .where(and(eq(alarms.deviceId, row.d.id), gte(alarms.startedAt, from), lt(alarms.startedAt, to)));
  const perCh = new Map<number, number>();
  for (const a of alarmRows) if (a.chNo != null) perCh.set(a.chNo, (perCh.get(a.chNo) ?? 0) + 1);

  const mail = dailyReportEmail({
    deviceName: row.d.name,
    siteName: row.site.name,
    dateLabel: formatDate(from, tz),
    readingCount: readings,
    alarmCount: alarmRows.length,
    link: `${process.env.APP_URL ?? "http://localhost:3000"}/devices/${row.d.id}/trends`,
    rows: plan.channels.map((c) => {
      const s = stats.find((x) => x.ch === c.chNo);
      return {
        label: `CH${c.chNo} ${c.name}`,
        unit: c.unit,
        min: s?.min != null ? `${formatValue(s.min, c.decimals)} ${c.unit}` : "—",
        avg: s?.avg != null ? `${formatValue(s.avg, c.decimals)} ${c.unit}` : "—",
        max: s?.max != null ? `${formatValue(s.max, c.decimals)} ${c.unit}` : "—",
        alarms: perCh.get(c.chNo) ?? 0,
      };
    }),
  });

  const prefUsers = await db
    .select({ email: user.email })
    .from(notificationPrefs)
    .innerJoin(user, eq(user.id, notificationPrefs.userId))
    .innerJoin(memberships, and(eq(memberships.userId, user.id), eq(memberships.orgId, notificationPrefs.orgId)))
    .where(
      and(
        eq(notificationPrefs.orgId, row.d.orgId),
        eq(notificationPrefs.dailyReport, true),
        isNull(notificationPrefs.deviceId),
        isNull(memberships.disabledAt),
      ),
    );
  const to_ = [...new Set([...row.s.recipients, ...prefUsers.map((u) => u.email)].map((e) => e.toLowerCase()))];
  for (const email of to_) {
    await enqueueEmail({
      orgId: row.d.orgId,
      to: email,
      subject: mail.subject,
      html: mail.html,
      attachmentPath: file,
      attachmentName: fileName,
    });
  }
  return { recipients: to_.length, file };
}

/** Job tick: send reports whose local time has passed today and were not sent yet. */
export async function runDailyReports(now = new Date()): Promise<number> {
  const rows = await db
    .select({ s: reportSchedules, tz: sites.timezone })
    .from(reportSchedules)
    .innerJoin(devices, eq(devices.id, reportSchedules.deviceId))
    .innerJoin(sites, eq(sites.id, devices.siteId))
    .where(and(eq(reportSchedules.enabled, true), eq(devices.isActive, true)));
  let n = 0;
  for (const { s, tz } of rows) {
    const today = localDateISO(now, tz);
    if (s.lastSentOn === today) continue;
    const z = zonedParts(now, tz);
    const hhmm = `${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`;
    if (hhmm < s.timeLocal) continue;
    // Mark first so a slow report is never sent twice.
    const claimed = await db
      .update(reportSchedules)
      .set({ lastSentOn: today })
      .where(and(eq(reportSchedules.id, s.id), s.lastSentOn ? eq(reportSchedules.lastSentOn, s.lastSentOn) : isNull(reportSchedules.lastSentOn)))
      .returning({ id: reportSchedules.id });
    if (!claimed.length) continue;
    try {
      await sendDailyReport(s.id, addDaysISO(today, -1));
      n++;
    } catch (e) {
      console.error("[daily-report] failed", e);
    }
  }
  return n;
}
