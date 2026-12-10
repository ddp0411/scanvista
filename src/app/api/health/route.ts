import { sql } from "@/db/client";

export const dynamic = "force-dynamic";

/** GET /api/health - liveness + database check (public). */
export async function GET() {
  try {
    await sql`select 1`;
    return Response.json({ status: "ok", db: "ok", time: new Date().toISOString() });
  } catch {
    return Response.json({ status: "error", db: "down", time: new Date().toISOString() }, { status: 503 });
  }
}
