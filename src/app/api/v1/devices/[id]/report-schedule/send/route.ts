import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { reportSchedules, sites } from "@/db/schema";
import { addDaysISO, localDateISO } from "@/lib/time";
import { deviceInOrg, requireRole } from "@/server/authz";
import { badRequest, handler, idParam, ok, parseBody, type IdCtx } from "@/server/http";
import { sendDailyReport } from "@/server/jobs/daily-report";

export const dynamic = "force-dynamic";

const body = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

/** POST /api/v1/devices/:id/report-schedule/send - send a report now (default: yesterday) */
export const POST = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("admin", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  const b = await parseBody(req, body);
  const [s] = await db.select().from(reportSchedules).where(eq(reportSchedules.deviceId, dev.id)).limit(1);
  if (!s) throw badRequest("Save the report schedule first");
  const [site] = await db.select().from(sites).where(eq(sites.id, dev.siteId)).limit(1);
  const date = b.date ?? addDaysISO(localDateISO(new Date(), site.timezone), -1);
  const res = await sendDailyReport(s.id, date);
  return ok({ date, recipients: res.recipients });
});
