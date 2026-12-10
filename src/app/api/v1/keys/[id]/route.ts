import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { deviceKeys, devices } from "@/db/schema";
import { audit } from "@/server/audit";
import { requireRole } from "@/server/authz";
import { handler, idParam, notFound, ok, type IdCtx } from "@/server/http";

export const dynamic = "force-dynamic";

/** DELETE /api/v1/keys/:id - revoke (admin) */
export const DELETE = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("admin", req);
  const id = await idParam(c);
  const [k] = await db
    .select({ id: deviceKeys.id, prefix: deviceKeys.keyPrefix, device: devices.name })
    .from(deviceKeys)
    .innerJoin(devices, eq(devices.id, deviceKeys.deviceId))
    .where(and(eq(deviceKeys.id, id), eq(devices.orgId, ctx.orgId)))
    .limit(1);
  if (!k) throw notFound("Key not found");
  await db.update(deviceKeys).set({ revokedAt: new Date() }).where(and(eq(deviceKeys.id, id), isNull(deviceKeys.revokedAt)));
  await audit(ctx, "revoke", "device_key", id, { device: k.device, prefix: k.prefix }, null);
  return ok({ revoked: true });
});
