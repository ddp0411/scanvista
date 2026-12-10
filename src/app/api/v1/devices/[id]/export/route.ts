import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { runs } from "@/db/schema";
import { exportQuery } from "@/lib/schemas";
import { deviceInOrg, requireRole } from "@/server/authz";
import { buildPlan, estimateRows, exportFileName, XLSX_MAX_ROWS } from "@/server/export/common";
import { csvStream } from "@/server/export/csv";
import { xlsxStream } from "@/server/export/xlsx";
import { badRequest, handler, idParam, notFound, ok, parseQuery, type IdCtx } from "@/server/http";

export const dynamic = "force-dynamic";

/** GET /api/v1/devices/:id/export?from&to&ch=&format=csv|xlsx&interval=raw|1m|5m|1h[&estimate=1][&run=] */
export const GET = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("viewer", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  const q = parseQuery(req, exportQuery);
  let from = new Date(q.from);
  let to = new Date(q.to);
  let runName: string | null = null;
  if (q.run) {
    const [run] = await db.select().from(runs).where(and(eq(runs.id, q.run), eq(runs.orgId, ctx.orgId), eq(runs.deviceId, dev.id))).limit(1);
    if (!run) throw notFound("Run not found");
    from = run.startedAt;
    to = run.endedAt ?? new Date();
    runName = run.name;
  }
  if (to <= from) throw badRequest("'to' must be after 'from'");
  const plan = await buildPlan({ orgId: ctx.orgId, deviceId: dev.id, from, to, chs: q.ch, interval: q.interval, runName });
  if (!plan) throw notFound();
  if (!plan.channels.length) throw badRequest("Pick at least one channel");
  const rows = await estimateRows(plan);
  if (q.estimate) return ok({ rows, xlsxLimit: XLSX_MAX_ROWS, tooManyForXlsx: rows > XLSX_MAX_ROWS });
  if (q.format === "xlsx" && rows > XLSX_MAX_ROWS) {
    throw badRequest(
      `${rows.toLocaleString("en-IN")} rows is more than Excel allows (1,048,576). Pick an averaging interval (1 min, 5 min or 1 h) or a shorter range.`,
      "too_many_rows",
    );
  }
  const name = exportFileName(plan, q.format);
  const headers = {
    "Content-Disposition": `attachment; filename="${name}"`,
    "Cache-Control": "no-store",
    "X-Row-Count": String(rows),
  };
  if (q.format === "csv") {
    return new Response(csvStream(plan), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
  }
  return new Response(xlsxStream(plan, rows), {
    headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  });
});
