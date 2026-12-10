import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db/client";
import { devices, runs, user } from "@/db/schema";
import { runsQuery } from "@/lib/schemas";
import { requireRole } from "@/server/authz";
import { handler, ok, parseQuery } from "@/server/http";

export const dynamic = "force-dynamic";

/** GET /api/v1/runs?device&active */
export const GET = handler(async (req: Request) => {
  const ctx = await requireRole("viewer", req);
  const q = parseQuery(req, runsQuery);
  const ender = alias(user, "ender");
  const conds = [eq(runs.orgId, ctx.orgId)];
  if (q.device) conds.push(eq(runs.deviceId, q.device));
  if (q.active === "1" || q.active === "true") conds.push(isNull(runs.endedAt));
  if (q.active === "0" || q.active === "false") conds.push(isNotNull(runs.endedAt));
  const rows = await db
    .select({
      id: runs.id,
      name: runs.name,
      notes: runs.notes,
      startedAt: runs.startedAt,
      endedAt: runs.endedAt,
      deviceId: runs.deviceId,
      deviceName: devices.name,
      startedBy: user.name,
      endedBy: ender.name,
    })
    .from(runs)
    .innerJoin(devices, eq(devices.id, runs.deviceId))
    .leftJoin(user, eq(user.id, runs.startedBy))
    .leftJoin(ender, eq(ender.id, runs.endedBy))
    .where(and(...conds))
    .orderBy(desc(runs.startedAt))
    .limit(500);
  return ok({ runs: rows });
});
