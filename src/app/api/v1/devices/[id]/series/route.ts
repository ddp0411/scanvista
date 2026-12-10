import { seriesQuery } from "@/lib/schemas";
import { deviceInOrg, requireRole } from "@/server/authz";
import { badRequest, handler, idParam, ok, parseQuery, type IdCtx } from "@/server/http";
import { getSeries } from "@/server/series";

export const dynamic = "force-dynamic";

/** GET /api/v1/devices/:id/series?from&to&ch=1,2&bucket=auto */
export const GET = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("viewer", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  const q = parseQuery(req, seriesQuery);
  const from = new Date(q.from);
  const to = new Date(q.to);
  if (to <= from) throw badRequest("'to' must be after 'from'");
  if (to.getTime() - from.getTime() > 400 * 86400_000) throw badRequest("Range too long (max 400 days)");
  const chs = q.ch ?? Array.from({ length: dev.channelCount }, (_, i) => i + 1);
  const res = await getSeries({ deviceId: dev.id, from, to, chs, bucket: q.bucket, intervalS: dev.intervalS });
  return ok(res);
});
