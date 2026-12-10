import { deviceInOrg, requireRole } from "@/server/authz";
import { handler, idParam, ok, type IdCtx } from "@/server/http";
import { deviceLatest } from "@/server/queries";

export const dynamic = "force-dynamic";

/** GET /api/v1/devices/:id/latest - latest reading, channels, active alarms, 30-min sparkline */
export const GET = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("viewer", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  return ok(await deviceLatest(dev));
});
