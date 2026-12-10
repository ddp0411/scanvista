/**
 * Authorization helpers. EVERY app route must call requireUser/requireRole and
 * scope its queries with ctx.orgId.
 */
import { and, eq, isNull } from "drizzle-orm";
import { headers as nextHeaders } from "next/headers";
import { db } from "@/db/client";
import { devices, memberships, organizations, type Role } from "@/db/schema";
import { auth } from "./auth";
import { forbidden, notFound, unauthorized } from "./http";

export interface Ctx {
  userId: string;
  email: string;
  name: string;
  orgId: string;
  orgName: string;
  orgTz: string;
  role: Role;
}

const RANK: Record<Role, number> = { viewer: 0, operator: 1, admin: 2 };

export function roleAtLeast(role: Role, min: Role): boolean {
  return RANK[role] >= RANK[min];
}

/** Returns the signed-in user's context, or null. */
export async function getCtx(reqHeaders?: Headers): Promise<Ctx | null> {
  const h = reqHeaders ?? (await nextHeaders());
  const s = await auth.api.getSession({ headers: h });
  if (!s) return null;
  const rows = await db
    .select({
      orgId: memberships.orgId,
      role: memberships.role,
      orgName: organizations.name,
      orgTz: organizations.timezone,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.orgId))
    .where(and(eq(memberships.userId, s.user.id), isNull(memberships.disabledAt)))
    .limit(1);
  const m = rows[0];
  if (!m) return null;
  return {
    userId: s.user.id,
    email: s.user.email,
    name: s.user.name,
    orgId: m.orgId,
    orgName: m.orgName,
    orgTz: m.orgTz,
    role: m.role,
  };
}

export async function requireUser(req?: Request): Promise<Ctx> {
  const ctx = await getCtx(req?.headers);
  if (!ctx) throw unauthorized();
  return ctx;
}

/** requireRole('admin') - the single role check used by every route. */
export async function requireRole(min: Role, req?: Request): Promise<Ctx> {
  const ctx = await requireUser(req);
  if (!roleAtLeast(ctx.role, min)) throw forbidden();
  return ctx;
}

/** Load a device that belongs to the caller's org, or 404. */
export async function deviceInOrg(ctx: Ctx, deviceId: string) {
  const [d] = await db
    .select()
    .from(devices)
    .where(and(eq(devices.id, deviceId), eq(devices.orgId, ctx.orgId)))
    .limit(1);
  if (!d) throw notFound("Device not found");
  return d;
}
