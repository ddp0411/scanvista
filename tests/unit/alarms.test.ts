import { describe, expect, it } from "vitest";
import { planAlarms, type ChannelCfg, type OpenAlarm } from "@/server/alarms";
import { STATUS } from "@/lib/status";

const cfg = (over: Partial<ChannelCfg> = {}): ChannelCfg[] =>
  Array.from({ length: 24 }, (_, i) => ({ chNo: i + 1, enabled: true, lowLimit: null, highLimit: null, hysteresis: 0.5, ...(i === 0 ? over : {}) }));

function reading(v1: number | null, code: number = STATUS.OK) {
  const vals = Array<number | null>(24).fill(20);
  const status = Array<number>(24).fill(STATUS.OK);
  vals[0] = v1;
  status[0] = code;
  return { vals, status };
}

const alarm = (type: OpenAlarm["type"], extra: Partial<OpenAlarm> = {}): OpenAlarm => ({
  id: `a-${type}`,
  chNo: 1,
  type,
  peakValue: null,
  faultCode: null,
  ...extra,
});

describe("planAlarms", () => {
  it("does nothing when values are inside limits", () => {
    expect(planAlarms(reading(50), cfg({ lowLimit: 10, highLimit: 100 }), [], 24)).toEqual([]);
  });

  it("opens HIGH above the high limit", () => {
    expect(planAlarms(reading(100.1), cfg({ highLimit: 100 }), [], 24)).toEqual([
      { kind: "open", chNo: 1, type: "HIGH", value: 100.1, limit: 100, faultCode: null },
    ]);
  });

  it("keeps HIGH open inside the hysteresis band and tracks the peak", () => {
    const open = [alarm("HIGH", { peakValue: 105 })];
    expect(planAlarms(reading(99.7), cfg({ highLimit: 100 }), open, 24)).toEqual([
      { kind: "update", id: "a-HIGH", peak: 105, value: 99.7 },
    ]);
    expect(planAlarms(reading(108), cfg({ highLimit: 100 }), open, 24)).toEqual([
      { kind: "update", id: "a-HIGH", peak: 108, value: 108 },
    ]);
  });

  it("closes HIGH once the value drops below limit minus hysteresis", () => {
    expect(planAlarms(reading(99.4), cfg({ highLimit: 100 }), [alarm("HIGH")], 24)).toEqual([
      { kind: "close", id: "a-HIGH", value: 99.4 },
    ]);
  });

  it("opens and closes LOW with hysteresis", () => {
    expect(planAlarms(reading(9), cfg({ lowLimit: 10 }), [], 24)[0]).toMatchObject({ kind: "open", type: "LOW", limit: 10 });
    expect(planAlarms(reading(10.3), cfg({ lowLimit: 10 }), [alarm("LOW", { peakValue: 9 })], 24)[0]).toMatchObject({
      kind: "update",
      peak: 9,
    });
    expect(planAlarms(reading(10.6), cfg({ lowLimit: 10 }), [alarm("LOW")], 24)[0]).toMatchObject({ kind: "close" });
  });

  it("opens FAULT for sensor faults, updates the code, closes when OK again", () => {
    expect(planAlarms(reading(null, STATUS.OPEN), cfg(), [], 24)).toEqual([
      { kind: "open", chNo: 1, type: "FAULT", value: null, limit: null, faultCode: "OPEN" },
    ]);
    const open = [alarm("FAULT", { faultCode: "OPEN" })];
    expect(planAlarms(reading(null, STATUS.OVER), cfg(), open, 24)).toEqual([
      { kind: "update", id: "a-FAULT", peak: null, value: null, faultCode: "OVER" },
    ]);
    expect(planAlarms(reading(null, STATUS.OPEN), cfg(), open, 24)).toEqual([]);
    expect(planAlarms(reading(25), cfg(), open, 24)).toEqual([{ kind: "close", id: "a-FAULT", value: 25 }]);
  });

  it("leaves HIGH open while the channel is in fault (no value)", () => {
    const actions = planAlarms(reading(null, STATUS.OPEN), cfg({ highLimit: 100 }), [alarm("HIGH")], 24);
    expect(actions.map((a) => a.kind)).toEqual(["open"]); // only the FAULT opens
  });

  it("closes everything on a disabled channel and ignores channels above the model's count", () => {
    const open = [alarm("HIGH"), alarm("FAULT")];
    const acts = planAlarms(reading(500), cfg({ enabled: false, highLimit: 100 }), open, 24);
    expect(acts.map((a) => a.kind)).toEqual(["close", "close"]);
    const r = reading(20);
    r.vals[19] = 999;
    const c = cfg();
    c[19].highLimit = 100;
    expect(planAlarms(r, c, [], 16)).toEqual([]);
  });

  it("closes HIGH when the limit is removed", () => {
    expect(planAlarms(reading(500), cfg(), [alarm("HIGH")], 24)).toEqual([{ kind: "close", id: "a-HIGH", value: 500 }]);
  });
});
