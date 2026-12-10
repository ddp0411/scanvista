# Remaining acceptance checks

From the acceptance checklist in `docs/SPEC.md` §13. Everything else on that list has passed (see "Already passed" below).

## Before you start
```
docker compose -f docker-compose.dev.yml up -d   # dev database + Mailpit (http://localhost:8025)
pnpm dev                                         # app at http://localhost:3000
pnpm dev:key                                     # prints a device API key
pnpm simulate --key sv_live_...                  # fake 24-channel logger, a reading every 5 s
```
Sign in: `admin@example.com` / the `ADMIN_PASSWORD` in `.env`.
The 30 days of test history are already in the dev database (about 518k readings).

## To check
- [ ] **1. Speed with 30 days of data**: the live dashboard loads in under 1 s and a 7-day trend in under 2 s.
      Time it in the browser (DevTools → Network) or with `curl -w "%{time_total}"` on
      `/api/v1/devices/<id>/latest` and `/api/v1/devices/<id>/series?from=<7 days ago>&to=<now>`.
      Best measured on the production build (`docker compose --profile local up -d`), since the dev server is slower.
- [ ] **2. Alarm emails**: in Settings → Email alerts set SMTP host `localhost`, port `1025`, secure off.
      An email arrives in Mailpit when an alarm opens and again when it closes (the simulator's CH05 crosses
      its 360 limit about every 20 min; CH07 goes OPEN about every 25 min).
      Then stop Mailpit (`docker compose -f docker-compose.dev.yml stop mailpit`): new emails stay queued
      (the queue counter is on the same page). Start Mailpit again and they are sent.
- [ ] **3. Daily report email**: Settings → Email alerts → Daily report → "Send yesterday's now".
      The email arrives in Mailpit with the Excel file attached.
- [ ] **4. Runs**: on the Runs page start a run, wait a few minutes, stop it. Open it in Trends and download
      only that run (CSV and XLSX).
- [ ] **5. Channel rename reaches the logger within 10 min**: rename a channel in
      Settings → Devices → Channels. Run the logger against the app (`platform_url` + key in
      `logger_config.json`); within 10 min the new name is in `logger_config.json` and on the logger's tile.
      (The logger's unit tests already cover this logic.)
- [ ] **6. Survives a reboot**: start the stack with `START_SCANVISTA.bat`, restart Windows, sign in again.
      Docker Desktop must be set to start when you sign in; the containers then restart on their own.

## Afterwards
- Write the final report: what works, the Windows start commands, anything that failed.
- Push to `main`. The work is in local commits that are not pushed yet.

## Already passed (10-12-2026)
- 30 days of simulated data loaded (518,399 readings in 62 s).
- Logger offline for 1 hour, then reconnected: all 720 readings arrived, no duplicates.
- CSV and XLSX exports match the values sent; fault codes are red text (automated API test).
- Fault codes shown in red on tiles, as gaps in charts, and as text in exports.
- A viewer cannot change settings; a revoked key gets 401.
- Works at laptop size (1366×768) and phone size (Playwright tests).
- Backup made, and a restore into a separate test database checked complete.
- Local mode loads nothing from the internet.
- Test suites: 46 Vitest, 12 Playwright, 23 logger tests, all passing.
