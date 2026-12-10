import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { memberships, notificationPrefs, session, user } from "@/db/schema";
import { userCreateBody, userPatchBody } from "@/lib/schemas";
import { audit } from "@/server/audit";
import { requireRole } from "@/server/authz";
import { createUserWithPassword, setUserPassword } from "@/server/bootstrap";
import { enqueueEmail } from "@/server/email/outbox";
import { welcomeEmail } from "@/server/email/templates";
import { badRequest, conflict, handler, notFound, ok, parseBody } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handler(async (req: Request) => {
  const ctx = await requireRole("admin", req);
  const rows = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      role: memberships.role,
      disabledAt: memberships.disabledAt,
      createdAt: user.createdAt,
    })
    .from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId))
    .where(eq(memberships.orgId, ctx.orgId))
    .orderBy(asc(user.name));
  return ok({ users: rows });
});

/** POST /api/v1/users - create user with a first password (admin) */
export const POST = handler(async (req: Request) => {
  const ctx = await requireRole("admin", req);
  const body = await parseBody(req, userCreateBody);
  const [exists] = await db.select({ id: user.id }).from(user).where(eq(user.email, body.email)).limit(1);
  if (exists) throw conflict("A user with this email already exists");
  const id = await createUserWithPassword(body);
  await db.insert(memberships).values({ orgId: ctx.orgId, userId: id, role: body.role });
  await db.insert(notificationPrefs).values({ orgId: ctx.orgId, userId: id, alarmEmail: true, dailyReport: false });
  const w = welcomeEmail(body.name, body.email, process.env.APP_URL ?? "http://localhost:3000");
  await enqueueEmail({ orgId: ctx.orgId, to: body.email, subject: w.subject, html: w.html });
  await audit(ctx, "create", "user", id, null, { email: body.email, name: body.name, role: body.role });
  return ok({ id }, { status: 201 });
});

/** PATCH /api/v1/users - change role, disable/enable, rename, reset password (admin) */
export const PATCH = handler(async (req: Request) => {
  const ctx = await requireRole("admin", req);
  const body = await parseBody(req, userPatchBody);
  const [m] = await db
    .select({ m: memberships, email: user.email, name: user.name })
    .from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId))
    .where(and(eq(memberships.orgId, ctx.orgId), eq(memberships.userId, body.userId)))
    .limit(1);
  if (!m) throw notFound("User not found");
  if (body.userId === ctx.userId && (body.disabled || (body.role && body.role !== "admin"))) {
    throw badRequest("You cannot disable yourself or remove your own admin role");
  }
  const before = { role: m.m.role, disabled: !!m.m.disabledAt, name: m.name };
  if (body.role || body.disabled !== undefined) {
    await db
      .update(memberships)
      .set({
        ...(body.role ? { role: body.role } : {}),
        ...(body.disabled !== undefined ? { disabledAt: body.disabled ? new Date() : null } : {}),
      })
      .where(eq(memberships.id, m.m.id));
  }
  if (body.name) await db.update(user).set({ name: body.name }).where(eq(user.id, body.userId));
  if (body.password) await setUserPassword(body.userId, body.password);
  if (body.disabled || body.password) await db.delete(session).where(eq(session.userId, body.userId));
  await audit(ctx, "update", "user", body.userId, { email: m.email, ...before }, {
    email: m.email,
    role: body.role ?? before.role,
    disabled: body.disabled ?? before.disabled,
    name: body.name ?? before.name,
    passwordReset: !!body.password,
  });
  return ok({ updated: true });
});
