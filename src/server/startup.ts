import { ensureBootstrap, runMigrations } from "./bootstrap";
import { startJobs } from "./jobs";

const g = globalThis as unknown as { __svStarted?: boolean };

export async function startServer(): Promise<void> {
  if (g.__svStarted) return;
  g.__svStarted = true;
  if ((process.env.RUN_MIGRATIONS_ON_START ?? "true") === "true") {
    // Retry while the database container is still starting.
    for (let attempt = 1; ; attempt++) {
      try {
        await runMigrations();
        break;
      } catch (e) {
        if (attempt >= 30) {
          console.error("[startup] migrations failed", e);
          throw e;
        }
        console.log(`[startup] database not ready (${(e as Error).message}); retry ${attempt}/30 in 2 s`);
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    console.log("[startup] migrations applied");
  }
  await ensureBootstrap();
  if ((process.env.JOBS_ENABLED ?? "true") === "true") startJobs();
}
