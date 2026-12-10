# ScanVista: Build Spec (v0.1)

Web platform to view, chart, alarm on and download temperature data from Masibus 85XX+ 16/24‑channel universal scanners (PT100 RTD), read over Modbus RTU by the existing Python logger on a Windows laptop.

> Status: planning. **Decided: local first, cloud later (D1).**
>
> Defaults marked **[DEFAULT]** are what we build unless changed in the "Open decisions" section.

---

## 0. Open decisions (with defaults)

| # | Question | Default | Alternatives |
|---|---|---|---|
| D1 | Where does it run? | **DECIDED: local first, cloud later.** Stage 1 runs on the plant laptop (or a PC on the plant LAN). The same Docker images move to a VPS later with no code changes | — |
| D2 | Who uses it? | **[DEFAULT] One company, many users** (Admin / Operator / Viewer). Every table carries `org_id` so multi‑customer can be switched on later without a migration rewrite | Full multi‑customer (SaaS) from day 1; single login only |
| D3 | Hosting (cloud stage, later) | **[DEFAULT] One VPS (Hetzner / DigitalOcean / AWS Lightsail Mumbai, ~₹500–1,000/month) with Docker Compose + Caddy (auto HTTPS)** | Vercel + Neon Postgres (no server to manage, but pricier at scale and no TimescaleDB) |
| D4 | Display time zone | **[DEFAULT] Asia/Kolkata per site**, stored as UTC | — |
| D5 | Live update speed | **[DEFAULT] every 5 s** (matches logger `interval_s`) | 1 s / 10 s / 60 s |
| D6 | Alarm notifications | **[DEFAULT] On‑screen + alarm log + email (SMTP, e.g. Gmail app password or company mail), all in the first build** | WhatsApp / SMS / Telegram later |
| D7 | Name & domain | **ScanVista** (working name) | Check domain later |

---

## 1. Scope: everything in one build

**Decided: no phases.** Claude Code builds the full product below in one run and hands over a working system. The order in section 12 is only its internal checklist.

1. **Device ingest**: the laptop logger uploads readings with a per‑device API key; buffered on the laptop when offline; duplicate‑safe.
2. **Live dashboard**: one tile per channel (name, value, unit), fault codes (OPEN / OVER / UNDER / SKIP / BAD) in red, alarm colour when out of limits, "last seen" and online/offline badge per device, ambient value.
3. **Trends**: pick device, channels and time range (last 1 h / 8 h / 24 h / 7 d / custom), zoom/pan, multiple channels on one chart, auto downsampling for long ranges.
4. **Download**: CSV and Excel (.xlsx) for chosen device, channels and date range, with the same layout the logger uses (Date, Time, channel columns, Ambient), real numbers, fault codes as text in red.
5. **Settings**: sites → devices → channels. Per device: name, 16/24 channels, API key (create / revoke). Per channel: name, unit, decimals, enabled, low/high alarm limits.
6. **Alarms**: high/low, sensor‑fault and device‑offline alarms, with an alarm log (start, end, peak value, acknowledged by/when).
7. **Email alerts**: on alarm open and close, per‑user on/off, 15‑minute repeat suppression. SMTP settings in the app. If the laptop has no internet, emails wait in a queue and go out when it returns.
8. **Daily report email**: optional per device, e.g. 08:00 every day, with yesterday's min/avg/max per channel, alarm count and the XLSX attached.
9. **Runs / batches**: Start and Stop a named run (e.g. "Furnace batch 42") on a device; export or chart just that run.
10. **Config sync**: the logger pulls channel names, units, decimals and enabled flags from the platform, so names are set in one place.
11. **Audit log**: who changed limits, names, users or keys, and when.
12. **Users**: email + password login, roles Admin / Operator / Viewer.
13. **Updated logger**: batched uploads, disk buffer (SQLite outbox), retries with backoff, time zone in timestamps, config sync, CSV backfill.
14. **Deploy**: runs on the Windows laptop now (local profile), and is ready to move to a VPS (cloud profile) later.

### Out of scope for now
- Writing to the scanner (setpoints) from the web.
- Mobile app (the site is responsive instead).
- Billing / self‑signup for customers.

---

## 2. Architecture

### 2a. Stage 1: local (now)
```
 Scanner ─RS485─► i485 USB ─► Windows laptop
                               ├─ masibus_logger.py  ──POST http://localhost:3000/api/v1/ingest
                               └─ Docker Desktop: ScanVista app + PostgreSQL/TimescaleDB
                                     (profile "local": no Caddy, port 3000)
 Other PCs/phones on the plant Wi‑Fi/LAN ─► http://<laptop-ip>:3000
```
- Works with no internet. Login is still on (LAN users).
- Nightly `pg_dump` to a local `backups\` folder (+ optional copy to a USB/network drive).
- If Docker Desktop is not allowed on the laptop, fallback: native PostgreSQL + TimescaleDB Windows installer and `node server.js` as a Windows service (NSSM). Claude Code should document both, Docker first.

### 2b. Stage 2: cloud (later)
Same images on a VPS with Caddy for HTTPS (diagram below). Move data with `pg_dump` → `pg_restore`, then change `platform_url` in the logger config. Optional: keep the local instance and let the laptop logger upload to **both** (`platform_urls` list, one outbox per target) so the plant still has a local view when the internet is down.

### Cloud stage diagram

```
 PT100 sensors ──► Masibus 16/24‑ch scanner
                          │ RS485 Modbus RTU (COM‑1, FC04, regs 30001/32001)
                          ▼
              PPI i485 isolated RS485→USB
                          │
                          ▼
     Windows laptop: masibus_logger.py  (existing, to be updated)
       • polls every interval_s
       • writes daily CSV locally (unchanged, stays the safety copy)
       • puts every reading in a local SQLite outbox
       • uploader thread: POST batches → /api/v1/ingest  (Bearer device key)
                          │ HTTPS
                          ▼
   ┌───────────────── VPS (Docker Compose) ─────────────────┐
   │ Caddy (HTTPS, Let's Encrypt)                            │
   │   └─► Next.js app (UI + API route handlers)             │
   │          • ingest API, query API, export API, auth      │
   │          • alarm evaluation on ingest                    │
   │   └─► PostgreSQL 17 + TimescaleDB                        │
   │ Nightly pg_dump backup → off‑site storage (S3/B2)       │
   └─────────────────────────────────────────────────────────┘
                          ▲
           Browsers (PC / phone): dashboard, trends, export
```

Design rules:
- **One Next.js app** holds both UI and API (no separate backend service) to keep it simple.
- The laptop logger is the **only** thing that talks Modbus. The platform never reaches into the plant network; data only flows outward (no firewall changes at the site).
- The logger's local CSV stays as the fallback record.
- All timestamps stored as `timestamptz` in UTC; shown in the site's time zone.

---

## 3. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Framework | **Next.js 16 (App Router) + TypeScript (strict)** | One codebase for UI + API |
| UI | **Tailwind CSS v4 + shadcn/ui**, lucide icons, light/dark mode | Clean industrial look, fast to build |
| Charts | **Apache ECharts** (via `echarts-for-react`) | Handles 100k+ points, built‑in zoom/dataZoom |
| Data fetching | **TanStack Query** (polling every 5 s for live view) | Simple, no websockets needed for MVP |
| DB | **PostgreSQL 17 + TimescaleDB** extension | Time‑series compression + continuous aggregates |
| ORM | **Drizzle ORM** + drizzle‑kit migrations; raw SQL for time‑bucket queries | Type‑safe, close to SQL |
| Auth | **Better Auth** (email + password, sessions in Postgres) | Self‑hosted, no per‑user fees |
| Validation | **Zod** for every API input | |
| Excel | **ExcelJS** (streaming writer) | Large exports without running out of memory |
| CSV | streamed response (`ReadableStream`) | |
| Email | Nodemailer over SMTP + a DB‑backed outbox table (works offline, sends when online) | |
| Tests | **Vitest** (unit/API), **Playwright** (key UI flows) | |
| Deploy | **Docker Compose** on a VPS + **Caddy** | |
| Logger | Python 3.10+, stdlib only for upload (`urllib`, `sqlite3`) + existing `pyserial`, `openpyxl` | No new installs at site |

---

## 4. Data model

All tables have `id` (uuid v7 or bigserial for readings), `created_at`, `updated_at` unless noted. Every business table has `org_id`.

```
organizations   (id, name, slug, timezone default 'Asia/Kolkata')
users           (managed by Better Auth: id, email, name, password hash …)
memberships     (org_id, user_id, role: 'admin'|'operator'|'viewer')
sites           (id, org_id, name, location, timezone)
devices         (id, org_id, site_id, name, model default 'Masibus 85XX+',
                 serial_no, slave_id, channel_count: 16|24, interval_s,
                 last_seen_at, last_ip, firmware_note, is_active)
device_keys     (id, device_id, key_prefix (first 8 chars, shown in UI),
                 key_hash (sha256), label, created_by, last_used_at, revoked_at)
channels        (id, device_id, ch_no 1..24, name, unit default '°C',
                 decimals default 1, enabled, low_limit, high_limit,
                 hysteresis default 0.5, sort_order)
                 UNIQUE(device_id, ch_no)

readings        -- TimescaleDB hypertable on ts, chunk 7 days, compress after 7 days
  device_id     uuid
  ts            timestamptz            -- reading time from the logger (UTC)
  received_at   timestamptz default now()
  ambient       real null
  values        real[]                 -- index 1..24, NULL when fault/disabled
  status        smallint[]             -- 0=OK 1=OPEN 2=OVER 3=UNDER 4=SKIP 5=BAD 6=DISABLED
  PRIMARY KEY (device_id, ts)          -- makes uploads idempotent

runs            (id, org_id, device_id, name, started_at, ended_at null,
                 started_by, notes)
email_outbox    (id, to, subject, html, attachment_path null, status: 'queued'|'sent'|'failed',
                 attempts, last_error, created_at, sent_at)
notification_prefs (user_id, device_id null, alarm_email bool, daily_report bool)
report_schedules   (id, device_id, time_local '08:00', recipients text[], enabled)
smtp_settings   (org_id, host, port, secure, username, password_encrypted, from_address)

readings_1m     -- continuous aggregate: per device, per minute, per channel min/avg/max
                -- (implemented via unnest of values[] in the aggregate view, or
                --  a nightly job if CAGG with arrays is awkward; Claude Code to pick)

alarms          (id, org_id, device_id, ch_no, type: 'HIGH'|'LOW'|'FAULT',
                 started_at, ended_at null, peak_value, limit_value,
                 fault_code null, acknowledged_by null, acknowledged_at null, note)
                 INDEX (device_id, ended_at) for "active alarms"

audit_log       (id, org_id, user_id, action, entity, entity_id, before, after, at)
```

Why one row per reading with arrays (not one row per channel): 24 ch × every 5 s = 17,280 rows/day/device instead of 414,720. Charts and exports read whole rows anyway. ~6.3 M rows/year/device, small for Postgres+Timescale with compression.

Status code mapping (from the scanner manual, integer registers 30001+): 32764 SKIP, 32765 UNDER, 32766 OVER, 32767 OPEN. `BAD` = float was NaN/inf. `DISABLED` = channel turned off in logger config.

---

## 5. API contract

Base: `https://<domain>/api/v1`. JSON, UTF‑8. Errors: `{ "error": { "code": "string", "message": "string" } }`.

### 5.1 Ingest (logger → platform)

`POST /api/v1/ingest`
Headers: `Authorization: Bearer sv_live_<32 random chars>`, `Content-Type: application/json`, optional `Content-Encoding: gzip`.

```json
{
  "schema": 1,
  "logger": { "version": "2.0.0", "hostname": "PLANT-LAPTOP-01" },
  "device": { "channel_count": 24, "slave_id": 1 },
  "readings": [
    {
      "ts": "2026-12-10T10:15:00+05:30",
      "ambient": 28.5,
      "channels": [
        { "ch": 1, "value": 250.6, "status": "OK" },
        { "ch": 2, "value": null,  "status": "OPEN" }
      ]
    }
  ]
}
```
Rules:
- Device is identified **by the API key**, not by a name in the body.
- `readings`: 1–500 per request. Max body 1 MB.
- `ts` **must include a UTC offset** (current logger sends naive local time; to be fixed). Reject if more than 10 min in the future.
- `status` ∈ OK, OPEN, OVER, UNDER, SKIP, BAD, DISABLED. `value` must be null unless status is OK.
- Channel names/units are **not** sent; the platform owns them. (Logger may still send `name` and the platform ignores it, for backward compat.)
- Idempotent: `INSERT … ON CONFLICT (device_id, ts) DO NOTHING`.
- Updates `devices.last_seen_at`, runs alarm evaluation for the newest reading per device.

Responses:
- `200 { "accepted": 498, "duplicates": 2 }`
- `400` validation error (logger drops that batch to a `rejected/` file, does not retry)
- `401` bad/revoked key (logger keeps buffering, shows an error)
- `413` too large (logger halves batch size)
- `429` / `5xx` (logger retries with backoff)

Rate limit: 60 requests/min per key.

### 5.2 Backward‑compatible single reading
`POST /api/v1/ingest` also accepts the **current** logger format (single object with `device`, `timestamp`, `ambient`, `channels[{ch,name,unit,value,status}]`) so the existing logger works on day 1 by setting `http_post_url` + `Authorization` header. Naive timestamps are interpreted in the device's site time zone.

### 5.3 Logger config pull
`GET /api/v1/device/config` (Bearer device key) → `{ channel_count, interval_s, channels:[{ch,name,unit,decimals,enabled}] }`. Logger calls it at start and every 10 min.

### 5.4 App APIs (session cookie auth, used by the UI)
| Method & path | Purpose | Role |
|---|---|---|
| `GET /api/v1/devices` | list devices with last reading + online status | viewer |
| `GET /api/v1/devices/:id/latest` | latest reading + active alarms | viewer |
| `GET /api/v1/devices/:id/series?from&to&ch=1,2,5&bucket=auto` | chart data; `auto` picks raw / 1 min / 15 min / 1 h so ≤ ~5,000 points per series; returns min/avg/max per bucket | viewer |
| `GET /api/v1/devices/:id/export?from&to&ch=&format=csv|xlsx&interval=raw|1m|5m|1h` | streamed download | viewer |
| `GET /api/v1/alarms?device&active&from&to` | alarm log | viewer |
| `POST /api/v1/alarms/:id/ack` | acknowledge alarm with note | operator |
| `POST/PATCH/DELETE /api/v1/sites`, `/devices`, `/devices/:id/channels` | settings | admin |
| `POST /api/v1/devices/:id/keys`, `DELETE /api/v1/keys/:id` | create (show full key once) / revoke | admin |
| `GET/POST/PATCH /api/v1/users` | invite, change role, disable | admin |
| `POST /api/v1/devices/:id/runs`, `PATCH /api/v1/runs/:id` (stop), `GET /api/v1/runs` | runs | operator |
| `GET/PUT /api/v1/settings/smtp`, `POST /api/v1/settings/smtp/test` | email setup | admin |
| `GET/PUT /api/v1/me/notifications`, `GET/PUT /api/v1/devices/:id/report-schedule` | alert prefs & daily report | viewer / admin |
| `GET /api/v1/audit` | audit log | admin |
| `GET /api/health` | liveness for monitoring | public |

### 5.5 Export file layout
Same as the logger's Excel so people recognise it:
- Header rows: Device, Site, From–To, Time zone, Generated at.
- Columns: `Date | Time | <Ch1 name (unit)> | … | Ambient`.
- Numbers stored as numbers with channel decimals; fault codes as text in red; frozen header, autofilter, column widths.
- XLSX limit 1,048,576 rows: if exceeded, ask the user to pick an averaging interval (or split into one sheet per day).
- File name: `ScanVista_<device>_<YYYY-MM-DD>_to_<YYYY-MM-DD>.xlsx`.

---

## 6. Pages (UI)

| Route | Page | Contents |
|---|---|---|
| `/login` | Login | email, password, forgot password |
| `/` | Overview | cards per site/device: online/offline, last seen, # active alarms, min/max now |
| `/devices/[id]` | Live view | grid of 16/24 tiles (name, big value, unit, mini sparkline of last 30 min), ambient tile, status colours (green OK, amber near limit, red alarm/fault, grey disabled/offline), "last updated 3 s ago" |
| `/devices/[id]/trends` | Trends | channel picker (checkboxes + "all"), range presets + custom date‑time, ECharts line chart with zoom slider, limit lines, min/avg/max table for the range, "Download this view" button |
| `/devices/[id]/export` | Download | date range, channels, interval (raw/1m/5m/1h), format CSV/XLSX, row estimate before download |
| `/runs` | Runs | list, start/stop, open a run's trend or export |
| `/settings/notifications` | Email alerts | SMTP (admin), test email, my alert preferences, daily report schedule |
| `/settings/audit` | Audit log | filterable table |
| `/alarms` | Alarm log | filter by device/channel/type/active; acknowledge; export alarm log to CSV |
| `/settings/sites` | Sites | CRUD |
| `/settings/devices` | Devices | CRUD, channel count, API keys (create/revoke, copy once), "logger setup" snippet to paste into `logger_config.json` |
| `/settings/devices/[id]/channels` | Channels | editable table: ch no, name, unit, decimals, enabled, low, high, hysteresis; bulk paste names |
| `/settings/users` | Users | invite, role, disable |
| `/settings/org` | Organisation | name, time zone, logo (shown on exports) |

Look & feel: industrial/SCADA‑clean, large readable numbers (tabular figures), works on a 1366×768 plant laptop and on phones, light + dark mode, Indian date format `DD-MM-YYYY HH:mm:ss` by default.

---

## 7. Alarm logic

Evaluated on ingest for the newest reading of each device:
- **HIGH**: value > high_limit → open alarm (if none open for that ch+type). Close when value < high_limit − hysteresis.
- **LOW**: value < low_limit → open. Close when value > low_limit + hysteresis.
- **FAULT**: status ≠ OK and ≠ DISABLED → open FAULT with fault_code. Close when status returns to OK.
- Track `peak_value` while open.
- **OFFLINE** (device level): a cron/interval job every minute marks devices with `last_seen_at` older than 3 × interval_s + 60 s as offline (shown in UI; alarm row type `OFFLINE` with ch_no null).
- Email on open and on close via `email_outbox`, with per‑user preference and 15‑minute repeat suppression. A worker loop (in‑process interval, every 30 s) sends queued mail and retries with backoff.

---

## 8. Logger changes (masibus_logger.py)

Keep everything it does now (GUI, CSV, Excel export, auto‑detect). Add:
1. **Config keys** in `logger_config.json`:
   ```json
   "platform_url": "https://scanvista.example.com",
   "platform_api_key": "sv_live_xxxxxxxx",
   "upload_enabled": true,
   "upload_batch_size": 200,
   "outbox_path": "outbox.sqlite3"
   ```
   (`http_post_url` stays working for other systems.)
2. **Timestamps with offset**: `datetime.now().astimezone().isoformat(timespec="seconds")`.
3. **SQLite outbox**: every reading → `outbox(ts PRIMARY KEY, payload TEXT)`. Survives restarts and power cuts. Cap at e.g. 30 days; oldest dropped with a warning.
4. **Uploader thread**: read up to `upload_batch_size` oldest rows → POST `/api/v1/ingest` (schema 1, gzip) → delete on 200. Backoff 2 s → 4 s → … max 5 min on failures; on 400 move the batch to `rejected/` file; on 401 stop and show "API key rejected".
5. **GUI status line**: "Cloud: ✓ uploaded 10:15:05 | queued 0" or "Cloud: offline, 1,234 queued".
6. **Backfill tool**: `python masibus_logger.py --upload-csv logs\scanner_2026-12-*.csv` to push old daily CSVs into the platform.
7. Stdlib only for these (no new pip packages).

---

## 9. Security

- Cloud: HTTPS only (Caddy), HSTS. Local: plain HTTP on the plant LAN is acceptable; firewall port 3000 to Private networks only; optional self‑signed HTTPS later.
- Device API keys: random 32 bytes, shown once, stored as SHA‑256 hash; prefix kept for display; revocable; `last_used_at`.
- Passwords via Better Auth (scrypt/argon2), login rate limit, secure HTTP‑only cookies.
- Role checks in a single server helper (`requireRole(org, 'admin')`), used by every route.
- Every query filtered by `org_id` (row‑level scoping helper; Postgres RLS optional).
- Zod validation on every input; body size limits; ingest rate limit.
- Secrets only in `.env` (never committed). `.env.example` committed.
- Nightly encrypted `pg_dump` off‑site, keep 14 daily + 8 weekly; documented restore test.

---

## 10. Folder structure

```
scanvista/
├─ README.md                      # setup, dev, deploy, logger setup
├─ CLAUDE.md                      # rules for Claude Code in this repo
├─ .env.example
├─ docker-compose.yml             # profiles: local (app, db, backup) / cloud (+ caddy, off-site backup)
├─ START_SCANVISTA.bat            # Windows: start local stack
├─ docker-compose.dev.yml         # db only for local dev
├─ Caddyfile
├─ Dockerfile                     # Next.js standalone build
├─ package.json  pnpm-lock.yaml  tsconfig.json
├─ next.config.ts  drizzle.config.ts  vitest.config.ts  playwright.config.ts
├─ eslint.config.mjs  .prettierrc
│
├─ src/
│  ├─ app/
│  │  ├─ (auth)/login/page.tsx
│  │  ├─ (auth)/forgot-password/page.tsx
│  │  ├─ (app)/layout.tsx                   # sidebar + topbar, auth guard
│  │  ├─ (app)/page.tsx                     # overview
│  │  ├─ (app)/devices/[id]/page.tsx        # live tiles
│  │  ├─ (app)/devices/[id]/trends/page.tsx
│  │  ├─ (app)/devices/[id]/export/page.tsx
│  │  ├─ (app)/alarms/page.tsx
│  │  ├─ (app)/settings/{org,sites,devices,users}/page.tsx
│  │  ├─ (app)/settings/devices/[id]/channels/page.tsx
│  │  ├─ api/auth/[...all]/route.ts         # Better Auth handler
│  │  ├─ api/health/route.ts
│  │  └─ api/v1/
│  │     ├─ ingest/route.ts
│  │     ├─ device/config/route.ts
│  │     ├─ runs/…  settings/smtp/…  me/notifications/…  audit/…
│  │     ├─ devices/route.ts
│  │     ├─ devices/[id]/latest/route.ts
│  │     ├─ devices/[id]/series/route.ts
│  │     ├─ devices/[id]/export/route.ts
│  │     ├─ devices/[id]/channels/route.ts
│  │     ├─ devices/[id]/keys/route.ts
│  │     ├─ keys/[id]/route.ts
│  │     ├─ alarms/route.ts
│  │     ├─ alarms/[id]/ack/route.ts
│  │     ├─ sites/route.ts
│  │     └─ users/route.ts
│  ├─ components/
│  │  ├─ ui/                                # shadcn components
│  │  ├─ layout/{sidebar,topbar,theme-toggle}.tsx
│  │  ├─ devices/{channel-tile,tile-grid,device-card,status-badge}.tsx
│  │  ├─ charts/{trend-chart,sparkline}.tsx
│  │  ├─ export/export-form.tsx
│  │  ├─ alarms/{alarm-table,ack-dialog}.tsx
│  │  └─ settings/{channel-table,key-dialog,user-table}.tsx
│  ├─ db/
│  │  ├─ schema.ts                          # Drizzle tables
│  │  ├─ client.ts
│  │  ├─ migrations/                        # drizzle-kit output + raw SQL (hypertable, compression, CAGG)
│  │  └─ seed.ts                            # demo org, admin user, 1 device, 24 channels
│  ├─ server/
│  │  ├─ auth.ts                            # Better Auth config
│  │  ├─ authz.ts                           # requireUser / requireRole / org scoping
│  │  ├─ device-auth.ts                     # API key verify (hash lookup)
│  │  ├─ ingest.ts                          # parse, normalise legacy format, insert
│  │  ├─ alarms.ts                          # evaluate + open/close
│  │  ├─ series.ts                          # time_bucket queries, auto bucket
│  │  ├─ export/{csv.ts,xlsx.ts}
│  │  ├─ jobs/{offline-check,email-worker,daily-report}.ts
│  │  ├─ email/{send.ts,templates.tsx}
│  │  └─ rate-limit.ts
│  ├─ lib/
│  │  ├─ schemas.ts                         # Zod: ingest, queries, settings
│  │  ├─ status.ts                          # status codes ↔ labels ↔ colours
│  │  ├─ time.ts                            # tz formatting (DD-MM-YYYY)
│  │  └─ utils.ts
│  └─ hooks/{use-latest,use-series}.ts      # TanStack Query hooks
│
├─ tests/
│  ├─ unit/{ingest,alarms,series,export}.test.ts
│  ├─ api/ingest.api.test.ts
│  └─ e2e/{login,dashboard,export}.spec.ts
│
├─ scripts/
│  ├─ simulate-logger.ts                    # fake 24-ch device posting every 5 s (dev/demo)
│  ├─ backup.sh  restore.sh
│
├─ logger/                                  # Windows side
│  ├─ masibus_logger.py                     # updated with outbox + uploader
│  ├─ START_LOGGER.bat
│  ├─ logger_config.example.json
│  ├─ tests/test_outbox.py
│  └─ README.md
│
└─ docs/
   ├─ architecture.md
   ├─ api.md                                # section 5, kept in sync
   ├─ deploy-local-windows.md            # Docker Desktop + native fallback
   ├─ deploy-vps.md
   ├─ migrate-local-to-cloud.md
   └─ logger-setup.md
```

---

## 11. Deployment

### 11a. Local (stage 1, now)
1. Laptop: Windows 10/11, 8 GB RAM minimum, SSD. Install Docker Desktop (WSL2 backend), set it to start at login.
2. Copy the `scanvista` folder to `C:\ScanVista`, copy `.env.example` → `.env`, set DB password and `BETTER_AUTH_SECRET`, `APP_URL=http://<laptop-ip>:3000`.
3. Double‑click `START_SCANVISTA.bat` → `docker compose --profile local up -d` (app + db + backup; restart: unless-stopped), runs migrations, first run creates the admin user.
4. Allow port 3000 in Windows Firewall (Private network only) so other PCs on the LAN can open it. Give the laptop a fixed IP / DHCP reservation.
5. Create site → device → API key in the app; put `platform_url: http://localhost:3000` and the key in `logger_config.json`.
6. Power settings: never sleep while plugged in; logger and Docker start on login (Startup folder shortcut or Task Scheduler).
7. Backups: nightly `pg_dump` into `C:\ScanVista\backups` (keep 30), plus weekly copy to USB/network share.

### 11b. Cloud (stage 2, later; default D3)

1. VPS: Ubuntu 24.04, 2 vCPU / 4 GB RAM / 80 GB disk, region India (Mumbai) or Singapore.
2. Install Docker; clone repo; copy `.env.example` → `.env` (DB password, `BETTER_AUTH_SECRET`, `APP_URL`, SMTP later).
3. Point domain A‑record to the VPS; Caddy gets HTTPS automatically.
4. `docker compose up -d` → runs migrations on start → `pnpm db:seed` creates first admin.
5. In the app: create site → device → API key → paste the generated config into the laptop's `logger_config.json`.
6. Monitoring: UptimeRobot (free) on `/api/health`.
7. Backups: `backup` container runs nightly `pg_dump` to Backblaze B2/S3.

Local dev: `docker compose -f docker-compose.dev.yml up -d` (Postgres+Timescale) → `pnpm dev` → `pnpm simulate` to feed fake data.

---

## 12. Build order (one run, internal checklist)

Claude Code builds everything in a single run, without stopping for approval between steps. It works through this list in order, runs lint/type‑check/tests as it goes, and only reports back when the whole system works end to end (or if it is truly blocked).

1. Scaffold: Next.js 16 + TS + Tailwind + shadcn, ESLint/Prettier, Docker dev DB, Drizzle, CLAUDE.md.
2. Database: full schema + migrations (hypertable, compression, aggregates), seed (demo org, admin, 1 device, 24 channels).
3. Ingest API (new + legacy format), device keys, rate limit, `scripts/simulate-logger.ts`.
4. Auth, roles, org scoping; all settings pages (sites, devices, channels, keys, users, SMTP, notifications, report schedule).
5. Live dashboard + overview.
6. Trends + CSV/XLSX export (incl. per‑run export).
7. Alarms + offline job + alarm log + acknowledge.
8. Email outbox worker, alarm emails, daily report email, test‑email button.
9. Runs, config sync endpoint, audit log.
10. Logger update (outbox, uploader, tz, GUI status, config sync, `--upload-csv`, optional multiple upload targets) + Python tests.
11. Packaging: Dockerfile, compose with `local` and `cloud` profiles, `START_SCANVISTA.bat`, backups, Caddy for cloud.
12. Docs: README, local Windows setup (+ native fallback), VPS deploy, local→cloud migration, logger setup.
13. Final check: run the full acceptance list in section 13 with the simulator and report the results.

---

## 13. Acceptance checklist (final check)

- [ ] 24 channels at 5 s for 30 days of simulated data: dashboard < 1 s, 7‑day trend < 2 s.
- [ ] Laptop offline for 1 hour → all readings arrive after reconnect, no duplicates.
- [ ] CSV and XLSX exports match the scanner display values (spot‑check 5 values).
- [ ] Fault codes (OPEN/OVER/UNDER/SKIP) shown in red in tiles, charts (gaps), and exports.
- [ ] Viewer cannot change settings; revoked key gets 401.
- [ ] Works on Chrome/Edge on the plant laptop and on a phone.
- [ ] Alarm email arrives on open and close (test with a local SMTP catcher such as Mailpit in dev); queued when offline, sent on reconnect.
- [ ] Daily report email with XLSX attachment is generated.
- [ ] A run can be started/stopped and exported on its own.
- [ ] Renaming a channel in the web app shows up in the logger within 10 min.
- [ ] `START_SCANVISTA.bat` brings the stack up on Windows and it survives a reboot.
- [ ] Backups run nightly and a restore has been tested.

---

## 14. Ready‑to‑paste Claude Code prompt

Put this file in the new repo as `docs/SPEC.md`, copy the existing `masibus_logger.py`, `README.md` and `START_LOGGER.bat` into `logger/`, then paste:

```
You are building "ScanVista", a web platform for viewing, charting, alarming on and downloading
temperature data from Masibus 85XX+ 16/24-channel universal scanners with PT100 RTD sensors.

The full specification is in docs/SPEC.md. Read it completely before writing any code; it is the
source of truth for scope, architecture, tech stack, data model, API contract, pages, folder
structure, security and build order. The existing Windows logger is in logger/masibus_logger.py
(read logger/README.md too). It already reads the scanner over Modbus RTU and can POST JSON.

How to work:
1. First, create CLAUDE.md with the project rules (stack, folder layout, commands, coding
   conventions, "every query is scoped by org_id", "every API input validated with Zod",
   "timestamps stored UTC, shown in site time zone").
2. Build the WHOLE product in this one run: every feature in spec section 1, including email
   alerts, daily report, runs, config sync, audit log, logger update and local deployment.
   Do not stop to ask for approval between steps. Work through the checklist in section 12 in
   order, using a todo list; run lint, type check and tests as you go and fix failures yourself.
   Only stop early if you are truly blocked. Where the spec is silent, choose the simplest
   sensible option and note it in docs/DECISIONS.md.
   When finished, run the acceptance checklist (section 13) with the simulator and give me:
   what works, the exact commands to start it on Windows, and any item that failed.
3. Use exactly the stack in section 3 (Next.js 16 App Router + TypeScript strict, Tailwind v4 +
   shadcn/ui, ECharts, TanStack Query, PostgreSQL + TimescaleDB, Drizzle ORM, Better Auth, Zod,
   ExcelJS, Vitest, Playwright, Docker Compose + Caddy). Use pnpm. Check current docs for each
   library rather than relying on memory.
4. Keep the ingest API backward compatible with the logger's current JSON format (spec 5.2)
   so the existing logger works before it is updated.
5. Build scripts/simulate-logger.ts early and use it to test everything with realistic data:
   24 channels, values 20-400 °C with slow drift, occasional OPEN/OVER faults, one channel that
   crosses its high limit.
6. Change logger/masibus_logger.py with stdlib only (no new pip packages): SQLite
   outbox, batched gzip uploads with backoff, timestamps with UTC offset, GUI upload status,
   config sync from GET /api/v1/device/config, and a --upload-csv backfill command. Do not break existing features (GUI, CSV, Excel export,
   auto-detect). Add tests for the outbox/uploader.
7. UI: clean industrial look, large tabular numbers, green/amber/red/grey status colours,
   light and dark mode, responsive (1366x768 laptop and phone), dates as DD-MM-YYYY HH:mm:ss,
   default time zone Asia/Kolkata.
8. Deployment is LOCAL FIRST, CLOUD LATER (spec 2a/2b, 11a/11b): the app must run on a Windows
   laptop with Docker Desktop and no internet, reachable on the LAN at http://<laptop-ip>:3000,
   and later on a VPS with HTTPS using the same images (compose profiles "local" and "cloud").
   No feature may depend on internet access in local mode (no CDN fonts/scripts, no external APIs).
9. Never commit secrets. Provide .env.example. Ask me before adding any paid service.

Start now.
```
