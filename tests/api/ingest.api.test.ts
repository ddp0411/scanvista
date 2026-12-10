/**
 * End-to-end API test against a running app (default http://localhost:3000, or API_TEST_URL).
 * Creates its own device, key and viewer user, and deletes them afterwards.
 * Start the app first:  pnpm dev   (dev DB from docker-compose.dev.yml)
 */
import { gzipSync } from "node:zlib";
import ExcelJS from "exceljs";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatDate, formatTime } from "@/lib/time";

const BASE = process.env.API_TEST_URL ?? "http://localhost:3000";
const ADMIN = { email: process.env.ADMIN_EMAIL ?? "admin@example.com", password: process.env.ADMIN_PASSWORD ?? "" };
const TAG = `zz-api-test-${Date.now()}`;
const VIEWER = { email: `${TAG}@example.com`, password: "viewer-pass-123" };

const up = await fetch(`${BASE}/api/health`).then((r) => r.ok).catch(() => false);
if (!up) console.warn(`\n[api tests] SKIPPED: no app answering at ${BASE}. Start it with "pnpm dev".\n`);

async function login(email: string, password: string): Promise<string> {
  const r = await fetch(`${BASE}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ email, password }),
  });
  expect(r.status, `login ${email}`).toBe(200);
  return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

function client(cookie: string) {
  return async (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers: Record<string, string> = { Cookie: cookie, Origin: BASE, ...(init.headers as Record<string, string>) };
    let body = init.body;
    if (init.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(init.json);
    }
    return fetch(`${BASE}${path}`, { ...init, headers, body });
  };
}

const ingest = (key: string, payload: unknown, gzip = false) =>
  fetch(`${BASE}/api/v1/ingest`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(gzip ? { "Content-Encoding": "gzip" } : {}),
    },
    body: gzip ? gzipSync(JSON.stringify(payload)) : JSON.stringify(payload),
  });

// Five readings, 5 s apart, ending 2 minutes ago. CH1 rises, CH2 is OPEN on the 3rd reading.
const T0 = Math.floor((Date.now() - 2 * 60_000) / 5000) * 5000 - 4 * 5000;
const tsOf = (i: number) => new Date(T0 + i * 5000);
const offsetIso = (d: Date) => {
  // e.g. 2026-12-10T10:15:05+05:30 (IST), like the logger sends
  const ist = new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 19);
  return `${ist}+05:30`;
};
const READINGS = Array.from({ length: 5 }, (_, i) => ({
  ts: offsetIso(tsOf(i)),
  ambient: 30 + i / 10,
  channels: [
    { ch: 1, value: 100 + i * 1.25, status: "OK" },
    i === 2 ? { ch: 2, value: null, status: "OPEN" } : { ch: 2, value: 55.55 + i, status: "OK" },
    { ch: 3, value: -12.5, status: "OK" },
  ],
}));

describe.skipIf(!up)("ingest, export, alarms and permissions over HTTP", () => {
  let admin: ReturnType<typeof client>;
  let deviceId = "";
  let key = "";
  let tz = "Asia/Kolkata";
  const sql = postgres(process.env.DATABASE_URL ?? "postgres://scanvista:scanvista@localhost:5433/scanvista", { max: 1, onnotice: () => {} });

  beforeAll(async () => {
    admin = client(await login(ADMIN.email, ADMIN.password));
    const { sites } = await (await admin("/api/v1/sites")).json();
    tz = sites[0].timezone;
    const r = await admin("/api/v1/devices", { method: "POST", json: { siteId: sites[0].id, name: TAG, channelCount: 24, intervalS: 5 } });
    expect(r.status).toBe(201);
    deviceId = (await r.json()).device.id;
    const k = await admin(`/api/v1/devices/${deviceId}/keys`, { method: "POST", json: { label: "api test" } });
    expect(k.status).toBe(201);
    key = (await k.json()).key;
    expect(key).toMatch(/^sv_live_/);
  });

  afterAll(async () => {
    if (deviceId) {
      await sql`delete from readings where device_id = ${deviceId}`;
      await sql`delete from readings_1m where device_id = ${deviceId}`;
      await sql`delete from devices where id = ${deviceId}`;
    }
    await sql`delete from "user" where email = ${VIEWER.email}`;
    await sql.end();
  });

  it("accepts a gzip schema-1 batch and ignores duplicates", async () => {
    let r = await ingest(key, { schema: 1, logger: { version: "test" }, readings: READINGS }, true);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ accepted: 5, duplicates: 0 });
    r = await ingest(key, { schema: 1, readings: READINGS.slice(1, 3) });
    expect(await r.json()).toEqual({ accepted: 0, duplicates: 2 });
  });

  it("accepts the legacy single-reading format (naive local time)", async () => {
    const t = new Date(T0 - 60_000);
    const naive = offsetIso(t).slice(0, 19);
    const r = await ingest(key, { device: "x", timestamp: naive, ambient: 29, channels: [{ ch: 1, name: "a", unit: "°C", value: 99, status: "OK" }] });
    expect(r.status).toBe(200);
    const [row] = await sql`select ts from readings where device_id = ${deviceId} and ts = ${t.toISOString()}::timestamptz`;
    expect(row, "legacy reading stored at the right UTC instant").toBeTruthy();
  });

  it("rejects bad input with clear errors", async () => {
    expect((await ingest("sv_live_wrongwrongwrongwrongwrongwrong", { schema: 1, readings: READINGS })).status).toBe(401);
    const noOffset = await ingest(key, { schema: 1, readings: [{ ts: "2026-12-10T10:00:00", channels: [] }] });
    expect(noOffset.status).toBe(400);
    expect(JSON.stringify(await noOffset.json())).toMatch(/offset/);
    expect((await ingest(key, { nonsense: true })).status).toBe(400);
  });

  it("serves latest values and a raw series", async () => {
    const latest = await (await admin(`/api/v1/devices/${deviceId}/latest`)).json();
    expect(latest.reading.vals[0]).toBe(105);
    const from = new Date(T0 - 1000).toISOString();
    const to = new Date(T0 + 30_000).toISOString();
    const s = await (await admin(`/api/v1/devices/${deviceId}/series?from=${from}&to=${to}&ch=1,2&bucket=raw`)).json();
    expect(s.bucket).toBe("raw");
    const ch1 = s.channels.find((x: { ch: number }) => x.ch === 1);
    expect(ch1.avg.filter((v: number | null) => v != null)).toEqual([100, 101.25, 102.5, 103.75, 105]);
    const ch2 = s.channels.find((x: { ch: number }) => x.ch === 2);
    expect(ch2.avg[2]).toBeNull(); // fault -> gap in the chart
    expect(ch2.status[2]).toBe(1); // OPEN
  });

  it("exports CSV with the logger layout, values and fault codes", async () => {
    const from = new Date(T0).toISOString();
    const to = new Date(T0 + 25_000).toISOString();
    const r = await admin(`/api/v1/devices/${deviceId}/export?from=${from}&to=${to}&ch=1,2,3&format=csv`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toMatch(/attachment; filename=.*\.csv/);
    const lines = (await r.text()).replace(/^﻿/, "").trim().split(/\r\n/);
    expect(lines[0]).toBe("Date,Time,CH01 (°C),CH02 (°C),CH03 (°C),Ambient");
    expect(lines).toHaveLength(6);
    const t2 = tsOf(2);
    expect(lines[3]).toBe(`${formatDate(t2, tz)},${formatTime(t2, tz)},102.5,OPEN,-12.5,30.2`);
    expect(lines[1].split(",")[3]).toBe("55.6"); // 55.55 shown with 1 decimal
  });

  it("exports XLSX with real numbers and fault text in red", async () => {
    const from = new Date(T0).toISOString();
    const to = new Date(T0 + 25_000).toISOString();
    const r = await admin(`/api/v1/devices/${deviceId}/export?from=${from}&to=${to}&ch=1,2&format=xlsx`);
    expect(r.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await r.arrayBuffer()) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    let header = 0;
    ws.eachRow((row, n) => {
      if (row.getCell(1).value === "Date" && !header) header = n;
    });
    expect(header).toBeGreaterThan(0);
    const data = (i: number) => ws.getRow(header + 1 + i);
    expect(data(0).getCell(3).value).toBe(100);
    expect(typeof data(4).getCell(3).value).toBe("number");
    const fault = data(2).getCell(4);
    expect(fault.value).toBe("OPEN");
    expect(String(fault.font?.color?.argb ?? "")).toMatch(/^FF(C|D|E)/i); // red
  });

  it("opens a HIGH alarm above the limit and closes it below", async () => {
    const chs = (await (await admin(`/api/v1/devices/${deviceId}/channels`)).json()).channels;
    const body = chs.map((c: Record<string, unknown>) => ({
      chNo: c.chNo,
      name: c.name,
      unit: c.unit,
      decimals: c.decimals,
      enabled: c.enabled,
      lowLimit: c.lowLimit,
      highLimit: c.chNo === 1 ? 110 : c.highLimit,
      hysteresis: c.hysteresis,
    }));
    expect((await admin(`/api/v1/devices/${deviceId}/channels`, { method: "PUT", json: { channels: body } })).status).toBe(200);
    const at = (s: number) => offsetIso(new Date(T0 + s * 1000));
    await ingest(key, { schema: 1, readings: [{ ts: at(30), channels: [{ ch: 1, value: 120.5, status: "OK" }] }] });
    let list = (await (await admin(`/api/v1/alarms?device=${deviceId}&type=HIGH`)).json()).alarms;
    expect(list).toHaveLength(1);
    expect(list[0].endedAt).toBeNull();
    await ingest(key, { schema: 1, readings: [{ ts: at(35), channels: [{ ch: 1, value: 109.9, status: "OK" }] }] }); // inside hysteresis
    list = (await (await admin(`/api/v1/alarms?device=${deviceId}&type=HIGH`)).json()).alarms;
    expect(list[0].endedAt).toBeNull();
    await ingest(key, { schema: 1, readings: [{ ts: at(40), channels: [{ ch: 1, value: 100, status: "OK" }] }] });
    list = (await (await admin(`/api/v1/alarms?device=${deviceId}&type=HIGH`)).json()).alarms;
    expect(list[0].endedAt).not.toBeNull();
    expect(list[0].peakValue).toBe(120.5);
  });

  it("a viewer can read but not change settings", async () => {
    const r = await admin("/api/v1/users", { method: "POST", json: { email: VIEWER.email, name: "API Viewer", role: "viewer", password: VIEWER.password } });
    expect(r.status).toBe(201);
    const viewer = client(await login(VIEWER.email, VIEWER.password));
    expect((await viewer("/api/v1/devices")).status).toBe(200);
    expect((await viewer(`/api/v1/devices/${deviceId}`, { method: "PATCH", json: { name: "hacked" } })).status).toBe(403);
    expect((await viewer(`/api/v1/devices/${deviceId}/keys`, { method: "POST", json: {} })).status).toBe(403);
    expect((await viewer("/api/v1/settings/smtp")).status).toBe(403);
  });

  it("a revoked key gets 401", async () => {
    const keys = (await (await admin(`/api/v1/devices/${deviceId}/keys`)).json()).keys;
    expect((await admin(`/api/v1/keys/${keys[0].id}`, { method: "DELETE" })).status).toBe(200);
    expect((await ingest(key, { schema: 1, readings: [{ ts: offsetIso(new Date(T0 + 50_000)), channels: [] }] })).status).toBe(401);
  });
});
