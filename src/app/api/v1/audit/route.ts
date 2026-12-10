import { and, desc, eq, gte, ilike, lt, type SQL } from "drizzle-orm";
import { db } from "@/db/client";
import { auditLog } from "@/db/schema";
import { auditQuery } from "@/lib/schemas";
import { requireRole } from "@/server/authz";
import { handler, ok, parseQuery } from "@/server/http";

export const dynamic = "force-dynamic";

/** GET /api/v1/audit?entity&user&from&to (admin) */
export const GET = handler(async (req: Request) => {
  const ctx = await requireRole("admin", req);
  const q = parseQuery(req, auditQuery);
  const conds: (SQL | undefined)[] = [eq(auditLog.orgId, ctx.orgId)];
  if (q.entity) conds.push(eq(auditLog.entity, q.entity));
  if (q.user) conds.push(ilike(auditLog.userEmail, `%${q.user.replace(/[%_]/g, "")}%`));
  if (q.from) conds.push(gte(auditLog.at, new Date(q.from)));
  if (q.to) conds.push(lt(auditLog.at, new Date(q.to)));
  const rows = await db.select().from(auditLog).where(and(...conds)).orderBy(desc(auditLog.at)).limit(q.limit);
  return ok({ entries: rows });
});
