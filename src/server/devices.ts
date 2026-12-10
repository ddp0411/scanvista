import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db/client";
import { channels } from "@/db/schema";

/** Make sure channel rows 1..count exist (keeps existing names). */
export async function ensureChannels(deviceId: string, count: number): Promise<void> {
  const rows = Array.from({ length: count }, (_, i) => ({
    deviceId,
    chNo: i + 1,
    name: `CH${String(i + 1).padStart(2, "0")}`,
    sortOrder: i + 1,
  }));
  await db.insert(channels).values(rows).onConflictDoNothing();
}

/** Disable channels above the device's channel count (e.g. 24 -> 16). */
export async function disableChannelsAbove(deviceId: string, count: number): Promise<void> {
  await db
    .update(channels)
    .set({ enabled: false })
    .where(and(eq(channels.deviceId, deviceId), gt(channels.chNo, count)));
}
