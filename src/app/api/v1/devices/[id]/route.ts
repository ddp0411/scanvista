import { and, eq } from "drizzle-orm";
import { db, sql } from "@/db/client";
import { devices, sites } from "@/db/schema";
import { devicePatch } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { deviceInOrg, requireRole } from "@/server/authz";
import { disableChannelsAbove, ensureChannels } from "@/server/devices";
import { badRequest, handler, idParam, ok, parseBody, type IdCtx } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("viewer", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  return ok({ device: dev });
});

/** PATCH /api/v1/devices/:id (admin) */
export const PATCH = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("admin", req);
  const before = await deviceInOrg(ctx, await idParam(c));
  const body = await parseBody(req, devicePatch);
  if (body.siteId) {
    const [s] = await db.select().from(sites).where(and(eq(sites.id, body.siteId), eq(sites.orgId, ctx.orgId))).limit(1);
    if (!s) throw badRequest("Site not found");
  }
  const [dev] = await db.update(devices).set(body).where(eq(devices.id, before.id)).returning();
  if (body.channelCount && body.channelCount !== before.channelCount) {
    await ensureChannels(dev.id, dev.channelCount);
    await disableChannelsAbove(dev.id, dev.channelCount);
  }
  await audit(ctx, "update", "device", dev.id, before, dev);
  return ok({ device: dev });
});

/** DELETE /api/v1/devices/:id (admin) - only when it has no readings; otherwise deactivate. */
export const DELETE = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("admin", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from (select 1 from readings where device_id = ${dev.id}::uuid limit 1) x`;
  if (n > 0) throw badRequest("This device has stored readings. Deactivate it instead (edit > Active off).", "has_data");
  await db.delete(devices).where(eq(devices.id, dev.id));
  await audit(ctx, "delete", "device", dev.id, dev, null);
  return ok({ deleted: true });
});
