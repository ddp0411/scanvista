import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { smtpSettings } from "@/db/schema";
import { smtpTestBody } from "@/lib/schemas";
import { requireRole } from "@/server/authz";
import { enqueueEmail } from "@/server/email/outbox";
import { transportFor } from "@/server/email/send";
import { testEmail } from "@/server/email/templates";
import { badRequest, handler, ok, parseBody } from "@/server/http";

export const dynamic = "force-dynamic";

/** POST /api/v1/settings/smtp/test {to} - send now; if it fails, the mail is queued for retry. */
export const POST = handler(async (req: Request) => {
  const ctx = await requireRole("admin", req);
  const { to } = await parseBody(req, smtpTestBody);
  const [s] = await db.select().from(smtpSettings).where(eq(smtpSettings.orgId, ctx.orgId)).limit(1);
  if (!s) throw badRequest("Save the SMTP settings first");
  const mail = testEmail();
  try {
    const t = transportFor(s);
    await t.sendMail({ from: s.fromAddress, to, subject: mail.subject, html: mail.html });
    t.close();
    return ok({ sent: true, queued: false });
  } catch (e) {
    await enqueueEmail({ orgId: ctx.orgId, to, subject: mail.subject, html: mail.html });
    return ok({ sent: false, queued: true, error: (e as Error).message });
  }
});
