import { db } from "@/db/client";
import { auditLog } from "@/db/schema";
import type { Ctx } from "./authz";

/** Record who changed what. Secrets must never be passed in before/after. */
export async function audit(
  ctx: Pick<Ctx, "orgId" | "userId" | "email">,
  action: string,
  entity: string,
  entityId: string | null,
  before: unknown = null,
  after: unknown = null,
) {
  await db.insert(auditLog).values({
    orgId: ctx.orgId,
    userId: ctx.userId,
    userEmail: ctx.email,
    action,
    entity,
    entityId,
    before: before as object | null,
    after: after as object | null,
  });
}
