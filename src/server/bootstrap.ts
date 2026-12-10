/**
 * First-start tasks: run migrations, create the organisation and first admin
 * when the database is empty, optionally a demo site/device.
 */
import { randomUUID } from "node:crypto";
import path from "node:path";
import { count, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { hashPassword } from "better-auth/crypto";
import { db } from "@/db/client";
import { account, devices, memberships, notificationPrefs, organizations, sites, user } from "@/db/schema";
import { ensureChannels } from "./devices";

export function migrationsDir(): string {
  return process.env.MIGRATIONS_DIR ?? path.join(process.cwd(), "src", "db", "migrations");
}

export async function runMigrations(): Promise<void> {
  await migrate(db, { migrationsFolder: migrationsDir() });
}

export async function createUserWithPassword(p: { email: string; name: string; password: string }): Promise<string> {
  const id = randomUUID();
  const hash = await hashPassword(p.password);
  await db.transaction(async (tx) => {
    await tx.insert(user).values({ id, email: p.email.toLowerCase(), name: p.name, emailVerified: true });
    await tx.insert(account).values({ id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: hash });
  });
  return id;
}

export async function setUserPassword(userId: string, password: string): Promise<void> {
  const hash = await hashPassword(password);
  const updated = await db
    .update(account)
    .set({ password: hash })
    .where(eq(account.userId, userId))
    .returning({ id: account.id });
  if (!updated.length) {
    await db.insert(account).values({ id: randomUUID(), accountId: userId, providerId: "credential", userId, password: hash });
  }
}

function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "org";
}

export async function ensureBootstrap(log: (m: string) => void = console.log): Promise<void> {
  const [{ n }] = await db.select({ n: count() }).from(user);
  if (n > 0) return;
  const email = (process.env.ADMIN_EMAIL ?? "admin@example.com").toLowerCase();
  const password = process.env.ADMIN_PASSWORD ?? "";
  if (password.length < 8) {
    log("[bootstrap] ADMIN_PASSWORD missing or shorter than 8 characters - first admin NOT created");
    return;
  }
  const orgName = process.env.ORG_NAME ?? "My Company";
  const tz = process.env.DEFAULT_TIMEZONE ?? "Asia/Kolkata";
  let [org] = await db.select().from(organizations).limit(1);
  if (!org) {
    [org] = await db.insert(organizations).values({ name: orgName, slug: slugify(orgName), timezone: tz }).returning();
  }
  const userId = await createUserWithPassword({ email, name: process.env.ADMIN_NAME ?? "Administrator", password });
  await db.insert(memberships).values({ orgId: org.id, userId, role: "admin" });
  await db.insert(notificationPrefs).values({ orgId: org.id, userId, alarmEmail: true, dailyReport: false });
  log(`[bootstrap] created organisation "${org.name}" and admin ${email}`);

  if ((process.env.SEED_DEMO_DEVICE ?? "true") === "true") {
    const [site] = await db.insert(sites).values({ orgId: org.id, name: "Main Plant", location: "Shop floor", timezone: tz }).returning();
    const [dev] = await db
      .insert(devices)
      .values({ orgId: org.id, siteId: site.id, name: "Scanner 1", channelCount: 24, intervalS: 5 })
      .returning();
    await ensureChannels(dev.id, 24);
    log(`[bootstrap] created demo site "Main Plant" and device "Scanner 1" (create an API key in Settings > Devices)`);
  }
}
