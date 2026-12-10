# Masibus 85XX+ 16/24-channel scanner logger (PT100 / RTD)

Reads all 16 or 24 channels (plus ambient) from the scanner over RS485 (Modbus RTU) through the PPI i485 USB converter. It shows them live, saves them to a daily CSV file, lets you download any day(s) as a formatted Excel (.xlsx) file, and uploads every reading to the **ScanVista** web platform (with a disk queue, so nothing is lost when the network is down). It can also send readings to another platform.

## 1. Install (once)
1. Install Python 3 from python.org. During setup, tick **"Add python.exe to PATH"**.
2. Put `masibus_logger.py` and `START_LOGGER.bat` in one folder, e.g. `C:\ScannerLogger`.
3. Double-click **START_LOGGER.bat**. It installs `pyserial` and `openpyxl` and opens the logger window.
   No internet on the plant PC? Put the two `.whl` files in a `wheels` folder next to the .bat
   (download them elsewhere with `pip download pyserial openpyxl -d wheels`).
4. To start it automatically, put a shortcut to `START_LOGGER.bat` in the Startup folder
   (Win+R → `shell:startup`).

## 2. Wiring
- Use the scanner's **COM-1** RS485 port. COM-1 is the Modbus slave port. COM-2 (optional) is a master port and will not answer.
- Converter **A+** → scanner RS485 **+ (D+/A)**, converter **B−** → scanner **− (D−/B)**, **GND** → RS485 common if the scanner has one.
- Use shielded twisted pair. Earth the shield at one end only.
- If nothing answers, swap A and B.

## 3. Scanner settings (front panel, CM.CONF menu)
| Display | Meaning | Factory default |
|---|---|---|
| `Sr.no` | Unit ID (slave ID) | 1 |
| `C1.b.r.` | COM-1 baud rate (0=9600, 1=19200, 2=57600) | 1 = **19200** |
| `C1.Pr` | COM-1 parity (0=None/2 stop, 1=Odd/1, 2=Even/1, 3=None/1, 4=Odd/2, 5=Even/2) | 1 = **Odd, 1 stop bit** |

The logger starts with these defaults. If you don't know the settings, press **Auto-detect settings**. It tries every baud/parity combination and slave IDs 1–10 (about a minute), then fills in what it finds.

## 4. Using it
1. Choose the port (**COM3**) and **Channels** (16 or 24, to match your scanner), then press **Start**.
2. Tiles turn green with live values. **OPEN / OVER / UNDER / SKIP** shows in red. Those are the scanner's own sensor fault codes.
3. CSV files go to the `logs` folder: `scanner_YYYY-MM-DD.csv`, one row per reading, with Date, Time, 24 channels and Ambient.
4. Untick **Save CSV** to view without logging.
5. **Download Excel (.xlsx)**: select one or more daily CSV files (Ctrl+click for several days) and choose where to save. You get one sheet with real timestamps and numbers, frozen headers, filters, and fault codes in red.

From the command line: `python masibus_logger.py --export-xlsx logs\scanner_2026-12-10.csv logs\scanner_2026-12-11.csv -o week.xlsx`

Console mode (no window): `python masibus_logger.py --nogui`
Detect settings only: `python masibus_logger.py --detect`

## 5. Channel names, units, decimals
The first run creates `logger_config.json` next to the script. Edit it with Notepad while the logger is closed:
```json
"channels": [
  {"name": "Furnace Top", "unit": "°C", "decimals": 1, "enabled": true},
  ...
]
```
- `enabled: false` hides a channel and leaves it out of the CSV.
- If the columns change during the day (a channel renamed or switched on/off), the logger starts a new file
  `scanner_YYYY-MM-DD_2.csv` so one file never mixes two layouts.
- **With ScanVista you don't need to edit this by hand:** names, units, decimals and on/off set in the web app
  (Settings → Devices → Channels) are copied into `logger_config.json` within 10 minutes. Alarm limits stay on the platform.

## PT100 / RTD notes
- The RTD type and °C/°F are set on the scanner itself (IN.CONF menu). The logger just reads the value the scanner calculates, so set the input type there.
- Values are logged with 1 decimal by default, which matches the PT100 display resolution. Change `decimals` per channel if needed.
- A broken or disconnected PT100 shows as **OPEN** (manual Appendix A).

## 6. How values are read (from the manual, section 10.3)
- Function code **04** (Read Input Registers).
- `data_mode: "float"` (default) reads registers **32001** onwards (2 per channel). These hold the real value with the decimal point, as "swap float". The word order is detected automatically.
- `data_mode: "integer"` reads **30001** onwards (one per channel) and divides by 10^`decimals`. Use this if the float registers aren't available. The logger also switches to it automatically if the scanner rejects them.
- Status always comes from the integer registers 30001+: 32764 Skip, 32765 Under, 32766 Over, 32767 Open.
- Ambient is register 30025. It's shown ÷10, which is an assumption: compare it with the display.

**Check:** compare a few tiles with the scanner's display on the first run.

## 7. Uploading to ScanVista
1. In ScanVista: **Settings → Devices → API keys → New key**. Copy the key (it is shown once).
2. Close the logger and add to `logger_config.json` (see `logger_config.example.json`):
   ```json
   "platform_url": "http://localhost:3000",
   "platform_api_key": "sv_live_...",
   "upload_enabled": true
   ```
   Use `http://<server-ip>:3000` if ScanVista runs on another PC, or `https://your-domain` in the cloud.
3. Check it: `START_LOGGER.bat --check-platform` → `OK: connected as device 'Scanner 1' ...`
4. Start the logger. The status line at the bottom shows `Cloud: ✓ uploaded 10:15:05 | queued 0`.

How it works:
- Every reading is saved to `outbox.sqlite3` first, then a background thread uploads up to `upload_batch_size`
  (200) readings per request, gzip-compressed. Uploaded readings are removed from the queue.
- Network or server down → `Cloud: offline, 1,234 queued`. It retries after 2 s, 4 s, 8 s … up to every 5 minutes,
  and sends everything when the connection is back. The queue survives restarts and power cuts.
  Readings older than `outbox_max_days` (30) are dropped from the queue with a warning.
- **API key rejected** (key revoked or mistyped): uploads stop. Fix the key and restart the logger.
- A batch the platform refuses as invalid is saved in the `rejected\` folder so it is not retried for ever.
- Timestamps include the PC's UTC offset, e.g. `2026-12-10T10:15:05+05:30`. Keep the PC clock right
  (Windows time sync, or set it by hand when there is no internet).
- Re-sending the same reading is harmless: the platform ignores duplicates.
- Optional: send the same data to more servers with
  `"extra_platforms": [{"url": "https://cloud.example.com", "api_key": "sv_live_..."}]`.

### Send old CSV logs (backfill)
```
START_LOGGER.bat --upload-csv logs\scanner_2026-12-*.csv
```
Columns are matched to channels by name (`logger_config.json`), then by `CHnn`, then in order. If that is
ambiguous, say which channel each column is: `--csv-channels 1,2,3,5,8`. Running it twice is safe.

### Other platforms (unchanged)
- `"http_post_url": "https://your-server/api/readings"`: every reading is also POSTed as JSON (one reading per
  request, no queue). Add auth with `"http_headers": {"Content-Type": "application/json", "Authorization": "Bearer ..."}`.
  ScanVista accepts this format too, but the `platform_url` upload above is better (batches + disk queue).
- `"api_server_port": 8085`: your platform can instead GET `http://<laptop-ip>:8085/api/latest`. Allow it through
  Windows Firewall when Windows asks.

JSON format:
```json
{"device": "Masibus-85XX-Scanner", "timestamp": "2026-12-10T10:15:00+05:30", "ambient": 28.5,
 "channels": [{"ch": 1, "name": "Furnace Top", "unit": "°C", "value": 250.6, "status": "OK"}, ...]}
```

## 8. Troubleshooting (converter LEDs)
- **TX blinks, RX stays off:** the scanner isn't replying. Check A/B polarity, that you're on COM-1, then run Auto-detect.
- **TX and RX both blink but you get CRC errors:** wrong baud or parity.
- **No LED activity:** wrong COM port. Check Device Manager → Ports.
- **"exception 2: illegal data address":** the device answered but doesn't have that register. Set `data_mode` to `"integer"`.

## Tests
`python -m unittest discover -s tests -v` (standard library only; pyserial is not needed for the tests).

## Optional: a standalone .exe
`pip install pyinstaller` then `pyinstaller --onefile --noconsole masibus_logger.py`. The exe ends up in `dist\`.
