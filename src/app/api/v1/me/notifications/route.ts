import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { notificationPrefs } from "@/db/schema";
import { notificationsBody } from "@/lib/schemas";
import { requireUser } from "@/server/authz";
import { handler, ok, parseBody } from "@/server/http";

export const dynamic = "force-dynamic";

const mine = (orgId: string, userId: string) =>
  and(eq(notificationPrefs.orgId, orgId), eq(notificationPrefs.userId, userId), isNull(notificationPrefs.deviceId));

export const GET = handler(async (req: Request) => {
  const ctx = await requireUser(req);
  const [p] = await db.select().from(notificationPrefs).where(mine(ctx.orgId, ctx.userId)).limit(1);
  return ok({ prefs: { alarmEmail: p?.alarmEmail ?? true, dailyReport: p?.dailyReport ?? false }, email: ctx.email });
});

export const PUT = handler(async (req: Request) => {
  const ctx = await requireUser(req);
  const body = await parseBody(req, notificationsBody);
  const [p] = await db.select().from(notificationPrefs).where(mine(ctx.orgId, ctx.userId)).limit(1);
  if (p) await db.update(notificationPrefs).set(body).where(eq(notificationPrefs.id, p.id));
  else await db.insert(notificationPrefs).values({ orgId: ctx.orgId, userId: ctx.userId, ...body });
  return ok({ prefs: body });
});
