import { and, asc, eq, lte } from "drizzle-orm";
import nodemailer, { type Transporter } from "nodemailer";
import { existsSync } from "node:fs";
import { db } from "@/db/client";
import { emailOutbox, smtpSettings } from "@/db/schema";
import { decryptSecret } from "../crypto";

export const MAX_ATTEMPTS = 100;

type SmtpRow = typeof smtpSettings.$inferSelect;

export function transportFor(s: SmtpRow) {
  return nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.secure,
    auth: s.username ? { user: s.username, pass: s.passwordEncrypted ? decryptSecret(s.passwordEncrypted) : "" } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
    tls: { rejectUnauthorized: process.env.SMTP_ALLOW_SELF_SIGNED === "true" ? false : true },
  });
}

/** Backoff after n failed attempts: 1, 2, 4, 8 ... capped at 30 minutes. */
export function backoffMs(attempts: number): number {
  return Math.min(30 * 60_000, 60_000 * 2 ** Math.max(0, attempts - 1));
}

async function smtpForOrg(orgId: string | null): Promise<SmtpRow | null> {
  if (orgId) {
    const [s] = await db.select().from(smtpSettings).where(eq(smtpSettings.orgId, orgId)).limit(1);
    if (s) return s;
  }
  // Mail without an org (e.g. password reset): use the first configured SMTP.
  const [any] = await db.select().from(smtpSettings).limit(1);
  return any ?? null;
}

let running = false;

/** Send due mails from the outbox. Returns how many were sent. */
export async function processEmailQueue(limit = 20): Promise<{ sent: number; failed: number; waiting: number }> {
  if (running) return { sent: 0, failed: 0, waiting: 0 };
  running = true;
  let sent = 0;
  let failed = 0;
  let waiting = 0;
  try {
    const due = await db
      .select()
      .from(emailOutbox)
      .where(and(eq(emailOutbox.status, "queued"), lte(emailOutbox.nextAttemptAt, new Date())))
      .orderBy(asc(emailOutbox.createdAt))
      .limit(limit);
    const transports = new Map<string, Transporter>();
    for (const m of due) {
      const smtp = await smtpForOrg(m.orgId);
      if (!smtp) {
        // No SMTP yet: keep it queued and check again in 5 minutes.
        waiting++;
        await db
          .update(emailOutbox)
          .set({ nextAttemptAt: new Date(Date.now() + 5 * 60_000), lastError: "SMTP is not configured" })
          .where(eq(emailOutbox.id, m.id));
        continue;
      }
      let t = transports.get(smtp.orgId);
      if (!t) {
        t = transportFor(smtp);
        transports.set(smtp.orgId, t);
      }
      try {
        const attachments =
          m.attachmentPath && existsSync(m.attachmentPath)
            ? [{ filename: m.attachmentName ?? "report.xlsx", path: m.attachmentPath }]
            : undefined;
        await t.sendMail({ from: smtp.fromAddress, to: m.to, subject: m.subject, html: m.html, attachments });
        await db
          .update(emailOutbox)
          .set({ status: "sent", sentAt: new Date(), attempts: m.attempts + 1, lastError: null })
          .where(eq(emailOutbox.id, m.id));
        sent++;
      } catch (e) {
        const attempts = m.attempts + 1;
        const giveUp = attempts >= MAX_ATTEMPTS;
        await db
          .update(emailOutbox)
          .set({
            attempts,
            status: giveUp ? "failed" : "queued",
            lastError: String((e as Error)?.message ?? e).slice(0, 500),
            nextAttemptAt: new Date(Date.now() + backoffMs(attempts)),
          })
          .where(eq(emailOutbox.id, m.id));
        failed++;
      }
    }
    for (const t of transports.values()) t.close();
  } finally {
    running = false;
  }
  return { sent, failed, waiting };
}
