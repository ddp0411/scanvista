@AGENTS.md

# ScanVista – rules for working in this repo

Web platform for Masibus 85XX+ 16/24-channel temperature scanners. The Python logger
(`logger/masibus_logger.py`) reads the scanner over Modbus RTU and uploads readings to this app.
The spec is `docs/SPEC.md`; choices the spec left open are in `docs/DECISIONS.md`.

## Stack (do not swap)
Next.js 16 App Router + TypeScript strict · Tailwind v4 + shadcn/ui · ECharts · TanStack Query ·
PostgreSQL 17 + TimescaleDB · Drizzle ORM (postgres.js v3) · Better Auth · Zod 4 · ExcelJS ·
Nodemailer · Vitest · Playwright · Docker Compose + Caddy · pnpm.
Logger: Python 3 **stdlib only** (plus the pyserial/openpyxl it already used).

## Folder layout
- `src/app/(auth)` login / password reset · `src/app/(app)` signed-in pages · `src/app/api/v1` JSON API
- `src/server/*` server-only code (auth, authz, ingest, alarms, series, export, email, jobs)
- `src/lib/*` shared by client and server (schemas, status, time, types) – no DB imports here
- `src/db` Drizzle schema, client, migrations (`0001_timescale.sql` is hand written), seed
- `src/components`, `src/hooks` UI · `scripts/` simulator and dev helpers · `tests/{unit,api,e2e}`
- `logger/` Windows logger + its tests · `docs/` all documentation

## Commands
- `docker compose -f docker-compose.dev.yml up -d` – dev DB (port 5433) + Mailpit (SMTP 1025, UI 8025)
- `pnpm dev` – app on :3000 (migrations + admin bootstrap run on start)
- `pnpm simulate` – fake 24-ch logger (`--key`, `--legacy`, `--backfill-days N --device <id>`)
- `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm test:e2e`
- `pnpm db:generate` after schema changes (then review the SQL) · `pnpm db:seed`
- Logger tests: `cd logger && python -m unittest discover -s tests`

## Conventions (must follow)
- **Every query is scoped by `org_id`.** Get it from `requireUser`/`requireRole` (`src/server/authz.ts`);
  check a device with `deviceInOrg` before touching its data. Devices authenticate by API key only.
- **Every API input is validated with Zod** (`src/lib/schemas.ts`) via `parseQuery` / `parseBody`.
  Wrap every route in `handler()` from `src/server/http.ts`; throw `ApiError` helpers, never raw 500s.
- **Timestamps are stored in UTC (`timestamptz`) and shown in the site's time zone**
  (default Asia/Kolkata) using `src/lib/time.ts`. Display format is `DD-MM-YYYY HH:mm:ss`.
- Ingest timestamps must carry a UTC offset (legacy format without one is read as site time).
- Raw `sql` date parameters: pass `${d.toISOString()}::timestamptz`, not a `Date`.
- Readings are 24-slot arrays (`vals real[]`, `status smallint[]`); status codes live in `src/lib/status.ts`.
- Changes to limits, names, users, keys, SMTP, schedules are written to the audit log (`src/server/audit.ts`).
- Role checks: viewer < operator < admin. Admin-only for settings; operator can ack alarms and run batches.
- **Local mode must work with no internet**: no CDN fonts/scripts, no external APIs. Email is queued.
- Never commit secrets (`.env` is ignored; update `.env.example` instead). Ask before adding any paid service.
- Run `pnpm lint && pnpm typecheck && pnpm test` before committing.
