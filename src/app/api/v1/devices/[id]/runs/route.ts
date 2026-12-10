import { runs } from "@/db/schema";
import { db } from "@/db/client";
import { runStartBody } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { deviceInOrg, requireRole } from "@/server/authz";
import { conflict, handler, idParam, ok, parseBody, type IdCtx } from "@/server/http";

export const dynamic = "force-dynamic";

/** POST /api/v1/devices/:id/runs - start a named run (operator) */
export const POST = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("operator", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  const body = await parseBody(req, runStartBody);
  const [run] = await db
    .insert(runs)
    .values({ orgId: ctx.orgId, deviceId: dev.id, name: body.name, notes: body.notes ?? null, startedBy: ctx.userId })
    .onConflictDoNothing()
    .returning();
  if (!run) throw conflict("A run is already active on this device. Stop it first.");
  await audit(ctx, "start", "run", run.id, null, { device: dev.name, name: run.name });
  return ok({ run }, { status: 201 });
});
