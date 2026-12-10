import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { alarms } from "@/db/schema";
import { ackBody } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { requireRole } from "@/server/authz";
import { handler, idParam, notFound, ok, parseBody, type IdCtx } from "@/server/http";

export const dynamic = "force-dynamic";

/** POST /api/v1/alarms/:id/ack {note?} (operator) */
export const POST = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("operator", req);
  const id = await idParam(c);
  const body = await parseBody(req, ackBody);
  const [a] = await db
    .update(alarms)
    .set({ acknowledgedBy: ctx.userId, acknowledgedAt: new Date(), note: body.note ?? null })
    .where(and(eq(alarms.id, id), eq(alarms.orgId, ctx.orgId)))
    .returning();
  if (!a) throw notFound("Alarm not found");
  await audit(ctx, "acknowledge", "alarm", id, null, { type: a.type, ch: a.chNo, note: a.note });
  return ok({ alarm: a });
});
