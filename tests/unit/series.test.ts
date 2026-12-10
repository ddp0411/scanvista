import { describe, expect, it } from "vitest";
import { MAX_POINTS, pickBucket } from "@/server/series";

const H = 3600_000;
const D = 24 * H;

describe("pickBucket (auto downsampling)", () => {
  it.each([
    [1 * H, "raw"], // 720 points at 5 s
    [6 * H, "raw"], // 4,320 points
    [8 * H, "1m"], // 5,760 raw points -> 480 one-minute points
    [24 * H, "1m"],
    [7 * D, "5m"],
    [30 * D, "15m"],
    [180 * D, "1h"],
    [365 * D, "6h"],
    [20 * 365 * D, "1d"],
  ])("%d ms at 5 s interval -> %s", (range, bucket) => {
    expect(pickBucket(range, 5)).toBe(bucket);
  });

  it("never returns more than MAX_POINTS points (except at 1 d)", () => {
    const secs: Record<string, number> = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "6h": 21600, "1d": 86400 };
    for (let days = 0.01; days < 3000; days *= 1.7) {
      const b = pickBucket(days * D, 5);
      const pts = (days * 86400) / (b === "raw" ? 5 : secs[b]);
      if (b !== "1d") expect(pts).toBeLessThanOrEqual(MAX_POINTS);
    }
  });

  it("uses the device interval for raw", () => {
    expect(pickBucket(24 * H, 60)).toBe("raw"); // 1,440 points at 60 s
  });
});
