/** Channel status codes, as stored in readings.status[] */
export const STATUS = {
  OK: 0,
  OPEN: 1,
  OVER: 2,
  UNDER: 3,
  SKIP: 4,
  BAD: 5,
  DISABLED: 6,
} as const;

export type StatusLabel = keyof typeof STATUS;
export type StatusCode = (typeof STATUS)[StatusLabel];

export const STATUS_LABELS: StatusLabel[] = ["OK", "OPEN", "OVER", "UNDER", "SKIP", "BAD", "DISABLED"];

export function statusLabel(code: number | null | undefined): StatusLabel {
  if (code == null) return "DISABLED";
  return STATUS_LABELS[code] ?? "BAD";
}

/** Map any status text the logger may send to a code. Unknown text -> BAD. */
export function statusCode(label: string): StatusCode {
  const up = label.trim().toUpperCase();
  if (up in STATUS) return STATUS[up as StatusLabel];
  return STATUS.BAD; // e.g. "RESERVED" (raw 32762) from the legacy logger
}

export function isFault(code: number | null | undefined): boolean {
  return code != null && code !== STATUS.OK && code !== STATUS.DISABLED;
}

/** Number of channel slots stored per reading (max channels of the scanner family). */
export const SLOTS = 24;

/* ---------------- Tile / UI state ---------------- */
export type TileState = "ok" | "warn" | "alarm" | "fault" | "disabled" | "offline" | "nodata";

export interface LimitInfo {
  lowLimit: number | null;
  highLimit: number | null;
}

/**
 * Width of the "near limit" (amber) band: 5 % of the low-high span when both
 * limits are set, otherwise 5 % of the limit's magnitude; at least 0.5 units.
 */
export function warnBand(ch: LimitInfo): number {
  const { lowLimit: lo, highLimit: hi } = ch;
  let band: number;
  if (lo != null && hi != null) band = Math.abs(hi - lo) * 0.05;
  else if (hi != null) band = Math.abs(hi) * 0.05;
  else if (lo != null) band = Math.abs(lo) * 0.05;
  else band = 0;
  return Math.max(band, 0.5);
}

export function valueState(value: number | null, code: number, ch: LimitInfo & { enabled: boolean }): TileState {
  if (!ch.enabled || code === STATUS.DISABLED) return "disabled";
  if (isFault(code)) return "fault";
  if (value == null) return "nodata";
  if (ch.highLimit != null && value > ch.highLimit) return "alarm";
  if (ch.lowLimit != null && value < ch.lowLimit) return "alarm";
  const band = warnBand(ch);
  if (ch.highLimit != null && value > ch.highLimit - band) return "warn";
  if (ch.lowLimit != null && value < ch.lowLimit + band) return "warn";
  return "ok";
}

export function formatValue(value: number | null | undefined, decimals: number): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return value.toFixed(Math.max(0, Math.min(6, decimals)));
}

/** "CH05 Furnace Top", or just "CH05" when the channel still has its default name. */
export function channelLabel(chNo: number, name?: string | null): string {
  const code = `CH${String(chNo).padStart(2, "0")}`;
  if (!name || /^CH0?\d{1,2}$/i.test(name.trim())) return code;
  return `${code} ${name}`;
}
