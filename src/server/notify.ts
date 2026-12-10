/** Alarm email notifications (open + close) with per-user prefs and 15-min suppression. */
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { alarms, channels, devices, memberships, notificationPrefs, sites, user } from "@/db/schema";
import { channelLabel } from "@/lib/status";
import { formatDateTime, formatDuration } from "@/lib/time";
import { enqueueEmail } from "./email/outbox";
import { alarmEmail } from "./email/templates";

export const SUPPRESS_MINUTES = 15;

/** Users of the org who want alarm emails for this device. Default (no pref row) = yes. */
export async function alarmRecipients(orgId: string, deviceId: string): Promise<{ email: string; userId: string }[]> {
  const members = await db
    .select({ userId: user.id, email: user.email })
    .from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId))
    .where(and(eq(memberships.orgId, orgId), isNull(memberships.disabledAt)));
  const prefs = await db.select().from(notificationPrefs).where(eq(notificationPrefs.orgId, orgId));
  return members.filter((m) => {
    const own = prefs.filter((p) => p.userId === m.userId);
    const dev = own.find((p) => p.deviceId === deviceId);
    const global = own.find((p) => p.deviceId == null);
    return (dev ?? global)?.alarmEmail ?? true;
  });
}

export async function notifyAlarm(alarmId: string, event: "open" | "close"): Promise<number> {
  const [row] = await db
    .select({ alarm: alarms, device: devices, site: sites })
    .from(alarms)
    .innerJoin(devices, eq(devices.id, alarms.deviceId))
    .innerJoin(sites, eq(sites.id, devices.siteId))
    .where(eq(alarms.id, alarmId))
    .limit(1);
  if (!row) return 0;
  const { alarm, device, site } = row;
  let chLabel: string | null = null;
  let unit = "";
  if (alarm.chNo != null) {
    const [c] = await db
      .select()
      .from(channels)
      .where(and(eq(channels.deviceId, device.id), eq(channels.chNo, alarm.chNo)))
      .limit(1);
    chLabel = channelLabel(alarm.chNo, c?.name);
    unit = c?.unit ?? "";
  }
  const tz = site.timezone;
  const appUrl = process.env.APP_URL ?? "http://localhost:3000";
  const mail = alarmEmail({
    open: event === "open",
    type: alarm.type,
    deviceName: device.name,
    siteName: site.name,
    channelLabel: chLabel,
    value: alarm.lastValue,
    limit: alarm.limitValue,
    peak: alarm.peakValue,
    faultCode: alarm.faultCode,
    unit,
    startedAt: formatDateTime(alarm.startedAt, tz),
    endedAt: alarm.endedAt ? formatDateTime(alarm.endedAt, tz) : null,
    duration: alarm.endedAt ? formatDuration(alarm.endedAt.getTime() - alarm.startedAt.getTime()) : null,
    link: `${appUrl}/alarms?device=${device.id}`,
  });
  const recipients = await alarmRecipients(device.orgId, device.id);
  let n = 0;
  for (const r of recipients) {
    const queued = await enqueueEmail({
      orgId: device.orgId,
      to: r.email,
      subject: mail.subject,
      html: mail.html,
      dedupeKey: `alarm:${device.id}:${alarm.chNo ?? 0}:${alarm.type}:${event}:${r.email}`,
      suppressMinutes: SUPPRESS_MINUTES,
    });
    if (queued) n++;
  }
  return n;
}
