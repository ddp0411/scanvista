import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db/client";
import { emailOutbox } from "@/db/schema";

export interface OutgoingEmail {
  orgId?: string | null;
  to: string;
  subject: string;
  html: string;
  attachmentPath?: string | null;
  attachmentName?: string | null;
  /** If set, the mail is skipped when the same key was queued in the last `suppressMinutes`. */
  dedupeKey?: string | null;
  suppressMinutes?: number;
}

/** Put a mail in the DB outbox. The email worker sends it (and retries while offline). */
export async function enqueueEmail(m: OutgoingEmail): Promise<boolean> {
  if (m.dedupeKey) {
    const since = new Date(Date.now() - (m.suppressMinutes ?? 15) * 60_000);
    const [dup] = await db
      .select({ id: emailOutbox.id })
      .from(emailOutbox)
      .where(and(eq(emailOutbox.dedupeKey, m.dedupeKey), gt(emailOutbox.createdAt, since)))
      .limit(1);
    if (dup) return false;
  }
  await db.insert(emailOutbox).values({
    orgId: m.orgId ?? null,
    to: m.to,
    subject: m.subject,
    html: m.html,
    attachmentPath: m.attachmentPath ?? null,
    attachmentName: m.attachmentName ?? null,
    dedupeKey: m.dedupeKey ?? null,
  });
  return true;
}
