import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { deviceKeys } from "@/db/schema";
import { keyBody } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { deviceInOrg, requireRole } from "@/server/authz";
import { newDeviceKey, sha256 } from "@/server/crypto";
import { keyPrefixOf } from "@/server/device-auth";
import { handler, idParam, ok, parseBody, type IdCtx } from "@/server/http";

export const dynamic = "force-dynamic";

const publicCols = {
  id: deviceKeys.id,
  keyPrefix: deviceKeys.keyPrefix,
  label: deviceKeys.label,
  createdAt: deviceKeys.createdAt,
  lastUsedAt: deviceKeys.lastUsedAt,
  revokedAt: deviceKeys.revokedAt,
};

export const GET = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("admin", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  const keys = await db.select(publicCols).from(deviceKeys).where(eq(deviceKeys.deviceId, dev.id)).orderBy(desc(deviceKeys.createdAt));
  return ok({ keys });
});

/** POST /api/v1/devices/:id/keys - create key; the full key is returned ONCE. */
export const POST = handler(async (req: Request, c: IdCtx) => {
  const ctx = await requireRole("admin", req);
  const dev = await deviceInOrg(ctx, await idParam(c));
  const body = await parseBody(req, keyBody);
  const key = newDeviceKey();
  const [row] = await db
    .insert(deviceKeys)
    .values({ deviceId: dev.id, keyPrefix: keyPrefixOf(key), keyHash: sha256(key), label: body.label ?? null, createdBy: ctx.userId })
    .returning(publicCols);
  await audit(ctx, "create", "device_key", row.id, null, { device: dev.name, prefix: row.keyPrefix, label: row.label });
  return ok({ key, ...row }, { status: 201 });
});
