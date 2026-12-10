import { asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { channels, devices } from "@/db/schema";
import { verifyDeviceKey } from "@/server/device-auth";
import { errorJson, handler, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** GET /api/v1/device/config - the logger pulls channel names/units/decimals/enabled. */
export const GET = handler(async (req: Request) => {
  const dev = await verifyDeviceKey(req);
  if (!dev) return errorJson(401, "invalid_key", "API key missing, wrong or revoked");
  const rows = await db.select().from(channels).where(eq(channels.deviceId, dev.device.id)).orderBy(asc(channels.chNo));
  await db.update(devices).set({ lastSeenAt: new Date() }).where(eq(devices.id, dev.device.id));
  return ok({
    device_name: dev.device.name,
    site_name: dev.siteName,
    timezone: dev.siteTz,
    channel_count: dev.device.channelCount,
    interval_s: dev.device.intervalS,
    channels: rows
      .filter((c) => c.chNo <= dev.device.channelCount)
      .map((c) => ({ ch: c.chNo, name: c.name, unit: c.unit, decimals: c.decimals, enabled: c.enabled })),
  });
});
