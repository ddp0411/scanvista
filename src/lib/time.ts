/**
 * Time zone helpers. Timestamps are stored in UTC and shown in the site's
 * time zone using the Indian format DD-MM-YYYY HH:mm:ss.
 * Only Intl is used (no external tz database needed, works offline).
 */

export const DEFAULT_TZ = "Asia/Kolkata";

const partsCache = new Map<string, Intl.DateTimeFormat>();

function fmt(tz: string): Intl.DateTimeFormat {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    partsCache.set(tz, f);
  }
  return f;
}

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function zonedParts(date: Date | number, tz: string = DEFAULT_TZ): ZonedParts {
  const out: Record<string, number> = {};
  for (const p of fmt(tz).formatToParts(typeof date === "number" ? new Date(date) : date)) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour === 24 ? 0 : out.hour,
    minute: out.minute,
    second: out.second,
  };
}

const p2 = (n: number) => String(n).padStart(2, "0");

/** DD-MM-YYYY HH:mm:ss in the given zone */
export function formatDateTime(date: Date | number | string | null | undefined, tz: string = DEFAULT_TZ): string {
  if (date == null) return "—";
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "—";
  const z = zonedParts(d, tz);
  return `${p2(z.day)}-${p2(z.month)}-${z.year} ${p2(z.hour)}:${p2(z.minute)}:${p2(z.second)}`;
}

/** DD-MM-YYYY */
export function formatDate(date: Date | number | string, tz: string = DEFAULT_TZ): string {
  const z = zonedParts(new Date(date), tz);
  return `${p2(z.day)}-${p2(z.month)}-${z.year}`;
}

/** HH:mm:ss */
export function formatTime(date: Date | number | string, tz: string = DEFAULT_TZ): string {
  const z = zonedParts(new Date(date), tz);
  return `${p2(z.hour)}:${p2(z.minute)}:${p2(z.second)}`;
}

/** YYYY-MM-DD (local date in zone) */
export function localDateISO(date: Date | number, tz: string = DEFAULT_TZ): string {
  const z = zonedParts(date, tz);
  return `${z.year}-${p2(z.month)}-${p2(z.day)}`;
}

/** Offset of `tz` from UTC at the given instant, in minutes (IST = +330). */
export function tzOffsetMinutes(date: Date | number, tz: string): number {
  const d = new Date(date);
  const z = zonedParts(d, tz);
  const asUtc = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second);
  const ms = Math.floor(d.getTime() / 1000) * 1000;
  return Math.round((asUtc - ms) / 60000);
}

/**
 * Interpret a wall-clock time (no offset) in `tz` and return the UTC instant.
 * Accepts "YYYY-MM-DDTHH:mm[:ss[.sss]]" or with a space instead of T.
 */
export function zonedLocalToUtc(local: string, tz: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/.exec(local.trim());
  if (!m) throw new Error(`Invalid local timestamp: ${local}`);
  const [, y, mo, d, h, mi, s = "0", frac = "0"] = m;
  const ms = Number(frac.padEnd(3, "0").slice(0, 3));
  const guess = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s, ms);
  // Two passes handle DST edges (India has no DST, but sites may be elsewhere).
  let off = tzOffsetMinutes(guess, tz);
  let utc = guess - off * 60000;
  const off2 = tzOffsetMinutes(utc, tz);
  if (off2 !== off) {
    off = off2;
    utc = guess - off * 60000;
  }
  return new Date(utc);
}

/** True if the string carries an explicit UTC offset or Z. */
export function hasOffset(ts: string): boolean {
  return /(Z|[+-]\d{2}:?\d{2})$/i.test(ts.trim());
}

/** Start of the local day (00:00 in tz) for a YYYY-MM-DD date, as UTC Date. */
export function startOfLocalDay(dateISO: string, tz: string): Date {
  return zonedLocalToUtc(`${dateISO}T00:00:00`, tz);
}

export function addDaysISO(dateISO: string, days: number): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${p2(t.getUTCMonth() + 1)}-${p2(t.getUTCDate())}`;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** "3 s ago", "5 min ago", "2 h ago", "4 d ago" */
export function ago(date: Date | number | string | null | undefined, now: number = Date.now()): string {
  if (date == null) return "never";
  const s = Math.max(0, Math.round((now - new Date(date).getTime()) / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** Value for <input type="datetime-local"> in tz: YYYY-MM-DDTHH:mm */
export function toLocalInput(date: Date | number, tz: string): string {
  const z = zonedParts(date, tz);
  return `${z.year}-${p2(z.month)}-${p2(z.day)}T${p2(z.hour)}:${p2(z.minute)}`;
}

/** Duration "1 h 05 min" */
export function formatDuration(ms: number): string {
  const totalMin = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${p2(m)} min`;
  return `${m} min`;
}
