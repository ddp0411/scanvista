import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { channels } from "@/db/schema";
import { channelsBody } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { deviceInOrg, requireRole } from "@/server/authz";
import { badRequest, handler, idParam, ok, parseBody, type IdCtx } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("viewer", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  const rows = await db.select().from(channels).where(eq(channels.deviceId, dev.id)).orderBy(asc(channels.chNo));
  return ok({ channels: rows.filter((r) => r.chNo <= dev.channelCount) });
});

/** PUT /api/v1/devices/:id/channels - save the whole channel table (admin) */
export const PUT = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("admin", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  const body = await parseBody(req, channelsBody);
  if (body.channels.some((ch) => ch.chNo > dev.channelCount)) throw badRequest(`This device has ${dev.channelCount} channels`);
  const before = await db.select().from(channels).where(eq(channels.deviceId, dev.id)).orderBy(asc(channels.chNo));
  const changes: { ch: number; before: unknown; after: unknown }[] = [];
  await db.transaction(async (tx) => {
    for (const ch of body.channels) {
      const old = before.find((b) => b.chNo === ch.chNo);
      const values = { ...ch, sortOrder: ch.sortOrder ?? ch.chNo };
      if (old) {
        const keys = ["name", "unit", "decimals", "enabled", "lowLimit", "highLimit", "hysteresis"] as const;
        const diff = keys.filter((k) => old[k] !== values[k]);
        if (!diff.length) continue;
        await tx.update(channels).set(values).where(and(eq(channels.deviceId, dev.id), eq(channels.chNo, ch.chNo)));
        changes.push({
          ch: ch.chNo,
          before: Object.fromEntries(diff.map((k) => [k, old[k]])),
          after: Object.fromEntries(diff.map((k) => [k, values[k]])),
        });
      } else {
        await tx.insert(channels).values({ ...values, deviceId: dev.id });
        changes.push({ ch: ch.chNo, before: null, after: values });
      }
    }
  });
  if (changes.length) {
    await audit(
      ctx,
      "update",
      "channels",
      dev.id,
      { device: dev.name, changes: changes.map((x) => ({ ch: x.ch, ...((x.before as object) ?? {}) })) },
      { device: dev.name, changes: changes.map((x) => ({ ch: x.ch, ...((x.after as object) ?? {}) })) },
    );
  }
  const rows = await db.select().from(channels).where(eq(channels.deviceId, dev.id)).orderBy(asc(channels.chNo));
  return ok({ channels: rows, changed: changes.length });
});
