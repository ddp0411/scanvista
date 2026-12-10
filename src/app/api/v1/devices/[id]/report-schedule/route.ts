import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { reportSchedules } from "@/db/schema";
import { reportScheduleBody } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { deviceInOrg, requireRole } from "@/server/authz";
import { handler, idParam, ok, parseBody, type IdCtx } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("viewer", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  const [s] = await db.select().from(reportSchedules).where(eq(reportSchedules.deviceId, dev.id)).limit(1);
  return ok({ schedule: s ?? { deviceId: dev.id, timeLocal: "08:00", recipients: [], enabled: false, lastSentOn: null } });
});

/** PUT /api/v1/devices/:id/report-schedule (admin) */
export const PUT = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("admin", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  const body = await parseBody(req, reportScheduleBody);
  const [before] = await db.select().from(reportSchedules).where(eq(reportSchedules.deviceId, dev.id)).limit(1);
  const [s] = await db
    .insert(reportSchedules)
    .values({ orgId: ctx.orgId, deviceId: dev.id, ...body })
    .onConflictDoUpdate({ target: reportSchedules.deviceId, set: body })
    .returning();
  await audit(ctx, "update", "report_schedule", s.id, before ?? null, { device: dev.name, ...body });
  return ok({ schedule: s });
});
