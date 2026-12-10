# Connect the logger to ScanVista

The logger (`logger/masibus_logger.py`) reads the scanner and uploads to ScanVista. Wiring, scanner settings and
the logger window are described in [logger/README.md](../logger/README.md). This page is the ScanVista part.

## 1. In ScanVista (admin)
1. **Settings → Sites**: create the site with the right time zone (default Asia/Kolkata).
2. **Settings → Devices → Add device**: name, site, 16 or 24 channels, slave ID, interval (5 s).
3. **Channels**: names, units, decimals, which channels are on, low/high alarm limits. Paste a list of names to
   fill them all at once.
4. **API keys → New key**. Copy the key now; it is shown only once. The dialog also shows the lines to paste
   into `logger_config.json`.

## 2. On the logger PC
1. Install Python 3 (tick "Add python.exe to PATH").
2. Copy the `logger` folder to e.g. `C:\ScannerLogger` (`masibus_logger.py`, `START_LOGGER.bat`,
   `logger_config.example.json`).
3. Copy `logger_config.example.json` to `logger_config.json` (or start the logger once; it creates one) and set:
   ```json
   "port": "COM3",
   "channel_count": 24,
   "platform_url": "http://localhost:3000",
   "platform_api_key": "sv_live_...",
   "upload_enabled": true
   ```
   `platform_url` is `http://localhost:3000` when ScanVista runs on the same laptop, `http://<pc-ip>:3000` for
   another PC on the LAN, `https://<domain>` in the cloud.
4. Check: `START_LOGGER.bat --check-platform` → `OK: connected as device 'Scanner 1' at site 'Main Plant' ...`
5. Double-click `START_LOGGER.bat`, press **Start**. The bottom line shows
   `Cloud: ✓ uploaded 10:15:05 | queued 0`. The device turns **Online** in ScanVista within a few seconds.
6. Start it at sign-in: Win+R → `shell:startup` → put a shortcut to `START_LOGGER.bat` there.

Channel names, units, decimals and on/off are now managed in ScanVista; the logger copies them within 10 minutes.

## 3. Old data
Send the logger's existing daily CSV files:
```
START_LOGGER.bat --upload-csv logs\scanner_2026-11-*.csv logs\scanner_2026-12-*.csv
```
Safe to repeat. If the CSV column names don't match the current channel names and the columns are not all
channels in order, give the channel numbers: `--csv-channels 1,2,3,5,8`.

## 4. Status line and what to do
| Status | Meaning | Do |
|---|---|---|
| `Cloud: ✓ uploaded 10:15:05 \| queued 0` | all good | – |
| `Cloud: offline, 1,234 queued` | ScanVista can't be reached (network, server off) | nothing is lost; check the network / `START_SCANVISTA.bat`. It catches up by itself. |
| `Cloud: server error 500, 20 queued` | ScanVista had a problem | check `docker compose --profile local logs app` |
| `Cloud: API key rejected` | key revoked or mistyped | new key in ScanVista, put it in `logger_config.json`, restart the logger |
| `Cloud: off (set platform_url ...)` | not configured | step 2.3 |
| Files in `rejected\` | the platform refused some readings as invalid | send the file to support; usually a wrong PC clock (readings in the future) |

The queue (`outbox.sqlite3`) keeps up to 30 days of readings while offline (`outbox_max_days`).
Keep the PC clock correct: ScanVista refuses readings more than 10 minutes in the future.

## Still using the old logger (v1)?
It works as is: set `"http_post_url": "http://<server>:3000/api/v1/ingest"` and
`"http_headers": {"Content-Type": "application/json", "Authorization": "Bearer sv_live_..."}`. Readings are sent one
by one with no queue, so anything sent while the server is down is lost (the CSV still has it: use
`--upload-csv` after upgrading).
