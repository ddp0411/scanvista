# Move from the laptop (local) to a VPS (cloud)

Everything (users, devices, API keys, channel settings, readings, alarms) moves with one database backup.
The loggers keep their API keys; only the address changes.

## 1. Prepare the VPS
Follow [deploy-vps.md](deploy-vps.md) up to filling in `.env`, but **don't start the app yet**:
```bash
docker compose --profile cloud up -d db backup
```

## 2. Take a fresh backup on the laptop
In `C:\ScanVista`:
```
docker compose --profile local exec backup sh /scripts/backup.sh
```
The newest file is in `C:\ScanVista\backups\daily\`. Copy it to the VPS:
```
scp C:\ScanVista\backups\daily\scanvista_2026-12-20_1030.dump root@<vps>:/opt/scanvista/backups/daily/
```

## 3. Restore it on the VPS
```bash
cd /opt/scanvista
docker compose --profile cloud exec -e FORCE=yes backup sh /scripts/restore.sh /backups/daily/scanvista_2026-12-20_1030.dump
docker compose --profile cloud up -d
```
The restore prints the number of readings, devices and users; compare with the laptop. Sign in at
`https://<domain>` with the same accounts as on the laptop.

## 4. Point the loggers at the cloud
In each laptop's `logger_config.json` (close the logger first):

**Option A – cloud only**
```json
"platform_url": "https://scanvista.example.com"
```

**Option B – both** (the plant keeps a local view when the internet is down):
```json
"platform_url": "http://localhost:3000",
"extra_platforms": [ { "url": "https://scanvista.example.com", "api_key": "<the same sv_live_ key>" } ]
```
Each target has its own queue, so the cloud catches up by itself after an internet outage.
With option B turn off email on one of the two (Settings → Email alerts → clear SMTP), or people get every alarm twice.

Start the logger and run `START_LOGGER.bat --check-platform`.

## 5. Fill the gap
Readings taken between the backup (step 2) and the switch (step 4) are only on the laptop. Send them from the
logger's CSV files; duplicates are ignored, so it is safe to include the whole day:
```
START_LOGGER.bat --upload-csv logs\scanner_2026-12-20.csv
```
(With option B and the extra platform added, those readings were not queued for the cloud either, so do this too.)

## 6. Finish
- In the cloud app check **Settings → Organisation** (time zone), **Email alerts** (SMTP), and that the devices show **Online**.
- Keep the laptop install running (option B) or stop it: `docker compose --profile local down` (data stays).
