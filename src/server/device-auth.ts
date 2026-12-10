import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { deviceKeys, devices, sites } from "@/db/schema";
import { sha256 } from "./crypto";

export interface DeviceAuth {
  keyId: string;
  device: typeof devices.$inferSelect;
  siteTz: string;
  siteName: string;
}

const KEY_RE = /^sv_live_[A-Za-z0-9]{32}$/;
const lastUsedWrite = new Map<string, number>();

/** Verify "Authorization: Bearer sv_live_..." and return the device. Null if bad/revoked. */
export async function verifyDeviceKey(req: Request): Promise<DeviceAuth | null> {
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(h.trim());
  if (!m || !KEY_RE.test(m[1])) return null;
  const hash = sha256(m[1]);
  const [row] = await db
    .select({ keyId: deviceKeys.id, device: devices, siteTz: sites.timezone, siteName: sites.name })
    .from(deviceKeys)
    .innerJoin(devices, eq(devices.id, deviceKeys.deviceId))
    .innerJoin(sites, eq(sites.id, devices.siteId))
    .where(and(eq(deviceKeys.keyHash, hash), isNull(deviceKeys.revokedAt)))
    .limit(1);
  if (!row || !row.device.isActive) return null;
  // Write last_used_at at most once a minute per key.
  const now = Date.now();
  if ((lastUsedWrite.get(row.keyId) ?? 0) < now - 60_000) {
    lastUsedWrite.set(row.keyId, now);
    await db.update(deviceKeys).set({ lastUsedAt: new Date() }).where(eq(deviceKeys.id, row.keyId));
  }
  return row;
}

export function keyPrefixOf(key: string): string {
  return key.slice(0, 16); // "sv_live_" + first 8 random chars
}
