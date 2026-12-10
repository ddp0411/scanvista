/**
 * XLSX export: header rows (Device, Site, From-To, Time zone, Generated at),
 * then Date | Time | channels | Ambient. Numbers stay numbers with the
 * channel's decimals; fault codes are red text; frozen header + autofilter.
 * Large exports use ExcelJS's streaming writer (constant memory); small ones
 * are built in memory so the organisation logo can be placed.
 */
import ExcelJS from "exceljs";
import { PassThrough, Readable, type Writable } from "node:stream";
import { formatDateTime, zonedParts } from "@/lib/time";
import { channelHeader, exportRows, type ExportPlan } from "./common";

const RED = { argb: "FFC62828" };
const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF305496" } };
export const IN_MEMORY_MAX_ROWS = 50_000;

function numFmt(decimals: number) {
  return decimals > 0 ? `0.${"0".repeat(decimals)}` : "0";
}

/** Excel stores wall-clock values; build Dates whose UTC fields equal local time. */
function excelDate(d: Date, tz: string) {
  const z = zonedParts(d, tz);
  return {
    date: new Date(Date.UTC(z.year, z.month - 1, z.day)),
    time: new Date(Date.UTC(1899, 11, 30, z.hour, z.minute, z.second)),
  };
}

export async function writeXlsx(plan: ExportPlan, out: Writable, opts: { estimatedRows?: number } = {}): Promise<number> {
  const streaming = !plan.logoDataUrl || (opts.estimatedRows ?? Infinity) > IN_MEMORY_MAX_ROWS;
  const wb = streaming
    ? new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true, useSharedStrings: false })
    : new ExcelJS.Workbook();
  wb.creator = "ScanVista";
  wb.created = new Date();

  const ncol = plan.channels.length + 3;
  const logoRows = !streaming && plan.logoDataUrl ? 1 : 0;
  const meta: [string, string][] = [
    ["Device", plan.deviceName],
    ["Site", plan.siteName],
    ...(plan.runName ? [["Run", plan.runName] as [string, string]] : []),
    ["From – To", `${formatDateTime(plan.from, plan.tz)}  –  ${formatDateTime(plan.to, plan.tz)}`],
    ["Time zone", plan.tz],
    ["Interval", plan.interval === "raw" ? "Every reading" : `Average per ${plan.interval}`],
    ["Generated at", formatDateTime(new Date(), plan.tz)],
  ];
  const headerRow = logoRows + 1 + meta.length + 1 + 1; // title + meta + blank + header
  const ws = wb.addWorksheet("Data", {
    views: [{ state: "frozen", xSplit: 2, ySplit: headerRow }],
  });
  ws.columns = [
    { width: 12 },
    { width: 10 },
    ...plan.channels.map((c) => ({ width: Math.min(28, Math.max(11, channelHeader(c).length + 2)) })),
    { width: 10 },
  ];
  const commit = (row: ExcelJS.Row) => {
    if (streaming) row.commit();
  };

  if (logoRows) {
    const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(plan.logoDataUrl!);
    if (m) {
      const id = (wb as ExcelJS.Workbook).addImage({ base64: m[2], extension: m[1] as "png" | "jpeg" });
      ws.addImage(id, { tl: { col: 0, row: 0 }, ext: { width: 140, height: 40 } });
      const r = ws.addRow([]);
      r.height = 34;
    }
  }
  const title = ws.addRow([`${plan.orgName} · ScanVista export`]);
  title.font = { bold: true, size: 14 };
  commit(title);
  for (const [k, v] of meta) {
    const r = ws.addRow([k, v]);
    r.getCell(1).font = { bold: true };
    commit(r);
  }
  commit(ws.addRow([]));
  const hdr = ws.addRow(["Date", "Time", ...plan.channels.map(channelHeader), "Ambient"]);
  hdr.height = 30;
  hdr.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = HEADER_FILL;
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  });
  commit(hdr);
  ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: ncol } };

  const fmts = plan.channels.map((c) => numFmt(c.decimals));
  let n = 0;
  for await (const rows of exportRows(plan)) {
    for (const r of rows) {
      const { date, time } = excelDate(r.ts, plan.tz);
      const row = ws.addRow([date, time, ...r.cells, r.ambient]);
      row.getCell(1).numFmt = "dd-mm-yyyy";
      row.getCell(2).numFmt = "hh:mm:ss";
      r.cells.forEach((v, i) => {
        const cell = row.getCell(i + 3);
        if (typeof v === "number") cell.numFmt = fmts[i];
        else if (typeof v === "string") cell.font = { color: RED, bold: true };
      });
      if (r.ambient != null) row.getCell(ncol).numFmt = "0.0";
      commit(row);
      n++;
    }
  }

  if (streaming) {
    await (ws as unknown as { commit(): Promise<void> }).commit();
    await (wb as ExcelJS.stream.xlsx.WorkbookWriter).commit();
  } else {
    await (wb as ExcelJS.Workbook).xlsx.write(out);
    out.end();
  }
  return n;
}

/** Web stream for a route handler response. */
export function xlsxStream(plan: ExportPlan, estimatedRows: number): ReadableStream<Uint8Array> {
  const pass = new PassThrough();
  writeXlsx(plan, pass, { estimatedRows }).catch((e) => {
    console.error("[export] xlsx failed", e);
    pass.destroy(e as Error);
  });
  return Readable.toWeb(pass) as unknown as ReadableStream<Uint8Array>;
}
