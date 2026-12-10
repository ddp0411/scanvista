# Decisions

Choices made where `docs/SPEC.md` was silent or where the chosen tools forced a change.
Simplest working option each time.

## Platform / stack
| # | Decision | Why |
|---|---|---|
| 1 | Next.js 16 with `cacheComponents: false` and `output: "standalone"` | Every page is live data behind a login; the standalone build gives a small Docker image. |
| 2 | Startup work (migrations, first admin, background jobs) runs in `src/instrumentation.ts` | One container, no separate worker. Jobs run in-process with `setInterval` (single app instance). |
| 3 | `postgres` (postgres.js) pinned to v3 | v4 changed parameter typing. Raw SQL dates are passed as ISO strings cast to `timestamptz`. |
| 4 | No `server-only` package | It breaks Vitest and `tsx` scripts; server code lives in `src/server/` by convention instead. |
| 5 | System font stacks, no web fonts | Local mode must work with no internet. |
| 6 | Users are created by the app (Better Auth `hashPassword` + direct insert); sign-up is disabled | One company, admins add users (spec D2). |
| 7 | Better Auth `baseURL` accepts any host | The laptop is opened by IP from other LAN PCs; the IP can change. Cloud mode sets `APP_URL`. |

## Data
| # | Decision | Why |
|---|---|---|
| 8 | One row per reading with 24-slot arrays `vals real[]` and `status smallint[]` | 24 channels × 5 s × 30 days is 12.4 M rows as narrow rows but 518 k as array rows. Faster inserts, smaller indexes, simple exports. |
| 9 | Column is `vals`, not `values` | `values` is a reserved SQL word. |
| 10 | Status codes 0 OK, 1 OPEN, 2 OVER, 3 UNDER, 4 SKIP, 5 BAD, 6 DISABLED; legacy `RESERVED`/unknown → BAD | One shared table in `src/lib/status.ts`. |
| 11 | `readings_1m` is a normal hypertable kept up to date by ingest, not a continuous aggregate | Continuous aggregates over array columns need unnest per refresh and lag behind; rolling up the affected minutes on each ingest batch is simple and instant. Coarser buckets (5 m … 1 d) are computed from `readings_1m` at query time. |
| 12 | Compression after 7 days (raw) / 60 days (1-min); no retention policy | Spec does not ask to delete data. |
| 13 | Ids are `uuid` with `gen_random_uuid()` | Safe to merge local data into the cloud later. |
| 14 | Legacy ingest (no `schema` field, naive timestamp) is read in the site's time zone | The old logger wrote local time without an offset. |
| 15 | Duplicate readings (same device + timestamp) are ignored, not updated | Retries are safe; first write wins. |

## Features
| # | Decision | Why |
|---|---|---|
| 16 | Amber "near limit" band = 5 % of (high − low), or 5 % of the limit when only one is set, minimum 0.5 | Spec asks for amber but gives no rule. |
| 17 | Alarm hysteresis default 0.5 per channel (editable) | Stops HIGH/LOW flapping around a limit. |
| 18 | Device OFFLINE when nothing received for 3 × interval + 60 s | Tolerates one or two missed uploads. |
| 19 | Alarm emails default **on** for every user; daily report emails default **off** (plus extra recipients per schedule) | Alarms matter to everyone; reports are opt-in. |
| 20 | Repeat suppression: the same alarm (device, channel, type, open/close) is not emailed again within 15 min | Spec §1.7. |
| 21 | Email outbox retries with backoff up to 30 min, 100 attempts; if no SMTP is set the mail waits | Laptop can be offline for long periods. |
| 22 | Trend auto bucket = smallest of raw / 1 m / 5 m / 15 m / 1 h / 6 h / 1 d giving ≤ 5,000 points per channel; gaps longer than 3 reading intervals (raw) or 2.5 buckets (averaged) are drawn as breaks | Keeps charts fast on any range. |
| 23 | Export intervals: every reading, 1 min, 5 min, 1 h averages. An averaged cell with no OK samples is written as `FAULT` | Matches the logger layout and keeps faults visible. |
| 24 | CSV has no metadata rows (header row first, UTF-8 BOM for Excel); XLSX adds a title block (device, site, range, time zone) above the header | CSV must stay machine-readable like the logger's CSV. |
| 25 | XLSX limited to 1,048,566 rows; ≤ 50 k rows uses an in-memory workbook (can embed the org logo), larger exports stream without the logo | ExcelJS streaming writer cannot add images. |
| 26 | Email templates are plain TypeScript functions returning HTML (`templates.ts`), not React email | No extra dependency. |
| 27 | Daily report runs once a minute and claims a schedule by setting `last_sent_on`, so it is sent once per day even after a restart | Simple and restart-safe. |
| 28 | One active run per device (partial unique index) | Spec says Start/Stop a run on a device. |
| 29 | Ingest rate limit 60 requests / min / key (env `INGEST_RATE_PER_MIN`), body ≤ 1 MB gzip / 8 MB plain, ≤ 500 readings per batch | Enough for backfill, protects the server. |
| 30 | Device keys look like `sv_live_` + 32 random chars; first 16 chars kept as the display prefix | Spec §9. |

## Logger (`logger/masibus_logger.py` v2.0.0)
| # | Decision | Why |
|---|---|---|
| 31 | All new code stays in the one `masibus_logger.py` file (one section, stdlib only) | Plant PCs get one file + one .bat; nothing new to install. |
| 32 | Outbox table is `outbox(target, ts, epoch, payload)` with primary key `(target, ts)` | Spec's `outbox(ts, payload)` plus a `target` column so `extra_platforms` each get every reading. `epoch` keeps the order right across DST/offset changes. |
| 33 | SQLite in WAL mode with `synchronous=FULL` | A power cut loses at most the reading being written. |
| 34 | Every channel up to the model's count is uploaded; switched-off channels as `DISABLED` | The platform always gets the full slot layout. |
| 35 | Config sync copies name, unit, decimals and enabled only. Channel count and interval stay local and a mismatch is logged once | Those are set on the scanner/laptop; changing them remotely mid-run could break polling. |
| 36 | If the CSV columns change during a day, a new file `scanner_<date>_2.csv` is started | Config sync can rename a channel mid-day; one file must never mix two headers. |
| 37 | The legacy `http_post_url` JSON now carries the UTC offset in `timestamp` | Spec §8.2 asks for offset timestamps everywhere; still valid ISO-8601. |
| 38 | 400/413(batch of 1)/422 → batch written to `rejected/`, then dropped; 401/403 → uploader stops until restart | Spec §8.4. A bad batch must not block the queue for ever. |
| 39 | `--upload-csv` maps columns by channel name, then `CHnn`, then position; `--csv-channels` overrides | Old CSVs only contain enabled channels, so position alone is ambiguous. |
| 40 | `--check-platform` added | Quick install check for the key and address. |
| 41 | `START_LOGGER.bat` installs pyserial/openpyxl from a local `wheels\` folder when present | Plant PCs may have no internet. |
