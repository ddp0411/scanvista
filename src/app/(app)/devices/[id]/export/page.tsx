"use client";
import { use, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { ChannelPicker } from "@/components/devices/channel-picker";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLatest } from "@/hooks/use-latest";
import { api, qs } from "@/lib/api";
import { addDaysISO, formatDateTime, localDateISO, toLocalInput, zonedLocalToUtc } from "@/lib/time";
import type { DeviceLatest, RunRow } from "@/lib/types";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const XLSX_LIMIT = 1_048_566;

export default function ExportPage({ params }: PageProps<"/devices/[id]/export">) {
  const { id } = use(params);
  const { data: latest } = useLatest(id);
  if (!latest) return <Skeleton className="h-96" />;
  return <ExportForm id={id} latest={latest} />;
}

function ExportForm({ id, latest }: { id: string; latest: DeviceLatest }) {
  const sp = useSearchParams();
  const tz = latest.device.timezone;
  const channels = latest.channels;
  const [mountedAt] = useState(() => Date.now());

  const [from, setFrom] = useState(() => {
    const f = sp.get("from");
    const today = localDateISO(new Date(), tz);
    return toLocalInput(f ? new Date(f) : zonedLocalToUtc(`${today}T00:00`, tz), tz);
  });
  const [to, setTo] = useState(() => {
    const t = sp.get("to");
    return toLocalInput(t ? new Date(t) : Date.now(), tz);
  });
  const [chs, setChs] = useState<number[]>(() =>
    sp.get("ch")
      ? sp.get("ch")!.split(",").map(Number).filter((n) => n >= 1 && n <= 24)
      : channels.filter((c) => c.enabled).map((c) => c.chNo),
  );
  const [interval, setIv] = useState<"raw" | "1m" | "5m" | "1h">("raw");
  const [format, setFormat] = useState<"csv" | "xlsx">((sp.get("format") as "csv" | "xlsx") ?? "xlsx");
  const [runId, setRunId] = useState<string | null>(sp.get("run"));


  const { data: runs } = useQuery({
    queryKey: ["runs", id],
    queryFn: () => api<{ runs: RunRow[] }>(`/api/v1/runs${qs({ device: id })}`).then((r) => r.runs),
  });
  const run = runs?.find((r) => r.id === runId) ?? null;

  const range = useMemo(() => {
    if (run) return { from: new Date(run.startedAt), to: run.endedAt ? new Date(run.endedAt) : new Date(mountedAt) };
    try {
      if (!from || !to) return null;
      const f = zonedLocalToUtc(from, tz);
      const t = zonedLocalToUtc(to, tz);
      return t > f ? { from: f, to: t } : null;
    } catch {
      return null;
    }
  }, [from, to, tz, run, mountedAt]);

  const params_ = range
    ? { from: range.from.toISOString(), to: range.to.toISOString(), ch: chs, interval, run: run?.id }
    : null;

  const { data: est, isFetching: estimating } = useQuery({
    queryKey: ["estimate", id, params_],
    queryFn: () => api<{ rows: number }>(`/api/v1/devices/${id}/export${qs({ ...params_!, estimate: 1 })}`),
    enabled: !!params_ && chs.length > 0,
  });
  const tooMany = format === "xlsx" && (est?.rows ?? 0) > XLSX_LIMIT;
  const href = params_ ? `/api/v1/devices/${id}/export${qs({ ...params_, format })}` : "#";

  const quick = (days: number, offsetDays = 0) => {
    setRunId(null);
    const today = localDateISO(new Date(), tz);
    const start = addDaysISO(today, -days + 1 - offsetDays);
    setFrom(`${start}T00:00`);
    setTo(offsetDays ? `${addDaysISO(today, -offsetDays + 1)}T00:00` : toLocalInput(Date.now(), tz));
  };

  return (
    <div>
      <PageHeader title={`Download · ${latest.device.name}`} sub={`Times are in ${tz}. Same layout as the logger's Excel file.`} />
      <div className="grid gap-3 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">What to download</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-1">
              <Button size="sm" variant="outline" onClick={() => quick(1)}>Today</Button>
              <Button size="sm" variant="outline" onClick={() => quick(1, 1)}>Yesterday</Button>
              <Button size="sm" variant="outline" onClick={() => quick(7)}>Last 7 days</Button>
              <Button size="sm" variant="outline" onClick={() => quick(30)}>Last 30 days</Button>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <Label htmlFor="from" className="text-xs">From</Label>
                <Input id="from" type="datetime-local" value={from} disabled={!!run} onChange={(e) => setFrom(e.target.value)} className="w-56" />
              </div>
              <div>
                <Label htmlFor="to" className="text-xs">To</Label>
                <Input id="to" type="datetime-local" value={to} disabled={!!run} onChange={(e) => setTo(e.target.value)} className="w-56" />
              </div>
              <div>
                <Label className="text-xs">Or a run</Label>
                <Select value={runId ?? "none"} onValueChange={(v) => setRunId(v === "none" ? null : v)}>
                  <SelectTrigger className="w-56">
                    <SelectValue placeholder="No run" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">— Date range above —</SelectItem>
                    {runs?.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.name} {r.endedAt ? "" : "(running)"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {run && (
              <p className="text-sm text-muted-foreground">
                Run “{run.name}”: {formatDateTime(run.startedAt, tz)} – {run.endedAt ? formatDateTime(run.endedAt, tz) : "now"}
              </p>
            )}
            <div>
              <Label className="mb-2 block text-xs">Channels</Label>
              <ChannelPicker channels={channels} selected={chs} onChange={setChs} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Format</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-2">
              {(["xlsx", "csv"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFormat(f)}
                  className={cn(
                    "flex flex-col items-center gap-1 rounded-lg border-2 p-3 text-sm",
                    format === f ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                  )}
                >
                  {f === "xlsx" ? <FileSpreadsheet className="size-6" /> : <FileText className="size-6" />}
                  {f === "xlsx" ? "Excel (.xlsx)" : "CSV"}
                </button>
              ))}
            </div>
            <div>
              <Label className="text-xs">Interval</Label>
              <Select value={interval} onValueChange={(v) => setIv(v as typeof interval)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="raw">Every reading</SelectItem>
                  <SelectItem value="1m">1-minute average</SelectItem>
                  <SelectItem value="5m">5-minute average</SelectItem>
                  <SelectItem value="1h">1-hour average</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="rounded-md bg-muted/60 p-3 text-sm" data-testid="row-estimate">
              {!params_ ? (
                <span className="text-alarm">Pick a valid date range.</span>
              ) : !chs.length ? (
                <span className="text-alarm">Pick at least one channel.</span>
              ) : estimating && !est ? (
                "Counting rows…"
              ) : (
                <>
                  About <b className="tabular">{(est?.rows ?? 0).toLocaleString("en-IN")}</b> rows × {chs.length} channels
                </>
              )}
              {tooMany && (
                <p className="mt-2 text-alarm">
                  Too many rows for Excel (max 1,048,576). Choose a 1-minute or longer average, a shorter range, or CSV.
                </p>
              )}
            </div>
            <Button asChild disabled={!params_ || !chs.length || tooMany} size="lg">
              <a
                href={href}
                aria-disabled={!params_ || !chs.length || tooMany}
                onClick={(e) => {
                  if (!params_ || !chs.length || tooMany) e.preventDefault();
                }}
                data-testid="download"
              >
                <Download className="size-4" /> Download {format.toUpperCase()}
              </a>
            </Button>
            <p className="text-xs text-muted-foreground">
              Columns: Date, Time, one column per channel, Ambient. Sensor faults (OPEN, OVER, UNDER, SKIP) are written as red text.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
