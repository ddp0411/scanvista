/** Chart data: raw readings or time-bucketed min/avg/max from readings_1m. */
import { sql } from "@/db/client";
import type { Bucket } from "@/lib/schemas";

export const BUCKET_SECONDS: Record<Exclude<Bucket, "raw">, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "6h": 21600,
  "1d": 86400,
};
const AGG_ORDER: Exclude<Bucket, "raw">[] = ["1m", "5m", "15m", "1h", "6h", "1d"];

export const MAX_POINTS = 5000;

/** Smallest bucket that keeps a series at or below maxPoints. */
export function pickBucket(rangeMs: number, intervalS: number, maxPoints = MAX_POINTS): Bucket {
  const secs = Math.max(1, rangeMs / 1000);
  if (secs / Math.max(1, intervalS) <= maxPoints) return "raw";
  for (const b of AGG_ORDER) if (secs / BUCKET_SECONDS[b] <= maxPoints) return b;
  return "1d";
}

export interface ChannelSeries {
  ch: number;
  avg: (number | null)[];
  min: (number | null)[] | null;
  max: (number | null)[] | null;
  /** raw only: status code per point */
  status: (number | null)[] | null;
}

export interface ChannelStats {
  ch: number;
  min: number | null;
  avg: number | null;
  max: number | null;
  count: number;
}

export interface SeriesResult {
  bucket: Bucket;
  from: string;
  to: string;
  ts: number[];
  ambient: (number | null)[];
  channels: ChannelSeries[];
  stats: ChannelStats[];
}

interface RawRow {
  ts: Date;
  ambient: number | null;
  vals: (number | null)[];
  status: number[];
}

export async function fetchRaw(deviceId: string, from: Date, to: Date): Promise<RawRow[]> {
  return sql<RawRow[]>`
    select ts, ambient, vals, status from readings
    where device_id = ${deviceId}::uuid and ts >= ${from.toISOString()}::timestamptz and ts < ${to.toISOString()}::timestamptz
    order by ts`;
}

interface AggRow {
  b: Date;
  ch: number;
  mn: number | null;
  av: number | null;
  mx: number | null;
  n: number;
}

export async function fetchAgg(
  deviceId: string,
  from: Date,
  to: Date,
  bucket: Exclude<Bucket, "raw">,
  chs: number[],
): Promise<{ rows: AggRow[]; amb: { b: Date; a: number | null }[] }> {
  const iv = `${BUCKET_SECONDS[bucket]} seconds`;
  const rows = await sql<AggRow[]>`
    select time_bucket(${iv}::interval, r.bucket) as b, e.ch::int as ch,
      min(e.mn) as mn,
      (sum(e.av * e.n) / nullif(sum(e.n), 0))::real as av,
      max(e.mx) as mx,
      coalesce(sum(e.n), 0)::int as n
    from readings_1m r, unnest(r.vmin, r.vavg, r.vmax, r.cnt) with ordinality as e(mn, av, mx, n, ch)
    where r.device_id = ${deviceId}::uuid and r.bucket >= ${from.toISOString()}::timestamptz and r.bucket < ${to.toISOString()}::timestamptz
      and e.ch = any(${chs}::int[])
    group by 1, 2
    order by 1, 2`;
  const amb = await sql<{ b: Date; a: number | null }[]>`
    select time_bucket(${iv}::interval, bucket) as b, avg(ambient)::real as a
    from readings_1m where device_id = ${deviceId}::uuid and bucket >= ${from.toISOString()}::timestamptz and bucket < ${to.toISOString()}::timestamptz
    group by 1 order by 1`;
  return { rows, amb };
}

/** Insert a null point where data is missing for longer than `gapMs`, so charts show a break. */
function withGaps<T>(ts: number[], cols: T[][], gapMs: number, nullOf: () => T): { ts: number[]; cols: T[][] } {
  const outTs: number[] = [];
  const outCols: T[][] = cols.map(() => []);
  for (let i = 0; i < ts.length; i++) {
    if (i > 0 && ts[i] - ts[i - 1] > gapMs) {
      outTs.push(ts[i - 1] + Math.round(gapMs / 2));
      outCols.forEach((c) => c.push(nullOf()));
    }
    outTs.push(ts[i]);
    cols.forEach((c, j) => outCols[j].push(c[i]));
  }
  return { ts: outTs, cols: outCols };
}

const round = (v: number | null, d = 3) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

export async function getSeries(opts: {
  deviceId: string;
  from: Date;
  to: Date;
  chs: number[];
  bucket: Bucket | "auto";
  intervalS: number;
}): Promise<SeriesResult> {
  const { deviceId, from, to, chs, intervalS } = opts;
  const bucket = opts.bucket === "auto" ? pickBucket(to.getTime() - from.getTime(), intervalS) : opts.bucket;
  const base = { bucket, from: from.toISOString(), to: to.toISOString() };

  if (bucket === "raw") {
    const rows = await fetchRaw(deviceId, from, to);
    const ts = rows.map((r) => new Date(r.ts).getTime());
    const amb = rows.map((r) => r.ambient);
    const per = chs.map((ch) => ({
      v: rows.map((r) => r.vals[ch - 1] ?? null),
      s: rows.map((r) => r.status[ch - 1] ?? null),
    }));
    const stats = chs.map((ch, i) => {
      const vs = per[i].v.filter((x): x is number => x != null);
      return {
        ch,
        min: vs.length ? Math.min(...vs) : null,
        max: vs.length ? Math.max(...vs) : null,
        avg: vs.length ? round(vs.reduce((a, b) => a + b, 0) / vs.length) : null,
        count: vs.length,
      };
    });
    const g = withGaps<number | null>(ts, [amb, ...per.flatMap((p) => [p.v, p.s])], Math.max(3 * intervalS, 30) * 1000, () => null);
    return {
      ...base,
      ts: g.ts,
      ambient: g.cols[0],
      channels: chs.map((ch, i) => ({
        ch,
        avg: g.cols[1 + i * 2],
        min: null,
        max: null,
        status: g.cols[2 + i * 2],
      })),
      stats,
    };
  }

  const { rows, amb } = await fetchAgg(deviceId, from, to, bucket, chs);
  const tsSet = new Map<number, number>();
  for (const r of amb) tsSet.set(new Date(r.b).getTime(), 0);
  for (const r of rows) tsSet.set(new Date(r.b).getTime(), 0);
  const ts = [...tsSet.keys()].sort((a, b) => a - b);
  ts.forEach((t, i) => tsSet.set(t, i));
  const n = ts.length;
  const ambArr: (number | null)[] = Array(n).fill(null);
  for (const r of amb) ambArr[tsSet.get(new Date(r.b).getTime())!] = round(r.a);
  const idx = new Map(chs.map((c, i) => [c, i]));
  const avg = chs.map(() => Array<number | null>(n).fill(null));
  const mn = chs.map(() => Array<number | null>(n).fill(null));
  const mx = chs.map(() => Array<number | null>(n).fill(null));
  const acc = chs.map(() => ({ min: Infinity, max: -Infinity, sum: 0, count: 0 }));
  for (const r of rows) {
    const i = idx.get(r.ch);
    if (i == null) continue;
    const j = tsSet.get(new Date(r.b).getTime())!;
    avg[i][j] = round(r.av);
    mn[i][j] = r.mn;
    mx[i][j] = r.mx;
    if (r.n > 0 && r.av != null) {
      const a = acc[i];
      a.min = Math.min(a.min, r.mn ?? Infinity);
      a.max = Math.max(a.max, r.mx ?? -Infinity);
      a.sum += r.av * r.n;
      a.count += r.n;
    }
  }
  const stats = chs.map((ch, i) => {
    const a = acc[i];
    return a.count
      ? { ch, min: a.min, max: a.max, avg: round(a.sum / a.count), count: a.count }
      : { ch, min: null, max: null, avg: null, count: 0 };
  });
  const cols = [ambArr, ...chs.flatMap((_, i) => [avg[i], mn[i], mx[i]])];
  const g = withGaps<number | null>(ts, cols, BUCKET_SECONDS[bucket] * 2.5 * 1000, () => null);
  return {
    ...base,
    ts: g.ts,
    ambient: g.cols[0],
    channels: chs.map((ch, i) => ({
      ch,
      avg: g.cols[1 + i * 3],
      min: g.cols[2 + i * 3],
      max: g.cols[3 + i * 3],
      status: null,
    })),
    stats,
  };
}
