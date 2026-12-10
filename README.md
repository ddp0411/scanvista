# ScanVista

View, chart, alarm on and download temperature data from **Masibus 85XX+ 16/24-channel scanners** (PT100).
The Python logger on the plant laptop reads the scanner over RS485 (Modbus RTU) and uploads every reading to
this web app. People on the plant LAN (or, later, the internet) open it in a browser or on a phone.

- **Live dashboard**: one tile per channel, fault codes (OPEN / OVER / UNDER / SKIP / BAD) in red, near-limit amber,
  online/offline badge, ambient, 30-minute sparklines. Refreshes every 5 s.
- **Trends**: any channels, last 1 h / 8 h / 24 h / 7 d / custom / a run; zoom and pan; limit lines; min/avg/max table.
  Long ranges are averaged automatically (≤ 5,000 points per line).
- **Download**: CSV or Excel in the logger's own layout (Date, Time, channels, Ambient), every reading or 1 min / 5 min / 1 h averages.
- **Alarms**: high/low limits with hysteresis, sensor faults, device offline; alarm log with peak value and acknowledge.
- **Email**: alarm open/close emails (15-minute repeat suppression), daily report with the day's Excel file attached,
  queued while there is no internet.
- **Runs / batches**, **config sync** to the logger, **audit log**, **users** with Admin / Operator / Viewer roles.
- **Logger v2** (`logger/`): disk queue, batched uploads with retry, time zone in timestamps, CSV backfill.
- Runs **fully offline** on the plant laptop (Docker Desktop); the same images move to a VPS with HTTPS later.

## Start it on the plant laptop (Windows)

Needs Docker Desktop. Full guide: [docs/deploy-local-windows.md](docs/deploy-local-windows.md).

1. Copy this folder to `C:\ScanVista`.
2. Double-click **`START_SCANVISTA.bat`**. The first time it creates `.env` and opens it in Notepad: set
   `APP_URL=http://<laptop-ip>:3000`, `BETTER_AUTH_SECRET`, `POSTGRES_PASSWORD`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`. Save, run it again.
3. It builds and starts the app, database and nightly backup, then opens **http://localhost:3000**. Sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
4. **Settings → Devices → API keys → New key**, then follow [docs/logger-setup.md](docs/logger-setup.md) to connect the logger.

Same commands by hand:
```
docker compose --profile local up -d          # start (also after changes: add --build)
docker compose --profile local logs -f app    # logs
docker compose --profile local down           # stop (data is kept)
```

## Develop

Needs Node 24, pnpm 12, Docker Desktop, Python 3 (logger only).

```
pnpm install
copy .env.example .env                          # then set BETTER_AUTH_SECRET, ADMIN_PASSWORD
docker compose -f docker-compose.dev.yml up -d  # Postgres+TimescaleDB on :5433, Mailpit on :1025 / http://localhost:8025
pnpm dev                                        # http://localhost:3000 (migrations + admin user on first start)
pnpm dev:key                                    # prints a device API key for the demo device
pnpm simulate --key sv_live_...                 # fake 24-channel logger, a reading every 5 s
pnpm simulate --backfill-days 30 --device <id>  # 30 days of history straight into the DB
```
For email in dev, set SMTP in **Settings → Email alerts** to host `localhost`, port `1025`, secure off; mail shows up in Mailpit.

| Command | What it does |
|---|---|
| `pnpm lint` · `pnpm typecheck` | ESLint · TypeScript |
| `pnpm test` | Vitest unit tests + API tests (API tests need `pnpm dev` running, otherwise they are skipped) |
| `pnpm test:e2e` | Playwright browser tests, laptop and phone size (uses or starts `pnpm dev`) |
| `pnpm test:logger` | Python tests for the logger's queue and uploader |
| `pnpm check` | lint + typecheck + test |
| `pnpm db:generate` | new migration after editing `src/db/schema.ts` |

## Folder layout
```
src/app/(auth)        login, password reset
src/app/(app)         overview, devices (live / trends / download), alarms, runs, settings
src/app/api/v1        JSON API (see docs/api.md)
src/server            auth, role checks, ingest, alarms, series, export, email, background jobs
src/lib               shared: Zod schemas, status codes, time formatting, types
src/db                Drizzle schema, migrations (0001_timescale.sql is hand written), seed
scripts               logger simulator, backup/restore, dev helpers
logger                Windows logger (masibus_logger.py), START_LOGGER.bat, tests
tests                 unit, api, e2e
docs                  SPEC.md, DECISIONS.md and the guides below
```

## Docs
- [Architecture](docs/architecture.md) · [API](docs/api.md) · [Decisions](docs/DECISIONS.md) · [Spec](docs/SPEC.md)
- [Run on the plant laptop (Windows)](docs/deploy-local-windows.md) · [Run on a VPS](docs/deploy-vps.md) · [Move local → cloud](docs/migrate-local-to-cloud.md)
- [Logger setup](docs/logger-setup.md) · [Logger README](logger/README.md)
