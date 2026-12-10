import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const url = process.env.DATABASE_URL ?? "postgres://scanvista:scanvista@localhost:5433/scanvista";

// Keep one pool per process, also across Next.js dev hot reloads.
const g = globalThis as unknown as { __svSql?: postgres.Sql; __svDb?: ReturnType<typeof makeDb> };

function makeDb(sql: postgres.Sql) {
  return drizzle(sql, { schema });
}

export const sql: postgres.Sql =
  g.__svSql ??
  postgres(url, {
    max: Number(process.env.DB_POOL_MAX ?? 10),
    idle_timeout: 30,
    connect_timeout: 10,
    onnotice: () => {},
  });
export const db = g.__svDb ?? makeDb(sql);

if (process.env.NODE_ENV !== "production") {
  g.__svSql = sql;
  g.__svDb = db;
}

export type Db = typeof db;
export { schema };
