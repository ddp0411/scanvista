/**
 * Fake Masibus 24-channel scanner + logger for development and demos.
 *
 *   pnpm simulate --key sv_live_xxx                 live: one reading every 5 s (schema 1 batches)
 *   pnpm simulate --key sv_live_xxx --legacy        live, old single-reading logger format
 *   pnpm simulate --backfill-days 30 --device <id>  write 30 days of history straight into the DB
 *
 * Options: --url http://localhost:3000  --interval 5  --channels 24  --batch 1
 *
 * Signal: each channel has its own base between 20 and 400 °C with slow drift
 * and noise. CH05 swings around 350 °C and crosses a 360 °C high limit every
 * ~20 minutes. CH07 goes OPEN for ~1 min every ~25 min, CH12 shows OVER now and then.
 */
import "dotenv/config";

type Status = "OK" | "OPEN" | "OVER" | "UNDER" | "SKIP" | "BAD" | "DISABLED";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const v = process.argv[i + 1];
  return v && !v.startsWith("--") ? v : "true";
}

const URL_BASE = (arg("url") ?? process.env.SIM_URL ?? "http://localhost:3000").replace(/\/$/, "");
const KEY = arg("key") ?? process.env.SV_API_KEY ?? "";
const INTERVAL = Number(arg("interval") ?? 5);
const NCH = Number(arg("channels") ?? 24);
const LEGACY = arg("legacy") === "true";
const BATCH = Number(arg("batch") ?? 1);

/** Deterministic pseudo-random in [0,1) from integers (so backfill and live line up). */
function hash01(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function simulate(ch: number, tMs: number): { value: number | null; status: Status } {
  const t = tMs / 1000;
  const step = Math.floor(t / INTERVAL);
  if (ch === 7 && Math.floor(t / 60) % 25 === 3) return { value: null, status: "OPEN" };
  if (ch === 12 && Math.floor(t / 60) % 97 === 11) return { value: null, status: "OVER" };
  const noise = (hash01(ch, step) - 0.5) * 0.8;
  let v: number;
  if (ch === 5) {
    v = 345 + 22 * Math.sin((2 * Math.PI * t) / 1200) + noise; // crosses 360 every ~20 min
  } else {
    const base = 20 + ((ch - 1) * 380) / 23;
    const drift = 6 * Math.sin((2 * Math.PI * t) / (3600 * (2 + (ch % 5))) + ch);
    const daily = 3 * Math.sin((2 * Math.PI * t) / 86400 + ch / 3);
    v = base + drift + daily + noise;
  }
  return { value: Math.round(v * 10) / 10, status: "OK" };
}

export function ambientAt(tMs: number): number {
  const t = tMs / 1000;
  return Math.round((29 + 4 * Math.sin((2 * Math.PI * t) / 86400)) * 10) / 10;
}

function isoWithOffset(d: Date): string {
  // Indian Standard Time offset, like the logger on a plant laptop.
  const off = 330;
  const local = new Date(d.getTime() + off * 60000);
  return local.toISOString().replace(/\.\d{3}Z$/, "+05:30");
}

function reading(tMs: number) {
  return {
    ts: isoWithOffset(new Date(tMs)),
    ambient: ambientAt(tMs),
    channels: Array.from({ length: NCH }, (_, i) => {
      const s = simulate(i + 1, tMs);
      return { ch: i + 1, value: s.status === "OK" ? s.value : null, status: s.status };
    }),
  };
}

function legacyReading(tMs: number) {
  const d = new Date(tMs + 330 * 60000);
  return {
    device: "Masibus-85XX-Scanner",
    timestamp: d.toISOString().slice(0, 19), // naive local time, like logger v1
    ambient: ambientAt(tMs),
    channels: Array.from({ length: NCH }, (_, i) => {
      const s = simulate(i + 1, tMs);
      return { ch: i + 1, name: `CH${String(i + 1).padStart(2, "0")}`, unit: "°C", value: s.value, status: s.status };
    }),
  };
}

async function post(body: unknown): Promise<Response> {
  return fetch(`${URL_BASE}/api/v1/ingest`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
    body: JSON.stringify(body),
  });
}

async function live() {
  if (!KEY) {
    console.error("Missing --key sv_live_... (create one in Settings > Devices, or run pnpm dev:key)");
    process.exit(1);
  }
  console.log(`Simulating ${NCH} channels every ${INTERVAL}s -> ${URL_BASE} (${LEGACY ? "legacy" : "schema 1"} format)`);
  let pending: ReturnType<typeof reading>[] = [];
  const tick = async () => {
    const now = Math.floor(Date.now() / 1000) * 1000;
    try {
      let res: Response;
      if (LEGACY) {
        res = await post(legacyReading(now));
      } else {
        pending.push(reading(now));
        if (pending.length < BATCH) return;
        res = await post({ schema: 1, logger: { version: "sim-1.0", hostname: "SIMULATOR" }, readings: pending });
        if (res.ok) pending = [];
      }
      const txt = await res.text();
      const ch5 = simulate(5, now);
      console.log(`${new Date(now).toISOString()}  ${res.status} ${txt}  CH05=${ch5.value ?? ch5.status}`);
    } catch (e) {
      console.log(`${new Date(now).toISOString()}  network error: ${(e as Error).message} (queued ${pending.length})`);
    }
  };
  await tick();
  setInterval(tick, INTERVAL * 1000);
}

async function backfill(days: number, deviceId: string) {
  const { insertReadings, rollupRange } = await import("../src/server/ingest");
  const { statusCode, SLOTS, STATUS } = await import("../src/lib/status");
  const { sql } = await import("../src/db/client");
  const end = Math.floor(Date.now() / 1000 / INTERVAL) * INTERVAL * 1000 - INTERVAL * 1000;
  const start = end - days * 86400_000;
  const step = INTERVAL * 1000;
  const chunk = 2000;
  let total = 0;
  const t0 = Date.now();
  console.log(`Backfilling ${days} days for device ${deviceId} (${Math.round((end - start) / step)} readings)...`);
  for (let t = start; t <= end; ) {
    const rows = [];
    for (let k = 0; k < chunk && t <= end; k++, t += step) {
      const vals: (number | null)[] = Array(SLOTS).fill(null);
      const status: number[] = Array(SLOTS).fill(STATUS.DISABLED);
      for (let ch = 1; ch <= NCH; ch++) {
        const s = simulate(ch, t);
        vals[ch - 1] = s.status === "OK" ? s.value : null;
        status[ch - 1] = statusCode(s.status);
      }
      rows.push({ ts: new Date(t), ambient: ambientAt(t), vals, status });
    }
    const acc = await insertReadings(deviceId, rows);
    total += acc.length;
    await rollupRange(deviceId, rows[0].ts, rows[rows.length - 1].ts);
    if ((total / chunk) % 25 === 0) console.log(`  ${total} rows (${new Date(t).toISOString().slice(0, 10)})`);
  }
  await sql`update devices set last_reading_at = greatest(last_reading_at, ${new Date(end).toISOString()}::timestamptz) where id = ${deviceId}::uuid`;
  console.log(`Done: ${total} new rows in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await sql.end();
}

const bf = arg("backfill-days");
if (bf) {
  const dev = arg("device");
  if (!dev) {
    console.error("--backfill-days needs --device <device uuid>");
    process.exit(1);
  }
  backfill(Number(bf), dev).catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else {
  live();
}
