import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { runs } from "@/db/schema";
import { runPatchBody } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { requireRole } from "@/server/authz";
import { handler, idParam, notFound, ok, parseBody, type IdCtx } from "@/server/http";

export const dynamic = "force-dynamic";

/** PATCH /api/v1/runs/:id - {action:"stop"} or rename/notes (operator) */
export const PATCH = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("operator", req);
  const id = await idParam(c);
  const body = await parseBody(req, runPatchBody);
  const [before] = await db.select().from(runs).where(and(eq(runs.id, id), eq(runs.orgId, ctx.orgId))).limit(1);
  if (!before) throw notFound("Run not found");
  const set: Partial<typeof runs.$inferInsert> = {};
  if (body.name) set.name = body.name;
  if (body.notes !== undefined) set.notes = body.notes;
  if (body.action === "stop" && !before.endedAt) {
    set.endedAt = new Date();
    set.endedBy = ctx.userId;
  }
  if (!Object.keys(set).length) return ok({ run: before });
  const [run] = await db
    .update(runs)
    .set(set)
    .where(and(eq(runs.id, id), body.action === "stop" ? isNull(runs.endedAt) : undefined))
    .returning();
  await audit(ctx, body.action === "stop" ? "stop" : "update", "run", id, { name: before.name, endedAt: before.endedAt }, { name: run?.name, endedAt: run?.endedAt });
  return ok({ run: run ?? before });
});
