import { asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { sites } from "@/db/schema";
import { siteBody } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { requireRole } from "@/server/authz";
import { handler, ok, parseBody } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handler(async (req: Request) => {
  const ctx = await requireRole("viewer", req);
  return ok({ sites: await db.select().from(sites).where(eq(sites.orgId, ctx.orgId)).orderBy(asc(sites.name)) });
});

export const POST = handler(async (req: Request) => {
  const ctx = await requireRole("admin", req);
  const body = await parseBody(req, siteBody);
  const [s] = await db.insert(sites).values({ ...body, orgId: ctx.orgId }).returning();
  await audit(ctx, "create", "site", s.id, null, body);
  return ok({ site: s }, { status: 201 });
});
