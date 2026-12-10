import { and, desc, eq, gte, isNotNull, isNull, lt, type SQL } from "drizzle-orm";
import { db } from "@/db/client";
import { alarms, channels, devices, sites, user } from "@/db/schema";
import { alarmsQuery } from "@/lib/schemas";
import { formatDateTime, formatDuration } from "@/lib/time";
import { requireRole } from "@/server/authz";
import { handler, ok, parseQuery } from "@/server/http";

export const dynamic = "force-dynamic";

/** GET /api/v1/alarms?device&ch&type&active&from&to&format=json|csv */
export const GET = handler(async (req: Request) => {
  const ctx = await requireRole("viewer", req);
  const q = parseQuery(req, alarmsQuery);
  const conds: (SQL | undefined)[] = [eq(alarms.orgId, ctx.orgId)];
  if (q.device) conds.push(eq(alarms.deviceId, q.device));
  if (q.ch) conds.push(eq(alarms.chNo, q.ch));
  if (q.type) conds.push(eq(alarms.type, q.type));
  if (q.active === "1" || q.active === "true") conds.push(isNull(alarms.endedAt));
  if (q.active === "0" || q.active === "false") conds.push(isNotNull(alarms.endedAt));
  if (q.from) conds.push(gte(alarms.startedAt, new Date(q.from)));
  if (q.to) conds.push(lt(alarms.startedAt, new Date(q.to)));
  const rows = await db
    .select({
      id: alarms.id,
      deviceId: alarms.deviceId,
      deviceName: devices.name,
      siteName: sites.name,
      timezone: sites.timezone,
      chNo: alarms.chNo,
      chName: channels.name,
      unit: channels.unit,
      type: alarms.type,
      startedAt: alarms.startedAt,
      endedAt: alarms.endedAt,
      peakValue: alarms.peakValue,
      lastValue: alarms.lastValue,
      limitValue: alarms.limitValue,
      faultCode: alarms.faultCode,
      acknowledgedAt: alarms.acknowledgedAt,
      acknowledgedBy: user.name,
      note: alarms.note,
    })
    .from(alarms)
    .innerJoin(devices, eq(devices.id, alarms.deviceId))
    .innerJoin(sites, eq(sites.id, devices.siteId))
    .leftJoin(channels, and(eq(channels.deviceId, alarms.deviceId), eq(channels.chNo, alarms.chNo)))
    .leftJoin(user, eq(user.id, alarms.acknowledgedBy))
    .where(and(...conds))
    .orderBy(desc(alarms.startedAt))
    .limit(q.limit);

  if (q.format === "csv") {
    const esc = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const head = ["Device", "Site", "Channel", "Type", "Fault", "Started", "Ended", "Duration", "Peak", "Limit", "Unit", "Acknowledged by", "Acknowledged at", "Note"];
    const lines = rows.map((r) =>
      [
        r.deviceName,
        r.siteName,
        r.chNo ? `CH${r.chNo} ${r.chName ?? ""}`.trim() : "",
        r.type,
        r.faultCode,
        formatDateTime(r.startedAt, r.timezone),
        r.endedAt ? formatDateTime(r.endedAt, r.timezone) : "active",
        formatDuration((r.endedAt ?? new Date()).getTime() - r.startedAt.getTime()),
        r.peakValue,
        r.limitValue,
        r.unit,
        r.acknowledgedBy,
        r.acknowledgedAt ? formatDateTime(r.acknowledgedAt, r.timezone) : "",
        r.note,
      ]
        .map(esc)
        .join(","),
    );
    return new Response("﻿" + [head.join(","), ...lines].join("\r\n") + "\r\n", {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="ScanVista_alarm_log.csv"`,
      },
    });
  }
  return ok({ alarms: rows });
});
