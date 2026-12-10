import { describe, expect, it } from "vitest";
import { channelHeader, exportFileName, type ExportPlan } from "@/server/export/common";
import { csvHeader } from "@/server/export/csv";
import { channelLabel, formatValue, statusCode, statusLabel, valueState, warnBand } from "@/lib/status";
import { formatDate, formatDateTime, formatTime, zonedLocalToUtc } from "@/lib/time";

const plan = (over: Partial<ExportPlan> = {}): ExportPlan => ({
  deviceId: "d",
  deviceName: "Scanner 1",
  siteName: "Main Plant",
  orgName: "Demo",
  logoDataUrl: null,
  tz: "Asia/Kolkata",
  from: new Date("2026-12-09T18:30:00Z"), // 10-12-2026 00:00 IST
  to: new Date("2026-12-10T18:30:00Z"), // 11-12-2026 00:00 IST
  interval: "raw",
  channels: [
    { chNo: 1, name: "Furnace Top", unit: "°C", decimals: 1 },
    { chNo: 2, name: "Zone, \"B\"", unit: "", decimals: 2 },
  ],
  ...over,
});

describe("export layout", () => {
  it("uses the logger's header layout: Date, Time, channels, Ambient", () => {
    expect(csvHeader(plan())).toBe('Date,Time,Furnace Top (°C),"Zone, ""B""",Ambient\r\n');
    expect(channelHeader({ chNo: 1, name: "X", unit: "°C", decimals: 1 })).toBe("X (°C)");
  });

  it("names files after device, run and local dates (end exclusive)", () => {
    expect(exportFileName(plan(), "xlsx")).toBe("ScanVista_Scanner-1_2026-12-10_to_2026-12-10.xlsx");
    expect(exportFileName(plan({ runName: "Batch 42/A" }), "csv")).toBe("ScanVista_Scanner-1_Batch-42-A_2026-12-10_to_2026-12-10.csv");
  });

  it("formats dates as DD-MM-YYYY HH:mm:ss in the site time zone", () => {
    const t = new Date("2026-12-10T04:45:05Z");
    expect(formatDateTime(t, "Asia/Kolkata")).toBe("10-12-2026 10:15:05");
    expect(formatDate(t, "Asia/Kolkata")).toBe("10-12-2026");
    expect(formatTime(t, "UTC")).toBe("04:45:05");
    expect(zonedLocalToUtc("2026-12-10T10:15", "Asia/Kolkata").toISOString()).toBe("2026-12-10T04:45:00.000Z");
  });
});

describe("status helpers", () => {
  it("round-trips status codes; unknown text is BAD", () => {
    for (const s of ["OK", "OPEN", "OVER", "UNDER", "SKIP", "BAD", "DISABLED"]) expect(statusLabel(statusCode(s))).toBe(s);
    expect(statusLabel(statusCode("RESERVED"))).toBe("BAD");
  });

  it("colours tiles: ok / warn near a limit / alarm outside / fault", () => {
    const ch = { lowLimit: 300, highLimit: 360, enabled: true };
    expect(warnBand(ch)).toBe(3); // 5 % of the 60-degree span
    expect(valueState(330, 0, ch)).toBe("ok");
    expect(valueState(358, 0, ch)).toBe("warn");
    expect(valueState(361, 0, ch)).toBe("alarm");
    expect(valueState(299, 0, ch)).toBe("alarm");
    expect(valueState(null, statusCode("OPEN"), ch)).toBe("fault");
    expect(valueState(50, 0, { ...ch, enabled: false })).toBe("disabled");
  });

  it("formats values and channel labels", () => {
    expect(formatValue(250.56, 1)).toBe("250.6");
    expect(formatValue(null, 1)).toBe("—");
    expect(channelLabel(5, "Furnace Top")).toBe("CH05 Furnace Top");
    expect(channelLabel(5, "CH05")).toBe("CH05");
  });
});
