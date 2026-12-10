/**
 * pnpm db:seed - apply migrations, create the org + first admin (from .env)
 * and, with SEED_DEMO_DEVICE=true, a demo site/device with 24 channels.
 * Safe to run more than once.
 */
import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { db, sql } from "./client";
import { channels, devices } from "./schema";
import { ensureBootstrap, runMigrations } from "../server/bootstrap";

async function main() {
  await runMigrations();
  await ensureBootstrap();
  // Demo limits so the simulator triggers alarms (CH05 crosses 360 °C).
  const [dev] = await db.select().from(devices).where(eq(devices.name, "Scanner 1")).limit(1);
  if (dev) {
    await db
      .update(channels)
      .set({ highLimit: 360, lowLimit: 300, name: "Furnace Zone 5" })
      .where(and(eq(channels.deviceId, dev.id), eq(channels.chNo, 5), eq(channels.name, "CH05")));
  }
  console.log("Seed complete.");
  await sql.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
