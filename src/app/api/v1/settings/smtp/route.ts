import { and, desc, eq, isNotNull, or, isNull, sql as dsql } from "drizzle-orm";
import { db } from "@/db/client";
import { emailOutbox, smtpSettings } from "@/db/schema";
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
  const orgMail = or(eq(emailOutbox.orgId, ctx.orgId), isNull(emailOutbox.orgId));
  const counts = await db
    .select({ status: emailOutbox.status, n: dsql<number>`count(*)::int` })
    .from(emailOutbox)
    .where(orgMail)
    .groupBy(emailOutbox.status);
  const [last] = await db
    .select({ lastError: emailOutbox.lastError, at: emailOutbox.nextAttemptAt })
    .from(emailOutbox)
    .where(and(orgMail, eq(emailOutbox.status, "queued"), isNotNull(emailOutbox.lastError)))
    .orderBy(desc(emailOutbox.createdAt))
    .limit(1);
  const n = (st: string) => counts.find((c) => c.status === st)?.n ?? 0;
  return ok({ smtp: publicView(s), queue: { queued: n("queued"), sent: n("sent"), failed: n("failed"), lastError: last?.lastError ?? null } });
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
