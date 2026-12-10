import { NextResponse } from "next/server";
import { ZodError, type ZodType, type z } from "zod";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, code = "bad_request") => new ApiError(400, code, msg);
export const unauthorized = (msg = "Not signed in") => new ApiError(401, "unauthorized", msg);
export const forbidden = (msg = "You do not have permission to do this") => new ApiError(403, "forbidden", msg);
export const notFound = (msg = "Not found") => new ApiError(404, "not_found", msg);
export const conflict = (msg: string) => new ApiError(409, "conflict", msg);

export function errorJson(status: number, code: string, message: string, headers?: HeadersInit) {
  return NextResponse.json({ error: { code, message } }, { status, headers });
}

function zodMessage(e: ZodError): string {
  return e.issues
    .slice(0, 5)
    .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
    .join("; ");
}

/** Wrap a route handler: converts ApiError/ZodError into the standard error JSON. */
export function handler<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      if (e instanceof ApiError) return errorJson(e.status, e.code, e.message);
      if (e instanceof ZodError) return errorJson(400, "validation_error", zodMessage(e));
      console.error("[api] unhandled error", e);
      return errorJson(500, "internal_error", "Something went wrong on the server");
    }
  };
}

export function parseQuery<S extends ZodType>(req: Request, schema: S): z.infer<S> {
  const url = new URL(req.url);
  const obj: Record<string, string> = {};
  url.searchParams.forEach((v, k) => {
    obj[k] = v;
  });
  return schema.parse(obj);
}

export async function parseBody<S extends ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  const text = await req.text();
  if (text.length > 1_000_000) throw new ApiError(413, "too_large", "Request body too large");
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw badRequest("Body is not valid JSON", "invalid_json");
  }
  return schema.parse(json);
}

export function ok(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, init);
}

/** Route context param helper for dynamic routes (params is a Promise in Next 16). */
export type IdCtx = { params: Promise<{ id: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function idParam(ctx: IdCtx): Promise<string> {
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) throw notFound();
  return id;
}
export const isUuid = (s: string) => UUID_RE.test(s);
