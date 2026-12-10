import { requireUser } from "@/server/authz";
import { handler, ok } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handler(async (req: Request) => {
  const ctx = await requireUser(req);
  return ok({ me: ctx });
});
