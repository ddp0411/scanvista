/**
 * Dev helper: create a device API key directly in the database and print it.
 *   pnpm dev:key [--device "Scanner 1"]
 */
import "dotenv/config";
import { eq } from "drizzle-orm";
import { db, sql } from "../src/db/client";
import { deviceKeys, devices } from "../src/db/schema";
import { newDeviceKey, sha256 } from "../src/server/crypto";
import { keyPrefixOf } from "../src/server/device-auth";

async function main() {
  const i = process.argv.indexOf("--device");
  const name = i > -1 ? process.argv[i + 1] : undefined;
  const rows = name
    ? await db.select().from(devices).where(eq(devices.name, name)).limit(1)
    : await db.select().from(devices).limit(1);
  const dev = rows[0];
  if (!dev) throw new Error("No device found. Run pnpm db:seed first.");
  const key = newDeviceKey();
  await db.insert(deviceKeys).values({ deviceId: dev.id, keyPrefix: keyPrefixOf(key), keyHash: sha256(key), label: "dev key" });
  console.log(`device_id=${dev.id}`);
  console.log(`key=${key}`);
  await sql.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
