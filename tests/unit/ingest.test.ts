import { describe, expect, it } from "vitest";
import { detectAndParse, normaliseLegacy, normaliseV1 } from "@/server/ingest";
import { ApiError } from "@/server/http";
import { STATUS } from "@/lib/status";

const NOW = Date.parse("2026-12-10T05:00:00Z");

const v1 = (readings: unknown[]) => ({ schema: 1, logger: { version: "2.0.0" }, readings });
const ch = (n: number, value: number | null, status = "OK") => ({ ch: n, value, status });

describe("detectAndParse", () => {
  it("accepts schema 1 batches", () => {
    const p = detectAndParse(v1([{ ts: "2026-12-10T10:15:00+05:30", ambient: 30, channels: [ch(1, 250.5)] }]));
    expect(p.kind).toBe("v1");
  });

  it("rejects timestamps without a UTC offset in schema 1", () => {
    expect(() => detectAndParse(v1([{ ts: "2026-12-10T10:15:00", channels: [ch(1, 1)] }]))).toThrow(/offset/);
  });

  it("rejects a value on a faulted channel and a null value on an OK channel", () => {
    expect(() => detectAndParse(v1([{ ts: "2026-12-10T10:15:00Z", channels: [ch(1, 5, "OPEN")] }]))).toThrow();
    expect(() => detectAndParse(v1([{ ts: "2026-12-10T10:15:00Z", channels: [ch(1, null, "OK")] }]))).toThrow();
  });

  it("rejects more than 500 readings and channel numbers out of range", () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ ts: new Date(NOW - i * 5000).toISOString(), channels: [] }));
    expect(() => detectAndParse(v1(many))).toThrow();
    expect(() => detectAndParse(v1([{ ts: "2026-12-10T10:15:00Z", channels: [ch(25, 1)] }]))).toThrow();
  });

  it("accepts the old logger's single-reading JSON", () => {
    const p = detectAndParse({
      device: "Masibus-85XX-Scanner",
      timestamp: "2026-12-10T10:15:00",
      ambient: 28.5,
      channels: [{ ch: 1, name: "Furnace Top", unit: "°C", value: 250.6, status: "OK" }],
    });
    expect(p.kind).toBe("legacy");
  });

  it("rejects unknown payloads with a 400", () => {
    try {
      detectAndParse({ hello: 1 });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).status).toBe(400);
    }
  });
});

describe("normaliseV1", () => {
  it("fills 24 slots; channels not sent are DISABLED", () => {
    const p = detectAndParse(v1([{ ts: "2026-12-10T10:15:00+05:30", ambient: 30, channels: [ch(1, 250.5), ch(3, null, "OPEN")] }]));
    if (p.kind !== "v1") throw new Error("expected v1");
    const [r] = normaliseV1(p.body, NOW);
    expect(r.ts.toISOString()).toBe("2026-12-10T04:45:00.000Z");
    expect(r.vals).toHaveLength(24);
    expect(r.vals[0]).toBe(250.5);
    expect(r.status[0]).toBe(STATUS.OK);
    expect(r.status[1]).toBe(STATUS.DISABLED);
    expect(r.status[2]).toBe(STATUS.OPEN);
    expect(r.vals[2]).toBeNull();
    expect(r.ambient).toBe(30);
  });

  it("refuses readings more than 10 minutes in the future", () => {
    const p = detectAndParse(v1([{ ts: new Date(NOW + 11 * 60_000).toISOString(), channels: [] }]));
    if (p.kind !== "v1") throw new Error("expected v1");
    expect(() => normaliseV1(p.body, NOW)).toThrow(/future/);
  });
});

describe("normaliseLegacy", () => {
  it("reads a naive timestamp in the site's time zone", () => {
    const p = detectAndParse({ timestamp: "2026-12-10T10:15:00", ambient: null, channels: [{ ch: 2, value: 99.9, status: "OK" }] });
    if (p.kind !== "legacy") throw new Error("expected legacy");
    const r = normaliseLegacy(p.body, "Asia/Kolkata", NOW);
    expect(r.ts.toISOString()).toBe("2026-12-10T04:45:00.000Z");
    expect(r.vals[1]).toBe(99.9);
  });

  it("keeps an explicit offset", () => {
    const p = detectAndParse({ timestamp: "2026-12-10T10:15:00+05:30", channels: [] });
    if (p.kind !== "legacy") throw new Error("expected legacy");
    expect(normaliseLegacy(p.body, "UTC", NOW).ts.toISOString()).toBe("2026-12-10T04:45:00.000Z");
  });

  it("maps RESERVED and OK-without-value to BAD, faults to their codes", () => {
    const p = detectAndParse({
      timestamp: "2026-12-10T10:15:00",
      channels: [
        { ch: 1, value: null, status: "RESERVED" },
        { ch: 2, value: null, status: "OK" },
        { ch: 3, value: 12, status: "OVER" },
        { ch: 4, value: null, status: "SKIP" },
      ],
    });
    if (p.kind !== "legacy") throw new Error("expected legacy");
    const r = normaliseLegacy(p.body, "Asia/Kolkata", NOW);
    expect(r.status.slice(0, 4)).toEqual([STATUS.BAD, STATUS.BAD, STATUS.OVER, STATUS.SKIP]);
    expect(r.vals.slice(0, 4)).toEqual([null, null, null, null]);
  });
});
