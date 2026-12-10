/**
 * Runs once when the Next.js server starts: migrations, first admin, and the
 * in-process background jobs (offline check, email sender, daily reports).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startServer } = await import("./server/startup");
  await startServer();
}
