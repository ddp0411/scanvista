# API

Base path `/api/v1`. JSON, UTF-8. Errors always look like:
```json
{ "error": { "code": "validation_error", "message": "ts must include a UTC offset ..." } }
```
Common codes: `400 validation_error / bad_request`, `401 unauthorized / invalid_key`, `403 forbidden`,
`404 not_found`, `409 conflict`, `413 too_large`, `429 rate_limited` (with `Retry-After`), `500 internal_error`.

Two kinds of callers:
- **Logger** (device API key): `Authorization: Bearer sv_live_...`. Only `/ingest` and `/device/config`.
- **Browser** (session cookie from Better Auth at `/api/auth/*`). Role needed is shown per route.
  Roles: viewer < operator < admin. Every query only sees the user's own organisation.

---

## Logger endpoints

### `POST /api/v1/ingest`
Headers: `Authorization: Bearer <key>`, `Content-Type: application/json`, optional `Content-Encoding: gzip`.
Limits: 1–500 readings, 1 MB on the wire, 8 MB unzipped, 60 requests/min per key (`INGEST_RATE_PER_MIN`).

Schema 1 (logger v2):
```json
{
  "schema": 1,
  "logger": { "version": "2.0.0", "hostname": "PLANT-LAPTOP-01" },
  "device": { "channel_count": 24, "slave_id": 1 },
  "readings": [
    { "ts": "2026-12-10T10:15:00+05:30", "ambient": 28.5,
      "channels": [ { "ch": 1, "value": 250.6, "status": "OK" },
                    { "ch": 2, "value": null,  "status": "OPEN" } ] }
  ]
}
```
- The device is the one the key belongs to; names in the body are ignored.
- `ts` must have a UTC offset and be at most 10 minutes in the future.
- `status`: `OK OPEN OVER UNDER SKIP BAD DISABLED`. `value` is a number when OK, otherwise `null`.
  Channels not sent are stored as DISABLED.
- Duplicate `(device, ts)` are ignored, so retries are safe.

Legacy format (logger v1, `http_post_url`) is also accepted, one reading per request. A timestamp without an
offset is read in the site's time zone; `RESERVED` and unknown statuses become `BAD`:
```json
{ "device": "Masibus-85XX-Scanner", "timestamp": "2026-12-10T10:15:00", "ambient": 28.5,
  "channels": [ { "ch": 1, "name": "Furnace Top", "unit": "°C", "value": 250.6, "status": "OK" } ] }
```

Responses: `200 {"accepted": 498, "duplicates": 2}` · `400` invalid (logger saves the batch in `rejected/`) ·
`401` key wrong or revoked · `413` too large (logger halves its batch) · `429` slow down · `5xx` retry later.

### `GET /api/v1/device/config`
```json
{ "device_name": "Scanner 1", "site_name": "Main Plant", "timezone": "Asia/Kolkata",
  "channel_count": 24, "interval_s": 5,
  "channels": [ { "ch": 1, "name": "Furnace Top", "unit": "°C", "decimals": 1, "enabled": true } ] }
```

---

## App endpoints (session cookie)

Times in queries are ISO-8601 (`2026-12-10T00:00:00+05:30` or `...Z`). `ch` is a list like `1,2,5`.

| Method & path | Role | Notes |
|---|---|---|
| `GET /api/health` | public | `{"status":"ok","db":"ok"}` for monitoring |
| `GET /me` | viewer | `{me}`: current user, role, organisation |
| `GET /devices` | viewer | devices with online flag, active alarms, faults, min/max now, active run |
| `POST /devices` | admin | `{siteId, name, model?, serialNo?, slaveId?, channelCount: 16\|24, intervalS?, firmwareNote?, isActive?}`; creates its channels |
| `GET /devices/:id` | viewer | one device |
| `PATCH /devices/:id` | admin | any field of POST |
| `DELETE /devices/:id` | admin | only if it has no readings (otherwise set `isActive: false`) |
| `GET /devices/:id/latest` | viewer | `{serverTime, device, channels, reading:{ts, vals[24], status[24], ambient}, alarms, spark:{ts[], vals[][]}, activeRun}` (spark = last 30 min, 1-min averages) |
| `GET /devices/:id/series?from&to&ch&bucket=auto` | viewer | `bucket`: `auto raw 1m 5m 15m 1h 6h 1d`. Returns `{bucket, from, to, ts[], ambient[], channels:[{ch, avg[], min[], max[], status[]}], stats:[{ch,min,avg,max,count}]}`; `null` = gap or fault |
| `GET /devices/:id/export?from&to&ch&format=csv\|xlsx&interval=raw\|1m\|5m\|1h&run` | viewer | streamed file; add `estimate=1` to get `{rows}` first. XLSX limit 1,048,566 rows (pick an average) |
| `GET /devices/:id/channels` | viewer | channel settings |
| `PUT /devices/:id/channels` | admin | `{channels:[{chNo, name, unit, decimals, enabled, lowLimit, highLimit, hysteresis}]}` (audited) |
| `GET /devices/:id/keys` | admin | keys without the secret (prefix, label, last used, revoked) |
| `POST /devices/:id/keys` | admin | `{label?}` → `{key: "sv_live_...", ...}` — the only time the full key is shown |
| `DELETE /keys/:id` | admin | revoke |
| `POST /devices/:id/runs` | operator | `{name, notes?}` start a run (409 if one is active) |
| `GET /runs?device&active` | viewer | runs |
| `PATCH /runs/:id` | operator | `{action:"stop"}` or `{name?, notes?}` |
| `GET /alarms?device&ch&type&active&from&to&limit&format=json\|csv` | viewer | alarm log (CSV download with `format=csv`) |
| `POST /alarms/:id/ack` | operator | `{note?}` |
| `GET /sites` · `POST /sites` | viewer · admin | `{name, location?, timezone}` |
| `PATCH /sites/:id` · `DELETE /sites/:id` | admin | delete only when it has no devices |
| `GET /users` · `POST /users` · `PATCH /users` | admin | POST `{email, name, role, password}`; PATCH `{userId, role?, disabled?, name?, password?}` |
| `GET /settings/org` · `PUT /settings/org` | viewer · admin | `{name?, timezone?, logoDataUrl?}` (PNG/JPEG data URL, shown on Excel exports) |
| `GET /settings/smtp` · `PUT /settings/smtp` | admin | `{host, port, secure, username?, password?, fromAddress}`; password is never returned; GET also returns the outbox queue counts |
| `POST /settings/smtp/test` | admin | `{to}` tries to send a test email now → `{sent:true}`, or `{sent:false, queued:true, error}` (it stays queued) |
| `GET /me/notifications` · `PUT` | viewer | `{alarmEmail, dailyReport}` |
| `GET /devices/:id/report-schedule` · `PUT` | viewer · admin | `{timeLocal:"08:00", recipients:[...], enabled}` |
| `POST /devices/:id/report-schedule/send` | admin | `{date?: "YYYY-MM-DD"}` sends that day's report now (default yesterday) |
| `GET /audit?entity&user&from&to&limit` | admin | audit log |

## Export layout
- Columns: `Date | Time | <name (unit)> … | Ambient`. Date `DD-MM-YYYY`, time `HH:mm:ss`, in the site's time zone.
- Numbers are real numbers rounded to the channel's decimals. Faults are text (`OPEN`, `OVER` …), red in Excel.
  Averaged rows with no good reading in the interval show `FAULT`.
- XLSX adds a title block (organisation, device, site, range, time zone, generated at) above the header row,
  frozen header, filters and column widths. CSV starts directly with the header row (UTF-8 with BOM).
- File name: `ScanVista_<device>[_<run>]_<YYYY-MM-DD>_to_<YYYY-MM-DD>.csv|xlsx`.
