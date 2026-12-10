import { verifyDeviceKey } from "@/server/device-auth";
import { handler, errorJson, ok } from "@/server/http";
import { ingest, readBody } from "@/server/ingest";
import { rateLimit } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

/** POST /api/v1/ingest - logger uploads (schema 1 batches or legacy single reading). */
export const POST = handler(async (req: Request) => {
  const dev = await verifyDeviceKey(req);
  if (!dev) return errorJson(401, "invalid_key", "API key missing, wrong or revoked");
  const rl = rateLimit(`ingest:${dev.keyId}`, Number(process.env.INGEST_RATE_PER_MIN ?? 60));
  if (!rl.ok) {
    return errorJson(429, "rate_limited", "Too many requests; slow down", { "Retry-After": String(rl.retryAfter) });
  }
  const json = await readBody(req);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? req.headers.get("x-real-ip");
  const res = await ingest(dev, json, { ip });
  return ok(res);
});
