/** In-process background jobs (single app instance). */
import { lt, and, eq } from "drizzle-orm";
import { readdirSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";
import { db } from "@/db/client";
import { emailOutbox } from "@/db/schema";
import { checkOfflineDevices } from "../alarms";
import { processEmailQueue } from "../email/send";
import { dataDir, runDailyReports } from "./daily-report";

const g = globalThis as unknown as { __svJobs?: NodeJS.Timeout[] };

function every(name: string, ms: number, fn: () => Promise<unknown>) {
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      await fn();
    } catch (e) {
      console.error(`[job:${name}]`, (e as Error).message);
    } finally {
      busy = false;
    }
  };
  setTimeout(run, 5_000);
  return setInterval(run, ms);
}

async function cleanup() {
  // Sent mails older than 90 days, report files older than 30 days.
  await db.delete(emailOutbox).where(and(eq(emailOutbox.status, "sent"), lt(emailOutbox.createdAt, new Date(Date.now() - 90 * 86400_000))));
  const dir = path.join(dataDir(), "reports");
  try {
    for (const f of readdirSync(dir)) {
      const p = path.join(dir, f);
      if (statSync(p).mtimeMs < Date.now() - 30 * 86400_000) unlinkSync(p);
    }
  } catch {
    /* folder may not exist yet */
  }
}

export function startJobs() {
  if (g.__svJobs) return;
  g.__svJobs = [
    every("offline-check", 60_000, checkOfflineDevices),
    every("email-worker", 30_000, processEmailQueue),
    every("daily-report", 60_000, runDailyReports),
    every("cleanup", 6 * 3600_000, cleanup),
  ];
  console.log("[jobs] started: offline-check (60 s), email-worker (30 s), daily-report (60 s)");
}
