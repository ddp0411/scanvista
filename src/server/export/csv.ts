/** CSV export in the logger's layout: Date, Time, <channels...>, Ambient. */
import { formatDate, formatTime } from "@/lib/time";
import { channelHeader, exportRows, type Cell, type ExportPlan } from "./common";

function csvCell(v: Cell | string): string {
  if (v == null) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvHeader(plan: ExportPlan): string {
  return ["Date", "Time", ...plan.channels.map(channelHeader), "Ambient"].map(csvCell).join(",") + "\r\n";
}

/** UTF-8 BOM so Excel shows °C correctly. */
export async function* csvChunks(plan: ExportPlan): AsyncGenerator<string> {
  yield "﻿" + csvHeader(plan);
  for await (const rows of exportRows(plan)) {
    let out = "";
    for (const r of rows) {
      out +=
        [formatDate(r.ts, plan.tz), formatTime(r.ts, plan.tz), ...r.cells, r.ambient]
          .map((v) => csvCell(v as Cell))
          .join(",") + "\r\n";
    }
    yield out;
  }
}

export function csvStream(plan: ExportPlan): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const it = csvChunks(plan);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await it.next();
        if (done) controller.close();
        else controller.enqueue(enc.encode(value));
      } catch (e) {
        controller.error(e);
      }
    },
    async cancel() {
      await it.return(undefined);
    },
  });
}
