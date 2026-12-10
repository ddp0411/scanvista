# Architecture

## Picture

```
 PT100 sensors ─► Masibus 85XX+ scanner ─RS485 (Modbus RTU)─► USB converter ─► Windows laptop
                                                                               │
   masibus_logger.py  (only thing that talks Modbus)                           │
     • polls every interval_s, shows tiles, writes daily CSV (safety copy)     │
     • every reading → outbox.sqlite3 (disk queue)                             │
     • uploader thread: gzip batches → POST /api/v1/ingest (Bearer key)        │
     • every 10 min: GET /api/v1/device/config (names, units, decimals, on/off)│
                                                                               ▼
   ┌──────────── Docker Compose (profile "local" on the laptop, "cloud" on a VPS) ────────────┐
   │ caddy (cloud only): HTTPS + HSTS ─► app:3000                                             │
   │ app: one Next.js 16 app = web UI + JSON API + background jobs                            │
   │ db:  PostgreSQL 17 + TimescaleDB (volume dbdata)                                         │
   │ backup: nightly pg_dump → ./backups (30 daily + 8 weekly)                                │
   │ offsite (cloud only): rclone sync ./backups → encrypted remote                           │
   └──────────────────────────────────────────────────────────────────────────────────────────┘
                     ▲
   Browsers on PCs and phones: http://<laptop-ip>:3000 (local) or https://<domain> (cloud)
```

Data only flows outward from the plant: the platform never connects into the plant network.

## The app (`src/`)

| Part | Where | What it does |
|---|---|---|
| Pages | `src/app/(app)`, `(auth)` | Client components using TanStack Query; live data polls every 5 s. ECharts for trends and sparklines. |
| API | `src/app/api/v1/**/route.ts` | Every handler is wrapped in `handler()` (errors → `{error:{code,message}}`), parses input with Zod (`src/lib/schemas.ts`) and checks the role with `requireRole()` (`src/server/authz.ts`). Every query is filtered by the user's `org_id`. |
| Auth | `src/server/auth.ts` | Better Auth, email + password, sessions in Postgres, sign-in rate limit 10/min. No self sign-up: admins add users. |
| Ingest | `src/server/ingest.ts` | Parse (schema 1 or legacy) → 24-slot arrays → `INSERT … ON CONFLICT DO NOTHING` → 1-minute roll-up → alarms on the newest reading → device last-seen. |
| Alarms | `src/server/alarms.ts` | Pure `planAlarms()` decides open/update/close; applied under an advisory lock. OFFLINE job every 60 s. |
| Series | `src/server/series.ts` | Picks raw or a bucket (1 m … 1 d) so each line has ≤ 5,000 points; inserts gaps for missing data. |
| Export | `src/server/export/*` | Streams CSV / XLSX row by row from a database cursor (constant memory). |
| Email | `src/server/email/*` | Everything goes into `email_outbox`; a worker sends every 30 s with retry/backoff. SMTP settings are stored encrypted (AES-256-GCM). |
| Jobs | `src/server/jobs/*` | Started once from `src/instrumentation.ts`: offline check (60 s), email worker (30 s), daily report (60 s), cleanup (6 h). |
| Startup | `src/server/startup.ts` | Runs migrations (with retries while the DB starts), creates the first org/admin from `.env`, starts jobs. |

## Data model (main tables)

| Table | Notes |
|---|---|
| `organizations`, `memberships` | One company; users have role viewer / operator / admin. Every business table has `org_id`. |
| `sites` → `devices` → `channels` | Site has the time zone. Device has channel count, interval, last seen. Channel has name, unit, decimals, enabled, low/high limit, hysteresis. |
| `device_keys` | SHA-256 hash of the key, 16-char display prefix, last used, revoked. |
| `readings` | TimescaleDB hypertable, primary key `(device_id, ts)`. `vals real[24]`, `status smallint[24]`, `ambient`. Compressed after 7 days. |
| `readings_1m` | Per-minute min/avg/max/count arrays, updated on ingest. Used for trends over long ranges and averaged exports. |
| `alarms` | HIGH / LOW / FAULT / OFFLINE, start/end, peak, limit, fault code, acknowledged by/when/note. One open alarm per device+channel+type (unique index). |
| `runs` | Named batches with start/end; one active per device. |
| `email_outbox`, `smtp_settings`, `notification_prefs`, `report_schedules` | Email. |
| `audit_log` | Who changed what (before/after JSON). |
| `user`, `session`, `account`, `verification` | Better Auth. |

Status codes in `status[]`: 0 OK, 1 OPEN, 2 OVER, 3 UNDER, 4 SKIP, 5 BAD, 6 DISABLED.

## Time
Stored as `timestamptz` (UTC). Shown in the site's time zone, `DD-MM-YYYY HH:mm:ss`. The logger sends local
time with its UTC offset; legacy readings without an offset are read in the site's time zone.

## Security
- Device keys: random, shown once, stored hashed, revocable; ingest rate limit 60 requests/min per key; body ≤ 1 MB gzip / 8 MB plain.
- Passwords hashed by Better Auth (scrypt); HTTP-only cookies (`Secure` when `APP_URL` is https).
- Roles checked in one helper on every route; viewer < operator < admin.
- Secrets only in `.env` (git-ignored). Cloud: HTTPS via Caddy, HSTS, app port bound to 127.0.0.1.
- Local mode needs no internet: no CDN fonts or scripts, no external APIs; email waits in the queue.

More detail on individual choices: [DECISIONS.md](DECISIONS.md).
