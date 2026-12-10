import { and, count, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { devices, sites } from "@/db/schema";
import { sitePatch } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { requireRole } from "@/server/authz";
import { badRequest, handler, idParam, notFound, ok, parseBody, type IdCtx } from "@/server/http";

export const dynamic = "force-dynamic";

async function load(orgId: string, id: string) {
  const [s] = await db.select().from(sites).where(and(eq(sites.id, id), eq(sites.orgId, orgId))).limit(1);
  if (!s) throw notFound("Site not found");
  return s;
}

export const PATCH = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("admin", req);
  const before = await load(ctx.orgId, await idParam(c));
  const body = await parseBody(req, sitePatch);
  const [s] = await db.update(sites).set(body).where(eq(sites.id, before.id)).returning();
  await audit(ctx, "update", "site", s.id, before, s);
  return ok({ site: s });
});

export const DELETE = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("admin", req);
  const s = await load(ctx.orgId, await idParam(c));
  const [{ n }] = await db.select({ n: count() }).from(devices).where(eq(devices.siteId, s.id));
  if (n > 0) throw badRequest("Move or delete the devices of this site first", "has_devices");
  await db.delete(sites).where(eq(sites.id, s.id));
  await audit(ctx, "delete", "site", s.id, s, null);
  return ok({ deleted: true });
});
