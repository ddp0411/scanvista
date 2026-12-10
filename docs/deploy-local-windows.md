# Run ScanVista on the plant laptop (Windows)

Stage 1: everything runs on the Windows laptop that has the scanner's USB converter (or on another PC on the
plant LAN). No internet is needed once it is installed. Other PCs and phones on the same network open
`http://<laptop-ip>:3000`.

Two ways: **A. Docker Desktop** (recommended) or **B. native** (no Docker allowed).

---

## A. Docker Desktop (recommended)

### What you need
- Windows 10/11 64-bit, 8 GB RAM or more, SSD, ~10 GB free.
- Docker Desktop with the WSL 2 backend. In Docker Desktop **Settings → General**, tick
  **Start Docker Desktop when you sign in**.
- The first install needs internet (to download images), or the offline package below.

### Install
1. Copy the `scanvista` folder to `C:\ScanVista`.
2. Double-click **`START_SCANVISTA.bat`**. The first time it creates `.env` and opens it in Notepad. Set:
   | Setting | Example |
   |---|---|
   | `APP_URL` | `http://192.168.1.50:3000` (the laptop's LAN address; used in email links) |
   | `BETTER_AUTH_SECRET` | a long random string. Make one in PowerShell: `[Convert]::ToBase64String((1..32 \| % {Get-Random -Max 256}))` |
   | `POSTGRES_PASSWORD` | any strong password (only used inside Docker) |
   | `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | the first admin login |
   | `ORG_NAME`, `DEFAULT_TIMEZONE` | your company, `Asia/Kolkata` |
   | `SEED_DEMO_DEVICE` | `true` creates "Main Plant / Scanner 1" with 24 channels |
   Save and close Notepad.
3. Double-click **`START_SCANVISTA.bat`** again. It builds the app image (first time only, a few minutes),
   starts the app, database and backup containers, waits until the app answers, and opens the browser.
   It also prints the addresses other PCs can use.
4. Sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Change the password in **My account**.

### Let other PCs and phones in
1. Give the laptop a fixed IP (DHCP reservation in the router, or a static IP).
2. Allow port 3000 on **Private** networks only. In an admin PowerShell:
   ```powershell
   New-NetFirewallRule -DisplayName "ScanVista 3000" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
   ```
   Make sure the plant network is set to **Private** in Windows (Settings → Network → Properties).
3. Open `http://<laptop-ip>:3000` on another PC or phone.

### Keep it running
- Power: **Settings → System → Power** → never sleep when plugged in. Turn off "USB selective suspend"
  (Control Panel → Power Options → Advanced) so the RS485 converter is not switched off.
- After a reboot: Docker Desktop starts at sign-in and brings the containers back by itself
  (`restart: unless-stopped`). For an unattended PC, enable automatic sign-in or run Docker Desktop
  as a service. The logger starts from the Startup folder (see [logger-setup.md](logger-setup.md)).
- Windows updates: set active hours, so updates don't restart the laptop in the middle of a shift.

### Backups
- The `backup` container writes `C:\ScanVista\backups\daily\scanvista_<date>_<time>.dump` every night at
  `BACKUP_TIME` (02:00), keeps 30 daily + 8 weekly (Sunday) copies. If the laptop was off at 02:00, the backup
  runs as soon as it is back on.
- Copy the `backups` folder to a USB drive or network share once a week (e.g. a Task Scheduler job with
  `robocopy C:\ScanVista\backups \\server\share\scanvista-backups /MIR`).
- Backup now: `docker compose --profile local exec backup sh /scripts/backup.sh`
- **Test a restore** (does not touch the live data; restores into a separate database and prints row counts):
  ```
  docker compose --profile local exec -e RESTORE_DB=scanvista_restoretest backup sh /scripts/restore.sh /backups/daily/<file>.dump
  docker compose --profile local exec db psql -U scanvista -d postgres -c "drop database scanvista_restoretest"
  ```
- **Real restore** (replaces the live database):
  ```
  docker compose --profile local stop app
  docker compose --profile local exec -e FORCE=yes backup sh /scripts/restore.sh /backups/daily/<file>.dump
  docker compose --profile local start app
  ```

### Everyday commands (in `C:\ScanVista`)
```
docker compose --profile local ps                 # what is running
docker compose --profile local logs -f app        # app log
docker compose --profile local restart app        # restart the app
docker compose --profile local down               # stop everything (data stays in the dbdata volume)
docker compose --profile local up -d --build      # after updating the files: rebuild and start
```
Where data lives: database in the Docker volume `scanvista_dbdata`; report files in `C:\ScanVista\data`;
backups in `C:\ScanVista\backups`. `docker compose down -v` **deletes the database** — don't use `-v`.

### Offline install (plant PC without internet)
On a PC with internet and Docker, in the `scanvista` folder:
```
docker compose --profile local build app
docker pull timescale/timescaledb:latest-pg17
docker save scanvista-app:latest timescale/timescaledb:latest-pg17 -o scanvista-images.tar
```
Copy the folder including `scanvista-images.tar` to the plant PC. `START_SCANVISTA.bat` loads the images from the
file when the app image is missing.

---

## B. Native install (no Docker)

Use this only if Docker Desktop is not allowed. Same app, run by Node.js as a Windows service.

1. **PostgreSQL 17** from postgresql.org (EDB installer). Remember the `postgres` password. Port 5432.
2. **TimescaleDB** for PostgreSQL 17 on Windows: download the Windows zip from the TimescaleDB releases page,
   unzip, run `setup.exe` as administrator (it adds `timescaledb` to `shared_preload_libraries`), then restart
   the "postgresql-x64-17" service.
3. Create the database (SQL Shell / psql as `postgres`):
   ```sql
   CREATE USER scanvista WITH PASSWORD 'your-db-password' SUPERUSER;  -- superuser needed once for CREATE EXTENSION
   CREATE DATABASE scanvista OWNER scanvista;
   ```
4. **Node.js 24 LTS** from nodejs.org, then `npm install -g pnpm@12`.
5. Build the app (on any PC with internet, then copy the result):
   ```
   pnpm install
   pnpm build
   ```
   Make `C:\ScanVista\app` containing: everything in `.next\standalone\`, plus `.next\static` copied to
   `C:\ScanVista\app\.next\static`, plus `public` copied to `C:\ScanVista\app\public`, plus `src\db\migrations`
   copied to `C:\ScanVista\app\migrations`.
6. Create `C:\ScanVista\app\.env` from `.env.example` and add:
   ```
   DATABASE_URL=postgres://scanvista:your-db-password@localhost:5432/scanvista
   MIGRATIONS_DIR=C:\ScanVista\app\migrations
   DATA_DIR=C:\ScanVista\data
   PORT=3000
   HOSTNAME=0.0.0.0
   NODE_ENV=production
   ```
7. Test: `cd C:\ScanVista\app` then `node --env-file=.env server.js` → open http://localhost:3000.
8. Run it as a service with **NSSM** (nssm.cc), in an admin prompt:
   ```
   nssm install ScanVista "C:\Program Files\nodejs\node.exe" "--env-file=C:\ScanVista\app\.env" "C:\ScanVista\app\server.js"
   nssm set ScanVista AppDirectory C:\ScanVista\app
   nssm set ScanVista Start SERVICE_AUTO_START
   nssm set ScanVista AppStdout C:\ScanVista\logs\app.log
   nssm set ScanVista AppStderr C:\ScanVista\logs\app.log
   nssm start ScanVista
   ```
9. Firewall rule as in A.
10. Nightly backup with Task Scheduler (daily 02:00), action:
    ```
    "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe" -U scanvista -h localhost -Fc -f C:\ScanVista\backups\scanvista_%DATE:~-4%%DATE:~3,2%%DATE:~0,2%.dump scanvista
    ```
    (store the password in `%APPDATA%\postgresql\pgpass.conf`). Restore: see `scripts/restore.sh` for the
    steps (`timescaledb_pre_restore()`, `pg_restore`, `timescaledb_post_restore()`).
