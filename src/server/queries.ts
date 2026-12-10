/** Read models for the dashboard (org-scoped). */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db, sql } from "@/db/client";
import { alarms, channels, devices, runs, sites } from "@/db/schema";
import { STATUS } from "@/lib/status";

export function offlineAfterMs(intervalS: number): number {
  return (3 * intervalS + 60) * 1000;
}

export function isOnline(lastSeenAt: Date | null, intervalS: number, now = Date.now()): boolean {
  return !!lastSeenAt && now - lastSeenAt.getTime() <= offlineAfterMs(intervalS);
}

export interface LatestRow {
  device_id: string;
  ts: Date;
  ambient: number | null;
  vals: (number | null)[];
  status: number[];
}

async function latestRows(deviceIds: string[]): Promise<Map<string, LatestRow>> {
  if (!deviceIds.length) return new Map();
  const rows = await sql<LatestRow[]>`
    select r.device_id, r.ts, r.ambient, r.vals, r.status
    from devices d
    join readings r on r.device_id = d.id and r.ts = d.last_reading_at
    where d.id = any(${deviceIds}::uuid[])`;
  return new Map(rows.map((r) => [r.device_id, r]));
}

export async function listDevices(orgId: string) {
  const devs = await db
    .select({ d: devices, siteName: sites.name, siteTz: sites.timezone })
    .from(devices)
    .innerJoin(sites, eq(sites.id, devices.siteId))
    .where(eq(devices.orgId, orgId))
    .orderBy(asc(sites.name), asc(devices.name));
  const ids = devs.map((x) => x.d.id);
  const [latest, chRows, alarmRows, runRows] = await Promise.all([
    latestRows(ids),
    ids.length ? db.select().from(channels).where(inArray(channels.deviceId, ids)) : Promise.resolve([]),
    ids.length
      ? db
          .select({ deviceId: alarms.deviceId, type: alarms.type })
          .from(alarms)
          .where(and(inArray(alarms.deviceId, ids), isNull(alarms.endedAt)))
      : Promise.resolve([]),
    ids.length
      ? db
          .select({ deviceId: runs.deviceId, id: runs.id, name: runs.name, startedAt: runs.startedAt })
          .from(runs)
          .where(and(inArray(runs.deviceId, ids), isNull(runs.endedAt)))
      : Promise.resolve([]),
  ]);
  const now = Date.now();
  return devs.map(({ d, siteName, siteTz }) => {
    const r = latest.get(d.id);
    const enabled = chRows.filter((c) => c.deviceId === d.id && c.enabled && c.chNo <= d.channelCount);
    let min: number | null = null;
    let max: number | null = null;
    let faults = 0;
    if (r) {
      for (const c of enabled) {
        const code = r.status[c.chNo - 1];
        const v = r.vals[c.chNo - 1];
        if (code === STATUS.OK && v != null) {
          min = min == null ? v : Math.min(min, v);
          max = max == null ? v : Math.max(max, v);
        } else if (code !== STATUS.DISABLED) faults++;
      }
    }
    const devAlarms = alarmRows.filter((a) => a.deviceId === d.id);
    return {
      id: d.id,
      name: d.name,
      model: d.model,
      siteId: d.siteId,
      siteName,
      timezone: siteTz,
      channelCount: d.channelCount,
      intervalS: d.intervalS,
      isActive: d.isActive,
      serialNo: d.serialNo,
      slaveId: d.slaveId,
      firmwareNote: d.firmwareNote,
      loggerVersion: d.loggerVersion,
      loggerHostname: d.loggerHostname,
      lastIp: d.lastIp,
      lastSeenAt: d.lastSeenAt,
      lastReadingAt: d.lastReadingAt,
      online: isOnline(d.lastSeenAt, d.intervalS, now),
      activeAlarms: devAlarms.length,
      offlineAlarm: devAlarms.some((a) => a.type === "OFFLINE"),
      enabledChannels: enabled.length,
      faults,
      min,
      max,
      ambient: r?.ambient ?? null,
      activeRun: runRows.find((x) => x.deviceId === d.id) ?? null,
    };
  });
}

export type DeviceListItem = Awaited<ReturnType<typeof listDevices>>[number];

export async function deviceLatest(device: typeof devices.$inferSelect) {
  const [site] = await db.select().from(sites).where(eq(sites.id, device.siteId)).limit(1);
  const [chRows, latest, active, spark, run] = await Promise.all([
    db.select().from(channels).where(eq(channels.deviceId, device.id)).orderBy(asc(channels.chNo)),
    latestRows([device.id]),
    db
      .select()
      .from(alarms)
      .where(and(eq(alarms.deviceId, device.id), isNull(alarms.endedAt)))
      .orderBy(asc(alarms.startedAt)),
    sql<{ bucket: Date; vavg: (number | null)[] }[]>`
      select bucket, vavg from readings_1m
      where device_id = ${device.id}::uuid and bucket >= now() - interval '30 minutes'
      order by bucket`,
    db
      .select()
      .from(runs)
      .where(and(eq(runs.deviceId, device.id), isNull(runs.endedAt)))
      .limit(1),
  ]);
  const r = latest.get(device.id) ?? null;
  return {
    serverTime: new Date().toISOString(),
    device: {
      id: device.id,
      name: device.name,
      model: device.model,
      channelCount: device.channelCount,
      intervalS: device.intervalS,
      lastSeenAt: device.lastSeenAt,
      lastReadingAt: device.lastReadingAt,
      online: isOnline(device.lastSeenAt, device.intervalS),
      siteName: site?.name ?? "",
      timezone: site?.timezone ?? "Asia/Kolkata",
    },
    channels: chRows
      .filter((c) => c.chNo <= device.channelCount)
      .map((c) => ({
        chNo: c.chNo,
        name: c.name,
        unit: c.unit,
        decimals: c.decimals,
        enabled: c.enabled,
        lowLimit: c.lowLimit,
        highLimit: c.highLimit,
        hysteresis: c.hysteresis,
      })),
    reading: r ? { ts: r.ts, ambient: r.ambient, vals: r.vals, status: r.status } : null,
    alarms: active,
    spark: {
      ts: spark.map((s) => new Date(s.bucket).getTime()),
      vals: Array.from({ length: device.channelCount }, (_, i) => spark.map((s) => s.vavg[i] ?? null)),
    },
    activeRun: run[0] ?? null,
  };
}

export type DeviceLatest = Awaited<ReturnType<typeof deviceLatest>>;
