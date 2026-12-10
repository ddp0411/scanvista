import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { devices, sites } from "@/db/schema";
import { deviceBody } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { requireRole } from "@/server/authz";
import { ensureChannels } from "@/server/devices";
import { badRequest, handler, ok, parseBody } from "@/server/http";
import { listDevices } from "@/server/queries";

export const dynamic = "force-dynamic";

/** GET /api/v1/devices - devices with last reading + online status (viewer) */
export const GET = handler(async (req: Request) => {
  const ctx = await requireRole("viewer", req);
  return ok({ devices: await listDevices(ctx.orgId) });
});

/** POST /api/v1/devices - create device (admin) */
export const POST = handler(async (req: Request) => {
  const ctx = await requireRole("admin", req);
  const body = await parseBody(req, deviceBody);
  const [site] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.id, body.siteId), eq(sites.orgId, ctx.orgId)))
    .limit(1);
  if (!site) throw badRequest("Site not found");
  const [dev] = await db.insert(devices).values({ ...body, orgId: ctx.orgId }).returning();
  await ensureChannels(dev.id, dev.channelCount);
  await audit(ctx, "create", "device", dev.id, null, body);
  return ok({ device: dev }, { status: 201 });
});
