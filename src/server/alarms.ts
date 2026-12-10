/**
 * Alarm engine (spec section 7).
 * - HIGH: value > high -> open; close when value < high - hysteresis
 * - LOW:  value < low  -> open; close when value > low + hysteresis
 * - FAULT: status not OK / not DISABLED -> open; close when status is OK again
 * - OFFLINE: device silent for 3 x interval + 60 s (job), closed on next upload
 * Evaluated for the newest reading of each device on ingest.
 */
import { and, asc, eq, isNull, isNotNull, sql as dsql } from "drizzle-orm";
import { db } from "@/db/client";
import { alarms, channels, devices, type AlarmType } from "@/db/schema";
import { STATUS, isFault, statusLabel } from "@/lib/status";
import type { NormalReading } from "./ingest";
import { notifyAlarm } from "./notify";

export interface ChannelCfg {
  chNo: number;
  enabled: boolean;
  lowLimit: number | null;
  highLimit: number | null;
  hysteresis: number;
}

export interface OpenAlarm {
  id: string;
  chNo: number | null;
  type: AlarmType;
  peakValue: number | null;
  faultCode: string | null;
}

export type AlarmAction =
  | { kind: "open"; chNo: number; type: AlarmType; value: number | null; limit: number | null; faultCode: string | null }
  | { kind: "update"; id: string; peak: number | null; value: number | null; faultCode?: string | null }
  | { kind: "close"; id: string; value: number | null };

/** Pure: decide what to open / update / close for one reading. */
export function planAlarms(
  reading: Pick<NormalReading, "vals" | "status">,
  cfgs: ChannelCfg[],
  open: OpenAlarm[],
  channelCount: number,
): AlarmAction[] {
  const actions: AlarmAction[] = [];
  const byCh = new Map<number, ChannelCfg>(cfgs.map((c) => [c.chNo, c]));
  const openFor = (ch: number, type: AlarmType) => open.find((a) => a.chNo === ch && a.type === type);

  for (let ch = 1; ch <= 24; ch++) {
    const cfg = byCh.get(ch);
    const code = reading.status[ch - 1] ?? STATUS.DISABLED;
    const v = reading.vals[ch - 1] ?? null;
    const active = cfg && cfg.enabled && ch <= channelCount && code !== STATUS.DISABLED;

    if (!active) {
      for (const a of open.filter((x) => x.chNo === ch)) actions.push({ kind: "close", id: a.id, value: v });
      continue;
    }

    // FAULT
    const f = openFor(ch, "FAULT");
    if (isFault(code)) {
      const label = statusLabel(code);
      if (!f) actions.push({ kind: "open", chNo: ch, type: "FAULT", value: null, limit: null, faultCode: label });
      else if (f.faultCode !== label) actions.push({ kind: "update", id: f.id, peak: null, value: null, faultCode: label });
    } else if (f && code === STATUS.OK) {
      actions.push({ kind: "close", id: f.id, value: v });
    }

    if (v == null) continue; // no value (fault): leave HIGH/LOW as they are

    // HIGH
    const h = openFor(ch, "HIGH");
    if (cfg.highLimit == null) {
      if (h) actions.push({ kind: "close", id: h.id, value: v });
    } else if (h) {
      if (v < cfg.highLimit - cfg.hysteresis) actions.push({ kind: "close", id: h.id, value: v });
      else actions.push({ kind: "update", id: h.id, peak: Math.max(h.peakValue ?? v, v), value: v });
    } else if (v > cfg.highLimit) {
      actions.push({ kind: "open", chNo: ch, type: "HIGH", value: v, limit: cfg.highLimit, faultCode: null });
    }

    // LOW
    const l = openFor(ch, "LOW");
    if (cfg.lowLimit == null) {
      if (l) actions.push({ kind: "close", id: l.id, value: v });
    } else if (l) {
      if (v > cfg.lowLimit + cfg.hysteresis) actions.push({ kind: "close", id: l.id, value: v });
      else actions.push({ kind: "update", id: l.id, peak: Math.min(l.peakValue ?? v, v), value: v });
    } else if (v < cfg.lowLimit) {
      actions.push({ kind: "open", chNo: ch, type: "LOW", value: v, limit: cfg.lowLimit, faultCode: null });
    }
  }
  return actions;
}

type DeviceRow = typeof devices.$inferSelect;

export async function evaluateAndApplyAlarms(device: DeviceRow, reading: NormalReading): Promise<void> {
  const events: { id: string; event: "open" | "close" }[] = [];
  await db.transaction(async (tx) => {
    await tx.execute(dsql`select pg_advisory_xact_lock(hashtext(${device.id}))`);
    const cfgs = await tx
      .select({
        chNo: channels.chNo,
        enabled: channels.enabled,
        lowLimit: channels.lowLimit,
        highLimit: channels.highLimit,
        hysteresis: channels.hysteresis,
      })
      .from(channels)
      .where(eq(channels.deviceId, device.id));
    const open = await tx
      .select({ id: alarms.id, chNo: alarms.chNo, type: alarms.type, peakValue: alarms.peakValue, faultCode: alarms.faultCode })
      .from(alarms)
      .where(and(eq(alarms.deviceId, device.id), isNull(alarms.endedAt), isNotNull(alarms.chNo)));

    const actions = planAlarms(reading, cfgs, open, device.channelCount);
    for (const a of actions) {
      if (a.kind === "open") {
        const [row] = await tx
          .insert(alarms)
          .values({
            orgId: device.orgId,
            deviceId: device.id,
            chNo: a.chNo,
            type: a.type,
            startedAt: reading.ts,
            peakValue: a.value,
            lastValue: a.value,
            limitValue: a.limit,
            faultCode: a.faultCode,
          })
          .onConflictDoNothing()
          .returning({ id: alarms.id });
        if (row) events.push({ id: row.id, event: "open" });
      } else if (a.kind === "update") {
        await tx
          .update(alarms)
          .set({
            peakValue: a.peak ?? undefined,
            lastValue: a.value ?? undefined,
            ...(a.faultCode !== undefined ? { faultCode: a.faultCode } : {}),
          })
          .where(eq(alarms.id, a.id));
      } else {
        await tx
          .update(alarms)
          .set({ endedAt: reading.ts, lastValue: a.value ?? undefined })
          .where(and(eq(alarms.id, a.id), isNull(alarms.endedAt)));
        events.push({ id: a.id, event: "close" });
      }
    }
  });
  for (const e of events) await notifyAlarm(e.id, e.event).catch((err) => console.error("[alarms] notify failed", err));
}

/** Close an open OFFLINE alarm when the device talks again. */
export async function closeOfflineAlarm(deviceId: string): Promise<void> {
  const closed = await db
    .update(alarms)
    .set({ endedAt: new Date() })
    .where(and(eq(alarms.deviceId, deviceId), eq(alarms.type, "OFFLINE"), isNull(alarms.endedAt)))
    .returning({ id: alarms.id });
  for (const c of closed) await notifyAlarm(c.id, "close").catch(() => {});
}

/** Job: open OFFLINE alarms for silent devices. Returns number opened. */
export async function checkOfflineDevices(): Promise<number> {
  const silent = await db
    .select({ id: devices.id, orgId: devices.orgId, lastSeenAt: devices.lastSeenAt })
    .from(devices)
    .where(
      and(
        eq(devices.isActive, true),
        isNotNull(devices.lastSeenAt),
        dsql`${devices.lastSeenAt} < now() - make_interval(secs => 3 * ${devices.intervalS} + 60)`,
        dsql`not exists (select 1 from alarms a where a.device_id = ${devices.id} and a.type = 'OFFLINE' and a.ended_at is null)`,
      ),
    )
    .orderBy(asc(devices.name));
  let n = 0;
  for (const d of silent) {
    const [row] = await db
      .insert(alarms)
      .values({ orgId: d.orgId, deviceId: d.id, chNo: null, type: "OFFLINE", startedAt: d.lastSeenAt ?? new Date() })
      .onConflictDoNothing()
      .returning({ id: alarms.id });
    if (row) {
      n++;
      await notifyAlarm(row.id, "open").catch((e) => console.error("[offline] notify failed", e));
    }
  }
  return n;
}
