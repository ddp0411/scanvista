import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { organizations } from "@/db/schema";
import { orgBody } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { requireRole } from "@/server/authz";
import { handler, ok, parseBody } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handler(async (req: Request) => {
  const ctx = await requireRole("viewer", req);
  const [o] = await db.select().from(organizations).where(eq(organizations.id, ctx.orgId)).limit(1);
  return ok({ org: o });
});

export const PUT = handler(async (req: Request) => {
  const ctx = await requireRole("admin", req);
  const body = await parseBody(req, orgBody);
  const [before] = await db.select().from(organizations).where(eq(organizations.id, ctx.orgId)).limit(1);
  const [o] = await db.update(organizations).set(body).where(eq(organizations.id, ctx.orgId)).returning();
  const view = (x: typeof o) => ({ name: x.name, timezone: x.timezone, logo: x.logoDataUrl ? "set" : "none" });
  await audit(ctx, "update", "organization", ctx.orgId, view(before), view(o));
  return ok({ org: o });
});
