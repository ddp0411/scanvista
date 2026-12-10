import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { smtpSettings } from "@/db/schema";
import { smtpBody } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { requireRole } from "@/server/authz";
import { encryptSecret } from "@/server/crypto";
import { handler, ok, parseBody } from "@/server/http";

export const dynamic = "force-dynamic";

function publicView(s: typeof smtpSettings.$inferSelect | undefined) {
  if (!s) return null;
  const { passwordEncrypted, ...rest } = s;
  return { ...rest, hasPassword: !!passwordEncrypted };
}

export const GET = handler(async (req: Request) => {
  const ctx = await requireRole("admin", req);
  const [s] = await db.select().from(smtpSettings).where(eq(smtpSettings.orgId, ctx.orgId)).limit(1);
  return ok({ smtp: publicView(s) });
});

export const PUT = handler(async (req: Request) => {
  const ctx = await requireRole("admin", req);
  const body = await parseBody(req, smtpBody);
  const [before] = await db.select().from(smtpSettings).where(eq(smtpSettings.orgId, ctx.orgId)).limit(1);
  const passwordEncrypted =
    body.password === undefined || body.password === null
      ? (before?.passwordEncrypted ?? null)
      : body.password === ""
        ? null
        : encryptSecret(body.password);
  const values = {
    host: body.host,
    port: body.port,
    secure: body.secure,
    username: body.username ?? null,
    fromAddress: body.fromAddress,
    passwordEncrypted,
  };
  const [s] = await db
    .insert(smtpSettings)
    .values({ orgId: ctx.orgId, ...values })
    .onConflictDoUpdate({ target: smtpSettings.orgId, set: values })
    .returning();
  const strip = (x: ReturnType<typeof publicView>) => x && { ...x, createdAt: undefined, updatedAt: undefined };
  await audit(ctx, "update", "smtp_settings", ctx.orgId, strip(publicView(before)), strip(publicView(s)));
  return ok({ smtp: publicView(s) });
});
